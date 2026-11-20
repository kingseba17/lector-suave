// Modo página: muestra el PDF original como una tira vertical de páginas.
// Sobre cada página va una capa de texto invisible (de PDF.js) para poder seleccionar y subrayar.
import { pdfjsLib } from './pdf.js';

// Solo dibuja las páginas cercanas a la vista y libera las lejanas (importante en iPhone).

const MAX_RENDERED = 10;         // páginas dibujadas a la vez como máximo
const MAX_CANVAS_PIXELS = 16e6;  // límite de Safari por lienzo
const PAGE_MAX_CSS_WIDTH = 920;  // ancho máximo cómodo al "ajustar al ancho"
const TOP_INSET = 72;            // alto de la barra superior (= relleno superior de .pages)

export class PageView {
  /**
   * @param {object} o
   * @param {HTMLElement} o.scroller  contenedor con scroll
   * @param {HTMLElement} o.container donde van las páginas
   * @param {object} o.doc            documento PDF.js
   * @param {Array<[number,number]>} o.sizes tamaño de cada página a escala 1
   * @param {(pos:{page:number,frac:number,displayPage:number})=>void} o.onChange
   */
  constructor({ scroller, container, doc, sizes, onChange, onPageReady }) {
    Object.assign(this, { scroller, container, doc, sizes, onChange, onPageReady });
    this.zoom = 1;
    this.scale = 1;
    this.pages = [];       // [{ el, canvas, task, renderedScale }]
    this.tops = [];
    this.heights = [];
    this.visible = new Set();
    this.queue = Promise.resolve();
    this.rendering = 0;
    this.lastKey = '';

    this.build();
    this.observer = new IntersectionObserver((entries) => this.onIntersect(entries), {
      root: scroller, rootMargin: '120% 0px',
    });
    this.pages.forEach((p) => this.observer.observe(p.el));

    this.onScroll = () => {
      if (this.scrollRaf) return;
      this.scrollRaf = requestAnimationFrame(() => { this.scrollRaf = 0; this.emit(); });
    };
    scroller.addEventListener('scroll', this.onScroll, { passive: true });

    this.resizeObs = new ResizeObserver(() => {
      const w = scroller.clientWidth;
      if (w && w !== this.lastWidth) { this.lastWidth = w; this.relayout(); }
    });
    this.lastWidth = scroller.clientWidth;
    this.resizeObs.observe(scroller);
  }

  build() {
    this.container.replaceChildren();
    for (let i = 0; i < this.sizes.length; i++) {
      const el = document.createElement('div');
      el.className = 'page';
      el.dataset.page = String(i + 1);
      // sheet: el lienzo del PDF (aquí se invierte en Noche) · tint/tint2: capas que tiñen según el tema
      // hl-layer: subrayados dibujados encima · textLayer (se agrega al dibujar): texto seleccionable
      el.innerHTML = '<div class="sheet"></div><div class="tint"></div><div class="tint2"></div><div class="hl-layer"></div>';
      this.container.append(el);
      this.pages.push({ el, sheet: el.firstChild, hlLayer: el.querySelector('.hl-layer'), canvas: null, textDiv: null, task: null, renderedScale: 0 });
    }
    this.applyScale();
  }

  fitScale() {
    const cs = getComputedStyle(this.container);
    const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const avail = Math.max(200, this.scroller.clientWidth - pad);
    const maxW = Math.max(...this.sizes.map((s) => s[0]));
    return Math.min(avail, PAGE_MAX_CSS_WIDTH) / maxW;
  }

  applyScale() {
    this.scale = this.fitScale() * this.zoom;
    this.sizes.forEach(([w, h], i) => {
      const st = this.pages[i].el.style;
      st.width = `${Math.floor(w * this.scale)}px`;
      st.height = `${Math.floor(h * this.scale)}px`;
      st.setProperty('--scale-factor', String(this.scale));
    });
    this.measure();
  }

  measure() {
    this.tops = this.pages.map((p) => p.el.offsetTop);
    this.heights = this.pages.map((p) => p.el.offsetHeight);
  }

  /** Recalcula tamaños (cambio de zoom o de ventana) sin perder la posición. */
  relayout() {
    const pos = this.getPosition();
    this.applyScale();
    this.goTo(pos);
    for (const i of this.visible) this.enqueue(i);
    // Libera las páginas dibujadas que no están cerca: se redibujan al volver
    this.pages.forEach((p, i) => { if (!this.visible.has(i)) this.release(i); });
  }

  setZoom(z) {
    this.zoom = Math.min(4, Math.max(0.5, Math.round(z * 100) / 100));
    this.relayout();
    return this.zoom;
  }

  // ---------- Posición ----------
  indexAt(y) {
    let lo = 0, hi = this.tops.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.tops[mid] <= y) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  /** Página y fracción (0–1) que está en el borde superior de la vista. */
  getPosition() {
    const y = this.scroller.scrollTop + TOP_INSET; // justo bajo la barra superior
    const i = this.indexAt(y);
    const frac = Math.min(1, Math.max(0, (y - this.tops[i]) / (this.heights[i] || 1)));
    const displayPage = this.indexAt(y + this.scroller.clientHeight * 0.4) + 1;
    return { page: i + 1, frac: Math.round(frac * 10000) / 10000, displayPage };
  }

  goTo({ page = 1, frac = 0 } = {}) {
    const i = Math.min(this.pages.length, Math.max(1, page)) - 1;
    this.scroller.scrollTop = Math.max(0, Math.round(this.tops[i] + frac * this.heights[i] - TOP_INSET));
    this.emit(true);
  }

  /** Lleva una página al inicio de la vista, dejando ver su borde superior. */
  goToPage(page) {
    const i = Math.min(this.pages.length, Math.max(1, page)) - 1;
    this.scroller.scrollTop = Math.max(0, this.tops[i] - 64);
    this.emit(true);
  }

  emit(force = false) {
    const pos = this.getPosition();
    const key = `${pos.page}:${pos.frac}:${pos.displayPage}`;
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    this.onChange?.(pos);
  }

  // ---------- Dibujo ----------
  onIntersect(entries) {
    for (const e of entries) {
      const i = Number(e.target.dataset.page) - 1;
      if (e.isIntersecting) { this.visible.add(i); this.enqueue(i); }
      else this.visible.delete(i);
    }
  }

  enqueue(i) {
    const p = this.pages[i];
    if (p.renderedScale === this.scale || p.pending) return;
    p.pending = true;
    this.queue = this.queue.then(() => this.render(i)).catch(() => {}).finally(() => { p.pending = false; });
  }

  async render(i) {
    if (this.destroyed || !this.visible.has(i)) return;
    const p = this.pages[i];
    if (p.renderedScale === this.scale) return;
    const scale = this.scale;
    const page = await this.doc.getPage(i + 1);
    const vp = page.getViewport({ scale });

    let out = Math.min(window.devicePixelRatio || 1, 2);
    if (vp.width * vp.height * out * out > MAX_CANVAS_PIXELS) out = Math.sqrt(MAX_CANVAS_PIXELS / (vp.width * vp.height));

    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width * out);
    canvas.height = Math.floor(vp.height * out);
    const ctx = canvas.getContext('2d', { alpha: false });
    p.task = page.render({
      canvasContext: ctx,
      viewport: vp,
      transform: out !== 1 ? [out, 0, 0, out, 0, 0] : null,
    });
    try {
      await p.task.promise;
    } catch (err) {
      canvas.width = canvas.height = 0;
      if (err?.name !== 'RenderingCancelledException') console.warn('Error al dibujar página', i + 1, err);
      return;
    } finally { p.task = null; }

    if (this.destroyed || scale !== this.scale) { canvas.width = canvas.height = 0; return; }
    if (p.canvas) { p.canvas.width = p.canvas.height = 0; p.canvas.remove(); }
    p.canvas = canvas;
    p.renderedScale = scale;
    p.sheet.append(canvas);
    p.el.classList.add('rendered');
    p.lastUsed = performance.now();
    this.trim(i);

    // Capa de texto (para seleccionar y subrayar)
    try {
      const div = document.createElement('div');
      div.className = 'textLayer';
      const tl = new pdfjsLib.TextLayer({ textContentSource: await page.getTextContent(), container: div, viewport: vp });
      await tl.render();
      if (this.destroyed || scale !== this.scale || !p.canvas) return;
      p.textDiv?.remove();
      p.textDiv = div;
      p.el.append(div);
      this.onPageReady?.(i + 1, p);
    } catch (err) {
      console.warn('Sin capa de texto en la página', i + 1, err);
    }
  }

  /** Vuelve a pintar los subrayados de las páginas ya dibujadas. */
  refreshHighlights() {
    this.pages.forEach((p, i) => { if (p.textDiv) this.onPageReady?.(i + 1, p); });
  }

  pageOf(node) {
    const el = node?.nodeType === 1 ? node.closest('.page') : node?.parentElement?.closest('.page');
    return el ? Number(el.dataset.page) : null;
  }

  release(i) {
    const p = this.pages[i];
    p.task?.cancel();
    if (p.canvas) { p.canvas.width = p.canvas.height = 0; p.canvas.remove(); p.canvas = null; }
    p.textDiv?.remove();
    p.textDiv = null;
    p.hlLayer.replaceChildren();
    p.renderedScale = 0;
    p.el.classList.remove('rendered');
  }

  /** Si hay demasiadas páginas dibujadas, libera las más lejanas a la actual. */
  trim(current) {
    const drawn = this.pages.map((p, i) => (p.canvas ? i : -1)).filter((i) => i >= 0);
    if (drawn.length <= MAX_RENDERED) return;
    drawn.sort((a, b) => Math.abs(b - current) - Math.abs(a - current));
    for (const i of drawn.slice(0, drawn.length - MAX_RENDERED)) if (!this.visible.has(i)) this.release(i);
  }

  destroy() {
    this.destroyed = true;
    this.observer.disconnect();
    this.resizeObs.disconnect();
    this.scroller.removeEventListener('scroll', this.onScroll);
    cancelAnimationFrame(this.scrollRaf);
    this.pages.forEach((_, i) => this.release(i));
    this.container.replaceChildren();
  }
}
