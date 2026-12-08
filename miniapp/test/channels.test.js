import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../dev/d1.js';
import { decode, parseChannelPage, syncChannels, toPosts } from '../src/channels.js';
import worker from '../src/worker.js';

const CDN = 'https://cdn4.telesco.pe/file/abc.jpg';

// Розмітка повторює структуру t.me/s/<канал>; тексти вигадані.
function message(chan, id, time, { text, photo, doc } = {}) {
  return `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message js-widget_message" data-post="${chan}/${id}">
    <div class="tgme_widget_message_bubble">
    ${photo ? `<a class="tgme_widget_message_photo_wrap 123" href="https://t.me/${chan}/${id}" style="width:752px;background-image:url('${photo}')"></a>` : ''}
    ${doc ? `<a class="tgme_widget_message_document_wrap"><div class="tgme_widget_message_document"><div class="tgme_widget_message_document_title" dir="auto">${doc}</div></div></a>` : ''}
    ${text ? `<div class="tgme_widget_message_text js-message_text" dir="auto">${text}</div>` : ''}
    <a class="tgme_widget_message_date" href="https://t.me/${chan}/${id}"><time datetime="${time}" class="time">11:18</time></a>
    </div></div></div>`;
}
const page = (title, ...messages) => `<html><div class="tgme_channel_info_header_title"><span dir="auto">${title}</span></div>${messages.join('\n')}</html>`;
const news = { name: 'news_ch', category: 'news' };
const sched = { name: 'sched_ch', category: 'schedule' };

test('decode: числові та іменовані сутності', () => {
  assert.equal(decode('Зима&#33; A&amp;B &#x41; &quot;x&quot; &unknown;'), 'Зима! A&B A "x" &unknown;');
});

test('текст, посилання і чужі зображення', () => {
  const html = page('Новини коледжу',
    message('news_ch', 10, '2026-12-04T09:41:00+00:00', {
      text: 'Заголовок&#33;<br/>Рядок <i class="emoji"><b>🌹</b></i> з <a href="https://example.com/a?x=1&amp;y=2">посиланням</a> і <a href="?q=%23tag">#tag</a>',
      photo: 'https://evil.example/pic.jpg',
    }));
  const { title, messages } = parseChannelPage(html, 'news_ch');
  assert.equal(title, 'Новини коледжу');
  assert.equal(messages[0].text, 'Заголовок!\nРядок 🌹 з посиланням і #tag');
  assert.deepEqual(messages[0].links, ['https://example.com/a?x=1&y=2']);
  assert.deepEqual(messages[0].images, [], 'зображення лише з CDN Telegram');
  const [post] = toPosts(messages, news, title);
  assert.equal(post.title, 'Заголовок!');
  assert.equal(post.url, 'https://example.com/a?x=1&y=2');
});

test('альбом: фото без підпису приєднуються до публікації з текстом', () => {
  const t = (s) => `2026-12-04T09:41:${s}+00:00`;
  const html = page('N',
    message('news_ch', 20, t('00'), { photo: CDN }),
    message('news_ch', 21, t('01'), { photo: CDN, text: 'Підпис альбому' }),
    message('news_ch', 22, t('02'), { photo: CDN }),
    message('news_ch', 30, '2026-12-05T09:00:00+00:00', { photo: CDN }));
  const posts = toPosts(parseChannelPage(html, 'news_ch').messages, news, 'N');
  assert.equal(posts.length, 1, 'самотнє фото без тексту не стає новиною');
  assert.equal(posts[0].images.length, 3);
});

test('файли розкладу, що йдуть підряд, об’єднуються в одну публікацію', () => {
  const html = page('S',
    message('sched_ch', 1, '2026-12-05T11:18:00+00:00', { doc: '15т Розклад 2к.xlsx' }),
    message('sched_ch', 2, '2026-12-05T11:18:30+00:00', { doc: '15т Розклад 3к.xlsx' }),
    message('sched_ch', 3, '2026-12-05T11:19:00+00:00', { doc: '15т Розклад 4к.xlsx' }),
    message('sched_ch', 4, '2026-12-05T15:00:00+00:00', { doc: 'Розклад на 12.12. субота.xlsx' }));
  const posts = toPosts(parseChannelPage(html, 'sched_ch').messages, sched, 'S');
  assert.deepEqual(posts.map((p) => p.title), ['Розклад: нові файли (3)', 'Файл: Розклад на 12.12. субота.xlsx']);
  assert.equal(posts[0].body.split('\n').length, 3);
  assert.equal(posts[1].url, 'https://t.me/sched_ch/4');
});

function fakeFetch(pages) {
  return async (url) => {
    const name = new URL(url).pathname.split('/').pop();
    if (!(name in pages)) return { ok: false, status: 404, text: async () => '' };
    return { ok: true, status: 200, text: async () => pages[name]() };
  };
}

test('синхронізація: без дублів, редагування оновлює, сповіщення лише про свіже, помилка не зупиняє інші канали', async () => {
  const DB = openDb();
  DB.raw.exec("INSERT INTO users (user_id, first_name, news_on) VALUES (1, 'A', 1), (2, 'B', 0)");
  const now = Date.parse('2026-12-05T12:00:00Z');
  let body = 'Нова новина';
  const pages = {
    news_ch: () => page('Новини',
      message('news_ch', 1, '2026-12-01T10:00:00+00:00', { text: 'Стара новина' }),
      message('news_ch', 2, '2026-12-05T11:00:00+00:00', { text: body })),
  };
  const channels = [news, { name: 'broken', category: 'news' }];
  const report = await syncChannels({ DB }, { fetchImpl: fakeFetch(pages), now, channels });
  assert.deepEqual(report.map((r) => [r.channel, r.added, Boolean(r.error)]), [['news_ch', 2, false], ['broken', 0, true]]);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1, 'сповіщення лише для підписаного й лише про свіже');

  body = 'Нова новина (виправлено)';
  const again = await syncChannels({ DB }, { fetchImpl: fakeFetch(pages), now, channels: [news] });
  assert.equal(again[0].added, 0);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS n FROM posts').get().n, 2);
  assert.equal(DB.raw.prepare('SELECT title FROM posts WHERE external_id = ?').get('tg:news_ch:2').title, 'Нова новина (виправлено)');
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
});

test('оголошення про дзвінки з каналу розкладу з’являється в /me', async () => {
  const DB = openDb();
  DB.raw.exec("INSERT INTO posts (source, category, title, body, created_at, external_id) VALUES ('telegram', 'schedule', 'Розклад дзвінків на сьогодні', '1 пара 08:55-10:00', '2026-12-05T08:00:00+00:00', 'x1'), ('telegram', 'schedule', 'Розклад дзвінків на вересень', 'стара', '2026-09-01T08:00:00+00:00', 'x2')");
  const call = async (now) => (await worker.fetch(new Request('http://x/api/me'), { DB, DEV_USER: '1', DEV_NOW: now })).json();
  assert.equal((await call('2026-12-05T09:00:00Z')).bells_notice.body, '1 пара 08:55-10:00');
  assert.equal((await call('2026-12-20T09:00:00Z')).bells_notice, null, 'через 2 доби заміна дзвінків уже неактуальна');
});
