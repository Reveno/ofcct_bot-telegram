// Погода в Одесі для головного екрана: Open-Meteo (без ключа), кеш у kv на 20 хвилин.
const SOURCE = 'https://api.open-meteo.com/v1/forecast?latitude=46.4825&longitude=30.7233'
  + '&current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m'
  + '&hourly=temperature_2m,precipitation_probability,weather_code'
  + '&timezone=Europe%2FKyiv&forecast_days=2&wind_speed_unit=ms';
const FRESH = 20 * 60 * 1000;

// Коди WMO → спокійні категорії, під які є оформлення картки.
export function kindOf(code) {
  if (code === 0 || code === 1) return 'clear';
  if (code === 2) return 'partly';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  if (code >= 51 && code <= 82) return 'rain';
  return 'cloudy';
}
const LABELS = { clear: 'ясно', partly: 'мінлива хмарність', cloudy: 'хмарно', fog: 'туман', rain: 'дощ', snow: 'сніг', storm: 'гроза' };
const DRIZZLE = new Set([51, 53, 55, 56, 57]);

export function shape(raw) {
  const c = raw.current;
  const kind = kindOf(c.weather_code);
  return {
    temp: Math.round(c.temperature_2m),
    feels: Math.round(c.apparent_temperature),
    wind: Math.round(c.wind_speed_10m),
    day: c.is_day === 1,
    kind,
    label: DRIZZLE.has(c.weather_code) ? 'мряка' : LABELS[kind],
    drizzle: DRIZZLE.has(c.weather_code),
    at: c.time,
    hours: raw.hourly.time.map((t, i) => ({
      t, // "2026-12-08T14:00" за київським часом
      temp: Math.round(raw.hourly.temperature_2m[i]),
      p: raw.hourly.precipitation_probability[i] ?? 0,
      kind: kindOf(raw.hourly.weather_code[i]),
    })),
  };
}

export async function getWeather(env, { fetchImpl = fetch, now = Date.now() } = {}) {
  const row = await env.DB.prepare("SELECT value FROM kv WHERE key = 'weather'").first();
  const cached = row ? JSON.parse(row.value) : null;
  if (cached && now - cached.fetched < FRESH) return cached.data;
  try {
    const res = await fetchImpl(SOURCE, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = shape(await res.json());
    await env.DB.prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('weather', ?)").bind(JSON.stringify({ fetched: now, data })).run();
    return data;
  } catch (e) {
    console.error('погода:', e.message);
    // Старі дані кращі за порожню картку, але не старші за 3 години.
    return cached && now - cached.fetched < 3 * 3600 * 1000 ? cached.data : null;
  }
}
