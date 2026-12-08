import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../dev/d1.js';
import { handleAdminUpdate, pingNewScheduleFiles } from '../src/adminbot.js';

// Найпростіший .xlsx (zip без стиснення) з одним аркушем у форматі розкладу коледжу.
function makeXlsx(rows) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const cell = (ref, v) => (typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`);
  const sheet = `<worksheet><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => (v === null ? '' : cell(`${String.fromCharCode(65 + j)}${i + 1}`, v))).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const files = {
    'xl/workbook.xml': '<workbook><sheets><sheet name="1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheet,
  };
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name);
    const data = enc.encode(text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    parts.push(local, n, data);
    central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(3, 8); end.writeUInt16LE(3, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  const buf = Buffer.concat([...parts, cd, end]);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
}

const XLSX = makeXlsx([
  ['Розклад занять 2 курс'],
  [],
  ['День', 'Пара', '25 ОКС 1', 'каб'],
  ['Понеділок', 1, 'Математика\nІваненко І.І.', 101],
  ['07.12.2026', 2, 'Фізика\nКудін0ва О.О.', '2 лк'],
  ['Вівторок', 1, 'Історія\nПетренко П.П.', 0],
  ['08.12.2026', null, null, null],
]);

function tgMock() {
  const sent = [];
  const fetchImpl = async (url, init) => {
    if (url.includes('/file/bot')) return { ok: true, status: 200, arrayBuffer: async () => XLSX };
    const body = JSON.parse(init.body);
    const method = url.split('/').pop();
    if (method === 'getFile') return { status: 200, json: async () => ({ ok: true, result: { file_path: 'documents/x.xlsx' } }) };
    sent.push({ method, body });
    return { status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) };
  };
  return { sent, fetchImpl };
}

test('бот адміністрації: пересланий xlsx одразу оновлює розклад, сторонніх не слухає', async () => {
  const DB = openDb();
  const env = { DB, ADMIN_BOT_TOKEN: 'a', BOT_TOKEN: 't', ADMIN_IDS: '5', WEBAPP_URL: 'https://app.example' };
  const { sent, fetchImpl } = tgMock();
  const doc = { file_id: 'f1', file_unique_id: 'u1', file_name: '15т Розклад 2к.xlsx' };
  await handleAdminUpdate(env, { message: { chat: { id: 9, type: 'private' }, from: { id: 9 }, document: doc } }, { fetchImpl });
  assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM schedule WHERE group_name = '25 ОКС 1'").get().n, 0);
  await handleAdminUpdate(env, { message: { chat: { id: 5, type: 'private' }, from: { id: 5 }, document: doc } }, { fetchImpl });
  const rows = DB.raw.prepare("SELECT day_of_week d, lesson_number n, subject, teacher, room FROM schedule WHERE group_name = '25 ОКС 1' ORDER BY d, n").all();
  assert.deepEqual(rows.map((r) => [r.d, r.n, r.subject, r.teacher, r.room]), [
    [1, 1, 'Математика', 'Іваненко І.І.', '101'],
    [1, 2, 'Фізика', 'Кудінова О.О.', '2 лк'],
    [2, 1, 'Історія', 'Петренко П.П.', ''],
  ]);
  assert.match(sent.at(-1).body.text, /Розклад оновлено: 1 груп, 3 пар\.\nДні: 07\.12, 08\.12\./);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM files').get().n, 1);
  // /start — кнопка адмін-панелі
  await handleAdminUpdate(env, { message: { chat: { id: 5, type: 'private' }, from: { id: 5 }, text: '/start' } }, { fetchImpl });
  assert.equal(sent.at(-1).body.reply_markup.inline_keyboard[0][0].web_app.url, 'https://app.example/admin/');
});

test('звернення: відповідь реплаєм у боті адміністрації йде студенту', async () => {
  const DB = openDb();
  DB.raw.exec("INSERT INTO feedback (id, user_id, text, created_at) VALUES (12, 77, 'Коли сесія?', 'x')");
  const env = { DB, ADMIN_BOT_TOKEN: 'a', BOT_TOKEN: 't', ADMIN_IDS: '5' };
  const { sent, fetchImpl } = tgMock();
  await handleAdminUpdate(env, { message: { chat: { id: 5, type: 'private' }, from: { id: 5 }, text: 'З 20 грудня', reply_to_message: { text: 'Звернення №12 від Олі:\n\nКоли сесія?' } } }, { fetchImpl });
  assert.equal(DB.raw.prepare('SELECT status, answer FROM feedback WHERE id = 12').get().answer, 'З 20 грудня');
  assert.ok(sent.some((s) => s.body.chat_id === 77 && s.body.text.includes('З 20 грудня')));
});

test('нові xlsx у каналі: нагадування адміністраторам один раз, уже надіслані файли пропускає', async () => {
  const DB = openDb();
  const now = Date.parse('2026-12-07T10:00:00Z');
  DB.raw.exec(`INSERT INTO posts (source, category, external_id, title, body, url, created_at) VALUES
    ('telegram', 'schedule', 'tg:okkt_odeku:docs:5130', 'Розклад: нові файли (2)', '15т Розклад 1к.xlsx\n15т Розклад 2к.xlsx', 'https://t.me/okkt_odeku/5130', '2026-12-06T12:00:00Z'),
    ('telegram', 'schedule', 'tg:okkt_odeku:docs:5000', 'Файл: старий.xlsx', 'старий.xlsx', 'https://t.me/okkt_odeku/5000', '2026-11-01T12:00:00Z')`);
  DB.raw.exec("INSERT INTO files (file_id, file_unique, name, created_at) VALUES ('f', 'u', '15т Розклад 1к.xlsx', 'x')");
  const env = { DB, ADMIN_BOT_TOKEN: 'a', ADMIN_IDS: '5,6' };
  const { sent, fetchImpl } = tgMock();
  assert.equal(await pingNewScheduleFiles(env, { fetchImpl, now }), 1);
  assert.equal(sent.length, 2);
  assert.match(sent[0].body.text, /15т Розклад 2к\.xlsx/);
  assert.doesNotMatch(sent[0].body.text, /1к/);
  assert.equal(await pingNewScheduleFiles(env, { fetchImpl, now }), 0);
});
