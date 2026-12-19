// Turns raw Gamma data into the revenue-quality numbers Subnet Ledger publishes.
// Everything here is plain arithmetic on data already read from the chain, so it is easy to test.
import { BLOCKS_PER_DAY, gammaToUsd } from './units.js';

const share = (part, whole) => (whole > 0n ? Number((part * 10000n) / whole) / 10000 : 0);
const maxOf = (values) => values.reduce((top, v) => (v > top ? v : top), 0n);
const sumOf = (values) => values.reduce((total, v) => total + v, 0n);

// Leaves chosen wallets out of the readings before anything is counted. Used for Subnet Ledger's own
// test-purchase wallet, so it is never counted as a customer. "keys" holds wallet addresses (coldkeys or hotkeys).
// Returns the same shapes it was given: the latest reading, the events and the daily readings.
export function withoutWallets(keys, snapshot, events = [], series = []) {
  const out = new Set(keys);
  if (out.size === 0) return { snapshot, events, series };
  // Every hotkey that belongs to one of those wallets, including ones whose deposit was closed later.
  const hot = new Set(out);
  for (const snap of [...series, snapshot]) for (const d of snap.deposits) if (out.has(d.coldkey)) hot.add(d.hotkey);
  for (const e of events) if (e.coldkey && e.hotkey && out.has(e.coldkey)) hot.add(e.hotkey);
  const clean = (snap) => ({ ...snap, deposits: snap.deposits.filter((d) => !out.has(d.coldkey) && !hot.has(d.hotkey)), spent: snap.spent.filter((s) => !hot.has(s.hotkey)) });
  return { snapshot: clean(snapshot), events: events.filter((e) => !out.has(e.coldkey) && !hot.has(e.hotkey)), series: series.map(clean) };
}

// A "payer" is the wallet (coldkey) behind the hotkey that spent. Deposits tell us the owner;
// history fills in owners of deposits that have since been closed.
function ownerLookup(snapshot, events, series) {
  const owners = new Map();
  // Older readings still show the owner of deposits that were closed later.
  for (const older of series) for (const d of older.deposits) owners.set(`${d.netuid}|${d.hotkey}`, d.coldkey);
  for (const e of events) {
    if (!e.coldkey || e.kind === 'GammaSpent') continue;
    if (e.hotkey) owners.set(`${e.netuid}|${e.hotkey}`, e.coldkey);
    if (e.kind === 'GammaMoved' && e.service) owners.set(`${e.netuid}|${e.service}`, e.coldkey); // the deposit it moved from
  }
  for (const d of snapshot.deposits) owners.set(`${d.netuid}|${d.hotkey}`, d.coldkey);
  return (netuid, hotkey) => owners.get(`${netuid}|${hotkey}`) ?? `unknown owner of ${hotkey}`;
}

// Which wallets spend emission-funded Gamma on each subnet: the owner wallets of other subnets that
// pay part of their emissions into it. Any reading that saw such an arrangement counts, so a subnet
// that later stops is still recognised. Returns null when no reading recorded this at all.
function emissionWallets(snapshot, series) {
  const readings = [...series, snapshot].filter((r) => Array.isArray(r.routes));
  if (!readings.some((r) => r.routes.length > 0)) return null;
  const wallets = new Map(); // target netuid -> Set of owner wallets
  for (const r of readings) {
    for (const route of r.routes) {
      if (!wallets.has(route.target)) wallets.set(route.target, new Set());
      wallets.get(route.target).add(route.coldkey);
    }
  }
  return wallets;
}

// The one-line verdict shown next to each subnet. Thresholds are judgment calls, kept in one place.
export function readLabel(m) {
  if (m.spentUsd < 100) return { text: 'Too early to tell', tone: 'neutral' };
  if (m.emissionFundedSpendShare !== null && m.emissionFundedSpendShare >= 0.5) return { text: 'Mostly paid from emissions', tone: 'bad' };
  if (m.topPayerShare >= 0.6) return { text: 'One wallet dominates', tone: 'warn' };
  if (m.payers < 5) return { text: 'Very few payers', tone: 'warn' };
  // If most payers are keys whose wallet we cannot see, the payer count proves nothing yet.
  if ((m.unknownOwnerPayers ?? 0) * 2 > m.payers) return { text: 'Payer count unconfirmed', tone: 'neutral' };
  if (m.payers >= 20 && m.topPayerShare < 0.35 && (m.repeatRate === null || m.repeatRate >= 0.4)) {
    return { text: m.repeatRate === null ? 'Broad demand' : 'Broad, repeat demand', tone: 'good' };
  }
  if (m.payers < 20 && m.topPayerShare < 0.5 && m.repeatRate !== null && m.repeatRate >= 0.5) return { text: 'Few payers, most return', tone: 'neutral' };
  return { text: 'Mixed', tone: 'neutral' };
}

// Keep readings about a day apart, always ending on the newest one, so that two readings
// taken on the same day are not mistaken for two days of activity.
export function dailySeries(snapshots, minGap = Math.floor(BLOCKS_PER_DAY * 0.9)) {
  const kept = [];
  for (const snap of snapshots) {
    if (kept.length === 0 || snap.block - kept.at(-1).block >= minGap) kept.push(snap);
  }
  const newest = snapshots.at(-1);
  if (newest && kept.at(-1) !== newest) {
    if (kept.length > 1) kept[kept.length - 1] = newest;
    else kept.push(newest);
  }
  return kept;
}

// On how many separate readings did each payer's running total go up? Readings are a day apart,
// so two or more means the payer paid on at least two different days.
function activeDaysFromSeries(series, ownerOf) {
  const days = new Map(); // "netuid|payer" -> count
  let before = new Map();
  for (const reading of series) {
    const now = new Map();
    for (const s of reading.spent) {
      const key = `${s.netuid}|${ownerOf(s.netuid, s.hotkey)}`;
      now.set(key, (now.get(key) ?? 0n) + s.amount);
    }
    for (const [key, total] of now) {
      if (total > (before.get(key) ?? 0n)) days.set(key, (days.get(key) ?? 0) + 1);
    }
    before = now;
  }
  return days;
}

// The levels Subnet Ledger watches for in its "Gamma demand signals". They are judgment calls, kept in one place.
export const SIGNAL_LEVELS = {
  outsideWeekUsd: 250000, // outside money in one week
  weeksInARow: 4, // for this many weeks running
  outsideShare: 0.5, // outside money as a share of all Gamma spending
  repeatWeeks: 4, // a returning buyer bought in this many separate weeks
  repeatWallets: 200, // and this many wallets did so
  repeatHistoryDays: 56, // returning buyers are not measured before this much history exists
  topBuyerShare: 0.2, // the largest buyer at a main service
  mainServiceUsd: 1000, // a subnet counts as a main service from this much spending
};

const DAY_MS = 86400000;

// Five signals of whether Gamma spending is turning into demand from outside customers.
// Everything is worked out from the daily readings. Returns null when the readings do not record
// which spending came from other subnets' emissions, because the signals rest on that split.
export function demandSignals(snapshot, events = [], series = [], subnets = []) {
  const fromEmissions = emissionWallets(snapshot, series);
  if (!fromEmissions) return null;
  const ownerOf = ownerLookup(snapshot, events, series);
  const readings = (series.length > 0 && series.at(-1).block === snapshot.block ? series : [...series, snapshot]).filter((r) => Number.isFinite(r.ts));
  const none = new Set();
  // For one reading: outside money so far, emission-funded money so far, and each outside wallet's total.
  const view = (reading) => {
    let outside = 0n;
    let emission = 0n;
    const wallets = new Map();
    for (const s of reading.spent) {
      const payer = ownerOf(s.netuid, s.hotkey);
      if ((fromEmissions.get(s.netuid) ?? none).has(payer)) emission += s.amount;
      else {
        outside += s.amount;
        wallets.set(payer, (wallets.get(payer) ?? 0n) + s.amount);
      }
    }
    return { ts: reading.ts, outside, emission, wallets };
  };
  const views = readings.map(view);
  const latest = views.at(-1);
  const first = views[0];
  const historyDays = Math.floor((latest.ts - first.ts) / DAY_MS);

  // Outside and emission-funded money so far at any moment, in dollars. Readings are about a day apart and rarely fall
  // exactly a week back, so the value is read off the straight line between the reading before and the reading after.
  // null = before the first reading.
  const at = (ts) => {
    if (ts < first.ts) return null;
    const after = views.findIndex((v) => v.ts >= ts);
    if (after <= 0) return { outsideUsd: gammaToUsd(views[Math.max(after, 0)].outside), emissionUsd: gammaToUsd(views[Math.max(after, 0)].emission) };
    const a = views[after - 1];
    const b = views[after];
    const part = (ts - a.ts) / (b.ts - a.ts);
    const mix = (x, y) => gammaToUsd(x) + (gammaToUsd(y) - gammaToUsd(x)) * part;
    return { outsideUsd: mix(a.outside, b.outside), emissionUsd: mix(a.emission, b.emission) };
  };
  // Outside and emission-funded money in each of the last four 7-day stretches, newest first. null = the readings do not go that far back.
  const weeks = [];
  for (let k = 0; k < SIGNAL_LEVELS.weeksInARow; k += 1) {
    const end = at(latest.ts - k * 7 * DAY_MS);
    const start = at(latest.ts - (k + 1) * 7 * DAY_MS);
    weeks.push(end && start ? { outsideUsd: end.outsideUsd - start.outsideUsd, emissionUsd: end.emissionUsd - start.emissionUsd } : null);
  }
  const week = weeks[0];
  const total = latest.outside + latest.emission;

  // In how many separate weeks did each outside wallet's spending go up? Weeks are counted from the first reading.
  const activeWeeks = new Map();
  let before = new Map();
  for (const v of views) {
    const index = Math.floor((v.ts - first.ts) / (7 * DAY_MS));
    for (const [wallet, amount] of v.wallets) {
      if (amount > (before.get(wallet) ?? 0n)) {
        if (!activeWeeks.has(wallet)) activeWeeks.set(wallet, new Set());
        activeWeeks.get(wallet).add(index);
      }
    }
    before = v.wallets;
  }
  const returning = [...activeWeeks].filter(([, set]) => set.size >= SIGNAL_LEVELS.repeatWeeks).map(([wallet]) => wallet);
  const measured = historyDays >= SIGNAL_LEVELS.repeatHistoryDays;

  // The largest buyer's share at each main service, without saying who the buyer is.
  const main = subnets.filter((s) => s.spentUsd >= SIGNAL_LEVELS.mainServiceUsd);
  const shares = main.map((s) => s.topPayerShare);
  // Where the emission-funded spending goes.
  const emissionTotal = subnets.reduce((t, s) => t + (s.emissionSpentUsd ?? 0), 0);
  const emissionTop = [...subnets].sort((a, b) => (b.emissionSpentUsd ?? 0) - (a.emissionSpentUsd ?? 0))[0];

  return {
    historyDays,
    outsideWeekUsd: week ? week.outsideUsd : null,
    outsideWeeksUsd: weeks.map((w) => (w ? w.outsideUsd : null)),
    outsideShare: total > 0n ? share(latest.outside, total) : null,
    outsideShareWeek: week && week.outsideUsd + week.emissionUsd > 0 ? week.outsideUsd / (week.outsideUsd + week.emissionUsd) : null,
    emissionTopSubnet: emissionTotal > 0 && emissionTop ? { netuid: emissionTop.netuid, share: emissionTop.emissionSpentUsd / emissionTotal } : null,
    returning: {
      measured,
      wallets: measured ? returning.length : null,
      upperBound: measured && returning.some((w) => w.startsWith('unknown owner of ')),
    },
    topBuyer: {
      services: main.length,
      above: shares.filter((x) => x > SIGNAL_LEVELS.topBuyerShare).length,
      lowest: shares.length > 0 ? Math.min(...shares) : null,
      highest: shares.length > 0 ? Math.max(...shares) : null,
    },
    // Whether services that buy on behalf of AI agents are among the largest outside buyers. Judged by hand, not computed.
    agentBuyersSeen: false,
    // Outside and emission-funded money so far at each reading, for the front-page chart.
    daily: views.map((v) => ({ ts: v.ts, outsideUsd: gammaToUsd(v.outside), emissionUsd: gammaToUsd(v.emission) })),
  };
}

// snapshot: the latest reading. events: full history if it was ever loaded (optional).
// series: all saved readings, oldest first, about a day apart (optional).
export function computeMetrics(snapshot, events = [], series = []) {
  const ownerOf = ownerLookup(snapshot, events, series);
  const hasEvents = events.length > 0;
  const hasSeries = series.length >= 3;
  const hasHistory = hasEvents || hasSeries;
  const seriesDays = hasSeries ? activeDaysFromSeries(series, ownerOf) : null;
  const fromEmissions = emissionWallets(snapshot, series);
  const netuids = new Set([...snapshot.enabled, ...snapshot.deposits.map((d) => d.netuid), ...snapshot.spent.map((s) => s.netuid), ...events.map((e) => e.netuid)]);

  const subnets = [];
  for (const netuid of [...netuids].sort((a, b) => a - b)) {
    const spentRows = snapshot.spent.filter((s) => s.netuid === netuid);
    const depositRows = snapshot.deposits.filter((d) => d.netuid === netuid);
    const subnetEvents = events.filter((e) => e.netuid === netuid);

    const byPayer = new Map();
    const byService = new Map();
    for (const s of spentRows) {
      const payer = ownerOf(netuid, s.hotkey);
      byPayer.set(payer, (byPayer.get(payer) ?? 0n) + s.amount);
      byService.set(s.service, (byService.get(s.service) ?? 0n) + s.amount);
    }
    const spent = sumOf([...byPayer.values()]);

    const m = {
      netuid,
      gammaEnabled: snapshot.enabled.includes(netuid),
      spentUsd: gammaToUsd(spent),
      payers: byPayer.size,
      topPayerShare: share(maxOf([...byPayer.values()]), spent),
      services: byService.size,
      topServiceShare: share(maxOf([...byService.values()]), spent),
      unknownOwnerPayers: [...byPayer.keys()].filter((p) => p.startsWith('unknown owner of ')).length,
      holders: new Set(depositRows.map((d) => d.coldkey)).size,
      outstandingUsd: gammaToUsd(sumOf(depositRows.map((d) => d.balance))),
      // The rest needs history; null means "not known yet", never zero.
      mintedUsd: null,
      mints: null,
      emissionMintedShare: null,
      emissionFundedSpendShare: null,
      emissionSpentUsd: null,
      outsideSpentUsd: null,
      outsidePayers: null,
      repeatPayers: null,
      repeatRate: null,
    };

    if (hasEvents) {
      const ownMinted = new Map();
      const emissionMinted = new Map();
      const spendDays = new Map();
      let mints = 0;
      for (const e of subnetEvents) {
        if (e.kind === 'GammaMinted' || e.kind === 'GammaEmissionMinted') {
          mints += 1;
          const bucket = e.kind === 'GammaMinted' ? ownMinted : emissionMinted;
          bucket.set(e.coldkey, (bucket.get(e.coldkey) ?? 0n) + e.amount);
        } else if (e.kind === 'GammaSpent') {
          const payer = ownerOf(netuid, e.hotkey);
          if (!spendDays.has(payer)) spendDays.set(payer, new Set());
          spendDays.get(payer).add(Math.floor(e.block / BLOCKS_PER_DAY));
        }
      }
      const own = sumOf([...ownMinted.values()]);
      const fromEmissions = sumOf([...emissionMinted.values()]);
      m.mintedUsd = gammaToUsd(own + fromEmissions);
      m.mints = mints;
      m.emissionMintedShare = share(fromEmissions, own + fromEmissions);

      // How much of the spending came from wallets whose Gamma was mostly paid for by emissions.
      let emissionFundedSpend = 0n;
      for (const [payer, amount] of byPayer) {
        const a = ownMinted.get(payer) ?? 0n;
        const b = emissionMinted.get(payer) ?? 0n;
        if (b > a) emissionFundedSpend += amount;
      }
      m.emissionFundedSpendShare = share(emissionFundedSpend, spent);

      const repeat = [...spendDays.values()].filter((days) => days.size >= 2).length;
      m.repeatPayers = repeat;
      m.repeatRate = spendDays.size > 0 ? repeat / spendDays.size : null;
    }

    if (!hasEvents && hasSeries) {
      const repeat = [...byPayer.keys()].filter((payer) => (seriesDays.get(`${netuid}|${payer}`) ?? 0) >= 2).length;
      m.repeatPayers = repeat;
      m.repeatRate = byPayer.size > 0 ? repeat / byPayer.size : null;
    }

    // Split the spending: wallets of other subnets paying from their emissions, and everyone else.
    if (fromEmissions) {
      const subsidised = fromEmissions.get(netuid) ?? new Set();
      let emissionSpent = 0n;
      let outsidePayers = 0;
      for (const [payer, amount] of byPayer) {
        if (subsidised.has(payer)) emissionSpent += amount;
        else outsidePayers += 1;
      }
      m.emissionSpentUsd = gammaToUsd(emissionSpent);
      m.outsideSpentUsd = gammaToUsd(spent - emissionSpent);
      m.outsidePayers = outsidePayers;
      m.emissionFundedSpendShare = share(emissionSpent, spent);
    }

    m.read = readLabel(m);
    subnets.push(m);
  }

  subnets.sort((a, b) => b.spentUsd - a.spentUsd || a.netuid - b.netuid);
  const allPayers = new Set(snapshot.spent.map((s) => ownerOf(s.netuid, s.hotkey)));
  return {
    block: snapshot.block,
    ts: snapshot.ts,
    hasHistory,
    hasEvents,
    readings: series.length,
    totals: {
      subnetsEnabled: snapshot.enabled.length,
      subnetsWithSpend: subnets.filter((s) => s.spentUsd > 0).length,
      spentUsd: subnets.reduce((t, s) => t + s.spentUsd, 0),
      emissionSpentUsd: fromEmissions ? subnets.reduce((t, s) => t + s.emissionSpentUsd, 0) : null,
      outsideSpentUsd: fromEmissions ? subnets.reduce((t, s) => t + s.outsideSpentUsd, 0) : null,
      outstandingUsd: subnets.reduce((t, s) => t + s.outstandingUsd, 0),
      payers: allPayers.size,
      holders: new Set(snapshot.deposits.map((d) => d.coldkey)).size,
    },
    signals: demandSignals(snapshot, events, series, subnets),
    subnets,
  };
}

const usd = (n) => (n === null ? '—' : `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`);
const pct = (n) => (n === null ? '—' : `${Math.round(n * 100)}%`);

export function formatReport(report) {
  const t = report.totals;
  const lines = [
    `Subnet Ledger · block ${report.block} · ${new Date(report.ts).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    ...(t.outsideSpentUsd === null ? [] : [`Outside money ${usd(t.outsideSpentUsd)} · paid by other subnets from their emissions ${usd(t.emissionSpentUsd)}`]),
    `Spent ${usd(t.spentUsd)} by ${t.payers} payers on ${t.subnetsWithSpend} subnets · ${t.subnetsEnabled} subnets accept Gamma · ${usd(t.outstandingUsd)} unspent in ${t.holders} wallets`,
    report.hasHistory ? `"Came back" = paid on two or more separate days, from ${report.hasEvents ? 'the full history' : `${report.readings} daily readings`}.` : '(History not loaded yet, so "came back" shows —. Run: npm run litmus -- history)',
    '',
  ];
  const knowsEmissions = report.subnets.some((s) => s.emissionFundedSpendShare !== null);
  const cols = (cells) => (knowsEmissions ? cells : cells.filter((_, i) => i !== 5));
  const rows = [cols(['Subnet', 'Spent', 'Payers', 'Top wallet', 'Came back', 'From emissions', 'Read'])];
  for (const s of report.subnets) {
    if (s.spentUsd < 0.5 && s.outstandingUsd < 0.5) continue;
    const payers = s.unknownOwnerPayers > 0 ? `${s.payers}*` : String(s.payers);
    rows.push(cols([`SN${s.netuid}`, usd(s.spentUsd), payers, pct(s.topPayerShare), pct(s.repeatRate), pct(s.emissionFundedSpendShare), s.read.text]));
  }
  const widths = rows[0].map((_, col) => Math.max(...rows.map((row) => String(row[col]).length)));
  for (const row of rows) lines.push(row.map((cell, col) => String(cell).padEnd(widths[col])).join('  ').trimEnd());
  if (report.subnets.some((s) => s.unknownOwnerPayers > 0)) {
    lines.push('', '* Some payers closed their deposit, so their wallet is not known and each key is counted separately. The real number may be lower.');
  }
  return lines.join('\n');
}
