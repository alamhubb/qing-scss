/**
 * CSSTS v2.5 — Reactive / Dynamic Style Engine (Static Selector + CSS Custom Property Slots)
 *
 * Solves the core contradiction of CSS-in-JS for algorithmic / reactive styles:
 * ```ts
 * const color = ref('red')
 * const colorRandom = reactiveCss(
 *   () => ({ color: color.value, $hover: { color: 'darkred' } }),
 *   { name: 'colorRandom', exactClassName: true, scope: 'global' }
 * )
 * const stop = colorRandom.connect(watchEffect)
 * color.value = 'green' // O(1) CSS-var update — ZERO <style> rule creation, 60fps smooth!
 * ```
 *
 * Architecture:
 * 1. Each dynamic property (including nested variants like `$hover`, `$md`, `$dark`, `$data`)
 *    registers ONE permanent CSS rule referencing a custom property slot:
 *      `.colorRandom { color: var(--cssts-d-colorRandom-0); }`
 *      `.colorRandom:hover { color: var(--cssts-d-colorRandom-1); }`
 * 2. When reactive values change (even 60fps animations / color algorithms), CSSTS NEVER
 *    generates new class names or calls `insertRule()`. It ONLY updates the CSS variable value!
 * 3. Two explicit scopes prevent accidental cross-instance leaks:
 *    - `scope: 'element'` (default, multi-instance safe): returns `bindings = { class, style: vars }`
 *      for `<div v-bind="style.bindings">`.
 *    - `scope: 'global'`: writes validated CSS variables to `:root` (or a custom `target` element),
 *      allowing plain `<div class="colorRandom">` across the subtree.
 */

import {
  SHORTHAND_CONFLICT_MAP,
  UNITLESS_PROPERTIES,
  resolveCssPropertyNames,
} from './properties'
import {
  assertSafeCssValue,
  assertSafeSelectorFragment,
  hash64,
  isForbiddenKey,
} from './security'
import { getActiveSheet, type CsstsStylesheet } from './sheet'
import type { StyleObject } from './style'
import { parseCssNumber, serializeCssValue, type CssValueInput } from './values'
import {
  MAP_VARIANT_KEYS,
  STATIC_VARIANTS,
  buildMapVariantTransform,
  compileVariantChain,
  normalizeVariantQuery,
  type StaticVariantKey,
  type VariantTransform,
} from './variants'

export const CSSTS_DYNAMIC_STYLE_SYMBOL = Symbol.for('cssts.dynamicStyle')

export type DynamicStyleScope = 'element' | 'global'

export interface DynamicStyleOptions {
  /**
   * Stable deterministic ID (e.g. compiler-generated from file path + AST location).
   * Guarantees SSR and CSR produce identical class names and custom property names
   * without relying on non-deterministic auto-incrementing counters.
   */
  id?: string
  /** Optional semantic name used in generated class & CSS variable names. */
  name?: string
  /**
   * When true (requires `name`), uses `name` verbatim as the CSS class name
   * so templates can literally write `<div class="colorRandom">`.
   */
  exactClassName?: boolean
  /**
   * - `'element'` (default): multi-instance safe; bind via `v-bind="dyn.bindings"` or `:class` + `:style`.
   * - `'global'`: writes variables onto `target` (`document.documentElement` by default) so plain
   *   `<div class="colorRandom">` works automatically.
   */
  scope?: DynamicStyleScope
  /** Custom DOM element target when `scope === 'global'`. Defaults to `document.documentElement`. */
  target?: HTMLElement | null
  /**
   * When `scope === 'global'`, CSSTS registers `@property --cssts-d-* { syntax: "*"; inherits: false; }`
   * by default so mutating `:root` variables does NOT trigger full-document style recalculation
   * on large DOM trees. Set `true` only if descendants explicitly rely on inheriting the variable.
   */
  inheritGlobalVars?: boolean
  /**
   * Optional framework reactivity hook (used by `cssts-ts/vue` to wrap `bindings` in a reactive
   * store so `<div v-bind="dyn.bindings">` re-renders automatically when values update).
   */
  createReactiveBindings?: (initial: DynamicStyleBindings) => DynamicStyleBindings
  sheet?: CsstsStylesheet
}

export interface DynamicStyleBindings {
  class: string
  style: Record<string, string>
}

export type DynamicStyleListener = (bindings: DynamicStyleBindings) => void

export interface DynamicCsstsStyle {
  readonly [CSSTS_DYNAMIC_STYLE_SYMBOL]: true
  readonly className: string
  readonly scope: DynamicStyleScope
  readonly vars: Readonly<Record<string, string>>
  readonly bindings: Readonly<DynamicStyleBindings>
  readonly slotMap: Readonly<Record<string, string>>
  readonly version: number
  update(next: StyleObject): DynamicCsstsStyle
  sync(): DynamicCsstsStyle
  connect(effectRunner: (fn: () => void) => (() => void) | void): () => void
  subscribe(listener: DynamicStyleListener): () => void
  get(prop: string): string | undefined
  getNumber(prop: string, rootFontSize?: number): number | undefined
  getVariant(variantQuery: string, prop: string): string | undefined
  dispose(): void
  toString(): string
  [Symbol.toPrimitive](hint: string): string
}

export function isDynamicCsstsStyle(value: unknown): value is DynamicCsstsStyle {
  return Boolean(
    value &&
      typeof value === 'object' &&
      (value as Record<symbol, unknown>)[CSSTS_DYNAMIC_STYLE_SYMBOL] === true
  )
}

interface FlattenedDecl {
  readonly slotKey: string
  readonly variantKey: string
  readonly variantChain: VariantTransform[]
  readonly property: string
  readonly value: string
}

const VALID_CLASS_IDENT_RE = /^[a-zA-Z_-][a-zA-Z0-9_-]*$/

/**
 * Per-target reference counter for global CSS variables so multiple components sharing
 * the same `@global` dynamic class never prematurely strip variables still used by siblings.
 */
const globalVarRefCounts = new WeakMap<HTMLElement, Map<string, number>>()

function acquireGlobalVar(el: HTMLElement, varName: string): void {
  let map = globalVarRefCounts.get(el)
  if (!map) {
    map = new Map()
    globalVarRefCounts.set(el, map)
  }
  map.set(varName, (map.get(varName) ?? 0) + 1)
}

function releaseGlobalVar(el: HTMLElement, varName: string): boolean {
  const map = globalVarRefCounts.get(el)
  if (!map) {
    el.style.removeProperty(varName)
    return true
  }
  const prev = map.get(varName) ?? 0
  if (prev <= 1) {
    map.delete(varName)
    el.style.removeProperty(varName)
    return true
  }
  map.set(varName, prev - 1)
  return false
}

function flattenStyleObject(
  obj: StyleObject,
  variantChain: VariantTransform[],
  outMap: Map<string, FlattenedDecl>
): void {
  const compiled = compileVariantChain(variantChain)

  for (const [rawKey, rawValue] of Object.entries(obj)) {
    if (isForbiddenKey(rawKey)) continue
    if (rawValue === undefined || rawValue === null || rawValue === false) continue

    if (rawKey in STATIC_VARIANTS && typeof rawValue === 'object') {
      const transform = STATIC_VARIANTS[rawKey as StaticVariantKey]
      flattenStyleObject(rawValue as StyleObject, [...variantChain, transform], outMap)
      continue
    }

    if (MAP_VARIANT_KEYS.has(rawKey) && typeof rawValue === 'object') {
      for (const [subKey, subObj] of Object.entries(rawValue as Record<string, StyleObject>)) {
        if (isForbiddenKey(subKey) || !subObj || typeof subObj !== 'object') continue
        assertSafeSelectorFragment(subKey)
        const transform = buildMapVariantTransform(rawKey, subKey)
        flattenStyleObject(subObj, [...variantChain, transform], outMap)
      }
      continue
    }

    const cssProps = resolveCssPropertyNames(rawKey)
    for (const cssProp of cssProps) {
      const isUnitless = UNITLESS_PROPERTIES.has(cssProp) || cssProp.startsWith('--')
      const serialized = serializeCssValue(rawValue as CssValueInput, isUnitless)
      const safeVal = assertSafeCssValue(serialized)

      // Evict earlier conflicting longhands in the same variant scope
      const conflicts = SHORTHAND_CONFLICT_MAP[cssProp]
      if (conflicts) {
        for (const longhand of conflicts) {
          const conflictSlotKey = compiled.key ? `${compiled.key}:${longhand}` : longhand
          outMap.delete(conflictSlotKey)
        }
      }

      const slotKey = compiled.key ? `${compiled.key}:${cssProp}` : cssProp
      outMap.delete(slotKey)
      outMap.set(slotKey, {
        slotKey,
        variantKey: compiled.key,
        variantChain,
        property: cssProp,
        value: safeVal,
      })
    }
  }
}

function resolveTargetElement(target?: HTMLElement | null): HTMLElement | null {
  if (target) return target
  if (typeof document !== 'undefined' && document.documentElement) {
    return document.documentElement
  }
  return null
}

/**
 * Create a dynamic style backed by fixed CSS selector rules + O(1) CSS Custom Property slots.
 * Updating values NEVER mutates `<style>` sheets or allocates new class names.
 */
export function dynamicCss(
  initialOrGetter: StyleObject | (() => StyleObject),
  options: DynamicStyleOptions = {}
): DynamicCsstsStyle {
  const sheet = options.sheet ?? getActiveSheet()
  const scope: DynamicStyleScope = options.scope ?? 'element'
  const inheritGlobalVars = options.inheritGlobalVars ?? false
  const getter = typeof initialOrGetter === 'function' ? initialOrGetter : null

  const cleanName = options.name?.trim()
  if (cleanName && !VALID_CLASS_IDENT_RE.test(cleanName)) {
    throw new Error(`[cssts] Invalid dynamic style class name: "${cleanName}"`)
  }

  const initialObj = getter ? getter() : initialOrGetter
  const initialMap = new Map<string, FlattenedDecl>()
  flattenStyleObject(initialObj, [], initialMap)

  // Deterministic SSR/CSR-safe identifier (zero global auto-increment counters!)
  let className: string
  let slotPrefix: string
  if (options.exactClassName) {
    if (!cleanName) {
      throw new Error('[cssts] `exactClassName: true` requires a valid `name` option')
    }
    className = cleanName
    slotPrefix = `--cssts-d-${cleanName}`
  } else {
    const structuralSignature = Array.from(initialMap.keys()).sort().join('|')
    const seed = options.id
      ? `id:${options.id}`
      : `sig:${scope}:${cleanName ?? 'dyn'}:${structuralSignature}`
    const uid = hash64(seed)
    className = `${sheet.getPrefix()}dyn_${cleanName ? `${cleanName}_` : ''}${uid}`
    slotPrefix = `--cssts-d-${cleanName ? `${cleanName}-` : ''}${uid}`
  }

  const slotMap: Record<string, string> = Object.create(null)
  const slotMeta = new Map<string, { variantKey: string; property: string; varName: string }>()
  const varValues: Record<string, string> = Object.create(null)
  const baseProps: Record<string, string> = Object.create(null)
  const variantProps: Record<string, Record<string, string>> = Object.create(null)
  const activeSlotKeys = new Set<string>()
  const writtenGlobalVars = new Set<string>()
  const listeners = new Set<DynamicStyleListener>()
  const stoppers: Array<() => void> = []
  let slotCounter = 0
  let version = 0
  let disposed = false

  const bindingsState: DynamicStyleBindings = options.createReactiveBindings
    ? options.createReactiveBindings({ class: className, style: {} })
    : { class: className, style: {} }

  const notifyBindingsChanged = () => {
    version++
    // Assign a fresh shallow style snapshot onto `bindingsState.style` so reactive wrappers
    // (Vue shallowReactive / React useSyncExternalStore) reliably detect changes.
    bindingsState.style = { ...varValues }
    for (const listener of listeners) {
      listener(bindingsState)
    }
  }

  const applyMap = (nextMap: Map<string, FlattenedDecl>, isInitial = false) => {
    if (disposed) return
    const targetEl = scope === 'global' ? resolveTargetElement(options.target) : null
    const nextSlotKeys = new Set<string>()
    const ssrInitialGlobalVars: Record<string, string> = {}
    let changed = false

    for (const decl of nextMap.values()) {
      nextSlotKeys.add(decl.slotKey)
      let varName = slotMap[decl.slotKey]
      if (!varName) {
        varName = `${slotPrefix}-${slotCounter++}`
        slotMap[decl.slotKey] = varName
        slotMeta.set(decl.slotKey, {
          variantKey: decl.variantKey,
          property: decl.property,
          varName,
        })
        const compiledVariant = compileVariantChain(decl.variantChain)
        if (scope === 'global' && !inheritGlobalVars) {
          sheet.registerCssProperty(varName, { syntax: '*', inherits: false })
        }
        sheet.registerDynamicSlotRule(className, decl.property, varName, compiledVariant)
      }

      const prevVal = varValues[varName]
      if (prevVal !== decl.value) {
        varValues[varName] = decl.value
        changed = true
        if (targetEl) {
          if (!writtenGlobalVars.has(varName)) {
            acquireGlobalVar(targetEl, varName)
            writtenGlobalVars.add(varName)
          }
          targetEl.style.setProperty(varName, decl.value)
        }
      }
      if (isInitial && scope === 'global') {
        ssrInitialGlobalVars[varName] = decl.value
      }

      if (!decl.variantKey) {
        baseProps[decl.property] = decl.value
      } else {
        if (!variantProps[decl.variantKey]) {
          variantProps[decl.variantKey] = Object.create(null)
        }
        variantProps[decl.variantKey]![decl.property] = decl.value
      }
    }

    // Ghost cleanup: remove any previously active slots absent from the new declaration set
    for (const prevSlotKey of activeSlotKeys) {
      if (nextSlotKeys.has(prevSlotKey)) continue
      const meta = slotMeta.get(prevSlotKey)
      if (!meta) continue
      if (meta.varName in varValues) {
        delete varValues[meta.varName]
        changed = true
      }
      if (targetEl && writtenGlobalVars.has(meta.varName)) {
        releaseGlobalVar(targetEl, meta.varName)
        writtenGlobalVars.delete(meta.varName)
      }
      if (!meta.variantKey) {
        delete baseProps[meta.property]
      } else if (variantProps[meta.variantKey]) {
        delete variantProps[meta.variantKey]![meta.property]
      }
    }

    activeSlotKeys.clear()
    for (const key of nextSlotKeys) {
      activeSlotKeys.add(key)
    }

    // Emit initial SSR global variables into `@layer cssts.tokens` so SSR HTML avoids FOUC
    if (isInitial && scope === 'global' && Object.keys(ssrInitialGlobalVars).length > 0) {
      sheet.registerTokenBlock(`dyn-init:${className}`, ':root', ssrInitialGlobalVars)
    }

    if (changed || isInitial) {
      notifyBindingsChanged()
    }
  }

  const applyObject = (styleObj: StyleObject) => {
    const nextMap = new Map<string, FlattenedDecl>()
    flattenStyleObject(styleObj, [], nextMap)
    applyMap(nextMap, false)
  }

  applyMap(initialMap, true)

  const handle: Record<string, unknown> = {}
  handle[className] = true

  const api: PropertyDescriptorMap = {
    [CSSTS_DYNAMIC_STYLE_SYMBOL]: { value: true, enumerable: false },
    className: { value: className, enumerable: false },
    scope: { value: scope, enumerable: false },
    version: {
      enumerable: false,
      get(): number {
        return version
      },
    },
    vars: {
      enumerable: false,
      get(): Readonly<Record<string, string>> {
        return { ...varValues }
      },
    },
    bindings: {
      enumerable: false,
      get(): Readonly<DynamicStyleBindings> {
        return bindingsState
      },
    },
    slotMap: {
      enumerable: false,
      get(): Readonly<Record<string, string>> {
        return { ...slotMap }
      },
    },
    update: {
      enumerable: false,
      value(next: StyleObject): DynamicCsstsStyle {
        applyObject(next)
        return handle as unknown as DynamicCsstsStyle
      },
    },
    sync: {
      enumerable: false,
      value(): DynamicCsstsStyle {
        if (getter) {
          applyObject(getter())
        }
        return handle as unknown as DynamicCsstsStyle
      },
    },
    connect: {
      enumerable: false,
      value(effectRunner: (fn: () => void) => (() => void) | void): () => void {
        if (!getter) {
          throw new Error('[cssts] `connect()` requires `reactiveCss(() => ({ ... }))` with a getter function')
        }
        const stop = effectRunner(() => {
          applyObject(getter())
        })
        const cleanup = typeof stop === 'function' ? stop : () => {}
        stoppers.push(cleanup)
        return cleanup
      },
    },
    subscribe: {
      enumerable: false,
      value(listener: DynamicStyleListener): () => void {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    },
    get: {
      enumerable: false,
      value(prop: string): string | undefined {
        const resolved = resolveCssPropertyNames(prop)[0]
        return resolved ? baseProps[resolved] : undefined
      },
    },
    getNumber: {
      enumerable: false,
      value(prop: string, rootFontSize = 16): number | undefined {
        const resolved = resolveCssPropertyNames(prop)[0]
        const val = resolved ? baseProps[resolved] : undefined
        return parseCssNumber(val, rootFontSize)
      },
    },
    getVariant: {
      enumerable: false,
      value(variantQuery: string, prop: string): string | undefined {
        const normalized = normalizeVariantQuery(variantQuery)
        const map = variantProps[normalized]
        if (!map) return undefined
        const resolved = resolveCssPropertyNames(prop)[0]
        return resolved ? map[resolved] : undefined
      },
    },
    dispose: {
      enumerable: false,
      value(): void {
        if (disposed) return
        disposed = true
        while (stoppers.length > 0) {
          const stop = stoppers.pop()
          stop?.()
        }
        listeners.clear()
        if (scope === 'global') {
          const targetEl = resolveTargetElement(options.target)
          if (targetEl) {
            for (const varName of writtenGlobalVars) {
              releaseGlobalVar(targetEl, varName)
            }
          }
          writtenGlobalVars.clear()
        }
        activeSlotKeys.clear()
      },
    },
    toString: {
      enumerable: false,
      value(): string {
        return className
      },
    },
    [Symbol.toPrimitive]: {
      enumerable: false,
      value(): string {
        return className
      },
    },
  }

  Object.defineProperties(handle, api)
  return handle as unknown as DynamicCsstsStyle
}

/**
 * Semantic alias for reactive dynamic styles driven by a getter function (e.g. Vue `ref` / `computed`).
 */
export function reactiveCss(
  getter: () => StyleObject,
  options: DynamicStyleOptions = {}
): DynamicCsstsStyle {
  return dynamicCss(getter, options)
}
