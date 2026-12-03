// SnapQuote — estimate worker unit tests (Phase 3 section 2b)
//
// Drives directus/extensions/estimate-requests/worker.js and its modules
// against an in-memory knex stub, a fake Directus context and a mocked
// `fetch`. No server, no network, no dependencies:
//
//   node scripts/test-estimate-worker.mjs
//
// What it proves: the geometry and dollar maths, that model-sent prices are
// ignored, that bad provider output fails a tier instead of being half
// written, the claim's refusals, retry and failure handling, that concurrent
// tier writes can't clobber each other, and one full Gemini + Tavily path
// with mocked HTTP. What it can't prove: that Directus loads the extension,
// that the real APIs still accept these request shapes, or the Postgres
// column types. Those need a run on the devbox.
//
// index.js is not imported: it also pulls in guards.js and sweeper.js, which
// are tested separately. Exits non-zero on any failure.

import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = join(here, '..', 'directus', 'extensions', 'estimate-requests');
const load = (file) => import(pathToFileURL(join(extensionDir, file)).href);

const { loadConfig } = await load('config.js');
const { computeGeometry } = await load('geometry.js');
const { buildPackage, buildLabour, startResult } = await load('result.js');
const { USER_MESSAGES, EstimateError } = await load('errors.js');
const { claimRow, createRowWriter } = await load('row-store.js');
const { productKey, zip3 } = await load('price-cache.js');
const { createPricer } = await load('pricing.js');
const { startHeartbeat } = await load('heartbeat.js');
const { registerWorker, runEstimate } = await load('worker.js');

// ── Harness ────────────────────────────────────────────────────────────────

let pass = 0;
let fail = 0;

function check(label, condition, detail = '') {
  if (condition) pass++;
  else fail++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${label}${condition || !detail ? '' : '\n          → ' + detail}`);
}

function section(title) {
  console.log(`\n— ${title} —`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Poll until `condition()` holds or the deadline passes; for work the code
// under test deliberately doesn't let us await.
async function waitFor(condition, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) await sleep(5);
  return condition();
}

// ── In-memory knex stub ────────────────────────────────────────────────────
//
// Covers only the query shapes the worker uses:
//   db(table).where({...}).where(col, op, value).where((q) => q.whereNull(col).orWhere(col, op, value))
//   .orderBy(col, 'desc').first(cols) / .update(fields[, returning]) / .insert(row), and db.raw('col + 1').
//   db(table).select(...).whereIn(col, values), awaited as rows (select() columns are ignored).
// `update(fields, ['col'])` mimics Postgres RETURNING: it resolves to the
// updated rows' picked columns instead of a count.
// `updateDelay(table, n)` lets a test make the n-th UPDATE slow, to provoke
// out-of-order writes. `beforeRead(table)` runs before every first(), so a test
// can change the world (or throw) between the claim and the load. Every UPDATE
// on estimate_requests is recorded in db.updates (the row after the write) and
// db.updatedFields (which columns it set), so tests can inspect the sequence.

const OPERATORS = {
  '<': (a, b) => a < b,
  '>=': (a, b) => a >= b,
};

function createDb(tables, { updateDelay = () => 0, beforeRead = () => {} } = {}) {
  let updateCount = 0;
  let nextId = 1;

  function db(table) {
    const predicates = [];
    let order = null;

    const matching = () => {
      const rows = tables[table].filter((row) => predicates.every((test) => test(row)));
      if (order) rows.sort((a, b) => (a[order] < b[order] ? 1 : -1));
      return rows;
    };

    const query = {
      where(first, operator, value) {
        if (typeof first === 'function') {
          const group = [];
          first({
            whereNull(column) {
              group.push((row) => row[column] === null || row[column] === undefined);
              return this;
            },
            orWhere(column, op, operand) {
              group.push((row) => OPERATORS[op](row[column], operand));
              return this;
            },
          });
          predicates.push((row) => group.some((test) => test(row)));
        } else if (typeof first === 'object') {
          for (const [column, expected] of Object.entries(first)) {
            predicates.push((row) => row[column] === expected);
          }
        } else {
          predicates.push((row) => OPERATORS[operator](row[first], value));
        }
        return query;
      },
      orderBy(column, direction) {
        if (direction !== 'desc') throw new Error('stub only supports desc ordering');
        order = column;
        return query;
      },
      select() {
        return query;
      },
      async whereIn(column, values) {
        return matching().filter((row) => values.includes(row[column]));
      },
      async first() {
        beforeRead(table);
        const row = matching()[0];
        return row ? { ...row } : undefined;
      },
      async update(fields, returning) {
        // Delay first, then match and apply in one synchronous step: like a
        // real conditional UPDATE, the WHERE is evaluated atomically with the
        // write, so two racing claims can't both match.
        const delay = updateDelay(table, updateCount++);
        if (delay > 0) await sleep(delay);
        const rows = matching();
        for (const row of rows) {
          for (const [column, value] of Object.entries(fields)) {
            row[column] = value?.raw ? applyRaw(row, value.raw) : value;
          }
          if (table === 'estimate_requests') {
            db.updates.push({ ...row });
            db.updatedFields.push(Object.keys(fields));
          }
        }
        if (!returning) return rows.length;
        return rows.map((row) => Object.fromEntries(returning.map((column) => [column, row[column]])));
      },
      async insert(row) {
        tables[table].push({ id: nextId++, ...row });
        return [nextId - 1];
      },
    };
    return query;
  }

  db.raw = (sql) => ({ raw: sql });
  db.updates = [];
  db.updatedFields = [];
  return db;
}

// The only raw expression the worker uses is "<column> + 1".
function applyRaw(row, sql) {
  const match = /^(\w+) \+ 1$/.exec(sql);
  if (!match) throw new Error('stub cannot evaluate raw SQL: ' + sql);
  return row[match[1]] + 1;
}

// ── Fixtures ───────────────────────────────────────────────────────────────

const FAKE_USER = 'probe-user-a';
const REAL_USER = 'real-user';
const GEMINI_KEY = 'test-gemini-key-SECRET';
const TAVILY_KEY = 'test-tavily-key-SECRET';

function pendingRow(overrides = {}) {
  return {
    id: 'req-1',
    status: 'pending',
    user_created: FAKE_USER,
    job_type: 'Bathroom',
    length: 12,
    width: 10,
    height: 8,
    unit: 'ft',
    brief: 'Retile the floor and repaint.',
    zip: '07030',
    photos: [],
    result: null,
    error: null,
    attempts: 0,
    last_attempt_at: null,
    model: null,
    tokens_in: null,
    tokens_out: null,
    searches: null,
    ...overrides,
  };
}

function createLogger() {
  const lines = [];
  const record = (level) => (message) => lines.push(level + ' ' + message);
  return { lines, info: record('info'), warn: record('warn'), error: record('error'), debug: record('debug') };
}

// A minimal stand-in for Directus's AssetsService: serves `files` by id and
// logs every id it is asked for in `assetReads`.
function assetsServiceFor(files, assetReads) {
  return class AssetsService {
    async getAsset(id) {
      assetReads.push(id);
      const file = files[id];
      if (!file) throw new Error('not found');
      return { stream: Readable.from([file.bytes]), file: { type: file.type } };
    }
  };
}

function setup({ rows = [pendingRow()], env = {}, files = {}, updateDelay, beforeRead } = {}) {
  // Files belong to FAKE_USER (who owns pendingRow) unless they set uploadedBy.
  const fileRows = Object.entries(files).map(([id, file]) => ({
    id,
    uploaded_by: file.uploadedBy === undefined ? FAKE_USER : file.uploadedBy,
  }));
  const tables = { estimate_requests: rows, price_cache: [], directus_files: fileRows };
  const assetReads = [];
  const database = createDb(tables, { updateDelay, beforeRead });
  const logger = createLogger();
  const context = {
    database,
    logger,
    env,
    getSchema: async () => ({}),
    services: { AssetsService: assetsServiceFor(files, assetReads) },
  };
  const config = loadConfig({ ESTIMATE_FAKE_USERS: FAKE_USER, ...env });
  return { tables, database, logger, context, config, assetReads };
}

const resultOf = (row) => (typeof row.result === 'string' ? JSON.parse(row.result) : row.result);
const doneCount = (result) => Object.values(result?.tiers ?? {}).filter((slot) => slot.status === 'done').length;

// A well-formed package draft, as a provider would return it.
function draftItem(overrides = {}) {
  return {
    name: 'Porcelain tile',
    explanation: 'Hard-wearing floor tile.',
    quantity: '3 sq ft',
    quantityValue: 3,
    quantityUnit: 'sq ft',
    unitPrice: 0.333,
    retailer: 'Example Store',
    url: 'https://www.example-store.com/tile',
    priceSource: 'web_search',
    priceCheckedAt: '2026-10-10',
    ...overrides,
  };
}

function draftPackage(overrides = {}) {
  return {
    title: 'Standard',
    tagline: 'Solid mid-range choice',
    assumptions: ['10% waste included'],
    items: [draftItem(), draftItem({ name: 'Grout', quantityValue: 7, unitPrice: 1.1, priceCheckedAt: '2026-10-08' })],
    ...overrides,
  };
}

// ── Geometry ───────────────────────────────────────────────────────────────

section('Geometry (server-computed)');

const imperialRoom = computeGeometry({ length: 12, width: 10, height: 8, unit: 'ft' });
check('ft floor area 12×10 = 120 sq ft', imperialRoom.floorArea === 120 && imperialRoom.areaUnit === 'sq ft');
check('ft perimeter 2×(12+10) = 44 ft', imperialRoom.perimeter === 44);
check('ft wall area 44×8 = 352 sq ft', imperialRoom.wallArea === 352);
check('ft imperial figures equal the user figures', imperialRoom.imperial.floorAreaSqFt === 120 && imperialRoom.imperial.perimeterFt === 44);

const metricRoom = computeGeometry({ length: 4, width: 3, height: 2.5, unit: 'm' });
check('m floor area 12 m², 129.17 sq ft', metricRoom.floorArea === 12 && metricRoom.imperial.floorAreaSqFt === 129.17);
check('m perimeter 14 m, 45.93 ft', metricRoom.perimeter === 14 && metricRoom.imperial.perimeterFt === 45.93);
check('m wall area 35 m², 376.74 sq ft', metricRoom.wallArea === 35 && metricRoom.imperial.wallAreaSqFt === 376.74);

const noHeight = computeGeometry({ length: 12, width: 10, height: null, unit: 'ft' });
check('no height → wall area null, floor still computed', noHeight.wallArea === null && noHeight.imperial.wallAreaSqFt === null && noHeight.floorArea === 120);

for (const [label, input] of [
  ['zero length', { length: 0, width: 10, height: 8, unit: 'ft' }],
  ['unknown unit', { length: 12, width: 10, height: 8, unit: 'yd' }],
  ['negative height', { length: 12, width: 10, height: -1, unit: 'ft' }],
  ['string width', { length: 12, width: '10', height: null, unit: 'ft' }],
]) {
  let thrown = null;
  try {
    computeGeometry(input);
  } catch (error) {
    thrown = error;
  }
  check('rejects ' + label + ' with the bad-input message', thrown instanceof EstimateError && thrown.userMessage === USER_MESSAGES.badInput);
}

// ── Server arithmetic ──────────────────────────────────────────────────────

section('Server arithmetic (the AI never does the final maths)');

const built = buildPackage('standard', draftPackage());
check('valid draft builds', built.ok, JSON.stringify(built.errors));
check('price = round2(3 × 0.333) = 1.00', built.package?.items[0].price === 1);
check('price = round2(7 × 1.1) = 7.70 (float noise removed)', built.package?.items[1].price === 7.7);
check('subtotal = round2(sum of prices) = 8.70', built.package?.subtotal === 8.7);
check('pricedAt = oldest priceCheckedAt', built.package?.pricedAt === '2026-10-08');
check('unitPrice is kept unrounded', built.package?.items[0].unitPrice === 0.333);
check('tier comes from the server, not the draft', buildPackage('premium', draftPackage({ tier: 'budget' })).package?.tier === 'premium');

const lying = buildPackage(
  'standard',
  draftPackage({ subtotal: 1, items: [draftItem({ price: 999999 }), draftItem({ name: 'Grout', price: -5 })] }),
);
check('model-sent item prices are ignored', lying.package?.items.every((item) => item.price === 1));
check('model-sent subtotal is ignored', lying.package?.subtotal === 2);
check('unknown draft fields are not copied through', lying.ok && !('extra' in buildPackage('standard', { ...draftPackage(), extra: 1 }).package));

const labour = buildLabour({ daysMin: 2, daysMax: 3, totalMin: 900.004, totalMax: 1350, basis: '1 tiler' });
check('labour range builds and totals round to cents', labour.ok && labour.labour.totalMin === 900);

// ── Validation ─────────────────────────────────────────────────────────────

section('Validation rejects bad shapes (tier fails, never half-written)');

const rejects = [
  ['missing title', draftPackage({ title: undefined })],
  ['blank tagline', draftPackage({ tagline: '   ' })],
  ['assumptions not an array', draftPackage({ assumptions: 'none' })],
  ['empty items', draftPackage({ items: [] })],
  ['31 items', draftPackage({ items: Array.from({ length: 31 }, () => draftItem()) })],
  ['negative quantityValue', draftPackage({ items: [draftItem({ quantityValue: -1 })] })],
  ['quantityValue as a string', draftPackage({ items: [draftItem({ quantityValue: '3' })] })],
  ['NaN unitPrice', draftPackage({ items: [draftItem({ unitPrice: NaN })] })],
  ['Infinity unitPrice', draftPackage({ items: [draftItem({ unitPrice: Infinity })] })],
  ['unknown priceSource', draftPackage({ items: [draftItem({ priceSource: 'guess' })] })],
  ['javascript: url', draftPackage({ items: [draftItem({ url: 'javascript:alert(1)' })] })],
  ['retailer missing (must be explicit null)', draftPackage({ items: [draftItem({ retailer: undefined })] })],
  ['bad priceCheckedAt', draftPackage({ items: [draftItem({ priceCheckedAt: 'yesterday' })] })],
  ['an item that is not an object', draftPackage({ items: [draftItem(), 'tile'] })],
  ['10,000-char name', draftPackage({ items: [draftItem({ name: 'A'.repeat(10000) })] })],
  ['subtotal over $100M', draftPackage({ items: [draftItem({ quantityValue: 1000000, unitPrice: 1000 })] })],
  ['null draft', null],
];
for (const [label, draft] of rejects) {
  const outcome = buildPackage('budget', draft);
  check('rejects ' + label, outcome.ok === false && outcome.package === undefined);
}
check('accepts null retailer and url (nothing found)', buildPackage('budget', draftPackage({ items: [draftItem({ retailer: null, url: null, priceSource: 'ai_estimate' })] })).ok);
check('labour with min > max is rejected', !buildLabour({ daysMin: 4, daysMax: 2, totalMin: 1, totalMax: 2, basis: 'x' }).ok);
check('labour with negative total is rejected', !buildLabour({ daysMin: 1, daysMax: 2, totalMin: -1, totalMax: 2, basis: 'x' }).ok);

// ── Price cache keys ───────────────────────────────────────────────────────

section('Price cache keys');

check('product key normalises case and punctuation', productKey('Porcelain Tile, 12x24"', 'sq ft') === productKey('porcelain  tile 12x24', 'Sq Ft'));
check('product key separates units', productKey('Tile', 'sq ft') !== productKey('Tile', 'box'));
check('zip3 takes the first three digits', zip3('07030') === '070' && zip3(' 94105-1234') === '941');
check('zip3 of no ZIP is the national bucket', zip3('') === '' && zip3(null) === '' && zip3('ABC') === '');

// ── Full run with the fake provider ────────────────────────────────────────

section('Search budget (ESTIMATE_MAX_SEARCHES_PER_TIER)');

// One proposal item per estimated line cost, all priced "per each" so the
// cost is just estimatedUnitPrice. Item i searches for "item i".
function costedItems(costs) {
  return costs.map((cost, index) => ({
    name: 'Item ' + index,
    explanation: 'Test line.',
    quantity: '1 each',
    quantityValue: 1,
    quantityUnit: 'each',
    searchQuery: 'item ' + index,
    estimatedUnitPrice: cost,
  }));
}

// A pricer whose cache knows only `cachedIndices` and whose search finds
// nothing, recording which queries were sent.
function pricerHarness({ maxSearches, cachedIndices = [] }) {
  const queries = [];
  const cachedKeys = cachedIndices.map((index) => productKey('Item ' + index, 'each'));
  const priceCache = {
    lookup: async (key) =>
      cachedKeys.includes(key) ? { unitPrice: 1, retailer: 'Cache Store', url: null, checkedAt: '2026-10-10' } : null,
    store: async () => {},
  };
  const search = async (query) => {
    queries.push(query);
    return [];
  };
  const { priceItems } = createPricer({ priceCache, search, logger: createLogger(), maxSearches });
  const run = (items) => priceItems(items, { zip: '', extractPrices: async () => [] });
  return { queries, run };
}

{
  const { queries, run } = pricerHarness({ maxSearches: 3 });
  const { items, searches } = await run(costedItems([10, 80, 30, 80, 5, 60, 20]));
  check('cap respected: 7 uncached lines, 3 searches', searches === 3 && queries.length === 3);
  check('the most expensive lines are searched (80, 80, 60)', queries.join(',') === 'item 1,item 3,item 5', queries.join(','));
  check('lines over the cap fall back to ai_estimate', [0, 2, 4, 6].every((index) => items[index].priceSource === 'ai_estimate'));
}

{
  const { queries, run } = pricerHarness({ maxSearches: 2 });
  await run(costedItems([50, 50, 50, 50]));
  check('equal costs: ties keep the proposal order', queries.join(',') === 'item 0,item 1', queries.join(','));
}

{
  const { queries, run } = pricerHarness({ maxSearches: 3, cachedIndices: [1, 3] });
  const { items, searches } = await run(costedItems([10, 80, 30, 80, 5, 60, 20]));
  check('cached lines do not count against the cap', searches === 3 && queries.join(',') === 'item 2,item 5,item 6', queries.join(','));
  check('cached lines are still priced from the cache', items[1].priceSource === 'cache' && items[3].priceSource === 'cache');
}

section('Full runEstimate with the fake provider');

{
  const { tables, context, config } = setup();
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  const result = resultOf(row);

  check('status done, no error', row.status === 'done' && row.error === null, row.status + ' ' + row.error);
  check('attempts 1 and last_attempt_at set by the claim', row.attempts === 1 && row.last_attempt_at instanceof Date);
  check('result header: contractVersion 1, hasPhotos false, photoNotes null',
    result.contractVersion === 1 && result.hasPhotos === false && result.photoNotes === null);
  check('all three tiers done', doneCount(result) === 3);
  const allValid = ['budget', 'standard', 'premium'].every((tier) => {
    const pkg = result.tiers[tier].package;
    const sum = Math.round(pkg.items.reduce((total, item) => total + item.price, 0) * 100) / 100;
    return pkg.tier === tier && pkg.subtotal === sum && pkg.items.every((item) => item.priceSource === 'ai_estimate');
  });
  check('every package is valid and its subtotal adds up', allValid);
  check('budget < standard < premium', result.tiers.budget.package.subtotal < result.tiers.standard.package.subtotal
    && result.tiers.standard.package.subtotal < result.tiers.premium.package.subtotal);
  check('labour present (from the standard call)', result.labour && result.labour.daysMin <= result.labour.daysMax);
  check('cost log: model fake, zero tokens and searches',
    row.model === 'fake' && row.tokens_in === 0 && row.tokens_out === 0 && row.searches === 0);
  const tile = result.tiers.standard.package.items[0];
  check('quantities scale with the geometry (132 sq ft = 120 + 10% waste)', tile.quantityValue === 132 && tile.quantity === '132 sq ft');
}

{
  const { tables, context, config } = setup({ rows: [pendingRow({ length: 4, width: 3, height: null, unit: 'm' })] });
  await runEstimate('req-1', { context, config });
  const result = resultOf(tables.estimate_requests[0]);
  const items = result.tiers.budget.package.items;
  check('metric job: quantities in m², no paint line without a height',
    items[0].quantityUnit === 'm²' && !items.some((item) => item.quantityUnit === 'gal'));
}

// ── Photos ─────────────────────────────────────────────────────────────────

section('Photos');

{
  const files = { 'file-1': { type: 'image/jpeg', bytes: Buffer.from('jpeg bytes') } };
  const { tables, context, config } = setup({ rows: [pendingRow({ photos: ['file-1'] })], files });
  await runEstimate('req-1', { context, config });
  const result = resultOf(tables.estimate_requests[0]);
  check('with a photo: hasPhotos true and photoNotes filled', result.hasPhotos === true && typeof result.photoNotes === 'string');
}

{
  const files = { 'file-1': { type: 'application/pdf', bytes: Buffer.from('%PDF') } };
  const { tables, context, config } = setup({ rows: [pendingRow({ photos: ['file-1'] })], files });
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  check('unusable photo fails the request with the photos message', row.status === 'failed' && row.error === USER_MESSAGES.photos);
}

// Every photo must have been uploaded by the request's user_created. A refusal
// must also come before any file is opened and before any tier is started.
{
  const jpeg = { type: 'image/jpeg', bytes: Buffer.from('jpeg bytes') };
  const files = {
    mine: jpeg,
    theirs: { ...jpeg, uploadedBy: 'someone-else' },
    ownerless: { ...jpeg, uploadedBy: null },
  };

  // Keys are set so the request with no owner (not a fake-provider user) gets
  // past provider selection to the photo check. Nothing is ever fetched.
  const env = { GEMINI_API_KEY: GEMINI_KEY, TAVILY_API_KEY: TAVILY_KEY };

  for (const [label, overrides] of [
    ["someone else's photo", { photos: ['theirs'] }],
    ["own photo plus someone else's", { photos: ['mine', 'theirs'] }],
    ['photo that does not exist', { photos: ['missing'] }],
    ['photo with no uploaded_by', { photos: ['ownerless'] }],
    ['ownerless photo on a request with no user_created', { photos: ['ownerless'], user_created: null }],
  ]) {
    const { tables, context, config, assetReads } = setup({ rows: [pendingRow(overrides)], files, env });
    await runEstimate('req-1', { context, config });
    const row = tables.estimate_requests[0];
    check('rejected: ' + label,
      row.status === 'failed' && row.error === USER_MESSAGES.photos && row.result === null && assetReads.length === 0,
      JSON.stringify({ status: row.status, error: row.error, assetReads }));
  }

  const { tables, context, config, assetReads } = setup({ rows: [pendingRow({ photos: ['mine'] })], files });
  await runEstimate('req-1', { context, config });
  check('accepted: own photo', tables.estimate_requests[0].status === 'done' && assetReads.join() === 'mine');
}

{
  const { tables, context, config } = setup({ rows: [pendingRow({ photos: JSON.stringify([]) })] });
  await runEstimate('req-1', { context, config });
  check('photos stored as JSON text "[]" are parsed (non-Postgres drivers)', resultOf(tables.estimate_requests[0]).hasPhotos === false);
}

// ── The claim ──────────────────────────────────────────────────────────────

section('The claim refuses what it must');

{
  const freshClaim = new Date(Date.now() - 10 * 1000);
  const { tables, context, config } = setup({ rows: [pendingRow({ attempts: 1, last_attempt_at: freshClaim })] });
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  check('fresh claim held by another run → no-op', row.attempts === 1 && row.result === null && row.status === 'pending');
}

{
  const { tables, context, config } = setup({ rows: [pendingRow({ status: 'done', result: '{"kept":true}' })] });
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  check('non-pending row → untouched', row.attempts === 0 && row.result === '{"kept":true}');
}

{
  const stale = new Date(Date.now() - 600 * 1000);
  const { tables, context, config } = setup({ rows: [pendingRow({ attempts: 3, last_attempt_at: stale })] });
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  check('attempts at the max → untouched (left for the sweeper to fail)', row.attempts === 3 && row.status === 'pending' && row.result === null);
}

{
  const stale = new Date(Date.now() - 600 * 1000);
  const { tables, context, config } = setup({ rows: [pendingRow({ attempts: 1, last_attempt_at: stale })] });
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  check('stale claim → reclaimed and finished', row.attempts === 2 && row.status === 'done');
}

{
  const { database, config } = setup({ rows: [pendingRow({ attempts: 1, last_attempt_at: new Date(Date.now() - 600 * 1000) })] });
  const first = await claimRow(database, 'req-1', config);
  const second = await claimRow(database, 'req-1', config);
  check('claimRow returns the claimed attempt number, then null', first === 2 && second === null, first + ' ' + second);
}

{
  // The load fails after a successful claim: the failure is written through
  // the fenced writer.
  const { tables, context, config } = setup({
    beforeRead: (table) => {
      if (table === 'estimate_requests') throw new Error('connection reset');
    },
  });
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  check('load failure after the claim → failed with the generic message', row.status === 'failed' && row.error === USER_MESSAGES.generic);
}

{
  // Same, but a newer run claimed in between: the stale run's failure must
  // not overwrite the newer run's row.
  const rows = [pendingRow()];
  const { context, config } = setup({
    rows,
    beforeRead: (table) => {
      if (table !== 'estimate_requests') return;
      rows[0].attempts = 2;
      throw new Error('connection reset');
    },
  });
  await runEstimate('req-1', { context, config });
  check('load failure after being superseded → the failure is fenced out', rows[0].status === 'pending' && rows[0].error === null);
}

{
  const { tables, context, config } = setup({ rows: [] });
  await runEstimate('missing', { context, config });
  check('missing row → returns quietly', tables.estimate_requests.length === 0);
}

{
  const { tables, context, config } = setup();
  await Promise.all([runEstimate('req-1', { context, config }), runEstimate('req-1', { context, config })]);
  check('two simultaneous runs → exactly one claims', tables.estimate_requests[0].attempts === 1);
}

// ── Retry ──────────────────────────────────────────────────────────────────

section('Retry keeps finished tiers');

{
  const keptBudget = buildPackage('budget', draftPackage({ title: 'Kept from attempt 1' })).package;
  const previous = {
    contractVersion: 1,
    hasPhotos: false,
    photoNotes: null,
    tiers: {
      budget: { status: 'done', package: keptBudget },
      standard: { status: 'failed', error: USER_MESSAGES.tierFailed },
      premium: { status: 'pending' },
    },
    labour: null,
  };
  const stale = new Date(Date.now() - 600 * 1000);
  const { tables, context, config } = setup({
    rows: [pendingRow({ attempts: 1, last_attempt_at: stale, result: JSON.stringify(previous), tokens_in: 100, tokens_out: 40, searches: 6 })],
  });
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  const result = resultOf(row);
  check('done tier from attempt 1 is kept untouched', result.tiers.budget.package.title === 'Kept from attempt 1');
  check('failed and pending tiers rerun to done', result.tiers.standard.status === 'done' && result.tiers.premium.status === 'done');
  check('labour arrives with the rerun standard tier', result.labour !== null);
  check('cost log adds to earlier attempts', row.tokens_in === 100 && row.tokens_out === 40 && row.searches === 6);
}

{
  const started = startResult({ contractVersion: 1, tiers: { standard: { status: 'failed', error: 'x' } }, labour: { daysMin: 1 } }, false);
  check('labour is dropped when its standard tier will rerun', started.labour === null && started.tiers.standard.status === 'pending');
  check('a previous result of another version is ignored', doneCount(startResult({ contractVersion: 2, tiers: { budget: { status: 'done' } } }, false)) === 0);
}

// ── Concurrent writes ──────────────────────────────────────────────────────

section('Concurrent tier writes do not clobber each other');

{
  // Control: two unserialised UPDATEs where the first is slowest. The older
  // snapshot lands last and wins, which is the bug the queue prevents.
  const { tables, database } = setup({ updateDelay: (_table, n) => (n === 0 ? 30 : 0) });
  await Promise.all([
    database('estimate_requests').where({ id: 'req-1' }).update({ result: 'older' }),
    database('estimate_requests').where({ id: 'req-1' }).update({ result: 'newer' }),
  ]);
  check('control: the stub really does reorder unserialised writes', tables.estimate_requests[0].result === 'older');
}

{
  const { tables, database } = setup({ updateDelay: (_table, n) => (n === 0 ? 30 : 0) });
  const writer = createRowWriter(database, 'req-1', 0);
  await Promise.all([writer.saveResult({ n: 1 }), writer.saveResult({ n: 2 })]);
  check('the writer lands snapshots in order (newest wins)', JSON.parse(tables.estimate_requests[0].result).n === 2);
}

{
  // A full run where earlier UPDATEs are slower than later ones.
  const { tables, database, context, config } = setup({ updateDelay: (table, n) => (table === 'estimate_requests' ? Math.max(0, 25 - n * 5) : 0) });
  await runEstimate('req-1', { context, config });
  const counts = database.updates.map((row) => (row.result ? doneCount(resultOf(row)) : 0));
  const neverBackwards = counts.every((count, index) => index === 0 || count >= counts[index - 1]);
  check('stored done-tier count never goes backwards across writes', neverBackwards, counts.join(','));
  check('final row holds all three tiers', doneCount(resultOf(tables.estimate_requests[0])) === 3);
}

{
  // Fencing: once a newer run has claimed (attempts moved on), this run's
  // writes are no-ops instead of overwriting the newer run's work.
  const { tables, database } = setup();
  const writer = createRowWriter(database, 'req-1', 1);
  tables.estimate_requests[0].attempts = 2;
  const held = await writer.saveResult({ stale: true });
  check('a superseded run cannot write', held === false && tables.estimate_requests[0].result === null);
}

// ── Misconfiguration ───────────────────────────────────────────────────────

section('Misconfigured provider fails safely');

for (const [label, env, logNeedle] of [
  ['missing GEMINI_API_KEY', { TAVILY_API_KEY: TAVILY_KEY }, 'GEMINI_API_KEY'],
  ['missing TAVILY_API_KEY', { GEMINI_API_KEY: GEMINI_KEY }, 'TAVILY_API_KEY'],
  ['unknown provider', { ESTIMATE_PROVIDER: 'openai', GEMINI_API_KEY: GEMINI_KEY, TAVILY_API_KEY: TAVILY_KEY }, 'openai'],
  ['ESTIMATE_PROVIDER=fake for a real user', { ESTIMATE_PROVIDER: 'fake' }, 'fake'],
]) {
  const { tables, logger, context, config } = setup({ rows: [pendingRow({ user_created: REAL_USER })], env });
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  check(label + ' → failed with the generic "unavailable" message', row.status === 'failed' && row.error === USER_MESSAGES.unavailable);
  check(label + ' → log names the setting at fault', logger.lines.some((line) => line.includes(logNeedle)));
  check(label + ' → no key value in the logs', !logger.lines.some((line) => line.includes(GEMINI_KEY) || line.includes(TAVILY_KEY)));
}

{
  const { tables, context, config } = setup({ rows: [pendingRow({ length: 0 })] });
  await runEstimate('req-1', { context, config });
  check('bad dimensions → failed with the bad-input message', tables.estimate_requests[0].error === USER_MESSAGES.badInput);
}

// ── Gemini + Tavily with mocked fetch ──────────────────────────────────────

section('Gemini + Tavily path (mocked fetch)');

const GEMINI_ENV = { GEMINI_API_KEY: GEMINI_KEY, TAVILY_API_KEY: TAVILY_KEY };
const TILE_URL = 'https://www.example-store.com/porcelain-tile';
const TIERS_IN_PROMPT = { budget: 'BUDGET tier', standard: 'STANDARD tier', premium: 'PREMIUM tier' };
const USAGE = { promptTokenCount: 100, candidatesTokenCount: 50, thoughtsTokenCount: 10 };

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const geminiAnswer = (json) =>
  jsonResponse({ candidates: [{ content: { parts: [{ text: JSON.stringify(json) }] }, finishReason: 'STOP' }], usageMetadata: USAGE });

// Two items per tier: the tile search finds a price, the grout search finds
// nothing, so one line is web_search and the other falls back to ai_estimate.
function proposalFor(tier, schema, overrides = {}) {
  const proposal = {
    title: tier[0].toUpperCase() + tier.slice(1),
    tagline: 'A ' + tier + ' package',
    assumptions: ['10% waste included'],
    items: [
      { name: 'Porcelain tile ' + tier, explanation: 'Floor tile.', quantityValue: 132, quantityUnit: 'sq ft',
        quantity: '132 sq ft', searchQuery: 'porcelain tile price', estimatedUnitPrice: 4, price: 1 },
      { name: 'Grout ' + tier, explanation: 'Sanded grout.', quantityValue: 2, quantityUnit: 'bag',
        quantity: '2 bag', searchQuery: 'grout bag price', estimatedUnitPrice: 15 },
    ],
    ...overrides,
  };
  if (schema.properties.labour) proposal.labour = { daysMin: 2, daysMax: 3, totalMin: 900, totalMax: 1400, basis: '1 tiler' };
  if (schema.properties.photoNotes) proposal.photoNotes = 'Old vinyl floor, sound subfloor.';
  return proposal;
}

/**
 * Install a fetch mock. `geminiFor(tier, schema)` decides each proposal
 * response; pricing calls and Tavily are answered the same way every time.
 * Returns the list of captured calls.
 */
function mockFetch({ geminiFor = (tier, schema) => geminiAnswer(proposalFor(tier, schema)) } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, headers: init.headers, body, hasSignal: init.signal instanceof AbortSignal });

    if (url === 'https://api.tavily.com/search') {
      const results = body.query.includes('porcelain')
        ? [{ title: 'Porcelain tile', url: TILE_URL, content: 'Porcelain tile $2.99 per sq ft', score: 0.9 }]
        : [];
      return jsonResponse({ query: body.query, results });
    }

    const schema = body.generationConfig.responseJsonSchema;
    if (schema.properties.prices) {
      // Answer every product id with the tile price.
      const ids = [...body.contents[0].parts[0].text.matchAll(/Product id (\d+)/g)].map((match) => Number(match[1]));
      return geminiAnswer({ prices: ids.map((id) => ({ id, found: true, unitPrice: 2.99, retailer: 'Example Store', url: TILE_URL })) });
    }

    const prompt = body.contents[0].parts[0].text;
    const tier = Object.keys(TIERS_IN_PROMPT).find((name) => prompt.includes(TIERS_IN_PROMPT[name]));
    return geminiFor(tier, schema);
  };
  return calls;
}

const realFetch = globalThis.fetch;

{
  const { tables, logger, context, config } = setup({ rows: [pendingRow({ user_created: REAL_USER })], env: GEMINI_ENV });
  const calls = mockFetch();
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  const result = resultOf(row);
  const standard = result.tiers.standard.package;

  check('status done with three tiers', row.status === 'done' && doneCount(result) === 3, logger.lines.join(' | '));
  const geminiCalls = calls.filter((call) => call.url.includes('generativelanguage'));
  check('calls the default model gemini-3.8-flash', geminiCalls.every((call) => call.url.includes('/models/gemini-3.8-flash:generateContent')));
  check('Gemini key only in the x-goog-api-key header, never the URL',
    geminiCalls.every((call) => call.headers['x-goog-api-key'] === GEMINI_KEY && !call.url.includes(GEMINI_KEY)));
  check('structured output requested as application/json',
    geminiCalls.every((call) => call.body.generationConfig.responseMimeType === 'application/json'));
  check('Tavily key sent as a bearer token',
    calls.filter((call) => call.url.includes('tavily')).every((call) => call.headers.Authorization === 'Bearer ' + TAVILY_KEY));
  check('every fetch has a timeout signal', calls.every((call) => call.hasSignal));
  check('ZIP appended to the search query as a hint', calls.some((call) => call.body.query === 'porcelain tile price 07030'));
  check('found price → web_search with the result URL', standard.items[0].priceSource === 'web_search' && standard.items[0].url === TILE_URL);
  check('server computes price = round2(132 × 2.99) = 394.68, ignoring the model price', standard.items[0].price === 394.68);
  check('nothing found → ai_estimate, no retailer or url', standard.items[1].priceSource === 'ai_estimate' && standard.items[1].url === null);
  check('subtotal 394.68 + 30 = 424.68', standard.subtotal === 424.68);
  check('labour from the standard call only', result.labour?.basis === '1 tiler'
    && geminiCalls.filter((call) => call.body.generationConfig.responseJsonSchema.properties.labour).length === 1);
  check('searches counted: 2 items × 3 tiers', row.searches === 6);
  check('tokens summed: 6 calls × 100 in, × (50 + 10 thinking) out', row.tokens_in === 600 && row.tokens_out === 360);
  check('model recorded', row.model === 'gemini-3.8-flash');
  check('found prices written to price_cache (one per tier product)', tables.price_cache.length === 3
    && tables.price_cache.every((entry) => entry.zip3 === '070' && entry.unit_price === 2.99));
  check('no key in any log line', !logger.lines.some((line) => line.includes(GEMINI_KEY) || line.includes(TAVILY_KEY)));

  // Second estimate for the same products and area: the tile price comes
  // from the cache, so only the grout is searched.
  tables.estimate_requests.push(pendingRow({ id: 'req-2', user_created: REAL_USER }));
  mockFetch();
  await runEstimate('req-2', { context, config });
  const second = tables.estimate_requests[1];
  const tile = resultOf(second).tiers.budget.package.items[0];
  check('repeat estimate: cached price used (priceSource cache)', tile.priceSource === 'cache' && tile.unitPrice === 2.99 && tile.url === TILE_URL);
  check('repeat estimate: only uncached items searched', second.searches === 3);
}

{
  // The model names a URL that wasn't in the search results.
  const { tables, context, config } = setup({ rows: [pendingRow({ user_created: REAL_USER })], env: GEMINI_ENV });
  mockFetch();
  const honestFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.generationConfig?.responseJsonSchema.properties.prices) {
      return geminiAnswer({ prices: [{ id: 0, found: true, unitPrice: 1.5, retailer: 'Made Up', url: 'https://invented.example/tile' }] });
    }
    return honestFetch(url, init);
  };
  await runEstimate('req-1', { context, config });
  const item = resultOf(tables.estimate_requests[0]).tiers.budget.package.items[0];
  check('a URL not among the search results is not trusted → ai_estimate', item.priceSource === 'ai_estimate' && item.unitPrice === 4);
}

{
  const { tables, context, config } = setup({ rows: [pendingRow({ user_created: REAL_USER })], env: GEMINI_ENV });
  mockFetch({
    geminiFor: (tier, schema) =>
      tier === 'premium' ? jsonResponse({ error: { code: 500, message: 'internal' } }, 500) : geminiAnswer(proposalFor(tier, schema)),
  });
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  const result = resultOf(row);
  check('one tier failing (HTTP 500) leaves the others done',
    result.tiers.premium.status === 'failed' && result.tiers.budget.status === 'done' && result.tiers.standard.status === 'done');
  check('failed tier carries the user-safe message, status still done',
    result.tiers.premium.error === USER_MESSAGES.tierFailed && row.status === 'done' && row.error === null);
}

{
  const { tables, context, config } = setup({ rows: [pendingRow({ user_created: REAL_USER })], env: GEMINI_ENV });
  mockFetch({
    geminiFor: (tier, schema) =>
      tier === 'budget'
        ? geminiAnswer(proposalFor(tier, schema, { items: [{ ...proposalFor(tier, schema).items[1], quantityValue: -5 }] }))
        : geminiAnswer(proposalFor(tier, schema)),
  });
  await runEstimate('req-1', { context, config });
  const result = resultOf(tables.estimate_requests[0]);
  check('an invalid model response (negative quantity) fails just that tier',
    result.tiers.budget.status === 'failed' && !('package' in result.tiers.budget) && result.tiers.premium.status === 'done');
}

{
  const { tables, context, config } = setup({ rows: [pendingRow({ user_created: REAL_USER })], env: GEMINI_ENV });
  mockFetch({ geminiFor: () => jsonResponse({ error: { code: 429, message: 'quota' } }, 429) });
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  check('all tiers failing → status failed with the user-safe message',
    row.status === 'failed' && row.error === USER_MESSAGES.allTiersFailed);
  check('labour stays null when standard failed', resultOf(row).labour === null);
}

{
  const { tables, context, config } = setup({ rows: [pendingRow({ user_created: REAL_USER })], env: GEMINI_ENV });
  mockFetch({
    geminiFor: (tier, schema) =>
      jsonResponse({ candidates: [{ content: { parts: [{ text: JSON.stringify(proposalFor(tier, schema)).slice(0, 40) }] }, finishReason: 'MAX_TOKENS' }], usageMetadata: USAGE }),
  });
  await runEstimate('req-1', { context, config });
  const row = tables.estimate_requests[0];
  check('truncated output (MAX_TOKENS) fails the tiers, tokens still logged', row.status === 'failed' && row.tokens_in === 300);
}

{
  // A newer run claims between this run's claim and its first write: no tier
  // may start, so not a single model or search call is made.
  const rows = [pendingRow({ user_created: REAL_USER })];
  const { logger, context, config } = setup({
    rows,
    env: GEMINI_ENV,
    beforeRead: (table) => {
      if (table === 'estimate_requests') rows[0].attempts = 2;
    },
  });
  const calls = mockFetch();
  await runEstimate('req-1', { context, config });
  check('superseded before the first write → no tiers run, nothing spent', calls.length === 0 && rows[0].result === null);
  check('superseded run logs the take-over', logger.lines.some((line) => line.includes('taken over')));
}

section('Heartbeat');

{
  let touches = 0;
  const writer = {
    touch: async () => {
      touches++;
      return true;
    },
  };
  const heartbeat = startHeartbeat(writer, { intervalMs: 5, logger: createLogger(), requestId: 'req-1' });
  await waitFor(() => touches >= 3);
  heartbeat.stop();
  const touchesAtStop = touches;
  await sleep(30);
  check('beats repeatedly while running', touchesAtStop >= 3);
  check('stop() ends the beating', touches === touchesAtStop && heartbeat.lost === false);
}

{
  let touches = 0;
  const logger = createLogger();
  const writer = {
    touch: async () => {
      touches++;
      return false;
    },
  };
  const heartbeat = startHeartbeat(writer, { intervalMs: 5, logger, requestId: 'req-1' });
  await waitFor(() => heartbeat.lost);
  await sleep(30);
  heartbeat.stop();
  check('a beat that finds the claim lost sets `lost` and stops beating', heartbeat.lost && touches === 1);
  check('the lost claim is logged', logger.lines.some((line) => line.includes('heartbeat found the claim taken over')));
}

{
  let touches = 0;
  const writer = {
    touch: async () => {
      touches++;
      throw new Error('database busy');
    },
  };
  const heartbeat = startHeartbeat(writer, { intervalMs: 5, logger: createLogger(), requestId: 'req-1' });
  await waitFor(() => touches >= 2);
  heartbeat.stop();
  check('a failed beat is not a lost claim; beating continues', touches >= 2 && heartbeat.lost === false);
}

{
  // Fake timers: the worker asks for its real 30 s interval, but the test
  // runs each beat every 5 ms, and Gemini answers slowly, so beats happen
  // mid-run. Every interval started must be cleared by the end.
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const requested = [];
  const live = new Set();
  globalThis.setInterval = (callback, ms) => {
    requested.push(ms);
    const timer = realSetInterval(callback, 5);
    live.add(timer);
    return timer;
  };
  globalThis.clearInterval = (timer) => {
    live.delete(timer);
    realClearInterval(timer);
  };

  try {
    const { tables, database, context, config } = setup({ rows: [pendingRow({ user_created: REAL_USER })], env: GEMINI_ENV });
    mockFetch();
    const quickFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      await sleep(20);
      return quickFetch(url, init);
    };
    await runEstimate('req-1', { context, config });
    const beats = database.updatedFields.filter((fields) => fields.length === 1 && fields[0] === 'last_attempt_at');
    check('worker asks for a 30 s heartbeat', requested.length === 1 && requested[0] === 30000, requested.join(','));
    check('heartbeats refresh the claim during a slow run', beats.length > 0 && tables.estimate_requests[0].status === 'done');
    check('the heartbeat is cleared when the run ends', live.size === 0);

    const failing = setup({ rows: [pendingRow({ length: 0 })] });
    await runEstimate('req-1', { context: failing.context, config: failing.config });
    check('the heartbeat is cleared when the run fails', failing.tables.estimate_requests[0].status === 'failed' && live.size === 0);
  } finally {
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
  }
}

globalThis.fetch = realFetch;

// ── Action registration ────────────────────────────────────────────────────

section('Action hook');

{
  const { tables, context, config } = setup();
  const actions = {};
  registerWorker({ action: (event, handler) => (actions[event] = handler) }, context, config);
  const returned = actions['estimate_requests.items.create']?.({ key: 'req-1' });
  check('registers estimate_requests.items.create', typeof actions['estimate_requests.items.create'] === 'function');
  check('handler returns at once without waiting for the estimate', returned === undefined && tables.estimate_requests[0].status === 'pending');
  const finished = await waitFor(() => tables.estimate_requests[0].status === 'done');
  check('the estimate completes in the background', finished, context.logger.lines.join(' | '));
}

// ── Summary ────────────────────────────────────────────────────────────────

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
