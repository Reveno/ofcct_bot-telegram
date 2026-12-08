// Завантаження розкладу з data/schedule.json (його робить tools/split_schedule.py) у локальну базу.
// node dev/import_schedule.js [data/schedule.json] [--db dev/real.db]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from './d1.js';
import { addDays, mondayOf, weekday } from '../src/schedule.js';

export function importSchedule(db, groups) {
  const raw = db.raw;
  const insert = raw.prepare('INSERT INTO schedule (group_name, valid_from, valid_to, day_of_week, lesson_number, subject, teacher, room) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const weeks = new Set();
  raw.exec('BEGIN');
  try {
    for (const [group, g] of Object.entries(groups)) {
      for (const [date, lessons] of Object.entries(g.days)) {
        const monday = mondayOf(date);
        if (!weeks.has(`${group}|${monday}`)) {
          // Повторне завантаження того ж тижня замінює його, а не дублює.
          raw.prepare('DELETE FROM schedule WHERE group_name = ? AND valid_from = ?').run(group, monday);
          weeks.add(`${group}|${monday}`);
        }
        for (const l of lessons) {
          const subject = l.note ? `${l.subject} (${l.note})` : l.subject;
          insert.run(group, monday, addDays(monday, 6), weekday(date), l.number, subject, l.teacher || '', l.room || '');
        }
      }
    }
    const mondays = [...weeks].map((w) => w.split('|')[1]).sort();
    if (mondays.length) {
      raw.prepare('DELETE FROM semester').run();
      // Завантажені не всі тижні семестру, тому лічильник пар вимкнений (counter_ok = 0).
      raw.prepare('INSERT INTO semester (id, start_date, end_date, counter_ok) VALUES (1, ?, ?, 0)')
        .run(mondays[0], addDays(mondays.at(-1), 6));
    }
    raw.exec('COMMIT');
  } catch (e) {
    raw.exec('ROLLBACK');
    throw e;
  }
  return { groups: Object.keys(groups).length, weeks: new Set([...weeks].map((w) => w.split('|')[1])).size };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dbIndex = args.indexOf('--db');
  const dbFile = dbIndex >= 0 ? args.splice(dbIndex, 2)[1] : fileURLToPath(new URL('./real.db', import.meta.url));
  const file = args[0] || fileURLToPath(new URL('../data/schedule.json', import.meta.url));
  const { groups } = JSON.parse(readFileSync(file, 'utf8'));
  console.log(importSchedule(openDb(dbFile), groups));
}
