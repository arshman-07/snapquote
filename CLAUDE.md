# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Code comments

When writing code, add comments that explain what's going on. Keep them moderate —
not an essay, not a single cryptic word. The goal is that the maintainer can skim the
code and understand what each part is doing and why. Comment the intent of non-obvious
blocks, not every line.

## Commands

```bash
npx expo start          # start dev server (prompts for platform)
npx expo start --ios    # iOS simulator
npx expo start --android # Android emulator
npx expo start --web    # browser
npm run lint            # ESLint via expo lint
npm run reset-project   # move starter code to app-example/, blank out src/app/
```

There is no test suite configured yet.

## Architecture

### Source layout

All application code lives under `src/`. The TypeScript path alias `@/*` maps to `src/*` and `@/assets/*` maps to `assets/`.

### Routing

Expo Router with file-based routing. The root `_layout.tsx` is a `Stack` (wrapped in
`ThemeProvider` + `AnimatedSplashOverlay`) so the tabs and the quote flow are siblings:

- `src/app/_layout.tsx` — root `Stack`; hosts `(tabs)` and `(quote)` (the latter presented as a modal)
- `src/app/(auth)/` — `login.tsx`, `sign-up.tsx`; shown only without a session (`Stack.Protected`)
- `src/app/(tabs)/_layout.tsx` — renders `AppTabs`. Each tab is its own native `Stack` (for
  the iOS large-title navigation bar):
  - `(tabs)/(home)/_layout.tsx` + `index.tsx` — Home tab (`/`)
  - `(tabs)/(quotes)/_layout.tsx` + `quotes.tsx` — Quotes tab (`/quotes`)
- `src/app/(quote)/_layout.tsx` — `Stack` (native header per step) wrapped in
  `QuoteDraftProvider`; the multi-step quote wizard
  - `new-quote.tsx` (`/new-quote`) → `photo.tsx` → `materials.tsx` → `labour.tsx` → `summary.tsx`

Route groups (`(tabs)`, `(home)`, `(quotes)`, `(quote)`) don't appear in the URL, so the tab
paths stay `/` and `/quotes`; tab triggers are named after the groups (`(home)`, `(quotes)`).
The quote flow shares one draft via `QuoteDraftProvider` (`src/context/quote-draft.tsx`) — each step
reads/writes the same `QuoteDraft` instead of threading params. Derived values (area, materials/labour
totals) live alongside it. Shared flow UI: `quote-step-screen` (pinned footer, Cancel/discard),
`step-progress`, `step-footer`, `quote-baseline` (edit-mode "unsaved changes" baseline).
`quote-step-screen` also provides `KeyboardRevealContext` (focused inputs scroll clear of the
keyboard); chain fields with `ref` + `onNext` on `Field`/`DataInput`. The
Materials step's tiered packages come from `src/constants/materials-mock.ts`, a Phase-1 mock shaped to
the eventual Directus response (swapped for the real call in Phase 3 without UI changes).

### Platform-specific files

Web overrides use the `.web.tsx` suffix and are resolved automatically by Metro. Currently:
- `src/components/app-tabs.tsx` (native) vs `app-tabs.web.tsx` (web top bar)
- `src/components/animated-icon.tsx` (native) vs `animated-icon.web.tsx` (web)
- `src/hooks/use-color-scheme.ts` vs `use-color-scheme.web.ts`

### Theming

Design direction is **native iOS, following Apple's HIG** (see `docs/FRONTEND.md` "Design
system" and `docs/tasks/ui-rebuild.md`). `src/constants/theme.ts` exports all design tokens:
- `Colors` — `{ light, dark }`: `background`, `surface`, `ink`, `body`, `muted`, `hairline`,
  `inputBorder`, `accent` (indicators only), `accentText`, `danger`, `scrim`
- `ContrastPairs` / `DecorativeTokens` — every fg/bg pair the UI uses with its WCAG minimum.
  `npm run lint` runs `scripts/check-contrast.mjs` on them and `scripts/check-removed.mjs`
  (fails if a retired name such as `Panel`, `Led`, `fontFor` is used again). Declare a new
  pair here instead of guessing whether it passes.
- `Shadows` — only `sheet`. System font only (no custom fonts); never set a `fontFamily`.
- `Spacing`, `Radius` (`md` 10 / `lg` 12 for controls), `MinTouchTarget` (44), `LargeTextScale`,
  `BottomTabInset`, `MaxContentWidth`

Use `useTheme()` (`src/hooks/use-theme.ts`). Labelled buttons are `Button` / `PrimaryButton` /
`SecondaryButton` / `TextButton` (`components/button.tsx`; primary is ink and the only one with a
haptic), icon buttons and rows are `Key`. Groups are `Section`, dialogs `Sheet`
(`components/panel.tsx`); status is `Badge` (`components/led.tsx`); pick-one options are `Chip`
or `SegmentedControl`; labelled inputs are `Field` (raw: `DataInput`); headline numbers are
`Readout`; data states are `LoadingState` / `EmptyState` / `ErrorState`. Money gets
`moneyLabel()` as its accessibility label; stack side-by-side rows with `useLargeText()`; skip
motion with `useReduceMotion()`. Icons come from `lucide-react-native` (SF Symbols in the native
tab bar). `ThemedText` (`tabular` = tabular-nums figures) and `ThemedView` are the styled
text/view primitives.

### Navigation

Native (iOS/Android) tabs use `NativeTabs` from `expo-router/unstable-native-tabs`. Web uses `Tabs`/`TabList`/`TabTrigger`/`TabSlot` from `expo-router/ui` with a custom horizontal top bar.

### Animations

Animations use `react-native-reanimated`: a `Keyframe` for the splash overlay's exit, layout
`entering` animations (the quote actions sheet's slide-up), and CSS-style transitions (the
progress bar). Every one is gated on `useReduceMotion()` — position, size and scale animation is
skipped when Reduce Motion is on. The splash overlay uses `react-native-worklets`
(`scheduleOnRN`) to bridge the worklet callback back to the React thread.

### Experiments enabled

`app.json` has `typedRoutes: true` (typed `href` props) and `reactCompiler: true`.
