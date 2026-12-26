# Персонаж Veno: жёлтый кигуруми, красные рожки, очки, маска с надписью, гирлянда на рукавах, птица на плече.
# Стоит в начале координат лицом к −Y, рост 1,8 м. build() возвращает (весь, голова) — пустышки для движения.
import math
import random

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector, noise

from kit import Mat, obj


def empty(name, loc=(0, 0, 0), parent=None):
    o = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(o)
    o.location = loc
    if parent:
        tie(o, parent)
    return o


def tie(o, parent):
    bpy.context.view_layer.update()
    o.parent = parent
    o.matrix_parent_inverse = parent.matrix_world.inverted()
    return o


def smooth(me):
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    return me


def apply(o):
    """Применить модификаторы и вернуть чистую сетку"""
    bpy.context.view_layer.update()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    old = o.data
    o.modifiers.clear()
    o.data = me
    bpy.data.meshes.remove(old)
    return o


def blob(name, limbs, voxel, mat, soft=6, folds=None):
    """Тело из цепочек [(точка, радиус), …]: шары вдоль цепочки сплавляются в одну гладкую оболочку"""
    bm = bmesh.new()
    for chain in limbs:
        for (a, ra), (b, rb) in zip(chain, chain[1:] or chain):
            a, b = Vector(a), Vector(b)
            n = max(1, math.ceil((b - a).length / (min(ra, rb) * 0.3)))
            for i in range(n + 1):
                k = i / n
                m = Matrix.Translation(a.lerp(b, k))
                bmesh.ops.create_icosphere(bm, subdivisions=3, radius=ra + (rb - ra) * k, matrix=m)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = obj(name, me)
    r = o.modifiers.new('сплав', 'REMESH')
    r.mode, r.voxel_size = 'VOXEL', voxel
    s = o.modifiers.new('гладко', 'SMOOTH')
    s.factor, s.iterations = 0.5, soft
    apply(o)
    if folds:
        o.data.vertices.update()
        norm = [v.normal.copy() for v in o.data.vertices]
        for v, n in zip(o.data.vertices, norm):
            v.co += n * folds(v.co)
    o.data.materials.append(mat)
    smooth(o.data)
    return o


def wire(name, points, r, mat, closed=False, taper=None):
    c = bpy.data.curves.new(name, 'CURVE')
    c.dimensions, c.bevel_depth, c.bevel_resolution, c.resolution_u = '3D', r, 2, 8
    s = c.splines.new('NURBS')
    s.points.add(len(points) - 1)
    for i, (q, p) in enumerate(zip(s.points, points)):
        q.co = (*p, 1)
        q.radius = taper(i / (len(points) - 1)) if taper else 1
    c.use_fill_caps = not closed
    s.use_cyclic_u, s.use_endpoint_u, s.order_u = closed, not closed, 3
    c.materials.append(mat)
    o = bpy.data.objects.new(name, c)
    bpy.context.scene.collection.objects.link(o)
    return o


def ball(name, loc, size, mat, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=28, v_segments=18, radius=1)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = obj(name, smooth(me), mat, loc)
    o.scale, o.rotation_euler = size, rot
    return o


def sheet(name, grid, mat, thick, sub=2):
    """Полотно по сетке точек: толщина и сглаживание"""
    rows, cols = len(grid), len(grid[0])
    me = bpy.data.meshes.new(name)
    me.from_pydata([p for row in grid for p in row], [], [(r * cols + c, r * cols + c + 1, (r + 1) * cols + c + 1, (r + 1) * cols + c) for r in range(rows - 1) for c in range(cols - 1)])
    o = obj(name, smooth(me), mat)
    s = o.modifiers.new('толщина', 'SOLIDIFY')
    s.thickness, s.offset = thick, 0
    d = o.modifiers.new('гладко', 'SUBSURF')
    d.levels = d.render_levels = sub
    return o


def still(m):
    """Точка костюма в исходной позе: фактура не плывёт при движении"""
    n = m.nt.nodes.new('ShaderNodeAttribute')
    n.attribute_name = 'rest'
    return n.outputs['Vector']


def cloth(name, color, fog=True):
    m = Mat(name)
    geo = still(m)
    fine, wide = m.noise(geo, 260.0, 3.0), m.noise(geo, 7.0, 3.0)
    col = m.mix(wide * 0.6 + fine * 0.4, tuple(c * 0.66 for c in color), color)
    s = m.pbr(col, 0.82, normal=m.bump(fine, 0.35, 0.002), spec=0.25)
    n = s.node
    n.inputs['Sheen Weight'].default_value, n.inputs['Sheen Roughness'].default_value = 0.22, 0.4
    n.inputs['Sheen Tint'].default_value = (*(min(1, c * 1.2 + 0.1) for c in color), 1)
    return m.done(s, fog)


def solid(name, color, rough=0.5, metal=0.0, emit=0.0, fog=True):
    m = Mat(name)
    return m.done(m.pbr(color, rough, metal, color if emit else None, emit), fog)


def clear(name):
    """Простое стекло: видно глаза, по краю блик"""
    m = Mat(name)
    mix = m.nt.nodes.new('ShaderNodeMixShader')
    m.put(mix.inputs[0], (m.v(m.node('ShaderNodeLayerWeight', Blend=0.25).outputs['Fresnel']) * 0.8 + 0.06).sat())
    m.nt.links.new(m.node('ShaderNodeBsdfTransparent', Color=(0.82, 0.86, 0.92, 1)).outputs[0], mix.inputs[1])
    m.nt.links.new(m.node('ShaderNodeBsdfGlossy', Roughness=0.04).outputs[0], mix.inputs[2])
    return m.done(mix.outputs[0], False)


def sneaker(name):
    m = Mat(name)
    geo = still(m)
    n = m.noise(geo, 26.0, 2.0)
    ink = ((n * 7).fract() - 0.5).abs().lt(0.1) + m.noise(geo, 15.0, 1.0).gt(0.63)
    return m.done(m.pbr(m.mix(ink.sat(), (0.72, 0.76, 0.8), (0.02, 0.02, 0.025)), 0.45))


# ---------- лицо ----------
HEAD, SIZE = Vector((0, -0.004, 1.662)), (0.078, 0.096, 0.118)


def mask_y(x, z):
    """Поверхность маски: чуть впереди лица, с бугром на носу"""
    k = 1 - (x / (SIZE[0] + 0.008)) ** 2 - ((z - HEAD.z) / (SIZE[2] + 0.01)) ** 2
    return HEAD.y - (SIZE[1] + 0.01) * math.sqrt(max(k, 0.02)) - 0.013 * math.exp(-((x / 0.026) ** 2) - ((z - 1.643) / 0.028) ** 2)


def stamp(word, font):
    """Надпись, уложенная на маску"""
    c = bpy.data.curves.new('слово', 'FONT')
    c.body, c.size, c.align_x, c.font = word, 0.048, 'CENTER', bpy.data.fonts.load(font)
    t = bpy.data.objects.new('слово', c)
    bpy.context.scene.collection.objects.link(t)
    bpy.context.view_layer.update()
    me = bpy.data.meshes.new_from_object(t.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(t)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    for _ in range(2):  # мелкая сетка нужна, чтобы буквы легли по изгибу
        bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if e.calc_length() > 0.006], cuts=1)
        bmesh.ops.triangulate(bm, faces=bm.faces)
    xs = [v.co.x for v in bm.verts]
    k = 0.108 / (max(xs) - min(xs))
    mid = (max(xs) + min(xs)) / 2
    for v in bm.verts:
        x, z = (v.co.x - mid) * k, 1.604 + v.co.y * 0.9
        v.co = (x, mask_y(x, z) - 0.0028, z)
    bm.to_mesh(me)
    bm.free()
    me.materials.clear()
    return obj('слово', me, solid('белая краска', (0.82, 0.84, 0.86), 0.6))


def face(root, font, word, yellow):
    skin, lens = solid('кожа', (0.36, 0.27, 0.24), 0.5), clear('стекло очков')
    black, hair = solid('оправа', (0.008, 0.008, 0.01), 0.25), solid('волосы', (0.42, 0.43, 0.47), 0.42)
    out = [ball('лицо', HEAD, SIZE, skin)]
    grid = []
    for i in range(15):
        z = 1.574 + 0.083 * i / 14
        half = 0.0745 * math.sqrt(max(0.0, 1 - ((z - HEAD.z) / (SIZE[2] + 0.012)) ** 2))
        grid.append([(half * math.sin(a), mask_y(half * math.sin(a), z - 0.010 * abs(math.sin(a)) ** 3), z - 0.010 * abs(math.sin(a)) ** 3) for a in np.linspace(-1.45, 1.45, 25)])
    out.append(sheet('маска', grid, cloth('ткань маски', yellow), 0.003))
    if word:
        out.append(stamp(word, font))
    white, iris = solid('белок', (0.62, 0.62, 0.64), 0.25), solid('радужка', (0.03, 0.035, 0.05), 0.12)
    for s in (-1, 1):
        out.append(ball('глаз', (s * 0.032, -0.0835, 1.678), (0.0135, 0.0125, 0.0125), white))
        out.append(ball('зрачок героя', (s * 0.0315, -0.0932, 1.677), (0.0068, 0.0035, 0.0068), iris))
        out.append(ball('веко', (s * 0.032, -0.0815, 1.6850), (0.0158, 0.0158, 0.0118), skin, (0.30, 0, 0)))
    # очки
    for s in (-1, 1):
        ring = []
        for a in np.linspace(0, math.tau, 29)[:-1]:
            c_, s_ = math.cos(a), math.sin(a)
            x = s * 0.035 + 0.0265 * math.copysign(abs(c_) ** 0.6, c_)
            ring.append((x, -0.112 + 0.35 * max(0, abs(x) - 0.03), 1.676 + 0.0165 * math.copysign(abs(s_) ** 0.6, s_)))
        out.append(wire('оправа', ring, 0.0028, black, True))
        out.append(ball('линза', (s * 0.035, -0.1095, 1.676), (0.025, 0.0015, 0.0155), lens, (0, 0, s * 0.18)))
        out.append(wire('дужка', [(s * 0.061, -0.103, 1.68), (s * 0.076, -0.07, 1.682), (s * 0.083, 0.01, 1.68)], 0.0024, black))
    out.append(wire('мост', [(-0.0085, -0.112, 1.681), (0, -0.114, 1.684), (0.0085, -0.112, 1.681)], 0.0025, black))
    rng = random.Random(3)
    for i in range(17):  # серебристая чёлка
        x = -0.066 + 0.132 * i / 16
        sway = rng.uniform(-0.016, 0.016)
        top = Vector((x * 0.7, -0.058 - 0.02 * (1 - abs(x) / 0.07), 1.768))
        tip = Vector((x + sway, -0.089 - 0.02 * (1 - (abs(x) / 0.07) ** 2), 1.699 + rng.uniform(-0.006, 0.014)))
        out.append(wire('прядь', [top, top.lerp(tip, 0.5) + Vector((sway * 0.3, -0.014, 0.006)), tip], 0.0082, hair, taper=lambda u: 1.0 - 0.92 * u ** 1.6))
    for o in out:
        tie(o, root)


def hood(root, suit, horns=True):
    #    высота, ширина, глубина, середина по y, половина выреза лица в градусах
    rows = [(1.425, .090, .084, .006, 0), (1.468, .096, .096, .006, 0), (1.485, .094, .100, .007, 20), (1.52, .091, .104, .010, 42), (1.56, .091, .110, .012, 52), (1.61, .093, .117, .014, 56), (1.67, .095, .121, .014, 56), (1.72, .093, .119, .012, 52), (1.755, .085, .110, .010, 42), (1.782, .069, .092, .008, 26), (1.797, .050, .069, .006, 0), (1.812, .016, .022, .004, 0)]
    t = np.array(rows)
    grid = []
    for z in np.linspace(1.425, 1.812, 26):
        rx, ry, cy, a0 = (float(np.interp(z, t[:, 0], t[:, i])) for i in (1, 2, 3, 4))
        a0 = math.radians(a0)
        row = []
        for a in np.linspace(a0, math.tau - a0, 45):
            fold = 0.004 * noise.noise(Vector((math.sin(a) * 2.2, math.cos(a) * 2.2, z * 16)))
            row.append(((rx + fold) * math.sin(a), cy - (ry + fold) * math.cos(a), z))
        grid.append(row)
    o = sheet('капюшон', grid, suit, 0.013)
    bm = bmesh.new()  # сшить края там, где вырез сходится: на воротнике и на макушке
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0035)
    bm.to_mesh(o.data)
    bm.free()
    smooth(o.data)
    tie(o, root)
    if not horns:
        return
    red, dark = solid('рожки', (0.75, 0.012, 0.01), 0.35, emit=0.25), solid('рожки чёрные', (0.012, 0.012, 0.014), 0.5)
    for s in (-1, 1):
        base = Vector((s * 0.088, 0.0, 1.745))
        tie(wire('рожок', [base, base + Vector((s * 0.026, -0.004, 0.018)), base + Vector((s * 0.036, -0.004, 0.044)), base + Vector((s * 0.031, -0.004, 0.072))], 0.0165, red, taper=lambda u: 1 - 0.97 * u), root)
        base = Vector((s * 0.066, 0.008, 1.772))
        tie(wire('рожок чёрный', [base, base + Vector((s * 0.018, 0, 0.018)), base + Vector((s * 0.012, 0, 0.050))], 0.009, dark, taper=lambda u: 1 - 0.95 * u), root)


# ---------- тело ----------
def arm(s, pose='down'):
    if pose == 'bat' and s > 0:  # рука согнута, бита на плече
        return [((0.150, 0.0, 1.425), 0.076), ((0.215, -0.02, 1.30), 0.071), ((0.262, -0.05, 1.165), 0.066), ((0.238, -0.15, 1.235), 0.058), ((0.205, -0.215, 1.30), 0.047)]
    if pose == 'cross':  # руки скрещены на груди
        return [((s * 0.150, 0.0, 1.425), 0.076), ((s * 0.225, -0.03, 1.30), 0.071), ((s * 0.245, -0.09, 1.17), 0.064), ((s * 0.10, -0.205 - 0.02 * s, 1.205 + 0.012 * s), 0.054), ((-s * 0.045, -0.215 - 0.03 * s, 1.235 + 0.012 * s), 0.045)]
    return [((s * 0.138, 0.0, 1.412), 0.066), ((s * 0.186, 0.004, 1.30), 0.062), ((s * 0.214, 0.012, 1.15), 0.058), ((s * 0.232, -0.014, 1.00), 0.054), ((s * 0.234, -0.030, 0.935), 0.042)]


def leg(s):
    return [((s * 0.078, 0, 0.93), 0.100), ((s * 0.098, -0.006, 0.70), 0.086), ((s * 0.116, -0.012, 0.47), 0.076), ((s * 0.130, 0.0, 0.27), 0.075), ((s * 0.137, 0.004, 0.19), 0.060), ((s * 0.140, 0.004, 0.135), 0.047)]


def wrinkles(c):
    """Складки гармошкой у щиколоток, локтей и паха, остальное почти ровное"""
    x, y, z = c
    near = lambda a, w: math.exp(-(((z - a) / w) ** 2))
    if abs(x) > 0.175 and z > 0.9:
        amp = 0.0025 + 0.0065 * near(1.14, 0.06) + 0.007 * near(0.985, 0.04)
    else:
        amp = 0.0009 + 0.010 * near(0.23, 0.06) + 0.005 * near(0.48, 0.08) + 0.003 * near(0.90, 0.07) + 0.0015 * near(1.10, 0.09)
    n = noise.noise(Vector((x * 5, y * 5, z * 30 + 3 * noise.noise(Vector((x * 6, y * 6, z * 4))))))
    return 1.5 * amp * (n + 0.35 * noise.noise(Vector((x * 14, y * 14, z * 40))))


def build(font, word='AGNES', color=(0.56, 0.51, 0.012), lights=14.0, pose='down', plain=False):
    """plain — боец банды: такой же костюм без рожек, гирлянды, птицы и хвоста"""
    root, skull = empty('персонаж'), empty('голова', (0, 0.02, 1.47))
    suit = cloth('кигуруми', color)
    trunk = [[((s * 0.052, 0.0, 0.95), 0.116), ((s * 0.046, 0.0, 1.12), 0.112), ((s * 0.052, 0.0, 1.30), 0.116), ((s * 0.040, 0.006, 1.385), 0.098)] for s in (-1, 1)]
    neck = [[((0, 0.008, 1.38), 0.098), ((0, 0.010, 1.44), 0.074)], [((-0.11, 0.004, 1.412), 0.066), ((0.11, 0.004, 1.412), 0.066)]]
    parts = [blob('костюм', trunk + neck + [arm(-1, pose), arm(1, pose), leg(-1), leg(1)], 0.008, suit, 8, wrinkles)]
    ash = solid('перчатки', (0.16, 0.17, 0.20), 0.6)
    for s in (-1, 1):
        chain = arm(s, pose)
        a, w = Vector(chain[-2][0]), Vector(chain[-1][0])
        way = (w - a).normalized()
        w = w + way * 0.02
        turn = Vector((0, 0, -1)).rotation_difference(way)
        piv = w.copy()
        hand = [[(w, 0.030), (w + Vector((s * 0.002, -0.004, -0.055)), 0.034)]]
        for i, (dy, ln) in enumerate(((-0.030, 0.066), (-0.010, 0.076), (0.010, 0.072), (0.028, 0.056))):
            a = w + Vector((s * 0.002, dy - 0.004, -0.070))
            hand.append([(a, 0.0115), (a + Vector((-s * 0.004, -0.004, -ln * 0.55)), 0.0105), (a + Vector((-s * 0.016, -0.008, -ln)), 0.0085)])
        hand.append([(w + Vector((-s * 0.006, -0.026, -0.025)), 0.015), (w + Vector((-s * 0.016, -0.050, -0.062)), 0.0115), (w + Vector((-s * 0.018, -0.056, -0.085)), 0.0095)])
        if pose != 'down':
            hand = [[(piv + turn @ (q - piv), r) for q, r in line] for line in hand]
        parts.append(blob('кисть', hand, 0.0042, ash, 3))
        parts[-1]['кость'] = f'предплечье{s}'
        f = Vector((s * 0.142, 0, 0))
        shoe = sneaker('кроссовок')
        toe = s * 0.012
        parts.append(blob('кроссовок', [[(f + Vector((0, 0.045, 0.062)), 0.042), (f + Vector((0, 0.0, 0.075)), 0.044), (f + Vector((toe * 0.6, -0.075, 0.056)), 0.042), (f + Vector((toe, -0.140, 0.046)), 0.040)], [(f + Vector((0, 0.02, 0.10)), 0.043), (f + Vector((0, 0.02, 0.13)), 0.041)]], 0.006, shoe, 4))
        sole = blob('подошва', [[(f + Vector((0, 0.048, 0.02)), 0.041), (f + Vector((toe * 0.6, -0.06, 0.02)), 0.043), (f + Vector((toe, -0.146, 0.02)), 0.041)]], 0.006, solid('подошва', (0.55, 0.58, 0.6), 0.5), 2)
        for v in sole.data.vertices:
            v.co.z = min(max(v.co.z, 0.0), 0.032)
        parts.append(sole)
        for i in range(4):  # шнурки
            y, z = -0.03 - i * 0.022, 0.114 - i * 0.0075
            parts.append(wire('шнурок', [f + Vector((-0.026, y, z - 0.012)), f + Vector((0, y - 0.004, z + 0.004)), f + Vector((0.026, y, z - 0.012))], 0.0032, solid('шнурки', (0.75, 0.77, 0.8), 0.7)))
    if pose == 'bat':
        parts.append(wire('бита', [(0.20, -0.235, 1.26), (0.20, -0.20, 1.36), (0.205, -0.05, 1.62), (0.21, 0.10, 1.88)], 0.030, solid('бита', (0.30, 0.17, 0.08), 0.35), taper=lambda u: 0.42 + 0.58 * min(1, u * 1.15)))
    # гирлянда на рукавах
    cord, bulb = solid('провод', (0.006, 0.006, 0.008), 0.4), solid('огонёк', (1.0, 0.86, 0.62), 0.4, emit=lights, fog=False)
    for s, i, k, tilt in () if plain else ((1, 0, 0.85, 0.55), (1, 2, 0.1, -0.22), (1, 3, 0.95, 0.35), (-1, 1, 0.85, 0.05), (-1, 3, 0.95, -0.45), (-1, 0, 0.6, 0.12)):
        (a, ra), (b, rb) = arm(s)[i], arm(s)[i + 1]
        c, r = Vector(a).lerp(Vector(b), k), ra + (rb - ra) * k + 0.004
        ring = [c + Vector((r * math.cos(t), r * math.sin(t), r * math.cos(t) * tilt + 0.004 * math.sin(5 * t))) for t in np.linspace(0, math.tau, 25)[:-1]]
        end = ring[0] + Vector((s * 0.03, -0.02, 0.018))
        parts.append(wire('гирлянда', ring + [ring[0], end], 0.0026, cord))
        for p in ring[::3] + [end]:
            parts.append(ball('огонёк', p + (p - c).normalized() * 0.004, (0.0052,) * 3, bulb))
    if plain:
        return finish(root, skull, parts, font, '', color, suit, False)
    # хвост с сердечком
    parts.append(wire('хвост', [(0, 0.13, 1.0), (0.01, 0.21, 0.92), (0.012, 0.20, 0.78), (0.0, 0.12, 0.70), (0.0, 0.09, 0.655)], 0.0065, suit))
    h = bmesh.new()
    vs = [h.verts.new((0.0028 * 16 * math.sin(t) ** 3 * 0.75, 0, 0.0021 * (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)))) for t in np.linspace(0, math.tau, 49)[:-1]]
    h.faces.new(vs)
    me = bpy.data.meshes.new('сердечко')
    h.to_mesh(me)
    h.free()
    heart = obj('сердечко', me, solid('сердечко', (0.8, 0.012, 0.01), 0.35, emit=0.3), (0, 0.09, 0.63))
    s = heart.modifiers.new('толщина', 'SOLIDIFY')
    s.thickness, s.offset = 0.016, 0
    b = heart.modifiers.new('фаска', 'BEVEL')
    b.width, b.segments = 0.006, 3
    parts.append(heart)
    parts += bird(Vector((0.150, 0.010, 1.482)))
    return finish(root, skull, parts, font, word, color, suit, True)


def finish(root, skull, parts, font, word, color, suit, horns):
    parts.append(blob('шея', [[((0, 0.012, 1.44), 0.062), ((0, 0.006, 1.58), 0.056)]], 0.008, solid('водолазка', (0.02, 0.02, 0.024), 0.8), 2))
    for o in parts:
        tie(o, root)
    face(skull, font, word, color)
    hood(skull, suit, horns)
    tie(skull, root)
    return root, skull


def bird(p):
    """Фиолетовая птица на плече: крылья подняты"""
    fur, pink = cloth('перья', (0.16, 0.022, 0.52)), solid('хохолок', (0.75, 0.05, 0.60), 0.6)
    dark, beak = cloth('перья тёмные', (0.03, 0.012, 0.07)), solid('клюв', (0.85, 0.55, 0.12), 0.4)
    eye = solid('глаз птицы', (0.9, 0.9, 0.85), 0.2)
    out = [
        blob('птица', [[(p + Vector((0, 0, 0.058)), 0.034), (p + Vector((0, -0.002, 0.108)), 0.031)]], 0.005, fur, 2, lambda c: 0.004 * noise.noise(c * 130)),
        ball('брюшко', p + Vector((0, -0.002, 0.034)), (0.029, 0.027, 0.026), dark),
        wire('клюв', [p + Vector((0, -0.028, 0.112)), p + Vector((0, -0.046, 0.108)), p + Vector((0, -0.052, 0.094))], 0.0085, beak, taper=lambda u: 1 - 0.85 * u),
    ]
    for s in (-1, 1):
        out.append(blob('крыло', [[(p + Vector((s * 0.030, 0.0, 0.066)), 0.013), (p + Vector((s * 0.048, 0.002, 0.095)), 0.013), (p + Vector((s * 0.053, 0.004, 0.128)), 0.006)]], 0.004, fur, 1, lambda c: 0.004 * noise.noise(c * 150)))
        out.append(wire('хохолок', [p + Vector((s * 0.015, 0, 0.132)), p + Vector((s * 0.022, 0, 0.146)), p + Vector((s * 0.027, 0, 0.162))], 0.008, pink, taper=lambda u: 1 - 0.9 * u))
        out.append(ball('глаз птицы', p + Vector((s * 0.014, -0.027, 0.118)), (0.0058,) * 3, eye))
        out.append(ball('зрачок', p + Vector((s * 0.0145, -0.0318, 0.118)), (0.0026,) * 3, solid('зрачок', (0.004, 0.004, 0.004), 0.2)))
        out.append(wire('лапка', [p + Vector((s * 0.011, 0, 0.016)), p + Vector((s * 0.012, -0.004, -0.004)), p + Vector((s * 0.014, -0.022, -0.006))], 0.0034, beak))
    return out


def tree(o):
    return [o] + [x for c in o.children for x in tree(c)]


# ---------- движение ----------
LIMBS = ('торс', 'голова') + tuple(f'{k}{s}' for s in (-1, 1) for k in ('плечо', 'предплечье', 'бедро', 'голень', 'стопа'))


def bones(pose):
    """Кости: имя → (начало, конец, радиус тела вокруг, родитель)"""
    out = {'торс': ((0, 0, 0.95), (0, 0, 1.42), 0.145, None), 'голова': ((0, 0.02, 1.47), (0, 0.02, 1.80), 0.10, 'торс')}
    for s in (-1, 1):
        a, g = arm(s, pose), leg(s)
        out[f'плечо{s}'] = (a[0][0], a[2][0], 0.062, 'торс')
        out[f'предплечье{s}'] = (a[2][0], a[4][0], 0.052, f'плечо{s}')
        out[f'бедро{s}'] = (g[0][0], g[2][0], 0.088, None)
        out[f'голень{s}'] = (g[2][0], g[5][0], 0.068, f'бедро{s}')
        out[f'стопа{s}'] = (g[5][0], (s * 0.15, -0.12, 0.05), 0.04, f'голень{s}')
    return out


def weights(co, pose):
    """Доля каждой кости для точек костюма: чья оболочка ближе"""
    far = []
    for k, (a, b, r, _) in bones(pose).items():
        a, d = np.array(a), np.array(b) - np.array(a)
        t = np.clip(((co - a) @ d) / (d @ d), 0, 1)
        far.append(np.linalg.norm(co - a - t[:, None] * d, axis=1) - r + (9 if k in ('голова', 'стопа-1', 'стопа1') else 0))
    far = np.array(far)
    w = np.exp(-(far - far.min(0)) / 0.014)
    w[w < 0.03] = 0
    return (w / w.sum(0)).T


def body(font, word='', color=(0.56, 0.51, 0.012), pose='down', plain=False, lights=14.0):
    """Персонаж одной сеткой с весами костей; ставится копиями через person()"""
    root, skull = build(font, word, color, lights, pose, plain)
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    head = set(tree(skull))
    names = list(bones(pose))
    bm, mats, table = bmesh.new(), [], []
    for o in tree(root):
        if o.type == 'EMPTY':
            continue
        me = bpy.data.meshes.new_from_object(o.evaluated_get(deps))
        me.transform(o.matrix_world)
        if o.matrix_world.determinant() < 0:
            me.flip_normals()
        co = np.empty(len(me.vertices) * 3)
        me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3)
        name, side = o.name.split('.')[0], 1 if co[:, 0].mean() > 0 else -1
        if name in ('костюм', 'гирлянда', 'огонёк'):
            table.append(weights(co, pose))
        else:
            bone = 'голова' if o in head else o.get('кость') or ('предплечье1' if name == 'бита' else f'стопа{side}' if name in ('кроссовок', 'подошва', 'шнурок') else 'торс')
            w = np.zeros((len(co), len(names)))
            w[:, names.index(bone)] = 1
            table.append(w)
        shift, n = len(mats), len(bm.faces)
        mats += list(me.materials)
        bm.from_mesh(me)
        bm.faces.ensure_lookup_table()
        for f in bm.faces[n:]:
            f.material_index += shift
        bpy.data.meshes.remove(me)
    out = bpy.data.meshes.new('персонаж')
    bm.to_mesh(out)
    bm.free()
    for m in mats:
        out.materials.append(m)
    co = np.empty(len(out.vertices) * 3, dtype=np.float32)  # исходное положение: по нему ложится фактура ткани
    out.vertices.foreach_get('co', co)
    out.attributes.new('rest', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', co)
    o = bpy.data.objects.new('веса', out)
    table = np.round(np.concatenate(table), 2)
    for i, k in enumerate(names):
        g = o.vertex_groups.new(name=k)
        for v in np.unique(table[:, i]):
            if v > 0:
                g.add(np.nonzero(table[:, i] == v)[0].tolist(), float(v), 'REPLACE')
    bpy.data.objects.remove(o)
    for o in tree(root):
        bpy.data.objects.remove(o)
    out['поза'] = pose
    return out


def skeleton(pose):
    """Арматура на позу; данные общие у всех, движение своё"""
    name = f'скелет {pose}'
    if name in bpy.data.armatures:
        return bpy.data.armatures[name]
    data = bpy.data.armatures.new(name)
    o = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.mode_set(mode='EDIT')
    for k, (a, b, _, up) in bones(pose).items():
        e = data.edit_bones.new(k)
        e.head, e.tail = a, b
        if up:
            e.parent = data.edit_bones[up]
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.data.objects.remove(o)
    return data


def step(p):
    """Нога в фазе шага p: (бедро, колено, стопа к земле) в радианах, вперёд — плюс"""
    q = (p + math.pi) % math.tau - math.pi
    hump = lambda at, w: math.exp(-((((q - at + math.pi) % math.tau) - math.pi) / w) ** 2)
    thigh = math.radians(23 * math.sin(q) + 3)
    knee = math.radians(5 + 50 * max(0.0, math.cos(q + 0.5)) ** 1.6)
    foot = math.radians(16 * hump(math.pi / 2, 0.5) - 38 * hump(-math.pi / 2 - 0.1, 0.65))
    return thigh, knee, foot


def sole(p):
    """Нижняя точка ноги относительно таза: (вперёд, вниз)"""
    thigh, knee, foot = step(p)
    y, z = 0.46 * math.sin(thigh) + 0.335 * math.sin(thigh - knee), -0.46 * math.cos(thigh) - 0.335 * math.cos(thigh - knee)
    low = min(((u * math.cos(foot) + 0.135 * math.sin(foot), u * math.sin(foot) - 0.135 * math.cos(foot)) for u in (-0.09, 0.185)), key=lambda q: q[1])
    return y, z + low[1]


def person(mesh, loc, turn=0.0, size=1.0, move='stand', start=0, frames=1, fps=30, phase=0.0, cycle=1.28, head=None):
    """Живой персонаж: move = stand (дышит, смотрит по сторонам) или walk (идёт вперёд). head — [(доля, наклон вниз в радианах)].
    Возвращает (арматура, пройденный путь в метрах)"""
    pose = mesh['поза']
    rig = bpy.data.objects.new('персонаж', skeleton(pose))
    bpy.context.scene.collection.objects.link(rig)
    o = obj('тело', mesh)
    o.parent = rig
    o.modifiers.new('кости', 'ARMATURE').object = rig
    rig.rotation_euler, rig.scale = (0, 0, turn), (size,) * 3
    bpy.context.view_layer.update()  # до обновления у арматуры нет позы
    for b in rig.pose.bones:
        b.rotation_mode = 'QUATERNION'
    rest = {b.name: b.matrix_local.to_quaternion() for b in rig.data.bones}
    ahead = Matrix.Rotation(turn, 3, 'Z') @ Vector((0, -1, 0))
    gone, was = 0.0, None

    def spin(f, name, x=0.0, y=0.0, z=0.0):  # x — вперёд для рук и ног, назад для корпуса и головы
        q = Matrix.Rotation(z, 3, 'Z') @ Matrix.Rotation(y, 3, 'Y') @ Matrix.Rotation(-x, 3, 'X')
        b = rig.pose.bones[name]
        b.rotation_quaternion = rest[name].inverted() @ q.to_quaternion() @ rest[name]
        b.keyframe_insert('rotation_quaternion', frame=f)

    for f in range(-2, frames + 3):
        t = f / fps
        u = min(max(f / frames, 0), 1)
        at = start + f
        nod = 0.0
        if head:
            for (a, va), (b, vb) in zip(head, head[1:]):
                if a <= u <= b:
                    k = (u - a) / (b - a)
                    nod = va + (vb - va) * k * k * (3 - 2 * k)
        sway = lambda rate, seed: noise.noise(Vector((t * rate, seed * 3.7 + phase, 0.5)))
        if move == 'walk':
            p = math.tau * t / cycle + phase
            legs = {s: p + (math.pi if s > 0 else 0) for s in (-1, 1)}
            low = {s: sole(q) for s, q in legs.items()}
            stand = min(low, key=lambda s: low[s][1])
            if was is not None:  # стопа на земле не скользит: таз уходит вперёд ровно на её путь
                gone += max(0.0, was[stand] - low[stand][0]) * size
            was = {s: low[s][0] for s in low}
            for s, q in legs.items():
                thigh, knee, foot = step(q)
                spin(at, f'бедро{s}', thigh)
                spin(at, f'голень{s}', -knee)
                spin(at, f'стопа{s}', foot - thigh + knee)
                if pose == 'down':
                    spin(at, f'плечо{s}', -math.radians(19) * math.sin(q))
                    spin(at, f'предплечье{s}', math.radians(16 - 12 * math.sin(q)))
            spin(at, 'торс', -0.045 + 0.012 * math.cos(2 * p), 0.02 * math.sin(p), -0.075 * math.sin(p))
            spin(at, 'голова', 0.03 - nod, -0.012 * math.sin(p), 0.06 * math.sin(p) + 0.10 * sway(0.35, 2))
            rig.location = Vector(loc) + ahead * gone + Vector((0, 0, (-0.93 - low[stand][1]) * size))
        else:
            spin(at, 'торс', 0.010 * math.sin(t * 1.9 + phase), 0.020 * sway(0.5, 1), 0.05 * sway(0.4, 3))
            spin(at, 'голова', 0.05 * sway(0.5, 4) - nod, 0.03 * sway(0.5, 5), 0.28 * sway(0.45, 6))
            if pose == 'down':
                for s in (-1, 1):
                    spin(at, f'плечо{s}', 0.04 * sway(0.6, 7 + s), 0)
            rig.location = loc
        rig.keyframe_insert('location', frame=at)
    for k, off in ((start - 2, True), (start - 1, False), (start + frames, False), (start + frames + 1, True)):  # вне своего плана не считается
        for what in ('hide_render', 'hide_viewport'):
            setattr(o, what, off)
            o.keyframe_insert(what, frame=k)
    return rig, gone
