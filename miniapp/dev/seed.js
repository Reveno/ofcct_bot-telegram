// Вигадані демо-дані. Справжнього розкладу тут немає.
import { addDays, localNow, mondayOf } from '../src/schedule.js';

export function seed(db, today = localNow().date) {
  const raw = db.raw;
  if (raw.prepare('SELECT 1 FROM semester').get()) return;
  const start = addDays(mondayOf(today), -12 * 7);
  const end = addDays(mondayOf(today), 5 * 7 + 4);
  raw.prepare('INSERT INTO semester (id, start_date, end_date) VALUES (1, ?, ?)').run(start, end);

  const subjects = [
    ['Математика', 'Демченко О.П.', '201'],
    ['Web-програмування', 'Тестовий І.В.', '305'],
    ['Англійська мова', 'Зразкова Н.М.', '112'],
    ['Схемотехніка', 'Прикладний С.А.', '214'],
    ['Бази даних', 'Умовна Т.К.', '307'],
    ['Фізичне виховання', 'Пробний В.Г.', 'спортзал'],
  ];
  const insert = raw.prepare('INSERT INTO schedule (group_name, valid_from, day_of_week, lesson_number, subject, teacher, room) VALUES (?, ?, ?, ?, ?, ?, ?)');
  ['ДЕМО-11', 'ДЕМО-21', 'ДЕМО-31'].forEach((group, g) => {
    for (let day = 1; day <= 5; day++) {
      for (let n = 1; n <= 3 + ((day + g) % 2); n++) {
        const s = subjects[(day + n + g * 2) % subjects.length];
        insert.run(group, start, day, n, ...s);
      }
    }
  });

  const monday = mondayOf(today);
  const change = raw.prepare('INSERT INTO changes (group_name, date, lesson_number, type, subject, teacher, room, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  change.run('ДЕМО-11', addDays(monday, 1), 2, 'cancel', '', '', '', 'викладач на нараді');
  change.run('ДЕМО-11', addDays(monday, 2), 1, 'replace', 'Бази даних', 'Умовна Т.К.', '307', '');

  const post = raw.prepare('INSERT INTO posts (source, category, title, body, url, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  post.run('chat', 'announcement', 'ДЕМО: зміни в розкладі на п’ятницю', 'Це вигаданий приклад. Пари 25 ОКС 1 у п’ятницю починаються з другої. Деталі уточнюйте в навчальній частині.', '', `${addDays(today, -1)}T09:12:00`);
  post.run('chat', 'news', 'ДЕМО: день відкритих дверей', 'Вигаданий приклад новини з чату коледжу. У суботу в коледжі день відкритих дверей для майбутніх вступників.\nПочаток о 11:00, збір біля головного входу.', '', `${addDays(today, -3)}T15:40:00`);
  post.run('instagram', 'news', 'ДЕМО: пост з Instagram', 'Приклад: справжній Instagram ще не підключено.', 'https://example.com/', `${addDays(today, -6)}T18:05:00`);
  raw.prepare('INSERT INTO faq (question, answer) VALUES (?, ?)').run('Де отримати довідку?', 'Демо-відповідь: у навчальній частині.');
  raw.prepare('INSERT INTO consultations (day_of_week, time, teacher, subject, room) VALUES (?, ?, ?, ?, ?)')
    .run(3, '15:20', 'Демченко О.П.', 'Математика', '201');
  raw.prepare('INSERT INTO links (title, url) VALUES (?, ?)').run('Сайт (демо)', 'https://example.com/');
}
