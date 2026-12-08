import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../dev/d1.js';
import { flushOutbox, handleUpdate } from '../src/bot.js';
import worker from '../src/worker.js';

function recorder(statusFor = () => 200) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ method: url.split('/').pop(), body });
    return { status: statusFor(body), json: async () => ({ ok: true }) };
  };
  return { calls, fetchImpl };
}

test('черга сповіщень: надсилається, заблокований бот не повторюється, без токена нічого не робить', async () => {
  const DB = openDb();
  DB.raw.exec("INSERT INTO outbox (user_id, text, created_at) VALUES (1, 'a', 'x'), (2, 'b', 'x'), (3, 'c', 'x')");
  assert.equal((await flushOutbox({ DB }, {})).skipped !== undefined, true);
  const { calls, fetchImpl } = recorder((b) => (b.chat_id === 2 ? 403 : 200));
  const env = { DB, BOT_TOKEN: 't' };
  assert.equal((await flushOutbox(env, { fetchImpl })).sent, 2);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM outbox WHERE sent_at IS NULL').get().n, 0);
  await flushOutbox(env, { fetchImpl });
  assert.equal(calls.length, 3);
});

test('студентський бот: лише кнопка застосунку, файли не приймає', async () => {
  const DB = openDb();
  const { calls, fetchImpl } = recorder();
  const env = { DB, BOT_TOKEN: 't', ADMIN_IDS: '7', WEBAPP_URL: 'https://app.example' };
  await handleUpdate(env, { message: { chat: { id: 7, type: 'private' }, from: { id: 7 }, text: '/start' } }, { fetchImpl });
  await handleUpdate(env, { message: { chat: { id: 7, type: 'private' }, from: { id: 7 }, document: { file_id: 'f', file_name: 'a.xlsx' } } }, { fetchImpl });
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM files').get().n, 0);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.reply_markup.inline_keyboard[0][0].web_app.url, 'https://app.example');
});

test('вебхук вимагає секрет', async () => {
  const DB = openDb();
  const env = { DB, WEBHOOK_SECRET: 's', ASSETS: { fetch: () => new Response('x') } };
  const post = (h) => worker.fetch(new Request('http://x/bot', { method: 'POST', headers: h, body: '{}' }), env);
  assert.equal((await post({})).status, 403);
  assert.equal((await post({ 'x-telegram-bot-api-secret-token': 'bad' })).status, 403);
  assert.equal((await post({ 'x-telegram-bot-api-secret-token': 's' })).status, 200);
});
