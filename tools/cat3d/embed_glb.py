"""
5. adım: kedi GLB'sini sayfanın yükleyebileceği bir JS dosyasına gömer.

Sayfa file:// üzerinden açıldığı için fetch ile dosya okunamıyor; diğer resimler
gibi (kedi-veri.js, sahne-veri.js) model de base64 olarak gömülür.

Kullanım:  python tools/cat3d/embed_glb.py [art/3d/kedi.glb]
Çıktı:     src/kedi/kedi3d-veri.js  ->  window.KEDI_3D = "<base64 GLB>"
           GLB'nin yanında kedi_goz_kapali.jpg varsa o da: window.KEDI_3D_GOZ_KAPALI = "data:image/jpeg;..."
"""
import base64
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
src = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "art" / "3d" / "kedi.glb"
out = ROOT / "src" / "kedi" / "kedi3d-veri.js"
data = src.read_bytes()
assert data[:4] == b"glTF", "GLB değil: " + str(src)
text = ("// Otomatik üretildi (tools/cat3d/embed_glb.py): 3D kedi modeli (GLB, base64)\n"
        f'window.KEDI_3D = "{base64.b64encode(data).decode("ascii")}";\n')
closed = src.parent / "kedi_goz_kapali.jpg"
if closed.exists():
    text += ("// kapalı göz dokusu (göz kırpma, uyku); GLB'deki dokuyla aynı UV düzeni\n"
             'window.KEDI_3D_GOZ_KAPALI = "data:image/jpeg;base64,'
             f'{base64.b64encode(closed.read_bytes()).decode("ascii")}";\n')
out.write_text(text, encoding="utf-8")
print(f"{src.name} ({len(data) // 1024} KB) -> {out.relative_to(ROOT)}")
