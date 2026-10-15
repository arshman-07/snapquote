/**
 * Per-product price cache (OPEN-QUESTIONS #8, collection `price_cache`).
 *
 * Photos make every estimate room-specific, so whole results are never
 * reused. What is reused is a found price: "porcelain floor tile per sq ft
 * near ZIP 070xx" doesn't change hour to hour, and every cache hit is one
 * search credit not spent. Entries count as fresh for PRICE_CACHE_DAYS.
 *
 * The collection has no unique index on (product_key, zip3) (the Directus
 * admin can't create a composite one), so store() looks up before writing.
 * Two tiers storing the same product at once can still both insert; that
 * leaves a harmless duplicate, and lookup() always takes the newest row.
 */

const TABLE = 'price_cache';

// Column limits from docs/tasks/directus-estimate-setup.md: product_key is a
// plain string (varchar 255), url is capped at 2048.
const PRODUCT_KEY_MAX = 255;
const URL_MAX = 2048;
const RETAILER_MAX = 255;

/**
 * Cache key: the item name, lower-cased with punctuation collapsed, plus its
 * unit, because a per-sq-ft price and a per-box price for the same product
 * are different numbers.
 */
export function productKey(name, unit) {
  const normalise = (text) =>
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9²]+/g, ' ')
      .trim();
  const suffix = '|' + normalise(unit);
  return normalise(name).slice(0, PRODUCT_KEY_MAX - suffix.length) + suffix;
}

// First three ZIP digits stand for the "local area" (#6). No usable ZIP means
// the national bucket, ''.
export function zip3(zip) {
  const match = /^\s*(\d{3})/.exec(zip ?? '');
  return match ? match[1] : '';
}

export function createPriceCache(database, { maxAgeDays }) {
  return {
    /**
     * The freshest entry for this product and area, or null. Returns the
     * contract's field names, with checkedAt as YYYY-MM-DD.
     */
    async lookup(key, area) {
      const freshAfter = new Date(Date.now() - maxAgeDays * 24 * 60 * 60 * 1000);
      const row = await database(TABLE)
        .where({ product_key: key, zip3: area })
        .where('checked_at', '>=', freshAfter)
        .orderBy('checked_at', 'desc')
        .first(['unit_price', 'retailer', 'url', 'checked_at']);

      if (!row) return null;
      return {
        unitPrice: Number(row.unit_price),
        retailer: row.retailer ?? null,
        url: row.url ?? null,
        checkedAt: new Date(row.checked_at).toISOString().slice(0, 10),
      };
    },

    // Record a price found by search: refresh the existing entry, or add one.
    async store(key, area, { unitPrice, retailer, url }) {
      const fields = {
        unit_price: unitPrice,
        retailer: retailer === null ? null : retailer.slice(0, RETAILER_MAX),
        url: url !== null && url.length <= URL_MAX ? url : null,
        checked_at: new Date(),
      };

      const existing = await database(TABLE).where({ product_key: key, zip3: area }).first(['id']);
      if (existing) {
        await database(TABLE).where({ id: existing.id }).update(fields);
      } else {
        await database(TABLE).insert({ product_key: key, zip3: area, ...fields });
      }
    },
  };
}
