/**
 * CSSTS v2 — TypeScript-First Bidirectional Atomic CSS Runtime
 *
 * Bridges TypeScript and CSS into a single unified language:
 * - TS -> CSS: typed units (`px`, `rem`, `ms`, `calc`, `mix`), live `cssVar`,
 *   composable nested variants (`$hover`, `$focusVisible`, `$dark`, `$md`, `$data`, `$aria`, `$svg`, `$has`),
 *   typed variant recipes (`recipe`), and multi-mode themes (`defineTokens`, `defineTheme`).
 * - CSS -> TS: every `CsstsStyle` is directly inspectable in TypeScript
 *   (`style.get()`, `style.getNumber()`, `style.getVariant()`, `style.props`, `style.toInlineStyle()`)
 *   and immutable (`style.extend()`, `style.pick()`, `style.omit()`, `style.withVars()`).
 * - Safety & Cascade: deterministic `@layer cssts.tokens < shorthands < shorthands-axis < atoms < variants`,
 *   shorthand/longhand conflict resolution, strict CSS injection defense, and CSP nonce support.
 * - Full backwards compatibility with CSSTS v1 (`merge`, `getCssClassName`, `parseTsAtomName`, `CSSTS_CONFIG`).
 */

export {
  assertSafeCssValue,
  assertSafeCssVarName,
  assertSafePropertyName,
  assertSafeSelectorFragment,
  escapeCssIdent,
  hashFNV1a,
  isForbiddenKey,
} from './security'

export {
  CSSTS_CONFIG,
  CSS_PROPERTY_ALIASES,
  CSS_PROPERTY_NAME_MAP,
  SHORTHAND_CONFLICT_MAP,
  UNITLESS_PROPERTIES,
  camelToKebab,
  getCssClassName,
  getCssProperty,
  getCssValue,
  getPropertyLayerTier,
  parseTsAtomName,
  resolveCssPropertyNames,
  type CssPropertyAtomName,
  type ParsedCssAtomName,
  type PropertyLayerTier,
} from './properties'

export {
  CSS_EXPR_SYMBOL,
  CSS_UNIT_SYMBOL,
  CSS_VAR_SYMBOL,
  calc,
  cssVar,
  deg,
  dvh,
  dvw,
  em,
  fr,
  isCssExpr,
  isCssUnit,
  isCssVarRef,
  mix,
  ms,
  parseCssNumber,
  pct,
  px,
  rawExpr,
  rem,
  sec,
  serializeCssValue,
  vh,
  vw,
  type CssExpr,
  type CssUnit,
  type CssUnitType,
  type CssValueInput,
  type CssVarRef,
} from './values'

export {
  BREAKPOINTS,
  MAP_VARIANT_KEYS,
  STATIC_VARIANTS,
  buildMapVariantTransform,
  compileVariantChain,
  isVariantKey,
  normalizeVariantQuery,
  type CompiledVariantChain,
  type StaticVariantKey,
  type VariantTransform,
} from './variants'

export {
  CSSTS_LAYER_DECLARATION,
  CSSTS_LAYER_ORDER,
  CsstsStylesheet,
  configureSheet,
  defaultSheet,
  extractCss,
  resetSheet,
  type CompiledAtomRule,
  type CsstsLayerName,
  type SheetConfig,
} from './sheet'

export {
  CSSTS_STATIC_ATOM_SYMBOL,
  atom,
  atoms,
  defineStaticAtom,
  isStaticAtom,
  resetAtomCache,
  type AtomLookupOptions,
  type CuratedAtomsMap,
  type StaticAtom,
} from './atoms'

export {
  CSSTS_STYLE_SYMBOL,
  compose,
  css,
  cssWithSheet,
  cx,
  isCsstsStyle,
  keyframes,
  merge,
  staticCss,
  type BaseStyleProperties,
  type ClassObject,
  type CssClassInput,
  type CssClassRecord,
  type CssCustomPropertyMap,
  type CsstsStyle,
  type ErgonomicAliasKey,
  type KeyframeMap,
  type StaticCssEntry,
  type StyleInput,
  type StyleObject,
  type VariantStyleBlocks,
} from './style'

export {
  CSSTS_DYNAMIC_STYLE_SYMBOL,
  dynamicCss,
  isDynamicCsstsStyle,
  reactiveCss,
  type DynamicCsstsStyle,
  type DynamicStyleBindings,
  type DynamicStyleOptions,
  type DynamicStyleScope,
} from './dynamic'

export {
  recipe,
  type CompoundVariantRule,
  type CsstsRecipe,
  type RecipeDefinition,
  type RecipeProps,
  type RecipeSelection,
  type RecipeVariantMap,
} from './recipe'

export {
  defineTheme,
  defineTokens,
  type CsstsTheme,
  type CsstsToken,
  type DefineThemeInput,
  type DefineTokensOptions,
  type ResolvedTokenTree,
  type ThemeTokenEntry,
  type TokenCollection,
  type TokenSchemaNode,
} from './theme'

import {
  CSSTS_CONFIG,
  getCssClassName,
  getCssProperty,
  getCssValue,
  parseTsAtomName,
} from './properties'
import { calc, cssVar, mix, ms, parseCssNumber, pct, px, rem } from './values'
import { configureSheet, defaultSheet, extractCss, resetSheet } from './sheet'
import { atom, atoms, defineStaticAtom } from './atoms'
import { dynamicCss, reactiveCss } from './dynamic'
import { compose, css, cx, keyframes, merge, staticCss } from './style'
import { recipe } from './recipe'
import { defineTheme, defineTokens } from './theme'

export const cssts = {
  // v2 TS-first API
  css,
  staticCss,
  dynamicCss,
  reactiveCss,
  defineStaticAtom,
  atom,
  atoms,
  compose,
  cx,
  recipe,
  keyframes,
  defineTokens,
  defineTheme,
  px,
  rem,
  pct,
  ms,
  calc,
  mix,
  cssVar,
  parseCssNumber,
  sheet: defaultSheet,
  configureSheet,
  extractCss,
  resetSheet,

  // v1 backwards-compatible API
  merge,
  $cls: merge,
  getCssClassName,
  getCssProperty,
  getCssValue,
  parseTsAtomName,
  CSSTS_CONFIG,
  version: '2.0.0',
}

export default cssts
