// Імпорт новин і оголошень з експорту чату Telegram Desktop (JSON) у базу застосунку.
//
// Як зробити експорт: Telegram Desktop → відкрити чат → ⋮ → «Експорт історії чату» →
// формат «JSON», фото й файли можна не вибирати → отримаєте теку з result.json.
//
//   node dev/import_chat.js шлях/до/result.json [--db dev/real.db] [--label "Назва"] [--since 2026-09-01]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from './d1.js';

// text у експорті: рядок або масив рядків і об'єктів {type, text, href}.
function flatten(text) {
  const links = [];
  if (!Array.isArray(text)) return { text: String(text ?? ''), links };
  const out = text.map((part) => {
    if (typeof part === 'string') return part;
    if (part.type === 'text_link' && part.href) links.push(part.href);
    if (part.type === 'link') links.push(part.text);
    return part.text ?? '';
  });
  return { text: out.join(''), links };
}

const clean = (s) => s.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

export function parseChat(json, { label, since } = {}) {
  const chat = label || json.name || 'чат';
  const posts = [];
  for (const m of json.messages || []) {
    if (m.type !== 'message') continue;
    const { text, links } = flatten(m.text);
    const body = clean(text);
    if (!body) continue; // лише фото чи файл без підпису
    const date = String(m.date || '').slice(0, 19);
    if (since && date.slice(0, 10) < since) continue;
    const lines = body.split('\n');
    const first = lines[0].trim();
    // Заголовок: перший рядок, якщо він короткий; інакше початок тексту.
    const title = first.length <= 90 ? first : `${first.slice(0, 87).trimEnd()}…`;
    const rest = first.length <= 90 ? clean(lines.slice(1).join('\n')) : body;
    const url = links.find((l) => /^https:\/\//i.test(l)) || '';
    const lower = body.toLocaleLowerCase('uk');
    const category = /оголошенн|увага|важливо|нагадуємо/.test(lower) ? 'announcement' : 'news';
    posts.push({
      external_id: `${chat}:${m.id}`,
      source: 'chat',
      category,
      title,
      body: rest || title,
      url,
      created_at: date,
    });
  }
  return posts;
}

export function importPosts(db, posts) {
  const insert = db.raw.prepare('INSERT OR IGNORE INTO posts (source, category, external_id, title, body, url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  let added = 0;
  db.raw.exec('BEGIN');
  try {
    for (const p of posts) added += Number(insert.run(p.source, p.category, p.external_id, p.title, p.body, p.url, p.created_at).changes);
    db.raw.exec('COMMIT');
  } catch (e) {
    db.raw.exec('ROLLBACK');
    throw e;
  }
  return { found: posts.length, added };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const take = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args.splice(i, 2)[1] : undefined;
  };
  const dbFile = take('--db') || fileURLToPath(new URL('./real.db', import.meta.url));
  const label = take('--label');
  const since = take('--since');
  if (!args[0]) {
    console.error('Вкажіть шлях до result.json');
    process.exit(1);
  }
  const posts = parseChat(JSON.parse(readFileSync(args[0], 'utf8')), { label, since });
  console.log(importPosts(openDb(dbFile), posts));
}
