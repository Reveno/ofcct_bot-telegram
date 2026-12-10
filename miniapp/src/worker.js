import { getWeather } from './weather.js';
import { verifyInitData } from './auth.js';
import { applyBells, bellsBetween, isShort, parseDates, parseTimes, rebuildChannelBells } from './bells.js';
import { adminIds, handleAdminUpdate, notifyFeedback, pingNewScheduleFiles } from './adminbot.js';
import { flushOutbox, handleUpdate } from './bot.js';
import { disablePin, enablePin, queueBellsNotices, updatePins } from './live.js';
import { syncChannels } from './channels.js';
import { addDays, dayPlan, localNow, mondayOf, numberedPlans, toIcs, weekday } from './schedule.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

const all = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results;
const first = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).first();
const run = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).run();

async function authenticate(request, env) {
  // DEV_USER задає лише локальний сервер (dev/server.js). У Cloudflare цієї змінної немає.
  if (env.DEV_USER) {
    const admin = request.headers.get('x-app') === 'admin';
    return { id: admin ? 2 : 1, first_name: admin ? 'Адміністратор' : 'Студент', admin, dev: true };
  }
  // Адмін-панель відкривається лише з бота адміністрації: її initData підписано ADMIN_BOT_TOKEN.
  const asAdmin = request.headers.get('x-app') === 'admin';
  const user = await verifyInitData(request.headers.get('x-init-data'), asAdmin ? env.ADMIN_BOT_TOKEN : env.BOT_TOKEN);
  if (!user) throw new HttpError(401, 'Відкрийте застосунок через Telegram.');
  if (asAdmin && !adminIds(env).includes(user.id)) throw new HttpError(403, 'Лише для адміністрації.');
  return { ...user, admin: asAdmin };
}

function str(body, key, max, required = true) {
  const v = typeof body[key] === 'string' ? body[key].trim() : '';
  if (required && !v) throw new HttpError(400, `Заповніть поле «${key}».`);
  if (v.length > max) throw new HttpError(400, `Поле «${key}» задовге.`);
  return v;
}

function isoDate(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '') || Number.isNaN(Date.parse(v)) || addDays(v, 0) !== v) {
    throw new HttpError(400, 'Невірна дата.');
  }
  return v;
}

const nowOf = (env) => localNow(env.DEV_NOW ? new Date(env.DEV_NOW) : new Date());

// Список груп змінюється лише з новим розкладом, тож тримаємо його в пам'яті 5 хвилин (економія лімітів D1).
let groupsCache = { at: 0, list: null, db: null };
const groupsList = async (env) => {
  if (groupsCache.list && groupsCache.db === env.DB && Date.now() - groupsCache.at < 5 * 60 * 1000) return groupsCache.list;
  const list = (await all(env, 'SELECT DISTINCT group_name AS g FROM schedule ORDER BY g')).map((r) => r.g);
  groupsCache = { at: Date.now(), list, db: env.DB };
  return list;
};

// Курс за роком вступу в назві групи («25 ОКС 1» у грудні 2026 = 2 курс).
function courseOf(group, today) {
  const m = /^(\d{2})(?!\d)/.exec(group);
  if (!m) return 0;
  const year = Number(today.slice(0, 4));
  const academic = Number(today.slice(5, 7)) >= 9 ? year : year - 1;
  const course = academic - 2000 - Number(m[1]) + 1;
  return course >= 1 && course <= 6 ? course : 0;
}

async function loadGroup(env, group) {
  const [base, changes, holidayRows, semester] = await Promise.all([
    all(env, 'SELECT * FROM schedule WHERE group_name = ?', group),
    all(env, 'SELECT * FROM changes WHERE group_name = ?', group),
    all(env, 'SELECT date, title FROM holidays'),
    first(env, 'SELECT start_date, end_date, counter_ok FROM semester WHERE id = 1'),
  ]);
  if (!base.length) throw new HttpError(404, 'Групу не знайдено.');
  return { base, changes, holidays: new Map(holidayRows.map((h) => [h.date, h.title])), semester };
}

const withoutOrdinals = (lessons) => lessons.map(({ ordinal, ...rest }) => rest);

async function week(env, group, date) {
  const data = await loadGroup(env, group);
  const monday = mondayOf(date);
  const { plans } = numberedPlans(data.base, data.changes, data.holidays, data.semester, addDays(monday, 6));
  const bells = await bellsBetween(env, monday, addDays(monday, 6));
  return Array.from({ length: 6 }, (_, i) => {
    const d = addDays(monday, i);
    // Поза семестром показуємо порожній день, а не повторюваний шаблон.
    const lessons = applyBells(plans.get(d) || [], bells.get(d));
    const b = bells.get(d);
    return {
      date: d, weekday: weekday(d), holiday: data.holidays.get(d) || null,
      bells: b ? { title: b.title, short: isShort(b) } : null,
      lessons: data.semester.counter_ok ? lessons : withoutOrdinals(lessons),
    };
  });
}

// Пошук по преподавачу чи аудиторії серед усіх груп на дату.
async function search(env, query, date) {
  const q = query.toLocaleLowerCase('uk');
  const out = [];
  const semester = await first(env, 'SELECT start_date, end_date FROM semester WHERE id = 1');
  if (date < semester.start_date || date > semester.end_date) return out;
  const holidays = new Set((await all(env, 'SELECT date FROM holidays')).map((h) => h.date));
  const base = await all(env, 'SELECT * FROM schedule');
  const changes = await all(env, 'SELECT * FROM changes WHERE date = ?', date);
  const bells = (await bellsBetween(env, date, date)).get(date);
  for (const group of await groupsList(env)) {
    const lessons = applyBells(dayPlan(
      base.filter((r) => r.group_name === group),
      changes.filter((r) => r.group_name === group),
      holidays, date,
    ), bells);
    for (const l of lessons) {
      if (l.status === 'cancel') continue;
      if (l.teacher.toLocaleLowerCase('uk').includes(q) || l.room.toLocaleLowerCase('uk') === q) {
        out.push({ ...l, group });
      }
    }
  }
  return out.sort((a, b) => a.number - b.number);
}

const queue = (env, userId, text, key = null) =>
  run(env, 'INSERT OR IGNORE INTO outbox (user_id, text, dedupe_key, created_at) VALUES (?, ?, ?, ?)',
    userId, text, key, new Date().toISOString());

// Нагадування про завтрашні пари. У Cloudflare викликається за розкладом (cron).
export async function queueReminders(env, today = nowOf(env).date) {
  const tomorrow = addDays(today, 1);
  const users = await all(env, 'SELECT user_id, preferred_group FROM users WHERE reminder_on = 1 AND preferred_group IS NOT NULL');
  const known = new Set(await groupsList(env));
  let queued = 0;
  for (const u of users) {
    if (!known.has(u.preferred_group)) continue;
    const day = (await week(env, u.preferred_group, tomorrow)).find((d) => d.date === tomorrow);
    if (!day?.lessons.length) continue;
    const lines = day.lessons.map((l) =>
      l.status === 'cancel'
        ? `${l.number}. ${l.subject}: скасовано`
        : `${l.number}. ${l.start} ${l.subject}, ауд. ${l.room}${l.status === 'normal' ? '' : ' (зміна)'}`);
    const head = day.bells ? `Завтра ${day.bells.short ? 'скорочені пари по годині' : 'змінений розклад дзвінків'}` : `Завтра, ${tomorrow}`;
    const res = await queue(env, u.user_id, `${head}:\n${lines.join('\n')}`, `reminder:${u.user_id}:${tomorrow}`);
    queued += res.meta.changes;
  }
  return queued;
}

// Розділи, якими керує адміністрація: таблиця, поля [макс. довжина, обов'язкове], порядок.
// Скорочені пари по годині, як їх зазвичай оголошує коледж.
const SHORT_BELLS = { 1: ['08:55', '10:00'], 2: ['10:10', '11:10'], 3: ['11:30', '12:30'], 4: ['12:40', '13:40'], 5: ['13:50', '14:50'] };
const PAGE_KEYS = ['requisites', 'bells_regular', 'bells_short', 'edu_process'];
const CONTENT = {
  faq: { table: 'faq', order: 'id', fields: { question: [300, true], answer: [3000, true] } },
  courses: { table: 'courses', order: 'sort, id', fields: { title: [200, true], description: [3000, false] } },
  admission: { table: 'admission_faq', order: 'sort, id', fields: { question: [300, true], answer: [3000, true], date_text: [100, false] } },
  consultations: { table: 'consultations', order: 'day_of_week, time', fields: { day_of_week: [1, true], time: [20, true], teacher: [100, true], subject: [150, true], room: [30, true] } },
  retakes: { table: 'retakes', order: 'date, time', fields: { subject: [150, true], teacher: [100, true], date: [20, true], time: [20, true], room: [30, true], notes: [300, false] } },
  links: { table: 'links', order: 'id', fields: { title: [100, true], url: [500, true] } },
  pages: { table: 'pages', key: 'page_key', order: 'page_key', fields: { page_key: [30, true], text: [4000, true] } },
};

const WD = ['', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд'];
const shortDay = (d) => `${WD[weekday(d)]} ${d.slice(8)}.${d.slice(5, 7)}`;

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, '');
  const method = request.method;
  const user = await authenticate(request, env);
  const param = (k) => url.searchParams.get(k) || '';
  let body = {};
  if (method === 'POST') {
    body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') throw new HttpError(400, 'Невірний запит.');
  }
  if (path.startsWith('/admin/') && !user.admin) throw new HttpError(403, 'Лише для адміністрації.');

  await run(env, 'INSERT INTO users (user_id, first_name) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET first_name = excluded.first_name',
    user.id, user.first_name || '');

  switch (`${method} ${path}`) {
    case 'GET /me': {
      const me = await first(env, 'SELECT preferred_group, news_on, reminder_on FROM users WHERE user_id = ?', user.id);
      const now = nowOf(env);
      const groups = (await groupsList(env)).map((name) => ({ name, course: courseOf(name, now.date) }));
      // Свіже оголошення про дзвінки з каналу розкладу (за останні 2 доби) показуємо на головному екрані.
      const since = new Date(Date.parse(`${now.date}T00:00:00Z`) - 2 * 86400000).toISOString();
      const bells = await first(env, "SELECT title, body, created_at FROM posts WHERE category = 'schedule' AND title LIKE 'Розклад дзвінків%' AND created_at >= ? AND created_at <= ? ORDER BY created_at DESC LIMIT 1", since, `${now.date}T23:59:59Z`);
      const soon = await bellsBetween(env, now.date, addDays(now.date, 14));
      const upcoming_bells = [...soon].sort(([a], [b]) => a.localeCompare(b)).map(([date, d]) => ({ date, title: d.title, short: isShort(d), times: d.times }));
      const pin_on = Boolean(await first(env, 'SELECT 1 AS x FROM pins WHERE user_id = ?', user.id));
      return json({ ...me, pin_on, name: user.first_name, admin: user.admin, dev: !!user.dev, now, groups, bells_notice: bells, upcoming_bells });
    }
    case 'POST /me': {
      const group = str(body, 'preferred_group', 40, false) || null;
      if (group && !(await groupsList(env)).includes(group)) throw new HttpError(404, 'Групу не знайдено.');
      await run(env, 'UPDATE users SET preferred_group = ?, news_on = ?, reminder_on = ? WHERE user_id = ?',
        group, body.news_on ? 1 : 0, body.reminder_on ? 1 : 0, user.id);
      return json({ ok: true });
    }
    case 'POST /me/pin': {
      if (body.on) {
        const me = await first(env, 'SELECT preferred_group FROM users WHERE user_id = ?', user.id);
        if (!me?.preferred_group) throw new HttpError(400, 'Спочатку оберіть групу.');
        if (user.dev) throw new HttpError(400, 'У локальному перегляді бот нікому не пише: це тестовий користувач, а не ваш акаунт.');
        try {
          await enablePin(env, (g, d) => week(env, g, d), user.id, me.preferred_group, nowOf(env), { fetchImpl: env.FETCH || fetch });
        } catch (e) {
          throw new HttpError(400, e.message);
        }
      } else {
        await disablePin(env, user.id, { fetchImpl: env.FETCH || fetch });
      }
      return json({ ok: true });
    }
    case 'GET /weather':
      return json({ weather: await getWeather(env, { fetchImpl: env.FETCH || fetch }) });
    case 'GET /week':
      return json({ days: await week(env, param('group'), isoDate(param('date'))) });
    case 'GET /search':
      if (param('q').trim().length < 2) throw new HttpError(400, 'Введіть щонайменше 2 символи.');
      return json({ results: await search(env, param('q').trim(), isoDate(param('date'))) });
    case 'GET /calendar': {
      const days = [];
      const from = isoDate(param('date'));
      for (let i = 0; i < 4; i++) days.push(...(await week(env, param('group'), addDays(from, i * 7))));
      return new Response(toIcs(param('group'), days), {
        headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'attachment; filename="schedule.ics"' },
      });
    }
    case 'GET /info':
      return json({
        posts: (await all(env, 'SELECT id, source, source_label, category, title, body, url, images, created_at FROM posts ORDER BY created_at DESC, id DESC LIMIT 50'))
          .map((p) => ({ ...p, images: JSON.parse(p.images || '[]') })),
        faq: await all(env, 'SELECT question, answer FROM faq ORDER BY id'),
        consultations: await all(env, 'SELECT * FROM consultations ORDER BY day_of_week, time'),
        links: await all(env, 'SELECT title, url FROM links ORDER BY id'),
        retakes: await all(env, 'SELECT teacher, subject, date, time, room, notes FROM retakes ORDER BY date, time'),
        courses: await all(env, 'SELECT title, description FROM courses ORDER BY sort, id'),
        admission: await all(env, 'SELECT question, answer, date_text FROM admission_faq ORDER BY sort, id'),
        pages: await all(env, "SELECT page_key, text FROM pages WHERE text <> '' ORDER BY page_key"),
        shelters: (await all(env, 'SELECT name, address, lat, lng, notes, route, distance, main FROM shelters ORDER BY main DESC, sort, id'))
          .map((s) => ({ ...s, route: JSON.parse(s.route || '[]') })),
      });
    case 'GET /feedback':
      return json({ items: await all(env, 'SELECT id, text, status, answer, created_at FROM feedback WHERE user_id = ? ORDER BY id DESC LIMIT 20', user.id) });
    case 'POST /feedback': {
      const text = str(body, 'text', 2000);
      const last = await first(env, 'SELECT created_at FROM feedback WHERE user_id = ? ORDER BY id DESC LIMIT 1', user.id);
      if (last && Date.now() - Date.parse(last.created_at) < 60_000) throw new HttpError(429, 'Зачекайте хвилину перед наступним зверненням.');
      const res = await run(env, 'INSERT INTO feedback (user_id, text, created_at) VALUES (?, ?, ?)', user.id, text, new Date().toISOString());
      ctx?.waitUntil(notifyFeedback(env, res.meta.last_row_id, user.first_name, text, env.FETCH || fetch));
      return json({ ok: true });
    }
    case 'GET /admin/overview': {
      const items = await all(env, 'SELECT f.id, f.text, f.status, f.answer, f.created_at, u.first_name FROM feedback f LEFT JOIN users u ON u.user_id = f.user_id ORDER BY f.id DESC LIMIT 50');
      await run(env, "UPDATE feedback SET status = 'read' WHERE status = 'sent' AND id IN (SELECT id FROM feedback ORDER BY id DESC LIMIT 50)");
      return json({
        feedback: items,
        channels: await all(env, 'SELECT channel, last_run, added, error FROM sync_state ORDER BY channel'),
        stats: await first(env, 'SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM users WHERE news_on = 1) AS news, (SELECT COUNT(*) FROM users WHERE reminder_on = 1) AS reminders, (SELECT COUNT(*) FROM outbox WHERE sent_at IS NULL) AS pending'),
        changes: await all(env, 'SELECT * FROM changes WHERE date >= ? ORDER BY date, group_name, lesson_number', nowOf(env).date),
      });
    }
    case 'GET /admin/report': {
      const group = param('group');
      const data = await loadGroup(env, group);
      const today = nowOf(env).date;
      const done = numberedPlans(data.base, data.changes, data.holidays, data.semester, today).counts;
      const planned = numberedPlans(data.base, data.changes, data.holidays, data.semester, data.semester.end_date).counts;
      const subjects = [...new Set([...done.keys(), ...planned.keys()])].sort((a, b) => a.localeCompare(b, 'uk'));
      if (!data.semester.counter_ok) return json({ semester: data.semester, today, counter_ok: false, rows: [] });
      return json({ semester: data.semester, today, counter_ok: true, rows: subjects.map((s) => ({ subject: s, done: done.get(s) || 0, planned: planned.get(s) || 0 })) });
    }
    case 'POST /admin/change': {
      const group = str(body, 'group', 40);
      if (!(await groupsList(env)).includes(group)) throw new HttpError(404, 'Групу не знайдено.');
      const date = isoDate(body.date);
      const number = Number(body.lesson_number);
      if (!Number.isInteger(number) || number < 0 || number > 5) throw new HttpError(400, 'Номер пари: від 0 до 5.');
      const type = body.type;
      if (!['cancel', 'replace', 'add'].includes(type)) throw new HttpError(400, 'Невідомий тип зміни.');
      const need = type !== 'cancel';
      const subject = str(body, 'subject', 120, need);
      const teacher = str(body, 'teacher', 120, false);
      const room = str(body, 'room', 20, false);
      const note = str(body, 'note', 300, false);
      await run(env, 'INSERT OR REPLACE INTO changes (group_name, date, lesson_number, type, subject, teacher, room, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        group, date, number, type, need ? subject : '', teacher, room, note);
      // Студентам групи — одразу, якщо зміна не в минулому.
      if (date >= nowOf(env).date) {
        const day = (await week(env, group, date)).find((d) => d.date === date);
        const l = day?.lessons.find((x) => x.number === number);
        const when = `${shortDay(date)}, ${number}-а пара${l?.start ? ` (${l.start}–${l.end})` : ''}`;
        const what = { cancel: 'скасовано', replace: `заміна: ${subject}`, add: `додаткова пара: ${subject}` }[type];
        const text = [`Зміна в розкладі ${group}`, `${when}: ${what}`, [teacher, room && `ауд. ${room}`].filter(Boolean).join(', '), note].filter(Boolean).join('\n');
        for (const u of await all(env, 'SELECT user_id FROM users WHERE preferred_group = ?', group)) {
          await queue(env, u.user_id, text, `change:${group}:${date}:${number}:${type}:${subject}:${u.user_id}`);
        }
        ctx?.waitUntil(flushOutbox(env));
      }
      return json({ ok: true });
    }
    case 'POST /admin/change/delete': {
      const c = await first(env, 'SELECT * FROM changes WHERE id = ?', Number(body.id) || 0);
      await run(env, 'DELETE FROM changes WHERE id = ?', Number(body.id) || 0);
      if (c && c.date >= nowOf(env).date) {
        for (const u of await all(env, 'SELECT user_id FROM users WHERE preferred_group = ?', c.group_name)) {
          await queue(env, u.user_id, `Зміну скасовано: ${c.group_name}, ${shortDay(c.date)}, ${c.lesson_number}-а пара знову за звичайним розкладом.`);
        }
        ctx?.waitUntil(flushOutbox(env));
      }
      return json({ ok: true });
    }
    case 'GET /admin/bells':
      return json({
        days: await all(env, "SELECT date, MIN(title) AS title, MIN(source) AS source, group_concat(number || ' ' || start || '-' || end, char(10)) AS times FROM (SELECT * FROM bell_overrides ORDER BY number) WHERE date >= ? GROUP BY date ORDER BY date", nowOf(env).date),
        // Повідомлення про дзвінки, у яких не вдалося знайти дат: їх треба внести вручну.
        unparsed: (await all(env, "SELECT external_id, title, created_at FROM posts WHERE category = 'schedule' AND title LIKE '%дзвінк%' AND created_at >= ? AND external_id NOT IN (SELECT source FROM bell_overrides) ORDER BY created_at DESC",
          new Date(Date.now() - 14 * 86400000).toISOString())),
      });
    case 'POST /admin/bells': {
      const today = nowOf(env).date;
      const dates = parseDates(`на ${str(body, 'dates', 300)}`, today).filter((d) => d >= today);
      if (!dates.length) throw new HttpError(400, 'Не вдалося розпізнати дати. Напишіть, наприклад: 12.12, 19.12 або 3-4 грудня.');
      const times = body.preset === 'short' ? SHORT_BELLS : body.preset === 'regular' ? null : parseTimes(str(body, 'times', 1000));
      if (times && !Object.keys(times).length) throw new HttpError(400, 'Не вдалося розпізнати час. Кожна пара з нового рядка: 1 пара 08:55-10:00');
      const stmts = [];
      for (const d of dates) {
        stmts.push(env.DB.prepare('DELETE FROM bell_overrides WHERE date = ?').bind(d));
        // Позначка «звичайні дзвінки», щоб канал не перекрив рішення адміністратора.
        if (!times) { stmts.push(env.DB.prepare("INSERT INTO bell_overrides (date, number, start, end, source, title) VALUES (?, -1, '', '', 'admin', 'Звичайні дзвінки')").bind(d)); continue; }
        for (const [n, [a, b]] of Object.entries(times)) {
          stmts.push(env.DB.prepare("INSERT INTO bell_overrides (date, number, start, end, source, title) VALUES (?, ?, ?, ?, 'admin', ?)")
            .bind(d, Number(n), a, b, isShort({ times }) ? 'Скорочені пари' : 'Змінений розклад дзвінків'));
        }
      }
      await env.DB.batch(stmts);
      return json({ ok: true, dates });
    }
    case 'POST /admin/bells/delete':
      await run(env, 'DELETE FROM bell_overrides WHERE date = ?', isoDate(body.date));
      return json({ ok: true });
    case 'GET /admin/content': {
      const out = {};
      for (const [key, t] of Object.entries(CONTENT)) out[key] = await all(env, `SELECT ${t.key || 'id'} AS id, ${Object.keys(t.fields).join(', ')} FROM ${t.table} ORDER BY ${t.order}`);
      return json(out);
    }
    case 'POST /admin/content': {
      const t = CONTENT[body.kind];
      if (!t) throw new HttpError(400, 'Невідомий розділ.');
      const values = Object.entries(t.fields).map(([f, [max, required]]) => str(body, f, max, required));
      const cols = Object.keys(t.fields);
      if (body.kind === 'pages' && !PAGE_KEYS.includes(values[0])) throw new HttpError(400, 'Невідома сторінка.');
      if (cols.includes('day_of_week') && !/^[1-6]$/.test(values[cols.indexOf('day_of_week')])) throw new HttpError(400, 'День тижня — число від 1 до 6.');
      if (cols.includes('url') && !/^https:\/\//.test(values[cols.indexOf('url')])) throw new HttpError(400, 'Посилання має починатися з https://');
      const verb = body.kind === 'pages' ? 'INSERT OR REPLACE' : 'INSERT';
      await run(env, `${verb} INTO ${t.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...values);
      return json({ ok: true });
    }
    case 'POST /admin/content/delete': {
      const t = CONTENT[body.kind];
      if (!t) throw new HttpError(400, 'Невідомий розділ.');
      await run(env, `DELETE FROM ${t.table} WHERE ${t.key || 'id'} = ?`, t.key ? String(body.id) : Number(body.id) || 0);
      return json({ ok: true });
    }
    case 'POST /admin/post': {
      const title = str(body, 'title', 150);
      const text = str(body, 'body', 3000);
      const link = str(body, 'url', 500, false);
      if (link && !/^https:\/\//i.test(link)) throw new HttpError(400, 'Посилання має починатися з https://');
      const category = body.category === 'announcement' ? 'announcement' : 'news';
      await run(env, 'INSERT INTO posts (category, title, body, url, created_at) VALUES (?, ?, ?, ?, ?)', category, title, text, link, new Date().toISOString());
      let queued = 0;
      if (body.notify) {
        for (const u of await all(env, 'SELECT user_id FROM users WHERE news_on = 1')) {
          await queue(env, u.user_id, `${title}\n\n${text}\n${link}`.trim());
          queued++;
        }
      }
      return json({ ok: true, queued });
    }
    case 'POST /admin/answer': {
      const answer = str(body, 'answer', 2000);
      const item = await first(env, 'SELECT user_id FROM feedback WHERE id = ?', Number(body.id) || 0);
      if (!item) throw new HttpError(404, 'Звернення не знайдено.');
      await run(env, "UPDATE feedback SET status = 'answered', answer = ? WHERE id = ?", answer, Number(body.id));
      await queue(env, item.user_id, `Відповідь на ваше звернення:\n${answer}`);
      return json({ ok: true });
    }
    case 'POST /admin/sync':
    {
      const report = await syncChannels(env, { fetchImpl: env.FETCH || fetch });
      await rebuildChannelBells(env);
      return json({ report });
    }
    case 'GET /admin/files':
      return json({ files: await all(env, 'SELECT name, created_at FROM files ORDER BY id DESC LIMIT 15') });
    case 'POST /admin/reminders':
      return json({ queued: await queueReminders(env) });
    default:
      throw new HttpError(404, 'Не знайдено.');
  }
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === '/bot' && request.method === 'POST') {
      if (!env.WEBHOOK_SECRET || request.headers.get('x-telegram-bot-api-secret-token') !== env.WEBHOOK_SECRET) return new Response('forbidden', { status: 403 });
      try { await handleUpdate(env, await request.json()); } catch (e) { console.error(e); }
      return new Response('ok');
    }
    if (pathname === '/adminbot' && request.method === 'POST') {
      if (!env.WEBHOOK_SECRET || request.headers.get('x-telegram-bot-api-secret-token') !== env.WEBHOOK_SECRET) return new Response('forbidden', { status: 403 });
      // Розбір файлу може тривати кілька секунд: відповідаємо Telegram одразу, роботу доробляємо у фоні.
      const update = await request.json();
      const job = handleAdminUpdate(env, update, { fetchImpl: env.FETCH || fetch }).catch((e) => console.error(e));
      if (ctx?.waitUntil) ctx.waitUntil(job); else await job;
      return new Response('ok');
    }
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await route(request, env, ctx);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Внутрішня помилка.' }, 500);
    }
  },
  // Cron (напр. кожні 10 хвилин): нові публікації з каналів і нагадування про завтрашні пари.
  // Щохвилини: черга повідомлень і закріплені «наступна пара». Кожні 10 хвилин: канали, дзвінки, нагадування.
  async scheduled(event, env) {
    const now = nowOf(env);
    const weekFn = (g, d) => week(env, g, d);
    if (event?.cron === '* * * * *') {
      await flushOutbox(env, { limit: 30 });
      await updatePins(env, weekFn, now, { limit: 15 });
      return;
    }
    await syncChannels(env);
    await pingNewScheduleFiles(env).catch((e) => console.error(e));
    await rebuildChannelBells(env);
    await queueBellsNotices(env, weekFn, now, await bellsBetween(env, now.date, addDays(now.date, 1)));
    if (now.time.slice(0, 2) === '20') await queueReminders(env); // нагадування о 20:xx; дублі відсікає dedupe_key
  },
};
