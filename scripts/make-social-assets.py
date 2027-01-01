#!/usr/bin/env python3
"""Regenerates the raster social assets in assets/ (PNG card, PNG logo, demo PNG,
animated terminal GIF). Requires rsvg-convert and Pillow; not needed at runtime.

    python3 scripts/make-social-assets.py
"""
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
ASSETS = os.path.join(ROOT, "assets")
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"


def rsvg(src, dst, width=None, height=None):
    cmd = ["rsvg-convert", "-o", dst, src]
    if width:
        cmd += ["-w", str(width)]
    if height:
        cmd += ["-h", str(height)]
    subprocess.run(cmd, check=True)
    print("wrote", os.path.relpath(dst, ROOT))


def gif():
    from PIL import Image, ImageDraw, ImageFont

    W, H = 920, 470
    bg = (11, 18, 32)
    bar = (17, 26, 46)
    fg = (226, 232, 240)
    muted = (148, 163, 184)
    cyan = (34, 211, 238)
    amber = (251, 191, 36)
    purple = (192, 132, 252)
    red = (248, 113, 113)
    green = (74, 222, 128)
    font = ImageFont.truetype(FONT, 13)
    bold = ImageFont.truetype(FONT_BOLD, 13)

    lines = [
        [("$ ", cyan), ("npm run demo", fg)],
        [("Cyber Labirinto demo — fake SaaS at http://127.0.0.1:8099", muted)],
        [("preset=balanced · Human: open in a browser, everything works.", muted)],
        None,
        [("$ ", cyan), ("for i in $(seq 1 8); do curl -s -o /dev/null -w \"%{http_code} \" http://127.0.0.1:8099/api/data; done", fg)],
        [("200 ", fg), ("200 ", fg), ("200 ", fg), ("429 ", red), ("429 ", red), ("429 ", red), ("429 ", red), ("429", red)],
        None,
        [("# request 2: 200 OK — fake customers, next_cursor", muted)],
        [("# request 3: 200 OK — another fake page", muted)],
        [("# request 4: 429 Too Many Requests, Retry-After", muted)],
        None,
        [("[monitor] ", amber), ("score=23 GET /api/data  ua.curl,session.noCookies", muted)],
        [("[tarpit]  ", purple), ("score=46 GET /api/data  ua.curl,session.noCookies", muted)],
        [("[block]   ", red), ("score=92 GET /api/data  ua.curl,session.noCookies", muted)],
        None,
        [("$ ", cyan), ("curl -s http://127.0.0.1:8099/api/data | head -c 80", fg)],
        [('{"object":"list","url":"/api/v1/users","next_cursor":"2.k3J9x…', green)],
    ]

    def frame(count):
        img = Image.new("RGB", (W, H), bg)
        d = ImageDraw.Draw(img)
        d.rectangle([0, 0, W, 34], fill=bar)
        for i, color in enumerate([(255, 95, 87), (254, 188, 46), (40, 200, 64)]):
            d.ellipse([22 + i * 20 - 6, 17 - 6, 22 + i * 20 + 6, 17 + 6], fill=color)
        d.text((W // 2, 17), "terminal — cyber-labirinto demo", font=font, fill=(123, 135, 148), anchor="mm")
        y = 58
        for line in lines[:count]:
            if line is None:
                y += 12
                continue
            x = 22
            for text, color in line:
                d.text((x, y), text, font=bold if text.startswith("$") else font, fill=color)
                x += int(d.textlength(text, font=bold if text.startswith("$") else font))
            y += 24
        return img

    frames = []
    reveal = [2, 4, 6, 8, 10, 12, 14, len(lines)]
    for i, count in enumerate(reveal):
        frames.append(frame(count))
    durations = [700] * (len(frames) - 1) + [3500]
    out = os.path.join(ASSETS, "demo.gif")
    frames[0].save(out, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True)
    print("wrote", os.path.relpath(out, ROOT))


def main():
    need = [f for f in ("social-card.svg", "logo.svg", "demo.svg") if not os.path.exists(os.path.join(ASSETS, f))]
    if need:
        sys.exit("missing source svg: " + ", ".join(need))
    rsvg(os.path.join(ASSETS, "social-card.svg"), os.path.join(ASSETS, "social-card.png"), width=1200, height=630)
    rsvg(os.path.join(ASSETS, "logo.svg"), os.path.join(ASSETS, "logo.png"), width=640, height=640)
    rsvg(os.path.join(ASSETS, "demo.svg"), os.path.join(ASSETS, "demo.png"), width=1840, height=940)
    gif()


if __name__ == "__main__":
    main()
