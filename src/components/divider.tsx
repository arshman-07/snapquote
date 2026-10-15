import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

/**
 * A hairline between rows. `inset` indents it from the leading edge, like the
 * separators in an iOS list that start under the text rather than the icon.
 */
export function Divider({ inset = 0 }: { inset?: number }) {
  const theme = useTheme();

  return (
    <View
      style={[styles.line, { backgroundColor: theme.hairline, marginLeft: inset }]}
      // Purely decorative — keep it out of the accessibility tree.
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

const styles = StyleSheet.create({
  line: {
    height: StyleSheet.hairlineWidth,
  },
});
