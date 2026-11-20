// Subrayados: datos, ubicación en el texto y dibujo en los dos modos.
//
// Cada subrayado se ancla al TEXTO EXTRAÍDO del libro (párrafo + posición del carácter):
//   { id, bookId, color, note, text, start: { b, o }, end: { b, o }, page, pageEnd, createdAt, updatedAt, v }
// - En modo lectura se envuelve ese tramo en <mark>.
// - En modo página se busca el mismo texto en la capa de texto del PDF y se dibujan rectángulos encima.
//   La búsqueda ignora espacios, guiones y mayúsculas, así que funciona aunque el PDF corte palabras.
import * as db from './db.js';

export const COLORS = [
  { id: 'idea', name: 'Idea clave' },
  { id: 'aplicar', name: 'Para aplicar' },
  { id: 'duda', name: 'Duda' },
  { id: 'cita', name: 'Cita favorita' },
];
export const colorName = (id) => COLORS.find((c) => c.id === id)?.name || id;

// ---------- Datos ----------
export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const byPosition = (a, b) => a.start.b - b.start.b || a.start.o - b.start.o;

export async function listForBook(bookId) {
  return (await db.getAllByIndex('highlights', 'bookId', bookId)).sort(byPosition);
}
export async function listAll() {
  return db.getAll('highlights');
}
export function saveHighlight(h) {
  h.updatedAt = Date.now();
  return db.put('highlights', h);
}
export function deleteHighlight(id) {
  return db.del('highlights', id);
}

/** Texto del tramo (párrafos separados por línea en blanco). */
export function textOf(data, start, end) {
  const parts = [];
  for (let b = start.b; b <= end.b; b++) {
    const t = data.blocks[b]?.text || '';
    const from = b === start.b ? start.o : 0;
    const to = b === end.b ? end.o : t.length;
    const piece = t.slice(from, to).trim();
    if (piece) parts.push(piece);
  }
  return parts.join('\n\n');
}

// ---------- Normalización para buscar ----------
const WORD = /[\p{L}\p{N}]/u;
const fold = (ch) => ch.toLowerCase().normalize('NFD')[0];

/** Convierte una secuencia de [texto, ref] en una cadena "solo letras y números" con mapa de vuelta. */
function normalizeWithMap(pieces) {
  let str = '';
  const map = [];
  for (const [text, ref] of pieces) {
    for (let i = 0; i < text.length; i++) {
      if (WORD.test(text[i])) { str += fold(text[i]); map.push([ref, i]); }
    }
  }
  return { str, map };
}
const normalize = (s) => normalizeWithMap([[s, null]]).str;

/** Busca needle en hay; si aparece varias veces, elige la más cercana a la posición esperada. */
function findNear(hay, needle, expected = 0) {
  if (!needle) return -1;
  let best = -1, bestDist = Infinity, i = hay.indexOf(needle);
  while (i !== -1) {
    const d = Math.abs(i - expected);
    if (d < bestDist) { best = i; bestDist = d; }
    i = hay.indexOf(needle, i + 1);
  }
  return best;
}

// ---------- Selección → ancla ----------
function blockOf(node) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  return el?.closest?.('.flow [data-b]') || null;
}

function offsetIn(blockEl, node, offset) {
  const r = document.createRange();
  r.setStart(blockEl, 0);
  r.setEnd(node, offset);
  return r.toString().length;
}

/** Selección hecha en el modo lectura → { start, end }. */
export function anchorFromFlow(range, data) {
  let sEl = blockOf(range.startContainer);
  let eEl = blockOf(range.endContainer);
  if (!sEl || !eEl) return null;
  let start = { b: Number(sEl.dataset.b), o: offsetIn(sEl, range.startContainer, range.startOffset) };
  let end = { b: Number(eEl.dataset.b), o: offsetIn(eEl, range.endContainer, range.endOffset) };
  return tidy(start, end, data);
}

/** Quita espacios en los bordes y descarta selecciones vacías. */
function tidy(start, end, data) {
  const t = (b) => data.blocks[b]?.text || '';
  while (start.b < end.b && start.o >= t(start.b).length) start = { b: start.b + 1, o: 0 };
  while (start.o < t(start.b).length && /\s/.test(t(start.b)[start.o])) start.o++;
  while (end.b > start.b && end.o === 0) end = { b: end.b - 1, o: t(end.b - 1).length };
  while (end.o > 0 && /\s/.test(t(end.b)[end.o - 1])) end.o--;
  if (end.b < start.b || (end.b === start.b && end.o <= start.o)) return null;
  return { start, end };
}

/** Texto del libro que cae en las páginas [p1..p2], con mapa a (párrafo, carácter). */
function pagesText(data, pageIndex, p1, p2) {
  const pieces = [];
  for (let p = p1; p <= p2; p++) {
    for (const [bi, a, c] of pageIndex[p] || []) {
      const text = data.blocks[bi].text.slice(a, c);
      pieces.push([text, { bi, a }]);
    }
  }
  const { str, map } = normalizeWithMap(pieces);
  return { str, map: map.map(([ref, i]) => ({ b: ref.bi, o: ref.a + i })) };
}

/** Texto (normalizado) de las capas de texto de las páginas dadas, con mapa a (nodo, offset). */
function layerText(textDivs) {
  const pieces = [];
  for (const div of textDivs) {
    const walker = document.createTreeWalker(div, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) pieces.push([n.data, n]);
  }
  return normalizeWithMap(pieces);
}

/** Selección hecha en el modo página → { start, end }. */
export function anchorFromPage(range, view, data, pageIndex) {
  const p1 = view.pageOf(range.startContainer);
  const p2 = view.pageOf(range.endContainer) || p1;
  if (!p1) return null;
  const needle = normalize(range.toString());
  if (needle.length < 2) return null;

  // Dónde empieza la selección dentro de la capa de texto (para elegir la aparición correcta)
  const divs = [];
  for (let p = p1; p <= p2; p++) if (view.pages[p - 1]?.textDiv) divs.push(view.pages[p - 1].textDiv);
  const layer = layerText(divs);
  const pre = document.createRange();
  pre.setStart(divs[0], 0);
  pre.setEnd(range.startContainer, range.startOffset);
  const before = normalize(pre.toString()).length;
  const ratio = layer.str.length ? before / layer.str.length : 0;

  const book = pagesText(data, pageIndex, p1, p2);
  const i = findNear(book.str, needle, ratio * book.str.length);
  if (i === -1) return null;
  const a = book.map[i], z = book.map[i + needle.length - 1];
  return tidy({ b: a.b, o: a.o }, { b: z.b, o: z.o + 1 }, data);
}

// ---------- Dibujo en modo lectura ----------
export function clearFlow(root) {
  const parents = new Set();
  root.querySelectorAll('mark.hl').forEach((m) => {
    parents.add(m.parentNode);
    m.replaceWith(...m.childNodes);
  });
  parents.forEach((p) => p.normalize());
}

export function paintFlow(flowView, highlights) {
  const root = flowView.article;
  if (!root) return;
  clearFlow(root);
  for (const h of highlights) {
    for (let b = h.start.b; b <= h.end.b; b++) {
      const el = flowView.els[b];
      if (!el) continue;
      const len = flowView.data.blocks[b].text.length;
      wrapRange(el, b === h.start.b ? h.start.o : 0, b === h.end.b ? h.end.o : len, h);
    }
  }
}

function wrapRange(el, from, to, h) {
  if (to <= from) return;
  const targets = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let pos = 0, n;
  while ((n = walker.nextNode())) {
    const len = n.data.length;
    const s = Math.max(from, pos), e = Math.min(to, pos + len);
    if (e > s) targets.push([n, s - pos, e - pos]);
    pos += len;
    if (pos >= to) break;
  }
  for (let [node, s, e] of targets) {
    if (e < node.data.length) node.splitText(e);
    if (s > 0) node = node.splitText(s);
    const mark = document.createElement('mark');
    mark.className = `hl hl-${h.color}${h.note ? ' has-note' : ''}`;
    mark.dataset.hl = h.id;
    if (h.note) mark.title = h.note;
    node.replaceWith(mark);
    mark.append(node);
  }
}

// ---------- Dibujo en modo página ----------
export function paintPage(pageNum, p, highlights, data, pageIndex) {
  p.hlLayer.replaceChildren();
  if (!p.textDiv || !pageIndex) return;
  const mine = highlights.filter((h) => (h.page || 0) <= pageNum && (h.pageEnd || h.page || 0) >= pageNum);
  if (!mine.length) return;

  const layer = layerText([p.textDiv]);
  const segs = pageIndex[pageNum] || [];
  const pageTotal = segs.reduce((s, [, a, c]) => s + (c - a), 0) || 1;
  const pageRect = p.el.getBoundingClientRect();

  for (const h of mine) {
    // Parte del subrayado que cae en esta página
    let text = '', before = 0, found = false;
    for (const [bi, a, c] of segs) {
      let from = a, to = a; // tramo [from, to) del subrayado dentro de este pedazo de página
      if (bi >= h.start.b && bi <= h.end.b) {
        from = Math.max(a, bi === h.start.b ? h.start.o : 0);
        to = Math.min(c, bi === h.end.b ? h.end.o : c);
      }
      if (to > from) {
        if (!found) before += from - a;
        found = true;
        text += data.blocks[bi].text.slice(from, to);
      } else if (!found) before += c - a;
    }
    const needle = normalize(text);
    if (!needle) continue;
    let i = findNear(layer.str, needle, (before / pageTotal) * layer.str.length);
    let len = needle.length;
    if (i === -1) continue;
    const [n1, o1] = layer.map[i];
    const [n2, o2] = layer.map[i + len - 1];
    const r = document.createRange();
    r.setStart(n1, o1);
    r.setEnd(n2, o2 + 1);
    for (const rect of r.getClientRects()) {
      if (rect.width < 1 || rect.height < 1) continue;
      const box = document.createElement('div');
      box.className = `hl-box hl-${h.color}`;
      box.dataset.hl = h.id;
      Object.assign(box.style, {
        left: `${rect.left - pageRect.left}px`,
        top: `${rect.top - pageRect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      });
      p.hlLayer.append(box);
    }
  }
}

/** ¿Qué subrayado hay en este punto de la página? (las cajas están bajo la capa de texto) */
export function highlightAtPoint(pageEl, x, y) {
  for (const box of pageEl.querySelectorAll('.hl-box')) {
    const r = box.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return box.dataset.hl;
  }
  return null;
}
