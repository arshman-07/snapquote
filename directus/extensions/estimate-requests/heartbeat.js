/**
 * Keeps a claimed run looking alive to the sweeper.
 *
 * The sweeper treats a pending row as stuck once last_attempt_at is older
 * than ESTIMATE_STALE_SECONDS, and progress writes alone don't refresh it
 * often enough: one tier can legitimately spend well over two minutes
 * between writes (a 90 s proposal call, searches, a 90 s pricing call).
 * Without a heartbeat the sweeper would reclaim a healthy run. The fencing
 * token would keep the data right, but the estimate would be paid for twice
 * and the first run's work thrown away.
 *
 * Beats go through the run's fenced writer (writer.touch()), so a run that
 * has already been superseded can't refresh a claim it no longer holds.
 */

import { describeError } from './errors.js';

const LOG_PREFIX = '[estimate-requests]';

/**
 * Start beating every `intervalMs`. Returns `{ lost, stop() }`: `lost` turns
 * true once a beat finds the claim gone (beating then stops), and stop()
 * must be called when the run ends, in a `finally`.
 */
export function startHeartbeat(writer, { intervalMs, logger, requestId }) {
  let lost = false;
  let stopped = false;

  async function beat() {
    try {
      const held = await writer.touch();
      // A beat still in flight when the run finished would see the row
      // already `done` and misreport a lost claim, so ignore it.
      if (held || stopped) return;
      lost = true;
      clearInterval(timer);
      logger.warn(LOG_PREFIX + ' ' + requestId + ': heartbeat found the claim taken over by a newer run');
    } catch (error) {
      // A missed beat isn't fatal: the next one, or the next progress write,
      // refreshes the claim. Only a run of misses lets it go stale.
      logger.warn(LOG_PREFIX + ' ' + requestId + ': heartbeat write failed: ' + describeError(error));
    }
  }

  const timer = setInterval(beat, intervalMs);
  // Never keep the Directus process alive just to beat.
  timer.unref?.();

  return {
    get lost() {
      return lost;
    },
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
