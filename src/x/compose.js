// Writes the daily post from the same numbers the page shows. Plain facts, no opinions.
// The wording rotates through a few forms so the account does not repeat itself.

const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const pct = (n) => `${Math.round(n * 100)}%`;
const label = (s) => (s.name ? `${s.name} (SN${s.netuid})` : `SN${s.netuid}`);
const LIMIT = 280;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;

function dayNumber(date) {
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86_400_000);
}

function daily(feed) {
  const t = feed.totals;
  const top = feed.subnets[0];
  const trend = feed.trend ?? [];
  const change = trend.length >= 2 ? t.spentUsd - trend.at(-2).spentUsd : null;
  const parts = [`Gamma on Bittensor: ${usd(t.spentUsd)} spent since ${shortDate(feed.countingSince)} by ${t.payersUpperBound ? 'up to ' : ''}${t.payers} paying wallets on ${t.subnetsWithSpend} subnets.`];
  if (t.outsideSpentUsd !== null && t.outsideSpentUsd !== undefined) parts.push(`${usd(t.outsideSpentUsd)} of it was outside money. The rest was paid by other subnets from their own emissions.`);
  if (change !== null && change > 0) parts.push(`${usd(change)} of the total came in the past day.`);
  if (top) parts.push(`${label(top)} is ${pct(top.shareOfAllSpend)} of the total.`);
  return parts;
}

function spotlight(feed, n) {
  const candidates = feed.subnets.filter((s) => s.spentUsd >= 1000 && !s.payersUnconfirmed && s.topWalletShare !== null).slice(0, 6);
  if (candidates.length === 0) return null;
  const s = candidates[n % candidates.length];
  const parts = [`${label(s)}: ${usd(s.spentUsd)} of Gamma spent by ${s.payers} paying wallets.`, `The largest wallet is ${pct(s.topWalletShare)} of it.`];
  if (s.emissionShare >= 0.01) parts.splice(1, 0, `${pct(s.emissionShare)} of it was paid by other subnets from their own emissions.`);
  if (s.repeatPayerShare !== null) parts.push(`${pct(s.repeatPayerShare)} of payers have paid on more than one day.`);
  return parts;
}

function breadth(feed) {
  const t = feed.totals;
  const broad = feed.subnets.filter((s) => s.read === 'Broad, repeat demand').map(label);
  const parts = [`${t.subnetsWithSpend} of the ${t.subnetsAcceptingGamma} Bittensor subnets that accept Gamma have any spending.`, `${usd(t.unspentUsd)} of Gamma has been bought and not yet spent.`];
  if (broad.length > 0) parts.push(`Many payers who come back: ${broad.slice(0, 3).join(', ')}.`);
  return parts;
}

function weekly(feed) {
  const lines = (feed.thisWeek ?? []).slice(0, 3);
  return lines.length > 0 ? [`Gamma on Bittensor, the week in numbers.`, ...lines] : null;
}

// Join sentences, dropping from the end until the post fits.
function fit(parts, suffix = '') {
  const kept = [...parts];
  while (kept.length > 1 && `${kept.join(' ')}${suffix}`.length > LIMIT) kept.pop();
  const text = `${kept.join(' ')}${suffix}`;
  return text.length <= LIMIT ? text : `${text.slice(0, LIMIT - 1)}…`;
}

// Returns { text, kind, hasLink }. A link costs more to post, so by default only the Monday
// weekly summary carries one; the address is always on the profile.
export function composePost(feed, date = new Date(feed.updated), { link = 'subnetledger.com', linkDays = [1] } = {}) {
  const n = dayNumber(date);
  const hasLink = linkDays.includes(date.getUTCDay());
  const suffix = hasLink && link ? ` ${link}` : '';
  let kind = ['daily', 'spotlight', 'breadth'][n % 3];
  let parts = null;
  if (date.getUTCDay() === 1) {
    parts = weekly(feed);
    kind = 'weekly';
  }
  if (!parts && kind === 'spotlight') parts = spotlight(feed, Math.floor(n / 3));
  if (!parts && kind === 'breadth') parts = breadth(feed);
  if (!parts) {
    parts = daily(feed);
    kind = 'daily';
  }
  return { text: fit(parts, suffix), kind, hasLink };
}
