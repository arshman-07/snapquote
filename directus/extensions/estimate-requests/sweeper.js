/**
 * SnapQuote — stuck-job sweeper for estimate_requests (schedule hook)
 *
 * Step 4 of docs/BACKEND.md "Estimation architecture". The worker runs each
 * estimate from an action hook right after the row is created, but that run
 * lives only in this Directus process. If Directus restarts mid-call, or before
 * the action hook fires at all, nothing would ever pick the row up again and
 * the app would poll a `pending` row forever. Once a minute this sweeper:
 *
 *   1. gives up on rows that have used every attempt: `failed` + a safe error;
 *   2. hands rows that are stuck but still have attempts left back to
 *      runEstimate(), a few at a time.
 *
 * "Stuck" means no run has touched the row for `staleAfterSeconds`: either it
 * was never started and is older than that, or its last claim went stale.
 *
 * The sweeper deliberately doesn't lock anything. runEstimate() claims the row
 * with its own conditional UPDATE (pending, attempts left, claim stale), so if
 * the worker or another sweeper got there first the retry is a no-op. That
 * claim is the single source of truth for "who runs this row"; the query here
 * only finds candidates.
 *
 * Hand-written ESM — no build step. See ../README.md for deployment.
 */

import { runEstimate } from './worker.js';

// Every minute. Directus 11 schedule hooks take a standard 5-field cron string
// (an optional leading seconds field is allowed but not needed here).
const EVERY_MINUTE = '* * * * *';

// Shown to the user in the app, so no internals: the real cause of each failed
// attempt is already in the logs.
const GAVE_UP_MESSAGE = "We couldn't finish this estimate. Please try again.";

export function registerSweeper({ schedule }, context, config) {
  schedule(EVERY_MINUTE, createSweeper({ context, config, runEstimate }));
}

/**
 * Builds the per-tick handler. `runEstimate` is a parameter rather than used
 * straight from the import so scripts/test-estimate-sweeper.mjs can pass a fake
 * that records calls; registerSweeper() above passes the real one.
 */
export function createSweeper({ context, config, runEstimate }) {
  const { logger } = context;

  // Overlap guard. A tick that retries a full batch can run for minutes
  // (each estimate is 10–30 s of AI calls), longer than the cron interval.
  // Starting a second tick meanwhile would only race the first for the same
  // rows, so it is skipped. In-process is enough: there is one Directus
  // instance, and runEstimate's claim still protects the rows if that changes.
  let running = false;

  return async function sweepTick() {
    if (running) {
      logger.debug('estimate sweeper: previous tick still running, skipping this one');
      return;
    }

    running = true;
    try {
      const { failed, retried } = await sweep({ context, config, runEstimate });
      if (failed > 0 || retried > 0) {
        logger.info(`estimate sweeper: failed ${failed}, retried ${retried}`);
      }
    } catch (error) {
      // Never let a tick throw: a DB hiccup must not take Directus down, and
      // the next tick simply tries again.
      logger.error(error, 'estimate sweeper: tick failed');
    } finally {
      running = false;
    }
  };
}

async function sweep({ context, config, runEstimate }) {
  // One cutoff per tick, from the Directus clock, compared against stored
  // timestamps as a bound parameter. A JS Date keeps the queries plain knex
  // (no database-specific interval SQL) and lets the tests check them without
  // a real database. Directus and Postgres share the devbox's clock, and any
  // skew is seconds against a two-minute threshold. Using one source for the
  // whole tick means both queries agree on what "stale" means.
  const cutoff = new Date(Date.now() - config.staleAfterSeconds * 1000);

  const failed = await failExhaustedRows(context.database, config, cutoff);
  const retried = await retryStuckRows({ context, config, runEstimate, cutoff });

  return { failed, retried };
}

/**
 * Marks rows `failed` once every attempt is used up and the last one has gone
 * stale. A single conditional UPDATE: the `status = 'pending'` check is part of
 * the write itself, so a row the worker finished a moment ago is never
 * overwritten. A final attempt that is still running isn't stale yet, so it is
 * left to finish.
 *
 * Deliberate: a row whose tiers all settled but which is still `pending` (the
 * worker died between its last slot write and its status write) is failed here
 * too once its attempts are used up. While attempts remain, the retry's
 * runEstimate finalises it instead, since it reruns only unfinished tiers.
 * Burning every attempt that way is rare enough that `failed` + "try again" is
 * the honest outcome.
 */
async function failExhaustedRows(database, config, cutoff) {
  return database('estimate_requests')
    .where('status', 'pending')
    .where('attempts', '>=', config.maxAttempts)
    .where((query) => whereStuck(query, cutoff))
    .update({ status: 'failed', error: GAVE_UP_MESSAGE });
}

/**
 * Hands stuck rows that still have attempts left back to the worker, oldest
 * first, up to `sweepBatchSize` per tick. Returns how many were handed over;
 * runEstimate's claim may still decide one of them is no longer its to run.
 */
async function retryStuckRows({ context, config, runEstimate, cutoff }) {
  const rows = await context.database('estimate_requests')
    .select('id')
    .where('status', 'pending')
    .where('attempts', '<', config.maxAttempts)
    .where((query) => whereStuck(query, cutoff))
    .orderBy('date_created', 'asc')
    .limit(config.sweepBatchSize);

  // One at a time, on purpose. Each estimate already fires several AI calls
  // in parallel (one per tier), and the dev setup runs on free-tier quotas;
  // a whole batch at once is exactly the burst that trips the rate limit and
  // turns into more failed attempts.
  for (const row of rows) {
    await retryOne({ context, config, runEstimate }, row.id);
  }

  return rows.length;
}

async function retryOne({ context, config, runEstimate }, requestId) {
  try {
    await runEstimate(requestId, { context, config });
  } catch (error) {
    // runEstimate promises never to throw. If it does anyway, log it and move
    // on so one bad row can't hold up the rest of the batch.
    context.logger.error(error, `estimate sweeper: retry of ${requestId} threw`);
  }
}

/**
 * Narrows `query` to rows no run has touched since `cutoff`: never started
 * (the action hook was lost, e.g. Directus restarted before it ran) and older
 * than the cutoff, or last claimed before the cutoff.
 */
function whereStuck(query, cutoff) {
  query
    .where((neverStarted) => neverStarted
      .whereNull('last_attempt_at')
      .where('date_created', '<', cutoff))
    .orWhere('last_attempt_at', '<', cutoff);
}
