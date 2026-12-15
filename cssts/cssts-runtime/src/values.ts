/**
 * CSSTS v2 Typed CSS Values & TS <-> CSS Interop Primitives
 *
 * Bridges TypeScript arithmetic/variables and CSS strings seamlessly:
 * - `px(16).add(8)` => `CssUnit` with `.n === 24`, `.css === '24px'`
 * - `rem(0.75).toPx()` => `12`
 * - `cssVar('--ui-primary').alpha(90)` => `'color-mix(in oklab, var(--ui-primary) 90%, transparent)'`
 * - `cssVar('--ui-primary').read()` => live computed CSS value from DOM
 * - `cssVar('--ui-primary').set('#0071e3')` => safe DOM custom-property update
 */

import { assertSafeCssValue, assertSafeCssVarName } from './security'

export type CssUnitType = 'px' | 'rem' | 'em' | '%' | 'vh' | 'vw' | 'dvh' | 'dvw' | 'ms' | 's' | 'deg' | 'fr'

export const CSS_UNIT_SYMBOL = Symbol.for('cssts.unit')
export const CSS_VAR_SYMBOL = Symbol.for('cssts.var')
export const CSS_EXPR_SYMBOL = Symbol.for('cssts.expr')

export interface CssUnit<U extends CssUnitType = CssUnitType> {
  readonly [CSS_UNIT_SYMBOL]: true
  readonly n: number
  readonly value: number
  readonly unit: U
  readonly css: string
  add(delta: number | CssUnit<U>): CssUnit<U>
  sub(delta: number | CssUnit<U>): CssUnit<U>
  mul(factor: number): CssUnit<U>
  scale(factor: number): CssUnit<U>
  div(divisor: number): CssUnit<U>
  neg(): CssUnit<U>
  toPx(rootFontSize?: number): number
  toString(): string
  valueOf(): number
}

export interface CssExpr {
  readonly [CSS_EXPR_SYMBOL]: true
  readonly css: string
  toString(): string
}

export interface CssVarRef {
  readonly [CSS_VAR_SYMBOL]: true
  readonly name: string
  readonly cssVar: string
  readonly var: string
  readonly fallback?: string
  readonly css: string
  alpha(percent: number, base?: string, space?: string): CssExpr
  read(el?: Element | null): string
  set(value: CssValueInput, el?: HTMLElement | null): void
  toString(): string
}

export type CssValueInput =
  | string
  | number
  | CssUnit
  | CssExpr
  | CssVarRef
  | { readonly css: string }

function roundClean(n: number): number {
  if (!Number.isFinite(n)) {
    throw new Error(`[cssts] CSS numeric value must be finite, received ${n}`)
  }
  return Math.round(n * 10000) / 10000
}

function createUnit<U extends CssUnitType>(raw: number, unit: U): CssUnit<U> {
  const n = roundClean(raw)
  const css = n === 0 && (unit === 'px' || unit === 'rem' || unit === 'em')
    ? '0px'
    : `${n}${unit}`

  const extractDelta = (delta: number | CssUnit<U>): number => {
    if (typeof delta === 'number') return delta
    if (delta.unit !== unit) {
      throw new Error(`[cssts] Cannot combine incompatible units "${unit}" and "${delta.unit}" directly; use calc()`)
    }
    return delta.n
  }

  const obj: CssUnit<U> = {
    [CSS_UNIT_SYMBOL]: true,
    n,
    value: n,
    unit,
    css,
    add: (delta) => createUnit(n + extractDelta(delta), unit),
    sub: (delta) => createUnit(n - extractDelta(delta), unit),
    mul: (factor) => createUnit(n * factor, unit),
    scale: (factor) => createUnit(n * factor, unit),
    div: (divisor) => {
      if (divisor === 0) throw new Error('[cssts] Division by zero in CSS unit math')
      return createUnit(n / divisor, unit)
    },
    neg: () => createUnit(-n, unit),
    toPx: (rootFontSize = 16) => {
      if (unit === 'px') return n
      if (unit === 'rem' || unit === 'em') return roundClean(n * rootFontSize)
      return n
    },
    toString: () => css,
    valueOf: () => n,
  }
  return Object.freeze(obj)
}

export const px = (n: number): CssUnit<'px'> => createUnit(n, 'px')
export const rem = (n: number): CssUnit<'rem'> => createUnit(n, 'rem')
export const em = (n: number): CssUnit<'em'> => createUnit(n, 'em')
export const pct = (n: number): CssUnit<'%'> => createUnit(n, '%')
export const vh = (n: number): CssUnit<'vh'> => createUnit(n, 'vh')
export const vw = (n: number): CssUnit<'vw'> => createUnit(n, 'vw')
export const dvh = (n: number): CssUnit<'dvh'> => createUnit(n, 'dvh')
export const dvw = (n: number): CssUnit<'dvw'> => createUnit(n, 'dvw')
export const ms = (n: number): CssUnit<'ms'> => createUnit(n, 'ms')
export const sec = (n: number): CssUnit<'s'> => createUnit(n, 's')
export const deg = (n: number): CssUnit<'deg'> => createUnit(n, 'deg')
export const fr = (n: number): CssUnit<'fr'> => createUnit(n, 'fr')

export function isCssUnit(value: unknown): value is CssUnit {
  return Boolean(value && typeof value === 'object' && (value as Record<symbol, unknown>)[CSS_UNIT_SYMBOL] === true)
}

export function isCssVarRef(value: unknown): value is CssVarRef {
  return Boolean(value && typeof value === 'object' && (value as Record<symbol, unknown>)[CSS_VAR_SYMBOL] === true)
}

export function isCssExpr(value: unknown): value is CssExpr {
  return Boolean(value && typeof value === 'object' && (value as Record<symbol, unknown>)[CSS_EXPR_SYMBOL] === true)
}

export function rawExpr(expression: string): CssExpr {
  const safe = assertSafeCssValue(expression)
  return Object.freeze({
    [CSS_EXPR_SYMBOL]: true as const,
    css: safe,
    toString: () => safe,
  })
}

export function calc(expression: string): CssExpr {
  const trimmed = expression.trim()
  return rawExpr(trimmed.startsWith('calc(') ? trimmed : `calc(${trimmed})`)
}

export function mix(
  color: CssValueInput,
  percent: number,
  base: CssValueInput = 'transparent',
  space: 'oklab' | 'srgb' | 'hsl' = 'oklab'
): CssExpr {
  const pctNum = roundClean(Math.max(0, Math.min(100, percent)))
  const c1 = serializeCssValue(color)
  const c2 = serializeCssValue(base)
  return rawExpr(`color-mix(in ${space}, ${c1} ${pctNum}%, ${c2})`)
}

export function cssVar(name: string, fallback?: CssValueInput): CssVarRef {
  const normalized = name.startsWith('--') ? name : `--${name}`
  const safeName = assertSafeCssVarName(normalized)
  const safeFallback = fallback !== undefined ? assertSafeCssValue(serializeCssValue(fallback)) : undefined
  const varExpr = safeFallback ? `var(${safeName}, ${safeFallback})` : `var(${safeName})`

  const ref: CssVarRef = {
    [CSS_VAR_SYMBOL]: true,
    name: safeName,
    cssVar: safeName,
    var: varExpr,
    fallback: safeFallback,
    css: varExpr,
    alpha(percent: number, base: CssValueInput = 'transparent', space: 'oklab' | 'srgb' | 'hsl' = 'oklab') {
      return mix(varExpr, percent, base, space)
    },
    read(el?: Element | null): string {
      if (typeof window === 'undefined' || typeof document === 'undefined') {
        return safeFallback ?? ''
      }
      const target = el ?? document.documentElement
      if (!target || typeof window.getComputedStyle !== 'function') {
        return safeFallback ?? ''
      }
      const computed = window.getComputedStyle(target).getPropertyValue(safeName).trim()
      return computed || safeFallback || ''
    },
    set(value: CssValueInput, el?: HTMLElement | null): void {
      if (typeof document === 'undefined') return
      const target = el ?? document.documentElement
      if (!target) return
      const serialized = assertSafeCssValue(serializeCssValue(value))
      target.style.setProperty(safeName, serialized)
    },
    toString: () => varExpr,
  }
  return Object.freeze(ref)
}

export function serializeCssValue(input: CssValueInput, unitless = false): string {
  if (typeof input === 'string') {
    return input
  }
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new Error(`[cssts] Non-finite number cannot be serialized as CSS: ${input}`)
    }
    if (input === 0) return '0'
    return unitless ? String(roundClean(input)) : `${roundClean(input)}px`
  }
  if (input && typeof input === 'object' && typeof input.css === 'string') {
    return input.css
  }
  return String(input)
}

/**
 * Extracts a numeric pixel (or unitless) number from a CSS string or CssUnit.
 * Enables TS layout math directly from CSSTS styles and tokens:
 *   parseCssNumber('16px') => 16
 *   parseCssNumber('1.5rem') => 24
 *   parseCssNumber('0.75rem', 16) => 12
 *   parseCssNumber('150ms') => 150
 */
export function parseCssNumber(value: CssValueInput | undefined | null, rootFontSize = 16): number | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (isCssUnit(value)) return value.toPx(rootFontSize)
  const str = typeof value === 'string' ? value.trim() : serializeCssValue(value).trim()
  const match = str.match(/^([+-]?(?:\d+\.?\d*|\.\d+))(px|rem|em|%|ms|s|deg|vh|vw|fr)?$/)
  if (!match) return undefined
  const num = Number(match[1])
  if (!Number.isFinite(num)) return undefined
  const unit = match[2]
  if (unit === 'rem' || unit === 'em') return roundClean(num * rootFontSize)
  if (unit === 's') return roundClean(num * 1000)
  return num
}
