import { deleteFile, uploadFiles } from '@directus/sdk';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';

import { directus } from '@/lib/directus';

// Long side of an uploaded photo, in px. Matches what the server sends the AI
// (estimate-requests/photos.js), so nothing detail-wise is lost by shrinking
// on the phone first, and the upload drops from several MB to a few hundred KB.
const MAX_SIDE = 1600;
const JPEG_QUALITY = 0.8;

/**
 * Shrink a picked photo to ≤ 1600 px JPEG and upload it to Directus as the
 * signed-in user. Resolves to the new file's id.
 *
 * Re-encoding to JPEG also turns iPhone HEIC photos into something every
 * consumer can read. Directus sets `uploaded_by` from the token, which is what
 * the estimate guard checks when a request names this photo.
 */
export async function uploadPhoto(localUri: string): Promise<string> {
  // maxWidth/maxHeight downsample while decoding, keeping the aspect ratio,
  // so a 12 MP photo is never fully loaded into memory. The native image
  // handles are released even if a step fails.
  const context = ImageManipulator.manipulate(localUri, { maxWidth: MAX_SIDE, maxHeight: MAX_SIDE });
  let resizedUri: string;
  try {
    const image = await context.renderAsync();
    try {
      const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: JPEG_QUALITY });
      resizedUri = saved.uri;
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }

  const form = new FormData();
  if (Platform.OS === 'web') {
    // Browsers need a real Blob; the manipulator hands back a blob/data URI.
    const blob = await (await fetch(resizedUri)).blob();
    form.append('file', blob, `quote-photo-${Date.now()}.jpg`);
  } else {
    // SDK 58's global fetch (expo/fetch) rejects React Native's old
    // { uri, name, type } parts. An expo-file-system File is a Blob that
    // carries its own name and MIME type (image/jpeg, from the .jpg the
    // manipulator saved), which the estimate guard requires to be image/*.
    form.append('file', new File(resizedUri));
  }

  const file = await directus.request(uploadFiles(form, { fields: ['id'] }));
  // Without Read permission on directus_files the response can come back
  // empty; fail loudly rather than mark the photo uploaded with no id.
  if (!file?.id) throw new Error('Upload returned no file id');
  return file.id;
}

/**
 * Delete an uploaded photo the user removed. Best effort: if it fails, the
 * file is orphaned, which is harmless (only its owner can read it) and gets
 * swept up with abandoned-draft photos later.
 */
export async function deletePhoto(fileId: string): Promise<void> {
  try {
    await directus.request(deleteFile(fileId));
  } catch (error) {
    console.warn('Could not delete photo', fileId, error);
  }
}
