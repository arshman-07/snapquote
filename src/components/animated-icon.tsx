import { useEffect, useMemo, useState } from 'react';
import { Dimensions, StyleSheet, View } from 'react-native';
import Animated, { Easing, Keyframe } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useAuth } from '@/context/auth';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { useTheme } from '@/hooks/use-theme';

const INITIAL_SCALE_FACTOR = Dimensions.get('screen').height / 90;
const DURATION = 600;

// Launch overlay: a page-coloured sheet that covers the app until the stored
// session has been checked, then fades away to reveal it. Matching the page
// colour makes the hand-off from the native splash seamless in either mode.
//
// While the auth context is still 'restoring', the root navigator renders
// nothing, so without this hold a slow restore would show a blank screen.
// There is deliberately no timeout: the overlay stays for as long as the
// restore takes (see docs/tasks/ui-rebuild.md §10, follow-ups).
export function AnimatedSplashOverlay() {
  const theme = useTheme();
  const { status } = useAuth();
  const reduceMotion = useReduceMotion();
  const [visible, setVisible] = useState(true);

  // The exit animation (scale + fade), built once rather than on every
  // render. The callback hides the overlay whether or not the animation
  // reports `finished`: if Reanimated skips or interrupts it, `finished` is
  // false, and gating on it would leave an opaque sheet over the app forever.
  const exit = useMemo(
    () =>
      new Keyframe({
        0: {
          transform: [{ scale: INITIAL_SCALE_FACTOR }],
          opacity: 1,
        },
        20: {
          opacity: 1,
        },
        70: {
          opacity: 0,
          easing: Easing.elastic(0.7),
        },
        100: {
          opacity: 0,
          transform: [{ scale: 1 }],
          easing: Easing.elastic(0.7),
        },
      })
        .duration(DURATION)
        .withCallback(() => {
          'worklet';
          scheduleOnRN(setVisible, false);
        }),
    [],
  );

  // Guard against the exit animation never starting at all (then its callback
  // never fires): once the restore is done, hide anyway after twice the
  // animation's length. This bounds the animation, not the restore — the
  // overlay still waits as long as 'restoring' lasts.
  useEffect(() => {
    if (status === 'restoring') return;
    const timer = setTimeout(() => setVisible(false), DURATION * 2);
    return () => clearTimeout(timer);
  }, [status]);

  if (!visible) return null;

  const sheet = [styles.overlay, { backgroundColor: theme.background }];

  // Hold: a plain, fully opaque sheet while the session restore runs.
  if (status === 'restoring') {
    return <View style={sheet} />;
  }

  // Restore finished. Under Reduce Motion there is no exit animation at all:
  // the overlay simply goes away.
  if (reduceMotion) return null;

  // Swapping to an Animated.View mounts a new element, so
  // its `entering` animation (the fade-out above) starts now, not at launch.
  return <Animated.View entering={exit} style={sheet} />;
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 1000,
  },
});
