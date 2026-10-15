/**
 * Design tokens for the whole app.
 *
 * Direction: native iOS, following Apple's Human Interface Guidelines. The
 * system font, semantic text sizes, grouping by spacing and hairline dividers,
 * no decorative shadows. Every colour has a light and a dark value and the app
 * follows the system appearance.
 *
 * Accent discipline: orange is for indicators only — the wizard's progress
 * bar, status badges, and (as text) badge legends. Primary buttons are ink,
 * not orange. Aim for at most one accent element per screen (a repeated badge
 * type counts as one).
 *
 * Contrast is enforced, not assumed: `scripts/check-contrast.mjs` (part of
 * `npm run lint`) reads `Colors`, `ContrastPairs` and `DecorativeTokens` from
 * this file and fails the lint step if any declared pair drops below its
 * minimum. When you put one token on another in a new way, declare the pair
 * here and let the script decide.
 */

import { Platform } from 'react-native';

export const Colors = {
  light: {
    /** The page. */
    background: '#FAFAF9',
    /** Grouped content, sheets, text fields. */
    surface: '#FFFFFF',
    /** Primary text, and the fill of primary buttons. */
    ink: '#1C1917',
    /** Secondary text that is still meant to be read. */
    body: '#57534E',
    /** Tertiary text: hints, placeholders, metadata. */
    muted: '#78716C',
    /** Dividers between rows. Decorative only — never a control's only edge. */
    hairline: '#E7E5E4',
    /** The edge of a text field or outlined control (≥3:1, a real boundary). */
    inputBorder: '#8F8984',
    /** Orange as a fill or indicator: progress, badge outlines. */
    accent: '#EA580C',
    /** Orange when it has to be text (badge legends). */
    accentText: '#C2410C',
    /** Errors and destructive actions. */
    danger: '#B91C1C',
    /** Dimmed backdrop behind a sheet. */
    scrim: 'rgba(28,25,23,0.4)',
    /** @deprecated Skeuomorphic well colour; resolves to `surface`. Removed in Phase 4. */
    recessed: '#FFFFFF',
    /** @deprecated Skeuomorphic groove colour; resolves to `hairline`. Removed in Phase 4. */
    groove: '#E7E5E4',
  },
  dark: {
    background: '#18181B',
    surface: '#1F1F23',
    ink: '#FAFAF9',
    body: '#D4D4D8',
    muted: '#A1A1AA',
    hairline: '#3F3F46',
    inputBorder: '#71717A',
    accent: '#FB923C',
    accentText: '#FB923C',
    danger: '#F87171',
    scrim: 'rgba(0,0,0,0.6)',
    /** @deprecated See light. */
    recessed: '#1F1F23',
    /** @deprecated See light. */
    groove: '#3F3F46',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;
export type Scheme = keyof typeof Colors;

/**
 * Every foreground/background combination the UI uses, with its WCAG minimum:
 * 4.5 for text, 3 for large text (≥24pt, or ≥19pt bold) and for non-text
 * indicators (control edges, progress, focus). Checked in both schemes by
 * `scripts/check-contrast.mjs`.
 */
export const ContrastPairs = [
  // Text on the page and on grouped surfaces.
  { fg: 'ink', bg: 'background', min: 4.5, use: 'primary text' },
  { fg: 'ink', bg: 'surface', min: 4.5, use: 'primary text in sections, fields' },
  { fg: 'body', bg: 'background', min: 4.5, use: 'secondary text' },
  { fg: 'body', bg: 'surface', min: 4.5, use: 'secondary text in sections' },
  { fg: 'muted', bg: 'background', min: 4.5, use: 'hints, metadata' },
  { fg: 'muted', bg: 'surface', min: 4.5, use: 'placeholders, metadata in sections' },
  { fg: 'accentText', bg: 'background', min: 4.5, use: 'Draft badge legend' },
  { fg: 'accentText', bg: 'surface', min: 4.5, use: 'Draft badge legend in sections' },
  { fg: 'danger', bg: 'background', min: 4.5, use: 'errors, destructive buttons' },
  { fg: 'danger', bg: 'surface', min: 4.5, use: 'field errors in sections' },
  // Primary button: background-coloured label on an ink fill.
  { fg: 'background', bg: 'ink', min: 4.5, use: 'primary button label' },
  // Non-text indicators.
  { fg: 'accent', bg: 'background', min: 3, use: 'progress bar, badge outline' },
  { fg: 'accent', bg: 'surface', min: 3, use: 'badge outline in sections' },
  { fg: 'inputBorder', bg: 'background', min: 3, use: 'text field / control edge' },
  { fg: 'inputBorder', bg: 'surface', min: 3, use: 'control edge in sections' },
  { fg: 'danger', bg: 'surface', min: 3, use: 'text field error border' },
  { fg: 'ink', bg: 'surface', min: 3, use: 'focused text field border, selected pill' },
] as const;

/**
 * Tokens deliberately exempt from contrast checks: decoration that never
 * carries meaning on its own (dividers, the sheet backdrop) and deprecated
 * aliases on their way out. Any other token must appear in a pair above, or
 * the contrast script fails.
 */
export const DecorativeTokens = ['hairline', 'scrim', 'recessed', 'groove'] as const;

/**
 * Elevation. The only shadow in the system is the sheet — a dialog lifted over
 * the page. Everything else groups with spacing and hairlines.
 */
export const Shadows = {
  light: {
    sheet: '0px 8px 32px rgba(28,25,23,0.18)',
    /** @deprecated Transparent stand-ins for the old neumorphic shadows. Removed in Phase 4. */
    card: '0px 0px 0px 0px transparent',
    /** @deprecated */
    floating: '0px 0px 0px 0px transparent',
    /** @deprecated */
    recessed: '0px 0px 0px 0px transparent',
    /** @deprecated */
    dimple: '0px 0px 0px 0px transparent',
  },
  dark: {
    sheet: '0px 8px 32px rgba(0,0,0,0.6)',
    /** @deprecated */
    card: '0px 0px 0px 0px transparent',
    /** @deprecated */
    floating: '0px 0px 0px 0px transparent',
    /** @deprecated */
    recessed: '0px 0px 0px 0px transparent',
    /** @deprecated */
    dimple: '0px 0px 0px 0px transparent',
  },
} as const;

/**
 * @deprecated The backlit-screen palette. Only the Photo step's camera icon
 * still reads it; the Phase 3 wizard pass removes that. A mid grey that holds
 * ≥3:1 as an icon on both page backgrounds.
 */
export const ScreenColors = {
  text: '#78716C',
} as const;

/**
 * @deprecated Custom fonts are gone; the app uses the system font (SF). Kept so
 * the native tab bar still compiles until the Phase 2 pass; returning
 * `undefined` means "system font".
 */
export function fontFor(..._args: unknown[]): string | undefined {
  return undefined;
}

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

/** Corner radius. Controls use `md` or `lg` (10–12) everywhere. */
export const Radius = {
  sm: 4,
  md: 10,
  lg: 12,
  xl: 24,
  full: 9999,
} as const;

/** Minimum touch target, per the HIG. */
export const MinTouchTarget = 44;

/**
 * `fontScale` at or above which side-by-side rows stack vertically. iOS
 * reports ~1.35 at the largest standard size (xxxLarge) and ≥1.79 for the
 * accessibility sizes.
 */
export const LargeTextScale = 1.3;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
