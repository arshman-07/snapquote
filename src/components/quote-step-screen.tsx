import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Keyboard, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Key } from '@/components/button';
import { KeyboardRevealContext } from '@/components/keyboard-reveal';
import { StepProgress } from '@/components/step-progress';
import { ThemedText } from '@/components/themed-text';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { isDraftDirty, useQuoteDraft } from '@/context/quote-draft';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { useTheme } from '@/hooks/use-theme';

type QuoteStepScreenProps = {
  // 1-based position in the flow; drives the progress indicator.
  step: number;
  // Small line above the title (e.g. the room being quoted).
  overline?: string;
  title: string;
  description: string;
  children: ReactNode;
  // The action row (usually a <StepFooter />), below the content.
  footer: ReactNode;
};

// Common body for every quote step: scroll container, the step progress bar,
// and a consistent title block. Each step supplies its own content and footer.
// The navigation bar (title, Back, Cancel) is the native stack header, set up
// in `app/(quote)/_layout.tsx`.
//
// Keyboard handling: when any field inside gains focus it asks (through
// `KeyboardRevealContext`) to be scrolled up to just below the top of the
// screen, well clear of the keyboard. While the keyboard is open the content
// gets that much extra bottom padding, so even the last fields have room to
// scroll that far.

// How far below the top of the scroll view a revealed field's input lands —
// enough to keep its label (above the input) and a little context visible.
// Smaller than before now that the scroll view starts under the nav bar.
const REVEAL_OFFSET = Spacing.five + Spacing.four;
export function QuoteStepScreen({
  step,
  overline,
  title,
  description,
  children,
  footer,
}: QuoteStepScreenProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();

  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  // The last field that asked to be revealed, so it can be re-revealed once the
  // keyboard has opened and the extra padding exists to scroll into.
  const revealedRef = useRef<View | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const reveal = useCallback(
    (node: View | null) => {
      revealedRef.current = node;
      const content = contentRef.current;
      if (!node || !content) return;
      // Position relative to the content column; the column itself starts at
      // the top padding, so aligning to `y` minus the offset puts the well
      // REVEAL_OFFSET (plus that padding) below the top edge. Jumps instead of
      // scrolling under Reduce Motion.
      node.measureLayout(content, (_x, y) => {
        scrollRef.current?.scrollTo({ y: Math.max(0, y - REVEAL_OFFSET), animated: !reduceMotion });
      });
    },
    [reduceMotion],
  );

  useEffect(() => {
    // iOS announces the keyboard before it moves (`will`), Android only after.
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates.height);
    });
    const hide = Keyboard.addListener(hideEvent, () => {
      revealedRef.current = null;
      setKeyboardHeight(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // Once the keyboard padding has rendered, scroll the focused field again —
  // the first attempt (on focus) can be cut short when the content isn't yet
  // tall enough to scroll that far.
  useEffect(() => {
    if (keyboardHeight > 0) reveal(revealedRef.current);
  }, [keyboardHeight, reveal]);

  return (
    <KeyboardRevealContext value={reveal}>
      <ScrollView
        ref={scrollRef}
        style={[styles.scroll, { backgroundColor: theme.background }]}
        contentContainerStyle={[
          styles.content,
          {
            // The nav bar already clears the status bar, so only breathing room
            // on top; the bottom clears the home indicator (and the keyboard).
            paddingTop: Spacing.three,
            paddingBottom: insets.bottom + Spacing.five + keyboardHeight,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        // Dragging the page down pulls the keyboard away with it.
        keyboardDismissMode="interactive">
        <View ref={contentRef} style={styles.container}>
          <StepProgress current={step} />

          <View style={styles.header}>
            {overline ? (
              <ThemedText type="label" themeColor="body">
                {overline}
              </ThemedText>
            ) : null}
            <ThemedText type="title" accessibilityRole="header">
              {title}
            </ThemedText>
            <ThemedText themeColor="body">{description}</ThemedText>
          </View>

          {children}

          {footer}
        </View>
      </ScrollView>
    </KeyboardRevealContext>
  );
}

// Leaving the flow early, used by the header's Cancel button.
//
// Leave the same way "Done" does — clear the draft, then unwind the whole
// modal stack back to Home. Anything short of dismissTo would leave the
// wizard's earlier steps on the stack.
//
// Confirm only when there's something to lose. An untouched draft closes
// straight away — a dialog there is pure friction — but any entered value
// gets a destructive confirm, since nothing in this flow is persisted until
// Done and closing would silently bin it.
export function useCloseQuote() {
  const router = useRouter();
  const { draft, reset } = useQuoteDraft();

  function leave() {
    reset();
    router.dismissTo('/');
  }

  return function close() {
    if (!isDraftDirty(draft)) {
      leave();
      return;
    }
    Alert.alert('Discard this quote?', "You haven't saved it yet, so your progress will be lost.", [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: leave },
    ]);
  };
}

// The "Cancel" item in the wizard's navigation bar. Plain ink text, like a
// system bar button, with a full 44pt target.
export function QuoteCancelButton() {
  const close = useCloseQuote();

  return (
    <Key
      onPress={close}
      accessibilityLabel="Cancel"
      accessibilityHint="Closes the quote without saving"
      faceStyle={styles.cancel}>
      <ThemedText type="body">Cancel</ThemedText>
    </Key>
  );
}

// A one-line note under a fetched list that fell back to defaults, with an
// optional Retry. Used by the room types (Dimensions) and labour rates.
export function FallbackNote({
  message,
  onRetry,
  retrying,
}: {
  message: string;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  return (
    <View style={styles.note}>
      <ThemedText type="caption" themeColor="muted" style={styles.noteText}>
        {message}
      </ThemedText>
      {onRetry ? (
        <Button variant="plain" label="Retry" onPress={onRetry} loading={retrying} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  content: {
    flexDirection: 'row',
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
  },
  container: {
    width: '100%',
    maxWidth: MaxContentWidth,
    gap: Spacing.four,
  },
  header: {
    gap: Spacing.one,
  },
  cancel: {
    paddingHorizontal: Spacing.one,
  },
  note: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: Spacing.two,
  },
  noteText: {
    flexShrink: 1,
  },
});
