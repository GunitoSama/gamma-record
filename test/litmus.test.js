import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { normalizeDeposit, normalizeEvent, normalizeSpent, scanEvents, snapshot, withRetry } from '../src/litmus/chain.js';
import { run } from '../src/litmus/cli.js';
import { computeMetrics, dailySeries, formatReport, readLabel, withoutWallets } from '../src/litmus/metrics.js';
import { buildSite } from '../src/litmus/page.js';
import { openLitmusStore } from '../src/litmus/store.js';
import { gammaToUsd, pick, toBig } from '../src/litmus/units.js';

const USD = 1_000_000_000n;

// Stand-ins shaped like what the chain library returns.
const codec = (json) => ({ toJSON: () => json, toString: () => String(json) });
const key = (...args) => ({ args: args.map(codec) });
const chainEvent = (method, fields) => ({
  section: 'subtensorModule',
  method,
  data: Object.assign(Object.values(fields).map(codec), { names: Object.keys(fields) }),
});

function fakeApi({ block = 9_653_000, deposits = [], spent = [], enabled = [], eventsByBlock = {}, past = {} } = {}) {
  const storage = (d, sp, en) => ({
    gammaDeposits: { entries: async () => d.map((x) => [key(x.netuid, x.hotkey), codec({ coldkey: x.coldkey, balance: x.balance, dailySpendCap: null })]) },
    gammaSpent: { entries: async () => sp.map((x) => [key(x.netuid, x.service, x.hotkey), codec(x.amount)]) },
    subnetGammaEnabled: { entries: async () => en.map(([netuid, on]) => [key(netuid), codec(on)]) },
  });
  const at = {
    query: {
      subtensorModule: {
        gammaDeposits: { entries: async () => deposits.map((d) => [key(d.netuid, d.hotkey), codec({ coldkey: d.coldkey, balance: d.balance, dailySpendCap: null })]) },
        gammaSpent: { entries: async () => spent.map((s) => [key(s.netuid, s.service, s.hotkey), codec(s.amount)]) },
        subnetGammaEnabled: { entries: async () => enabled.map(([netuid, on]) => [key(netuid), codec(on)]) },
      },
      timestamp: { now: async () => codec(1796470000000) },
    },
  };
  const atBlock = (n) => ({
    query: {
      // A past block has Gamma storage only if the test supplied a reading for it.
      subtensorModule: past[n] ? storage(past[n].deposits, past[n].spent, past[n].enabled ?? []) : { somethingElse: {} },
      timestamp: { now: async () => codec(1794000000000 + n) },
      system: { events: async () => (eventsByBlock[n] ?? []).map((event) => ({ event })) },
    },
  });
  return {
    rpc: {
      chain: {
        getFinalizedHead: async () => '0xhead',
        getHeader: async (hash) => ({ number: codec(hash === '0xhead' ? block : Number(String(hash).slice(2))) }),
        getBlockHash: async (n) => `0x${n}`,
      },
    },
    at: async (hash) => (hash === '0xhead' ? at : atBlock(Number(hash.slice(2)))),
    disconnect: async () => {},
  };
}

test('amounts are read exactly, whatever form the chain library uses', () => {
  assert.equal(toBig(5), 5n);
  assert.equal(toBig('1,500,000,000'), 1_500_000_000n);
  assert.equal(toBig('0x3b9aca00'), 1_000_000_000n);
  assert.equal(toBig(null), 0n);
  assert.equal(gammaToUsd(2_500_000_000n), 2.5);
  assert.equal(pick({ dailySpendCap: 7 }, 'daily_spend_cap'), 7);
  assert.equal(pick({ daily_spend_cap: 7 }, 'dailySpendCap'), 7);
});

test('raw chain entries become plain rows', () => {
  assert.deepEqual(normalizeDeposit(key(51, '5Hot').args, codec({ coldkey: '5Cold', balance: '0x3b9aca00' })), { netuid: 51, hotkey: '5Hot', coldkey: '5Cold', balance: USD });
  assert.equal(normalizeDeposit(key(51, '5Hot').args, codec(null)), null);
  assert.deepEqual(normalizeSpent(key(51, '5Svc', '5Hot').args, codec(42)), { netuid: 51, service: '5Svc', hotkey: '5Hot', amount: 42n });
});

test('gamma events are recognised and other events ignored', () => {
  const minted = normalizeEvent(chainEvent('GammaMinted', { netuid: 51, coldkey: '5C', hotkey: '5H', daily_spend_cap: null, tao: 10, alpha: 20, value: 10, gamma: 5_000_000_000 }), 100);
  assert.equal(minted.kind, 'GammaMinted');
  assert.equal(minted.coldkey, '5C');
  assert.equal(minted.amount, 5n * USD);

  // Emission-funded gamma is credited on the target subnet, and we keep where the money came from.
  const emission = normalizeEvent(chainEvent('GammaEmissionMinted', { netuid: 44, target: 51, coldkey: '5C', hotkey: '5H', alpha_sold: 1, tao: 1, alpha: 1, value: 1, gamma: 2_000_000_000 }), 101);
  assert.equal(emission.netuid, 51);
  assert.equal(emission.source_netuid, 44);

  const spentEvent = normalizeEvent(chainEvent('GammaSpent', { netuid: 51, hotkey: '5H', service: '5S', amount: 1_000_000_000 }), 102);
  assert.deepEqual([spentEvent.hotkey, spentEvent.service, spentEvent.amount], ['5H', '5S', USD]);

  assert.equal(normalizeEvent({ section: 'balances', method: 'Transfer', data: [] }, 1), null);
  assert.equal(normalizeEvent(chainEvent('StakeAdded', { netuid: 1 }), 1), null);
});

test('snapshot reads deposits, spending and which subnets accept gamma', async () => {
  const api = fakeApi({
    deposits: [{ netuid: 51, hotkey: '5H1', coldkey: '5C1', balance: 3_000_000_000 }],
    spent: [{ netuid: 51, service: '5S', hotkey: '5H1', amount: 7_000_000_000 }, { netuid: 51, service: '5S', hotkey: '5H2', amount: 0 }],
    enabled: [[51, true], [64, true], [3, false]],
  });
  const snap = await snapshot(api);
  assert.equal(snap.block, 9_653_000);
  assert.deepEqual(snap.enabled, [51, 64]);
  assert.equal(snap.deposits.length, 1);
  assert.equal(snap.spent.length, 1, 'zero spending rows are dropped');
});

test('a chain without gamma storage gives a clear message', async () => {
  const api = fakeApi();
  const at = await api.at('0xhead');
  delete at.query.subtensorModule.gammaSpent;
  await assert.rejects(() => snapshot(api), /Storage "gammaSpent" not found.*gammaDeposits/);
});

// Three subnets with different revenue quality.
function scenario() {
  const deposits = [];
  const spent = [];
  const events = [];
  // SN51: 24 separate wallets, each spending $100 on two different days.
  for (let i = 0; i < 24; i += 1) {
    deposits.push({ netuid: 51, hotkey: `h51-${i}`, coldkey: `c51-${i}`, balance: 10n * USD });
    spent.push({ netuid: 51, service: 'svc51', hotkey: `h51-${i}`, amount: 100n * USD });
    events.push({ block: 9_470_000, kind: 'GammaMinted', netuid: 51, coldkey: `c51-${i}`, hotkey: `h51-${i}`, service: null, amount: 110n * USD, source_netuid: null, tao: 1n });
    events.push({ block: 9_470_100, kind: 'GammaSpent', netuid: 51, coldkey: null, hotkey: `h51-${i}`, service: 'svc51', amount: 50n * USD, source_netuid: null, tao: 0n });
    events.push({ block: 9_490_000, kind: 'GammaSpent', netuid: 51, coldkey: null, hotkey: `h51-${i}`, service: 'svc51', amount: 50n * USD, source_netuid: null, tao: 0n });
  }
  // SN80: one wallet with two hotkeys is 95% of spending.
  deposits.push({ netuid: 80, hotkey: 'h80-a', coldkey: 'whale', balance: 0n }, { netuid: 80, hotkey: 'h80-b', coldkey: 'whale', balance: 0n }, { netuid: 80, hotkey: 'h80-c', coldkey: 'small', balance: 0n });
  spent.push({ netuid: 80, service: 'svc80', hotkey: 'h80-a', amount: 500n * USD }, { netuid: 80, service: 'svc80', hotkey: 'h80-b', amount: 450n * USD }, { netuid: 80, service: 'svc80', hotkey: 'h80-c', amount: 50n * USD });
  events.push({ block: 9_480_000, kind: 'GammaMinted', netuid: 80, coldkey: 'whale', hotkey: 'h80-a', service: null, amount: 950n * USD, source_netuid: null, tao: 1n });
  events.push({ block: 9_480_001, kind: 'GammaSpent', netuid: 80, coldkey: null, hotkey: 'h80-a', service: 'svc80', amount: 500n * USD, source_netuid: null, tao: 0n });
  // SN22: all spending comes from a wallet whose gamma was paid for by another subnet's emissions.
  deposits.push({ netuid: 22, hotkey: 'h22', coldkey: 'insider', balance: 0n });
  spent.push({ netuid: 22, service: 'svc22', hotkey: 'h22', amount: 300n * USD });
  events.push({ block: 9_481_000, kind: 'GammaEmissionMinted', netuid: 22, coldkey: 'insider', hotkey: 'h22', service: null, amount: 300n * USD, source_netuid: 44, tao: 0n });
  events.push({ block: 9_481_001, kind: 'GammaSpent', netuid: 22, coldkey: null, hotkey: 'h22', service: 'svc22', amount: 300n * USD, source_netuid: null, tao: 0n });
  return { snap: { block: 9_653_000, hash: '0xhead', ts: 1796470000000, enabled: [22, 51, 64, 80], deposits, spent }, events };
}

test('revenue quality separates broad demand, one dominant wallet and emission-funded spending', () => {
  const { snap, events } = scenario();
  const report = computeMetrics(snap, events);
  const sn = Object.fromEntries(report.subnets.map((s) => [s.netuid, s]));

  assert.equal(sn[51].spentUsd, 2400);
  assert.equal(sn[51].payers, 24);
  assert.equal(sn[51].repeatRate, 1);
  assert.equal(sn[51].read.text, 'Broad, repeat demand');

  assert.equal(sn[80].payers, 2, 'two hotkeys of one wallet count as one payer');
  assert.equal(sn[80].topPayerShare, 0.95);
  assert.equal(sn[80].read.text, 'One wallet dominates');

  assert.equal(sn[22].emissionFundedSpendShare, 1);
  assert.equal(sn[22].read.text, 'Mostly paid from emissions');

  assert.equal(sn[64].spentUsd, 0);
  assert.equal(sn[64].read.text, 'Too early to tell');

  assert.equal(report.totals.spentUsd, 3700);
  assert.equal(report.totals.payers, 27);
  assert.equal(report.subnets[0].netuid, 51, 'sorted by spending');
});

test('without history, the history-only numbers are unknown, not zero', () => {
  const { snap } = scenario();
  const report = computeMetrics(snap, []);
  const sn51 = report.subnets.find((s) => s.netuid === 51);
  assert.equal(sn51.repeatRate, null);
  assert.equal(sn51.emissionFundedSpendShare, null);
  assert.equal(sn51.read.text, 'Broad demand');
  assert.match(formatReport(report), /History not loaded yet/);
  assert.match(formatReport(report), /SN51 +\$2,400 +24 +4% +— +Broad demand/);
  assert.doesNotMatch(formatReport(report), /From emissions/, 'the emissions column only shows with full history');
});

test('a closed deposit still counts its past payer once history names the owner', () => {
  const snap = { block: 1, hash: '0x', ts: 0, enabled: [9], deposits: [], spent: [{ netuid: 9, service: 's', hotkey: 'h1', amount: 200n * USD }, { netuid: 9, service: 's', hotkey: 'h2', amount: 200n * USD }] };
  const events = [
    { block: 5, kind: 'GammaMinted', netuid: 9, coldkey: 'same', hotkey: 'h1', service: null, amount: 200n * USD, source_netuid: null, tao: 1n },
    { block: 6, kind: 'GammaMinted', netuid: 9, coldkey: 'same', hotkey: 'h2', service: null, amount: 200n * USD, source_netuid: null, tao: 1n },
  ];
  assert.equal(computeMetrics(snap, []).subnets[0].payers, 2);
  assert.equal(computeMetrics(snap, []).subnets[0].unknownOwnerPayers, 2);
  assert.match(formatReport(computeMetrics(snap, [])), /SN9 +\$400 +2\* /);
  assert.equal(computeMetrics(snap, events).subnets[0].payers, 1);
});

test('labels follow the thresholds', () => {
  const base = { spentUsd: 5000, payers: 30, topPayerShare: 0.2, repeatRate: 0.5, emissionFundedSpendShare: 0 };
  assert.equal(readLabel(base).tone, 'good');
  assert.equal(readLabel({ ...base, repeatRate: 0.1 }).text, 'Mixed');
  assert.equal(readLabel({ ...base, payers: 3 }).text, 'Very few payers');
  assert.equal(readLabel({ ...base, unknownOwnerPayers: 20 }).text, 'Payer count unconfirmed');
  assert.equal(readLabel({ ...base, spentUsd: 20 }).text, 'Too early to tell');
});

test('the store keeps snapshots and history, and history scanning resumes', async () => {
  const store = openLitmusStore(':memory:');
  const { snap } = scenario();
  store.saveSnapshot(snap);
  store.saveSnapshot(snap); // saving the same block twice does not duplicate
  const back = store.latestSnapshot();
  assert.equal(back.deposits.length, snap.deposits.length);
  assert.equal(back.spent.reduce((t, r) => t + r.amount, 0n), snap.spent.reduce((t, r) => t + r.amount, 0n));
  assert.equal(store.snapshotCount(), 1);

  const api = fakeApi({ eventsByBlock: { 12: [chainEvent('GammaSpent', { netuid: 51, hotkey: 'h', service: 's', amount: 1_000_000_000 })], 17: [chainEvent('GammaMinted', { netuid: 51, coldkey: 'c', hotkey: 'h', daily_spend_cap: null, tao: 1, alpha: 1, value: 1, gamma: 2_000_000_000 })] } });
  await scanEvents(api, { from: 10, to: 14, batch: 3, onBatch: async (b) => store.saveEvents(b) });
  assert.deepEqual(store.eventRange(), { from: 10, to: 14 });
  assert.equal(store.events().length, 1);
  await scanEvents(api, { from: 13, to: 20, batch: 4, onBatch: async (b) => store.saveEvents(b) }); // overlaps on purpose
  assert.deepEqual(store.eventRange(), { from: 10, to: 20 });
  assert.deepEqual(store.events().map((e) => [e.block, e.kind, e.amount]), [[12, 'GammaSpent', USD], [17, 'GammaMinted', 2n * USD]]);
  store.close();
});

test('the command line saves a snapshot and prints the scoreboard', async () => {
  const { snap } = scenario();
  const api = fakeApi({
    deposits: snap.deposits.map((d) => ({ ...d, balance: d.balance.toString() })),
    spent: snap.spent.map((s) => ({ ...s, amount: s.amount.toString() })),
    enabled: snap.enabled.map((n) => [n, true]),
  });
  const out = [];
  const dbPath = `/tmp/litmus-test-${process.pid}.db`;
  await run(['snapshot'], { log: (line) => out.push(line), connectImpl: async () => api, dbPath });
  assert.match(out[0], /Saved block 9653000: 28 deposits, 28 spending records, 4 subnets accept Gamma/);
  assert.match(out.join('\n'), /SN80 +\$1,000 +2 +95%/);

  const report = [];
  await run(['report', '--json'], { log: (line) => report.push(line), dbPath });
  assert.equal(JSON.parse(report[0]).totals.payers, 27);
  const { rmSync } = await import('node:fs');
  rmSync(dbPath, { force: true });
});

test('daily readings show who came back and who owned a deposit that was later closed', () => {
  const day = (block, spentRows, deposits) => ({ block, hash: `0x${block}`, ts: block, enabled: [7], deposits, spent: spentRows.map(([hotkey, usd]) => ({ netuid: 7, service: 'svc', hotkey, amount: BigInt(usd) * USD })) });
  const open = [{ netuid: 7, hotkey: 'a1', coldkey: 'alice', balance: 0n }, { netuid: 7, hotkey: 'a2', coldkey: 'alice', balance: 0n }, { netuid: 7, hotkey: 'b1', coldkey: 'bob', balance: 0n }];
  const series = [
    day(7200, [['a1', 100]], open),
    day(14400, [['a1', 100], ['b1', 50]], open),
    day(21600, [['a1', 100], ['a2', 80], ['b1', 50]], []), // every deposit has been closed by now
  ];
  const report = computeMetrics(series.at(-1), [], series);
  const sn = report.subnets[0];
  assert.equal(sn.payers, 2, 'owners come from the older readings');
  assert.equal(sn.unknownOwnerPayers, 0);
  assert.equal(sn.repeatPayers, 1, 'alice paid on two days (through two keys); bob on one');
  assert.equal(sn.repeatRate, 0.5);
  assert.match(formatReport(report), /from 3 daily readings/);
});

test('two readings on the same day do not count as two days', () => {
  const snaps = [{ block: 0 }, { block: 7200 }, { block: 14400 }, { block: 15000 }];
  assert.deepEqual(dailySeries(snaps).map((s) => s.block), [0, 7200, 15000]);
  assert.deepEqual(dailySeries([{ block: 5 }]).map((s) => s.block), [5]);
  assert.deepEqual(dailySeries([{ block: 5 }, { block: 9 }]).map((s) => s.block), [5, 9]);
});

test('a rate limit from the public node is waited out, other errors are not', async () => {
  const waits = [];
  let calls = 0;
  const result = await withRetry(async () => {
    calls += 1;
    if (calls < 3) throw new Error('-32004: Historical work rate limit exceeded: {"reason":"budget_exhausted"}');
    return 'ok';
  }, { sleep: async (ms) => waits.push(ms) });
  assert.equal(result, 'ok');
  assert.deepEqual(waits, [15000, 30000]);
  await assert.rejects(() => withRetry(async () => { throw new Error('boom'); }, { sleep: async () => {} }), /boom/);
});

test('history takes one reading per day, skips days before gamma, and can be rerun', async () => {
  const START = 9_460_000;
  const dep = [{ netuid: 7, hotkey: 'h', coldkey: 'c', balance: '1000000000' }];
  const past = {
    [START + 7200]: { deposits: dep, spent: [] }, // gamma live, running total not there yet
    [START + 14400]: { deposits: dep, spent: [{ netuid: 7, service: 's', hotkey: 'h', amount: '150000000000' }] },
    [START + 21600]: { deposits: dep, spent: [{ netuid: 7, service: 's', hotkey: 'h', amount: '300000000000' }] },
  };
  const api = fakeApi({ block: START + 25_000, past, deposits: dep, spent: [{ netuid: 7, service: 's', hotkey: 'h', amount: '300000000000' }], enabled: [[7, true]] });
  const dbPath = `/tmp/litmus-history-${process.pid}.db`;
  const out = [];
  const opts = { log: (line) => out.push(line), connectImpl: async () => api, dbPath, sleep: async () => {} };
  await run(['history'], opts);
  assert.match(out[0], /4 to load, 0 already saved/);
  assert.match(out[1], /before Gamma existed, skipped/);
  assert.match(out.join('\n'), /\$300 spent to date/);
  assert.match(out.join('\n'), /SN7 +\$300 +1 +100% +100%/);

  out.length = 0;
  await run(['history'], opts);
  assert.match(out[0], /1 to load, 3 already saved/, 'only the day without gamma is tried again');
  const { rmSync } = await import('node:fs');
  for (const suffix of ['', '-wal', '-shm']) rmSync(dbPath + suffix, { force: true });
});

test('the public site shows totals and never a wallet address', () => {
  const snap = (block, usdSpent) => ({ block, hash: `0x${block}`, ts: 1794000000000 + block * 12000, enabled: [51, 64], deposits: [{ netuid: 51, hotkey: 'HOTKEYSECRET', coldkey: 'COLDKEYSECRET', balance: 5n * USD }], spent: [{ netuid: 51, service: 'SERVICESECRET', hotkey: 'HOTKEYSECRET', amount: BigInt(usdSpent) * USD }] });
  const series = [snap(7200, 100), snap(14400, 250), snap(21600, 400)];
  const files = buildSite(computeMetrics(series.at(-1), [], series), series, { baseUrl: 'https://example.test' });
  const feed = JSON.parse(files['feed.json']);
  assert.equal(feed.totals.spentUsd, 400);
  assert.equal(feed.subnets[0].name, 'Lium');
  assert.equal(feed.subnets[0].repeatPayerShare, 1);
  assert.deepEqual(feed.trend.map((p) => p.spentUsd), [100, 250, 400]);
  assert.match(files['index.html'], /SN51<\/span>Lium/);
  assert.match(files['llms.txt'], /https:\/\/example\.test\/feed\.json/);
  for (const content of Object.values(files)) assert.doesNotMatch(content, /SECRET/);
});

test('each subnet gets its own page, and a week of readings produces findings', () => {
  const snap = (i) => ({ block: 7200 * (i + 1), hash: '0x', ts: Date.UTC(2026, 10, 20 + i), enabled: [51, 64], deposits: [], spent: [{ netuid: 51, service: 's', hotkey: 'a', amount: BigInt(100 * (i + 1)) * USD }, { netuid: 64, service: 's', hotkey: 'b', amount: 50n * USD }].concat(i === 8 ? [{ netuid: 75, service: 's', hotkey: 'c', amount: 20n * USD }] : []) });
  const series = Array.from({ length: 9 }, (_, i) => snap(i));
  const files = buildSite(computeMetrics(series.at(-1), [], series), series);
  assert.match(files['sn/51.html'], /SN51 Lium/);
  assert.match(files['sn/51.html'], /\$900/);
  const feed = JSON.parse(files['feed.json']);
  assert.match(feed.thisWeek[0], /\$720 was spent in the last 7 days/);
  assert.match(feed.thisWeek[1], /SN51 Lium took in the most: \$700/);
  assert.ok(feed.thisWeek.some((line) => /First spending seen this week on SN75 Hippius/.test(line)));
  assert.ok(!feed.thisWeek.some((line) => /No new spending/.test(line)), 'small subnets are not called out as quiet');
  const short = buildSite(computeMetrics(series[2], [], series.slice(0, 3)), series.slice(0, 3));
  assert.deepEqual(JSON.parse(short['feed.json']).thisWeek, []);
});

test('spending by owner wallets of subnets that pay emissions here is split from outside money', () => {
  const deposits = [
    { netuid: 51, hotkey: 'hkOwner3', coldkey: 'ownerOf3', balance: 0n },
    { netuid: 51, hotkey: 'hkAlice', coldkey: 'alice', balance: 5n * USD },
    { netuid: 64, hotkey: 'hkBob', coldkey: 'bob', balance: 0n },
  ];
  const spent = [
    { netuid: 51, service: 'svc', hotkey: 'hkOwner3', amount: 750n * USD },
    { netuid: 51, service: 'svc', hotkey: 'hkAlice', amount: 250n * USD },
    { netuid: 64, service: 'svc', hotkey: 'hkBob', amount: 200n * USD },
  ];
  const snap = { block: 100, hash: '0x1', ts: Date.UTC(2026, 11, 8), enabled: [51, 64], deposits, spent, routes: [{ source: 3, target: 51, coldkey: 'ownerOf3' }] };
  const report = computeMetrics(snap);
  const sn = Object.fromEntries(report.subnets.map((s) => [s.netuid, s]));
  assert.equal(sn[51].emissionSpentUsd, 750);
  assert.equal(sn[51].outsideSpentUsd, 250);
  assert.equal(sn[51].outsidePayers, 1);
  assert.equal(sn[51].emissionFundedSpendShare, 0.75);
  assert.equal(sn[51].read.text, 'Mostly paid from emissions');
  assert.equal(sn[64].emissionSpentUsd, 0);
  assert.equal(sn[64].outsideSpentUsd, 200);
  assert.equal(report.totals.outsideSpentUsd, 450);
  assert.equal(report.totals.emissionSpentUsd, 750);

  // An arrangement seen only in an earlier reading still counts.
  const later = { ...snap, block: 200, routes: [] };
  assert.equal(computeMetrics(later, [], [snap, later]).totals.emissionSpentUsd, 750);

  // Readings saved before this was recorded leave the split unknown, never zero.
  const old = { ...snap, routes: undefined };
  assert.equal(computeMetrics(old).totals.outsideSpentUsd, null);
  assert.equal(computeMetrics(old).subnets[0].emissionSpentUsd, null);

  // Saved and loaded again, the arrangement survives.
  const store = openLitmusStore(':memory:');
  store.saveSnapshot(snap);
  assert.deepEqual(store.loadSnapshot(100).routes, snap.routes);
  store.close();

  const site = buildSite(report, [snap]);
  const feed = JSON.parse(site['feed.json']);
  assert.equal(feed.totals.outsideSpentUsd, 450);
  assert.equal(feed.subnets.find((s) => s.netuid === 51).emissionShare, 0.75);
  assert.match(site['spending.html'], /\$450<\/b><small>outside money/);
  assert.match(site['index.html'], /Its author holds TAO/);
  assert.match(site['sn/51.html'], /\$750 of that \(75%\) was paid by other subnets/);
  assert.doesNotMatch(site['index.html'], /ownerOf3/);
});

test('the site shows purchases once one is approved, and labels spending as Gamma only', () => {
  const snap = { block: 100, hash: '0x1', ts: Date.UTC(2026, 11, 8), enabled: [64], deposits: [{ netuid: 64, hotkey: 'h', coldkey: 'c', balance: 0n }], spent: [{ netuid: 64, service: 's', hotkey: 'h', amount: 200n * USD }], routes: [] };
  const report = computeMetrics(snap);
  const draft = { publish: false, date: '2026-12-09', service: 'Chutes', netuid: 64, rail: 'Gamma', paidUsd: 2.11, arrived: true, chargeMatched: true, finding: 'DRAFTONLY' };
  const none = buildSite(report, [snap], { receipts: [draft] });
  assert.equal(none['purchases.html'], undefined, 'no receipts page until one is approved');
  assert.doesNotMatch(none['index.html'], /purchases\.html|DRAFTONLY/);
  assert.match(none['index.html'], /Gamma payments only/);
  assert.match(none['sn/64.html'], /not a subnet's total revenue/);
  assert.match(none['method.html'], /Problems and fixes/);
  assert.match(none['index.html'], /anthony@subnetledger\.com/);

  const live = buildSite(report, [snap], { receipts: [draft, { ...draft, publish: true, finding: 'Credit showed in 30 seconds' }] });
  assert.match(live['purchases.html'], /Credit showed in 30 seconds/);
  assert.doesNotMatch(live['purchases.html'], /DRAFTONLY/);
  assert.match(live['index.html'], /Latest purchases/);
  assert.match(live['sn/64.html'], /Our purchases/);
  assert.match(live['method.html'], /href="purchases\.html"/);
});

test('a slip in the hand-written purchases file never breaks the site', () => {
  const snap = { block: 100, hash: '0x1', ts: Date.UTC(2026, 11, 8), enabled: [64], deposits: [{ netuid: 64, hotkey: 'h', coldkey: 'c', balance: 0n }], spent: [{ netuid: 64, service: 's', hotkey: 'h', amount: 200n * USD }], routes: [] };
  const report = computeMetrics(snap);
  const good = { publish: true, date: '2026-12-09', service: 'Chutes', netuid: 64, finding: 'GOODONE' };
  const slips = [null, 'text', { publish: true, service: 'NODATE' }, { publish: true, date: 'Dec 9', service: 'BADDATE' }, { publish: true, date: '2026-12-09' }];
  const site = buildSite(report, [snap], { receipts: [...slips, good] });
  assert.match(site['purchases.html'], /GOODONE/);
  assert.doesNotMatch(site['purchases.html'], /NODATE|BADDATE/);
  for (const notAList of [{ publish: true }, 'oops', null]) {
    const empty = buildSite(report, [snap], { receipts: notAList ?? undefined });
    assert.equal(empty['purchases.html'], undefined);
    assert.match(empty['index.html'], /first round of purchases/);
  }
  assert.match(site['method.html'], /own test purchases are paid in Gamma/);
  assert.doesNotMatch(site['method.html'], /revenue operations|terms before buying/);
  assert.doesNotMatch(site['index.html'] + site['llms.txt'] + site['feed.json'], /who really pays|We pay, we publish/i);
});

test('our own test-purchase wallet can be left out of every number', () => {
  const day = (n, ourSpend, theirSpend) => ({ block: 100 + n, hash: `0x${n}`, ts: Date.UTC(2026, 11, 8 + n), enabled: [22],
    deposits: [{ netuid: 22, hotkey: 'ourHot', coldkey: 'ourCold', balance: 5n * USD }, { netuid: 22, hotkey: 'theirHot', coldkey: 'theirCold', balance: 0n }],
    spent: [{ netuid: 22, service: 's', hotkey: 'ourHot', amount: ourSpend * USD }, { netuid: 22, service: 's', hotkey: 'theirHot', amount: theirSpend * USD }], routes: [] });
  const series = [day(0, 0n, 100n), day(1, 50n, 150n)];
  const latest = series.at(-1);

  const all = buildSite(computeMetrics(latest, [], series), series);
  assert.equal(JSON.parse(all['feed.json']).totals.spentUsd, 200);
  assert.match(all['method.html'], /they are included in these numbers/);

  // Either address is enough: the wallet itself, or the hotkey it spends with.
  for (const keys of [['ourCold'], ['ourHot']]) {
    const mine = withoutWallets(keys, latest, [], series);
    const site = buildSite(computeMetrics(mine.snapshot, mine.events, mine.series), mine.series, { ownExcluded: true });
    const feed = JSON.parse(site['feed.json']);
    assert.equal(feed.totals.spentUsd, 150);
    assert.equal(feed.totals.payers, 1);
    assert.equal(feed.totals.unspentUsd, 0);
    assert.equal(feed.trend.at(-1).spentUsd, 150);
    assert.equal(feed.ownPurchasesExcluded, true);
    assert.match(site['method.html'], /left out of these numbers/);
    assert.match(site['sn/22.html'], /left out of these numbers/);
    assert.doesNotMatch(Object.values(site).join(''), /ourCold|ourHot/);
  }
  assert.equal(withoutWallets([], latest, [], series).snapshot, latest);

  // The public buyer wallet is shown on the Method page and in the feed, and nowhere else.
  const open = withoutWallets(['ourCold'], latest, [], series);
  const shown = buildSite(computeMetrics(open.snapshot, open.events, open.series), open.series, { ownExcluded: true, ownWallets: ['ourCold'] });
  assert.match(shown['method.html'], /Our buyer wallet is public[^<]*<code[^>]*>ourCold<\/code>/);
  assert.match(shown['method.html'], /No other wallet addresses are published/);
  assert.deepEqual(JSON.parse(shown['feed.json']).ownBuyerWallets, ['ourCold']);
  assert.doesNotMatch(shown['index.html'] + shown['sn/22.html'], /ourCold|ourHot/);
});

test('the chart scale tops out at a round number at or above the largest value', async () => {
  const { niceTop } = await import('../src/litmus/page.js');
  assert.equal(niceTop(220921), 250000);
  assert.equal(niceTop(19160), 20000);
  assert.equal(niceTop(100), 100);
  assert.equal(niceTop(0), 1);
});

test('general findings are shown as findings, not as purchase rows with empty columns', async () => {
  const { buildReceiptsHtml } = await import('../src/litmus/page.js');
  const html = buildReceiptsHtml([
    { publish: true, general: true, date: '2026-12-11', service: 'Buying Gamma (any service)', rail: 'Gamma', finding: 'Fees matter at small sizes.' },
  ]);
  assert.match(html, /What we learned about buying Gamma/);
  assert.match(html, /Fees matter at small sizes\./);
  assert.doesNotMatch(html, /<th>Matched price list<\/th>/);
});

test('demand signals: weekly outside money, outside share, returning buyers and largest-buyer share', async () => {
  const { demandSignals, SIGNAL_LEVELS } = await import('../src/litmus/metrics.js');
  // One reading a day. On SN51 a subnet owner spends $300 a day from emissions and wallet A spends $100 a day of outside money.
  // On SN64 wallet B spends $50 a day, but only in the first week.
  const reading = (n) => ({ block: 100 + n, hash: `0x${n}`, ts: Date.UTC(2026, 10, 19 + n), enabled: [51, 64],
    deposits: [{ netuid: 51, hotkey: 'eHot', coldkey: 'ownerOf3', balance: 0n }, { netuid: 51, hotkey: 'aHot', coldkey: 'A', balance: 0n }, { netuid: 64, hotkey: 'bHot', coldkey: 'B', balance: 0n }],
    spent: [{ netuid: 51, service: 's', hotkey: 'eHot', amount: BigInt(300 * n) * USD }, { netuid: 51, service: 's', hotkey: 'aHot', amount: BigInt(100 * n) * USD }, { netuid: 64, service: 's', hotkey: 'bHot', amount: BigInt(50 * Math.min(n, 6)) * USD }],
    routes: [{ source: 3, target: 51, coldkey: 'ownerOf3' }] });
  const days = (count) => Array.from({ length: count }, (_, n) => reading(n));

  const short = days(15);
  const report = computeMetrics(short.at(-1), [], short);
  const g = report.signals;
  assert.equal(g.historyDays, 14);
  assert.equal(g.outsideWeekUsd, 700); // A only: B stopped after the first week
  assert.deepEqual(g.outsideWeeksUsd, [700, 1000, null, null]); // the week before had A $700 and B $300
  assert.equal(g.outsideShare, Number(((1400 + 300) / (1400 + 300 + 4200)).toFixed(4)));
  assert.equal(g.outsideShareWeek, 0.25);
  assert.deepEqual(g.emissionTopSubnet, { netuid: 51, share: 1 });
  assert.equal(g.returning.measured, false); // two weeks is not enough to say who comes back
  assert.equal(g.returning.wallets, null);
  assert.deepEqual(g.topBuyer, { services: 1, above: 1, lowest: 0.75, highest: 0.75 }); // only SN51 has $1,000 or more
  assert.equal(g.agentBuyersSeen, false);

  // With eight weeks of readings the returning buyers are counted: A bought every week, B in one week only.
  const long = days(SIGNAL_LEVELS.repeatHistoryDays + 1);
  const later = computeMetrics(long.at(-1), [], long).signals;
  assert.equal(later.returning.measured, true);
  assert.equal(later.returning.wallets, 1);
  assert.deepEqual(later.outsideWeeksUsd, [700, 700, 700, 700]);

  // Without any record of emission-funded spending there is nothing to base the signals on.
  const plain = short.map((r) => ({ ...r, routes: [] }));
  assert.equal(computeMetrics(plain.at(-1), [], plain).signals, null);

  // The page shows the panel with its levels labelled as judgment and the disclosure next to it, and never a wallet.
  const site = buildSite(report, short);
  // The full panel lives on the Gamma spending page; the front page keeps the short strip and links to it.
  const html = site['spending.html'];
  assert.match(html, /Gamma demand signals/);
  assert.match(site['index.html'], /<a href="spending\.html#signals">All five signals, explained<\/a>/);
  assert.doesNotMatch(site['index.html'], /Gamma demand signals|Total Gamma spent to date/);
  assert.match(html, /our own judgment, not an industry standard/);
  assert.match(html, /author holds TAO/);
  assert.match(html, /Above \$250,000 a week, 4 weeks in a row/);
  assert.match(html, /Too early to measure/);
  assert.match(html, /Not yet seen/);
  assert.match(html, /14 days of readings so far/);
  // Each signal shows how far it is toward its level, in words and as a bar: $700 of $250,000 is 0% of the way.
  assert.match(html, /class="state low">0% of the way</);
  assert.match(html, /Too early to measure: day 14 of 56/);
  assert.match(html, /0 of 1 subnets there/);
  assert.match(html, /The colours describe Gamma as a whole, not any one subnet/);
  assert.equal(JSON.parse(site['feed.json']).demandSignals.outsideWeekUsd, 700);
  assert.doesNotMatch(html, /aHot|bHot|eHot|ownerOf3/);
  assert.doesNotMatch(buildSite(computeMetrics(plain.at(-1), [], plain), plain)['spending.html'], /Gamma demand signals/);
});

test('demand signals: a week is exactly seven days even when no reading falls exactly a week back', async () => {
  // Readings at odd hours: the money a week ago is read off the line between the readings around that moment,
  // so the weekly figure does not jump when the nearest reading changes.
  const at = (hours, usd) => ({ block: 100 + hours, hash: `0x${hours}`, ts: Date.UTC(2026, 10, 19) + hours * 3600000, enabled: [51],
    deposits: [{ netuid: 51, hotkey: 'eHot', coldkey: 'ownerOf3', balance: 0n }, { netuid: 51, hotkey: 'aHot', coldkey: 'A', balance: 0n }],
    spent: [{ netuid: 51, service: 's', hotkey: 'eHot', amount: 1n * USD }, { netuid: 51, service: 's', hotkey: 'aHot', amount: BigInt(usd) * USD }],
    routes: [{ source: 3, target: 51, coldkey: 'ownerOf3' }] });
  // $100 an hour of outside money throughout.
  const series = [0, 20, 44, 68, 92, 116, 140, 164, 188, 200, 212].map((h) => at(h, h * 100));
  const g = computeMetrics(series.at(-1), [], series).signals;
  assert.equal(Math.round(g.outsideWeekUsd), 168 * 100); // 7 days of $100 an hour, though the nearest reading is 12 hours off
  assert.deepEqual(g.outsideWeeksUsd.slice(1), [null, null, null]);
});

test('search engines get icon files, the site name, a sitemap and a robots file that points to it', () => {
  const snap = { block: 100, hash: '0x1', ts: Date.UTC(2026, 11, 8), enabled: [64], deposits: [{ netuid: 64, hotkey: 'h', coldkey: 'c', balance: 0n }], spent: [{ netuid: 64, service: 's', hotkey: 'h', amount: 200n * USD }], routes: [] };
  const site = buildSite(computeMetrics(snap, [], [snap]), [snap]);
  // Real icon files at fixed addresses on every page, never an icon written into the page itself.
  for (const page of ['index.html', 'method.html', 'sn/64.html', '404.html']) {
    assert.match(site[page], /<link rel="icon" href="\/favicon\.ico" sizes="48x48">/);
    assert.match(site[page], /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png">/);
    assert.doesNotMatch(site[page], /rel="icon" href="data:/);
  }
  for (const file of ['favicon.ico', 'favicon.svg', 'favicon-48.png', 'favicon-96.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png']) assert.ok(existsSync(`assets/${file}`), file);
  // The front page names the site and links the X account.
  const data = JSON.parse(site['index.html'].match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
  assert.equal(data['@graph'][0].name, 'Subnet Ledger');
  const node = (type) => data['@graph'].find((n) => n['@type'] === type);
  assert.deepEqual(node('Organization').sameAs, ['https://x.com/subnetledger']);
  // Answer engines should always see the name next to Bittensor and what is different from raw Gamma data.
  assert.match(node('WebSite').description, /independent buyer's record of Bittensor.*outside money/);
  assert.equal(node('Dataset').distribution[0].contentUrl, 'https://subnetledger.com/feed.json');
  assert.match(site['index.html'], /<meta name="description" content="An independent buyer's record of Bittensor:[^"]*outside money[^"]*">/);
  assert.match(site['llms.txt'], /## What Subnet Ledger adds to raw Gamma data/);
  assert.match(site['llms.txt'], /Paid test purchases/);
  assert.match(site['sitemap.xml'], /<loc>https:\/\/subnetledger\.com\/<\/loc><lastmod>2026-12-08<\/lastmod>/);
  assert.match(site['sitemap.xml'], /<loc>https:\/\/subnetledger\.com\/sn\/64\.html<\/loc>/);
  assert.doesNotMatch(site['sitemap.xml'], /404|index\.html/);
  assert.match(site['robots.txt'], /Sitemap: https:\/\/subnetledger\.com\/sitemap\.xml/);
  assert.equal(JSON.parse(site['site.webmanifest']).name, 'Subnet Ledger');
});

test('IndexNow: the key file is published and only changed pages are sent', async () => {
  const { INDEXNOW_KEY, changedUrls, ping, pingBody } = await import('../src/litmus/indexnow.js');
  const { mkdtempSync, mkdirSync: mk, writeFileSync: put } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: j } = await import('node:path');
  const snap = { block: 100, hash: '0x1', ts: Date.UTC(2026, 11, 8), enabled: [64], deposits: [{ netuid: 64, hotkey: 'h', coldkey: 'c', balance: 0n }], spent: [{ netuid: 64, service: 's', hotkey: 'h', amount: 200n * USD }], routes: [] };
  const site = buildSite(computeMetrics(snap, [], [snap]), [snap]);
  assert.equal(site[`${INDEXNOW_KEY}.txt`], INDEXNOW_KEY);
  assert.match(INDEXNOW_KEY, /^[0-9a-f]{32}$/);
  const write = (dir, files) => { for (const [name, content] of Object.entries(files)) { mk(j(dir, name, '..'), { recursive: true }); put(j(dir, name), content); } };
  const now = mkdtempSync(j(tmpdir(), 'now-'));
  const before = mkdtempSync(j(tmpdir(), 'before-'));
  write(now, site);
  // Nothing online yet: every page in the sitemap, plus the AI guide, is new.
  const all = changedUrls(now, before);
  assert.ok(all.includes('https://subnetledger.com/'));
  assert.ok(all.includes('https://subnetledger.com/sn/64.html'));
  assert.ok(all.includes('https://subnetledger.com/llms.txt'));
  // Same pages online: nothing to send. One page edited: only that one.
  write(before, site);
  assert.deepEqual(changedUrls(now, before), []);
  write(before, { 'method.html': 'older wording' });
  assert.deepEqual(changedUrls(now, before), ['https://subnetledger.com/method.html']);
  assert.deepEqual(pingBody(['https://subnetledger.com/method.html']), { host: 'subnetledger.com', key: INDEXNOW_KEY, keyLocation: `https://subnetledger.com/${INDEXNOW_KEY}.txt`, urlList: ['https://subnetledger.com/method.html'] });
  // Nothing changed: no request at all.
  let calls = 0;
  assert.equal(await ping([], { fetchImpl: async () => { calls += 1; return { status: 200 }; }, log: () => {} }), 0);
  assert.equal(calls, 0);
  assert.equal(await ping(['https://subnetledger.com/'], { fetchImpl: async () => ({ status: 202 }), log: () => {} }), 202);
});

test('facts page: today\'s numbers, how to cite, dataset data, and listed for search engines', () => {
  const snap = { block: 100, hash: '0x1', ts: Date.UTC(2026, 11, 8), enabled: [64], deposits: [{ netuid: 64, hotkey: 'h', coldkey: 'c', balance: 0n }], spent: [{ netuid: 64, service: 's', hotkey: 'h', amount: 200n * USD }], routes: [] };
  const site = buildSite(computeMetrics(snap, [], [snap]), [snap]);
  const page = site['facts.html'];
  assert.match(page, /<title>Facts and how to cite · Subnet Ledger<\/title>/);
  assert.match(page, /Key numbers, as of Dec 8, 2026/);
  assert.match(page, /\$200, on 1 of the 1 subnets that accept Gamma/);
  assert.match(page, /Subnet Ledger, &quot;Gamma spending on Bittensor subnets&quot;, reading of Dec 8, 2026 \(Bittensor block 100\)/);
  assert.match(page, /Gamma payments only/);
  assert.match(page, /href="method\.html">Method</);
  const data = JSON.parse(page.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
  const dataset = data['@graph'].find((n) => n['@type'] === 'Dataset');
  assert.equal(dataset.url, 'https://subnetledger.com/facts.html');
  assert.match(dataset.citation, /block 100/);
  assert.match(site['sitemap.xml'], /<loc>https:\/\/subnetledger\.com\/facts\.html<\/loc>/);
  assert.match(site['sitemap.xml'], /<loc>https:\/\/subnetledger\.com\/spending\.html<\/loc>/);
  assert.match(site['llms.txt'], /## How to cite\n- Subnet Ledger, "Gamma spending on Bittensor subnets"/);
  assert.match(site['index.html'], /href="facts\.html">Facts and how to cite</);
});

test('a purchase with a takeaway shows it first, with the full finding underneath or on the Purchases page', () => {
  const snap = { block: 100, hash: '0x1', ts: Date.UTC(2026, 11, 8), enabled: [64], deposits: [{ netuid: 64, hotkey: 'h', coldkey: 'c', balance: 0n }], spent: [{ netuid: 64, service: 's', hotkey: 'h', amount: 200n * USD }], routes: [] };
  const report = computeMetrics(snap);
  const bought = { publish: true, date: '2026-12-09', service: 'Chutes', netuid: 64, rail: 'Gamma', paidUsd: 2.11, arrived: true, chargeMatched: true, takeaway: 'SHORTLINE', finding: 'LONGDETAIL' };
  const learned = { publish: true, general: true, date: '2026-12-10', service: 'Fees', takeaway: 'FEELINE', finding: 'FEEDETAIL' };
  const plain = { ...bought, date: '2026-12-08', takeaway: undefined, finding: 'NOTAKEAWAY' };
  const site = buildSite(report, [snap], { receipts: [bought, learned, plain] });

  // Front page: the count line, the takeaways and the general finding, but not the long text.
  assert.match(site['index.html'], /services paid with Gamma/);
  assert.match(site['index.html'], /<b>SHORTLINE<\/b> <a href="purchases\.html">Full details<\/a>/);
  assert.match(site['index.html'], /What we learned about buying Gamma[\s\S]*FEELINE/);
  assert.doesNotMatch(site['index.html'], /LONGDETAIL|FEEDETAIL/);
  assert.match(site['index.html'], /NOTAKEAWAY/, 'a purchase with no takeaway still shows its finding');

  // Purchases page: takeaway in the row, the full finding in its own full-width row beneath.
  assert.match(site['purchases.html'], /<b>SHORTLINE<\/b><\/td>\s*<\/tr>\s*<tr class="detail"><td class="read wrap" colspan="7"><p>LONGDETAIL<\/p>/);
  assert.match(site['purchases.html'], /FEEDETAIL/);
  assert.doesNotMatch(site['purchases.html'], /FEELINE/, 'the full general finding already says it');
  assert.equal((site['purchases.html'].match(/class="detail"/g) ?? []).length, 1);
});

test('the top card says what share of the total is outside money', () => {
  const snap = { block: 100, hash: '0x1', ts: Date.UTC(2026, 11, 8), enabled: [51], deposits: [{ netuid: 51, hotkey: 'eHot', coldkey: 'ownerOf3', balance: 0n }, { netuid: 51, hotkey: 'aHot', coldkey: 'A', balance: 0n }],
    spent: [{ netuid: 51, service: 's', hotkey: 'eHot', amount: 300n * USD }, { netuid: 51, service: 's', hotkey: 'aHot', amount: 100n * USD }], routes: [{ source: 3, target: 51, coldkey: 'ownerOf3' }] };
  const site = buildSite(computeMetrics(snap), [snap]);
  assert.match(site['index.html'], /<div class="out"><dt>Outside money<\/dt><dd>\$[0-9,]+<\/dd><dd class="p">25% of the total<\/dd>/);
  // The share bar above the parts carries the same split, and the Gamma record sits in the band under the page head.
  assert.match(site['index.html'], /<div class="sharebar" aria-hidden="true"><i class="out" style="width:25\.0%"><\/i><i class="emi" style="width:75\.0%"><\/i><\/div>/);
  assert.match(site['index.html'], /<div class="strip"><div class="wrap">\s*<div class="gamma">/);
});

test('the page head says who we are in four cells, with real counts', () => {
  const snap = { block: 100, hash: '0x1', ts: Date.UTC(2026, 11, 8), enabled: [51, 64], deposits: [{ netuid: 51, hotkey: 'aHot', coldkey: 'A', balance: 0n }],
    spent: [{ netuid: 51, service: 's', hotkey: 'aHot', amount: 100n * USD }], routes: [] };
  const html = buildSite(computeMetrics(snap), [snap])['index.html'];
  assert.match(html, /<ul class="cells who">/);
  assert.match(html, /<span class="cname">We buy<\/span><b>\d+ services<\/b>/);
  assert.match(html, /<span class="cname">We publish<\/span><b>\d+ write-ups?<\/b>/);
  assert.match(html, /<span class="cname">We read the chain<\/span><b>2 subnets<\/b>/);
  assert.match(html, /<span class="cname">Independent<\/span><b>No sponsors<\/b><small>No stake in any subnet; the author holds TAO, Bittensor's main token\. <a href="method\.html">How this is done<\/a>\.<\/small>/);
});

test('outside money is shown with its single largest wallet, and the share without it', () => {
  // Nine daily readings. One emission-funded wallet on SN51, small outside wallets, then one large outside payment on SN53.
  const reading = (i) => {
    const big = i === 8 ? 600n * USD : 0n;
    const deposits = [
      { netuid: 51, hotkey: 'hkOwner3', coldkey: 'ownerOf3', balance: 0n },
      { netuid: 64, hotkey: 'hkA', coldkey: 'a', balance: 0n },
      { netuid: 64, hotkey: 'hkB', coldkey: 'b', balance: 0n },
      { netuid: 53, hotkey: 'hkBig', coldkey: 'bigPayer', balance: 0n },
    ];
    const spent = [
      { netuid: 51, service: 's', hotkey: 'hkOwner3', amount: BigInt(100 * (i + 1)) * USD },
      { netuid: 64, service: 's', hotkey: 'hkA', amount: BigInt(30 * (i + 1)) * USD },
      { netuid: 64, service: 's', hotkey: 'hkB', amount: BigInt(20 * (i + 1)) * USD },
      ...(big > 0n ? [{ netuid: 53, service: 's', hotkey: 'hkBig', amount: big }] : []),
    ];
    return { block: 7200 * (i + 1), hash: '0x', ts: Date.UTC(2026, 11, 11 + i, 11), enabled: [51, 53, 64], deposits, spent, routes: [{ source: 3, target: 51, coldkey: 'ownerOf3' }] };
  };
  const series = Array.from({ length: 9 }, (_, i) => reading(i));
  const report = computeMetrics(series.at(-1), [], series);
  const w = report.signals.outsideTopWallet;
  // Outside: 270 + 180 + 600 = 1,050; emissions 900; total 1,950.
  assert.equal(w.usd, 600);
  assert.equal(w.netuid, 53);
  assert.equal(w.netuidShare, 1);
  assert.ok(Math.abs(w.share - 600 / 1050) < 0.001);
  assert.ok(Math.abs(w.outsideShareWithout - 450 / 1350) < 0.001);
  assert.equal(w.mostlyBetween.to.slice(0, 10), '2026-12-19');
  // The same wallet leads the week, and the week's share is shown without it too.
  assert.equal(Math.round(report.signals.outsideTopWalletWeek.usd), 600);
  assert.ok(report.signals.outsideTopWalletWeek.outsideShareWeekWithout < report.signals.outsideShareWeek);
  // Per subnet: the largest outside wallet's part of that subnet's outside money.
  const sn64 = report.subnets.find((s) => s.netuid === 64);
  assert.equal(sn64.outsideTopWalletUsd, 270);
  assert.ok(Math.abs(sn64.outsideTopWalletShare - 0.6) < 0.001);
  // The signal levels are untouched.
  assert.equal(report.signals.outsideShare > 0.5, true);

  const site = buildSite(report, series);
  const feed = JSON.parse(site['feed.json']);
  assert.equal(feed.demandSignals.outsideTopWallet.usd, 600);
  assert.equal(feed.subnets.find((s) => s.netuid === 64).outsideTopWalletShare, 0.6);
  assert.match(site['index.html'], /<dt>Outside money<\/dt><dd>\$1,050<\/dd><dd class="p">54% of the total<\/dd><dd class="one">Largest single wallet: \$600\. Without it, 33% of the total\.<\/dd>/);
  assert.match(site['spending.html'], /57% of it from one wallet/);
  assert.match(site['spending.html'], /Without the largest outside wallet: 33%/);
  assert.match(site['method.html'], /Added December 19, 2026/);
  assert.match(site['sn/64.html'], /The largest outside wallet paid \$270 of the outside money here \(60%\)/);
  assert.ok(feed.thisWeek.some((line) => /Outside money this week: \$[0-9,]+\. One wallet paid \$600 of it/.test(line)));
  assert.doesNotMatch(site['index.html'], /bigPayer|hkBig/);
  assert.doesNotMatch(site['feed.json'], /bigPayer|hkBig/);
});

test("a team's own buyback is its own group: not outside money, not emissions", async () => {
  const { BUYBACK_NOTE } = await import('../src/litmus/page.js');
  // Same nine readings as above, with the SN53 payment declared as the team's own buyback.
  const reading = (i) => {
    const big = i === 8 ? 600n * USD : 0n;
    const deposits = [
      { netuid: 51, hotkey: 'hkOwner3', coldkey: 'ownerOf3', balance: 0n },
      { netuid: 64, hotkey: 'hkA', coldkey: 'a', balance: 0n },
      { netuid: 64, hotkey: 'hkB', coldkey: 'b', balance: 0n },
      { netuid: 53, hotkey: 'hkBig', coldkey: 'bigPayer', balance: 0n },
      { netuid: 53, hotkey: 'hkSmall', coldkey: 'smallPayer', balance: 0n },
    ];
    const spent = [
      { netuid: 51, service: 's', hotkey: 'hkOwner3', amount: BigInt(100 * (i + 1)) * USD },
      { netuid: 64, service: 's', hotkey: 'hkA', amount: BigInt(30 * (i + 1)) * USD },
      { netuid: 64, service: 's', hotkey: 'hkB', amount: BigInt(20 * (i + 1)) * USD },
      { netuid: 53, service: 's', hotkey: 'hkSmall', amount: 50n * USD },
      ...(big > 0n ? [{ netuid: 53, service: 's', hotkey: 'hkBig', amount: big }] : []),
    ];
    return { block: 7200 * (i + 1), hash: '0x', ts: Date.UTC(2026, 11, 11 + i, 11), enabled: [51, 53, 64], deposits, spent, routes: [{ source: 3, target: 51, coldkey: 'ownerOf3' }] };
  };
  const series = Array.from({ length: 9 }, (_, i) => reading(i));
  const buybacks = [{ netuid: 53, minUsd: 500, saidOn: '2026-12-20', basis: 'team statement' }];
  const report = computeMetrics(series.at(-1), [], series, { buybacks });
  // Outside 270 + 180 + 50 = 500; emissions 900; buyback 600; total 2,000.
  assert.equal(report.totals.spentUsd, 2000);
  assert.equal(report.totals.outsideSpentUsd, 500);
  assert.equal(report.totals.emissionSpentUsd, 900);
  assert.equal(report.totals.buybackSpentUsd, 600);
  const sn53 = report.subnets.find((s) => s.netuid === 53);
  assert.equal(sn53.buybackSpentUsd, 600);
  assert.equal(sn53.outsideSpentUsd, 50);
  assert.equal(sn53.outsidePayers, 1);
  assert.equal(sn53.outsideTopWalletUsd, 50);
  assert.equal(report.subnets.find((s) => s.netuid === 64).buybackSpentUsd, 0);
  // The signals: the share is of all spending, and the largest outside wallet is no longer the team's.
  assert.equal(report.signals.outsideShare, 0.25);
  assert.equal(report.signals.buybackUsd, 600);
  assert.equal(Math.round(report.signals.buybackWeekUsd), 600);
  assert.equal(report.signals.outsideTopWallet.usd, 270);
  assert.equal(report.signals.outsideTopWallet.netuid, 64);
  assert.equal(report.signals.daily.at(-1).buybackUsd, 600);
  assert.equal(report.signals.daily.at(-2).buybackUsd, 0);
  // Below the size in the list, nothing moves; and the default list leaves this small payment alone.
  assert.equal(computeMetrics(series.at(-1), [], series, { buybacks: [{ netuid: 53, minUsd: 1000 }] }).totals.buybackSpentUsd, 0);
  assert.equal(computeMetrics(series.at(-1), [], series).totals.outsideSpentUsd, 1100);
  // An emission-funded wallet is never taken for a buyback.
  assert.equal(computeMetrics(series.at(-1), [], series, { buybacks: [{ netuid: 51, minUsd: 100 }] }).totals.buybackSpentUsd, 0);

  const site = buildSite(report, series);
  const feed = JSON.parse(site['feed.json']);
  assert.equal(feed.totals.buybackSpentUsd, 600);
  assert.equal(feed.totals.outsideSpentUsd + feed.totals.emissionSpentUsd + feed.totals.buybackSpentUsd, feed.totals.spentUsd);
  assert.equal(feed.subnets.find((s) => s.netuid === 53).buybackSpentUsd, 600);
  assert.deepEqual(feed.trend.at(-1), { date: '2026-12-19', spentUsd: 2000, outsideSpentUsd: 500, buybackSpentUsd: 600 });
  assert.equal(feed.trend.at(-2).buybackSpentUsd, undefined);
  assert.equal(feed.demandSignals.buybackUsd, 600);
  assert.match(site['index.html'], /<dt>Outside money<\/dt><dd>\$500<\/dd><dd class="p">25% of the total<\/dd><dd class="one">/);
  assert.match(site['index.html'], /<div class="emi"><dt>Other subnets, from their emissions<\/dt><dd>\$900<\/dd><dd class="p">45% of the total<\/dd><\/div>/);
  assert.match(site['index.html'], /<div class="own"><dt>SN53 Engy buying its own service<\/dt><dd>\$600<\/dd><dd class="p">30% of the total<\/dd><dd class="one">Confirmed by Engy, Dec 19, 2026\. <a href="method\.html#buyback">How we know<\/a><\/dd><\/div>/);
  assert.match(site['index.html'], /class="sown"/);
  assert.match(site['sn/53.html'], /\$600 of the spending was Engy's own buyback/);
  assert.match(site['facts.html'], /A team's own buyback, counted apart from both: \$600 \(SN53 Engy, by the team's own statement\)/);
  assert.match(site['llms.txt'], /\$600 was a team's own buyback \(SN53 Engy\)/);
  assert.match(site['method.html'], /Changed December 20, 2026: a subnet team buying its own service/);
  assert.match(BUYBACK_NOTE, /only when the team itself tells us, or when the chain proves it/);
  assert.ok(feed.thisWeek.some((line) => /\$600 of this week's spending was SN53 Engy buying its own service/.test(line)));
  // The buyback is not ranked as the subnet that took in the most.
  assert.ok(feed.thisWeek.every((line) => !/^SN53 Engy took in the most/.test(line)));
  assert.ok(feed.thisWeek.some((line) => /^Not counting SN53 Engy's own buyback, /.test(line)), feed.thisWeek.join(' | '));
  // Without a buyback nothing about it shows.
  const plain = buildSite(computeMetrics(series.at(-1), [], series), series);
  assert.doesNotMatch(plain['index.html'], /class="own"|class="sown"/);
});

test('team answers show on the front page and the Purchases page, and nowhere when the list is empty', async () => {
  const { teamAnswers, TEAM_ANSWERS } = await import('../src/litmus/page.js');
  assert.ok(TEAM_ANSWERS.length >= 1);
  const html = teamAnswers();
  assert.match(html, /What teams told us/);
  assert.match(html, /SN53 Engy/);
  assert.match(html, /href="method\.html"/);
  assert.equal(teamAnswers([]), '');
});

test('the front page reads purchases first, then the chain, with jump links; the full chain detail is on the Gamma spending page', () => {
  const day = (d) => Date.UTC(2026, 11, d);
  const snap = (d, usd) => ({ block: 100 + d, hash: `0x${d}`, ts: day(d), enabled: [51], deposits: [{ netuid: 51, hotkey: 'aHot', coldkey: 'A', balance: 0n }],
    spent: [{ netuid: 51, service: 's', hotkey: 'aHot', amount: BigInt(usd) * USD }], routes: [] });
  const series = [snap(1, 100), snap(8, 300)];
  const receipts = [
    { publish: true, date: '2026-12-10', service: 'Engy', netuid: 53, rail: 'Gamma, no sign-up', paidUsd: 1.11, arrived: 'Yes', chargeMatched: true, finding: 'Arrived.' },
    { publish: true, general: true, date: '2026-12-11', service: 'Small buys lose more to fees', finding: 'About 11% on $1.' },
  ];
  const site = buildSite(computeMetrics(series.at(-1), [], series), series, { receipts });
  const html = site['index.html'];
  // Jump links sit under the top block and point at sections that exist, in page order.
  const nav = html.match(/<nav class="onpage"[^>]*>(.*?)<\/nav>/)[1];
  const ids = [...nav.matchAll(/href="#([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((id) => ['purchases', 'tips', 'teams', 'subnets', 'feed'].includes(id)), ['purchases', 'tips', 'teams', 'subnets', 'feed']);
  for (const id of ids) assert.match(html, new RegExp(`id="${id}"`), id);
  const at = (text) => html.indexOf(text);
  assert.ok(at('id="purchases"') < at('id="tips"'));
  assert.ok(at('id="tips"') < at('id="teams"'));
  assert.ok(at('id="teams"') < at('id="subnets"'));
  // The lower repeats are gone from the front page and live on the Gamma spending page.
  assert.doesNotMatch(html, /Total Gamma spent to date|class="tiles"/);
  assert.match(html, /Gamma payments only/);
  assert.match(html, /<a href="spending\.html">Gamma spending<\/a>/);
  assert.match(site['spending.html'], /<h1>Gamma spending<\/h1>/);
  assert.match(site['spending.html'], /class="tiles"/);
  assert.match(site['spending.html'], /Gamma payments only/);
});

test('repeat checks: only rows marked to publish and that add up are shown, and held services are counted but never named', async () => {
  const { publishedChecks, checksTable, checkSentence } = await import('../src/litmus/page.js');
  const found = publishedChecks({ through: '2026-12-27', held: 2, services: [
    { publish: true, netuid: 53, request: 'One short chat question', every: 'hour', since: '2026-12-10', checks: 633, answered: 633, lastMiss: null },
    { publish: false, netuid: 64, since: '2026-12-09', checks: 639, answered: 597 },
    { publish: true, netuid: 22, since: '2026-12-09', checks: 10, answered: 11 },
    { publish: true, netuid: 91, every: 'hour', since: '2026-12-10', checks: 633, answered: 632, lastMiss: '2026-12-25' },
  ] });
  assert.deepEqual(found.rows.map((r) => r.netuid), [53, 91]);
  const html = checksTable(found);
  assert.match(html, /<b>633<\/b> of 633/);
  assert.match(html, /2 more services are checked the same way/);
  assert.doesNotMatch(html, /Chutes|Desearch/);
  assert.match(checkSentence(found.rows[1], found.through), /632 of 633 were answered\. The most recent one that was not answered was on Dec 25, 2026\./);
  assert.equal(publishedChecks(null), null);
  assert.equal(publishedChecks({ through: 'soon', services: [] }), null);
  assert.equal(checksTable(null), '');
});

test('the count of answered checks leaves out checks that failed on our own side', async () => {
  const { tally } = await import('../scripts/hourly-checks.mjs');
  const rows = tally([
    { netuid: 53, service: 'Engy', started: '2026-12-10T12:00:00+00:00', calls: [{ step: 'chat 1', rc: 0 }] },
    { netuid: 53, service: 'Engy', started: '2026-12-11T12:00:00+00:00', calls: [{ step: 'chat 1', rc: 1, stderr: 'HTTP 503 from Engy' }] },
    { netuid: 53, service: 'Engy', started: '2026-12-12T12:00:00+00:00', calls: [{ step: 'chat 1', rc: 1, stderr: 'RPC endpoint rate limited this source (HTTP 429)' }] },
  ]);
  assert.deepEqual(rows, [{ netuid: 53, service: 'Engy', since: '2026-12-10', through: '2026-12-11', checks: 2, answered: 1, lastMiss: '2026-12-11', leftOut: 1 }]);
});

test("what's new lists purchases, team answers and hand-written changes newest first, and the feed carries the same items", async () => {
  const { changeLog, buildChangesHtml, buildUpdatesFeed } = await import('../src/litmus/page.js');
  const receipts = [
    { publish: true, date: '2026-12-22', service: 'Soren', netuid: 84, takeaway: 'Charged exactly the listed price.' },
    { publish: false, date: '2026-12-23', service: 'Hidden', netuid: 1, finding: 'not shown' },
    { publish: true, general: true, date: '2026-12-11', service: 'Small Gamma purchases lose more to fees', finding: 'About 12% on $1.' },
  ];
  const log = changeLog(receipts);
  assert.deepEqual(log.map((e) => e.date), [...log.map((e) => e.date)].sort().reverse());
  assert.ok(log.some((e) => e.kind === 'Purchase' && e.title === 'SN84 Soren' && e.link === 'sn/84.html'));
  assert.ok(!log.some((e) => e.title.includes('Hidden')));
  assert.match(buildChangesHtml(receipts), /<h1>What's new<\/h1>/);
  const feed = buildUpdatesFeed(receipts);
  assert.match(feed, /<title>Purchase: SN84 Soren<\/title>/);
  assert.doesNotMatch(feed, /Hidden/);
});

test('team buybacks list shows dated rows with their source, and nothing when there are none', async () => {
  const { buybackList, BUYBACK_RULE } = await import('../src/litmus/page.js');
  assert.equal(buybackList({ teamBuybacks: [] }), '');
  assert.equal(buybackList({}), '');
  const html = buybackList({ teamBuybacks: [{ netuid: 53, name: 'Engy', usd: 115287, paidOn: '2026-12-19', source: "Confirmed by Engy's founder, by email, Dec 19, 2026" }] });
  assert.match(html, /id="buybacks"/);
  assert.match(html, /\$115,287/);
  assert.match(html, /Confirmed by Engy&#39;s founder|Confirmed by Engy's founder/);
  assert.ok(html.includes('never relabel') || html.includes('We never relabel'));
  assert.match(BUYBACK_RULE, /December 28, 2026/);
  const later = buybackList({ teamBuybacks: [{ netuid: 53, usd: 115287, paidOn: '2026-12-19', source: 'Founder email', updates: ['Dec 30, 2026: team statement; we have not checked it.'] }] });
  assert.match(later, /Founder email<br><small>Dec 30, 2026: team statement; we have not checked it\.<\/small>/);
});

test('found and fixed list: count line, team quote, nothing when empty', async () => {
  const { foundAndFixed, FOUND_AND_FIXED } = await import('../src/litmus/page.js');
  assert.equal(foundAndFixed([]), '');
  const html = foundAndFixed();
  assert.match(html, new RegExp(`${FOUND_AND_FIXED.length} faults reported to teams and fixed since Dec 22`));
  assert.match(html, /“Should work fine now”/);
  assert.match(html, /Teams: shipping a fix or a change\? Say so in your subnet's channel in the Bittensor Discord and we will buy it that day and tell you what a paying customer got\./);
  assert.match(html, /id="fixed"/);
  for (const f of FOUND_AND_FIXED) assert.ok(f.asked <= f.fixed, `${f.team}: fixed before it was reported`);
});

test('found and fixed: count cell in the page head and a line on each fixed team page', async () => {
  const { FOUND_AND_FIXED } = await import('../src/litmus/page.js');
  const day = (d) => Date.UTC(2026, 11, d);
  const f = FOUND_AND_FIXED[0];
  const snap = (d, usd) => ({ block: 100 + d, hash: `0x${d}`, ts: day(d), enabled: [f.netuid, 53], deposits: [{ netuid: f.netuid, hotkey: 'aHot', coldkey: 'A', balance: 0n }],
    spent: [{ netuid: f.netuid, service: 's', hotkey: 'aHot', amount: BigInt(usd) * USD }, { netuid: 53, service: 't', hotkey: 'bHot', amount: BigInt(usd) * USD }], routes: [] });
  const series = [snap(1, 100), snap(8, 300)];
  const receipts = [{ publish: true, date: '2026-12-10', service: 'Engy', netuid: 53, rail: 'Gamma, no sign-up', paidUsd: 1.11, arrived: 'Yes', chargeMatched: true, finding: 'Arrived.' }];
  const site = buildSite(computeMetrics(series.at(-1), [], series), series, { receipts });
  assert.match(site['index.html'], new RegExp(`<span class="cname">Found and fixed</span><b>${FOUND_AND_FIXED.length} faults</b>`));
  assert.match(site[`sn/${f.netuid}.html`], /Found and fixed: /);
  assert.doesNotMatch(site['sn/53.html'], /Found and fixed: /);
});

test('found and fixed links a team only when its subnet page exists', async () => {
  const { foundAndFixed } = await import('../src/litmus/page.js');
  const list = [{ netuid: 84, team: 'SN84 Soren', failed: 'a', asked: '2026-12-26', askedNote: 'b', fixed: '2026-12-28', fixedNote: 'c', retest: 'd' }];
  assert.doesNotMatch(foundAndFixed(list, '', { subnets: [] }), /sn\/84\.html/);
  assert.match(foundAndFixed(list, '', { subnets: [{ netuid: 84, spentUsd: 5 }] }), /sn\/84\.html/);
});

test('last real-sized job line: only for teams with one, never a zero', async () => {
  const { lastRealJobLine, LAST_REAL_JOB } = await import('../src/litmus/page.js');
  assert.equal(lastRealJobLine(99999), null);
  for (const [n, j] of Object.entries(LAST_REAL_JOB)) {
    assert.ok(j.of > 0 && j.worked <= j.of, `SN${n}`);
    assert.match(lastRealJobLine(Number(n)), /^Our last real-sized job here, Dec \d+, \d{4}: \d+ of \d+ /);
  }
  assert.match(lastRealJobLine(53), /matched the price list/);
  assert.match(lastRealJobLine(34), /worked\.$/);
});

test('weekly findings take each team buyback off its own subnet, with two buyback teams', async () => {
  const { weeklyFindings } = await import('../src/litmus/page.js');
  const g = (usd) => BigInt(Math.round(usd * 1e9));
  const snap = (ts, rows) => ({ ts, spent: rows.map(([netuid, usd]) => ({ netuid, hotkey: 'x', amount: g(usd) })) });
  const series = [];
  for (let i = 0; i < 8; i++) series.push(snap(Date.UTC(2026, 11, 24 + i), [[53, 115287], [64, 1000 + i * 100], [23, i === 7 ? 452 : 7]]));
  const feed = {
    totals: { spentUsd: 115287 + 1700 + 452 },
    subnets: [{ netuid: 53, spentUsd: 115287 }, { netuid: 64, spentUsd: 1700 }, { netuid: 23, spentUsd: 452 }],
    teamBuybacks: [{ netuid: 53, usd: 115287, paidOn: '2026-12-19' }, { netuid: 23, usd: 445, paidOn: '2026-12-31' }],
    demandSignals: { buybackWeekUsd: 445 },
  };
  const text = weeklyFindings(feed, series).join(' ');
  assert.match(text, /Not counting SN23 Trishool's own buyback, SN64 Chutes took in the most: \$700/);
  assert.doesNotMatch(text, /SN23 Trishool \+\$4/);
});
