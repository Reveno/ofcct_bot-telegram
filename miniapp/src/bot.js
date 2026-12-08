// Студентський бот: черга сповіщень і кнопка застосунку. Усе адміністративне — у src/adminbot.js.
const API = (token, method) => `https://api.telegram.org/bot${token}/${method}`;

export async function call(token, method, body, fetchImpl = fetch) {
  const res = await fetchImpl(API(token, method), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

export const tg = (env, method, body, fetchImpl = fetch) => call(env.BOT_TOKEN, method, body, fetchImpl);

// Надсилає до `limit` сповіщень із черги. Заблокований бот (403) — позначаємо як надіслане, щоб не повторювати.
export async function flushOutbox(env, { fetchImpl = fetch, limit = 25, now = Date.now() } = {}) {
  if (!env.BOT_TOKEN) return { sent: 0, skipped: 'BOT_TOKEN не задано' };
  const rows = (await env.DB.prepare('SELECT id, user_id, text FROM outbox WHERE sent_at IS NULL ORDER BY id LIMIT ?').bind(limit).all()).results;
  let sent = 0;
  for (const r of rows) {
    const { status } = await tg(env, 'sendMessage', { chat_id: r.user_id, text: r.text.slice(0, 4000), disable_web_page_preview: true }, fetchImpl);
    if (status === 429) break;
    if (status === 200 || status === 400 || status === 403) {
      await env.DB.prepare('UPDATE outbox SET sent_at = ? WHERE id = ?').bind(new Date(now).toISOString(), r.id).run();
      sent += status === 200;
    }
  }
  return { sent };
}

// Вебхук студентського бота: лише /start і кнопка застосунку.
export async function handleUpdate(env, update, { fetchImpl = fetch } = {}) {
  const msg = update.message;
  if (!msg || msg.chat?.type !== 'private') return;
  const app = env.WEBAPP_URL ? { reply_markup: { inline_keyboard: [[{ text: 'Відкрити розклад', web_app: { url: env.WEBAPP_URL } }]] } } : {};
  const text = /^\/start/.test(msg.text || '')
    ? 'Розклад вашої групи, заміни, дзвінки та новини коледжу — у застосунку. Сюди бот пише про заміни й нагадує про пари.'
    : 'Відкрийте застосунок кнопкою нижче. Питання адміністрації можна написати в застосунку, розділ «Ще».';
  return tg(env, 'sendMessage', { chat_id: msg.chat.id, text, ...app }, fetchImpl);
}
