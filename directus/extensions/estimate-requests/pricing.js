/**
 * Price grounding for a tier's proposed items (BACKEND.md approach B: AI +
 * live web search), without a tool-calling loop.
 *
 * The model is never left to browse on its own. Instead, for each item:
 *
 *   1. price_cache hit (same product + ZIP area, still fresh) → `cache`
 *   2. otherwise the server runs one web search for the model's query, for
 *      at most `maxSearches` items per tier (see pickItemsToSearch)
 *   3. one model call per tier reads all the snippets and picks a unit price,
 *      retailer and URL per item → `web_search`
 *   4. nothing usable found → the model's own guess from the proposal,
 *      clearly labelled `ai_estimate` so the app can mark it "est."
 *
 * Steps 1, 2 and 4 are plain server code and identical for every provider;
 * only step 3 needs a model, so the provider passes it in as
 * `extractPrices`. Each step can be logged and inspected on its own, which a
 * model-driven tool loop wouldn't allow.
 *
 * Search and extraction failures degrade to `ai_estimate` instead of failing
 * the tier: the line is still honestly labelled as a guess, and a Tavily
 * outage or a used-up monthly quota shouldn't blank every package.
 */

import { describeError } from './errors.js';
import { productKey, zip3 } from './price-cache.js';
import { isFiniteNumber } from './numbers.js';
import { today } from './result.js';

/**
 * extractPrices(candidates) is the provider's model call:
 *   candidates: [{ id, name, quantityUnit, results: [{ title, url, content }] }]
 *   resolves:   [{ id, found, unitPrice, retailer, url }]
 */
export function createPricer({ priceCache, search, logger, maxSearches }) {
  async function priceItems(items, { zip, extractPrices }) {
    const area = zip3(zip);
    const keys = items.map((item) => productKey(item.name, item.quantityUnit));

    const cached = await Promise.all(keys.map((key) => lookupQuietly(priceCache, key, area, logger)));

    // Search only what the cache couldn't answer, capped, all at once.
    const uncached = items.map((_, index) => index).filter((index) => cached[index] === null);
    const toSearch = pickItemsToSearch(items, uncached, maxSearches);
    const searchResults = await Promise.all(
      toSearch.map((index) => searchQuietly(search, searchQueryFor(items[index], zip), logger)),
    );

    const candidates = toSearch
      .map((index, position) => ({
        id: index,
        name: items[index].name,
        quantityUnit: items[index].quantityUnit,
        results: searchResults[position],
      }))
      .filter((candidate) => candidate.results.length > 0);

    const found = await extractQuietly(extractPrices, candidates, logger);

    const priced = [];
    for (const [index, item] of items.entries()) {
      const fromCache = cached[index];
      const fromSearch = found.get(index);

      if (fromCache) {
        priced.push(withPrice(item, { ...fromCache, priceSource: 'cache' }));
      } else if (fromSearch) {
        priced.push(withPrice(item, { ...fromSearch, priceSource: 'web_search', checkedAt: today() }));
        await storeQuietly(priceCache, keys[index], area, fromSearch, logger);
      } else {
        priced.push(
          withPrice(item, {
            unitPrice: item.estimatedUnitPrice,
            retailer: null,
            url: null,
            priceSource: 'ai_estimate',
            checkedAt: today(),
          }),
        );
      }
    }

    // Searches attempted, failed ones included: that's what the quota sees.
    return { items: priced, searches: toSearch.length };
  }

  return { priceItems };
}

/**
 * The search budget (ESTIMATE_MAX_SEARCHES_PER_TIER): searching every line
 * of every tier would cost up to 45 Tavily credits per estimate, against the
 * ~15 the free-tier budget assumes (BACKEND.md). So each tier searches only
 * its `maxSearches` uncached lines with the highest estimated cost
 * (quantityValue × estimatedUnitPrice), where a wrong guess would move the
 * total most; cheap lines like grout keep their labelled AI estimate. Ties
 * keep the proposal's order. Returns item indices in proposal order.
 */
function pickItemsToSearch(items, uncached, maxSearches) {
  const estimatedCost = (index) => {
    const cost = items[index].quantityValue * items[index].estimatedUnitPrice;
    return isFiniteNumber(cost) ? cost : 0;
  };

  return [...uncached]
    .sort((a, b) => estimatedCost(b) - estimatedCost(a) || a - b)
    .slice(0, maxSearches)
    .sort((a, b) => a - b);
}

// The model's query, with the ZIP appended as a local hint (#6). Falls back
// to the item name if the model left the query blank.
function searchQueryFor(item, zip) {
  const base = typeof item.searchQuery === 'string' && item.searchQuery.trim() ? item.searchQuery.trim() : item.name;
  const zipHint = /^\d{5}$/.test((zip ?? '').trim()) ? ' ' + zip.trim() : '';
  return base + zipHint;
}

// A proposal item plus its price fields, in contract MaterialLineItem order.
// searchQuery and estimatedUnitPrice were inputs to pricing and are dropped.
function withPrice(item, { unitPrice, retailer, url, priceSource, checkedAt }) {
  return {
    name: item.name,
    explanation: item.explanation,
    quantity: item.quantity,
    quantityValue: item.quantityValue,
    quantityUnit: item.quantityUnit,
    unitPrice,
    retailer,
    url,
    priceSource,
    priceCheckedAt: checkedAt,
  };
}

/**
 * Keep only answers that are actually grounded: a positive price, and a URL
 * that is one of the search results shown for that item. A URL the model
 * made up, or a price with no source, is treated as "not found" and the item
 * falls back to an AI estimate rather than being presented as a real find.
 */
function acceptAnswers(answers, candidates) {
  const accepted = new Map();
  if (!Array.isArray(answers)) return accepted;

  for (const answer of answers) {
    const candidate = candidates.find((entry) => entry.id === answer?.id);
    if (!candidate || answer.found !== true) continue;
    if (!isFiniteNumber(answer.unitPrice) || answer.unitPrice <= 0) continue;
    if (!candidate.results.some((result) => result.url === answer.url)) continue;

    const retailer = typeof answer.retailer === 'string' && answer.retailer.trim() ? answer.retailer.trim() : null;
    accepted.set(candidate.id, { unitPrice: answer.unitPrice, retailer, url: answer.url });
  }
  return accepted;
}

// ── Failure-tolerant wrappers (see the header for why these don't throw) ────

async function lookupQuietly(priceCache, key, area, logger) {
  try {
    return await priceCache.lookup(key, area);
  } catch (error) {
    logger.warn('[estimate-requests] price_cache lookup failed: ' + describeError(error));
    return null;
  }
}

async function searchQuietly(search, query, logger) {
  try {
    return await search(query);
  } catch (error) {
    logger.warn('[estimate-requests] price search failed: ' + describeError(error));
    return [];
  }
}

async function extractQuietly(extractPrices, candidates, logger) {
  if (candidates.length === 0) return new Map();
  try {
    return acceptAnswers(await extractPrices(candidates), candidates);
  } catch (error) {
    logger.warn('[estimate-requests] price extraction failed: ' + describeError(error));
    return new Map();
  }
}

async function storeQuietly(priceCache, key, area, price, logger) {
  try {
    await priceCache.store(key, area, price);
  } catch (error) {
    logger.warn('[estimate-requests] price_cache write failed: ' + describeError(error));
  }
}
