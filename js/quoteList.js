// Tarjeta de una cita (subrayado), usada en el panel "Mis citas" y en "Todas mis citas".
import { colorName, COLORS } from './highlights.js';
import { relativeDate } from './ui.js';

const ICON_NOTE = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg>';
const ICON_DEL = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 11v6M14 11v6M6 7l1 12c0 .6.4 1 1 1h8c.6 0 1-.4 1-1l1-12M9 7V5c0-.6.4-1 1-1h4c.6 0 1 .4 1 1v2"/></svg>';

/**
 * @param {object} h subrayado
 * @param {object} o
 * @param {() => void} o.onOpen
 * @param {() => void} [o.onNote]
 * @param {() => void} [o.onDelete]
 */
export function quoteItem(h, { onOpen, onNote, onDelete }) {
  const el = document.createElement('article');
  el.className = `q q-${h.color}`;
  el.tabIndex = 0;
  el.innerHTML = `
    <blockquote class="q-text"></blockquote>
    <p class="q-note" hidden></p>
    <footer class="q-meta">
      <span class="q-dot hl-${h.color}"></span>
      <span class="q-info"></span>
      <span class="q-actions">
        ${onNote ? `<button class="btn btn-ghost btn-icon q-act" data-act="note" title="${h.note ? 'Editar nota' : 'Agregar nota'}" aria-label="Nota">${ICON_NOTE}</button>` : ''}
        ${onDelete ? `<button class="btn btn-ghost btn-icon q-act" data-act="delete" title="Quitar subrayado" aria-label="Quitar subrayado">${ICON_DEL}</button>` : ''}
      </span>
    </footer>`;
  el.querySelector('.q-text').textContent = h.text;
  if (h.note) {
    const n = el.querySelector('.q-note');
    n.textContent = h.note;
    n.hidden = false;
  }
  el.querySelector('.q-info').textContent = `${colorName(h.color)} · pág. ${h.page || '?'} · ${relativeDate(h.createdAt)}`;

  el.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'note') { e.stopPropagation(); onNote?.(); return; }
    if (act === 'delete') { e.stopPropagation(); onDelete?.(); return; }
    onOpen?.();
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === el) onOpen?.(); });
  return el;
}

/** Botones de filtro por color: "Todas" + los 4 colores. */
export function colorChips(container, counts, current, onPick) {
  container.replaceChildren();
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  const add = (id, label, n) => {
    const b = document.createElement('button');
    b.className = 'chip';
    b.setAttribute('aria-pressed', String(current === id));
    b.innerHTML = `${id === 'all' ? '' : `<span class="q-dot hl-${id}"></span>`}<span></span> <small>${n}</small>`;
    b.querySelector('span:not(.q-dot)').textContent = label;
    b.addEventListener('click', () => onPick(id));
    container.append(b);
  };
  add('all', 'Todas', total);
  for (const c of COLORS) add(c.id, c.name, counts[c.id] || 0);
}
