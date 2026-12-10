// Укриття біля коледжу: міні-карта (Leaflet + OpenStreetMap) з пішохідними маршрутами від коледжу та список.
const COLLEGE = [46.414003, 30.722899]; // вул. Академіка Корольова, 5/2
const LEAFLET = 'https://unpkg.com/leaflet@1.9.4/dist/';
let loading;

function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  loading ||= new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `${LEAFLET}leaflet.css`;
    document.head.append(css);
    const js = document.createElement('script');
    js.src = `${LEAFLET}leaflet.js`;
    js.onload = () => resolve(window.L);
    js.onerror = () => { loading = null; reject(new Error('Карта не завантажилась')); };
    document.head.append(js);
  });
  return loading;
}

const minutes = (m) => Math.max(1, Math.ceil(m / 80)); // ~80 м на хвилину спокійним кроком

export function shelterBlock(shelters, { el, openLink }) {
  const box = el('div', { class: 'map', role: 'img', 'aria-label': 'Карта укриттів біля коледжу' }, el('span', { class: 'muted small' }, 'Завантажуємо карту…'));
  let focus = () => {};
  const items = shelters.map((s, i) => el('li', { class: s.main ? 'main' : '' },
    el('button', { type: 'button', class: 'shelter', onclick: () => focus(i) },
      el('i', { class: 'dot', 'aria-hidden': 'true' }, String(i + 1)),
      el('span', {},
        el('b', {}, s.name, s.main ? el('em', {}, 'основне') : null),
        el('span', { class: 'muted small' }, `${s.address} · ${s.distance} м, ~${minutes(s.distance)} хв пішки`),
        s.notes ? el('span', { class: 'small' }, s.notes) : null)),
    el('button', { type: 'button', class: 'link small', onclick: () => openLink(`https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}&travelmode=walking`) }, 'Маршрут у Google Maps')));

  // Карту малюємо, коли блок уже на сторінці (Leaflet рахує розміри контейнера).
  requestAnimationFrame(() => loadLeaflet().then((L) => {
    if (!box.isConnected) return;
    box.textContent = '';
    const map = L.map(box, { zoomControl: false, attributionControl: true, scrollWheelZoom: false });
    // Цілі рівні масштабу: дробовий масштаб розтягує тайли й вони «пікселять».
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    const path = (s) => (s.route.length ? s.route : [COLLEGE, [s.lat, s.lng]]);
    const opts = { lineJoin: 'round', lineCap: 'round', smoothFactor: 1.5 };
    // біла «обводка» під лінією, щоб маршрут читався на будь-якому фоні
    const casings = shelters.map((s) => L.polyline(path(s), { ...opts, className: 'route-casing', weight: s.main ? 9 : 7 }).addTo(map));
    const lines = shelters.map((s) => L.polyline(path(s), { ...opts, className: s.main ? 'route main' : 'route', weight: s.main ? 5 : 4 }).addTo(map));
    shelters.forEach((s, i) => L.marker([s.lat, s.lng], { icon: L.divIcon({ className: `pin${s.main ? ' main' : ''}`, html: String(i + 1), iconSize: [26, 26] }) }).addTo(map).bindTooltip(s.name));
    L.marker(COLLEGE, { icon: L.divIcon({ className: 'pin college', html: '🏫', iconSize: [30, 30] }) }).addTo(map).bindTooltip('Коледж');
    const all = L.latLngBounds([COLLEGE, ...shelters.flatMap((s) => [[s.lat, s.lng], ...s.route])]);
    map.fitBounds(all, { padding: [10, 10] });
    focus = (i) => {
      lines.forEach((l, j) => l.setStyle({ opacity: j === i ? 1 : 0.3 }));
      casings.forEach((l, j) => l.setStyle({ opacity: j === i ? 1 : 0.3 }));
      casings[i].bringToFront();
      lines[i].bringToFront();
      map.fitBounds(lines[i].getBounds().extend(COLLEGE), { padding: [36, 36] });
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  }).catch((e) => { box.textContent = e.message; }));

  return [box, el('ol', { class: 'shelters' }, items)];
}
