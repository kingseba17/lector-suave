// Pantalla del lector: abre un libro en modo página o modo lectura, maneja las barras
// y guarda la posición sola. La posición se guarda en las dos "coordenadas"
// (página del PDF y párrafo del texto) para cambiar de modo o de tema sin perder el lugar.
import * as db from './db.js';
import { openPdf, getPageSizes } from './pdf.js';
import { PageView } from './pdfview.js';
import { FlowView } from './flowview.js';
import { extractBook, buildPageIndex, pageToBlock, blockToPage, EXTRACT_VERSION } from './extract.js';
import { cycleTheme, onPrefsChange } from './settings.js';
import { togglePrefs, closePrefs, prefsOpen } from './prefsPanel.js';
import { toast, pct } from './ui.js';
import {
  initHighlights, loadHighlights, unloadHighlights, paint as paintHighlights, onPageReady,
  highlightSelection, goToHighlight, hideMenu,
} from './hlController.js';
import {
  tts, onTts, setSequence, playFrom, pause, resume, stop as stopVoice, next as nextSentence, prev as prevSentence,
  unlockAudio, setMediaSession, warmVoice,
  setVoice, setRate, fillVoiceSelect, hasNaturalVoices, isIOS, isEdge, RATES,
} from './tts.js';

const $ = (s) => document.querySelector(s);
const SAVE_EVERY_MS = 3000;
const HIDE_BARS_AFTER_MS = 2500;

let state = null; // { book, doc, token, mode, view, loc, text, pageIndex, dirty, timer, debounce }
let wired = false;

export async function openReader(bookId, { highlight = null } = {}) {
  wire();
  await closeReader();

  const book = await db.get('books', bookId);
  if (!book) { toast('Ese libro ya no está en tu biblioteca'); location.hash = '#/'; return; }

  const token = Symbol('open');
  state = { book, token, dirty: false, mode: null, pageAt: (b, o) => pageAtOffset(b, o) };
  $('#r-title').textContent = book.title;
  document.title = `${book.title} · Lector Suave`;
  $('#page-total').textContent = `/ ${book.pageCount}`;
  $('#page-slider').max = String(book.pageCount);
  setLoading('Abriendo libro…');
  showBars();

  try {
    const file = await db.get('files', bookId);
    if (!file?.blob?.size) {
      setLoading(null);
      toast(`Falta el PDF de «${book.title}»: agrégalo desde la biblioteca (el mismo archivo) y se conectará con tus subrayados`, 6000);
      state = null;
      location.hash = '#/';
      return;
    }
    const doc = await openPdf(file.blob);
    if (state?.token !== token) { doc.destroy(); return; } // se abrió otro libro mientras cargaba
    state.doc = doc;

    if (!book.pageSizes || book.pageSizes.length !== doc.numPages) {
      book.pageSizes = await getPageSizes(doc);
      await db.put('books', book);
    }

    const saved = (await db.get('positions', bookId)) || {};
    state.loc = { page: saved.page || 1, frac: saved.frac || 0, block: saved.block, bfrac: saved.bfrac, displayPage: saved.displayPage || saved.page || 1 };
    state.sentence = saved.sentence || null; // frase donde quedó el audio { b, s }

    const textRec = await db.get('texts', bookId);
    if (textRec?.version === EXTRACT_VERSION) useText(textRec);

    let mode = saved.mode || (await db.getSetting('lastMode', 'flow'));
    if (mode === 'flow' && book.hasText === false) mode = 'page';
    await setMode(mode, { initial: true });
    if (state?.token !== token) return;
    await loadHighlights(bookId);
    warmVoice(); // si la voz elegida es neuronal, cargarla ya para que la primera frase salga rápido
    if (highlight) {
      setTimeout(() => goToHighlight(highlight), 150);
      // Quitar "?h=..." de la dirección: al recargar se vuelve a la última posición, no a la cita
      history.replaceState(null, '', `#/leer/${bookId}`);
    }
    // En modo página, preparar el texto en segundo plano (para subrayar y ver subrayados)
    if (!state.text && book.hasText !== false) {
      ensureText({ silent: true }).then(() => { if (state?.token === token) paintHighlights(); }).catch(() => {});
    }

    book.lastReadAt = Date.now();
    await Promise.all([db.put('books', book), db.setSetting('lastBookId', bookId)]);
    setMediaSession({
      title: book.title,
      onPlay: () => { if (!tts.playing) togglePlay(); },
      onPause: () => { if (tts.playing) pause(); },
      onNext: () => stepSentence(+1),
      onPrev: () => stepSentence(-1),
    });
    state.timer = setInterval(() => save(), SAVE_EVERY_MS);
    scheduleHide();
  } catch (err) {
    console.error(err);
    setLoading(null);
    toast('No pude abrir este libro', 5000);
    location.hash = '#/';
  }
}

export async function closeReader() {
  if (!state) return;
  const s = state;
  clearInterval(s.timer);
  clearTimeout(s.debounce);
  stopVoice();
  setSequence([]);
  unloadHighlights();
  await save({ updateBook: true });
  state = null;
  s.view?.destroy();
  s.doc?.destroy();
  $('#ocr-notice').hidden = true;
  closePrefs();
  document.title = 'Lector Suave';
}

function setLoading(text) {
  const el = $('#r-loading');
  el.hidden = !text;
  if (text) el.querySelector('.loading-text').textContent = text;
}

// ---------- Texto extraído ----------
function useText(rec) {
  state.text = rec;
  state.pageIndex = rec.hasText ? buildPageIndex(rec, state.book.pageCount) : null;
  // Lista de frases para la voz (se saltan las que no tienen letras, como "12" o "***")
  state.seq = [];
  state.seqIndex = new Map();
  if (!rec.hasText) return;
  rec.blocks.forEach((b, bi) => {
    if (b.type === 'empty') return;
    b.sents.forEach(([a, e], si) => {
      const text = b.text.slice(a, e);
      if (!/\p{L}/u.test(text)) return;
      state.seqIndex.set(`${bi}:${si}`, state.seq.length);
      state.seq.push({ b: bi, s: si, text });
    });
  });
}

/** Índice en la lista de frases de (b, s), o el de la siguiente frase legible. */
function seqIndexOf({ b, s }) {
  const exact = state.seqIndex.get(`${b}:${s}`);
  if (exact != null) return exact;
  const i = state.seq.findIndex((x) => x.b > b || (x.b === b && x.s >= s));
  return i === -1 ? Math.max(0, state.seq.length - 1) : i;
}

function ensureSequence() {
  if (tts.seq !== state.seq) {
    setSequence(state.seq);
    if (state.sentence) tts.index = seqIndexOf(state.sentence);
  }
}

/** Extrae el texto una sola vez por libro (si ya se está extrayendo, espera esa misma extracción). */
function ensureText({ silent = false } = {}) {
  if (state.text) return Promise.resolve(state.text);
  if (!silent) setLoading('Preparando el texto del libro…');
  const s = state;
  if (!s.extracting) s.extracting = doExtract().finally(() => { s.extracting = null; });
  return s.extracting.finally(() => { if (!silent && state === s) setLoading(null); });
}

async function doExtract() {
  const { book, doc, token } = state;
  const data = await extractBook(doc, (p) => {
    if (state?.token === token && !$('#r-loading').hidden) setLoading(`Preparando el texto del libro… ${Math.round(p * 100)} %`);
  });
  if (state?.token !== token) return null;
  const rec = { bookId: book.id, ...data };
  await db.put('texts', rec);
  if (book.hasText !== data.hasText) { book.hasText = data.hasText; await db.put('books', book); }
  useText(rec);
  return rec;
}

/** Completa la posición con la "otra coordenada" (página ↔ párrafo) cuando hay texto. */
function completeLoc(loc, from) {
  if (!state.pageIndex) return loc;
  if (from === 'page') {
    const { block, bfrac } = pageToBlock(state.pageIndex, state.text, loc.page, loc.frac);
    return { ...loc, block, bfrac };
  }
  const { page, frac } = blockToPage(state.pageIndex, state.text, loc.block, loc.bfrac);
  return { ...loc, page, frac, displayPage: loc.displayPage || page };
}

function pageAtOffset(bi, off) {
  const b = state.text.blocks[bi];
  let page = b.page;
  for (const [o, p] of b.breaks) if (off >= o) page = p;
  return page;
}

// ---------- Modos ----------
async function setMode(mode, { initial = false } = {}) {
  if (!state || (state.mode === mode && state.view)) return;
  const token = state.token;
  closePrefs();
  hideMenu();

  if (mode === 'page') stopVoice(); // la voz sigue el texto del modo lectura
  if (state.view) {
    state.view.destroy();
    state.view = null;
  }
  $('#ocr-notice').hidden = true;

  if (mode === 'flow') {
    try { await ensureText(); } catch (err) {
      console.error(err);
      toast('No pude sacar el texto de este PDF', 5000);
      mode = 'page';
    }
    if (state?.token !== token) return;
    if (mode === 'flow' && !state.text?.hasText) {
      // Escaneo: no hay texto que mostrar ni leer en voz alta. Avisar, no fallar en silencio.
      setLoading(null);
      state.mode = 'flow';
      updateModeUI();
      $('#ocr-notice').hidden = false;
      return;
    }
  }

  state.mode = mode;
  updateModeUI();
  const scroller = $('#scroller');

  if (mode === 'page') {
    const loc = state.loc;
    state.view = new PageView({
      scroller, container: $('#pages'), doc: state.doc, sizes: state.book.pageSizes, onChange: onPositionChange, onPageReady,
    });
    state.view.zoom = await db.getSetting('pageZoom', 1);
    state.view.applyScale();
    updateZoomLabel();
    state.view.goTo(loc);
  } else {
    let loc = state.loc;
    if (loc.block == null || loc.block >= state.text.blocks.length) loc = completeLoc(loc, 'page');
    state.view = new FlowView({
      scroller, container: $('#flow'), data: state.text, pageAt: pageAtOffset, onChange: onPositionChange,
    });
    state.view.goTo(loc);
    paintHighlights();
    if (state.sentence) state.view.mark(state.sentence.b, state.sentence.s, 'resume');
    maybeVoiceTip();
  }
  setLoading(null);
  scroller.focus({ preventScroll: true });
  if (!initial) { db.setSetting('lastMode', mode); state.dirty = true; save(); }
}

function updateModeUI() {
  const mode = state?.mode;
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('#reader').dataset.mode = mode || '';
}

// ---------- Posición ----------
function onPositionChange(pos) {
  if (!state) return;
  const from = state.mode;
  const base = from === 'page'
    ? { page: pos.page, frac: pos.frac, displayPage: pos.displayPage }
    : { block: pos.block, bfrac: pos.bfrac, displayPage: pos.displayPage };
  const loc = completeLoc(base, from);
  // (sin texto extraído todavía, el párrafo se calculará desde la página al pasar a modo lectura)
  state.loc = loc;
  state.dirty = true;
  clearTimeout(state.debounce);
  state.debounce = setTimeout(save, 600); // guarda ~0,6 s después del último movimiento

  const input = $('#page-input');
  if (document.activeElement !== input) input.value = String(loc.displayPage);
  $('#page-slider').value = String(loc.displayPage);
  $('#r-pct').textContent = pct(progressOf(loc));
}

function progressOf(loc) {
  const n = state.book.pageCount;
  if (n <= 1) return loc.frac || 0;
  return Math.min(1, Math.max(0, (loc.page - 1 + (loc.frac || 0)) / (n - 1)));
}

/** Guarda modo, página, párrafo y avance. Es un registro chico, así que se guarda seguido.
 *  (El registro del libro, con su portada, solo se actualiza al abrir y al cerrar). */
async function save({ updateBook = false } = {}) {
  if (!state?.loc || !state.mode || (!state.dirty && !updateBook)) return;
  const { book, loc, mode } = state;
  state.dirty = false;
  const now = Date.now();
  const progress = progressOf(loc);
  const entries = [];
  try {
    const prev = (await db.get('positions', book.id)) || {};
    entries.push(['positions', {
      ...prev, bookId: book.id, mode,
      page: loc.page, frac: loc.frac, displayPage: loc.displayPage,
      block: loc.block ?? null, bfrac: loc.bfrac ?? null,
      sentence: state.sentence, progress, updatedAt: now,
    }]);
    if (updateBook) {
      book.progress = progress;
      book.lastReadAt = now;
      entries.push(['books', book]);
    }
    await db.putMany(entries);
  } catch (err) {
    console.warn('No se pudo guardar la posición', err);
    if (state) state.dirty = true;
  }
}

// ---------- Voz ----------
async function togglePlay() {
  if (!state) return;
  if (!tts.supported) { toast('Este navegador no tiene lector de voz'); return; }
  if (tts.playing) { pause(); return; }
  unlockAudio(); // iPhone: el audio tiene que empezar dentro del toque, antes de cualquier espera
  if (!state.doc || !state.mode) { toast('Un momento: el libro todavía se está abriendo'); return; }
  if (state.book.hasText === false) { toast('Este PDF no tiene texto: necesita OCR para escucharlo', 5000); return; }
  if (state.mode !== 'flow') {
    await setMode('flow');
    if (state?.mode !== 'flow' || !state.text?.hasText) return;
  }
  if (!state.seq?.length) { toast('No encontré texto para leer'); return; }
  ensureSequence();

  // ¿Desde dónde? Si la frase donde quedó el audio está a la vista, desde ahí; si no, desde lo que estás viendo.
  const last = tts.index >= 0 ? tts.seq[tts.index] : state.sentence;
  let start = null;
  if (last && state.view.isNearView(last.b, last.s)) start = seqIndexOf(last);
  if (start == null) start = seqIndexOf(state.view.firstVisibleSentence());
  if (start === tts.index) resume(); // misma frase: sigue (con voz en la nube, desde el mismo segundo)
  else playFrom(start);
  maybeVoiceTip();
}

/** "Leer desde aquí": doble clic sobre una frase o párrafo. */
function readFrom(b, s) {
  if (!state?.seq?.length || !tts.supported) return;
  unlockAudio();
  ensureSequence();
  window.getSelection()?.removeAllRanges();
  playFrom(seqIndexOf({ b, s }));
}

function stepSentence(delta) {
  if (!state?.seq?.length || state.mode !== 'flow') return;
  unlockAudio();
  ensureSequence();
  if (tts.index < 0) tts.index = seqIndexOf(state.view.firstVisibleSentence()) - delta;
  delta > 0 ? nextSentence() : prevSentence();
}

function onSentence({ b, s, playing }) {
  if (!state || state.mode !== 'flow' || !state.view) return;
  const el = state.view.mark(b, s, playing ? 'speaking' : 'resume');
  state.view.follow(el, { force: !playing });
  state.sentence = { b, s };
  state.dirty = true;
  clearTimeout(state.debounce);
  state.debounce = setTimeout(save, 600);
}

function onVoiceState(playing, message) {
  $('#reader').classList.toggle('playing', playing);
  $('#tts-play').setAttribute('aria-label', playing ? 'Pausar' : 'Escuchar');
  $('#tts-play').title = playing ? 'Pausar (espacio)' : 'Escuchar (espacio)';
  if (message) toast(message, 5000);
  if (!playing && state?.view?.mark && state.sentence && state.mode === 'flow') {
    state.view.mark(state.sentence.b, state.sentence.s, 'resume');
  }
}

let tipShown = false;
async function maybeVoiceTip() {
  if (tipShown || !tts.supported) return;
  await new Promise((r) => setTimeout(r, 1200)); // las voces cargan con algo de retraso
  if (!state || state.mode !== 'flow' || tipShown || hasNaturalVoices()) return;
  let key, text;
  if (isIOS) {
    key = 'ios';
    text = 'Para voces Natural en iPhone, configúralas en Aa › «Voces Natural en cualquier equipo». ' +
      'También puedes usar «Leer pantalla» de iOS (voz Siri): desliza dos dedos desde arriba.';
  } else if (isEdge) {
    key = 'edge-offline';
    text = 'Las voces «Natural» de Edge necesitan internet. Sin conexión se usa una voz del sistema.';
  } else {
    key = 'chrome';
    text = 'Para voces más humanas, abre la app en Microsoft Edge.';
  }
  if (await db.getSetting(`voiceTip:${key}`, false)) return;
  tipShown = true;
  const tip = $('#voice-tip');
  tip.querySelector('.voice-tip-text').textContent = text;
  tip.dataset.key = key;
  tip.hidden = false;
}

// ---------- Barras que se esconden ----------
let hideTimer = 0;
function showBars() {
  $('#reader').classList.remove('chrome-hidden');
  scheduleHide();
}
function hideBars() {
  const bars = document.querySelectorAll('#reader .bar');
  const busy = prefsOpen() || [...bars].some((b) => b.matches(':hover') || b.contains(document.activeElement));
  if (busy) { scheduleHide(); return; }
  $('#reader').classList.add('chrome-hidden');
}
function scheduleHide() {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideBars, HIDE_BARS_AFTER_MS);
}

function setZoom(z) {
  if (state?.mode !== 'page' || !state.view) return;
  const zoom = state.view.setZoom(z);
  db.setSetting('pageZoom', zoom);
  updateZoomLabel();
}
function updateZoomLabel() {
  $('#zoom-reset').textContent = `${Math.round((state?.view?.zoom || 1) * 100)} %`;
}

function toggleFullscreen() {
  const el = document.documentElement;
  if (document.fullscreenElement) document.exitFullscreen?.();
  else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el)?.catch?.(() => {});
}

function goToPage(n) {
  if (!state?.view) return;
  const page = Math.min(state.book.pageCount, Math.max(1, Math.round(n) || 1));
  if (state.mode === 'page') state.view.goToPage(page);
  else state.view.goTo(pageToBlock(state.pageIndex, state.text, page, 0));
}

function wire() {
  if (wired) return;
  wired = true;
  const reader = $('#reader');

  // Mostrar barras al mover el mouse; tocar la pantalla las alterna (iPhone)
  reader.addEventListener('mousemove', (e) => { if (e.movementX || e.movementY) showBars(); });
  let touchStart = null;
  $('#scroller').addEventListener('touchstart', (e) => {
    touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  }, { passive: true });
  $('#scroller').addEventListener('touchend', (e) => {
    if (!touchStart) return;
    const t = e.changedTouches[0];
    const moved = Math.hypot(t.clientX - touchStart.x, t.clientY - touchStart.y);
    const selecting = String(window.getSelection?.() || '').length > 0;
    if (moved < 10 && Date.now() - touchStart.t < 300 && !selecting) {
      if (reader.classList.contains('chrome-hidden')) showBars(); else hideBars();
    }
    touchStart = null;
  });
  $('#scroller').addEventListener('scroll', () => {
    if (!reader.classList.contains('chrome-hidden')) scheduleHide();
  }, { passive: true });

  // Al cambiar letra, tamaño, interlineado, ancho o tema: reacomodar el texto sin perder el lugar
  onPrefsChange(() => { if (state?.mode === 'flow') state.view?.relayout(); });

  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  // Subrayados
  initHighlights({
    getState: () => state,
    ensureText: () => ensureText(),
    readFrom: (b, s) => readFrom(b, s),
  });

  // Voz
  onTts('sentence', onSentence);
  onTts('state', onVoiceState);
  const audioBtn = (id, fn) => $(id).addEventListener('click', (e) => { fn(); e.currentTarget.blur(); });
  audioBtn('#tts-play', togglePlay);
  audioBtn('#tts-prev', () => stepSentence(-1));
  audioBtn('#tts-next', () => stepSentence(+1));
  const rateSel = $('#tts-rate');
  for (const r of RATES) rateSel.append(new Option(`${String(r).replace('.', ',')}×`, String(r)));
  rateSel.value = String(tts.rate);
  rateSel.addEventListener('change', () => { setRate(Number(rateSel.value)); rateSel.blur(); });
  const voiceSel = $('#tts-voice');
  fillVoiceSelect(voiceSel);
  onTts('voices', () => { fillVoiceSelect(voiceSel); rateSel.value = String(tts.rate); });
  voiceSel.addEventListener('change', () => { setVoice(voiceSel.value); voiceSel.blur(); });
  $('#voice-tip-close').addEventListener('click', () => {
    const tip = $('#voice-tip');
    tip.hidden = true;
    db.setSetting(`voiceTip:${tip.dataset.key}`, true);
  });

  // "Leer desde aquí": doble clic sobre un párrafo
  $('#flow').addEventListener('dblclick', (e) => {
    const p = e.target.closest('[data-b]');
    if (!p || p.classList.contains('flow-empty')) return;
    const span = e.target.closest('.s') || p.querySelector('.s');
    readFrom(Number(p.dataset.b), Number(span?.dataset.s || 0));
  });

  // Si la persona mueve el texto a mano, el seguimiento automático espera unos segundos
  const userScroll = () => state?.view?.noteUserScroll?.();
  $('#scroller').addEventListener('wheel', userScroll, { passive: true });
  $('#scroller').addEventListener('touchmove', userScroll, { passive: true });
  $('#ocr-to-page').addEventListener('click', () => setMode('page'));
  $('#zoom-in').addEventListener('click', () => setZoom((state?.view?.zoom || 1) + 0.15));
  $('#zoom-out').addEventListener('click', () => setZoom((state?.view?.zoom || 1) - 0.15));
  $('#zoom-reset').addEventListener('click', () => setZoom(1));
  $('#fullscreen').addEventListener('click', toggleFullscreen);

  const input = $('#page-input');
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { goToPage(parseInt(input.value, 10)); input.blur(); }
    if (e.key === 'Escape') input.blur();
    e.stopPropagation();
  });
  input.addEventListener('focus', () => input.select());
  input.addEventListener('blur', () => { if (state?.loc) input.value = String(state.loc.displayPage); });

  const slider = $('#page-slider');
  slider.addEventListener('input', () => { input.value = slider.value; });
  slider.addEventListener('change', () => goToPage(parseInt(slider.value, 10)));

  // Atajos de teclado del lector
  document.addEventListener('keydown', (e) => {
    if (reader.hidden || !state) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === ' ' || k === 'Spacebar') { e.preventDefault(); togglePlay(); }
    else if (k === 'ArrowRight') { e.preventDefault(); stepSentence(+1); }
    else if (k === 'ArrowLeft') { e.preventDefault(); stepSentence(-1); }
    else if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(k)) state.view?.noteUserScroll?.();
    else if (k === 'f' || k === 'F') { e.preventDefault(); toggleFullscreen(); }
    else if (k === 't' || k === 'T') { e.preventDefault(); cycleTheme(); }
    else if (k === 'h' || k === 'H') { e.preventDefault(); highlightSelection(); }
    else if (k === '+' || k === '=') { e.preventDefault(); setZoom(state.view?.zoom + 0.15); }
    else if (k === '-') { e.preventDefault(); setZoom(state.view?.zoom - 0.15); }
    else if (k === 'Escape' && !document.fullscreenElement && !prefsOpen()) {
      // Escape cierra primero lo que esté abierto (menú de subrayar, panel de citas); si no hay nada, vuelve a la biblioteca
      if (!$('#hl-menu').hidden) return;
      if (!$('#quotes-panel').hidden) { $('#quotes-panel').hidden = true; return; }
      location.hash = '#/';
    }
  });

  // Guardar al cambiar de pestaña, minimizar o cerrar
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save({ updateBook: true }); });
  window.addEventListener('pagehide', () => save({ updateBook: true }));
}

export { togglePrefs };
