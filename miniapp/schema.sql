CREATE TABLE IF NOT EXISTS users (
  user_id         INTEGER PRIMARY KEY,
  first_name      TEXT,
  preferred_group TEXT,
  news_on         INTEGER NOT NULL DEFAULT 0,
  reminder_on     INTEGER NOT NULL DEFAULT 0
);

-- valid_from/valid_to: розклад діє на проміжку дат (звичайно один тиждень). Нове завантаження не переписує минулі тижні.
CREATE TABLE IF NOT EXISTS schedule (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  group_name    TEXT NOT NULL,
  valid_from    TEXT NOT NULL,
  valid_to      TEXT NOT NULL DEFAULT '9999-12-31',
  day_of_week   INTEGER NOT NULL,
  lesson_number INTEGER NOT NULL,
  subject       TEXT NOT NULL,
  teacher       TEXT NOT NULL DEFAULT '',
  room          TEXT NOT NULL DEFAULT ''
);

-- Зміни прив'язані до дати і не видаляються наприкінці тижня: від них залежить лічильник пар.
CREATE TABLE IF NOT EXISTS changes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  group_name    TEXT NOT NULL,
  date          TEXT NOT NULL,
  lesson_number INTEGER NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('cancel','replace','add')),
  subject       TEXT NOT NULL DEFAULT '',
  teacher       TEXT NOT NULL DEFAULT '',
  room          TEXT NOT NULL DEFAULT '',
  note          TEXT NOT NULL DEFAULT '',
  UNIQUE (group_name, date, lesson_number)
);

CREATE TABLE IF NOT EXISTS semester (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  start_date TEXT NOT NULL,
  end_date   TEXT NOT NULL,
  -- 0, якщо завантажено не весь семестр: тоді номери пар не показуємо, бо вони були б хибними
  counter_ok INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS holidays (date TEXT PRIMARY KEY, title TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS posts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  source     TEXT NOT NULL DEFAULT 'college',
  category   TEXT NOT NULL DEFAULT 'news',
  external_id TEXT UNIQUE,
  source_label TEXT NOT NULL DEFAULT '',
  images     TEXT NOT NULL DEFAULT '[]',
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  url        TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- Стан автоматичного прийому з каналів
CREATE TABLE IF NOT EXISTS sync_state (
  channel  TEXT PRIMARY KEY,
  last_run TEXT NOT NULL,
  added    INTEGER NOT NULL DEFAULT 0,
  error    TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS faq (id INTEGER PRIMARY KEY AUTOINCREMENT, question TEXT NOT NULL, answer TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS consultations (id INTEGER PRIMARY KEY AUTOINCREMENT, day_of_week INTEGER NOT NULL, time TEXT NOT NULL, teacher TEXT NOT NULL, subject TEXT NOT NULL, room TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS links (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, url TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS feedback (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  text       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','read','answered')),
  answer     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- Черга повідомлень; надсилає src/bot.js (flushOutbox) за cron.
CREATE TABLE IF NOT EXISTS outbox (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  text       TEXT NOT NULL,
  dedupe_key TEXT UNIQUE,
  created_at TEXT NOT NULL,
  sent_at    TEXT
);

-- Файли розкладу, отримані ботом (з каналу, де він адмін, або надіслані адміністратором у приват)
CREATE TABLE IF NOT EXISTS files (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id       TEXT NOT NULL,
  file_unique   TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  from_chat     TEXT,
  created_at    TEXT NOT NULL,
  downloaded_at TEXT
);

-- Розділи зі старого бота
CREATE TABLE IF NOT EXISTS retakes (id INTEGER PRIMARY KEY AUTOINCREMENT, teacher TEXT NOT NULL, subject TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL, room TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS courses (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS admission_faq (id INTEGER PRIMARY KEY AUTOINCREMENT, question TEXT NOT NULL, answer TEXT NOT NULL, date_text TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS pages (page_key TEXT PRIMARY KEY, text TEXT NOT NULL DEFAULT '');

-- Змінені дзвінки на конкретні дати (з каналу розкладу або вручну). Решта днів — за звичайним розкладом дзвінків.
CREATE TABLE IF NOT EXISTS bell_overrides (
  date   TEXT NOT NULL,
  number INTEGER NOT NULL,
  start  TEXT NOT NULL,
  end    TEXT NOT NULL,
  source TEXT NOT NULL,
  title  TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (date, number)
);

-- Закріплене повідомлення «наступна пара» в чаті з ботом; оновлюється за розкладом (cron).
CREATE TABLE IF NOT EXISTS pins (
  user_id    INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL,
  text       TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Індекси: без них кожен запит розкладу читав усю таблицю, і щохвилинне оновлення закріплених
-- повідомлень вичерпувало безкоштовний ліміт D1 (5 млн прочитаних рядків на добу).
CREATE INDEX IF NOT EXISTS schedule_group ON schedule (group_name, valid_from);
CREATE INDEX IF NOT EXISTS changes_group ON changes (group_name, date);
CREATE INDEX IF NOT EXISTS changes_date ON changes (date);
CREATE INDEX IF NOT EXISTS bells_date ON bell_overrides (date);

-- Укриття, з якими в коледжу є договір. route — пішохідна лінія від коледжу [[lat,lng],...], побудована заздалегідь.
CREATE TABLE IF NOT EXISTS shelters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  route TEXT NOT NULL DEFAULT '[]',
  distance INTEGER NOT NULL DEFAULT 0,
  main INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0
);
