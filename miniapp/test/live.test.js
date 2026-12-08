import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../dev/d1.js';
import { queueBellsNotices, pinText, updatePins } from '../src/live.js';
import worker from '../src/worker.js';

const L = (number, start, end, subject, room = '308') => ({ number, start, end, subject, room, status: 'normal' });
const today = { date: '2026-12-03', weekday: 4, lessons: [L(2, '10:30', '11:50', 'Математика'), L(3, '12:20', '13:40', 'Фізика', '218')], bells: null };
const fri = { date: '2026-12-04', weekday: 5, lessons: [L(1, '08:55', '10:20', 'Хімія')] };

test('закріплене повідомлення: пара, перерва, кінець дня', () => {
  assert.equal(pinText('Г', { time: '10:40' }, today, null), '📌 Г\nЗараз 2-а пара до 11:50: Математика, ауд. 308\nДалі 3-а пара о 12:20: Фізика, ауд. 218');
  assert.equal(pinText('Г', { time: '12:00' }, today, null), '📌 Г\nНаступна 3-а пара о 12:20: Фізика, ауд. 218');
  assert.equal(pinText('Г', { time: '15:00' }, today, fri), '📌 Г\nНа сьогодні пари закінчились.\nПʼятниця: перша 1-а пара о 08:55, Хімія, ауд. 308');
});

function fakeTg() {
  const calls = [];
  return { calls, fetchImpl: async (url, init) => { calls.push([url.split('/').pop(), JSON.parse(init.body)]); return { status: 200, json: async () => ({ ok: true, result: { message_id: 77 } }) }; } };
}

test('оновлюються лише змінені закріплені повідомлення', async () => {
  const DB = openDb();
  DB.raw.exec("INSERT INTO users (user_id, preferred_group) VALUES (1, 'Г'), (2, 'Г'); INSERT INTO pins (user_id, message_id, text) VALUES (1, 10, 'старе'), (2, 11, '')");
  const { calls, fetchImpl } = fakeTg();
  const weekFn = async () => [today, fri];
  const now = { date: '2026-12-03', time: '10:40' };
  assert.equal(await updatePins({ DB, BOT_TOKEN: 't' }, weekFn, now, { fetchImpl }), 2);
  assert.equal(await updatePins({ DB, BOT_TOKEN: 't' }, weekFn, now, { fetchImpl }), 0, 'без змін — без запитів');
  assert.equal(calls.length, 2);
  assert.equal(await updatePins({ DB, BOT_TOKEN: 't' }, weekFn, { ...now, time: '12:00' }, { fetchImpl, limit: 1 }), 1, 'ліміт запитів за раз');
});

test('попередження про скорочені пари: сьогодні одразу, завтра лише ввечері, без повторів', async () => {
  const DB = openDb();
  DB.raw.exec("INSERT INTO users (user_id, preferred_group, news_on) VALUES (1, 'Г', 1), (2, 'Г', 0), (3, NULL, 1)");
  const bells = new Map([['2026-12-04', { title: 'x', times: { 1: ['08:55', '10:00'] } }]]);
  const weekFn = async () => [today, fri];
  assert.equal(await queueBellsNotices({ DB }, weekFn, { date: '2026-12-03', time: '12:00' }, bells), 0, 'про завтра вдень не пишемо');
  assert.equal(await queueBellsNotices({ DB }, weekFn, { date: '2026-12-03', time: '18:10' }, bells), 1);
  assert.equal(await queueBellsNotices({ DB }, weekFn, { date: '2026-12-03', time: '19:10' }, bells), 0);
  assert.match(DB.raw.prepare('SELECT text FROM outbox').get().text, /^Завтра скорочені пари по годині:\n1 пара 08:55–10:00$/);
});

test('заміна від адміністратора одразу йде студентам групи, скасування заміни теж', async () => {
  const DB = openDb();
  DB.raw.exec(`INSERT INTO semester (id, start_date, end_date) VALUES (1, '2026-09-01', '2026-12-31');
    INSERT INTO schedule (group_name, valid_from, day_of_week, lesson_number, subject) VALUES ('Г', '2026-09-01', 5, 2, 'Фізика');
    INSERT INTO users (user_id, preferred_group) VALUES (5, 'Г'), (6, 'Інша')`);
  const env = { DB, DEV_USER: '1', DEV_NOW: '2026-12-03T08:00:00Z' };
  const post = (path, body) => worker.fetch(new Request(`http://x/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-app': 'admin' }, body: JSON.stringify(body) }), env, { waitUntil() {} });
  assert.equal((await post('/admin/change', { group: 'Г', date: '2026-12-04', lesson_number: '2', type: 'replace', subject: 'Хімія', room: '105' })).status, 200);
  const msgs = DB.raw.prepare('SELECT user_id, text FROM outbox').all();
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].user_id, 5);
  assert.equal(msgs[0].text, 'Зміна в розкладі Г\nпт 04.12, 2-а пара (10:30–11:50): заміна: Хімія\nауд. 105');
  const id = DB.raw.prepare('SELECT id FROM changes').get().id;
  await post('/admin/change/delete', { id });
  assert.match(DB.raw.prepare('SELECT text FROM outbox ORDER BY id DESC').get().text, /^Зміну скасовано: Г, пт 04\.12, 2-а пара/);
});
