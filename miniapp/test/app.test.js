import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { openDb } from '../dev/d1.js';
import { seed } from '../dev/seed.js';
import { verifyInitData } from '../src/auth.js';
import { numberedPlans, toIcs } from '../src/schedule.js';
import worker, { queueReminders } from '../src/worker.js';

const semester = { start_date: '2026-09-07', end_date: '2026-09-30' }; // понеділок
const row = (valid_from, subject) => ({ valid_from, day_of_week: 1, lesson_number: 1, subject, teacher: '', room: '1' });

test('лічильник пропускає скасовані пари та вихідні', () => {
  const changes = [{ date: '2026-09-14', lesson_number: 1, type: 'cancel', note: '' }];
  const { plans, counts } = numberedPlans([row('2026-09-07', 'A')], changes, new Set(['2026-09-21']), semester, '2026-09-28');
  assert.equal(plans.get('2026-09-07')[0].ordinal, 1);
  assert.equal(plans.get('2026-09-14')[0].ordinal, undefined);
  assert.equal(plans.get('2026-09-28')[0].ordinal, 2);
  assert.equal(counts.get('A'), 2);
});

test('новий розклад не переписує минулі тижні, заміна рахується новому предмету', () => {
  const base = [row('2026-09-07', 'A'), row('2026-09-21', 'B')];
  const changes = [{ date: '2026-09-28', lesson_number: 1, type: 'replace', subject: 'A', teacher: '', room: '', note: '' }];
  const { counts } = numberedPlans(base, changes, new Set(), semester, '2026-09-28');
  assert.deepEqual(Object.fromEntries(counts), { A: 3, B: 1 });
});

test('ics екранує текст і не містить скасованих пар', () => {
  const l = { number: 1, subject: 'A, B', teacher: '', room: '', start: '08:55', end: '10:20' };
  const ics = toIcs('G', [{ date: '2026-09-07', lessons: [l, { ...l, status: 'cancel', subject: 'X' }] }]);
  assert.match(ics, /SUMMARY:A\\, B\r\n/);
  assert.doesNotMatch(ics, /SUMMARY:X/);
});

function signed(token, userId, authDate) {
  const data = { auth_date: String(authDate), user: JSON.stringify({ id: userId, first_name: 'T' }) };
  const check = Object.keys(data).sort().map((k) => `${k}=${data[k]}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  return new URLSearchParams({ ...data, hash: createHmac('sha256', secret).update(check).digest('hex') }).toString();
}

test('initData: правильний підпис приймається, чужий і прострочений ні', async () => {
  const now = Math.floor(Date.now() / 1000);
  assert.equal((await verifyInitData(signed('t', 7, now), 't')).id, 7);
  assert.equal(await verifyInitData(signed('other', 7, now), 't'), null);
  assert.equal(await verifyInitData(signed('t', 7, now - 100_000), 't'), null);
});

function setup(extra) {
  const DB = openDb();
  seed(DB);
  const env = { DB, ...extra };
  const call = async (path, { body, headers = {} } = {}) => {
    const res = await worker.fetch(new Request(`http://x/api${path}`, {
      method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body),
    }), env);
    return { status: res.status, data: await res.json() };
  };
  return { env, call };
}

test('без Telegram доступу немає; адмінка лише з бота адміністрації', async () => {
  const { call } = setup({ BOT_TOKEN: 't', ADMIN_BOT_TOKEN: 'a', ADMIN_IDS: '5' });
  const now = Math.floor(Date.now() / 1000);
  assert.equal((await call('/me')).status, 401);
  assert.equal((await call('/me', { headers: { 'x-app': 'admin' } })).status, 401);
  assert.equal((await call('/admin/overview', { headers: { 'x-init-data': signed('t', 7, now) } })).status, 403);
  // Адміністратор у студентському застосунку — звичайний студент.
  assert.equal((await call('/admin/overview', { headers: { 'x-init-data': signed('t', 5, now) } })).status, 403);
  assert.equal((await call('/admin/overview', { headers: { 'x-app': 'admin', 'x-init-data': signed('t', 5, now) } })).status, 401);
  assert.equal((await call('/admin/overview', { headers: { 'x-app': 'admin', 'x-init-data': signed('a', 7, now) } })).status, 403);
  assert.equal((await call('/admin/overview', { headers: { 'x-app': 'admin', 'x-init-data': signed('a', 5, now) } })).status, 200);
});

test('зміна розкладу, новина та відповідь потрапляють у чергу', async () => {
  const { env, call } = setup({ DEV_USER: '1' });
  const admin = { 'x-app': 'admin' };
  await call('/me', { body: { preferred_group: 'ДЕМО-11', news_on: true, reminder_on: true } });
  const change = { group: 'ДЕМО-11', date: '2026-12-10', lesson_number: 1, type: 'cancel' };
  assert.equal((await call('/admin/change', { body: change, headers: admin })).status, 200);
  assert.equal((await call('/admin/change', { body: { ...change, date: '2026-02-30' }, headers: admin })).status, 400);
  assert.equal((await call('/admin/post', { body: { title: 'a', body: 'b', notify: 'on' }, headers: admin })).data.queued, 1);
  await call('/feedback', { body: { text: 'питання' } });
  assert.equal((await call('/feedback', { body: { text: 'ще' } })).status, 429);
  const { data } = await call('/admin/overview', { headers: admin });
  await call('/admin/answer', { body: { id: data.feedback[0].id, answer: 'так' }, headers: admin });
  assert.equal((await call('/feedback')).data.items[0].status, 'answered');
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 3);
});

test('нагадування не дублюються', async () => {
  const { env, call } = setup({ DEV_USER: '1' });
  env.DB.raw.exec('DELETE FROM semester');
  env.DB.raw.exec("INSERT INTO semester (id, start_date, end_date) VALUES (1, '2026-09-07', '2026-12-31')");
  env.DB.raw.exec("UPDATE schedule SET valid_from = '2026-09-07'");
  await call('/me', { body: { preferred_group: 'ДЕМО-11', reminder_on: true } });
  assert.equal(await queueReminders(env, '2026-12-06'), 1);
  assert.equal(await queueReminders(env, '2026-12-06'), 0);
});

test('розклад на тиждень не діє на інші тижні, а імпорт повторно не дублює', async () => {
  const { importSchedule } = await import('../dev/import_schedule.js');
  const db = openDb();
  const groups = { '25 ОКС 1': { course: 2, days: { '2026-12-03': [{ number: 1, subject: 'Фізика', teacher: 'Зирин', room: '317', start: '08:55', end: '10:20' }] } } };
  importSchedule(db, groups);
  importSchedule(db, groups);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM schedule').get().n, 1);
  const call = async (path) => (await worker.fetch(new Request(`http://x/api${path}`), { DB: db, DEV_USER: '1', DEV_NOW: '2026-12-03T08:40:00Z' })).json();
  const group = encodeURIComponent('25 ОКС 1');
  const same = (await call(`/week?group=${group}&date=2026-12-03`)).days.find((d) => d.date === '2026-12-03');
  assert.equal(same.lessons[0].subject, 'Фізика');
  assert.equal(same.lessons[0].ordinal, undefined, 'лічильник вимкнений, поки завантажено не весь семестр');
  const next = (await call(`/week?group=${group}&date=2026-12-10`)).days.find((d) => d.date === '2026-12-10');
  assert.equal(next.lessons.length, 0, 'наступного тижня файлу ще немає, прогнозу не показуємо');
  assert.equal((await call('/me')).groups[0].course, 2);
});

test('імпорт чату: заголовок, посилання, повторний імпорт без дублів', async () => {
  const { parseChat, importPosts } = await import('../dev/import_chat.js');
  const json = { name: 'Тест', messages: [
    { id: 1, type: 'service', date: '2026-12-01T10:00:00', text: '' },
    { id: 2, type: 'message', date: '2026-12-02T10:00:00', text: [{ type: 'bold', text: 'Увага!' }, '\nДеталі ', { type: 'text_link', text: 'тут', href: 'https://example.com/x' }] },
    { id: 3, type: 'message', date: '2026-12-02T11:00:00', text: '', photo: 'p.jpg' },
    { id: 4, type: 'message', date: '2026-08-01T11:00:00', text: 'Старе' },
  ] };
  const posts = parseChat(json, { since: '2026-09-01' });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].title, 'Увага!');
  assert.equal(posts[0].url, 'https://example.com/x');
  assert.equal(posts[0].category, 'announcement');
  const db = openDb();
  assert.equal(importPosts(db, posts).added, 1);
  assert.equal(importPosts(db, posts).added, 0);
});

test('адмінка: курси та FAQ додаються й видаляються, студентам недоступно', async () => {
  const { openDb } = await import('../dev/d1.js');
  const { default: w } = await import('../src/worker.js');
  const DB = openDb();
  const call = (path, body, role = 'admin') => w.fetch(new Request(`http://x/api${path}`, {
    method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-app': role }, body: body && JSON.stringify(body),
  }), { DB, DEV_USER: '1' });
  assert.equal((await call('/admin/content', { kind: 'faq', question: 'Q', answer: 'A' }, 'student')).status, 403);
  assert.equal((await call('/admin/content', { kind: 'faq', question: 'Q', answer: 'A' })).status, 200);
  assert.equal((await call('/admin/content', { kind: 'courses', title: 'Python', description: '' })).status, 200);
  assert.equal((await call('/admin/content', { kind: 'users', x: 1 })).status, 400);
  assert.equal((await call('/admin/content', { kind: 'links', title: 'x', url: 'javascript:alert(1)' })).status, 400);
  const c = await (await call('/admin/content')).json();
  assert.equal(c.faq[0].question, 'Q');
  assert.equal(c.courses[0].title, 'Python');
  await call('/admin/content/delete', { kind: 'faq', id: c.faq[0].id });
  assert.equal((await (await call('/info', undefined, 'student')).json()).faq.length, 0);
  assert.equal((await (await call('/info', undefined, 'student')).json()).courses.length, 1);
});
