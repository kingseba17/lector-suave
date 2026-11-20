// Modo lectura: el texto del PDF como texto fluido, con el tema y la tipografía elegidos.
// Cada párrafo es <p data-b="i"> y cada frase <span class="s" data-s="j"> (la voz y los subrayados los usan).

const TOP_INSET = 72; // alto aproximado de la barra superior: el ancla queda justo debajo

export class FlowView {
  /**
   * @param {object} o
   * @param {HTMLElement} o.scroller
   * @param {HTMLElement} o.container
   * @param {object} o.data      resultado de extractBook
   * @param {(b:number, off:number)=>number} o.pageAt  página del PDF para un bloque y desplazamiento
   * @param {(pos)=>void} o.onChange
   */
  constructor({ scroller, container, data, pageAt, onChange }) {
    Object.assign(this, { scroller, container, data, pageAt, onChange });
    this.lastKey = '';
    this.render();

    this.onScroll = () => {
      if (this.raf) return;
      this.raf = requestAnimationFrame(() => { this.raf = 0; this.emit(); });
    };
    scroller.addEventListener('scroll', this.onScroll, { passive: true });

    // Si cambia el ancho o la letra, el texto se reacomoda: se vuelve a medir sin perder el lugar
    this.resizeObs = new ResizeObserver(() => this.relayout());
    this.resizeObs.observe(this.article);
    // Cuando termina de cargar la fuente Literata/Atkinson, el texto cambia de alto
    document.fonts?.addEventListener?.('loadingdone', this.onFonts = () => this.relayout());
  }

  render() {
    const art = document.createElement('article');
    art.className = 'flow';
    const frag = document.createDocumentFragment();
    this.els = [];
    this.data.blocks.forEach((b, i) => {
      let el;
      if (b.type === 'empty') {
        el = document.createElement('p');
        el.className = 'flow-empty';
        el.textContent = `Página ${b.page}: solo imagen, sin texto`;
      } else {
        el = document.createElement(b.type === 'h' ? 'h2' : 'p');
        let last = 0;
        b.sents.forEach(([s, e], j) => {
          if (s > last) el.append(b.text.slice(last, s));
          const span = document.createElement('span');
          span.className = 's';
          span.dataset.s = String(j);
          span.textContent = b.text.slice(s, e);
          el.append(span);
          last = e;
        });
        if (last < b.text.length) el.append(b.text.slice(last));
      }
      el.dataset.b = String(i);
      this.els.push(el);
      frag.append(el);
    });
    art.append(frag);
    this.container.replaceChildren(art);
    this.article = art;
    this.measure();
  }

  measure() {
    this.tops = this.els.map((el) => el.offsetTop);
    this.heights = this.els.map((el) => el.offsetHeight);
  }

  relayout() {
    if (!this.pos) { this.measure(); return; }
    const pos = this.pos;
    this.measure();
    this.goTo(pos, true);
  }

  indexAt(y) {
    let lo = 0, hi = this.tops.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.tops[mid] <= y) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  /** Bloque y fracción (0–1) que quedan justo bajo la barra superior. */
  getPosition() {
    if (!this.els.length) return { block: 0, bfrac: 0, page: 1, displayPage: 1 };
    const y = this.scroller.scrollTop + TOP_INSET;
    const i = this.indexAt(y);
    const bfrac = Math.min(1, Math.max(0, (y - this.tops[i]) / (this.heights[i] || 1)));
    const b = this.data.blocks[i];
    const page = this.pageAt(i, bfrac * (b.text.length || 0));
    return { block: i, bfrac: Math.round(bfrac * 10000) / 10000, page, displayPage: page };
  }

  goTo({ block = 0, bfrac = 0 } = {}, silent = false) {
    const i = Math.max(0, Math.min(block, this.els.length - 1));
    this.scroller.scrollTop = Math.max(0, Math.round(this.tops[i] + bfrac * this.heights[i] - TOP_INSET));
    this.pos = { block: i, bfrac };
    if (!silent) this.emit(true);
  }

  emit(force = false) {
    const pos = this.getPosition();
    const key = `${pos.block}:${pos.bfrac}`;
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    this.pos = pos;
    this.onChange?.(pos);
  }

  // ---------- Voz: frase resaltada ----------
  sentenceEl(b, s) {
    return this.els[b]?.querySelector(`.s[data-s="${s}"]`) || null;
  }

  /** Resalta la frase (b, s). mode: 'speaking' (sonando) o 'resume' (ahí quedó el audio). */
  mark(b, s, mode = 'speaking') {
    this.container.querySelectorAll('.s.speaking, .s.resume').forEach((el) => el.classList.remove('speaking', 'resume'));
    const el = this.sentenceEl(b, s);
    if (el) el.classList.add(mode);
    return el;
  }

  clearMark() { this.mark(-1, -1); }

  /** Lleva la frase a la vista si se está saliendo (salvo que la persona esté moviendo el texto). */
  follow(el, { force = false } = {}) {
    if (!el) return;
    if (!force && performance.now() - (this.userScrollAt || 0) < 4000) return;
    const r = el.getBoundingClientRect();
    const sr = this.scroller.getBoundingClientRect();
    const top = r.top - sr.top, bottom = r.bottom - sr.top, h = this.scroller.clientHeight;
    if (force || top < TOP_INSET + 8 || bottom > h * 0.72) {
      const target = this.scroller.scrollTop + top - h * 0.3;
      this.scroller.scrollTo({ top: Math.max(0, target), behavior: force ? 'auto' : 'smooth' });
    }
  }

  /** ¿La frase está en pantalla o cerca (± una pantalla)? */
  isNearView(b, s) {
    const el = this.sentenceEl(b, s);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const sr = this.scroller.getBoundingClientRect();
    const h = this.scroller.clientHeight;
    return r.bottom > sr.top - h && r.top < sr.bottom + h;
  }

  /** Primera frase visible bajo la barra superior. */
  firstVisibleSentence() {
    const y = this.scroller.scrollTop + TOP_INSET;
    for (let i = this.indexAt(y); i < this.els.length; i++) {
      for (const span of this.els[i].querySelectorAll('.s')) {
        const top = span.offsetTop + span.offsetHeight;
        if (top > y) return { b: i, s: Number(span.dataset.s) };
      }
    }
    return { b: 0, s: 0 };
  }

  /** Avisar cuando la persona mueve el texto a mano (para no pelear con el seguimiento automático). */
  noteUserScroll() { this.userScrollAt = performance.now(); }

  destroy() {
    this.scroller.removeEventListener('scroll', this.onScroll);
    this.resizeObs.disconnect();
    document.fonts?.removeEventListener?.('loadingdone', this.onFonts);
    cancelAnimationFrame(this.raf);
    this.container.replaceChildren();
  }
}
