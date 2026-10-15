import { Pencil, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { SlideInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Key, PrimaryButton, SecondaryButton } from '@/components/button';
import { Divider } from '@/components/divider';
import { Field } from '@/components/field';
import { Sheet } from '@/components/panel';
import { ThemedText } from '@/components/themed-text';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useLargeText } from '@/hooks/use-large-text';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { useTheme } from '@/hooks/use-theme';

type QuoteActionsDialogProps = {
  visible: boolean;
  /** Current name, or '' when the quote has never been named. */
  initialName: string;
  /** What the list currently calls this quote — the sheet's title. */
  label: string;
  saving: boolean;
  deleting: boolean;
  failed: boolean;
  onCancel: () => void;
  onSubmit: (name: string) => void;
  /** Leave the sheet and open the full five-step editor for this quote. */
  onEdit: () => void;
  /** Ask to delete. The caller owns the confirmation prompt. */
  onDelete: () => void;
};

// Per-quote actions, opened by tapping a row in either quote list: a bottom
// sheet (the app's one elevated surface) over a dimmed backdrop.
//
// Renaming is inline because it's the common case. The two heavier actions sit
// below a hairline as rows, ordered by consequence: editing (reversible) above
// deleting (not). Delete is red text, not a red fill, so it never competes with
// Save or invites the mis-tap it exists to warn about.
//
// Deliberately dumb: it owns only the text being edited. The mutations, and
// therefore `saving`/`deleting`/`failed`, belong to the list that opened it.
export function QuoteActionsDialog({
  visible,
  initialName,
  label,
  saving,
  deleting,
  failed,
  onCancel,
  onSubmit,
  onEdit,
  onDelete,
}: QuoteActionsDialogProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const large = useLargeText();
  const reduceMotion = useReduceMotion();
  const [name, setName] = useState(initialName);
  const busy = saving || deleting;

  // Re-seed each time the sheet opens for a (possibly different) quote — the
  // component stays mounted between openings, so state would otherwise be
  // whatever the last edit left behind.
  //
  // Adjusted during render rather than in an effect: the effect version
  // committed one render showing the *previous* quote's name and corrected it
  // on a second pass. Tracking the last `visible` we reacted to keeps this to
  // the open transition only, so the user's typing is never clobbered.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setName(initialName);
  }

  const cancel = (
    <SecondaryButton
      label="Cancel"
      onPress={onCancel}
      disabled={busy}
      style={large ? undefined : styles.action}
    />
  );
  const save = (
    <PrimaryButton
      label="Save"
      onPress={() => onSubmit(name)}
      loading={saving}
      disabled={deleting}
      style={large ? undefined : styles.action}
    />
  );

  return (
    <Modal
      visible={visible}
      transparent
      // The backdrop fades; the sheet itself slides up (below).
      animationType="fade"
      onRequestClose={onCancel}
      statusBarTranslucent>
      <View style={styles.fill}>
        {/* The backdrop is a sibling of the sheet, not its parent, so the
            sheet's controls are never nested inside another pressable (which
            can collapse them into one VoiceOver element). */}
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]}
          onPress={busy ? undefined : onCancel}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.bottom}
          // Taps above the sheet fall through to the backdrop.
          pointerEvents="box-none">
          <Animated.View
            // Under Reduce Motion the sheet just appears with the fade.
            entering={reduceMotion ? undefined : SlideInDown.duration(250)}
            style={styles.sheetWrap}>
            <Sheet
              modal
              // VoiceOver's escape gesture closes the sheet, like the backdrop
              // tap — but not mid-save/delete, same as every other way out.
              onAccessibilityEscape={busy ? undefined : onCancel}
              style={styles.sheet}>
              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={[
                  styles.content,
                  { paddingBottom: insets.bottom + Spacing.four },
                ]}>
                <View style={styles.header}>
                  <ThemedText type="heading" accessibilityRole="header">
                    {label}
                  </ThemedText>
                  <ThemedText type="caption">
                    Name it however the customer refers to it. Leave it blank to go back to the
                    room type.
                  </ThemedText>
                </View>

                <Field
                  label="Name"
                  value={name}
                  onChangeText={setName}
                  onSubmitEditing={() => !busy && onSubmit(name)}
                  placeholder="e.g. Mrs Patel — 14 Oak Ave"
                  autoCapitalize="words"
                  returnKeyType="done"
                  maxLength={120}
                  error={
                    failed ? "Couldn't save that. Check your connection and try again." : undefined
                  }
                />

                {/* Side by side normally; stacked (Save on top) at large text. */}
                {large ? (
                  <View style={styles.column}>
                    {save}
                    {cancel}
                  </View>
                ) : (
                  <View style={styles.row}>
                    {cancel}
                    {save}
                  </View>
                )}

                <Divider />

                <View>
                  <Key
                    onPress={onEdit}
                    disabled={busy}
                    accessibilityLabel="Edit full quote"
                    faceStyle={styles.actionRow}>
                    <Pencil size={20} strokeWidth={2} color={theme.ink} />
                    <ThemedText type="body" style={styles.actionText}>
                      Edit full quote
                    </ThemedText>
                  </Key>
                  <Divider inset={Spacing.four + Spacing.two} />
                  <Key
                    onPress={onDelete}
                    disabled={busy}
                    accessibilityLabel={deleting ? 'Deleting quote' : 'Delete quote'}
                    accessibilityState={{ busy: deleting }}
                    faceStyle={styles.actionRow}>
                    <Trash2 size={20} strokeWidth={2} color={theme.danger} />
                    <ThemedText type="body" themeColor="danger" style={styles.actionText}>
                      {deleting ? 'Deleting…' : 'Delete quote…'}
                    </ThemedText>
                  </Key>
                </View>
              </ScrollView>
            </Sheet>
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  bottom: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetWrap: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    // Leave a strip of backdrop visible even with the keyboard up.
    maxHeight: '90%',
  },
  sheet: {
    // Flush with the bottom edge: round only the top corners.
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderTopLeftRadius: Radius.lg,
    borderTopRightRadius: Radius.lg,
    padding: 0,
    // Let the scroll view inside shrink to the wrapper's max height.
    flexShrink: 1,
  },
  content: {
    padding: Spacing.four,
    gap: Spacing.four,
  },
  header: {
    gap: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  column: {
    gap: Spacing.two,
  },
  action: {
    flex: 1,
  },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  actionText: {
    flexShrink: 1,
  },
});
