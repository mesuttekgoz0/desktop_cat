"""
2. adım (Python): kedinin renk dokusunu referans çizime göre yeniden boyar.

Yapay zekâ dokusu (Tripo H2.5) düz turuncu ve gri delikli çıktı: çizgiler, krem
göğüs, beyaz patiler yok. Bu betik pişirilmiş konum/normal haritalarıyla her doku
pikselinin kedinin hangi bölgesinde olduğunu bilir ve:
  - gri delikleri komşu renkle doldurur,
  - referanstaki turuncuyu, krem göğüs/ağız/karın, beyaz pati, krem kuyruk ucu
    ve tekir çizgilerini boyar,
  - gözleri ve ağız çizgisini orijinal dokudan korur, burnu/kulak içini pembe boyar.
Bölge sınırları bu modele göre ayarlı (burun +x, yukarı +z, yükseklik ~0.89).
Model yeniden üretilirse NOSE, göz merkezleri ve bölgeler yeniden ölçülmeli.

Kullanım:  python tools/cat3d/paint_texture.py <çalışma_klasörü>
Gerekli:   numpy, opencv-python
Çıktı:     <çalışma_klasörü>/kedi_base.png
"""
import os
import sys

os.environ["OPENCV_IO_ENABLE_OPENEXR"] = "1"
import cv2
import numpy as np

work = sys.argv[1]
out = os.path.join(work, "kedi_base.png")
P = cv2.imread(os.path.join(work, "pos.exr"), cv2.IMREAD_UNCHANGED)[..., [2, 1, 0]]
N = cv2.imread(os.path.join(work, "nrm.exr"), cv2.IMREAD_UNCHANGED)[..., [2, 1, 0]]
raw = cv2.imread(os.path.join(work, "ai_base.png"))

# ---------- gri delikleri doldur (dokulanmamış yerler gri-mavi kalmış) ----------
hsv0 = cv2.cvtColor(raw, cv2.COLOR_BGR2HSV)
H0, S0, V0 = hsv0[..., 0].astype(int), hsv0[..., 1] / 255, hsv0[..., 2] / 255
holes = (((H0 >= 55) & (H0 <= 150) & (V0 > 0.25)) | ((S0 < 0.38) & (V0 > 0.30) & (V0 < 0.88))).astype(np.uint8) * 255
holes = cv2.dilate(cv2.morphologyEx(holes, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8)), np.ones((11, 11), np.uint8))
T = cv2.inpaint(raw, holes, 10, cv2.INPAINT_TELEA)[..., ::-1].astype(np.float32) / 255
TO = raw[..., ::-1].astype(np.float32) / 255  # orijinal: yüz ayrıntılarını bulmak için
x, y, z = P[..., 0], P[..., 1], P[..., 2]
nx, ny, nz = N[..., 0], N[..., 1], N[..., 2]

def c(rgb):
    return np.array(rgb, np.float32) / 255

ORANGE, STRIPE, CREAM = c((232, 165, 95)), c((196, 120, 62)), c((246, 230, 196))

def ss(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)

def noise(f, seed):
    """cheap smooth 3D pseudo-noise in [-1,1] from a few rotated sines"""
    rng = np.random.default_rng(seed)
    acc = np.zeros_like(x)
    for _ in range(5):
        k = rng.normal(size=3); k /= np.linalg.norm(k)
        ph = rng.uniform(0, 6.283)
        acc += np.sin(f * (k[0] * x + k[1] * y + k[2] * z) + ph)
    return acc / 5 * 2.2

def ellipsoid(cx, cy, cz, rx, ry, rz, soft=0.35):
    r = np.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / rz) ** 2)
    return ss(1 + soft, 1 - soft, r)

jit = noise(60, 1) * 0.012  # painterly ragged edges for mask boundaries

# ---------- anatomy regions (object space, cat faces +x, up +z) ----------
NOSE = np.array([0.494, -0.045, 0.617])
tail = ss(-0.33, -0.37, x + jit) * ss(0.40, 0.46, z)
head = ss(0.12, 0.2, x) * ss(0.5, 0.56, z)
legs = ss(0.24, 0.17, z + jit) * (1 - tail)

# ---------- cream ----------
c_paw = ss(0.085, 0.05, z + jit)
c_tail = tail * ss(0.73, 0.79, z + jit * 2)
c_belly = ss(-0.25, -0.6, nz) * ss(0.33, 0.26, z) * ss(0.3, 0.2, np.abs(x))
c_chest = ellipsoid(0.36, -0.02, 0.43, 0.14, 0.15, 0.19) * ss(-0.35, 0.1, nx)
c_muzzle = ellipsoid(NOSE[0] - 0.02, NOSE[1], NOSE[2] - 0.05, 0.08, 0.11, 0.065) * ss(-0.1, 0.3, nx)
c_cheek = head * ss(0.6, 0.56, z + jit) * ss(-0.1, 0.35, nx)
cream = np.clip(np.maximum.reduce([c_paw, c_tail, c_belly, c_chest, c_muzzle, c_cheek]) + jit * 6, 0, 1)
cream = ss(0.25, 0.75, cream)

# ---------- stripes ----------
warp = noise(9, 2)
# body stripes start at the spine and taper/thin out down the flanks, with random breaks
s_body = np.sin(2 * np.pi * x * 9.5 + warp * 1.8 + 3.0 * z)
s_body -= (1 - ss(0.25, 0.5, z)) * 0.45          # thinner lower on the body
s_body *= ss(-0.6, 0.0, noise(13, 5))           # breaks
s_body *= (1 - tail) * (1 - head) * ss(0.2, 0.3, z) * ss(-0.3, 0.3, nz + 0.2)
s_leg = (np.sin(2 * np.pi * z * 15 + warp * 1.2) - 0.25) * ss(-0.4, 0.2, noise(17, 7)) * legs * ss(0.09, 0.13, z) * ss(-0.1, 0.3, np.abs(nx) + np.abs(ny))
s_tail = np.sin(2 * np.pi * z * 10 + warp * 0.8) * tail
s_head = (np.sin(2 * np.pi * (y - NOSE[1]) * 24 + warp * 0.5) - 0.3) * head * ss(0.69, 0.75, z) * ss(0.0, 0.4, nz) * ss(0.82, 0.78, z)
stripe_sig = np.maximum.reduce([s_body, s_leg, s_tail, s_head])
stripe = ss(0.35, 0.65, stripe_sig + jit * 8) * (1 - cream)

# ---------- base: reference orange, keep a little of the AI texture's light/dark variation ----------
lumT = T @ np.array([0.299, 0.587, 0.114], np.float32)
var = np.clip((lumT - np.median(lumT)) * 0.6, -0.08, 0.08)[..., None]
top_light = (ss(-0.4, 0.8, nz) * 0.06)[..., None]  # slightly lighter on top, like painted light from above


def fur(var):
    base = np.clip(ORANGE + var + top_light, 0, 1)
    col = base * (1 - stripe[..., None] * 0.75) + STRIPE * stripe[..., None] * 0.75
    return col * (1 - cream[..., None]) + np.clip(CREAM + var * 0.5, 0, 1) * cream[..., None]


EYES = [np.array([0.452, 0.054, 0.682]), np.array([0.412, -0.103, 0.674])]
eye_dist = np.minimum(*[np.linalg.norm(P - e, axis=-1) for e in EYES])
near_eye = ss(0.058, 0.048, eye_dist)[..., None]     # kapalı gözde orijinal dokunun göz gölgesi silinir
col = fur(var)
col_closed = fur(var * (1 - near_eye))

# ---------- keep facial details from the AI texture (eyes, nose, ear pink, mouth lines) ----------
hsv = cv2.cvtColor((TO * 255).astype(np.uint8)[..., ::-1], cv2.COLOR_BGR2HSV)
H, S_, V = hsv[..., 0].astype(int), hsv[..., 1] / 255, hsv[..., 2] / 255
face_zone = ss(0.33, 0.38, x) * ss(0.55, 0.6, z) * ss(0.78, 0.74, z)
dark = (V < 0.42) & (face_zone > 0.5)
pink = ((H <= 8) | (H >= 165)) & (S_ > 0.25) & (V > 0.35) & (head > 0.5)
bright_eye = (V > 0.8) & (S_ < 0.35) & (eye_dist < 0.045)
# painted nose and inner ears (AI texture has a reddish smudge there)
PINK = c((232, 150, 150))
nose = ellipsoid(NOSE[0], NOSE[1] + 0.005, NOSE[2] + 0.004, 0.03, 0.022, 0.013, soft=0.3) * ss(0.0, 0.4, nx)
ear_lat = np.abs(y + 0.005)
ear_in = head * ss(0.815, 0.835, z) * ss(0.872, 0.86, z) * ss(0.35, 0.65, nx) * ss(0.09, 0.105, ear_lat) * ss(0.18, 0.165, ear_lat)
for m in (nose, ear_in):
    col = col * (1 - m[..., None]) + PINK * m[..., None]
    col_closed = col_closed * (1 - m[..., None]) + PINK * m[..., None]
pink = pink & (nose < 0.1) & (ear_in < 0.1)
dark = dark & ~bright_eye & ((V < 0.3) | (nose < 0.5))
detail = (dark | bright_eye).astype(np.float32)
detail = cv2.GaussianBlur(cv2.dilate(detail, np.ones((3, 3), np.uint8)), (0, 0), 1.2)
detail = np.clip(detail * 1.5, 0, 1)[..., None]
col = col * (1 - detail) + TO * detail

# ---------- kapalı göz dokusu (göz kırpma, uyku, mırlama) ----------
# Gözler kürkle kapatılır, üstüne yumuşak "︶" biçiminde bir kapak çizgisi çizilir.
# Her gözün yüzeyi, göz piksellerinin 3D konumlarına düzlem oturtularak (PCA) bulunur.
detail_closed = detail * (1 - near_eye)
col_closed = col_closed * (1 - detail_closed) + TO * detail_closed
LID = c((92, 52, 30))
for e in EYES:
    m = (V < 0.42) & (np.linalg.norm(P - e, axis=-1) < 0.045)
    pts = P[m]
    c0 = pts.mean(0)
    w, v = np.linalg.eigh(np.cov((pts - c0).T))
    nrm = v[:, 0]                                    # en az yayılan yön = göz yüzeyinin normali
    up = np.array([0, 0, 1.0]) - nrm * nrm[2]
    up /= np.linalg.norm(up)
    side = np.cross(nrm, up)
    rel = P - c0
    a = rel @ side / (2.0 * np.sqrt(max(w[2], w[1]) + 1e-9) * 1.05)
    b = rel @ up / (2.0 * np.sqrt(min(w[2], w[1]) + 1e-9) * 1.05)
    h = np.abs(rel @ nrm)
    curve = -0.28 + 0.32 * a * a                      # ortası aşağıda: ︶
    line = ss(0.11, 0.06, np.abs(b - curve)) * ss(1.0, 0.85, np.abs(a)) * ss(0.03, 0.015, h)
    col_closed = col_closed * (1 - line[..., None]) + LID * line[..., None]

cv2.imwrite(out, (np.clip(col, 0, 1)[..., ::-1] * 255).astype(np.uint8))
out_closed = os.path.join(work, "kedi_base_closed.png")
cv2.imwrite(out_closed, (np.clip(col_closed, 0, 1)[..., ::-1] * 255).astype(np.uint8))
print("written", out, out_closed)
