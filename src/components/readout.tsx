import { type ReactNode } from 'react';
import { StyleSheet, View, type TextProps } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';

/**
 * A headline figure: a small label over a large number, set straight on the
 * page — no panel, no glass. Use for the one number a screen exists to show
 * (a quote total, a floor area). The figure is the largest text on its screen.
 *
 * Give the figure an `accessibilityLabel` that says it in words
 * (`moneyLabel()` for money), so VoiceOver reads "4,820 dollars".
 */
export function Readout({ children, minHeight }: { children: ReactNode; minHeight?: number }) {
  return <View style={[styles.readout, minHeight ? { minHeight } : null]}>{children}</View>;
}

/**
 * Text inside a `Readout`. `figure` is the big tabular number (40pt bold),
 * `label` the line above it, `text` a line of supporting detail.
 *
 * `numberOfLines` and `adjustsFontSizeToFit` are deliberately dropped for every
 * variant: shrinking or truncating text to fit defeats the user's text size,
 * so long figures and labels wrap instead.
 */
export function ReadoutText({
  variant = 'text',
  style,
  // Accepted and ignored — see above.
  numberOfLines: _numberOfLines,
  adjustsFontSizeToFit: _adjustsFontSizeToFit,
  ...rest
}: TextProps & { variant?: 'figure' | 'label' | 'text' }) {
  if (variant === 'figure') {
    return <ThemedText type="display" tabular style={[styles.figure, style]} {...rest} />;
  }
  return (
    <ThemedText
      type={variant === 'label' ? 'label' : 'caption'}
      themeColor={variant === 'label' ? 'body' : 'muted'}
      style={style}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  readout: {
    gap: Spacing.one,
    justifyContent: 'center',
  },
  figure: {
    fontSize: 40,
  },
});
