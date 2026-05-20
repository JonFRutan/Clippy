#!/usr/bin/env python3
"""Generate PNG icons for the Clippy Chrome extension.

Requires Pillow:
    pip install Pillow
"""

import os
import math

try:
    from PIL import Image, ImageDraw
except ImportError:
    raise SystemExit("Install Pillow first:  pip install Pillow")

OUT = os.path.join(os.path.dirname(__file__), "extension", "icons")
os.makedirs(OUT, exist_ok=True)

BG      = (30,  30,  30,  255)   # dark charcoal
RED     = (204,  0,   0,  255)   # YouTube-ish red
WHITE   = (255, 255, 255, 255)


def draw_icon(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d   = ImageDraw.Draw(img)

    # Rounded-square background
    r = size // 5
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=r, fill=BG)

    # Scissors — two diagonal blades crossing at centre
    pad  = size * 0.18
    cx   = size / 2
    cy   = size / 2
    lw   = max(2, size // 14)   # blade width

    # Top-left → bottom-right blade
    d.line([(pad, pad), (size - pad, size - pad)], fill=RED, width=lw)
    # Top-right → bottom-left blade
    d.line([(size - pad, pad), (pad, size - pad)], fill=RED, width=lw)

    # Screw / pivot circle in the centre
    pr = max(2, size // 9)
    d.ellipse(
        [cx - pr, cy - pr, cx + pr - 1, cy + pr - 1],
        fill=BG,
        outline=RED,
        width=max(1, size // 16),
    )

    # Two small handle circles (bottom-left and top-right)
    hr = max(2, size // 7)
    for hx, hy in [(pad + hr * 0.3, size - pad - hr * 0.3),
                   (size - pad - hr * 0.3, pad + hr * 0.3)]:
        d.ellipse(
            [hx - hr, hy - hr, hx + hr, hy + hr],
            outline=RED,
            width=max(1, size // 16),
        )

    return img


for sz in (16, 48, 128):
    path = os.path.join(OUT, f"icon{sz}.png")
    draw_icon(sz).save(path, "PNG")
    print(f"  wrote {path}")

print("Icons generated.")
