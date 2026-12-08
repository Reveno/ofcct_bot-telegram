// Разове оновлення з каналів: node dev/sync_channels.js [--db dev/real.db] [--pages 2]
import { fileURLToPath } from 'node:url';
import { syncChannels } from '../src/channels.js';
import { openDb } from './d1.js';

const args = process.argv.slice(2);
const take = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const dbFile = take('--db') || fileURLToPath(new URL('./real.db', import.meta.url));
const pages = Number(take('--pages')) || 1;
console.log(await syncChannels({ DB: openDb(dbFile) }, { pages }));
