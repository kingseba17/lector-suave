// Arranque de Lector Suave: decide qué pantalla mostrar según la dirección:
//   #/                      biblioteca
//   #/leer/<id>[?h=<cita>]  lector (opcionalmente saltando a una cita)
//   #/citas                 todas mis citas
import { renderLibrary, importFiles } from './library.js';
import { openReader, closeReader } from './readerScreen.js';
import { renderQuotes } from './quotes.js';
import { openDB } from './db.js';
import { loadPrefs, cycleTheme } from './settings.js';
import { togglePrefs, prefsOpen, closePrefs } from './prefsPanel.js';
import { toast } from './ui.js';
import { initTts } from './tts.js';

const screens = {
  library: document.getElementById('library'),
  reader: document.getElementById('reader'),
  quotes: document.getElementById('quotes'),
};
const show = (name) => { for (const [k, el] of Object.entries(screens)) el.hidden = k !== name; };

async function route() {
  const hash = location.hash;
  const read = hash.match(/^#\/leer\/([0-9a-f]+)(?:\?h=([\w-]+))?/);
  closePrefs();
  if (read) {
    show('reader');
    await openReader(read[1], { highlight: read[2] || null });
    return;
  }
  await closeReader();
  if (hash.startsWith('#/citas')) {
    show('quotes');
    await renderQuotes();
  } else {
    show('library');
    await renderLibrary();
  }
}

async function start() {
  if (!('indexedDB' in window)) {
    toast('Este navegador no permite guardar datos; prueba con Edge, Chrome o Safari', 8000);
    return;
  }
  try {
    await openDB();
    await loadPrefs();
    await initTts();
  } catch (err) {
    console.error(err);
    toast('No pude abrir el almacenamiento del navegador. ¿Estás en una ventana privada?', 8000);
  }

  document.querySelectorAll('[data-open-prefs]').forEach((b) => b.addEventListener('click', togglePrefs));
  // T cambia el tema también fuera del lector
  document.addEventListener('keydown', (e) => {
    if (screens.reader.hidden && (e.key === 't' || e.key === 'T') && !e.ctrlKey && !e.metaKey && !e.altKey
        && !e.target.closest?.('input, textarea, select')) cycleTheme();
    if (e.key === 'Escape' && prefsOpen()) closePrefs();
  });

  window.addEventListener('hashchange', route);
  route();
  setupApp();
}

// ---------- App instalable y sin conexión ----------
function setupApp() {
  // Service worker: guarda la app para usarla sin internet
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Sin service worker:', err));
  }

  // Botón "Instalar" (Edge y Chrome en computador; en iPhone se usa Compartir › Agregar a inicio)
  let installEvent = null;
  const btn = document.getElementById('install-btn');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e;
    btn.hidden = false;
  });
  btn.addEventListener('click', async () => {
    if (!installEvent) return;
    installEvent.prompt();
    await installEvent.userChoice.catch(() => null);
    installEvent = null;
    btn.hidden = true;
  });
  window.addEventListener('appinstalled', () => {
    btn.hidden = true;
    toast('Lector Suave quedó instalada. Búscala en el menú Inicio.', 5000);
  });

  window.addEventListener('offline', () => toast('Sin conexión: todo sigue funcionando, salvo las voces Natural', 5000));

  // Abrir un PDF con la app instalada (clic derecho › Abrir con › Lector Suave)
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (params) => {
      if (!params.files?.length) return;
      const files = await Promise.all(params.files.map((h) => h.getFile()));
      const ids = await importFiles(files);
      if (ids?.length) location.hash = `#/leer/${ids[0]}`;
    });
  }
}

start();
