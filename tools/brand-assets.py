"""Builds the Impasse brand assets from the approved logo image.

Source: branding/source/impasse-logo-approved-original.png (kept unchanged).
The approved image has no alpha channel: the logo sits on a noisy grey
background with a generator watermark in the corner. This script isolates the
logo by colour saturation (the background is grey, every logo surface is
saturated or enclosed by saturated panels), keeps the single largest shape
(which drops the watermark and speckle), antialiases the edge and removes the
grey fringe. It does not redraw, vectorize or recolour the logo.

Run (needs Pillow, numpy and scipy, local tooling only, not an app dependency):
    python tools/brand-assets.py
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'branding' / 'source' / 'impasse-logo-approved-original.png'
OUT = ROOT / 'branding'
APP = ROOT / 'static' / 'app' / 'public' / 'brand'

NAVY = (0, 59, 128)          # #003B80, wordmark on light backgrounds
WHITE = (255, 255, 255)


def isolate():
    rgb = np.asarray(Image.open(SRC).convert('RGB')).astype(np.float32)
    mx, mn = rgb.max(2), rgb.min(2)
    sat = (mx - mn) / np.maximum(mx, 1)
    mask = sat > 0.35
    mask = ndimage.binary_opening(mask, iterations=2)
    labels, n = ndimage.label(mask)
    sizes = ndimage.sum(mask, labels, range(1, n + 1))
    mask = labels == (1 + int(np.argmax(sizes)))
    mask = ndimage.binary_fill_holes(mask)          # the frosted triangles
    mask = ndimage.binary_closing(mask, iterations=2)
    mask = ndimage.binary_fill_holes(mask)
    # Colour: pixels in the outer 2 px take the nearest interior colour (no grey fringe).
    core = ndimage.binary_erosion(mask, iterations=2)
    _, (iy, ix) = ndimage.distance_transform_edt(~core, return_indices=True)
    clean = rgb[iy, ix]
    # Alpha: a smoothed edge about two pixels wide at source resolution.
    soft = ndimage.gaussian_filter(mask.astype(np.float32), 1.2)
    alpha = np.clip((soft - 0.5) * 2.2 + 0.5, 0, 1)
    rgba = np.dstack([clean, alpha * 255]).round().clip(0, 255).astype(np.uint8)
    return Image.fromarray(rgba, 'RGBA')


def square(img, pad):
    """Crop to the logo and centre it on a transparent square with `pad` (fraction) margin."""
    box = img.getchannel('A').point(lambda a: 255 if a > 8 else 0).getbbox()
    logo = img.crop(box)
    side = int(round(max(logo.size) * (1 + 2 * pad)))
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    canvas.paste(logo, ((side - logo.width) // 2, (side - logo.height) // 2), logo)
    return canvas


def resized(img, size):
    return img.resize((size, size), Image.LANCZOS)


def font(px):
    for name in ('seguisb.ttf', 'segoeuib.ttf', 'arialbd.ttf'):
        p = Path('C:/Windows/Fonts') / name
        if p.exists():
            return ImageFont.truetype(str(p), px)
    return ImageFont.load_default()


def lockup(mark, height, text_rgb, bg=None):
    """Icon + "Impasse", the text cap height matched to the icon's optical centre."""
    icon = resized(mark, height)
    f = font(int(height * 0.5))
    tb = ImageDraw.Draw(Image.new('L', (1, 1))).textbbox((0, 0), 'Impasse', font=f)
    tw, th = tb[2] - tb[0], tb[3] - tb[1]
    gap = int(height * 0.18)
    w = height + gap + tw + int(height * 0.12)
    out = Image.new('RGBA', (w, height), bg or (0, 0, 0, 0))
    out.paste(icon, (0, 0), icon)
    d = ImageDraw.Draw(out)
    d.text((height + gap - tb[0], (height - th) // 2 - tb[1]), 'Impasse', font=f, fill=text_rgb + (255,))
    return out


def preview(mark, bg, size=512):
    out = Image.new('RGBA', (size, size), bg + (255,))
    m = resized(mark, size)
    out.paste(m, (0, 0), m)
    return out


def main():
    for d in (OUT / 'master', OUT / 'icons', OUT / 'lockup', OUT / 'preview', APP):
        d.mkdir(parents=True, exist_ok=True)
    logo = isolate()
    master = square(logo, 0.06)     # presentation and general use
    tight = square(logo, 0.02)      # small icons: every pixel counts
    master.save(OUT / 'master' / 'impasse-mark-master.png', optimize=True)
    print('master', master.size)
    for s in (1024, 512, 256):
        resized(master, s).save(OUT / 'icons' / f'impasse-mark-{s}.png', optimize=True)
    for s in (192, 128, 96, 64, 48, 32, 24, 16):
        resized(tight, s).save(OUT / 'icons' / f'impasse-mark-{s}.png', optimize=True)
    resized(tight, 48).save(OUT / 'icons' / 'favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
    # Atlassian Developer Console app icon: square PNG (uploaded manually there).
    resized(master, 512).save(OUT / 'icons' / 'impasse-app-icon-512.png', optimize=True)
    for h in (96, 240):
        lockup(master, h, NAVY).save(OUT / 'lockup' / f'impasse-lockup-light-{h}.png', optimize=True)
        lockup(master, h, WHITE).save(OUT / 'lockup' / f'impasse-lockup-dark-{h}.png', optimize=True)
    lockup(master, 240, NAVY, (255, 255, 255, 255)).save(OUT / 'lockup' / 'impasse-lockup-on-white-240.png', optimize=True)
    lockup(master, 240, WHITE, (29, 33, 37, 255)).save(OUT / 'lockup' / 'impasse-lockup-on-dark-240.png', optimize=True)
    for name, bg in (('light', (255, 255, 255)), ('dark', (29, 33, 37)), ('jira-dark', (31, 31, 33))):
        preview(master, bg).save(OUT / 'preview' / f'on-{name}.png')
    # Shipped with the Custom UI (static/app/public is copied into dist by Vite).
    resized(tight, 96).save(APP / 'impasse-mark-96.png', optimize=True)
    resized(tight, 48).save(APP / 'impasse-mark-48.png', optimize=True)
    resized(tight, 32).save(APP / 'impasse-mark-32.png', optimize=True)


if __name__ == '__main__':
    main()
