"""Переносить дані старого бота з PostgreSQL (Railway) у Mini App.

Рядок підключення береться зі змінної середовища OLD_DATABASE_URL і ніде не друкується.
Результат: data/railway.sql (для `wrangler d1 execute ... --file`) і, з --local, запис у dev/real.db.
    python tools/import_railway.py [--local]
"""
import asyncio
import os
import sqlite3
import sys
from pathlib import Path

import asyncpg

ROOT = Path(__file__).resolve().parent.parent
DAYS = {"понеділок": 1, "вівторок": 2, "середа": 3, "четвер": 4, "пʼятниця": 5, "п'ятниця": 5, "субота": 6}


def lit(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return str(int(v))
    return "'" + str(v).replace("'", "''") + "'"


async def fetch(conn, sql):
    try:
        return [dict(r) for r in await conn.fetch(sql)]
    except asyncpg.UndefinedTableError:
        return []


async def main():
    url = os.environ.get("OLD_DATABASE_URL")
    if not url:
        sys.exit("Задайте OLD_DATABASE_URL.")
    conn = await asyncpg.connect(url, timeout=20)
    rows = {}
    rows["users"] = [
        {"user_id": u["user_id"], "first_name": u.get("username") or "", "preferred_group": u.get("preferred_group"),
         "news_on": int(u.get("subscribed") or 0), "reminder_on": 0}
        for u in await fetch(conn, "SELECT * FROM users")
    ]
    rows["faq"] = [{"question": f["question"], "answer": f["answer"]} for f in await fetch(conn, "SELECT * FROM faq ORDER BY order_index, id")]
    rows["links"] = [{"title": l["title"], "url": l["url"]} for l in await fetch(conn, "SELECT * FROM social_links ORDER BY sort_order, id")]
    rows["consultations"] = [
        {"day_of_week": c["day_of_week"], "time": c["time"], "teacher": c["teacher"], "room": c["room"],
         "subject": " · ".join(x for x in (c.get("commission"), c.get("subject")) if x) or "Консультація"}
        for c in await fetch(conn, "SELECT * FROM consultation_slots ORDER BY sort_order, id")
    ]
    rows["feedback"] = [
        {"user_id": f["user_id"], "text": f["text"], "status": "answered" if f.get("answered") else "read",
         "created_at": (f["created_at"].isoformat() + "Z") if f.get("created_at") else "1970-01-01T00:00:00Z"}
        for f in await fetch(conn, "SELECT * FROM feedback ORDER BY id")
    ]
    rows["retakes"] = [{k: r.get(k) or "" for k in ("teacher", "subject", "date", "time", "room", "notes")} for r in await fetch(conn, "SELECT * FROM retakes ORDER BY id")]
    rows["courses"] = [{"title": c["title"], "description": c.get("description") or "", "sort": c.get("order_index") or 0} for c in await fetch(conn, "SELECT * FROM paid_courses")]
    rows["admission_faq"] = [{"question": a["question"], "answer": a["answer"], "date_text": a.get("date_text") or "", "sort": a.get("order_index") or 0} for a in await fetch(conn, "SELECT * FROM admission_faq")]
    rows["pages"] = [{"page_key": p["page_key"], "text": p.get("text") or ""} for p in await fetch(conn, "SELECT * FROM info_pages")]
    await conn.close()

    lines = []
    for table, items in rows.items():
        if table != "users":
            lines.append(f"DELETE FROM {table};")
        for r in items:
            cols = list(r)
            verb = "INSERT OR IGNORE" if table == "users" else "INSERT"
            lines.append(f"{verb} INTO {table} ({', '.join(cols)}) VALUES ({', '.join(lit(r[c]) for c in cols)});")
    out = ROOT / "data" / "railway.sql"
    out.parent.mkdir(exist_ok=True)
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print({t: len(v) for t, v in rows.items()}, "->", out)
    if "--local" in sys.argv:
        db = sqlite3.connect(ROOT / "dev" / "real.db")
        db.executescript((ROOT / "schema.sql").read_text(encoding="utf-8"))
        db.executescript(out.read_text(encoding="utf-8"))
        db.commit()
        print("записано в dev/real.db")


asyncio.run(main())
