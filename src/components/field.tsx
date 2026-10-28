import { type Ref } from 'react';
import { StyleSheet, View, type TextInputInstance, type TextInputProps } from 'react-native';

import { DataInput } from '@/components/data-input';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';

// One labelled input, shared by every form in the app so field chrome stays
// identical: a label above, the text field, an optional unit inside the field,
// and any validation error beneath it in `danger`.
//
// VoiceOver: the label is the input's own accessibility label (so the field
// isn't read as its placeholder), and the error rides along as the hint, so
// it's heard when the field is focused. Screens announce errors on submit.
export function Field({
  label,
  error,
  suffix,
  accessibilityLabel,
  accessibilityHint,
  ...inputProps
}: TextInputProps & {
  label: string;
  error?: string;
  /** Unit or hint shown at the end of the field ("ft", "/ day"). */
  suffix?: string;
  /** Forwarded to the TextInput (e.g. to focus it from the previous field). */
  ref?: Ref<TextInputInstance>;
  /** Focus the next field — see `DataInput`. */
  onNext?: () => void;
}) {
  return (
    <View style={styles.field}>
      {/* Hidden from VoiceOver: the input below already speaks the label. */}
      <ThemedText type="label" importantForAccessibility="no" accessibilityElementsHidden>
        {label}
      </ThemedText>
      <DataInput
        error={!!error}
        accessibilityLabel={accessibilityLabel ?? (suffix ? `${label}, ${suffix}` : label)}
        accessibilityHint={error ? `Error: ${error}` : accessibilityHint}
        suffix={
          suffix ? (
            <ThemedText type="caption" themeColor="muted" tabular style={styles.suffix}>
              {suffix}
            </ThemedText>
          ) : undefined
        }
        {...inputProps}
      />
      {error && (
        <ThemedText type="caption" themeColor="danger" accessibilityLiveRegion="polite">
          {error}
        </ThemedText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    gap: Spacing.two,
  },
  suffix: {
    // Long hints ("for local pricing") wrap rather than squeeze the input.
    flexShrink: 1,
    maxWidth: '45%',
  },
});
