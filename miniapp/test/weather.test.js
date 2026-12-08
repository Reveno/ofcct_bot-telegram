import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../dev/d1.js';
import { getWeather, kindOf } from '../src/weather.js';

const sample = {
  current: { time: '2026-12-08T14:00', temperature_2m: 4.4, apparent_temperature: 0.6, weather_code: 61, is_day: 1, wind_speed_10m: 6.2 },
  hourly: { time: ['2026-12-08T14:00', '2026-12-08T15:00'], temperature_2m: [4.4, 3.9], precipitation_probability: [80, 30], weather_code: [61, 3] },
};

test('коди погоди → категорії оформлення', () => {
  assert.deepEqual([0, 2, 3, 45, 53, 63, 81, 73, 86, 95].map(kindOf), ['clear', 'partly', 'cloudy', 'fog', 'rain', 'rain', 'rain', 'snow', 'snow', 'storm']);
});

test('погода: один запит на 20 хвилин, при збої — збережене', async () => {
  const DB = openDb(':memory:');
  let calls = 0;
  const ok = async () => { calls++; return new Response(JSON.stringify(sample)); };
  const w = await getWeather({ DB }, { fetchImpl: ok, now: 1_000_000 });
  assert.equal(w.temp, 4);
  assert.equal(w.kind, 'rain');
  assert.equal(w.label, 'дощ');
  assert.deepEqual(w.hours[1], { t: '2026-12-08T15:00', temp: 4, p: 30, kind: 'cloudy' });
  await getWeather({ DB }, { fetchImpl: ok, now: 1_000_000 + 60_000 });
  assert.equal(calls, 1, 'кеш');
  const down = async () => new Response('', { status: 503 });
  assert.equal((await getWeather({ DB }, { fetchImpl: down, now: 1_000_000 + 30 * 60_000 })).temp, 4, 'старі дані');
  assert.equal(await getWeather({ DB }, { fetchImpl: down, now: 1_000_000 + 4 * 3600_000 }), null, 'занадто старі');
});
