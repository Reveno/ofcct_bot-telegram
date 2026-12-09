// Чиста логіка розкладу: без бази й мережі, щоб її можна було тестувати.

export const TIMEZONE = 'Europe/Kyiv';

export const LESSON_TIMES = {
  0: ['08:00', '08:50'], // нульова пара
  1: ['08:55', '10:20'],
  2: ['10:30', '11:50'],
  3: ['12:20', '13:40'],
  4: ['13:50', '15:10'],
  5: ['15:20', '16:30'],
};

export function localNow(now = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TIMEZONE, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(now).map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// 1 = понеділок … 7 = неділя
export function weekday(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
}

export function mondayOf(date) {
  return addDays(date, 1 - weekday(date));
}

// Рядки тієї версії розкладу, яка діяла на вказану дату.
function activeBase(base, date) {
  const live = base.filter((r) => r.valid_from <= date && date <= (r.valid_to || '9999-12-31'));
  let version = '';
  for (const r of live) if (r.valid_from > version) version = r.valid_from;
  return live.filter((r) => r.valid_from === version && r.day_of_week === weekday(date));
}

// Пари однієї групи на дату з урахуванням змін і вихідних.
export function dayPlan(base, changes, holidays, date) {
  if (holidays.has(date)) return [];
  const byNumber = new Map();
  for (const r of activeBase(base, date)) {
    byNumber.set(r.lesson_number, {
      number: r.lesson_number, subject: r.subject, teacher: r.teacher, room: r.room, status: 'normal', note: '',
    });
  }
  for (const c of changes) {
    if (c.date !== date) continue;
    const old = byNumber.get(c.lesson_number);
    if (c.type === 'cancel') {
      if (old) byNumber.set(c.lesson_number, { ...old, status: 'cancel', note: c.note });
    } else {
      byNumber.set(c.lesson_number, {
        number: c.lesson_number, subject: c.subject, teacher: c.teacher, room: c.room,
        status: c.type, note: c.note, was: old?.subject,
      });
    }
  }
  return [...byNumber.values()]
    .sort((a, b) => a.number - b.number)
    .map((l) => ({ ...l, start: LESSON_TIMES[l.number]?.[0], end: LESSON_TIMES[l.number]?.[1] }));
}

// Проходить семестр по днях і нумерує кожну проведену пару в межах предмета.
// Повертає плани днів від початку семестру до `until` включно та підсумок по предметах.
export function numberedPlans(base, changes, holidays, semester, until) {
  const counts = new Map();
  const plans = new Map();
  const last = until < semester.end_date ? until : semester.end_date;
  for (let d = semester.start_date; d <= last; d = addDays(d, 1)) {
    const lessons = dayPlan(base, changes, holidays, d).map((l) => {
      if (l.status === 'cancel') return l;
      const n = (counts.get(l.subject) || 0) + 1;
      counts.set(l.subject, n);
      return { ...l, ordinal: n };
    });
    plans.set(d, lessons);
  }
  return { plans, counts };
}

function icsText(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, '\\$&');
}

export function toIcs(group, days) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//college-miniapp//UK'];
  for (const { date, lessons } of days) {
    for (const l of lessons) {
      if (l.status === 'cancel' || !l.start) continue;
      const stamp = (t) => `${date.replaceAll('-', '')}T${t.replace(':', '')}00`;
      lines.push(
        'BEGIN:VEVENT',
        `UID:${date}-${l.number}-${encodeURIComponent(group)}@college`,
        `DTSTAMP:${stamp('00:00')}Z`,
        `DTSTART;TZID=${TIMEZONE}:${stamp(l.start)}`,
        `DTEND;TZID=${TIMEZONE}:${stamp(l.end)}`,
        `SUMMARY:${icsText(l.subject)}`,
        `LOCATION:${icsText(l.room)}`,
        `DESCRIPTION:${icsText(l.teacher)}`,
        'END:VEVENT',
      );
    }
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
