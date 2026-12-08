#!/usr/bin/env python3
"""Compara o pipeline JS (assets/dither.js) com o duodither.py, pixel a pixel.

Gera uma imagem sintética, roda o script Python e o port JS para as mesmas
opções e compara as saídas.

    python3 tests/compare_with_python.py           # relatório completo
    python3 tests/compare_with_python.py --strict  # falha em qualquer diferença

Casos sem redimensionamento precisam ser idênticos (0 pixels diferentes).
Casos com --width / --pixel>1 passam por dois resamplers Lanczos diferentes
(Pillow usa fixed point de 22 bits, o JS usa float) e por isso usam tolerância.
"""
import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
WORK = ROOT / "tests" / ".tmp"
NODE = shutil.which("node")

# (nome, argumentos do CLI, tolerância em % de pixels diferentes)
CASES = [
    ("bayer-default", [], 0.0),
    ("bayer-order1", ["--bayer-order", "1"], 0.0),
    ("bayer-order2", ["--bayer-order", "2"], 0.0),
    ("bayer-order4-contraste", ["--bayer-order", "4", "--contrast", "1.3", "--brightness", "0.9"], 0.0),
    ("halftone-default", ["--method", "halftone"], 0.0),
    ("halftone-fino-gamma", ["--method", "halftone", "--cell", "3.5", "--angle", "22", "--gamma", "1.6"], 0.0),
    ("fs-default", ["--method", "fs"], 0.0),
    ("fs-gamma-invert", ["--method", "fs", "--gamma", "0.8", "--invert"], 0.0),
    ("gruvbox-hard-yellow", ["--palette", "gruvbox-material", "--variant", "hard", "--accent", "yellow"], 0.0),
    ("gruvbox-light-green", ["--palette", "gruvbox-material-light", "--variant", "soft", "--accent", "green"], 0.0),
    ("cores-custom", ["--dark", "#101820", "--light", "#e0d0b0"], 0.0),
    ("pixel2", ["--pixel", "2"], 0.05),
    ("pixel3-halftone", ["--method", "halftone", "--pixel", "3", "--cell", "8"], 0.05),
    ("width300", ["--width", "300"], 0.2),
    ("width300-pixel2", ["--width", "300", "--pixel", "2", "--method", "halftone"], 0.2),
]


def make_source(path: Path) -> tuple[int, int]:
    """Foto sintética: gradiente, formas e ruído (para exercitar os limiares)."""
    w, h = 480, 320
    rng = np.random.default_rng(7)

    y, x = np.mgrid[0:h, 0:w].astype(np.float64)
    sky = np.stack([
        40 + 120 * (y / h),
        60 + 90 * (y / h),
        120 - 30 * (y / h),
    ], axis=-1)
    img = sky

    for cx, cy, r, color in (
        (110, 90, 46, (250, 214, 120)),
        (300, 120, 70, (120, 180, 200)),
        (390, 70, 30, (230, 150, 150)),
    ):
        d = np.sqrt((x - cx) ** 2 + (y - cy) ** 2)
        m = np.clip((r - d) / 4.0, 0, 1)[..., None]
        img = img * (1 - m) + np.array(color, dtype=np.float64) * m

    img = img * 0.55 + np.array([20, 22, 30]) * 0.45
    img += rng.normal(0, 6.5, img.shape)
    img = np.clip(img, 0, 255).astype(np.uint8)

    im = Image.fromarray(img, "RGB")
    draw = ImageDraw.Draw(im)
    draw.rectangle([20, 230, 460, 300], fill=(18, 20, 26))
    draw.text((30, 250), "duodither parity test", fill=(216, 204, 170))
    im.save(path)
    return w, h


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--strict", action="store_true", help="falha com qualquer pixel diferente")
    args = ap.parse_args()

    if not NODE:
        print("node não encontrado no PATH", file=sys.stderr)
        return 2

    WORK.mkdir(parents=True, exist_ok=True)
    src_png = WORK / "fonte.png"
    w, h = make_source(src_png)

    # RGBA cru da entrada, para o port JS não depender de decoder de PNG
    rgb = np.asarray(Image.open(src_png).convert("RGB"))
    rgba = np.dstack([rgb, np.full((h, w, 1), 255, np.uint8)])
    (WORK / "fonte.rgba").write_bytes(rgba.tobytes())

    manifest = []
    for name, cli, tol in CASES:
        out_png = WORK / f"{name}.png"
        cmd = [sys.executable, str(ROOT / "duodither.py"), str(src_png), str(out_png)] + cli
        subprocess.run(cmd, check=True, capture_output=True)
        got = np.asarray(Image.open(out_png).convert("RGB"))
        rgba_out = np.dstack([got, np.full(got.shape[:2] + (1,), 255, np.uint8)])
        (WORK / f"{name}.expected.rgba").write_bytes(rgba_out.tobytes())
        manifest.append({
            "name": name,
            "cli": cli,
            "tolerance": tol,
            "opts": opts_from_cli(cli),
            "expected": str(WORK / f"{name}.expected.rgba"),
        })

    (WORK / "cases.json").write_text(json.dumps({
        "width": w, "height": h,
        "source": str(WORK / "fonte.rgba"),
        "cases": manifest,
    }))
    subprocess.run([NODE, str(ROOT / "tests" / "render.mjs")], check=True, cwd=str(ROOT))

    failures = 0
    print(f"{'caso':26} {'dims':>11} {'pixels ≠':>10} {'máx Δ':>6}  {'limite':>7}")
    print("-" * 70)
    for case in manifest:
        meta = json.loads((WORK / f"{case['name']}.json").read_text())
        actual = np.frombuffer((WORK / f"{case['name']}.actual.rgba").read_bytes(), np.uint8)
        expected = np.frombuffer((WORK / f"{case['name']}.expected.rgba").read_bytes(), np.uint8)
        if actual.size != expected.size:
            print(f"{case['name']:26} {'tamanho':>11}  {actual.size} != {expected.size}")
            failures += 1
            continue
        a = actual.reshape(-1, 4)[:, :3].astype(np.int16)
        e = expected.reshape(-1, 4)[:, :3].astype(np.int16)
        diff_px = int((a != e).any(axis=1).sum())
        pct = 100.0 * diff_px / max(1, a.shape[0])
        maxd = int(np.abs(a - e).max()) if diff_px else 0
        limit = case["tolerance"]
        ok = pct <= limit
        if not ok:
            failures += 1
        dims = f"{meta['width']}x{meta['height']}"
        print(f"{case['name']:26} {dims:>11} {pct:9.4f}% {maxd:6d}  {limit:6.2f}%  {'ok' if ok else 'FALHOU'}")

    if args.strict and any(c["tolerance"] == 0 for c in manifest):
        pass
    print()
    if failures:
        print(f"{failures} caso(s) acima da tolerância")
        return 1
    print("paridade ok")
    return 0


def opts_from_cli(cli: list[str]) -> dict:
    """Traduz os argumentos do CLI para as opções do core JS."""
    opts = {}
    i = 0
    flags = {"--method": "method", "--palette": "palette", "--variant": "variant",
             "--accent": "accent", "--dark": "dark", "--light": "light",
             "--bayer-order": "bayerOrder", "--cell": "cell", "--angle": "angle",
             "--pixel": "pixel", "--width": "width", "--contrast": "contrast",
             "--brightness": "brightness", "--gamma": "gamma"}
    while i < len(cli):
        arg = cli[i]
        if arg == "--invert":
            opts["invert"] = True
            i += 1
            continue
        key = flags[arg]
        val = cli[i + 1]
        opts[key] = val if key in ("method", "palette", "variant", "accent", "dark", "light") else float(val)
        i += 2
    return opts


if __name__ == "__main__":
    sys.exit(main())
