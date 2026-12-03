"""生成应用图标：纸色方块、墨色「智」字、右下角一个琥珀色光标块（与主页标志的光标同色）。

用法（需要 Pillow）：
    python tools/make-icons.py [中文字体文件]

默认使用 Windows 自带的微软雅黑粗体；其他系统请传入任意一款中文字体的路径。
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent
FONT = sys.argv[1] if len(sys.argv) > 1 else r"C:\Windows\Fonts\msyhbd.ttc"

PAPER = (251, 250, 247, 255)
EDGE = (203, 196, 182, 255)
INK = (27, 26, 23, 255)
SEAL = (224, 146, 29, 255)
SCALE = 4  # 放大绘制再缩小，边缘更平滑


def draw_icon(size: int, maskable: bool) -> Image.Image:
    s = size * SCALE
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable:
        # 可遮罩图标：铺满画布，内容留在中间 80% 的安全区内
        d.rectangle([0, 0, s, s], fill=PAPER)
        glyph, seal, seal_at = 0.46, 0.085, 0.66
    else:
        pad = round(s * 0.045)
        d.rounded_rectangle([pad, pad, s - pad, s - pad], radius=round(s * 0.12), fill=PAPER, outline=EDGE, width=max(2, round(s * 0.008)))
        glyph, seal, seal_at = 0.56, 0.1, 0.72

    font = ImageFont.truetype(FONT, round(s * glyph))
    box = d.textbbox((0, 0), "智", font=font)
    x = (s - (box[2] - box[0])) / 2 - box[0]
    y = (s - (box[3] - box[1])) / 2 - box[1] - s * 0.02
    d.text((x, y), "智", font=font, fill=INK)

    a, w = round(s * seal_at), round(s * seal)
    d.rectangle([a, a - round(w * 0.5), a + round(w * 0.62), a + w], fill=SEAL)
    return img.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    draw_icon(192, False).save(OUT / "icon-192.png", optimize=True)
    draw_icon(512, False).save(OUT / "icon-512.png", optimize=True)
    draw_icon(512, True).save(OUT / "icon-maskable-512.png", optimize=True)
    print("icons written to", OUT)
