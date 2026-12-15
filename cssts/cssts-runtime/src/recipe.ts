/**
 * CSSTS v2 Typed Variant Recipes
 *
 * Replaces `class-variance-authority` (cva) + `clsx` + `tailwind-merge` with a single
 * typed, introspectable CSSTS primitive. Every recipe invocation returns a `CsstsStyle`,
 * so TS can both render it (`:class="btn"`, `btn.className`) AND inspect its computed
 * declarations (`btn.getNumber('height')`, `btn.get('paddingInline')`).
 */

import { cssWithSheet, type CsstsStyle, type StyleInput } from './style'
import { defaultSheet, type CsstsStylesheet } from './sheet'

export type RecipeVariantMap = Record<string, Record<string, StyleInput>>

export type RecipeSelection<V extends RecipeVariantMap> = {
  [K in keyof V]?: keyof V[K] | null | undefined
}

export interface CompoundVariantRule<V extends RecipeVariantMap> {
  when: {
    [K in keyof V]?: keyof V[K] | readonly (keyof V[K])[]
  }
  style: StyleInput
}

export interface RecipeDefinition<V extends RecipeVariantMap = RecipeVariantMap> {
  base?: StyleInput
  variants?: V
  compoundVariants?: readonly CompoundVariantRule<V>[]
  defaultVariants?: {
    [K in keyof V]?: keyof V[K]
  }
}

export interface CsstsRecipe<V extends RecipeVariantMap> {
  (selection?: RecipeSelection<V> & { class?: StyleInput; className?: StyleInput }, extra?: StyleInput): CsstsStyle
  readonly config: RecipeDefinition<V>
  readonly variants: V
  readonly defaultVariants: Partial<{ [K in keyof V]: keyof V[K] }>
}

export type RecipeProps<R> = R extends CsstsRecipe<infer V>
  ? { [K in keyof V]?: keyof V[K] | null | undefined }
  : never

export function recipe<V extends RecipeVariantMap>(
  config: RecipeDefinition<V>,
  sheet: CsstsStylesheet = defaultSheet
): CsstsRecipe<V> {
  const variants = (config.variants ?? {}) as V
  const defaultVariants = (config.defaultVariants ?? {}) as Partial<{ [K in keyof V]: keyof V[K] }>
  const compoundVariants = config.compoundVariants ?? []

  // Eagerly compile base and static variant styles so rules are registered cleanly
  const compiledBase = config.base ? cssWithSheet(sheet, config.base) : undefined
  const compiledVariants: Record<string, Record<string, CsstsStyle>> = {}
  for (const [group, options] of Object.entries(variants)) {
    compiledVariants[group] = {}
    for (const [optKey, optStyle] of Object.entries(options)) {
      compiledVariants[group]![optKey] = cssWithSheet(sheet, optStyle)
    }
  }

  const fn = (
    selection?: RecipeSelection<V> & { class?: StyleInput; className?: StyleInput },
    extra?: StyleInput
  ): CsstsStyle => {
    const resolved: Record<string, unknown> = {}
    const parts: StyleInput[] = []
    if (compiledBase) parts.push(compiledBase)

    for (const group of Object.keys(variants)) {
      const explicit = selection ? (selection as Record<string, unknown>)[group] : undefined
      const chosen =
        explicit !== undefined && explicit !== null
          ? explicit
          : (defaultVariants as Record<string, unknown>)[group]
      if (chosen !== undefined && chosen !== null) {
        const chosenKey = String(chosen)
        resolved[group] = chosenKey
        const style = compiledVariants[group]?.[chosenKey]
        if (style) parts.push(style)
      }
    }

    for (const compound of compoundVariants) {
      let matched = true
      for (const [group, expected] of Object.entries(compound.when)) {
        const actual = resolved[group]
        if (Array.isArray(expected)) {
          if (!expected.map(String).includes(String(actual))) {
            matched = false
            break
          }
        } else if (String(actual) !== String(expected)) {
          matched = false
          break
        }
      }
      if (matched) {
        parts.push(compound.style)
      }
    }

    if (selection?.class) parts.push(selection.class)
    if (selection?.className) parts.push(selection.className)
    if (extra) parts.push(extra)

    return cssWithSheet(sheet, ...parts)
  }

  Object.defineProperties(fn, {
    config: { value: Object.freeze(config), enumerable: false },
    variants: { value: variants, enumerable: false },
    defaultVariants: { value: Object.freeze(defaultVariants), enumerable: false },
  })

  return fn as CsstsRecipe<V>
}
