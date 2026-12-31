#!/usr/bin/env python3
"""Иконки приложения портала из одного глифа — по общему шаблону портала.

    python3 tools/make-app-icons.py cycle-app/icons/src/lotus-glyph.svg cycle-app

Глиф (SVG или PNG, любой цвет — он перекрашивается) кладётся белым на тёмную
скруглённую плитку: 512x512, фон #0e0e0e, радиус 17%, глиф — 42% по большей
стороне, оптический центр чуть выше геометрического. Так выглядят иконки
гардероба и рецептов; новые приложения делаются так же, иначе портал пестреет.

Пишет <app>/icons/icon-192.png, icon-512.png, apple-touch-icon.png,
glyph.png (тот же знак без плитки — его показывает лаунчер на телефоне)
и, с --maskable, icon-maskable-512.png (глиф мельче, фон до краёв).
"""
import argparse
import sys
from io import BytesIO
from pathlib import Path

try:
    import cairosvg
    from PIL import Image, ImageDraw
except ImportError:
    sys.exit('нужны пакеты cairosvg и Pillow')

SIDE = 512                     # сторона плитки
RADIUS = 0.17                  # радиус скругления, доля стороны
BG = (14, 14, 14, 255)         # #0e0e0e — тот же уголь, что у гардероба и рецептов
GLYPH = (242, 242, 242, 255)   # #f2f2f2
SHARE = 0.42                   # глиф занимает 42% по большей стороне
OPTICAL = 0.010                # подъём глифа выше центра, доля стороны
SS = 4                         # суперсэмплинг плитки


def glyph_mask(src: Path, px: int = 1024):
    """Отрисовать глиф и вернуть его альфу — цвет исходника не важен."""
    if src.suffix.lower() == '.svg':
        png = cairosvg.svg2png(url=str(src), output_width=px, output_height=px)
        img = Image.open(BytesIO(png)).convert('RGBA')
    else:
        img = Image.open(src).convert('RGBA')
        if img.width != img.height:
            side = max(img.size)
            base = Image.new('RGBA', (side, side), (0, 0, 0, 0))
            base.paste(img, ((side - img.width) // 2, (side - img.height) // 2))
            img = base
    alpha = img.split()[3]
    box = alpha.getbbox()
    if not box:
        sys.exit(f'глиф пустой: {src}')
    return alpha.crop(box)


def tile(glyph, size: int, share: float, maskable: bool):
    side = size * (1 if maskable else SS)
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    if maskable:
        draw.rectangle([0, 0, side, side], fill=BG)
    else:
        draw.rounded_rectangle([0, 0, side - 1, side - 1], radius=int(side * RADIUS), fill=BG)

    target = int(side * share)
    scale = target / max(glyph.size)
    w, h = max(1, round(glyph.width * scale)), max(1, round(glyph.height * scale))
    mark = Image.new('RGBA', (w, h), GLYPH)
    mark.putalpha(glyph.resize((w, h), Image.LANCZOS))

    x = (side - w) // 2
    y = (side - h) // 2 - int(side * OPTICAL)
    canvas.alpha_composite(mark, (x, y))
    return canvas.resize((size, size), Image.LANCZOS) if side != size else canvas


def glyph_only(mask, size: int = 192):
    """Знак без плитки: светлый глиф на прозрачном фоне.

    Лаунчер и витрина показывают его напрямую — на тёмной карточке знак
    читается, и не нужен ни второй набор иконок, ни инверсия плитки.
    """
    scale = size / max(mask.size)
    w, h = max(1, round(mask.width * scale)), max(1, round(mask.height * scale))
    out = Image.new('RGBA', (w, h), GLYPH)
    out.putalpha(mask.resize((w, h), Image.LANCZOS))
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('glyph', help='SVG или PNG с одним знаком')
    ap.add_argument('app_dir', help='например cycle-app')
    ap.add_argument('--maskable', action='store_true', help='добавить icon-maskable-512.png')
    ap.add_argument('--share', type=float, default=SHARE, help='доля стороны под глиф, по умолчанию 0.42')
    args = ap.parse_args()

    src = Path(args.glyph)
    if not src.exists():
        sys.exit(f'нет файла: {src}')
    out = Path(args.app_dir) / 'icons'
    out.mkdir(parents=True, exist_ok=True)

    mask = glyph_mask(src)
    for name, size in (('icon-512.png', 512), ('icon-192.png', 192), ('apple-touch-icon.png', 180)):
        tile(mask, size, args.share, maskable=False).save(out / name, optimize=True)
    glyph_only(mask).save(out / 'glyph.png', optimize=True)
    if args.maskable:
        tile(mask, 512, args.share * 0.82, maskable=True).save(out / 'icon-maskable-512.png', optimize=True)

    print('готово:', ', '.join(sorted(p.name for p in out.iterdir() if p.suffix == '.png')))


if __name__ == '__main__':
    main()
