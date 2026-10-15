import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/**
 * A light tap confirming a primary action. Kept sparse on purpose: only the
 * primary `Button` calls this, so the haptic means "you did the main thing".
 * Fire-and-forget: a device without a haptic engine (or web, where the API is
 * absent) just stays silent.
 */
export function keyClick() {
  if (Platform.OS === 'web') return;
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}
