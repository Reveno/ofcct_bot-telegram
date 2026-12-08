// Живі повідомлення бота: закріплене «наступна пара» та попередження про змінені дзвінки.
import { isShort } from './bells.js';
import { tg } from './bot.js';
import { addDays } from './schedule.js';

const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const room = (l) => (l.room ? `, ауд. ${l.room}` : '');
const DAY_NAMES = ['', 'понеділок', 'вівторок', 'середа', 'четвер', 'пʼятниця', 'субота', 'неділя'];

// Текст без зворотного відліку: він лишається правильним між оновленнями раз на 10 хвилин.
export function pinText(group, now, today, nextDay) {
  const t = toMin(now.time);
  const active = (today?.lessons || []).filter((l) => l.status !== 'cancel');
  const current = active.find((l) => toMin(l.start) <= t && t < toMin(l.end));
  const next = active.find((l) => toMin(l.start) > t);
  const lines = [`📌 ${group}`];
  if (current) lines.push(`Зараз ${current.number}-а пара до ${current.end}: ${current.subject}${room(current)}`);
  if (next) lines.push(`${current ? 'Далі' : 'Наступна'} ${next.number}-а пара о ${next.start}: ${next.subject}${room(next)}`);
  if (!current && !next) {
    lines.push(active.length ? 'На сьогодні пари закінчились.' : 'Сьогодні пар немає.');
    const first = nextDay?.lessons.find((l) => l.status !== 'cancel');
    if (first) lines.push(`${DAY_NAMES[nextDay.weekday][0].toUpperCase()}${DAY_NAMES[nextDay.weekday].slice(1)}: перша ${first.number}-а пара о ${first.start}, ${first.subject}${room(first)}`);
  }
  if (today?.bells?.short && (current || next)) lines.push('Сьогодні скорочені пари по годині.');
  return lines.join('\n');
}

async function nextStudyDay(weekFn, group, date) {
  for (let i = 1; i <= 8; i++) {
    const d = addDays(date, i);
    const day = (await weekFn(group, d)).find((x) => x.date === d);
    if (day?.lessons.some((l) => l.status !== 'cancel')) return day;
  }
  return null;
}

// Оновлює закріплені повідомлення. Редагує лише ті, де текст змінився.
export async function updatePins(env, weekFn, now, { fetchImpl = fetch, limit = 15 } = {}) {
  if (!env.BOT_TOKEN) return 0;
  const rows = (await env.DB.prepare('SELECT p.user_id, p.message_id, p.text, u.preferred_group AS g FROM pins p JOIN users u ON u.user_id = p.user_id WHERE u.preferred_group IS NOT NULL').all()).results;
  const cache = new Map();
  let edited = 0;
  for (const r of rows) {
    if (!cache.has(r.g)) {
      const today = (await weekFn(r.g, now.date)).find((x) => x.date === now.date);
      const left = (today?.lessons || []).some((l) => l.status !== 'cancel' && toMin(l.end) > toMin(now.time));
      cache.set(r.g, pinText(r.g, now, today, left ? null : await nextStudyDay(weekFn, r.g, now.date)));
    }
    const text = cache.get(r.g);
    if (text === r.text) continue;
    if (limit-- <= 0) break; // решту оновимо наступної хвилини (ліміт запитів Cloudflare)
    const { status, data } = await tg(env, 'editMessageText', { chat_id: r.user_id, message_id: r.message_id, text }, fetchImpl);
    if (status === 200 || /not modified/.test(data.description || '')) {
      await env.DB.prepare('UPDATE pins SET text = ? WHERE user_id = ?').bind(text, r.user_id).run();
      edited++;
    } else if (status === 400 || status === 403) {
      // Повідомлення видалили або бота заблокували — більше не оновлюємо.
      await env.DB.prepare('DELETE FROM pins WHERE user_id = ?').bind(r.user_id).run();
    }
  }
  return edited;
}

export async function enablePin(env, weekFn, userId, group, now, { fetchImpl = fetch } = {}) {
  const today = (await weekFn(group, now.date)).find((x) => x.date === now.date);
  const text = pinText(group, now, today, await nextStudyDay(weekFn, group, now.date));
  const sent = await tg(env, 'sendMessage', { chat_id: userId, text, disable_notification: true }, fetchImpl);
  if (sent.status === 403 || sent.status === 400) throw new Error('Не вдалося написати вам у бот. Відкрийте чат з ботом і натисніть «Старт».');
  if (sent.status !== 200 || !sent.data.result) throw new Error('Telegram зараз не відповідає. Спробуйте ще раз за хвилину.');
  const id = sent.data.result.message_id;
  await tg(env, 'pinChatMessage', { chat_id: userId, message_id: id, disable_notification: true }, fetchImpl);
  await env.DB.prepare('INSERT OR REPLACE INTO pins (user_id, message_id, text) VALUES (?, ?, ?)').bind(userId, id, text).run();
}

export async function disablePin(env, userId, { fetchImpl = fetch } = {}) {
  const row = await env.DB.prepare('SELECT message_id FROM pins WHERE user_id = ?').bind(userId).first();
  if (!row) return;
  await env.DB.prepare('DELETE FROM pins WHERE user_id = ?').bind(userId).run();
  await tg(env, 'unpinChatMessage', { chat_id: userId, message_id: row.message_id }, fetchImpl).catch(() => {});
  await tg(env, 'deleteMessage', { chat_id: userId, message_id: row.message_id }, fetchImpl).catch(() => {});
}

const timesText = (b) => Object.entries(b.times).sort(([a], [z]) => a - z).map(([n, [s, e]]) => `${n} пара ${s}–${e}`).join('\n');

// Попередження про змінені дзвінки: про сьогодні — одразу, як з’явилось оголошення; про завтра — від 18:00.
export async function queueBellsNotices(env, weekFn, now, bellsMap) {
  const tomorrow = addDays(now.date, 1);
  const targets = [];
  if (bellsMap.get(now.date)) targets.push(now.date);
  if (bellsMap.get(tomorrow) && Number(now.time.slice(0, 2)) >= 18) targets.push(tomorrow);
  let queued = 0;
  for (const date of targets) {
    const b = bellsMap.get(date);
    const users = (await env.DB.prepare('SELECT user_id, preferred_group AS g FROM users WHERE preferred_group IS NOT NULL AND (news_on = 1 OR reminder_on = 1)').all()).results;
    const hasLessons = new Map();
    for (const u of users) {
      if (!hasLessons.has(u.g)) {
        const day = (await weekFn(u.g, date)).find((x) => x.date === date);
        const left = (day?.lessons || []).filter((l) => l.status !== 'cancel' && (date !== now.date || toMin(l.end) > toMin(now.time)));
        hasLessons.set(u.g, left.length > 0);
      }
      if (!hasLessons.get(u.g)) continue;
      const when = date === now.date ? 'Сьогодні' : 'Завтра';
      const text = `${when} ${isShort(b) ? 'скорочені пари по годині' : 'змінений розклад дзвінків'}:\n${timesText(b)}`;
      const res = await env.DB.prepare('INSERT OR IGNORE INTO outbox (user_id, text, dedupe_key, created_at) VALUES (?, ?, ?, ?)')
        .bind(u.user_id, text, `bells:${u.user_id}:${date}`, new Date().toISOString()).run();
      queued += res.meta.changes;
    }
  }
  return queued;
}
