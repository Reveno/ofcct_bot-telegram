// Скачує файли розкладу, які прийняв бот: BOT_TOKEN=... node dev/fetch_files.js [--db dev/real.db]
// Файли потрапляють у data/inbox/ (папка в .gitignore), далі їх обробляє tools/split_schedule.py.
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './d1.js';

const args = process.argv.slice(2);
const i = args.indexOf('--db');
const dbFile = i >= 0 ? args[i + 1] : fileURLToPath(new URL('./real.db', import.meta.url));
const token = process.env.BOT_TOKEN;
if (!token) { console.error('Задайте BOT_TOKEN у середовищі.'); process.exit(1); }
const dir = fileURLToPath(new URL('../data/inbox/', import.meta.url));
mkdirSync(dir, { recursive: true });
const DB = openDb(dbFile);
const rows = (await DB.prepare('SELECT id, file_id, name FROM files WHERE downloaded_at IS NULL').all()).results;
for (const r of rows) {
  const info = await (await fetch(`https://api.telegram.org/bot${token}/getFile`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file_id: r.file_id }),
  })).json();
  if (!info.ok) { console.error(`${r.name}: ${info.description}`); continue; }
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${info.result.file_path}`);
  if (!res.ok) { console.error(`${r.name}: HTTP ${res.status}`); continue; }
  writeFileSync(dir + basename(r.name), Buffer.from(await res.arrayBuffer()));
  await DB.prepare('UPDATE files SET downloaded_at = ? WHERE id = ?').bind(new Date().toISOString(), r.id).run();
  console.log('збережено', r.name);
}
console.log(`оброблено: ${rows.length}`);
