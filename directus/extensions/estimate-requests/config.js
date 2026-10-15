/**
 * Runtime configuration for the estimate-requests extension.
 *
 * Every knob comes from the Directus environment (docker-compose `environment:`
 * or `.env` on the devbox), so switching provider, model or the daily cap is a
 * config change and a restart, never a code change. Defaults are the dev
 * settings agreed in docs/BACKEND.md: cap off, Gemini + Tavily, 3 attempts.
 */

export function loadConfig(env = {}) {
  return {
    // OPEN-QUESTIONS #11: per-user requests per rolling 24 h. 0 = off (dev).
    dailyCap: toInt(env.ESTIMATE_DAILY_CAP, 0),

    // User ids whose requests go to the canned `fake` provider instead of a
    // real model: the two probe-permissions.sh test accounts. Costs no quota.
    fakeUserIds: toList(env.ESTIMATE_FAKE_USERS),

    // Which estimate() provider real requests use, and which model it calls.
    provider: env.ESTIMATE_PROVIDER || 'gemini',
    model: env.ESTIMATE_MODEL || '',

    // API keys. Missing keys don't stop Directus starting; requests fail with
    // a user-safe error instead, and the logs say which key is missing.
    geminiApiKey: env.GEMINI_API_KEY || '',
    tavilyApiKey: env.TAVILY_API_KEY || '',

    // Retry policy shared by the worker's claim and the sweeper (#1).
    maxAttempts: toInt(env.ESTIMATE_MAX_ATTEMPTS, 3),
    staleAfterSeconds: toInt(env.ESTIMATE_STALE_SECONDS, 120),
    sweepBatchSize: toInt(env.ESTIMATE_SWEEP_BATCH, 5),

    // #8: how long a found product price is reused for the same ZIP area.
    priceCacheDays: toInt(env.PRICE_CACHE_DAYS, 7),

    // Web searches per tier, spent on the most expensive lines first; the
    // rest are priced as labelled AI estimates. 5 × 3 tiers ≈ the ~15
    // searches per estimate the Tavily free-tier budget assumes (BACKEND.md).
    maxSearchesPerTier: toInt(env.ESTIMATE_MAX_SEARCHES_PER_TIER, 5),
  };
}

function toInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function toList(value) {
  if (!value) return [];
  return String(value)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}
