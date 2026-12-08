// Мінімальна заміна Cloudflare D1 поверх вбудованого в Node SQLite (лише для локального запуску й тестів).
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');

export function openDb(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec(schema);
  // Лише для локальних баз, створених ранішою версією схеми.
  const postColumns = db.prepare('PRAGMA table_info(posts)').all().map((c) => c.name);
  if (!postColumns.includes('images')) db.exec("ALTER TABLE posts ADD COLUMN images TEXT NOT NULL DEFAULT '[]'");
  if (!postColumns.includes('source_label')) db.exec("ALTER TABLE posts ADD COLUMN source_label TEXT NOT NULL DEFAULT ''");
  const wrap = (sql, args = []) => ({
    bind: (...next) => wrap(sql, next),
    all: async () => ({ results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }),
    first: async () => {
      const row = db.prepare(sql).get(...args);
      return row ? { ...row } : null;
    },
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
  });
  const batch = async (stmts) => {
    db.exec('BEGIN');
    try {
      const out = [];
      for (const st of stmts) out.push(await st.run());
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  return { prepare: (sql) => wrap(sql), batch, raw: db };
}
