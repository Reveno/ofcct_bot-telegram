// Перевірка Telegram WebApp initData:
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
const enc = new TextEncoder();
const MAX_AGE_SECONDS = 24 * 60 * 60;

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
}

export async function verifyInitData(initData, botToken, nowSeconds = Date.now() / 1000) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const check = [...params].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = await hmac(enc.encode('WebAppData'), botToken);
  const expected = [...(await hmac(secret, check))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (expected.length !== hash.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ hash.charCodeAt(i);
  if (diff !== 0) return null;
  if (nowSeconds - Number(params.get('auth_date')) > MAX_AGE_SECONDS) return null;
  try {
    const user = JSON.parse(params.get('user'));
    return Number.isInteger(user?.id) ? user : null;
  } catch {
    return null;
  }
}
