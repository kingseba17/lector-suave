// Pantalla de inicio: agregar PDFs, tarjetas de libros, buscar, ordenar y eliminar.
import * as db from './db.js';
import { openPdf, getPageSizes, renderCover } from './pdf.js';
import { quickHasText } from './extract.js';
import { refreshBackupBanner } from './backupUI.js';
import { toast, confirmDialog, relativeDate, formatBytes, pct, plural } from './ui.js';

const $ = (s) => document.querySelector(s);
const coverUrls = new Map(); // id → objectURL (se crea una sola vez por portada)
let books = [];
let hlCounts = new Map();
let missingFiles = new Set(); // libros importados de un respaldo sin su PDF
let wired = false;

function coverUrl(book) {
  if (!book.cover) return '';
  if (!coverUrls.has(book.id)) coverUrls.set(book.id, URL.createObjectURL(book.cover));
  return coverUrls.get(book.id);
}

// ---------- Importar ----------
async function sha256(buf) {
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
}

function cleanTitle(metaTitle, fileName) {
  const t = (metaTitle || '').trim();
  const bad = !t || t.length < 2 || /^(untitled|sin t[ií]tulo|microsoft word|documento\d*)/i.test(t) || /\.(docx?|pdf|indd|tex)$/i.test(t);
  if (!bad) return t;
  return fileName.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function importFiles(fileList) {
  const files = [...fileList].filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  if (!files.length) { toast('Solo puedo abrir archivos PDF'); return; }
  let added = 0, reconnected = 0;
  const ids = [];
  for (const file of files) {
    toast(`Agregando «${file.name}»…`, 1800);
    try {
      const r = await importOne(file);
      if (r === 'reconnected') reconnected++;
      else if (r) added++;
      if (lastImportedId) ids.push(lastImportedId);
    } catch (err) {
      console.error(err);
      if (err?.name === 'PasswordException') toast(`«${file.name}» tiene contraseña; no puedo abrirlo`, 5000);
      else if (err?.name === 'InvalidPDFException') toast(`«${file.name}» no parece un PDF válido`, 5000);
      else if (err?.name === 'QuotaExceededError') toast('No queda espacio en el navegador para guardar este PDF', 6000);
      else toast(`No pude agregar «${file.name}»`, 5000);
    }
  }
  if (added || reconnected) {
    db.requestPersistence();
    await renderLibrary();
    if (added) toast(added === 1 ? 'Libro agregado' : `${added} libros agregados`);
  }
  return ids; // id de cada libro procesado (nuevo, reconectado o que ya estaba)
}

let lastImportedId = null;
async function importOne(file) {
  lastImportedId = null;
  const buf = await file.arrayBuffer();
  const id = await sha256(buf);
  lastImportedId = id;
  const existing = await db.get('books', id);
  const blob = new Blob([buf], { type: 'application/pdf' });
  if (existing) {
    if (await db.get('files', id)) { toast(`«${file.name}» ya está en tu biblioteca`); return false; }
    // Libro que vino en un respaldo sin su PDF: se reconecta con su progreso y subrayados
    await db.put('files', { bookId: id, blob });
    toast(`«${existing.title}» reconectado con su progreso y subrayados`, 4500);
    missingFiles.delete(id);
    return 'reconnected';
  }

  const doc = await openPdf(buf);
  try {
    const meta = await doc.getMetadata().catch(() => null);
    const pageSizes = await getPageSizes(doc);
    const cover = await renderCover(doc).catch(() => null);
    const hasText = await quickHasText(doc).catch(() => null);
    if (hasText === false) toast(`«${file.name}» parece un escaneo: para el modo lectura y la voz necesita OCR`, 7000);
    const book = {
      id,
      title: cleanTitle(meta?.info?.Title, file.name),
      author: (meta?.info?.Author || '').trim(),
      fileName: file.name,
      size: file.size,
      pageCount: doc.numPages,
      pageSizes,
      cover,
      addedAt: Date.now(),
      lastReadAt: null,
      progress: 0,
      hasText, // false = escaneo sin texto (necesita OCR)
    };
    await db.putMany([
      ['files', { bookId: id, blob }],
      ['books', book],
    ]);
    return true;
  } finally {
    doc.destroy();
  }
}

// ---------- Pintar ----------
function sortBooks(list, mode) {
  const byRecent = (b) => b.lastReadAt || b.addedAt || 0;
  const arr = [...list];
  if (mode === 'title') arr.sort((a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base', numeric: true }));
  else if (mode === 'progress') arr.sort((a, b) => (b.progress || 0) - (a.progress || 0) || byRecent(b) - byRecent(a));
  else arr.sort((a, b) => byRecent(b) - byRecent(a));
  return arr;
}

const norm = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

function cardHTML(book) {
  const n = hlCounts.get(book.id) || 0;
  const read = book.lastReadAt ? `Leído ${relativeDate(book.lastReadAt)}` : 'Sin empezar';
  const p = Math.round((book.progress || 0) * 100);
  return `
    <div class="card-cover">
      ${book.cover ? `<img src="${coverUrl(book)}" alt="" loading="lazy">` : ''}
      <div class="card-bar"><span style="width:${p}%"></span></div>
      ${missingFiles.has(book.id) ? '<span class="card-badge card-badge-warn" title="Vino en un respaldo sin el archivo: agrega el mismo PDF">Falta el PDF</span>'
        : book.hasText === false ? '<span class="card-badge" title="Sin texto: necesita OCR para modo lectura y voz">Escaneo</span>' : ''}
    </div>
    <h3 class="card-title"></h3>
    <p class="card-meta">${p} % leído · ${read}${n ? ` · ${plural(n, 'subrayado', 'subrayados')}` : ''}</p>
    <button class="btn card-del" title="Eliminar libro" aria-label="Eliminar libro">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 11v6M14 11v6M6 7l1 12c0 .6.4 1 1 1h8c.6 0 1-.4 1-1l1-12M9 7V5c0-.6.4-1 1-1h4c.6 0 1 .4 1 1v2"/></svg>
    </button>`;
}

function paintGrid() {
  const grid = $('#grid');
  const q = norm($('#search').value.trim());
  const list = sortBooks(books, $('#sort').value).filter((b) => !q || norm(b.title + ' ' + (b.author || '')).includes(q));

  grid.replaceChildren();
  for (const book of list) {
    const a = document.createElement('a');
    a.className = 'card';
    a.href = `#/leer/${book.id}`;
    a.innerHTML = cardHTML(book);
    a.querySelector('.card-title').textContent = book.title; // textContent: evita inyectar HTML del título
    a.title = book.title;
    if (missingFiles.has(book.id)) {
      a.addEventListener('click', (e) => {
        if (e.target.closest('.card-del')) return;
        e.preventDefault();
        toast(`Agrega el PDF de «${book.title}» (el mismo archivo) y se conectará con tus subrayados`, 5000);
        document.getElementById('file-input').click();
      });
    }
    a.querySelector('.card-del').addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      removeBook(book);
    });
    grid.append(a);
  }
  if (books.length && !list.length) {
    const p = document.createElement('p');
    p.className = 'no-results';
    p.textContent = 'Ningún libro coincide con la búsqueda.';
    grid.append(p);
  }
}

async function paintResume() {
  const btn = $('#resume');
  const lastId = await db.getSetting('lastBookId');
  const book = lastId && books.find((b) => b.id === lastId);
  if (!book) { btn.hidden = true; return; }
  const pos = await db.get('positions', book.id);
  btn.querySelector('.resume-cover').src = coverUrl(book);
  btn.querySelector('.resume-title').textContent = book.title;
  btn.querySelector('.resume-where').textContent =
    `Página ${pos?.displayPage || pos?.page || 1} de ${book.pageCount} · ${pct(book.progress)}`;
  btn.onclick = () => { location.hash = `#/leer/${book.id}`; };
  btn.hidden = false;
}

async function paintFoot() {
  const info = await db.storageInfo();
  const total = books.reduce((s, b) => s + (b.size || 0), 0);
  $('#lib-foot').textContent = books.length
    ? `${plural(books.length, 'libro', 'libros')} · ${formatBytes(total)} en este navegador` +
      (info.persisted ? ' · almacenamiento persistente activado' : '')
    : '';
}

export async function renderLibrary() {
  wire();
  books = await db.getAll('books');
  // El avance más reciente vive en "positions" (se guarda más seguido que el libro)
  const positions = new Map((await db.getAll('positions')).map((p) => [p.bookId, p]));
  for (const b of books) {
    const p = positions.get(b.id);
    if (!p) continue;
    if (typeof p.progress === 'number') b.progress = p.progress;
    b.lastReadAt = Math.max(b.lastReadAt || 0, p.updatedAt || 0) || null;
  }
  const fileIds = await db.getAllKeys('files');
  missingFiles = new Set(books.filter((b) => !fileIds.includes(b.id)).map((b) => b.id));
  const hls = await db.getAll('highlights');
  hlCounts = new Map();
  for (const h of hls) hlCounts.set(h.bookId, (hlCounts.get(h.bookId) || 0) + 1);

  const empty = books.length === 0;
  $('#empty').hidden = !empty;
  $('#lib-tools').hidden = empty;
  paintGrid();
  await Promise.all([paintResume(), paintFoot(), refreshBackupBanner()]);
}

async function removeBook(book) {
  const ok = await confirmDialog({
    title: '¿Eliminar este libro?',
    text: `Se borrarán «${book.title}», tu progreso y sus subrayados de este navegador. No se puede deshacer.`,
    okLabel: 'Eliminar',
  });
  if (!ok) return;
  await db.deleteBook(book.id);
  if (coverUrls.has(book.id)) { URL.revokeObjectURL(coverUrls.get(book.id)); coverUrls.delete(book.id); }
  if ((await db.getSetting('lastBookId')) === book.id) await db.setSetting('lastBookId', null);
  toast('Libro eliminado');
  renderLibrary();
}

// ---------- Eventos (una sola vez) ----------
function wire() {
  if (wired) return;
  wired = true;

  for (const input of document.querySelectorAll('#file-input, [data-file-input]')) {
    input.addEventListener('change', () => { importFiles(input.files); input.value = ''; });
  }
  $('#search').addEventListener('input', paintGrid);
  $('#sort').addEventListener('change', () => { paintGrid(); db.setSetting('librarySort', $('#sort').value); });
  db.getSetting('librarySort', 'recent').then((v) => { $('#sort').value = v; paintGrid(); });

  // Arrastrar y soltar en cualquier parte de la biblioteca
  const overlay = $('#drag-overlay');
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const inLibrary = () => !$('#library').hidden;
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e) || !inLibrary()) return;
    e.preventDefault(); depth++; overlay.hidden = false;
  });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) overlay.hidden = true;
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; overlay.hidden = true;
    if (inLibrary()) importFiles(e.dataTransfer.files);
  });
}
