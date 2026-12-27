// The daily picture post: one finding, shown as a card with the numbers behind it, plus a short
// plain-words text. Built from feed.json, the
// published receipts, and a small state file that remembers what was already posted.
//
// Posting rules (Anthony, Dec 12 2026): one finding per post, the picture shows the numbers, plain words,
// no insider jargon. Always post a finding from our own purchases and the Monday weekly. Post the chain
// number only when something moved: a record day or a subnet's first sale. Otherwise skip the day.
// No link reply (Anthony, Dec 21 2026: the bare link replies looked bad; the picture's footer names the site).

const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const usd2 = (n) => `$${Number(n).toFixed(2)}`;
const pct = (n) => `${Math.round(n * 100)}%`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longDate = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
const shortDate = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
const name = (s) => (s.name ? s.name : `subnet ${s.netuid}`);
const nameSn = (s) => (s.name ? `${s.name} (SN${s.netuid})` : `subnet ${s.netuid}`);

const SITE = 'subnetledger.com';
const FOOTER = 'Our own reading of the public chain, every day · subnetledger.com';

export const receiptKey = (r) => `${r.date}|${r.service}`;

// Cuts at a sentence end so the post never stops mid-word.
function fitSentences(text, limit = 280) {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 60 ? cut.slice(0, end + 1) : `${cut.slice(0, limit - 1)}…`;
}

// The finding often opens by restating how we paid ("We paid with Gamma from our wallet..."), which the
// headline already says. That sentence is dropped so the post says each thing once (Anthony, Dec 21 2026).
function withoutPaidSentence(finding = '') {
  // "We paid with Gamma from our wallet, with no account or API key, and ordered X." -> "Ordered X."
  // "We paid with Gamma from our wallet, with no account or card. Next sentence." -> "Next sentence."
  const m = finding.match(/^We paid with [^,.]*(?:, (?:with|from) [^,.]*)*(, and |\. |\.$)/i);
  if (!m) return finding;
  const rest = finding.slice(m[0].length).trimStart();
  return m[1] === ', and ' ? rest.charAt(0).toUpperCase() + rest.slice(1) : rest;
}

// A finding from our own purchases that has not been posted yet. Always first in line.
function purchase(receipts, state, today, { generalOnly = false } = {}) {
  const posted = new Set(state.postedReceipts ?? []);
  const next = (receipts ?? []).filter((r) => r.publish === true && r.date && r.service && !posted.has(receiptKey(r)) && (!generalOnly || r.general)).sort((a, b) => a.date.localeCompare(b.date))[0];
  if (!next) return null;
  if (next.general) {
    return {
      kind: 'purchase',
      receipt: receiptKey(next),
      eyebrow: `What we paid · what we got · ${longDate(today)}`,
      headline: [next.service],
      accent: null,
      body: next.finding,
      text: fitSentences(`${next.service}. ${next.finding}`),
      reply: '',
    };
  }
  const label = next.netuid ? `${next.service} (SN${next.netuid})` : next.service;
  return {
    kind: 'purchase',
    namesTeam: true,
    receipt: receiptKey(next),
    eyebrow: `What we paid · what we got · ${longDate(next.date)}`,
    headline: [`We paid ${label} ${usd2(next.paidUsd)} with ${next.rail}.`, next.arrived ? 'The service arrived.' : 'Nothing arrived.'],
    accent: next.arrived ? 'The service arrived.' : 'Nothing arrived.',
    tiles: [
      { heading: `${label} · ${longDate(next.date)}`, rows: [['Paid', usd2(next.paidUsd)], ['Arrived', next.arrived ? 'Yes' : 'No']], big: { label: 'Charge matched the price', value: next.chargeMatched ? 'Yes' : 'No', tone: next.chargeMatched ? 'good' : 'warn' } },
      // The tile fits about seven lines; longer findings end at a sentence and the rest is on the site.
      { heading: 'What we found', body: fitSentences(withoutPaidSentence(next.finding), 320) },
    ],
    // The post text uses the receipt's one-line takeaway when it has one: plain words, no repeat of the headline.
    text: fitSentences(`We paid ${label} ${usd2(next.paidUsd)} with ${next.rail}. ${next.takeaway || withoutPaidSentence(next.finding)}`),
    reply: '',
  };
}

// The week, on Mondays.
function weekly(feed, today) {
  const trend = feed.trend ?? [];
  if (trend.length < 8) return null;
  const last = trend.at(-1);
  const week = last.spentUsd - trend.at(-8).spentUsd;
  const t = feed.totals;
  const top = feed.subnets[0];
  const outside = t.outsideSpentUsd !== null && t.outsideSpentUsd !== undefined ? t.outsideSpentUsd / t.spentUsd : null;
  // When one wallet is a large part of the outside money, the share is never shown without saying so.
  const without = feed.demandSignals?.outsideTopWallet?.outsideShareWithout;
  const caveat = outside !== null && typeof without === 'number' && outside - without >= 0.05 ? without : null;
  // The same for the week's total: when one wallet is a fifth or more of it, the post says how much.
  const weekTop = feed.demandSignals?.outsideTopWalletWeek?.usd;
  const oneWallet = typeof weekTop === 'number' && week > 0 && weekTop / week >= 0.2 ? Math.min(weekTop, week) : null;
  // A subnet team buying its own service is its own group, never outside money. The week's post says how much of the week it was.
  // The team is not named in a post that goes out on its own.
  const ownWeek = feed.demandSignals?.buybackWeekUsd > 0 && week > 0 ? Math.min(feed.demandSignals.buybackWeekUsd, week) : null;
  const ownAll = t.buybackSpentUsd > 0 ? t.buybackSpentUsd : null;
  const weekClause = ownWeek !== null && ownWeek / week >= 0.05 ? `${usd(ownWeek)} of it a subnet team buying its own service` : oneWallet !== null ? `${usd(oneWallet)} of it from one wallet` : `about ${usd(week / 7)} a day`;
  const shareClause = outside !== null ? ` Of everything spent since ${shortDate(feed.countingSince)}, ${pct(outside)} was outside money${caveat !== null ? ` (${pct(caveat)} without the one largest wallet)` : ''}` : '';
  const restClause = ownAll !== null ? `; the rest was other subnets paying from their emissions and teams buying their own service.` : `; the rest was paid by other subnets from their own emissions.`;
  // Where the reading says how much of the week was outside money, the post leads with that: who paid comes before how much.
  const weekOut = typeof feed.demandSignals?.outsideWeekUsd === 'number' && week > 0 ? Math.min(feed.demandSignals.outsideWeekUsd, week) : null;
  if (weekOut !== null && outside !== null) {
    // One wallet that is a fifth or more of the week's outside money is always named as such.
    const walletWeek = typeof weekTop === 'number' && weekOut > 0 && weekTop / weekOut >= 0.2 ? Math.min(weekTop, weekOut) : null;
    const emissionsWeek = Math.max(0, week - weekOut - (ownWeek ?? 0));
    const first = `${usd(weekOut)} of outside money was spent on Bittensor services with Gamma in the past 7 days${walletWeek !== null ? `, ${usd(walletWeek)} of it from one wallet` : ''}.`;
    const all = ` All Gamma spending that week: ${usd(week)}${ownWeek !== null && ownWeek / week >= 0.05 ? `, ${usd(ownWeek)} of it a subnet team buying its own service` : ''}.`;
    const since = ` Since ${shortDate(feed.countingSince)}, ${pct(outside)} has been outside money${caveat !== null ? ` (${pct(caveat)} without the one largest wallet)` : ''}.`;
    return {
      kind: 'weekly',
      eyebrow: `The week in Gamma · read from the chain · ${longDate(today)}`,
      headline: [`${usd(weekOut)} of outside money was spent on`, `Bittensor services with Gamma in the past 7 days.`],
      accent: `${usd(weekOut)} of outside money`,
      tiles: [
        { heading: `Past 7 days · to ${shortDate(last.date)}`, rows: [['All Gamma spent', usd(week)], walletWeek !== null ? ['Outside money from the one largest wallet', usd(walletWeek)] : ownWeek !== null ? ['A team buying its own service', usd(ownWeek)] : ['Paid by other subnets from emissions', usd(emissionsWeek)]], big: { label: 'Outside money', value: usd(weekOut), tone: 'good' } },
        { heading: `Since ${longDate(feed.countingSince)}`, rows: [['Outside money', usd(t.outsideSpentUsd)], caveat !== null ? ['Share without the one largest wallet', pct(caveat)] : ['All Gamma spent', usd(t.spentUsd)]], big: { label: 'Outside share', value: pct(outside), tone: 'plain' } },
      ],
      text: `${first}${all}${since}`.length <= 280 ? `${first}${all}${since}` : `${first}${since}`,
      reply: '',
    };
  }
  const lead = `${usd(week)} was spent on Bittensor services with Gamma in the past 7 days, ${weekClause}.`;
  const text = outside === null ? lead : `${lead}${shareClause}${restClause}`.length <= 280 ? `${lead}${shareClause}${restClause}` : `${lead}${shareClause}.`;
  return {
    kind: 'weekly',
    eyebrow: `The week in Gamma · read from the chain · ${longDate(today)}`,
    headline: [`${usd(week)} was spent on Bittensor services with Gamma`, `in the past 7 days.`],
    accent: usd(week),
    tiles: [
      { heading: `Past 7 days · to ${shortDate(last.date)}`, rows: [['Spent', usd(week)], ownWeek !== null ? ['Of that, a team buying its own service', usd(ownWeek)] : oneWallet !== null ? ['Of that, from the one largest wallet', usd(oneWallet)] : ['Average per day', usd(week / 7)], ['Running total since ' + shortDate(feed.countingSince), usd(last.spentUsd)]], big: { label: 'Spent this week', value: usd(week), tone: 'good' } },
      outside !== null
        ? { heading: 'Where the money came from · all time', rows: [['Outside money', usd(t.outsideSpentUsd)], ['Paid by other subnets from emissions', usd(t.emissionSpentUsd)], ownAll !== null ? ["Teams' own buybacks", usd(ownAll)] : caveat !== null ? ['Outside share without the largest wallet', pct(caveat)] : ['Subnets with sales', `${t.subnetsWithSpend} of ${t.subnetsAcceptingGamma}`]], big: { label: 'Outside money share', value: pct(outside), tone: 'plain' } }
        : { heading: 'Overall', rows: [['Subnets with sales', `${t.subnetsWithSpend} of ${t.subnetsAcceptingGamma}`], ['Largest subnet', nameSn(top)], ['Bought but not yet spent', usd(t.unspentUsd)]], big: { label: `${name(top)} share overall`, value: pct(top.shareOfAllSpend), tone: 'plain' } },
    ],
    text,
    reply: '',
  };
}

// A subnet's first sale: it has spending today and had none at the last reading.
function firstSale(feed, state, today) {
  const seen = state.subnetsWithSpend;
  if (!Array.isArray(seen)) return null;
  const fresh = feed.subnets.filter((s) => s.spentUsd > 0 && !seen.includes(s.netuid)).sort((a, b) => b.spentUsd - a.spentUsd);
  const s = fresh[0];
  if (!s) return null;
  const t = feed.totals;
  return {
    kind: 'first-sale',
    namesTeam: true,
    eyebrow: `A first sale · read from the chain · ${longDate(today)}`,
    headline: [`${name(s)} took its first payment with Gamma.`],
    accent: 'first payment',
    tiles: [
      { heading: `${nameSn(s)} · first sale`, rows: [['Paying wallets', `${s.payers}`], ['Bought but not yet spent', usd(s.unspentUsd ?? 0)]], big: { label: 'Sold with Gamma', value: usd(s.spentUsd), tone: 'good' } },
      { heading: 'Across Bittensor', rows: [['Spent with Gamma since ' + shortDate(feed.countingSince), usd(t.spentUsd)], ['Paying wallets', `${t.payersUpperBound ? 'up to ' : ''}${t.payers}`]], big: { label: 'Subnets with any sale', value: `${t.subnetsWithSpend}`, tone: 'plain' } },
    ],
    text: `${nameSn(s)} took its first payment with Gamma: ${usd(s.spentUsd)} so far from ${s.payers} paying wallet${s.payers === 1 ? '' : 's'}. That makes ${t.subnetsWithSpend} of the ${t.subnetsAcceptingGamma} subnets that accept Gamma with any sale.`,
    reply: '',
  };
}

// A record day: more spent in the past day than on any earlier day in the record.
function recordDay(feed, today) {
  const trend = feed.trend ?? [];
  if (trend.length < 4) return null;
  // A team buying its own service never makes a record: each day is measured without it.
  const net = (d) => d.spentUsd - (d.buybackSpentUsd ?? 0);
  const days = trend.slice(1).map((d, i) => ({ date: d.date, spent: net(d) - net(trend[i]), own: (d.buybackSpentUsd ?? 0) - (trend[i].buybackSpentUsd ?? 0) }));
  const last = days.at(-1);
  if (last.spent <= 0 || days.slice(0, -1).some((d) => d.spent >= last.spent)) return null;
  const prevBest = days.slice(0, -1).reduce((a, d) => (d.spent > a.spent ? d : a));
  // One wallet must not make a record. When most of the largest outside wallet's spending appeared in this day,
  // the day only counts as a record if it still is one with that wallet's whole total taken out, and the post says so.
  const top = feed.demandSignals?.outsideTopWallet;
  const jump = top?.mostlyBetween;
  const inThisDay = jump && jump.from.slice(0, 10) <= last.date && jump.to.slice(0, 10) >= trend.at(-2).date;
  const without = inThisDay ? last.spent - top.usd : null;
  if (without !== null && without <= prevBest.spent) return null;
  const week = trend.length >= 8 ? trend.at(-1).spentUsd - trend.at(-8).spentUsd : null;
  const t = feed.totals;
  return {
    kind: 'record-day',
    eyebrow: `A record day · read from the chain · ${longDate(today)}`,
    headline: [`${usd(last.spent)} was spent on Bittensor services with Gamma in one day,`, `the most since the count began.`],
    accent: usd(last.spent),
    tiles: [
      { heading: `Past day · to ${shortDate(last.date)}`, rows: [without !== null ? ['Without the one largest wallet', usd(without)] : ['Running total since ' + shortDate(feed.countingSince), usd(t.spentUsd)], ['Previous best · ' + shortDate(prevBest.date), usd(prevBest.spent)]], big: { label: 'Spent in one day', value: usd(last.spent), tone: 'good' } },
      { heading: week !== null ? 'Past 7 days' : 'Across Bittensor', rows: week !== null ? [['Average per day', usd(week / 7)], ['Subnets with sales', `${t.subnetsWithSpend} of ${t.subnetsAcceptingGamma}`]] : [['Paying wallets', `${t.payersUpperBound ? 'up to ' : ''}${t.payers}`], ['Bought but not yet spent', usd(t.unspentUsd)]], big: week !== null ? { label: 'Spent in the past 7 days', value: usd(week), tone: 'plain' } : { label: 'Subnets with any sale', value: `${t.subnetsWithSpend}`, tone: 'plain' } },
    ],
    text: `${usd(last.spent)} was spent on Bittensor services with Gamma in the past day, the most in one day since the count began on ${shortDate(feed.countingSince)}. The previous best was ${usd(prevBest.spent)} on ${shortDate(prevBest.date)}.${last.own > 0 ? ` Not counted: ${usd(last.own)} a subnet team spent on its own service.` : ''}${without !== null ? ` Without the one largest wallet the day was ${usd(without)}.` : ''}`,
    reply: '',
  };
}

// Picks the day's post, or returns null when there is nothing worth posting.
// state = { postedReceipts: [...], subnetsWithSpend: [netuids at the last reading] }, kept between runs.
export function composeCard(feed, date = new Date(feed.updated), { receipts = [], state = {} } = {}) {
  const today = date.toISOString().slice(0, 10);
  const card = purchase(receipts, state, today) ?? (date.getUTCDay() === 1 ? weekly(feed, today) : null) ?? firstSale(feed, state, today) ?? recordDay(feed, today);
  if (!card) return null;
  if (card.text.length > 280) card.text = fitSentences(card.text);
  return { ...card, footer: FOOTER };
}

// For posting without a preview (Anthony, Dec 19 2026): the week, a record day and findings that name no team
// go out on their own. A post about a named team (a purchase from it, or its first sale) is never sent without
// his yes, so it is set aside as "held" and the next post in line that names no team, if any, goes out instead.
export function composeCards(feed, date = new Date(feed.updated), { receipts = [], state = {} } = {}) {
  const first = composeCard(feed, date, { receipts, state });
  if (!first?.namesTeam) return { post: first, held: null };
  const today = date.toISOString().slice(0, 10);
  const card = purchase(receipts, state, today, { generalOnly: true }) ?? (date.getUTCDay() === 1 ? weekly(feed, today) : null) ?? recordDay(feed, today);
  if (card && card.text.length > 280) card.text = `${card.text.slice(0, 279)}…`;
  return { post: card ? { ...card, footer: FOOTER } : null, held: first };
}

// The state to keep for the next run, after today's card (or none) was built.
export function nextState(feed, state = {}, card = null) {
  const postedReceipts = [...(state.postedReceipts ?? [])];
  if (card?.receipt && !postedReceipts.includes(card.receipt)) postedReceipts.push(card.receipt);
  return { postedReceipts, subnetsWithSpend: feed.subnets.filter((s) => s.spentUsd > 0).map((s) => s.netuid), lastBuilt: new Date(feed.updated).toISOString().slice(0, 10) };
}
