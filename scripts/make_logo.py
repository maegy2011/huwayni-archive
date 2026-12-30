#!/usr/bin/env python3
"""Generate the «أَرْشِيف الْحُوَيْنِي» two-line ornamental Kufic logo + favicon.ico.

Requires Pillow with RAQM (Arabic shaping + harakat). Font: Kufam (Google Fonts, OFL).
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
FONT = ROOT / 'native' / 'fonts' / 'Kufam.ttf'
PUBLIC = ROOT / 'src' / 'client' / 'public'
BRAND = PUBLIC / 'brand'
BRAND.mkdir(parents=True, exist_ok=True)

BG = (28, 26, 22, 255)       # --paper-0
OLIVE = (95, 138, 102, 255)  # --olive
BRASS = (197, 154, 84, 255)  # --brass
CREAM = (236, 229, 212, 255) # --ink-1 (dark theme)
OLIVE_DARK = (52, 92, 64, 255)   # AA on light header
BRASS_DARK = (138, 98, 38, 255)  # AA on light header
INK_DARK = (36, 33, 28, 255)     # AA on light header

LINE1 = 'أَرْشِيف'
LINE2 = 'الْحُوَيْنِي'


def kufam(size, weight=700):
    f = ImageFont.truetype(str(FONT), size)
    f.set_variation_by_axes([weight])
    return f


def draw_ornaments(d, w, h, s):
    """Geometric square-Kufic inspired double frame + corner knots + divider."""
    m = int(28 * s)
    d.rectangle([m, m, w - m, h - m], outline=OLIVE, width=max(1, int(2.5 * s)))
    m2 = int(40 * s)
    d.rectangle([m2, m2, w - m2, h - m2], outline=BRASS, width=max(1, int(1.2 * s)))
    c = int(20 * s)
    # corner stepped knots (square Kufic motif)
    for (x, y, dx, dy) in [(m, m, 1, 1), (w - m, m, -1, 1), (m, h - m, 1, -1), (w - m, h - m, -1, -1)]:
        pts = [(x + dx * c * k, y + dy * c * k) for k in (0.55, 1.0)]
        d.line(pts, fill=BRASS, width=max(1, int(3 * s)))
        d.ellipse([x + dx * c * 0.55 - 3 * s, y + dy * c * 0.55 - 3 * s,
                   x + dx * c * 0.55 + 3 * s, y + dy * c * 0.55 + 3 * s], fill=OLIVE)
    # divider between the two lines
    cy = int(h * 0.525)
    cx = w // 2
    arm = int(150 * s)
    d.line([(cx - arm, cy), (cx - int(18 * s), cy)], fill=OLIVE, width=max(1, int(1.5 * s)))
    d.line([(cx + int(18 * s), cy), (cx + arm, cy)], fill=OLIVE, width=max(1, int(1.5 * s)))
    r = int(7 * s)
    d.polygon([(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)], fill=BRASS)


def center_text(d, text, font, y, fill, w):
    bb = d.textbbox((0, 0), text, font=font)
    tw = bb[2] - bb[0]
    d.text(((w - tw) / 2 - bb[0], y - bb[1]), text, font=font, fill=fill)
    return bb[3] - bb[1]


def render_logo(scale=2, w=900, h=580, transparent=False, light=False):
    """Render proportionally to canvas width so every variant fits without clipping."""
    W, H = int(w * scale), int(h * scale)
    u = (w / 900.0) * scale  # one design unit relative to the 900x580 master
    c1, c2, cl, cd = (OLIVE_DARK, INK_DARK, BRASS_DARK, BRASS_DARK) if light else (BRASS, CREAM, OLIVE, BRASS)
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0) if transparent else BG)
    d = ImageDraw.Draw(im)
    if not transparent:
        draw_ornaments(d, W, H, u)
    f1 = kufam(max(10, int(98 * u)), 700)
    f2 = kufam(max(10, int(88 * u)), 700)
    bb1 = d.textbbox((0, 0), LINE1, font=f1)
    bb2 = d.textbbox((0, 0), LINE2, font=f2)
    h1, h2 = bb1[3] - bb1[1], bb2[3] - bb2[1]
    gap = int(86 * u)
    total = h1 + gap + h2
    top = (H - total) / 2
    center_text(d, LINE1, f1, top, c1, W)
    if transparent:  # compact mark divider
        cy = top + h1 + gap / 2
        cx = W // 2
        arm = int(110 * u)
        lw = max(1, int(1.8 * u))
        d.line([(cx - arm, cy), (cx - int(12 * u), cy)], fill=cl, width=lw)
        d.line([(cx + int(12 * u), cy), (cx + arm, cy)], fill=cl, width=lw)
        r = int(5 * u)
        d.polygon([(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)], fill=cd)
    center_text(d, LINE2, f2, top + h1 + gap, c2, W)
    return im.resize((w, h), Image.Resampling.LANCZOS)


def main():
    # Full logo with ornamental frame
    logo = render_logo(scale=2, w=900, h=580, transparent=False)
    logo.save(BRAND / 'logo.png')
    # Transparent marks matched to dark and light header tones (WCAG AA)
    render_logo(scale=2, w=360, h=260, transparent=True, light=False).save(BRAND / 'logo-mark-dark.png')
    render_logo(scale=2, w=360, h=260, transparent=True, light=True).save(BRAND / 'logo-mark-light.png')
    # favicon.ico — compact two-line Kufam on dark ground with border
    ico_sizes = [16, 32, 48, 64]
    layers = []
    for sz in ico_sizes:
        canvas = Image.new('RGB', (sz, sz), BG[:3])
        d = ImageDraw.Draw(canvas)
        s = sz / 64.0
        d.rectangle([max(0, int(2 * s)), max(0, int(2 * s)), sz - 1 - int(2 * s), sz - 1 - int(2 * s)],
                    outline=OLIVE[:3], width=max(1, int(1.5 * s)))
        f1 = kufam(max(7, int(15 * s)), 900)
        f2 = kufam(max(6, int(11 * s)), 900)
        # supersample text for crisp small sizes
        ss = Image.new('RGBA', (sz * 4, sz * 4), (0, 0, 0, 0))
        sd = ImageDraw.Draw(ss)
        if sz <= 32:
            # At 16/32px two diacritized lines turn to mush: crisp Kufic «أ» monogram
            sf = kufam(int(sz * 4 * 0.52), 900)
            center_text(sd, 'أ', sf, int(sz * 4 * 0.20), BRASS, sz * 4)
        else:
            sf1 = kufam(int(15 * 4 * s), 900)
            sf2 = kufam(int(11 * 4 * s), 900)
            center_text(sd, LINE1, sf1, int(sz * 4 * 0.13), BRASS, sz * 4)
            center_text(sd, LINE2, sf2, int(sz * 4 * 0.56), CREAM, sz * 4)
        ss = ss.resize((sz, sz), Image.Resampling.LANCZOS)
        canvas.paste(ss, (0, 0), ss)
        layers.append(canvas)
    # Write a multi-resolution PNG-in-ICO container (16/32/48/64)
    import io, struct
    pngs = []
    for img in layers:
        b = io.BytesIO()
        img.save(b, format='PNG')
        pngs.append(b.getvalue())
    header = struct.pack('<HHH', 0, 1, len(pngs))
    offset = 6 + 16 * len(pngs)
    entries = b''
    for sz, data in zip(ico_sizes, pngs):
        entries += struct.pack('<BBBBHHII', sz % 256, sz % 256, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    (PUBLIC / 'favicon.ico').write_bytes(header + entries + b''.join(pngs))
    # Keep favicon.svg in sync with the new ornamental Kufam design
    import shutil
    shutil.copyfile(FONT, PUBLIC / 'fonts' / 'Kufam.ttf')
    (PUBLIC / 'brand' / 'logo.svg').write_text(f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 580" role="img" aria-label="أرشيف الحويني">
<defs><style>@font-face{{font-family:'Kufam';src:url('../fonts/Kufam.ttf') format('truetype');font-weight:400 900}}</style></defs>
<rect width="900" height="580" rx="18" fill="#1c1a16"/>
<rect x="28" y="28" width="844" height="524" fill="none" stroke="#5f8a66" stroke-width="2.5"/>
<rect x="40" y="40" width="820" height="500" fill="none" stroke="#c59a54" stroke-width="1.2"/>
<line x1="300" y1="281" x2="432" y2="281" stroke="#5f8a66" stroke-width="1.5"/>
<polygon points="450,274 457,281 450,288 443,281" fill="#c59a54"/>
<line x1="468" y1="281" x2="600" y2="281" stroke="#5f8a66" stroke-width="1.5"/>
<text x="450" y="235" text-anchor="middle" font-family="Kufam" font-weight="700" font-size="98" fill="#c59a54">{LINE1}</text>
<text x="450" y="410" text-anchor="middle" font-family="Kufam" font-weight="700" font-size="88" fill="#ece5d4">{LINE2}</text>
</svg>''', encoding='utf8')
    print('generated:', BRAND / 'logo.png', BRAND / 'logo-mark.png', BRAND / 'logo.svg', PUBLIC / 'favicon.ico')


if __name__ == '__main__':
    main()
