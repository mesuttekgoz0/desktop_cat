"""
1. adım (Blender): yapay zekâ GLB'sini hafifletir ve boyama için haritaları pişirir.

Ham modeli (Tripo vb.) içe aktarır, çakışık noktaları birleştirir, üçgen sayısını
düşürür (UV'ler korunur) ve her doku pikselinin 3D konumunu/normalini EXR'e pişirir.
paint_texture.py bu haritalarla kedinin neresinin neresi olduğunu bilir.

Kullanım:
  blender -b --factory-startup -P tools/cat3d/prepare_mesh.py -- <ham.glb> <çalışma_klasörü> [üçgen=30000]
Çıktılar (çalışma klasörü):
  kedi.blend    hafifletilmiş model
  ai_base.png   yapay zekânın orijinal renk dokusu
  pos.exr       UV uzayında nesne konumu (x ileri/burun, z yukarı)
  nrm.exr       UV uzayında nesne normali
"""
import os
import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1:]
src, work = argv[0], argv[1]
target = int(argv[2]) if len(argv) > 2 else 30000
RES = 2048
os.makedirs(work, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
o = [x for x in bpy.data.objects if x.type == 'MESH'][0]
o.name, o.data.name = "Kedi", "KediMesh"
bpy.context.view_layer.objects.active = o
o.select_set(True)

bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.remove_doubles(threshold=0.0005)
bpy.ops.object.mode_set(mode='OBJECT')
n0 = len(o.data.polygons)
m = o.modifiers.new("dec", 'DECIMATE')
m.decimate_type, m.ratio, m.use_collapse_triangulate = 'COLLAPSE', min(1.0, target / n0), True
bpy.ops.object.modifier_apply(modifier=m.name)
bpy.ops.object.shade_smooth()
print(f"faces {n0} -> {len(o.data.polygons)}")

# orijinal renk dokusunu dışarı yaz
mat = o.data.materials[0]
for n in mat.node_tree.nodes:
    if n.type == 'TEX_IMAGE' and n.image and n.image.colorspace_settings.name == 'sRGB':
        n.image.name = "kedi_base"
        n.image.filepath_raw = os.path.join(work, "ai_base.png")
        n.image.file_format = 'PNG'
        n.image.save()

# konum ve normal haritalarını pişir
sc = bpy.context.scene
sc.render.engine, sc.cycles.device, sc.cycles.samples = 'CYCLES', 'CPU', 1
sc.render.bake.margin = 6


def bake(name, wire):
    bm = bpy.data.materials.new("bake_" + name)
    bm.use_nodes = True
    nt = bm.node_tree
    nt.nodes.clear()
    out, em = nt.nodes.new('ShaderNodeOutputMaterial'), nt.nodes.new('ShaderNodeEmission')
    nt.links.new(em.outputs[0], out.inputs[0])
    wire(nt, em)
    img = bpy.data.images.new(name, RES, RES, alpha=True, float_buffer=True)
    tn = nt.nodes.new('ShaderNodeTexImage')
    tn.image = img
    nt.nodes.active = tn
    o.data.materials[0] = bm
    bpy.ops.object.bake(type='EMIT')
    img.filepath_raw, img.file_format = os.path.join(work, name + ".exr"), 'OPEN_EXR'
    img.save()
    o.data.materials[0] = mat
    bpy.data.materials.remove(bm)
    print("baked", name)


def pos(nt, em):
    nt.links.new(nt.nodes.new('ShaderNodeTexCoord').outputs['Object'], em.inputs['Color'])


def nrm(nt, em):
    g = nt.nodes.new('ShaderNodeNewGeometry')
    vt = nt.nodes.new('ShaderNodeVectorTransform')
    vt.vector_type, vt.convert_from, vt.convert_to = 'NORMAL', 'WORLD', 'OBJECT'
    nt.links.new(g.outputs['Normal'], vt.inputs[0])
    nt.links.new(vt.outputs[0], em.inputs['Color'])


bake("pos", pos)
bake("nrm", nrm)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(work, "kedi.blend"))
print("ok", work)
