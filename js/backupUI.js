// Diálogo "Respaldo" y aviso de los 30 días (en la biblioteca).
import { exportBackup, readBackup, importBackup, backupDue, snoozeBackup, lastBackupAt, pdfsSize } from './export.js';
import { toast, confirmDialog, formatBytes, relativeDate, plural } from './ui.js';

const $ = (s) => document.querySelector(s);
let wired = false;

export async function refreshBackupBanner() {
  wire();
  $('#backup-banner').hidden = !(await backupDue());
}

async function openBackupDialog() {
  const dlg = $('#backup-dlg');
  const last = await lastBackupAt();
  $('#backup-last').textContent = last ? `Último respaldo: ${relativeDate(last)}.` : 'Todavía no has hecho ningún respaldo.';
  $('#backup-pdfs-size').textContent = `(${formatBytes(await pdfsSize())})`;
  dlg.showModal();
}

async function doExport(includePdfs) {
  const btn = $('#backup-export');
  btn.disabled = true;
  btn.textContent = 'Preparando…';
  try {
    const r = await exportBackup({ includePdfs });
    toast(`Respaldo descargado: ${plural(r.books, 'libro', 'libros')}, ${plural(r.highlights, 'subrayado', 'subrayados')}`, 4500);
    $('#backup-banner').hidden = true;
    $('#backup-last').textContent = 'Último respaldo: hace un momento.';
  } catch (err) {
    console.error(err);
    toast('No pude crear el respaldo', 5000);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Descargar respaldo';
  }
}

async function doImport(file) {
  let parsed;
  try { parsed = await readBackup(file); } catch (err) { toast(err.message, 6000); return; }
  const { summary } = parsed;
  const when = summary.date ? summary.date.toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }) : 'fecha desconocida';
  $('#backup-dlg').close();
  const ok = await confirmDialog({
    title: '¿Importar este respaldo?',
    text: `Del ${when}: ${plural(summary.books, 'libro', 'libros')}, ${plural(summary.highlights, 'subrayado', 'subrayados')}` +
      `${summary.pdfs ? ` y ${plural(summary.pdfs, 'PDF', 'PDFs')}` : ' (sin PDFs)'}. Se mezcla con lo que ya tienes; no se borra nada.`,
    okLabel: 'Importar',
  });
  if (!ok) return;
  try {
    const s = await importBackup(parsed.data);
    const extra = s.missingPdfs ? ` Faltan ${plural(s.missingPdfs, 'PDF', 'PDFs')}: agrégalos y se conectarán solos.` : '';
    toast(`Respaldo importado: ${plural(s.books, 'libro nuevo', 'libros nuevos')}, ${plural(s.highlights, 'subrayado nuevo', 'subrayados nuevos')}.${extra}`, 7000);
    setTimeout(() => location.reload(), 2500); // recargar para aplicar ajustes (tema, voz…)
  } catch (err) {
    console.error(err);
    toast('No pude importar el respaldo', 5000);
  }
}

function wire() {
  if (wired) return;
  wired = true;
  $('#backup-open').addEventListener('click', openBackupDialog);
  $('#backup-now').addEventListener('click', openBackupDialog);
  $('#backup-later').addEventListener('click', () => { snoozeBackup(7); $('#backup-banner').hidden = true; });
  $('#backup-export').addEventListener('click', () => doExport($('#backup-pdfs').checked));
  const input = $('#backup-file');
  input.addEventListener('change', () => { if (input.files[0]) doImport(input.files[0]); input.value = ''; });
}
