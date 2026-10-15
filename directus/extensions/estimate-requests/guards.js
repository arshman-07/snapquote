/**
 * SnapQuote — estimate request guards (part of the estimate-requests extension)
 *
 * Every `estimate_requests` row the app creates is a job the worker runs
 * against a paid (or quota-limited) AI model, with the row's fields pasted into
 * the prompt. So unlike a quote, a bad row here isn't just bad data — it costs
 * money, can steer the model, and could hand it a file the caller doesn't own.
 * Directus field permissions already limit *which* fields a user may send
 * (status/result/cost log are refused outright); this filter decides *what
 * values* are allowed in them, before the row exists and the worker picks it up.
 *
 * Checks run in order of cost, and stop at the first stage that fails:
 *
 *   1. Shape: required fields, types, unit-aware dimension bounds, brief/zip
 *      limits, the photo list's form. Synchronous, no database. All problems
 *      are collected and reported together as one 400, like the
 *      quote-payload-validator.
 *   2. References: job_type must be a real room type (400), and every photo
 *      must be a file the caller uploaded (403) that is a small enough image
 *      (400). Reads through the request's own knex transaction.
 *   3. Daily cap (OQ #11): too many requests in a rolling 24 h → 429. Off when
 *      the cap is 0, which is the dev default (see config.js).
 *
 * Same rule as the validator: never reject what the app legitimately sends.
 * The probe-permissions.sh Group H payload is the reference request and is the
 * first accept case in scripts/test-estimate-guards.mjs.
 */

// ── Mirrors of the client contract ──────────────────────────────────────────

const UNITS = ['ft', 'm'];

// Copied from BOUNDS in src/lib/quote-schema.ts (and identical to the copy in
// quote-payload-validator). Keep all three in step: extensions are deployed as
// separate folders and can't import from each other or from the app.
const BOUNDS = {
  ft: { plan: { min: 0.1, max: 1000 }, height: { min: 1, max: 30 } },
  m: { plan: { min: 0.03, max: 300 }, height: { min: 0.3, max: 10 } },
};

// Whole-room estimates price the walls too, so the model needs the ceiling
// height to work out wall area. Only floor-only jobs can do without it
// (decided by the maintainer). Names must match room_types exactly.
const JOBS_WITHOUT_WALLS = ['Flooring'];

// The brief goes into the prompt verbatim. Generous for a homeowner's
// description, but stops anyone pasting megabytes of text into a model call.
const MAX_BRIEF = 5000;

// US launch: a 5-digit ZIP, optionally ZIP+4. Used as a pricing search hint
// (OQ #6), so anything else is noise at best.
const ZIP_PATTERN = /^\d{5}(-\d{4})?$/;

// OQ #4: up to 3 photos of the room from different angles.
const MAX_PHOTOS = 3;

// Each photo is sent to the model as an image, so it must be one, and small
// enough not to blow the provider's request size limit.
const MAX_PHOTO_MB = 10;
const MAX_PHOTO_BYTES = MAX_PHOTO_MB * 1024 * 1024;

// directus_files ids are UUIDs. Checked up front so a malformed id is a clear
// 400 instead of a Postgres "invalid input syntax for type uuid" 500.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DAY_MS = 24 * 60 * 60 * 1000;

// ── Registration ────────────────────────────────────────────────────────────

export function registerGuards({ filter }, _context, config) {
  // The filter's own `database` is the caller's transaction, so it's used in
  // preference to the extension-wide knex in `_context`.
  filter('estimate_requests.items.create', (payload, _meta, { accountability, database }) =>
    guardCreate(payload, accountability, database, config),
  );
}

async function guardCreate(payload, accountability, database, config) {
  // No accountability = an internal call (the worker, a flow, a migration),
  // not user input. Same convention as the other two extensions.
  if (!accountability) return payload;

  // Unauthenticated. Public has no Create permission on estimate_requests
  // either; refused here too rather than depending on that staying true.
  if (!accountability.user) throw forbidden();

  // createItems() batches arrive one at a time, but normalise in case a
  // future code path hands over the whole array.
  const items = Array.isArray(payload) ? payload : [payload];

  // Stage 1: shape. Nothing below is worth a query if this fails.
  const errors = [];
  for (const item of items) validateShape(item, errors);
  if (errors.length > 0) throw failedValidation(errors);

  // Stage 2: references. A foreign or missing photo throws a 403 straight
  // away; everything else is collected into one 400.
  for (const item of items) {
    await checkJobTypeExists(item.job_type, database, errors);
    await checkPhotos(item.photos, accountability.user, database, errors);
  }
  if (errors.length > 0) throw failedValidation(errors);

  // Stage 3: the cap, last, so a request that would be refused anyway is
  // reported for what's actually wrong with it rather than as rate limited.
  await enforceDailyCap(accountability.user, items.length, database, config.dailyCap);

  return payload;
}

// ── Stage 1: shape ──────────────────────────────────────────────────────────

function validateShape(item, errors) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    errors.push('Each estimate request must be an object.');
    return;
  }

  for (const field of ['job_type', 'length', 'width', 'unit']) {
    if (isMissing(item, field)) errors.push('"' + field + '" is required.');
  }

  if (!skip(item, 'job_type') && typeof item.job_type !== 'string') {
    errors.push('"job_type" must be text.');
  }

  if (!skip(item, 'unit') && !UNITS.includes(item.unit)) {
    errors.push('"unit" must be one of: ' + UNITS.join(', ') + '.');
  }

  checkDimensions(item, errors);
  checkBrief(item, errors);
  checkZip(item, errors);
  checkPhotoList(item, errors);
}

function checkDimensions(item, errors) {
  // Without a valid unit there is no sound bound to check against (see the
  // dimension-bounds comment in quote-payload-validator), and the unit
  // problem is already reported. The type check still runs either way.
  const bounds = UNITS.includes(item.unit) ? BOUNDS[item.unit] : null;

  checkDimension(item, 'length', bounds?.plan, errors);
  checkDimension(item, 'width', bounds?.plan, errors);

  if (isMissing(item, 'height')) {
    if (!JOBS_WITHOUT_WALLS.includes(item.job_type)) {
      errors.push('"height" is required for this job type.');
    }
    return;
  }
  checkDimension(item, 'height', bounds?.height, errors);
}

function checkDimension(item, field, bounds, errors) {
  if (skip(item, field)) return; // a missing required one is already reported
  const value = item[field];

  // Strings are rejected rather than coerced, as in the validator: the app
  // sends real numbers, and accepting "12" would let "" through as 0.
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    errors.push('"' + field + '" must be a number.');
    return;
  }
  if (bounds && (value < bounds.min || value > bounds.max)) {
    errors.push(
      '"' + field + '" must be between ' + bounds.min + ' and ' + bounds.max + ' ' + item.unit + '.',
    );
  }
}

function checkBrief(item, errors) {
  if (skip(item, 'brief')) return;
  if (typeof item.brief !== 'string') {
    errors.push('"brief" must be text.');
  } else if (item.brief.length > MAX_BRIEF) {
    errors.push('"brief" must be ' + MAX_BRIEF + ' characters or fewer.');
  }
}

function checkZip(item, errors) {
  // An empty string is what the app sends when the ZIP field is left blank.
  if (skip(item, 'zip') || item.zip === '') return;
  if (typeof item.zip !== 'string' || !ZIP_PATTERN.test(item.zip)) {
    errors.push('"zip" must be a 5-digit US ZIP code.');
  }
}

function checkPhotoList(item, errors) {
  if (skip(item, 'photos')) return;
  const photos = item.photos;

  // `photos` is a JSON column, so anything at all would be stored. Only a real
  // array of id strings is acceptable; a JSON-encoded string is not.
  if (!Array.isArray(photos) || !photos.every(isUuid)) {
    errors.push('"photos" must be a list of uploaded file ids.');
    return;
  }
  if (photos.length > MAX_PHOTOS) {
    errors.push('"photos" can hold at most ' + MAX_PHOTOS + ' photos.');
  }
  // Postgres compares UUIDs case-insensitively, so duplicates are too.
  const distinct = new Set(photos.map((id) => id.toLowerCase()));
  if (distinct.size !== photos.length) {
    errors.push('"photos" must not list the same photo twice.');
  }
}

// ── Stage 2: references ─────────────────────────────────────────────────────

/**
 * job_type is pasted into the AI prompt, so it must be one of the curated
 * room types rather than free text: anything else is either a typo the model
 * would guess around, or an attempt to smuggle instructions into the prompt.
 * Exact match, because the app sends the room type's `name` verbatim.
 */
async function checkJobTypeExists(jobType, database, errors) {
  const roomType = await database('room_types').select('id').where('name', jobType).first();
  if (!roomType) errors.push('"job_type" must be one of the available job types.');
}

/**
 * Each photo must be a file the caller uploaded. Without this a user could
 * name any file id they'd seen and have the worker send someone else's photo
 * to the model (and its description back to them in the result).
 *
 * Read with knex directly rather than as the caller: App Users' directus_files
 * read permission is a separate concern, and `uploaded_by` is the ownership
 * fact that matters here whatever that permission says.
 */
async function checkPhotos(photos, userId, database, errors) {
  if (!Array.isArray(photos) || photos.length === 0) return;

  const files = await database('directus_files')
    .select('id', 'uploaded_by', 'type', 'filesize')
    .whereIn('id', photos);

  // One 403 for "doesn't exist" and "isn't yours" alike, without saying which
  // photo: telling them apart would let a caller probe for other users' ids.
  const allOwned = files.length === photos.length && files.every((file) => file.uploaded_by === userId);
  if (!allOwned) throw forbidden();

  if (!files.every(isImage)) {
    errors.push('Every photo must be an image.');
  }
  if (!files.every(isSmallEnough)) {
    errors.push('Every photo must be ' + MAX_PHOTO_MB + ' MB or smaller.');
  }
}

function isImage(file) {
  return typeof file.type === 'string' && file.type.startsWith('image/');
}

// filesize is a bigint column and node-postgres returns int8 as a string, so
// it's converted before comparing. A missing size fails closed.
function isSmallEnough(file) {
  const bytes = Number(file.filesize);
  return file.filesize !== null && Number.isFinite(bytes) && bytes <= MAX_PHOTO_BYTES;
}

// ── Stage 3: daily cap ──────────────────────────────────────────────────────

/**
 * OQ #11: at most `dailyCap` requests per user in any rolling 24 hours.
 * `newRequests` is how many rows this call would add (1 in practice).
 *
 * Not race-proof: two requests landing in the same instant can both see the
 * count under the cap. That overshoots by a request or two at most, which is
 * fine for a cost guard; it isn't a billing boundary.
 */
async function enforceDailyCap(userId, newRequests, database, dailyCap) {
  if (dailyCap <= 0) return; // 0 = switched off (the dev default)

  const since = new Date(Date.now() - DAY_MS);
  const row = await database('estimate_requests')
    .where('user_created', userId)
    .where('date_created', '>=', since)
    .count({ count: '*' })
    .first();

  // Postgres returns count(*) as a string.
  const recent = Number(row?.count ?? 0);
  if (recent + newRequests > dailyCap) throw requestsExceeded(dailyCap);
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function has(item, field) {
  return Object.prototype.hasOwnProperty.call(item, field);
}

// Absent or explicitly null: the field wasn't given a value.
function skip(item, field) {
  return !has(item, field) || item[field] === null || item[field] === undefined;
}

// Stricter than skip() for required fields: a blank string doesn't count as a
// value (`job_type: "  "` is as good as no job type).
function isMissing(item, field) {
  if (skip(item, field)) return true;
  const value = item[field];
  return typeof value === 'string' && value.trim().length === 0;
}

function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

// ── Errors ──────────────────────────────────────────────────────────────────
//
// Directus recognises its own errors by duck-typing (`name === 'DirectusError'`
// — see isDirectusError in @directus/errors), so these produce proper HTTP
// statuses without importing that package. Same trick, and the same fail-closed
// caveat (an unrecognised shape surfaces as a 500, still blocked), as the
// quote-payload-validator and quote-item-owner-guard.

function directusError(message, code, status) {
  const error = new Error(message);
  error.name = 'DirectusError';
  error.code = code;
  error.status = status;
  error.extensions = {};
  return error;
}

function failedValidation(messages) {
  return directusError(messages.join(' '), 'FAILED_VALIDATION', 400);
}

function forbidden() {
  return directusError("You don't have permission to access this.", 'FORBIDDEN', 403);
}

// REQUESTS_EXCEEDED is the code Directus's own rate limiter uses for a 429.
function requestsExceeded(dailyCap) {
  return directusError(
    "You've reached the limit of " + dailyCap + ' estimates in 24 hours. Please try again later.',
    'REQUESTS_EXCEEDED',
    429,
  );
}
