// Автоматичний прийом публікацій з відкритих Telegram-каналів через їхню публічну веб-сторінку t.me/s/<канал>.
// Працює без входу в акаунт і без прав адміністратора каналу. Читаємо лише відкритий текст, посилання та фото.

export const CHANNELS = [
  { name: 'okkt_odeku', category: 'schedule' }, // розклад, дзвінки, файли розкладу
  { name: 'ofkkt_vstup', category: 'news' }, // новини та вступ
];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const ANNOUNCEMENT = /оголошенн|увага|важливо|нагадуємо/i;
const IMAGE_HOST = /^https:\/\/cdn\d*\.(telesco\.pe|cdn-telegram\.org)\//;
const DOC_GAP_MS = 30 * 60 * 1000;
const ALBUM_GAP_MS = 60 * 1000;
const NOTIFY_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const htmlToText = (html) => decode(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''));
const clean = (s) => s.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// Розбирає одну сторінку каналу. Повертає назву каналу та повідомлення, відсортовані за id.
export function parseChannelPage(html, channel) {
  const titleMatch = /tgme_channel_info_header_title"[^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>/.exec(html);
  const title = titleMatch ? clean(htmlToText(titleMatch[1])) : channel;
  const messages = [];
  for (const chunk of html.split('tgme_widget_message_wrap').slice(1)) {
    const idMatch = /data-post="[^"/]+\/(\d+)"/.exec(chunk);
    const time = /<time[^>]*datetime="([^"]+)"/.exec(chunk);
    if (!idMatch || !time) continue;
    const textMatch = /class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(chunk);
    const links = [];
    if (textMatch) {
      for (const m of textMatch[1].matchAll(/<a [^>]*href="([^"]+)"/g)) {
        const href = decode(m[1]);
        if (/^https:\/\//i.test(href) && !href.includes('?q=%23')) links.push(href);
      }
    }
    const images = [...chunk.matchAll(/tgme_widget_message_photo_wrap[^>]*background-image:url\('([^']+)'\)/g)]
      .map((m) => decode(m[1])).filter((u) => IMAGE_HOST.test(u));
    const doc = /tgme_widget_message_document_title[^>]*>([\s\S]*?)<\/div>/.exec(chunk);
    messages.push({
      id: Number(idMatch[1]),
      date: new Date(time[1]).toISOString(),
      text: textMatch ? clean(htmlToText(textMatch[1])) : '',
      links,
      images,
      document: doc ? clean(htmlToText(doc[1])) : '',
      url: `https://t.me/${channel}/${idMatch[1]}`,
    });
  }
  messages.sort((a, b) => a.id - b.id);
  return { title, messages };
}

function postFromText(m, cfg, label) {
  const lines = m.text.split('\n');
  const first = lines[0].trim();
  const short = first.length <= 90;
  const title = short ? first : `${first.slice(0, 87).trimEnd()}…`;
  let body = short ? clean(lines.slice(1).join('\n')) : m.text;
  if (m.document) body = clean(`${body}\n\nФайл: ${m.document}`);
  return {
    external_id: `tg:${cfg.name}:${m.id}`,
    source: 'telegram',
    source_label: label,
    category: cfg.category === 'news' && ANNOUNCEMENT.test(m.text) ? 'announcement' : cfg.category,
    title,
    body: body || title,
    url: m.links[0] || m.url,
    images: m.images.slice(0, 6),
    created_at: m.date,
  };
}

// Перетворює повідомлення на публікації: альбоми склеюються з підписом, послідовні файли об'єднуються в одну публікацію.
export function toPosts(messages, cfg, label) {
  const posts = [];
  let docs = null;
  let lastText = null; // остання публікація з текстом: до неї додаємо фото з альбому
  const flushDocs = () => {
    if (!docs) return;
    const n = docs.names.length;
    posts.push({
      external_id: `tg:${cfg.name}:docs:${docs.firstId}`,
      source: 'telegram',
      source_label: label,
      category: cfg.category,
      title: n === 1 ? `Файл: ${docs.names[0]}` : `${cfg.category === 'schedule' ? 'Розклад: нові файли' : 'Нові файли'} (${n})`,
      body: docs.names.join('\n'),
      url: docs.url,
      images: [],
      created_at: docs.date,
    });
    docs = null;
  };
  let pending = []; // фото без підпису, що йдуть перед повідомленням з текстом
  for (const m of messages) {
    const time = Date.parse(m.date);
    if (m.text) {
      flushDocs();
      const post = postFromText(m, cfg, label);
      const near = pending.filter((p) => m.id - p.id <= pending.length && time - Date.parse(p.date) <= ALBUM_GAP_MS);
      post.images = [...near.flatMap((p) => p.images), ...post.images].slice(0, 6);
      pending = [];
      lastText = { post, lastId: m.id, time };
      posts.push(post);
    } else if (m.document && !m.images.length) {
      pending = [];
      if (docs && time - docs.time <= DOC_GAP_MS) {
        if (!docs.names.includes(m.document)) docs.names.push(m.document);
        docs.time = time;
      } else {
        flushDocs();
        docs = { firstId: m.id, names: [m.document], url: m.url, date: m.date, time };
      }
    } else if (m.images.length) {
      flushDocs();
      if (lastText && m.id === lastText.lastId + 1 && time - lastText.time <= ALBUM_GAP_MS) {
        lastText.post.images = [...lastText.post.images, ...m.images].slice(0, 6);
        lastText.lastId = m.id;
      } else {
        pending.push(m);
      }
    }
  }
  flushDocs();
  return posts;
}

async function getPage(fetchImpl, url) {
  const res = await fetchImpl(url, {
    headers: { 'user-agent': 'college-miniapp/0.1 (reads public college channels)' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  if (html.length > 3_000_000) throw new Error('занадто велика відповідь');
  return html;
}

async function savePost(env, p, now) {
  const existed = await env.DB.prepare('SELECT 1 AS x FROM posts WHERE external_id = ?').bind(p.external_id).first();
  await env.DB.prepare(
    `INSERT INTO posts (source, source_label, category, external_id, title, body, url, images, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(external_id) DO UPDATE SET title = excluded.title, body = excluded.body, url = excluded.url, images = excluded.images`,
  ).bind(p.source, p.source_label, p.category, p.external_id, p.title, p.body, p.url, JSON.stringify(p.images), p.created_at).run();
  if (existed) return false;
  // Сповіщаємо лише про свіжі публікації, щоб перший запуск не засипав усіх старими новинами.
  if (now - Date.parse(p.created_at) <= NOTIFY_MAX_AGE_MS) {
    const users = (await env.DB.prepare('SELECT user_id FROM users WHERE news_on = 1').all()).results;
    for (const u of users) {
      await env.DB.prepare('INSERT OR IGNORE INTO outbox (user_id, text, dedupe_key, created_at) VALUES (?, ?, ?, ?)')
        .bind(u.user_id, `${p.title}\n${p.url}`, `post:${p.external_id}:${u.user_id}`, new Date(now).toISOString()).run();
    }
  }
  return true;
}

// pages: скільки сторінок (по ~20 публікацій) прочитати. Для регулярного оновлення досить 1.
export async function syncChannels(env, { fetchImpl = fetch, now = Date.now(), pages = 1, channels = CHANNELS } = {}) {
  const report = [];
  for (const cfg of channels) {
    let added = 0;
    let error = '';
    try {
      let url = `https://t.me/s/${cfg.name}`;
      for (let page = 0; page < pages; page++) {
        const { title, messages } = parseChannelPage(await getPage(fetchImpl, url), cfg.name);
        for (const post of toPosts(messages, cfg, title)) added += Number(await savePost(env, post, now));
        if (!messages.length) break;
        url = `https://t.me/s/${cfg.name}?before=${messages[0].id}`;
      }
    } catch (e) {
      error = String(e.message || e).slice(0, 200);
    }
    await env.DB.prepare(
      `INSERT INTO sync_state (channel, last_run, added, error) VALUES (?, ?, ?, ?)
       ON CONFLICT(channel) DO UPDATE SET last_run = excluded.last_run, added = excluded.added, error = excluded.error`,
    ).bind(cfg.name, new Date(now).toISOString(), added, error).run();
    report.push({ channel: cfg.name, added, error });
  }
  return report;
}
