// Вивантажує локальну базу в SQL для D1: node dev/export_sql.js [dev/real.db] > data/seed.sql
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const file = process.argv[2] || fileURLToPath(new URL('./real.db', import.meta.url));
const db = new DatabaseSync(file, { readOnly: true });
const lit = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
for (const t of ['schedule', 'changes', 'semester', 'holidays', 'posts', 'faq', 'consultations', 'links']) {
  for (const row of db.prepare(`SELECT * FROM ${t}`).all()) {
    const cols = Object.keys(row);
    console.log(`INSERT OR REPLACE INTO ${t} (${cols.join(', ')}) VALUES (${cols.map((c) => lit(row[c])).join(', ')});`);
  }
}
