// Preferencias de lectura: tema, tipografía y paso automático a Noche cálida.
import * as db from './db.js';
import { toast } from './ui.js';

export const THEMES = [
  { id: 'papel', name: 'Papel', note: 'Día' },
  { id: 'sepia', name: 'Sepia', note: '' },
  { id: 'salvia', name: 'Salvia', note: 'Verde claro' },
  { id: 'noche', name: 'Noche cálida', note: '' },
  { id: 'alto', name: 'Alto contraste', note: '' },
  { id: 'suave', name: 'Suave', note: 'Más descansado, menos legible' },
];

export const FONTS = [
  { id: 'serif', name: 'Literata', css: 'var(--font-serif)' },
  { id: 'sans', name: 'Atkinson', css: 'var(--font-sans)' },
];

export const LIMITS = {
  size: [16, 28, 1],
  lineHeight: [1.5, 1.8, 0.05],
  measure: [60, 75, 1],
};

const DEFAULTS = {
  theme: 'papel',
  font: 'serif',
  size: 20,
  lineHeight: 1.65,
  measure: 68,
  nightAuto: { enabled: true, from: '21:00', to: '07:00' },
  nightOverrideUntil: 0, // si eliges otro tema de noche, se respeta hasta que acabe la franja
};

export const prefs = structuredClone(DEFAULTS);
const listeners = new Set();
let appliedTheme = null;

export function onPrefsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export async function loadPrefs() {
  const saved = await db.getSetting('prefs', {});
  Object.assign(prefs, structuredClone(DEFAULTS), saved);
  prefs.nightAuto = { ...DEFAULTS.nightAuto, ...(saved?.nightAuto || {}) };
  apply();
  setInterval(apply, 60 * 1000); // revisa la hora cada minuto
}

export function setPref(key, value) {
  prefs[key] = value;
  if (key === 'theme') {
    // Elegir un tema a mano durante la franja nocturna lo respeta hasta que la franja termine
    prefs.nightOverrideUntil = inNightWindow() ? nightWindowEnd() : 0;
  }
  db.setSetting('prefs', { ...prefs });
  apply();
}

// ---------- Franja nocturna ----------
const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return (h || 0) * 60 + (m || 0); };

export function inNightWindow(date = new Date()) {
  const { enabled, from, to } = prefs.nightAuto;
  if (!enabled) return false;
  const now = date.getHours() * 60 + date.getMinutes();
  const a = toMin(from), b = toMin(to);
  return a <= b ? now >= a && now < b : now >= a || now < b;
}

function nightWindowEnd(date = new Date()) {
  const end = new Date(date);
  const b = toMin(prefs.nightAuto.to);
  end.setHours(Math.floor(b / 60), b % 60, 0, 0);
  if (end <= date) end.setDate(end.getDate() + 1);
  return end.getTime();
}

export function effectiveTheme() {
  if (inNightWindow() && Date.now() >= (prefs.nightOverrideUntil || 0)) return 'noche';
  return prefs.theme;
}

export function cycleTheme() {
  const i = THEMES.findIndex((t) => t.id === effectiveTheme());
  const next = THEMES[(i + 1) % THEMES.length];
  setPref('theme', next.id);
  toast(`Tema: ${next.name}`, 1400);
}

// ---------- Aplicar al documento ----------
function apply() {
  const root = document.documentElement;
  const theme = effectiveTheme();
  root.dataset.theme = theme;

  const font = FONTS.find((f) => f.id === prefs.font) || FONTS[0];
  root.style.setProperty('--read-font', font.css);
  root.style.setProperty('--read-size', `${prefs.size}px`);
  root.style.setProperty('--read-lh', String(prefs.lineHeight));
  root.style.setProperty('--measure', String(prefs.measure));

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(root).getPropertyValue('--surface').trim() || '#F8F4EC';

  if (theme === 'noche' && appliedTheme !== 'noche') nightTip();
  const changed = appliedTheme !== theme;
  appliedTheme = theme;
  for (const fn of listeners) fn({ theme, themeChanged: changed });
}

function nightTip() {
  let shown = false;
  try { shown = sessionStorage.getItem('nightTip') === '1'; sessionStorage.setItem('nightTip', '1'); } catch { /* sin almacenamiento */ }
  if (!shown) setTimeout(() => toast('Prende una luz ambiental: cansa menos la vista', 6000), 600);
}
