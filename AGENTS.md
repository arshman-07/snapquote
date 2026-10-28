# Expo HAS CHANGED

This project uses **Expo SDK 58** (`expo@58`). Read the exact versioned docs at
https://docs.expo.dev/versions/v58.0.0/ before writing any code.

The SDK tracks whatever the maintainer's Expo Go runs, because that phone is the only
test device. Expo Go has forced an upgrade twice: SDK 54 → 57 on 2026-09-18 and
57 → 58 on 2026-10-28. Both times the project followed the same day. Don't upgrade on your own
initiative; if Expo Go forces it again, migrate properly rather than pinning around it.

## expo-router no longer uses react-navigation

As of **SDK 56**, `expo-router` dropped its `@react-navigation/*` dependencies for a
native implementation (`standard-navigation`), and **application code may not import from
`@react-navigation/*` at all** — the bundler errors out. There are no `@react-navigation`
packages in `package.json` any more; don't add them back.

The runtime API is unchanged, so `Stack`, `Stack.Protected`, `NativeTabs`, `useRouter`
and friends are imported from `expo-router` exactly as before. What moved is the themes:

```ts
// Wrong — bundler error.
import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
// Right.
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
```

There is a compat entry (`expo-router/react-navigation`, plus `expo-router/js-stack`,
`/js-tabs`, `/js-top-tabs`) for third-party code. Everything it re-exports is marked
deprecated, and SDK 58 already removed part of it. Prefer the `expo-router` root export.

As of SDK 58, Native Tabs import from `expo-router/native-tabs`. The
`unstable-native-tabs` path is the old name.

**Never** set `EXPO_ROUTER_DISABLE_RN_NAVIGATION_CHECK=1` to get past the bundler error.
It exists for third-party packages that still import react-navigation, not for app code.

## React Native 0.88 types are strict

SDK 58 turned on RN's Strict TypeScript API, and component names no longer work as
ref types. Use the instance types, which are exported from `react-native`:
`useRef<TextInputInstance>`, `Ref<ViewInstance>`, `ScrollViewInstance`, `TextInstance`,
`PressableInstance`. `useRef<TextInput>` no longer compiles. Deep imports from
`react-native/Libraries/*` are type errors too. Don't add the
`react-native-legacy-deep-imports` opt-out; it's due to be removed after RN 0.89.

## React Compiler lint rules are strict

`app.json` sets `reactCompiler: true`, and `eslint-config-expo@58` ships
`eslint-plugin-react-hooks@7`, whose rules are enforced as errors:

- **No reading or writing a ref during render** (`react-hooks/refs`). To remember a value
  across renders where a ref used to do the job, set state during render behind a guard
  that stops it looping — see `src/app/(quote)/_layout.tsx`.
- **No `setState` synchronously in an effect** (`react-hooks/set-state-in-effect`). For a
  prop-change reset, adjust state during render instead (`quote-actions-dialog.tsx`). For
  an async bootstrap, `await` inside an async IIFE so the boundary is visible to the rule
  (`context/auth.tsx`) — a bare `void asyncFn()` is still flagged.
- **`react-hook-form`:** use `useWatch({ control, name })`, not `watch()`. `watch()` reads
  the form's mutable store during render and makes the compiler skip the whole component.

`npm run lint` and `npx tsc --noEmit` are both expected to be **clean**. Neither has known
pre-existing failures any more, so either one going red means you broke it.
