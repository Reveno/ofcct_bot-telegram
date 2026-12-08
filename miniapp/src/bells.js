// Змінені дзвінки з повідомлень каналу розкладу: «Розклад дзвінків на суботи (5.12, 12.12, 19.12)» тощо.
// Дати беремо лише із заголовка (у тексті час на кшталт 10.20 легко сплутати з датою), час — з рядків «N пара 08:55-10:00».
import { addDays, localNow, weekday } from './schedule.js';

const MONTHS = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
const WEEKDAYS = { понеділок: 1, вівторок: 2, середу: 3, середа: 3, четвер: 4, пятницю: 5, пятниця: 5, суботу: 6, субота: 6 };
const pad = (n) => String(n).padStart(2, '0');
const hm = (h, m) => `${pad(h)}:${m}`;

// Рік для «5.12» беремо так, щоб дата була не раніше ніж за місяць до публікації.
function withYear(day, month, postDate) {
  const y = Number(postDate.slice(0, 4));
  for (const year of [y, y + 1]) {
    const iso = `${year}-${pad(month)}-${pad(day)}`;
    if (Number.isNaN(Date.parse(iso)) || addDays(iso, 0) !== iso) return null;
    if (iso >= addDays(postDate, -31)) return iso;
  }
  return null;
}

export function parseTimes(text) {
  const times = {};
  for (const m of text.matchAll(/^\s*([0-6])\s*(?:-?а\s*)?(?:пара|\.|\))?\s*[:\-–]?\s*(\d{1,2})[:.](\d{2})\s*[-–—]\s*(\d{1,2})[:.](\d{2})/gim)) {
    const [, n, h1, m1, h2, m2] = m;
    if (Number(h1) < 24 && Number(h2) < 24 && hm(h1, m1) < hm(h2, m2)) times[n] = [hm(h1, m1), hm(h2, m2)];
  }
  return times;
}

export function parseDates(title, postDate) {
  const t = title.toLowerCase().replace(/[ʼ’'`]/g, '');
  const dates = new Set();
  for (const m of t.matchAll(/(?<![\d:])(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?(?![\d:])/g)) {
    const iso = m[3] ? `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${pad(m[2])}-${pad(m[1])}` : withYear(Number(m[1]), Number(m[2]), postDate);
    if (iso && addDays(iso, 0) === iso) dates.add(iso);
  }
  const monthRe = new RegExp(`((?:\\d{1,2}\\s*(?:[-–,]|і|та)?\\s*)+)(${MONTHS.join('|')})`, 'g');
  for (const m of t.matchAll(monthRe)) {
    const month = MONTHS.indexOf(m[2]) + 1;
    const nums = m[1].match(/\d{1,2}/g).map(Number);
    const days = /[-–]/.test(m[1]) && nums.length === 2 ? Array.from({ length: Math.max(0, nums[1] - nums[0]) + 1 }, (_, i) => nums[0] + i) : nums;
    for (const d of days) { const iso = withYear(d, month, postDate); if (iso) dates.add(iso); }
  }
  if (!dates.size) {
    if (/на сьогодні/.test(t)) dates.add(postDate);
    if (/на завтра/.test(t)) dates.add(addDays(postDate, 1));
    const wd = /на (понеділок|вівторок|середу|четвер|пятницю|суботу)(?![а-яіїєґ])/.exec(t);
    if (wd) {
      let d = postDate;
      while (weekday(d) !== WEEKDAYS[wd[1]]) d = addDays(d, 1);
      dates.add(d);
    }
  }
  return [...dates].sort();
}

// Повертає { dates, times } або null, якщо це не повідомлення про дзвінки.
export function parseBellsPost(title, body, createdAt) {
  if (!/дзвінк/i.test(title)) return null;
  const postDate = localNow(new Date(createdAt)).date;
  return { dates: parseDates(title, postDate), times: parseTimes(`${title}\n${body}`) };
}

// Перебудовує дзвінки з каналу (записи адміністратора не чіпає).
export async function rebuildChannelBells(env) {
  const posts = (await env.DB.prepare("SELECT external_id, title, body, created_at FROM posts WHERE category = 'schedule' AND title LIKE '%дзвінк%'").all()).results;
  const stmts = [env.DB.prepare("DELETE FROM bell_overrides WHERE source <> 'admin'")];
  for (const p of posts) {
    const parsed = parseBellsPost(p.title, p.body, p.created_at);
    if (!parsed) continue;
    for (const date of parsed.dates) {
      for (const [n, [start, end]] of Object.entries(parsed.times)) {
        stmts.push(env.DB.prepare('INSERT OR REPLACE INTO bell_overrides (date, number, start, end, source, title) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(date, Number(n), start, end, p.external_id || 'post', p.title));
      }
    }
  }
  // Ручні записи адміністратора важливіші за канал.
  stmts.push(env.DB.prepare("DELETE FROM bell_overrides WHERE source <> 'admin' AND date IN (SELECT date FROM bell_overrides WHERE source = 'admin')"));
  await env.DB.batch(stmts);
}

export async function bellsBetween(env, from, to) {
  const rows = (await env.DB.prepare('SELECT date, number, start, end, title FROM bell_overrides WHERE number >= 0 AND date BETWEEN ? AND ?').bind(from, to).all()).results;
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.date)) map.set(r.date, { title: r.title, times: {} });
    map.get(r.date).times[r.number] = [r.start, r.end];
  }
  return map;
}

// Підставляє змінений час у пари дня; пари, для яких час не оголошено, лишаються за звичайним розкладом.
export function applyBells(lessons, day) {
  if (!day) return lessons;
  return lessons.map((l) => (day.times[l.number] ? { ...l, start: day.times[l.number][0], end: day.times[l.number][1], bells_changed: true } : l));
}

export function isShort(day) {
  const spans = Object.values(day?.times || {}).map(([a, b]) => (Date.parse(`1970-01-01T${b}Z`) - Date.parse(`1970-01-01T${a}Z`)) / 60000);
  return spans.length > 0 && spans.every((m) => m <= 70);
}
