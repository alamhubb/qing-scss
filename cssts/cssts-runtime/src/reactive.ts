/**
 * CSSTS Reactive Sub-Entry (`cssts-ts/reactive`)
 *
 * Exposes the O(1) CSS Custom Property slot engine for 60fps animations,
 * algorithmic styling, and reactive state bindings.
 */

export {
  CSSTS_DYNAMIC_STYLE_SYMBOL,
  dynamicCss,
  isDynamicCsstsStyle,
  reactiveCss,
  type DynamicCsstsStyle,
  type DynamicStyleBindings,
  type DynamicStyleListener,
  type DynamicStyleOptions,
  type DynamicStyleScope,
} from './dynamic'

export {
  CSSTS_LAYER_DECLARATION,
  CSSTS_LAYER_ORDER,
  CsstsStylesheet,
  configureSheet,
  createSheet,
  defaultSheet,
  extractCss,
  extractStyleTag,
  getActiveSheet,
  hydrateSheet,
  resetSheet,
  runWithSheet,
  type CssPropertyRegistrationOptions,
  type SheetConfig,
  type SheetInjectionMode,
} from './sheet'

export {
  calc,
  cssVar,
  deg,
  dvh,
  dvw,
  em,
  fr,
  mix,
  ms,
  parseCssNumber,
  pct,
  px,
  rawExpr,
  rem,
  sec,
  vh,
  vw,
  type CssExpr,
  type CssUnit,
  type CssUnitType,
  type CssValueInput,
  type CssVarRef,
} from './values'
