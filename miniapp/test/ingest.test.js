import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../dev/d1.js';
import { ingestSchedule } from '../src/ingest.js';

const L = (number, subject, room = '1') => ({ number, subject, teacher: 'Т', room });

test('приймання розкладу: заміна лише присутніх днів, межі семестру', async () => {
  const DB = openDb();
  const send = (body) => ingestSchedule({ DB }, body);
  // Тиждень з понеділком 2026-09-07 (пн і вт), потім окремий файл на суботу того ж тижня.
  await send({ groups: { G: { days: { '2026-09-07': [L(1, 'А'), L(2, 'Б')], '2026-09-08': [L(1, 'В')] } } }, last_id: 10, files: ['1т.xlsx'] });
  await send({ groups: { G: { days: { '2026-09-12': [L(1, 'Субота')] } } }, last_id: 11 });
  const rows = () => DB.raw.prepare('SELECT day_of_week d, lesson_number n, subject s FROM schedule ORDER BY d, n').all().map((r) => `${r.d}${r.n}${r.s}`);
  assert.deepEqual(rows(), ['11А', '12Б', '21В', '61Субота'], 'субота не стерла будні');
  await send({ groups: { G: { days: { '2026-09-07': [L(3, 'Нове')] } } } });
  assert.deepEqual(rows(), ['13Нове', '21В', '61Субота'], 'повторний файл замінює лише свій день');
  const sem = DB.raw.prepare('SELECT * FROM semester').get();
  assert.deepEqual([sem.start_date, sem.end_date, sem.counter_ok], ['2026-09-07', '2026-09-13', 1]);
});
