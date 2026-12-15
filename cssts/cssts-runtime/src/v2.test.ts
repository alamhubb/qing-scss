import { beforeEach, describe, expect, it } from 'vitest'
import {
  CSSTS_LAYER_DECLARATION,
  atom,
  atoms,
  calc,
  compose,
  configureSheet,
  css,
  cssVar,
  cx,
  defaultSheet,
  defineStaticAtom,
  defineTheme,
  defineTokens,
  dynamicCss,
  extractCss,
  getCssClassName,
  keyframes,
  merge,
  mix,
  ms,
  parseCssNumber,
  pct,
  px,
  reactiveCss,
  recipe,
  rem,
  resetAtomCache,
  resetSheet,
  staticCss,
} from './index'

describe('CSSTS v2 — Bidirectional TS <-> CSS Engine', () => {
  beforeEach(() => {
    resetSheet()
    configureSheet({ prefix: 'cssts-', useLayers: true, autoInject: true })
  })

  it('supports typed CSS units, arithmetic, and TS pixel extraction', () => {
    const base = px(16)
    const doubled = base.mul(2)
    const sum = base.add(8)
    const halfRem = rem(0.75)

    expect(doubled.css).toBe('32px')
    expect(doubled.n).toBe(32)
    expect(sum.css).toBe('24px')
    expect(halfRem.toPx()).toBe(12)
    expect(parseCssNumber('1.5rem')).toBe(24)
    expect(parseCssNumber('250ms')).toBe(250)
    expect(parseCssNumber('0.2s')).toBe(200)
    expect(calc('100% - 24px').css).toBe('calc(100% - 24px)')
    expect(mix('#0071e3', 90).css).toBe('color-mix(in oklab, #0071e3 90%, transparent)')
    expect(cssVar('--ui-primary').alpha(85).css).toBe(
      'color-mix(in oklab, var(--ui-primary) 85%, transparent)'
    )
  })

  it('enables bidirectional TS <-> CSS introspection & immutable derivation', () => {
    const gapUnit = px(8)
    const primary = cssVar('--ui-primary', '#0071e3')

    const card = css({
      display: 'flex',
      flexDirection: 'column',
      gap: gapUnit,
      padding: px(16),
      h: rem(3),
      bg: primary,
      rounded: px(12),
      transitionDuration: ms(150),
      $hover: {
        bg: primary.alpha(90),
      },
      $md: {
        $dark: {
          $hover: {
            borderColor: '#409cff',
          },
        },
      },
    })

    // CSS -> TS reads directly from the style object
    expect(card.get('display')).toBe('flex')
    expect(card.get('gap')).toBe('8px')
    expect(card.getNumber('gap')).toBe(8)
    expect(card.getNumber('height')).toBe(48)
    expect(card.getNumber('h')).toBe(48)
    expect(card.get('paddingLeft')).toBe('16px') // smart box-shorthand resolution
    expect(card.getNumber('paddingTop')).toBe(16)
    expect(card.getNumber('transitionDuration')).toBe(150)
    expect(card.getVariant('$hover', 'backgroundColor')).toBe(
      'color-mix(in oklab, var(--ui-primary, #0071e3) 90%, transparent)'
    )
    expect(card.getVariant('md:dark:hover', 'borderColor')).toBe('#409cff')
    expect(card.has('borderRadius')).toBe(true)
    expect(card.has('boxShadow')).toBe(false)

    // Vue :class safety — enumerable keys contain ONLY atomic class names (zero method leakage!)
    const enumKeys = Object.keys(card)
    expect(enumKeys.length).toBe(card.classes.length)
    expect(enumKeys).not.toContain('get')
    expect(enumKeys).not.toContain('props')
    expect(enumKeys).not.toContain('className')
    expect(String(card)).toBe(card.className)

    // Immutable extend / pick / omit / withVars / toInlineStyle
    const tallCard = card.extend({ h: px(64), paddingLeft: px(24) })
    expect(card.getNumber('height')).toBe(48) // original unchanged
    expect(tallCard.getNumber('height')).toBe(64)
    expect(tallCard.getNumber('paddingLeft')).toBe(24)

    const spacingOnly = tallCard.pick('gap', 'paddingLeft')
    expect(spacingOnly.get('gap')).toBe('8px')
    expect(spacingOnly.get('display')).toBeUndefined()

    const withoutBg = tallCard.omit('bg')
    expect(withoutBg.has('backgroundColor')).toBe(false)
    expect(withoutBg.has('display')).toBe(true)

    const withCustomVar = tallCard.withVars({ '--card-elevation': '2' })
    expect(withCustomVar.get('--card-elevation')).toBe('2')

    const inline = card.toInlineStyle()
    expect(inline.display).toBe('flex')
    expect(inline.borderRadius).toBe('12px')
  })

  it('compiles cascade layers, nested variants, data/aria/has/svg selectors, and keyframes', () => {
    const spin = keyframes('spin', {
      from: { transform: 'rotate(0deg)' },
      to: { transform: 'rotate(360deg)' },
    })

    const btn = css({
      padding: px(12),
      px: px(16),
      paddingLeft: px(20),
      animation: `${spin} 1s linear infinite`,
      $focusVisible: { outline: 'none' },
      $svg: { pointerEvents: 'none', size: px(16) },
      $data: {
        'state=open': { opacity: 1 },
        disabled: { opacity: 0.5 },
      },
      $aria: {
        'invalid=true': { borderColor: '#dc2626' },
      },
      $has: {
        '[role=checkbox]': { pr: 0 },
      },
    })

    const output = extractCss()
    expect(output).toContain(CSSTS_LAYER_DECLARATION)
    expect(output).toContain('@layer cssts.shorthands')
    expect(output).toContain('@layer cssts.shorthands-axis')
    expect(output).toContain('@layer cssts.atoms')
    expect(output).toContain('@layer cssts.variants')
    expect(output).toContain(':focus-visible')
    expect(output).toContain(' svg { pointer-events: none; }')
    expect(output).toContain('[data-state="open"]')
    expect(output).toContain('[data-disabled]')
    expect(output).toContain('[aria-invalid="true"]')
    expect(output).toContain(':has([role=checkbox])')
    expect(output).toContain(`@keyframes ${spin}`)
    expect(btn.classes.length).toBeGreaterThan(5)
  })

  it('resolves shorthand vs longhand conflicts cleanly within variant scopes', () => {
    const base = css({
      paddingLeft: px(20),
      paddingRight: px(20),
      $hover: { paddingLeft: px(24) },
    })
    const overridden = compose(base, css({ padding: px(8) }))

    // Base longhands evicted by later base shorthand, but $hover variant preserved
    expect(overridden.get('padding')).toBe('8px')
    expect(overridden.props['padding-left']).toBeUndefined()
    expect(overridden.get('paddingLeft')).toBe('8px') // resolved from shorthand
    expect(overridden.getVariant('hover', 'paddingLeft')).toBe('24px')

    // Legacy v1 merge() interop
    const merged = merge({ color_red: 'color', padding_left_8: 'padding-left' }, overridden)
    expect(merged['color_red']).toBe('color')
    expect(merged['padding_left_8']).toBeUndefined() // evicted by padding shorthand!
    expect(getCssClassName('displayFlex')).toBe('display_flex')
  })

  it('supports typed recipes with compound variants returning introspectable CsstsStyle', () => {
    const buttonRecipe = recipe({
      base: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: px(8),
        rounded: px(8),
      },
      variants: {
        variant: {
          primary: { bg: '#0071e3', color: '#ffffff' },
          ghost: { bg: 'transparent', color: '#1d1d1f' },
        },
        size: {
          sm: { h: px(32), px: px(12), fontSize: px(12) },
          md: { h: px(36), px: px(16), fontSize: px(14) },
        },
      },
      compoundVariants: [
        {
          when: { variant: 'primary', size: 'sm' },
          style: { fontWeight: 600 },
        },
      ],
      defaultVariants: {
        variant: 'primary',
        size: 'md',
      },
    })

    const defaultBtn = buttonRecipe()
    expect(defaultBtn.getNumber('height')).toBe(36)
    expect(defaultBtn.get('backgroundColor')).toBe('#0071e3')
    expect(defaultBtn.get('fontWeight')).toBeUndefined()

    const smPrimary = buttonRecipe({ size: 'sm' })
    expect(smPrimary.getNumber('height')).toBe(32)
    expect(smPrimary.get('fontWeight')).toBe('600')

    const custom = buttonRecipe({ variant: 'ghost', class: 'extra-utility' })
    expect(cx(custom)).toContain('extra-utility')
    expect(custom.get('backgroundColor')).toBe('transparent')
  })

  it('supports bidirectional design tokens and multi-mode themes', () => {
    const design = defineTokens({
      space: { sm: px(8), md: px(16) },
      color: { brand: '#0071e3' },
    })

    expect(design.tokens.space.md.name).toBe('--ui-space-md')
    expect(design.tokens.space.md.var).toBe('var(--ui-space-md, 16px)')
    expect(design.tokens.space.md.px).toBe(16)
    expect(design.tokens.color.brand.value).toBe('#0071e3')
    expect(design.toCss()).toContain('--ui-space-md: 16px;')

    const dujiaoTheme = defineTheme({
      name: 'dujiao',
      light: {
        primary: '#0071e3',
        radiusMd: rem(0.75),
      },
      dark: {
        primary: '#0a84ff',
      },
      inject: true,
    })

    expect(dujiaoTheme.getValue('primary', 'light')).toBe('#0071e3')
    expect(dujiaoTheme.getValue('primary', 'dark')).toBe('#0a84ff')
    expect(dujiaoTheme.getNumber('radiusMd')).toBe(12)
    expect(dujiaoTheme.tokens.primary.alpha(80).css).toContain('color-mix(in oklab')
    expect(dujiaoTheme.toCss()).toContain(':root[data-cssts-theme="dujiao"]')
    expect(dujiaoTheme.toCss()).toContain(':root[data-cssts-theme="dujiao"].dark')

    // Seamless use of theme token directly in css()
    const pill = css({
      bg: dujiaoTheme.tokens.primary,
      w: pct(100),
    })
    expect(pill.get('backgroundColor')).toContain('var(--ui-primary')
    expect(pill.get('width')).toBe('100%')
  })

  it('rejects CSS injection payloads, style-tag breakouts, and prototype pollution', () => {
    expect(() => css({ color: 'red; } </style><script>alert(1)</script>' })).toThrow()
    expect(() => css({ backgroundImage: 'url(javascript:alert(1))' })).toThrow()
    expect(() => css({ width: 'expression(alert(1))' })).toThrow()
    expect(() => css({ color: 'red /* comment */' })).toThrow()
    expect(() => css({ color: 'rgb(1, 2, 3' })).toThrow()
    expect(() => cssVar('bad var name')).toThrow()
    expect(() =>
      css({
        $selectors: {
          '& } body { display: none': { color: 'red' },
        },
      })
    ).toThrow()

    // Prototype pollution keys safely ignored
    const payload = JSON.parse('{"__proto__":{"polluted":"yes"},"color":"red"}')
    const safeStyle = css(payload)
    expect(safeStyle.get('color')).toBe('red')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('supports typed immutable StaticAtom constants (`paddingLeft16px`) and zero-injection staticCss()', () => {
    resetAtomCache()

    // 1. Zero-DOM-injection static atom constant (as emitted by compiler)
    const paddingLeft16px = defineStaticAtom('paddingLeft', '16px', 'cssts-padding-left_16px')
    expect(defaultSheet.getRuleCount()).toBe(0)
    expect(paddingLeft16px.className).toBe('cssts-padding-left_16px')
    expect(paddingLeft16px.property).toBe('padding-left')
    expect(paddingLeft16px.camelProperty).toBe('paddingLeft')
    expect(paddingLeft16px.value).toBe('16px')
    expect(paddingLeft16px.px).toBe(16)
    expect(paddingLeft16px.num).toBe(16)
    expect(paddingLeft16px.unit).toBe('px')
    expect(paddingLeft16px.isStatic).toBe(true)
    expect(Object.isFrozen(paddingLeft16px)).toBe(true)
    expect(Object.keys(paddingLeft16px)).toEqual(['cssts-padding-left_16px'])
    expect(String(paddingLeft16px)).toBe('cssts-padding-left_16px')

    // 2. Zero-DOM-injection staticCss() preserves full TS bidirectional introspection
    const staticCard = staticCss([
      ['cssts-display_flex', 'display', 'flex'],
      ['cssts-padding-left_16px', 'padding-left', '16px'],
      ['cssts-hover_opacity_abc', 'opacity', '0.9', '$hover'],
    ])
    expect(defaultSheet.getRuleCount()).toBe(0)
    expect(staticCard.isStatic).toBe(true)
    expect(staticCard.get('display')).toBe('flex')
    expect(staticCard.get('paddingLeft')).toBe('16px')
    expect(staticCard.getNumber('paddingLeft')).toBe(16)
    expect(staticCard.getVariant('hover', 'opacity')).toBe('0.9')

    // 3. Composing StaticAtom into css() preserves property metadata & conflict override
    const composed = css(paddingLeft16px, { paddingTop: px(8) })
    expect(composed.getNumber('paddingLeft')).toBe(16)
    expect(composed.getNumber('paddingTop')).toBe(8)

    // 4. On-demand typed `atoms` proxy & `atom()` lookup
    const p16 = atoms.paddingLeft16px
    expect(p16.px).toBe(16)
    expect(p16.value).toBe('16px')
    expect(atom('gap12px').px).toBe(12)
    expect(extractCss()).toContain('padding-left: 16px;')
    expect(extractCss()).toContain('gap: 12px;')
  })

  it('supports 60fps reactive/dynamic styles via permanent CSS-var slots without rule explosion', () => {
    // 1. Element-scoped multi-instance dynamic style (default)
    let color = 'red'
    let hoverColor = 'darkred'
    const dyn = reactiveCss(() => ({
      color,
      width: px(120),
      $hover: { color: hoverColor },
    }))

    const rulesAfterInit = defaultSheet.getRuleCount()
    expect(rulesAfterInit).toBe(3)
    expect(dyn.get('color')).toBe('red')
    expect(dyn.getNumber('width')).toBe(120)
    expect(dyn.getVariant('hover', 'color')).toBe('darkred')
    expect(dyn.bindings.class).toBe(dyn.className)
    expect(Object.values(dyn.bindings.style)).toContain('red')
    expect(extractCss()).toContain('var(--cssts-d-')

    // Simulate 100 rapid 60fps algorithmic updates -> ZERO new CSS rules created!
    for (let i = 0; i < 100; i++) {
      color = `hsl(${i * 3}, 80%, 50%)`
      hoverColor = `hsl(${i * 3}, 80%, 40%)`
      dyn.sync()
    }
    expect(defaultSheet.getRuleCount()).toBe(rulesAfterInit)
    expect(dyn.get('color')).toBe('hsl(297, 80%, 50%)')
    expect(dyn.getVariant('hover', 'color')).toBe('hsl(297, 80%, 40%)')

    // 2. Global exact-class reactive style (`<div class="colorRandom">`) + connect()
    const state = { color: 'red' }
    let triggerEffect: (() => void) | null = null
    const colorRandom = reactiveCss(
      () => ({
        color: state.color,
        $hover: { color: state.color === 'red' ? '#b91c1c' : '#15803d' },
      }),
      { name: 'colorRandom', exactClassName: true, scope: 'global' }
    )

    expect(colorRandom.className).toBe('colorRandom')
    expect(String(colorRandom)).toBe('colorRandom')
    expect(extractCss()).toContain('.colorRandom { color: var(--cssts-d-colorRandom-0); }')
    expect(extractCss()).toContain('.colorRandom:hover { color: var(--cssts-d-colorRandom-1); }')

    const stop = colorRandom.connect((fn) => {
      triggerEffect = fn
      fn()
      return () => {
        triggerEffect = null
      }
    })

    const countBeforeUpdate = defaultSheet.getRuleCount()
    state.color = 'green'
    triggerEffect!()
    expect(defaultSheet.getRuleCount()).toBe(countBeforeUpdate)
    expect(colorRandom.get('color')).toBe('green')
    expect(colorRandom.getVariant('hover', 'color')).toBe('#15803d')
    expect(colorRandom.vars['--cssts-d-colorRandom-0']).toBe('green')

    // Injection payloads still rejected in dynamic updates!
    expect(() => dynamicCss({ color: 'red; } </style>' })).toThrow()

    stop()
    colorRandom.dispose()
  })
})
