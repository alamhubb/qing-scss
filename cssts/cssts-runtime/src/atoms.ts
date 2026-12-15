/**
 * CSSTS v2.5 — Static Typed Atoms & Zero-Injection Compiled Styles
 *
 * Bridges compile-time immutable atomic classes with TypeScript value introspection:
 * - `defineStaticAtom('paddingLeft', '16px', 'cssts-padding-left_16px')`:
 *   Returns a frozen, zero-DOM-injection object that is BOTH:
 *   1. A Vue `:class` / OVS `class` / `merge()` / `css()` compatible class map
 *   2. A strongly typed TypeScript constant exposing `.px`, `.num`, `.unit`, `.value`, `.property`, `.className`
 * - `atom('paddingLeft16px')` / `atoms.paddingLeft16px`:
 *   Curated & on-demand static atom constants with IDE autocomplete without `.d.ts` explosion.
 * - `staticCss(...)`:
 *   Lightweight zero-DOM-injection factory emitted by the CSSTS compiler for provably static
 *   (`static css { ... }` or auto-analyzed static `css { ... }`) blocks whose CSS is already
 *   extracted into build-time `virtual:cssts.css`.
 */

import {
  CSSTS_CONFIG,
  camelToKebab,
  getCssClassName,
  parseTsAtomName,
  resolveCssPropertyNames,
} from './properties'
import { assertSafeCssValue, assertSafePropertyName, isForbiddenKey } from './security'
import { defaultSheet, type CsstsStylesheet } from './sheet'
import { parseCssNumber } from './values'
import { compileVariantChain } from './variants'

export const CSSTS_STATIC_ATOM_SYMBOL = Symbol.for('cssts.staticAtom')

export interface StaticAtom<
  P extends string = string,
  V extends string = string,
> {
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

export function isStaticAtom(value: unknown): value is StaticAtom {
  return Boolean(
    value &&
      typeof value === 'object' &&
      (value as Record<symbol, unknown>)[CSSTS_STATIC_ATOM_SYMBOL] === true
  )
}

function kebabToCamel(str: string): string {
  if (str.startsWith('--')) return str
  return str.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())
}

function parseNumericParts(value: string): { num: number | null; unit: string | null; px: number | null } {
  const trimmed = value.trim()
  const match = trimmed.match(/^([+-]?(?:\d+\.?\d*|\.\d+))([a-z%]*)$/i)
  if (!match) {
    return { num: null, unit: null, px: null }
  }
  const num = Number(match[1])
  if (!Number.isFinite(num)) {
    return { num: null, unit: null, px: null }
  }
  const unit = match[2] ? match[2].toLowerCase() : null
  const pxVal = parseCssNumber(trimmed)
  return {
    num,
    unit,
    px: pxVal !== undefined ? pxVal : null,
  }
}

/**
 * Create a deeply frozen, zero-DOM-injection static atom constant.
 * Intended for build-time extracted CSS rules (`virtual:cssts.css` / `virtual:csstsAtom`)
 * and immutable design-scale tokens.
 */
export function defineStaticAtom<P extends string = string, V extends string = string>(
  property: P,
  value: V,
  className?: string,
  variantKey = ''
): StaticAtom<P, V> {
  const resolvedList = resolveCssPropertyNames(property)
  const cssProp = assertSafePropertyName(resolvedList[0] ?? camelToKebab(property)) as P
  const safeVal = assertSafeCssValue(value) as V
  const cls =
    className ??
    `${CSSTS_CONFIG.DEFAULT_PREFIX}${cssProp}_${safeVal.replace(/[^a-zA-Z0-9_-]/g, '_')}`
  const conflictKey = variantKey ? `${variantKey}:${cssProp}` : cssProp
  const parsed = parseNumericParts(safeVal)

  const obj: Record<string, unknown> = {}
  if (!isForbiddenKey(cls)) {
    obj[cls] = conflictKey
  }

  Object.defineProperties(obj, {
    [CSSTS_STATIC_ATOM_SYMBOL]: { value: true, enumerable: false },
    className: { value: cls, enumerable: false },
    property: { value: cssProp, enumerable: false },
    camelProperty: { value: kebabToCamel(cssProp), enumerable: false },
    value: { value: safeVal, enumerable: false },
    px: { value: parsed.px, enumerable: false },
    num: { value: parsed.num, enumerable: false },
    unit: { value: parsed.unit, enumerable: false },
    variantKey: { value: variantKey, enumerable: false },
    conflictKey: { value: conflictKey, enumerable: false },
    isStatic: { value: true, enumerable: false },
    readonly: { value: true, enumerable: false },
    toString: {
      enumerable: false,
      value(): string {
        return cls
      },
    },
    [Symbol.toPrimitive]: {
      enumerable: false,
      value(): string {
        return cls
      },
    },
  })

  return Object.freeze(obj) as unknown as StaticAtom<P, V>
}

export interface AtomLookupOptions {
  /**
   * When true (default for runtime `atom()` calls), ensures the CSS rule is registered
   * in the stylesheet if not already present. Set to `false` when CSS is pre-extracted
   * at build time (`virtual:cssts.css`) for zero DOM work.
   */
  inject?: boolean
  prefix?: string
  sheet?: CsstsStylesheet
}

const atomCache = new Map<string, StaticAtom>()

/**
 * Parse a CSSTS atom identifier such as `paddingLeft16px`, `displayFlex`, `gap8px`
 * into a frozen `StaticAtom` constant with `.px`, `.num`, `.value`, `.className`.
 */
export function atom(atomName: string, options: AtomLookupOptions = {}): StaticAtom {
  const inject = options.inject ?? true
  const sheet = options.sheet ?? defaultSheet
  const prefix = options.prefix ?? sheet.getPrefix()
  const cacheKey = `${inject ? '1' : '0'}|${prefix}|${atomName}`
  const cached = atomCache.get(cacheKey)
  if (cached) return cached

  const parsed = parseTsAtomName(atomName)
  if (!parsed) {
    throw new Error(`[cssts] Unrecognized atom identifier: "${atomName}"`)
  }

  let className: string
  if (inject) {
    const compiled = sheet.registerAtom(parsed.property, parsed.value, compileVariantChain([]))
    className = compiled.className
  } else {
    className = `${prefix}${getCssClassName(atomName)}`
  }

  const created = defineStaticAtom(parsed.property, parsed.value, className, '')
  atomCache.set(cacheKey, created)
  return created
}

/**
 * Curated Design-Scale static atom type hints for zero-lag IDE autocomplete,
 * while the `atoms` Proxy also resolves any valid CSSTS atom identifier on demand.
 */
export interface CuratedAtomsMap {
  // Display & Layout
  readonly displayFlex: StaticAtom<'display', 'flex'>
  readonly displayInlineFlex: StaticAtom<'display', 'inline-flex'>
  readonly displayGrid: StaticAtom<'display', 'grid'>
  readonly displayBlock: StaticAtom<'display', 'block'>
  readonly displayNone: StaticAtom<'display', 'none'>
  readonly flexDirectionRow: StaticAtom<'flex-direction', 'row'>
  readonly flexDirectionColumn: StaticAtom<'flex-direction', 'column'>
  readonly alignItemsCenter: StaticAtom<'align-items', 'center'>
  readonly justifyContentCenter: StaticAtom<'justify-content', 'center'>
  readonly justifyContentSpaceBetween: StaticAtom<'justify-content', 'space-between'>
  readonly flexWrapWrap: StaticAtom<'flex-wrap', 'wrap'>
  // Spacing scale (px)
  readonly gap4px: StaticAtom<'gap', '4px'>
  readonly gap8px: StaticAtom<'gap', '8px'>
  readonly gap12px: StaticAtom<'gap', '12px'>
  readonly gap16px: StaticAtom<'gap', '16px'>
  readonly gap24px: StaticAtom<'gap', '24px'>
  readonly padding4px: StaticAtom<'padding', '4px'>
  readonly padding8px: StaticAtom<'padding', '8px'>
  readonly padding12px: StaticAtom<'padding', '12px'>
  readonly padding16px: StaticAtom<'padding', '16px'>
  readonly padding24px: StaticAtom<'padding', '24px'>
  readonly paddingLeft4px: StaticAtom<'padding-left', '4px'>
  readonly paddingLeft8px: StaticAtom<'padding-left', '8px'>
  readonly paddingLeft12px: StaticAtom<'padding-left', '12px'>
  readonly paddingLeft16px: StaticAtom<'padding-left', '16px'>
  readonly paddingLeft24px: StaticAtom<'padding-left', '24px'>
  readonly paddingRight8px: StaticAtom<'padding-right', '8px'>
  readonly paddingRight16px: StaticAtom<'padding-right', '16px'>
  readonly paddingTop8px: StaticAtom<'padding-top', '8px'>
  readonly paddingTop16px: StaticAtom<'padding-top', '16px'>
  readonly paddingBottom8px: StaticAtom<'padding-bottom', '8px'>
  readonly paddingBottom16px: StaticAtom<'padding-bottom', '16px'>
  // Radius & Typography
  readonly borderRadius4px: StaticAtom<'border-radius', '4px'>
  readonly borderRadius6px: StaticAtom<'border-radius', '6px'>
  readonly borderRadius8px: StaticAtom<'border-radius', '8px'>
  readonly borderRadius12px: StaticAtom<'border-radius', '12px'>
  readonly fontSize12px: StaticAtom<'font-size', '12px'>
  readonly fontSize14px: StaticAtom<'font-size', '14px'>
  readonly fontSize16px: StaticAtom<'font-size', '16px'>
  readonly fontWeight500: StaticAtom<'font-weight', '500'>
  readonly fontWeight600: StaticAtom<'font-weight', '600'>
  readonly cursorPointer: StaticAtom<'cursor', 'pointer'>
  readonly [atomName: string]: StaticAtom
}

/**
 * On-demand typed atom namespace:
 * ```ts
 * const p = atoms.paddingLeft16px
 * p.px        // 16
 * p.value     // '16px'
 * p.className // 'cssts-...'
 * ```
 */
export const atoms: CuratedAtomsMap = new Proxy({} as CuratedAtomsMap, {
  get(_target, prop) {
    if (typeof prop !== 'string') return undefined
    if (prop === 'then' || prop === '__esModule' || prop === 'toJSON') return undefined
    return atom(prop, { inject: true })
  },
})

export function resetAtomCache(): void {
  atomCache.clear()
}
