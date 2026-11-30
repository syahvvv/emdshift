"""Enhance the night plant photo for the hero background.
Usage: python3 -I enhance.py <input.jpg> <out_dir>
Steps: denoise -> lift shadows (CLAHE on lightness) -> gentle contrast/saturation ->
night-sky grade (navy screen blend, strongest at top) -> 16:9 crop (drops car) ->
1.2x Lanczos upscale -> unsharp mask -> WebP + JPEG.
"""
import sys, os
import numpy as np, cv2
from PIL import Image, ImageFilter, ImageEnhance

src, out = sys.argv[1], sys.argv[2]
img = cv2.imread(src)

# 1. find the sky: dark area connected to the top edge, kept well clear of the steelwork
Y = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
h, w = Y.shape
bright = (cv2.GaussianBlur(Y, (5, 5), 0) >= 14).astype(np.uint8)
bright = cv2.dilate(bright, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))   # close lattice gaps
flood = (1 - bright) * 255
ffmask = np.zeros((h + 2, w + 2), np.uint8)
for x in range(0, w, 6):
    if flood[0, x] == 255:
        cv2.floodFill(flood, ffmask, (x, 0), 128)
sky = (flood == 128).astype(np.float32)
sky = cv2.GaussianBlur(sky, (0, 0), 6)[:, :, None]
black = cv2.GaussianBlur((cv2.GaussianBlur(Y, (5, 5), 0) < 12).astype(np.float32), (0, 0), 2)[:, :, None]

# 2. plant: denoise, lift shadow detail, add punch
img = cv2.fastNlMeansDenoisingColored(img, None, h=6, hColor=6, templateWindowSize=7, searchWindowSize=21)
lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
L, A, B = cv2.split(lab)
L = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8)).apply(L)
img = cv2.cvtColor(cv2.merge([L, A, B]), cv2.COLOR_LAB2BGR)
plant = cv2.cvtColor(img, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
pim = Image.fromarray((plant * 255).astype(np.uint8))
pim = ImageEnhance.Contrast(pim).enhance(1.12)
pim = ImageEnhance.Color(pim).enhance(1.18)
plant = np.asarray(pim).astype(np.float32) / 255.0
# cool the shadows a touch, warm the lamps
lum = plant.mean(axis=2, keepdims=True)
sh = np.clip(1 - lum / 0.35, 0, 1)
plant = plant + sh * np.array([-0.01, 0.0, 0.035])
hl = np.clip((lum - 0.72) / 0.28, 0, 1)
plant = plant * (1 - 0.15 * hl) + np.array([1.0, 0.88, 0.66]) * 0.15 * hl

# 3. clean night sky: deep navy at the top to a violet glow at the skyline, dithered (no banding)
t = np.linspace(0, 1, h)[:, None, None]
top = np.array([0.035, 0.05, 0.16]); glow = np.array([0.20, 0.16, 0.38])
skycol = top + (glow - top) * np.clip(t / 0.62, 0, 1) ** 1.6
skycol = np.broadcast_to(skycol, (h, w, 3)) + np.random.default_rng(7).normal(0, 0.006, (h, w, 3))
clean = np.maximum(sky, black)
base = plant * (1 - clean)                      # sky and pure-black gaps to clean black (removes noise)
rows = np.clip(1 - (np.linspace(0, 1, h) - 0.42) / 0.33 * 0.7, 0.3, 1.0)[:, None, None]   # full in the upper half
strength = np.maximum(np.maximum(rows, sky), black)                      # tint the gaps in the steelwork too, so it blends
rgb = np.clip(1 - (1 - base) * (1 - skycol * strength), 0, 1)   # screen blend
im = Image.fromarray((rgb * 255).astype(np.uint8))

# 4. 16:9 crop that keeps the towers and drops the car at the bottom
W, H = im.size
crop_h = int(W * 9 / 16)          # 900 for 1600 wide
top_y = 8
im = im.crop((0, top_y, W, top_y + crop_h))

# 5. upscale for large screens + sharpen
im = im.resize((1920, int(1920 * 9 / 16)), Image.LANCZOS)
im = im.filter(ImageFilter.UnsharpMask(radius=1.6, percent=70, threshold=3))

os.makedirs(out, exist_ok=True)
im.save(os.path.join(out, 'hero.webp'), 'WEBP', quality=78, method=6)
im.save(os.path.join(out, 'hero.jpg'), 'JPEG', quality=82, optimize=True, progressive=True)
# side-by-side before/after for review
orig = Image.open(src).crop((0, top_y, W, top_y + crop_h)).resize((960, 540), Image.LANCZOS)
after = im.resize((960, 540), Image.LANCZOS)
cmp = Image.new('RGB', (1920, 540)); cmp.paste(orig, (0, 0)); cmp.paste(after, (960, 0))
cmp.save(os.path.join(out, 'before-after.jpg'), quality=85)
for f in ('hero.webp', 'hero.jpg'):
    print(f, os.path.getsize(os.path.join(out, f)) // 1024, 'KB')
