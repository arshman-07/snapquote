import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing, type ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type BadgeTone = 'accent' | 'neutral' | 'danger';

// Legend colour and outline per tone. The legend always carries the meaning;
// the colour only reinforces it, so status is never conveyed by colour alone.
const toneColors: Record<BadgeTone, { text: ThemeColor; border: ThemeColor }> = {
  accent: { text: 'accentText', border: 'accent' },
  neutral: { text: 'body', border: 'inputBorder' },
  danger: { text: 'danger', border: 'danger' },
};

/**
 * A small status label: "Draft", "Offline", "Photo added". An outlined pill
 * with text in the tone colour — no fill, no glow, no animation.
 *
 * `accent` is for the one status worth drawing the eye to (Draft); everything
 * else is `neutral`.
 */
export function Badge({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  const theme = useTheme();
  const colors = toneColors[tone];

  return (
    <View style={[styles.badge, { borderColor: theme[colors.border] }]}>
      <ThemedText type="caption" themeColor={colors.text} style={styles.text}>
        {label}
      </ThemedText>
    </View>
  );
}

/**
 * @deprecated Use `Badge`. Maps the old LED tones onto badges so existing
 * screens compile while they are rebuilt: `warning` (Draft, Offline) → accent,
 * everything else → neutral. An LED without a label rendered status by colour
 * alone, so it now renders nothing.
 */
export function Led({
  tone = 'accent',
  label,
}: {
  tone?: 'accent' | 'success' | 'warning' | 'off';
  label?: string;
  pulse?: boolean;
  size?: number;
}) {
  if (!label) return null;
  return <Badge label={label} tone={tone === 'warning' ? 'accent' : 'neutral'} />;
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.half,
  },
  text: {
    fontWeight: '600',
  },
});
