/**
 * Load a request's photos (#4) as base64 images for the model.
 *
 * `photos` is a list of directus_files ids. The bytes are read through
 * Directus's own AssetsService (Directus 11 api/src/services/assets.ts,
 * getAsset(id, transformation) → { stream, file }), so this works with
 * whatever storage driver the box uses, local disk or S3, without knowing
 * where files live.
 *
 * It runs with `accountability: null` (as the system). That is safe because
 * guards.js has already checked, as the caller, that every id belongs to the
 * user who created the request; this module only reads what passed that
 * check.
 *
 * Phone photos are several MB each and Gemini caps an inline request at
 * 20 MB, so each photo is downscaled to JPEG by Directus's transformer on the
 * way out (also normalising orientation). Types Directus can't transform are
 * served as-is, which is why the type and size are still checked after.
 */

import { Buffer } from 'node:buffer';

import { EstimateError, USER_MESSAGES } from './errors.js';

const MAX_PHOTOS = 3;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

// 1600 px on the long side keeps materials and condition readable at a
// fraction of the bytes. Must stay under ASSETS_TRANSFORM_IMAGE_MAX_DIMENSION
// (default 6000).
const PHOTO_TRANSFORMATION = {
  transformationParams: {
    width: 1600,
    height: 1600,
    fit: 'inside',
    withoutEnlargement: true,
    format: 'jpg',
    quality: 80,
  },
};

/**
 * Resolves to [{ mimeType, data }] (data base64), [] when there are no
 * photos. Throws EstimateError if any photo can't be used: an estimate that
 * silently dropped a photo would claim to have seen something it didn't.
 */
export async function loadPhotos(fileIds, { services, getSchema, database }) {
  if (fileIds === null || fileIds === undefined) return [];
  if (!Array.isArray(fileIds) || fileIds.length > MAX_PHOTOS) {
    throw unusable('photos must be a list of at most ' + MAX_PHOTOS + ' file ids');
  }
  if (fileIds.length === 0) return [];

  const schema = await getSchema();
  const assets = new services.AssetsService({ schema, knex: database, accountability: null });

  const photos = [];
  for (const id of fileIds) {
    photos.push(await loadOne(assets, id));
  }
  return photos;
}

async function loadOne(assets, id) {
  let asset;
  try {
    asset = await assets.getAsset(String(id), PHOTO_TRANSFORMATION);
  } catch (error) {
    throw unusable('photo ' + id + ' could not be read: ' + error.message);
  }

  const mimeType = asset.file?.type;
  if (!ACCEPTED_TYPES.includes(mimeType)) {
    asset.stream.destroy?.();
    throw unusable('photo ' + id + ' has unsupported type ' + mimeType);
  }

  const bytes = await readCapped(asset.stream, MAX_PHOTO_BYTES, id);
  return { mimeType, data: bytes.toString('base64') };
}

// Read the stream into memory, stopping early once it passes the cap rather
// than buffering an arbitrarily large file first.
async function readCapped(stream, maxBytes, id) {
  const chunks = [];
  let total = 0;
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > maxBytes) {
      stream.destroy?.();
      throw unusable('photo ' + id + ' is larger than ' + maxBytes + ' bytes after resizing');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function unusable(detail) {
  return new EstimateError(detail, USER_MESSAGES.photos);
}
