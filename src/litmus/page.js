// Builds the public Subnet Ledger site from a report: a page for people (index.html),
// the same numbers for programs and AI agents (feed.json), and a plain guide for AI readers (llms.txt).
// Only totals are published. No wallet addresses appear anywhere in the output.
import { gammaToUsd } from './units.js';

// Names for the subnets seen so far. A subnet not listed here is shown by number only.
export const SUBNET_NAMES = { 24: null, 28: 'SayGM', 51: 'Lium', 53: 'Engy', 64: 'Chutes', 75: 'Hippius', 80: 'OpenRoboto', 117: 'everyframe' };

// The chain only began keeping a running total of spending on this date.
export const COUNTING_SINCE = '2026-11-19';

// How the split between outside money and emission-funded spending is made, in one sentence.
export const EMISSION_NOTE = 'A subnet can pay part of its own token emissions into another subnet\'s Gamma, and the chain credits that Gamma to the paying subnet\'s owner wallet. Spending by those wallets is counted as paid from emissions, and all other spending as outside money. Such a wallet could also buy Gamma with its own TAO, so the emissions figure may be slightly too high.';

const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const usd = (n) => (n === null || n === undefined ? '—' : `$${Math.round(n).toLocaleString('en-US')}`);
const pct = (n) => (n === null || n === undefined ? '—' : `${Math.round(n * 100)}%`);
const day = (ts) => new Date(ts).toISOString().slice(0, 10);
const label = (netuid) => (SUBNET_NAMES[netuid] ? `SN${netuid} ${SUBNET_NAMES[netuid]}` : `SN${netuid}`);

// Total spent to date at each daily reading.
export function spendTrend(series) {
  return series.map((snap) => ({ date: day(snap.ts), spentUsd: Math.round(snap.spent.reduce((t, row) => t + gammaToUsd(row.amount), 0)) }));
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
  const movers = feed.subnets
    .map((s) => ({ s, gain: s.spentUsd - (before.get(s.netuid) ?? 0) }))
    .filter((m) => m.gain >= 1)
    .sort((a, b) => b.gain - a.gain);
  if (movers.length > 0 && added > 0) {
    const top = movers[0];
    lines.push(`${label(top.s.netuid)} took in the most: $${Math.round(top.gain).toLocaleString('en-US')}, or ${Math.round((top.gain / added) * 100)}% of the week's spending.`);
    const rest = movers.slice(1, 4).map((m) => `${label(m.s.netuid)} +$${Math.round(m.gain).toLocaleString('en-US')}`);
    if (rest.length > 0) lines.push(`Next: ${rest.join(', ')}.`);
  }
  const fresh = feed.subnets.filter((s) => s.spentUsd >= 1 && (before.get(s.netuid) ?? 0) < 1);
  if (fresh.length > 0) lines.push(`First spending seen this week on ${fresh.map((s) => label(s.netuid)).join(', ')}.`);
  const quiet = feed.subnets.filter((s) => (before.get(s.netuid) ?? 0) >= 100 && s.spentUsd - (before.get(s.netuid) ?? 0) < 1);
  if (quiet.length > 0) lines.push(`No new spending this week on ${quiet.map((s) => label(s.netuid)).join(', ')}.`);
  return lines;
}

export function buildFeed(report, series = []) {
  return {
    name: 'Subnet Ledger',
    description: 'Who really pays for Bittensor services in Gamma: spending, number of paying wallets, concentration and repeat buyers per subnet. Read directly from the public chain.',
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
        emissionShare: s.emissionFundedSpendShare === null || s.emissionFundedSpendShare === undefined ? null : Number(s.emissionFundedSpendShare.toFixed(4)),
        outsidePayers: s.outsidePayers ?? null,
        shareOfAllSpend: report.totals.spentUsd > 0 ? Number((s.spentUsd / report.totals.spentUsd).toFixed(4)) : null,
        payers: s.payers,
        payersUnconfirmed: s.unknownOwnerPayers > 0,
        topWalletShare: s.topPayerShare === null ? null : Number(s.topPayerShare.toFixed(4)),
        repeatPayerShare: s.repeatRate === null ? null : Number(s.repeatRate.toFixed(4)),
        unspentUsd: Math.round(s.outstandingUsd),
        read: s.read.text,
      })),
    trend: spendTrend(series),
  };
}

function withFindings(feed, series) {
  return { ...feed, thisWeek: weeklyFindings(feed, series) };
}

export function buildLlmsTxt(feed, baseUrl = '') {
  const top = feed.subnets.slice(0, 5).map((s) => `- SN${s.netuid}${s.name ? ` ${s.name}` : ''}: $${s.spentUsd.toLocaleString('en-US')} from ${s.payers} paying wallets, ${s.read}`);
  return [
    '# Subnet Ledger',
    '',
    '> An independent record of who really pays for Bittensor subnet services in Gamma (USD-pegged credits). Numbers are read from the public Bittensor chain once a day. Subnet Ledger holds no stake in any subnet. Its author holds TAO.',
    '',
    `Updated ${feed.updated.slice(0, 10)} at block ${feed.block}. All data as JSON: ${baseUrl}/feed.json`,
    '',
    '## What each field means',
    '- spentUsd: Gamma spent on the subnet\'s services, in US dollars, since ' + feed.countingSince,
    '- outsideSpentUsd: the part of spentUsd that did not come from other subnets\' emissions',
    '- emissionSpentUsd / emissionShare: the part spent by owner wallets of other subnets that pay their emissions into this subnet\'s Gamma',
    '- payers: distinct owner wallets that spent',
    '- topWalletShare: share of the spending that came from the single largest wallet (high = one customer dominates)',
    '- repeatPayerShare: share of payers whose spending rose on two or more separate days (high = customers come back)',
    '- read: a one-line plain summary of the pattern',
    '',
    '## Right now',
    `- Total: $${feed.totals.spentUsd.toLocaleString('en-US')} spent by ${feed.totals.payers} wallets across ${feed.totals.subnetsWithSpend} subnets`,
    ...(feed.totals.outsideSpentUsd === null ? [] : [`- Of that, $${feed.totals.outsideSpentUsd.toLocaleString('en-US')} was outside money and $${feed.totals.emissionSpentUsd.toLocaleString('en-US')} was paid by other subnets from their emissions`]),
    ...top,
    '',
    '## Limits to state when quoting',
    ...feed.caveats.map((c) => `- ${c}`),
    '',
  ].join('\n');
}

const STYLE = `<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 200'%3E%3Crect width='200' height='200' rx='44' fill='%232b3440'/%3E%3Ccircle cx='42' cy='62' r='11' fill='%2335c9a5'/%3E%3Crect x='68' y='51' width='104' height='22' rx='11' fill='%23eef1f4'/%3E%3Ccircle cx='42' cy='100' r='11' fill='%23949ba4'/%3E%3Crect x='68' y='89' width='66' height='22' rx='11' fill='%23949ba4'/%3E%3Ccircle cx='42' cy='138' r='11' fill='%23949ba4'/%3E%3Crect x='68' y='127' width='86' height='22' rx='11' fill='%23949ba4'/%3E%3C/svg%3E">
<style>
  :root { --bg:#f4f6f8; --ink:#1f2731; --soft:#5d6875; --line:#dde2e8; --accent:#0d8468; --card:#fff; }
  @media (prefers-color-scheme: dark) { :root { --bg:#222a34; --ink:#eef1f4; --soft:#9aa3ad; --line:#3a4552; --accent:#35c9a5; --card:#2b3440; } }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:16px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 980px; margin: 0 auto; padding: 32px 16px 64px; }
  h1 { font-size: 30px; margin: 0 0 4px; letter-spacing: -0.01em; }
  h1 em { color: var(--accent); font-style: normal; }
  h2 { font-size: 19px; margin: 40px 0 8px; }
  p { margin: 8px 0; max-width: 68ch; }
  .soft, small { color: var(--soft); }
  .tiles { display:grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap:12px; margin: 24px 0; }
  .tile { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:14px; }
  .tile b { display:block; font-size:24px; font-variant-numeric: tabular-nums; }
  .scroll { overflow-x:auto; border:1px solid var(--line); border-radius:10px; background:var(--card); }
  table { border-collapse:collapse; width:100%; min-width:680px; font-size:15px; }
  th, td { padding:10px 12px; text-align:left; border-bottom:1px solid var(--line); white-space:nowrap; }
  tr:last-child th, tr:last-child td { border-bottom:0; }
  thead th { font-size:13px; color:var(--soft); font-weight:600; }
  .n { text-align:right; font-variant-numeric: tabular-nums; }
  .trend { display:flex; align-items:flex-end; gap:3px; height:120px; padding:12px; border:1px solid var(--line); border-radius:10px; background:var(--card); }
  .trend span { flex:1; background:var(--accent); border-radius:2px 2px 0 0; min-width:3px; }
  a { color: var(--accent); }
  li { margin: 4px 0; max-width: 68ch; }
  .more { margin-top: 10px; }
  footer { margin-top: 48px; padding-top: 16px; border-top: 1px solid var(--line); color: var(--soft); font-size: 14px; }
  @media (max-width: 640px) {
    .scroll { overflow: visible; }
    table { min-width: 0; }
    thead { display: none; }
    tbody tr { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px 8px; padding: 12px; border-bottom: 1px solid var(--line); }
    tbody tr:last-child { border-bottom: 0; }
    th, td { border: 0; padding: 0; white-space: normal; }
    tbody th { grid-column: 1 / -1; font-size: 16px; }
    td.n { text-align: left; }
    td[data-l]::before { content: attr(data-l); display: block; font-size: 11px; color: var(--soft); }
    td.read { grid-column: 1 / -1; color: var(--soft); }
  }
.stale{border-left:3px solid #b45309;padding:6px 10px;background:rgba(180,83,9,.08)}
</style>`;

// A warning that appears in the visitor's browser if the daily reading has not run for over 36 hours.
// The page is static, so the check has to happen when it is viewed, not when it is built.
export function staleNote(feed) {
  return `  <p id="stale" class="stale" hidden data-updated="${esc(feed.updated)}"><small><b>This reading is out of date.</b> The daily update has not run since ${esc(niceTime(feed.updated))}. Numbers below may be stale.</small></p>
  <script>(function(){var e=document.getElementById('stale');var t=Date.parse(e.getAttribute('data-updated'));if(t&&Date.now()-t>36*3600*1000)e.hidden=false;})();</script>`;
}

const SITE = 'https://subnetledger.com';
const CONTACT = 'https://x.com/subnetledger';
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

const social = (title, description, path) => `<link rel="canonical" href="${SITE}/${path}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Subnet Ledger">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${SITE}/${path}">
<meta property="og:image" content="${SITE}/og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@subnetledger">`;

const FOOTER = `<footer>Subnet Ledger is independent: it holds no stake in any subnet and takes no payment from them. Its author holds TAO, Bittensor's main token. See a number that looks wrong, or run one of these subnets? Message <a href="${CONTACT}">@subnetledger on X</a> and it will be checked and corrected in public.</footer>`;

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

export function notFoundHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found · Subnet Ledger</title>
${STYLE}
</head>
<body>
<main>
  <h1>Subnet <em>Ledger</em></h1>
  <p>That page does not exist. A subnet only gets a page once it has some Gamma spending.</p>
  <p><a href="/">Go to the full list of subnets</a></p>
</main>
</body>
</html>
`;
}

const trendBars = (trend) => {
  const peak = Math.max(1, ...trend.map((p) => p.spentUsd));
  return trend.map((p) => `<span title="${p.date}: ${usd(p.spentUsd)}" style="height:${Math.max(1, Math.round((p.spentUsd / peak) * 100))}%"></span>`).join('');
};

export function buildHtml(feed) {
  const small = feed.subnets.filter((s) => s.spentUsd > 0 && s.spentUsd < 100);
  const rows = feed.subnets.filter((s) => s.spentUsd >= 100).map((s) => `
        <tr>
          <th scope="row"><a href="sn/${s.netuid}.html">${esc(label(s.netuid))}</a></th>
          <td class="n" data-l="Spent">${usd(s.spentUsd)}</td>
          <td class="n" data-l="Outside money">${usd(s.outsideSpentUsd)}</td>
          <td class="n" data-l="From emissions">${pct(s.emissionShare)}</td>
          <td class="n" data-l="Paying wallets">${s.payers}${s.payersUnconfirmed ? '*' : ''}</td>
          <td class="n" data-l="Top wallet">${pct(s.topWalletShare)}</td>
          <td class="n" data-l="Came back">${pct(s.repeatPayerShare)}</td>
          <td class="read">${esc(s.read)}</td>
        </tr>`).join('');
  const trend = trimTrend(feed.trend);
  const bars = trendBars(trend);
  const t = feed.totals;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Subnet Ledger: who really pays on Bittensor</title>
<meta name="description" content="An independent daily record of real Gamma spending on Bittensor subnets: paying wallets, concentration and repeat buyers.">
<link rel="alternate" type="application/json" href="feed.json">
${social('Subnet Ledger: who really pays on Bittensor', `${usd(t.spentUsd)} of Gamma spent on ${t.subnetsWithSpend} Bittensor subnets${t.outsideSpentUsd === null ? '' : `, ${usd(t.outsideSpentUsd)} of it outside money`}. See who pays, how concentrated it is, and who comes back. Updated daily from the chain.`, '')}
${STYLE}
</head>
<body>
<main>
  <h1>Subnet <em>Ledger</em></h1>
  <p class="soft">Who really pays on Bittensor. An independent record of Gamma spending, read from the public chain every day.</p>
  <p><small>Updated ${esc(niceTime(feed.updated))} · block ${feed.block}</small></p>
${staleNote(feed)}

  <div class="tiles">
${t.outsideSpentUsd === null ? `    <div class="tile"><b>${usd(t.spentUsd)}</b><small>spent since ${esc(niceDate(feed.countingSince))}</small></div>` : `    <div class="tile"><b>${usd(t.outsideSpentUsd)}</b><small>outside money spent since ${esc(niceDate(feed.countingSince))}</small></div>
    <div class="tile"><b>${usd(t.emissionSpentUsd)}</b><small>more paid by other subnets from their emissions</small></div>`}
    <div class="tile"><b>${t.payers}${t.payersUpperBound ? '*' : ''}</b><small>paying wallets${t.payersUpperBound ? ', at most' : ''}</small></div>
    <div class="tile"><b>${t.subnetsWithSpend} of ${t.subnetsAcceptingGamma}</b><small>Gamma subnets with any spending</small></div>
    <div class="tile"><b>${usd(t.unspentUsd)}</b><small>bought but not yet spent</small></div>
  </div>
${(feed.thisWeek ?? []).length > 0 ? `
  <h2>This week</h2>
  <ul>
    ${feed.thisWeek.map((line) => `<li>${esc(line)}</li>`).join('\n    ')}
  </ul>` : ''}

  <h2>By subnet</h2>
  <div class="scroll">
    <table>
      <thead><tr><th>Subnet</th><th class="n">Spent</th><th class="n">Outside money</th><th class="n">From emissions</th><th class="n">Paying wallets</th><th class="n">Top wallet</th><th class="n">Came back</th><th>Read</th></tr></thead>
      <tbody>${rows}
      </tbody>
    </table>
  </div>
${small.length > 0 ? `  <p class="more"><small>${small.length} more subnet${small.length === 1 ? ' has' : 's have'} under $100 of spending each: ${small.map((s) => `<a href="sn/${s.netuid}.html">${esc(label(s.netuid))}</a> ${usd(s.spentUsd)}`).join(', ')}.</small></p>
` : ''}  <p><small><b>Outside money</b> is spending that did not come from another subnet's emissions. <b>From emissions</b> is the share that did. <b>Top wallet</b> is the share of a subnet's spending that came from its single largest payer. <b>Came back</b> is the share of payers who spent on two or more separate days.${feed.subnets.some((s) => s.payersUnconfirmed) ? ' * Some payers closed their deposit, so the wallet behind them cannot be seen and the count may be too high.' : ''}</small></p>
${trend.length > 1 ? `
  <h2>Total spent to date</h2>
  <div class="trend" role="img" aria-label="Total Gamma spent to date, one bar per day, from ${esc(niceDate(trend[0].date))} (${usd(trend[0].spentUsd)}) to ${esc(niceDate(trend.at(-1).date))} (${usd(trend.at(-1).spentUsd)})">${bars}</div>
  <p><small>${esc(niceDate(trend[0].date))} to ${esc(niceDate(trend.at(-1).date))}, one bar per day.</small></p>` : ''}

  <h2>How to read this</h2>
  <ul>
    <li>Every number comes from the public Bittensor chain. Anyone can check it.</li>
    ${feed.caveats.slice(0, 2).map((c) => `<li>${esc(c.replace(feed.countingSince, niceDate(feed.countingSince)))}</li>`).join('\n    ')}
    <li>${esc(EMISSION_NOTE)}</li>
    <li>The wallets themselves are not published here, only totals.</li>
  </ul>

  <h2>What each read means</h2>
  <ul>
    ${READS.map(([name, meaning]) => `<li><b>${name}.</b> ${meaning}</li>`).join('\n    ')}
  </ul>

  <h2>For programs and AI agents</h2>
  <p>The same numbers are available as <a href="feed.json">feed.json</a>, with a plain-text guide at <a href="llms.txt">llms.txt</a>. Free to use with a mention of Subnet Ledger.</p>

  ${FOOTER}
</main>
</body>
</html>
`;
}

export function buildSubnetHtml(feed, s, trend) {
  const name = label(s.netuid);
  trend = trimTrend(trend);
  const began = startedOn(trend);
  const facts = [
    `${usd(s.spentUsd)} has been spent on ${name} in Gamma since ${niceDate(feed.countingSince)}, which is ${pct(s.shareOfAllSpend)} of all Gamma spending on Bittensor.`,
    s.emissionShare === null || s.emissionShare === undefined ? null : s.emissionSpentUsd > 0 ? `${usd(s.emissionSpentUsd)} of that (${pct(s.emissionShare)}) was paid by other subnets from their own token emissions. ${usd(s.outsideSpentUsd)} was outside money.` : 'None of it was paid by other subnets from their emissions.',
    `${s.payers}${s.payersUnconfirmed ? ' or fewer' : ''} wallets have paid.${s.topWalletShare !== null ? ` The largest one accounts for ${pct(s.topWalletShare)} of the spending.` : ''}`,
    s.repeatPayerShare !== null ? `${pct(s.repeatPayerShare)} of paying wallets spent on two or more separate days.` : null,
    began && began > feed.countingSince ? `Spending here began in earnest on ${niceDate(began)}, so these patterns rest on a short history.` : null,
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
<main>
  <p><small><a href="../index.html">Subnet Ledger</a> · all subnets</small></p>
  <h1>${esc(name)}</h1>
  <p class="soft">Who pays for this subnet's services in Gamma. Read from the public Bittensor chain.</p>
  <p><small>Updated ${esc(niceTime(feed.updated))} · block ${feed.block}</small></p>
${staleNote(feed)}

  <div class="tiles">
    <div class="tile"><b>${usd(s.spentUsd)}</b><small>spent since ${esc(niceDate(feed.countingSince))}</small></div>
    <div class="tile"><b>${s.payers}${s.payersUnconfirmed ? '*' : ''}</b><small>paying wallets</small></div>
    <div class="tile"><b>${pct(s.topWalletShare)}</b><small>from the largest wallet</small></div>
    <div class="tile"><b>${pct(s.repeatPayerShare)}</b><small>of payers came back</small></div>
  </div>

  <h2>Read: ${esc(s.read)}</h2>
  <ul>
    ${facts.map((f) => `<li>${esc(f)}</li>`).join('\n    ')}
  </ul>
${trend.length > 1 ? `
  <h2>Spent to date</h2>
  <div class="trend" role="img" aria-label="Gamma spent to date on ${esc(name)}, one bar per day, reaching ${usd(trend.at(-1).spentUsd)} on ${esc(niceDate(trend.at(-1).date))}">${trendBars(trend)}</div>
  <p><small>${esc(niceDate(trend[0].date))} to ${esc(niceDate(trend.at(-1).date))}, one bar per day.</small></p>` : ''}

  <h2>Limits</h2>
  <ul>
    ${feed.caveats.slice(0, 2).map((c) => `<li>${esc(c.replace(feed.countingSince, niceDate(feed.countingSince)))}</li>`).join('\n    ')}
    <li>${esc(EMISSION_NOTE)}</li>${s.payersUnconfirmed ? '\n    <li>* Some payers closed their deposit, so the number of paying wallets may be too high.</li>' : ''}
  </ul>

  ${FOOTER}
</main>
</body>
</html>
`;
}

export function buildSite(report, series = [], { baseUrl = '' } = {}) {
  const feed = withFindings(buildFeed(report, series), series);
  const pages = {};
  for (const s of feed.subnets.filter((x) => x.spentUsd > 0)) pages[`sn/${s.netuid}.html`] = buildSubnetHtml(feed, s, subnetTrend(series, s.netuid));
  return {
    ...pages,
    'index.html': buildHtml(feed),
    'feed.json': `${JSON.stringify(feed, null, 2)}\n`,
    'llms.txt': buildLlmsTxt(feed, baseUrl),
    '404.html': notFoundHtml(),
    'robots.txt': `User-agent: *\nAllow: /\n`, // everyone, including AI readers, is welcome to read this site
  };
}
