// Carga y configura PDF.js (copiado en vendor/, así funciona sin internet).
import * as pdfjsLib from '../vendor/pdfjs/pdf.min.mjs';

const base = new URL('../vendor/pdfjs/', import.meta.url);
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', base).href;

export { pdfjsLib };

/** Abre un PDF a partir de un ArrayBuffer o Blob. */
export async function openPdf(source) {
  // PDF.js se queda con (transfiere) los bytes que recibe: le pasamos siempre una copia.
  const data = source instanceof Blob ? new Uint8Array(await source.arrayBuffer()) : new Uint8Array(source.slice(0));
  return pdfjsLib.getDocument({
    data,
    cMapUrl: new URL('cmaps/', base).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', base).href,
    isEvalSupported: false,
  }).promise;
}

/** Tamaño de cada página a escala 1 (en puntos PDF), respetando la rotación. */
export async function getPageSizes(doc) {
  const sizes = new Array(doc.numPages);
  const BATCH = 16;
  for (let start = 1; start <= doc.numPages; start += BATCH) {
    const jobs = [];
    for (let i = start; i < start + BATCH && i <= doc.numPages; i++) {
      jobs.push(doc.getPage(i).then((p) => {
        const vp = p.getViewport({ scale: 1 });
        sizes[i - 1] = [Math.round(vp.width * 10) / 10, Math.round(vp.height * 10) / 10];
      }));
    }
    await Promise.all(jobs);
  }
  return sizes;
}

/** Dibuja la primera página en pequeño y la devuelve como imagen JPEG. */
export async function renderCover(doc, width = 320) {
  const page = await doc.getPage(1);
  const vp1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: width / vp1.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
  canvas.width = canvas.height = 0;
  return blob;
}
