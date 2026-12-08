// Записує розібраний розклад (src/timetable.js) у базу.
// Замінюються лише ті дні, що є у файлах: окремий файл на суботу не стирає будні.
import { addDays, mondayOf, weekday } from './schedule.js';

const CHUNK = 60_000; // символів JSON на один запит до D1

export async function ingestSchedule(env, { groups = {}, last_id = 0, files = [] }) {
  const rows = [];
  const days = [];
  for (const [group, g] of Object.entries(groups)) {
    for (const [date, lessons] of Object.entries(g.days || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const monday = mondayOf(date);
      days.push([group, monday, weekday(date)]);
      for (const l of lessons) {
        if (!Number.isInteger(l.number) || l.number < 0 || l.number > 5 || !l.subject) continue;
        rows.push([group, monday, addDays(monday, 6), weekday(date), l.number,
          String(l.note ? `${l.subject} (${l.note})` : l.subject).slice(0, 200), String(l.teacher || '').slice(0, 200), String(l.room || '').slice(0, 40)]);
      }
    }
  }
  const stmts = [];
  // JSON одним параметром: так весь тиждень вкладається в кілька запитів замість сотень.
  for (const part of chunks(days)) {
    stmts.push(env.DB.prepare(`DELETE FROM schedule WHERE EXISTS (SELECT 1 FROM json_each(?) j
      WHERE j.value ->> 0 = schedule.group_name AND j.value ->> 1 = schedule.valid_from AND j.value ->> 2 = schedule.day_of_week)`).bind(part));
  }
  for (const part of chunks(rows)) {
    stmts.push(env.DB.prepare(`INSERT INTO schedule (group_name, valid_from, valid_to, day_of_week, lesson_number, subject, teacher, room)
      SELECT j.value ->> 0, j.value ->> 1, j.value ->> 2, j.value ->> 3, j.value ->> 4, j.value ->> 5, j.value ->> 6, j.value ->> 7 FROM json_each(?) j`).bind(part));
  }
  if (last_id) stmts.push(env.DB.prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('channel_last_id', ?)").bind(String(last_id)));
  if (files.length) {
    stmts.push(env.DB.prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('last_files', ?)").bind(JSON.stringify({ files: files.slice(0, 20), at: new Date().toISOString(), rows: rows.length })));
  }
  if (stmts.length) await env.DB.batch(stmts);
  if (rows.length) await refreshSemester(env);
  return { rows: rows.length, days: days.length };
}

function* chunks(items) {
  let part = [];
  let size = 2;
  for (const it of items) {
    const s = JSON.stringify(it).length + 1;
    if (part.length && size + s > CHUNK) { yield JSON.stringify(part); part = []; size = 2; }
    part.push(it);
    size += s;
  }
  if (part.length) yield JSON.stringify(part);
}

// Межі семестру — за завантаженими тижнями. Лічильник пар вмикаємо, лише якщо тижні йдуть без пропусків від початку вересня (або лютого).
async function refreshSemester(env) {
  const weeks = (await env.DB.prepare('SELECT DISTINCT valid_from AS w FROM schedule ORDER BY w').all()).results.map((r) => r.w);
  if (!weeks.length) return;
  // Беремо лише поточний семестр: тижні після найбільшої перерви (канікул) у 3+ тижні.
  let start = 0;
  for (let i = 1; i < weeks.length; i++) if (Date.parse(weeks[i]) - Date.parse(weeks[i - 1]) > 21 * 86400000) start = i;
  const sem = weeks.slice(start);
  const contiguous = sem.every((w, i) => i === 0 || addDays(sem[i - 1], 7) === w);
  const first = sem[0];
  const beginsOnTime = /-(09-0[1-8]|08-(2[5-9]|3[01])|02-0\d|01-(2\d|3[01]))$/.test(first);
  await env.DB.prepare('INSERT OR REPLACE INTO semester (id, start_date, end_date, counter_ok) VALUES (1, ?, ?, ?)')
    .bind(first, addDays(sem.at(-1), 6), contiguous && beginsOnTime ? 1 : 0).run();
}
