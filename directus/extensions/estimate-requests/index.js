/**
 * SnapQuote — AI estimation job rows (Directus hook extension)
 *
 * Implements the async job-row design in docs/BACKEND.md "Estimation
 * architecture": the app POSTs an `estimate_requests` row and polls it, and
 * everything else happens here, in three parts:
 *
 *   guards.js   filter on create: validates the request, checks photo
 *               ownership, applies the daily cap (switched off in dev).
 *   worker.js   action after create: runs the estimate and writes each tier
 *               into `result` as it lands. Exports runEstimate().
 *   sweeper.js  schedule: retries rows stuck in `pending` and fails them
 *               after too many attempts, by calling runEstimate() again.
 *
 * Shared interfaces between the parts:
 *
 *   registerX(hooks, context, config)
 *     hooks   = { filter, action, schedule } from Directus
 *     context = { services, database, getSchema, env, logger } from Directus
 *     config  = loadConfig(env), see config.js
 *
 *   runEstimate(requestId, { context, config }) → Promise<void>
 *     Atomically claims the row first (attempts + 1, last_attempt_at = now)
 *     and does nothing if another run holds a fresh claim or the row isn't
 *     `pending`. Never throws: failures are logged and written to the row.
 *
 * Hand-written ESM, no build step and no npm dependencies. The whole folder is
 * deployed, so relative imports resolve. See ../README.md for deployment.
 */

import { loadConfig } from './config.js';
import { registerGuards } from './guards.js';
import { registerWorker } from './worker.js';
import { registerSweeper } from './sweeper.js';

export default (hooks, context) => {
  const config = loadConfig(context.env);

  registerGuards(hooks, context, config);
  registerWorker(hooks, context, config);
  registerSweeper(hooks, context, config);
};
