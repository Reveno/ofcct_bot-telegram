// Живий фон картки «зараз» під погоду: дощ, сніг, гроза, хмари, туман, зорі. Один canvas, без бібліотек.
// Стан частинок спільний, тож щохвилинне перемальовування екрана не «перезапускає» дощ.
const states = {}; // окремо для кожного виду погоди
const rnd = (a, b) => a + Math.random() * (b - a);
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

function spawn(kind, w, h) {
  const n = (k) => Math.round(k * (w * h) / (360 * 260)); // густота не залежить від розміру картки
  if (kind === 'rain' || kind === 'storm') {
    return Array.from({ length: n(kind === 'storm' ? 110 : 80) }, () => ({ x: rnd(-40, w + 40), y: rnd(-h, h), len: rnd(10, 22), v: rnd(0.55, 0.95), a: rnd(0.18, 0.45) }));
  }
  if (kind === 'snow') {
    return Array.from({ length: n(55) }, () => ({ x: rnd(0, w), y: rnd(0, h), r: rnd(1, 2.6), v: rnd(0.012, 0.035), ph: rnd(0, 6.3), sw: rnd(0.4, 1.2), a: rnd(0.45, 0.9) }));
  }
  if (kind === 'cloudy' || kind === 'partly' || kind === 'fog') {
    return Array.from({ length: kind === 'partly' ? 3 : 5 }, (_, i) => ({ x: rnd(0, w), y: rnd(0.1, 0.9) * h, r: rnd(0.35, 0.6) * w, v: rnd(0.004, 0.01) * (i % 2 ? 1 : 0.7), a: kind === 'fog' ? rnd(0.07, 0.12) : rnd(0.05, 0.09) }));
  }
  if (kind === 'stars') {
    return Array.from({ length: n(45) }, () => ({ x: rnd(0, w), y: rnd(0, h), r: rnd(0.5, 1.3), ph: rnd(0, 6.3), sp: rnd(0.0008, 0.002) }));
  }
  return [];
}

function draw(ctx, kind, w, h, dt, t) {
  ctx.clearRect(0, 0, w, h);
  const shared = states[kind];
  const items = shared.items;
  if (kind === 'rain' || kind === 'storm') {
    const slant = 0.22;
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.1;
    for (const d of items) {
      d.y += d.v * dt;
      d.x -= d.v * dt * slant;
      if (d.y - d.len > h) { d.y = rnd(-40, -10); d.x = rnd(0, w + 60); }
      ctx.strokeStyle = `rgba(214, 228, 242, ${d.a})`;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x + d.len * slant, d.y - d.len);
      ctx.stroke();
    }
    if (kind === 'storm') {
      if (!shared.nextFlash) shared.nextFlash = t + rnd(4000, 9000);
      if (t > shared.nextFlash) { shared.flash = 1; shared.nextFlash = t + rnd(6000, 12000); }
      if (shared.flash > 0.01) {
        // подвійний спалах, як у справжній блискавки, і дуже приглушений
        const f = shared.flash;
        ctx.fillStyle = `rgba(235, 242, 255, ${(f > 0.6 ? f : f * (0.5 + 0.5 * Math.sin(t / 40))) * 0.22})`;
        ctx.fillRect(0, 0, w, h);
        shared.flash *= Math.pow(0.992, dt);
      }
    }
  } else if (kind === 'snow') {
    for (const s of items) {
      s.y += s.v * dt;
      s.ph += 0.0012 * dt;
      if (s.y - s.r > h) { s.y = -4; s.x = rnd(0, w); }
      const x = s.x + Math.sin(s.ph) * 8 * s.sw;
      ctx.fillStyle = `rgba(255, 255, 255, ${s.a})`;
      ctx.beginPath();
      ctx.arc(x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'cloudy' || kind === 'partly' || kind === 'fog') {
    for (const c of items) {
      c.x += c.v * dt;
      if (c.x - c.r > w) c.x = -c.r;
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, c.r);
      g.addColorStop(0, `rgba(255, 255, 255, ${c.a})`);
      g.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(c.x - c.r, c.y - c.r, c.r * 2, c.r * 2);
    }
    if (kind === 'fog') {
      for (let i = 0; i < 4; i++) {
        const y = h * (0.3 + i * 0.2) + Math.sin(t / 3000 + i) * 6;
        const g = ctx.createLinearGradient(0, y - 14, 0, y + 14);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(0.5, 'rgba(255,255,255,0.07)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, y - 14, w, 28);
      }
    }
  } else if (kind === 'stars') {
    for (const s of items) {
      const a = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(s.ph + t * s.sp));
      ctx.fillStyle = `rgba(255, 255, 255, ${a})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// Повертає <canvas>, який сам анімується, поки він на сторінці.
export function sky(weather) {
  const kind = weather.kind === 'clear' ? (weather.day ? null : 'stars') : weather.kind;
  const canvas = document.createElement('canvas');
  canvas.className = 'sky';
  canvas.setAttribute('aria-hidden', 'true');
  if (!kind) return canvas; // ясний день: лише сонячне сяйво з CSS
  const ctx = canvas.getContext('2d');
  let size = '';
  let last = performance.now();
  const frame = (t) => {
    if (!canvas.isConnected && t - last > 2000) return; // картку прибрали — зупиняємось
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w && h) {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      if (size !== `${w}x${h}x${dpr}`) {
        size = `${w}x${h}x${dpr}`;
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (!states[kind]) states[kind] = { items: spawn(kind, w, h), flash: 0, nextFlash: 0 };
      }
      draw(ctx, kind, w, h, Math.min(t - last, 50), t);
    }
    last = t;
    if (!still) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return canvas;
}

const ICON = { clear: ['clear-day', 'clear-night'], partly: ['partly-cloudy-day', 'partly-cloudy-night'], cloudy: ['cloudy'], fog: ['fog'], rain: ['rain'], snow: ['snow'], storm: ['thunderstorms-rain'] };
// Анімовані іконки Meteocons (MIT, Bas Milius), лежать у /wx.
export function weatherIcon(weather) {
  const img = document.createElement('img');
  const names = ICON[weather.kind] || ICON.cloudy;
  img.src = `/wx/${weather.drizzle ? 'drizzle' : names[weather.day ? 0 : names.length - 1]}.svg`;
  img.alt = '';
  img.width = img.height = 34;
  return img;
}
