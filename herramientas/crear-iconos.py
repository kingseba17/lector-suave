"""Dibuja los íconos de Lector Suave (libro abierto crema sobre fondo café cálido).

    python herramientas/crear-iconos.py

Crea en icons/: icon-192.png, icon-512.png, maskable-512.png (para Android/Edge),
apple-touch-icon.png (180, para iPhone) y favicon-32.png.
"""
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), "..", "icons")
S = 1024  # se dibuja grande y se reduce (bordes suaves)
BG_TOP, BG_BOTTOM = (150, 98, 52), (110, 68, 34)   # café cálido
PAGE = (248, 240, 222)                              # crema
PAGE_SHADE = (230, 214, 186)
LINE = (176, 140, 98)


def gradient(size):
    img = Image.new("RGB", (size, size))
    d = ImageDraw.Draw(img)
    for y in range(size):
        t = y / (size - 1)
        c = tuple(round(BG_TOP[i] * (1 - t) + BG_BOTTOM[i] * t) for i in range(3))
        d.line([(0, y), (size, y)], fill=c)
    return img


def draw_book(d, cx, cy, w):
    """Libro abierto centrado en (cx, cy) con ancho total w."""
    h = w * 0.62
    half = w / 2
    top, bottom = cy - h / 2, cy + h / 2
    sag = h * 0.08  # el centro (lomo) baja un poco
    # Página izquierda y derecha (cuadriláteros con el lomo más bajo)
    left = [(cx - half, top + sag * 0.2), (cx - w * 0.02, top + sag), (cx - w * 0.02, bottom + sag), (cx - half, bottom)]
    right = [(cx + w * 0.02, top + sag), (cx + half, top + sag * 0.2), (cx + half, bottom), (cx + w * 0.02, bottom + sag)]
    # Sombra de las tapas
    d.polygon([(x, y + w * 0.035) for x, y in left], fill=PAGE_SHADE)
    d.polygon([(x, y + w * 0.035) for x, y in right], fill=PAGE_SHADE)
    d.polygon(left, fill=PAGE)
    d.polygon(right, fill=PAGE)
    # Líneas de texto
    lw = max(2, round(w * 0.022))
    for i in range(5):
        y = top + h * (0.22 + i * 0.14)
        d.line([(cx - half + w * 0.07, y + sag * 0.2 * (1 - i * 0.05)), (cx - w * 0.08, y + sag * 0.8)], fill=LINE, width=lw)
        x2 = cx + half - w * (0.07 if i < 4 else 0.2)
        d.line([(cx + w * 0.08, y + sag * 0.8), (x2, y + sag * 0.2)], fill=LINE, width=lw)


def make(size, book_scale, rounded):
    img = gradient(S)
    d = ImageDraw.Draw(img)
    draw_book(d, S / 2, S / 2 + S * 0.02, S * book_scale)
    if rounded:
        mask = Image.new("L", (S, S), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=round(S * 0.22), fill=255)
        out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        out.paste(img, (0, 0), mask)
        img = out
    return img.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    make(192, 0.66, True).save(os.path.join(OUT, "icon-192.png"))
    make(512, 0.66, True).save(os.path.join(OUT, "icon-512.png"))
    # "maskable": fondo completo y dibujo dentro de la zona segura (el sistema recorta la forma)
    make(512, 0.52, False).save(os.path.join(OUT, "maskable-512.png"))
    # iPhone pone sus propias esquinas redondeadas: va cuadrado y sin transparencia
    make(180, 0.62, False).convert("RGB").save(os.path.join(OUT, "apple-touch-icon.png"))
    make(32, 0.78, True).save(os.path.join(OUT, "favicon-32.png"))
    print("Listo: íconos en icons/")


if __name__ == "__main__":
    main()
