/**
 * The `result` JSON (response contract v1 §3): its starting shape, validation
 * of what a provider returns, and the server-side dollar maths.
 *
 * Two rules:
 *
 * 1. **The AI never does the final arithmetic.** A provider supplies
 *    quantities and unit prices; `price`, `subtotal` and `pricedAt` are always
 *    computed here. Any price or subtotal the model sends is ignored, because
 *    the package is rebuilt field by field from an allow-list below, not
 *    copied.
 * 2. **All or nothing per tier.** A draft with one bad field is rejected as a
 *    whole, so the tier becomes `failed` instead of reaching the app
 *    half-written. Structured output already enforces most of the shape; this
 *    is the server refusing to trust that.
 */

import { isFiniteNumber, round2 } from './numbers.js';

export const CONTRACT_VERSION = 1;
export const TIERS = ['budget', 'standard', 'premium'];
export const PRICE_SOURCES = ['web_search', 'cache', 'ai_estimate'];

// Sanity bounds. Generous on purpose: they catch garbage and runaway output,
// not unusual but real jobs. MONEY_MAX matches the quote payload validator.
const MONEY_MAX = 100000000;
const QUANTITY_MAX = 1000000;
const DAYS_MAX = 3650;
const MAX_ITEMS = 30;
const MAX_ASSUMPTIONS = 12;
const TEXT_MAX = {
  title: 80,
  tagline: 160,
  assumption: 300,
  name: 120,
  explanation: 600,
  quantity: 40,
  quantityUnit: 20,
  retailer: 120,
  url: 2048,
  basis: 300,
  photoNotes: 1500,
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// UTC calendar date, the format of pricedAt / priceCheckedAt.
export function today() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * The result written before any tier runs: every slot pending. On a retry the
 * tiers that already finished are kept (with the labour and photo notes they
 * brought), so a crash mid-run doesn't throw away work, or quota, already
 * spent. Failed tiers go back to pending and run again.
 */
export function startResult(previous, hasPhotos) {
  const result = {
    contractVersion: CONTRACT_VERSION,
    hasPhotos,
    photoNotes: null,
    tiers: {},
    labour: null,
  };

  const usable = previous && previous.contractVersion === CONTRACT_VERSION && previous.tiers;

  for (const tier of TIERS) {
    const slot = usable ? previous.tiers[tier] : null;
    result.tiers[tier] = slot && slot.status === 'done' ? slot : { status: 'pending' };
  }

  if (usable) {
    if (hasPhotos) result.photoNotes = cleanPhotoNotes(previous.photoNotes);
    // Labour rides with the standard tier, so it survives only alongside it.
    if (result.tiers.standard.status === 'done') result.labour = previous.labour ?? null;
  }

  return result;
}

/**
 * Validate a provider's package draft and turn it into a contract
 * MaterialPackage. Returns `{ ok: true, package }` or `{ ok: false, errors }`.
 */
export function buildPackage(tier, draft) {
  const errors = [];

  if (!isObject(draft)) return { ok: false, errors: ['package is not an object'] };

  checkText(draft.title, 'title', TEXT_MAX.title, errors);
  checkText(draft.tagline, 'tagline', TEXT_MAX.tagline, errors);
  checkAssumptions(draft.assumptions, errors);

  if (!Array.isArray(draft.items) || draft.items.length === 0 || draft.items.length > MAX_ITEMS) {
    errors.push('items must be an array of 1-' + MAX_ITEMS + ' entries');
  } else {
    draft.items.forEach((item, index) => checkItem(item, 'items[' + index + ']', errors));
  }

  if (errors.length > 0) return { ok: false, errors };

  const items = draft.items.map(priceItem);
  const subtotal = round2(items.reduce((sum, item) => sum + item.price, 0));
  if (subtotal > MONEY_MAX) return { ok: false, errors: ['subtotal exceeds ' + MONEY_MAX] };

  return {
    ok: true,
    package: {
      tier,
      title: draft.title.trim(),
      tagline: draft.tagline.trim(),
      items,
      subtotal,
      pricedAt: oldestDate(items.map((item) => item.priceCheckedAt)),
      assumptions: draft.assumptions.map((text) => text.trim()),
    },
  };
}

/**
 * Validate a provider's labour range (#3b). Returns `{ ok: true, labour }` or
 * `{ ok: false, errors }`. Totals are rounded to cents; min must not exceed
 * max, or the app would show a backwards range.
 */
export function buildLabour(draft) {
  const errors = [];
  if (!isObject(draft)) return { ok: false, errors: ['labour is not an object'] };

  checkRange(draft.daysMin, draft.daysMax, 'days', DAYS_MAX, errors);
  checkRange(draft.totalMin, draft.totalMax, 'total', MONEY_MAX, errors);
  checkText(draft.basis, 'basis', TEXT_MAX.basis, errors);
  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    labour: {
      daysMin: draft.daysMin,
      daysMax: draft.daysMax,
      totalMin: round2(draft.totalMin),
      totalMax: round2(draft.totalMax),
      basis: draft.basis.trim(),
    },
  };
}

// Photo notes are free text; anything that isn't a sensible string is dropped
// rather than failing the tier it came with.
export function cleanPhotoNotes(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0 || text.length > TEXT_MAX.photoNotes) return null;
  return text;
}

// ── Arithmetic ──────────────────────────────────────────────────────────────

// Copies the allowed fields and computes `price` itself: whatever `price` the
// draft carried is never read. unitPrice is kept unrounded on purpose: sub-cent
// unit prices are real (a box price converted to $0.437/sq ft), and rounding
// that to $0.44 first would skew a 1,000 sq ft line by $3.
function priceItem(item) {
  return {
    name: item.name.trim(),
    explanation: item.explanation.trim(),
    quantity: item.quantity.trim(),
    quantityValue: item.quantityValue,
    quantityUnit: item.quantityUnit.trim(),
    unitPrice: item.unitPrice,
    price: round2(item.quantityValue * item.unitPrice),
    retailer: item.retailer === null ? null : item.retailer.trim(),
    url: item.url,
    priceSource: item.priceSource,
    priceCheckedAt: item.priceCheckedAt,
  };
}

// YYYY-MM-DD strings sort chronologically, so the smallest is the oldest.
function oldestDate(dates) {
  return dates.reduce((oldest, date) => (date < oldest ? date : oldest));
}

// ── Field checks ────────────────────────────────────────────────────────────

function checkItem(item, path, errors) {
  if (!isObject(item)) {
    errors.push(path + ' is not an object');
    return;
  }

  checkText(item.name, path + '.name', TEXT_MAX.name, errors);
  checkText(item.explanation, path + '.explanation', TEXT_MAX.explanation, errors);
  checkText(item.quantity, path + '.quantity', TEXT_MAX.quantity, errors);
  checkText(item.quantityUnit, path + '.quantityUnit', TEXT_MAX.quantityUnit, errors);
  checkAmount(item.quantityValue, path + '.quantityValue', QUANTITY_MAX, errors);
  checkAmount(item.unitPrice, path + '.unitPrice', MONEY_MAX, errors);

  if (item.retailer !== null) checkText(item.retailer, path + '.retailer', TEXT_MAX.retailer, errors);
  if (item.url !== null && !isHttpUrl(item.url)) errors.push(path + '.url must be an http(s) URL or null');

  if (!PRICE_SOURCES.includes(item.priceSource)) {
    errors.push(path + '.priceSource must be one of ' + PRICE_SOURCES.join(', '));
  }
  if (typeof item.priceCheckedAt !== 'string' || !DATE_PATTERN.test(item.priceCheckedAt)) {
    errors.push(path + '.priceCheckedAt must be YYYY-MM-DD');
  }
}

function checkAssumptions(value, errors) {
  if (!Array.isArray(value) || value.length > MAX_ASSUMPTIONS) {
    errors.push('assumptions must be an array of at most ' + MAX_ASSUMPTIONS + ' strings');
    return;
  }
  value.forEach((text, index) => checkText(text, 'assumptions[' + index + ']', TEXT_MAX.assumption, errors));
}

function checkText(value, path, max, errors) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    errors.push(path + ' must be non-empty text');
  } else if (value.length > max) {
    errors.push(path + ' must be ' + max + ' characters or fewer');
  }
}

function checkAmount(value, path, max, errors) {
  if (!isFiniteNumber(value) || value < 0 || value > max) {
    errors.push(path + ' must be a number between 0 and ' + max);
  }
}

function checkRange(min, max, label, limit, errors) {
  checkAmount(min, label + 'Min', limit, errors);
  checkAmount(max, label + 'Max', limit, errors);
  if (isFiniteNumber(min) && isFiniteNumber(max) && min > max) {
    errors.push(label + 'Min must not exceed ' + label + 'Max');
  }
}

function isHttpUrl(value) {
  if (typeof value !== 'string' || value.length > TEXT_MAX.url) return false;
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
