/**
 * The estimate worker: turns a pending `estimate_requests` row into a result
 * (docs/BACKEND.md "Estimation architecture", step 3; response contract v1 in
 * docs/tasks/ai-material-estimation.md).
 *
 * One run, in order:
 *
 *   1. Claim the row (row-store.js). Losing the claim means another run has
 *      it, so return quietly. Winning it starts a heartbeat (heartbeat.js)
 *      that keeps the claim fresh until the run ends.
 *   2. Load the inputs, compute the geometry, pick the provider and load the
 *      photos. Any failure here fails the whole request.
 *   3. Write the starting result (every unfinished tier `pending`), then run
 *      the unfinished tiers in parallel. Each tier's slot is written the
 *      moment it settles, so the app can show budget before premium (#9).
 *   4. Set status `done` (or `failed` if no tier succeeded) with the cost log.
 *
 * runEstimate() never throws. It is called from the create action (fire and
 * forget) and from sweeper.js, and neither has anything useful to do with an
 * exception: every failure is logged here and written to the row in
 * user-safe words (errors.js).
 */

import { describeError, USER_MESSAGES, userMessageFor } from './errors.js';
import { computeGeometry } from './geometry.js';
import { startHeartbeat } from './heartbeat.js';
import { loadPhotos } from './photos.js';
import { selectProvider } from './providers/index.js';
import { buildLabour, buildPackage, cleanPhotoNotes, startResult, TIERS } from './result.js';
import { claimRow, createRowWriter, loadRow } from './row-store.js';

const LOG_PREFIX = '[estimate-requests]';

// Labour (#3b) is asked for in exactly one tier's call, standard: it is the
// tier a homeowner is most likely to pick, and the labour for a job barely
// depends on the materials tier. One call means one labour figure, not three
// that disagree. If the standard tier fails, labour stays null rather than
// being borrowed from another tier's call.
const LABOUR_TIER = 'standard';

// How often a running estimate refreshes its claim. Tied to
// ESTIMATE_STALE_SECONDS (default 120): the sweeper reclaims a row only after
// that long without a refresh, so a 30 s beat survives three missed beats
// before a healthy run could be mistaken for a stuck one. Keep it well under
// a quarter of the stale window if that setting is ever lowered.
const HEARTBEAT_MS = 30000;

export function registerWorker({ action }, context, config) {
  action('estimate_requests.items.create', ({ key }) => {
    // Not awaited: the HTTP response to the app's POST must not wait 10-30 s
    // for the AI. runEstimate never rejects, the catch is belt and braces so
    // an unexpected rejection can't become an unhandled one.
    runEstimate(key, { context, config }).catch((error) => {
      context.logger.error(LOG_PREFIX + ' ' + key + ': runEstimate rejected: ' + describeError(error));
    });
  });
}

export async function runEstimate(requestId, { context, config }) {
  const { database, logger } = context;
  let writer = null;

  try {
    const attempt = await claimRow(database, requestId, config);
    if (attempt === null) return;

    // Every write from here on, including the failure path below, is fenced
    // on the attempt this run claimed.
    writer = createRowWriter(database, requestId, attempt);
    const heartbeat = startHeartbeat(writer, { intervalMs: HEARTBEAT_MS, logger, requestId });

    try {
      const row = await loadRow(database, requestId);
      if (!row) {
        logger.warn(LOG_PREFIX + ' ' + requestId + ': row vanished after it was claimed');
        return;
      }
      await runClaimed(row, { writer, heartbeat, context, config });
    } finally {
      heartbeat.stop();
    }
  } catch (error) {
    logger.error(LOG_PREFIX + ' ' + requestId + ': ' + describeError(error));
    // No writer means the claim itself failed: the row may be another run's,
    // so it is left for the sweeper.
    if (writer) await failQuietly(writer, userMessageFor(error), requestId, logger);
  }
}

// Steps 2-4 for a row this run has claimed. Throws on whole-request failure;
// runEstimate records it.
async function runClaimed(row, { writer, heartbeat, context, config }) {
  const { database, logger } = context;

  const inputs = toInputs(row);
  const geometry = computeGeometry(inputs);
  const provider = selectProvider(row.user_created, { config, database, logger });
  const photos = await loadPhotos(row.photos, row.user_created, context);

  const result = startResult(row.result, photos.length > 0);
  const held = await writer.saveResult(result);

  // Last cheap moment to notice a newer run has taken over: past this point
  // the tiers start spending quota. Deeper checks aren't needed for
  // correctness, since the fence already discards a superseded run's writes.
  if (!held || heartbeat.lost) {
    warnTakenOver(logger, row.id);
    return;
  }

  const usage = await runTiers({ result, writer, provider, inputs, geometry, photos, logger, requestId: row.id });

  const allFailed = TIERS.every((tier) => result.tiers[tier].status === 'failed');
  const stillHeld = await writer.finish({
    status: allFailed ? 'failed' : 'done',
    error: allFailed ? USER_MESSAGES.allTiersFailed : null,
    result,
    model: provider.model,
    usage: addToPrevious(row, usage),
  });

  if (!stillHeld) warnTakenOver(logger, row.id);
}

function warnTakenOver(logger, requestId) {
  logger.warn(LOG_PREFIX + ' ' + requestId + ': claim was taken over by a newer run; results discarded');
}

/**
 * Run every tier that isn't already done, in parallel, writing each slot as
 * it settles. `result` is mutated in place and is the single in-memory copy;
 * the writer serialises the database writes (see createRowWriter). Resolves
 * to this run's summed usage.
 */
async function runTiers({ result, writer, provider, inputs, geometry, photos, logger, requestId }) {
  const usage = { tokensIn: 0, tokensOut: 0, searches: 0 };
  const pendingTiers = TIERS.filter((tier) => result.tiers[tier].status !== 'done');

  async function runTier(tier) {
    const wantLabour = tier === LABOUR_TIER;

    try {
      const output = await provider.estimateTier({ tier, inputs, geometry, photos, wantLabour });
      addUsage(usage, output.usage);
      settleTier(result, tier, output, { wantLabour, hasPhotos: photos.length > 0, logger, requestId });
    } catch (error) {
      addUsage(usage, error?.usage);
      logger.error(LOG_PREFIX + ' ' + requestId + ': tier ' + tier + ' failed: ' + describeError(error));
      result.tiers[tier] = { status: 'failed', error: USER_MESSAGES.tierFailed };
    }

    await writer.saveResult(result);
  }

  await Promise.all(pendingTiers.map(runTier));
  return usage;
}

/**
 * Validate one provider output and record it in `result`. An invalid package
 * fails the tier. Labour and photo notes are extras: if they're invalid
 * they're dropped (and logged), but the package still stands.
 */
function settleTier(result, tier, output, { wantLabour, hasPhotos, logger, requestId }) {
  const built = buildPackage(tier, output.package);
  if (!built.ok) {
    logger.error(LOG_PREFIX + ' ' + requestId + ': tier ' + tier + ' invalid: ' + built.errors.join('; '));
    result.tiers[tier] = { status: 'failed', error: USER_MESSAGES.tierFailed };
    return;
  }
  result.tiers[tier] = { status: 'done', package: built.package };

  if (wantLabour) {
    const labour = buildLabour(output.labour);
    if (labour.ok) {
      result.labour = labour.labour;
    } else {
      logger.warn(LOG_PREFIX + ' ' + requestId + ': labour dropped: ' + labour.errors.join('; '));
    }
  }

  // Photo notes come from whichever tier returns usable ones first. Every
  // tier sees the same photos, so any of them is as good as the others, and
  // taking the first means they appear as early as possible.
  if (hasPhotos && result.photoNotes === null) {
    result.photoNotes = cleanPhotoNotes(output.photoNotes);
  }
}

// The row's input columns in the shape providers receive.
function toInputs(row) {
  return {
    jobType: row.job_type,
    brief: row.brief ?? '',
    zip: row.zip ?? '',
    unit: row.unit,
    length: row.length,
    width: row.width,
    height: row.height ?? null,
  };
}

function addUsage(total, usage) {
  if (!usage) return;
  total.tokensIn += usage.tokensIn ?? 0;
  total.tokensOut += usage.tokensOut ?? 0;
  total.searches += usage.searches ?? 0;
}

// The cost log covers every attempt, so a retry adds to what earlier
// attempts already spent instead of overwriting it.
function addToPrevious(row, usage) {
  return {
    tokensIn: (row.tokens_in ?? 0) + usage.tokensIn,
    tokensOut: (row.tokens_out ?? 0) + usage.tokensOut,
    searches: (row.searches ?? 0) + usage.searches,
  };
}

async function failQuietly(writer, message, requestId, logger) {
  try {
    await writer.fail(message);
  } catch (error) {
    logger.error(LOG_PREFIX + ' ' + requestId + ': could not record the failure: ' + describeError(error));
  }
}
