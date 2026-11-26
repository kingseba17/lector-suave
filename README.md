# Lector Suave

Lector de PDF personal, cómodo para leer de noche: temas suaves, voz natural, subrayados y
retomar donde quedaste. Todo se guarda **en tu navegador** (IndexedDB); tus PDFs y tus datos
nunca se suben a ningún servidor ni a GitHub.

## Abrirla en tu computador (local)

Los navegadores no dejan que una app como esta funcione abriendo `index.html` con doble clic,
así que se sirve con un mini servidor hecho con Python (no hay que instalar nada):

1. Abre PowerShell en la carpeta del proyecto (en el Explorador: clic derecho en la carpeta →
   *Abrir en Terminal*).
2. Ejecuta:
   ```powershell
   python herramientas/servidor.py
   ```
   (Es como `python -m http.server`, pero evita que el navegador muestre versiones viejas del código.)
3. Abre <http://localhost:8000> en Edge o Chrome.
4. Para apagar el servidor, vuelve a PowerShell y presiona `Ctrl + C`.

Los libros que agregues quedan guardados en ese navegador, en esa dirección
(`localhost:8000`). Si después abres la versión publicada en GitHub Pages, esa tendrá su
propia biblioteca (es otra dirección).

## Publicarla e instalarla

La guía paso a paso (git, GitHub Pages, instalar en Edge y en iPhone) está en
[PUBLICAR.md](PUBLICAR.md).

- Funciona sin internet gracias al service worker (`sw.js`); solo las voces Natural necesitan conexión.
- En iPhone: Safari → Compartir → **Agregar a pantalla de inicio**.

## Voces

- **Del sistema:** las que trae el navegador (en Edge, las «Natural»; en iPhone, Mónica y Paulina).
- **Neuronales gratis (Aa → Voces neuronales gratis):** voces Piper en español que funcionan dentro del
  dispositivo, también en iPhone y sin internet. La primera descarga trae el motor y una voz (~93 MB);
  cada voz extra ~63 MB. Se guardan en la caché `lector-suave-voces`.
- **Natural en la nube (Azure, opcional):** las mismas voces de Edge en cualquier equipo, con tu clave.

## PDFs de prueba

```powershell
python herramientas/crear-pdf-prueba.py
```

Crea `pdf-prueba/libro-de-prueba.pdf` (texto normal) y `pdf-prueba/escaneo-de-prueba.pdf`
(sin texto, como un escaneo). La carpeta `pdf-prueba/` está en `.gitignore`.

## Estructura

| Archivo | Para qué sirve |
|---|---|
| `index.html` | La única página; las pantallas se muestran u ocultan |
| `css/themes.css` | Colores de cada tema |
| `css/app.css` | Diseño de la interfaz |
| `js/app.js` | Arranque y navegación (`#/` biblioteca, `#/leer/<id>` lector) |
| `js/db.js` | IndexedDB: libros, archivos, posiciones, subrayados, ajustes |
| `js/pdf.js` | Configuración de PDF.js |
| `js/library.js` | Biblioteca |
| `js/pdfview.js` | Modo página (con tinte según el tema) |
| `js/extract.js` | Saca el texto del PDF: párrafos, frases, sin encabezados ni números de página |
| `js/flowview.js` | Modo lectura (texto fluido) |
| `js/readerScreen.js` | Pantalla del lector, cambio de modo y guardado automático |
| `js/tts.js` | Voz: voces del sistema, Natural en la nube (Azure) o neuronal en el dispositivo; lee frase por frase |
| `js/piper.js` | Voces neuronales gratis (Piper): catálogo, descargas y pedir audio |
| `js/piperWorker.js` | Motor de la voz neuronal, en segundo plano (ONNX Runtime + espeak-ng) |
| `vendor/onnxruntime/`, `vendor/piper/` | Cargadores del motor de voz neuronal (ver `vendor/LICENCIAS.md`) |
| `js/highlights.js` | Subrayados: guardar, ubicar en el texto y dibujar en ambos modos |
| `js/hlController.js` | Menú flotante, notas, atajo H y panel "Mis citas" |
| `js/quoteList.js` | Tarjeta de cita y filtros por color |
| `js/quotes.js` | Pantalla "Todas mis citas" |
| `js/export.js` | Copiar para Notion, descargar .md/.txt, respaldo .json (exportar e importar) |
| `js/backupUI.js` | Diálogo de respaldo y aviso de los 30 días |
| `css/highlights.css` | Estilos de subrayados, citas, exportar y respaldo |
| `js/settings.js` | Temas, tipografía y Noche cálida automática |
| `js/prefsPanel.js` | Panel "Aa" |
| `fonts/` | Literata y Atkinson Hyperlegible (licencia OFL) |
| `herramientas/` | Servidor local, generador de PDFs de prueba y de íconos |
| `manifest.webmanifest` | Datos para instalarla como app (nombre, íconos, colores) |
| `sw.js` | Service worker: guarda la app para usarla sin internet |
| `icons/` | Íconos de la app |
| `vendor/pdfjs/` | PDF.js 4.10.38 (Mozilla, licencia Apache 2.0) |

## Siguiente paso (versión 2, pendiente)

**Enviar citas directo a una base de datos de Notion.** La API de Notion no acepta llamadas
desde el navegador (bloqueo CORS), así que hace falta un servidor chico intermedio (por
ejemplo una función en Cloudflare Workers) que guarde el token de Notion y reenvíe las citas.
Por ahora se usa "Copiar para Notion" (Markdown) y pegar.
