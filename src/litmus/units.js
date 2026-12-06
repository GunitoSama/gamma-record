// Gamma amounts on chain are whole numbers: 1,000,000,000 units per US dollar.
export const GAMMA_UNITS_PER_USD = 1_000_000_000n;

// Bittensor produces a block about every 12 seconds, so 7,200 blocks is one day.
export const BLOCKS_PER_DAY = 7200;

// Chain libraries hand numbers back as plain numbers, decimal strings, hex strings
// (for values too big for a JS number) or with thousands separators. Accept all of them.
export function toBig(value) {
  if (value === null || value === undefined) return 0n;
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return BigInt(Math.trunc(value));
  const text = String(value).trim().replaceAll(',', '').replaceAll('_', '');
  if (text === '') return 0n;
  return BigInt(text); // BigInt understands both "123" and "0x7b"
}

export function gammaToUsd(units) {
  const big = toBig(units);
  const dollars = big / GAMMA_UNITS_PER_USD;
  const remainder = big % GAMMA_UNITS_PER_USD;
  return Number(dollars) + Number(remainder) / Number(GAMMA_UNITS_PER_USD);
}

// Field names differ by library (daily_spend_cap vs dailySpendCap). Look a field up
// without caring about case or underscores.
export function pick(object, name) {
  if (!object || typeof object !== 'object') return undefined;
  const wanted = name.toLowerCase().replaceAll('_', '');
  for (const [key, value] of Object.entries(object)) {
    if (key.toLowerCase().replaceAll('_', '') === wanted) return value;
  }
  return undefined;
}

export function shortKey(address) {
  const text = String(address ?? '');
  return text.length > 12 ? `${text.slice(0, 5)}…${text.slice(-4)}` : text;
}
