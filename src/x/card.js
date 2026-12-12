// The daily picture post: one finding, shown as a card with the numbers behind it, plus a short
// plain-words text and a reply that carries the link. Built from the same feed.json the page uses.
//
// Posting rule (Anthony, Dec 12 2026): one finding per post, the picture shows the numbers, the link
// goes in a reply under the post, plain words, no insider jargon.

const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const pct = (n) => `${Math.round(n * 100)}%`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longDate = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
const shortDate = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
const name = (s) => (s.name ? s.name : `subnet ${s.netuid}`);
const nameSn = (s) => (s.name ? `${s.name} (SN${s.netuid})` : `subnet ${s.netuid}`);

function dayNumber(date) {
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86_400_000);
}

const LINK = 'subnetledger.com';
const REPLY = `The numbers come from the public Bittensor chain, read every day. Per-subnet figures and how we count: ${LINK}`;

// Where the money came from: outside buyers, or subnets paying from their own token emissions.
function outsideMoney(feed, today) {
  const t = feed.totals;
  if (t.outsideSpentUsd === null || t.outsideSpentUsd === undefined) return null;
  const outsideShare = t.outsideSpentUsd / t.spentUsd;
  const top = feed.subnets[0];
  return {
    kind: 'outside-money',
    eyebrow: `Gamma spending · read from the chain · ${longDate(today)}`,
    headline: [`Of ${usd(t.spentUsd)} spent on Bittensor services so far,`, `about ${pct(outsideShare)} was outside money.`],
    accent: `about ${pct(outsideShare)}`,
    tiles: [
      { heading: `Outside money · since ${shortDate(feed.countingSince)}`, rows: [['Paid by customers', usd(t.outsideSpentUsd)], ['Paying wallets', `${t.payersUpperBound ? 'up to ' : ''}${t.payers}`], ['Subnets with sales', `${t.subnetsWithSpend} of ${t.subnetsAcceptingGamma}`]], big: { label: 'Share of all spending', value: pct(outsideShare), tone: 'good' } },
      { heading: 'Paid from emissions', rows: [['Paid by other subnets', usd(t.emissionSpentUsd)], ['Largest: ' + nameSn(top), usd(top.emissionSpentUsd)], ['Its share from emissions', pct(top.emissionShare)]], big: { label: 'Share of all spending', value: pct(1 - outsideShare), tone: 'warn' } },
    ],
    text: `${usd(t.spentUsd)} has been spent on Bittensor services with Gamma since ${shortDate(feed.countingSince)}. About ${pct(outsideShare)} of that came from outside customers. The rest was paid by other subnets out of their own token emissions, most of it to ${name(top)}.`,
  };
}

// The past day's spending, against the running total.
function pastDay(feed, today) {
  const trend = feed.trend ?? [];
  if (trend.length < 2) return null;
  const last = trend.at(-1);
  const prev = trend.at(-2);
  const change = last.spentUsd - prev.spentUsd;
  if (change <= 0) return null;
  const week = trend.length >= 8 ? last.spentUsd - trend.at(-8).spentUsd : null;
  const top = feed.subnets[0];
  return {
    kind: 'past-day',
    eyebrow: `Gamma spending · read from the chain · ${longDate(today)}`,
    headline: [`${usd(change)} of Gamma was spent on Bittensor services`, `in the past day.`],
    accent: usd(change),
    tiles: [
      { heading: `Past day · ${shortDate(prev.date)} to ${shortDate(last.date)}`, rows: [['Spent', usd(change)], ['Running total', usd(last.spentUsd)], ['Counting since', shortDate(feed.countingSince)]], big: { label: 'Spent in the past day', value: usd(change), tone: 'good' } },
      { heading: week !== null ? 'Past 7 days' : 'Where it went', rows: week !== null ? [['Spent', usd(week)], ['Average per day', usd(week / 7)], ['Largest subnet overall', nameSn(top)]] : [['Largest subnet overall', nameSn(top)], ['Its share of all spending', pct(top.shareOfAllSpend)], ['Subnets with sales', `${feed.totals.subnetsWithSpend}`]], big: week !== null ? { label: 'Spent in the past 7 days', value: usd(week), tone: 'plain' } : { label: 'Largest subnet share', value: pct(top.shareOfAllSpend), tone: 'plain' } },
    ],
    text: `${usd(change)} of Gamma was spent on Bittensor services in the past day, bringing the total since ${shortDate(feed.countingSince)} to ${usd(last.spentUsd)}.${week !== null ? ` The past 7 days: ${usd(week)}.` : ''}`,
  };
}

// One subnet, with how concentrated its buyers are.
function spotlight(feed, today, n) {
  const candidates = feed.subnets.filter((s) => s.spentUsd >= 1000 && !s.payersUnconfirmed && s.topWalletShare !== null).slice(0, 6);
  if (candidates.length === 0) return null;
  const s = candidates[n % candidates.length];
  const outsideShare = s.outsideSpentUsd !== undefined && s.spentUsd > 0 ? s.outsideSpentUsd / s.spentUsd : null;
  return {
    kind: 'spotlight',
    eyebrow: `${nameSn(s)} · read from the chain · ${longDate(today)}`,
    headline: [`${name(s)} has sold ${usd(s.spentUsd)} of services for Gamma.`, `The largest buyer is ${pct(s.topWalletShare)} of that.`],
    accent: `${pct(s.topWalletShare)}`,
    tiles: [
      { heading: `${nameSn(s)} · since ${shortDate(feed.countingSince)}`, rows: [['Sold for Gamma', usd(s.spentUsd)], ['Paying wallets', `${s.payers}`], ['Bought but not yet spent', usd(s.unspentUsd ?? 0)]], big: { label: 'Share of all Gamma spending', value: pct(s.shareOfAllSpend), tone: 'plain' } },
      { heading: 'Who is buying', rows: [['Largest wallet', pct(s.topWalletShare)], ['Came back on more than one day', s.repeatPayerShare !== null ? pct(s.repeatPayerShare) : 'n/a'], ['Outside money', outsideShare !== null ? pct(outsideShare) : 'n/a']], big: { label: 'Largest buyer', value: pct(s.topWalletShare), tone: s.topWalletShare > 0.5 ? 'warn' : 'good' } },
    ],
    text: `${nameSn(s)} has sold ${usd(s.spentUsd)} of services for Gamma to ${s.payers} paying wallets. The largest single buyer is ${pct(s.topWalletShare)} of that${s.repeatPayerShare !== null ? `, and ${pct(s.repeatPayerShare)} of buyers came back on more than one day` : ''}.`,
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
  return {
    kind: 'weekly',
    eyebrow: `The week in Gamma · read from the chain · ${longDate(today)}`,
    headline: [`${usd(week)} was spent on Bittensor services`, `in the past 7 days.`],
    accent: usd(week),
    tiles: [
      { heading: `Past 7 days · to ${shortDate(last.date)}`, rows: [['Spent', usd(week)], ['Average per day', usd(week / 7)], ['Running total', usd(last.spentUsd)]], big: { label: 'Spent this week', value: usd(week), tone: 'good' } },
      { heading: 'Overall', rows: [['Subnets with sales', `${t.subnetsWithSpend} of ${t.subnetsAcceptingGamma}`], ['Largest subnet', nameSn(top)], ['Bought but not yet spent', usd(t.unspentUsd)]], big: { label: `${name(top)} share overall`, value: pct(top.shareOfAllSpend), tone: 'plain' } },
    ],
    text: `${usd(week)} of Gamma was spent on Bittensor services in the past 7 days, about ${usd(week / 7)} a day. The total since ${shortDate(feed.countingSince)} is ${usd(last.spentUsd)}, across ${t.subnetsWithSpend} subnets.`,
  };
}

// Picks the day's finding. Mondays get the week; other days rotate through the three others.
export function composeCard(feed, date = new Date(feed.updated)) {
  const today = date.toISOString().slice(0, 10);
  const n = dayNumber(date);
  let card = null;
  if (date.getUTCDay() === 1) card = weekly(feed, today);
  if (!card) {
    const order = [() => pastDay(feed, today), () => outsideMoney(feed, today), () => spotlight(feed, today, Math.floor(n / 3))];
    for (let i = 0; i < order.length && !card; i += 1) card = order[(n + i) % order.length]();
  }
  if (!card) throw new Error('Not enough data for a picture post today.');
  if (card.text.length > 280) card.text = `${card.text.slice(0, 279)}…`;
  return { ...card, reply: REPLY, footer: 'Our own reading of the public chain, every day · subnetledger.com' };
}
