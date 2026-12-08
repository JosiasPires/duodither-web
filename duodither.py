#!/usr/bin/env python3
"""
duodither.py - transforma uma imagem em duotone (2 cores) com dithering/halftone.

Dependências: pip install pillow numpy

Exemplos:
  ./duodither.py foto.png saida.png
  ./duodither.py foto.png saida.png --method halftone --cell 6
  ./duodither.py foto.png saida.png --method fs --dark "#1b2330" --light "#d8ccaa"
  ./duodither.py foto.png saida.png --pixel 2 --contrast 1.3
  ./duodither.py foto.png saida.png --palette gruvbox-material
  ./duodither.py foto.png saida.png --palette gruvbox-material --variant hard --accent yellow
  ./duodither.py foto.png saida.png --palette gruvbox-material-light --accent green
"""
import argparse
import numpy as np
from PIL import Image, ImageEnhance, ImageOps


# Gruvbox Material (sainnhe): fundos (dark) e cores de destaque
GM_BG = {"hard": "#1d2021", "medium": "#282828", "soft": "#32302f"}
GM_LIGHT_BG = {"hard": "#f9f5d7", "medium": "#fbf1c7", "soft": "#f2e5bc"}
GM_ACCENT = {
    "fg": "#d4be98", "red": "#ea6962", "orange": "#e78a4e", "yellow": "#d8a657",
    "green": "#a9b665", "aqua": "#89b482", "blue": "#7daea3", "purple": "#d3869b",
}
GM_LIGHT_ACCENT = {  # versão escura/saturada para fundo claro
    "fg": "#654735", "red": "#c14a4a", "orange": "#c35e0a", "yellow": "#b47109",
    "green": "#6c782e", "aqua": "#4c7a5d", "blue": "#45707a", "purple": "#945e80",
}
DEFAULT_DARK, DEFAULT_LIGHT = "#1b2330", "#d8ccaa"


def resolve_colors(args):
    """Retorna (dark, light) a partir de --palette, --variant, --accent, --dark, --light."""
    dark, light = DEFAULT_DARK, DEFAULT_LIGHT
    if args.palette == "gruvbox-material":
        dark, light = GM_BG[args.variant], GM_ACCENT[args.accent]
    elif args.palette == "gruvbox-material-light":
        dark, light = GM_LIGHT_ACCENT[args.accent], GM_LIGHT_BG[args.variant]
    if args.dark:
        dark = args.dark
    if args.light:
        light = args.light
    return dark, light


def hex_to_rgb(s):
    s = s.lstrip("#")
    return tuple(int(s[i:i + 2], 16) for i in (0, 2, 4))


def bayer_matrix(n):
    """Matriz de Bayer de lado 2**n, valores normalizados em (0,1)."""
    m = np.array([[0, 2], [3, 1]], dtype=np.float64)
    for _ in range(n - 1):
        m = np.block([[4 * m + 0, 4 * m + 2],
                      [4 * m + 3, 4 * m + 1]])
    return (m + 0.5) / m.size


def threshold_map(method, shape, bayer_order, cell, angle):
    h, w = shape
    if method == "bayer":
        b = bayer_matrix(bayer_order)
        reps = (h // b.shape[0] + 1, w // b.shape[1] + 1)
        return np.tile(b, reps)[:h, :w]
    if method == "halftone":
        # Tela de pontos rotacionada: soma de dois cossenos, como numa gráfica
        y, x = np.mgrid[0:h, 0:w].astype(np.float64)
        a = np.deg2rad(angle)
        u = x * np.cos(a) + y * np.sin(a)
        v = -x * np.sin(a) + y * np.cos(a)
        k = 2 * np.pi / cell
        t = (np.cos(u * k) + np.cos(v * k)) / 4.0 + 0.5  # 0..1
        return t
    raise ValueError(method)


def main():
    p = argparse.ArgumentParser(description="Duotone + dithering/halftone")
    p.add_argument("input")
    p.add_argument("output")
    p.add_argument("--method", choices=["bayer", "halftone", "fs"], default="bayer",
                   help="bayer = ordered dithering (padrão); halftone = pontos; fs = Floyd-Steinberg")
    p.add_argument("--palette", choices=["default", "gruvbox-material", "gruvbox-material-light"],
                   default="default", help="paleta pronta (padrão: azul-marinho + bege)")
    p.add_argument("--variant", choices=["hard", "medium", "soft"], default="medium",
                   help="contraste do fundo na paleta gruvbox-material")
    p.add_argument("--accent", choices=list(GM_ACCENT), default="fg",
                   help="cor das áreas claras na paleta gruvbox-material (fg = bege padrão)")
    p.add_argument("--dark", help="cor das áreas escuras (hex; sobrescreve a paleta)")
    p.add_argument("--light", help="cor das áreas claras (hex; sobrescreve a paleta)")
    p.add_argument("--bayer-order", type=int, default=3,
                   help="tamanho da matriz Bayer = 2**N (2=4x4, 3=8x8, 4=16x16)")
    p.add_argument("--cell", type=float, default=6.0, help="tamanho da célula do halftone (px)")
    p.add_argument("--angle", type=float, default=45.0, help="ângulo do halftone (graus)")
    p.add_argument("--pixel", type=int, default=1,
                   help="ampliação do padrão: 2 = pontos de 2x2 px (visual mais grosso)")
    p.add_argument("--width", type=int, help="redimensiona a largura final (mantém proporção)")
    p.add_argument("--contrast", type=float, default=1.0)
    p.add_argument("--brightness", type=float, default=1.0)
    p.add_argument("--gamma", type=float, default=1.0, help=">1 clareia os meios-tons")
    p.add_argument("--invert", action="store_true")
    args = p.parse_args()

    img = Image.open(args.input).convert("RGB")
    if args.width:
        img = img.resize((args.width, round(img.height * args.width / img.width)), Image.LANCZOS)
    out_size = img.size

    # Trabalha numa resolução menor se --pixel > 1 e amplia no final (nearest)
    if args.pixel > 1:
        img = img.resize((max(1, img.width // args.pixel), max(1, img.height // args.pixel)),
                         Image.LANCZOS)

    gray = ImageOps.grayscale(img)
    gray = ImageOps.autocontrast(gray, cutoff=1)
    gray = ImageEnhance.Contrast(gray).enhance(args.contrast)
    gray = ImageEnhance.Brightness(gray).enhance(args.brightness)

    if args.method == "fs":
        g = gray
        if args.gamma != 1.0:
            lut = [int(255 * (i / 255) ** (1 / args.gamma)) for i in range(256)]
            g = g.point(lut)
        bw = np.array(g.convert("1", dither=Image.FLOYDSTEINBERG))  # bool
    else:
        a = np.asarray(gray, dtype=np.float64) / 255.0
        if args.gamma != 1.0:
            a = a ** (1 / args.gamma)
        t = threshold_map(args.method, a.shape, args.bayer_order, args.cell, args.angle)
        bw = a > t

    if args.invert:
        bw = ~bw

    dark_hex, light_hex = resolve_colors(args)
    dark = np.array(hex_to_rgb(dark_hex), dtype=np.uint8)
    light = np.array(hex_to_rgb(light_hex), dtype=np.uint8)
    rgb = np.where(bw[..., None], light, dark).astype(np.uint8)

    res = Image.fromarray(rgb, "RGB")
    if args.pixel > 1:
        res = res.resize(out_size, Image.NEAREST)
    res.save(args.output)
    print(f"salvo em {args.output} ({res.width}x{res.height})")


if __name__ == "__main__":
    main()
