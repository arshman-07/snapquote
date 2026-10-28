import { useId, useRef, useState, type ReactNode, type Ref } from 'react';
import {
  InputAccessoryView,
  Keyboard,
  Platform,
  StyleSheet,
  TextInput,
  View,
  type TextInputInstance,
  type ViewInstance,
  type TextInputProps,
} from 'react-native';

import { Key } from '@/components/button';
import { useKeyboardReveal } from '@/components/keyboard-reveal';
import { ThemedText } from '@/components/themed-text';
import { MinTouchTarget, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type DataInputProps = TextInputProps & {
  /** Forwarded to the TextInput, so a form can move focus between fields. */
  ref?: Ref<TextInputInstance>;
  /** Validation failed — the border turns to the danger colour. */
  error?: boolean;
  /** Trailing unit/hint inside the field (e.g. "ft", "/ day"). */
  suffix?: ReactNode;
  /**
   * Move to the next field. Turns the keyboard's action key into "Next" and
   * keeps the keyboard up while focus hops, instead of closing it.
   */
  onNext?: () => void;
};

// iOS number pads have no return key at all, so "Next"/"Done" can't live on
// the keyboard itself — those fields get the accessory bar below instead.
const NUMERIC_KEYBOARDS = new Set(['number-pad', 'decimal-pad', 'numeric', 'phone-pad']);

/**
 * A standard text field: `surface` fill, a 1pt outline that passes 3:1, and a
 * thicker ink outline while focused (danger when invalid). Numeric keyboards
 * get tabular digits. Use through `Field` unless the label lives elsewhere.
 *
 * Inside a screen that provides `KeyboardRevealContext`, focusing the field
 * also scrolls it up clear of the keyboard.
 */
export function DataInput({
  ref,
  error,
  suffix,
  onNext,
  multiline,
  style,
  onFocus,
  onBlur,
  onSubmitEditing,
  returnKeyType,
  keyboardType,
  ...inputProps
}: DataInputProps) {
  const theme = useTheme();
  const reveal = useKeyboardReveal();
  const wellRef = useRef<ViewInstance>(null);
  const [focused, setFocused] = useState(false);
  const accessoryId = useId();

  const borderColor = error ? theme.danger : focused ? theme.ink : theme.inputBorder;
  const numeric = NUMERIC_KEYBOARDS.has(keyboardType ?? '');
  const needsAccessory = Platform.OS === 'ios' && !multiline && numeric;

  return (
    <View
      ref={wellRef}
      style={[
        styles.field,
        multiline && styles.multiline,
        {
          backgroundColor: theme.surface,
          borderColor,
          // Thicker while focused or invalid. Padding shrinks by the same
          // amount so the text doesn't shift.
          borderWidth: focused || error ? 2 : 1,
          paddingHorizontal: focused || error ? Spacing.three - 1 : Spacing.three,
        },
      ]}>
      <TextInput
        ref={ref}
        multiline={multiline}
        keyboardType={keyboardType}
        placeholderTextColor={theme.muted}
        selectionColor={theme.ink}
        cursorColor={theme.ink}
        returnKeyType={onNext ? 'next' : returnKeyType}
        // With a next field, submitting hops focus rather than closing the
        // keyboard — otherwise it would drop and pop straight back up.
        submitBehavior={onNext ? 'submit' : undefined}
        onSubmitEditing={onNext ? () => onNext() : onSubmitEditing}
        inputAccessoryViewID={needsAccessory ? accessoryId : undefined}
        onFocus={(e) => {
          setFocused(true);
          reveal?.(wellRef.current);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[
          styles.input,
          multiline && styles.multilineInput,
          numeric && styles.tabular,
          { color: theme.ink },
          style,
        ]}
        {...inputProps}
      />
      {suffix}
      {needsAccessory && <KeyboardBar nativeID={accessoryId} onNext={onNext} />}
    </View>
  );
}

/**
 * The strip docked on top of an iOS number pad: "Next" (when there is a next
 * field) and "Done", which closes the keyboard. Both are full 44pt targets.
 */
function KeyboardBar({ nativeID, onNext }: { nativeID: string; onNext?: () => void }) {
  const theme = useTheme();

  return (
    <InputAccessoryView nativeID={nativeID} backgroundColor={theme.surface}>
      <View style={[styles.bar, { borderTopColor: theme.hairline }]}>
        {onNext && (
          <Key onPress={onNext} accessibilityLabel="Next field" faceStyle={styles.barKey}>
            <ThemedText type="button">Next</ThemedText>
          </Key>
        )}
        <Key
          onPress={() => Keyboard.dismiss()}
          accessibilityLabel="Done, close keyboard"
          faceStyle={styles.barKey}>
          <ThemedText type="button">Done</ThemedText>
        </Key>
      </View>
    </InputAccessoryView>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 48,
    borderRadius: Radius.md,
  },
  multiline: {
    alignItems: 'flex-start',
    paddingVertical: Spacing.two,
  },
  input: {
    flex: 1,
    alignSelf: 'stretch',
    minHeight: MinTouchTarget,
    fontSize: 17,
  },
  multilineInput: {
    minHeight: 88,
    textAlignVertical: 'top',
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  bar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.two,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  barKey: {
    paddingHorizontal: Spacing.three,
  },
});
