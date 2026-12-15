/**
 * CSSTS v2 Universal Variant System
 *
 * Supports arbitrary composable nesting of:
 * - Pseudo-classes ($hover, $focusVisible, $disabled, $active, $checked, ...)
 * - Pseudo-elements ($before, $after, $placeholder, $selection, ...)
 * - Group / Peer states ($groupHover, $peerFocus, ...)
 * - Color mode & responsive media ($dark, $light, $sm, $md, $lg, $xl, $2xl, $motionReduce, $print)
 * - Data / ARIA / Structural selectors ($data, $aria, $svg, $has, $not, $where, $selectors)
 * - Arbitrary @media & @container queries ($media, $container)
 */

import { assertSafeSelectorFragment } from './security'

export type VariantTransform =
  | { kind: 'selector'; key: string; apply: (selector: string) => string }
  | { kind: 'atRule'; key: string; atRule: string }

export const BREAKPOINTS = {
  sm: '640px',
  md: '768px',
  lg: '1024px',
  xl: '1280px',
  '2xl': '1536px',
} as const

export const STATIC_VARIANTS = {
  // Pseudo-classes
  $hover: { kind: 'selector', key: 'hover', apply: (s: string) => `${s}:hover` },
  $focus: { kind: 'selector', key: 'focus', apply: (s: string) => `${s}:focus` },
  $focusVisible: { kind: 'selector', key: 'focus-visible', apply: (s: string) => `${s}:focus-visible` },
  $focusWithin: { kind: 'selector', key: 'focus-within', apply: (s: string) => `${s}:focus-within` },
  $active: { kind: 'selector', key: 'active', apply: (s: string) => `${s}:active` },
  $disabled: { kind: 'selector', key: 'disabled', apply: (s: string) => `${s}:disabled` },
  $enabled: { kind: 'selector', key: 'enabled', apply: (s: string) => `${s}:enabled` },
  $visited: { kind: 'selector', key: 'visited', apply: (s: string) => `${s}:visited` },
  $checked: { kind: 'selector', key: 'checked', apply: (s: string) => `${s}:checked` },
  $indeterminate: { kind: 'selector', key: 'indeterminate', apply: (s: string) => `${s}:indeterminate` },
  $first: { kind: 'selector', key: 'first', apply: (s: string) => `${s}:first-child` },
  $last: { kind: 'selector', key: 'last', apply: (s: string) => `${s}:last-child` },
  $only: { kind: 'selector', key: 'only', apply: (s: string) => `${s}:only-child` },
  $odd: { kind: 'selector', key: 'odd', apply: (s: string) => `${s}:nth-child(odd)` },
  $even: { kind: 'selector', key: 'even', apply: (s: string) => `${s}:nth-child(even)` },
  $empty: { kind: 'selector', key: 'empty', apply: (s: string) => `${s}:empty` },
  $open: { kind: 'selector', key: 'open', apply: (s: string) => `${s}:is([open], :popover-open, :open)` },
  $placeholderShown: { kind: 'selector', key: 'placeholder-shown', apply: (s: string) => `${s}:placeholder-shown` },
  $readOnly: { kind: 'selector', key: 'read-only', apply: (s: string) => `${s}:read-only` },
  $required: { kind: 'selector', key: 'required', apply: (s: string) => `${s}:required` },
  $invalid: { kind: 'selector', key: 'invalid', apply: (s: string) => `${s}:invalid` },
  $valid: { kind: 'selector', key: 'valid', apply: (s: string) => `${s}:valid` },

  // Pseudo-elements
  $before: { kind: 'selector', key: 'before', apply: (s: string) => `${s}::before` },
  $after: { kind: 'selector', key: 'after', apply: (s: string) => `${s}::after` },
  $placeholder: { kind: 'selector', key: 'placeholder', apply: (s: string) => `${s}::placeholder` },
  $selection: { kind: 'selector', key: 'selection', apply: (s: string) => `${s}::selection` },
  $file: { kind: 'selector', key: 'file', apply: (s: string) => `${s}::file-selector-button` },
  $marker: { kind: 'selector', key: 'marker', apply: (s: string) => `${s}::marker` },
  $backdrop: { kind: 'selector', key: 'backdrop', apply: (s: string) => `${s}::backdrop` },

  // Group / Peer combinators
  $groupHover: { kind: 'selector', key: 'group-hover', apply: (s: string) => `.group:hover ${s}` },
  $groupFocus: { kind: 'selector', key: 'group-focus', apply: (s: string) => `.group:focus ${s}` },
  $groupFocusVisible: { kind: 'selector', key: 'group-focus-visible', apply: (s: string) => `.group:focus-visible ${s}` },
  $groupActive: { kind: 'selector', key: 'group-active', apply: (s: string) => `.group:active ${s}` },
  $groupDisabled: { kind: 'selector', key: 'group-disabled', apply: (s: string) => `.group:disabled ${s}` },
  $peerHover: { kind: 'selector', key: 'peer-hover', apply: (s: string) => `.peer:hover ~ ${s}` },
  $peerFocus: { kind: 'selector', key: 'peer-focus', apply: (s: string) => `.peer:focus ~ ${s}` },
  $peerChecked: { kind: 'selector', key: 'peer-checked', apply: (s: string) => `.peer:checked ~ ${s}` },
  $peerDisabled: { kind: 'selector', key: 'peer-disabled', apply: (s: string) => `.peer:disabled ~ ${s}` },

  // Color scheme & theme context
  $dark: { kind: 'selector', key: 'dark', apply: (s: string) => `.dark ${s}` },
  $light: { kind: 'selector', key: 'light', apply: (s: string) => `:root:not(.dark) ${s}` },

  // Child SVG helper (ubiquitous in shadcn-vue / icon buttons)
  $svg: { kind: 'selector', key: 'svg', apply: (s: string) => `${s} svg` },

  // Responsive breakpoints (mobile-first min-width)
  $sm: { kind: 'atRule', key: 'sm', atRule: `@media (min-width: ${BREAKPOINTS.sm})` },
  $md: { kind: 'atRule', key: 'md', atRule: `@media (min-width: ${BREAKPOINTS.md})` },
  $lg: { kind: 'atRule', key: 'lg', atRule: `@media (min-width: ${BREAKPOINTS.lg})` },
  $xl: { kind: 'atRule', key: 'xl', atRule: `@media (min-width: ${BREAKPOINTS.xl})` },
  $2xl: { kind: 'atRule', key: '2xl', atRule: `@media (min-width: ${BREAKPOINTS['2xl']})` },

  // Media feature queries
  $motionReduce: { kind: 'atRule', key: 'motion-reduce', atRule: '@media (prefers-reduced-motion: reduce)' },
  $motionSafe: { kind: 'atRule', key: 'motion-safe', atRule: '@media (prefers-reduced-motion: no-preference)' },
  $print: { kind: 'atRule', key: 'print', atRule: '@media print' },
  $portrait: { kind: 'atRule', key: 'portrait', atRule: '@media (orientation: portrait)' },
  $landscape: { kind: 'atRule', key: 'landscape', atRule: '@media (orientation: landscape)' },
} as const satisfies Record<string, VariantTransform>

export const MAP_VARIANT_KEYS = new Set([
  '$data',
  '$aria',
  '$has',
  '$not',
  '$where',
  '$media',
  '$container',
  '$selectors',
])

export type StaticVariantKey = keyof typeof STATIC_VARIANTS

export function isVariantKey(key: string): boolean {
  return key.startsWith('$') && (key in STATIC_VARIANTS || MAP_VARIANT_KEYS.has(key))
}

function formatAttrCondition(prefix: 'data' | 'aria', rawCondition: string): string {
  const safe = assertSafeSelectorFragment(rawCondition)
  const eqIdx = safe.indexOf('=')
  if (eqIdx === -1) {
    return `[${prefix}-${safe}]`
  }
  const attr = safe.slice(0, eqIdx).trim()
  let val = safe.slice(eqIdx + 1).trim()
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1)
  }
  const escapedVal = val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `[${prefix}-${attr}="${escapedVal}"]`
}

export function buildMapVariantTransform(mapKey: string, condition: string): VariantTransform {
  const safe = assertSafeSelectorFragment(condition)
  switch (mapKey) {
    case '$data': {
      const attrSel = formatAttrCondition('data', safe)
      return {
        kind: 'selector',
        key: `data[${safe}]`,
        apply: (s) => `${s}${attrSel}`,
      }
    }
    case '$aria': {
      const attrSel = formatAttrCondition('aria', safe)
      return {
        kind: 'selector',
        key: `aria[${safe}]`,
        apply: (s) => `${s}${attrSel}`,
      }
    }
    case '$has':
      return {
        kind: 'selector',
        key: `has(${safe})`,
        apply: (s) => `${s}:has(${safe})`,
      }
    case '$not':
      return {
        kind: 'selector',
        key: `not(${safe})`,
        apply: (s) => `${s}:not(${safe})`,
      }
    case '$where':
      return {
        kind: 'selector',
        key: `where(${safe})`,
        apply: (s) => `${s}:where(${safe})`,
      }
    case '$media': {
      const query = safe.startsWith('@media') ? safe : `@media ${safe}`
      return {
        kind: 'atRule',
        key: `media[${safe}]`,
        atRule: query,
      }
    }
    case '$container': {
      const query = safe.startsWith('@container') ? safe : `@container ${safe}`
      return {
        kind: 'atRule',
        key: `container[${safe}]`,
        atRule: query,
      }
    }
    case '$selectors': {
      return {
        kind: 'selector',
        key: `sel[${safe}]`,
        apply: (s) => (safe.includes('&') ? safe.replace(/&/g, s) : `${s} ${safe}`),
      }
    }
    default:
      throw new Error(`[cssts] Unsupported map variant key: "${mapKey}"`)
  }
}

export interface CompiledVariantChain {
  readonly key: string
  readonly atRules: readonly string[]
  readonly buildSelector: (baseSelector: string) => string
}

export function compileVariantChain(chain: readonly VariantTransform[]): CompiledVariantChain {
  if (chain.length === 0) {
    return {
      key: '',
      atRules: [],
      buildSelector: (base) => base,
    }
  }
  const key = chain.map((v) => v.key).join(':')
  const atRules: string[] = []
  const selectorSteps: Array<(s: string) => string> = []
  for (const step of chain) {
    if (step.kind === 'atRule') {
      atRules.push(step.atRule)
    } else {
      selectorSteps.push(step.apply)
    }
  }
  return {
    key,
    atRules,
    buildSelector(baseSelector: string): string {
      let current = baseSelector
      for (const step of selectorSteps) {
        current = step(current)
      }
      return current
    },
  }
}

/**
 * Normalizes a variant query string for TS introspection (`style.getVariant(...)`).
 * Examples:
 *   '$hover' -> 'hover'
 *   'hover' -> 'hover'
 *   '$md:$hover' -> 'md:hover'
 *   '$focusVisible' -> 'focus-visible'
 */
export function normalizeVariantQuery(query: string): string {
  const staticMap = STATIC_VARIANTS as Record<string, VariantTransform>
  return query
    .split(':')
    .map((part) => {
      const trimmed = part.trim()
      if (trimmed in staticMap) {
        return staticMap[trimmed]!.key
      }
      const withDollar = `$${trimmed}`
      if (withDollar in staticMap) {
        return staticMap[withDollar]!.key
      }
      return trimmed.startsWith('$') ? trimmed.slice(1) : trimmed
    })
    .join(':')
}
