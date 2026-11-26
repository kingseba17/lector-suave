// Service worker de Lector Suave: guarda la app para que funcione sin internet.
//
// - Al instalarse, guarda los archivos de la app (no tus PDFs: esos ya viven en IndexedDB).
// - Con internet: pide siempre la versión nueva (así ves los cambios al publicar) y actualiza la copia.
// - Sin internet (o si la red tarda más de unos segundos): usa la copia guardada.
// - Las voces "Natural" en la nube (Azure) pasan directo: necesitan conexión.
// - Las voces neuronales descargadas viven en la caché "lector-suave-voces" (las maneja js/piperWorker.js):
//   nunca se borran al actualizar la app.
//
// Si cambias la lista de archivos o la forma de guardar, sube VERSION.
const VERSION = 'v2';
const CACHE = `lector-suave-${VERSION}`;
const RUNTIME = 'lector-suave-pdfjs-datos'; // cmaps y fuentes estándar de PDF.js (se guardan al usarlas)
const KEEP = new Set([RUNTIME, 'lector-suave-voces']); // cachés que no se borran al actualizar
const NETWORK_TIMEOUT_MS = 3500;

const APP_FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/themes.css',
  './css/app.css',
  './css/highlights.css',
  './js/app.js',
  './js/backupUI.js',
  './js/db.js',
  './js/export.js',
  './js/extract.js',
  './js/flowview.js',
  './js/highlights.js',
  './js/hlController.js',
  './js/library.js',
  './js/pdf.js',
  './js/pdfview.js',
  './js/piper.js',
  './js/piperWorker.js',
  './js/prefsPanel.js',
  './js/quoteList.js',
  './js/quotes.js',
  './js/readerScreen.js',
  './js/settings.js',
  './js/tts.js',
  './js/ui.js',
  './vendor/pdfjs/pdf.min.mjs',
  './vendor/pdfjs/pdf.worker.min.mjs',
  './vendor/onnxruntime/ort.wasm.min.mjs',
  './vendor/onnxruntime/ort-wasm-simd-threaded.mjs',
  './vendor/piper/piper_phonemize.mjs',
  './fonts/literata-latin-wght-normal.woff2',
  './fonts/literata-latin-wght-italic.woff2',
  './fonts/atkinson-hyperlegible-latin-400-normal.woff2',
  './fonts/atkinson-hyperlegible-latin-400-italic.woff2',
  './fonts/atkinson-hyperlegible-latin-700-normal.woff2',
  './fonts/atkinson-hyperlegible-latin-700-italic.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Uno por uno: si falta un archivo, los demás igual se guardan
    await Promise.all(APP_FILES.map((url) =>
      cache.add(new Request(url, { cache: 'reload' })).catch((err) => console.warn('No se guardó', url, err))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('lector-suave-') && key !== CACHE && !KEEP.has(key)) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Azure u otros: directo a la red

  if (url.pathname.includes('/vendor/pdfjs/cmaps/') || url.pathname.includes('/vendor/pdfjs/standard_fonts/')) {
    event.respondWith(cacheFirst(req, RUNTIME));
    return;
  }
  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, { fallback: './index.html' }));
    return;
  }
  event.respondWith(networkFirst(req));
});

/** Red primero (con tiempo límite); si falla, la copia guardada. */
async function networkFirst(req, { fallback } = {}) {
  const cache = await caches.open(CACHE);
  const network = fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') cache.put(req, res.clone());
    return res;
  });
  network.catch(() => {}); // evita avisos de error si ya se respondió con la copia
  try {
    return await withTimeout(network, NETWORK_TIMEOUT_MS);
  } catch {
    const hit = (await cache.match(req, { ignoreSearch: true })) || (fallback && (await cache.match(fallback)));
    if (hit) return hit;
    // Sin copia guardada: si la red solo estaba lenta, esperar la respuesta
    try { return await network; } catch {
      return new Response('Sin conexión', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  }
}

/** Copia guardada primero (para archivos que nunca cambian). */
async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

// (si la red responde tarde, igual se guarda la copia nueva para la próxima vez)
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('tiempo agotado')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

