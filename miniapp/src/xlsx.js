// Мінімальний читач .xlsx без залежностей: розпаковує zip і читає аркуші як таблиці значень.
// Працює і в Cloudflare Workers, і в Node 18+ (DecompressionStream).

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(buf) {
  const b = new Uint8Array(buf);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Це не файл Excel (.xlsx)');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const files = new Map();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extra = v.getUint16(p + 30, true);
    const comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
    files.set(name, { method, size, local });
    p += 46 + nameLen + extra + comment;
  }
  return {
    has: (name) => files.has(name),
    async text(name) {
      const f = files.get(name);
      if (!f) return '';
      const start = f.local + 30 + v.getUint16(f.local + 26, true) + v.getUint16(f.local + 28, true);
      const raw = b.subarray(start, start + f.size);
      return dec.decode(f.method === 8 ? await inflate(raw) : raw);
    },
  };
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#'
  ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
  : ENT[e] ?? m));
const attr = (tag, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m ? unxml(m[1]) : null; };
const runText = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t\s*\/>/g)].map((m) => unxml(m[1] || '')).join('');

export function colIndex(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + ch.charCodeAt(0) - 64;
  return n;
}
const ref = (r) => { const m = /^([A-Z]+)(\d+)$/.exec(r); return { col: colIndex(m[1]), row: Number(m[2]) }; };

// Повертає [{ name, cells: Map<"r:c", value>, merges: [{r1,c1,r2,c2}], maxRow, maxCol }].
// Числа — Number, текст — String, дати лишаються числами Excel (їх розпізнає розбір розкладу).
export async function readXlsx(buf) {
  const zip = await unzip(buf);
  const shared = [...(await zip.text('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => runText(m[1]));
  const wb = await zip.text('xl/workbook.xml');
  const rels = await zip.text('xl/_rels/workbook.xml.rels');
  const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')]));
  const sheets = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    let path = target.get(attr(m[0], 'r:id')) || '';
    path = path.startsWith('/') ? path.slice(1) : `xl/${path}`;
    const xml = await zip.text(path);
    const cells = new Map();
    let maxRow = 0, maxCol = 0;
    for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const head = `<c${c[1]}>`;
      const { row, col } = ref(attr(head, 'r'));
      const type = attr(head, 't');
      const body = c[2] || '';
      let value = null;
      if (type === 'inlineStr') value = runText(body);
      else {
        const vm = /<v>([\s\S]*?)<\/v>/.exec(body);
        if (vm) {
          const raw = unxml(vm[1]);
          if (type === 's') value = shared[Number(raw)] ?? '';
          else if (type === 'str' || type === 'e') value = raw;
          else if (type === 'b') value = raw === '1';
          else value = Number(raw);
        }
      }
      if (value === null || value === '') continue;
      cells.set(`${row}:${col}`, value);
      if (row > maxRow) maxRow = row;
      if (col > maxCol) maxCol = col;
    }
    const merges = [...xml.matchAll(/<mergeCell\b[^>]*ref="([A-Z]+\d+):([A-Z]+\d+)"/g)].map((mm) => {
      const a = ref(mm[1]), z = ref(mm[2]);
      if (z.row > maxRow) maxRow = z.row;
      if (z.col > maxCol) maxCol = z.col;
      return { r1: a.row, c1: a.col, r2: z.row, c2: z.col };
    });
    sheets.push({ name: attr(m[0], 'name'), cells, merges, maxRow, maxCol });
  }
  return sheets;
}
