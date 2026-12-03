import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { Camera } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { Key, SecondaryButton, TextButton } from '@/components/button';
import { Badge, type BadgeTone } from '@/components/led';
import { QuoteStepScreen } from '@/components/quote-step-screen';
import { StepFooter } from '@/components/step-footer';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { MAX_PHOTOS, useQuoteDraft, type DraftPhoto } from '@/context/quote-draft';
import { useTheme } from '@/hooks/use-theme';
import { announce } from '@/lib/a11y';
import { deletePhoto, uploadPhoto } from '@/lib/photo-upload';

// Status legend per upload state. Words carry the meaning; the tone only
// reinforces it (failed is the one state worth flagging in red).
const STATUS_BADGE: Record<DraftPhoto['status'], { label: string; tone: BadgeTone }> = {
  uploading: { label: 'Uploading…', tone: 'neutral' },
  uploaded: { label: 'Uploaded', tone: 'neutral' },
  failed: { label: 'Upload failed', tone: 'danger' },
};

// Upload bookkeeping, kept at module scope rather than in a ref so it survives
// the screen unmounting (going back to Dimensions mid-upload and returning).
// `uploading`: keys with an upload in flight, so a double-tapped Retry can't
// start a second one. `removedWhileUploading`: photos removed before their
// upload landed; that upload's file is deleted instead of kept as an orphan.
const uploading = new Set<string>();
const removedWhileUploading = new Set<string>();

// Step 2 — Photos. Optional. Up to 3 photos from the camera or library; each
// is shown straight away and uploaded in the background (shrunk to ≤ 1600 px
// first), so Continue is never blocked. The AI estimate reads them later.
export default function PhotoScreen() {
  const router = useRouter();
  const { draft, updateDraft } = useQuoteDraft();
  const theme = useTheme();
  // Set when the camera permission was refused, to explain and link to Settings.
  const [cameraBlocked, setCameraBlocked] = useState(false);
  // A picker that failed to open (rare: no camera, simulator, OS error).
  const [pickError, setPickError] = useState<string | null>(null);

  const remaining = MAX_PHOTOS - draft.photos.length;

  // Patch one photo by key against the latest draft, since uploads finish
  // whenever they finish, possibly after other photos were added or removed.
  function patchPhoto(key: string, patch: Partial<DraftPhoto>) {
    updateDraft((d) => ({
      photos: d.photos.map((p) => (p.key === key ? { ...p, ...patch } : p)),
    }));
  }

  function startUpload(photo: DraftPhoto) {
    if (uploading.has(photo.key)) return;
    uploading.add(photo.key);
    uploadPhoto(photo.localUri)
      .then(
        (fileId) => {
          if (removedWhileUploading.has(photo.key)) {
            void deletePhoto(fileId);
            return;
          }
          patchPhoto(photo.key, { fileId, status: 'uploaded' });
        },
        (error: unknown) => {
          // A photo the user already removed needs no failure message.
          if (removedWhileUploading.has(photo.key)) return;
          console.warn('Photo upload failed', error);
          patchPhoto(photo.key, { status: 'failed' });
          announce('A photo failed to upload. You can retry it.');
        },
      )
      .finally(() => {
        uploading.delete(photo.key);
        removedWhileUploading.delete(photo.key);
      });
  }

  // Add newly picked photos (never past the limit) and start their uploads.
  function addPhotos(assets: ImagePicker.ImagePickerAsset[]) {
    const added: DraftPhoto[] = assets.slice(0, remaining).map((asset, i) => ({
      key: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`,
      localUri: asset.uri,
      fileId: null,
      status: 'uploading',
    }));
    if (added.length === 0) return;
    updateDraft((d) => ({ photos: [...d.photos, ...added].slice(0, MAX_PHOTOS) }));
    added.forEach(startUpload);
  }

  async function takePhoto() {
    setPickError(null);
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setCameraBlocked(true);
      announce('Camera access is off for SnapQuote.');
      return;
    }
    setCameraBlocked(false);
    try {
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: 'images' });
      if (!result.canceled) addPhotos(result.assets);
    } catch (error) {
      console.warn('Camera failed to open', error);
      setPickError("Couldn't open the camera.");
    }
  }

  // The system photo picker needs no permission: it runs outside the app and
  // only hands back what the user picks.
  async function chooseFromLibrary() {
    setPickError(null);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: 'images',
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        orderedSelection: true,
      });
      if (!result.canceled) addPhotos(result.assets);
    } catch (error) {
      console.warn('Photo library failed to open', error);
      setPickError("Couldn't open your photo library.");
    }
  }

  function removePhoto(photo: DraftPhoto) {
    if (uploading.has(photo.key)) {
      removedWhileUploading.add(photo.key);
    } else if (photo.fileId) {
      void deletePhoto(photo.fileId);
    }
    updateDraft((d) => ({ photos: d.photos.filter((p) => p.key !== photo.key) }));
    announce('Photo removed.');
  }

  function retryPhoto(photo: DraftPhoto) {
    if (uploading.has(photo.key)) return;
    patchPhoto(photo.key, { status: 'uploading' });
    startUpload(photo);
  }

  return (
    <QuoteStepScreen
      step={2}
      overline={draft.jobType ?? undefined}
      title="Add photos"
      description="A few photos of the space help the estimate pick the right materials."
      footer={<StepFooter primaryLabel="Continue" onPrimary={() => router.push('/materials')} />}>
      <View style={styles.section}>
        {draft.photos.length === 0 ? (
          // Empty state — the whole dashed area opens the library, the most
          // common way in; the camera has its own button below.
          <Key
            onPress={chooseFromLibrary}
            accessibilityLabel="Choose photos of the space"
            faceStyle={[
              styles.placeholder,
              { backgroundColor: theme.surface, borderColor: theme.inputBorder },
            ]}>
            <Camera size={32} strokeWidth={1.5} color={theme.muted} />
            <ThemedText type="bodyBold" style={styles.centreText}>
              No photos yet
            </ThemedText>
            <ThemedText type="caption" themeColor="muted" style={styles.centreText}>
              Tap to choose up to {MAX_PHOTOS}
            </ThemedText>
          </Key>
        ) : (
          // One row per photo: thumbnail, its upload status, and its actions.
          // Actions sit under the status (not beside it) so Larger Text wraps
          // them instead of squeezing.
          <View
            style={[
              styles.list,
              { backgroundColor: theme.surface, borderColor: theme.inputBorder },
            ]}>
            {draft.photos.map((photo, i) => (
              <View
                key={photo.key}
                style={[
                  styles.row,
                  i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline },
                ]}>
                <Image
                  source={{ uri: photo.localUri }}
                  style={styles.thumb}
                  contentFit="cover"
                  accessible={false}
                />
                <View style={styles.rowInfo}>
                  <ThemedText type="bodyBold">Photo {i + 1}</ThemedText>
                  <Badge {...STATUS_BADGE[photo.status]} />
                  <View style={styles.rowActions}>
                    {photo.status === 'failed' && (
                      <TextButton
                        label="Retry"
                        accessibilityLabel={`Retry uploading photo ${i + 1}`}
                        onPress={() => retryPhoto(photo)}
                      />
                    )}
                    <TextButton
                      label="Remove"
                      tone="danger"
                      accessibilityLabel={`Remove photo ${i + 1}`}
                      onPress={() => removePhoto(photo)}
                    />
                  </View>
                </View>
              </View>
            ))}
          </View>
        )}

        {cameraBlocked && (
          // Denied camera access can only be turned back on in Settings.
          <View style={styles.notice}>
            <ThemedText type="caption" themeColor="danger">
              Camera access is off for SnapQuote. Turn it on in Settings to take photos, or
              choose from your library instead.
            </ThemedText>
            <TextButton label="Open Settings" onPress={() => void Linking.openSettings()} />
          </View>
        )}
        {pickError && (
          <ThemedText type="caption" themeColor="danger">
            {pickError}
          </ThemedText>
        )}

        {remaining > 0 ? (
          <View style={styles.actions}>
            <SecondaryButton label="Take photo" onPress={takePhoto} />
            <SecondaryButton label="Choose from library" onPress={chooseFromLibrary} />
          </View>
        ) : (
          <ThemedText type="caption" themeColor="muted" style={styles.centreText}>
            That&apos;s the maximum of {MAX_PHOTOS} photos. Remove one to add another.
          </ThemedText>
        )}
        <ThemedText type="caption" themeColor="muted" style={styles.centreText}>
          Optional — you can skip this step.
        </ThemedText>
      </View>
    </QuoteStepScreen>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.three,
  },
  // Empty state: a calm, dashed well that reads as "add something here".
  placeholder: {
    minHeight: 200,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    padding: Spacing.four,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  // Filled state: the photos as a grouped list in the same bordered well.
  list: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.three,
    padding: Spacing.three,
  },
  thumb: {
    width: 72,
    height: 72,
    borderRadius: Radius.md,
  },
  rowInfo: {
    flex: 1,
    gap: Spacing.one,
  },
  rowActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  notice: {
    gap: Spacing.one,
  },
  actions: {
    gap: Spacing.two,
  },
  centreText: {
    textAlign: 'center',
  },
});
