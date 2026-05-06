"""
Generate PUHH logo untuk icon Tauri.
Output: frontend/public/logo.png (512x512)
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import math

SIZE = 512
BG      = (30, 58, 95)      # #1E3A5F navy
ACCENT  = (45, 106, 159)    # #2D6A9F biru sedang
WHITE   = (255, 255, 255)
LIGHT   = (144, 202, 249)   # #90CAF9

out_path = Path(__file__).parent.parent / "frontend" / "public" / "logo.png"

img  = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
draw = ImageDraw.Draw(img)

# ── Background bulat ─────────────────────────────────────
r = 80
draw.rounded_rectangle([0, 0, SIZE, SIZE], radius=r, fill=BG)

# ── Strip aksen bawah ────────────────────────────────────
strip_h = 90
draw.rounded_rectangle([0, SIZE - strip_h, SIZE, SIZE], radius=0, fill=ACCENT)
draw.rounded_rectangle(
    [0, SIZE - strip_h, SIZE, SIZE],
    radius=r, fill=ACCENT
)
# Mask atas strip agar pojok atas tetap kotak
draw.rectangle([0, SIZE - strip_h, SIZE, SIZE - r], fill=ACCENT)

# ── Cari font terbaik ─────────────────────────────────────
def load_font(size):
    candidates = [
        "arialbd.ttf", "Arial Bold.ttf", "calibrib.ttf",
        "trebucbd.ttf", "verdanab.ttf", "tahoma.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/calibrib.ttf",
        "C:/Windows/Fonts/trebucbd.ttf",
    ]
    for c in candidates:
        try:
            return ImageFont.truetype(c, size)
        except Exception:
            pass
    return ImageFont.load_default()

font_main = load_font(160)
font_sub  = load_font(30)
font_tiny = load_font(22)

# ── Teks PUHH ────────────────────────────────────────────
text = "PUHH"
bbox = draw.textbbox((0, 0), text, font=font_main)
tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
tx = (SIZE - tw) // 2 - bbox[0]
ty = (SIZE - th) // 2 - bbox[1] - strip_h // 2 - 12

# Shadow tipis
draw.text((tx + 3, ty + 3), text, font=font_main, fill=(0, 0, 0, 80))
draw.text((tx, ty), text, font=font_main, fill=WHITE)

# ── Teks sub di strip bawah ───────────────────────────────
sub = "PENATAUSAHAAN HASIL HUTAN"
sbbox = draw.textbbox((0, 0), sub, font=font_sub)
sw = sbbox[2] - sbbox[0]
sx = (SIZE - sw) // 2 - sbbox[0]
sy = SIZE - strip_h + (strip_h // 2) - (sbbox[3] - sbbox[1]) // 2 - sbbox[1] - 10
draw.text((sx, sy), sub, font=font_sub, fill=LIGHT)

# Baris kecil
tiny = "PT. ITCI KARTIKA UTAMA"
tbbox = draw.textbbox((0, 0), tiny, font=font_tiny)
tx2 = (SIZE - (tbbox[2] - tbbox[0])) // 2 - tbbox[0]
ty2 = sy + (sbbox[3] - sbbox[1]) + 4
draw.text((tx2, ty2), tiny, font=font_tiny, fill=(180, 210, 240))

# ── Simpan ───────────────────────────────────────────────
root = Path(__file__).parent.parent
out_path.parent.mkdir(parents=True, exist_ok=True)
img.save(str(out_path), "PNG")

# Juga simpan ke backend/ agar build-desktop.ps1 pakai logo baru
backend_logo = root / "backend" / "logo_arsari.png"
img.save(str(backend_logo), "PNG")

print(f"Logo saved: {out_path}  ({SIZE}x{SIZE})")
print(f"Logo saved: {backend_logo}")
