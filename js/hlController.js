// Subrayados dentro del lector: menú flotante al seleccionar, editar, nota, atajo H y panel "Mis citas".
import {
  COLORS, newId, byPosition, listForBook, saveHighlight, deleteHighlight, textOf,
  anchorFromFlow, anchorFromPage, paintFlow, paintPage, highlightAtPoint,
} from './highlights.js';
import { blockToPage } from './extract.js';
import { quoteItem, colorChips } from './quoteList.js';
import * as db from './db.js';
import { wireExportRow } from './export.js';
import { toast, confirmDialog, plural } from './ui.js';

const $ = (s) => document.querySelector(s);
let api = null;          // { getState, ensureText, readFrom }
let list = [];           // subrayados del libro abierto
let bookId = null;
let filter = 'all';
let lastColor = 'idea';
let menuFor = null;      // null | { kind: 'new' } | { kind: 'edit', h }
let wired = false;

// ---------- Ciclo de vida ----------
export async function initHighlights(apiObj) {
  api = apiObj;
  lastColor = await db.getSetting('lastHighlightColor', 'idea');
  if (!wired) wire();
}

export async function loadHighlights(id) {
  bookId = id;
  list = await listForBook(id);
  filter = 'all';
  paint();
  renderPanel();
}

export function unloadHighlights() {
  bookId = null;
  list = [];
  hideMenu();
  closePanel();
}

/** Repinta según el modo activo (se llama al cambiar de modo o al cargar el texto). */
export function paint() {
  const st = api?.getState();
  if (!st?.view || !st.text?.hasText) return;
  if (st.mode === 'flow') paintFlow(st.view, list);
  else st.view.refreshHighlights();
}

/** La vista de página avisa cuando una página ya tiene su capa de texto. */
export function onPageReady(pageNum, p) {
  const st = api?.getState();
  if (!st?.text?.hasText) return;
  paintPage(pageNum, p, list, st.text, st.pageIndex);
}

export const highlightCount = () => list.length;

// ---------- Crear desde la selección ----------
function currentRange() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  const host = r.commonAncestorContainer;
  const el = host.nodeType === 1 ? host : host.parentElement;
  if (!el?.closest('#flow, #pages')) return null;
  return r;
}

async function anchorFromSelection(range) {
  const st = api.getState();
  if (st.book.hasText === false) { toast('Este PDF es un escaneo: sin OCR no se puede subrayar', 5000); return null; }
  if (!st.text) await api.ensureText();
  const s = api.getState();
  if (!s?.text?.hasText) return null;
  return s.mode === 'flow' ? anchorFromFlow(range, s.text) : anchorFromPage(range, s.view, s.text, s.pageIndex);
}

export async function highlightSelection(color = lastColor, { openNote = false } = {}) {
  const range = currentRange();
  if (!range || !bookId) return null;
  const anchor = await anchorFromSelection(range);
  if (!anchor) { toast('No pude ubicar esa selección en el texto del libro'); return null; }
  const st = api.getState();
  const page = st.pageAt(anchor.start.b, anchor.start.o);
  const h = {
    id: newId(),
    bookId,
    color,
    note: '',
    text: textOf(st.text, anchor.start, anchor.end),
    start: anchor.start,
    end: anchor.end,
    page,
    pageEnd: st.pageAt(anchor.end.b, Math.max(0, anchor.end.o - 1)),
    createdAt: Date.now(),
    v: st.text.version,
  };
  // Si se superpone con otro del mismo color, se reemplaza (evita subrayados dobles)
  const overlaps = list.filter((x) => x.color === color && !(byPosition({ start: x.end }, { start: h.start }) <= 0 || byPosition({ start: h.end }, { start: x.start }) <= 0));
  for (const x of overlaps) { await deleteHighlight(x.id); }
  list = list.filter((x) => !overlaps.includes(x));
  await saveHighlight(h);
  list.push(h);
  list.sort(byPosition);
  lastColor = color;
  db.setSetting('lastHighlightColor', color);
  window.getSelection()?.removeAllRanges();
  hideMenu();
  paint();
  renderPanel();
  if (openNote) editNote(h);
  return h;
}

// ---------- Menú flotante ----------
function showMenu(rect, target) {
  const menu = $('#hl-menu');
  menuFor = target;
  const isNew = target.kind === 'new';
  const st = api.getState();
  menu.querySelectorAll('[data-color]').forEach((b) => {
    b.setAttribute('aria-pressed', String(!isNew && b.dataset.color === target.h.color));
  });
  menu.querySelector('[data-act="delete"]').hidden = isNew;
  menu.querySelector('[data-act="read"]').hidden = st.mode !== 'flow';
  menu.querySelector('[data-act="note"]').title = isNew ? 'Subrayar y agregar nota' : (target.h.note ? 'Editar nota' : 'Agregar nota');
  menu.hidden = false;

  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  const touch = matchMedia('(pointer: coarse)').matches;
  // En pantallas táctiles va debajo, para no tapar el menú propio del sistema (Copiar, Buscar…)
  let top = touch ? rect.bottom + 12 : rect.top - mh - 10;
  if (top < 60) top = rect.bottom + 12;
  if (top + mh > innerHeight - 10) top = Math.max(60, rect.top - mh - 10);
  const left = Math.min(innerWidth - mw - 8, Math.max(8, rect.left + rect.width / 2 - mw / 2));
  Object.assign(menu.style, { top: `${top}px`, left: `${left}px` });
}

export function hideMenu() {
  const menu = $('#hl-menu');
  if (menu) menu.hidden = true;
  menuFor = null;
}

function maybeShowSelectionMenu() {
  const range = currentRange();
  if (!range) { if (menuFor?.kind === 'new') hideMenu(); return; }
  if (range.toString().trim().length < 2) return;
  const rects = range.getClientRects();
  const rect = rects.length ? rects[0] : range.getBoundingClientRect();
  const last = rects.length ? rects[rects.length - 1] : rect;
  showMenu({ top: rect.top, left: rect.left, width: Math.max(rect.width, 1), bottom: last.bottom }, { kind: 'new' });
}

async function onMenuClick(e) {
  const btn = e.target.closest('button');
  if (!btn || !menuFor) return;
  const target = menuFor;
  const color = btn.dataset.color;
  const act = btn.dataset.act;

  if (target.kind === 'new') {
    if (color) await highlightSelection(color);
    else if (act === 'note') await highlightSelection(lastColor, { openNote: true });
    else if (act === 'copy') { await copyText(currentRange()?.toString() || ''); hideMenu(); }
    else if (act === 'read') readFromSelection();
    return;
  }
  const h = target.h;
  if (color) {
    h.color = color;
    lastColor = color;
    db.setSetting('lastHighlightColor', color);
    await saveHighlight(h);
    hideMenu(); paint(); renderPanel();
  } else if (act === 'note') { hideMenu(); editNote(h); }
  else if (act === 'copy') { await copyText(h.text); hideMenu(); }
  else if (act === 'delete') { hideMenu(); await removeHighlight(h); }
}

function readFromSelection() {
  const range = currentRange();
  const st = api.getState();
  hideMenu();
  if (!range || st.mode !== 'flow') return;
  const a = anchorFromFlow(range, st.text);
  if (!a) return;
  const sents = st.text.blocks[a.start.b].sents;
  const s = Math.max(0, sents.findIndex(([, e]) => e > a.start.o));
  api.readFrom(a.start.b, s);
}

async function copyText(text) {
  const st = api.getState();
  const quote = `«${text.trim()}»\n— ${st.book.title}`;
  try { await navigator.clipboard.writeText(quote); toast('Copiado'); } catch { toast('No pude copiar'); }
}

async function removeHighlight(h) {
  await deleteHighlight(h.id);
  list = list.filter((x) => x.id !== h.id);
  paint();
  renderPanel();
  toast('Subrayado quitado');
}

// ---------- Nota ----------
function editNote(h) {
  const dlg = $('#note-dlg');
  dlg.querySelector('#note-quote').textContent = h.text.length > 280 ? h.text.slice(0, 280) + '…' : h.text;
  const ta = dlg.querySelector('#note-text');
  ta.value = h.note || '';
  dlg.returnValue = '';
  dlg.showModal();
  setTimeout(() => ta.focus(), 50);
  dlg.addEventListener('close', async () => {
    if (dlg.returnValue !== 'ok') return;
    h.note = ta.value.trim();
    await saveHighlight(h);
    paint();
    renderPanel();
  }, { once: true });
}

// ---------- Ir a un subrayado ----------
export async function goToHighlight(id) {
  const h = list.find((x) => x.id === id);
  const st = api.getState();
  if (!h || !st?.view) return;
  if (st.mode === 'flow') {
    const len = st.text.blocks[h.start.b]?.text.length || 1;
    st.view.goTo({ block: h.start.b, bfrac: h.start.o / len });
    const mark = st.view.article.querySelector(`mark[data-hl="${h.id}"]`);
    st.view.follow(mark, { force: true });
    flash(st.view.article.querySelectorAll(`mark[data-hl="${h.id}"]`));
  } else {
    const loc = blockToPage(st.pageIndex, st.text, h.start.b, h.start.o / (st.text.blocks[h.start.b]?.text.length || 1));
    st.view.goTo({ page: loc.page, frac: Math.max(0, loc.frac - 0.08) });
    setTimeout(() => flash(document.querySelectorAll(`#pages .hl-box[data-hl="${h.id}"]`)), 700);
  }
}

function flash(nodes) {
  nodes.forEach((n) => { n.classList.remove('flash'); void n.offsetWidth; n.classList.add('flash'); });
}

// ---------- Panel "Mis citas" ----------
export function togglePanel() {
  const panel = $('#quotes-panel');
  panel.hidden = !panel.hidden;
  if (!panel.hidden) renderPanel();
}
export function closePanel() { const p = $('#quotes-panel'); if (p) p.hidden = true; }

function renderPanel() {
  const n = list.length;
  const badge = $('#quotes-count');
  badge.textContent = n ? String(n) : '';
  badge.hidden = !n;
  const panel = $('#quotes-panel');
  if (panel.hidden) return;

  const counts = {};
  for (const h of list) counts[h.color] = (counts[h.color] || 0) + 1;
  colorChips(panel.querySelector('.chips'), counts, filter, (id) => { filter = id; renderPanel(); });
  panel.querySelector('.qp-sub').textContent = plural(n, 'subrayado', 'subrayados');

  const box = panel.querySelector('.qp-list');
  box.replaceChildren();
  const shown = list.filter((h) => filter === 'all' || h.color === filter);
  if (!shown.length) {
    const p = document.createElement('p');
    p.className = 'qp-empty';
    p.textContent = n ? 'No hay subrayados de este color.' : 'Selecciona texto en el libro y elige un color para subrayar.';
    box.append(p);
    return;
  }
  for (const h of shown) {
    box.append(quoteItem(h, {
      onOpen: () => { goToHighlight(h.id); if (matchMedia('(max-width: 600px)').matches) closePanel(); },
      onNote: () => editNote(h),
      onDelete: async () => {
        const ok = await confirmDialog({ title: '¿Quitar este subrayado?', text: 'También se borra su nota.', okLabel: 'Quitar' });
        if (ok) removeHighlight(h);
      },
    }));
  }
}

// ---------- Eventos ----------
function wire() {
  wired = true;
  const scroller = $('#scroller');
  const later = () => setTimeout(maybeShowSelectionMenu, 10);
  scroller.addEventListener('mouseup', later);
  scroller.addEventListener('touchend', () => setTimeout(maybeShowSelectionMenu, 350));
  scroller.addEventListener('keyup', (e) => { if (e.shiftKey) later(); });
  document.addEventListener('selectionchange', () => {
    clearTimeout(wire.t);
    wire.t = setTimeout(() => {
      if (menuFor?.kind === 'new' && !currentRange()) hideMenu();
      // En iPhone no hay "mouseup": mostrar el menú cuando la selección se estabiliza
      else if (matchMedia('(pointer: coarse)').matches && currentRange()) maybeShowSelectionMenu();
    }, 450);
  });
  scroller.addEventListener('scroll', () => { if (menuFor?.kind === 'edit') hideMenu(); }, { passive: true });

  // Clic sobre un subrayado existente → menú de edición
  scroller.addEventListener('click', (e) => {
    if (currentRange()) return;
    const st = api.getState();
    let id = e.target.closest?.('mark.hl')?.dataset.hl;
    if (!id && st?.mode === 'page') {
      const pageEl = e.target.closest?.('.page');
      if (pageEl) id = highlightAtPoint(pageEl, e.clientX, e.clientY);
    }
    const h = id && list.find((x) => x.id === id);
    if (!h) { if (menuFor?.kind === 'edit') hideMenu(); return; }
    showMenu({ top: e.clientY - 10, bottom: e.clientY + 14, left: e.clientX, width: 1 }, { kind: 'edit', h });
  });

  const menu = $('#hl-menu');
  menu.addEventListener('mousedown', (e) => e.preventDefault()); // no perder la selección al hacer clic
  menu.addEventListener('click', onMenuClick);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideMenu(); });

  wireExportRow($('#qp-export'), () => bookId);
  $('#quotes-toggle').addEventListener('click', togglePanel);
  $('#quotes-close').addEventListener('click', closePanel);
}

export { COLORS };
