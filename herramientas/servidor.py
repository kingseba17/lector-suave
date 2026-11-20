"""Servidor local para probar Lector Suave.

    python herramientas/servidor.py

Igual que `python -m http.server`, pero le dice al navegador que no guarde copias viejas
de los archivos (así siempre ves la última versión del código) y sirve los .mjs como JavaScript.
Abre http://localhost:8000 y apágalo con Ctrl + C.
"""
import http.server
import os
import socketserver

PORT = 8000
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript",
        ".js": "text/javascript",
        ".webmanifest": "application/manifest+json",
        ".woff2": "font/woff2",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass  # sin ruido en la terminal


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    with Server(("127.0.0.1", PORT), Handler) as httpd:
        print(f"Lector Suave en http://localhost:{PORT}  (Ctrl + C para apagar)")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
