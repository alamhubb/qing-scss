/**
 * CSSTS Vue Reactivity Adapter (`cssts-ts/vue`)
 *
 * Bridges `reactiveCss()` with Vue's reactivity system without adding a hard runtime
 * dependency on `vue`. Fixes the `scope: 'element'` template reactivity gap so
 * `<div v-bind="bar.bindings">` automatically re-renders when any `ref`/`computed`
 * changes, and automatically disposes watchers & global CSS variables on scope teardown.
 */

import {
  reactiveCss,
  type DynamicCsstsStyle,
  type DynamicStyleBindings,
  type DynamicStyleOptions,
} from './dynamic'
import type { StyleObject } from './style'

export interface VueReactivityBindings {
  /** Vue `shallowReactive` or `reactive` */
  shallowReactive?: <T extends object>(target: T) => T
  reactive?: <T extends object>(target: T) => T
  /** Vue `watchEffect` */
  watchEffect: (effect: () => void) => (() => void) | void
  /** Vue `onScopeDispose` or `onUnmounted` */
  onScopeDispose?: (fn: () => void) => void
  onUnmounted?: (fn: () => void) => void
}

/**
 * Creates a Vue-reactive CSSTS dynamic style with automatic `watchEffect` tracking,
 * reactive `bindings` (so `<div v-bind="style.bindings">` updates reliably), and
 * automatic `dispose()` on component / effectScope teardown.
 *
 * Example:
 * ```ts
 * import { ref, shallowReactive, watchEffect, onScopeDispose } from 'vue'
 * import { useReactiveCss } from 'cssts-ts/vue'
 *
 * const color = ref('red')
 * const bar = useReactiveCss(
 *   () => ({ color: color.value, $hover: { opacity: 0.85 } }),
 *   { name: 'bar' },
 *   { shallowReactive, watchEffect, onScopeDispose }
 * )
 * // Template: <div v-bind="bar.bindings" />
 * ```
 */
export function useReactiveCss(
  getter: () => StyleObject,
  options: Omit<DynamicStyleOptions, 'createReactiveBindings'> = {},
  vueApi: VueReactivityBindings
): DynamicCsstsStyle {
  const makeReactive = vueApi.shallowReactive ?? vueApi.reactive
  const handle = reactiveCss(getter, {
    ...options,
    createReactiveBindings: makeReactive
      ? (initial: DynamicStyleBindings) => makeReactive(initial)
      : undefined,
  })

  handle.connect(vueApi.watchEffect)

  const registerCleanup = vueApi.onScopeDispose ?? vueApi.onUnmounted
  if (registerCleanup) {
    registerCleanup(() => {
      handle.dispose()
    })
  }

  return handle
}

/**
 * Factory helper to bind Vue's reactivity primitives once per app so components can simply call:
 * `const bar = useCss(() => ({ color: color.value }))`
 */
export function createVueReactiveCss(vueApi: VueReactivityBindings) {
  return function useBoundReactiveCss(
    getter: () => StyleObject,
    options: Omit<DynamicStyleOptions, 'createReactiveBindings'> = {}
  ): DynamicCsstsStyle {
    return useReactiveCss(getter, options, vueApi)
  }
}
