"""
4. adım (Blender): boyanmış dokuyla uygulamaya girecek hafif GLB'yi yazar.

Malzeme sadeleşir: yalnızca renk dokusu (pürüzlülük 1, metal 0, normal haritası yok);
çizgi film gölgelemesi uygulamada yapılacak. Doku JPEG olarak gömülür.

Kullanım:
  blender -b <çalışma_klasörü>/kedi_rig.blend -P tools/cat3d/export_glb.py -- <kedi_base.png> <çıktı.glb> [doku=1024]
"""
import os
import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1:]
tex, out = os.path.abspath(argv[0]), os.path.abspath(argv[1])
size = int(argv[2]) if len(argv) > 2 else 1024

o = bpy.data.objects["Kedi"]
img = bpy.data.images.load(tex, check_existing=False)
img.name = "kedi_renk"
img.scale(size, size)

mat = bpy.data.materials.new("KediMat")
mat.use_nodes = True
nt = mat.node_tree
bsdf = nt.nodes["Principled BSDF"]
bsdf.inputs["Metallic"].default_value = 0.0
bsdf.inputs["Roughness"].default_value = 1.0
bsdf.inputs["Specular"].default_value = 0.0
tn = nt.nodes.new('ShaderNodeTexImage')
tn.image = img
nt.links.new(tn.outputs["Color"], bsdf.inputs["Base Color"])
o.data.materials.clear()
o.data.materials.append(mat)

bpy.ops.object.select_all(action='DESELECT')
o.select_set(True)
rig = bpy.data.objects.get("KediRig")      # rig_mesh.py çalıştıysa iskelet de gider
if rig:
    rig.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=out, export_format='GLB', use_selection=True,
    export_image_format='JPEG', export_materials='EXPORT',
    export_texcoords=True, export_normals=True, export_yup=True,
    export_skins=True, export_all_influences=False, export_animations=False,
)
print("exported", out)

# kapalı göz dokusu (paint_texture.py üretir): aynı boyutta JPEG olarak GLB'nin yanına
closed = os.path.join(os.path.dirname(tex), "kedi_base_closed.png")
if os.path.exists(closed):
    ci = bpy.data.images.load(closed, check_existing=False)
    ci.scale(size, size)
    sc = bpy.context.scene
    sc.render.image_settings.file_format, sc.render.image_settings.quality = 'JPEG', 90
    # save_render sahnenin renk yönetimini uygular; Filmic renkleri soldurur
    sc.view_settings.view_transform, sc.view_settings.look = 'Standard', 'None'
    sc.view_settings.exposure, sc.view_settings.gamma = 0.0, 1.0
    dst = os.path.join(os.path.dirname(out), "kedi_goz_kapali.jpg")
    ci.save_render(dst, scene=sc)
    print("exported", dst)
