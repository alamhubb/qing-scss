# CSSTS v2 Architecture — TypeScript-First Bidirectional Atomic CSS

## Design Goal

Unify **TypeScript** and **CSS** into a single strongly-typed, bidirectional system rather than two disconnected worlds:

- **TS -> CSS**: TypeScript variables, unit arithmetic (`px(16).add(8)`, `rem(0.75)`), theme tokens (`theme.tokens.primary.alpha(90)`), reactive/dynamic expressions, and composable nested variants (`$hover`, `$focusVisible`, `$dark`, `$md`, `$data`, `$aria`, `$svg`, `$has`, `$container`) compile directly into deterministic atomic CSS.
- **CSS -> TS**: Every style (`CsstsStyle`), recipe (`recipe()`), and theme (`defineTheme()`) is an immutable, introspectable TypeScript value:
  - `style.get('paddingInline')` -> `'16px'` (with smart box-shorthand fallback)
  - `style.getNumber('height')` -> `36` (px/ms/unitless ready for JS layout, canvas, charts, virtual scroll)
  - `style.getVariant('$md:$dark:$hover', 'borderColor')` -> `'#409cff'`
  - `style.extend(...)`, `style.pick(...)`, `style.omit(...)`, `style.withVars(...)`, `style.toInlineStyle()`
  - `theme.getValue('--ui-primary', 'dark')` / `token.read()` / `token.set(...)`

## Layered Module Architecture (`cssts/cssts/cssts-runtime/src/`)

| Module | Responsibility |
| --- | --- |
| `security.ts` | Injection defense (`</style>`, `javascript:`, `expression(`, `@import`, unquoted `{}/;`, comments, unbalanced parens/quotes, prototype pollution keys), CSS ident escaping, FNV-1a hashing |
| `properties.ts` | Complete W3C CSS property map, ergonomic aliases (`bg`, `px`, `py`, `w`, `h`, `size`, `rounded`, `shadow`, `z`), shorthand/longhand conflict graph, Cascade Layer tiering, v1 atom parser |
| `values.ts` | Typed units (`px`, `rem`, `em`, `pct`, `vh`, `vw`, `ms`, `sec`, `deg`, `fr`) with arithmetic, `calc()`, `mix()`, live `cssVar()` (`alpha`, `read`, `set`), `parseCssNumber()` |
| `variants.ts` | Universal composable variant compiler (`$hover`, `$focusVisible`, `$disabled`, `$dark`, `$sm`..`$2xl`, `$groupHover`, `$peerFocus`, `$svg`, `$data`, `$aria`, `$has`, `$not`, `$where`, `$media`, `$container`, `$selectors`) |
| `sheet.ts` | Isomorphic Cascade-Layered stylesheet engine (`@layer cssts.tokens, cssts.shorthands, cssts.shorthands-axis, cssts.atoms, cssts.variants;`), browser injection with CSP `nonce`, SSR `extractCss()` |
| `atoms.ts` | Frozen typed static atom constants (`defineStaticAtom`, `atom`, `atoms.paddingLeft16px` with `.px`, `.num`, `.unit`, `.value`, `.className`) |
| `style.ts` | `css()`, `staticCss()` (zero-DOM-injection for compiler-extracted static CSS), `compose()`, `cx()`, `merge()`, `keyframes()`, immutable `CsstsStyle` |
| `dynamic.ts` | Reactive/algorithmic `dynamicCss()` & `reactiveCss()` backed by permanent CSS rules + O(1) CSS Custom Property slots (`scope: 'element' | 'global'`, 60fps zero rule explosion) |
| `recipe.ts` | Typed variant recipes (`recipe()`) with `compoundVariants` & `defaultVariants` returning introspectable `CsstsStyle` |
| `theme.ts` | Bidirectional `defineTokens()` & `defineTheme()` with light/dark TS readouts, live DOM read/set, and `@layer cssts.tokens` emission |

## Dual-Mode Static vs Dynamic Compilation (`cssts-ovs-native`)

- **Tier 1 — Static / Immutable (`static css { ... }` or auto-analyzed static `css { ... }`)**:
  - `static css { ... }` enforces compile-time immutability (rejecting dynamic runtime expressions with a clear compile error).
  - Purely static `css { ... }` blocks are automatically extracted at build time into `virtual:cssts.css` and emit zero-DOM-injection `staticCss([...])` — matching Tailwind's zero-runtime CSS performance while preserving full TS introspection (`style.getNumber('paddingLeft')`).
  - `virtual:csstsAtom` exports frozen `defineStaticAtom(...)` constants exposing `.px`, `.num`, `.value`, `.property`, `.className`.
- **Tier 2 — Dynamic / Reactive (`css { color: a.value }` or `reactiveCss(() => ({ color: a.value }))`)**:
  - Uses permanent CSS rules pointing to custom property slots (`color: var(--cssts-d-...)`), so 60fps updates or reactive `ref` mutations only update CSS variables in O(1) with zero `<style>` rule creation.

## Native Compiler & Multi-App Integration

- **`cssts-ovs-native` (`CssTsCompiler.java`)**:
  - Backwards-compatible with v1 `css { displayFlex, btn$$hover }` (now emitting property-keyed conflict values for deterministic `merge()`).
  - Supports v2 TS-interop syntax inside `.cssts` / `.ovs`: `css { displayFlex, gap: cardGap, bg: primary, hover: { opacity0p9, bg: primary.alpha(90) } }` compiles into `cssts-ts` v2 `css(...)`.
- **`@qinall/cssts-ui` (`cssts-ui/`)**:
  - Unified multi-theme design system (`myagent`, `sub2api`, `dujiao`, `dujiao-admin`) backed by CSSTS v2 `defineTheme()`, `recipe()`, `cx()`, and CSSTS-aware `cn()`.
  - Cooperates cleanly with Tailwind v4 via explicit cascade layer ordering:
    `@layer theme, base, components, cssts.tokens, cssts.shorthands, cssts.shorthands-axis, cssts.atoms, cssts.variants, utilities;`
