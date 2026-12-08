// Local database for Subnet Ledger. Amounts are stored as text so no precision is lost.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { toBig } from './units.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS snapshots (block INTEGER PRIMARY KEY, hash TEXT, ts INTEGER, enabled TEXT);
CREATE TABLE IF NOT EXISTS deposits (block INTEGER, netuid INTEGER, hotkey TEXT, coldkey TEXT, balance TEXT, PRIMARY KEY (block, netuid, hotkey));
CREATE TABLE IF NOT EXISTS spent (block INTEGER, netuid INTEGER, service TEXT, hotkey TEXT, amount TEXT, PRIMARY KEY (block, netuid, service, hotkey));
CREATE TABLE IF NOT EXISTS routes (block INTEGER, source INTEGER, target INTEGER, coldkey TEXT, PRIMARY KEY (block, source, target));
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, block INTEGER, kind TEXT, netuid INTEGER, coldkey TEXT, hotkey TEXT, service TEXT, amount TEXT, source_netuid INTEGER, tao TEXT);
CREATE INDEX IF NOT EXISTS events_block ON events (block);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`;

export function openLitmusStore(path = 'data/litmus.db') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // Let a report be read while history is still loading in another window.
  db.exec('PRAGMA busy_timeout = 5000');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec(SCHEMA);

  const getMeta = (key) => db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
  const setMeta = (key, value) => db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));

  function inTransaction(work) {
    db.exec('BEGIN');
    try {
      work();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    saveSnapshot(snap) {
      inTransaction(() => {
        db.prepare('INSERT OR REPLACE INTO snapshots (block, hash, ts, enabled) VALUES (?, ?, ?, ?)').run(snap.block, snap.hash, snap.ts, JSON.stringify(snap.enabled));
        db.prepare('DELETE FROM deposits WHERE block = ?').run(snap.block);
        db.prepare('DELETE FROM spent WHERE block = ?').run(snap.block);
        const addDeposit = db.prepare('INSERT INTO deposits (block, netuid, hotkey, coldkey, balance) VALUES (?, ?, ?, ?, ?)');
        for (const d of snap.deposits) addDeposit.run(snap.block, d.netuid, d.hotkey, d.coldkey, d.balance.toString());
        const addSpent = db.prepare('INSERT INTO spent (block, netuid, service, hotkey, amount) VALUES (?, ?, ?, ?, ?)');
        for (const s of snap.spent) addSpent.run(snap.block, s.netuid, s.service, s.hotkey, s.amount.toString());
        db.prepare('DELETE FROM routes WHERE block = ?').run(snap.block);
        const addRoute = db.prepare('INSERT OR REPLACE INTO routes (block, source, target, coldkey) VALUES (?, ?, ?, ?)');
        for (const r of snap.routes ?? []) addRoute.run(snap.block, r.source, r.target, r.coldkey);
      });
    },

    loadSnapshot(block) {
      const row = db.prepare('SELECT * FROM snapshots WHERE block = ?').get(block);
      if (!row) return null;
      return {
        block: row.block,
        hash: row.hash,
        ts: row.ts,
        enabled: JSON.parse(row.enabled),
        deposits: db.prepare('SELECT netuid, hotkey, coldkey, balance FROM deposits WHERE block = ?').all(row.block).map((d) => ({ ...d, balance: toBig(d.balance) })),
        spent: db.prepare('SELECT netuid, service, hotkey, amount FROM spent WHERE block = ?').all(row.block).map((s) => ({ ...s, amount: toBig(s.amount) })),
        routes: db.prepare('SELECT source, target, coldkey FROM routes WHERE block = ?').all(row.block).map((r) => ({ ...r })),
      };
    },

    snapshotBlocks: () => db.prepare('SELECT block FROM snapshots ORDER BY block').all().map((r) => r.block),

    latestSnapshot() {
      const blocks = this.snapshotBlocks();
      return blocks.length ? this.loadSnapshot(blocks.at(-1)) : null;
    },

    // Every saved reading, oldest first.
    allSnapshots() {
      return this.snapshotBlocks().map((block) => this.loadSnapshot(block));
    },

    snapshotCount: () => db.prepare('SELECT COUNT(*) AS n FROM snapshots').get().n,

    // Save one scanned range of history and remember how far the scan got, together.
    saveEvents({ from, to, rows }) {
      inTransaction(() => {
        db.prepare('DELETE FROM events WHERE block BETWEEN ? AND ?').run(from, to);
        const add = db.prepare('INSERT INTO events (block, kind, netuid, coldkey, hotkey, service, amount, source_netuid, tao) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
        for (const e of rows) add.run(e.block, e.kind, e.netuid, e.coldkey, e.hotkey, e.service, e.amount.toString(), e.source_netuid, e.tao.toString());
        const first = getMeta('events_from');
        if (first === null || from < Number(first)) setMeta('events_from', from);
        const last = getMeta('events_to');
        if (last === null || to > Number(last)) setMeta('events_to', to);
      });
    },

    events() {
      return db.prepare('SELECT block, kind, netuid, coldkey, hotkey, service, amount, source_netuid, tao FROM events ORDER BY block, id').all().map((e) => ({ ...e, amount: toBig(e.amount), tao: toBig(e.tao) }));
    },

    eventRange() {
      const from = getMeta('events_from');
      const to = getMeta('events_to');
      return from === null ? null : { from: Number(from), to: Number(to) };
    },

    close: () => db.close(),
  };
}
