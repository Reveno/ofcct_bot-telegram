"""Розбиває тижневі Excel-розклади коледжу по групах і днях.

Використання:
    python tools/split_schedule.py файл1.xlsx [файл2.xlsx ...] [--out data]

Результат (у теку --out, за замовчуванням data/):
    schedule.json          — групи -> дати -> пари (для міні-застосунку)
    schedule_by_group.md   — те саме у зручному для читання вигляді
Теку data/ не комітимо: там реальні прізвища викладачів.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path

from openpyxl import load_workbook

LESSON_TIMES = {
    0: ("08:55", "10:20"), 1: ("08:55", "10:20"), 2: ("10:30", "11:50"),
    3: ("12:20", "13:40"), 4: ("13:50", "15:10"), 5: ("15:20", "16:30"),
}
DAY_NAMES = ["Понеділок", "Вівторок", "Середа", "Четвер", "П'ятниця", "Субота", "Неділя"]
DAY_BY_LOWER = {n.lower().replace("’", "'"): i for i, n in enumerate(DAY_NAMES)}
DATE_RE = re.compile(r"^\s*(\d{1,2})\.(\d{1,2})\.(\d{2,4})")
COURSE_RE = re.compile(r"(\d)\s*курс", re.IGNORECASE)


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s.replace("\xa0", " ")).strip()


def as_date(v) -> str | None:
    if isinstance(v, dt.datetime):
        return v.date().isoformat()
    if isinstance(v, dt.date):
        return v.isoformat()
    if isinstance(v, str):
        m = DATE_RE.match(v)
        if m:
            d, mo, y = int(m[1]), int(m[2]), int(m[3])
            return dt.date(y + 2000 if y < 100 else y, mo, d).isoformat()
    return None


def as_pair(v) -> int | None:
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    return int(n) if n == int(n) and 0 <= n <= 5 else None


def parse_subject(text: str) -> dict:
    """«Предмет⏎Викладач», з підгрупами, приміткою (спец.мед.група) та уточненням у дужках."""
    lines = [norm(x) for x in str(text).split("\n") if norm(x)]
    subject, teacher, note = lines[0], "", ""
    rest = lines[1:]
    if rest and rest[0].startswith("("):
        m = re.match(r"^(\(.*?\))\s*(.*)$", rest[0])
        if m:
            subject += " " + m[1]
            rest[0] = m[2]
            rest = [x for x in rest if x]
    subgroups = [x for x in rest if "підгр" in x.lower()]
    if subgroups:
        teacher = "; ".join(subgroups)
    elif len(rest) == 1:
        teacher = rest[0]
    elif len(rest) >= 2:
        note, teacher = "; ".join(rest[:-1]), rest[-1]
    return {"subject": subject, "teacher": fix_teacher(teacher), "note": note}


def parse_room(v) -> str:
    if v is None or v == 0 or str(v).strip() in ("", "0"):
        return ""
    if isinstance(v, float) and v == int(v):
        v = int(v)
    parts = [norm(x) for x in str(v).split("\n") if norm(x) and set(norm(x)) != {"-"}]
    return " / ".join(parts)


FIXES_FILE = Path(__file__).with_name("teacher_fixes.json")
TEACHER_FIXES = json.loads(FIXES_FILE.read_text(encoding="utf-8")) if FIXES_FILE.exists() else {}
APPLIED_FIXES: dict[str, int] = {}


def fix_teacher(teacher: str) -> str:
    """Виправляє відомі описки у прізвищах (див. teacher_fixes.json), не чіпаючи решту тексту."""
    for wrong, right in TEACHER_FIXES.items():
        if wrong in teacher:
            APPLIED_FIXES[wrong] = APPLIED_FIXES.get(wrong, 0) + teacher.count(wrong)
            teacher = teacher.replace(wrong, right)
    return teacher


def fill_merged(ws) -> None:
    for rng in list(ws.merged_cells.ranges):
        value = ws.cell(rng.min_row, rng.min_col).value
        # Об'єднані заголовки не чіпаємо; значення пар розносимо по всій області.
        if value is not None and rng.min_row > 3 and rng.max_col - rng.min_col < 12:
            ws.unmerge_cells(str(rng))
            for row in ws.iter_rows(rng.min_row, rng.max_row, rng.min_col, rng.max_col):
                for c in row:
                    c.value = value


def sheet_sections(ws):
    """Розділи аркуша: (номер курсу, перший рядок, рядок після останнього)."""
    starts = []
    for row in ws.iter_rows(min_col=1, max_col=1):
        v = row[0].value
        if isinstance(v, str) and "розклад занять" in v.lower():
            m = COURSE_RE.search(v)
            starts.append((row[0].row, int(m[1]) if m else None))
    ends = [s[0] for s in starts[1:]] + [ws.max_row + 1]
    return [(c, r, e) for (r, c), e in zip(starts, ends)]


def parse_section(ws, course, first, end, source, lessons, warnings):
    header = next(
        (r for r in range(first, min(first + 6, end))
         if any(isinstance(c.value, str) and norm(c.value).lower() == "пара" for c in ws[r])),
        None,
    )
    if header is None:
        warnings.append(f"{source}: немає рядка «Пара» у розділі з рядка {first}")
        return
    cells = ws[header]
    pair_cols = [c.column for c in cells if isinstance(c.value, str) and norm(c.value).lower() == "пара"]
    blocks = []
    for i, pc in enumerate(pair_cols):
        stop = pair_cols[i + 1] - 2 if i + 1 < len(pair_cols) else ws.max_column  # -2: стовпець «День тижня» наступного блоку
        groups = []
        for col in range(pc + 1, stop + 1):
            v = ws.cell(header, col).value
            if isinstance(v, str) and norm(v) and norm(v).lower() not in ("каб", "групи"):
                groups.append((col, norm(v)))
        blocks.append((pc, groups))

    for pc, groups in blocks:
        day_col = pc - 1
        days, current = [], None  # кожен день: {"date": ..., "rows": [(row, pair)]}
        for r in range(header + 1, end):
            marker = ws.cell(r, day_col).value
            pair = as_pair(ws.cell(r, pc).value)
            is_name = isinstance(marker, str) and norm(marker).lower().replace("’", "'") in DAY_BY_LOWER
            if is_name:
                current = {"date": None, "rows": []}
                days.append(current)
            elif current is not None and as_date(marker):
                current["date"] = as_date(marker)
            if current is not None and pair is not None:
                current["rows"].append((r, pair))
        for day in days:
            if not day["date"]:
                continue
            for r, pair in day["rows"]:
                for col, group in groups:
                    raw = ws.cell(r, col).value
                    if raw is None or raw == 0 or (isinstance(raw, str) and norm(raw) in ("", "0")):
                        continue
                    item = parse_subject(raw)
                    item.update({"number": pair, "room": parse_room(ws.cell(r, col + 1).value),
                                 "course": course, "source": source})
                    key = (group, day["date"], pair)
                    if key in lessons and lessons[key]["source"] != source:
                        warnings.append(f"{group} {day['date']} пара {pair}: є в {lessons[key]['source']} і в {source}, взято останнє")
                    lessons[key] = item


def build(files):
    lessons, warnings = {}, []
    for path in files:
        wb = load_workbook(path, data_only=True)
        for ws in wb:
            fill_merged(ws)
            sections = sheet_sections(ws)
            if not sections:
                warnings.append(f"{path.name}/{ws.title}: не знайдено заголовок «Розклад занять»")
            for course, first, end in sections:
                parse_section(ws, course, first, end, path.name, lessons, warnings)
    for (group, date, number), item in sorted(lessons.items()):
        twin = lessons.get((group, date, 1))
        if number == 0 and twin and all(twin[k] == item[k] for k in ("subject", "teacher", "room")):
            warnings.append(f"{group} {date}: 0-ва і 1-ша пара однакові ({item['subject']}), перевірте джерело")
    groups: dict = {}
    for (group, date, number), item in sorted(lessons.items()):
        g = groups.setdefault(group, {"course": item["course"], "days": {}})
        entry = {k: v for k, v in item.items() if k not in ("course",) and v != ""}
        entry["start"], entry["end"] = LESSON_TIMES[number]
        g["days"].setdefault(date, []).append(entry)
    for name, g in groups.items():
        for date, items in g["days"].items():
            items.sort(key=lambda x: x["number"])
        g["days"] = dict(sorted(g["days"].items()))
    ordered = dict(sorted(groups.items(), key=lambda kv: (kv[1]["course"] or 9, kv[0])))
    return ordered, warnings


def to_markdown(groups) -> str:
    out = ["# Розклад за групами та днями\n"]
    for name, g in groups.items():
        out.append(f"## {name} ({g['course']} курс)\n")
        for date, items in g["days"].items():
            d = dt.date.fromisoformat(date)
            out.append(f"### {DAY_NAMES[d.weekday()]}, {d:%d.%m.%Y}\n")
            for it in items:
                parts = [f"{it['number']}. {it['start']}–{it['end']} — {it['subject']}"]
                if it.get("note"):
                    parts.append(f"({it['note']})")
                if it.get("teacher"):
                    parts.append(f"— {it['teacher']}")
                if it.get("room"):
                    parts.append(f"— ауд. {it['room']}")
                out.append(" ".join(parts) + "  ")
            out.append("")
    return "\n".join(out) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+", type=Path)
    ap.add_argument("--out", type=Path, default=Path("data"))
    args = ap.parse_args()
    for f in args.files:
        if not f.is_file():
            print(f"Немає файлу: {f}", file=sys.stderr)
            return 1
    groups, warnings = build(args.files)
    args.out.mkdir(parents=True, exist_ok=True)
    meta = {"files": [f.name for f in args.files], "built_at": dt.datetime.now().isoformat(timespec="seconds")}
    (args.out / "schedule.json").write_text(
        json.dumps({"meta": meta, "groups": groups}, ensure_ascii=False, indent=1), encoding="utf-8")
    (args.out / "schedule_by_group.md").write_text(to_markdown(groups), encoding="utf-8")
    total = sum(len(i) for g in groups.values() for i in g["days"].values())
    print(f"Груп: {len(groups)}, пар: {total}")
    for name, g in groups.items():
        per_day = ", ".join(f"{d[5:]}:{len(i)}" for d, i in g["days"].items())
        print(f"  {g['course']} курс | {name}: {per_day}")
    for wrong, n in APPLIED_FIXES.items():
        print(f"Виправлено: {wrong!r} -> {TEACHER_FIXES[wrong]!r} ({n})")
    for w in warnings:
        print("УВАГА:", w)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
