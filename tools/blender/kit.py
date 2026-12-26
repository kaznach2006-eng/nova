# Набор для объёмных сцен Nova в Blender: материалы с туманом, город, буквы, пролёт камеры, рендер.
# Запускает Blender без окна (см. render.py); настройки пользователя не читаются и не меняются.
import math
import random
import textwrap

import bmesh
import bpy
from mathutils import Matrix, Vector


# ---------- математика узлов: пишем формулой, а не десятками проводов ----------
class V:
    """Выход узла, с которым можно считать как с числом."""

    def __init__(self, nt, sock):
        self.nt, self.s = nt, sock

    def _op(self, op, *rest, clamp=False):
        n = self.nt.nodes.new('ShaderNodeMath')
        n.operation, n.use_clamp = op, clamp
        for i, a in enumerate((self, *rest)):
            if isinstance(a, V):
                self.nt.links.new(a.s, n.inputs[i])
            else:
                n.inputs[i].default_value = a
        return V(self.nt, n.outputs[0])

    def __add__(self, o): return self._op('ADD', o)
    __radd__ = __add__
    def __mul__(self, o): return self._op('MULTIPLY', o)
    __rmul__ = __mul__
    def __sub__(self, o): return self._op('SUBTRACT', o)
    def __rsub__(self, o): return (self * -1) + o
    def __truediv__(self, o): return self._op('DIVIDE', o)
    def floor(self): return self._op('FLOOR')
    def fract(self): return self._op('FRACT')
    def abs(self): return self._op('ABSOLUTE')
    def exp(self): return self._op('EXPONENT')
    def pow(self, o): return self._op('POWER', o)
    def gt(self, o): return self._op('GREATER_THAN', o)
    def lt(self, o): return self._op('LESS_THAN', o)
    def max(self, o): return self._op('MAXIMUM', o)
    def min(self, o): return self._op('MINIMUM', o)
    def sat(self): return self._op('ADD', 0.0, clamp=True)
    def smooth(self, a, b): return self._op('SMOOTH_MIN', a, b)

    def ramp(self, a, b):
        """0 при a, 1 при b, плавно"""
        n = self.nt.nodes.new('ShaderNodeMapRange')
        n.interpolation_type = 'SMOOTHSTEP'
        self.nt.links.new(self.s, n.inputs['Value'])
        n.inputs['From Min'].default_value, n.inputs['From Max'].default_value = a, b
        return V(self.nt, n.outputs['Result'])


class Mat:
    """Материал: формулы + узлы. Туман добавляется в конце сам."""

    def __init__(self, name):
        self.m = bpy.data.materials.new(name)
        self.m.use_nodes = True
        self.nt = self.m.node_tree
        self.nt.nodes.clear()
        self.m.cycles.emission_sampling = 'NONE'  # окон тысячи: считать каждое источником света дорого и шумно

    def node(self, kind, **inputs):
        n = self.nt.nodes.new(kind)
        for k, v in inputs.items():
            self.put(n.inputs[k.replace('_', ' ')], v)
        return n

    def put(self, sock, v):
        if isinstance(v, V):
            self.nt.links.new(v.s, sock)
        elif hasattr(v, 'is_output'):
            self.nt.links.new(v, sock)
        else:
            sock.default_value = v

    def v(self, sock): return V(self.nt, sock)

    def xyz(self, sock):
        n = self.nt.nodes.new('ShaderNodeSeparateXYZ')
        self.nt.links.new(sock, n.inputs[0])
        return [V(self.nt, o) for o in n.outputs]

    def vec(self, x, y, z=0.0):
        n = self.nt.nodes.new('ShaderNodeCombineXYZ')
        for s, a in zip(n.inputs, (x, y, z)):
            self.put(s, a)
        return n.outputs[0]

    def noise(self, vec, scale=1.0, detail=3.0, rough=0.55):
        n = self.node('ShaderNodeTexNoise', Vector=vec, Scale=scale, Detail=detail, Roughness=rough)
        return V(self.nt, n.outputs[0])

    def rnd(self, vec, w=0.0):
        n = self.nt.nodes.new('ShaderNodeTexWhiteNoise')
        n.noise_dimensions = '4D'
        self.put(n.inputs['Vector'], vec)
        self.put(n.inputs['W'], w)
        return V(self.nt, n.outputs['Value'])

    def mix(self, fac, a, b):
        n = self.nt.nodes.new('ShaderNodeMix')
        n.data_type = 'RGBA'
        self.put(n.inputs[0], fac)
        cols = [i for i in n.inputs if i.type == 'RGBA']
        for s, c in zip(cols, (a, b)):
            self.put(s, (*c, 1) if isinstance(c, tuple) and len(c) == 3 else c)
        return next(o for o in n.outputs if o.type == 'RGBA')

    def scale(self, col, k):
        n = self.nt.nodes.new('ShaderNodeVectorMath')
        n.operation = 'SCALE'
        self.put(n.inputs[0], col[:3] if isinstance(col, tuple) else col)
        self.put(n.inputs['Scale'], k)
        return n.outputs[0]

    def pbr(self, color, rough=0.6, metal=0.0, emit=None, emit_k=0.0, spec=0.5, coat=0.0, normal=None):
        n = self.nt.nodes.new('ShaderNodeBsdfPrincipled')
        rgba = lambda c: (*c, 1) if isinstance(c, tuple) and len(c) == 3 else c
        self.put(n.inputs['Base Color'], rgba(color))
        self.put(n.inputs['Roughness'], rough)
        self.put(n.inputs['Metallic'], metal)
        self.put(n.inputs['Specular IOR Level'], spec)
        self.put(n.inputs['Coat Weight'], coat)
        if emit is not None:
            self.put(n.inputs['Emission Color'], rgba(emit))
            self.put(n.inputs['Emission Strength'], emit_k)
        if normal is not None:
            self.put(n.inputs['Normal'], normal)
        return n.outputs[0]

    def bump(self, h, strength=0.3, dist=0.1):
        n = self.node('ShaderNodeBump', Height=h, Strength=strength, Distance=dist)
        return n.outputs[0]

    def done(self, shader, fog=True):
        out = self.nt.nodes.new('ShaderNodeOutputMaterial')
        if fog and FOG:
            shader = self._fog(shader)
        self.nt.links.new(shader, out.inputs['Surface'])
        return self.m

    def _fog(self, shader):
        """Туман считается от расстояния до камеры: чисто и без шума, в отличие от настоящего объёма"""
        pos = self.xyz(self.nt.nodes.new('ShaderNodeNewGeometry').outputs['Position'])
        dist = V(self.nt, self.nt.nodes.new('ShaderNodeCameraData').outputs['View Distance'])
        low = (pos[2].max(0.0) * (-1.0 / FOG['height'])).exp()
        fac = (1 - (dist * (low * FOG['low'] + FOG['high']) * -1).exp()).sat()
        lp = self.nt.nodes.new('ShaderNodeLightPath')
        fac = fac * V(self.nt, lp.outputs['Is Camera Ray'])
        col = self.mix(pos[2].ramp(0, FOG['height'] * 2.2), FOG['warm'], FOG['cold'])
        e = self.node('ShaderNodeEmission', Color=col, Strength=1.0)
        m = self.nt.nodes.new('ShaderNodeMixShader')
        self.put(m.inputs[0], fac)
        self.nt.links.new(shader, m.inputs[1])
        self.nt.links.new(e.outputs[0], m.inputs[2])
        return m.outputs[0]


FOG = {}


def fog(low, high, height, warm, cold):
    FOG.update(low=low, high=high, height=height, warm=warm, cold=cold)


def glow(name, color, k, fog=True):
    m = Mat(name)
    return m.done(m.node('ShaderNodeEmission', Color=(*color, 1), Strength=k).outputs[0], fog)


# ---------- геометрия ----------
def obj(name, mesh, mat=None, loc=(0, 0, 0), rot=0.0, scale=(1, 1, 1)):
    o = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(o)
    o.location, o.rotation_euler, o.scale = loc, (0, 0, rot), scale
    if mat and not mesh.materials:
        mesh.materials.append(mat)
    return o


class Build:
    """Сетка из коробок и цилиндров; материал — номером"""

    def __init__(self):
        self.bm = bmesh.new()

    def box(self, x, y, z, w, d, h, mat=0, bevel=0.0):
        """x, y — середина, z — низ"""
        r = bmesh.ops.create_cube(self.bm, size=1)
        bmesh.ops.transform(self.bm, matrix=Matrix.Translation((x, y, z + h / 2)) @ Matrix.Diagonal((w, d, h, 1)), verts=r['verts'])
        faces = {f for v in r['verts'] for f in v.link_faces}
        if bevel:
            edges = {e for v in r['verts'] for e in v.link_edges}
            b = bmesh.ops.bevel(self.bm, geom=list(edges), offset=bevel, segments=2, affect='EDGES', profile=0.6)
            faces = {f for f in faces if f.is_valid} | set(b['faces'])
        for f in faces:
            f.material_index = mat

    def tube(self, x, y, z, r, h, mat=0, seg=12, r2=None):
        g = bmesh.ops.create_cone(self.bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
        bmesh.ops.translate(self.bm, vec=(x, y, z + h / 2), verts=g['verts'])
        for f in {f for v in g['verts'] for f in v.link_faces}:
            f.material_index = mat

    def ball(self, x, y, z, r, mat=0, sub=1):
        g = bmesh.ops.create_icosphere(self.bm, subdivisions=sub, radius=r)
        bmesh.ops.translate(self.bm, vec=(x, y, z), verts=g['verts'])
        for f in {f for v in g['verts'] for f in v.link_faces}:
            f.material_index = mat

    def mesh(self, name, mats):
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in mats:
            me.materials.append(m)
        return me


def specks(name, points, mat):
    """Тысячи мелких точек одной сеткой: [(x, y, z, радиус)], каждая — октаэдр"""
    v, f = [], []
    for x, y, z, r in points:
        n = len(v)
        v += [(x + r, y, z), (x - r, y, z), (x, y + r, z), (x, y - r, z), (x, y, z + r), (x, y, z - r)]
        f += [(n + a, n + b, n + c) for a, b, c in ((0, 2, 4), (2, 1, 4), (1, 3, 4), (3, 0, 4), (2, 0, 5), (1, 2, 5), (3, 1, 5), (0, 3, 5))]
    me = bpy.data.meshes.new(name)
    me.from_pydata(v, [], f)
    me.materials.append(mat)
    return me


def lamp(kind, loc, color, watt, size=0.3, target=None, angle=None):
    d = bpy.data.lights.new('свет', kind)
    d.color, d.energy = color, watt
    if kind == 'AREA':
        d.size = size
    elif kind != 'SUN':
        d.shadow_soft_size = size
    if angle and kind == 'SPOT':
        d.spot_size, d.spot_blend = math.radians(angle), 0.6
    o = bpy.data.objects.new('свет', d)
    o.location = loc
    if target is not None:
        o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(o)
    return o


def text(body, font, size, depth, bevel, mats, loc, rot=0.0, spacing=1.0):
    """Объёмная надпись, стоит на земле лицом к −Y. mats: лицо, бок, фаска"""
    c = bpy.data.curves.new('буквы', 'FONT')
    c.body, c.size, c.extrude, c.bevel_depth, c.bevel_resolution = body, size, depth / 2, bevel, 3
    c.align_x, c.space_character = 'CENTER', spacing
    c.font = bpy.data.fonts.load(font)
    tmp = bpy.data.objects.new('буквы', c)
    bpy.context.scene.collection.objects.link(tmp)
    bpy.context.view_layer.update()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(tmp)
    me.materials.clear()
    for m in mats:
        me.materials.append(m)
    for p in me.polygons:
        n = p.normal
        p.material_index = 0 if n.z > 0.95 else 1 if abs(n.z) < 0.15 else 2
    low = min(v.co.y for v in me.vertices)
    for v in me.vertices:
        v.co.y -= low
    me.update()
    o = obj('буквы', me, None, loc)
    o.rotation_euler = (math.pi / 2, 0, rot)
    return o


# ---------- камера ----------
def spline(points, u):
    """Кривая Катмулла — Рома через точки [(доля времени, вектор)]"""
    ts = [p[0] for p in points]
    vs = [Vector(p[1]) for p in points]
    i = max(0, min(len(ts) - 2, next((k for k in range(len(ts) - 1) if u <= ts[k + 1]), len(ts) - 2)))
    h = ts[i + 1] - ts[i]
    f = max(0.0, min(1.0, (u - ts[i]) / h))

    def slope(k):
        if k == 0 or k == len(ts) - 1:
            a, b = (0, 1) if k == 0 else (len(ts) - 2, len(ts) - 1)
            return (vs[b] - vs[a]) / (ts[b] - ts[a])
        return (vs[k + 1] - vs[k - 1]) / (ts[k + 1] - ts[k - 1])

    a, b = slope(i) * h, slope(i + 1) * h
    f2, f3 = f * f, f * f * f
    return vs[i] * (2 * f3 - 3 * f2 + 1) + a * (f3 - 2 * f2 + f) + vs[i + 1] * (3 * f2 - 2 * f3) + b * (f3 - f2)


POSES = []  # по кадрам: место, поворот без крена, объектив — по ним фразы держатся перед камерой


def fly(path, look, lens, frames, bank=0.5, shake=0.0, fps=30, start=0):
    """Пролёт: где камера, куда смотрит, объектив — всё по ключам; крен в повороте считается сам"""
    d = bpy.data.cameras.new('камера')
    d.sensor_fit, d.sensor_width, d.clip_end = 'HORIZONTAL', 36, 4000
    o = bpy.data.objects.new('камера', d)
    bpy.context.scene.collection.objects.link(o)
    bpy.context.scene.camera = o
    o.rotation_mode = 'QUATERNION'
    prev = None
    POSES.clear()
    gap = max(1, round(fps * 0.13))
    at = lambda f: spline(path, max(0, min(1, f / (frames - 1))))
    for f in range(-1, frames + 1):
        u = max(0.0, min(1.0, f / (frames - 1)))
        t = f / fps
        p = spline(path, u)
        wob = Vector((math.sin(t * 2.3) + 0.5 * math.sin(t * 5.1 + 1), math.sin(t * 1.9 + 2) + 0.5 * math.sin(t * 4.3), math.sin(t * 2.7 + 4))) * shake
        aim = spline(look, u)
        q = (aim - p).to_track_quat('-Z', 'Y')
        a, b, c = at(f - gap), at(f), at(f + gap)
        v1, v2 = b - a, c - b
        turn = v1.x * v2.y - v1.y * v2.x
        speed = max(0.01, (v1.length + v2.length) / 2)
        flat = q.copy()
        roll = max(-0.5, min(0.5, -turn / (speed * speed) * bank * 4))
        q = q @ Matrix.Rotation(roll, 4, 'Z').to_quaternion()
        if prev and prev.dot(q) < 0:
            q.negate()
        prev = q.copy()
        o.location, o.rotation_quaternion = p + wob, q
        o.keyframe_insert('location', frame=start + f)
        o.keyframe_insert('rotation_quaternion', frame=start + f)
        d.lens = spline([(k, (v, 0, 0)) for k, v in lens], u).x
        d.keyframe_insert('lens', frame=start + f)
        POSES.append((p + wob, flat, d.lens))
    return o


def fold(body, most):
    """Разбить фразу на строки поровну, чтобы ни одно слово не повисло в одиночку"""
    best = None
    for w in range(max(6, max(map(len, body.split()))), most + 1):
        rows = textwrap.wrap(body, w, break_long_words=False)
        rag = sum((max(map(len, rows)) - len(r)) ** 2 for r in rows) / len(rows) + 6 * len(rows)
        if best is None or rag < best[0]:
            best = (rag, rows)
    return '\n'.join(best[1] if best else [body])


def phrase(body, font, cam, frames, fps, since, till, tall, near=30.0, share=0.78, start=0):
    """Объёмная фраза плывёт перед камерой с доли since до till, в конце камера пролетает сквозь буквы.
    tall — высота кадра к ширине. Город за фразой в это время не в фокусе."""
    show = bpy.data.materials.new('фраза')
    show.use_nodes = True
    nt = show.node_tree
    nt.nodes.clear()
    glow_, clear_, mix, out = (nt.nodes.new(k) for k in ('ShaderNodeEmission', 'ShaderNodeBsdfTransparent', 'ShaderNodeMixShader', 'ShaderNodeOutputMaterial'))
    glow_.inputs['Color'].default_value, glow_.inputs['Strength'].default_value = (1.0, 0.95, 0.88, 1), 3.2
    nt.links.new(clear_.outputs[0], mix.inputs[1])
    nt.links.new(glow_.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs['Surface'])
    side = show.copy()  # бока темнее лица, иначе объёма не видно
    next(n for n in side.node_tree.nodes if n.type == 'EMISSION').inputs['Strength'].default_value = 0.35
    o = text(body, font, 10, 2.2, 0.04, [show, side, side], (0, 0, 0), spacing=1.12)
    me = o.data
    for i in (0, 1):
        mid = (max(v.co[i] for v in me.vertices) + min(v.co[i] for v in me.vertices)) / 2
        for v in me.vertices:
            v.co[i] -= mid
    wide, high = me.vertices and (max(v.co.x for v in me.vertices) * 2, max(v.co.y for v in me.vertices) * 2)
    f0, f1 = round(since * (frames - 1)), round(till * (frames - 1))
    _, _, lens = POSES[(f0 + f1) // 2 + 1]
    frame_w = near * 36 / lens
    k = min(frame_w * share / wide, frame_w * tall * 0.32 / high)
    o.scale = (k, k, k)
    o.rotation_mode = 'QUATERNION'
    o.visible_shadow = o.visible_diffuse = False
    dof = cam.data.dof
    dof.use_dof = True
    rush, soft = round(fps * 0.4), round(fps * 0.6)
    mixes = [next(n for n in m.node_tree.nodes if n.type == 'MIX_SHADER').inputs[0] for m in (show, side)]
    for f in range(f0, f1 + 1):
        p, q, _ = POSES[f + 1]
        g = (f - f0) / (f1 - f0)
        d = near * (1.16 - 0.16 * g)  # медленно наезжаем
        r = max(0.0, (f - (f1 - rush)) / rush)
        d = d * (1 - r ** 3) + 1.5 * r ** 3
        up = frame_w * tall * 0.10 * (1 - r ** 3)
        o.location = p + q @ Vector((0, up, -d))
        o.location.z = max(o.location.z, high * k / 2 + 1.5)
        o.rotation_quaternion = q
        o.keyframe_insert('location', frame=start + f)
        o.keyframe_insert('rotation_quaternion', frame=start + f)
        a = min(1.0, (f - f0) / soft) * min(1.0, (f1 - f) / (rush * 0.5))
        for s in mixes:
            s.default_value = a * a * (3 - 2 * a)
            s.keyframe_insert('default_value', frame=start + f)
    for f, on in ((f0 - 1, True), (f0, False), (f1, False), (f1 + 1, True)):
        o.hide_render = on
        o.keyframe_insert('hide_render', frame=start + f)
    blur = round(fps * 0.5)
    for f, n, dist in ((f0 - blur // 2, 8.0, 200.0), (f0 + blur, 0.05, near * 1.1), (f1 - rush, 0.05, near), (f1 + blur // 2, 8.0, 200.0)):
        dof.aperture_fstop, dof.focus_distance = n, dist
        dof.keyframe_insert('aperture_fstop', frame=start + f)
        dof.keyframe_insert('focus_distance', frame=start + f)
    return o


def camera_at(shots, f):
    """shots — планы по порядку: [(первый кадр, камера)]"""
    return [c for a, c in shots if a <= f][-1]


def layout(shots, letters, frames):
    """Где фразы стоят в кадре: доли ширины и высоты, задевают ли дома — проверка без рендера"""
    from bpy_extras.object_utils import world_to_camera_view as see
    s = bpy.context.scene
    homes = []
    for o in bpy.data.objects:
        if o.name.split('.')[0] == 'дом':
            c = [o.matrix_world @ Vector(v) for v in o.bound_box]
            homes.append([(min(p[i] for p in c), max(p[i] for p in c)) for i in range(3)])
    out = []
    for name, o, f in letters:
        s.frame_set(f)
        pts = [o.matrix_world @ v.co for v in o.data.vertices]
        q = [see(s, camera_at(shots, f), p) for p in pts]
        hit = any(all(lo < p[i] < hi for i, (lo, hi) in enumerate(h)) for p in pts for h in homes)
        out.append(f"{name} кадр {f}: x {min(p.x for p in q):.2f}–{max(p.x for p in q):.2f}, y {min(p.y for p in q):.2f}–{max(p.y for p in q):.2f}, низ {min(p.z for p in pts):.1f} м{', ЗАДЕВАЕТ ДОМ' if hit else ''}")
    return out


# ---------- рендер ----------
def setup(width, height, fps, frames, samples):
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'OPTIX'
    prefs.get_devices()
    gpu = [d for d in prefs.devices if d.type == 'OPTIX']
    for d in prefs.devices:
        d.use = d.type == 'OPTIX'
    s.cycles.device = 'GPU' if gpu else 'CPU'
    s.cycles.samples, s.cycles.adaptive_threshold = samples, 0.02
    s.cycles.use_denoising, s.cycles.denoiser = True, 'OPTIX' if gpu else 'OPENIMAGEDENOISE'
    s.cycles.denoising_input_passes = 'RGB_ALBEDO_NORMAL'
    s.cycles.max_bounces, s.cycles.diffuse_bounces, s.cycles.glossy_bounces = 5, 2, 3
    s.cycles.transmission_bounces, s.cycles.volume_bounces = 2, 0
    s.cycles.sample_clamp_indirect = 4
    s.cycles.transparent_max_bounces = 16
    s.cycles.blur_glossy = 0.5
    s.cycles.caustics_reflective = s.cycles.caustics_refractive = False
    s.render.use_persistent_data = True
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = width, height, 100
    s.render.fps = fps
    s.frame_start, s.frame_end = 0, frames - 1
    s.render.use_motion_blur, s.render.motion_blur_shutter = True, 0.4
    s.view_settings.view_transform = 'AgX'
    s.view_settings.look = 'AgX - Medium High Contrast'
    s.render.image_settings.file_format = 'PNG'
    s.render.image_settings.color_depth = '8'
    s.render.dither_intensity = 1.0  # без него ночное небо пойдёт полосами


def clearance(shots, frames, names=('дом',)):
    """Сколько метров от камеры до ближайшего дома: ловит пролёт сквозь стену до рендера"""
    boxes = []
    for o in bpy.data.objects:
        if o.name.split('.')[0] in names:
            c = [o.matrix_world @ Vector(v) for v in o.bound_box]
            boxes.append([(min(p[i] for p in c), max(p[i] for p in c)) for i in range(3)])
    worst = (1e9, 0)
    for f in range(0, frames, 2):
        bpy.context.scene.frame_set(f)
        p = camera_at(shots, f).matrix_world.translation
        for b in boxes:
            d = math.sqrt(sum(max(lo - p[i], 0, p[i] - hi) ** 2 for i, (lo, hi) in enumerate(b)))
            worst = min(worst, (d, f))
    return worst


def clear():
    for c in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for x in list(c):
            c.remove(x)


def sky(low, high, warm, stars=True):
    w = bpy.context.scene.world or bpy.data.worlds.new('небо')
    bpy.context.scene.world = w
    w.use_nodes = True
    m = Mat.__new__(Mat)
    m.nt = w.node_tree
    m.nt.nodes.clear()
    g = m.nt.nodes.new('ShaderNodeTexCoord').outputs['Generated']
    x, y, z = m.xyz(g)
    col = m.mix(z.ramp(0.0, 0.55), low, high)
    col = m.mix((z.abs() * -9).exp() * 0.8, col, warm)
    if stars:
        n = m.node('ShaderNodeTexVoronoi', Vector=g, Scale=170.0)
        d = V(m.nt, n.outputs['Distance'])
        spark = d.lt(0.045) * m.rnd(m.scale(g, 40.0)).pow(3) * z.ramp(0.12, 0.45)
        col = m.mix(spark.sat(), col, (3.0, 3.2, 3.6))
    bg = m.node('ShaderNodeBackground', Color=col, Strength=1.0)
    out = m.nt.nodes.new('ShaderNodeOutputWorld')
    m.nt.links.new(bg.outputs[0], out.inputs[0])


def curves(o):
    """Кривые анимации объекта: в Blender 5 они лежат в слоях действия"""
    act = o.animation_data.action
    if hasattr(act, 'fcurves'):
        return list(act.fcurves)
    return [c for layer in act.layers for strip in layer.strips for bag in strip.channelbags for c in bag.fcurves]


def fit_width(o, wide):
    xs = [v.co.x for v in o.data.vertices]
    k = wide / (max(xs) - min(xs))
    mid = (max(xs) + min(xs)) / 2
    for v in o.data.vertices:
        v.co.x -= mid
    o.scale = (k, k, 1)


def bloom(strength=0.35, size=0.55, threshold=1.1):
    """Свечение вокруг ярких источников, как у кинообъектива"""
    s = bpy.context.scene
    g = bpy.data.node_groups.new('отделка', 'CompositorNodeTree')
    g.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    src, gl, out = g.nodes.new('CompositorNodeRLayers'), g.nodes.new('CompositorNodeGlare'), g.nodes.new('NodeGroupOutput')
    gl.inputs['Type'].default_value = 'Bloom'
    gl.inputs['Strength'].default_value, gl.inputs['Size'].default_value, gl.inputs['Threshold'].default_value = strength, size, threshold
    g.links.new(src.outputs['Image'], gl.inputs['Image'])
    g.links.new(gl.outputs['Image'], out.inputs['Image'])
    s.compositing_node_group = g
    s.render.use_compositing = True


# ---------- воздух ----------
def beam(name, loc, aim, length, r0, r1, color, k):
    """Луч прожектора: конус, который светится к оси и гаснет к концу"""
    m = Mat(name)
    z = m.xyz(m.nt.nodes.new('ShaderNodeTexCoord').outputs['Generated'])[2]
    w = m.node('ShaderNodeLayerWeight', Blend=0.5)
    core = (1 - m.v(w.outputs['Facing'])).pow(2.2)
    fac = (core * (1 - z).pow(1.6) * z.ramp(0.0, 0.03) * k).sat()
    mix = m.nt.nodes.new('ShaderNodeMixShader')
    m.put(mix.inputs[0], fac)
    m.nt.links.new(m.node('ShaderNodeBsdfTransparent').outputs[0], mix.inputs[1])
    m.nt.links.new(m.node('ShaderNodeEmission', Color=(*color, 1), Strength=1.0).outputs[0], mix.inputs[2])
    m.done(mix.outputs[0], False)
    b = Build()
    b.tube(0, 0, 0, r0, length, 0, 32, r1)
    o = obj(name, b.mesh(name, [m.m]), None, loc)
    for p in o.data.polygons:
        p.use_smooth = True
    o.rotation_mode = 'QUATERNION'
    o.rotation_quaternion = (Vector(aim) - Vector(loc)).to_track_quat('Z', 'Y')
    o.visible_shadow = o.visible_diffuse = o.visible_glossy = False
    return o


def smoke(name, loc, size, color, k, seed, drift, frames, rot=(math.pi / 2, 0, 0)):
    """Клуб дыма на плоскости: живой шум с мягкими краями, подсвечен сзади"""
    m = Mat(name)
    g = m.nt.nodes.new('ShaderNodeTexCoord').outputs['Generated']
    x, y, _ = m.xyz(g)
    n = m.nt.nodes.new('ShaderNodeTexNoise')
    n.noise_dimensions = '4D'
    m.put(n.inputs['Vector'], m.vec(x * 1.6 + seed, y * 1.6))
    n.inputs['Scale'].default_value, n.inputs['Detail'].default_value, n.inputs['Distortion'].default_value = 2.2, 6.0, 0.7
    for f, v in ((0, 0.0), (frames, drift)):
        n.inputs['W'].default_value = seed + v
        n.inputs['W'].keyframe_insert('default_value', frame=f)
    edge = ((x - 0.5) * (x - 0.5) + (y - 0.5) * (y - 0.5)).pow(0.5).ramp(0.5, 0.12)
    fac = (m.v(n.outputs[0]).ramp(0.42, 0.78) * edge * k).sat()
    mix = m.nt.nodes.new('ShaderNodeMixShader')
    m.put(mix.inputs[0], fac)
    m.nt.links.new(m.node('ShaderNodeBsdfTransparent').outputs[0], mix.inputs[1])
    m.nt.links.new(m.node('ShaderNodeEmission', Color=(*color, 1), Strength=1.0).outputs[0], mix.inputs[2])
    m.done(mix.outputs[0], False)
    me = bpy.data.meshes.new(name)
    w, h = size[0] / 2, size[1] / 2
    me.from_pydata([(-w, -h, 0), (w, -h, 0), (w, h, 0), (-w, h, 0)], [], [(0, 1, 2, 3)])
    o = obj(name, me, m.m, loc)
    o.rotation_euler = rot
    o.visible_shadow = o.visible_diffuse = o.visible_glossy = False
    return o


def pulse(light, keys):
    """Вспышки: [(кадр, мощность)]"""
    for f, e in keys:
        light.data.energy = e
        light.data.keyframe_insert('energy', frame=f)
