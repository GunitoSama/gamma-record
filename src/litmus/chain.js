// Reads Gamma data from the public Bittensor chain. Read-only: it never signs or sends anything.
//
// Two ways of reading:
//   snapshot()   - the current totals (who holds Gamma, who has spent how much, where). Fast.
//   scanEvents() - the history, block by block (every mint and spend with its date). Slow, done once.
import { pick, toBig } from './units.js';

export const ENDPOINTS = {
  finney: 'wss://entrypoint-finney.opentensor.ai:443',
  archive: 'wss://archive.chain.opentensor.ai:443',
};

// The events this project cares about, as named in Bittensor's source (pallets/subtensor/src/macros/events.rs).
export const GAMMA_EVENTS = new Set(['GammaMinted', 'GammaSpent', 'GammaEmissionMinted', 'GammaMoved', 'GammaDepositClosed']);

export async function connect(endpoint = ENDPOINTS.finney) {
  const { ApiPromise, WsProvider } = await import('@polkadot/api');
  const provider = new WsProvider(endpoint);
  return ApiPromise.create({ provider, noInitWarn: true });
}

function gammaStorage(at) {
  const pallet = at.query.subtensorModule;
  if (!pallet) throw new Error('This chain has no SubtensorModule. Is the endpoint a Bittensor node?');
  for (const name of ['gammaDeposits', 'gammaSpent']) {
    if (!pallet[name]) {
      const found = Object.keys(pallet).filter((key) => /gamma/i.test(key));
      throw new Error(`Storage "${name}" not found. Gamma storage on this chain: ${found.join(', ') || 'none'}`);
    }
  }
  return pallet;
}

const asJson = (value) => (value && typeof value.toJSON === 'function' ? value.toJSON() : value);
const asText = (value) => String(asJson(value));

// ---- Turning raw chain entries into plain rows (exported so tests can check them) ----

export function normalizeDeposit(keyArgs, value) {
  const deposit = asJson(value);
  if (!deposit) return null; // an empty slot
  return {
    netuid: Number(asJson(keyArgs[0])),
    hotkey: asText(keyArgs[1]),
    coldkey: String(pick(deposit, 'coldkey')),
    balance: toBig(pick(deposit, 'balance')),
  };
}

export function normalizeSpent(keyArgs, value) {
  return {
    netuid: Number(asJson(keyArgs[0])),
    service: asText(keyArgs[1]),
    hotkey: asText(keyArgs[2]),
    amount: toBig(asJson(value)),
  };
}

// The subnets a subnet pays emissions into: [[target, share], ...] -> [target, ...], leaving out empty shares.
export function normalizeShares(value) {
  const shares = asJson(value) ?? [];
  return shares.filter(([, part]) => toBig(part) > 0n).map(([target]) => Number(target));
}

// One chain event -> one plain row, or null if it is not a Gamma event.
export function normalizeEvent(event, block) {
  if (String(event.section) !== 'subtensorModule' || !GAMMA_EVENTS.has(String(event.method))) return null;
  const names = event.data?.names;
  const fields = {};
  if (names) names.forEach((name, i) => { fields[String(name)] = asJson(event.data[i]); });
  const kind = String(event.method);
  const row = { block, kind, netuid: Number(pick(fields, 'netuid')), coldkey: null, hotkey: null, service: null, amount: 0n, source_netuid: null, tao: 0n };
  if (kind === 'GammaMinted') {
    row.coldkey = String(pick(fields, 'coldkey'));
    row.hotkey = String(pick(fields, 'hotkey'));
    row.amount = toBig(pick(fields, 'gamma'));
    row.tao = toBig(pick(fields, 'tao')); // zero when the mint burned existing stake
  } else if (kind === 'GammaEmissionMinted') {
    // Gamma paid for by a subnet's own token emissions, credited on the "target" subnet.
    row.source_netuid = Number(pick(fields, 'netuid'));
    row.netuid = Number(pick(fields, 'target'));
    row.coldkey = String(pick(fields, 'coldkey'));
    row.hotkey = String(pick(fields, 'hotkey'));
    row.amount = toBig(pick(fields, 'gamma'));
  } else if (kind === 'GammaSpent') {
    row.hotkey = String(pick(fields, 'hotkey'));
    row.service = String(pick(fields, 'service'));
    row.amount = toBig(pick(fields, 'amount'));
  } else if (kind === 'GammaMoved') {
    row.coldkey = String(pick(fields, 'coldkey'));
    row.hotkey = String(pick(fields, 'destination_hotkey'));
    row.service = String(pick(fields, 'origin_hotkey')); // reused column: where it moved from
    row.amount = toBig(pick(fields, 'amount'));
  } else if (kind === 'GammaDepositClosed') {
    row.coldkey = String(pick(fields, 'coldkey'));
    row.hotkey = String(pick(fields, 'hotkey'));
  }
  return row;
}

// ---- Reading ----

// The public nodes limit how much old data one visitor may read. When that limit is hit,
// wait and try again instead of giving up.
export async function withRetry(work, { tries = 6, firstWaitMs = 15000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onWait = () => {} } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      const limited = /rate limit|-32004|budget_exhausted|too many requests/i.test(String(error?.message ?? error));
      if (!limited || attempt >= tries) throw error;
      const waitMs = firstWaitMs * 2 ** (attempt - 1);
      onWait(waitMs);
      await sleep(waitMs);
    }
  }
}

// Read the Gamma totals as they stood at one block. With no block given, reads the latest
// finalized block. Returns null for a block from before Gamma existed.
export async function snapshot(api, { block = null } = {}) {
  const hash = block === null ? await api.rpc.chain.getFinalizedHead() : await api.rpc.chain.getBlockHash(block);
  const header = await api.rpc.chain.getHeader(hash);
  const at = await api.at(hash);
  const pallet = at.query.subtensorModule;
  if (!pallet) throw new Error('This chain has no SubtensorModule. Is the endpoint a Bittensor node?');
  if (!pallet.gammaDeposits) {
    if (block !== null) return null;
    gammaStorage(at); // latest block without Gamma storage: explain what is there
  }
  if (block === null) gammaStorage(at);

  const [depositEntries, spentEntries, enabledEntries, shareEntries, now] = await Promise.all([
    pallet.gammaDeposits.entries(),
    pallet.gammaSpent ? pallet.gammaSpent.entries() : [], // the running total was added a few days after launch
    pallet.subnetGammaEnabled ? pallet.subnetGammaEnabled.entries() : [],
    pallet.subnetGammaEmission ? pallet.subnetGammaEmission.entries() : [],
    at.query.timestamp.now(),
  ]);

  // A subnet can pay part of its own token emissions into another subnet's Gamma. The chain credits
  // that Gamma to the paying subnet's owner wallet, so those wallets are recorded here.
  const routes = [];
  for (const [key, value] of shareEntries) {
    const source = Number(asJson(key.args[0]));
    const targets = normalizeShares(value);
    if (targets.length === 0 || !pallet.subnetOwner) continue;
    const coldkey = asText(await pallet.subnetOwner(source));
    for (const target of targets) routes.push({ source, target, coldkey });
  }

  return {
    block: Number(asJson(header.number)),
    hash: String(hash),
    ts: Number(asJson(now)),
    enabled: enabledEntries.filter(([, on]) => asJson(on) === true).map(([key]) => Number(asJson(key.args[0]))).sort((a, b) => a - b),
    deposits: depositEntries.map(([key, value]) => normalizeDeposit(key.args, value)).filter(Boolean),
    spent: spentEntries.map(([key, value]) => normalizeSpent(key.args, value)).filter((row) => row.amount > 0n),
    routes,
  };
}

export async function finalizedBlock(api) {
  const header = await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead());
  return Number(asJson(header.number));
}

export async function eventsAt(api, block) {
  const hash = await api.rpc.chain.getBlockHash(block);
  const at = await api.at(hash);
  const records = await at.query.system.events();
  const rows = [];
  for (const record of records) {
    const row = normalizeEvent(record.event, block);
    if (row) rows.push(row);
  }
  return rows;
}

// Walk blocks from..to (inclusive), a few at a time, handing each finished batch to onBatch
// so progress is saved as it goes and an interrupted run can pick up where it stopped.
export async function scanEvents(api, { from, to, concurrency = 2, batch = 100, onBatch, readBlock = eventsAt }) {
  for (let start = from; start <= to; start += batch) {
    const end = Math.min(to, start + batch - 1);
    const blocks = [];
    for (let b = start; b <= end; b += 1) blocks.push(b);
    const rows = [];
    let next = 0;
    const worker = async () => {
      while (next < blocks.length) {
        const block = blocks[next];
        next += 1;
        rows.push(...(await readBlock(api, block)));
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, blocks.length) }, worker));
    rows.sort((a, b) => a.block - b.block);
    await onBatch({ from: start, to: end, rows });
  }
}
