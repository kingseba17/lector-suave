// Voz neuronal Piper, funcionando DENTRO del dispositivo (en un "worker", para no trabar la lectura).
//
// Piezas (se descargan una sola vez y quedan guardadas en la caché "lector-suave-voces"):
//   - motor ONNX Runtime (.wasm, ~11 MB)             → ejecuta la red neuronal de la voz
//   - piper-phonemize / espeak-ng (.wasm + .data, ~19 MB) → convierte texto en sonidos del español
//   - la voz elegida (.onnx ~63 MB + .json)           → el modelo entrenado
// Basado en @mintplex-labs/piper-tts-web y @diffusionstudio/vits-web (licencia MIT).
import * as ort from '../vendor/onnxruntime/ort.wasm.min.mjs';
import { createPiperPhonemize } from '../vendor/piper/piper_phonemize.mjs';

const CACHE = 'lector-suave-voces';
export const ENGINE_FILES = {
  ortWasm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort-wasm-simd-threaded.wasm',
  phWasm: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.wasm',
  phData: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.data',
};
const HF = 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main/';

let engine = null;       // Promise<{ phModule: WebAssembly.Module, phData: ArrayBuffer }>
let model = null;        // { path, session, config }
let queue = Promise.resolve();
const timing = { phonemeMs: 0, inferMs: 0 };

// ---------- Descargas con caché y progreso ----------
async function cachedBuffer(url, onProgress) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(url);
  if (hit) return hit.arrayBuffer();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`No se pudo descargar (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const parts = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    onProgress?.(loaded, total);
  }
  const buf = new Uint8Array(loaded);
  let off = 0;
  for (const p of parts) { buf.set(p, off); off += p.length; }
  await cache.put(url, new Response(buf, { headers: { 'Content-Type': 'application/octet-stream' } }));
  return buf.buffer;
}

const isCached = async (url) => !!(await (await caches.open(CACHE)).match(url));

// ---------- Motor ----------
function loadEngine(report) {
  if (!engine) {
    engine = (async () => {
      trace("motor: leyendo archivos");
      const [ortWasm, phWasm, phData] = await Promise.all([
        cachedBuffer(ENGINE_FILES.ortWasm, (l, t) => report?.('ortWasm', l, t)),
        cachedBuffer(ENGINE_FILES.phWasm, (l, t) => report?.('phWasm', l, t)),
        cachedBuffer(ENGINE_FILES.phData, (l, t) => report?.('phData', l, t)),
      ]);
      ort.env.wasm.wasmBinary = ortWasm;   // sin volver a descargarlo
      // Un núcleo basta (genera ~4 veces más rápido de lo que se habla). Si algún día la página
      // estuviera "aislada" (cabeceras COOP/COEP), usaría hasta 4.
      const forced = Number(new URL(import.meta.url).searchParams.get('threads')) || 0; // para pruebas
      ort.env.wasm.numThreads = forced || (self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1);
      ort.env.wasm.proxy = false;
      trace(`motor: archivos listos, hilos=${ort.env.wasm.numThreads}`);
      return { phModule: await WebAssembly.compile(phWasm), phData };
    })();
    engine.catch(() => { engine = null; });
  }
  return engine;
}

async function loadModel(path, report) {
  if (model?.path === path) return model;
  const [onnx, json] = await Promise.all([
    cachedBuffer(`${HF}${path}.onnx`, (l, t) => report?.('model', l, t)),
    cachedBuffer(`${HF}${path}.onnx.json`),
  ]);
  const config = JSON.parse(new TextDecoder().decode(json));
  model = null;
  trace("modelo: creando sesión");
  const session = await ort.InferenceSession.create(onnx, { executionProviders: ["wasm"] });
  trace("modelo: sesión lista");
  model = { path, session, config };
  return model;
}

// ---------- Texto → sonidos (espeak-ng) ----------
// El módulo de espeak se crea una vez y se reutiliza (crearlo cuesta 100–400 ms).
// Si alguna vez deja de responder, se crea uno nuevo.
let ph = null; // { mod, onLine }

async function phonemizer() {
  if (ph) return ph;
  const { phModule, phData } = await loadEngine();
  const state = { onLine: null };
  const mod = await createPiperPhonemize({
    print: (line) => state.onLine?.(line),
    printErr: () => {},
    locateFile: (u) => u,
    getPreloadedPackage: () => phData,
    instantiateWasm: (imports, receive) => {
      WebAssembly.instantiate(phModule, imports).then((inst) => receive(inst, phModule));
      return {};
    },
  });
  ph = { mod, state };
  return ph;
}

async function phonemize(text, espeakVoice, retry = true) {
  const { mod, state } = await phonemizer();
  try {
    return await new Promise((resolve, reject) => {
      state.onLine = (line) => { state.onLine = null; try { resolve(JSON.parse(line).phoneme_ids); } catch (e) { reject(e); } };
      mod.callMain(['-l', espeakVoice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
      setTimeout(() => { if (state.onLine) { state.onLine = null; reject(new Error('Sin fonemas')); } }, 3000);
    });
  } catch (err) {
    ph = null; // módulo en mal estado: el próximo intento crea uno nuevo
    if (retry) return phonemize(text, espeakVoice, false);
    throw err;
  }
}

// ---------- Sonidos → audio ----------
async function speak({ path, text, rate = 1, speaker = null }) {
  await loadEngine();
  const m = await loadModel(path);
  const t0 = performance.now();
  const ids = await phonemize(text, m.config.espeak.voice);
  timing.phonemeMs = Math.round(performance.now() - t0);
  const inf = m.config.inference;
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)])),
    // length_scale menor = habla más rápido: así la velocidad no cambia el tono
    scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale, inf.length_scale / rate, inf.noise_w])),
  };
  if (Object.keys(m.config.speaker_id_map || {}).length) {
    feeds.sid = new ort.Tensor('int64', BigInt64Array.from([BigInt(speaker ?? 0)]));
  }
  const t1 = performance.now();
  const { output } = await m.session.run(feeds);
  timing.inferMs = Math.round(performance.now() - t1);
  return pcmToWav(output.data, m.config.audio.sample_rate);
}

function pcmToWav(pcm, sampleRate) {
  // Normaliza el volumen y convierte a WAV de 16 bits
  let peak = 0.01;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  const gain = Math.min(3, 0.95 / peak);
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i] * gain));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

// ---------- Mensajes ----------
// Todo pasa en fila (el motor procesa una cosa a la vez).
// "cancel" se atiende al tiro: descarta las frases pedidas antes (la persona saltó a otra parte).
let dropUpTo = 0;
self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === 'cancel') { dropUpTo = Math.max(dropUpTo, msg.upTo); return; }
  queue = queue.then(() => handle(msg)).catch(() => {});
};

async function handle({ id, type, ...args }) {
  const reply = (data, transfer = []) => self.postMessage({ id, ...data }, transfer);
  try {
    if (type === 'status') {
      const engineReady = (await Promise.all(Object.values(ENGINE_FILES).map(isCached))).every(Boolean);
      const models = {};
      for (const p of args.paths) models[p] = (await isCached(`${HF}${p}.onnx`)) && (await isCached(`${HF}${p}.onnx.json`));
      reply({ ok: true, engineReady, models });
    } else if (type === 'download') {
      const report = (file, loaded, total) => self.postMessage({ id, progress: { file, loaded, total } });
      await loadEngine(report);
      await loadModel(args.path, report);
      reply({ ok: true });
    } else if (type === 'warm') {
      await loadEngine();
      await loadModel(args.path);
      reply({ ok: true });
    } else if (type === 'speak') {
      if (id <= dropUpTo) { reply({ ok: false, error: 'cancelado' }); return; }
      const t0 = performance.now();
      const wav = await speak(args);
      reply({ ok: true, wav, ms: Math.round(performance.now() - t0), ...timing }, [wav]);
    } else if (type === 'delete') {
      const cache = await caches.open(CACHE);
      await cache.delete(`${HF}${args.path}.onnx`);
      await cache.delete(`${HF}${args.path}.onnx.json`);
      if (model?.path === args.path) model = null;
      reply({ ok: true });
    }
  } catch (err) {
    reply({ ok: false, error: String(err?.message || err) });
  }
}

// Mensajes de seguimiento (solo si la URL del worker trae ?debug=1)
function trace(text) {
  if (new URL(import.meta.url).searchParams.get('debug')) self.postMessage({ trace: text, t: Math.round(performance.now()) });
}
