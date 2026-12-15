/**
 * CSSTS v2 Core Style Engine: Bidirectional TS <-> CSS Styles
 *
 * Every `CsstsStyle` created via `css(...)` or `compose(...)` is simultaneously:
 * 1. A valid Vue `:class` / OVS `class` object (enumerable keys are ONLY atomic class names)
 * 2. A stringifiable class list (`String(style)` / `style.className`) for HTML / React / `cn()`
 * 3. A deeply introspectable, immutable TypeScript value:
 *    - `style.get('paddingInline')` -> `'16px'`
 *    - `style.getNumber('height')` -> `36`
 *    - `style.getVariant('hover', 'backgroundColor')` -> `'color-mix(...)'`
 *    - `style.props`, `style.variants`, `style.toInlineStyle()`
 *    - `style.extend(...)`, `style.pick(...)`, `style.omit(...)`, `style.withVars(...)`
 */

import { isStaticAtom, type StaticAtom } from './atoms'
import {
  CSS_PROPERTY_ALIASES,
  CSS_PROPERTY_NAME_MAP,
  SHORTHAND_CONFLICT_MAP,
  UNITLESS_PROPERTIES,
  resolveCssPropertyNames,
  type CssPropertyAtomName,
} from './properties'
import {
  assertSafeCssVarName,
  assertSafeSelectorFragment,
  hashFNV1a,
  isForbiddenKey,
} from './security'
import { defaultSheet, type CompiledAtomRule, type CsstsStylesheet } from './sheet'
import {
  parseCssNumber,
  serializeCssValue,
  type CssValueInput,
} from './values'
import {
  MAP_VARIANT_KEYS,
  STATIC_VARIANTS,
  buildMapVariantTransform,
  compileVariantChain,
  normalizeVariantQuery,
  type StaticVariantKey,
  type VariantTransform,
} from './variants'

export const CSSTS_STYLE_SYMBOL = Symbol.for('cssts.style')
const CSSTS_INTERNAL_SYMBOL = Symbol.for('cssts.style.internal')

const RESERVED_STYLE_KEYS = new Set([
  'get',
  'getNumber',
  'getVariant',
  'has',
  'props',
  'variants',
  'className',
  'classes',
  'css',
  'isStatic',
  'extend',
  'pick',
  'omit',
  'withVars',
  'toClassObject',
  'toInlineStyle',
  'toString',
  'valueOf',
])

export type ErgonomicAliasKey = keyof typeof CSS_PROPERTY_ALIASES

export type CssCustomPropertyMap = {
  [K in `--${string}`]?: CssValueInput | null | false
}

export type BaseStyleProperties = {
  [K in CssPropertyAtomName]?: CssValueInput | null | false
} & {
  [K in ErgonomicAliasKey]?: CssValueInput | null | false
} & CssCustomPropertyMap

export type VariantStyleBlocks = {
  [K in StaticVariantKey]?: StyleObject
} & {
  $data?: Record<string, StyleObject>
  $aria?: Record<string, StyleObject>
  $has?: Record<string, StyleObject>
  $not?: Record<string, StyleObject>
  $where?: Record<string, StyleObject>
  $media?: Record<string, StyleObject>
  $container?: Record<string, StyleObject>
  $selectors?: Record<string, StyleObject>
}

export type StyleObject = BaseStyleProperties & VariantStyleBlocks

export type CssClassRecord = {
  [key: string]: undefined | null | string | boolean | number
}

export type StyleInput =
  | CsstsStyle
  | StaticAtom
  | StyleObject
  | CssClassRecord
  | string
  | false
  | null
  | undefined
  | readonly StyleInput[]

export type CssClassInput =
  | CsstsStyle
  | StaticAtom
  | CssClassRecord
  | string
  | string[]
  | CssClassInput[]
  | false
  | undefined
  | null

export interface ClassObject {
  [key: string]: string | true
}

interface InternalEntry {
  readonly kind: 'atom' | 'raw'
  readonly className: string
  readonly conflictKey: string | null
  readonly variantKey: string
  readonly property: string | null
  readonly value: string | null
  readonly cssRule: string | null
  readonly atom?: CompiledAtomRule
}

interface StyleInternalState {
  readonly entries: readonly InternalEntry[]
  readonly baseProps: Readonly<Record<string, string>>
  readonly variantProps: Readonly<Record<string, Readonly<Record<string, string>>>>
  readonly sheet: CsstsStylesheet
}

export interface CsstsStyle {
  readonly [CSSTS_STYLE_SYMBOL]: true
  readonly isStatic: boolean
  readonly className: string
  readonly classes: readonly string[]
  readonly props: Readonly<Record<string, string>>
  readonly variants: Readonly<Record<string, Readonly<Record<string, string>>>>
  readonly css: string
  get(prop: string): string | undefined
  getNumber(prop: string, rootFontSize?: number): number | undefined
  getVariant(variantQuery: string, prop: string): string | undefined
  has(prop: string): boolean
  extend(...inputs: StyleInput[]): CsstsStyle
  pick(...props: string[]): CsstsStyle
  omit(...props: string[]): CsstsStyle
  withVars(vars: Record<string, CssValueInput>): CsstsStyle
  toClassObject(): ClassObject
  toInlineStyle(): Record<string, string>
  toString(): string
  [Symbol.toPrimitive](hint: string): string
}

export function isCsstsStyle(value: unknown): value is CsstsStyle {
  return Boolean(
    value &&
      typeof value === 'object' &&
      (value as Record<symbol, unknown>)[CSSTS_STYLE_SYMBOL] === true
  )
}

function getInternal(style: CsstsStyle): StyleInternalState {
  return (style as unknown as Record<symbol, StyleInternalState>)[CSSTS_INTERNAL_SYMBOL]!
}

function splitBoxShorthand(value: string): [string, string, string, string] | null {
  const parts = value.trim().split(/\s+/)
  if (parts.length === 1) return [parts[0]!, parts[0]!, parts[0]!, parts[0]!]
  if (parts.length === 2) return [parts[0]!, parts[1]!, parts[0]!, parts[1]!]
  if (parts.length === 3) return [parts[0]!, parts[1]!, parts[2]!, parts[1]!]
  if (parts.length === 4) return [parts[0]!, parts[1]!, parts[2]!, parts[3]!]
  return null
}

function resolvePropFromMap(map: Readonly<Record<string, string>>, queryProp: string): string | undefined {
  const resolvedList = resolveCssPropertyNames(queryProp)
  const target = resolvedList[0]
  if (!target) return undefined
  if (target in map) return map[target]

  // Smart fallback for box shorthands (padding/margin top/right/bottom/left/inline/block)
  const boxMatch = target.match(/^(padding|margin)-(top|right|bottom|left|inline|block)$/)
  if (boxMatch) {
    const base = boxMatch[1]!
    const side = boxMatch[2]!
    if (side === 'left' || side === 'right') {
      const inlineVal = map[`${base}-inline`]
      if (inlineVal !== undefined) {
        const parts = inlineVal.trim().split(/\s+/)
        return side === 'left' ? parts[0] : (parts[1] ?? parts[0])
      }
    }
    if (side === 'top' || side === 'bottom') {
      const blockVal = map[`${base}-block`]
      if (blockVal !== undefined) {
        const parts = blockVal.trim().split(/\s+/)
        return side === 'top' ? parts[0] : (parts[1] ?? parts[0])
      }
    }
    const shortVal = map[base]
    if (shortVal !== undefined) {
      const box = splitBoxShorthand(shortVal)
      if (box) {
        if (side === 'top') return box[0]
        if (side === 'right') return box[1]
        if (side === 'bottom') return box[2]
        if (side === 'left') return box[3]
        if (side === 'block') return box[0] === box[2] ? box[0] : `${box[0]} ${box[2]}`
        if (side === 'inline') return box[1] === box[3] ? box[1] : `${box[1]} ${box[3]}`
      }
    }
  }

  return undefined
}

function kebabToCamel(prop: string): string {
  if (prop.startsWith('--')) return prop
  return prop.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())
}

function evictConflictingKeys(
  entryMap: Map<string, InternalEntry>,
  variantKey: string,
  cssProp: string
): void {
  const conflicts = SHORTHAND_CONFLICT_MAP[cssProp]
  if (!conflicts) return
  for (const longhand of conflicts) {
    const conflictKey = variantKey ? `${variantKey}:${longhand}` : longhand
    entryMap.delete(conflictKey)
  }
}

function isLikelyStyleObject(obj: Record<string, unknown>): boolean {
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined || val === null || val === false) continue
    if (key.startsWith('$') || key.startsWith('--')) return true
    if (key in CSS_PROPERTY_ALIASES || key in CSS_PROPERTY_NAME_MAP) {
      // Legacy ClassRecord has boolean `true` or CSS property string values on class-name keys;
      // StyleObject keys are camelCase CSS props or aliases with non-boolean values (or strings/numbers/CssUnit)
      if (typeof val !== 'boolean') return true
    }
  }
  return false
}

function compileStyleObjectIntoMap(
  obj: StyleObject,
  variantChain: VariantTransform[],
  entryMap: Map<string, InternalEntry>,
  sheet: CsstsStylesheet
): void {
  const compiledVariant = compileVariantChain(variantChain)

  for (const [rawKey, rawVal] of Object.entries(obj)) {
    if (isForbiddenKey(rawKey)) continue
    if (rawVal === undefined || rawVal === null || rawVal === false) continue

    // Static variant block ($hover, $dark, $md, $svg, ...)
    const staticVariant = (STATIC_VARIANTS as Record<string, VariantTransform>)[rawKey]
    if (staticVariant) {
      if (typeof rawVal === 'object') {
        const nextChain = [...variantChain, staticVariant]
        compileStyleObjectIntoMap(rawVal as StyleObject, nextChain, entryMap, sheet)
      }
      continue
    }

    // Parameterized map variant ($data, $aria, $has, $not, $where, $media, $container, $selectors)
    if (MAP_VARIANT_KEYS.has(rawKey)) {
      if (typeof rawVal === 'object') {
        for (const [condition, nested] of Object.entries(rawVal as Record<string, StyleObject>)) {
          if (isForbiddenKey(condition) || !nested || typeof nested !== 'object') continue
          const transform = buildMapVariantTransform(rawKey, condition)
          compileStyleObjectIntoMap(nested, [...variantChain, transform], entryMap, sheet)
        }
      }
      continue
    }

    // Standard CSS property, ergonomic alias, or CSS custom property
    const cssProps = resolveCssPropertyNames(rawKey)
    for (const cssProp of cssProps) {
      const unitless = UNITLESS_PROPERTIES.has(cssProp)
      const serialized = serializeCssValue(rawVal as CssValueInput, unitless)
      const atom = sheet.registerAtom(cssProp, serialized, compiledVariant)

      // Shorthand applied later evicts previously set longhands in the same variant scope
      evictConflictingKeys(entryMap, compiledVariant.key, cssProp)

      // Delete & re-set to preserve latest-wins ordering in Map iteration
      entryMap.delete(atom.conflictKey)
      entryMap.set(atom.conflictKey, {
        kind: 'atom',
        className: atom.className,
        conflictKey: atom.conflictKey,
        variantKey: compiledVariant.key,
        property: atom.property,
        value: atom.value,
        cssRule: atom.cssRule,
        atom,
      })
    }
  }
}

function ingestInputIntoMap(
  input: StyleInput,
  entryMap: Map<string, InternalEntry>,
  sheet: CsstsStylesheet
): void {
  if (!input) return

  if (typeof input === 'string') {
    const tokens = input.trim().split(/\s+/)
    for (const token of tokens) {
      if (!token) continue
      const mapKey = `raw:${token}`
      entryMap.delete(mapKey)
      entryMap.set(mapKey, {
        kind: 'raw',
        className: token,
        conflictKey: null,
        variantKey: '',
        property: null,
        value: null,
        cssRule: null,
      })
    }
    return
  }

  if (Array.isArray(input)) {
    for (const item of input) {
      ingestInputIntoMap(item, entryMap, sheet)
    }
    return
  }

  if (isStaticAtom(input)) {
    evictConflictingKeys(entryMap, input.variantKey, input.property)
    entryMap.delete(input.conflictKey)
    entryMap.set(input.conflictKey, {
      kind: 'atom',
      className: input.className,
      conflictKey: input.conflictKey,
      variantKey: input.variantKey,
      property: input.property,
      value: input.value,
      cssRule: null,
    })
    return
  }

  if (isCsstsStyle(input)) {
    const internal = getInternal(input)
    for (const entry of internal.entries) {
      if (entry.kind === 'atom' && entry.conflictKey && entry.property) {
        evictConflictingKeys(entryMap, entry.variantKey, entry.property)
        entryMap.delete(entry.conflictKey)
        entryMap.set(entry.conflictKey, entry)
      } else {
        const mapKey = `raw:${entry.className}`
        entryMap.delete(mapKey)
        entryMap.set(mapKey, entry)
      }
    }
    return
  }

  if (typeof input === 'object') {
    const record = input as Record<string, unknown>
    if (isLikelyStyleObject(record)) {
      compileStyleObjectIntoMap(record as StyleObject, [], entryMap, sheet)
    } else {
      // Legacy CssClassRecord: { 'color_red': 'color', 'btn': true }
      for (const [className, rawVal] of Object.entries(record)) {
        if (isForbiddenKey(className)) continue
        const prop = normalizeLegacyValue(rawVal)
        if (prop === undefined) continue
        if (prop !== null) {
          const colonIdx = prop.lastIndexOf(':')
          const variantKey = colonIdx > 0 ? prop.slice(0, colonIdx) : ''
          const cssProp = colonIdx > 0 ? prop.slice(colonIdx + 1) : prop
          evictConflictingKeys(entryMap, variantKey, cssProp)
          entryMap.delete(prop)
          entryMap.set(prop, {
            kind: 'atom',
            className,
            conflictKey: prop,
            variantKey,
            property: cssProp,
            value: null,
            cssRule: null,
          })
        } else {
          const mapKey = `raw:${className}`
          entryMap.delete(mapKey)
          entryMap.set(mapKey, {
            kind: 'raw',
            className,
            conflictKey: null,
            variantKey: '',
            property: null,
            value: null,
            cssRule: null,
          })
        }
      }
    }
  }
}

function buildCsstsStyle(
  entryMap: Map<string, InternalEntry>,
  sheet: CsstsStylesheet,
  isStatic = false
): CsstsStyle {
  const entries = Array.from(entryMap.values())
  const baseProps: Record<string, string> = Object.create(null)
  const variantPropsMutable: Record<string, Record<string, string>> = Object.create(null)
  const classes: string[] = []
  const cssLines: string[] = []

  const styleObj: Record<string, unknown> = {}

  for (const entry of entries) {
    classes.push(entry.className)
    if (entry.cssRule) cssLines.push(entry.cssRule)
    if (!RESERVED_STYLE_KEYS.has(entry.className) && !isForbiddenKey(entry.className)) {
      styleObj[entry.className] = entry.conflictKey ?? true
    }
    if (entry.property && entry.value !== null) {
      if (!entry.variantKey) {
        baseProps[entry.property] = entry.value
      } else {
        if (!variantPropsMutable[entry.variantKey]) {
          variantPropsMutable[entry.variantKey] = Object.create(null)
        }
        variantPropsMutable[entry.variantKey]![entry.property] = entry.value
      }
    }
  }

  const frozenBaseProps = Object.freeze({ ...baseProps })
  const frozenVariantProps: Record<string, Readonly<Record<string, string>>> = {}
  for (const [vk, map] of Object.entries(variantPropsMutable)) {
    frozenVariantProps[vk] = Object.freeze({ ...map })
  }
  Object.freeze(frozenVariantProps)

  const frozenClasses = Object.freeze(classes)
  const classNameStr = classes.join(' ')
  const cssStr = cssLines.join('\n')

  const internalState: StyleInternalState = Object.freeze({
    entries: Object.freeze(entries),
    baseProps: frozenBaseProps,
    variantProps: frozenVariantProps,
    sheet,
  })

  const api: PropertyDescriptorMap = {
    [CSSTS_STYLE_SYMBOL]: { value: true, enumerable: false },
    [CSSTS_INTERNAL_SYMBOL]: { value: internalState, enumerable: false },
    isStatic: { value: isStatic, enumerable: false },
    className: { value: classNameStr, enumerable: false },
    classes: { value: frozenClasses, enumerable: false },
    props: { value: frozenBaseProps, enumerable: false },
    variants: { value: frozenVariantProps, enumerable: false },
    css: { value: cssStr, enumerable: false },
    get: {
      enumerable: false,
      value(prop: string): string | undefined {
        return resolvePropFromMap(frozenBaseProps, prop)
      },
    },
    getNumber: {
      enumerable: false,
      value(prop: string, rootFontSize = 16): number | undefined {
        const val = resolvePropFromMap(frozenBaseProps, prop)
        return parseCssNumber(val, rootFontSize)
      },
    },
    getVariant: {
      enumerable: false,
      value(variantQuery: string, prop: string): string | undefined {
        const normalized = normalizeVariantQuery(variantQuery)
        const map = frozenVariantProps[normalized]
        if (!map) return undefined
        return resolvePropFromMap(map, prop)
      },
    },
    has: {
      enumerable: false,
      value(prop: string): boolean {
        return resolvePropFromMap(frozenBaseProps, prop) !== undefined
      },
    },
    extend: {
      enumerable: false,
      value(...inputs: StyleInput[]): CsstsStyle {
        return cssWithSheet(sheet, styleObj as unknown as CsstsStyle, ...inputs)
      },
    },
    pick: {
      enumerable: false,
      value(...props: string[]): CsstsStyle {
        const wanted = new Set<string>()
        for (const p of props) {
          for (const resolved of resolveCssPropertyNames(p)) wanted.add(resolved)
        }
        const next = new Map<string, InternalEntry>()
        for (const entry of entries) {
          if (entry.property && wanted.has(entry.property)) {
            next.set(entry.conflictKey ?? `raw:${entry.className}`, entry)
          }
        }
        return buildCsstsStyle(next, sheet)
      },
    },
    omit: {
      enumerable: false,
      value(...props: string[]): CsstsStyle {
        const excluded = new Set<string>()
        for (const p of props) {
          for (const resolved of resolveCssPropertyNames(p)) excluded.add(resolved)
        }
        const next = new Map<string, InternalEntry>()
        for (const entry of entries) {
          if (entry.property && excluded.has(entry.property)) continue
          next.set(entry.conflictKey ?? `raw:${entry.className}`, entry)
        }
        return buildCsstsStyle(next, sheet)
      },
    },
    withVars: {
      enumerable: false,
      value(vars: Record<string, CssValueInput>): CsstsStyle {
        const patch: Record<string, CssValueInput> = {}
        for (const [k, v] of Object.entries(vars)) {
          const name = assertSafeCssVarName(k.startsWith('--') ? k : `--${k}`)
          patch[name] = v
        }
        return cssWithSheet(sheet, styleObj as unknown as CsstsStyle, patch as StyleObject)
      },
    },
    toClassObject: {
      enumerable: false,
      value(): ClassObject {
        const out: ClassObject = {}
        for (const entry of entries) {
          out[entry.className] = entry.conflictKey ?? true
        }
        return out
      },
    },
    toInlineStyle: {
      enumerable: false,
      value(): Record<string, string> {
        const out: Record<string, string> = {}
        for (const [prop, val] of Object.entries(frozenBaseProps)) {
          out[kebabToCamel(prop)] = val
        }
        return out
      },
    },
    toString: {
      enumerable: false,
      value(): string {
        return classNameStr
      },
    },
    [Symbol.toPrimitive]: {
      enumerable: false,
      value(): string {
        return classNameStr
      },
    },
  }

  Object.defineProperties(styleObj, api)
  return Object.freeze(styleObj) as unknown as CsstsStyle
}

export type StaticCssEntry =
  | readonly [className: string, property: string, value: string, variantKey?: string]
  | StaticAtom
  | CsstsStyle

/**
 * Zero-DOM-injection factory for compile-time extracted static CSS blocks (`static css { ... }`
 * or auto-analyzed static `css { ... }`).
 *
 * CSS rules are already emitted to static `virtual:cssts.css` at build time, so calling
 * `staticCss(...)` performs ZERO stylesheet writes while preserving full bidirectional TS
 * introspection (`style.get()`, `style.getNumber()`, `style.getVariant()`, `style.extend()`).
 */
export function staticCss(
  entries: readonly StaticCssEntry[],
  sheet: CsstsStylesheet = defaultSheet
): CsstsStyle {
  const entryMap = new Map<string, InternalEntry>()
  for (const item of entries) {
    if (!item) continue
    if (Array.isArray(item)) {
      const [className, property, value, rawVariant = ''] = item
      const variantKey = rawVariant ? normalizeVariantQuery(rawVariant) : ''
      const resolvedProp = resolveCssPropertyNames(property)[0] ?? property
      const conflictKey = variantKey ? `${variantKey}:${resolvedProp}` : resolvedProp
      evictConflictingKeys(entryMap, variantKey, resolvedProp)
      entryMap.delete(conflictKey)
      entryMap.set(conflictKey, {
        kind: 'atom',
        className,
        conflictKey,
        variantKey,
        property: resolvedProp,
        value,
        cssRule: null,
      })
    } else if (isStaticAtom(item) || isCsstsStyle(item)) {
      ingestInputIntoMap(item, entryMap, sheet)
    }
  }
  return buildCsstsStyle(entryMap, sheet, true)
}

export function cssWithSheet(sheet: CsstsStylesheet, ...inputs: StyleInput[]): CsstsStyle {
  const entryMap = new Map<string, InternalEntry>()
  for (const input of inputs) {
    ingestInputIntoMap(input, entryMap, sheet)
  }
  return buildCsstsStyle(entryMap, sheet)
}

/**
 * Primary CSSTS v2 style creator & composer.
 * Accepts typed StyleObjects, other CsstsStyle values, raw class strings, or nested arrays.
 */
export function css(...inputs: StyleInput[]): CsstsStyle {
  return cssWithSheet(defaultSheet, ...inputs)
}

/**
 * Semantic alias for composing multiple styles & conditional overrides.
 */
export function compose(...inputs: StyleInput[]): CsstsStyle {
  return cssWithSheet(defaultSheet, ...inputs)
}

/**
 * Combines CSSTS styles, legacy class objects, and raw class strings into a clean class string.
 */
export function cx(...inputs: StyleInput[]): string {
  return cssWithSheet(defaultSheet, ...inputs).className
}

function normalizeLegacyValue(val: unknown): undefined | null | string {
  if (val === undefined) return undefined
  if (val === null) return null
  if (typeof val === 'string') return val
  if (typeof val === 'boolean') return val ? null : undefined
  if (typeof val === 'number') return val !== 0 ? null : undefined
  return undefined
}

/**
 * Backwards-compatible & v2-upgraded `merge()`:
 * - Accepts legacy `{ 'color_red': 'color' }`, v2 `CsstsStyle`, strings, and nested arrays.
 * - Resolves same-property conflicts AND shorthand -> longhand evictions within the same variant scope.
 */
export function merge(...args: CssClassInput[]): ClassObject {
  const map = new Map<string, { className: string; property: string | null }>()

  const evictInMerge = (conflictKey: string) => {
    const colonIdx = conflictKey.lastIndexOf(':')
    const variantKey = colonIdx > 0 ? conflictKey.slice(0, colonIdx) : ''
    const cssProp = colonIdx > 0 ? conflictKey.slice(colonIdx + 1) : conflictKey
    const conflicts = SHORTHAND_CONFLICT_MAP[cssProp]
    if (!conflicts) return
    for (const longhand of conflicts) {
      map.delete(variantKey ? `${variantKey}:${longhand}` : longhand)
    }
  }

  const process = (value: CssClassInput): void => {
    if (!value) return
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (!trimmed) return
      for (const token of trimmed.split(/\s+/)) {
        map.delete(token)
        map.set(token, { className: token, property: null })
      }
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) process(item)
      return
    }
    if (isCsstsStyle(value)) {
      const internal = getInternal(value)
      for (const entry of internal.entries) {
        if (entry.conflictKey) {
          evictInMerge(entry.conflictKey)
          map.delete(entry.conflictKey)
          map.set(entry.conflictKey, { className: entry.className, property: entry.conflictKey })
        } else {
          map.delete(entry.className)
          map.set(entry.className, { className: entry.className, property: null })
        }
      }
      return
    }
    if (typeof value === 'object') {
      for (const [className, val] of Object.entries(value)) {
        if (isForbiddenKey(className)) continue
        const property = normalizeLegacyValue(val)
        if (property === undefined) continue
        if (property !== null) {
          evictInMerge(property)
          map.delete(property)
          map.set(property, { className, property })
        } else {
          map.delete(className)
          map.set(className, { className, property: null })
        }
      }
    }
  }

  for (const arg of args) process(arg)

  const result: ClassObject = {}
  for (const { className, property } of map.values()) {
    result[className] = property !== null ? property : true
  }
  return result
}

export type KeyframeMap = Record<string, BaseStyleProperties>

/**
 * Defines a typed `@keyframes` animation in TS, registers it on the CSSTS sheet,
 * and returns the deterministic animation name for use in `css({ animation: ... })`.
 */
export function keyframes(
  nameOrFrames: string | KeyframeMap,
  maybeFrames?: KeyframeMap,
  sheet: CsstsStylesheet = defaultSheet
): string {
  const frames = typeof nameOrFrames === 'string' ? maybeFrames : nameOrFrames
  if (!frames || typeof frames !== 'object') {
    throw new Error('[cssts] keyframes() requires a frame map')
  }

  const blockStrings: string[] = []
  for (const [stop, decls] of Object.entries(frames)) {
    if (isForbiddenKey(stop)) continue
    const safeStop = assertSafeSelectorFragment(stop)
    const propStrings: string[] = []
    for (const [propKey, rawVal] of Object.entries(decls)) {
      if (isForbiddenKey(propKey) || rawVal === undefined || rawVal === null || rawVal === false) {
        continue
      }
      for (const cssProp of resolveCssPropertyNames(propKey)) {
        const serialized = serializeCssValue(
          rawVal as CssValueInput,
          UNITLESS_PROPERTIES.has(cssProp)
        )
        propStrings.push(`${cssProp}: ${serialized};`)
      }
    }
    if (propStrings.length > 0) {
      blockStrings.push(`${safeStop} { ${propStrings.join(' ')} }`)
    }
  }

  const framesCss = blockStrings.join(' ')
  const animName =
    typeof nameOrFrames === 'string'
      ? `${sheet.getPrefix()}kf-${nameOrFrames.replace(/[^a-zA-Z0-9_-]/g, '-')}`
      : `${sheet.getPrefix()}kf-${hashFNV1a(framesCss)}`

  sheet.registerKeyframes(animName, framesCss)
  return animName
}
