import { Children, isValidElement, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Divider } from '@/components/divider';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useShadows, useTheme } from '@/hooks/use-theme';

type SectionProps = {
  children: ReactNode;
  /** Optional heading above the group (sentence case). */
  title?: string;
  /** Put a hairline between each child, like rows in a grouped list. */
  separated?: boolean;
  style?: StyleProp<ViewStyle>;
};

/**
 * A group of related content. No fill, no border, no shadow — grouping comes
 * from spacing, an optional heading, and (with `separated`) hairlines between
 * rows. Never nest a Section inside a Section.
 */
export function Section({ children, title, separated, style }: SectionProps) {
  const items = Children.toArray(children);

  return (
    <View style={[styles.section, style]}>
      {title ? (
        <ThemedText type="label" accessibilityRole="header">
          {title}
        </ThemedText>
      ) : null}
      {separated
        ? items.map((child, i) => (
            // Reuse the key Children.toArray assigned, so conditional or
            // reordered rows keep their own state.
            <View key={isValidElement(child) && child.key != null ? child.key : i} style={styles.row}>
              {i > 0 && <Divider />}
              {child}
            </View>
          ))
        : children}
    </View>
  );
}

/**
 * A lifted sheet: `surface` fill, rounded, with the system's one shadow. Only
 * for content floating above the page — dialogs and bottom sheets.
 *
 * `modal` tells VoiceOver to ignore everything behind the sheet. Set it only
 * when the sheet really is presented over the page (inside a `Modal`);
 * otherwise the rest of the screen becomes unreachable.
 *
 * `onAccessibilityEscape` handles VoiceOver's two-finger "Z" scrub — the
 * standard way to dismiss a modal without finding its Cancel button.
 */
export function Sheet({
  children,
  modal,
  onAccessibilityEscape,
  style,
}: {
  children: ReactNode;
  modal?: boolean;
  onAccessibilityEscape?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const shadows = useShadows();

  return (
    <View
      accessibilityViewIsModal={modal}
      onAccessibilityEscape={onAccessibilityEscape}
      style={[styles.sheet, { backgroundColor: theme.surface, boxShadow: shadows.sheet }, style]}>
      {children}
    </View>
  );
}

/**
 * @deprecated Use `Section` (or `Sheet` for `elevated`). Kept so existing
 * screens compile while they are rebuilt; `screws` and `vents` are ignored.
 */
export function Panel({
  children,
  elevated,
  style,
}: {
  children: ReactNode;
  elevated?: boolean;
  screws?: boolean;
  vents?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  if (elevated) return <Sheet style={style}>{children}</Sheet>;
  return <Section style={style}>{children}</Section>;
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.three,
  },
  row: {
    gap: Spacing.three,
  },
  sheet: {
    borderRadius: Radius.lg,
    padding: Spacing.four,
    gap: Spacing.three,
  },
});
