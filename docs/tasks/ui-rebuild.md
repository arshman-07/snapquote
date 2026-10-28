# UI rebuild — native iOS (HIG), presentation only

> Branch `ui-rebuild`, off `main` at `fdc1a00`. One commit per phase.
> **Phase 0 (audit) — done 2026-10-15.** Decisions recorded in §10.
> **Phase 1 (tokens, primitives, contrast script) — done 2026-10-15, device-verified by the maintainer.** See §11.
> **Phases 2–4 (screens) — merged 2026-10-15, shims deleted, docs updated. Waiting on the phone check (§12).**

Replaces the Industrial Skeuomorphism look (keys, screws, vents, LEDs, backlit readouts,
neumorphic shadows, Inter + JetBrains Mono) with a native-feeling iPhone UI.

**Hard limits for every phase:** presentation only. No changes to hooks, data fetching, auth
logic (`context/auth.tsx`), zod schemas, Directus schema/permissions, the draft context or the
draft ⇄ payload mapping (`lib/quote-payload.ts`). Expo Go-bundled libraries only. Never import
`@react-navigation/*`. React Compiler lint rules stay on. Web must not regress, but it isn't polished.

The audit was four read-only passes: (A) theme + primitives, (B) Home / Quotes / list /
actions dialog, (C) wizard + five steps, (D) auth + root layout. The lead merged and
de-duplicated the results and re-checked the load-bearing claims. All paths are under `src/` unless stated.

---

## 1. Baseline

- `npm run lint` and `npx tsc --noEmit` are both clean on SDK 57 (`expo@57.0.30`, RN 0.86.3).
  (As of 2026-10-28 the branch is on SDK 58: `expo@58.0.21`, RN 0.88.0. See §12.) The iOS and
  Android `expo export` both succeed.
- There are no tests. There's no `allowFontScaling` / `maxFontSizeMultiplier` anywhere, so text already
  scales. Nothing checks Reduce Motion: there's no `useReducedMotion`, `AccessibilityInfo` or
  `ReduceMotion` in `src/`.
- `react-native-gesture-handler@2.32.0` ships `ReanimatedSwipeable`, but **no
  `GestureHandlerRootView` is mounted** (re-checked). Swipe-to-delete needs one at the root.

---

## 2. Cross-cutting failures (apply everywhere)

| Requirement | Where | Now |
|---|---|---|
| System font, semantic styles | `app/_layout.tsx:6-12,83-95,107`; `constants/theme.ts:139-165`; `components/themed-text.tsx:57-99`; `data-input.tsx:105`; `readout.tsx:76-89`; `app-tabs.tsx:13,23-26`; `package.json` `@expo-google-fonts/*`; `app.json` plugin `expo-font` | Inter/JetBrains Mono loaded with `useFonts`, which gates the navigator. `ThemedText` forces a family per weight and sets `fontWeight: undefined`. |
| Money in system font + tabular-nums | `themed-text.tsx:90` (`tabular` → mono), `readout.tsx` | Mono face, not `fontVariant: ['tabular-nums']`. |
| Scalable text that doesn't clip | `themed-text.tsx:107-155`, `readout.tsx:81,91,99` | Fixed `lineHeight` on every style; it doesn't grow with Larger Text, so glyphs overflow. |
| No shrink-to-fit figures | `(tabs)/index.tsx:64`, `new-quote.tsx:204`, `labour.tsx:137`, `summary.tsx:168` | `numberOfLines={1} adjustsFontSizeToFit` shrinks the total instead of letting it scale up. |
| No skeuomorphism | `button.tsx:71-87,108-112`; `panel.tsx:33-89`; `led.tsx:51-58`; `readout.tsx:23-99`; `data-input.tsx:77`; `step-progress.tsx:32-58`; `divider.tsx:21`; `themed-text.tsx:156-165` (emboss); `labour.tsx:30,81`; `materials.tsx:146-160` | Neumorphic `boxShadow`, screws, vents, LED glow, scanlines, embossed titles, a punched "hole" on the package cards. |
| Corner radius 10–12 | `theme.ts:178-184` | `md` 8 for inputs and chips, `lg` 16 for panels and buttons. |
| Primary = ink fill, background text | `button.tsx:72-78,134-155` | Red `#FF4757` fill, white uppercase tracked label. |
| ≤1 accent element per screen | see §6 | 2–5 per screen: primary fill, focus ring, caret, LEDs, progress, tab tint, Switch track. |
| Haptics sparse (primary only) | `button.tsx:92-95` → `lib/haptics.ts` | `keyClick()` fires on press-in of **every** `Key`: rows, chips, steppers, close, keyboard-bar keys. |
| Respect Reduce Motion | `button.tsx:108-112`; `step-progress.tsx:33-43`; `led.tsx:53-58` (infinite pulse); `animated-icon.tsx:20-46` (splash); `quote-step-screen.tsx:71` (`scrollTo animated`) | Not checked anywhere. |
| Labels tied to inputs | `field.tsx:28-46` | The label is a sibling `Text`; the `TextInput` has no `accessibilityLabel`, so VoiceOver reads the placeholder ("0", "you@example.com", "••••••••"). |
| Errors announced | `field.tsx:41-45`; auth server errors | Plain `Text`; no live region, `alert` role or `announceForAccessibility`. |
| Money announced as words | every `formatAmount` / `formatMoney` site | Bare "4,820" (currency only in a separate "USD" label), or "$4,820" left to VoiceOver. |
| No hard-coded colours outside `theme.ts` | `button.tsx:75`; `readout.tsx:59` + `ScreenColors` (fixed dark in both modes); `themed-text.tsx:157,162`; `quote-actions-dialog.tsx:148` (scrim); `led.tsx:51` and `data-input.tsx:85` (alpha by string concat); `animated-icon.tsx:127` + `.module.css:2` (unused template gradient); `app.json` splash `#E0E5EC`/`#2B3036`, adaptive icon `#E6F4FE` | — |
| Safe areas | `(tabs)/index.tsx:110`, `quotes.tsx:19,62` | Bottom space is a hard-coded `BottomTabInset` (50/80). The Quotes tab uses all-edge SafeAreaView **plus** that inset, so the bottom gap is likely doubled. The dialog `Modal` has no safe-area handling. |

---

## 3. Primitives: what gets replaced, and what each replacement must keep

Call sites stay working by keeping file names, export names and the props listed here.
Visual-only props (`screws`, `vents`, `elevated`, `latched`) are accepted and ignored during
the transition, then removed from call sites by the screen phases.

| Today (file) | Call sites | Becomes | Must keep |
|---|---|---|---|
| `Key` (`button.tsx`) | 8 direct: close ✕, labour ± steppers, photo viewfinder, quote row, chip, keyboard-bar Next/Done | `Pressable` base: opacity press state (no travel), ≥44×44 via `minHeight`/`minWidth` + `hitSlop`, **no haptic** | `onPress`, `children`, `style`, `faceStyle`, `disabled`, `accessibilityLabel/Role/State`, `hitSlop` |
| `PrimaryButton` / `SecondaryButton` / `TextButton` (`button.tsx`) | 6 / 8 / 4 | `Button` with `primary` (ink fill, background text) / `secondary` (surface + hairline-plus border, ink text) / `destructive` (danger text); sentence case; light haptic **on primary only**, on press | Export names, `label`, `onPress`, `disabled`, `loading`, `style`, `tone="danger"` → destructive. **The loading state keeps the label** (spinner beside it) and sets `busy`. Today the label disappears and the button has no accessible name (`button.tsx:146`). Disabled must keep its text ≥4.5:1 (today: 0.45 opacity). |
| `Panel` (+`Screw`, `Vents`) (`panel.tsx`) | 10 | `Section`: optional header label, children separated by hairlines, no shadow, no fill (or `surface` grouped style) | `children`, `style`; `elevated` becomes the single sheet elevation (actions dialog only) |
| `Divider` (`divider.tsx`) | 7 | One `StyleSheet.hairlineWidth` line in `hairline` | `inset` |
| `DataInput` (`data-input.tsx`) | 2 (`field.tsx`, actions dialog) | Standard field: ≥44pt, 10–12 radius, **border ≥3:1** (see §5), focus = ink border (not orange), system font | `ref` forwarded to `TextInput`; `onNext` → `returnKeyType 'next'` + `submitBehavior 'submit'` + `onSubmitEditing`; `reveal?.(wrapperRef.current)` on focus (keyboard clearance, `keyboard-reveal.tsx`); the caller's `onFocus/onBlur`; iOS numeric-keyboard `InputAccessoryView` bar (keys raised to ≥44pt, "Data entry" legend dropped); `error`, `suffix`, `multiline` |
| `Field` (`field.tsx`) | 15 | Label above (sentence case, footnote/subheadline style), input, inline error | `label`, `error`, `suffix` (string), `ref`, `onNext`, all `TextInputProps`. **New:** `accessibilityLabel` = label (+ error), error announced. |
| `Chip` (`chip.tsx`) | 4 | `SegmentedControl` (ft/m; Contractor/Homeowner), plus a selectable row / pill for room types and rate presets. Custom-built, not a native module, so labels scale and stack at accessibility sizes. | `label`, `selected`, `onPress`, `style`; role `radio` + `selected`, plus a `radiogroup` container with a label |
| `Led` (`led.tsx`) | 10 | `Badge`: text label always, optional tint; never colour-only; no glow, no pulse | `tone`, `label`. The **3 brand uses** (`auth-chrome.tsx:18`, `(tabs)/index.tsx:47`, `app-tabs.web.tsx:60`) become plain "SnapQuote" text. `photo.tsx:45` (colour-only success dot) gets a label. |
| `Readout` / `ReadoutText` (`readout.tsx`) | 6 / ~17 | Large-number typography: a label over a big tabular figure on the page background; no glass, no bezel | Export names / `variant` during transition; **no `adjustsFontSizeToFit`**; figures get a spoken label. `photo.tsx` uses it as a camera viewfinder, which needs its own plain placeholder (Phase 3). |
| `StepProgress` (`step-progress.tsx`) | 1 | "Step N of 5 · Name" label + thin accent bar | `current` prop; existing `progressbar` role, label and value (`:27-29`, already correct); width change unanimated under Reduce Motion |
| `StepFooter` (`step-footer.tsx`) | 5 | Back (secondary) + primary; **stacks vertically at accessibility text sizes** (`useWindowDimensions().fontScale`) | `primaryLabel`, `onPrimary`, `primaryDisabled`, `primaryLoading`, `onBack` |
| `ThemedText` (`themed-text.tsx`) | everywhere | HIG text styles: largeTitle 34, title1 28, title2 22, title3 20, headline 17/600, body 17, callout 16, subheadline 15, footnote 13, caption 12. System font, real `fontWeight`, no fixed `lineHeight` on the large styles. | Existing `type` names mapped onto the new ones (`display`, `title`, `heading`, `body`, `bodyBold`, `caption`, `label`, `button`); `themeColor`; `tabular` → `fontVariant: ['tabular-nums']` |
| `ThemedView`, `keyboard-reveal.tsx`, `use-color-scheme*.ts` | — | Unchanged (tokens only) | everything |
| `lib/haptics.ts` | `Key` only | Called from the primary `Button` only | `keyClick()` |

**New shared helpers (Phase 1, presentation only):**
- `moneyLabel(amount)` → "4,820 dollars", next to `formatMoney` in `constants/quote.ts`.
- `useReduceMotion()`, wrapping Reanimated's `useReducedMotion`.
- A `fontScale` breakpoint helper for stacking rows.

---

## 4. Tokens (`constants/theme.ts`)

| Token | Light | Dark | Notes |
|---|---|---|---|
| background | #FAFAF9 | #18181B | page |
| surface | #FFFFFF | #1F1F23 | grouped sections, sheets, inputs |
| ink | #1C1917 | #FAFAF9 | primary text, **primary button fill** |
| body | #57534E | #D4D4D8 | secondary text |
| muted | #78716C | #A1A1AA | tertiary text, placeholders (**no alpha** — today it's `muted` at 50%) |
| hairline | #E7E5E4 | #3F3F46 | dividers only (decorative) |
| accent | #EA580C | #FB923C | fills, indicators, progress — never behind text |
| accentText | #C2410C | #FB923C | orange text (badges) |
| danger | #B91C1C | #F87171 | errors, destructive |

- **Removed:** `recessed`, `groove`, `highlight`, `onAccent`, `success`, `warning`,
  `ScreenColors`, `Shadows` (except one `sheet`), `FontFamilies`/`fontFor`, `Motion`.
- **Kept:** `Spacing`, `Radius` (re-valued: `md` 10, `lg` 12; `sm`/`xl`/`full` as-is),
  `BottomTabInset`, `MaxContentWidth`.
- **New:** `inputBorder` (see §5) and a `scrim` token for the dialog backdrop.
- Removing a token breaks type-checking at its consumers:
  - `useShadows`: `labour.tsx`, `materials.tsx`
  - `ScreenColors`: `photo.tsx:63`
  - `recessed`: `summary.tsx:189-190`, `materials.tsx:157`
  - `groove` / `recessed`: `app-tabs.tsx:18,21`
- **So Phase 1 keeps `@deprecated` shims** (shadows resolve to `none`, old colour keys alias to new ones).
  That way lint/tsc stay green and the app runs for the Phase 1 phone check. The screen phases remove the
  usages, and Phase 4 deletes the shims.
- `app/_layout.tsx:24-47` navigation theme gets the new tokens: card = surface, `primary` =
  ink (not orange). `app.json` splash colours become the new `background` values.

### Contrast pre-check (WCAG, computed with the formula the script will use)

All text tokens pass on both `background` and `surface`:
- Lowest light value: muted on background, 4.59.
- Lowest dark value: muted on surface, 6.41.

Two things the design has to respect:

| Pair | Light | Dark | Consequence |
|---|---|---|---|
| Text on an `accent` fill | ink 4.91 / white 3.56 | ink 2.17 / white 2.26 | **Never put text on orange.** Badges are `accentText` text (optionally on a faint tint), not filled orange pills. |
| `accent` as non-text indicator | 3.41 on bg | 7.83 on bg | Passes 3:1. |
| `hairline` as input border | 1.20 | 1.70 | Fails the 3:1 non-text rule for a field boundary. Inputs need a stronger border (`inputBorder`, e.g. `muted`) or a filled `surface` well on `background`. Hairline stays decorative-only. |

**Contrast script:** `scripts/check-contrast.mjs`.
- Imports the colour tokens from `theme.ts` (or a plain `colors` module it re-exports, if Node can't strip types).
- Checks every text-token × background pair at 4.5:1, `accent`/`inputBorder` at 3:1, and the primary-button pair. Both modes.
- Exits non-zero on failure.
- `npm run lint` becomes `expo lint && node scripts/check-contrast.mjs`.

---

## 5. Screen-by-screen findings

### Root layout and splash (`app/_layout.tsx`, `components/animated-icon.tsx`, `app.json`)
- **Keep verbatim:**
  - Provider order QueryClient → Auth → Theme.
  - `RootNavigator` (`:58-78`): `return null` while `restoring`, the two `Stack.Protected` groups, `(quote)` as `presentation: 'modal'`.
- **Fonts:**
  - Remove the `useFonts` gate (`:85-95,107`) and imports (`:6-12`).
  - Drop `@expo-google-fonts/inter`, `@expo-google-fonts/jetbrains-mono` and the `expo-font` plugin. `expo-font` itself stays: it's an Expo dependency, and `lucide` doesn't need it.
- **Gesture handler:** mount `GestureHandlerRootView` here (required for swipe-to-delete).
- **Splash:**
  - The overlay is a fixed 600 ms elastic scale/fade (`animated-icon.tsx:10-46`). It doesn't wait for the auth restore, so a restore longer than 600 ms shows a blank screen.
  - No `SplashScreen.preventAutoHideAsync`.
  - No Reduce Motion handling.
- **Status bar:** `<StatusBar>` is never rendered; it follows the system default (fine).
- **Leftovers:** `AnimatedIcon` (native + web + `.module.css`) is unused Expo-template code with the blue gradient. Delete it.

### Login (`app/(auth)/login.tsx`) and sign-up (`sign-up.tsx`), shared chrome (`components/auth-chrome.tsx`)
- **Keep verbatim:**
  - `useAuth()` destructures; `submitting` / `serverError` / `retrying` / `retryFailed` state.
  - `retry()` (`login.tsx:48-62`).
  - `useForm` + `zodResolver`, `mode: 'onChange'`, `defaultValues`; every `Controller` name.
  - `useWatch('userType')` and the conditional company/name fields.
  - `canSubmit`; `loginErrorMessage` / `registerErrorMessage` (including `FORBIDDEN` → "Sign-up isn't available right now.").
- **Offline-session notice** (`login.tsx:98-120`, shown only when `offlineSession`). Restyle only:
  - an "Offline" badge (neutral, not a pulsing LED);
  - the body copy;
  - "Still can't reach the server." after a failed retry;
  - a "Try again" / "Trying…" secondary button, which **needs `busy`**. Today the label change is the only cue.
- **Visual:**
  - The `Nameplate` LED and "Construction quotes" row (`auth-chrome.tsx:15-22,59-63`) doesn't wrap at large text.
  - The form is a `Panel vents`, with the 11pt mono uppercase labels.
  - Contractor/Homeowner chips sit side by side (`sign-up.tsx:277-280`) → make it a segmented control that stacks at accessibility sizes.
- **Inputs:**
  - No `accessibilityLabel` on any field.
  - No next-field chaining: email → password (login); company → name → email → password → confirm (sign-up). `returnKeyType` isn't set.
  - `textContentType` is missing on `companyName` (`organizationName`) and `fullName` (`name`).
  - No `autoCorrect={false}` on email.
- **Auth screens don't provide `KeyboardRevealContext`.** They rely on `KeyboardAvoidingView` alone (fine to keep).
- **`AuthSwitchLink`** (`auth-chrome.tsx:30-56`):
  - VoiceOver reads "Sign up, link" without the prompt ("Don't have an account yet?").
  - The text turns orange while pressed (an accent use).
- **Behaviour quirk:** submit is disabled until `formState.isValid`, so errors on untouched fields (e.g. no account type picked) never show, and a dimmed button gives no reason. See decision D3.

### Home (`app/(tabs)/index.tsx`)
- **Keep:**
  - `useRouter`; `useAuth().signOut`; `useRecentQuotes()`.
  - Its `data` / `isLoading` / `isError` / `isRefetching` / `refetch`.
  - `router.push('/new-quote')`; `formatMoney`, `quoteLabel`, `formatDate`.
- **Layout today:**
  - LED nameplate + Sign out → 28pt title → elevated vented Panel holding a backlit Readout of the latest quote + the red Start key → the Recent quotes Panel.
  - That's three levels of card-in-card (Panel → bezel → glass).
- **Hierarchy:** the latest total (34pt) can shrink below the 28pt title (`adjustsFontSizeToFit`).
- **States:**
  - The readout shows "Loading…", "— — —" (read aloud as dashes), and "No data" on error.
  - The list shows an unlabelled spinner / caption-only error ("pull down to retry") / caption-only empty.
  - **No Retry button, no offline label.**
  - A failed refetch replaces cached rows with the error caption (`quote-list.tsx:139`), while the readout still shows the cached latest quote, so the screen contradicts itself.
- **Large text:** the nameplate row (`:113-120`) and the name · date line (`numberOfLines 1`, `:67`) truncate.
- **Accent count:** LED nameplate, orange Start, tab tint = 3, plus amber Draft LEDs.

### Quotes tab (`app/(tabs)/quotes.tsx`)
- **Keep:** `useAllQuotes()` and its fields. Navigation all lives in `QuoteList`.
- **Today:** title + body → `QuoteListPanel label="All quotes"`. Limit 100, no "more".
- **States:** spinner / caption error / caption empty ("start one from the Home tab", **with no button**). No Retry, no offline label.
- **Safe area:** double bottom inset (see §2).

### Quote list and row (`components/quote-list.tsx`, `quote-row.tsx`)
- **Keep:**
  - `QuoteList` state `target`.
  - `useUpdateQuote` / `useDeleteQuote` / `useRouter`.
  - `close()`, `submit()`, `edit()` (`router.push('/new-quote?id=…')`), `confirmDelete()` (`:55-76`, destructive `Alert` then `deleteQuote.mutate`).
  - The dialog props.
  - `quoteLabel()` and `formatDate()`.
- **Row:**
  - A ghost `Key` with a 6pt amber Draft LED.
  - The total is a bare number (no `$`).
  - The `accessibilityLabel` is "Rename {name}", which is **inaccurate** (it opens rename/edit/delete) and **hides the total, date and draft status** from VoiceOver.
  - Name and meta are `numberOfLines 1` in one row with the total and chevron, so at large text they truncate to nothing instead of stacking.
- **Panel header:** "label | USD" row, horizontal.
- **List shape:** a `.map` inside the parent `ScrollView`, not a `FlatList`. Swipe must coexist with the vertical scroll and `RefreshControl`.
- **Swipe-to-delete:**
  - `ReanimatedSwipeable` per row (needs the root `GestureHandlerRootView`).
  - The action reuses `confirmDelete`'s Alert → `deleteQuote.mutate` path unchanged.
  - The full-row press keeps opening the actions sheet.
  - VoiceOver gets the same delete as a custom action (`accessibilityActions`), because swipes aren't reachable.
- **Web:** `Alert.alert` with buttons does nothing on react-native-web, so Delete can't be confirmed there. That's pre-existing; it's noted, not polished.

### Quote actions dialog (`components/quote-actions-dialog.tsx`)
- **Keep:**
  - `name` / `busy` state.
  - The re-seed-on-open during render (`:61-65`).
  - Every prop.
- **Today:**
  - A fade `Modal` with a hard-coded scrim, then `KeyboardAvoidingView`, then an elevated Panel containing:
    - title "Name this quote" (a misnomer: it's the actions hub);
    - a Name `DataInput` with no label link;
    - an inline rename error;
    - Cancel | Save side by side (they don't stack);
    - a groove;
    - "Edit the full quote" and a red "Delete quote" text.
  - No `ScrollView`, so it overflows with large text + keyboard. No safe area.
  - The backdrop `Pressable` has no label. The outer and inner `Pressable`s may collapse the sheet into one VoiceOver element: **needs an on-device check**. There's no `accessibilityViewIsModal`.
  - Accent count: orange Save, focus ring, caret = 3.
- **Becomes:**
  - A bottom sheet (the one permitted elevation) with a title naming the quote.
  - Rename field + Save.
  - "Edit full quote" and destructive "Delete quote…" as rows.
  - Scrollable, with a safe-area inset.
- **States:**
  - Save spinner keeps busy (fine).
  - Delete shows "Deleting…".
  - Rename error inline with Save as the retry.
  - The delete error is an `Alert` without Retry; the sheet stays open, so the user can tap Delete again. Acceptable; add "Try again" wording.

### Tab bars (`components/app-tabs.tsx`, `app-tabs.web.tsx`)
- **Native:**
  - `NativeTabs` stays.
  - Remove the custom tint/fonts (`:13-26`) and let iOS draw the system bar. Selected tint = ink, so it doesn't spend the accent.
  - The Quotes icon is still the placeholder compass (`explore.png`). Swap it for an SF Symbol (`doc.text`) via `NativeTabs.Trigger.Icon sf=`.
- **Web:**
  - `TabButton` is about 34pt tall (fails 44) with no selected state.
  - The LED nameplate becomes text.
  - Minimal fix only.

### Wizard chrome (`app/(quote)/_layout.tsx`, `components/quote-step-screen.tsx`)
- **Keep verbatim:**
  - `QuoteDraftProvider`.
  - The `editId` / `hydratedId` set-state-during-render latches (`:50-71`).
  - `useQuote(editId)` and the hydrate effect (`:77-80`).
  - The `isDraftDirty`-gated `close()` → Alert → `reset()` + `router.dismissTo('/')`.
  - The whole keyboard mechanism (`quote-step-screen.tsx:63-97`):
    - `measureLayout` + `scrollTo` reveal;
    - `REVEAL_OFFSET` (88, tuned to the current field height; re-tune after the field changes);
    - keyboard listeners;
    - keyboard-height bottom padding;
    - the re-reveal effect;
    - `keyboardShouldPersistTaps="handled"` and `keyboardDismissMode="interactive"`.
- **Today:**
  - `headerShown: false`; a custom close Key, then the progress pipe, then overline / 28pt title / body, all inside the scroll view.
  - **The footer is inside the scroll content, not pinned** (`:161`, re-checked). On Materials and Summary, Continue/Done scrolls off-screen.
- **Edit hydration screen** (`_layout.tsx:86-93`): an unlabelled spinner, and an error caption with **no Retry and no close button**.
- **Swipe-down on the modal bypasses the discard confirm** (`app/_layout.tsx:71`). See D3.
- **Becomes:**
  - A standard navigation bar per step: title, "Cancel" on the leading side (runs `close()`), native Back.
  - "Step N of 5" + a thin bar under it.
  - A pinned footer above the home indicator.

### Step 1 — Dimensions (`app/(quote)/new-quote.tsx`)
- **Keep:**
  - `useRoomTypes()` and the `JOB_TYPES` fallback / `usingFallback`.
  - `useForm` + `zodResolver(dimensionsSchema)`, `mode: 'onChange'`, `useWatch([...])`.
  - The `setValue(..., {shouldValidate: true})` pairs.
  - The `widthRef` / `heightRef` chain (`:40-41,158,171,175,188,192`).
  - `onContinue` → `updateDraft` + `/photo`; the `!formState.isValid` gate.
- **Becomes:**
  - Room types as selectable pills with a group label.
  - ft/m as a segmented control (today "ft"/"m" are read as letters → label them "feet"/"metres").
  - Three fields.
  - Floor area as large-number type.
- **States:**
  - **Empty `[]` from Directus renders zero chips and no message, and Continue can never be satisfied** (`:46-48`, `??` only catches undefined).
  - On error: a fallback list + "Offline — showing a default room list." That's shown for *any* error, with no Retry.
- **Validation:** the `jobType` error is never rendered, and nothing says why Continue is disabled.

### Step 2 — Photo (`photo.tsx`)
- Keep the `photoAdded` toggling and routes.
- The viewfinder is a `Readout` inside a ghost `Key`.
- The "added" state is a colour-only green LED.
- "Take photo" | "Library" are side by side (they do the same thing; it's a placeholder).
- `ScreenColors.text` icon.
- Becomes a plain dashed placeholder area + two stacked secondary buttons + a "Photo added" badge.

### Step 3 — Materials (`materials.tsx`)
- **Keep:**
  - `packages` / `loading` state.
  - The `getOptions()` mock (700 ms).
  - `canContinue`, the draft fields, `WebBrowser.openBrowserAsync`.
- **Today:**
  - Brief + ZIP fields (no chaining; ZIP `suffix="for local pricing"` collides with the input at large text).
  - Get/Refresh button; loading is only a label change, not announced.
  - Three hanging price-tag Panels with an accent `boxShadow` ring + "Selected" LED.
  - Line items as name | price rows.
  - "Buy at {retailer}" link: ~19pt visual box, `hitSlop 16`, no "opens in browser" hint.
- **Package cards:**
  - **Need radio semantics** (`accessibilityState.selected`).
  - "Select this package" doesn't name the tier.
- **States:** no error UI. The mock can't fail; leave a slot for Phase 3.
- **Accent:** progress + selected card ring + Selected LED (+ focus) = 3–4. See D1.

### Step 4 — Labour (`labour.tsx`)
- **Keep:**
  - `useLabourRates()`, `usingFallback`, `LABOUR_RATE_PRESETS`.
  - `setDays`, the draft fields, `canContinue`.
- **Today:**
  - A Panel with a 56×56 −/+ Key stepper around a recessed counter whose `accessibilityLabel` sits on a non-accessible View (likely ignored).
  - Rate chips read "300 slash day".
  - Custom rate field.
  - Labour total Readout (shrink-to-fit).
- **Becomes:**
  - A stepper exposed as one `adjustable` element ("3 days", increment/decrement actions).
  - Rate pills labelled "300 dollars per day".
  - Total as large type.
- **States:** a silent fallback when the list comes back empty. "Offline — showing default rates." appears only on error, with no Retry.

### Step 5 — Summary (`summary.tsx`)
- **Keep:**
  - `useSaveQuote` / `useEditQuote`, `isEditing`, `saving`.
  - `finish()` with its Retry / "Finish without saving" / Cancel Alert, `leave()`.
  - The `customerName` / `status` draft fields and every derived getter.
- **Today:**
  - Name field.
  - A vented Panel of sections, with a Readout bezel inside the panel (card-in-card).
  - The total is a bare "4,820" under an "Estimate · USD" label, shrink-to-fit, **below the fold, and can end up smaller than the 28pt title.**
  - The "Mark as final" `Switch` has **no accessibilityLabel** (VoiceOver: "switch, off") and an accent track.
  - Green/amber LED for "Saves as final/draft".
  - Section and line rows side by side.
- **Becomes:**
  - The total is the largest text on screen ($ + tabular, spoken "4,820 dollars").
  - Sections with hairlines.
  - A labelled Switch with the system track colour.
  - A Draft/Final text badge.
- **States:**
  - Saving: busy primary.
  - Error: the Alert above.
  - No distinct offline wording.

---

## 6. Data-state matrix (required: loading / empty / error+Retry / offline)

| Screen | Loading | Empty | Error + Retry | Offline |
|---|---|---|---|---|
| Home (readout + list) | text / unlabelled spinner → **add labelled skeleton or spinner** | caption → **add "Start a new quote" action** | caption only → **add Retry button; keep cached rows visible** | **missing** → label from error type |
| Quotes tab | unlabelled spinner | caption, no action → **add button** | caption only → **add Retry** | **missing** |
| Actions dialog | busy Save, "Deleting…" ✓ | n/a | inline rename error ✓; delete Alert → add Retry wording | **missing** (wording only) |
| Wizard edit hydration | unlabelled spinner | n/a | **no Retry, no close** | missing |
| Dimensions (room types) | spinner + text ✓ | **missing (`[]` dead-ends)** | fallback + caption, **no Retry** | labelled ✓ (but for any error) |
| Labour (rates) | spinner + text ✓ | silent fallback → **label it** | fallback + caption, **no Retry** | labelled on error only |
| Summary (save) | busy primary ✓ | n/a (gated) | Alert with Retry ✓ | **missing** distinct wording |

"Offline" below the gate is detectable without new hooks: a query error with no
`errors` key is a network failure, the same test `context/auth.tsx` uses. A
presentation-side helper can classify it. Retry calls the existing `refetch()`.

---

## 7. Accent budget per screen (today → target)

| Screen | Today | Target (the one accent) |
|---|---|---|
| Login / sign-up | LED, primary fill, focus ring, caret, pressed link (2–5) | none persistent; ink primary |
| Home | LED nameplate, primary fill, tab tint (3) + amber Draft LEDs | Draft badges (accentText) |
| Quotes | tab tint + amber LEDs | Draft badges |
| Actions dialog | primary, focus ring, caret (3) | none |
| Wizard steps | progress fill + LEDs, primary fill, selected chip LEDs, focus (2–5) | progress bar |
| Materials | progress, primary, card ring, Selected LED (4) | progress + selected tier → **D1** |
| Summary | progress, primary, Switch track (3) | progress (+ Draft/Final badge → **D1**) |

Caret and selection colour become `ink`. Focus rings become `ink`. The tab tint becomes the system or ink colour.

---

## 8. Decisions needed before Phase 1

- **D1. Accent budget conflicts inside the brief.**
  - Materials needs orange for both the progress indicator and the selected tier.
  - Summary has progress + a status badge.
  - Lists have one Draft badge per draft row.
  - *Recommendation:* count a repeated badge type as one element. On wizard steps, the progress bar is the accent, and the selected tier uses an ink border + checkmark + "Selected" text. Or allow Materials two accent elements as a documented exception. Your call.
- **D2. Status colours.** The spec has no `success`/`warning`.
  - *Recommendation:* Draft = `accentText` badge, Final = no badge (as today), Offline = neutral `muted` badge, "Photo added" = neutral badge with a checkmark icon.
- **D3. Fixes the audit found that sit on the presentation/behaviour line.** None of these touch hooks, schemas, auth or payloads; each is render or navigation-option code. In or out?
  1. Pin the wizard footer (layout only). *Recommend in.*
  2. Show cached rows when a refetch fails, instead of the error caption. *Recommend in.*
  3. Empty room-types list falls back to `JOB_TYPES` with a label, instead of dead-ending. *Recommend in.*
  4. Keep the splash overlay up until `status !== 'restoring'`, instead of a blank screen. *Recommend in.*
  5. Block the modal swipe-down while the draft is dirty (`gestureEnabled: false`, or the existing `close()` confirm), so data isn't lost silently. *Recommend in.*
  6. Keep auth submit buttons enabled and let `handleSubmit` reveal errors on untouched fields (the `disabled` prop only; RHF wiring unchanged). *Recommend in*; the same applies to the wizard's Continue.
- **D4. Navigation bars.**
  - *Recommendation:* the wizard gets native stack headers via `screenOptions` (title, Cancel, Back).
  - Home and Quotes keep in-content large titles rather than adding a `Stack` inside each tab, which would be a route-structure change.

---

## 9. Phase plan and file ownership

**Phase 1 — tokens, primitives, contrast script (lead, serial)**

Files:
- `constants/theme.ts`, `constants/quote.ts` (`moneyLabel` only)
- `hooks/use-theme.ts`, `lib/haptics.ts`
- `components/`: `button`, `panel`, `divider`, `data-input`, `field`, `chip` (+ new `segmented-control`), `led` (→ badge), `readout`, `step-progress`, `step-footer`, `themed-text`, `themed-view`
- new `hooks/use-reduce-motion.ts`
- `app/_layout.tsx`: fonts out, nav theme, `GestureHandlerRootView`
- `app.json`: fonts plugin, splash colours
- `package.json`: drop the two font packages; lint script
- `scripts/check-contrast.mjs`

Deprecated shims keep every screen compiling. Gate: lint + tsc + contrast script all pass. **Stop for the phone check.**

**Phases 2–4 (parallel worktrees off `ui-rebuild`, merged in order)**

| Phase | Branch | Owns (and only these) |
|---|---|---|
| 2 | `ui-summary-home` | `app/(tabs)/index.tsx`, `app/(tabs)/quotes.tsx`, `components/quote-list.tsx`, `quote-row.tsx`, `quote-actions-dialog.tsx`, `app-tabs.tsx`, `app-tabs.web.tsx`, `app/(quote)/summary.tsx` |
| 3 | `ui-wizard` | `app/(quote)/_layout.tsx`, `new-quote.tsx`, `photo.tsx`, `materials.tsx`, `labour.tsx`, `components/quote-step-screen.tsx` |
| 4 | `ui-auth` | `app/(auth)/login.tsx`, `sign-up.tsx`, `components/auth-chrome.tsx`, `components/animated-icon*.tsx` (+ `.module.css`), the splash-hold part of `app/_layout.tsx`. Then the lead's polish pass: delete the shims, update `docs/FRONTEND.md` (design-system section), `docs/PROJECT.md`, `docs/tasks/*`. |

- Summary is a wizard step but is owned by Phase 2, per the brief. It renders inside `quote-step-screen` (Phase 3), so Phase 2 must not depend on chrome changes.
- Any primitive change a screen agent needs is reported back, not edited.

**Needs an on-device check every phase (agents can't verify these):**
- the largest Larger Text size (Settings → Accessibility → Display & Text Size → Larger Text → max);
- Reduce Motion on;
- dark mode;
- haptics only on primary actions;
- VoiceOver on the changed screen;
- Dynamic Island / home-indicator clearance;
- the keyboard Next chain on Dimensions.

---

## 10. Decisions (maintainer, 2026-10-15)

1. **Accent budget.** The progress bar is orange. A repeated badge type counts as one accent
   element. The selected tier is an ink border + checkmark (not orange).
2. **Status.** Draft = orange text badge; Final = no badge; Offline / Photo added = neutral
   badges. Every quote row's `accessibilityLabel` includes its status ("Draft" or "Final").
3. **All six behaviour-adjacent fixes approved**, each as **its own commit**, separate from
   the visual work:
   - **Splash hold:** keep the overlay up until the restore completes. **Don't change the
     restore logic or add a timeout.** → follow-up below.
   - **Swipe-down block:** "dirty" is measured against the **hydrated baseline** in edit mode,
     not against an empty draft.
   - **Keep loaded quotes on refresh failure:** the global 401 → login handling
     (`lib/query.ts` `QueryCache.onError`) must still fire. The report must say how to re-test it.
   - **Enabled submit:** on tap with errors, focus the first invalid field and announce the
     error to VoiceOver. Disable only while submitting.
   - Pinned wizard footer; empty room-types fallback (as proposed).
4. **Large titles: use native ones via a per-tab `Stack`.** Confirmed supported on SDK 57
   (2026-10-15):
   - The Native Tabs docs recommend nesting a native `<Stack />` inside each tab for headers.
   - `NativeStackNavigationOptions.headerLargeTitleEnabled` exists (`headerLargeTitle` is deprecated).
   - The title collapses on scroll only when the screen's `ScrollView` fills the screen and sets
     `contentInsetAdjustmentBehavior="automatic"`.
   - Phase 2 moves `(tabs)/index.tsx` and `quotes.tsx` into per-tab Stack groups. URLs are
     unchanged, because groups don't appear in paths.

Also:
- **Swipe-to-delete is never the only delete path.** It stays in the actions menu, and rows
  expose `accessibilityActions` (delete) for VoiceOver.
- **Text on orange isn't banned by rule.** Each pair is declared in `ContrastPairs` and the
  script decides. Fields get an `inputBorder` token that passes 3:1.

### Follow-ups

- **Cancel placement (deviation from §5, accepted by the lead).** §5 said Cancel goes on the
  leading side. On steps 2–5 the native Back takes the leading slot, so Cancel sits trailing
  there; on step 1 it is leading. Revisit if the maintainer prefers otherwise.
- **Android hardware back isn't blocked** by the swipe-down guard (`gestureEnabled` is iOS
  only). iOS is the target; revisit if Android ships.
- **Edit-mode baseline follows refetches.** The "unsaved changes" baseline is derived from the
  latest fetched quote, so a background refetch mid-edit re-bases it. Low risk (the editor
  query has `staleTime: 0` but only refetches on mount/focus); freeze it at hydration if it
  ever matters.
- **Web shows the tab stacks' headers under the top bar** (title appears twice; Sign out lives
  in the stack header). Not broken; web is secondary and wasn't polished.
- **Android tab icons** are the bundled PNGs (no SF Symbols); the Quotes one is still the
  starter compass.

- **Splash hold on a slow network (from decision 3).** The overlay now waits for the session
  restore, and the restore has no timeout by decision. On a slow or hanging connection
  (server reachable but not answering), the user sees the splash for as long as
  `directus.refresh()` takes, with no feedback. Revisit with a timeout or a "Still
  connecting…" line if this shows up in testing.

---

## 11. Phase 1 — what was built

- **Tokens** (`constants/theme.ts`):
  - The palette from the brief, plus `inputBorder` (#8F8984 / #71717A, 3.31–3.67:1) and `scrim`.
  - `ContrastPairs` and `DecorativeTokens` drive the script.
  - `Radius.md`/`lg` = 10/12, plus `MinTouchTarget` (44) and `LargeTextScale` (1.3).
- **Deprecated shims, removed in Phase 4:**
  - `recessed`/`groove` colour aliases;
  - transparent `Shadows.card/floating/recessed/dimple` (only `sheet` is real);
  - `ScreenColors.text`;
  - `fontFor()` → `undefined` (system font).
- **Contrast script:** `scripts/check-contrast.mjs`.
  - Parses `theme.ts` with the TypeScript compiler, checks 36 combinations (17 token pairs per scheme, plus the deprecated camera-icon colour), and fails on any token that is neither checked nor decorative.
  - Wired into `npm run lint`.
  - Negative-tested: a too-light `muted` fails with exit 1.
- **Fonts:** Inter / JetBrains Mono, the `useFonts` gate and the `expo-font` plugin are removed. The splash colours are the new backgrounds.
- **Root layout:** wrapped in `GestureHandlerRootView`. The navigation theme uses the new tokens, with ink as the tint.
- **Primitives:**
  - `ThemedText` uses HIG sizes on the system font, with no fixed line heights; `tabular` → `tabular-nums`.
  - `Button`: primary / secondary / plain / destructive, with a haptic on primary only. Loading keeps the label. Disabled uses a readable muted label.
  - `Key`: a plain 44pt pressable with no haptic.
  - `Section` / `Sheet` (`Panel` remains as a shim).
  - `Divider` is a hairline.
  - `Badge` (`Led` remains as a shim; an unlabelled LED renders nothing).
  - `Chip` is an ink-filled checked pill.
  - New `SegmentedControl` (radiogroup; stacks at large text).
  - `DataInput` / `Field` keep the ref / onNext / reveal / accessory-bar behaviour, with a ≥3:1 border and an ink focus border. The label is the input's accessibility label and the error is its hint.
  - `Readout` is large-number typography (40pt figure, never shrink-to-fit).
  - `StepProgress` is a label + a 4pt bar (no animation under Reduce Motion).
  - `StepFooter` stacks at large text.
- **Shared helpers for the screen phases:**
  - `moneyLabel()` ("4,820 dollars");
  - `announce()` (`lib/a11y.ts`);
  - `isNetworkError()` (`lib/query-state.ts`);
  - `LoadingState` / `EmptyState` / `ErrorState` (`components/data-state.tsx`);
  - `useReduceMotion()`, `useLargeText()`.

---

## 12. Phases 2–4 — what landed, and the phone checklist

**Merge log on `ui-rebuild`** (each merge followed by `tsc`, lint + contrast, an iOS/Android/web
export, and a fresh reviewer that didn't write the code; review findings fixed in their own commit):

| Phase | Branch / merge | Visual commit | Behaviour-fix commits | Review fixes |
|---|---|---|---|---|
| 2 Summary, Home, Quotes | `ui-summary-home` → `e0a7104` | `4e78b66` | `968b4e3` keep loaded quotes on refresh failure | `d04a31d` |
| 3 Wizard | `ui-wizard` → `4985cd8` | `93b8e5c` | `b06a61a` pinned footer · `1f5d304` swipe-down block · `cb38766` empty room types · `6831636` enabled Continue · `a84e499` brief keeps line breaks | `12366bf` |
| 4 Auth + splash | `ui-auth` → `ec53df2` | `728fd94` | `787279b` splash hold · `1be5fe6` enabled submit · `54a5b89` splash never stuck | `e656988` |
| Cleanup | — | `a8c6d31` shims deleted + `scripts/check-removed.mjs` | | |

**Re-testing 401 → login after the "keep loaded quotes" fix.** The fix only changes which
branch the list renders; the global handler (`QueryCache.onError` in `src/lib/query.ts`) fires on
every failed query regardless. To check: sign in, let Home load, then end the session server-side
(delete your row in Directus → Settings → Sessions, or change your password, or wait out the
access token) and pull to refresh. Expected: you land on Sign in, and in dev the Metro log shows
`[auth] session expired mid-session → signing out`. With Airplane mode instead, the quotes stay
on screen with an "Offline" notice and Retry above them.

**SDK 58 (2026-10-28).** Expo Go updated to SDK 58, so this branch was upgraded before the
phone check could happen. The code changes are type-level only (FRONTEND.md, 2026-10-28), so
run the checklist below on SDK 58 and also check the **SDK 58** items in it.

### Phone checklist (nothing here has been verified on a device)

**SDK 58 — check this first**
- The app opens in the updated Expo Go with no "incompatible SDK" error and no red box.
- Headers on Home, Quotes and every wizard step: on iOS 26 the bar is now see-through Liquid
  Glass by default, with content scrolling under it. Check that titles, Sign out, Cancel and the
  back chevron are readable in light and dark. Also check that no screen's first row or the
  "Step N of 5" bar starts hidden under the header.
- The tab bar still shows both tabs with their icons. (Its import path changed.)
- Pull to refresh on Home and Quotes still spins and then stops.
- Dimensions Next chaining and the scroll-into-view still work. (Its ref types changed.)

Settings used below — **Largest text:** Settings → Accessibility → Display & Text Size → Larger
Text → Larger Accessibility Sizes on, slider to max. **Dark mode:** Settings → Display &
Brightness → Dark. **Reduce Motion:** Settings → Accessibility → Motion → Reduce Motion.
**VoiceOver:** Settings → Accessibility → VoiceOver (triple-click the side button if you set the
shortcut).

**Launch / splash**
- Normal launch, signed in and signed out, light and dark: the plain page colour fades into the
  app with no blank flash and no colour jump from the native splash.
- Slow restore (Tailscale off with a saved session, then cold launch): plain page colour stays
  until the restore finishes, then the login screen with the Offline notice. No timeout by
  design.
- Reduce Motion on: no zoom; the overlay simply disappears.

**Login**
- Tap Sign in with empty fields: Email shows its error, gets focus, and VoiceOver says "Enter a
  valid email address."
- Email → Next → Password → Go signs in. A wrong password shows red text and is announced.
- Offline notice (saved session, server unreachable): neutral "Offline" badge, Try again shows a
  spinner and "Trying…"; after a failure "Still can't reach the server." is shown and announced.
- Largest text: nothing clips; the "Don't have an account yet? Sign up" link wraps and stays
  tappable. VoiceOver reads it as one link with the question.

**Sign-up**
- Tap Create account with nothing filled: the account-type error shows under the control and is
  announced. Pick Contractor and fill only email and password, tap again: focus lands on Company
  name, and the name error's wording matches "company owner's name".
- Next chain: Company → Name → Email → Password → Confirm → Go.
- Largest text: Contractor / Homeowner stack vertically. VoiceOver: "Contractor, radio button,
  Account type".

**Home**
- Large title "SnapQuote" collapses when you scroll; Sign out sits on the right of the bar.
- The latest total is the biggest text; VoiceOver reads "Latest quote, N dollars".
- Rows: name, details, `$` total, Draft badge for drafts. VoiceOver reads name, total in dollars,
  date and "Draft"/"Final", with "Delete" available on swipe up/down.
- Swipe a row left → Delete → the alert names the quote; Cancel closes the row. Starting a
  vertical drag on a row still scrolls and pull-to-refresh still works. Repeat with Reduce Motion.
- Airplane mode + pull to refresh: rows stay, "Offline" notice + Retry above them.
- Largest text: rows stack (name, details, total) instead of truncating. Dark mode: tab bar,
  header and badges readable.

**Quotes tab**
- Large title "Quotes" collapses; no doubled gap under the last row; the doc.text tab icon shows
  and the selected tab is ink, not blue or orange.
- Empty account: "No quotes yet" with a Start a new quote button.

**Quote actions sheet** (tap a row)
- Slides up (fades under Reduce Motion); title is the quote's name; tapping the backdrop closes
  it. VoiceOver: focus stays inside the sheet, and the two-finger "Z" scrub closes it.
- Rename with the keyboard up: Save, Edit full quote and Delete quote… stay reachable.
- Largest text: Cancel and Save stack.

**Wizard — all steps**
- Header: "New quote" (or "Edit quote"); Cancel on the left on step 1, on the right on steps 2–5
  beside the back chevron. Footer stays pinned while scrolling. "Step N of 5" + orange bar; with
  Reduce Motion the bar jumps.
- Type something, then swipe the sheet down: blocked; Cancel → Discard closes it. With nothing
  typed, swipe down closes it.
- Edit a saved quote and back straight out: no prompt. Change one field: swipe is blocked and
  Cancel asks first.
- Edit a quote with the server unreachable: "Couldn't open this quote" with Retry and Close.

**Dimensions**
- Tap Continue with nothing filled: "Pick a job type." under the room pills, announced, and
  VoiceOver focus moves to the Room heading. Pick a room and tap again: Length is focused and its
  error announced.
- Length → Next → Width → Next → Height → Done on the bar above the number pad; each field
  scrolls clear of the keyboard (the scroll offset was re-tuned — say if it lands too high/low).
- ft/m segmented control: VoiceOver says "feet"/"metres". Floor area reads "Floor area, N square
  feet". Largest text: the segments stack.

**Photo**
- Dashed placeholder is tappable; "Photo added" neutral badge; Take photo / Choose from library
  stacked.

**Materials**
- The brief accepts line breaks (return adds a new line); ZIP shows Done.
- Get options shows a spinner; VoiceOver announces when the three options are ready.
- Selecting a package: 2pt ink border, check icon, "Selected" — no orange. VoiceOver: "Standard,
  N dollars…, radio button, checked". Before picking, VoiceOver hears the reason with the dimmed
  Continue ("Pick a package to continue.").
- Buy at … link: easy to tap, VoiceOver hint "Opens in browser".
- Largest text: line items and the package header stack (price under the title).

**Labour**
- VoiceOver on the day counter: swipe up/down changes the days ("3 days"); it never goes below 0.
- Rate pills read "300 dollars per day". Server unreachable: default rates + note + Retry.
- The labour total is a large figure read in dollars.

**Summary**
- The total is the largest text; VoiceOver reads "Estimate, N dollars" once. Draft shows a
  neutral badge (the progress bar is this step's only orange).
- "Mark as final" switch reads "Mark as final, switch, off/on" and uses the system colours.
- Done shows a spinner and keeps its label while saving; the header back chevron returns to
  Labour.
- Largest text: amount rows stack. Dark mode throughout.
