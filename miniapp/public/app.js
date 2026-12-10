import { shelterBlock } from './shelters.js';
import { sky, weatherIcon } from './sky.js';
import { applyFestive, festiveBanner, garland } from './festive.js';
const tg = window.Telegram?.WebApp;
const ADMIN = document.body.dataset.app === 'admin';
tg?.ready();
tg?.expand();
// Власна палітра за кольорами герба коледжу; світла чи темна — як у Telegram.
const dark = tg?.colorScheme ? tg.colorScheme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
document.documentElement.dataset.theme = dark ? 'dark' : 'light';
tg?.setHeaderColor?.(dark ? '#12171e' : '#f4f2ed');
tg?.setBackgroundColor?.(dark ? '#12171e' : '#f4f2ed');
tg?.setBottomBarColor?.(dark ? '#1a212b' : '#ffffff');

const DAYS_SHORT = ['', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];
const BELLS = [['0', '08:00', '08:50'], ['1', '08:55', '10:20'], ['2', '10:30', '11:50'], ['3', '12:20', '13:40'], ['4', '13:50', '15:10'], ['5', '15:20', '16:30']];
const STATUS = { sent: 'Надіслано', read: 'Прочитано', answered: 'Є відповідь' };
const PAGE_TITLES = { requisites: 'Реквізити для оплати', bells_regular: 'Дзвінки (звичайні дні)', bells_short: 'Дзвінки (скорочені дні)', edu_process: 'Навчальний процес' };
const MARK = { cancel: 'Скасовано', replace: 'Заміна', add: 'Додаткова пара' };
const SOURCE = { chat: 'з чату коледжу', instagram: 'Instagram', college: 'коледж' };
const sourceName = (p) => (p.source === 'telegram' ? p.source_label : SOURCE[p.source] || '');
const IMAGE_HOST = /^https:\/\/cdn\d*\.(telesco\.pe|cdn-telegram\.org)\//;

const state = { me: null, tab: ADMIN ? 'changes' : 'today', date: null, day: null, group: null, newsFilter: 'all' };
let renderId = 0;
let festive = false; // новорічне оформлення (1 грудня – 14 січня)
const view = document.getElementById('view');

// Усі дані вставляються як текст, а не як HTML.
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

function toast(text) {
  const box = document.getElementById('toast');
  box.textContent = text;
  box.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (box.hidden = true), 3000);
}

async function request(path, body) {
  const res = await fetch(`/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'x-init-data': tg?.initData || '', 'x-app': ADMIN ? 'admin' : 'student' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Помилка ${res.status}`);
  return res;
}
const api = async (path, body) => (await request(path, body)).json();
const guard = (fn) => async (...args) => {
  try {
    await fn(...args);
  } catch (e) {
    toast(e.message);
  }
};
const q = (params) => new URLSearchParams(params).toString();

// Час беремо з сервера й далі рахуємо самі, щоб тестовий режим «ніби зараз середа» теж працював.
const clock = { base: 0, at: 0 };
function setClock(now) {
  const [y, m, d] = now.date.split('-').map(Number);
  const [hh, mm] = now.time.split(':').map(Number);
  clock.base = Date.UTC(y, m - 1, d, hh, mm);
  clock.at = Date.now();
}
function nowKyiv() {
  const iso = new Date(clock.base + Date.now() - clock.at).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}
const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const shortDate = (d) => `${d.slice(8)}.${d.slice(5, 7)}`;
const longDate = (d) => {
  const s = new Date(`${d}T12:00:00Z`).toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  return s[0].toUpperCase() + s.slice(1);
};
const span = (m) => (m >= 60 ? `${Math.floor(m / 60)} год ${m % 60 ? `${m % 60} хв` : ''}`.trim() : `${m} хв`);

function lessonRow(l, { live = false, past = false, progress = 0, group = '' } = {}) {
  const teachers = (l.teacher || '').split(';').map((x) => x.trim()).filter(Boolean);
  const room = l.room && (l.room.includes('лк') || /^\d/.test(l.room) ? `ауд. ${l.room}` : l.room);
  const extra = [l.ordinal && `${l.ordinal}-а пара з цього предмета`, l.was && `було: ${l.was}`, l.note].filter(Boolean);
  return el('div', { class: `lesson ${l.status === 'normal' ? '' : l.status} ${live ? 'live' : ''} ${past ? 'past' : ''}`, style: live ? `--p:${progress}` : null },
    el('div', { class: 'time' }, el('b', { class: l.bells_changed ? 'chg' : null }, l.start), el('span', {}, l.end)),
    el('div', { class: 'rail' }, el('i')),
    el('div', { class: 'what' },
      el('div', { class: 'n' }, `${l.number}-а пара`, MARK[l.status] && el('em', {}, MARK[l.status])),
      el('div', { class: 'subj' }, l.subject),
      group && el('div', { class: 'who' }, group),
      teachers.length > 0 && el('div', { class: 'who' }, teachers.join(', ')),
      room && el('span', { class: 'room' }, room),
      extra.map((x) => el('div', { class: 'extra' }, x))));
}

const weekData = (date) => api(`/week?${q({ group: state.group, date })}`);
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
const bellsNote = (b) => el('p', { class: 'bells-note' }, b.short ? 'Скорочені пари по годині, час нижче вже змінено' : 'Змінений розклад дзвінків, час нижче вже змінено');
const lessonList = (lessons, opts = () => ({})) => el('div', { class: 'day' }, lessons.map((l) => lessonRow(l, opts(l))));
const needGroup = () => [el('h2', {}, 'Оберіть свою групу'), el('p', { class: 'muted small', style: 'margin:0 4px 8px' }, 'Застосунок запам’ятає її, і далі одразу показуватиме ваш розклад.'), groupPicker()];

// Список груп кнопками за курсами (системний випадаючий список у Telegram Desktop не працює).
function groupPicker(onPicked) {
  const box = el('div', { class: 'picker' });
  const filter = el('input', { type: 'search', placeholder: 'Пошук групи, напр. ОКС', autocomplete: 'off' });
  const draw = () => {
    const f = filter.value.trim().toLowerCase();
    const courses = [...new Set(state.me.groups.map((g) => g.course))].sort((a, b) => (a || 9) - (b || 9));
    box.replaceChildren(filter, ...courses.flatMap((c) => {
      const groups = state.me.groups.filter((g) => g.course === c && g.name.toLowerCase().includes(f));
      return groups.length ? [el('h3', {}, c ? `${c} курс` : 'Інші'), el('div', { class: 'chips' }, groups.map((g) =>
        el('button', { type: 'button', 'aria-pressed': String(g.name === state.group), onclick: guard(async () => { await pickGroup(g.name); onPicked?.(); }) }, g.name)))] : [];
    }));
  };
  filter.addEventListener('input', () => { const pos = filter.selectionStart; draw(); filter.focus(); filter.setSelectionRange(pos, pos); });
  draw();
  return box;
}

// В адмін-панелі група — лише фільтр для форм і звітів, власну групу адміністратора не змінюємо.
async function pickGroup(name) {
  state.group = name;
  tg?.HapticFeedback?.selectionChanged();
  if (ADMIN) return;
  localStorage.setItem('group', name);
  drawGroupButton();
  await saveMe();
  await render();
}

function openPicker(onPicked) {
  const sheet = el('div', { class: 'sheet' });
  const close = () => { sheet.remove(); tg?.BackButton?.hide(); tg?.BackButton?.offClick(close); };
  const done = () => { close(); if (onPicked) onPicked(state.group); else if (ADMIN) render(); };
  sheet.append(el('div', { class: 'bar' }, el('h2', {}, ADMIN ? 'Група' : 'Ваша група'), el('button', { class: 'link', onclick: close }, 'Закрити')), groupPicker(done));
  document.body.append(sheet);
  tg?.BackButton?.onClick(close);
  tg?.BackButton?.show();
}

function drawGroupButton() {
  const b = document.getElementById('group');
  b.className = `group-btn ${state.group ? '' : 'empty-pick'}`;
  b.replaceChildren(el('b', {}, state.group || 'Оберіть групу'), el('i', { class: 'chev', 'aria-hidden': 'true' }));
}

// Перший день з парами, починаючи із заданого (шукаємо до двох тижнів уперед).
async function nextDayWithLessons(from) {
  for (let w = 0; w < 2; w++) {
    const { days } = await weekData(addDays(from, w * 7));
    const hit = days.find((d) => d.date >= from && d.lessons.some((l) => l.status !== 'cancel'));
    if (hit) return hit;
  }
  return null;
}

// Погода: сервер кешує, а тут ще тримаємо 15 хвилин, бо «Сьогодні» перемальовується щохвилини.
const weatherCache = { at: 0, data: null };
async function loadWeather() {
  if (Date.now() - weatherCache.at < 15 * 60 * 1000) return weatherCache.data;
  weatherCache.at = Date.now();
  weatherCache.data = await api('/weather').then((r) => r.weather).catch(() => null);
  return weatherCache.data;
}
const signed = (n) => (n > 0 ? `+${n}` : String(n)).replace('-', '−');
const WET = new Set(['rain', 'storm', 'snow']);
// Чи варто брати парасольку: перші опади до кінця пар (і ще дві години на дорогу додому).
function weatherHint(w, now, lastEnd) {
  const until = Math.max(minutes(now.time) + 120, lastEnd ? minutes(lastEnd) : 0);
  const soon = w.hours.filter((h) => h.t.slice(0, 10) === now.date && minutes(h.t.slice(11)) + 59 >= minutes(now.time) && minutes(h.t.slice(11)) <= until);
  const wetNow = WET.has(w.kind);
  const coming = soon.find((h) => WET.has(h.kind) && h.p >= 50);
  const parts = [];
  if (!wetNow && coming) parts.push(`Близько ${coming.t.slice(11)} ${coming.kind === 'snow' ? 'сніг' : 'дощ'} (${coming.p}%), парасолька знадобиться`);
  if (wetNow && !soon.slice(1).some((h) => WET.has(h.kind) && h.p >= 40)) parts.push('Опади скоро мають закінчитись');
  if (w.wind >= 10) parts.push(`Сильний вітер, ${w.wind} м/с`);
  return parts.join('. ');
}

async function todayView() {
  if (!state.group) return needGroup();
  const now = nowKyiv();
  const [week, weather] = await Promise.all([weekData(now.date), loadWeather()]);
  const today = week.days.find((d) => d.date === now.date);
  const lessons = today?.lessons || [];
  const active = lessons.filter((l) => l.status !== 'cancel');
  const t = minutes(now.time);
  const current = active.find((l) => minutes(l.start) <= t && t < minutes(l.end));
  const next = active.find((l) => minutes(l.start) > t);
  const done = active.filter((l) => minutes(l.end) <= t);

  // Що зараз: пара, перерва, ще не почалося чи вже все.
  let big;
  let caption;
  let focus = null; // пара, про яку говорить картка: поточна або наступна
  if (current) {
    big = span(minutes(current.end) - t);
    caption = `до кінця ${current.number}-ї пари, о ${current.end}`;
    focus = current;
  } else if (next && done.length) {
    big = `Перерва ${span(minutes(next.start) - t)}`;
    caption = `далі ${next.number}-а пара о ${next.start}`;
    focus = next;
  } else if (next) {
    big = span(minutes(next.start) - t);
    caption = `до початку ${next.number}-ї пари, о ${next.start}`;
    focus = next;
  } else {
    big = today?.holiday || (active.length ? 'Пари закінчились' : 'Сьогодні без пар');
    if (active.length) caption = `остання закінчилась о ${active[active.length - 1].end}`;
  }
  const progress = current ? (t - minutes(current.start)) / (minutes(current.end) - minutes(current.start)) : 0;
  const summary = active.length
    ? `${active.length} ${plural(active.length, 'пара', 'пари', 'пар')}, з ${active[0].start} до ${active[active.length - 1].end}${current ? `, після цієї ${active.length - active.indexOf(current) - 1 ? `ще ${active.length - active.indexOf(current) - 1}` : 'все'}` : ''}`
    : '';

  const hint = weather && weatherHint(weather, now, active.at(-1)?.end);
  const out = [
    el('section', { class: ['now', current && 'running', weather && `wx-${weather.kind}`, weather && !weather.day && 'night'].filter(Boolean).join(' ') },
      weather && sky(weather),
      festive && garland(),
      el('p', { class: 'when' }, longDate(now.date), today?.bells?.short && el('span', { class: 'tag' }, 'скорочені пари'),
        weather && el('span', { class: 'wx', title: `Одеса: ${weather.label}, відчувається як ${signed(weather.feels)}°, вітер ${weather.wind} м/с` },
          weatherIcon(weather), el('b', {}, `${signed(weather.temp)}°`), el('span', {}, weather.label))),
      el('p', { class: 'big' }, big),
      caption && el('p', { class: 'cap' }, caption),
      current && el('div', { class: 'bar', style: `--p:${progress.toFixed(3)}` }, el('i')),
      focus && el('div', { class: 'focus' }, el('b', {}, focus.subject), focus.room && el('span', {}, `ауд. ${focus.room}`)),
      hint && el('p', { class: 'hint' }, hint)),
    festive && festiveBanner(now.date),
    today?.bells && !today.bells.short && bellsNote(today.bells),
    summary && el('p', { class: 'summary' }, summary),
    ...(lessons.length ? [lessonList(lessons, (l) => ({
      live: l === current,
      past: l.status !== 'cancel' && minutes(l.end) <= t,
      progress: l === current ? ((t - minutes(l.start)) / (minutes(l.end) - minutes(l.start))).toFixed(3) : 0,
    }))] : [el('p', { class: 'empty' }, 'На цей день розкладу немає.')]),
  ];
  if (!current && !next) {
    const upcoming = await nextDayWithLessons(addDays(now.date, 1));
    if (upcoming) out.push(el('div', { class: 'date-head' }, `Далі: ${longDate(upcoming.date).toLowerCase()}`), upcoming.bells && bellsNote(upcoming.bells), lessonList(upcoming.lessons));
  }
  const { posts } = await api('/info');
  if (posts.length) {
    out.push(el('h3', { class: 'sec' }, 'Новини'), ...posts.slice(0, 3).map(postItem),
      el('button', { class: 'link more-link', onclick: () => { state.tab = 'news'; render(); } }, 'Усі новини'));
  }
  return out;
}

async function weekView() {
  if (!state.group) return needGroup();
  const { days } = await weekData(state.date);
  const day = days.find((d) => d.date === state.day) || days[0];
  const shift = (n) => () => { state.date = addDays(state.date, n); state.day = addDays(day.date, n); render(); };
  const calendar = guard(async () => {
    const blob = await (await request(`/calendar?${q({ group: state.group, date: state.date })}`)).blob();
    const a = el('a', { href: URL.createObjectURL(blob), download: 'schedule.ics' });
    a.click();
    URL.revokeObjectURL(a.href);
  });
  return [
    el('div', { class: 'weekbar' },
      el('span', { class: 'range' }, `${shortDate(days[0].date)} – ${shortDate(days[5].date)}`),
      el('span', { class: 'nav-arrows' },
        el('button', { onclick: shift(-7), 'aria-label': 'Попередній тиждень' }, '‹'),
        el('button', { onclick: shift(7), 'aria-label': 'Наступний тиждень' }, '›'))),
    el('div', { class: 'strip' }, days.map((d) =>
      el('button', {
        class: [d.lessons.some((l) => l.status === 'cancel' || l.status === 'replace' || l.status === 'add') && 'changed', d.bells && 'short'].filter(Boolean).join(' '),
        'aria-current': d === day ? 'true' : 'false',
        onclick: () => { state.day = d.date; render(); },
      }, el('span', {}, DAYS_SHORT[d.weekday]), el('b', {}, d.date.slice(8))))),
    el('div', { class: 'date-head' }, longDate(day.date)),
    day.bells && bellsNote(day.bells),
    ...(day.lessons.length ? [lessonList(day.lessons)] : [el('p', { class: 'empty' }, day.holiday || 'У цей день пар немає.')]),
    el('p', {}, el('button', { class: 'link', onclick: calendar }, 'Додати наступні 4 тижні в календар телефона (.ics)')),
  ];
}

async function searchView() {
  const results = el('div');
  const input = el('input', { name: 'q', placeholder: 'Прізвище викладача або аудиторія', required: true, minlength: 2, autocomplete: 'off' });
  const date = el('input', { type: 'date', name: 'date', value: nowKyiv().date, required: true });
  const form = el('form', {
    onsubmit: guard(async (e) => {
      e.preventDefault();
      const data = await api(`/search?${q({ q: input.value, date: date.value })}`);
      results.replaceChildren(...(data.results.length
        ? [el('div', { class: 'date-head' }, longDate(date.value)), lessonList(data.results, (l) => ({ group: l.group }))]
        : [el('p', { class: 'empty' }, 'Нічого не знайдено. Спробуйте лише прізвище без ініціалів.')]));
    }),
  }, input, date, el('button', { class: 'btn' }, 'Знайти'));
  return [el('h2', {}, 'Де викладач чи аудиторія?'), el('div', { class: 'card' }, el('p', { class: 'muted small' }, 'Покаже всі пари викладача на обраний день або хто займається в аудиторії.'), form), results];
}

function postItem(p) {
  const long = p.body.length > 260;
  const body = long
    ? el('details', { class: 'more' }, el('summary', {}, p.body.slice(0, 240).trimEnd() + '…  читати далі'), el('div', { class: 'body' }, p.body))
    : el('div', { class: 'body' }, p.body);
  return el('article', { class: 'post' },
    el('div', { class: 'd' }, new Date(p.created_at).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', timeZone: 'Europe/Kyiv' })),
    el('div', {},
      el('h4', {}, p.title),
      p.body !== p.title && body,
      p.images?.length > 0 && el('div', { class: `pics n${Math.min(p.images.length, 4)}` },
        p.images.filter((u) => IMAGE_HOST.test(u)).slice(0, 4).map((u) => el('img', { src: u, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }))),
      p.url.startsWith('https://') && el('div', {}, el('a', { href: p.url, target: '_blank', rel: 'noopener' }, p.url.startsWith('https://t.me/') ? 'Відкрити в Telegram' : 'Відкрити посилання')),
      el('div', { class: 'from' }, p.category === 'announcement' && el('span', { class: 'ann' }, 'Оголошення'), el('span', {}, sourceName(p)))));
}

async function newsView() {
  const { posts } = await api('/info');
  const shown = posts.filter((p) => state.newsFilter === 'all' || p.category === state.newsFilter);
  const tab = (key, label) => el('button', { 'aria-current': String(state.newsFilter === key), onclick: () => { state.newsFilter = key; render(); } }, label);
  return [
    el('h2', {}, 'Новини коледжу'),
    el('div', { class: 'filter' }, tab('all', 'Усі'), tab('news', 'Новини'), tab('announcement', 'Оголошення'), tab('schedule', 'Розклад')),
    ...(shown.length ? shown.map(postItem) : [el('p', { class: 'empty' }, 'Поки що нічого немає.')]),
  ];
}

async function moreView() {
  const [info, mine] = await Promise.all([api('/info'), api('/feedback')]);
  const me = state.me;
  const news = el('input', { type: 'checkbox', checked: !!me.news_on });
  const reminder = el('input', { type: 'checkbox', checked: !!me.reminder_on });
  const save = guard(async () => {
    me.news_on = news.checked ? 1 : 0;
    me.reminder_on = reminder.checked ? 1 : 0;
    await saveMe();
    toast('Збережено');
  });
  news.addEventListener('change', save);
  reminder.addEventListener('change', save);
  const pin = el('input', { type: 'checkbox', checked: !!me.pin_on });
  pin.addEventListener('change', guard(async () => {
    try {
      await api('/me/pin', { on: pin.checked });
      me.pin_on = pin.checked;
      toast(pin.checked ? 'Закріпили повідомлення в чаті з ботом' : 'Повідомлення відкріплено');
    } catch (e) {
      pin.checked = !pin.checked;
      throw e;
    }
  }));
  const text = el('textarea', { rows: 4, required: true, maxlength: 2000, placeholder: 'Напишіть питання або пропозицію. Відповідь прийде сюди й у чат з ботом.' });
  const section = (title, ...children) => [el('h3', { class: 'sec' }, title), el('div', { class: 'card' }, ...children)];
  const links = info.links.filter((l) => l.url.startsWith('https://'));
  return [
    // Сайти коледжу (журнал з оцінками тощо) відкриваються у вбудованому браузері Telegram, не виходячи з застосунку.
    ...(links.length ? [el('h3', { class: 'sec' }, 'Сайти коледжу'), el('div', { class: 'tiles' }, links.map((l) =>
      el('button', { type: 'button', class: 'tile', onclick: () => openSite(l.url) },
        el('i', { 'aria-hidden': 'true' }, l.title.trim()[0]?.toUpperCase() || '•'),
        el('b', {}, l.title), el('span', {}, new URL(l.url).hostname.replace(/^www\./, '')))))] : []),
    ...(info.shelters?.length ? section('Укриття',
      el('p', { class: 'muted small' }, 'Під час тривоги йдіть до найближчого укриття. Лінія — пішохідний маршрут від коледжу; натисніть на укриття, щоб побачити його шлях.'),
      shelterBlock(info.shelters, { el, openLink: (u) => (tg?.openLink ? tg.openLink(u) : window.open(u, '_blank')) })) : []),
    ...(info.faq.length ? section('Часті питання',
      info.faq.map((f) => el('details', { class: 'faq' }, el('summary', {}, f.question), el('p', {}, f.answer)))) : []),
    ...section('Сповіщення',
      el('label', { class: 'check' }, news, el('span', {}, 'Новини та оголошення коледжу')),
      el('label', { class: 'check' }, reminder, el('span', {}, 'Нагадувати ввечері про завтрашні пари')),
      el('label', { class: 'check' }, pin, el('span', {}, 'Закріпити в чаті з ботом наступну пару', el('div', { class: 'muted small' }, 'Повідомлення оновлюється саме: що йде зараз, що далі й де.'))),
      el('p', { class: 'muted small' }, 'Про заміни у вашій групі та скорочені пари бот напише одразу.')),
    ...section('Розклад дзвінків',
      el('table', {}, BELLS.map(([n, from, to]) => el('tr', {}, el('td', {}, n === '0' ? 'Нульова пара' : `${n}-а пара`), el('td', {}, `${from} – ${to}`)))),
      ...(state.me.upcoming_bells || []).map((b) => el('details', { class: 'faq' },
        el('summary', {}, `${longDate(b.date)}: ${b.short ? 'скорочені пари' : 'змінені дзвінки'}`),
        el('table', {}, Object.entries(b.times).map(([n, [a, z]]) => el('tr', {}, el('td', {}, `${n}-а пара`), el('td', {}, `${a} – ${z}`))))))),
    ...(info.consultations.length ? section('Консультації',
      info.consultations.map((c) => el('div', { class: 'item' }, el('span', {}, el('b', {}, c.subject), el('div', { class: 'muted small' }, c.teacher)),
        el('span', { class: 'small' }, `${DAYS_SHORT[c.day_of_week]} ${c.time}, ауд. ${c.room}`)))) : []),
    ...(info.retakes?.length ? section('Перездачі',
      info.retakes.map((r) => el('div', { class: 'item' }, el('span', {}, el('b', {}, r.subject), el('div', { class: 'muted small' }, r.teacher), r.notes && el('div', { class: 'muted small' }, r.notes)),
        el('span', { class: 'small' }, `${r.date} ${r.time}, ауд. ${r.room}`)))) : []),
    ...(info.admission?.length ? section('Вступ',
      info.admission.map((f) => el('details', { class: 'faq' }, el('summary', {}, f.question), f.date_text && el('p', { class: 'muted small' }, f.date_text), el('p', {}, f.answer)))) : []),
    ...(info.courses?.length ? section('Платні курси',
      info.courses.map((c) => el('details', { class: 'faq' }, el('summary', {}, c.title), c.description && el('p', {}, c.description)))) : []),
    ...(info.pages || []).flatMap((pg) => section(PAGE_TITLES[pg.page_key] || pg.page_key, el('p', { class: 'body' }, pg.text))),
    ...section('Написати адміністрації',
      el('form', {
        onsubmit: guard(async (e) => {
          e.preventDefault();
          await api('/feedback', { text: text.value });
          toast('Звернення надіслано');
          render();
        }),
      }, text, el('button', { class: 'btn' }, 'Надіслати')),
      mine.items.map((f) => el('div', { class: 'item' },
        el('span', {}, f.text, f.answer && el('div', { class: 'muted small' }, `Відповідь: ${f.answer}`)),
        el('span', { class: `status ${f.status}` }, STATUS[f.status])))),
  ];
}

function openSite(url) {
  if (tg?.openLink) tg.openLink(url, { try_instant_view: false });
  else window.open(url, '_blank', 'noopener');
}

const KINDS = {
  faq: ['Питання', { question: ['Питання', 'input'], answer: ['Відповідь', 'textarea'] }, (x) => [x.question, x.answer]],
  courses: ['Курси', { title: ['Назва курсу', 'input'], description: ['Опис, ціна, контакти', 'textarea'] }, (x) => [x.title, x.description]],
  admission: ['Вступ', { question: ['Питання вступника', 'input'], answer: ['Відповідь', 'textarea'], date_text: ['Дата чи строк (необов’язково)', 'input'] }, (x) => [x.question, [x.date_text, x.answer].filter(Boolean).join('\n')]],
  consultations: ['Консультації', { subject: ['Предмет', 'input'], teacher: ['Викладач', 'input'], day_of_week: ['День', 'day'], time: ['Час, напр. 14:00', 'input'], room: ['Аудиторія', 'input'] }, (x) => [x.subject, `${DAYS_SHORT[x.day_of_week]} ${x.time}, ауд. ${x.room}, ${x.teacher}`]],
  retakes: ['Перездачі', { subject: ['Предмет', 'input'], teacher: ['Викладач', 'input'], date: ['Дата', 'date'], time: ['Час', 'input'], room: ['Аудиторія', 'input'], notes: ['Примітка (необов’язково)', 'input'] }, (x) => [x.subject, `${x.date} ${x.time}, ауд. ${x.room}, ${x.teacher}`]],
  links: ['Сайти', { title: ['Назва, напр. Журнал оцінок', 'input'], url: ['Адреса https://…', 'input'] }, (x) => [x.title, x.url]],
  pages: ['Тексти', { page_key: ['Сторінка', 'page'], text: ['Текст', 'textarea'] }, (x) => [PAGE_TITLES[x.id] || x.id, x.text]],
};
state.adminKind = 'faq';

// Кнопки замість <select>: системні списки в Telegram Desktop не відкриваються.
function choice(name, options, selected = options[0][0], onchange) {
  const input = el('input', { type: 'hidden', name, value: selected });
  const box = el('div', { class: 'seg' }, input);
  for (const [v, label] of options) {
    const b = el('button', { type: 'button', 'aria-pressed': String(v === selected), onclick: () => {
      input.value = v;
      box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      onchange?.(v);
    } }, label);
    box.append(b);
  }
  return box;
}

// ── Адмін-панель (відкривається лише з бота адміністрації) ──
const field = (name, attrs = {}) => el('input', { name, ...attrs });
const submit = (path, message, extra = {}) => guard(async (e) => {
  e.preventDefault();
  await api(path, { ...Object.fromEntries(new FormData(e.target)), ...extra });
  toast(message);
  render();
});
const kyivTime = (iso) => new Date(iso).toLocaleString('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Kyiv' });
const removeBtn = (path, body, label = 'Видалити') => el('button', { class: 'link danger', onclick: guard(async () => { await api(path, body); toast('Готово'); render(); }) }, label);

async function changesView() {
  const [data, bells] = await Promise.all([api('/admin/overview'), api('/admin/bells')]);
  const timesBox = el('textarea', { name: 'times', rows: 5, placeholder: '1 пара 08:55-10:00\n2 пара 10:10-11:10\n…' });
  timesBox.hidden = true;
  const groupInput = field('group', { type: 'hidden', value: state.group || '' });
  const groupLabel = el('button', { type: 'button', class: 'pick-line', onclick: () => openPicker((g) => { groupInput.value = g; groupLabel.firstChild.textContent = g; }) }, el('b', {}, state.group || 'Оберіть групу'), el('span', {}, 'змінити'));
  return cardify([
    el('h3', { class: 'sec' }, 'Заміна чи скасування пари'),
    el('form', { onsubmit: submit('/admin/change', 'Збережено, студентам групи надіслано') },
      groupInput, groupLabel,
      field('date', { type: 'date', value: nowKyiv().date, required: true }),
      choice('lesson_number', BELLS.map(([n]) => [n, `${n} пара`])),
      choice('type', [['replace', 'Заміна'], ['cancel', 'Скасування'], ['add', 'Додаткова']]),
      field('subject', { placeholder: 'Предмет (для заміни та додаткової)' }),
      field('teacher', { placeholder: 'Викладач' }),
      field('room', { placeholder: 'Аудиторія' }),
      field('note', { placeholder: 'Примітка' }),
      el('button', { class: 'btn' }, 'Зберегти й повідомити групу')),
    ...(data.changes.length ? data.changes.map((c) => el('div', { class: 'item' },
      el('span', {}, el('b', {}, `${c.group_name}, ${shortDate(c.date)}, ${c.lesson_number}-а пара`), el('div', { class: 'muted small' }, `${MARK[c.type]} ${c.subject}`.trim())),
      removeBtn('/admin/change/delete', { id: c.id }))) : []),
    el('h3', { class: 'sec' }, 'Дзвінки на найближчі дні'),
    ...bells.unparsed.map((p) => el('p', { class: 'warn' }, `У повідомленні «${p.title}» не вказано дат. Внесіть їх нижче, інакше розклад покаже звичайний час.`)),
    ...(bells.days.length ? bells.days.map((b) => el('div', { class: 'item' },
      el('span', {}, el('b', {}, longDate(b.date)),
        el('div', { class: 'muted small clamp' }, b.times.startsWith('-1') ? 'звичайні дзвінки (вказано вручну)' : `${b.title}${b.source === 'admin' ? ', вручну' : ', з каналу'}`)),
      removeBtn('/admin/bells/delete', { date: b.date }, 'Скасувати'))) : [el('p', { class: 'muted' }, 'Усі найближчі дні за звичайним розкладом дзвінків.')]),
    el('form', { class: 'add', onsubmit: submit('/admin/bells', 'Дзвінки збережено') },
      el('input', { name: 'dates', required: true, placeholder: 'Дати: 12.12, 19.12 або 3-4 грудня' }),
      choice('preset', [['short', 'Скорочені по годині'], ['regular', 'Звичайні'], ['custom', 'Свій час']], 'short', (v) => { timesBox.hidden = v !== 'custom'; }),
      timesBox,
      el('button', { class: 'btn' }, 'Зберегти дзвінки')),
  ]);
}

async function contentView() {
  const content = await api('/admin/content');
  const [, fields, show] = KINDS[state.adminKind];
  const input = (name, [label, type]) => {
    if (type === 'textarea') return el('textarea', { name, rows: 4, placeholder: label, required: !label.includes('необов') });
    if (type === 'day') return choice(name, [1, 2, 3, 4, 5, 6].map((d) => [String(d), DAYS_SHORT[d]]));
    if (type === 'page') return choice(name, Object.entries(PAGE_TITLES));
    return field(name, { type: type === 'date' ? 'date' : 'text', placeholder: label, required: !label.includes('необов') });
  };
  return [
    el('h2', {}, 'Розділи для студентів'),
    el('p', { class: 'muted small' }, 'Усе, що додасте тут, одразу з’являється у студентів у розділі «Ще».'),
    choice('kind', Object.entries(KINDS).map(([k, [label]]) => [k, label]), state.adminKind, (k) => { state.adminKind = k; render(); }),
    state.adminKind === 'links' && el('p', { class: 'muted small' }, 'Сайти (журнал з оцінками, Moodle, сайт коледжу) відкриваються у браузері всередині Telegram. Якщо сайт вимагає входу, студент входить один раз, далі Telegram його пам’ятає.'),
    el('div', { class: 'card' },
      ...(content[state.adminKind].length
        ? content[state.adminKind].map((x) => {
          const [title, sub] = show(x);
          return el('div', { class: 'item' }, el('span', {}, el('b', {}, title), sub && el('div', { class: 'muted small clamp' }, sub)),
            removeBtn('/admin/content/delete', { kind: state.adminKind, id: x.id }));
        })
        : [el('p', { class: 'muted' }, 'Тут поки порожньо. Додайте перший запис нижче.')]),
      el('form', { class: 'add', onsubmit: submit('/admin/content', 'Додано', { kind: state.adminKind }) },
        Object.entries(fields).map(([name, f]) => input(name, f)),
        el('button', { class: 'btn' }, 'Додати'))),
  ];
}

async function postView() {
  return cardify([
    el('h3', { class: 'sec' }, 'Опублікувати новину'),
    el('form', { onsubmit: submit('/admin/post', 'Опубліковано') },
      choice('category', [['news', 'Новина'], ['announcement', 'Оголошення']]),
      field('title', { placeholder: 'Заголовок', required: true }),
      el('textarea', { name: 'body', rows: 5, placeholder: 'Текст', required: true }),
      field('url', { placeholder: 'Посилання https:// (необов’язково)' }),
      el('label', { class: 'check' }, field('notify', { type: 'checkbox' }), el('span', {}, 'Надіслати всім, хто підписаний на новини')),
      el('button', { class: 'btn' }, 'Опублікувати')),
  ]);
}

async function inboxView() {
  const data = await api('/admin/overview');
  return [
    el('h2', {}, 'Звернення студентів'),
    el('p', { class: 'muted small' }, 'Нові звернення також приходять у бот адміністрації. Відповісти можна тут або там, через «Відповісти».'),
    el('div', { class: 'card' }, ...(data.feedback.length ? data.feedback.map((f) => el('div', { class: 'item col' },
      el('div', { class: 'muted small' }, `№${f.id} · ${f.first_name || 'Користувач'} · ${kyivTime(f.created_at)}`),
      el('div', { class: 'body' }, f.text),
      f.answer
        ? el('div', { class: 'answer' }, f.answer)
        : el('form', { onsubmit: submit('/admin/answer', 'Відповідь надіслано') },
          field('id', { type: 'hidden', value: f.id }),
          el('textarea', { name: 'answer', rows: 2, placeholder: 'Відповідь', required: true }),
          el('button', { class: 'btn quiet' }, 'Відповісти')))) : [el('p', { class: 'muted' }, 'Звернень поки немає.')])),
  ];
}

async function statusView() {
  const group = state.group || state.me.groups[0]?.name;
  const [data, files, report] = await Promise.all([api('/admin/overview'), api('/admin/files'), group ? api(`/admin/report?${q({ group })}`) : null]);
  const s = data.stats;
  return cardify([
    el('h3', { class: 'sec' }, 'Файли розкладу'),
    el('p', { class: 'muted small' }, 'Перешліть .xlsx з каналу в бот адміністрації, і розклад оновиться за кілька секунд. Про нові файли в каналі бот нагадає сам.'),
    ...(files.files.length ? files.files.map((f) => el('div', { class: 'item' }, el('span', {}, f.name), el('span', { class: 'small muted' }, kyivTime(f.created_at))))
      : [el('p', { class: 'muted' }, 'Ще жодного файлу не надіслано.')]),
    el('h3', { class: 'sec' }, 'Користувачі'),
    el('table', {},
      el('tr', {}, el('td', {}, 'Відкривали застосунок'), el('td', {}, String(s.users))),
      el('tr', {}, el('td', {}, 'Отримують новини'), el('td', {}, String(s.news))),
      el('tr', {}, el('td', {}, 'Отримують нагадування'), el('td', {}, String(s.reminders))),
      el('tr', {}, el('td', {}, 'Повідомлень чекають відправки'), el('td', {}, String(s.pending)))),
    el('h3', { class: 'sec' }, 'Канали коледжу'),
    ...data.channels.map((c) => el('div', { class: 'item' },
      el('span', {}, `t.me/${c.channel}`, c.error && el('div', { class: 'small danger' }, `Помилка: ${c.error}`)),
      el('span', { class: 'small muted' }, kyivTime(c.last_run)))),
    el('button', {
      class: 'btn quiet',
      onclick: guard(async () => {
        const { report: r } = await api('/admin/sync', {});
        toast(`Нових публікацій: ${r.reduce((n, x) => n + x.added, 0)}`);
        render();
      }),
    }, 'Перевірити канали зараз'),
    el('h3', { class: 'sec' }, 'Скільки пар проведено'),
    el('button', { type: 'button', class: 'pick-line', onclick: () => openPicker() }, el('b', {}, group || 'Оберіть групу'), el('span', {}, 'інша група')),
    report?.counter_ok
      ? [el('table', {}, el('tr', {}, el('th', {}, 'Предмет'), el('th', {}, 'Було'), el('th', {}, 'За семестр')),
        report.rows.map((r) => el('tr', {}, el('td', {}, r.subject), el('td', {}, String(r.done)), el('td', {}, String(r.planned))))),
      el('p', { class: 'muted small' }, `Семестр ${shortDate(report.semester.start_date)}–${shortDate(report.semester.end_date)}. Скасовані пари та вихідні не рахуються.`)]
      : el('p', { class: 'muted' }, 'Лічильник увімкнеться, коли буде завантажено розклад усіх тижнів семестру. Зараз цифри були б хибними.'),
  ]);
}

// Усе, що йде після заголовка розділу, збираємо в одну картку.
function cardify(nodes) {
  const out = [];
  let card = null;
  for (const n of nodes.flat(2).filter(Boolean)) {
    if (n.matches?.('h3.sec')) { out.push(n); card = el('div', { class: 'card' }); out.push(card); } else if (card) card.append(n); else out.push(n);
  }
  return out;
}

const ICONS = {
  today: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  week: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  news: 'M5 4h11v16H6a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1zM16 8h3v10a2 2 0 0 1-2 2M8 8h5M8 12h5M8 16h3',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  changes: 'M4 7h12l-3-3M20 17H8l3 3',
  content: 'M4 5h16v4H4zM4 13h7v6H4zM15 13h5M15 17h5',
  post: 'M4 20l4-1 11-11-3-3L5 16zM14 6l3 3',
  inbox: 'M4 13l3-8h10l3 8v6H4zM4 13h5l1 2h4l1-2h5',
  status: 'M5 20V10M12 20V4M19 20v-7',
};
const icon = (key) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[key]);
  if (key === 'more') path.setAttribute('stroke-width', '3.2');
  svg.append(path);
  return svg;
};

const VIEWS = ADMIN ? {
  changes: ['Заміни', changesView],
  content: ['Розділи', contentView],
  post: ['Новина', postView],
  inbox: ['Звернення', inboxView],
  status: ['Стан', statusView],
} : {
  today: ['Сьогодні', todayView],
  week: ['Тиждень', weekView],
  search: ['Пошук', searchView],
  news: ['Новини', newsView],
  more: ['Ще', moreView],
};

const render = guard(async () => {
  const id = ++renderId;
  document.getElementById('tabs').replaceChildren(...Object.entries(VIEWS)
    .map(([key, [label]]) => el('button', { 'aria-current': key === state.tab ? 'page' : null, onclick: () => { state.tab = key; tg?.HapticFeedback?.selectionChanged(); render(); } }, icon(key), label)));
  const nodes = (await VIEWS[state.tab][1]()).flat(3).filter((n) => n != null && n !== false && n !== '');
  // Якщо користувач уже перейшов далі, застарілу відповідь не показуємо.
  if (id === renderId) {
    view.replaceChildren(...nodes);
    window.scrollTo(0, 0);
  }
});

const saveMe = () => api('/me', { preferred_group: state.group || '', news_on: state.me.news_on, reminder_on: state.me.reminder_on });

const load = guard(async () => {
  state.me = await api('/me');
  setClock(state.me.now);
  if (!ADMIN) festive = applyFestive(state.me.now.date, tg, dark);
  const known = new Set(state.me.groups.map((g) => g.name));
  const saved = localStorage.getItem('group');
  state.group = state.me.preferred_group || (known.has(saved) ? saved : null);
  if (!ADMIN && !state.me.preferred_group && state.group) saveMe().catch(() => {});
  // У неділю одразу показуємо наступний тиждень.
  const today = state.me.now.date;
  state.date = new Date(`${today}T00:00:00Z`).getUTCDay() === 0 ? addDays(today, 1) : today;
  state.day = state.date;
  if (!ADMIN) drawGroupButton();
  await render();
});

if (!ADMIN) document.getElementById('group').addEventListener('click', () => openPicker());
setInterval(() => state.tab === 'today' && !document.hidden && render(), 60_000);

load();
