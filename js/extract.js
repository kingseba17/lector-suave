// Extrae el texto de un PDF y lo convierte en bloques (títulos y párrafos) partidos en frases.
//
// Resultado guardado en IndexedDB ("texts"):
//   { bookId, version, hasText, textPages, totalChars,
//     blocks: [{ type: 'h'|'p'|'empty', text, page, breaks: [[offset, page]...], sents: [[ini, fin]...] }] }
//
// - Quita encabezados, pies y números de página que se repiten.
// - Une palabras cortadas con guion al final de la línea ("compu-" + "tador").
// - Une párrafos que siguen en la página siguiente.

export const EXTRACT_VERSION = 2; // subir el número obliga a volver a extraer el texto guardado

// ---------- 1. Líneas de cada página ----------
function pageLines(items, viewport) {
  const lines = [];
  let cur = null;
  for (const it of items) {
    if (!it.str || !it.str.trim()) {
      if (cur && it.hasEOL) cur.eol = true;
      continue;
    }
    const [a, b] = it.transform;
    const size = Math.hypot(a, b) || it.height || 10;
    const [x, y] = viewport.convertToViewportPoint(it.transform[4], it.transform[5]);
    const w = it.width || 0;
    const sameLine = cur && !cur.eol && Math.abs(y - cur.y) < size * 0.45 && x > cur.x - size;
    if (sameLine) {
      const gap = x - cur.right;
      const needSpace = gap > size * 0.12 && !/\s$/.test(cur.text) && !/^\s/.test(it.str);
      cur.text += (needSpace ? ' ' : '') + it.str;
      cur.right = Math.max(cur.right, x + w);
      cur.size = Math.max(cur.size, size);
    } else {
      cur = { text: it.str, x, y, right: x + w, size, eol: false };
      lines.push(cur);
    }
    if (it.hasEOL) cur.eol = true;
  }
  for (const l of lines) l.text = clean(l.text);
  return lines.filter((l) => l.text);
}

function clean(s) {
  return s
    .replace(/­/g, '')                          // guion suave invisible
    .replace(/[ﬀ-ﬆ]/g, (c) => ({ 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st' }[c]))
    .replace(/[\u0000-\u0008\u000B-\u001F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------- 2. Encabezados, pies y números de página ----------
const PAGE_NUM = /^[\s\-–—·|]*((p[aá]g(ina)?|p)\.?\s*)?(\d{1,4}|[ivxlcdm]{1,7})(\s*(de|\/|of)\s*\d{1,4})?[\s\-–—·|]*$/i;
const keyOf = (t) => t.toLowerCase().replace(/\d+/g, '#').replace(/[^\p{L}#]+/gu, ' ').trim();

function stripRunningHeads(pages) {
  const n = pages.length;
  const counts = new Map();
  const candidates = pages.map(({ lines, height }) => {
    // Por posición en la página, no por orden en el archivo (muchos PDFs dibujan el pie primero)
    const byY = [...lines].sort((a, b) => a.y - b.y);
    const top = byY.slice(0, 3).filter((l) => l.y < height * 0.14);
    const bottom = byY.slice(-3).filter((l) => l.y > height * 0.86);
    const set = new Set([...top, ...bottom]);
    for (const k of new Set([...set].map((l) => keyOf(l.text)))) if (k) counts.set(k, (counts.get(k) || 0) + 1);
    return set;
  });
  const threshold = Math.max(2, Math.ceil(n * 0.3));
  pages.forEach((p, i) => {
    p.lines = p.lines.filter((l) => {
      if (!candidates[i].has(l)) return true;
      if (PAGE_NUM.test(l.text)) return false;
      const k = keyOf(l.text);
      return !(n >= 3 && k && counts.get(k) >= threshold);
    });
  });
}

// ---------- 3. Estadísticas tipográficas ----------
function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function stats(pages) {
  const sizes = [], gaps = [], lefts = [], widths = [];
  for (const { lines } of pages) {
    lines.forEach((l, i) => {
      for (let k = 0; k < Math.min(l.text.length, 80); k += 10) sizes.push(l.size); // ponderado por largo
      lefts.push(Math.round(l.x));
      widths.push(l.right - l.x);
      const prev = lines[i - 1];
      if (prev && Math.abs(prev.size - l.size) < 0.5) {
        const g = l.y - prev.y;
        if (g > 0 && g < l.size * 3) gaps.push(g);
      }
    });
  }
  const body = median(sizes) || 10;
  const sortedW = widths.sort((a, b) => a - b);
  return {
    body,
    gap: median(gaps) || body * 1.3,
    width: sortedW[Math.floor(sortedW.length * 0.9)] || 400,
  };
}

// ---------- 4. Bloques (títulos y párrafos) ----------
const ENDS_SENTENCE = /[.!?…:»"”)\]]$/;

function buildBlocks(pages, st) {
  const blocks = [];
  let block = null;
  let prev = null;

  const push = (type, line, page) => {
    block = { type, text: line.text, page, breaks: [], lineX: line.x, size: line.size };
    blocks.push(block);
  };

  pages.forEach(({ lines }, pi) => {
    const page = pi + 1;
    if (!lines.length) {
      blocks.push({ type: 'empty', text: '', page, breaks: [] });
      block = null; prev = null;
      return;
    }
    const left = Math.min(...lines.map((l) => l.x));
    lines.forEach((line, li) => {
      const isHeading = line.size >= st.body * 1.18 && line.text.length < 160;
      const type = isHeading ? 'h' : 'p';
      let newBlock = !block || block.type !== type;

      if (!newBlock && li === 0) {
        // Primera línea de la página: ¿sigue el párrafo de la página anterior?
        // (solo si la frase quedó a medias y no es un título)
        newBlock = type === 'h' || ENDS_SENTENCE.test(block.text);
      } else if (!newBlock && prev) {
        if (type === 'h') newBlock = Math.abs(line.size - prev.size) > 0.5 || line.y - prev.y > line.size * 2.2;
        else {
          const gap = line.y - prev.y;
          const bigGap = gap > st.gap * 1.45 || gap < -st.gap; // salto grande o cambio de columna
          const indent = line.x > prev.x + st.body * 0.8 && line.x > left + st.body * 0.8;
          const shortPrev = prev.right - left < st.width * 0.72 && ENDS_SENTENCE.test(prev.text);
          const sizeChange = Math.abs(line.size - prev.size) > st.body * 0.15;
          newBlock = bigGap || indent || shortPrev || sizeChange;
        }
      }

      if (newBlock) push(type, line, page);
      else appendLine(block, line.text, page);
      prev = line;
    });
  });

  return blocks.map(({ type, text, page, breaks }) => ({ type, text, page, breaks }));
}

function appendLine(block, text, page) {
  const pageChanged = (block.breaks.at(-1)?.[1] ?? block.page) !== page;
  const hyphen = /[\p{L}]-$/u.test(block.text) && /^\p{Ll}/u.test(text);
  if (hyphen) block.text = block.text.slice(0, -1);
  else block.text += ' ';
  if (pageChanged) block.breaks.push([block.text.length, page]);
  block.text += text;
}

// ---------- 5. Frases ----------
const ABBR = new Set(('sr sra srta sres dr dra dres lic ing prof profa arq etc ej p pp pág págs núm nº no vol vols cap caps ' +
  'art arts fig figs ed eds trad cf vs aprox tel av ud uds vd vds st mr mrs ms jr sto sta ib ibid op cit col cols ' +
  'ene feb mar abr may jun jul ago sep sept oct nov dic a.c d.c i.e e.g').split(' '));

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('es', { granularity: 'sentence' }) : null;

export function splitSentences(text) {
  let raw = [];
  if (segmenter) {
    for (const s of segmenter.segment(text)) raw.push([s.index, s.index + s.segment.length]);
  } else {
    const re = /[^.!?…]+(?:[.!?…]+["»”')\]]*|$)\s*/g;
    let m;
    while ((m = re.exec(text))) { if (!m[0]) break; raw.push([m.index, m.index + m[0].length]); }
  }
  // Une cortes falsos: abreviaturas ("Sr."), iniciales ("J. R."), números ("3.") y frases que siguen en minúscula
  const out = [];
  for (const [a, b] of raw) {
    const prev = out.at(-1);
    if (prev) {
      const prevText = text.slice(prev[0], prev[1]).trimEnd();
      const lastWord = (prevText.match(/([\p{L}.]+)\.$/u)?.[1] || '').toLowerCase();
      const startsLower = /^\s*\p{Ll}/u.test(text.slice(a, b));
      const initial = /(^|\s)\p{Lu}\.$/u.test(prevText);
      const number = /\d\.$/.test(prevText) && /^\s*\d/.test(text.slice(a, b));
      if (ABBR.has(lastWord) || initial || number || startsLower) { prev[1] = b; continue; }
    }
    out.push([a, b]);
  }
  // Recorta espacios al final y descarta vacíos
  return out.map(([a, b]) => {
    while (b > a && /\s/.test(text[b - 1])) b--;
    while (a < b && /\s/.test(text[a])) a++;
    return [a, b];
  }).filter(([a, b]) => b > a);
}

// ---------- Todo junto ----------
export async function extractBook(doc, onProgress = () => {}) {
  const pages = [];
  let chars = 0, textPages = 0;
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const lines = pageLines(tc.items, viewport);
    const c = lines.reduce((s, l) => s + l.text.length, 0);
    chars += c;
    if (c > 20) textPages++;
    pages.push({ lines, height: viewport.height });
    page.cleanup();
    if (i % 4 === 0 || i === doc.numPages) onProgress(i / doc.numPages);
  }

  // Sin texto (o casi): es un escaneo y necesita OCR
  const hasText = textPages > 0 && chars / doc.numPages > 40;
  if (!hasText) return { version: EXTRACT_VERSION, hasText: false, textPages, totalChars: chars, blocks: [] };

  stripRunningHeads(pages);
  const st = stats(pages);
  const blocks = buildBlocks(pages, st)
    .filter((b) => b.type === 'empty' || b.text.trim())
    .map((b) => ({ ...b, sents: b.type === 'empty' ? [] : splitSentences(b.text) }));
  const totalChars = blocks.reduce((s, b) => s + b.text.length, 0);
  return { version: EXTRACT_VERSION, hasText: true, textPages, totalChars, blocks };
}

/** Revisa unas pocas páginas para saber rápido si el PDF tiene texto. */
export async function quickHasText(doc, sample = 5) {
  const n = doc.numPages;
  const picks = [...new Set([1, 2, 3, Math.ceil(n / 2), n].filter((i) => i >= 1 && i <= n))].slice(0, sample);
  let chars = 0;
  for (const i of picks) {
    const tc = await (await doc.getPage(i)).getTextContent();
    chars += tc.items.reduce((s, it) => s + (it.str ? it.str.trim().length : 0), 0);
  }
  return chars / picks.length > 40;
}

// ---------- Correspondencia página ↔ texto (para cambiar de modo sin perder el lugar) ----------
/** Para cada página: lista de tramos [bloque, desde, hasta] del texto que cae en ella. */
export function buildPageIndex(data, pageCount) {
  const idx = Array.from({ length: pageCount + 1 }, () => []);
  data.blocks.forEach((b, bi) => {
    const cuts = [[0, b.page], ...b.breaks, [b.text.length, null]];
    for (let k = 0; k < cuts.length - 1; k++) {
      const [from, page] = cuts[k];
      const to = cuts[k + 1][0];
      if (page >= 1 && page <= pageCount) idx[page].push([bi, from, Math.max(from, to)]);
    }
  });
  return idx;
}

/** Página del PDF (+ fracción) → bloque (+ fracción dentro del bloque). */
export function pageToBlock(pageIndex, data, page, frac = 0) {
  let p = Math.max(1, Math.min(page, pageIndex.length - 1));
  while (p < pageIndex.length - 1 && !pageIndex[p].length) p++; // página sin texto → la siguiente
  const segs = pageIndex[p];
  if (!segs?.length) return { block: data.blocks.length - 1, bfrac: 0 };
  const total = segs.reduce((s, [, a, b]) => s + (b - a), 0) || 1;
  let target = (p === page ? frac : 0) * total;
  for (const [bi, a, b] of segs) {
    const len = b - a;
    if (target <= len || bi === segs.at(-1)[0]) {
      const blen = data.blocks[bi].text.length || 1;
      return { block: bi, bfrac: Math.min(1, (a + Math.min(target, len)) / blen) };
    }
    target -= len;
  }
  return { block: segs[0][0], bfrac: 0 };
}

/** Bloque (+ fracción) → página del PDF (+ fracción dentro de la página). */
export function blockToPage(pageIndex, data, block, bfrac = 0) {
  const b = data.blocks[block];
  if (!b) return { page: 1, frac: 0 };
  const off = bfrac * b.text.length;
  let page = b.page;
  for (const [o, p] of b.breaks) if (off >= o) page = p;
  const segs = pageIndex[page] || [];
  const total = segs.reduce((s, [, a, c]) => s + (c - a), 0) || 1;
  let before = 0;
  for (const [bi, a, c] of segs) {
    if (bi === block && off >= a && off <= c) { before += off - a; break; }
    before += c - a;
  }
  return { page, frac: Math.min(0.98, before / total) };
}
