// Бот адміністрації (окремий токен ADMIN_BOT_TOKEN): приймає файли розкладу, звернення студентів,
// відкриває адмін-панель. Студентський бот нічого адміністративного не вміє.
import { call, flushOutbox } from './bot.js';
import { ingestSchedule } from './ingest.js';
import { buildSchedule } from './timetable.js';

export const adminIds = (env) => String(env.ADMIN_IDS || '').split(',').map((s) => Number(s.trim())).filter(Boolean);
const say = (env, chatId, text, extra = {}, fetchImpl = fetch) =>
  call(env.ADMIN_BOT_TOKEN, 'sendMessage', { chat_id: chatId, text, disable_web_page_preview: true, ...extra }, fetchImpl);
const panelUrl = (env) => (env.WEBAPP_URL ? new URL('admin/', env.WEBAPP_URL.endsWith('/') ? env.WEBAPP_URL : `${env.WEBAPP_URL}/`).href : null);
const panelButton = (env) => (panelUrl(env) ? { reply_markup: { inline_keyboard: [[{ text: 'Адмін-панель', web_app: { url: panelUrl(env) } }]] } } : {});
const ddmm = (d) => `${d.slice(8)}.${d.slice(5, 7)}`;

export async function notifyAdmins(env, text, extra = {}, fetchImpl = fetch) {
  if (!env.ADMIN_BOT_TOKEN) return;
  for (const id of adminIds(env)) await say(env, id, text, extra, fetchImpl).catch(() => {});
}

// Розбирає xlsx і оновлює розклад. Повертає текст звіту для адміністратора.
export async function importSchedule(env, files) {
  const { groups, warnings } = await buildSchedule(files);
  const res = await ingestSchedule(env, { groups, files: files.map((f) => f.name) });
  const dates = [...new Set(Object.values(groups).flatMap((g) => Object.keys(g.days)))].sort();
  if (!res.rows) return `У «${files.map((f) => f.name).join('», «')}» не знайшов жодної пари. Це точно розклад занять?`;
  return [
    `Розклад оновлено: ${Object.keys(groups).length} груп, ${res.rows} пар.`,
    `Дні: ${dates.map(ddmm).join(', ')}.`,
    warnings.length ? `\nНа що звернути увагу (${warnings.length}):\n${warnings.slice(0, 5).map((w) => `• ${w}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');
}

async function download(env, fileId, fetchImpl) {
  const info = await call(env.ADMIN_BOT_TOKEN, 'getFile', { file_id: fileId }, fetchImpl);
  if (!info.data?.ok) throw new Error(info.data?.description || 'Telegram не віддав файл');
  const res = await fetchImpl(`https://api.telegram.org/file/bot${env.ADMIN_BOT_TOKEN}/${info.data.result.file_path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
}

export async function handleAdminUpdate(env, update, { fetchImpl = fetch } = {}) {
  const msg = update.message;
  if (!msg || msg.chat?.type !== 'private') return;
  const chat = msg.chat.id;
  if (!adminIds(env).includes(msg.from?.id)) return say(env, chat, 'Цей бот лише для адміністрації коледжу. Розклад для студентів — у @ofcct_bot.', {}, fetchImpl);

  const doc = msg.document;
  if (doc) {
    if (!/\.xlsx$/i.test(doc.file_name || '')) return say(env, chat, 'Приймаю лише файли розкладу у форматі .xlsx.', {}, fetchImpl);
    try {
      const data = await download(env, doc.file_id, fetchImpl);
      const report = await importSchedule(env, [{ name: doc.file_name, data }]);
      await env.DB.prepare('INSERT OR REPLACE INTO files (file_id, file_unique, name, from_chat, created_at, downloaded_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(doc.file_id, doc.file_unique_id, doc.file_name, String(msg.from.id), new Date().toISOString(), new Date().toISOString()).run();
      return say(env, chat, `«${doc.file_name}»\n${report}`, {}, fetchImpl);
    } catch (e) {
      console.error(e);
      return say(env, chat, `Не вдалося прочитати «${doc.file_name}»: ${e.message}`, {}, fetchImpl);
    }
  }

  // Відповідь на звернення: адміністратор відповідає (reply) на повідомлення бота зі зверненням.
  const ref = /№(\d+)/.exec(msg.reply_to_message?.text || '');
  if (ref && msg.text) {
    const item = await env.DB.prepare('SELECT user_id FROM feedback WHERE id = ?').bind(Number(ref[1])).first();
    if (!item) return say(env, chat, 'Звернення не знайдено.', {}, fetchImpl);
    await env.DB.prepare("UPDATE feedback SET status = 'answered', answer = ? WHERE id = ?").bind(msg.text.slice(0, 2000), Number(ref[1])).run();
    await env.DB.prepare('INSERT INTO outbox (user_id, text, created_at) VALUES (?, ?, ?)').bind(item.user_id, `Відповідь на ваше звернення:\n${msg.text.slice(0, 2000)}`, new Date().toISOString()).run();
    await flushOutbox(env, { fetchImpl, limit: 5 });
    return say(env, chat, 'Відповідь надіслано студенту.', {}, fetchImpl);
  }

  if (/^\/stats/.test(msg.text || '')) {
    const s = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM users WHERE preferred_group IS NOT NULL) AS grouped, (SELECT COUNT(*) FROM pins) AS pins, (SELECT COUNT(*) FROM feedback WHERE status <> \'answered\') AS open').first();
    return say(env, chat, `Користувачів: ${s.users}, з обраною групою: ${s.grouped}.\nЗакріплена «наступна пара»: ${s.pins}.\nЗвернень без відповіді: ${s.open}.`, panelButton(env), fetchImpl);
  }
  return say(env, chat, [
    'Що я вмію:',
    '• Перешліть сюди файли розкладу (.xlsx) з каналу — розклад у застосунку оновиться одразу.',
    '• Звернення студентів приходять сюди. Щоб відповісти, зробіть «Відповісти» на повідомлення.',
    '• Заміни, дзвінки, новини, розділи — в адмін-панелі.',
    '• /stats — коротка статистика.',
  ].join('\n'), panelButton(env), fetchImpl);
}

export function notifyFeedback(env, id, name, text, fetchImpl = fetch) {
  return notifyAdmins(env, `Звернення №${id} від ${name || 'студента'}:\n\n${text}\n\nЩоб відповісти, зробіть «Відповісти» на це повідомлення.`, {}, fetchImpl);
}

// Канал розкладу опублікував нові xlsx, яких ще немає: просимо адміністратора переслати їх (раз на публікацію).
export async function pingNewScheduleFiles(env, { fetchImpl = fetch, now = Date.now() } = {}) {
  if (!env.ADMIN_BOT_TOKEN) return 0;
  const since = new Date(now - 3 * 86400000).toISOString();
  const posts = (await env.DB.prepare("SELECT external_id, body, url FROM posts WHERE external_id LIKE 'tg:okkt_odeku:docs:%' AND created_at >= ? AND external_id NOT IN (SELECT key FROM kv WHERE key LIKE 'tg:%')").bind(since).all()).results;
  const have = new Set((await env.DB.prepare('SELECT name FROM files').all()).results.map((r) => r.name));
  let pinged = 0;
  for (const p of posts) {
    const missing = p.body.split('\n').filter((n) => /\.xlsx$/i.test(n) && !have.has(n));
    if (missing.length) {
      await notifyAdmins(env, `У каналі нові файли розкладу:\n${missing.map((n) => `• ${n}`).join('\n')}\n\nВідкрийте публікацію, виділіть файли й перешліть їх сюди. Розклад оновиться сам.`,
        { reply_markup: { inline_keyboard: [[{ text: 'Відкрити в каналі', url: p.url }]] } }, fetchImpl);
      pinged++;
    }
    await env.DB.prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)').bind(p.external_id, 'pinged').run();
  }
  return pinged;
}
