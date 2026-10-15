// SnapQuote — estimate-requests sweeper unit tests (docs/BACKEND.md step 4)
//
// Runs the real sweeper against a tiny in-memory stand-in for knex and a fake
// runEstimate() that records its calls. No server, no network, no database:
//
//   node scripts/test-estimate-sweeper.mjs
//
// What this proves is which rows each tick touches: left alone, retried, or
// given up on. It can't prove the SQL knex generates is what Postgres expects,
// or that the worker's claim is race-safe; those need the devbox.
//
// Exits non-zero on any failure, so it can gate a commit or CI later.

import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const sweeperPath = join(here, '..', 'directus', 'extensions', 'estimate-requests', 'sweeper.js');

// Importing sweeper.js also loads the real worker.js, which only defines
// functions, so nothing runs at import. The real runEstimate is never called:
// every test builds its tick with createSweeper() and a recording fake.
const { createSweeper, registerSweeper } = await import(pathToFileURL(sweeperPath).href);

// ── In-memory knex stand-in ──────────────────────────────────────────────────
// Covers only the builder calls sweeper.js makes: where (column/value,
// column/operator/value, or a callback for a parenthesised group), orWhere,
// whereNull, select, orderBy, limit, update, and `await` to run a select.
// Clauses follow SQL precedence: AND binds tighter than OR.

function createFakeDatabase(rows) {
  const queries = [];
  const database = (table) => new FakeQuery(rows, queries, table);
  return { database, rows, queries };
}

class FakeQuery {
  constructor(rows, queries, table) {
    this.rows = rows;
    this.queries = queries;
    this.table = table;
    this.clauses = [];
    this.columns = null;
    this.sortColumn = null;
    this.sortDirection = 'asc';
    this.maxRows = Infinity;
  }

  where(...args) {
    this.clauses.push({ joiner: 'and', test: toTest(args) });
    return this;
  }

  orWhere(...args) {
    this.clauses.push({ joiner: 'or', test: toTest(args) });
    return this;
  }

  whereNull(column) {
    this.clauses.push({ joiner: 'and', test: (row) => row[column] === null });
    return this;
  }

  select(...columns) {
    this.columns = columns;
    return this;
  }

  orderBy(column, direction = 'asc') {
    this.sortColumn = column;
    this.sortDirection = direction;
    return this;
  }

  limit(count) {
    this.maxRows = count;
    return this;
  }

  matches(row) {
    return matchesClauses(this.clauses, row);
  }

  async update(patch) {
    const hits = this.rows.filter((row) => this.matches(row));
    hits.forEach((row) => Object.assign(row, patch));
    this.queries.push({ kind: 'update', patch, count: hits.length });
    return hits.length;
  }

  // Makes `await query` run it as a select, as knex does.
  then(resolve, reject) {
    return this.runSelect().then(resolve, reject);
  }

  async runSelect() {
    let hits = this.rows.filter((row) => this.matches(row));
    if (this.sortColumn) {
      const sign = this.sortDirection === 'desc' ? -1 : 1;
      hits.sort((a, b) => sign * (toComparable(a[this.sortColumn]) - toComparable(b[this.sortColumn])));
    }
    hits = hits.slice(0, this.maxRows);
    this.queries.push({ kind: 'select', count: hits.length });
    return hits.map((row) => pick(row, this.columns));
  }
}

// where(fn) → a group; where(col, value) → equality; where(col, op, value).
function toTest(args) {
  if (typeof args[0] === 'function') {
    const group = new FakeQuery([], [], null);
    args[0].call(group, group);
    return (row) => group.matches(row);
  }
  if (args.length === 2) return (row) => compare(row[args[0]], '=', args[1]);
  return (row) => compare(row[args[0]], args[1], args[2]);
}

// Splits the clause list at each OR; the row matches if any AND-run is all true.
function matchesClauses(clauses, row) {
  const runs = [];
  for (const clause of clauses) {
    if (clause.joiner === 'or' || runs.length === 0) runs.push([]);
    runs[runs.length - 1].push(clause.test);
  }
  if (runs.length === 0) return true;
  return runs.some((run) => run.every((test) => test(row)));
}

// SQL semantics: any comparison against NULL is false.
function compare(left, operator, right) {
  if (left === null || left === undefined) return false;
  const a = toComparable(left);
  const b = toComparable(right);
  switch (operator) {
    case '=': return a === b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
    default: throw new Error(`fake database: unsupported operator ${operator}`);
  }
}

function toComparable(value) {
  return value instanceof Date ? value.getTime() : value;
}

function pick(row, columns) {
  if (!columns || columns.length === 0) return { ...row };
  return Object.fromEntries(columns.map((column) => [column, row[column]]));
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

const CONFIG = { maxAttempts: 3, staleAfterSeconds: 120, sweepBatchSize: 5 };
const GAVE_UP_MESSAGE = "We couldn't finish this estimate. Please try again.";

function secondsAgo(seconds) {
  return new Date(Date.now() - seconds * 1000);
}

// A row as the worker leaves it. Defaults: pending, created 10 min ago, never
// attempted, so it's "never started and old" unless a test overrides that.
function row(id, overrides = {}) {
  return {
    id,
    status: 'pending',
    attempts: 0,
    last_attempt_at: null,
    date_created: secondsAgo(600),
    error: null,
    ...overrides,
  };
}

function createFakeLogger() {
  const lines = { debug: [], info: [], warn: [], error: [] };
  const record = (level) => (...args) => lines[level].push(args.map(String).join(' '));
  return {
    lines,
    debug: record('debug'),
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
  };
}

// Default fake: resolves at once and records which ids it was asked to run.
function createFakeRunEstimate(behaviour = async () => {}) {
  const calls = [];
  const runEstimate = async (requestId, options) => {
    calls.push({ requestId, options });
    return behaviour(requestId);
  };
  return { runEstimate, calls };
}

// One sweeper over the given rows, with handles on everything it touched.
function setup(rows, { config = CONFIG, behaviour } = {}) {
  const db = createFakeDatabase(rows);
  const logger = createFakeLogger();
  const fake = createFakeRunEstimate(behaviour);
  const context = { database: db.database, logger };
  const tick = createSweeper({ context, config, runEstimate: fake.runEstimate });
  return { tick, db, logger, calls: fake.calls, context };
}

function calledIds(calls) {
  return calls.map((call) => call.requestId);
}

// ── Harness ──────────────────────────────────────────────────────────────────

let pass = 0;
let fail = 0;

function check(label, condition, detail = '') {
  if (condition) pass++;
  else fail++;
  const verdict = condition ? 'PASS' : 'FAIL';
  console.log(`  [${verdict}] ${label}${detail ? `\n          → ${detail}` : ''}`);
}

function sameList(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

// ── Tests ────────────────────────────────────────────────────────────────────

console.log('\n— Registration —');
{
  const registered = [];
  const hooks = { schedule: (cron, handler) => registered.push({ cron, handler }) };
  registerSweeper(hooks, { database: () => {}, logger: createFakeLogger() }, CONFIG);
  check('registers one schedule hook', registered.length === 1);
  check("runs every minute ('* * * * *')", registered[0]?.cron === '* * * * *');
  check('handler is a function', typeof registered[0]?.handler === 'function');
}

console.log('\n— Rows left alone —');
{
  const fresh = row('fresh', { date_created: secondsAgo(30) });
  const running = row('running', { attempts: 1, last_attempt_at: secondsAgo(30) });
  const { tick, calls, logger } = setup([fresh, running]);
  await tick();
  check('fresh pending row (created 30 s ago) is not retried', !calledIds(calls).includes('fresh'));
  check('row with a fresh claim (30 s ago) is not retried', !calledIds(calls).includes('running'));
  check('both still pending', fresh.status === 'pending' && running.status === 'pending');
  check('an idle tick logs no info line', logger.lines.info.length === 0,
    logger.lines.info.join(' | '));
}
{
  const done = row('done', { status: 'done', attempts: 1, last_attempt_at: secondsAgo(900) });
  const failed = row('failed', { status: 'failed', attempts: 3, last_attempt_at: secondsAgo(900), error: 'earlier' });
  const doneExhausted = row('done-exhausted', { status: 'done', attempts: 3, last_attempt_at: secondsAgo(900) });
  const { tick, calls } = setup([done, failed, doneExhausted]);
  await tick();
  check('done/failed rows are never retried', calls.length === 0, `calls: ${calledIds(calls)}`);
  check('done row stays done, no error written', done.status === 'done' && done.error === null);
  check('failed row keeps its original error', failed.status === 'failed' && failed.error === 'earlier');
  check('done row with attempts used up is not re-failed', doneExhausted.status === 'done' && doneExhausted.error === null);
}

console.log('\n— Stuck rows retried —');
{
  const neverStarted = row('never-started');
  const stale = row('stale', { attempts: 1, last_attempt_at: secondsAgo(300) });
  const { tick, calls, logger, context } = setup([neverStarted, stale]);
  await tick();
  check('never-started row older than the cutoff is retried', calledIds(calls).includes('never-started'));
  check('row with a stale claim is retried', calledIds(calls).includes('stale'));
  check('runEstimate gets { context, config }',
    calls[0]?.options?.context === context && calls[0]?.options?.config === CONFIG);
  check('retried rows are not touched by the sweeper itself',
    neverStarted.status === 'pending' && stale.status === 'pending' && stale.attempts === 1);
  check('info line reports the work', logger.lines.info.some((line) => line.includes('retried 2')),
    logger.lines.info.join(' | '));
}
{
  // Seven stuck rows, inserted out of order; only the oldest five go this tick.
  const ages = { a: 400, b: 900, c: 300, d: 800, e: 500, f: 700, g: 600 };
  const rows = Object.entries(ages).map(([id, age]) => row(id, { date_created: secondsAgo(age) }));
  const { tick, calls } = setup(rows);
  await tick();
  check('batch size respected (5 of 7)', calls.length === 5, `calls: ${calls.length}`);
  check('oldest first', sameList(calledIds(calls), ['b', 'd', 'f', 'g', 'e']),
    `order: ${calledIds(calls)}`);
}
{
  // Each fake run takes a few ms; record how many overlap.
  let inFlight = 0;
  let maxInFlight = 0;
  const behaviour = async () => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight--;
  };
  const { tick, calls } = setup([row('s1'), row('s2'), row('s3')], { behaviour });
  await tick();
  check('runs are sequential, never in parallel', calls.length === 3 && maxInFlight === 1,
    `calls: ${calls.length}, max in flight: ${maxInFlight}`);
}

console.log('\n— Exhausted rows given up on —');
{
  const exhausted = row('exhausted', { attempts: 3, last_attempt_at: secondsAgo(300) });
  const lastRunning = row('last-running', { attempts: 3, last_attempt_at: secondsAgo(30) });
  const { tick, calls, db, logger } = setup([exhausted, lastRunning]);
  await tick();
  check('exhausted stale row is marked failed', exhausted.status === 'failed');
  check('with the user-safe message', exhausted.error === GAVE_UP_MESSAGE, String(exhausted.error));
  check('exhausted row is not retried', !calledIds(calls).includes('exhausted'));
  check('exhausted row whose last attempt is still running is left alone',
    lastRunning.status === 'pending' && lastRunning.error === null);
  check('…and is not retried either', !calledIds(calls).includes('last-running'));
  check('give-up is a single UPDATE', db.queries.filter((query) => query.kind === 'update').length === 1);
  check('info line reports the work', logger.lines.info.some((line) => line.includes('failed 1')),
    logger.lines.info.join(' | '));
}

console.log('\n— Overlap and errors —');
{
  // The first tick's run hangs until released, so a second tick fires mid-run.
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const { tick, calls, logger } = setup([row('slow')], { behaviour: () => gate });
  const first = tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  check('overlapping tick is skipped (no second run)', calls.length === 1, `calls: ${calls.length}`);
  check('skip is logged at debug', logger.lines.debug.some((line) => line.includes('skipping')));
  release();
  await first;
  await tick();
  check('next tick after the first finishes runs normally', calls.length === 2, `calls: ${calls.length}`);
}
{
  const behaviour = async (requestId) => {
    if (requestId === 'bad') throw new Error('boom');
  };
  const { tick, calls, logger } = setup(
    [row('bad', { date_created: secondsAgo(900) }), row('good')],
    { behaviour },
  );
  let threw = false;
  try {
    await tick();
  } catch {
    threw = true;
  }
  check('a rejecting runEstimate does not reject the tick', !threw);
  check('the rest of the batch still runs', sameList(calledIds(calls), ['bad', 'good']),
    `calls: ${calledIds(calls)}`);
  check('the rejection is logged as an error', logger.lines.error.some((line) => line.includes('bad')));
}
{
  // The database itself failing: the tick logs it and the guard is released.
  const logger = createFakeLogger();
  const database = () => {
    throw new Error('connection refused');
  };
  const fake = createFakeRunEstimate();
  const tick = createSweeper({ context: { database, logger }, config: CONFIG, runEstimate: fake.runEstimate });
  let threw = false;
  try {
    await tick();
    await tick();
  } catch {
    threw = true;
  }
  check('a database error does not reject the tick', !threw);
  check('it is logged as an error on every tick (guard released)', logger.lines.error.length === 2,
    `errors: ${logger.lines.error.length}`);
  check('the overlap guard did not swallow the second tick', logger.lines.debug.length === 0);
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
