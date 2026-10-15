import { useRouter } from 'expo-router';
import { Camera, ImageIcon } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { Key, SecondaryButton, TextButton } from '@/components/button';
import { Badge } from '@/components/led';
import { QuoteStepScreen } from '@/components/quote-step-screen';
import { StepFooter } from '@/components/step-footer';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useQuoteDraft } from '@/context/quote-draft';
import { useTheme } from '@/hooks/use-theme';

// Step 2 — Photo capture. Optional. There's no real camera/library access yet
// (that arrives with expo-image-picker), so "Take photo" and "Choose from
// library" just record on the draft that a photo was added. The layout
// telegraphs the eventual capture UX: a placeholder area that will later show
// the real image, with the two capture entry points underneath.
export default function PhotoScreen() {
  const router = useRouter();
  const { draft, updateDraft } = useQuoteDraft();
  const theme = useTheme();

  return (
    <QuoteStepScreen
      step={2}
      overline={draft.jobType ?? undefined}
      title="Add a photo"
      description="A quick photo of the space helps us sanity-check the estimate."
      footer={<StepFooter primaryLabel="Continue" onPrimary={() => router.push('/materials')} />}>
      {draft.photoAdded ? (
        // Added state — no real image yet, so the area states it in words (a
        // neutral badge, never colour alone), plus a way to remove it.
        <View style={styles.section}>
          <View
            style={[
              styles.placeholder,
              styles.added,
              { backgroundColor: theme.surface, borderColor: theme.inputBorder },
            ]}>
            <ImageIcon size={32} strokeWidth={1.5} color={theme.muted} />
            {/* Wrapped so the badge centres (it aligns itself to the start). */}
            <View>
              <Badge label="Photo added" />
            </View>
            <ThemedText type="caption" themeColor="muted" style={styles.centreText}>
              Placeholder — no image captured yet
            </ThemedText>
          </View>
          <TextButton label="Remove photo" onPress={() => updateDraft({ photoAdded: false })} />
        </View>
      ) : (
        // Empty state — the whole placeholder area is tappable, plus the two
        // explicit capture entry points below it, stacked full width.
        <View style={styles.section}>
          <Key
            onPress={() => updateDraft({ photoAdded: true })}
            accessibilityLabel="Add a photo of the space"
            faceStyle={[
              styles.placeholder,
              styles.empty,
              { backgroundColor: theme.surface, borderColor: theme.inputBorder },
            ]}>
            <Camera size={32} strokeWidth={1.5} color={theme.muted} />
            <ThemedText type="bodyBold" style={styles.centreText}>
              No photo yet
            </ThemedText>
            <ThemedText type="caption" themeColor="muted" style={styles.centreText}>
              Tap to add one
            </ThemedText>
          </Key>
          <View style={styles.actions}>
            <SecondaryButton label="Take photo" onPress={() => updateDraft({ photoAdded: true })} />
            <SecondaryButton
              label="Choose from library"
              onPress={() => updateDraft({ photoAdded: true })}
            />
          </View>
          <ThemedText type="caption" themeColor="muted" style={styles.centreText}>
            Optional — you can skip this and add one later.
          </ThemedText>
        </View>
      )}
    </QuoteStepScreen>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.three,
  },
  // The photo area: a calm, bordered well that will hold the real image.
  placeholder: {
    minHeight: 200,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    padding: Spacing.four,
    borderRadius: Radius.lg,
    borderWidth: 1,
  },
  // Dashed while empty — reads as "drop something here".
  empty: {
    borderStyle: 'dashed',
  },
  added: {
    borderStyle: 'solid',
  },
  actions: {
    gap: Spacing.two,
  },
  centreText: {
    textAlign: 'center',
  },
});
