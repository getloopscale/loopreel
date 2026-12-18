"""Renders one scene object to a PNG in Blender, from a JSON description.

Run as: blender -b --factory-startup --python object.py -- object.json out.png

The JSON follows sceneObjectSchema in src/shared/scene-object.ts and was validated there. This
script reads only numbers and names from it; it never evaluates anything in it. The studio (floor,
curved backdrop, four softboxes, a 76 mm portrait camera) is the one of the LoopScale film's lamp.
"""

import json
import sys
from math import cos, pi, sin

import bpy
from mathutils import Vector

LATHE_SEGMENTS = 192


def fail(message):
    print(f"object.py: {message}", file=sys.stderr)
    sys.exit(2)


def material(name, spec):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*spec["color"], 1)
    bsdf.inputs["Roughness"].default_value = spec["roughness"]
    bsdf.inputs["Metallic"].default_value = spec["metallic"]
    bsdf.inputs["Coat Weight"].default_value = spec["coat"]
    bsdf.inputs["Coat Roughness"].default_value = 0.19
    emission = spec.get("emission")
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*emission["color"], 1)
        bsdf.inputs["Emission Strength"].default_value = emission["strength"]
    return mat


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def lathe(i, part, mats):
    profile = part["profile"]
    verts, faces = [], []
    for radius, z in profile:
        for j in range(LATHE_SEGMENTS):
            a = 2 * pi * j / LATHE_SEGMENTS
            verts.append((radius * cos(a), radius * sin(a), z))
    for k in range(len(profile) - 1):
        for j in range(LATHE_SEGMENTS):
            a = k * LATHE_SEGMENTS + j
            b = k * LATHE_SEGMENTS + (j + 1) % LATHE_SEGMENTS
            faces.append((a, b, b + LATHE_SEGMENTS, a + LATHE_SEGMENTS))
    mesh = bpy.data.meshes.new(f"lathe-{i}")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    mesh.materials.append(mats[part["material"]])
    second = part.get("second")
    if second:
        mesh.materials.append(mats[second["material"]])
    for polygon in mesh.polygons:
        polygon.use_smooth = True
        if second and polygon.index // LATHE_SEGMENTS >= second["fromSegment"]:
            polygon.material_index = 1
    link(bpy.data.objects.new(f"lathe-{i}", mesh))


def cylinder(i, part, mats):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=128, radius=part["radius"], depth=part["height"], location=tuple(part["at"])
    )
    obj = bpy.context.object
    obj.name = f"cylinder-{i}"
    obj.data.materials.append(mats[part["material"]])
    if part["bevel"] > 0:
        bevel = obj.modifiers.new("round", "BEVEL")
        bevel.width = part["bevel"]
        bevel.segments = 6
    for polygon in obj.data.polygons:
        polygon.use_smooth = len(polygon.vertices) == 4
    obj.modifiers.new("normals", "WEIGHTED_NORMAL")


def sphere(i, part, mats):
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=128, ring_count=64, radius=part["radius"], location=tuple(part["at"])
    )
    obj = bpy.context.object
    obj.name = f"sphere-{i}"
    obj.scale = tuple(part["scale"])
    obj.data.materials.append(mats[part["material"]])
    bpy.ops.object.shade_smooth()


def tube(i, part, mats):
    curve = bpy.data.curves.new(f"tube-{i}", "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = part["radius"]
    curve.bevel_resolution = 4
    curve.resolution_u = 32
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(part["points"]) - 1)
    for n, co in enumerate(part["points"]):
        point = spline.bezier_points[n]
        point.co = co
        point.handle_left_type = point.handle_right_type = "AUTO"
    obj = link(bpy.data.objects.new(f"tube-{i}", curve))
    obj.data.materials.append(mats[part["material"]])


def studio(floor_rgb):
    floor = material("floor", {"color": floor_rgb, "roughness": 0.83, "metallic": 0, "coat": 0})
    bpy.ops.mesh.primitive_plane_add(size=1000, location=(0, 0, -0.001))
    bpy.context.object.data.materials.append(floor)
    bpy.ops.mesh.primitive_plane_add(size=1000, location=(0, 24, 0), rotation=(pi / 2, 0, 0))
    bpy.context.object.data.materials.append(floor)
    # A curved backdrop, so the floor meets the wall with no line.
    curve = (
        [(1.8, -0.008)]
        + [(3 + 4 * sin(i * pi / 112), 4 - 4 * cos(i * pi / 112)) for i in range(57)]
        + [(7, 15)]
    )
    verts, faces = [], []
    for i, (y, z) in enumerate(curve):
        verts.extend([(-20, y, z), (20, y, z)])
        if i >= 1:
            faces.append((i * 2 - 2, i * 2 - 1, i * 2 + 1, i * 2))
    mesh = bpy.data.meshes.new("cyclorama")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    for polygon in mesh.polygons:
        polygon.use_smooth = True
    link(bpy.data.objects.new("cyclorama", mesh)).data.materials.append(floor)
    for position, aim, size, watts, color, height in [
        ((-4, -4, 6.6), (0, 0, 1.7), 3.3, 570, (1, 0.94, 0.86), 5),
        ((4.1, 0.3, 4), (0, 0, 1.85), 1.15, 160, (1, 0.9, 0.81), 4.6),
        ((-0.1, 3.8, 5.8), (0, 0, 2.0), 4.2, 210, (1, 0.87, 0.74), 2),
        ((-4, -3, 6), (0, 0, 1), 0.45, 300, (1, 0.94, 0.87), 0.45),
    ]:
        light = bpy.data.lights.new("softbox", "AREA")
        light.energy = watts
        light.color = color
        light.shape = "RECTANGLE"
        light.size = size
        light.size_y = height
        obj = link(bpy.data.objects.new("softbox", light))
        obj.location = position
        obj.rotation_euler = (Vector(aim) - Vector(position)).to_track_quat("-Z", "Y").to_euler()


def main():
    try:
        source, output = sys.argv[sys.argv.index("--") + 1 :][:2]
    except ValueError:
        fail("usage: blender -b --python object.py -- object.json out.png")
    with open(source, encoding="utf-8") as f:
        spec = json.load(f)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = spec["samples"]
    scene.cycles.max_bounces = 5
    scene.cycles.use_denoising = False
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.035
    scene.cycles.seed = 0
    scene.render.resolution_x = spec["width"]
    scene.render.resolution_y = spec["height"]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.world = bpy.data.worlds.new("studio")
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes["Background"]
    background.inputs[0].default_value = (0.68, 0.68, 0.65, 1)
    background.inputs[1].default_value = 0.51

    mats = {name: material(name, m) for name, m in spec["materials"].items()}
    build = {"lathe": lathe, "cylinder": cylinder, "sphere": sphere, "tube": tube}
    for i, part in enumerate(spec["parts"]):
        if part["kind"] not in build:
            fail(f"part {i} is a {part['kind']!r}, which this script cannot build")
        build[part["kind"]](i, part, mats)
    studio(spec["floor"])

    lens = bpy.data.cameras.new("camera")
    lens.lens = spec["camera"]["lens"]
    camera = link(bpy.data.objects.new("camera", lens))
    camera.location = spec["camera"]["position"]
    camera.rotation_euler = (
        (Vector(spec["camera"]["target"]) - Vector(spec["camera"]["position"]))
        .to_track_quat("-Z", "Y")
        .to_euler()
    )
    scene.camera = camera
    scene.render.filepath = output
    bpy.ops.render.render(write_still=True)


main()
