/**
 * CSSTS v2 Security & Sanitization Layer
 *
 * Defends against CSS injection, style-tag breakout (`</style>`),
 * legacy script execution (`expression(`, `javascript:`, `-moz-binding`),
 * rule injection (`{`, `}`, `;`, `@import`), and JS prototype pollution.
 */

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const SAFE_CSS_PROP_RE = /^[a-z][a-z0-9-]*$/
const SAFE_CUSTOM_PROP_RE = /^--[a-zA-Z0-9_-]+$/
const DANGEROUS_VALUE_RE = /<\/style|javascript:|vbscript:|expression\s*\(|-moz-binding|@import|behavior\s*:|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/i
const DANGEROUS_SELECTOR_RE = /<\/style|@import|[{}]|;|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/i

export function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_OBJECT_KEYS.has(key)
}

export function assertSafePropertyName(prop: string): string {
  if (typeof prop !== 'string' || prop.length === 0 || prop.length > 128) {
    throw new Error(`[cssts] Invalid CSS property name: "${String(prop)}"`)
  }
  if (SAFE_CUSTOM_PROP_RE.test(prop) || SAFE_CSS_PROP_RE.test(prop)) {
    return prop
  }
  throw new Error(`[cssts] Unsafe CSS property name: "${prop}"`)
}

export function assertSafeCssVarName(name: string): string {
  if (typeof name !== 'string' || !SAFE_CUSTOM_PROP_RE.test(name)) {
    throw new Error(`[cssts] Invalid CSS custom property name (must match --[a-zA-Z0-9_-]+): "${String(name)}"`)
  }
  return name
}

/**
 * Validates that a CSS declaration value cannot break out of a rule block
 * or inject executable payloads.
 */
export function assertSafeCssValue(value: string): string {
  if (typeof value !== 'string') {
    throw new Error(`[cssts] CSS value must be a string, received ${typeof value}`)
  }
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    throw new Error('[cssts] CSS value must not be empty')
  }
  if (DANGEROUS_VALUE_RE.test(trimmed)) {
    throw new Error(`[cssts] Unsafe CSS value rejected: "${trimmed}"`)
  }

  // Track string quotes and balanced parentheses; forbid unquoted `{`, `}`, `;`, and unclosed strings/comments
  let quote: '"' | "'" | null = null
  let parenDepth = 0
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!
    if (quote) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '/' && trimmed[i + 1] === '*') {
      throw new Error(`[cssts] CSS comments are not allowed in declaration values: "${trimmed}"`)
    }
    if (ch === '{' || ch === '}' || ch === ';') {
      throw new Error(`[cssts] Disallowed character "${ch}" in CSS value: "${trimmed}"`)
    }
    if (ch === '(') {
      parenDepth++
    } else if (ch === ')') {
      parenDepth--
      if (parenDepth < 0) {
        throw new Error(`[cssts] Unbalanced parentheses in CSS value: "${trimmed}"`)
      }
    }
  }
  if (quote !== null) {
    throw new Error(`[cssts] Unclosed string quote in CSS value: "${trimmed}"`)
  }
  if (parenDepth !== 0) {
    throw new Error(`[cssts] Unbalanced parentheses in CSS value: "${trimmed}"`)
  }
  return trimmed
}

export function assertSafeSelectorFragment(fragment: string): string {
  if (typeof fragment !== 'string' || fragment.trim().length === 0) {
    throw new Error(`[cssts] Invalid CSS selector fragment: "${String(fragment)}"`)
  }
  const trimmed = fragment.trim()
  if (DANGEROUS_SELECTOR_RE.test(trimmed)) {
    throw new Error(`[cssts] Unsafe CSS selector fragment rejected: "${trimmed}"`)
  }
  return trimmed
}

export function escapeCssIdent(ident: string): string {
  return ident.replace(/([^a-zA-Z0-9_-])/g, '\\$1')
}

export function hashFNV1a(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

/**
 * 64-bit dual-lane FNV-1a / Murmur-mix hash encoded in base36 (10-13 chars).
 * Eliminates 32-bit birthday-paradox collisions in large apps with tens of
 * thousands of arbitrary-value or deeply nested variant rules.
 */
export function hash64(input: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 ^= ch
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= ch + ((i + 1) & 0xff)
    h2 = Math.imul(h2, 0x85ebca6b)
    h2 ^= h2 >>> 13
  }
  // Final avalanche mix
  h1 ^= h2 >>> 16
  h1 = Math.imul(h1, 0x85ebca6b)
  h1 ^= h1 >>> 13
  h2 ^= h1 >>> 16
  h2 = Math.imul(h2, 0xc2b2ae35)
  h2 ^= h2 >>> 16
  const hi = (h1 >>> 0).toString(36).padStart(6, '0')
  const lo = (h2 >>> 0).toString(36).padStart(6, '0')
  return `${hi}${lo}`
}
