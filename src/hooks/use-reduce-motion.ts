import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

/**
 * True when the user has turned on Reduce Motion (Settings → Accessibility →
 * Motion). Anything that animates position, size or scale must skip the
 * animation when this is on; simple opacity changes are fine.
 *
 * Starts from Reanimated's value (read synchronously at launch, so the first
 * render is already right) and then follows the system setting live, so
 * toggling it while the app is open takes effect immediately.
 */
export function useReduceMotion(): boolean {
  const atLaunch = useReducedMotion();
  const [enabled, setEnabled] = useState(atLaunch);

  useEffect(() => {
    // setState only from the listener callback, never synchronously here.
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setEnabled);
    return () => sub.remove();
  }, []);

  return enabled;
}
