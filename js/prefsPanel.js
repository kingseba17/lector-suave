// Panel "Aa": tema, letra, tamaño, interlineado, ancho de línea y noche automática.
import { prefs, setPref, onPrefsChange, effectiveTheme, THEMES, FONTS, LIMITS } from './settings.js';
import { tts, setVoice, fillVoiceSelect, onTts, saveCloudConfig, clearCloudConfig, cloudConfig } from './tts.js';
import * as piper from './piper.js';
import { onPiperChange } from './piper.js';
import { requestPersistence } from './db.js';

const panel = () => document.getElementById('prefs');
let built = false;

const fmt = {
  size: (v) => `${v} px`,
  lineHeight: (v) => v.toFixed(2).replace('.', ','),
  measure: (v) => `${v} car.`,
};

function build() {
  const el = panel();
  el.innerHTML = `
    <div class="prefs-head">
      <h3>Ajustes de lectura</h3>
      <button class="btn btn-ghost btn-icon" data-close aria-label="Cerrar">
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>
    <div class="prefs-section">
      <span class="prefs-label">Tema</span>
      <div class="swatches">
        ${THEMES.map((t) => `
          <button class="swatch" data-theme-id="${t.id}" data-theme="${t.id}" title="${t.name}${t.note ? ' · ' + t.note : ''}">
            <span class="swatch-aa">Aa</span>
            <span class="swatch-name">${t.name}</span>
          </button>`).join('')}
      </div>
      <p class="prefs-note" id="theme-note"></p>
    </div>
    <div class="prefs-section">
      <span class="prefs-label">Letra <small>(modo lectura)</small></span>
      <div class="seg seg-wide">
        ${FONTS.map((f) => `<button data-font="${f.id}" style="font-family:${f.css}">${f.name}</button>`).join('')}
      </div>
    </div>
    ${['size', 'lineHeight', 'measure'].map((k) => {
      const [min, max, step] = LIMITS[k];
      const label = { size: 'Tamaño', lineHeight: 'Interlineado', measure: 'Ancho de línea' }[k];
      return `
      <label class="prefs-section prefs-range">
        <span class="prefs-label">${label} <output data-out="${k}"></output></span>
        <input type="range" class="slider" data-pref="${k}" min="${min}" max="${max}" step="${step}">
      </label>`;
    }).join('')}
    <label class="prefs-section">
      <span class="prefs-label">Voz</span>
      <select id="prefs-voice" class="voice-full"></select>
    </label>
    <details class="prefs-section neural" id="neural">
      <summary>Voces neuronales gratis (más humanas, también en iPhone)</summary>
      <p class="prefs-help">Funcionan dentro de este dispositivo: gratis, sin cuenta y sin internet una vez descargadas.
        La primera descarga trae el motor y una voz (unos 93 MB; mejor con wifi). Cada voz extra pesa unos 63 MB.</p>
      <div class="neural-list" id="neural-list"></div>
      <p class="prefs-help" id="neural-status" role="status"></p>
    </details>
    <details class="prefs-section cloud" id="cloud">
      <summary>Voces Natural en cualquier equipo (iPhone incluido)</summary>
      <p class="prefs-help">Son las mismas voces «Natural» de Edge, servidas por Microsoft Azure.
        Necesitas una clave propia (el plan gratis F0 trae unos 500.000 caracteres al mes).</p>
      <ol class="prefs-help">
        <li>Entra a <a href="https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices" target="_blank" rel="noopener">portal.azure.com</a> y crea un recurso <b>Speech</b> (Voz), plan <b>Free F0</b>.</li>
        <li>En el recurso, abre <b>Claves y punto de conexión</b> y copia la <b>Clave 1</b> y la <b>Ubicación/Región</b>.</li>
        <li>Pégalas aquí y pulsa «Guardar y probar».</li>
      </ol>
      <div class="cloud-form">
        <input id="cloud-region" type="text" placeholder="Región, ej. eastus" autocomplete="off" autocapitalize="off" spellcheck="false" list="azure-regions">
        <datalist id="azure-regions">
          ${['eastus', 'eastus2', 'westus2', 'southcentralus', 'brazilsouth', 'westeurope', 'northeurope', 'francecentral', 'uksouth', 'centralus'].map((r) => `<option value="${r}">`).join('')}
        </datalist>
        <input id="cloud-key" type="password" placeholder="Clave" autocomplete="off" spellcheck="false">
        <div class="cloud-actions">
          <button class="btn btn-primary" id="cloud-save">Guardar y probar</button>
          <button class="btn" id="cloud-clear" hidden>Quitar</button>
        </div>
        <p class="prefs-help" id="cloud-status" role="status"></p>
      </div>
      <p class="prefs-help">Privacidad: cada frase que escuches con estas voces se envía a Microsoft para
        convertirla en audio. La clave se guarda solo en este navegador y no va en los respaldos.</p>
    </details>
    <div class="prefs-section">
      <label class="check">
        <input type="checkbox" id="night-auto">
        <span>Cambiar a <b>Noche cálida</b> automáticamente</span>
      </label>
      <div class="night-times">
        desde <input type="time" id="night-from"> hasta <input type="time" id="night-to">
      </div>
    </div>`;

  el.addEventListener('click', (e) => {
    const sw = e.target.closest('[data-theme-id]');
    if (sw) setPref('theme', sw.dataset.themeId);
    const f = e.target.closest('[data-font]');
    if (f) setPref('font', f.dataset.font);
    if (e.target.closest('[data-close]')) closePrefs();
  });
  el.querySelectorAll('[data-pref]').forEach((input) => {
    input.addEventListener('input', () => setPref(input.dataset.pref, Number(input.value)));
  });
  const night = () => setPref('nightAuto', {
    enabled: el.querySelector('#night-auto').checked,
    from: el.querySelector('#night-from').value || '21:00',
    to: el.querySelector('#night-to').value || '07:00',
  });
  el.querySelector('#night-auto').addEventListener('change', night);
  el.querySelector('#night-from').addEventListener('change', night);
  el.querySelector('#night-to').addEventListener('change', night);
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePrefs(); } });
  const voiceSel = el.querySelector('#prefs-voice');
  voiceSel.addEventListener('change', () => setVoice(voiceSel.value));
  onTts('voices', () => fillVoiceSelect(voiceSel));

  // Voces neuronales (Piper)
  el.querySelector('#neural-list').addEventListener('click', onNeuralClick);
  onPiperChange(renderNeural);
  el.querySelector('#neural').addEventListener('toggle', () => { if (el.querySelector('#neural').open) piper.refreshStatus(); });

  // Voces en la nube
  const status = el.querySelector('#cloud-status');
  el.querySelector('#cloud-save').addEventListener('click', async () => {
    const btn = el.querySelector('#cloud-save');
    btn.disabled = true;
    status.textContent = 'Probando…';
    try {
      const n = await saveCloudConfig(el.querySelector('#cloud-region').value, el.querySelector('#cloud-key').value);
      el.querySelector('#cloud-key').value = '';
      status.textContent = `Listo: ${n} voces en español. Ya quedó elegida una de Chile o México.`;
    } catch (err) {
      status.textContent = err.message;
    } finally {
      btn.disabled = false;
      syncCloud();
    }
  });
  el.querySelector('#cloud-clear').addEventListener('click', async () => {
    await clearCloudConfig();
    status.textContent = 'Clave quitada de este navegador.';
    syncCloud();
  });

  // Cerrar al hacer clic fuera
  document.addEventListener('pointerdown', (e) => {
    if (el.hidden) return;
    if (el.contains(e.target) || e.target.closest('[data-open-prefs]')) return;
    closePrefs();
  });
  onPrefsChange(sync);
  built = true;
}

function sync() {
  const el = panel();
  if (!built) return;
  const theme = effectiveTheme();
  el.querySelectorAll('[data-theme-id]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themeId === theme)));
  const t = THEMES.find((x) => x.id === theme);
  let note = t?.id === 'suave' ? 'Más descansado, menos legible.' : '';
  if (theme === 'noche' && prefs.theme !== 'noche') note = 'Activado por la hora (noche automática).';
  el.querySelector('#theme-note').textContent = note;
  el.querySelectorAll('[data-font]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.font === prefs.font)));
  el.querySelectorAll('[data-pref]').forEach((input) => {
    const k = input.dataset.pref;
    if (document.activeElement !== input) input.value = String(prefs[k]);
    el.querySelector(`[data-out="${k}"]`).textContent = fmt[k](prefs[k]);
  });
  el.querySelector('#night-auto').checked = prefs.nightAuto.enabled;
  el.querySelector('#night-from').value = prefs.nightAuto.from;
  el.querySelector('#night-to').value = prefs.nightAuto.to;
  el.querySelector('.night-times').classList.toggle('disabled', !prefs.nightAuto.enabled);
  fillVoiceSelect(el.querySelector('#prefs-voice'));
  syncCloud();
  renderNeural();
}

// ---------- Voces neuronales ----------
let downloading = null; // key de la voz que se está descargando
const mb = (bytes) => `${Math.round(bytes / 1e6)} MB`;

function renderNeural() {
  const box = panel().querySelector('#neural-list');
  if (!box) return;
  if (!piper.supported) {
    box.innerHTML = '<p class="prefs-help">Este navegador no puede usar voces neuronales.</p>';
    return;
  }
  const current = tts.voice?.piper ? tts.voice.pv.key : null;
  box.replaceChildren(...piper.PIPER_VOICES.map((v) => {
    const row = document.createElement('div');
    row.className = 'neural-row';
    row.dataset.key = v.key;
    const ready = piper.isDownloaded(v);
    const extra = piper.engineReady() ? v.size : v.size + piper.ENGINE_SIZE;
    row.innerHTML = `
      <span class="neural-info"><b></b><small></small></span>
      <span class="neural-actions"></span>
      <progress max="1" value="0" hidden></progress>`;
    row.querySelector('b').textContent = v.name;
    row.querySelector('small').textContent = `${v.region} · calidad ${v.quality}${ready ? '' : ` · ${mb(extra)}`}`;
    const actions = row.querySelector('.neural-actions');
    if (downloading === v.key) {
      actions.innerHTML = '<span class="prefs-help">Descargando…</span>';
      row.querySelector('progress').hidden = false;
    } else if (ready) {
      actions.innerHTML = current === v.key
        ? '<span class="neural-using">En uso ✓</span>'
        : '<button class="btn btn-primary" data-act="use">Usar</button>';
      actions.innerHTML += '<button class="btn btn-ghost" data-act="delete" title="Borrar del dispositivo">Borrar</button>';
    } else {
      actions.innerHTML = `<button class="btn" data-act="download"${downloading ? ' disabled' : ''}>Descargar</button>`;
    }
    return row;
  }));
}

async function onNeuralClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const row = btn.closest('.neural-row');
  const v = piper.voiceByKey(row.dataset.key);
  const status = panel().querySelector('#neural-status');
  if (btn.dataset.act === 'use') {
    setVoice(`piper:${v.key}`);
    status.textContent = `Voz elegida: ${v.name}. Toca ▶ para escucharla.`;
    renderNeural();
  } else if (btn.dataset.act === 'delete') {
    await piper.remove(v);
    status.textContent = `${v.name} se borró de este dispositivo.`;
  } else if (btn.dataset.act === 'download') {
    downloading = v.key;
    renderNeural();
    requestPersistence();
    const bar = () => panel().querySelector(`.neural-row[data-key="${v.key}"] progress`);
    try {
      await piper.download(v, (frac, done, total) => {
        const b = bar();
        if (b) b.value = frac;
        status.textContent = `Descargando ${v.name}: ${mb(done)} de ${mb(total)}…`;
      });
      downloading = null;
      setVoice(`piper:${v.key}`);
      status.textContent = `Listo: ${v.name} quedó guardada y elegida. Toca ▶ para escucharla.`;
    } catch (err) {
      downloading = null;
      status.textContent = `No se pudo descargar (${err.message}). Revisa tu conexión e inténtalo de nuevo.`;
    }
    renderNeural();
  }
}

function syncCloud() {
  const el = panel();
  const c = cloudConfig();
  el.querySelector('#cloud-clear').hidden = !c.hasKey;
  if (c.region && !el.querySelector('#cloud-region').value) el.querySelector('#cloud-region').value = c.region;
  el.querySelector('#cloud-key').placeholder = c.hasKey ? 'Clave guardada (escribe otra para cambiarla)' : 'Clave';
  if (c.hasKey && !el.querySelector('#cloud-status').textContent) {
    el.querySelector('#cloud-status').textContent = `Activas: ${c.voices} voces en la nube (${c.region}).`;
  }
}

export function togglePrefs() {
  if (!built) build();
  const el = panel();
  if (el.hidden) { sync(); el.hidden = false; el.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true }); }
  else closePrefs();
}

export function closePrefs() {
  const el = panel();
  if (!el.hidden) el.hidden = true;
}

export const prefsOpen = () => !panel().hidden;
