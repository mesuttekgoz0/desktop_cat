"""
3. adım (Blender): kediye iskelet takar ve deri ağırlıklarını hesaplar.

Yapay zekâ modeli yüzlerce kopuk parçadan (tüy pulları) oluştuğu için Blender'ın
otomatik ağırlıkları (ısı yayılımı) güvenilir değil. Ağırlıklar bunun yerine
anatomiden hesaplanır: kulak, kafa (boyun düzleminin üstü), kuyruk (kuyruk
eğrisine uzaklık), bacaklar (bacak eksenine yatay uzaklık + yükseklik) ve
geri kalan gövde (kalça/göğüs arası x'e göre karışım).

Koordinatlar Blender'da: x ileri (burun), y sol, z yukarı. Ölçüler bu modelden
(tools/cat3d ölçüm notları, 2026-12-06). Model değişirse yeniden ölçülmeli.

Kullanım:
  blender -b <çalışma>/kedi.blend -P tools/cat3d/rig_mesh.py -- <çalışma>/kedi_rig.blend
"""
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
out_blend = os.path.abspath(argv[0])

mesh = bpy.data.objects["Kedi"]

# ---------------- iskelet ----------------
TAIL = [(-0.33, 0.01, 0.43), (-0.385, 0.01, 0.50), (-0.42, 0.01, 0.58),
        (-0.435, 0.01, 0.67), (-0.44, 0.012, 0.76), (-0.432, 0.015, 0.88)]
LEGS = {
    # ad: (üst eklem, diz/dirsek, bilek, parmak uçları)
    "FL": [(0.200, 0.122, 0.33), (0.185, 0.122, 0.165), (0.215, 0.122, 0.05), (0.270, 0.122, 0.02)],
    "FR": [(0.200, -0.076, 0.33), (0.185, -0.076, 0.165), (0.215, -0.076, 0.05), (0.270, -0.076, 0.02)],
    "HL": [(-0.190, 0.175, 0.32), (-0.165, 0.188, 0.16), (-0.155, 0.190, 0.05), (-0.100, 0.190, 0.02)],
    "HR": [(-0.190, -0.175, 0.32), (-0.165, -0.188, 0.16), (-0.155, -0.190, 0.05), (-0.100, -0.190, 0.02)],
}
BONES = [  # ad, baş, kuyruk, ebeveyn, deform
    ("root", (0, 0, 0), (0, 0, 0.08), None, False),
    ("hips", (-0.03, 0, 0.40), (-0.30, 0, 0.42), "root", True),
    ("chest", (-0.03, 0, 0.40), (0.17, 0, 0.44), "root", True),
    ("head", (0.20, 0, 0.52), (0.30, -0.01, 0.84), "chest", True),
    ("ear_L", (0.300, 0.100, 0.800), (0.330, 0.135, 0.875), "head", True),
    ("ear_R", (0.245, -0.120, 0.805), (0.260, -0.155, 0.880), "head", True),
]
for i in range(5):
    BONES.append((f"tail_{i + 1}", TAIL[i], TAIL[i + 1], "hips" if i == 0 else f"tail_{i}", True))
for k, (top, knee, ankle, toe) in LEGS.items():
    parent = "chest" if k[0] == "F" else "hips"
    BONES += [(f"upper_{k}", top, knee, parent, True),
              (f"lower_{k}", knee, ankle, f"upper_{k}", True),
              (f"paw_{k}", ankle, toe, f"lower_{k}", True)]

arm_data = bpy.data.armatures.new("KediRig")
arm = bpy.data.objects.new("KediRig", arm_data)
bpy.context.scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
for name, h, t, parent, deform in BONES:
    eb = arm_data.edit_bones.new(name)
    eb.head, eb.tail = Vector(h), Vector(t)
    eb.use_deform = deform
    if parent:
        eb.parent = arm_data.edit_bones[parent]
        eb.use_connect = False
bpy.ops.object.mode_set(mode='OBJECT')

# ---------------- ağırlıklar ----------------
co = np.array([v.co for v in mesh.data.vertices], dtype=np.float64)
x, y, z = co[:, 0], co[:, 1], co[:, 2]
N = len(co)


def ss(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


W = {}
rest = np.ones(N)


def take(name, w):
    """kalan paydan w oranında al"""
    global rest
    got = rest * np.clip(w, 0, 1)
    W[name] = W.get(name, 0) + got
    rest = rest - got


# kulaklar
for side, (bx, by, bz) in (("L", (0.30, 0.13, 0.80)), ("R", (0.25, -0.15, 0.80))):
    take(f"ear_{side}", ss(0.785, 0.815, z) * (1 - ss(0.07, 0.10, np.hypot(x - bx, y - by))))

# kafa: boyun düzleminin üstü (A=(0.08, 0.58) ve B=(0.40, 0.44) noktalarından geçen, xz'de)
A, B = np.array([0.08, 0.58]), np.array([0.40, 0.44])
n = np.array([-(B[1] - A[1]), B[0] - A[0]]); n /= np.linalg.norm(n)
sd = (x - A[0]) * n[0] + (z - A[1]) * n[1]
take("head", ss(-0.025, 0.025, sd) * ss(-0.02, 0.06, x))

# kuyruk: eğriye uzaklık + eğri boyunca konum
T = np.array(TAIL)
seg_len = np.linalg.norm(T[1:] - T[:-1], axis=1)
cum = np.concatenate([[0], np.cumsum(seg_len)])
best_d = np.full(N, 1e9)
best_s = np.zeros(N)
for i in range(len(T) - 1):
    a, b = T[i], T[i + 1]
    ab = b - a
    t = np.clip(((co - a) @ ab) / (ab @ ab), 0, 1)
    d = np.linalg.norm(co - (a + t[:, None] * ab), axis=1)
    better = d < best_d
    best_d[better] = d[better]
    best_s[better] = cum[i] + t[better] * seg_len[i]
# kuyruk tüylü: yüzeyi eksenden ~0.065-0.10 uzakta. Kökte gövdeye değdiği için dar, yukarıda geniş.
r_in = 0.06 + 0.04 * ss(0.03, 0.12, best_s)
tail_w = (1 - ss(r_in, r_in + 0.03, best_d)) * ss(0.0, 0.035, best_s) * ss(-0.28, -0.32, x)
tail_bones = np.zeros((N, 5))
for j in range(5):
    lo = ss(cum[j] - 0.02, cum[j] + 0.02, best_s) if j > 0 else np.ones(N)
    hi = 1 - ss(cum[j + 1] - 0.02, cum[j + 1] + 0.02, best_s) if j < 4 else np.ones(N)
    tail_bones[:, j] = lo * hi
tail_bones /= np.maximum(tail_bones.sum(1, keepdims=True), 1e-6)
got = rest * tail_w
for j in range(5):
    W[f"tail_{j + 1}"] = got * tail_bones[:, j]
rest = rest - got

# bacaklar
for k, joints in LEGS.items():
    J = np.array(joints)
    zt = 0.25 if k[0] == "F" else 0.31          # bu yükseklikten yukarısı gövde
    # yükseklikteki eksen noktası (üst eklemden bileğe, z'ye göre doğrusal)
    zs, xs, ys = J[:3, 2][::-1], J[:3, 0][::-1], J[:3, 1][::-1]
    axx, axy = np.interp(z, zs, xs), np.interp(z, zs, ys)
    d = np.hypot(x - axx, y - axy)
    # pati: bilekten parmağa uzanan kısım (yere yakın)
    a, b = J[2], J[3]
    ab = b - a
    t = np.clip(((co - a) @ ab) / (ab @ ab), 0, 1)
    d_paw = np.linalg.norm(co - (a + t[:, None] * ab), axis=1)
    d = np.where(z < 0.08, np.minimum(d, d_paw), d)
    w = (1 - ss(0.065, 0.09, d)) * (1 - ss(zt - 0.05, zt + 0.03, z))
    got = rest * w
    knee_z, ankle_z = J[1, 2], J[2, 2]
    w_paw = 1 - ss(ankle_z - 0.01, ankle_z + 0.025, z)
    w_up = ss(knee_z - 0.03, knee_z + 0.03, z)
    w_low = np.clip(1 - w_paw - w_up, 0, 1)
    s = w_paw + w_up + w_low
    W[f"paw_{k}"] = got * w_paw / s
    W[f"lower_{k}"] = got * w_low / s
    W[f"upper_{k}"] = got * w_up / s
    rest = rest - got

# gövde: kalça ↔ göğüs
w_chest = ss(-0.12, 0.06, x)
W["chest"] = W.get("chest", 0) + rest * w_chest
W["hips"] = W.get("hips", 0) + rest * (1 - w_chest)

total = sum(W.values())
print("weight sum min/max", float(total.min()), float(total.max()))
for name, w in W.items():
    vg = mesh.vertex_groups.new(name=name)
    idx = np.nonzero(w > 0.003)[0]
    for i in idx:
        vg.add([int(i)], float(w[i]), 'REPLACE')
    print(f"  {name:10s} verts {len(idx):6d}")

mod = mesh.modifiers.new("Armature", 'ARMATURE')
mod.object = arm
mesh.parent = arm
bpy.ops.wm.save_as_mainfile(filepath=out_blend)
print("ok", out_blend)
