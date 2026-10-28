import { type Ref } from 'react';
import { StyleSheet, Text, type TextInstance, type TextProps } from 'react-native';

import { type ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * The type scale, mapped onto the iOS text styles (system font, SF). Sizes are
 * the HIG defaults at the standard text size; React Native scales them with
 * the user's Larger Text setting. No fixed `lineHeight`, so lines grow with
 * the text instead of clipping it.
 *
 * display   34 bold      Large Title — hero numbers on a step
 * title     28 bold      Title 1 — screen titles
 * heading   20 semibold  Title 3 — section headings
 * body      17 regular   Body
 * bodyBold  17 semibold  Headline
 * button    17 semibold  button labels
 * link      17 semibold  inline links
 * label     15 semibold  Subheadline — field and section labels
 * caption   13 regular   Footnote — hints, metadata, inline errors
 * code      13 regular   Footnote with tabular figures
 */
export type TextType =
  | 'display'
  | 'title'
  | 'heading'
  | 'body'
  | 'bodyBold'
  | 'caption'
  | 'label'
  | 'button'
  | 'link'
  | 'code';

export type ThemedTextProps = TextProps & {
  /** Forwarded to the Text, e.g. to move VoiceOver focus to a heading. */
  ref?: Ref<TextInstance>;
  type?: TextType;
  themeColor?: ThemeColor;
  /**
   * Numeric data. Equal-width digits (`tabular-nums`) so totals line up in a
   * column. Use on every monetary value and measurement.
   */
  tabular?: boolean;
};

// Each style carries a sensible default colour; `themeColor` overrides it.
const defaultColor: Record<TextType, ThemeColor> = {
  display: 'ink',
  title: 'ink',
  heading: 'ink',
  body: 'ink',
  bodyBold: 'ink',
  caption: 'body',
  label: 'body',
  button: 'ink',
  link: 'ink',
  code: 'body',
};

export function ThemedText({
  style,
  type = 'body',
  themeColor,
  tabular,
  ...rest
}: ThemedTextProps) {
  const theme = useTheme();

  return (
    <Text
      style={[
        { color: theme[themeColor ?? defaultColor[type]] },
        styles[type],
        tabular && styles.tabular,
        style,
      ]}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  display: { fontSize: 34, fontWeight: '700' },
  title: { fontSize: 28, fontWeight: '700' },
  heading: { fontSize: 20, fontWeight: '600' },
  body: { fontSize: 17 },
  bodyBold: { fontSize: 17, fontWeight: '600' },
  caption: { fontSize: 13 },
  label: { fontSize: 15, fontWeight: '600' },
  button: { fontSize: 17, fontWeight: '600' },
  link: { fontSize: 17, fontWeight: '600', textDecorationLine: 'underline' },
  code: { fontSize: 13, fontVariant: ['tabular-nums'] },
  tabular: { fontVariant: ['tabular-nums'] },
});
