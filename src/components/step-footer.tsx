import { StyleSheet, View } from 'react-native';

import { PrimaryButton, SecondaryButton } from '@/components/button';
import { Spacing } from '@/constants/theme';
import { useLargeText } from '@/hooks/use-large-text';

type StepFooterProps = {
  primaryLabel: string;
  onPrimary: () => void;
  primaryDisabled?: boolean;
  primaryLoading?: boolean;
  /** Spoken with the primary button, e.g. why it's disabled. */
  primaryHint?: string;
  // When provided, a "Back" button sits beside the primary button. Omitted on
  // the first step.
  onBack?: () => void;
};

// Shared bottom action row for the quote wizard: an outlined "Back" and the
// ink primary action. At large text sizes the two stack (primary on top) so
// neither label is squeezed.
export function StepFooter({
  primaryLabel,
  onPrimary,
  primaryDisabled,
  primaryLoading,
  primaryHint,
  onBack,
}: StepFooterProps) {
  const stacked = useLargeText();

  const primary = (
    <PrimaryButton
      label={primaryLabel}
      onPress={onPrimary}
      disabled={primaryDisabled}
      loading={primaryLoading}
      accessibilityHint={primaryHint}
      style={stacked ? undefined : styles.primary}
    />
  );
  const back = onBack && <SecondaryButton label="Back" onPress={onBack} />;

  return stacked ? (
    <View style={styles.column}>
      {primary}
      {back}
    </View>
  ) : (
    <View style={styles.row}>
      {back}
      {primary}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  column: {
    gap: Spacing.two,
  },
  primary: {
    flex: 1,
  },
});
