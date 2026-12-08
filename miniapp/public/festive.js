// Новорічне оформлення: вмикається само з 1 грудня до 14 січня (за київською датою) і саме вимикається.
// Спокійно: хвойно-зелений, золото, журавлинний; гірлянда на картці «зараз», легкий сніг на фоні, відлік до свят.
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

export const isFestive = (date) => date.slice(5) >= '12-01' || date.slice(5) <= '01-14';

export function applyFestive(date, tg, dark) {
  if (!isFestive(date)) return false;
  document.documentElement.dataset.season = 'newyear';
  const bg = dark ? '#0e1612' : '#f3efe6';
  tg?.setHeaderColor?.(bg);
  tg?.setBackgroundColor?.(bg);
  tg?.setBottomBarColor?.(dark ? '#16201b' : '#fffdf8');
  if (!document.querySelector('.festive-font')) {
    const font = document.createElement('link');
    font.rel = 'stylesheet';
    font.className = 'festive-font';
    font.href = 'https://fonts.googleapis.com/css2?family=Ruslan+Display&display=swap';
    document.head.append(font);
  }
  pageSnow(dark);
  decorateHeader();
  return true;
}

// Гірлянда вздовж верхнього краю картки: дріт і лампочки, що по черзі м’яко світяться.
export function garland() {
  const box = document.createElement('div');
  box.className = 'garland';
  box.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 100 14');
  svg.setAttribute('preserveAspectRatio', 'none');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  const n = 11;
  let d = 'M-2 4';
  for (let i = 0; i < n; i++) d += ` Q${(i + 0.5) * (100 / n)} 13 ${(i + 1) * (100 / n)} 4`;
  path.setAttribute('d', d);
  path.setAttribute('vector-effect', 'non-scaling-stroke');
  svg.append(path);
  box.append(svg);
  const colors = ['gold', 'berry', 'ice', 'pine'];
  for (let i = 0; i < n; i++) {
    const b = document.createElement('i');
    b.className = colors[i % colors.length];
    b.style.left = `${(i + 0.5) * (100 / n)}%`;
    b.style.animationDelay = `${(i * 0.37) % 2.4}s`;
    box.append(b);
  }
  return box;
}

const DAY = 86400000;
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
const days = (n) => `${n} ${plural(n, 'день', 'дні', 'днів')}`;

// Маленька святкова смужка під карткою «зараз».
export function festiveBanner(date) {
  if (!isFestive(date)) return null;
  const today = Date.parse(`${date}T00:00:00Z`);
  const y = Number(date.slice(0, 4));
  const xmas = Date.parse(`${y}-12-25T00:00:00Z`);
  const ny = Date.parse(`${date.slice(5) >= '12-01' ? y + 1 : y}-01-01T00:00:00Z`);
  let title;
  let sub;
  if (date.slice(5) === '12-25') { title = 'Веселого Різдва!'; sub = `До Нового року ${days((ny - today) / DAY)}`; }
  else if (date.slice(5) === '12-31') { title = 'Сьогодні новорічна ніч'; sub = 'Гарно відсвяткувати!'; }
  else if (date.slice(5) >= '12-01') {
    title = `До Нового року ${days((ny - today) / DAY)}`;
    sub = today < xmas ? `до Різдва ${days((xmas - today) / DAY)}` : 'Різдво вже позаду, свята тривають';
  } else if (date.slice(5) <= '01-03') { title = 'З Новим роком!'; sub = 'Хай рік буде легким, а сесія — успішною'; }
  else return null;

  const box = document.createElement('div');
  box.className = 'festive';
  box.innerHTML = '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="star" d="M16 1.5l1.6 3.3 3.6.5-2.6 2.5.6 3.6L16 9.7l-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z"/>'
    + '<path class="tree" d="M16 9l5 6h-2.5l5 6h-3l5 6.5H6.5L11.5 21h-3l5-6H11z"/><path class="trunk" d="M14.5 27.5h3V31h-3z"/>'
    + '<circle class="b1" cx="13" cy="19" r="1.2"/><circle class="b2" cx="19.5" cy="23.5" r="1.2"/><circle class="b3" cx="17" cy="14.5" r="1"/></svg>';
  const text = document.createElement('div');
  const b = document.createElement('b');
  b.textContent = title;
  const s = document.createElement('span');
  s.textContent = sub;
  text.append(b, s);
  box.append(text);
  return box;
}

// Легкий сніг на фоні сторінки (поза картками). Кілька десятків сніжинок, без бібліотек.
function pageSnow(dark) {
  if (document.querySelector('canvas.page-snow')) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'page-snow';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  const color = dark ? '255, 255, 255' : '120, 150, 135';
  let flakes = [];
  let w = 0;
  let h = 0;
  const resize = () => {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = innerWidth;
    h = innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.round(Math.min(60, (w * h) / 9000));
    flakes = Array.from({ length: count }, (_, i) => {
      const crystal = i % 4 === 0; // кожна четверта — справжня сніжинка-кристал, решта — дрібний сніг
      return {
        x: Math.random() * w, y: Math.random() * h, ph: Math.random() * 6.3,
        crystal, r: crystal ? 5 + Math.random() * 6 : 0.8 + Math.random() * 1.8,
        v: crystal ? 0.008 + Math.random() * 0.012 : 0.01 + Math.random() * 0.025,
        rot: Math.random() * 6.3, spin: (Math.random() - 0.5) * 0.0008,
        a: crystal ? (dark ? 0.35 : 0.45) + Math.random() * 0.25 : (dark ? 0.25 : 0.3) + Math.random() * 0.35,
      };
    });
  };
  resize();
  addEventListener('resize', resize);
  let last = performance.now();
  const frame = (t) => {
    const dt = Math.min(t - last, 50);
    last = t;
    ctx.clearRect(0, 0, w, h);
    for (const f of flakes) {
      f.y += f.v * dt;
      f.ph += 0.001 * dt;
      if (f.y > h + 14) { f.y = -14; f.x = Math.random() * w; }
      const x = f.x + Math.sin(f.ph) * 10;
      if (f.crystal) {
        f.rot += f.spin * dt;
        crystal(ctx, x, f.y, f.r, f.rot, `rgba(${color}, ${f.a})`);
      } else {
        ctx.fillStyle = `rgba(${color}, ${f.a})`;
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (!still) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// Шестипроменева сніжинка: промінь і дві пари гілочок.
function crystal(ctx, x, y, r, rot, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.strokeStyle = color;
  ctx.lineWidth = r > 8 ? 1.3 : 1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -r);
    for (const [at, len] of [[0.45, 0.32], [0.72, 0.22]]) {
      ctx.moveTo(0, -r * at);
      ctx.lineTo(-r * len, -r * (at + len * 0.8));
      ctx.moveTo(0, -r * at);
      ctx.lineTo(r * len, -r * (at + len * 0.8));
    }
    ctx.rotate(Math.PI / 3);
  }
  ctx.stroke();
  ctx.restore();
}

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

// Хвойний вінок навколо герба з ягідками, золотим бантом і трохи снігу; ялинкові кульки в шапці.
function decorateHeader() {
  const crest = document.querySelector('.crest');
  if (crest && !crest.parentElement.classList.contains('crest-wrap')) {
    const wrap = document.createElement('span');
    wrap.className = 'crest-wrap';
    crest.replaceWith(wrap);
    wrap.append(crest, wreath());
  }
  const top = document.querySelector('header.top');
  if (top && !top.querySelector('.baubles')) {
    const box = document.createElement('div');
    box.className = 'baubles';
    box.setAttribute('aria-hidden', 'true');
    for (const [cls, len, size] of [['pine', 30, 20], ['gold', 50, 24], ['berry', 18, 17]]) {
      const b = document.createElement('span');
      b.className = `bauble ${cls}`;
      b.style.setProperty('--len', `${len}px`);
      b.style.setProperty('--size', `${size}px`);
      b.append(document.createElement('i'));
      box.append(b);
    }
    top.append(box);
  }
}

function wreath() {
  const svg = svgEl('svg', { viewBox: '0 0 64 64', class: 'wreath', 'aria-hidden': 'true' });
  const greens = ['#2f6b4f', '#1f5c45', '#4c8a68', '#3a7a5a'];
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * 360;
    const tilt = i % 2 ? 38 : -38;
    const leaf = svgEl('ellipse', { cx: 32, cy: 6.5 + (i % 3) * 0.8, rx: 1.5, ry: 4.4, fill: greens[i % greens.length],
      transform: `rotate(${a} 32 32) rotate(${tilt} 32 ${6.5 + (i % 3) * 0.8})` });
    svg.append(leaf);
  }
  // трохи снігу зверху
  for (const [a, r] of [[-30, 1.6], [-12, 2.1], [8, 1.7], [25, 1.4]]) {
    svg.append(svgEl('circle', { cx: 32, cy: 4.6, r, fill: '#ffffff', opacity: 0.92, transform: `rotate(${a} 32 32)` }));
  }
  // ягідки
  for (const [a, dx] of [[218, 0], [226, 1.5], [233, -0.5], [128, 0], [136, 1]]) {
    svg.append(svgEl('circle', { cx: 32 + dx, cy: 6, r: 2.1, fill: '#b8382f', transform: `rotate(${a} 32 32)` }));
    svg.append(svgEl('circle', { cx: 31.3 + dx, cy: 5.3, r: 0.6, fill: '#ffd7d2', transform: `rotate(${a} 32 32)` }));
  }
  // бант унизу
  const bow = svgEl('g', { transform: 'translate(32 58)' });
  bow.append(
    svgEl('path', { d: 'M0 0C-3-4-9-5-9-1S-3 2 0 0z', fill: '#c9973a' }),
    svgEl('path', { d: 'M0 0C3-4 9-5 9-1S3 2 0 0z', fill: '#c9973a' }),
    svgEl('path', { d: 'M-1 0l-4 6M1 0l4 6', stroke: '#b5842c', 'stroke-width': 1.6, 'stroke-linecap': 'round' }),
    svgEl('circle', { r: 1.8, fill: '#e2b75c' }),
  );
  svg.append(bow);
  return svg;
}
