"""Двор на Ранчо из самой игры: камера подлетает к месту, где встанет персонаж из записи пользователя.
Сам персонаж здесь не рисуется: в track.json лежит, где в каждом кадре его ступни и какого он роста."""
import json
import math
import os

import bpy
from bpy_extras.object_utils import world_to_camera_view as see
from mathutils import Vector

import kit

FEET = Vector((-7.06, 11.7, 19.95))  # место на асфальте: лужи вокруг него раздвинуты
AXIS = Vector((-2.94, -1.7, 0)).normalized()  # от персонажа к камере
SIDE = Vector((-AXIS.y, AXIS.x, 0))
NEON = 7.0  # яркость трубки: середина почти белая, цвет держат ореол и отсветы
TALL = 1.86
COME = 1.7  # секунд на подлёт


def build(p):
    bpy.ops.wm.open_mainfile(filepath=p['blend'])
    s = bpy.context.scene
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'OPTIX'
    prefs.get_devices()
    gpu = any(d.type == 'OPTIX' for d in prefs.devices)
    for d in prefs.devices:
        d.use = d.type == 'OPTIX'
    s.cycles.device = 'GPU' if gpu else 'CPU'
    s.cycles.samples, s.cycles.adaptive_threshold = p['samples'], 0.02
    s.cycles.use_denoising, s.cycles.denoiser, s.cycles.denoising_use_gpu = True, 'OPENIMAGEDENOISE', gpu
    s.cycles.use_light_tree, s.cycles.use_auto_tile = False, False  # с деревом источников кадр в полтора раза дольше, а картинка та же
    s.cycles.transparent_max_bounces = 8
    s.render.use_persistent_data = True
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = p['width'], p['height'], 100
    s.render.fps = p['fps']
    s.frame_start, s.frame_end = 0, p['frames'] - 1
    s.render.use_motion_blur, s.render.motion_blur_shutter = True, 0.4
    s.render.image_settings.file_format, s.render.image_settings.color_depth, s.render.image_settings.compression = 'PNG', '8', 5
    s.render.dither_intensity = 1.0
    s.view_settings.exposure += 0.35

    cam = s.camera
    cam.animation_data_clear()
    lens = cam.data
    # сколько метров высоты видно на расстоянии 1 м: у вертикального кадра больше
    high = lens.sensor_width / lens.lens * min(1.0, p['height'] / p['width'])
    near = TALL / (high * (0.6 if p['height'] > p['width'] else 0.74))
    word = p['title'].strip()
    if word:
        sign(p, word, near, high)
    lens.dof.use_dof, lens.dof.aperture_fstop = True, 2.8
    track = []
    for f in range(p['frames']):
        t = f / p['fps']
        far = (1 - min(1.0, t / COME)) ** 3  # быстро подлетает и мягко встаёт
        creep = 0.05 * near * (1 - math.exp(-t / 4))  # дальше еле заметный наезд: кадр не должен застыть
        dist = near * 1.03 - creep + 7.5 * far
        pos = FEET + AXIS * dist + SIDE * (2.6 * far - 0.12 + 0.05 * t) + Vector((0, 0, 1.12 + 1.5 * far))
        look = FEET + Vector((0, 0, TALL * 0.56 + 0.9 * far))
        cam.location, cam.rotation_mode = pos, 'XYZ'
        cam.rotation_euler = (look - pos).to_track_quat('-Z', 'Y').to_euler('XYZ', cam.rotation_euler)
        lens.dof.focus_distance = (FEET + Vector((0, 0, 1.1)) - pos).length
        for own, key in ((cam, 'location'), (cam, 'rotation_euler'), (lens.dof, 'focus_distance')):
            own.keyframe_insert(key, frame=f)
        bpy.context.view_layer.update()
        a, b = see(s, cam, FEET), see(s, cam, FEET + Vector((0, 0, TALL)))
        track.append([round(v, 5) for v in (t, a.x, 1 - a.y, b.y - a.y)])
    with open(os.path.join(p['out'], 'track.json'), 'w') as out:
        json.dump(track, out)
    return [(0, cam)]


def sign(p, word, near, high):
    """Неоновая вывеска на двух стойках за спиной: в конце подлёта она прямо над головой персонажа"""
    s = bpy.context.scene
    back = 3.9
    dist = near + back
    wide = high * dist * p['width'] / p['height']  # сколько метров ширины видно на этом расстоянии
    turn = math.atan2(AXIS.y, AXIS.x) + math.pi / 2
    neon = kit.glow('неон', (1.0, 0.3, 0.02), 1.0, False)
    steel = bpy.data.materials.new('сталь')
    steel.use_nodes = True
    b = next(n for n in steel.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (0.02, 0.02, 0.022, 1)
    b.inputs['Metallic'].default_value, b.inputs['Roughness'].default_value = 0.9, 0.35
    body = bpy.data.materials.new('короб')
    body.use_nodes = True
    b = next(n for n in body.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (0.05, 0.012, 0.01, 1)
    b.inputs['Roughness'].default_value = 0.38
    t = kit.text(word, p['font'], 1.0, 0.16, 0.012, [body, steel, steel], (0, 0, 0), turn, 1.1)
    xs, ys = [v.co.x for v in t.data.vertices], [v.co.y for v in t.data.vertices]
    k = min(wide * 0.8 / (max(xs) - min(xs)), 0.95 / (max(ys) - min(ys)), 6.5 / (max(xs) - min(xs)))
    w, h = (max(xs) - min(xs)) * k, (max(ys) - min(ys)) * k
    for v in t.data.vertices:
        v.co.x -= (max(xs) + min(xs)) / 2
    t.scale = (k, k, 1)
    tube = pipe(word, p['font'], neon, (max(xs) + min(xs)) / 2, 0.021 / k)
    tube.rotation_euler, tube.scale = t.rotation_euler, (k, k, k)
    # над головой: луч из камеры через макушку, плюс запас
    base = 1.12 + (TALL - 1.12) / near * dist + 0.16
    spot = FEET - AXIS * back
    t.location = spot + Vector((0, 0, base))
    tube.location = t.location + AXIS * 0.115
    across = Vector((math.cos(turn), math.sin(turn), 0))
    for x, size, z in ((-w * 0.36, (0.07, 0.07, base), base / 2), (w * 0.36, (0.07, 0.07, base), base / 2), (0, (w * 1.02, 0.07, 0.06), base - 0.05)):
        bpy.ops.mesh.primitive_cube_add(size=1, location=spot + across * x - AXIS * 0.06 + Vector((0, 0, z)), rotation=(0, 0, turn))
        o = bpy.context.object
        o.scale = size
        o.data.materials.append(steel)
    # вывеска светит на двор и на асфальт перед собой
    d = bpy.data.lights.new('свет вывески', 'AREA')
    d.shape, d.size, d.size_y, d.color = 'RECTANGLE', w, h, (1.0, 0.55, 0.16)
    lamp = bpy.data.objects.new('свет вывески', d)
    s.collection.objects.link(lamp)
    lamp.location = spot + AXIS * 0.25 + Vector((0, 0, base + h / 2))
    lamp.rotation_euler = (AXIS + Vector((0, 0, -0.75))).to_track_quat('-Z', 'Y').to_euler()
    lamp.visible_camera = lamp.visible_glossy = False
    # загорается не сразу: два раза мигнула и держится
    bpy.context.preferences.edit.keyframe_new_interpolation_type = 'LINEAR'
    slot = next(n for n in neon.node_tree.nodes if n.type == 'EMISSION').inputs['Strength']
    for sec, v in ((0, 0.005), (0.45, 0.005), (0.47, 0.7), (0.53, 0.06), (0.66, 0.06), (0.68, 1.0), (0.74, 0.35), (0.82, 1.0)):
        f = sec * p['fps']  # без округления: при 30 к/с соседние вспышки попали бы в один кадр
        slot.default_value = NEON * v
        slot.keyframe_insert('default_value', frame=f)
        d.energy = 120 * v
        d.keyframe_insert('energy', frame=f)
    kit.bloom(0.35, 0.5, 1.2)


def pipe(word, font, mat, middle, thick, inset=0.035):
    """Неоновая трубка по контуру букв, чуть внутрь от края короба"""
    c = bpy.data.curves.new('контур', 'FONT')
    c.body, c.size, c.fill_mode, c.resolution_u = word, 1.0, 'NONE', 6
    c.align_x, c.space_character, c.font = 'CENTER', 1.1, bpy.data.fonts.load(font, check_existing=True)
    tmp = bpy.data.objects.new('контур', c)
    bpy.context.scene.collection.objects.link(tmp)
    bpy.context.view_layer.update()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(tmp)
    after = {e.vertices[0]: e.vertices[1] for e in me.edges}
    loops, seen = [], set()
    for first in after:
        ring, v = [], first
        while v not in seen and v in after:
            seen.add(v)
            ring.append(me.vertices[v].co.xy.copy())
            v = after[v]
        ring = [a for k, a in enumerate(ring) if (a - ring[k - 1]).length > 1e-4]
        if len(ring) > 2:
            loops.append(ring)
    low = min(a.y for ring in loops for a in ring)
    area = lambda r: sum(a.cross(b) for a, b in zip(r, r[1:] + r[:1]))

    def within(q, r):
        return sum((a.y > q.y) != (b.y > q.y) and q.x < (b.x - a.x) * (q.y - a.y) / (b.y - a.y) + a.x for a, b in zip(r, r[1:] + r[:1])) % 2

    tube = bpy.data.curves.new('трубка', 'CURVE')
    tube.dimensions, tube.bevel_depth, tube.bevel_resolution = '3D', thick, 3
    for ring in loops:
        # с какой стороны контура тело буквы: у «Я» шрифты ведут его в обратную сторону, а внутри буквы лежит дырка
        hole = sum(within(ring[0], r) for r in loops if r is not ring) % 2
        inside = (1 if area(ring) > 0 else -1) * (-1 if hole else 1)
        line = tube.splines.new('POLY')
        line.points.add(len(ring) - 1)
        line.use_cyclic_u = True
        for k, a in enumerate(ring):
            d0, d1 = (a - ring[k - 1]).normalized(), (ring[(k + 1) % len(ring)] - a).normalized()
            n = Vector((-d0.y - d1.y, d0.x + d1.x)) * inside
            # на остром углу сдвиг ограничен, иначе из вершины «М» торчит шип
            far = inset / max(0.6, n.length / 2)
            q = a + n.normalized() * far if n.length > 1e-3 else a
            line.points[k].co = (q.x - middle, q.y - low, 0, 1)
    tube.materials.append(mat)
    o = bpy.data.objects.new('трубка', tube)
    bpy.context.scene.collection.objects.link(o)
    return o
