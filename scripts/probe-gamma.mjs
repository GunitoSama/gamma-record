// Troubleshooting helper: prints what the chain stores about Gamma. Read-only.
import { ApiPromise, WsProvider } from '@polkadot/api';
const api = await ApiPromise.create({ provider: new WsProvider(process.argv[2] ?? 'wss://entrypoint-finney.opentensor.ai:443'), noInitWarn: true });
const j = (v) => JSON.stringify(v && v.toJSON ? v.toJSON() : v);
console.log('runtime', api.runtimeVersion.specVersion.toString());
for (const [palletName, pallet] of Object.entries(api.query)) {
  for (const [name, entry] of Object.entries(pallet)) {
    if (!/gamma/i.test(name)) continue;
    const meta = entry.creator.meta;
    console.log(`\nSTORAGE ${palletName}.${name}`);
    console.log('  docs:', meta.docs.map(String).join(' '));
    console.log('  type:', j(meta.type));
    try {
      if (meta.type.isPlain) console.log('  value:', j(await entry()));
      else {
        const entries = await entry.entries();
        console.log('  entries:', entries.length);
        for (const [k, v] of entries.slice(0, 40)) console.log('   ', j(k.args), '=>', j(v));
      }
    } catch (e) { console.log('  read failed:', e.message); }
  }
}
for (const [palletName, pallet] of Object.entries(api.events)) {
  for (const [name, ev] of Object.entries(pallet)) {
    if (!/gamma/i.test(name)) continue;
    console.log(`\nEVENT ${palletName}.${name}`, j(ev.meta.fields.map((f) => `${f.name}: ${f.typeName}`)), ev.meta.docs.map(String).join(' '));
  }
}
for (const [palletName, pallet] of Object.entries(api.tx)) {
  for (const [name, tx] of Object.entries(pallet)) {
    if (!/gamma/i.test(name)) continue;
    console.log(`\nCALL ${palletName}.${name}`, j(tx.meta.args.map((a) => `${a.name}: ${a.typeName}`)), tx.meta.docs.map(String).join(' ').slice(0, 400));
  }
}
await api.disconnect();
