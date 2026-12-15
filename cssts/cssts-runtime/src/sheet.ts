/**
 * CSSTS v2 Isomorphic Cascade-Layered Atomic Stylesheet Engine
 *
 * Manages atomic rule generation, deterministic CSS Cascade Layer ordering,
 * deduplication, browser DOM injection (with CSP nonce support), and SSR extraction.
 *
 * Layer hierarchy (low -> high precedence):
 *   cssts.tokens < cssts.shorthands < cssts.shorthands-axis < cssts.atoms < cssts.variants
 */

import {
  assertSafeCssValue,
  assertSafeCssVarName,
  assertSafePropertyName,
  escapeCssIdent,
  hash64,
} from './security'
import { CSSTS_CONFIG, getPropertyLayerTier } from './properties'
import type { CompiledVariantChain } from './variants'

export type CsstsLayerName =
  | 'cssts.tokens'
  | 'cssts.shorthands'
  | 'cssts.shorthands-axis'
  | 'cssts.atoms'
  | 'cssts.variants'

export const CSSTS_LAYER_ORDER: readonly CsstsLayerName[] = [
  'cssts.tokens',
  'cssts.shorthands',
  'cssts.shorthands-axis',
  'cssts.atoms',
  'cssts.variants',
] as const

export const CSSTS_LAYER_DECLARATION = `@layer ${CSSTS_LAYER_ORDER.join(', ')};`

export interface CompiledAtomRule {
  readonly className: string
  readonly property: string
  readonly value: string
  readonly variantKey: string
  readonly conflictKey: string
  readonly layer: CsstsLayerName
  readonly cssRule: string
  readonly ruleKey: string
}

export type SheetInjectionMode = 'cssom' | 'text'

export interface CssPropertyRegistrationOptions {
  syntax?: string
  inherits?: boolean
  initialValue?: string
}

export interface SheetConfig {
  prefix?: string
  nonce?: string
  autoInject?: boolean
  useLayers?: boolean
  styleElementId?: string
  /**
   * `'cssom'` (default, fastest via `CSSStyleSheet.insertRule`) or `'text'`
   * (appends text nodes so rules remain directly editable in Chrome DevTools).
   */
  injectionMode?: SheetInjectionMode
  /**
   * Warns via `onRuleExplosion` when a single CSS property exceeds this many
   * unique JIT rules (helps catch accidental `css({ left: mouseX })` misuse).
   * Defaults to 250; set to 0 to disable.
   */
  maxAtomsPerProperty?: number
  /**
   * Optional callback invoked once per property when `maxAtomsPerProperty` is exceeded.
   */
  onRuleExplosion?: (property: string, count: number) => void
  /**
   * Hard cap on JIT cached rules to protect long-lived processes from unbounded growth.
   * Defaults to 20000; set to 0 for unlimited.
   */
  maxTotalRules?: number
}

const SIMPLE_CLASS_VALUE_RE = /^[a-zA-Z0-9._%/-]+$/

function buildAtomicClassName(
  prefix: string,
  property: string,
  value: string,
  variantKey: string
): string {
  const cleanProp = property.startsWith('--') ? `var-${property.slice(2)}` : property
  if (!variantKey && value.length <= 24 && SIMPLE_CLASS_VALUE_RE.test(value)) {
    return `${prefix}${cleanProp}${CSSTS_CONFIG.SEPARATOR}${value}`
  }
  const digest = hash64(`${variantKey}|${property}|${value}`)
  const variantTag = variantKey
    ? `${variantKey.replace(/[^a-zA-Z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)}_`
    : ''
  return `${prefix}${variantTag}${cleanProp}${CSSTS_CONFIG.SEPARATOR}${digest}`
}

function wrapWithAtRules(ruleBody: string, atRules: readonly string[]): string {
  let out = ruleBody
  for (let i = atRules.length - 1; i >= 0; i--) {
    out = `${atRules[i]} { ${out} }`
  }
  return out
}

export class CsstsStylesheet {
  private prefix: string = CSSTS_CONFIG.DEFAULT_PREFIX
  private nonce?: string
  private autoInject = true
  private useLayers = true
  private styleElementId = 'cssts-v2-sheet'
  private injectionMode: SheetInjectionMode = 'cssom'
  private maxAtomsPerProperty = 250
  private onRuleExplosion?: (property: string, count: number) => void
  private maxTotalRules = 20_000

  private readonly atomCache = new Map<string, CompiledAtomRule>()
  private readonly rawRules = new Map<string, string>()
  private readonly injectedKeys = new Set<string>()
  private readonly propertyRuleCounts = new Map<string, number>()
  private readonly warnedExplosionProps = new Set<string>()
  private layerHeaderInjected = false
  private hydratedFromDom = false
  private styleEl: HTMLStyleElement | null = null

  constructor(config?: SheetConfig) {
    if (config) this.configure(config)
  }

  configure(config: SheetConfig): void {
    if (config.prefix !== undefined) this.prefix = config.prefix
    if (config.nonce !== undefined) this.nonce = config.nonce
    if (config.autoInject !== undefined) this.autoInject = config.autoInject
    if (config.useLayers !== undefined) this.useLayers = config.useLayers
    if (config.styleElementId !== undefined) this.styleElementId = config.styleElementId
    if (config.injectionMode !== undefined) this.injectionMode = config.injectionMode
    if (config.maxAtomsPerProperty !== undefined) this.maxAtomsPerProperty = config.maxAtomsPerProperty
    if (config.onRuleExplosion !== undefined) this.onRuleExplosion = config.onRuleExplosion
    if (config.maxTotalRules !== undefined) this.maxTotalRules = config.maxTotalRules
  }

  getPrefix(): string {
    return this.prefix
  }

  private trackPropertyRuleCount(safeProp: string): void {
    const nextCount = (this.propertyRuleCounts.get(safeProp) ?? 0) + 1
    this.propertyRuleCounts.set(safeProp, nextCount)
    if (
      this.maxAtomsPerProperty > 0 &&
      nextCount > this.maxAtomsPerProperty &&
      !this.warnedExplosionProps.has(safeProp)
    ) {
      this.warnedExplosionProps.add(safeProp)
      if (this.onRuleExplosion) {
        this.onRuleExplosion(safeProp, nextCount)
      } else if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn(
          `[cssts] Rule explosion detected: property "${safeProp}" generated ${nextCount} unique JIT rules. ` +
            `Use reactiveCss() / dynamicCss() for continuously changing values instead of css().`
        )
      }
    }
  }

  private evictOldestIfCapped(): void {
    if (this.maxTotalRules <= 0 || this.atomCache.size < this.maxTotalRules) return
    const firstKey = this.atomCache.keys().next().value
    if (firstKey !== undefined) {
      this.atomCache.delete(firstKey)
    }
  }

  registerAtom(
    property: string,
    value: string,
    variant: CompiledVariantChain
  ): CompiledAtomRule {
    const safeProp = assertSafePropertyName(property)
    const safeVal = assertSafeCssValue(value)
    const ruleKey = `${this.prefix}|${variant.key}|${safeProp}|${safeVal}`
    const cached = this.atomCache.get(ruleKey)
    if (cached) {
      if (this.autoInject) this.injectRule(ruleKey, cached.cssRule)
      return cached
    }

    const className = buildAtomicClassName(this.prefix, safeProp, safeVal, variant.key)
    const escapedClass = `.${escapeCssIdent(className)}`
    const selector = variant.buildSelector(escapedClass)
    const innerRule = `${selector} { ${safeProp}: ${safeVal}; }`
    const wrappedAt = wrapWithAtRules(innerRule, variant.atRules)

    const tier = getPropertyLayerTier(safeProp)
    const layer: CsstsLayerName = variant.key
      ? 'cssts.variants'
      : (`cssts.${tier}` as CsstsLayerName)

    const cssRule = this.useLayers ? `@layer ${layer} { ${wrappedAt} }` : wrappedAt
    const conflictKey = variant.key ? `${variant.key}:${safeProp}` : safeProp

    const compiled: CompiledAtomRule = Object.freeze({
      className,
      property: safeProp,
      value: safeVal,
      variantKey: variant.key,
      conflictKey,
      layer,
      cssRule,
      ruleKey,
    })

    this.evictOldestIfCapped()
    this.atomCache.set(ruleKey, compiled)
    this.rawRules.set(ruleKey, cssRule)
    this.trackPropertyRuleCount(safeProp)
    if (this.autoInject) {
      this.injectRule(ruleKey, cssRule)
    }
    return compiled
  }

  /**
   * Registers a CSS Houdini `@property` rule (default `inherits: false`) so mutating a
   * `:root` dynamic CSS custom property does NOT trigger full-document style recalculation
   * across thousands of unrelated DOM nodes.
   */
  registerCssProperty(
    varName: string,
    options: CssPropertyRegistrationOptions = {}
  ): string {
    const safeVar = assertSafeCssVarName(varName)
    const inherits = options.inherits ?? false
    const syntax = options.syntax ?? '*'
    const ruleKey = `property:${safeVar}`
    const existing = this.rawRules.get(ruleKey)
    if (existing) {
      if (this.autoInject) this.injectRule(ruleKey, existing)
      return existing
    }

    const bodyParts = [`syntax: "${syntax.replace(/"/g, '\\"')}";`, `inherits: ${inherits ? 'true' : 'false'};`]
    if (options.initialValue !== undefined) {
      const safeInit = assertSafeCssValue(options.initialValue)
      bodyParts.push(`initial-value: ${safeInit};`)
    }
    const cssRule = `@property ${safeVar} { ${bodyParts.join(' ')} }`
    this.rawRules.set(ruleKey, cssRule)
    if (this.autoInject) {
      this.injectRule(ruleKey, cssRule)
    }
    return cssRule
  }

  registerTokenBlock(key: string, selector: string, declarations: Record<string, string>): string {
    const entries: string[] = []
    for (const [prop, val] of Object.entries(declarations)) {
      const safeProp = assertSafePropertyName(prop)
      const safeVal = assertSafeCssValue(val)
      entries.push(`${safeProp}: ${safeVal};`)
    }
    if (entries.length === 0) return ''
    const inner = `${selector} { ${entries.join(' ')} }`
    const cssRule = this.useLayers ? `@layer cssts.tokens { ${inner} }` : inner
    const ruleKey = `token:${key}`
    this.rawRules.set(ruleKey, cssRule)
    if (this.autoInject) {
      this.injectRule(ruleKey, cssRule)
    }
    return cssRule
  }

  registerDynamicSlotRule(
    className: string,
    property: string,
    varName: string,
    variant: CompiledVariantChain
  ): string {
    const safeProp = assertSafePropertyName(property)
    const ruleKey = `dyn:${className}|${variant.key}|${safeProp}|${varName}`
    const existing = this.rawRules.get(ruleKey)
    if (existing) {
      if (this.autoInject) this.injectRule(ruleKey, existing)
      return existing
    }
    const escapedClass = `.${escapeCssIdent(className)}`
    const selector = variant.buildSelector(escapedClass)
    const innerRule = `${selector} { ${safeProp}: var(${varName}); }`
    const wrappedAt = wrapWithAtRules(innerRule, variant.atRules)
    const tier = getPropertyLayerTier(safeProp)
    const layer: CsstsLayerName = variant.key
      ? 'cssts.variants'
      : (`cssts.${tier}` as CsstsLayerName)
    const cssRule = this.useLayers ? `@layer ${layer} { ${wrappedAt} }` : wrappedAt
    this.rawRules.set(ruleKey, cssRule)
    if (this.autoInject) {
      this.injectRule(ruleKey, cssRule)
    }
    return cssRule
  }

  registerKeyframes(name: string, framesCss: string): string {
    const ruleKey = `keyframes:${name}`
    const cssRule = `@keyframes ${name} { ${framesCss} }`
    this.rawRules.set(ruleKey, cssRule)
    if (this.autoInject) {
      this.injectRule(ruleKey, cssRule)
    }
    return cssRule
  }

  extractCss(): string {
    const lines: string[] = []
    if (this.useLayers && this.rawRules.size > 0) {
      lines.push(CSSTS_LAYER_DECLARATION)
    }
    for (const rule of this.rawRules.values()) {
      lines.push(rule)
    }
    return lines.join('\n')
  }

  /**
   * Emits a complete SSR `<style>` tag carrying hydration rule keys so the client
   * can adopt it without duplicating `@layer` or `insertRule` calls.
   */
  extractStyleTag(attrs: { nonce?: string } = {}): string {
    const css = this.extractCss()
    const keys = Array.from(this.rawRules.keys()).map(k => hash64(k)).join(',')
    const nonceAttr = attrs.nonce ?? this.nonce
    const noncePart = nonceAttr ? ` nonce="${nonceAttr.replace(/"/g, '&quot;')}"` : ''
    return `<style id="${this.styleElementId}" data-cssts="v2" data-cssts-keys="${keys}"${noncePart}>${css}</style>`
  }

  /**
   * Adopts an SSR-rendered `<style>` element so already-present rules are marked
   * injected and not re-inserted during client hydration.
   */
  hydrate(styleElement?: HTMLStyleElement | null): number {
    const el =
      styleElement ??
      (typeof document !== 'undefined'
        ? (document.getElementById(this.styleElementId) as HTMLStyleElement | null)
        : null)
    if (!el || el.tagName !== 'STYLE') return 0
    this.styleEl = el
    this.hydratedFromDom = true

    let adopted = 0
    const keyAttr = el.getAttribute('data-cssts-keys')
    if (keyAttr) {
      for (const token of keyAttr.split(',')) {
        const trimmed = token.trim()
        if (trimmed) {
          this.injectedKeys.add(`#h:${trimmed}`)
          adopted++
        }
      }
    }
    const text = el.textContent ?? ''
    if (text.includes(CSSTS_LAYER_DECLARATION) || text.includes('@layer cssts.')) {
      this.layerHeaderInjected = true
    }
    return adopted
  }

  getRuleCount(): number {
    return this.rawRules.size
  }

  getInjectedCount(): number {
    return this.injectedKeys.size
  }

  getPropertyRuleCount(property: string): number {
    return this.propertyRuleCounts.get(property) ?? 0
  }

  reset(): void {
    this.atomCache.clear()
    this.rawRules.clear()
    this.injectedKeys.clear()
    this.propertyRuleCounts.clear()
    this.warnedExplosionProps.clear()
    this.layerHeaderInjected = false
    this.hydratedFromDom = false
    if (this.styleEl && this.styleEl.parentNode) {
      this.styleEl.parentNode.removeChild(this.styleEl)
    }
    this.styleEl = null
  }

  private ensureStyleElement(): HTMLStyleElement | null {
    if (typeof document === 'undefined' || !document.head) return null
    if (this.styleEl && this.styleEl.isConnected) return this.styleEl
    const existing = document.getElementById(this.styleElementId)
    if (existing && existing.tagName === 'STYLE') {
      if (!this.hydratedFromDom) {
        this.hydrate(existing as HTMLStyleElement)
      } else {
        this.styleEl = existing as HTMLStyleElement
      }
      return this.styleEl
    }
    const el = document.createElement('style')
    el.id = this.styleElementId
    el.setAttribute('data-cssts', 'v2')
    if (this.nonce) {
      el.setAttribute('nonce', this.nonce)
    }
    document.head.appendChild(el)
    this.styleEl = el
    return el
  }

  private injectRule(ruleKey: string, cssRule: string): void {
    if (this.injectedKeys.has(ruleKey)) return
    const el = this.ensureStyleElement()
    if (!el) return
    const hydratedToken = `#h:${hash64(ruleKey)}`
    if (this.injectedKeys.has(hydratedToken)) {
      this.injectedKeys.add(ruleKey)
      return
    }
    this.injectedKeys.add(ruleKey)

    if (this.injectionMode === 'cssom') {
      const sheet = el.sheet
      if (sheet && typeof sheet.insertRule === 'function') {
        try {
          if (this.useLayers && !this.layerHeaderInjected) {
            sheet.insertRule(CSSTS_LAYER_DECLARATION, 0)
            this.layerHeaderInjected = true
          }
          sheet.insertRule(cssRule, sheet.cssRules.length)
          return
        } catch {
          // Fallback to textContent append for older JSDOM / non-standard CSSOM
        }
      }
    }

    if (this.useLayers && !this.layerHeaderInjected) {
      el.appendChild(document.createTextNode(`${CSSTS_LAYER_DECLARATION}\n`))
      this.layerHeaderInjected = true
    }
    el.appendChild(document.createTextNode(`${cssRule}\n`))
  }
}

export const defaultSheet = new CsstsStylesheet()

let activeSheet: CsstsStylesheet | null = null

/**
 * Creates an isolated stylesheet instance (recommended per SSR request to prevent
 * cross-request style leakage and unbounded server memory growth).
 */
export function createSheet(config?: SheetConfig): CsstsStylesheet {
  return new CsstsStylesheet(config)
}

/**
 * Returns the currently scoped sheet (inside `runWithSheet`) or `defaultSheet`.
 */
export function getActiveSheet(): CsstsStylesheet {
  return activeSheet ?? defaultSheet
}

/**
 * Executes `fn` with `sheet` bound as the active stylesheet for SSR request isolation.
 */
export function runWithSheet<T>(sheet: CsstsStylesheet, fn: () => T): T {
  const prev = activeSheet
  activeSheet = sheet
  try {
    return fn()
  } finally {
    activeSheet = prev
  }
}

export function configureSheet(config: SheetConfig): void {
  defaultSheet.configure(config)
}

export function extractCss(): string {
  return getActiveSheet().extractCss()
}

export function extractStyleTag(attrs?: { nonce?: string }): string {
  return getActiveSheet().extractStyleTag(attrs)
}

export function hydrateSheet(styleElement?: HTMLStyleElement | null): number {
  return getActiveSheet().hydrate(styleElement)
}

export function resetSheet(): void {
  defaultSheet.reset()
}
