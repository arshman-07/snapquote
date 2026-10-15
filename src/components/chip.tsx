import { Check } from 'lucide-react-native';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { Key } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * One option in a pick-one group of pills (room type, rate preset). Selected
 * is an ink fill with a checkmark, so the state reads by shape and colour, and
 * it's exposed as a checked radio for VoiceOver. Wrap a set of chips in a view
 * with `accessibilityRole="radiogroup"` and a label naming the choice.
 *
 * For two or three mutually exclusive modes (ft/m, account type) use
 * `SegmentedControl` instead.
 */
export function Chip({
  label,
  selected,
  onPress,
  tabular,
  style,
  accessibilityLabel,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  /** Figures in the label (prices) get tabular digits. */
  tabular?: boolean;
  style?: StyleProp<ViewStyle>;
  /** Spoken label when the visible one reads badly ("300 / day"). */
  accessibilityLabel?: string;
}) {
  const theme = useTheme();

  return (
    <Key
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected, checked: selected }}
      style={style}
      faceStyle={[
        styles.face,
        selected
          ? { backgroundColor: theme.ink, borderColor: theme.ink }
          : { backgroundColor: theme.surface, borderColor: theme.inputBorder },
      ]}>
      {selected && <Check size={16} strokeWidth={2.5} color={theme.background} />}
      <ThemedText
        type="bodyBold"
        themeColor={selected ? 'background' : 'ink'}
        tabular={tabular}
        style={styles.label}>
        {label}
      </ThemedText>
    </Key>
  );
}

const styles = StyleSheet.create({
  face: {
    flexDirection: 'row',
    gap: Spacing.one,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  label: {
    flexShrink: 1,
    textAlign: 'center',
  },
});
