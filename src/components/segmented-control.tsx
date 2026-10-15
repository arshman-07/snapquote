import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { MinTouchTarget, Radius, Spacing } from '@/constants/theme';
import { useLargeText } from '@/hooks/use-large-text';
import { useTheme } from '@/hooks/use-theme';

export type SegmentOption<T extends string> = {
  value: T;
  label: string;
  /** Spoken label when the visible one is an abbreviation ("ft" → "feet"). */
  accessibilityLabel?: string;
};

/**
 * A row of two or three mutually exclusive options (ft / m, Contractor /
 * Homeowner). Built from plain pressables rather than the native control so
 * its labels follow the user's text size; at large sizes the segments stack
 * vertically instead of truncating.
 *
 * Exposed as a radio group: the group is named by `accessibilityLabel`, each
 * segment is a radio with its checked state.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: {
  options: readonly SegmentOption<T>[];
  value: T | null | undefined;
  onChange: (value: T) => void;
  accessibilityLabel: string;
}) {
  const theme = useTheme();
  const stacked = useLargeText();

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.track,
        stacked && styles.stacked,
        { backgroundColor: theme.surface, borderColor: theme.inputBorder },
      ]}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            accessibilityRole="radio"
            accessibilityLabel={option.accessibilityLabel ?? option.label}
            // iOS doesn't speak the group's own label (the container isn't an
            // accessible element), so each segment names the question it answers.
            accessibilityHint={accessibilityLabel}
            accessibilityState={{ selected, checked: selected }}
            style={({ pressed }) => [
              styles.segment,
              !stacked && styles.segmentRow,
              selected && { backgroundColor: theme.ink },
              pressed && !selected && styles.pressed,
            ]}>
            <ThemedText
              type="bodyBold"
              themeColor={selected ? 'background' : 'ink'}
              style={styles.label}>
              {option.label}
            </ThemedText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    gap: Spacing.half,
    padding: Spacing.half,
    borderRadius: Radius.lg,
    borderWidth: 1,
  },
  stacked: {
    flexDirection: 'column',
  },
  segment: {
    minHeight: MinTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Radius.md,
  },
  segmentRow: {
    flex: 1,
  },
  pressed: {
    opacity: 0.6,
  },
  label: {
    textAlign: 'center',
  },
});
