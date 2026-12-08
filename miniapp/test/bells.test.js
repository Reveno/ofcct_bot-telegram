import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../dev/d1.js';
import { parseBellsPost, rebuildChannelBells } from '../src/bells.js';
import worker from '../src/worker.js';

test('дати з реальних заголовків каналу', () => {
  const d = (title, at) => parseBellsPost(title, '', at).dates;
  assert.deepEqual(d('Розклад дзвінків на суботи (5.12, 12.12, 19.12)', '2026-12-04T11:03:00Z'), ['2026-12-05', '2026-12-12', '2026-12-19']);
  assert.deepEqual(d('Розклад дзвінків на 3-4 грудня', '2026-12-02T11:15:00Z'), ['2026-12-03', '2026-12-04']);
  assert.deepEqual(d('Розклад дзвінків на сьогодні', '2026-11-05T08:13:00Z'), ['2026-11-05']);
  assert.deepEqual(d('Розклад дзвінків на пʼятницю (06.11)', '2026-11-05T12:14:00Z'), ['2026-11-06']);
  assert.deepEqual(d('Розклад дзвінків на понеділок', '2026-11-07T13:20:00Z'), ['2026-11-09']);
  assert.deepEqual(d('Розклад дзвінків на 30 грудня та 2 січня', '2026-12-28T10:00:00Z'), ['2026-12-30', '2027-01-02']);
  assert.deepEqual(d('Розклад дзвінків на суботи', '2026-12-04T10:00:00Z'), [], 'без дат нічого не вгадуємо');
  assert.equal(parseBellsPost('Новини коледжу', '', '2026-12-04T10:00:00Z'), null);
});

test('короткі пари лише в оголошені дні; адміністратор може повернути звичайні', async () => {
  const DB = openDb();
  DB.raw.exec(`INSERT INTO semester (id, start_date, end_date, counter_ok) VALUES (1, '2026-09-01', '2026-12-31', 0);
    INSERT INTO schedule (group_name, valid_from, day_of_week, lesson_number, subject) VALUES ('Г', '2026-09-01', 5, 2, 'Фізика'), ('Г', '2026-09-01', 6, 2, 'Хімія');
    INSERT INTO posts (source, category, external_id, title, body, created_at) VALUES ('telegram', 'schedule', 'tg:x:1', 'Розклад дзвінків на суботи (5.12, 12.12)', '1 пара 08:55-10:00\n2 пара 10:10-11:10', '2026-12-04T11:03:00+00:00');`);
  await rebuildChannelBells({ DB });
  const env = { DB, DEV_USER: '1', DEV_NOW: '2026-12-04T08:00:00Z' };
  const call = async (path, body) => (await worker.fetch(new Request(`http://x/api${path}`, {
    method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-app': 'admin' }, body: body && JSON.stringify(body),
  }), env)).json();
  const days = (await call('/week?group=%D0%93&date=2026-12-04')).days;
  const fri = days.find((x) => x.date === '2026-12-04');
  const sat = days.find((x) => x.date === '2026-12-05');
  assert.deepEqual([fri.lessons[0].start, fri.lessons[0].end, fri.bells], ['10:30', '11:50', null], 'п’ятниця — звичайні дзвінки');
  assert.deepEqual([sat.lessons[0].start, sat.lessons[0].end, sat.bells.short], ['10:10', '11:10', true], 'субота — скорочені');

  assert.ok((await call('/admin/bells', { dates: '5.12', preset: 'regular' })).ok);
  await rebuildChannelBells({ DB });
  const sat2 = (await call('/week?group=%D0%93&date=2026-12-04')).days.find((x) => x.date === '2026-12-05');
  assert.equal(sat2.lessons[0].start, '10:30', 'рішення адміністратора важливіше за канал');
  const list = await call('/admin/bells');
  assert.deepEqual(list.days.map((x) => x.date), ['2026-12-05', '2026-12-12']);
});
