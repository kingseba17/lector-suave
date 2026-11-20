// Pantalla "Todas mis citas": subrayados de todos los libros, con buscador y filtro por color.
import * as db from './db.js';
import { listAll, byPosition } from './highlights.js';
import { quoteItem, colorChips } from './quoteList.js';
import { plural } from './ui.js';
import { wireExportRow } from './export.js';

const $ = (s) => document.querySelector(s);
let all = [];
let books = new Map();
let filter = 'all';
let wired = false;

const norm = (s) => (s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export async function renderQuotes() {
  if (!wired) {
    wired = true;
    $('#q-search').addEventListener('input', paint);
    wireExportRow($('#q-export'), () => null);
  }
  [all, books] = await Promise.all([listAll(), db.getAll('books').then((l) => new Map(l.map((b) => [b.id, b])))]);
  all = all.filter((h) => books.has(h.bookId));
  paint();
}

function paint() {
  const q = norm($('#q-search').value.trim());
  const matches = all.filter((h) => !q || norm(`${h.text} ${h.note} ${books.get(h.bookId)?.title}`).includes(q));

  const counts = {};
  for (const h of matches) counts[h.color] = (counts[h.color] || 0) + 1;
  colorChips($('#q-chips'), counts, filter, (id) => { filter = id; paint(); });

  const shown = matches.filter((h) => filter === 'all' || h.color === filter);
  const box = $('#q-results');
  box.replaceChildren();
  if (!shown.length) {
    const p = document.createElement('p');
    p.className = 'qp-empty';
    p.textContent = all.length ? 'Ninguna cita coincide con la búsqueda.' : 'Todavía no tienes subrayados. Abre un libro, selecciona texto y elige un color.';
    box.append(p);
    return;
  }

  // Agrupar por libro; primero el libro con el subrayado más reciente
  const groups = new Map();
  for (const h of shown) {
    if (!groups.has(h.bookId)) groups.set(h.bookId, []);
    groups.get(h.bookId).push(h);
  }
  const ordered = [...groups.entries()].sort((a, b) =>
    Math.max(...b[1].map((h) => h.createdAt)) - Math.max(...a[1].map((h) => h.createdAt)));

  for (const [bookId, items] of ordered) {
    const sec = document.createElement('section');
    sec.className = 'q-group';
    const h2 = document.createElement('h2');
    h2.textContent = books.get(bookId)?.title || 'Libro';
    const sub = document.createElement('span');
    sub.textContent = plural(items.length, 'cita', 'citas');
    h2.append(sub);
    sec.append(h2);
    for (const h of items.sort(byPosition)) {
      sec.append(quoteItem(h, { onOpen: () => { location.hash = `#/leer/${bookId}?h=${h.id}`; } }));
    }
    box.append(sec);
  }
}
