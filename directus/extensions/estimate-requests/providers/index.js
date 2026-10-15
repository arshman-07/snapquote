/**
 * The one interface the worker uses to talk to an AI (BACKEND.md: "the
 * extension calls the AI only through one small estimate() interface; the
 * provider and model are config, not code"). The launch model is picked
 * later by comparing candidates, so swapping it must mean adding a file here
 * and changing ESTIMATE_PROVIDER, nothing in the worker.
 *
 * A provider is `{ name, model, estimateTier }`, where
 *
 *   estimateTier({ tier, inputs, geometry, photos, wantLabour }) → Promise<{
 *     package:    { title, tagline, assumptions: string[], items: [{
 *                   name, explanation, quantity, quantityValue, quantityUnit,
 *                   unitPrice, retailer, url, priceSource, priceCheckedAt }] },
 *     labour:     { daysMin, daysMax, totalMin, totalMax, basis } | null,
 *     photoNotes: string | null,
 *     usage:      { tokensIn, tokensOut, searches },
 *   }>
 *
 *   tier       'budget' | 'standard' | 'premium'
 *   inputs     { jobType, brief, zip, unit, length, width, height }
 *   geometry   from geometry.js, computed by the server
 *   photos     [{ mimeType, data }], base64 images, possibly empty
 *   wantLabour true for the one call that should also return labour
 *   (callers must not mutate these; tiers run in parallel on the same objects)
 *
 * Providers return drafts only. The worker validates them and does every bit
 * of dollar arithmetic itself (result.js), so a provider never computes a
 * price or subtotal and anything it sends in those fields is discarded.
 * A provider throws when it can't produce a tier; the worker turns that into a
 * failed slot. The thrown error may carry `usage` for tokens and searches
 * already spent before the failure, so the cost log stays honest.
 */

import { EstimateError, USER_MESSAGES } from '../errors.js';
import { createPriceCache } from '../price-cache.js';
import { createPricer } from '../pricing.js';
import { createTavilySearch } from '../search/tavily.js';
import { createFakeProvider } from './fake.js';
import { createGeminiProvider, DEFAULT_GEMINI_MODEL } from './gemini.js';

/**
 * Pick the provider for one request. Probe accounts (ESTIMATE_FAKE_USERS) get
 * the canned `fake` provider; everyone else gets ESTIMATE_PROVIDER.
 *
 * `fake` is reachable only through that user list. Setting
 * ESTIMATE_PROVIDER=fake is treated as a misconfiguration rather than
 * honoured, so a config slip can't hand made-up numbers to real users.
 *
 * A misconfiguration (unknown name, missing key) throws an EstimateError
 * whose log detail names the setting at fault, never its value, and whose
 * user message is the generic "unavailable".
 */
export function selectProvider(userId, { config, database, logger }) {
  if (config.fakeUserIds.includes(userId)) return createFakeProvider();

  const name = config.provider;
  if (name === 'gemini') {
    requireSetting(config.geminiApiKey, 'GEMINI_API_KEY');
    requireSetting(config.tavilyApiKey, 'TAVILY_API_KEY');

    const pricer = createPricer({
      priceCache: createPriceCache(database, { maxAgeDays: config.priceCacheDays }),
      search: createTavilySearch({ apiKey: config.tavilyApiKey }),
      logger,
      maxSearches: config.maxSearchesPerTier,
    });

    return createGeminiProvider({
      apiKey: config.geminiApiKey,
      model: config.model || DEFAULT_GEMINI_MODEL,
      pricer,
    });
  }

  throw misconfigured('unknown ESTIMATE_PROVIDER "' + name + '"');
}

function requireSetting(value, envName) {
  if (!value) throw misconfigured(envName + ' is not set');
}

function misconfigured(detail) {
  return new EstimateError('provider misconfigured: ' + detail, USER_MESSAGES.unavailable);
}
