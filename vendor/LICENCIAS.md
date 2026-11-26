# Licencias de terceros

| Carpeta / recurso | Proyecto | Licencia |
|---|---|---|
| `vendor/pdfjs/` | [PDF.js](https://github.com/mozilla/pdf.js) 4.10.38 (Mozilla) | Apache 2.0 (ver `vendor/pdfjs/LICENSE`) |
| `vendor/onnxruntime/` | [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.20.1 (Microsoft): solo los cargadores `.mjs` | MIT |
| `vendor/piper/piper_phonemize.mjs` | Cargador de [piper-phonemize](https://github.com/rhasspy/piper-phonemize) compilado a WebAssembly, tomado de [@mintplex-labs/piper-tts-web](https://github.com/Mintplex-Labs/piper-tts-web) (fork de @diffusionstudio/vits-web) | MIT |
| `fonts/` | Literata y Atkinson Hyperlegible | SIL Open Font License (ver `fonts/LICENSE-*.txt`) |

## Descargados al usar la voz neuronal (no están en este repositorio)

Se bajan una sola vez desde sus sitios oficiales y quedan en la caché del navegador (`lector-suave-voces`):

| Archivo | Origen | Licencia |
|---|---|---|
| `ort-wasm-simd-threaded.wasm` | cdn.jsdelivr.net · onnxruntime-web@1.20.1 | MIT |
| `piper_phonemize.wasm` / `.data` | cdn.jsdelivr.net · @diffusionstudio/piper-wasm@1.0.0 (incluye espeak-ng) | piper-phonemize MIT · espeak-ng GPL-3.0 |
| Voces `.onnx` | huggingface.co · diffusionstudio/piper-voices (copia de rhasspy/piper-voices) | Según cada voz (ver su `MODEL_CARD`; p. ej. es_MX-claude-high: Apache 2.0) |
