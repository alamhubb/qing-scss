/**
 * CSSTS Ultra-Light Static Sub-Entry (`cssts-ts/static`)
 *
 * Zero DOM injection, zero 530-property dictionary, zero CSS string compiler.
 * Designed for build-time extracted `staticCss(...)` and `defineStaticAtom(...)`
 * output (~1.5-2.5 KB gzipped) while preserving:
 * - Vue `:class` / OVS / React `.className` compatibility
 * - Bidirectional CSS -> TS introspection (`.get()`, `.getNumber()`, `.getVariant()`, `.px`, `.num`)
 * - Deterministic shorthand/longhand conflict resolution via compact conflict map
 * - WeakMap-memoized `mergeStatic()` for zero-GC table/list rendering
 */

export const CSSTS_STATIC_ATOM_SYMBOL = Symbol.for('cssts.staticAtom')
export const CSSTS_STYLE_SYMBOL = Symbol.for('cssts.style')
const CSSTS_INTERNAL_SYMBOL = Symbol.for('cssts.style.internal')

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** Compact shorthand -> longhands conflict graph for static merging */
const STATIC_SHORTHAND_CONFLICTS: Readonly<Record<string, readonly string[]>> = {
  margin: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'margin-inline', 'margin-block'],
  'margin-inline': ['margin-left', 'margin-right'],
  'margin-block': ['margin-top', 'margin-bottom'],
  padding: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'padding-inline', 'padding-block'],
  'padding-inline': ['padding-left', 'padding-right'],
  'padding-block': ['padding-top', 'padding-bottom'],
  inset: ['top', 'right', 'bottom', 'left'],
  border: ['border-width', 'border-style', 'border-color', 'border-top', 'border-right', 'border-bottom', 'border-left'],
  'border-radius': ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'],
  background: ['background-color', 'background-image', 'background-position', 'background-size', 'background-repeat'],
  gap: ['row-gap', 'column-gap'],
  overflow: ['overflow-x', 'overflow-y'],
  flex: ['flex-grow', 'flex-shrink', 'flex-basis'],
  font: ['font-size', 'font-weight', 'font-family', 'line-height', 'font-style'],
}

const SHORT_ALIAS_TO_CSS: Readonly<Record<string, string>> = {
  bg: 'background-color',
  w: 'width',
  h: 'height',
  rounded: 'border-radius',
  shadow: 'box-shadow',
  z: 'z-index',
}

function camelToKebabLite(str: string): string {
  if (str.startsWith('--')) return str
  if (str in SHORT_ALIAS_TO_CSS) return SHORT_ALIAS_TO_CSS[str]!
  return str.replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)
}

function kebabToCamelLite(str: string): string {
  if (str.startsWith('--')) return str
  return str.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())
}

export function parseCssNumberLite(value: string | number | undefined | null, rootFontSize = 16): number | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  const match = value.trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))(px|rem|em|%|ms|s|deg|vh|vw|fr)?$/i)
  if (!match) return undefined
  const num = Number(match[1])
  if (!Number.isFinite(num)) return undefined
  const unit = match[2]?.toLowerCase()
  if (unit === 'rem' || unit === 'em') return Math.round(num * rootFontSize * 1e4) / 1e4
  if (unit === 's') return Math.round(num * 1000 * 1e4) / 1e4
  return num
}

function resolveBoxShorthandLite(
  props: Record<string, string>,
  shorthand: 'padding' | 'margin',
  side: 'top' | 'right' | 'bottom' | 'left'
): string | undefined {
  const axis = side === 'left' || side === 'right' ? `${shorthand}-inline` : `${shorthand}-block`
  if (props[axis]) {
    const parts = props[axis]!.trim().split(/\s+/)
    return side === 'right' || side === 'bottom' ? (parts[1] ?? parts[0]) : parts[0]
  }
  const raw = props[shorthand]
  if (!raw) return undefined
  const parts = raw.trim().split(/\s+/)
  if (parts.length === 1) return parts[0]
  if (parts.length === 2) return side === 'top' || side === 'bottom' ? parts[0] : parts[1]
  if (parts.length === 3) {
    if (side === 'top') return parts[0]
    if (side === 'bottom') return parts[2]
    return parts[1]
  }
  const idx = side === 'top' ? 0 : side === 'right' ? 1 : side === 'bottom' ? 2 : 3
  return parts[idx]
}

function lookupPropLite(props: Record<string, string>, prop: string): string | undefined {
  const cssProp = camelToKebabLite(prop)
  if (cssProp in props) return props[cssProp]
  const m = cssProp.match(/^(padding|margin)-(top|right|bottom|left)$/)
  if (m) {
    return resolveBoxShorthandLite(
      props,
      m[1] as 'padding' | 'margin',
      m[2] as 'top' | 'right' | 'bottom' | 'left'
    )
  }
  return undefined
}

export interface LiteStaticAtom<P extends string = string, V extends string = string> {
  readonly [CSSTS_STATIC_ATOM_SYMBOL]: true
  readonly className: string
  readonly property: P
  readonly camelProperty: string
  readonly value: V
  readonly px: number | null
  readonly num: number | null
  readonly unit: string | null
  readonly variantKey: string
  readonly conflictKey: string
  readonly isStatic: true
  readonly readonly: true
  toString(): string
  [Symbol.toPrimitive](hint: string): string
}

export type StaticCssEntry = readonly [
  className: string,
  property: string,
  value: string,
  variantKey?: string,
]

interface StaticInternalEntry {
  readonly kind: 'atom' | 'raw'
  readonly className: string
  readonly conflictKey: string | null
  readonly variantKey: string
  readonly property: string | null
  readonly value: string | null
}

export interface LiteStaticStyle {
  readonly [CSSTS_STYLE_SYMBOL]: true
  readonly className: string
  readonly classes: readonly string[]
  readonly props: Readonly<Record<string, string>>
  readonly variants: Readonly<Record<string, Readonly<Record<string, string>>>>
  readonly isStatic: true
  get(prop: string): string | undefined
  getNumber(prop: string, rootFontSize?: number): number | undefined
  getVariant(variantQuery: string, prop: string): string | undefined
  has(prop: string): boolean
  toString(): string
  [Symbol.toPrimitive](hint: string): string
}

export type LiteStaticInput =
  | LiteStaticStyle
  | LiteStaticAtom
  | Record<string, string | boolean | number | null | undefined>
  | string
  | false
  | null
  | undefined
  | readonly LiteStaticInput[]

export function defineStaticAtom<P extends string = string, V extends string = string>(
  property: P,
  value: V,
  className?: string,
  variantKey = ''
): LiteStaticAtom<P, V> {
  const cssProp = camelToKebabLite(property) as P
  const safeVal = value.trim() as V
  const cls = className ?? `cssts-${cssProp}_${safeVal.replace(/[^a-zA-Z0-9_-]/g, '_')}`
  const conflictKey = variantKey ? `${variantKey}:${cssProp}` : cssProp
  const numMatch = safeVal.match(/^([+-]?(?:\d+\.?\d*|\.\d+))([a-z%]*)$/i)
  const num = numMatch && Number.isFinite(Number(numMatch[1])) ? Number(numMatch[1]) : null
  const unit = numMatch && numMatch[2] ? numMatch[2].toLowerCase() : null
  const pxVal = parseCssNumberLite(safeVal)

  const obj: Record<string, unknown> = {}
  if (!FORBIDDEN_KEYS.has(cls)) {
    obj[cls] = conflictKey
  }
  Object.defineProperties(obj, {
    [CSSTS_STATIC_ATOM_SYMBOL]: { value: true, enumerable: false },
    className: { value: cls, enumerable: false },
    property: { value: cssProp, enumerable: false },
    camelProperty: { value: kebabToCamelLite(cssProp), enumerable: false },
    value: { value: safeVal, enumerable: false },
    px: { value: pxVal !== undefined ? pxVal : null, enumerable: false },
    num: { value: num, enumerable: false },
    unit: { value: unit, enumerable: false },
    variantKey: { value: variantKey, enumerable: false },
    conflictKey: { value: conflictKey, enumerable: false },
    isStatic: { value: true, enumerable: false },
    readonly: { value: true, enumerable: false },
    toString: { enumerable: false, value: () => cls },
    [Symbol.toPrimitive]: { enumerable: false, value: () => cls },
  })
  return Object.freeze(obj) as unknown as LiteStaticAtom<P, V>
}

function evictStaticConflicts(map: Map<string, StaticInternalEntry>, variantKey: string, cssProp: string): void {
  const conflicts = STATIC_SHORTHAND_CONFLICTS[cssProp]
  if (!conflicts) return
  for (const longhand of conflicts) {
    map.delete(variantKey ? `${variantKey}:${longhand}` : longhand)
  }
}

function buildLiteStyle(entryMap: Map<string, StaticInternalEntry>): LiteStaticStyle {
  const entries = Array.from(entryMap.values())
  const baseProps: Record<string, string> = Object.create(null)
  const variantProps: Record<string, Record<string, string>> = Object.create(null)
  const classes: string[] = []
  const styleObj: Record<string, unknown> = {}

  for (const e of entries) {
    classes.push(e.className)
    if (!FORBIDDEN_KEYS.has(e.className)) {
      styleObj[e.className] = e.conflictKey ?? true
    }
    if (e.kind === 'atom' && e.property && e.value !== null) {
      if (!e.variantKey) {
        baseProps[e.property] = e.value
      } else {
        if (!variantProps[e.variantKey]) variantProps[e.variantKey] = Object.create(null)
        variantProps[e.variantKey]![e.property] = e.value
      }
    }
  }

  const frozenProps = Object.freeze({ ...baseProps })
  const frozenVariants: Record<string, Readonly<Record<string, string>>> = {}
  for (const [vk, map] of Object.entries(variantProps)) {
    frozenVariants[vk] = Object.freeze({ ...map })
  }
  const frozenVariantsObj = Object.freeze(frozenVariants)
  const frozenClasses = Object.freeze(classes)
  const classNameStr = classes.join(' ')

  Object.defineProperties(styleObj, {
    [CSSTS_STYLE_SYMBOL]: { value: true, enumerable: false },
    [CSSTS_INTERNAL_SYMBOL]: { value: { entries }, enumerable: false },
    className: { value: classNameStr, enumerable: false },
    classes: { value: frozenClasses, enumerable: false },
    props: { value: frozenProps, enumerable: false },
    variants: { value: frozenVariantsObj, enumerable: false },
    isStatic: { value: true, enumerable: false },
    get: {
      enumerable: false,
      value: (prop: string) => lookupPropLite(baseProps, prop),
    },
    getNumber: {
      enumerable: false,
      value: (prop: string, rootFontSize = 16) => parseCssNumberLite(lookupPropLite(baseProps, prop), rootFontSize),
    },
    getVariant: {
      enumerable: false,
      value: (variantQuery: string, prop: string) => {
        const norm = variantQuery
          .trim()
          .split(':')
          .map(p => (p.startsWith('$') || p.includes('[') ? p : `$${p}`))
          .join(':')
        const bucket = variantProps[norm]
        return bucket ? lookupPropLite(bucket, prop) : undefined
      },
    },
    has: {
      enumerable: false,
      value: (prop: string) => lookupPropLite(baseProps, prop) !== undefined,
    },
    toString: { enumerable: false, value: () => classNameStr },
    [Symbol.toPrimitive]: { enumerable: false, value: () => classNameStr },
  })
  return Object.freeze(styleObj) as unknown as LiteStaticStyle
}

export function staticCss(entries: readonly StaticCssEntry[]): LiteStaticStyle {
  const map = new Map<string, StaticInternalEntry>()
  for (const entry of entries) {
    const [cls, rawProp, rawVal, rawVariant = ''] = entry
    const cssProp = camelToKebabLite(rawProp)
    const conflictKey = rawVariant ? `${rawVariant}:${cssProp}` : cssProp
    evictStaticConflicts(map, rawVariant, cssProp)
    map.delete(conflictKey)
    map.set(conflictKey, {
      kind: 'atom',
      className: cls,
      conflictKey,
      variantKey: rawVariant,
      property: cssProp,
      value: rawVal,
    })
  }
  return buildLiteStyle(map)
}

interface MemoNode {
  next: WeakMap<object, MemoNode>
  result?: LiteStaticStyle
}
const mergeMemoRoot: MemoNode = { next: new WeakMap() }

function isCacheableObject(v: unknown): v is object {
  if (!v || typeof v !== 'object') return false
  const rec = v as Record<symbol, unknown>
  return rec[CSSTS_STYLE_SYMBOL] === true || rec[CSSTS_STATIC_ATOM_SYMBOL] === true
}

function ingestLite(input: LiteStaticInput, map: Map<string, StaticInternalEntry>): void {
  if (!input) return
  if (typeof input === 'string') {
    for (const token of input.trim().split(/\s+/)) {
      if (!token) continue
      const k = `raw:${token}`
      map.delete(k)
      map.set(k, { kind: 'raw', className: token, conflictKey: null, variantKey: '', property: null, value: null })
    }
    return
  }
  if (Array.isArray(input)) {
    for (const item of input) ingestLite(item, map)
    return
  }
  const rec = input as Record<symbol | string, unknown>
  if (rec[CSSTS_STATIC_ATOM_SYMBOL] === true) {
    const atom = input as LiteStaticAtom
    evictStaticConflicts(map, atom.variantKey, atom.property)
    map.delete(atom.conflictKey)
    map.set(atom.conflictKey, {
      kind: 'atom',
      className: atom.className,
      conflictKey: atom.conflictKey,
      variantKey: atom.variantKey,
      property: atom.property,
      value: atom.value,
    })
    return
  }
  if (rec[CSSTS_STYLE_SYMBOL] === true) {
    const internal = rec[CSSTS_INTERNAL_SYMBOL] as { entries: readonly StaticInternalEntry[] } | undefined
    if (internal) {
      for (const e of internal.entries) {
        if (e.kind === 'atom' && e.conflictKey && e.property) {
          evictStaticConflicts(map, e.variantKey, e.property)
          map.delete(e.conflictKey)
          map.set(e.conflictKey, e)
        } else {
          const k = `raw:${e.className}`
          map.delete(k)
          map.set(k, e)
        }
      }
      return
    }
  }
  for (const [cls, val] of Object.entries(rec)) {
    if (FORBIDDEN_KEYS.has(cls) || !val) continue
    if (typeof val === 'string') {
      const colonIdx = val.lastIndexOf(':')
      const variantKey = colonIdx > 0 ? val.slice(0, colonIdx) : ''
      const cssProp = colonIdx > 0 ? val.slice(colonIdx + 1) : val
      evictStaticConflicts(map, variantKey, cssProp)
      map.delete(val)
      map.set(val, { kind: 'atom', className: cls, conflictKey: val, variantKey, property: cssProp, value: null })
    } else {
      const k = `raw:${cls}`
      map.delete(k)
      map.set(k, { kind: 'raw', className: cls, conflictKey: null, variantKey: '', property: null, value: null })
    }
  }
}

/**
 * WeakMap-memoized static style merger: when given immutable `staticCss` / `defineStaticAtom`
 * references, returns the exact same frozen instance in O(1) — zero GC & zero child re-renders.
 */
export function mergeStatic(...inputs: LiteStaticInput[]): LiteStaticStyle {
  const nonEmpty: LiteStaticInput[] = []
  let allCacheable = true
  for (const input of inputs) {
    if (!input) continue
    nonEmpty.push(input)
    if (!isCacheableObject(input)) allCacheable = false
  }
  if (nonEmpty.length === 1 && (nonEmpty[0] as Record<symbol, unknown>)[CSSTS_STYLE_SYMBOL] === true) {
    return nonEmpty[0] as LiteStaticStyle
  }
  if (allCacheable && nonEmpty.length > 0) {
    let node = mergeMemoRoot
    for (const item of nonEmpty as object[]) {
      let child = node.next.get(item)
      if (!child) {
        child = { next: new WeakMap() }
        node.next.set(item, child)
      }
      node = child
    }
    if (node.result) return node.result
    const map = new Map<string, StaticInternalEntry>()
    for (const item of nonEmpty) ingestLite(item, map)
    const built = buildLiteStyle(map)
    node.result = built
    return built
  }
  const map = new Map<string, StaticInternalEntry>()
  for (const item of nonEmpty) ingestLite(item, map)
  return buildLiteStyle(map)
}

export function cxStatic(...inputs: LiteStaticInput[]): string {
  return mergeStatic(...inputs).className
}
