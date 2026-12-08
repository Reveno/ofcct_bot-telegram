# Публікація на Cloudflare (безкоштовно)

1. `npm i -g wrangler` і `wrangler login`.
2. `wrangler d1 create college` → вставте `database_id` у `wrangler.toml`.
3. `wrangler d1 execute college --remote --file=schema.sql`
4. Перенесіть розклад: `node dev/export_sql.js` (див. нижче) і `wrangler d1 execute college --remote --file=data/seed.sql`.
5. Секрети: `wrangler secret put BOT_TOKEN`, `wrangler secret put WEBHOOK_SECRET` (будь-який довгий випадковий рядок).
6. У `wrangler.toml` заповніть `ADMIN_IDS` та `WEBAPP_URL`, потім `wrangler deploy`.
7. Вебхук бота (виконати один раз; підставте свої значення):
   `https://api.telegram.org/bot<TOKEN>/setWebhook?url=<WEBAPP_URL>/bot&secret_token=<WEBHOOK_SECRET>&allowed_updates=["message","channel_post"]`
8. У @BotFather: Menu Button → URL застосунку.

Файли розкладу: надішліть xlsx боту в приват (від адміністратора) або додайте бота адміном у канал.
Потім локально: `BOT_TOKEN=... node dev/fetch_files.js --db <копія бази>` → файли в `data/inbox/`.
Cron кожні 10 хв сам читає канали й розсилає сповіщення.
