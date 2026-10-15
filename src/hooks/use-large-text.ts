import { useWindowDimensions } from 'react-native';

import { LargeTextScale } from '@/constants/theme';

/**
 * True when the user's text size is large enough that side-by-side rows
 * (button pairs, label | value lines, segmented controls) should stack
 * vertically instead of squeezing their text. Updates live as the setting
 * changes.
 */
export function useLargeText(): boolean {
  return useWindowDimensions().fontScale >= LargeTextScale;
}
