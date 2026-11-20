// Lector de voz. Dos motores con los mismos controles:
//
// 1) Voces del sistema (Web Speech API / speechSynthesis): Edge trae voces "Natural"; iPhone y Chrome no.
//    - Lee frase por frase (utterances cortos): Chrome no corta textos largos y se puede resaltar la frase.
//    - Frases muy largas se parten en trozos (comas, punto y coma), pero se resalta la frase entera.
//    - Pausa = cancelar y recordar la frase (speechSynthesis.pause() falla en varios navegadores).
//
// 2) Voces Natural en la nube (Microsoft Azure, opcional): las mismas voces neuronales de Edge,
//    disponibles en cualquier navegador, también en iPhone. Necesita tu clave de Azure (plan gratis F0).
//    Cada frase se envía a Azure y vuelve como audio MP3; se piden las siguientes por adelantado.
//    La clave queda solo en este navegador.
import * as db from './db.js';

const MAX_CHUNK = 200;
const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;

export const RATES = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

export const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isEdge = /Edg\//.test(navigator.userAgent);

const listeners = { sentence: new Set(), state: new Set(), voices: new Set() };
export const onTts = (type, fn) => { listeners[type].add(fn); return () => listeners[type].delete(fn); };
const emit = (type, ...args) => listeners[type].forEach((fn) => fn(...args));

export const tts = {
  supported: !!synth || typeof Audio !== 'undefined',
  voices: [],        // nube primero, luego Natural del sistema, luego el resto
  voice: null,
  rate: 1,
  seq: [],           // [{ b, s, text }]
  index: -1,
  playing: false,
  _gen: 0,           // sube con cada cancelación; así se ignoran avisos de audios viejos
  _utter: null,      // referencia viva (Chrome a veces "olvida" el utterance y no avisa el final)
  _fallback: false,  // la nube falló en esta sesión: se usa una voz del sistema
};

// ---------- Voces del sistema ----------
const REGION_ORDER = ['es-CL', 'es-MX', 'es-US', 'es-419', 'es-AR', 'es-CO', 'es-ES'];
// Voces "de juguete" de Apple (Eloquence y novedades): se dejan al final
const NOVELTY = /\b(eddy|flo|grandma|grandpa|abuel[ao]|reed|rocko|sandy|shelley|bells|bubbles|jester|organ|trinoids|whisper|zarvox|bahh|boing|cellos|albert|fred|junior|kathy|ralph|superstar|wobble|good news|bad news)\b/i;

export const isNatural = (v) => !!v && (v.cloud || /natural/i.test(v.name));
const quality = (v) => (/premium/i.test(v.voiceURI + v.name) ? 'Premium' : /(enhanced|mejorada)/i.test(v.voiceURI + v.name) ? 'Mejorada' : '');

function rankVoice(v) {
  if (v.cloud) return REGION_ORDER.indexOf(v.lang) === -1 ? 50 : REGION_ORDER.indexOf(v.lang);
  const natural = /natural/i.test(v.name) ? 0 : 1;
  const q = quality(v) === 'Premium' ? 0 : quality(v) === 'Mejorada' ? 1 : 2;
  const r = REGION_ORDER.indexOf(v.lang.replace('_', '-'));
  const region = r === -1 ? REGION_ORDER.length : r;
  const novelty = NOVELTY.test(v.name) || /eloquence|speech\.synthesis\.voice/i.test(v.voiceURI) ? 1 : 0;
  return 100 + natural * 10000 + novelty * 5000 + q * 1000 + region * 10 + (v.localService ? 0 : 1);
}

export function voiceLabel(v) {
  if (v.cloud) return `${v.label} · ${v.lang}`;
  let name = v.name.replace(/^Microsoft\s+/i, '').replace(/\s+Online/i, '').replace(/\s*-\s*Spanish\s*/i, ' · ').replace(/[()]/g, '');
  name = name.replace(/\s*Natural\s*/i, ' (Natural) ').replace(/\s+/g, ' ').trim();
  const q = quality(v);
  if (q && !name.includes(q)) name += ` (${q})`;
  return `${name} · ${v.lang}`;
}

export const hasNaturalVoices = () => tts.voices.some(isNatural);

let systemVoices = [];
function loadVoices() {
  if (synth) {
    const es = synth.getVoices().filter((v) => /^es([-_]|$)/i.test(v.lang));
    // Safari a veces repite la misma voz: dejar una por voiceURI
    systemVoices = [...new Map(es.map((v) => [v.voiceURI, v])).values()];
  }
  const all = [...cloud.voices, ...systemVoices].sort((a, b) => rankVoice(a) - rankVoice(b) || a.name.localeCompare(b.name));
  const changed = all.map((v) => v.voiceURI).join('|') !== tts.voices.map((v) => v.voiceURI).join('|');
  tts.voices = all;
  if (!tts.voice || !all.includes(tts.voice)) {
    tts.voice = all.find((v) => v.voiceURI === tts._savedVoice) || all[0] || null;
  }
  if (changed) emit('voices', tts.voices);
}

export async function initTts() {
  tts._savedVoice = await db.getSetting('ttsVoice', null);
  tts.rate = await db.getSetting('ttsRate', 1);
  await loadCloudConfig();
  loadVoices();
  synth?.addEventListener?.('voiceschanged', loadVoices);
  // Algunos navegadores cargan las voces tarde y no avisan: reintentar un par de veces
  for (const ms of [300, 1000, 2500]) setTimeout(loadVoices, ms);
}

/** Llena un <select> con las voces en español (Natural primero). */
export function fillVoiceSelect(select) {
  select.replaceChildren();
  if (!tts.voices.length) {
    select.append(new Option('Voz del sistema', ''));
    select.disabled = true;
    return;
  }
  select.disabled = false;
  const groups = [
    ['Natural en la nube (Azure)', tts.voices.filter((v) => v.cloud)],
    ['Natural (necesitan internet)', tts.voices.filter((v) => !v.cloud && isNatural(v))],
    ['Voces del dispositivo', tts.voices.filter((v) => !isNatural(v))],
  ].filter(([, list]) => list.length);
  for (const [label, list] of groups) {
    const parent = groups.length > 1 ? document.createElement('optgroup') : select;
    if (parent !== select) { parent.label = label; select.append(parent); }
    for (const v of list) parent.append(new Option(voiceLabel(v), v.voiceURI, false, v === tts.voice));
  }
  if (tts.voice) select.value = tts.voice.voiceURI;
}

export function setVoice(uri) {
  const v = tts.voices.find((x) => x.voiceURI === uri);
  if (!v) return;
  tts.voice = v;
  tts._savedVoice = uri;
  tts._fallback = false;
  db.setSetting('ttsVoice', uri);
  if (tts.playing) restartCurrent();
}

export function setRate(rate) {
  tts.rate = Math.min(2, Math.max(0.75, Number(rate) || 1));
  db.setSetting('ttsRate', tts.rate);
  clearCloudCache();
  if (tts.playing) restartCurrent();
}

// ---------- Voces en la nube (Azure) ----------
const cloud = { region: '', key: '', voices: [] };
const audio = typeof Audio !== 'undefined' ? new Audio() : null;
if (audio) { audio.preload = 'auto'; audio.setAttribute('playsinline', ''); }
const cloudCache = new Map(); // "índice|voz|velocidad" → Promise<objectURL>
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';

export const cloudConfig = () => ({ region: cloud.region, hasKey: !!cloud.key, voices: cloud.voices.length });

async function loadCloudConfig() {
  const c = await db.getSetting('azureTts', null);
  if (!c?.key || !c?.region) return;
  cloud.region = c.region;
  cloud.key = c.key;
  cloud.voices = (c.voices || []).map(cloudVoice);
}

function cloudVoice(v) {
  return {
    cloud: true,
    name: v.ShortName,
    voiceURI: `azure:${v.ShortName}`,
    lang: v.Locale,
    label: `${v.LocalName || v.DisplayName} (Natural, nube)`,
    localService: false,
  };
}

/** Guarda región y clave, y descarga la lista de voces en español para comprobar que funcionan. */
export async function saveCloudConfig(region, key) {
  region = region.trim().toLowerCase().replace(/\s+/g, '');
  key = key.trim();
  if (!/^[a-z0-9]+$/.test(region)) throw new Error('La región debe ser algo como «eastus» o «brazilsouth».');
  if (key.length < 20) throw new Error('La clave parece incompleta.');
  let res;
  try {
    res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/voices/list`, {
      headers: { 'Ocp-Apim-Subscription-Key': key },
    });
  } catch {
    throw new Error('No pude conectarme con Azure. Revisa la región y tu internet.');
  }
  if (res.status === 401 || res.status === 403) throw new Error('Azure rechazó la clave (¿es de esta región?).');
  if (!res.ok) throw new Error(`Azure respondió con un error (${res.status}).`);
  const list = (await res.json())
    .filter((v) => /^es-/.test(v.Locale) && /Neural/.test(v.VoiceType || v.ShortName))
    .map((v) => ({ ShortName: v.ShortName, Locale: v.Locale, LocalName: v.LocalName, DisplayName: v.DisplayName }));
  if (!list.length) throw new Error('Esta región no tiene voces en español.');
  await db.setSetting('azureTts', { region, key, voices: list });
  cloud.region = region;
  cloud.key = key;
  cloud.voices = list.map(cloudVoice);
  tts._fallback = false;
  loadVoices();
  // Elegir automáticamente la primera voz de la nube (Chile o México primero)
  const best = tts.voices.find((v) => v.cloud);
  if (best) setVoice(best.voiceURI);
  return cloud.voices.length;
}

export async function clearCloudConfig() {
  await db.setSetting('azureTts', null);
  cloud.region = cloud.key = '';
  cloud.voices = [];
  clearCloudCache();
  if (tts.voice?.cloud) tts.voice = null;
  loadVoices();
}

function clearCloudCache() {
  for (const p of cloudCache.values()) p.then((u) => u && URL.revokeObjectURL(u)).catch(() => {});
  cloudCache.clear();
}

const escapeXml = (s) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

function cloudAudio(index) {
  const item = tts.seq[index];
  const v = tts.voice;
  if (!item || !v?.cloud) return Promise.resolve(null);
  const cacheKey = `${index}|${v.name}|${tts.rate}`;
  if (cloudCache.has(cacheKey)) return cloudCache.get(cacheKey);
  const pctRate = Math.round((tts.rate - 1) * 100);
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${v.lang}">` +
    `<voice name="${v.name}"><prosody rate="${pctRate >= 0 ? '+' : ''}${pctRate}%">${escapeXml(prepare(item.text))}</prosody></voice></speak>`;
  const p = fetch(`https://${cloud.region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': cloud.key,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
    },
    body: ssml,
  }).then(async (res) => {
    if (!res.ok) { const err = new Error(`azure ${res.status}`); err.status = res.status; throw err; }
    return URL.createObjectURL(await res.blob());
  });
  p.catch(() => cloudCache.delete(cacheKey));
  cloudCache.set(cacheKey, p);
  // No guardar demasiados audios en memoria
  if (cloudCache.size > 12) {
    const [oldKey, oldP] = cloudCache.entries().next().value;
    cloudCache.delete(oldKey);
    oldP.then((u) => u && URL.revokeObjectURL(u)).catch(() => {});
  }
  return p;
}

/** En iPhone el audio solo puede empezar dentro de un toque: se "desbloquea" con un silencio. */
export function unlockAudio() {
  if (!audio || !tts.voice?.cloud || audio.dataset.unlocked) return;
  audio.src = SILENCE;
  audio.play().then(() => { audio.dataset.unlocked = '1'; }).catch(() => {});
}

async function speakCloud(gen) {
  const index = tts.index;
  let url;
  try {
    url = await cloudAudio(index);
  } catch (err) {
    if (gen !== tts._gen) return;
    return cloudFailed(err);
  }
  if (gen !== tts._gen || !url) return;
  audio.onended = () => { if (gen === tts._gen) advance(gen); };
  audio.onerror = () => { if (gen === tts._gen) advance(gen); };
  audio.src = url;
  audio.dataset.index = String(index);
  audio.play().catch((err) => {
    if (gen !== tts._gen || err.name === 'AbortError') return;
    setPlaying(false);
    emit('state', false, 'Toca ▶ otra vez para empezar a escuchar');
  });
  for (let k = 1; k <= 3; k++) cloudAudio(index + k).catch(() => {}); // pedir las siguientes por adelantado
}

function cloudFailed(err) {
  const msg = err.status === 401 || err.status === 403 ? 'La clave de Azure no funciona'
    : err.status === 429 ? 'Azure pidió esperar (límite del plan gratis)'
    : 'Sin conexión para la voz en la nube';
  const local = systemVoices.slice().sort((a, b) => rankVoice(a) - rankVoice(b))[0];
  if (local) {
    tts._fallback = true;
    emit('state', tts.playing, `${msg}: uso ${voiceLabel(local)}`);
    speakCurrent();
  } else {
    setPlaying(false);
    emit('state', false, msg);
  }
}

/** Botones de la pantalla bloqueada / audífonos (sirve sobre todo con la voz en la nube). */
export function setMediaSession({ title, onPlay, onPause, onNext, onPrev }) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title, artist: 'Lector Suave' });
    navigator.mediaSession.setActionHandler('play', onPlay);
    navigator.mediaSession.setActionHandler('pause', onPause);
    navigator.mediaSession.setActionHandler('nexttrack', onNext);
    navigator.mediaSession.setActionHandler('previoustrack', onPrev);
  } catch { /* navegador sin soporte completo */ }
}

// ---------- Texto a trozos ----------
function prepare(text) {
  return text
    .replace(/\s+/g, ' ')
    .replace(/[_*#~^|<>]+/g, ' ')           // símbolos que algunas voces leen en voz alta
    .replace(/\[(\d+)\]/g, '')               // llamadas a notas: [12]
    .trim();
}

function chunks(text) {
  const t = prepare(text);
  if (t.length <= MAX_CHUNK) return [t];
  const out = [];
  let rest = t;
  while (rest.length > MAX_CHUNK) {
    const slice = rest.slice(0, MAX_CHUNK);
    let cut = Math.max(slice.lastIndexOf('; '), slice.lastIndexOf(': '), slice.lastIndexOf(', '), slice.lastIndexOf(' — '));
    if (cut < MAX_CHUNK * 0.4) cut = slice.lastIndexOf(' ');
    if (cut <= 0) cut = MAX_CHUNK;
    out.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

// ---------- Reproducción ----------
const usingCloud = () => !!tts.voice?.cloud && !tts._fallback && !!cloud.key;

/** Carga la lista de frases (una sola vez por libro). */
export function setSequence(seq) {
  stop();
  clearCloudCache();
  tts.seq = seq;
  tts.index = -1;
}

export function playFrom(index) {
  if (!tts.seq.length) return;
  tts.index = Math.max(0, Math.min(index, tts.seq.length - 1));
  setPlaying(true);
  speakCurrent();
}

export function pause() {
  if (!tts.playing) return;
  if (usingCloud() && audio && !audio.paused) {
    audio.pause(); // con audio real sí se puede pausar y seguir en el mismo punto
  } else {
    tts._gen++;
    synth?.cancel();
  }
  setPlaying(false);
}

export function resume() {
  if (tts.index < 0) return playFrom(0);
  if (usingCloud() && audio?.src && audio.paused && !audio.ended && audio.dataset.index === String(tts.index) && audio.currentTime > 0) {
    setPlaying(true);
    audio.play().catch(() => speakCurrent());
    return;
  }
  setPlaying(true);
  speakCurrent();
}

export function stop() {
  tts._gen++;
  synth?.cancel();
  audio?.pause();
  setPlaying(false);
}

export function next() { jump(+1); }
export function prev() { jump(-1); }

function jump(delta) {
  if (!tts.seq.length) return;
  const i = Math.max(0, Math.min(tts.seq.length - 1, (tts.index < 0 ? 0 : tts.index) + delta));
  tts.index = i;
  if (tts.playing) speakCurrent();
  else {
    audio?.removeAttribute('data-index');
    emit('sentence', { index: i, ...tts.seq[i], playing: false });
  }
}

function restartCurrent() { if (tts.index >= 0) speakCurrent(); }

function setPlaying(p) {
  if (tts.playing === p) return;
  tts.playing = p;
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = p ? 'playing' : 'paused';
  emit('state', p);
}

function speakCurrent() {
  const gen = ++tts._gen;
  synth?.cancel();
  audio?.pause();
  const item = tts.seq[tts.index];
  if (!item) { setPlaying(false); return; }
  emit('sentence', { index: tts.index, ...item, playing: true });
  if (usingCloud()) { speakCloud(gen); return; }
  if (!synth) { setPlaying(false); emit('state', false, 'Este navegador no tiene voces'); return; }
  const parts = chunks(item.text);
  // Pequeña espera tras cancel(): Chrome a veces descarta el primer speak() inmediato
  setTimeout(() => speakPart(parts, 0, gen), 40);
}

function systemVoiceNow() {
  if (tts.voice && !tts.voice.cloud) return tts.voice;
  return systemVoices.slice().sort((a, b) => rankVoice(a) - rankVoice(b))[0] || null;
}

function speakPart(parts, k, gen) {
  if (gen !== tts._gen) return;
  const u = new SpeechSynthesisUtterance(parts[k]);
  const v = systemVoiceNow();
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'es-ES';
  u.rate = tts.rate;
  u.onend = () => {
    if (gen !== tts._gen) return;
    if (k + 1 < parts.length) speakPart(parts, k + 1, gen);
    else advance(gen);
  };
  u.onerror = (e) => {
    if (gen !== tts._gen || e.error === 'interrupted' || e.error === 'canceled') return;
    console.warn('Error de voz:', e.error);
    if (e.error === 'network' || e.error === 'synthesis-failed' || e.error === 'voice-unavailable') {
      // Las voces "Natural" de Edge necesitan internet: cambiar a una voz local y seguir
      const local = systemVoices.find((x) => x.localService);
      if (local && tts.voice !== local) {
        tts.voice = local;
        emit('voices', tts.voices);
        emit('state', tts.playing, `Sin conexión para la voz Natural: uso ${voiceLabel(local)}`);
        speakPart(parts, k, gen);
        return;
      }
    }
    advance(gen);
  };
  tts._utter = u;
  synth.speak(u);
}

function advance(gen) {
  if (gen !== tts._gen) return;
  if (tts.index + 1 >= tts.seq.length) { setPlaying(false); return; }
  tts.index++;
  speakCurrent();
}
