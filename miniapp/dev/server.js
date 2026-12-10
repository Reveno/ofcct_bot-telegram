// Локальний запуск: node dev/server.js  →  http://127.0.0.1:8787
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import worker from '../src/worker.js';
import { openDb } from './d1.js';
import { seed } from './seed.js';

const flag = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const REAL = process.argv.includes('--real'); // реальний розклад з dev/real.db замість демо
const PORT = Number(flag('port') || process.env.PORT) || 8787;
const files = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
  '/logo.jpg': ['logo.jpg', 'image/jpeg'],
  '/sky.js': ['sky.js', 'text/javascript'],
  '/festive.js': ['festive.js', 'text/javascript'],
  '/shelters.js': ['shelters.js', 'text/javascript'],
  '/demo': ['./weather-demo.html', 'text/html', 'dev'], // усі варіанти погоди на картці
  '/admin/': ['admin/index.html', 'text/html'],
};

const db = openDb(fileURLToPath(new URL(REAL ? './real.db' : './local.db', import.meta.url)));
if (!REAL) seed(db);

const env = {
  DB: db,
  DEV_USER: '1', // вхід без Telegram: тому сервер слухає тільки 127.0.0.1
  DEV_NOW: flag('now'), // напр. --now=2026-12-03T08:40:00Z: показувати застосунок так, ніби зараз цей момент
  ASSETS: {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      const icon = /^\/wx\/[a-z-]+\.svg$/.test(path) && [path.slice(1), 'image/svg+xml'];
      const file = files[path] || icon;
      if (!file) return new Response('Not found', { status: 404 });
      const data = await readFile(new URL(file[2] ? file[0] : `../public/${file[0]}`, import.meta.url));
      return new Response(data, { headers: { 'content-type': `${file[1]}; charset=utf-8`, 'cache-control': 'no-store' } });
    },
  },
};

// --sync: підтягувати нові публікації з каналів кожні 10 хвилин (у Cloudflare це робитиме cron)
if (process.argv.includes('--sync')) {
  const { syncChannels } = await import('../src/channels.js');
  const tick = () => syncChannels(env, { pages: 1 }).then((r) => console.log('канали:', JSON.stringify(r))).catch((e) => console.error(e));
  tick();
  setInterval(tick, 10 * 60 * 1000);
}

createServer(async (req, res) => {
  try {
    // Захист від DNS rebinding та запитів з чужих сайтів.
    const hosts = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];
    const origin = req.headers.origin;
    if (!hosts.includes(req.headers.host) || (origin && !hosts.some((h) => origin === `http://${h}`))) {
      res.writeHead(403).end();
      return;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 100_000) {
        res.writeHead(413).end();
        return;
      }
      chunks.push(chunk);
    }
    const request = new Request(`http://${req.headers.host}${req.url}`, {
      method: req.method,
      headers: req.headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
    });
    const response = await worker.fetch(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    console.error(e);
    res.writeHead(500).end();
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Міні-застосунок: http://127.0.0.1:${PORT}`));
