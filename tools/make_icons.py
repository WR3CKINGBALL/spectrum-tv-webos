"""Draw the launcher icons (app/icon.png 80x80, app/largeIcon.png 130x130). Needs Pillow."""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def font(size):
    for name in ('segoeuib.ttf', 'arialbd.ttf', 'DejaVuSans-Bold.ttf'):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default()


def icon(size, path):
    scale = 4                                   # draw large, then downsample for smooth edges
    s = size * scale
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.2), fill=(11, 37, 69, 255))
    # a simple "screen" outline with a play triangle
    m = int(s * 0.17)
    top, bottom = int(s * 0.2), int(s * 0.64)
    d.rounded_rectangle([m, top, s - m, bottom], radius=int(s * 0.05), outline=(232, 238, 246, 255), width=int(s * 0.045))
    cx, cy, r = s / 2, (top + bottom) / 2, s * 0.1
    d.polygon([(cx - r * 0.7, cy - r), (cx - r * 0.7, cy + r), (cx + r, cy)], fill=(62, 160, 255, 255))
    f = font(int(s * 0.16))
    text = 'SPECTRUM'
    w = d.textlength(text, font=f)
    d.text(((s - w) / 2, int(s * 0.7)), text, font=f, fill=(232, 238, 246, 255))
    img.resize((size, size), Image.LANCZOS).save(path)
    print('wrote', path)


icon(80, os.path.join(ROOT, 'app', 'icon.png'))
icon(130, os.path.join(ROOT, 'app', 'largeIcon.png'))
