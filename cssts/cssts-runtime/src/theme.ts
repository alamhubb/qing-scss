/**
 * CSSTS v2 Bidirectional Design Tokens & Multi-Theme Engine
 *
 * Bridges Design Tokens between TypeScript and CSS custom properties:
 * - Every token is simultaneously a CSS var (`token.var` -> `'var(--ui-primary)'`)
 *   and a strongly-typed TS value (`token.value`, `token.px`, `token.light`, `token.dark`)
 * - Supports live DOM reads (`token.read()`, `token.readNumber()`) and safe updates (`token.set()`)
 * - Emits clean `@layer cssts.tokens` CSS blocks for SSR and browser injection
 */

import { assertSafeCssValue, assertSafeCssVarName, isForbiddenKey } from './security'
import { defaultSheet, type CsstsStylesheet } from './sheet'
import {
  cssVar,
  parseCssNumber,
  serializeCssValue,
  type CssExpr,
  type CssValueInput,
  type CssVarRef,
} from './values'

export interface CsstsToken<T extends CssValueInput = CssValueInput> extends CssVarRef {
  readonly value: T
  readonly serialized: string
  readonly px: number | undefined
  readNumber(el?: Element | null, rootFontSize?: number): number | undefined
}

export type TokenSchemaNode = CssValueInput | { readonly [key: string]: TokenSchemaNode }

export type ResolvedTokenTree<T> = {
  readonly [K in keyof T]: T[K] extends CssValueInput
    ? CsstsToken<T[K]>
    : T[K] extends Record<string, unknown>
      ? ResolvedTokenTree<T[K]>
      : never
}

export interface DefineTokensOptions {
  prefix?: string
  selector?: string
  inject?: boolean
  sheet?: CsstsStylesheet
}

export interface TokenCollection<T extends Record<string, TokenSchemaNode>> {
  readonly tokens: ResolvedTokenTree<T>
  readonly cssVars: Readonly<Record<string, string>>
  readonly selector: string
  toCss(): string
  inject(): string
}

function toKebabSegment(segment: string): string {
  return segment
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .toLowerCase()
}

function isLeafTokenValue(value: unknown): value is CssValueInput {
  if (typeof value === 'string' || typeof value === 'number') return true
  if (value && typeof value === 'object' && 'css' in value && typeof (value as { css: unknown }).css === 'string') {
    return true
  }
  return false
}

export function defineTokens<const T extends Record<string, TokenSchemaNode>>(
  schema: T,
  options: DefineTokensOptions = {}
): TokenCollection<T> {
  const prefix = options.prefix ?? 'ui'
  const selector = options.selector ?? ':root'
  const sheet = options.sheet ?? defaultSheet
  const cssVars: Record<string, string> = {}

  function buildNode(node: Record<string, TokenSchemaNode>, path: string[]): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(node)) {
      if (isForbiddenKey(key)) continue
      const nextPath = [...path, toKebabSegment(key)]
      if (isLeafTokenValue(val)) {
        const varName = assertSafeCssVarName(
          key.startsWith('--')
            ? key
            : `--${prefix ? `${prefix}-` : ''}${nextPath.join('-')}`
        )
        const serialized = assertSafeCssValue(serializeCssValue(val))
        cssVars[varName] = serialized
        const ref = cssVar(varName, serialized)
        const numericPx = parseCssNumber(val)
        const token: CsstsToken = Object.freeze({
          ...ref,
          value: val,
          serialized,
          px: numericPx,
          readNumber(el?: Element | null, rootFontSize = 16): number | undefined {
            const live = ref.read(el)
            return parseCssNumber(live, rootFontSize) ?? numericPx
          },
        })
        out[key] = token
      } else if (val && typeof val === 'object') {
        out[key] = buildNode(val as Record<string, TokenSchemaNode>, nextPath)
      }
    }
    return Object.freeze(out)
  }

  const tokens = buildNode(schema, []) as ResolvedTokenTree<T>
  const frozenVars = Object.freeze({ ...cssVars })
  const blockKey = `tokens:${prefix}:${selector}`

  const toCss = (): string => {
    const decls = Object.entries(frozenVars)
      .map(([k, v]) => `${k}: ${v};`)
      .join(' ')
    return decls ? `@layer cssts.tokens { ${selector} { ${decls} } }` : ''
  }

  const inject = (): string => sheet.registerTokenBlock(blockKey, selector, frozenVars)

  if (options.inject !== false) {
    inject()
  }

  return Object.freeze({
    tokens,
    cssVars: frozenVars,
    selector,
    toCss,
    inject,
  })
}

export interface ThemeTokenEntry {
  readonly name: string
  readonly cssVar: string
  readonly var: string
  readonly css: string
  readonly light: string
  readonly dark: string
  readonly px: number | undefined
  alpha(percent: number, base?: CssValueInput, space?: 'oklab' | 'srgb' | 'hsl'): CssExpr
  read(el?: Element | null): string
  readNumber(el?: Element | null, rootFontSize?: number): number | undefined
  set(value: CssValueInput, el?: HTMLElement | null): void
  toString(): string
}

export interface DefineThemeInput<
  L extends Record<string, CssValueInput> = Record<string, CssValueInput>,
> {
  name: string
  description?: string
  selector?: string
  darkSelector?: string
  light: L
  dark?: Partial<Record<keyof L, CssValueInput>> & Record<string, CssValueInput>
  inject?: boolean
  sheet?: CsstsStylesheet
}

export interface ThemeApplyOptions {
  mode?: 'light' | 'dark' | 'system'
  tokens?: Record<string, CssValueInput>
  target?: HTMLElement | null
}

export interface CsstsTheme<K extends string = string> {
  readonly name: string
  readonly description: string
  readonly selector: string
  readonly darkSelector: string
  readonly light: Readonly<Record<string, string>>
  readonly dark: Readonly<Record<string, string>>
  readonly tokens: Readonly<Record<K, ThemeTokenEntry>>
  getValue(key: K | string, mode?: 'light' | 'dark'): string | undefined
  getNumber(key: K | string, mode?: 'light' | 'dark', rootFontSize?: number): number | undefined
  toCss(): string
  inject(): void
  apply(options?: ThemeApplyOptions): void
}

function normalizeThemeVarName(rawKey: string): string {
  if (rawKey.startsWith('--')) return assertSafeCssVarName(rawKey)
  return assertSafeCssVarName(`--ui-${toKebabSegment(rawKey)}`)
}

export function defineTheme<const L extends Record<string, CssValueInput>>(
  input: DefineThemeInput<L>
): CsstsTheme<Extract<keyof L, string>> {
  const sheet = input.sheet ?? defaultSheet
  const selector = input.selector ?? `:root[data-cssts-theme="${input.name}"]`
  const darkSelector = input.darkSelector ?? `${selector}.dark`

  const lightCssVars: Record<string, string> = {}
  const darkCssVars: Record<string, string> = {}
  const tokensMap: Record<string, ThemeTokenEntry> = {}

  const allKeys = new Set<string>([
    ...Object.keys(input.light),
    ...Object.keys(input.dark ?? {}),
  ])

  for (const key of allKeys) {
    if (isForbiddenKey(key)) continue
    const varName = normalizeThemeVarName(key)
    const rawLight = input.light[key]
    const rawDark = input.dark?.[key]
    const lightSerialized =
      rawLight !== undefined ? assertSafeCssValue(serializeCssValue(rawLight)) : undefined
    const darkSerialized =
      rawDark !== undefined ? assertSafeCssValue(serializeCssValue(rawDark)) : undefined

    if (lightSerialized !== undefined) {
      lightCssVars[varName] = lightSerialized
    }
    if (darkSerialized !== undefined) {
      darkCssVars[varName] = darkSerialized
    }

    const effectiveLight = lightSerialized ?? darkSerialized ?? ''
    const effectiveDark = darkSerialized ?? lightSerialized ?? ''
    const ref = cssVar(varName, effectiveLight || undefined)
    const numericPx = parseCssNumber(effectiveLight)

    const entry: ThemeTokenEntry = Object.freeze({
      name: varName,
      cssVar: varName,
      var: ref.var,
      css: ref.var,
      light: effectiveLight,
      dark: effectiveDark,
      px: numericPx,
      alpha: ref.alpha,
      read: ref.read,
      readNumber(el?: Element | null, rootFontSize = 16) {
        const live = ref.read(el)
        return parseCssNumber(live, rootFontSize) ?? numericPx
      },
      set: ref.set,
      toString: () => ref.var,
    })

    tokensMap[key] = entry
    if (key !== varName) {
      // Allow lookup by either camel/short key or CSS var name
    }
  }

  const frozenLight = Object.freeze({ ...lightCssVars })
  const frozenDark = Object.freeze({ ...darkCssVars })
  const frozenTokens = Object.freeze(tokensMap) as Readonly<Record<Extract<keyof L, string>, ThemeTokenEntry>>

  const toCss = (): string => {
    const blocks: string[] = []
    const lightDecls = Object.entries(frozenLight)
      .map(([k, v]) => `${k}: ${v};`)
      .join(' ')
    if (lightDecls) blocks.push(`@layer cssts.tokens { ${selector} { ${lightDecls} } }`)
    const darkDecls = Object.entries(frozenDark)
      .map(([k, v]) => `${k}: ${v};`)
      .join(' ')
    if (darkDecls) blocks.push(`@layer cssts.tokens { ${darkSelector} { ${darkDecls} } }`)
    return blocks.join('\n')
  }

  const inject = (): void => {
    if (Object.keys(frozenLight).length > 0) {
      sheet.registerTokenBlock(`theme:${input.name}:light`, selector, frozenLight)
    }
    if (Object.keys(frozenDark).length > 0) {
      sheet.registerTokenBlock(`theme:${input.name}:dark`, darkSelector, frozenDark)
    }
  }

  if (input.inject === true) {
    inject()
  }

  const resolveEntry = (key: string): ThemeTokenEntry | undefined => {
    if (key in tokensMap) return tokensMap[key]
    const normalized = key.startsWith('--') ? key : normalizeThemeVarName(key)
    for (const entry of Object.values(tokensMap)) {
      if (entry.name === normalized) return entry
    }
    return undefined
  }

  return Object.freeze({
    name: input.name,
    description: input.description ?? '',
    selector,
    darkSelector,
    light: frozenLight,
    dark: frozenDark,
    tokens: frozenTokens,
    getValue(key: string, mode: 'light' | 'dark' = 'light'): string | undefined {
      const entry = resolveEntry(key)
      if (!entry) return undefined
      return mode === 'dark' ? entry.dark : entry.light
    },
    getNumber(key: string, mode: 'light' | 'dark' = 'light', rootFontSize = 16): number | undefined {
      const entry = resolveEntry(key)
      if (!entry) return undefined
      return parseCssNumber(mode === 'dark' ? entry.dark : entry.light, rootFontSize)
    },
    toCss,
    inject,
    apply(options: ThemeApplyOptions = {}): void {
      if (typeof document === 'undefined') return
      const target = options.target ?? document.documentElement
      if (!target) return
      target.dataset.csstsTheme = input.name
      if (options.mode) {
        const isDark =
          options.mode === 'dark' ||
          (options.mode === 'system' &&
            typeof window !== 'undefined' &&
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-color-scheme: dark)').matches)
        target.classList.toggle('dark', isDark)
      }
      if (options.tokens) {
        for (const [k, v] of Object.entries(options.tokens)) {
          if (isForbiddenKey(k)) continue
          const varName = normalizeThemeVarName(k)
          const serialized = assertSafeCssValue(serializeCssValue(v))
          target.style.setProperty(varName, serialized)
        }
      }
    },
  })
}
