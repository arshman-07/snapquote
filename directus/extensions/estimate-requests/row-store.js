/**
 * Reads and writes on `estimate_requests`, straight through knex.
 *
 * The worker runs outside any user request, as the system, so it bypasses
 * ItemsService and its permissions on purpose: App Users can't write `status`
 * or `result` at all, and that's the point. Everything here is keyed on the
 * row id the action hook handed us, never on user input.
 *
 * Two safety mechanisms live here:
 *
 * - **The claim** (claimRow) is one conditional UPDATE, so of two runs that
 *   race for the same row (the create action and the sweeper), exactly one
 *   wins. It's the contract in index.js.
 * - **The attempt number as a fencing token.** Every later write is
 *   conditioned on `attempts` still being the value this run claimed. If this
 *   run stalls past the stale window and the sweeper reclaims the row
 *   (attempts + 1), this run's late writes match zero rows instead of
 *   overwriting the newer run's work.
 */

const TABLE = 'estimate_requests';

// Only what the worker reads. `result` is the previous run's output, used to
// keep finished tiers on a retry.
const ROW_FIELDS = [
  'id',
  'status',
  'user_created',
  'job_type',
  'length',
  'width',
  'height',
  'unit',
  'brief',
  'zip',
  'photos',
  'result',
  'tokens_in',
  'tokens_out',
  'searches',
];

/**
 * Claim the row for one run: `pending`, under the attempt limit, and not
 * claimed by anyone in the last `staleAfterSeconds`. Sets attempts + 1 and
 * last_attempt_at = now.
 *
 * Resolves to the claimed attempt number (the fencing token for
 * createRowWriter), or null when this call didn't win the claim. The number
 * comes back from the UPDATE itself (RETURNING, which the devbox's Postgres
 * supports), so there is no window in which a second read could see someone
 * else's claim.
 */
export async function claimRow(database, id, { maxAttempts, staleAfterSeconds }) {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - staleAfterSeconds * 1000);

  const claimed = await database(TABLE)
    .where({ id, status: 'pending' })
    .where('attempts', '<', maxAttempts)
    .where((query) => query.whereNull('last_attempt_at').orWhere('last_attempt_at', '<', staleBefore))
    .update({ attempts: database.raw('attempts + 1'), last_attempt_at: now }, ['attempts']);

  return claimed.length > 0 ? claimed[0].attempts : null;
}

/**
 * Load the claimed row with its JSON columns parsed. Returns null when the row
 * has gone (deleted between the claim and now).
 */
export async function loadRow(database, id) {
  const row = await database(TABLE).where({ id }).first(ROW_FIELDS);
  if (!row) return null;

  return {
    ...row,
    // Postgres hands back json columns already parsed; other drivers return
    // the text. Accept both.
    photos: parseJson(row.photos),
    result: parseJson(row.result),
  };
}

/**
 * All writes for one claimed run, serialised.
 *
 * Why the queue: the three tiers finish in any order and each one writes the
 * whole `result` column (Directus stores it as one JSON value; there is no
 * partial JSON update). If two of those UPDATEs were in flight together, the
 * one carrying the older snapshot could land last and wipe out the tier the
 * other had just written. The worker keeps the authoritative `result` in
 * memory, and every write goes through this one promise chain, so the
 * database receives the snapshots strictly in the order they were taken and
 * the last write always holds every tier settled so far.
 *
 * Each write returns true while this run still holds the row, false once it
 * has been superseded (see the fencing token above).
 */
export function createRowWriter(database, id, attempt) {
  let tail = Promise.resolve();

  function enqueue(fields) {
    const write = tail.then(() =>
      database(TABLE).where({ id, status: 'pending', attempts: attempt }).update(fields),
    );
    // Keep the chain alive after a failed write; the caller still sees the
    // rejection through `write`.
    tail = write.catch(() => {});
    return write.then((updated) => updated > 0);
  }

  return {
    // Progress write. Also refreshes last_attempt_at, so a run that is
    // making progress keeps looking fresh to the sweeper.
    saveResult(result) {
      return enqueue({ result: JSON.stringify(result), last_attempt_at: new Date() });
    },

    // Heartbeat: refresh the claim alone, between progress writes.
    touch() {
      return enqueue({ last_attempt_at: new Date() });
    },

    // Final write: status, the final result and the cost log.
    finish({ status, error, result, model, usage }) {
      return enqueue({
        status,
        error,
        result: JSON.stringify(result),
        model,
        tokens_in: usage.tokensIn,
        tokens_out: usage.tokensOut,
        searches: usage.searches,
      });
    },

    // Whole-request failure. `result` is left as it was.
    fail(message) {
      return enqueue({ status: 'failed', error: message });
    },
  };
}

function parseJson(value) {
  if (typeof value !== 'string') return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
