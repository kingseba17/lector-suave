// Voces neuronales gratis (Piper) que funcionan dentro del dispositivo, también en iPhone.
// Este archivo habla con js/piperWorker.js, que hace el trabajo pesado en segundo plano.

// Voces en español disponibles (modelos de rhasspy/piper-voices, servidos desde Hugging Face)
export const PIPER_VOICES = [
  { key: 'es_MX-claude-high', model: 'es/es_MX/claude/high/es_MX-claude-high', name: 'Claude', region: 'México', lang: 'es-MX', quality: 'alta', size: 63_122_309 },
  { key: 'es_MX-ald-medium', model: 'es/es_MX/ald/medium/es_MX-ald-medium', name: 'Ald', region: 'México', lang: 'es-MX', quality: 'media', size: 63_201_294 },
  { key: 'es_ES-sharvard-F', model: 'es/es_ES/sharvard/medium/es_ES-sharvard-medium', name: 'Sharvard (voz femenina)', region: 'España', lang: 'es-ES', quality: 'media', size: 76_733_615, speaker: 1 },
  { key: 'es_ES-sharvard-M', model: 'es/es_ES/sharvard/medium/es_ES-sharvard-medium', name: 'Sharvard (voz masculina)', region: 'España', lang: 'es-ES', quality: 'media', size: 76_733_615, speaker: 0 },
  { key: 'es_ES-davefx-medium', model: 'es/es_ES/davefx/medium/es_ES-davefx-medium', name: 'Davefx', region: 'España', lang: 'es-ES', quality: 'media', size: 63_201_294 },
];
export const ENGINE_SIZE = 11_246_032 + 635_212 + 18_077_249; // motor + diccionario de pronunciación

export const supported = typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' && 'caches' in self;

let worker = null;
let nextId = 1;
const pending = new Map(); // id → { resolve, reject, onProgress }
const state = { engineReady: false, models: {} }; // models[modelPath] = true si está descargado
const listeners = new Set();
export const onPiperChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const changed = () => listeners.forEach((fn) => fn());

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./piperWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const { id, progress, ok, error, ...rest } = e.data;
      const p = pending.get(id);
      if (!p) return;
      if (progress) { p.onProgress?.(progress); return; }
      pending.delete(id);
      ok ? p.resolve(rest) : p.reject(new Error(error));
    };
    worker.onerror = (e) => {
      console.warn('Voz neuronal: error del worker', e.message);
      for (const p of pending.values()) p.reject(new Error(e.message || 'Error del motor de voz'));
      pending.clear();
      worker = null;
    };
  }
  return worker;
}

function call(type, args = {}, { onProgress, transfer } = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, type, ...args }, transfer || []);
  });
}

export const voiceByKey = (key) => PIPER_VOICES.find((v) => v.key === key);
export const isDownloaded = (v) => !!state.models[v.model];
export const downloadedVoices = () => PIPER_VOICES.filter(isDownloaded);
export const engineReady = () => state.engineReady;

/** Revisa qué voces ya están guardadas en este dispositivo. */
export async function refreshStatus() {
  if (!supported) return state;
  try {
    const r = await call('status', { paths: [...new Set(PIPER_VOICES.map((v) => v.model))] });
    state.engineReady = r.engineReady;
    state.models = r.models;
    changed();
  } catch (err) { console.warn('Voz neuronal: no pude revisar las voces', err); }
  return state;
}

/** Descarga motor + voz. onProgress(fracción 0–1, bytes, total). */
export async function download(voice, onProgress) {
  const sizes = { ortWasm: 11_246_032, phWasm: 635_212, phData: 18_077_249, model: voice.size };
  const need = state.engineReady ? { model: voice.size } : sizes;
  const total = Object.values(need).reduce((a, b) => a + b, 0);
  const got = {};
  await call('download', { path: voice.model }, {
    onProgress: ({ file, loaded }) => {
      if (!(file in need)) return;
      got[file] = loaded;
      const sum = Object.values(got).reduce((a, b) => a + b, 0);
      onProgress?.(Math.min(1, sum / total), sum, total);
    },
  });
  state.engineReady = true;
  state.models[voice.model] = true;
  changed();
}

export async function remove(voice) {
  await call('delete', { path: voice.model });
  state.models[voice.model] = false;
  changed();
}

/** Deja la voz cargada en memoria para que la primera frase salga rápido. */
export const warm = (voice) => call('warm', { path: voice.model }).catch(() => {});

/** Descarta las frases pedidas hasta ahora que aún no se generan (al saltar a otra parte). */
export function cancelPending() {
  if (worker) worker.postMessage({ type: 'cancel', upTo: nextId - 1 });
}

/** Texto → audio WAV (Blob). rate: 0,75–2. */
export async function synthesize(voice, text, rate = 1) {
  const r = await call('speak', { path: voice.model, text, rate, speaker: voice.speaker ?? null });
  return { blob: new Blob([r.wav], { type: 'audio/wav' }), ms: r.ms, phonemeMs: r.phonemeMs, inferMs: r.inferMs };
}
