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

// Payments that are a subnet team buying its own service (a buyback). They are counted as their own group, apart from
// outside money and from emission-funded spending. A payment is listed here only when the team itself has told us, or
// when the chain proves it, and each entry has a dated note on the method page. Matched by subnet and size, not by
// address, because this site does not publish other people's wallet addresses: the entry stands for the largest
// wallet at that subnet that is not emission-funded, once it has spent at least minUsd there. All of that wallet's
// spending at that subnet is then counted as the team's own, in every reading.
// paidOn, source and any dated updates are shown in the Team buybacks list on the site.
export const TEAM_BUYBACKS = [
  { netuid: 53, minUsd: 100000, saidOn: '2026-12-19', basis: 'team statement', paidOn: '2026-12-19', source: "Confirmed by Engy's founder, by email, Dec 19, 2026",
    updates: ["Dec 30, 2026: Engy said in the Bittensor Discord that this was a revenue-funded buyback, a catch-up on usage revenue since its last burn on Nov 21, and not funded by staking rewards or emissions. This is the team's own statement; we have not checked it."] },
  { netuid: 23, minUsd: 400, saidOn: '2026-12-31', basis: 'team statement', paidOn: '2026-12-31', source: "Trishool's team said so in the Bittensor Discord, Dec 31, 2026: a $450 Gamma buyback from revenue, with more to follow. This is the team's own statement; we have not checked where the money came from." },
];

// Which wallet each entry stands for, judged on the latest reading. Returns Map(netuid -> Set of wallets).
function buybackWallets(snapshot, ownerOf, fromEmissions, list) {
  const out = new Map();
  for (const entry of list ?? []) {
    const subsidised = fromEmissions?.get(entry.netuid) ?? new Set();
    const byPayer = new Map();
    for (const s of snapshot.spent) {
      if (s.netuid !== entry.netuid) continue;
      const payer = ownerOf(s.netuid, s.hotkey);
      if (!subsidised.has(payer)) byPayer.set(payer, (byPayer.get(payer) ?? 0n) + s.amount);
    }
    const top = [...byPayer].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))[0];
    if (top && gammaToUsd(top[1]) >= entry.minUsd) out.set(entry.netuid, new Set([top[0]]));
  }
  return out;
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
export function demandSignals(snapshot, events = [], series = [], subnets = [], { buybacks = TEAM_BUYBACKS } = {}) {
  const fromEmissions = emissionWallets(snapshot, series);
  if (!fromEmissions) return null;
  const ownerOf = ownerLookup(snapshot, events, series);
  const teamOwn = buybackWallets(snapshot, ownerOf, fromEmissions, buybacks);
  const readings = (series.length > 0 && series.at(-1).block === snapshot.block ? series : [...series, snapshot]).filter((r) => Number.isFinite(r.ts));
  const none = new Set();
  // For one reading: outside money so far, emission-funded money so far, teams' own buybacks so far, and each outside wallet's total.
  const view = (reading) => {
    let outside = 0n;
    let emission = 0n;
    let buyback = 0n;
    const wallets = new Map();
    const places = new Map(); // `${netuid}|${wallet}` -> outside money that wallet spent at that subnet
    for (const s of reading.spent) {
      const payer = ownerOf(s.netuid, s.hotkey);
      if ((fromEmissions.get(s.netuid) ?? none).has(payer)) emission += s.amount;
      else if ((teamOwn.get(s.netuid) ?? none).has(payer)) buyback += s.amount;
      else {
        outside += s.amount;
        wallets.set(payer, (wallets.get(payer) ?? 0n) + s.amount);
        places.set(`${s.netuid}|${payer}`, (places.get(`${s.netuid}|${payer}`) ?? 0n) + s.amount);
      }
    }
    return { ts: reading.ts, outside, emission, buyback, wallets, places };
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
    if (after <= 0) return { outsideUsd: gammaToUsd(views[Math.max(after, 0)].outside), emissionUsd: gammaToUsd(views[Math.max(after, 0)].emission), buybackUsd: gammaToUsd(views[Math.max(after, 0)].buyback) };
    const a = views[after - 1];
    const b = views[after];
    const part = (ts - a.ts) / (b.ts - a.ts);
    const mix = (x, y) => gammaToUsd(x) + (gammaToUsd(y) - gammaToUsd(x)) * part;
    return { outsideUsd: mix(a.outside, b.outside), emissionUsd: mix(a.emission, b.emission), buybackUsd: mix(a.buyback, b.buyback) };
  };
  // Outside and emission-funded money in each of the last four 7-day stretches, newest first. null = the readings do not go that far back.
  const weeks = [];
  for (let k = 0; k < SIGNAL_LEVELS.weeksInARow; k += 1) {
    const end = at(latest.ts - k * 7 * DAY_MS);
    const start = at(latest.ts - (k + 1) * 7 * DAY_MS);
    weeks.push(end && start ? { outsideUsd: end.outsideUsd - start.outsideUsd, emissionUsd: end.emissionUsd - start.emissionUsd, buybackUsd: end.buybackUsd - start.buybackUsd } : null);
  }
  const week = weeks[0];
  const total = latest.outside + latest.emission + latest.buyback;

  // The single largest outside wallet in the last 7 days, read off the same straight line as the weekly totals.
  // Shown next to the weekly figure so one large payment cannot pass for broad demand. Never names the wallet.
  const placesAt = (ts) => {
    if (ts < first.ts) return null;
    const after = views.findIndex((v) => v.ts >= ts);
    if (after <= 0) return new Map([...views[Math.max(after, 0)].places].map(([k, v]) => [k, gammaToUsd(v)]));
    const a = views[after - 1];
    const b = views[after];
    const part = (ts - a.ts) / (b.ts - a.ts);
    const out = new Map();
    for (const key of new Set([...a.places.keys(), ...b.places.keys()])) {
      const x = gammaToUsd(a.places.get(key) ?? 0n);
      out.set(key, x + (gammaToUsd(b.places.get(key) ?? 0n) - x) * part);
    }
    return out;
  };
  let weekTop = null;
  if (week) {
    const end = placesAt(latest.ts);
    const start = placesAt(latest.ts - 7 * DAY_MS);
    const byWallet = new Map();
    for (const [key, value] of end) {
      const gain = value - (start.get(key) ?? 0);
      if (gain <= 0) continue;
      const [netuid, wallet] = [Number(key.slice(0, key.indexOf('|'))), key.slice(key.indexOf('|') + 1)];
      const w = byWallet.get(wallet) ?? { usd: 0, places: new Map() };
      w.usd += gain;
      w.places.set(netuid, (w.places.get(netuid) ?? 0) + gain);
      byWallet.set(wallet, w);
    }
    const top = [...byWallet.values()].sort((x, y) => y.usd - x.usd)[0];
    if (top && week.outsideUsd > 0) {
      const usd = Math.min(top.usd, week.outsideUsd);
      const [netuid, there] = [...top.places].sort((x, y) => y[1] - x[1])[0];
      const all = week.outsideUsd + week.emissionUsd + week.buybackUsd;
      weekTop = {
        usd,
        share: usd / week.outsideUsd,
        netuid,
        netuidShare: there / top.usd,
        outsideShareWeekWithout: all - usd > 0 ? (week.outsideUsd - usd) / (all - usd) : null,
      };
    }
  }

  // The single largest outside wallet so far, and the outside share with and without it.
  let top = null;
  for (const [wallet, amount] of latest.wallets) if (!top || amount > top.amount) top = { wallet, amount };
  let allTop = null;
  if (top && latest.outside > 0n) {
    const placesOfTop = [...latest.places].filter(([key]) => key.slice(key.indexOf('|') + 1) === top.wallet).map(([key, v]) => [Number(key.slice(0, key.indexOf('|'))), v]).sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : 0));
    // The pair of readings between which most of this wallet's spending appeared.
    let jump = null;
    for (let i = 1; i < views.length; i += 1) {
      const gain = (views[i].wallets.get(top.wallet) ?? 0n) - (views[i - 1].wallets.get(top.wallet) ?? 0n);
      if (gain > 0n && (!jump || gain > jump.gain)) jump = { gain, from: views[i - 1].ts, to: views[i].ts };
    }
    allTop = {
      usd: gammaToUsd(top.amount),
      share: share(top.amount, latest.outside),
      netuid: placesOfTop[0][0],
      netuidShare: share(placesOfTop[0][1], top.amount),
      outsideShareWithout: total - top.amount > 0n ? share(latest.outside - top.amount, total - top.amount) : null,
      // Most of it appeared between these two readings (only when "most" is true: over half).
      mostlyBetween: jump && jump.gain * 2n > top.amount ? { from: new Date(jump.from).toISOString(), to: new Date(jump.to).toISOString() } : null,
    };
  }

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
    outsideShareWeek: week && week.outsideUsd + week.emissionUsd + week.buybackUsd > 0 ? week.outsideUsd / (week.outsideUsd + week.emissionUsd + week.buybackUsd) : null,
    // Teams buying their own service: so far, and in the last 7 days. Not outside money and not emission-funded.
    buybackUsd: gammaToUsd(latest.buyback),
    buybackWeekUsd: week ? week.buybackUsd : null,
    // How much of the outside money came from the single largest outside wallet. Shown beside the totals; the levels do not use it.
    outsideTopWallet: allTop,
    outsideTopWalletWeek: weekTop,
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
    daily: views.map((v) => ({ ts: v.ts, outsideUsd: gammaToUsd(v.outside), emissionUsd: gammaToUsd(v.emission), buybackUsd: gammaToUsd(v.buyback) })),
  };
}

// snapshot: the latest reading. events: full history if it was ever loaded (optional).
// series: all saved readings, oldest first, about a day apart (optional).
export function computeMetrics(snapshot, events = [], series = [], { buybacks = TEAM_BUYBACKS } = {}) {
  const ownerOf = ownerLookup(snapshot, events, series);
  const hasEvents = events.length > 0;
  const hasSeries = series.length >= 3;
  const hasHistory = hasEvents || hasSeries;
  const seriesDays = hasSeries ? activeDaysFromSeries(series, ownerOf) : null;
  const fromEmissions = emissionWallets(snapshot, series);
  const teamOwn = buybackWallets(snapshot, ownerOf, fromEmissions, fromEmissions ? buybacks : []);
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
      buybackSpentUsd: null,
      outsideSpentUsd: null,
      outsidePayers: null,
      outsideTopWalletUsd: null,
      outsideTopWalletShare: null,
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

    // Split the spending: wallets of other subnets paying from their emissions, the team's own buybacks, and everyone else.
    if (fromEmissions) {
      const subsidised = fromEmissions.get(netuid) ?? new Set();
      const own = teamOwn.get(netuid) ?? new Set();
      let emissionSpent = 0n;
      let buybackSpent = 0n;
      let outsidePayers = 0;
      let outsideTop = 0n;
      for (const [payer, amount] of byPayer) {
        if (subsidised.has(payer)) emissionSpent += amount;
        else if (own.has(payer)) buybackSpent += amount;
        else {
          outsidePayers += 1;
          if (amount > outsideTop) outsideTop = amount;
        }
      }
      m.emissionSpentUsd = gammaToUsd(emissionSpent);
      m.buybackSpentUsd = gammaToUsd(buybackSpent);
      m.outsideSpentUsd = gammaToUsd(spent - emissionSpent - buybackSpent);
      m.outsidePayers = outsidePayers;
      m.outsideTopWalletUsd = gammaToUsd(outsideTop);
      m.outsideTopWalletShare = share(outsideTop, spent - emissionSpent - buybackSpent);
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
      buybackSpentUsd: fromEmissions ? subnets.reduce((t, s) => t + s.buybackSpentUsd, 0) : null,
      outsideSpentUsd: fromEmissions ? subnets.reduce((t, s) => t + s.outsideSpentUsd, 0) : null,
      outstandingUsd: subnets.reduce((t, s) => t + s.outstandingUsd, 0),
      payers: allPayers.size,
      holders: new Set(snapshot.deposits.map((d) => d.coldkey)).size,
    },
    signals: demandSignals(snapshot, events, series, subnets, { buybacks }),
    subnets,
  };
}

const usd = (n) => (n === null ? '—' : `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`);
const pct = (n) => (n === null ? '—' : `${Math.round(n * 100)}%`);

export function formatReport(report) {
  const t = report.totals;
  const lines = [
    `Subnet Ledger · block ${report.block} · ${new Date(report.ts).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    ...(t.outsideSpentUsd === null ? [] : [`Outside money ${usd(t.outsideSpentUsd)} · paid by other subnets from their emissions ${usd(t.emissionSpentUsd)}${t.buybackSpentUsd > 0 ? ` · teams' own buybacks ${usd(t.buybackSpentUsd)}` : ''}`]),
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
