// Розбір тижневих Excel-розкладів коледжу по групах і днях (порт tools/split_schedule.py).
import { readXlsx } from './xlsx.js';

const LESSON_TIMES = {
  0: ['08:00', '08:50'], 1: ['08:55', '10:20'], 2: ['10:30', '11:50'],
  3: ['12:20', '13:40'], 4: ['13:50', '15:10'], 5: ['15:20', '16:30'],
};
const DAY_NAMES = ['понеділок', 'вівторок', 'середа', 'четвер', "п'ятниця", 'субота', 'неділя'];
const TEACHER_FIXES = { 'Кудін0ва': 'Кудінова', 'Абросімовас': 'Абросімова', 'Єфімов додати': 'Єфімов', 'Лєфтєрова': 'Лефтерова' };

const norm = (s) => String(s).replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const pad = (n) => String(n).padStart(2, '0');

function asDate(v) {
  if (typeof v === 'number' && v > 30000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return d.toISOString().slice(0, 10);
  }
  if (typeof v === 'string') {
    const m = /^\s*(\d{1,2})\.(\d{1,2})\.(\d{2,4})/.exec(v);
    if (m) {
      const y = Number(m[3]) < 100 ? Number(m[3]) + 2000 : Number(m[3]);
      return `${y}-${pad(m[2])}-${pad(m[1])}`;
    }
  }
  return null;
}

function asPair(v) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  return Number.isInteger(n) && n >= 0 && n <= 5 ? n : null;
}

function fixTeacher(t) {
  for (const [wrong, right] of Object.entries(TEACHER_FIXES)) t = t.split(wrong).join(right);
  return t;
}

export function parseSubject(text) {
  const lines = String(text).split('\n').map(norm).filter(Boolean);
  let subject = lines[0], teacher = '', note = '';
  let rest = lines.slice(1);
  if (rest.length && rest[0].startsWith('(')) {
    const m = /^(\(.*?\))\s*(.*)$/.exec(rest[0]);
    if (m) { subject += ` ${m[1]}`; rest[0] = m[2]; rest = rest.filter(Boolean); }
  }
  const sub = rest.filter((x) => x.toLowerCase().includes('підгр'));
  if (sub.length) teacher = sub.join('; ');
  else if (rest.length === 1) teacher = rest[0];
  else if (rest.length >= 2) { note = rest.slice(0, -1).join('; '); teacher = rest.at(-1); }
  return { subject, teacher: fixTeacher(teacher), note };
}

function parseRoom(v) {
  if (v === null || v === undefined || v === 0 || ['', '0'].includes(String(v).trim())) return '';
  return String(v).split('\n').map(norm).filter((x) => x && !/^-+$/.test(x)).join(' / ');
}

function sheetGrid(ws) {
  const cells = new Map(ws.cells);
  for (const m of ws.merges) {
    const value = cells.get(`${m.r1}:${m.c1}`);
    if (value === undefined || m.r1 <= 3 || m.c2 - m.c1 >= 12) continue;
    for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) cells.set(`${r}:${c}`, value);
  }
  return { get: (r, c) => cells.get(`${r}:${c}`) ?? null, maxRow: ws.maxRow, maxCol: ws.maxCol };
}

function parseSection(g, course, first, end, source, lessons, warnings) {
  const isPara = (v) => typeof v === 'string' && norm(v).toLowerCase() === 'пара';
  let header = null;
  for (let r = first; r < Math.min(first + 6, end) && header === null; r++) {
    for (let c = 1; c <= g.maxCol; c++) if (isPara(g.get(r, c))) { header = r; break; }
  }
  if (header === null) { warnings.push(`${source}: немає рядка «Пара» у розділі з рядка ${first}`); return; }
  const pairCols = [];
  for (let c = 1; c <= g.maxCol; c++) if (isPara(g.get(header, c))) pairCols.push(c);
  pairCols.forEach((pc, i) => {
    const stop = i + 1 < pairCols.length ? pairCols[i + 1] - 2 : g.maxCol;
    const groups = [];
    for (let col = pc + 1; col <= stop; col++) {
      const v = g.get(header, col);
      if (typeof v === 'string' && norm(v) && !['каб', 'групи'].includes(norm(v).toLowerCase())) groups.push([col, norm(v)]);
    }
    const days = [];
    let current = null;
    for (let r = header + 1; r < end; r++) {
      const marker = g.get(r, pc - 1);
      const pair = asPair(g.get(r, pc));
      if (typeof marker === 'string' && DAY_NAMES.includes(norm(marker).toLowerCase().replace(/[’ʼ]/g, "'"))) {
        current = { date: null, rows: [] };
        days.push(current);
      } else if (current && asDate(marker)) current.date = asDate(marker);
      if (current && pair !== null) current.rows.push([r, pair]);
    }
    for (const day of days) {
      if (!day.date) continue;
      for (const [r, pair] of day.rows) {
        for (const [col, group] of groups) {
          const raw = g.get(r, col);
          if (raw === null || raw === 0 || (typeof raw === 'string' && ['', '0'].includes(norm(raw)))) continue;
          const item = { ...parseSubject(raw), number: pair, room: parseRoom(g.get(r, col + 1)), course, source };
          const key = `${group}\u0000${day.date}\u0000${pair}`;
          if (lessons.has(key) && lessons.get(key).source !== source) warnings.push(`${group} ${day.date} пара ${pair}: є в ${lessons.get(key).source} і в ${source}, взято останнє`);
          lessons.set(key, item);
        }
      }
    }
  });
}

// files: [{ name, data: ArrayBuffer }] → { groups: {група: {course, days: {дата: [пари]}}}, warnings }
export async function buildSchedule(files) {
  const lessons = new Map();
  const warnings = [];
  for (const f of files) {
    for (const ws of await readXlsx(f.data)) {
      const g = sheetGrid(ws);
      const starts = [];
      for (let r = 1; r <= g.maxRow; r++) {
        const v = g.get(r, 1);
        if (typeof v === 'string' && v.toLowerCase().includes('розклад занять')) {
          const m = /(\d)\s*курс/i.exec(v);
          starts.push([r, m ? Number(m[1]) : null]);
        }
      }
      if (!starts.length) warnings.push(`${f.name}/${ws.name}: не знайдено заголовок «Розклад занять»`);
      starts.forEach(([r, course], i) => parseSection(g, course, r, i + 1 < starts.length ? starts[i + 1][0] : g.maxRow + 1, f.name, lessons, warnings));
    }
  }
  const groups = {};
  for (const key of [...lessons.keys()].sort()) {
    const [group, date] = key.split('\u0000');
    const item = lessons.get(key);
    const gr = (groups[group] ||= { course: item.course, days: {} });
    const entry = { number: item.number, subject: item.subject, start: LESSON_TIMES[item.number][0], end: LESSON_TIMES[item.number][1], source: item.source };
    if (item.teacher) entry.teacher = item.teacher;
    if (item.note) entry.note = item.note;
    if (item.room) entry.room = item.room;
    (gr.days[date] ||= []).push(entry);
  }
  for (const gr of Object.values(groups)) for (const items of Object.values(gr.days)) items.sort((a, b) => a.number - b.number);
  return { groups, warnings };
}
