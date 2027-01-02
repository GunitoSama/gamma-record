// Builds the public Subnet Ledger site from a report: a page for people (index.html),
// the same numbers for programs and AI agents (feed.json), and a plain guide for AI readers (llms.txt).
// Only totals are published. The one wallet address that appears is Subnet Ledger's own buyer wallet.
import { gammaToUsd } from './units.js';
import { SIGNAL_LEVELS, TEAM_BUYBACKS } from './metrics.js';
import { INDEXNOW_KEY } from './indexnow.js';

// Names for the subnets seen so far. A subnet not listed here is shown by number only.
// Display names as each team publishes them (on-chain service listing or own site). Labels only, not findings.
export const SUBNET_NAMES = { 4: 'Targon', 19: 'Blockmachine', 22: 'Desearch', 24: 'ms.computer', 28: 'SayGM', 34: 'Yugos', 51: 'Lium', 53: 'Engy', 64: 'Chutes', 75: 'Hippius', 80: 'OpenRoboto', 90: 'KubeTEE', 94: 'Cathedral', 110: 'Green Compute', 117: 'everyframe', 118: 'Ditto', 127: 'Zils', 130: 'Atlasbox', 67: 'Harnyx', 23: 'Trishool', 84: 'Soren', 26: 'Pocket', 36: 'Weir', 76: 'Ormas', 81: 'Reliquary', 85: 'Vidaio', 91: 'Cascade', 105: 'Beam', 116: 'Carbon', 131: 'Unidroid', 134: 'Chain Insights' };

// The chain only began keeping a running total of spending on this date.
export const COUNTING_SINCE = '2026-11-19';

// How the split between outside money and emission-funded spending is made, in one sentence.
export const EMISSION_NOTE = 'A subnet can pay part of its own token emissions into another subnet\'s Gamma, and the chain credits that Gamma to the paying subnet\'s owner wallet. Spending by those wallets is counted as paid from emissions, and all other spending as outside money, apart from a team\'s own buybacks, which are counted as their own group. Such a wallet could also buy Gamma with its own TAO, so the emissions figure may be slightly too high.';

const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const usd = (n) => (n === null || n === undefined ? '—' : `$${Math.round(n).toLocaleString('en-US')}`);
const pct = (n) => (n === null || n === undefined ? '—' : `${Math.round(n * 100)}%`);
const day = (ts) => new Date(ts).toISOString().slice(0, 10);
// "SN51 Lium" with the number set apart as a small badge.
const badge = (netuid) => `<span class="sn">SN${netuid}</span>${SUBNET_NAMES[netuid] ? esc(SUBNET_NAMES[netuid]) : ''}`;
const label = (netuid) => (SUBNET_NAMES[netuid] ? `SN${netuid} ${SUBNET_NAMES[netuid]}` : `SN${netuid}`);

// The single largest outside wallet, in words: "$115,287 from one wallet, all at SN53 Engy, most of it between Dec 18 and Dec 19".
// Shown wherever outside money is shown, so one large payment cannot pass for broad demand. The wallet itself is never named.
export function topWalletWords(w) {
  if (!w) return null;
  const where = w.netuidShare > 0.5 ? `, ${w.netuidShare >= 0.995 ? 'all' : 'mostly'} at ${label(w.netuid)}` : '';
  const short = (iso) => niceDate(iso).replace(/, \d{4}$/, '');
  const when = w.mostlyBetween ? `, most of it between ${short(w.mostlyBetween.from)} and ${short(w.mostlyBetween.to)}` : '';
  return `${usd(w.usd)} from one wallet${where}${when}`;
}
// "One wallet paid $115,287 of it (73%), all at SN53 Engy."
export function topWalletSentence(w, ofWhat = 'it') {
  if (!w) return null;
  const where = w.netuidShare > 0.5 ? `, ${w.netuidShare >= 0.995 ? 'all' : 'mostly'} at ${label(w.netuid)}` : '';
  const short = (iso) => niceDate(iso).replace(/, \d{4}$/, '');
  const when = w.mostlyBetween ? `, most of it between ${short(w.mostlyBetween.from)} and ${short(w.mostlyBetween.to)}` : '';
  return `One wallet paid ${usd(w.usd)} of ${ofWhat} (${sharePct(w.share)})${where}${when}.`;
}
// A share in words that never shows 100% when it is not all of it.
const sharePct = (n) => (n === null || n === undefined ? '—' : n >= 0.995 && n < 1 ? 'over 99%' : `${Math.round(n * 100)}%`);

// A team's own buybacks, for the feed and the pages: which subnet, how much, and on what basis it was moved out of outside money.
const hasBuyback = (x) => typeof x?.buybackSpentUsd === 'number' && x.buybackSpentUsd > 0;
// "SN53 Engy" or "SN53 Engy and SN64 Chutes": the teams whose buybacks are counted.
const buybackTeams = (feed) => (feed.teamBuybacks ?? []).map((b) => label(b.netuid)).join(' and ');
// "buying its own service" for one team, "buying their own services" for several.
const buyingOwn = (feed) => ((feed.teamBuybacks ?? []).length > 1 ? 'buying their own services' : 'buying its own service');

// The three parts of the total, listed under the front-page total beside the chart, with a bar showing their shares: outside money, emissions, and a team's own buyback.
// The largest single outside wallet sits as one short line under outside money, so that number is never shown without it.
function mixRows(feed) {
  const t = feed.totals;
  const part = (n) => `${Math.round((n / t.spentUsd) * 100)}%`;
  const w = feed.demandSignals?.outsideTopWallet;
  const row = (cls, name, amount, sub = '') => `<div class="${cls}"><dt>${name}</dt><dd>${usd(amount)}</dd><dd class="p">${part(amount)} of the total</dd>${sub}</div>`;
  // How we know a buyback is one: the team's own statement, with its date, when there is a single team to speak of.
  const told = (feed.teamBuybacks ?? []).length === 1 && feed.teamBuybacks[0].basis === 'team statement' && feed.teamBuybacks[0].saidOn ? feed.teamBuybacks[0] : null;
  const said = told ? `<dd class="one">Confirmed by ${esc(told.name ?? 'the team')}, ${esc(niceDate(told.saidOn))}. <a href="method.html#buyback">How we know</a></dd>` : '';
  const seg = (cls, amount) => `<i class="${cls}" style="width:${((amount / t.spentUsd) * 100).toFixed(1)}%"></i>`;
  return `<div class="sharebar" aria-hidden="true">${seg('out', t.outsideSpentUsd)}${seg('emi', t.emissionSpentUsd)}${hasBuyback(t) ? seg('own', t.buybackSpentUsd) : ''}</div>
    <dl class="parts">
      ${row('out', 'Outside money', t.outsideSpentUsd, w && w.outsideShareWithout !== null ? `<dd class="one">Largest single wallet: ${usd(w.usd)}. Without it, ${pct(w.outsideShareWithout)} of the total.</dd>` : '')}
      ${row('emi', 'Other subnets, from their emissions', t.emissionSpentUsd)}${hasBuyback(t) ? `
      ${row('own', `${esc(buybackTeams(feed) || 'A subnet team')} ${buyingOwn(feed)}`, t.buybackSpentUsd, said)}` : ''}
    </dl>`;
}

// "This is who we are", as four cells in the page head. The counts are real: services paid (kept by hand in BOUGHT),
// write-ups published on the Purchases page (the earliest one dates the start of our buying), and subnets that accept Gamma in the latest reading.
function whoCells(feed, shown) {
  const published = shown.length;
  // Our buying history starts with the earliest entry on the Purchases page.
  const first = shown.map((r) => r.date).filter(Boolean).sort()[0];
  const cell = (name, value, text) => `<li><span class="cname">${name}</span><b>${value}</b><small>${text}</small></li>`;
  return `<ul class="cells who">
    ${cell('We buy', `${BOUGHT.paid} services`, `paid at list price with our own funds${first ? ` since ${esc(niceDate(first))}` : ''}; ${BOUGHT.hourly} checked about once an hour`)}
    ${cell('We publish', `${published} ${published === 1 ? 'write-up' : 'write-ups'}`, 'what was charged, what was delivered and what failed')}
    ${FOUND_AND_FIXED.length > 0 ? cell('Found and fixed', `${FOUND_AND_FIXED.length} ${FOUND_AND_FIXED.length === 1 ? 'fault' : 'faults'}`, `we reported to teams and the teams fixed, each with our re-test. <a href="#fixed">See them</a>.`) : ''}
    ${cell('We read the chain', `${feed.totals.subnetsAcceptingGamma} subnets`, 'that accept Gamma: who pays for their services, read every day')}
    ${cell('Independent', 'No sponsors', `No stake in any subnet; the author holds TAO, Bittensor's main token. <a href="method.html">How this is done</a>.`)}
  </ul>`;
}

// Total spent to date at each daily reading.
export function spendTrend(series) {
  return series.map((snap) => ({ date: day(snap.ts), spentUsd: Math.round(snap.spent.reduce((t, row) => t + gammaToUsd(row.amount), 0)) }));
}

// Adds outside money so far to each day of the trend, when the readings record the split.
// The rest of each day's total was paid by other subnets from their emissions.
export function withOutside(trend, signals) {
  if (!signals?.daily?.length) return trend;
  const byDay = new Map(signals.daily.map((d) => [day(d.ts), d]));
  return trend.map((p) => {
    const d = byDay.get(p.date);
    if (!d) return p;
    const outsideSpentUsd = Math.min(Math.round(d.outsideUsd), p.spentUsd);
    // A team's own buybacks so far, kept apart from outside money. Only present once there is one.
    return d.buybackUsd > 0 ? { ...p, outsideSpentUsd, buybackSpentUsd: Math.min(Math.round(d.buybackUsd), p.spentUsd - outsideSpentUsd) } : { ...p, outsideSpentUsd };
  });
}

// Spent to date on one subnet at each daily reading.
export function subnetTrend(series, netuid) {
  return series.map((snap) => ({ date: day(snap.ts), spentUsd: Math.round(snap.spent.filter((row) => row.netuid === netuid).reduce((t, row) => t + gammaToUsd(row.amount), 0)) }));
}

// What changed over the last seven daily readings, in plain sentences. Empty until there is a week of readings.
export function weeklyFindings(feed, series) {
  if (series.length < 8) return [];
  const then = series.at(-8);
  const before = new Map();
  for (const row of then.spent) before.set(row.netuid, (before.get(row.netuid) ?? 0) + gammaToUsd(row.amount));
  const totalBefore = [...before.values()].reduce((t, v) => t + v, 0);
  const added = feed.totals.spentUsd - totalBefore;
  const lines = [`$${Math.round(added).toLocaleString('en-US')} was spent in the last 7 days, bringing the total to $${feed.totals.spentUsd.toLocaleString('en-US')}.`];
  // A team buying its own service is not ranked as a subnet taking in money, so each team's buyback this week is taken
  // off its subnet. A team whose first buyback came inside the week bought all of its listed amount this week. The rest
  // of the week's buyback total belongs to the older entry when there is exactly one; with several older entries the
  // split is not known, so nothing more is taken off.
  const buybacks = (feed.teamBuybacks ?? []).filter((b) => b.usd > 0);
  const weekTotal = feed.demandSignals?.buybackWeekUsd > 0 ? feed.demandSignals.buybackWeekUsd : 0;
  const since = day(then.ts);
  const ownBy = new Map();
  if (weekTotal > 0) {
    const recent = buybacks.filter((b) => b.paidOn && b.paidOn >= since);
    const older = buybacks.filter((b) => !(b.paidOn && b.paidOn >= since));
    for (const b of recent) ownBy.set(b.netuid, b.usd);
    const left = weekTotal - recent.reduce((t, b) => t + b.usd, 0);
    if (older.length === 1 && left >= 1) ownBy.set(older[0].netuid, left);
  }
  const ownWeek = [...ownBy.values()].reduce((t, v) => t + v, 0);
  const ownNames = buybacks.filter((b) => ownBy.has(b.netuid)).map((b) => label(b.netuid)).join(' and ');
  const movers = feed.subnets
    .map((s) => ({ s, gain: s.spentUsd - (before.get(s.netuid) ?? 0) - (ownBy.get(s.netuid) ?? 0) }))
    .filter((m) => m.gain >= 1)
    .sort((a, b) => b.gain - a.gain);
  const rest7 = added - ownWeek;
  if (movers.length > 0 && rest7 > 0) {
    const top = movers[0];
    lines.push(ownWeek > 0
      ? `Not counting ${ownNames}'s own buyback, ${label(top.s.netuid)} took in the most: $${Math.round(top.gain).toLocaleString('en-US')}, or ${Math.round((top.gain / rest7) * 100)}% of the rest of the week's spending.`
      : `${label(top.s.netuid)} took in the most: $${Math.round(top.gain).toLocaleString('en-US')}, or ${Math.round((top.gain / added) * 100)}% of the week's spending.`);
    const rest = movers.slice(1, 4).map((m) => `${label(m.s.netuid)} +$${Math.round(m.gain).toLocaleString('en-US')}`);
    if (rest.length > 0) lines.push(`Next: ${rest.join(', ')}.`);
  }
  const fresh = feed.subnets.filter((s) => s.spentUsd >= 1 && (before.get(s.netuid) ?? 0) < 1);
  if (fresh.length > 0) lines.push(`First spending seen this week on ${fresh.map((s) => label(s.netuid)).join(', ')}.`);
  const quiet = feed.subnets.filter((s) => (before.get(s.netuid) ?? 0) >= 100 && s.spentUsd - (before.get(s.netuid) ?? 0) < 1);
  if (quiet.length > 0) lines.push(`No new spending this week on ${quiet.map((s) => label(s.netuid)).join(', ')}.`);
  const g = feed.demandSignals;
  if (g && g.buybackWeekUsd > 0) lines.push(`${usd(g.buybackWeekUsd)} of this week's spending was ${(feed.teamBuybacks ?? []).length === 1 ? `${buybackTeams(feed)} buying its own service` : 'subnet teams buying their own service (see Team buybacks)'}. It is counted as a team's own buyback, not as outside money.`);
  if (g && typeof g.outsideWeekUsd === 'number' && g.outsideTopWalletWeek) {
    const w = g.outsideTopWalletWeek;
    lines.push(`Outside money this week: $${g.outsideWeekUsd.toLocaleString('en-US')}. ${topWalletSentence(w)}${w.outsideShareWeekWithout === null || typeof g.outsideShareWeek !== 'number' ? '' : ` Outside share of the week: ${Math.round(g.outsideShareWeek * 100)}%, or ${Math.round(w.outsideShareWeekWithout * 100)}% without that wallet.`}`);
  }
  return lines;
}

export function buildFeed(report, series = []) {
  return {
    name: 'Subnet Ledger',
    description: 'Gamma spending on Bittensor subnet services, read from the public chain once a day: outside money, Gamma paid by other subnets from their emissions, and teams\' own buybacks, with paying wallets, concentration and repeat buyers per subnet. Published by Subnet Ledger, which also buys subnet services with its own money and publishes what happened.',
    updated: new Date(report.ts).toISOString(),
    block: report.block,
    countingSince: COUNTING_SINCE,
    caveats: [
      `Spending before ${COUNTING_SINCE} is not included, because the chain did not keep a running total until then.`,
      'A paying wallet is not always one customer: a service can pay on behalf of many customers.',
      'payersUnconfirmed = true means some payers closed their deposit, so the count may be too high.',
      EMISSION_NOTE,
    ],
    totals: {
      spentUsd: Math.round(report.totals.spentUsd),
      outsideSpentUsd: report.totals.outsideSpentUsd === null || report.totals.outsideSpentUsd === undefined ? null : Math.round(report.totals.outsideSpentUsd),
      emissionSpentUsd: report.totals.emissionSpentUsd === null || report.totals.emissionSpentUsd === undefined ? null : Math.round(report.totals.emissionSpentUsd),
      buybackSpentUsd: report.totals.buybackSpentUsd === null || report.totals.buybackSpentUsd === undefined ? null : Math.round(report.totals.buybackSpentUsd),
      payers: report.totals.payers,
      payersUpperBound: report.subnets.some((s) => s.unknownOwnerPayers > 0),
      subnetsWithSpend: report.totals.subnetsWithSpend,
      subnetsAcceptingGamma: report.totals.subnetsEnabled,
      unspentUsd: Math.round(report.totals.outstandingUsd),
      walletsHoldingGamma: report.totals.holders,
    },
    subnets: report.subnets
      .filter((s) => s.spentUsd >= 0.5 || s.outstandingUsd >= 0.5)
      .map((s) => ({
        netuid: s.netuid,
        name: SUBNET_NAMES[s.netuid] ?? null,
        spentUsd: Math.round(s.spentUsd),
        outsideSpentUsd: s.outsideSpentUsd === null || s.outsideSpentUsd === undefined ? null : Math.round(s.outsideSpentUsd),
        emissionSpentUsd: s.emissionSpentUsd === null || s.emissionSpentUsd === undefined ? null : Math.round(s.emissionSpentUsd),
        buybackSpentUsd: s.buybackSpentUsd === null || s.buybackSpentUsd === undefined ? null : Math.round(s.buybackSpentUsd),
        emissionShare: s.emissionFundedSpendShare === null || s.emissionFundedSpendShare === undefined ? null : Number(s.emissionFundedSpendShare.toFixed(4)),
        outsidePayers: s.outsidePayers ?? null,
        outsideTopWalletUsd: s.outsideTopWalletUsd === null || s.outsideTopWalletUsd === undefined ? null : Math.round(s.outsideTopWalletUsd),
        outsideTopWalletShare: s.outsideTopWalletShare === null || s.outsideTopWalletShare === undefined ? null : Number(s.outsideTopWalletShare.toFixed(4)),
        shareOfAllSpend: report.totals.spentUsd > 0 ? Number((s.spentUsd / report.totals.spentUsd).toFixed(4)) : null,
        payers: s.payers,
        payersUnconfirmed: s.unknownOwnerPayers > 0,
        topWalletShare: s.topPayerShare === null ? null : Number(s.topPayerShare.toFixed(4)),
        repeatPayerShare: s.repeatRate === null ? null : Number(s.repeatRate.toFixed(4)),
        unspentUsd: Math.round(s.outstandingUsd),
        read: s.read.text,
      })),
    // Payments counted as a team buying its own service, and why: the team's own statement, or proof on the chain.
    teamBuybacks: report.subnets.filter((s) => s.buybackSpentUsd > 0).map((s) => {
      const entry = TEAM_BUYBACKS.find((b) => b.netuid === s.netuid);
      return { netuid: s.netuid, name: SUBNET_NAMES[s.netuid] ?? null, usd: Math.round(s.buybackSpentUsd), basis: entry?.basis ?? null, saidOn: entry?.saidOn ?? null, paidOn: entry?.paidOn ?? null, source: entry?.source ?? null, updates: entry?.updates ?? [] };
    }),
    demandSignals: feedSignals(report.signals),
    trend: withOutside(spendTrend(series), report.signals),
  };
}

// "Gamma demand signals": five things we watch, each with the level we watch for. The levels are our judgment and say so.
const round4 = (n) => (n === null || n === undefined ? null : Number(n.toFixed(4)));
function feedSignals(g) {
  if (!g) return null;
  return {
    note: 'Levels are Subnet Ledger\'s own judgment, not a standard.',
    levels: SIGNAL_LEVELS,
    historyDays: g.historyDays,
    outsideWeekUsd: g.outsideWeekUsd === null ? null : Math.round(g.outsideWeekUsd),
    outsideWeeksUsd: g.outsideWeeksUsd.map((w) => (w === null ? null : Math.round(w))),
    outsideShare: round4(g.outsideShare),
    outsideShareWeek: round4(g.outsideShareWeek),
    // Teams buying their own service, so far and in the last 7 days. Counted apart from outside money and from emissions.
    buybackUsd: Math.round(g.buybackUsd ?? 0),
    buybackWeekUsd: g.buybackWeekUsd === null || g.buybackWeekUsd === undefined ? null : Math.round(g.buybackWeekUsd),
    // The single largest outside wallet (never named): its dollars, its share of outside money, the subnet that got most of it,
    // and the outside share without it. Shown beside the totals only; the signal levels do not use it.
    outsideTopWallet: g.outsideTopWallet ? { usd: Math.round(g.outsideTopWallet.usd), share: round4(g.outsideTopWallet.share), netuid: g.outsideTopWallet.netuid, netuidShare: round4(g.outsideTopWallet.netuidShare), outsideShareWithout: round4(g.outsideTopWallet.outsideShareWithout), mostlyBetween: g.outsideTopWallet.mostlyBetween } : null,
    outsideTopWalletWeek: g.outsideTopWalletWeek ? { usd: Math.round(g.outsideTopWalletWeek.usd), share: round4(g.outsideTopWalletWeek.share), netuid: g.outsideTopWalletWeek.netuid, netuidShare: round4(g.outsideTopWalletWeek.netuidShare), outsideShareWeekWithout: round4(g.outsideTopWalletWeek.outsideShareWeekWithout) } : null,
    emissionTopSubnet: g.emissionTopSubnet ? { netuid: g.emissionTopSubnet.netuid, share: round4(g.emissionTopSubnet.share) } : null,
    returning: g.returning,
    topBuyer: { ...g.topBuyer, lowest: round4(g.topBuyer.lowest), highest: round4(g.topBuyer.highest) },
    agentBuyersSeen: g.agentBuyersSeen,
  };
}

export const SIGNALS_INTRO = 'Five things we watch to see whether Gamma spending is turning into demand from outside customers. Each level is our own judgment, not an industry standard. Subnet Ledger\'s author holds TAO, Bittensor\'s main token.';

function signalRows(g) {
  const L = g.levels;
  // How far each signal is toward its level: a share from 0 to 1 shown as a bar, and a few plain words.
  // Colour follows the distance only: green once reached, yellow from halfway, orange before that, grey when there is nothing to measure yet.
  const toward = (part, words) => {
    const share = Math.max(0, Math.min(1, part));
    return { share, tone: share >= 0.5 ? 'mid' : 'low', words: words ?? `${Math.round(share * 100)}% of the way` };
  };
  const reached = { share: 1, tone: 'ok', words: 'Reached' };
  const waiting = (words, share = null) => ({ share, tone: 'none', words });
  const weeksKnown = g.outsideWeeksUsd.filter((w) => w !== null);
  const sustained = weeksKnown.length === L.weeksInARow && weeksKnown.every((w) => w >= L.outsideWeekUsd);
  const rows = [
    {
      name: 'Outside money per week',
      what: 'Gamma spent in the last 7 days that did not come from another subnet\'s emissions.',
      value: g.outsideWeekUsd === null ? '—' : usd(g.outsideWeekUsd),
      detail: g.outsideWeekUsd === null ? 'Needs a week of daily readings.' : `in the last 7 days${g.outsideTopWalletWeek ? `; ${usd(g.outsideTopWalletWeek.usd)} of it (${pct(g.outsideTopWalletWeek.share)}) from one wallet` : ''}`,
      level: `Above ${usd(L.outsideWeekUsd)} a week, ${L.weeksInARow} weeks in a row`,
      status: g.outsideWeekUsd === null ? waiting('Too early to measure') : sustained ? reached : g.outsideWeekUsd >= L.outsideWeekUsd ? { share: 1, tone: 'mid', words: `Above it for ${weeksKnown.findIndex((w) => w < L.outsideWeekUsd) === -1 ? weeksKnown.length : weeksKnown.findIndex((w) => w < L.outsideWeekUsd)} of ${L.weeksInARow} weeks` } : toward(g.outsideWeekUsd / L.outsideWeekUsd),
    },
    {
      name: 'Outside share',
      what: `Outside money as a share of all Gamma spending. The rest is subnets paying each other from their emissions${g.buybackUsd > 0 ? ', and teams buying their own service' : ''}.`,
      value: pct(g.outsideShare),
      detail: `of all Gamma spent so far${g.outsideShareWeek === null ? '' : `; ${pct(g.outsideShareWeek)} in the last 7 days`}.${g.outsideTopWallet && g.outsideTopWallet.outsideShareWithout !== null ? ` Without the largest outside wallet: ${pct(g.outsideTopWallet.outsideShareWithout)}.` : ''}${g.emissionTopSubnet ? ` ${pct(g.emissionTopSubnet.share)} of the emission-funded spending went to ${label(g.emissionTopSubnet.netuid)}.` : ''}`,
      level: `Above ${pct(L.outsideShare)}`,
      status: g.outsideShare === null ? waiting('Too early to measure') : g.outsideShare > L.outsideShare ? reached : toward(g.outsideShare / L.outsideShare),
    },
    {
      name: 'Buyers who come back',
      what: `Outside wallets that bought in ${L.repeatWeeks} or more separate weeks.`,
      value: g.returning.measured ? `${g.returning.wallets}${g.returning.upperBound ? '*' : ''}` : '—',
      detail: g.returning.measured ? `wallets${g.returning.upperBound ? ', at most' : ''}` : `${g.historyDays} days of readings so far. We will not state a number before there are ${L.repeatHistoryDays}.`,
      level: `${L.repeatWallets} or more wallets`,
      status: !g.returning.measured ? waiting(`Too early to measure: day ${Math.min(g.historyDays, L.repeatHistoryDays)} of ${L.repeatHistoryDays}`, g.historyDays / L.repeatHistoryDays) : g.returning.wallets >= L.repeatWallets ? reached : toward(g.returning.wallets / L.repeatWallets),
    },
    {
      name: 'Largest buyer\'s share',
      what: `At each subnet with ${usd(L.mainServiceUsd)} or more of Gamma spending, the share that came from its single largest wallet.`,
      value: g.topBuyer.services === 0 ? '—' : `${g.topBuyer.above} of ${g.topBuyer.services}`,
      detail: g.topBuyer.services === 0 ? 'No subnet has that much spending yet.' : `subnets have one wallet above ${pct(L.topBuyerShare)}. The largest wallet's share ranges from ${pct(g.topBuyer.lowest)} to ${pct(g.topBuyer.highest)}.`,
      level: `No wallet above ${pct(L.topBuyerShare)} at any of them`,
      status: g.topBuyer.services === 0 ? waiting('Too early to measure') : g.topBuyer.above === 0 ? reached : toward((g.topBuyer.services - g.topBuyer.above) / g.topBuyer.services, `${g.topBuyer.services - g.topBuyer.above} of ${g.topBuyer.services} subnets there`),
    },
    {
      name: 'Agents buying',
      what: 'Services that buy on behalf of AI agents, appearing among the largest outside buyers. This one is judged by hand, not computed.',
      value: g.agentBuyersSeen ? 'Seen' : '—',
      detail: g.agentBuyersSeen ? '' : 'We have not identified one among the largest outside buyers.',
      level: 'Agent buyers among the largest outside buyers',
      status: g.agentBuyersSeen ? reached : waiting('Not yet seen'),
    },
  ];
  // Short forms for the strip at the top of the front page.
  rows[0].short = { value: g.outsideWeekUsd === null ? '—' : shortUsd(g.outsideWeekUsd), of: `last 7 days, level ${shortUsd(L.outsideWeekUsd)} a week` };
  // Shown beside the share whenever it is known, so a single large payment cannot carry the number on its own.
  const without = g.outsideTopWallet?.outsideShareWithout;
  rows[1].short = { value: pct(g.outsideShare), of: Number.isFinite(without) ? `${pct(without)} without the largest wallet's ${shortUsd(g.outsideTopWallet.usd)}. Level ${pct(L.outsideShare)}` : `of all Gamma spent, level ${pct(L.outsideShare)}` };
  rows[2].short = { value: g.returning.measured ? `${g.returning.wallets}${g.returning.upperBound ? '*' : ''}` : `Day ${Math.min(g.historyDays, L.repeatHistoryDays)}`, of: g.returning.measured ? `wallets, level ${L.repeatWallets}` : `of ${L.repeatHistoryDays} before we state a number` };
  rows[3].short = { value: g.topBuyer.services === 0 ? '—' : `${g.topBuyer.above} of ${g.topBuyer.services}`, of: `big subnets have one wallet above ${pct(L.topBuyerShare)}; level none` };
  rows[4].short = { value: g.agentBuyersSeen ? 'Seen' : 'Not yet', of: 'agents among the largest buyers' };
  if (!g.returning.measured) rows[2].short.words = 'Too early to measure';
  return rows;
}

// The five signals in one row under the page head, linking to the full panel further down.
// The dark band under the page head. It opens with the Gamma record (total, its parts and the chart, passed in as `lead`) and, when there are signals, ends with the five of them.
function signalsStrip(feed, lead = '') {
  const g = feed.demandSignals;
  if (!g) return lead ? `
<div class="strip"><div class="wrap">${lead}</div></div>` : '';
  const rows = signalRows(g);
  const hit = rows.filter((r) => r.status.tone === 'ok').length;
  return `
<div class="strip"><div class="wrap">${lead}
  <div class="striphead"><b>Is Gamma spending turning into outside demand? ${hit} of ${rows.length} levels reached.</b><span>The levels are our own judgment. The author holds TAO. <a href="spending.html#signals">All five signals, explained</a></span></div>
  <ol class="cells">
    ${rows.map((r) => `<li><span class="cname">${esc(r.name)}</span><b>${esc(r.short.value)}</b><small>${esc(r.short.of)}</small>${r.status.share === null ? '<span class="meter none" aria-hidden="true"></span>' : `<span class="meter ${r.status.tone}" aria-hidden="true"><i style="width:${Math.max(2, Math.round(r.status.share * 100))}%"></i></span>`}<span class="state ${r.status.tone}">${esc(r.short.words ?? r.status.words)}</span></li>`).join('\n    ')}
  </ol>
</div></div>`;
}

function signalsPanel(feed) {
  const g = feed.demandSignals;
  if (!g) return '';
  const rows = signalRows(g);
  return `
  <section>
  <h2 id="signals">Gamma demand signals</h2>
  <p class="soft" style="max-width:86ch">${esc(SIGNALS_INTRO)}</p>
  <div class="signals panel">
    ${rows.map((r, i) => `<div class="signal">
      <div class="sname"><i>${i + 1}</i><div><b>${esc(r.name)}</b><small>${esc(r.what)}</small></div></div>
      <div class="snow"><span class="slab">Now</span><b>${esc(r.value)}</b><small>${esc(r.detail)}</small></div>
      <div class="slevel"><span class="slab">Level we watch for · our judgment</span><span class="sl">${esc(r.level)}</span>${r.status.share === null ? '' : `<span class="meter ${r.status.tone}" aria-hidden="true"><i style="width:${Math.max(2, Math.round(r.status.share * 100))}%"></i></span>`}<span class="state ${r.status.tone}">${esc(r.status.words)}</span></div>
    </div>`).join('\n    ')}
  </div>
  <p class="key"><small>The bar shows how far each signal is toward its level. <span class="state low">Orange</span> is less than halfway, <span class="state mid">yellow</span> is halfway or more, <span class="state ok">green</span> is reached, and <span class="state none">grey</span> means there is nothing to measure yet. The colours describe Gamma as a whole, not any one subnet.</small></p>${g.returning.upperBound ? '\n  <p class="key"><small>* Some payers closed their deposit, so the wallet behind them cannot be seen and the count may be too high.</small></p>' : ''}
  </section>`;
}

function withFindings(feed, series) {
  return { ...feed, thisWeek: weeklyFindings(feed, series) };
}

export function buildLlmsTxt(feed, baseUrl = '') {
  const top = feed.subnets.slice(0, 5).map((s) => `- SN${s.netuid}${s.name ? ` ${s.name}` : ''}: $${s.spentUsd.toLocaleString('en-US')} from ${s.payers} paying wallets, ${s.read}`);
  return [
    '# Subnet Ledger',
    '',
    '> Subnet Ledger is an independent buyer\'s record of Bittensor. This file covers its daily record of Gamma (USD-pegged credits) spending on subnet services, read from the public Bittensor chain once a day. Subnet Ledger holds no stake in any subnet. Its author holds TAO.',
    '',
    '## What Subnet Ledger adds to raw Gamma data',
    '- Raw Gamma balances, deposits and services can be read from the chain or from indexers such as the Taostats Gamma API. Subnet Ledger interprets them; it is not a data API.',
    '- Outside money vs emissions: it separates Gamma paid by outside buyers from Gamma that other subnets pay into a service from their emissions.',
    '- Paid test purchases: it buys subnet services with its own money and publishes the cost, what arrived, whether the charge matched the price list, and what failed.',
    '- Buyer patterns: paying wallets, repeat buyers, and how much of a subnet\'s spending comes from its single largest wallet.',
    `- Purchases: ${baseUrl}/purchases.html · Gamma spending in full: ${baseUrl}/spending.html · Method: ${baseUrl}/method.html · Facts and how to cite: ${baseUrl}/facts.html`,
    '',
    '## How to cite',
    `- ${citation(feed)}`,
    '- Please name Subnet Ledger and link https://subnetledger.com, and say the numbers are Gamma payments only, not total revenue.',
    '',
    `Updated ${feed.updated.slice(0, 10)} at block ${feed.block}. All data as JSON: ${baseUrl}/feed.json`,
    '',
    '## What each field means',
    '- spentUsd: Gamma spent on the subnet\'s services, in US dollars, since ' + feed.countingSince,
    '- outsideSpentUsd: the part of spentUsd that did not come from other subnets\' emissions and is not a team\'s own buyback',
    '- emissionSpentUsd / emissionShare: the part spent by owner wallets of other subnets that pay their emissions into this subnet\'s Gamma',
    '- buybackSpentUsd: the part that was the subnet team buying its own service (a buyback). Not outside money and not emission-funded. teamBuybacks lists each one with its basis: the team\'s own statement, or proof on the chain',
    '- payers: distinct owner wallets that spent',
    '- topWalletShare: share of the spending that came from the single largest wallet (high = one customer dominates)',
    '- outsideTopWalletUsd / outsideTopWalletShare: outside money from the single largest outside wallet, and its share of the outside money',
    '- demandSignals.outsideTopWallet: the largest outside wallet across all subnets (never named), its share of outside money, and the outside share without it',
    '- repeatPayerShare: share of payers whose spending rose on two or more separate days (high = customers come back)',
    '- read: a one-line plain summary of the pattern',
    '',
    '## Right now',
    `- Total: $${feed.totals.spentUsd.toLocaleString('en-US')} spent by ${feed.totals.payers} wallets across ${feed.totals.subnetsWithSpend} subnets`,
    ...(feed.totals.outsideSpentUsd === null ? [] : [`- Of that, $${feed.totals.outsideSpentUsd.toLocaleString('en-US')} was outside money and $${feed.totals.emissionSpentUsd.toLocaleString('en-US')} was paid by other subnets from their emissions${hasBuyback(feed.totals) ? `. $${feed.totals.buybackSpentUsd.toLocaleString('en-US')} was a team's own buyback (${buybackTeams(feed)}), counted apart from both` : ''}`]),
    ...(feed.demandSignals?.outsideTopWallet ? [`- ${topWalletSentence(feed.demandSignals.outsideTopWallet, 'the outside money')} Outside share: ${pct(feed.demandSignals.outsideShare)}, or ${pct(feed.demandSignals.outsideTopWallet.outsideShareWithout)} without that wallet`] : []),
    ...top,
    '',
    '## Limits to state when quoting',
    ...feed.caveats.map((c) => `- ${c}`),
    '',
  ].join('\n');
}

// Icon files live in assets/ and are copied to the top of the site. Search engines need real files at fixed addresses.
const STYLE = `<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#2b3440">
<style>
  :root { --mid:#c79a12; --low:#d2793a; --bg:#f3f5f7; --panel:#ffffff; --ink:#18202a; --soft:#56616e; --faint:#7d8793; --line:#dde2e8; --accent:#0d8468; --tint:rgba(13,132,104,.09); --band:#2b3440; --band2:#232b35;
    --serif: Charter, "Bitstream Charter", "Iowan Old Style", "Palatino Linotype", Georgia, serif;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  @media (prefers-color-scheme: dark) { :root { --mid:#e2bf4d; --low:#e2925a; --bg:#222a34; --panel:#2b3440; --ink:#eef1f4; --soft:#a6afb9; --faint:#7f8995; --line:#3a4552; --accent:#35c9a5; --tint:rgba(53,201,165,.11); --band:#1d242d; --band2:#181e26; } }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin:0; background:var(--bg); color:var(--ink); font:16px/1.6 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; -webkit-font-smoothing: antialiased; min-height:100vh; display:flex; flex-direction:column; }
  main { flex:1; width:100%; }
  .wrap, main { max-width: 1120px; margin: 0 auto; padding-left: 24px; padding-right: 24px; }
  main { padding-top: 8px; padding-bottom: 72px; }
  main.narrow { max-width: 860px; }
  /* The first block sits close under the page head, so it shows on the first screen. */
  main > section:first-child, main > .note:first-child { margin-top:28px !important; }
  a { color: var(--accent); text-underline-offset: 3px; text-decoration-thickness: 1px; }
  p { margin: 10px 0; max-width: 70ch; }
  .soft, small { color: var(--soft); }
  small { font-size: 14px; }

  /* top bar */
  .top { background:var(--band2); color:#eef1f4; border-bottom:1px solid rgba(255,255,255,.07); position:sticky; top:0; z-index:5; }
  .top .wrap { display:flex; align-items:center; gap:24px; height:60px; }
  .brand { display:flex; align-items:center; gap:11px; color:#eef1f4; text-decoration:none; font-family:var(--serif); font-weight:700; font-size:21px; letter-spacing:-.01em; margin-right:auto; white-space:nowrap; }
  .brand em { font-style:normal; color:#35c9a5; }
  .brand svg { width:28px; height:28px; flex:none; }
  .top nav { display:flex; gap:26px; font-size:14.5px; height:100%; }
  .top nav a { color:#b4bcc6; text-decoration:none; white-space:nowrap; display:flex; align-items:center; border-bottom:2px solid transparent; border-top:2px solid transparent; }
  .top nav a:hover { color:#fff; }
  .top nav a[aria-current] { color:#35c9a5; font-weight:600; border-bottom-color:#35c9a5; }
  .top nav a[aria-current]:hover { color:#35c9a5; }

  /* page head */
  .hero { color:#eef1f4; background:
      radial-gradient(900px 380px at 88% -10%, rgba(53,201,165,.16), transparent 60%),
      linear-gradient(rgba(255,255,255,.028) 1px, transparent 1px) 0 0/100% 34px,
      linear-gradient(90deg, rgba(255,255,255,.028) 1px, transparent 1px) 0 0/34px 100%,
      var(--band); border-bottom:1px solid rgba(255,255,255,.06); }
  .hero .wrap { padding-top:40px; padding-bottom:40px; display:grid; grid-template-columns: minmax(0,1.35fr) minmax(320px,1fr); gap:44px; align-items:center; }
  .hero.plain .wrap { display:block; padding-top:44px; padding-bottom:40px; }
  .hero a { color:#35c9a5; }
  .eyebrow { display:block; font-size:12px; font-weight:600; letter-spacing:.09em; text-transform:uppercase; color:#35c9a5; margin-bottom:14px; }
  .eyebrow a { color:inherit; text-decoration:none; } .eyebrow a:hover { text-decoration:underline; }
  h1 { font-family:var(--serif); font-weight:700; font-size:50px; line-height:1.08; letter-spacing:-.02em; margin:0 0 16px; color:#fff; text-wrap:balance; }
  .hero.plain h1 { font-size:40px; margin-bottom:12px; }
  .lede { font-size:19px; line-height:1.55; color:#dfe4e9; max-width:56ch; margin:0 0 12px; }
  .hero .soft { color:#a3acb6; font-size:15.5px; max-width:60ch; }
  .chips { display:flex; flex-wrap:wrap; gap:8px; margin:22px 0 0; padding:0; list-style:none; }
  .chips li { margin:0; font-size:13px; color:#cfd5dc; border:1px solid rgba(255,255,255,.14); border-radius:999px; padding:4px 12px 4px 10px; display:flex; align-items:center; gap:7px; background:rgba(255,255,255,.03); }
  .chips li::before { content:""; width:6px; height:6px; border-radius:50%; background:#35c9a5; }
  .stamp { font-family:var(--mono); font-size:12px; color:#8c96a2; letter-spacing:.01em; }
  .stamp::before { content:""; display:inline-block; width:7px; height:7px; border-radius:50%; background:#35c9a5; margin-right:8px; box-shadow:0 0 0 3px rgba(53,201,165,.18); vertical-align:1px; }

  /* front page head: who we are, as four cells. The Gamma record opens the band below it. */
  .hero.open .wrap { display:block; padding-top:26px; padding-bottom:22px; }
  .hero.open .eyebrow { margin-bottom:8px; }
  .hero.open h1 { font-size:40px; margin-bottom:14px; }
  .cells.who { grid-template-columns:minmax(0,1.3fr) minmax(0,.95fr) minmax(0,1.05fr) minmax(0,1.05fr) minmax(0,1.3fr); }
  .cells.who li { background:rgba(24,30,38,.6); padding:11px 13px 10px; }
  .cells.who b { font-size:19px; } .cells.who small { margin-bottom:0; } .cells.who a { color:#35c9a5; }
  /* the Gamma record: total, share bar and the parts on the left, the chart on the right */
  .gamma { display:grid; grid-template-columns:minmax(0,460px) minmax(0,1fr); gap:44px; align-items:stretch; margin-bottom:20px; }
  .gamma .tot { display:flex; justify-content:space-between; align-items:flex-end; gap:16px; }
  .gamma .lab { display:block; font-size:11px; letter-spacing:.06em; text-transform:uppercase; color:#9aa3ad; font-weight:600; }
  .gamma .big { display:block; font-size:38px; font-weight:680; letter-spacing:-.025em; line-height:1.15; font-variant-numeric:tabular-nums; color:#fff; margin-top:2px; }
  .gamma .stamp { text-align:right; line-height:1.5; padding-bottom:5px; font-size:11.5px; } .gamma .stamp::before { display:none; } .gamma .stamp i { display:none; font-style:normal; }
  .gamma .plotted { display:flex; flex-direction:column; }
  .gamma .spark { flex:1; min-height:150px; height:auto; margin:4px 0 0; } .gamma .spark svg { position:absolute; inset:0; } .gamma .saxis { margin-bottom:0; }
  .sharebar { display:flex; gap:3px; height:8px; margin:10px 0 4px; }
  .sharebar i { display:block; border-radius:3px; background:#35c9a5; } .sharebar .emi { background:#8e9bab; } .sharebar .own { background:#6fa8e8; }
  .spark { position:relative; height:112px; margin:6px 0 0; border-bottom:1px solid rgba(255,255,255,.22); background:linear-gradient(rgba(255,255,255,.07),rgba(255,255,255,.07)) 0 0/100% 1px no-repeat, linear-gradient(rgba(255,255,255,.07),rgba(255,255,255,.07)) 0 50%/100% 1px no-repeat; }
  .spark svg { display:block; width:100%; height:100%; overflow:visible; }
  .spark .sout { fill:#35c9a5; opacity:.32; } .spark .semit { fill:#8e9bab; opacity:.26; } .spark .sown { fill:#6fa8e8; opacity:.8; }
  .spark .sline { fill:none; stroke:#35c9a5; stroke-width:2.25; vector-effect:non-scaling-stroke; stroke-linejoin:round; stroke-linecap:round; }
  .spark .sline2 { fill:none; stroke:#8e99a5; stroke-width:1.25; vector-effect:non-scaling-stroke; stroke-linejoin:round; stroke-linecap:round; }
  .spark .sdot { position:absolute; right:-4px; width:8px; height:8px; margin-top:-4px; border-radius:50%; background:#eef1f4; }
  /* When the chart shows the split, the end dot and the heavier line belong to outside money, not to the total. */
  .spark .sdot.so { background:#35c9a5; box-shadow:0 0 0 3px rgba(53,201,165,.2); }
  .sgrid { position:absolute; inset:0; pointer-events:none; } .sgrid span { position:absolute; left:0; font-size:11px; color:#7f8995; font-variant-numeric:tabular-nums; transform:translateY(3px); }
  .sgrid span + span { top:50%; }
  .saxis { display:flex; justify-content:space-between; font-size:11.5px; color:#7f8995; padding-top:6px; margin-bottom:12px; }
  .parts { margin:0; font-size:13.5px; color:#d3d9df; }
  .parts div { display:grid; grid-template-columns:1fr auto auto; gap:0 14px; align-items:baseline; padding:7px 0 7px 12px; border-top:1px solid rgba(255,255,255,.08); position:relative; }
  .parts div:first-child { border-top:0; }
  .parts div::before { content:""; position:absolute; left:0; top:8px; bottom:8px; width:4px; border-radius:2px; background:#35c9a5; }
  .parts .emi::before { background:#8e9bab; } .parts .own::before { background:#6fa8e8; }
  .parts dd { margin:0; color:#eef1f4; font-weight:650; font-variant-numeric:tabular-nums; text-align:right; }
  .parts dd.p { color:#a3acb6; font-weight:400; min-width:104px; }
  .parts .out dt { color:#fff; font-weight:600; } .parts .out dd, .parts .out dd.p { color:#35c9a5; } .parts .out dd.p { font-weight:600; }
  .parts .own dd { color:#9cc3f0; } .parts .own dd.p { color:#8fb3de; }
  .parts dd.one { grid-column:1 / -1; text-align:left; font-size:12px; font-weight:400; color:#8f99a4 !important; margin:1px 0 0; } .parts dd.one a { color:#35c9a5; }
  /* demand signals strip under the page head */
  .strip { background:var(--band2); color:#eef1f4; border-bottom:1px solid rgba(255,255,255,.06); }
  .strip .wrap { padding-top:20px; padding-bottom:20px; }
  .striphead { display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:4px 20px; margin-bottom:14px; }
  .striphead b { font-size:15.5px; font-weight:650; }
  .striphead span { font-size:13px; color:#9aa3ad; } .striphead a { color:#35c9a5; }
  .cells { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:repeat(5, minmax(0,1fr)); gap:1px; background:rgba(255,255,255,.08); border:1px solid rgba(255,255,255,.08); border-radius:12px; overflow:hidden; }
  .cells li { margin:0; max-width:none; background:#202833; padding:13px 15px 12px; display:flex; flex-direction:column; --line:rgba(255,255,255,.1); --ink:#eef1f4; --faint:#7f8995; --accent:#35c9a5; --mid:#e2bf4d; --low:#e2925a; }
  .cells .cname { font-size:11px; letter-spacing:.06em; text-transform:uppercase; color:#9aa3ad; font-weight:600; }
  .cells b { font-size:22px; font-weight:680; letter-spacing:-.015em; font-variant-numeric:tabular-nums; margin-top:4px; }
  .cells small { font-size:12.5px; line-height:1.4; color:#a3acb6; margin:2px 0 9px; flex:1; }
  .cells .meter { margin:0 0 7px; max-width:none; height:5px; }
  .cells .state { font-size:12.5px; white-space:normal; }

  /* jump links under the front page's top block */
  .onpage { display:flex; align-items:center; gap:14px; margin:18px 0 0; font-size:13.5px; }
  .onpage b { font-size:11px; letter-spacing:.06em; text-transform:uppercase; color:var(--faint); font-weight:600; white-space:nowrap; }
  .onpage .jumps { display:flex; gap:1px; background:var(--line); border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  .onpage a { display:flex; align-items:center; justify-content:center; gap:7px; min-height:38px; padding:0 16px; background:var(--panel); color:var(--ink); font-weight:500; text-decoration:none; white-space:nowrap; cursor:pointer; transition:background .12s, color .12s; }
  .onpage a svg { width:10px; height:10px; flex:none; color:var(--faint); transition:transform .12s, color .12s; }
  .onpage a:hover, .onpage a:focus-visible { background:linear-gradient(var(--tint),var(--tint)), var(--panel); color:var(--accent); } .onpage a:hover svg, .onpage a:focus-visible svg { color:var(--accent); transform:translateY(2px); }
  .onpage a:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
  @media (max-width: 760px) {
    .onpage b { display:none; }
    .onpage .jumps { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); width:100%; }
    .onpage a { padding:0 6px; font-size:13px; gap:5px; min-height:40px; }
    .onpage a .long { font-size:0; } .onpage a .long::after { content:attr(data-short); font-size:13px; }
  }

  /* sections */
  section, .sec { margin-top:52px; }
  h2 { font-size:20px; font-weight:680; letter-spacing:-.01em; margin:0 0 14px; display:flex; align-items:center; gap:10px; scroll-margin-top:80px; }
  h2::before { content:""; width:9px; height:9px; border-radius:50%; background:var(--accent); flex:none; }
  .sechead { display:flex; align-items:baseline; justify-content:space-between; gap:16px; flex-wrap:wrap; margin-bottom:14px; }
  .sechead h2 { margin:0; }
  .sechead .stamp { color:var(--faint); }
  .findings { padding-left:1.1em; }
  .findings li { margin:0 0 14px; max-width:72ch; line-height:1.5; }
  .findings li a { color:var(--ink); }
  .note { border:1px solid var(--line); border-left:3px solid var(--accent); background:var(--tint); padding:10px 14px; border-radius:0 10px 10px 0; margin:14px 0; max-width:none; font-size:14.5px; color:var(--soft); }
  .note small { font-size:inherit; }
  .panel { background:var(--panel); border:1px solid var(--line); border-radius:14px; box-shadow:0 1px 2px rgba(16,24,40,.04); }

  /* key numbers */
  .tiles { display:grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap:1px; background:var(--line); border:1px solid var(--line); border-radius:14px; overflow:hidden; margin:18px 0 0; box-shadow:0 1px 2px rgba(16,24,40,.04); }
  .tile { background:var(--panel); padding:20px 20px 18px; }
  .tile b { display:block; font-size:30px; font-weight:680; letter-spacing:-.02em; line-height:1.2; font-variant-numeric: tabular-nums; }
  .tile small { display:block; margin-top:6px; font-size:13.5px; line-height:1.4; color:var(--soft); }
  .tile:first-child b { color:var(--accent); }

  /* tables */
  .scroll { overflow-x:auto; border:1px solid var(--line); border-radius:14px; background:var(--panel); box-shadow:0 1px 2px rgba(16,24,40,.04); }
  table { border-collapse:collapse; width:100%; min-width:720px; font-size:14.5px; }
  th, td { padding:13px 12px; text-align:left; border-bottom:1px solid var(--line); white-space:nowrap; }
  td.read, td.wrap { white-space:normal; min-width:130px; }
  td.found { min-width:260px; }
  td.found b { font-weight:600; }
  tr.hasdetail th, tr.hasdetail td { border-bottom:0; padding-bottom:4px; }
  tr.detail td { padding-top:0; padding-bottom:16px; color:var(--soft); font-size:14px; line-height:1.55; }
  tr.detail td p { margin:0; max-width:100ch; }
  tbody tr.detail:hover { background:none; }
  tr:last-child th, tr:last-child td { border-bottom:0; }
  thead th { font-size:11px; letter-spacing:.05em; text-transform:uppercase; color:var(--faint); font-weight:600; background:var(--bg); padding-top:11px; padding-bottom:11px; }
  tbody tr:hover { background:var(--tint); }
  tbody th { font-weight:600; }
  tbody th a { color:var(--ink); text-decoration:none; } tbody th a:hover { color:var(--accent); }
  .sn { font-family:var(--mono); font-size:12px; font-weight:500; color:var(--soft); background:var(--bg); border:1px solid var(--line); border-radius:6px; padding:2px 6px; margin-right:8px; }
  .n { text-align:right; font-variant-numeric: tabular-nums; }
  td.share { font-weight:600; }
  .tag { display:inline-block; font-size:13px; line-height:1.3; color:var(--soft); border:1px solid var(--line); border-radius:999px; padding:3px 10px; background:var(--bg); white-space:nowrap; }
  td.read { min-width:0; }
  .more { margin-top: 12px; }
  table.checks td b { font-weight:650; }
  .log { list-style:none; padding:0; margin:22px 0 0; border-top:1px solid var(--line); }
  .log li { display:grid; grid-template-columns:118px 132px 1fr; gap:6px 18px; padding:14px 0; border-bottom:1px solid var(--line); line-height:1.5; align-items:baseline; }
  .log time { color:var(--soft); font-size:14px; white-space:nowrap; }
  .log .kind { font-size:12px; letter-spacing:.06em; text-transform:uppercase; color:var(--soft); white-space:nowrap; }
  .log .k-correction, .log .k-method { color:var(--accent); }
  .log div { max-width:70ch; }
  @media (max-width:760px) { .log li { grid-template-columns:auto 1fr; } .log .kind { text-align:right; } .log div { grid-column:1 / -1; } }
  .more + h2 { margin-top:36px; }
  .signal { display:grid; grid-template-columns:minmax(0,1.25fr) minmax(0,1fr) minmax(0,1fr); gap:28px; padding:20px 22px; border-bottom:1px solid var(--line); align-items:start; }
  .signal:last-child { border-bottom:0; }
  .signal small { display:block; font-size:13.5px; line-height:1.5; color:var(--soft); margin-top:3px; }
  .sname { display:flex; gap:14px; }
  .sname i { flex:none; font-style:normal; font-family:var(--mono); font-size:12px; color:var(--accent); border:1px solid var(--line); background:var(--bg); border-radius:7px; width:26px; height:26px; display:flex; align-items:center; justify-content:center; margin-top:1px; }
  .sname b { font-size:16px; font-weight:650; }
  .slab { display:block; font-size:10.5px; letter-spacing:.07em; text-transform:uppercase; color:var(--faint); font-weight:600; margin-bottom:4px; }
  .snow b { display:block; font-size:26px; font-weight:680; letter-spacing:-.02em; line-height:1.15; font-variant-numeric:tabular-nums; }
  .slevel .sl { display:block; font-size:14.5px; line-height:1.45; margin-bottom:9px; }
  .meter { display:block; height:6px; border-radius:99px; background:var(--line); overflow:hidden; margin:2px 0 9px; max-width:260px; }
  .meter i { display:block; height:100%; border-radius:99px; background:var(--tone); }
  .state { display:inline-flex; align-items:center; gap:7px; font-size:13.5px; color:var(--ink); white-space:nowrap; }
  .state::before { content:""; width:9px; height:9px; border-radius:50%; background:var(--tone); flex:none; }
  .slevel .state { display:flex; white-space:normal; }
  .ok { --tone:var(--accent); } .mid { --tone:var(--mid); } .low { --tone:var(--low); } .none { --tone:var(--faint); }
  .meter.none i { background:repeating-linear-gradient(90deg, var(--faint) 0 4px, transparent 4px 7px); }
  .key .state { font-size:inherit; color:inherit; gap:5px; }
  .key { margin-top:12px; max-width:none; }
  .key small { display:block; font-size:13.5px; line-height:1.6; max-width:110ch; }

  /* chart + this week */
  .duo { display:grid; grid-template-columns:minmax(0,1.55fr) minmax(0,1fr); gap:24px; align-items:stretch; }
  .duo > div { display:flex; flex-direction:column; min-width:0; }
  .duo .panel { flex:1; }
  .week { padding:8px 22px; margin:0; list-style:none; }
  .week li { margin:0; padding:14px 0; border-bottom:1px solid var(--line); max-width:none; font-size:15.5px; line-height:1.5; }
  .week li:last-child { border-bottom:0; }
  .chart { padding:20px 22px 14px; }
  .chart .peak { display:block; font-size:14px; color:var(--soft); font-variant-numeric: tabular-nums; margin-bottom:18px; }
  .chart .peak b { color:var(--ink); font-size:26px; font-weight:680; letter-spacing:-.02em; margin-right:8px; }
  .chart .plot { display:flex; gap:10px; height:230px; }
  .chart .yaxis { display:flex; flex-direction:column; justify-content:space-between; text-align:right; font-size:12px; color:var(--faint); font-variant-numeric: tabular-nums; line-height:1; margin:-6px 0; }
  .chart .area { position:relative; flex:1; min-width:0; background:linear-gradient(var(--line),var(--line)) 0 0/100% 1px no-repeat, linear-gradient(var(--line),var(--line)) 0 50%/100% 1px no-repeat; border-bottom:1px solid var(--faint); }
  .chart svg { display:block; width:100%; height:100%; overflow:visible; }
  .chart .fill { fill:var(--accent); opacity:.13; }
  .chart .line { fill:none; stroke:var(--accent); stroke-width:2.5; stroke-linejoin:round; stroke-linecap:round; vector-effect:non-scaling-stroke; }
  .chart .dot { position:absolute; right:-5px; width:10px; height:10px; margin-top:-5px; border-radius:50%; background:var(--accent); border:2px solid var(--panel); box-sizing:border-box; }
  .chart .axis { display:flex; justify-content:space-between; font-size:12px; color:var(--faint); padding-top:8px; }

  /* definitions and lists */
  .defs { display:grid; grid-template-columns:1fr 1fr; gap:1px; background:var(--line); border:1px solid var(--line); border-radius:14px; overflow:hidden; margin:0; }
  .defs div { background:var(--panel); padding:15px 20px; }
  .defs dt { font-weight:650; font-size:15px; } .defs dd { margin:3px 0 0; color:var(--soft); font-size:14.5px; line-height:1.5; }
  ul.list { list-style:none; margin:0; padding:6px 22px; }
  ul.list li { position:relative; margin:0; padding:13px 0 13px 22px; border-bottom:1px solid var(--line); max-width:none; line-height:1.55; }
  ul.list li:last-child { border-bottom:0; }
  ul.list li::before { content:""; position:absolute; left:2px; top:23px; width:8px; height:2px; border-radius:2px; background:var(--accent); }
  li { margin: 4px 0; max-width: 70ch; }
  code { font-family:var(--mono); font-size:13px; background:var(--bg); border:1px solid var(--line); border-radius:6px; padding:2px 7px; }
  .feeds { display:flex; align-items:center; justify-content:space-between; gap:20px; flex-wrap:wrap; padding:20px 22px; }
  .feeds p { margin:0; max-width:60ch; }
  .feeds .btns { display:flex; gap:10px; }
  .btn { font-family:var(--mono); font-size:13.5px; text-decoration:none; color:var(--ink); border:1px solid var(--line); background:var(--bg); padding:8px 14px; border-radius:9px; white-space:nowrap; }
  .btn:hover { border-color:var(--accent); color:var(--accent); }

  /* footer */
  footer { margin-top:0; background:var(--band2); color:#a3acb6; font-size:14.5px; line-height:1.6; border-top:1px solid rgba(255,255,255,.06); }
  footer .wrap { padding-top:40px; padding-bottom:44px; display:grid; grid-template-columns:minmax(0,1.7fr) minmax(0,1fr); gap:48px; }
  footer .brand { font-size:19px; margin-bottom:12px; }
  footer p { margin:0 0 10px; max-width:62ch; }
  footer a { color:#35c9a5; }
  footer .links { display:grid; grid-template-columns:1fr 1fr; gap:6px 24px; align-content:start; }
  footer .links a { color:#cfd5dc; text-decoration:none; } footer .links a:hover { color:#fff; text-decoration:underline; }
  footer .links b { grid-column:1/-1; font-size:11.5px; letter-spacing:.08em; text-transform:uppercase; color:#7f8995; font-weight:600; margin-bottom:4px; }

  @media (max-width: 1100px) { .cells { grid-template-columns:repeat(3, minmax(0,1fr)); } }
  @media (max-width: 640px) { .cells { grid-template-columns:1fr 1fr; } .cells li:last-child { grid-column:1/-1; } }
  @media (max-width: 900px) {
    .hero .wrap { grid-template-columns:1fr; gap:32px; padding-top:44px; padding-bottom:40px; }
    h1 { font-size:40px; } .hero.open h1 { font-size:34px; }
    .cells.who { grid-template-columns:repeat(3, minmax(0,1fr)); } .cells.who li:last-child { grid-column:auto; }
    .gamma { grid-template-columns:1fr; gap:16px; } .gamma .spark { min-height:130px; }
    .duo { grid-template-columns:1fr; }
    footer .wrap { grid-template-columns:1fr; gap:28px; }
  }
  @media (max-width: 640px) {
    .wrap, main { padding-left:16px; padding-right:16px; }
    .top .wrap { height:54px; gap:14px; }
    .brand { font-size:18px; gap:8px; } .brand svg { width:24px; height:24px; }
    .top nav { gap:16px; font-size:13.5px; }
  }
  @media (max-width: 480px) {
    /* The name on one line, the links on the next, so nothing wraps on a phone. */
    .top .wrap { height:auto; flex-wrap:wrap; row-gap:0; padding-top:10px; }
    .top nav { width:100%; height:38px; gap:20px; margin-left:0; }
  }
  @media (max-width: 400px) {
    /* Four links: spread them across the line instead of a fixed gap, so the last one never runs off a narrow phone. */
    .top nav { gap:8px; justify-content:space-between; }
  }
  @media (max-width: 340px) {
    /* The narrowest phones fit three. Method stays in the footer of every page. */
    .top nav a[href$="method.html"] { display:none; }
  }
  @media (max-width: 640px) {
    h1, .hero.plain h1 { font-size:32px; } .hero.open h1 { font-size:28px; }
    /* Who-we-are cells: two by two on a phone, so each cell is wide enough for its words. */
    .cells.who { grid-template-columns:1fr 1fr; } .cells.who li:last-child { grid-column:1/-1; } .cells.who li { padding:12px 13px 11px; } .cells.who b { font-size:18px; }
    .lede { font-size:17px; }
    .hero .wrap { padding-top:32px; padding-bottom:32px; } .hero.open .wrap { padding-top:22px; padding-bottom:20px; }
    .gamma .big { font-size:34px; } .parts dd.p { min-width:0; }
    .gamma .tot { display:block; } .gamma .stamp { display:block; text-align:left; padding:4px 0 0; } .gamma .stamp br { display:none; } .gamma .stamp i { display:inline; }
    .parts div { grid-template-columns:1fr auto; } .parts dt { grid-column:1 / -1; } .parts dd { text-align:left; } .parts dd.p { text-align:right; }
    section, .sec { margin-top:40px; }
    .tiles { grid-template-columns: 1fr 1fr; }
    .tile { padding:14px 14px 13px; }
    .tile b { font-size:23px; }
    .tile small { font-size:13px; line-height:1.35; }
    .tiles .tile:last-child:nth-child(odd) { grid-column: 1 / -1; }
    .chart { padding:16px 14px 12px; } .chart .plot { height:180px; }
    .week, ul.list { padding-left:16px; padding-right:16px; }
    .defs { grid-template-columns:1fr; }
    .signal { grid-template-columns:1fr; gap:14px; padding:18px 16px; }
    .snow b { font-size:23px; }
    .scroll { overflow: visible; }
    table { min-width: 0; }
    thead { display: none; }
    tbody tr { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 8px; padding: 14px; border-bottom: 1px solid var(--line); }
    tbody tr:last-child { border-bottom: 0; }
    th, td { border: 0; padding: 0; white-space: normal; }
    tbody th { grid-column: 1 / -1; font-size: 16px; }
    td.n { text-align: left; }
    td.share { background:none; }
    td[data-l]::before { content: attr(data-l); display: block; font-size: 10.5px; letter-spacing:.06em; text-transform:uppercase; color: var(--faint); font-weight:500; }
    td.read { grid-column: 1 / -1; }
    tbody tr.hasdetail { border-bottom:0; padding-bottom:8px; }
    tbody tr.detail { padding-top:0; }
    tr.detail td { padding:0; }
  }
</style>`;

const SITE = 'https://subnetledger.com';
const CONTACT = 'https://x.com/subnetledger';
export const EMAIL = 'anthony@subnetledger.com';

// The site's mark, the same as the favicon and the X profile picture.
const MARK = `<svg viewBox="0 0 200 200" aria-hidden="true"><rect width="200" height="200" rx="44" fill="#3a4552"/><circle cx="42" cy="62" r="11" fill="#35c9a5"/><rect x="68" y="51" width="104" height="22" rx="11" fill="#eef1f4"/><circle cx="42" cy="100" r="11" fill="#949ba4"/><rect x="68" y="89" width="66" height="22" rx="11" fill="#949ba4"/><circle cx="42" cy="138" r="11" fill="#949ba4"/><rect x="68" y="127" width="86" height="22" rx="11" fill="#949ba4"/></svg>`;

// The bar at the top of every page. "root" is the way back to the site's top folder from this page ('' or '../').
// The Purchases link only appears once at least one purchase record is published.
function topBar(active, root, hasReceipts) {
  const links = [
    hasReceipts ? ['purchases', 'purchases.html', 'Purchases'] : null,
    ['spending', 'spending.html', 'Gamma spending'],
    ['new', 'whats-new.html', "What's new"],
    ['method', 'method.html', 'Method'],
  ].filter(Boolean);
  return `<header class="top"><div class="wrap">
  <a class="brand" href="${root}index.html">${MARK}<span>Subnet <em>Ledger</em></span></a>
  <nav>${links.map(([key, href, text]) => `<a href="${root}${href}"${key === active ? ' aria-current="page"' : ''}>${text}</a>`).join('')}</nav>
</div></header>`;
}

// Said wherever spending numbers appear, so no subnet thinks its whole revenue is being reported.
// Our own test purchases are paid in Gamma too, so they are part of the numbers we report. Said on the method page and every subnet page.
// The wallet Subnet Ledger buys with. It is public on purpose, so anyone can check our purchases on the chain,
// and it is always left out of the spending numbers.
export const OWN_WALLETS = ['5HRQFyvoHdFE6kwAqC6ZQrHtcUgpqc1R4Rgzt9nfigBzoETK'];
export const OWN_PURCHASES = 'Subnet Ledger\'s own test purchases are paid in Gamma, so they are included in these numbers. They are small, but on a subnet with very little spending they can be a visible share of it.';
export const OWN_PURCHASES_EXCLUDED = 'Subnet Ledger\'s own test purchases are paid in Gamma. They are left out of these numbers, so we never count ourselves as a customer. That makes a total here slightly lower than the chain\'s, by the amount of our own purchases.';
const ownNote = (excluded) => (excluded ? OWN_PURCHASES_EXCLUDED : OWN_PURCHASES);

// The first round of purchases, said on the front page until the first record is published.
const FIRST_ROUND = 'The first round of purchases, on Dec 9 and 10, 2026, covered 10 services. Each result is sent to the team first and appears here after that.';

export const GAMMA_ONLY = 'These are Gamma payments only. Subnets also sell by card and API key, and that revenue is not on the chain, so it is not counted here. This is not a subnet\'s total revenue.';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "2026-11-19" -> "Nov 19, 2026"
export const niceDate = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
const niceTime = (iso) => `${niceDate(iso)}, ${iso.slice(11, 16)} UTC`;

// Drop the empty days before the first spending so a chart starts where the data does.
export function trimTrend(trend) {
  const first = trend.findIndex((p) => p.spentUsd > 0);
  return first <= 0 ? trend : trend.slice(first);
}

// The first day by which a meaningful part (2%) of today's total had been spent.
export function startedOn(trend) {
  const total = trend.at(-1)?.spentUsd ?? 0;
  if (total <= 0) return null;
  return trend.find((p) => p.spentUsd >= total * 0.02)?.date ?? null;
}

const social = (title, description, path, image = 'og.png?v=4') => `<link rel="canonical" href="${SITE}/${path}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Subnet Ledger">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${SITE}/${path}">
<meta property="og:image" content="${SITE}/${image}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@subnetledger">`;

// The daily spending numbers, described for search engines and dataset search (front page and facts page).
const DATASET = {
  '@type': 'Dataset',
  '@id': `${SITE}/#gamma-spending`,
  name: 'Subnet Ledger: Bittensor Gamma spending by subnet',
  description: 'Daily record of Gamma (USD-pegged Bittensor service credits) spent on each subnet\'s services, read from the public Bittensor chain, split into outside money and Gamma paid by other subnets from their emissions, with paying wallets, repeat buyers and top-wallet share. Published by Subnet Ledger, an independent buyer\'s record of Bittensor.',
  url: `${SITE}/`,
  keywords: ['Bittensor', 'TAO', 'Gamma', 'subnets', 'outside money', 'emissions', 'AI services'],
  creator: { '@id': `${SITE}/#org` },
  isAccessibleForFree: true,
  temporalCoverage: `${COUNTING_SINCE}/..`,
  distribution: [{ '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${SITE}/feed.json` }],
};

// Tells search engines the site's name and who is behind it, so results show "Subnet Ledger" and link the X account.
const SITE_DATA = `<script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebSite', '@id': `${SITE}/#website`, url: `${SITE}/`, name: 'Subnet Ledger', alternateName: ['SubnetLedger', 'subnetledger.com'], description: 'An independent buyer\'s record of Bittensor: subnet services bought with its own money, and a daily record of Gamma spending that separates outside money from subnet emissions.', about: ['Bittensor', 'Bittensor subnets', 'Gamma (Bittensor service credits)'], publisher: { '@id': `${SITE}/#org` } },
    DATASET,
    { '@type': 'Organization', '@id': `${SITE}/#org`, name: 'Subnet Ledger', url: `${SITE}/`, logo: `${SITE}/icon-512.png`, email: EMAIL, sameAs: [CONTACT] },
  ],
})}</script>`;

// Every page of the site, for search engines. "day" is the date of the reading the pages were built from.
export function buildSitemap(paths, day) {
  const address = (path) => `${SITE}/${path === 'index.html' ? '' : path}`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((path) => `  <url><loc>${address(path)}</loc><lastmod>${day}</lastmod></url>`).join('\n')}\n</urlset>\n`;
}

const MANIFEST = `${JSON.stringify({ name: 'Subnet Ledger', short_name: 'Subnet Ledger', start_url: '/', display: 'browser', background_color: '#2b3440', theme_color: '#2b3440', icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }] }, null, 2)}\n`;

const footer = (root, hasReceipts = false) => `<footer><div class="wrap">
  <div>
    <a class="brand" href="${root}index.html">${MARK}<span>Subnet <em>Ledger</em></span></a>
    <p>Subnet Ledger is independent: it holds no stake in any subnet, takes no payment or sponsorship from them, and pays for every test purchase with its own money. Its author holds TAO, Bittensor's main token. <a href="${root}method.html">How this is done</a>.</p>
    <p>See a number that looks wrong, or run one of these subnets? Email <a href="mailto:${EMAIL}">${EMAIL}</a> or message <a href="${CONTACT}">@subnetledger on X</a>, and it will be checked and corrected in public.</p>
  </div>
  <nav class="links"><b>On this site</b>${hasReceipts ? `<a href="${root}purchases.html">Purchases</a>` : ''}<a href="${root}spending.html">Gamma spending</a><a href="${root}whats-new.html">What's new</a><a href="${root}method.html">Method</a><a href="${root}facts.html">Facts and how to cite</a><a href="${root}feed.json">feed.json</a><a href="${root}llms.txt">llms.txt</a><a href="mailto:${EMAIL}">Email</a><a href="${CONTACT}">@subnetledger on X</a></nav>
</div></footer>`;

const READS = [
  ['Mostly paid from emissions', 'Half or more of the spending came from other subnets paying with their own token emissions, not from outside customers.'],
  ['Broad, repeat demand', '20 or more paying wallets, no single wallet above 35% of spending, and at least 40% of payers came back.'],
  ['Few payers, most return', 'Fewer than 20 paying wallets, but no wallet is half the spending and at least half came back.'],
  ['One wallet dominates', 'A single wallet is 60% or more of the spending.'],
  ['Very few payers', 'Fewer than 5 paying wallets.'],
  ['Payer count unconfirmed', 'Most payers closed their deposit, so the wallet behind them cannot be seen.'],
  ['Mixed', 'None of the patterns above.'],
  ['Too early to tell', 'Under $100 spent so far.'],
];

export function notFoundHtml(hasReceipts = false) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found · Subnet Ledger</title>
${STYLE}
</head>
<body>
${topBar('', '/', hasReceipts)}
<div class="hero plain"><div class="wrap">
  <h1>Page not found</h1>
  <p class="lede">That page does not exist. A subnet only gets a page once it has some Gamma spending.</p>
  <p><a href="/">Go to the front page</a></p>
</div></div>
<main></main>
${footer('/', hasReceipts)}
</body>
</html>
`;
}

// A round number at or just above the largest value, so the scale reads cleanly (1, 2, 2.5, 5 or 10 times a power of ten).
export function niceTop(value) {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((top) => top >= value);
}
// Short money for a chart scale: $250K, $1.5M, $40.
const shortUsd = (n) => (n >= 1e6 ? `$${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `$${+(n / 1000).toFixed(1)}K` : `$${+n.toFixed(n < 10 ? 2 : 0)}`);
const shortDate = (iso) => niceDate(iso).split(',')[0];

// The same running total as a small chart for the top of the front page: outside money at the bottom, spending paid
// by other subnets from their emissions stacked above it. Straight lines join the daily readings; nothing is smoothed.
function sparkline(trend) {
  if (trend.length < 2) return '';
  const top = niceTop(Math.max(1, ...trend.map((p) => p.spentUsd)));
  const x = (i) => +((i / (trend.length - 1)) * 100).toFixed(2);
  const y = (v) => +(100 - (v / top) * 100).toFixed(2);
  const pts = (key) => trend.map((p, i) => `${x(i)},${y(key(p))}`).join(' ');
  const total = pts((p) => p.spentUsd);
  const split = trend.every((p) => Number.isFinite(p.outsideSpentUsd));
  const outside = split ? pts((p) => p.outsideSpentUsd) : '';
  // A team's own buybacks sit between outside money and the emission-funded band.
  const own = split && trend.some((p) => p.buybackSpentUsd > 0);
  const upto = own ? pts((p) => p.outsideSpentUsd + (p.buybackSpentUsd ?? 0)) : outside;
  const back = (line) => line.split(' ').reverse().join(' ');
  const last = trend.at(-1);
  return `<div class="spark">
    <span class="sgrid" aria-hidden="true"><span>${shortUsd(top)}</span><span>${shortUsd(top / 2)}</span></span>
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Gamma spent to date, one point per day, from ${esc(niceDate(trend[0].date))} to ${esc(niceDate(last.date))}${split ? `, split into outside money${own ? ", teams' own buybacks" : ''} and spending paid from emissions` : ''}">${split ? `<polygon class="semit" points="${total} ${back(upto)}"/>${own ? `<polygon class="sown" points="${upto} ${back(outside)}"/>` : ''}<polygon class="sout" points="0,100 ${outside} 100,100"/><polyline class="sline2" points="${total}"/><polyline class="sline" points="${outside}"/>` : `<polygon class="sout" points="0,100 ${total} 100,100"/><polyline class="sline" points="${total}"/>`}</svg>
    <span class="sdot${split ? ' so' : ''}" style="top:${y(split ? last.outsideSpentUsd : last.spentUsd)}%" aria-hidden="true"></span>
  </div>
  <div class="saxis"><span>${esc(shortDate(trend[0].date))}</span><span>${esc(shortDate(last.date))}</span></div>`;
}

// A line chart of a running total, one point per day, with a money scale on the left and dates underneath.
function trendChart(trend, label) {
  const last = trend.at(-1);
  const top = niceTop(Math.max(...trend.map((p) => p.spentUsd)));
  const x = (i) => +((i / (trend.length - 1)) * 100).toFixed(2);
  const y = (v) => +(100 - (v / top) * 100).toFixed(2);
  const points = trend.map((p, i) => `${x(i)},${y(p.spentUsd)}`).join(' ');
  const middle = trend[Math.floor((trend.length - 1) / 2)];
  return `<div class="chart panel">
    <span class="peak"><b>${usd(last.spentUsd)}</b>spent to date</span>
    <div class="plot">
      <div class="yaxis" aria-hidden="true"><span>${shortUsd(top)}</span><span>${shortUsd(top / 2)}</span><span>$0</span></div>
      <div class="area" role="img" aria-label="${esc(label)}, one point per day, from ${esc(niceDate(trend[0].date))} (${usd(trend[0].spentUsd)}) to ${esc(niceDate(last.date))} (${usd(last.spentUsd)})">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none"><polygon class="fill" points="0,100 ${points} 100,100"/><polyline class="line" points="${points}"/></svg>
        <span class="dot" style="top:${y(last.spentUsd)}%" title="${esc(niceDate(last.date))}: ${usd(last.spentUsd)}"></span>
      </div>
    </div>
    <div class="axis" style="padding-left:${shortUsd(top).length * 0.62 + 0.6}em"><span>${esc(shortDate(trend[0].date))}</span>${trend.length > 4 ? `<span>${esc(shortDate(middle.date))}</span>` : ''}<span>${esc(niceDate(last.date))}</span></div>
  </div>`;
}

// Receipts are written by hand after each test purchase and kept in receipts/receipts.json.
// Each one: { date, service, netuid, rail, paidUsd, bought, arrived, chargeMatched, finding }.
// Only receipts with "publish": true are shown. One with no service name or no proper date (2026-12-09) is left out,
// so a slip in the hand-written file can never stop the daily update.
const usable = (r) => r && typeof r === 'object' && typeof r.service === 'string' && r.service.trim() !== '' && typeof r.date === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(r.date);
export function publishedReceipts(receipts = []) {
  if (!Array.isArray(receipts)) return [];
  return receipts.filter((r) => usable(r) && r.publish === true).sort((a, b) => b.date.localeCompare(a.date));
}
// Entries marked to publish that cannot be shown, so the builder can say so.
export function unusableReceipts(receipts = []) {
  if (!Array.isArray(receipts)) return [];
  return receipts.filter((r) => r && r.publish === true && !usable(r));
}

// A receipt marked "general": true is a finding about buying Gamma at all, not one purchase at one
// service. It is shown as a short finding, not as a table row with empty price columns.
const isGeneral = (r) => r.general === true;
const purchaseOnly = (list) => list.filter((r) => !isGeneral(r));
const generalOnly = (list) => list.filter(isGeneral);

// A receipt may carry a "takeaway": one plain sentence that says the result. Where there is one it is
// shown first, in bold, and the full finding goes underneath (or, on the front page, on the Purchases page).
const takeaway = (r) => (typeof r.takeaway === 'string' && r.takeaway.trim() !== '' ? r.takeaway.trim() : null);

// short: the front page version, where each finding is its title and takeaway, linked to the Purchases page.
// What a team told us when we asked, and what we changed because of it. Written by hand; add one only
// with the team's permission to quote and Anthony's yes. Newest first.
// What a subnet team has said about its own business, shown on that subnet's page next to its outside money.
// Each line is the team's own words as approved for the site, never our measurement; who said it and where is kept with it.
export const TEAM_STATEMENTS = {
  51: { says: 'Lium says Gamma is about a tenth of its revenue (Dec 24, 2026). Lium says it doesn\'t buy its own Gamma (Dec 29, 2026).', source: 'Fish, of the Lium team, in the Bittensor Discord (channel 51)' },
};

export const TEAM_ANSWERS = [
  {
    date: '2026-12-22',
    team: 'SN34 Yugos',
    asked: 'We asked Yugos in the Bittensor Discord why our longer requests had failed since Dec 21.',
    answer: 'The team answered within 23 minutes and fixed it 1 hour 23 minutes after we asked.',
    changed: 'Our re-tests answered 5 of 5 that evening and again on Dec 23.',
    link: 'purchases.html',
  },
  {
    date: '2026-12-19',
    team: 'SN53 Engy',
    asked: 'We asked Engy about a $115,287 Gamma payment at its service on Dec 19.',
    answer: "Engy's founder answered by email the same day: it was Engy's own buyback, not a customer.",
    changed: 'On Dec 20 we moved it out of outside money into its own group, with a dated note.',
    link: 'method.html',
  },
];

export function teamAnswers(list = TEAM_ANSWERS, root = '') {
  if (!Array.isArray(list) || list.length === 0) return '';
  return `
  <h2 id="teams">What teams told us</h2>
  <p class="note"><small>When something in our numbers or purchases looks odd, we ask the team before we write about it. Their answers go here, with what we changed.</small></p>
  <ul class="findings">${list.map((a) => `
    <li><b>${esc(a.team)}</b> <small>· ${esc(niceDate(a.date))}</small><br>${esc(a.asked)} ${esc(a.answer)} ${esc(a.changed)}${a.link ? ` <a href="${root}${esc(a.link)}">Details</a>.` : ''}</li>`).join('')}
  </ul>`;
}

// Found and fixed: faults we hit as a buyer, reported to the team, and fixed by the team, with our re-test.
// Facts and dates only; the team's own words in quotes where we have them. Add a row only with Anthony's yes.
// Newest first. Times are UTC.
export const FOUND_AND_FIXED = [
  {
    netuid: 34,
    team: 'SN34 Yugos',
    failed: 'Every request returned HTTP 503, "The routing release requires review", from Dec 31, 00:13 UTC.',
    asked: '2026-12-31',
    askedNote: 'Dec 31, 11:00 UTC, in the Bittensor Discord',
    fixed: '2026-12-31',
    fixedNote: 'working again from Dec 31, 17:57 UTC, about 17.6 hours after it started',
    teamSaid: 'Fixed! thanks',
    teamSaidAt: '17:52 UTC',
    retest: '6 of 6 answered on Dec 31 (5 ordinary requests and 1 long one); every hourly request since has worked: 76 of 76 to Jan 2, 11:34 UTC.',
  },
  {
    netuid: 31,
    team: 'SN31 Recall',
    failed: 'Grounded answers came back "Insufficient evidence" though the records held the answer: 2 of 4 answered on Dec 27, 0 of 16 on Dec 29.',
    asked: '2026-12-28',
    askedNote: 'Dec 28, 01:35 UTC, and again Dec 29, 21:37 UTC, in the Bittensor Discord',
    fixed: '2026-12-30',
    fixedNote: 'Dec 30, 01:14 UTC',
    teamSaid: "the problem was on our side. It's now fixed",
    retest: '8 of 8 answered at 01:24 UTC and 8 of 8 at 11:01 UTC on Dec 30, each citing the right records.',
  },
  {
    netuid: 84,
    team: 'SN84 Soren',
    failed: 'Speech requests returned HTTP 502 from Dec 25, 07:03 UTC.',
    asked: '2026-12-26',
    askedNote: 'Dec 26, 16:48 UTC, in the Bittensor Discord',
    fixed: '2026-12-28',
    fixedNote: 'working again from Dec 28, 03:28 UTC',
    teamSaid: 'Should work fine now',
    teamSaidAt: '08:12 UTC',
    retest: 'Every hourly request has worked since Dec 28, 03:28 UTC: 76 of 76 to Dec 30.',
  },
  {
    netuid: 34,
    team: 'SN34 Yugos',
    failed: 'Long requests (summaries of about 12,000 characters of text) returned HTTP 502 from Dec 21. Short requests kept working.',
    asked: '2026-12-22',
    askedNote: 'Dec 22, 16:41 UTC, in the Bittensor Discord',
    fixed: '2026-12-22',
    fixedNote: 'Dec 22, 18:04 UTC, 1 hour 23 minutes later',
    teamSaid: null,
    retest: '5 of 5 answered on Dec 22 and on Dec 23; 100 of 100 in our weekly job on Dec 28.',
    link: 'purchases.html',
  },
];

// Our most recent real-sized job at each team, written by hand from the job receipts. Results and dates only.
// Only teams where we have run one; a job with failures goes here only after the team has been told and Anthony
// has said yes, so until then the entry stays on the last job cleared to publish. charge: 'matched' (to the
// price list), 'unchecked' (the price list does not give a price we could check against), or a short sentence.
export const LAST_REAL_JOB = {
  22: { date: '2026-12-28', worked: 100, of: 100, what: 'searches', charge: 'matched' },
  34: { date: '2026-12-28', worked: 100, of: 100, what: 'requests', charge: 'unchecked' },
  53: { date: '2026-12-28', worked: 100, of: 100, what: 'requests', charge: 'matched' },
  64: { date: '2026-12-28', worked: 100, of: 100, what: 'requests', charge: 'The charge was about 2% below the listed Gamma price.' },
  90: { date: '2026-12-28', worked: 100, of: 100, what: 'requests', charge: 'unchecked' },
  118: { date: '2026-12-28', worked: 100, of: 100, what: 'requests', charge: 'unchecked' },
};

export function lastRealJobLine(netuid) {
  const j = LAST_REAL_JOB[netuid];
  if (!j) return null;
  // Where the listing gives no price to compare with, the line says nothing about the charge.
  const charge = j.charge === 'matched' ? ' The charge matched the price list.' : j.charge === 'unchecked' ? '' : ` ${j.charge}`;
  return `Our last real-sized job here, ${niceDate(j.date)}: ${j.worked} of ${j.of} ${j.what} worked.${charge}`;
}

const firstAsked = (list) => list.map((f) => f.asked).sort()[0];

export function foundAndFixed(list = FOUND_AND_FIXED, root = '', feed = null) {
  if (!Array.isArray(list) || list.length === 0) return '';
  // Link a team only where its subnet page exists: a page is built only for subnets with Gamma spending.
  const hasPage = (n) => !feed || (feed.subnets ?? []).some((x) => x.netuid === n && x.spentUsd > 0);
  const n = list.length;
  return `
  <h2 id="fixed">Found and fixed</h2>
  <p class="soft">${n} fault${n === 1 ? '' : 's'} reported to teams and fixed since ${esc(niceDate(firstAsked(list)))}. Each is something that failed for us as a paying buyer, the date we told the team, the date the team fixed it, and our re-test.</p>
  <ul class="findings">${list.map((f) => `
    <li><b>${hasPage(f.netuid) ? `<a href="${root}sn/${f.netuid}.html">${esc(f.team)}</a>` : esc(f.team)}</b> <small>· fixed ${esc(niceDate(f.fixed))}</small><br><b>What failed:</b> ${esc(f.failed)}<br><b>We reported it:</b> ${esc(f.askedNote)}.<br><b>The team fixed it:</b> ${esc(f.fixedNote.charAt(0).toUpperCase() + f.fixedNote.slice(1))}${f.teamSaid ? `. The team told us${f.teamSaidAt ? ` at ${esc(f.teamSaidAt)}` : ''}: “${esc(f.teamSaid)}”` : ''}.<br><b>Our re-test:</b> ${esc(f.retest)}${f.link ? ` <a href="${root}${esc(f.link)}">Details</a>.` : ''}</li>`).join('')}
  </ul>
  <p class="note"><small>Thank you to these teams. A fault goes on this list only after the team has fixed it and our own re-test passes.</small></p>
  <p class="note"><small>Teams: shipping a fix or a change? Say so in your subnet's channel in the Bittensor Discord and we will buy it that day and tell you what a paying customer got.</small></p>`;
}

function generalFindings(list, { short = false } = {}) {
  if (list.length === 0) return '';
  return `
  <h2 id="tips">What we learned about buying Gamma</h2>
  <ul class="findings">${list.map((r) => (short ? `
    <li><a href="purchases.html"><b>${esc(r.service)}</b></a> <small>· ${esc(niceDate(r.date))}</small><br>${esc(takeaway(r) ?? r.finding ?? '')}</li>` : `
    <li><b>${esc(r.service)}</b> <small>· ${esc(niceDate(r.date))}</small><br>${esc(r.finding ?? '')}</li>`)).join('')}
  </ul>`;
}

const yesNo = (v) => (v === true ? 'Yes' : v === false ? 'No' : v ? String(v) : '—');
const money = (n) => (typeof n !== 'number' ? '—' : n >= 1 ? `$${n.toFixed(2)}` : `$${n.toPrecision(2)}`);
const receiptName = (r) => `${r.netuid ? `SN${r.netuid} ` : ''}${r.service}`;

// details: false is the front page version, which leaves the full finding to the Purchases page.
function receiptRows(list, { details = true } = {}) {
  return list.map((r) => { const t = takeaway(r); const under = t && details && r.finding; return `
        <tr${under ? ' class="hasdetail"' : ''}>
          <th scope="row">${esc(receiptName(r))}</th>
          <td data-l="Date">${esc(niceDate(r.date))}</td>
          <td data-l="Paid with">${esc(r.rail ?? '—')}</td>
          <td class="n" data-l="Paid">${esc(money(r.paidUsd))}</td>
          <td class="wrap" data-l="Arrived">${esc(yesNo(r.arrived))}</td>
          <td data-l="Matched price list">${esc(yesNo(r.chargeMatched))}</td>
          <td class="read wrap found">${t ? `<b>${esc(t)}</b>${details ? '' : ' <a href="purchases.html">Full details</a>'}` : esc(r.finding ?? '')}</td>
        </tr>${under ? `
        <tr class="detail"><td class="read wrap" colspan="7"><p>${esc(r.finding)}</p></td></tr>` : ''}`; }).join('');
}

const RECEIPT_HEAD = '<thead><tr><th>Service</th><th>Date</th><th>Paid with</th><th class="n">Paid</th><th>Arrived</th><th>Matched price list</th><th>What we found</th></tr></thead>';

// Repeat checks: after the first purchase we keep sending a service the same small request and count how many
// were answered. The numbers are kept by hand in receipts/checks.json (counted with scripts/hourly-checks.mjs).
// Only rows marked "publish": true are shown, and a row that does not add up is left out, so a slip in the file
// can never stop the daily update.
const isDay = (v) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v);
export function publishedChecks(checks) {
  if (!checks || typeof checks !== 'object' || !isDay(checks.through) || !Array.isArray(checks.services)) return null;
  const rows = checks.services.filter((r) => r && r.publish === true && Number.isInteger(r.netuid) && isDay(r.since) && Number.isInteger(r.checks) && r.checks > 0 && Number.isInteger(r.answered) && r.answered >= 0 && r.answered <= r.checks)
    .sort((a, b) => b.checks - a.checks || a.netuid - b.netuid);
  if (rows.length === 0) return null;
  return { through: checks.through, held: Number.isInteger(checks.held) && checks.held > 0 ? checks.held : 0, rows };
}
const count = (n) => n.toLocaleString('en-US');
const EVERY = { hour: 'About once an hour', '6 hours': 'About four times a day', day: 'About once a day' };
// "633 of 633" in words for one service, used on its subnet page.
export function checkSentence(row, through) {
  const often = (EVERY[row.every] ?? 'Regularly').toLowerCase();
  return `After our first purchase we kept sending this service the same small paid request, ${often}${row.request ? ` (${row.request.charAt(0).toLowerCase()}${row.request.slice(1)})` : ''}. From ${niceDate(row.since)} to ${niceDate(through)}, ${count(row.answered)} of ${count(row.checks)} were answered.${row.lastMiss ? ` The most recent one that was not answered was on ${niceDate(row.lastMiss)}.` : ''}`;
}
export function checksTable(found, root = '') {
  if (!found) return '';
  return `
  <h2 id="checks">Repeat checks</h2>
  <p class="soft">After the first purchase we keep sending each service the same small paid request and count how many were answered. Counted through ${esc(niceDate(found.through))}. We do not score the answers. A check that failed on our own side is left out.</p>
  <div class="scroll">
    <table class="checks">
      <thead><tr><th>Service</th><th>What we ask for</th><th>How often</th><th>Since</th><th class="n">Answered</th><th>Last one not answered</th></tr></thead>
      <tbody>${found.rows.map((r) => `
        <tr>
          <th scope="row"><a href="${root}sn/${r.netuid}.html">${badge(r.netuid)}</a></th>
          <td class="wrap" data-l="What we ask for">${esc(r.request ?? '—')}</td>
          <td data-l="How often">${esc(EVERY[r.every] ?? '—')}</td>
          <td data-l="Since">${esc(niceDate(r.since))}</td>
          <td class="n" data-l="Answered"><b>${count(r.answered)}</b> of ${count(r.checks)}</td>
          <td data-l="Last one not answered">${r.lastMiss ? esc(shortDate(r.lastMiss)) : 'None'}</td>
        </tr>`).join('')}
      </tbody>
    </table>
  </div>${found.held > 0 ? `
  <p><small>${found.held} more service${found.held === 1 ? ' is' : 's are'} checked the same way and ${found.held === 1 ? 'is' : 'are'} not in this table yet. ${found.held === 1 ? 'Its record includes' : 'Their records include'} requests that were not answered, so we ask the team first, since we may be doing it wrong. Each is added with the team's answer, as the <a href="${root}method.html">Method page</a> describes.</small></p>` : ''}`;
}

// How much buying has been done, said on the front page and at the top of the Purchases page. Counted by hand from the purchase records: update the date with the numbers.
const BOUGHT = { asOf: 'Dec 28, 2026', paid: 24, hourly: 17 };
const PURCHASES_SO_FAR = `As of ${BOUGHT.asOf} we have paid ${BOUGHT.paid} Bittensor services with Gamma, and we run small test requests on ${BOUGHT.hourly} of them about once an hour.`;
const PURCHASES_SHORT = `As of ${BOUGHT.asOf}: ${BOUGHT.paid} services paid with Gamma, ${BOUGHT.hourly} of them checked about once an hour. Results are written up one service at a time.`;

export function buildReceiptsHtml(receipts, checks = null) {
  const list = publishedReceipts(receipts);
  const found = publishedChecks(checks);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Purchases · Subnet Ledger</title>
<meta name="description" content="Bittensor services bought with our own money: what it cost, what arrived, whether the charge matched the price list, and what went wrong.">
${social('Subnet Ledger purchases', 'Bittensor services bought with our own money: what it cost, what arrived, and what went wrong.', 'purchases.html', 'og-purchases.png?v=2')}
${STYLE}
</head>
<body>
${topBar('purchases', '', list.length > 0)}
<div class="hero plain"><div class="wrap">
  <h1>Purchases</h1>
  <p class="lede">We buy Bittensor services the way a new customer would, with our own money, and write down what happened.</p>
</div></div>
<main>
  <section>
  <p class="soft">${esc(PURCHASES_SO_FAR)} We record the price paid, what arrived, whether the charge matched the service's own price list, and anything a buyer would trip over. We do not score answer quality. When something looks like a problem, we ask the team about it first, since we may be doing it wrong. <a href="method.html">How we buy</a>.</p>

${generalFindings(generalOnly(list))}
${teamAnswers()}
${purchaseOnly(list).length > 0 ? `
  <h2>Purchases</h2>
  <div class="scroll">
    <table>
      ${RECEIPT_HEAD}
      <tbody>${receiptRows(purchaseOnly(list))}
      </tbody>
    </table>
  </div>
  <p><small>Prices are in US dollars at the time of purchase. When we asked a team about a problem, its answer is included, or "no reply yet". Fixes are added with the date.</small></p>` : ''}
${checksTable(found)}
  </section>

</main>
${footer('', list.length > 0)}
</body>
</html>
`;
}

// "What's new": one dated list of everything added or changed on the site, newest first. Purchases, buying tips and
// team answers are taken from the records above. Method changes, corrections and new sections are written here by hand.
export const CHANGES = [
  { date: '2027-01-02', kind: 'Found and fixed', title: 'SN34 Yugos, second fix', text: 'Every Yugos request returned HTTP 503 from Dec 31, 00:13 UTC. We reported it in the Bittensor Discord at 11:00 UTC and the team fixed it the same day: working again from 17:57 UTC. Our re-test answered 6 of 6, and every hourly request since has worked.', link: 'index.html#fixed' },
  { date: '2026-12-31', kind: 'Team statement', title: 'SN23 Trishool in Team buybacks', text: 'Trishool said it made a $450 Gamma buyback from revenue and named the wallet. That wallet\'s spending at Trishool is now counted as the team\'s own buyback, not outside money. The team\'s own statement; we have not checked where the money came from.', link: 'index.html#buybacks' },
  { date: '2026-12-31', kind: 'Team statement', title: 'SN53 Engy buyback source', text: 'Engy said in the Bittensor Discord that its Dec 19 buyback was funded from revenue. Added to its Team buybacks row as the team\'s own statement.', link: 'index.html#buybacks' },
  { date: '2026-12-30', kind: 'Found and fixed', title: 'SN31 Recall', text: 'Grounded answers that came back "Insufficient evidence" (2 of 4 answered on Dec 27, 0 of 16 on Dec 29) were fixed by the team on Dec 30. Our two re-tests answered 8 of 8.', link: 'index.html#fixed' },
  { date: '2026-12-30', kind: 'New', title: 'Team pages: last real-sized job and found and fixed', text: 'Each team page where we have run a real-sized job now shows its date, how many requests worked and whether the charge matched the price list. Teams on the Found and fixed list show that too. The count of fixes is in the page head.', link: 'index.html#fixed' },
  { date: '2026-12-30', kind: 'New', title: 'Found and fixed', text: 'A dated list of faults we hit as a buyer, reported to the team and fixed, with our re-test. It starts with SN84 Soren and SN34 Yugos.', link: 'index.html#fixed' },
  { date: '2026-12-29', kind: 'Team statement', title: 'SN51 Lium', text: 'Lium says it doesn\'t buy its own Gamma. Added to its page as the team\'s own statement.', link: 'sn/51.html' },
  { date: '2026-12-28', kind: 'New', title: 'Team buybacks', text: 'A dated list of payments counted as a team buying its own service, starting with SN53 Engy, with the rule for what goes on it.', link: 'index.html#buybacks' },
  { date: '2026-12-27', kind: 'Update', title: 'Small Gamma purchases lose more to fees', text: 'Since Bittensor release 603 the fee is about a quarter of before. The earlier figure stays, with its dates.', link: 'purchases.html' },
  { date: '2026-12-27', kind: 'New', title: 'Repeat check results', text: 'How many of our repeated test requests each service has answered since our first purchase.', link: 'purchases.html#checks' },
  { date: '2026-12-25', kind: 'Team statement', title: 'SN51 Lium', text: 'Lium says Gamma is about a tenth of its revenue. Added to its page as the team\'s own statement, which we have not measured.', link: 'sn/51.html' },
  { date: '2026-12-21', kind: 'Correction', title: 'Small Gamma purchases lose more to fees', text: 'The fee is fixed in TAO, so we now give it in TAO as well as dollars. We first gave it only in dollars.', link: 'purchases.html' },
  { date: '2026-12-20', kind: 'Method', title: 'A team buying its own service is now its own group', text: 'It is counted apart from outside money and from spending paid from emissions. The first is $115,287 at SN53 Engy, by the team\'s own statement.', link: 'method.html#buyback' },
  { date: '2026-12-19', kind: 'Method', title: 'The largest outside wallet is always shown', text: 'Wherever outside money is shown, we also show how much came from the single largest wallet, and the share without it.', link: 'method.html' },
  { date: '2026-12-14', kind: 'Correction', title: 'Which btcli can buy Gamma', text: 'We first wrote that a pre-release was needed. It is not: the btcli that comes with pip install bittensor has the Gamma commands.', link: 'purchases.html' },
  { date: '2026-12-12', kind: 'New', title: 'Gamma demand signals', text: 'Five things we watch to see whether Gamma spending is turning into outside demand, each with the level we watch for.', link: 'spending.html#signals' },
];
export function changeLog(receipts = [], list = CHANGES) {
  const shown = publishedReceipts(receipts);
  const fromReceipts = shown.map((r) => (isGeneral(r)
    ? { date: r.date, kind: 'Buying tip', title: r.service, text: takeaway(r) ?? r.finding ?? '', link: 'purchases.html' }
    : { date: r.date, kind: 'Purchase', title: receiptName(r), text: takeaway(r) ?? r.finding ?? '', link: r.netuid ? `sn/${r.netuid}.html` : 'purchases.html' }));
  const fromTeams = shown.length > 0 ? TEAM_ANSWERS.map((a) => ({ date: a.date, kind: 'Team answer', title: a.team, text: `${a.asked} ${a.answer} ${a.changed}`, link: a.link ?? 'purchases.html' })) : [];
  const order = ['Correction', 'Update', 'Method', 'Team answer', 'Team statement', 'Purchase', 'Buying tip', 'New'];
  return [...list, ...fromTeams, ...fromReceipts].filter((e) => e && isDay(e.date) && e.title)
    .sort((a, b) => b.date.localeCompare(a.date) || order.indexOf(a.kind) - order.indexOf(b.kind) || a.title.localeCompare(b.title));
}

export function buildChangesHtml(receipts = []) {
  const log = changeLog(receipts);
  const hasReceipts = publishedReceipts(receipts).length > 0;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>What's new · Subnet Ledger</title>
<meta name="description" content="Every purchase, team answer, method change and correction on Subnet Ledger, with its date, newest first.">
${social("What's new on Subnet Ledger", 'Every purchase, team answer, method change and correction, with its date.', 'whats-new.html')}
<link rel="alternate" type="application/rss+xml" title="Subnet Ledger: what's new" href="${SITE}/updates.xml">
${STYLE}
</head>
<body>
${topBar('new', '', hasReceipts)}
<div class="hero plain"><div class="wrap">
  <h1>What's new</h1>
  <p class="lede">Every purchase, team answer, method change and correction, with its date. Newest first.</p>
</div></div>
<main>
  <section>
  <p class="soft">The Gamma spending numbers update every day and are not listed here. To follow this page in a feed reader, use <a href="updates.xml">updates.xml</a>.</p>
  <ol class="log">${log.map((e) => `
    <li><time datetime="${esc(e.date)}">${esc(niceDate(e.date))}</time><span class="kind k-${esc(e.kind.toLowerCase().replace(/[^a-z]+/g, '-'))}">${esc(e.kind)}</span><div><b>${esc(e.title)}</b><br>${esc(e.text)}${e.link ? ` <a href="${esc(e.link)}">See it</a>` : ''}</div></li>`).join('')}
  </ol>
  </section>
</main>
${footer('', hasReceipts)}
</body>
</html>
`;
}

// The same list for feed readers.
export function buildUpdatesFeed(receipts = []) {
  const x = (text) => String(text).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const log = changeLog(receipts).slice(0, 40);
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>Subnet Ledger: what's new</title>
<link>${SITE}/whats-new.html</link>
<description>Every purchase, team answer, method change and correction on Subnet Ledger, with its date.</description>
<language>en</language>${log.map((e) => `
<item><title>${x(`${e.kind}: ${e.title}`)}</title><link>${SITE}/${x(e.link ?? 'whats-new.html')}</link><guid isPermaLink="false">${x(`${e.date}:${e.kind}:${e.title}`)}</guid><pubDate>${new Date(`${e.date}T12:00:00Z`).toUTCString()}</pubDate><description>${x(e.text)}</description></item>`).join('')}
</channel></rss>
`;
}

// How to cite one day's reading. Used on the facts page and in llms.txt.
export const citation = (feed) => `Subnet Ledger, "Gamma spending on Bittensor subnets", reading of ${niceDate(feed.updated.slice(0, 10))} (Bittensor block ${feed.block}), https://subnetledger.com/facts.html`;

// A plain page of facts with today's numbers, for journalists, researchers and AI answer engines.
// Every number comes from the same daily reading as the rest of the site.
export function buildFactsHtml(feed, hasReceipts) {
  const t = feed.totals;
  const g = feed.demandSignals ?? {};
  const top = feed.subnets[0];
  const day = niceDate(feed.updated.slice(0, 10));
  const facts = [
    `Gamma spent on Bittensor subnet services since ${niceDate(feed.countingSince)}: ${usd(t.spentUsd)}, on ${t.subnetsWithSpend} of the ${t.subnetsAcceptingGamma} subnets that accept Gamma.`,
    t.outsideSpentUsd === null || t.outsideSpentUsd === undefined ? null : `Outside money: ${usd(t.outsideSpentUsd)} (${pct(t.spentUsd > 0 ? t.outsideSpentUsd / t.spentUsd : null)}). Paid by other subnets from their emissions: ${usd(t.emissionSpentUsd)}.${hasBuyback(t) ? ` A team's own buyback, counted apart from both: ${usd(t.buybackSpentUsd)} (${buybackTeams(feed)}, by the team's own statement).` : ''}`,
    g.outsideTopWallet ? `${topWalletSentence(g.outsideTopWallet, 'that outside money')} Without that wallet, outside money is ${pct(g.outsideTopWallet.outsideShareWithout)} of all Gamma spending.` : null,
    typeof g.outsideWeekUsd === 'number' ? `Outside money in the last 7 days: ${usd(g.outsideWeekUsd)}${typeof g.outsideShareWeek === 'number' ? `, ${pct(g.outsideShareWeek)} of that week's Gamma spending` : ''}${g.outsideTopWalletWeek ? `; ${usd(g.outsideTopWalletWeek.usd)} of it (${pct(g.outsideTopWalletWeek.share)}) from one wallet` : ''}.` : null,
    `Paying wallets: ${t.payersUpperBound ? 'at most ' : ''}${t.payers}. A paying wallet is not always one customer.`,
    top ? `Largest subnet by Gamma spending: SN${top.netuid}${top.name ? ` ${top.name}` : ''}, ${usd(top.spentUsd)} (${pct(top.shareOfAllSpend)} of all Gamma spending), of which ${usd(top.outsideSpentUsd)} was outside money.` : null,
    hasReceipts ? PURCHASES_SO_FAR : null,
  ].filter(Boolean);
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      { ...DATASET, url: `${SITE}/facts.html`, dateModified: feed.updated, citation: citation(feed), publisher: { '@id': `${SITE}/#org` } },
      { '@type': 'Organization', '@id': `${SITE}/#org`, name: 'Subnet Ledger', url: `${SITE}/`, email: EMAIL, sameAs: [CONTACT] },
    ],
  };
  const description = `Key facts about Gamma spending on Bittensor subnets, updated daily from the public chain, and how to cite Subnet Ledger. As of ${day}: ${usd(t.spentUsd)} spent, ${usd(t.outsideSpentUsd)} of it outside money.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Facts and how to cite · Subnet Ledger</title>
<meta name="description" content="${esc(description)}">
${social('Subnet Ledger: facts and how to cite', description, 'facts.html')}
<script type="application/ld+json">${JSON.stringify(data)}</script>
${STYLE}
</head>
<body>
${topBar('facts', '', hasReceipts)}
<div class="hero plain"><div class="wrap" style="max-width:860px">
  <h1>Facts and how to cite</h1>
  <p class="lede">Subnet Ledger is an independent buyer's record of Bittensor. It buys subnet services with its own money and publishes what happened, and it reads Gamma spending from the public chain every day, separating outside money from subnet emissions.</p>
</div></div>
<main class="narrow">

  <section>
  <h2>Key numbers, as of ${esc(day)}</h2>
  <ul class="list panel">
${facts.map((f) => `    <li>${esc(f)}</li>`).join('\n')}
  </ul>
  <p class="soft">This reading is from Bittensor block ${feed.block}. The page updates itself every day. All numbers as data: <a href="feed.json">feed.json</a>. Summary for AI tools: <a href="llms.txt">llms.txt</a>.</p>
  </section>

  <section>
  <h2>What we measure</h2>
  <ul class="list panel">
    <li>Gamma spending on each subnet's services, read from the public Bittensor chain once a day. Gamma is Bittensor's USD-pegged service credit.</li>
    <li>Outside money compared with Gamma that other subnets pay into a service from their emissions.</li>
    <li>Buyer patterns: paying wallets, repeat buyers, and how much of a subnet's spending comes from its single largest wallet.</li>
    <li>Test purchases: services bought with our own money, with the cost, what arrived, whether the charge matched the price list, and what failed.</li>
  </ul>
  </section>

  <section>
  <h2>What these numbers are not</h2>
  <ul class="list panel">
${feed.caveats.filter((c) => !c.startsWith('payersUnconfirmed')).map((c) => `    <li>${esc(c)}</li>`).join('\n')}
    <li>${esc(GAMMA_ONLY)}</li>
  </ul>
  </section>

  <section>
  <h2>How to cite</h2>
  <p class="panel" style="padding:18px 22px;max-width:none">${esc(citation(feed))}</p>
  <p class="soft">You are welcome to quote these numbers. Please name Subnet Ledger, link <a href="https://subnetledger.com">subnetledger.com</a>, and say that they are Gamma payments only, not total revenue. How the numbers are made: <a href="method.html">Method</a>.</p>
  </section>

  <section>
  <h2>Corrections</h2>
  <p class="panel" style="padding:18px 22px;max-width:none">If something here is wrong, email <a href="mailto:${EMAIL}">${EMAIL}</a> or message <a href="${CONTACT}">@subnetledger on X</a>. It will be checked, and if it is wrong it will be corrected in public, with a note saying what changed.</p>
  </section>

</main>
${footer('', hasReceipts)}
</body>
</html>
`;
}

// Dated note on the method page: why the largest outside wallet is shown next to outside money.
export const TOP_WALLET_NOTE = 'Added December 19, 2026: wherever outside money is shown, we also show how much of it came from the single largest outside wallet, and the outside share without that wallet. We added this after one payment moved the site-wide outside share from 41% to 55% in a single day. The levels in the Gamma demand signals did not change.';

// Dated note on the method page: a team's own buyback is its own group, and the first one counted.
export const BUYBACK_NOTE = 'Changed December 20, 2026: a subnet team buying its own service (a buyback) is now counted as its own group, apart from outside money and from spending paid from emissions. The first is $115,287 spent at Engy (SN53), which appeared between our readings of December 19 and December 20, 2026. Engy\'s founder told us by email on December 19, 2026 that this was Engy\'s own buyback: Gamma that Engy minted with 696.55 TAO and spent at its own service. He said the wallet is the same one that signed Engy\'s earlier direct buy-and-burn buybacks on SN53; those were not Gamma payments, and we have not checked them on the chain ourselves. It was not a customer payment. On December 22, 2026 he told us by email that the TAO for this buyback came from revenue paid by Engy users for inference; we have not checked where that TAO came from on the chain. On the chain we can see that this wallet has spent Gamma only at Engy. Moving it lowered outside money by that amount and the site-wide outside share from 55% to 31% of all Gamma spending, in every reading since the wallet first spent. The 41% we showed before as the share "without that wallet" left the payment out of the total as well; it now stays in the total, as its own group. For a few hours on December 20 it was labelled as a buyback but still counted inside outside money. A payment is moved to this group only when the team itself tells us, or when the chain proves it. On December 31, 2026 Trishool (SN23) said in the Bittensor Discord that it had made a $450 Gamma buyback from revenue and named the wallet; we checked on the chain that this wallet minted Gamma with its own TAO and spent 445 Gamma at Trishool\'s service that morning, and we have not checked where the money came from. Other teams may have bought their own service without saying so, and that spending is still counted as outside money. The levels in the Gamma demand signals did not change.';

export const BUYBACK_RULE = 'Rule, stated December 28, 2026: a payment is listed as a team buyback only when the team itself has said so, or when the paying wallet is tied on the chain to the owner of the subnet it paid. We never relabel a payment on a guess. Until then it stays in outside money, where the largest-wallet line shows how much of it came from one wallet.';

// The dated list of team buybacks, with the rule for what goes on it. Empty when there are none.
export function buybackList(feed, root = '') {
  const list = (feed.teamBuybacks ?? []).filter((b) => b.usd > 0);
  if (list.length === 0) return '';
  return `
  <section>
  <h2 id="buybacks">Team buybacks</h2>
  <p class="soft">Gamma a subnet team bought and spent at its own service. It is counted as its own group, not as outside money.</p>
  <div class="scroll">
    <table>
      <thead><tr><th scope="col">Team</th><th scope="col">Paid</th><th scope="col" class="n">Amount</th><th scope="col">Source</th></tr></thead>
      <tbody>${list.map((b) => `
        <tr>
          <th scope="row"><a href="${root}sn/${b.netuid}.html">${badge(b.netuid)}</a></th>
          <td data-l="Paid">${esc(b.paidOn ? niceDate(b.paidOn) : '—')}</td>
          <td class="n" data-l="Amount">${usd(b.usd)}</td>
          <td data-l="Source">${esc(b.source ?? '—')}${(b.updates ?? []).map((u) => `<br><small>${esc(u)}</small>`).join('')}</td>
        </tr>`).join('')}
      </tbody>
    </table>
  </div>
  <p class="note"><small>${esc(BUYBACK_RULE)} <a href="${root}method.html#buyback">Details</a></small></p>
  </section>`;
}

export function buildMethodHtml(hasReceipts, ownExcluded = false, ownWallets = []) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Method and independence · Subnet Ledger</title>
<meta name="description" content="How Subnet Ledger buys Bittensor services, reads Gamma spending from the chain, handles corrections and stays independent.">
${social('How Subnet Ledger works', 'How Subnet Ledger buys Bittensor services, reads Gamma spending from the chain, handles corrections and stays independent.', 'method.html')}
${STYLE}
</head>
<body>
${topBar('method', '', hasReceipts)}
<div class="hero plain"><div class="wrap" style="max-width:860px">
  <h1>Method and independence</h1>
  <p class="lede">Subnet Ledger is an independent buyer's record of Bittensor. It does two things: it buys subnet services and publishes what happened, and it reads Gamma spending from the public chain every day.</p>
</div></div>
<main class="narrow">

  <section>
  <h2>How we buy</h2>
  <ul class="list panel">
    <li>We pay with our own money, the way a new customer would: by card where a service takes cards, and with Gamma, Bittensor's payment credit, where it takes Gamma.</li>
    <li>Purchases are small test amounts, usually a few dollars per service at a time.</li>
    <li>Requests are ordinary and sent one at a time. We never load-test, probe for weaknesses or try to break a service.</li>
    <li>We record the price paid, what arrived and how long it took, whether the charge matched the service's own price list, any failure, how hard it was to sign up and pay, and the price of the same thing elsewhere where there is a fair comparison.</li>
    <li>We do not score the quality of answers.</li>
    <li>We read each service's published terms before publishing anything about it, and follow them.</li>
  </ul>
  </section>

  <section>
  <h2>Problems and fixes</h2>
  <ul class="list panel">
    <li>Results that simply worked, with what they cost and how fast they arrived, are added as they happen.</li>
    <li>When something looks like a problem, such as money that got stuck or a request that was not delivered, we tell the team privately first, because we may be doing it wrong. We add it a few working days later with the team's answer, or "no reply yet".</li>
    <li>When a team fixes something, we add the fix with its date.</li>
    <li>A team can correct facts. It cannot change or remove a finding it does not like.</li>
  </ul>
  </section>

  <section>
  <h2>Gamma spending</h2>
  <ul class="list panel">
    <li>Every spending number is read from the public Bittensor chain once a day. Anyone can check it.</li>
    <li>${esc(GAMMA_ONLY)}</li>
    <li>Spending before ${esc(niceDate(COUNTING_SINCE))} is not included, because the chain did not keep a running total until then.</li>
    <li>A paying wallet is not always one customer: a service can pay on behalf of many customers.</li>
    <li>${esc(EMISSION_NOTE)}</li>
    <li>${esc(ownNote(ownExcluded))}</li>${ownWallets.length > 0 ? `
    <li>Our buyer wallet is public, so anyone can check our purchases on the chain: ${ownWallets.map((w) => `<code style="overflow-wrap:anywhere;display:inline-block;margin-top:6px">${esc(w)}</code>`).join(', ')}</li>` : ''}
    <li>${ownWallets.length > 0 ? 'No other wallet addresses are published, only totals.' : 'Wallet addresses are never published, only totals.'}</li>
    <li>${esc(TOP_WALLET_NOTE)}</li>
    <li id="buyback-rule">${esc(BUYBACK_RULE)}</li>
    <li id="buyback">${esc(BUYBACK_NOTE)}</li>
  </ul>
  </section>

  <section>
  <h2>Independence</h2>
  <ul class="list panel">
    <li>No subnet pays Subnet Ledger, sponsors it or gets a say in what is published.</li>
    <li>Subnet Ledger holds no stake in any subnet. Its author holds TAO, Bittensor's main token.</li>
    <li>Subnet Ledger is independently run and self-funded. Its operator has no employment, investment or commercial relationship with any subnet team, and will disclose it here if that changes.</li>
    <li>Subnet Ledger is run by one person, Anthony. "We" on this site means Subnet Ledger.</li>
  </ul>
  </section>

  <section>
  <h2>Corrections</h2>
  <p class="panel" style="padding:18px 22px;max-width:none">If something here is wrong, email <a href="mailto:${EMAIL}">${EMAIL}</a> or message <a href="${CONTACT}">@subnetledger on X</a>. It will be checked, and if it is wrong it will be corrected in public, with a note saying what changed.</p>
  </section>

</main>
${footer('', hasReceipts)}
</body>
</html>
`;
}

// The jump links under the front page's top block.
function onPage(links) {
  const list = links.filter(Boolean);
  const arrow = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1v7.5M1.5 5.2 5 8.7l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // A third entry is a shorter label for phones, where the links sit three to a row. It is drawn by the
  // styles, not written into the page text, so search engines and screen readers get only the full name.
  const label = (text, short) => (short ? `<span class="long" data-short="${short}">${text}</span>` : text);
  return list.length < 2 ? '' : `  <nav class="onpage" aria-label="Jump to a section of this page"><b>Jump to</b><div class="jumps">${list.map(([id, text, short]) => `<a href="#${id}">${label(text, short)}${arrow}</a>`).join('')}</div></nav>`;
}

// The Gamma spending page: every chain number in full. The front page shows the short version and links here.
export function buildSpendingHtml(feed, hasReceipts) {
  const trend = trimTrend(feed.trend);
  const t = feed.totals;
  const description = `Gamma spending on Bittensor subnets, read from the public chain every day: ${usd(t.spentUsd)} since ${niceDate(feed.countingSince)}${t.outsideSpentUsd === null ? '' : `, ${usd(t.outsideSpentUsd)} of it outside money`}. The five demand signals and their levels, explained.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Gamma spending · Subnet Ledger</title>
<meta name="description" content="${esc(description)}">
${social('Subnet Ledger: Gamma spending', description, 'spending.html')}
${STYLE}
</head>
<body>
${topBar('spending', '', hasReceipts)}
<div class="hero plain"><div class="wrap">
  <span class="eyebrow">Read from the public chain · updated daily</span>
  <h1>Gamma spending</h1>
  <p class="lede">Who pays for Bittensor subnet services in Gamma, and how much of it is outside money.</p>
  <span class="stamp">Updated ${esc(niceTime(feed.updated))} · block ${feed.block}</span>
</div></div>
<main>
  <section>
  <p class="note"><small>${esc(GAMMA_ONLY)}</small></p>

  <div class="tiles">
${t.outsideSpentUsd === null ? `    <div class="tile"><b>${usd(t.spentUsd)}</b><small>spent since ${esc(niceDate(feed.countingSince))}</small></div>` : `    <div class="tile"><b>${usd(t.outsideSpentUsd)}</b><small>outside money spent since ${esc(niceDate(feed.countingSince))}${feed.demandSignals?.outsideTopWallet ? `; ${pct(feed.demandSignals.outsideTopWallet.share)} of it from one wallet` : ''}</small></div>
    <div class="tile"><b>${usd(t.emissionSpentUsd)}</b><small>paid by other subnets from their emissions${hasBuyback(t) ? `; another ${usd(t.buybackSpentUsd)} was a team's own buyback` : ''}</small></div>`}
    <div class="tile"><b>${t.payers}${t.payersUpperBound ? '*' : ''}</b><small>paying wallets${t.payersUpperBound ? ', at most' : ''}</small></div>
    <div class="tile"><b>${t.subnetsWithSpend} of ${t.subnetsAcceptingGamma}</b><small>Gamma subnets with any spending</small></div>
    <div class="tile"><b>${usd(t.unspentUsd)}</b><small>bought but not yet spent</small></div>
  </div>
  </section>
${signalsPanel(feed)}
${trend.length > 1 ? `
  <section>
  <h2>Total Gamma spent to date</h2>
  ${trendChart(trend, 'Total Gamma spent to date')}
  </section>` : ''}
${(feed.thisWeek ?? []).length > 0 ? `
  <section>
  <h2>This week</h2>
  <ul class="week panel">
    ${feed.thisWeek.map((line) => `<li>${esc(line)}</li>`).join('\n    ')}
  </ul>
  </section>` : ''}

  <section>
  <h2>By subnet</h2>
  <p>The table of every subnet, with its own page, is on the <a href="index.html#subnets">front page</a>. All numbers as data: <a href="feed.json">feed.json</a>. How outside money is told apart from emissions: <a href="method.html">method page</a>.</p>
  </section>
</main>
${footer('', hasReceipts)}
</body>
</html>
`;
}

export function buildHtml(feed, receipts = [], checks = null) {
  const shown = publishedReceipts(receipts);
  const found = publishedChecks(checks);
  const hasReceipts = shown.length > 0;
  const small = feed.subnets.filter((s) => s.spentUsd > 0 && s.spentUsd < 100);
  const rows = feed.subnets.filter((s) => s.spentUsd >= 100).map((s) => `
        <tr>
          <th scope="row"><a href="sn/${s.netuid}.html">${badge(s.netuid)}</a></th>
          <td class="n share" data-l="Spent">${usd(s.spentUsd)}</td>
          <td class="n" data-l="Outside money">${usd(s.outsideSpentUsd)}</td>
          <td class="n" data-l="From emissions">${pct(s.emissionShare)}</td>
          <td class="n" data-l="Paying wallets">${s.payers}${s.payersUnconfirmed ? '*' : ''}</td>
          <td class="n" data-l="Top wallet">${pct(s.topWalletShare)}</td>
          <td class="n" data-l="Came back">${pct(s.repeatPayerShare)}</td>
          <td class="read"><span class="tag">${esc(s.read)}</span></td>
        </tr>`).join('');
  const trend = trimTrend(feed.trend);
  const t = feed.totals;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Subnet Ledger: an independent buyer's record of Bittensor</title>
<meta name="description" content="An independent buyer's record of Bittensor: subnet services bought with our own money, and a daily record of Gamma spending that separates outside money from subnet emissions.">
<link rel="alternate" type="application/json" href="feed.json">
${SITE_DATA}
${social('Subnet Ledger: an independent buyer\'s record of Bittensor', `Subnet services bought at list price with our own funds, and what happened. Plus a daily record of Gamma spending: ${usd(t.spentUsd)} on ${t.subnetsWithSpend} subnets${t.outsideSpentUsd === null ? '' : `, ${usd(t.outsideSpentUsd)} of it outside money`}.`, '')}
${STYLE}
</head>
<body>
${topBar('', '', hasReceipts)}
<div class="hero open"><div class="wrap">
  <span class="eyebrow">Independent · self-funded · updated daily</span>
  <h1>An independent buyer's record of Bittensor</h1>
  ${whoCells(feed, shown)}
</div></div>${signalsStrip(feed, `
  <div class="gamma">
    <div class="sum">
      <div class="tot"><span><span class="lab">Gamma spent since ${esc(niceDate(feed.countingSince))}</span><b class="big">${usd(t.spentUsd)}</b></span><span class="stamp">Updated ${esc(niceTime(feed.updated))}<i> · </i><br>block ${feed.block}</span></div>${t.outsideSpentUsd === null || !(t.spentUsd > 0) ? '' : `
    ${mixRows(feed)}`}
    </div>
    <div class="plotted">${sparkline(trend)}</div>
  </div>`)}
<main>
${onPage([
  purchaseOnly(shown).length > 0 ? ['purchases', 'Purchases'] : null,
  generalOnly(shown).length > 0 ? ['tips', 'Buying tips'] : null,
  hasReceipts && TEAM_ANSWERS.length > 0 ? ['teams', 'What teams told us', 'Team replies'] : null,
  hasReceipts && FOUND_AND_FIXED.length > 0 ? ['fixed', 'Found and fixed', 'Fixed'] : null,
  (feed.teamBuybacks ?? []).some((b) => b.usd > 0) ? ['buybacks', 'Team buybacks'] : null,
  (feed.thisWeek ?? []).length > 0 ? ['week', 'This week'] : null,
  ['subnets', 'By subnet'],
  ['feed', 'Data feed'],
])}
${hasReceipts ? `
  <section>
${purchaseOnly(shown).length > 0 ? `
  <h2 id="purchases">Latest purchases</h2>
  <p class="soft">${esc(PURCHASES_SHORT)}</p>
  <div class="scroll">
    <table>
      ${RECEIPT_HEAD}
      <tbody>${receiptRows(purchaseOnly(shown).slice(0, 5), { details: false })}
      </tbody>
    </table>
  </div>
  <p class="more"><a href="purchases.html">All ${purchaseOnly(shown).length} purchase${purchaseOnly(shown).length === 1 ? '' : 's'}, with full details</a>${found ? ` · <a href="purchases.html#checks">Repeat checks on ${found.rows.length} services: how many requests each has answered</a>` : ''} · <a href="whats-new.html">What's new</a></p>` : `${generalFindings(generalOnly(shown).slice(0, 3))}
  <p class="more"><a href="purchases.html">Purchases</a></p>`}
${purchaseOnly(shown).length > 0 ? generalFindings(generalOnly(shown).slice(0, 3), { short: true }) : ''}
${teamAnswers()}
${foundAndFixed(FOUND_AND_FIXED, '', feed)}
  </section>
` : `
  <p class="note" style="margin-top:32px"><small>${esc(FIRST_ROUND)}</small></p>
`}
${buybackList(feed)}
  <section id="spending">
  <div class="sechead"><h2 id="week">${(feed.thisWeek ?? []).length > 0 ? 'This week on the chain' : 'On the chain'}</h2><span class="stamp">Updated ${esc(niceTime(feed.updated))} · block ${feed.block}</span></div>
${(feed.thisWeek ?? []).length > 0 ? `  <ul class="week panel">
    ${feed.thisWeek.map((line) => `<li>${esc(line)}</li>`).join('\n    ')}
  </ul>
` : ''}  <p class="note"><small>${esc(GAMMA_ONLY)}</small></p>
  <p class="more"><a href="spending.html">All Gamma numbers, the five signals explained and the full chart</a></p>
  </section>

  <section>
  <h2 id="subnets">By subnet</h2>
  <div class="scroll">
    <table>
      <thead><tr><th>Subnet</th><th class="n">Spent</th><th class="n">Outside money</th><th class="n">From emissions</th><th class="n">Paying wallets</th><th class="n">Top wallet</th><th class="n">Came back</th><th>Read</th></tr></thead>
      <tbody>${rows}
      </tbody>
    </table>
  </div>
${small.length > 0 ? `  <p class="more"><small>${small.length} more subnet${small.length === 1 ? ' has' : 's have'} under $100 of spending each: ${small.map((s) => `<a href="sn/${s.netuid}.html">${esc(label(s.netuid))}</a> ${usd(s.spentUsd)}`).join(', ')}.</small></p>
` : ''}  <p class="key"><small><b>Outside money</b> is spending that did not come from another subnet's emissions${hasBuyback(t) ? ' and is not the team\'s own buyback' : ''}. It can still include a team buying its own service without telling us. <b>From emissions</b> is the share that did.${hasBuyback(t) ? ` A team's own buyback is part of Spent but of neither: ${esc((feed.teamBuybacks ?? []).map((b) => `${usd(b.usd)} at ${label(b.netuid)}`).join(', '))}.` : ''} <b>Top wallet</b> is the share of a subnet's spending that came from its single largest payer. <b>Came back</b> is the share of payers who spent on two or more separate days.${feed.subnets.some((s) => s.payersUnconfirmed) ? ' * Some payers closed their deposit, so the wallet behind them cannot be seen and the count may be too high.' : ''}</small></p>
  </section>

  <section>
  <h2>What each read means</h2>
  <dl class="defs">
    ${READS.map(([name, meaning]) => `<div><dt>${name}</dt><dd>${meaning}</dd></div>`).join('\n    ')}
  </dl>
  <p><small>The limits of these numbers, and how outside money is told apart from emissions, are on the <a href="method.html">method page</a>.</small></p>
  </section>
  <section>
  <h2 id="feed">For programs and AI agents</h2>
  <div class="feeds panel">
    <p>The same numbers are available as <a href="feed.json">feed.json</a>, with a plain-text guide at <a href="llms.txt">llms.txt</a>. Free to use with a mention of Subnet Ledger.</p>
    <div class="btns"><a class="btn" href="feed.json">feed.json</a><a class="btn" href="llms.txt">llms.txt</a></div>
  </div>
  </section>
</main>
${footer('', hasReceipts)}
</body>
</html>
`;
}

export function buildSubnetHtml(feed, s, trend, receipts = [], checks = null) {
  const found = publishedChecks(checks);
  const check = found?.rows.find((r) => r.netuid === s.netuid) ?? null;
  const name = label(s.netuid);
  const shown = publishedReceipts(receipts);
  const mine = purchaseOnly(shown).filter((r) => Number(r.netuid) === s.netuid);
  trend = trimTrend(trend);
  const began = startedOn(trend);
  const facts = [
    `${usd(s.spentUsd)} has been spent on ${name} in Gamma since ${niceDate(feed.countingSince)}, which is ${s.spentUsd > 0 && s.shareOfAllSpend < 0.01 ? 'less than 1%' : pct(s.shareOfAllSpend)} of all Gamma spending on Bittensor.`,
    s.emissionShare === null || s.emissionShare === undefined ? null : s.emissionSpentUsd > 0 ? `${usd(s.emissionSpentUsd)} of that (${pct(s.emissionShare)}) was paid by other subnets from their own token emissions. ${usd(s.outsideSpentUsd)} was outside money.` : 'None of it was paid by other subnets from their emissions.',
    TEAM_STATEMENTS[s.netuid] ? `${TEAM_STATEMENTS[s.netuid].says} This is the team's own statement, made by ${TEAM_STATEMENTS[s.netuid].source}. We have not measured it: the figures on this page count Gamma payments only.` : null,
    lastRealJobLine(s.netuid),
    // A team can be on the list more than once (newest first); its page shows every entry.
    FOUND_AND_FIXED.filter((x) => x.netuid === s.netuid).map((x) => `Found and fixed: ${x.failed} We reported it to the team on ${x.askedNote.replace(/, in the Bittensor Discord$/, '')}. The team fixed it: ${x.fixedNote.charAt(0).toUpperCase() + x.fixedNote.slice(1)}${x.teamSaid ? `; the team told us${x.teamSaidAt ? ` at ${x.teamSaidAt}` : ''}: “${x.teamSaid}”` : ''}. Our re-test: ${x.retest}`).join(' ') || null,
    hasBuyback(s) ? `${usd(s.buybackSpentUsd)} of the spending was ${SUBNET_NAMES[s.netuid] ?? 'the team'}'s own buyback: Gamma the team bought and spent at its own service, by its own statement. It is not counted as outside money.` : null,
    s.outsideSpentUsd > 0 && s.outsideTopWalletShare !== null && s.outsideTopWalletShare !== undefined ? `The largest outside wallet paid ${usd(s.outsideTopWalletUsd)} of the outside money here (${sharePct(s.outsideTopWalletShare)}).` : null,
    `${s.payers}${s.payersUnconfirmed ? ' or fewer' : ''} ${s.payers === 1 && !s.payersUnconfirmed ? 'wallet has' : 'wallets have'} paid.${s.topWalletShare !== null && s.payers > 1 ? ` The largest one accounts for ${pct(s.topWalletShare)} of the spending.` : ''}`,
    s.repeatPayerShare !== null ? `${pct(s.repeatPayerShare)} of paying wallets spent on two or more separate days.` : null,
    began && began > feed.countingSince ? `Spending here started around ${niceDate(began)}, so these patterns rest on a short history.` : null,
    `${usd(s.unspentUsd)} of Gamma has been bought for this subnet and not yet spent.`,
  ].filter(Boolean);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(name)}: who pays in Gamma · Subnet Ledger</title>
<meta name="description" content="${esc(name)} on Bittensor: ${usd(s.spentUsd)} of Gamma spent by ${s.payers} paying wallets. ${esc(s.read)}.">
${social(`${name}: who pays in Gamma`, `${usd(s.spentUsd)} of Gamma spent by ${s.payers} paying wallets. Largest wallet ${pct(s.topWalletShare)}, ${pct(s.repeatPayerShare)} came back. Updated daily from the chain.`, `sn/${s.netuid}.html`)}
${STYLE}
</head>
<body>
${topBar('spending', '../', shown.length > 0)}
<div class="hero plain"><div class="wrap">
  <span class="eyebrow"><a href="../spending.html">Gamma spending</a> · all subnets</span>
  <h1>${esc(name)}</h1>
  <p class="lede">Who pays for this subnet's services in Gamma. Read from the public Bittensor chain.</p>
  <span class="stamp">Updated ${esc(niceTime(feed.updated))} · block ${feed.block}</span>
</div></div>
<main>
  <p class="note" style="margin-top:32px"><small>${esc(GAMMA_ONLY)}</small></p>

  <div class="tiles">
    <div class="tile"><b>${usd(s.spentUsd)}</b><small>Gamma spent since ${esc(niceDate(feed.countingSince))}</small></div>
    <div class="tile"><b>${s.payers}${s.payersUnconfirmed ? '*' : ''}</b><small>paying wallet${s.payers === 1 ? '' : 's'}</small></div>
    <div class="tile"><b>${pct(s.topWalletShare)}</b><small>from the largest wallet${hasBuyback(s) && s.topWalletShare !== null && Math.abs(s.topWalletShare * s.spentUsd - s.buybackSpentUsd) <= s.spentUsd * 0.01 ? ', the team\'s own buyback' : ''}</small></div>
    <div class="tile"><b>${pct(s.repeatPayerShare)}</b><small>of payers came back</small></div>
  </div>
${mine.length > 0 || check ? `
  <section>
  <h2>Our purchases</h2>${check ? `
  <p class="soft">${esc(checkSentence(check, found.through))} <a href="../purchases.html#checks">All repeat checks</a>.</p>` : ''}${mine.length > 0 ? `
  <div class="scroll">
    <table>
      ${RECEIPT_HEAD}
      <tbody>${receiptRows(mine)}
      </tbody>
    </table>
  </div>` : ''}
  </section>
` : ''}
  <section class="duo">
    <div>
      <h2>Read: ${esc(s.read)}</h2>
      <ul class="list panel">
        ${facts.map((f) => `<li>${esc(f)}</li>`).join('\n        ')}
      </ul>
    </div>
${trend.length > 1 ? `    <div>
      <h2>Gamma spent to date</h2>
      ${trendChart(trend, `Gamma spent to date on ${name}`)}
    </div>` : ''}
  </section>

  <section>
  <h2>Limits</h2>
  <ul class="list panel">
    ${feed.caveats.slice(0, 2).map((c) => `<li>${esc(c.replace(feed.countingSince, niceDate(feed.countingSince)))}</li>`).join('\n    ')}
    <li>${esc(EMISSION_NOTE)}</li>
    <li>${esc(ownNote(feed.ownPurchasesExcluded))}</li>${s.payersUnconfirmed ? '\n    <li>* Some payers closed their deposit, so the number of paying wallets may be too high.</li>' : ''}
  </ul>
  </section>
</main>
${footer('../', shown.length > 0)}
</body>
</html>
`;
}

export function buildSite(report, series = [], { baseUrl = '', receipts = [], checks = null, ownExcluded = false, ownWallets = [] } = {}) {
  const built = withFindings(buildFeed(report, series), series);
  // When our own wallet has been left out of the readings, say so to people and to programs.
  const feed = ownExcluded ? { ...built, ownPurchasesExcluded: true, ...(ownWallets.length > 0 ? { ownBuyerWallets: ownWallets } : {}), caveats: [...built.caveats, OWN_PURCHASES_EXCLUDED] } : built;
  const hasReceipts = publishedReceipts(receipts).length > 0;
  const pages = {};
  for (const s of feed.subnets.filter((x) => x.spentUsd > 0)) pages[`sn/${s.netuid}.html`] = buildSubnetHtml(feed, s, subnetTrend(series, s.netuid), receipts, checks);
  if (hasReceipts) pages['purchases.html'] = buildReceiptsHtml(receipts, checks);
  const html = {
    'index.html': buildHtml(feed, receipts, checks),
    ...(hasReceipts ? { 'purchases.html': pages['purchases.html'] } : {}),
    'method.html': buildMethodHtml(hasReceipts, ownExcluded, ownExcluded ? ownWallets : []),
    'spending.html': buildSpendingHtml(feed, hasReceipts),
    'facts.html': buildFactsHtml(feed, hasReceipts),
    'whats-new.html': buildChangesHtml(receipts),
  };
  const subnetPages = Object.keys(pages).filter((path) => path.startsWith('sn/')).sort((a, b) => parseInt(a.slice(3), 10) - parseInt(b.slice(3), 10));
  return {
    ...pages,
    ...html,
    'feed.json': `${JSON.stringify(feed, null, 2)}\n`,
    'updates.xml': buildUpdatesFeed(receipts),
    'llms.txt': buildLlmsTxt(feed, baseUrl),
    '404.html': notFoundHtml(hasReceipts),
    'sitemap.xml': buildSitemap([...Object.keys(html), ...subnetPages], feed.updated.slice(0, 10)),
    'site.webmanifest': MANIFEST,
    'robots.txt': `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`, // everyone, including AI readers, is welcome to read this site
    [`${INDEXNOW_KEY}.txt`]: INDEXNOW_KEY, // proves to Bing and the other IndexNow engines that our change pings are ours
  };
}
