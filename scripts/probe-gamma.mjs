// Troubleshooting helper: who receives emission-funded Gamma, and how much have they spent? Read-only.
import { ApiPromise, WsProvider } from '@polkadot/api';
const api = await ApiPromise.create({ provider: new WsProvider(process.argv[2] ?? 'wss://entrypoint-finney.opentensor.ai:443'), noInitWarn: true });
const J = (v) => (v && v.toJSON ? v.toJSON() : v);
const q = api.query.subtensorModule;
const short = (a) => String(a).slice(0, 6) + '..' + String(a).slice(-4);
const shares = await q.subnetGammaEmission.entries();
const deposits = (await q.gammaDeposits.entries()).map(([k, v]) => ({ netuid: Number(J(k.args[0])), hotkey: String(J(k.args[1])), ...J(v) }));
const spent = (await q.gammaSpent.entries()).map(([k, v]) => ({ netuid: Number(J(k.args[0])), service: String(J(k.args[1])), hotkey: String(J(k.args[2])), amount: BigInt(J(v)) }));
console.log('deposit sample', JSON.stringify(deposits[0]));
const totalBy = {};
for (const s of spent) totalBy[s.netuid] = (totalBy[s.netuid] ?? 0n) + s.amount;
const emis = {};
for (const [k, v] of shares) {
  const src = Number(J(k.args[0]));
  const owner = String(J(await q.subnetOwner(src)));
  const ownerHot = String(J(await q.subnetOwnerHotkey(src)));
  for (const [target] of J(v)) {
    const deps = deposits.filter((d) => d.netuid === target && (d.coldkey === owner || d.hotkey === ownerHot));
    const hot = new Set(deps.map((d) => d.hotkey)); hot.add(ownerHot);
    const sp = spent.filter((s) => s.netuid === target && hot.has(s.hotkey)).reduce((t, s) => t + s.amount, 0n);
    emis[target] = (emis[target] ?? 0n) + sp;
    console.log(`SN${src} -> SN${target}: owner ${short(owner)} ownerHot ${short(ownerHot)} deposits ${deps.length} (byCold ${deps.filter((d) => d.coldkey === owner).length}, byHot ${deps.filter((d) => d.hotkey === ownerHot).length}) balance ${deps.reduce((t, d) => t + BigInt(d.balance), 0n)} spentByThem ${sp}`);
  }
}
for (const [t, e] of Object.entries(emis)) console.log(`TARGET SN${t}: total spent ${totalBy[t]} of which by routing-subnet owners ${e} = ${(Number(e) / Number(totalBy[t]) * 100).toFixed(1)}%`);
// Top payers per target subnet, to see who the big wallets are.
for (const t of Object.keys(emis).map(Number)) {
  const byCold = {};
  for (const s of spent.filter((x) => x.netuid === t)) { const d = deposits.find((x) => x.netuid === t && x.hotkey === s.hotkey); const c = d ? d.coldkey : 'closed:' + s.hotkey; byCold[c] = (byCold[c] ?? 0n) + s.amount; }
  console.log(`TOP SN${t}:`, Object.entries(byCold).sort((a, b) => (b[1] > a[1] ? 1 : -1)).slice(0, 8).map(([c, a]) => `${short(c)}=${a}`).join(' '));
}
// Recent emission mints: which wallet is credited?
const head = (await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead())).number.toNumber();
let seen = 0;
for (let b = head; b > head - 400 && seen < 12; b -= 1) {
  try {
    const at = await api.at(await api.rpc.chain.getBlockHash(b));
    for (const { event } of await at.query.system.events()) {
      if (event.section === 'subtensorModule' && /GammaEmissionMinted|GammaTransferred/.test(event.method)) { seen += 1; console.log('EV', b, event.method, JSON.stringify(event.data.toJSON())); }
    }
  } catch (e) { console.log('block', b, 'failed', e.message); break; }
}
console.log('scanned back to', head - 400, 'events seen', seen);
await api.disconnect();
