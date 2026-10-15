import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { ThemedText } from '@/components/themed-text';
import { QUOTE_STEPS, QUOTE_STEP_COUNT } from '@/constants/quote';
import { Radius, Spacing } from '@/constants/theme';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { useTheme } from '@/hooks/use-theme';

// Progress through the quote wizard: a "Step N of 5 · Name" label over a thin
// bar filled in accent. This is the wizard's one accent element. The fill
// eases to its new width between steps, or jumps there under Reduce Motion.
export function StepProgress({ current }: { current: number }) {
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const label = QUOTE_STEPS[current - 1];
  const fill = `${(current / QUOTE_STEP_COUNT) * 100}%` as const;

  return (
    <View
      style={styles.container}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${current} of ${QUOTE_STEP_COUNT}, ${label}`}
      accessibilityValue={{ min: 1, max: QUOTE_STEP_COUNT, now: current }}>
      <ThemedText type="caption" themeColor="body">
        Step {current} of {QUOTE_STEP_COUNT} · {label}
      </ThemedText>
      <View style={[styles.track, { backgroundColor: theme.hairline }]}>
        <Animated.View
          style={[
            styles.fill,
            {
              width: fill,
              backgroundColor: theme.accent,
              transitionProperty: 'width',
              transitionDuration: reduceMotion ? 0 : 250,
              transitionTimingFunction: 'ease-out',
            },
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing.two,
  },
  track: {
    height: 4,
    borderRadius: Radius.full,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: Radius.full,
  },
});
