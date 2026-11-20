"""Crea PDFs de prueba para Lector Suave (sin instalar nada: solo Python).

    python herramientas/crear-pdf-prueba.py

Genera en la carpeta pdf-prueba/ (que NO se sube a GitHub):
  - libro-de-prueba.pdf : 11 páginas de texto en español, con encabezado y número de
                          página repetidos (para probar que la voz se los salte) y
                          algunas palabras cortadas con guion al final de línea.
  - escaneo-de-prueba.pdf : 2 páginas solo con dibujos, sin texto (simula un escaneo).
"""
import os
import textwrap

OUT = os.path.join(os.path.dirname(__file__), "..", "pdf-prueba")
W, H = 595, 842  # A4 en puntos
MARGIN = 70

PARRAFOS = [
    "Leer de noche tiene algo de ritual. La casa baja el volumen, las notificaciones se apagan y el libro deja de competir con el resto del día. Sin embargo, la pantalla sigue ahí, encendida, y la vista se cansa antes que la cabeza.",
    "La fatiga visual no depende solo del brillo. Influyen el contraste entre el texto y el fondo, el tamaño de la letra, el largo de cada línea y la distancia entre renglones. Cuando una línea es demasiado larga, el ojo pierde el comienzo de la siguiente; cuando es demasiado corta, salta de un lado a otro sin descanso.",
    "Por eso los buenos lectores digitales permiten ajustar casi todo. Un fondo de papel cálido reduce el golpe de luz, una tipografía con serifas suaves guía la mirada y un interlineado generoso deja respirar al párrafo. Ninguna de estas decisiones es caprichosa: todas tienen estudios detrás.",
    "Escuchar un texto mientras se lee es otra forma de aliviar la vista. La voz marca el ritmo, la frase resaltada indica dónde estamos y, si los ojos se cierran un momento, la historia continúa. Es una ayuda especialmente útil con textos largos o densos, como informes, ensayos o apuntes de clase.",
    "Subrayar también cambia la manera de leer. Marcar una idea clave obliga a detenerse y decidir qué importa; agregar una nota convierte la lectura en una conversación con el autor. Al final, esas citas reunidas forman un resumen personal que vale más que cualquier reseña.",
    "Conviene, además, que el lector recuerde dónde quedamos. Pocas cosas interrumpen tanto como buscar la página exacta después de una pausa. Un buen sistema guarda la posición sin que tengamos que pensar en ello, y nos devuelve al mismo párrafo, incluso a la misma frase, con un solo clic.",
    "Hay quienes prefieren el papel por su silencio. No vibra, no avisa, no pide nada. La aplicación ideal intenta parecerse a esa calma: barras que se esconden mientras leemos, colores que no cansan y ninguna distracción entre nosotros y el texto.",
    "Finalmente, todo esto debería funcionar sin conexión. Un libro descargado no necesita internet para ser leído, y nuestros subrayados tampoco deberían depender de un servidor lejano. Lo que leemos y lo que pensamos al leer es, ante todo, asunto nuestro.",
]

CAPITULOS = [
    "Capítulo 1. La lectura nocturna",
    "Capítulo 2. Contraste y tipografía",
    "Capítulo 3. Escuchar para descansar",
    "Capítulo 4. El arte de subrayar",
]


def esc(s):
    """Escapa un texto para una cadena PDF y lo codifica en Latin-1 (WinAnsi)."""
    s = s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    return s.encode("cp1252")


def wrap(text, width=82, hyphen_every=5):
    """Corta en líneas; cada tanto parte una palabra larga con guion."""
    lines, line, n = [], "", 0
    for word in text.split():
        cand = (line + " " + word).strip()
        if len(cand) <= width:
            line = cand
            continue
        n += 1
        room = width - len(line) - 2
        if n % hyphen_every == 0 and len(word) >= 9 and room >= 4 and word.isalpha():
            cut = min(room, len(word) - 3)
            lines.append(line + " " + word[:cut] + "-")
            line = word[cut:]
        else:
            lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines


def build_pages():
    """Devuelve una lista de páginas; cada página es una lista de (tamaño, texto, extra_gap)."""
    pages, cur, y = [], [], 0
    usable = H - 2 * MARGIN - 40

    def push(size, text, gap=0):
        nonlocal cur, y
        h = size * 1.45 + gap
        if y + h > usable:
            pages.append(cur)
            cur, y = [], 0
        cur.append((size, text, gap))
        y += h

    push(26, "Leer con calma", 0)
    push(13, "Un pequeño libro de prueba para Lector Suave", 8)
    push(11, "", 18)
    for c, cap in enumerate(CAPITULOS):
        push(16, cap, 22)
        for k in range(len(PARRAFOS) * 3):
            p = PARRAFOS[(k + c * 3) % len(PARRAFOS)]
            for i, ln in enumerate(wrap(p)):
                push(11, ln, 9 if i == 0 else 0)
    pages.append(cur)
    return pages


def page_stream(lines, number, total):
    out = []
    # Encabezado y pie repetidos
    out.append(b"BT /F1 9 Tf 0.45 g 1 0 0 1 %d %d Tm (%s) Tj ET" % (MARGIN, H - 40, esc("Leer con calma · Libro de prueba")))
    out.append(b"BT /F1 9 Tf 0.45 g 1 0 0 1 %d 36 Tm (%s) Tj ET" % (W // 2 - 4, esc(str(number))))
    y = H - MARGIN - 10
    for size, text, gap in lines:
        y -= gap + size * 1.45
        if not text:
            continue
        font = b"/F2" if size >= 13 else b"/F1"
        out.append(b"BT %s %d Tf 0 g 1 0 0 1 %d %.1f Tm (%s) Tj ET" % (font, size, MARGIN, y, esc(text)))
    return b"\n".join(out)


def write_pdf(path, streams, title):
    objs = []  # contenido de cada objeto (índice 0 = objeto 1)

    def add(body):
        objs.append(body)
        return len(objs)

    font1 = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>")
    font2 = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>")
    pages_id = len(objs) + 1 + 2 * len(streams)  # se reserva al final
    kids = []
    for s in streams:
        cid = add(b"<< /Length %d >>\nstream\n%s\nendstream" % (len(s), s))
        pid = add(b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %d %d] /Contents %d 0 R "
                  b"/Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> >>" % (pages_id, W, H, cid, font1, font2))
        kids.append(pid)
    add(b"<< /Type /Pages /Kids [%s] /Count %d >>" % (b" ".join(b"%d 0 R" % k for k in kids), len(kids)))
    info = add(b"<< /Title (%s) /Author (Lector Suave) >>" % esc(title))
    catalog = add(b"<< /Type /Catalog /Pages %d 0 R >>" % pages_id)

    data = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for i, body in enumerate(objs, start=1):
        offsets.append(len(data))
        data += b"%d 0 obj\n%s\nendobj\n" % (i, body)
    xref = len(data)
    data += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for off in offsets:
        data += b"%010d 00000 n \n" % off
    data += b"trailer\n<< /Size %d /Root %d 0 R /Info %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, catalog, info, xref)
    with open(path, "wb") as f:
        f.write(data)


def main():
    os.makedirs(OUT, exist_ok=True)
    pages = build_pages()
    streams = [page_stream(p, i + 1, len(pages)) for i, p in enumerate(pages)]
    write_pdf(os.path.join(OUT, "libro-de-prueba.pdf"), streams, "Leer con calma")

    # "Escaneo": solo rectángulos y líneas grises, sin ningún texto real
    scan = []
    for n in range(2):
        parts = [b"0.85 g 0 0 %d %d re f" % (W, H), b"0.35 g"]
        for row in range(34):
            y = H - 90 - row * 20
            parts.append(b"%d %d %d 7 re f" % (MARGIN, y, 380 + (row * 37 % 75)))
        scan.append(b"\n".join(parts))
    write_pdf(os.path.join(OUT, "escaneo-de-prueba.pdf"), scan, "Escaneo de prueba")
    print(f"Listo: {len(pages)} paginas en pdf-prueba/libro-de-prueba.pdf y pdf-prueba/escaneo-de-prueba.pdf")


if __name__ == "__main__":
    main()
