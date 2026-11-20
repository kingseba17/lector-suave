// Exportar citas (Notion, .md, .txt) y respaldo completo (.json).
import * as db from './db.js';
import { COLORS, byPosition, listAll } from './highlights.js';
import { toast } from './ui.js';

const DAY = 24 * 60 * 60 * 1000;
export const BACKUP_EVERY_DAYS = 30;
// Ajustes que NUNCA van en un respaldo
const PRIVATE_SETTINGS = new Set(['azureTts']);

// ---------- Utilidades ----------
const today = () => new Date().toISOString().slice(0, 10);
const slug = (s) => (s || 'libro').normalize('NFD').replace(/\p{Diacritic}/gu, '')
  .replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 60) || 'libro';

export function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function booksWithHighlights(bookId = null) {
  const [books, hls] = await Promise.all([db.getAll('books'), listAll()]);
  const byBook = new Map();
  for (const h of hls) {
    if (bookId && h.bookId !== bookId) continue;
    if (!byBook.has(h.bookId)) byBook.set(h.bookId, []);
    byBook.get(h.bookId).push(h);
  }
  return books
    .filter((b) => byBook.has(b.id))
    .sort((a, b) => a.title.localeCompare(b.title, 'es'))
    .map((book) => ({ book, hls: byBook.get(book.id).sort(byPosition) }));
}

// ---------- Markdown (para Notion) ----------
const mdQuote = (text) => text.split('\n').map((l) => (l.trim() ? `> ${l.trim()}` : '>')).join('\n');

/** Un libro en Markdown: título, citas agrupadas por color, página y nota debajo de cada una. */
export function bookMarkdown(book, hls, level = 1) {
  const h = (n) => '#'.repeat(Math.min(6, level + n));
  const out = [`${h(0)} ${book.title}`];
  if (book.author) out.push(`*${book.author}*`);
  out.push('');
  for (const c of COLORS) {
    const list = hls.filter((x) => x.color === c.id);
    if (!list.length) continue;
    out.push(`${h(1)} ${c.name}`, '');
    for (const x of list) {
      // La línea en blanco es necesaria: sin ella, Markdown (y Notion) meten la página dentro de la cita
      out.push(mdQuote(x.text), '');
      out.push(`*Pág. ${x.page || '?'}*${x.note ? ` — **Nota:** ${x.note.replace(/\s*\n+\s*/g, ' ')}` : ''}`, '');
    }
  }
  return out.join('\n').trim() + '\n';
}

export async function markdownFor(bookId = null) {
  const groups = await booksWithHighlights(bookId);
  if (!groups.length) return '';
  if (bookId) return bookMarkdown(groups[0].book, groups[0].hls);
  return `# Mis citas\n\n${groups.map((g) => bookMarkdown(g.book, g.hls, 2)).join('\n')}`;
}

// ---------- Texto plano ----------
export function bookText(book, hls) {
  const out = [book.title.toUpperCase()];
  if (book.author) out.push(book.author);
  out.push('='.repeat(Math.min(60, book.title.length)), '');
  for (const c of COLORS) {
    const list = hls.filter((x) => x.color === c.id);
    if (!list.length) continue;
    out.push(`-- ${c.name} --`, '');
    for (const x of list) {
      out.push(`«${x.text.replace(/\n\n/g, '\n')}»`);
      out.push(`   Pág. ${x.page || '?'}${x.note ? ` · Nota: ${x.note.replace(/\s*\n+\s*/g, ' ')}` : ''}`, '');
    }
  }
  return out.join('\n').trim() + '\n';
}

export async function textFor(bookId = null) {
  const groups = await booksWithHighlights(bookId);
  return groups.map((g) => bookText(g.book, g.hls)).join('\n\n');
}

// ---------- Acciones de los botones ----------
export async function copyForNotion(bookId = null) {
  const mdPromise = markdownFor(bookId);
  // Safari (iPhone) solo deja copiar dentro del toque: se entrega una "promesa" de texto al portapapeles
  if (window.ClipboardItem && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': mdPromise.then((md) => {
          if (!md) throw new Error('empty');
          return new Blob([md], { type: 'text/plain' });
        }),
      })]);
      return { ok: true };
    } catch (err) {
      if ((await mdPromise) === '') return { ok: false, reason: 'empty' };
      // si falla, se intenta de la forma clásica
    }
  }
  const md = await mdPromise;
  if (!md) return { ok: false, reason: 'empty' };
  try {
    await navigator.clipboard.writeText(md);
    return { ok: true };
  } catch { /* sigue abajo */ }
  if (legacyCopy(md)) return { ok: true };
  showManualCopy(md);
  return { ok: false, reason: 'manual' };
}

/** Método antiguo de copiar (por si el navegador bloquea el portapapeles moderno). */
function legacyCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  Object.assign(ta.style, { position: 'fixed', top: '-1000px', opacity: '0' });
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

/** Último recurso: mostrar el texto ya seleccionado para copiarlo a mano. */
function showManualCopy(text) {
  const dlg = document.getElementById('copy-dlg');
  const ta = dlg.querySelector('textarea');
  ta.value = text;
  dlg.showModal();
  setTimeout(() => { ta.focus(); ta.select(); }, 50);
}

export async function downloadNotes(format, bookId = null) {
  const groups = await booksWithHighlights(bookId);
  if (!groups.length) return false;
  const base = bookId ? `citas-${slug(groups[0].book.title)}` : `mis-citas-${today()}`;
  if (format === 'md') download(`${base}.md`, await markdownFor(bookId), 'text/markdown;charset=utf-8');
  else download(`${base}.txt`, await textFor(bookId), 'text/plain;charset=utf-8');
  return true;
}

/** Conecta una fila de botones [Copiar para Notion] [.md] [.txt]. getBookId() → id o null (todos). */
export function wireExportRow(row, getBookId) {
  row.addEventListener('click', async (e) => {
    const kind = e.target.closest('[data-export]')?.dataset.export;
    if (!kind) return;
    const bookId = getBookId();
    try {
      if (kind === 'notion') {
        const r = await copyForNotion(bookId);
        if (r.ok) toast('Copiado. En Notion, pega con Ctrl+V (o mantén presionado › Pegar)', 4500);
        else if (r.reason === 'empty') toast('Todavía no hay citas para copiar');
      } else if (!(await downloadNotes(kind, bookId))) toast('Todavía no hay citas para descargar');
    } catch (err) {
      console.error(err);
      toast('No pude copiar. Prueba con «.md» y pega el archivo en Notion.', 5000);
    }
  });
}

// ---------- Respaldo completo ----------
const blobToDataURL = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
const dataURLToBlob = async (url) => (await fetch(url)).blob();

export async function pdfsSize() {
  const books = await db.getAll('books');
  return books.reduce((s, b) => s + (b.size || 0), 0);
}

/**
 * Descarga un .json con libros (sin PDF salvo que se pida), progreso, subrayados y ajustes.
 * Se arma por partes para no crear un texto gigante en memoria cuando van los PDFs.
 */
export async function exportBackup({ includePdfs = false } = {}) {
  const [books, positions, highlights, settings] = await Promise.all([
    db.getAll('books'), db.getAll('positions'), db.getAll('highlights'), db.getAll('settings'),
  ]);
  const bookRows = [];
  for (const b of books) {
    bookRows.push({ ...b, cover: b.cover ? await blobToDataURL(b.cover) : null });
  }
  const head = {
    app: 'lector-suave',
    format: 1,
    exportedAt: new Date().toISOString(),
    includesPdfs: includePdfs,
    books: bookRows,
    positions,
    highlights,
    settings: settings.filter((s) => !PRIVATE_SETTINGS.has(s.key)),
  };
  const json = JSON.stringify(head, null, 1);
  const parts = [json.slice(0, -1), ',"files":['];
  if (includePdfs) {
    let first = true;
    for (const b of books) {
      const f = await db.get('files', b.id);
      if (!f?.blob) continue;
      const data = await blobToDataURL(f.blob);
      parts.push(`${first ? '' : ','}${JSON.stringify({ bookId: b.id, data })}`);
      first = false;
    }
  }
  parts.push(']}');
  download(`lector-suave-respaldo-${today()}.json`, new Blob(parts, { type: 'application/json' }));
  await db.setSetting('lastBackupAt', Date.now());
  await db.setSetting('backupSnoozeUntil', 0);
  return { books: books.length, highlights: highlights.length };
}

export async function readBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error('El archivo no es un respaldo válido (JSON dañado).'); }
  if (data?.app !== 'lector-suave' || !Array.isArray(data.books)) throw new Error('Este archivo no es un respaldo de Lector Suave.');
  return {
    data,
    summary: {
      date: data.exportedAt ? new Date(data.exportedAt) : null,
      books: data.books.length,
      highlights: data.highlights?.length || 0,
      pdfs: data.files?.length || 0,
    },
  };
}

/**
 * Mezcla un respaldo con lo que ya hay (no borra nada):
 * - libros: se agregan los que faltan; los que existen conservan su PDF y portada.
 * - progreso: gana el más reciente.  - subrayados: gana la versión más reciente de cada uno.
 * - ajustes: se toman los del respaldo (salvo la clave de Azure, que nunca viaja).
 */
export async function importBackup(data) {
  const stats = { books: 0, highlights: 0, pdfs: 0, missingPdfs: 0 };
  for (const b of data.books) {
    if (!b?.id) continue;
    const local = await db.get('books', b.id);
    const cover = local?.cover || (b.cover ? await dataURLToBlob(b.cover).catch(() => null) : null);
    const merged = {
      ...b,
      ...(local ? { pageSizes: local.pageSizes || b.pageSizes, hasText: local.hasText ?? b.hasText } : {}),
      cover,
      lastReadAt: Math.max(local?.lastReadAt || 0, b.lastReadAt || 0) || null,
      progress: (local?.lastReadAt || 0) > (b.lastReadAt || 0) ? local.progress : b.progress,
    };
    await db.put('books', merged);
    if (!local) stats.books++;
  }
  for (const f of data.files || []) {
    if (!f?.bookId || !f.data || await db.get('files', f.bookId)) continue;
    await db.put('files', { bookId: f.bookId, blob: await dataURLToBlob(f.data) });
    stats.pdfs++;
  }
  for (const p of data.positions || []) {
    const local = await db.get('positions', p.bookId);
    if (!local || (p.updatedAt || 0) > (local.updatedAt || 0)) await db.put('positions', p);
  }
  for (const h of data.highlights || []) {
    const local = await db.get('highlights', h.id);
    if (!local || (h.updatedAt || h.createdAt || 0) >= (local.updatedAt || local.createdAt || 0)) {
      await db.put('highlights', h);
      if (!local) stats.highlights++;
    }
  }
  for (const s of data.settings || []) {
    if (!s?.key || PRIVATE_SETTINGS.has(s.key) || s.key === 'lastBackupAt' || s.key === 'backupSnoozeUntil') continue;
    await db.put('settings', s);
  }
  for (const b of data.books) if (!(await db.get('files', b.id))) stats.missingPdfs++;
  return stats;
}

// ---------- Recordatorio ----------
export async function backupDue() {
  const now = Date.now();
  if (now < (await db.getSetting('backupSnoozeUntil', 0))) return false;
  const last = await db.getSetting('lastBackupAt', 0);
  if (last) return now - last > BACKUP_EVERY_DAYS * DAY;
  // Nunca se ha hecho: avisar cuando la biblioteca tenga más de 30 días
  const books = await db.getAll('books');
  const oldest = Math.min(...books.map((b) => b.addedAt || now));
  return books.length > 0 && now - oldest > BACKUP_EVERY_DAYS * DAY;
}

export const snoozeBackup = (days = 7) => db.setSetting('backupSnoozeUntil', Date.now() + days * DAY);
export const lastBackupAt = () => db.getSetting('lastBackupAt', 0);
