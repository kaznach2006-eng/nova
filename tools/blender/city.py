# Сцена «Город»: ночной зимний мегаполис, пролёт над проспектом к объёмным буквам на площади.
import math
import random
import textwrap

from mathutils import Vector

import kit
from kit import Build, Mat, V, glow, lamp, obj

WARM, AMBER, ICE, RED = (1.0, 0.62, 0.30), (1.0, 0.42, 0.12), (0.45, 0.68, 1.0), (1.0, 0.05, 0.03)
ROAD, WALK = 13.0, 7.0  # полуширина дороги и ширина тротуара
PLAZA = 330.0  # где стоят буквы
PATH = [(0.0, (-70, -420, 300)), (0.16, (-30, -330, 262)), (0.30, (-3, -245, 150)), (0.43, (2, -150, 42)), (0.55, (3, -45, 11)), (0.72, (-3, 105, 7.5)), (0.88, (0, 212, 8)), (1.0, (0, 232, 10))]
LOOK = [(0.0, (30, -60, 60)), (0.16, (6, -120, 40)), (0.30, (0, -90, 12)), (0.43, (0, 10, 10)), (0.55, (0, 130, 14)), (0.72, (0, PLAZA, 22)), (0.88, (0, PLAZA, 24)), (1.0, (0, PLAZA, 24))]


# с фразами вступление идёт медленнее: сверху город плывёт, пока читают, и только потом пике
SLOW = list(zip((0, 0.16, 0.30, 0.43, 0.55, 0.72, 0.88, 1.0), (0, 0.31, 0.43, 0.52, 0.61, 0.79, 0.91, 1.0)))


def facade(name, wall, pane=2.4, floor=3.7, lit=0.4, strips=False, shops=True):
    """Фасад: окна считаются от места в мире, у каждого здания свой рисунок света"""
    m = Mat(name)
    geo = m.nt.nodes.new('ShaderNodeNewGeometry')
    pos, nrm = m.xyz(geo.outputs['Position']), m.xyz(geo.outputs['Normal'])
    info = m.nt.nodes.new('ShaderNodeObjectInfo')
    seed = m.v(info.outputs['Random']) * 91.7
    side = nrm[0].abs().gt(0.5)
    u = pos[1] * side + pos[0] * (1 - side)
    cu, cv = u / pane, pos[2] / floor
    iu, iv, fu, fv = cu.floor(), cv.floor(), cu.fract(), cv.fract()
    cell = m.vec(iu, iv, side * 7)
    gap = 0.04 if strips else 0.14
    hole = fu.gt(gap) * fu.lt(1 - gap) * fv.gt(0.16) * fv.lt(0.86)
    up = nrm[2].gt(0.5)
    hole = hole * (1 - nrm[2].abs().gt(0.5))
    r = m.rnd(cell, seed)
    # жизнь по этажам: где-то светится почти весь этаж, где-то ничего
    busy = m.rnd(m.vec(iv, 3.0), seed)
    on = r.lt(busy * busy * lit * 2.2 + lit * 0.12)
    tone = m.rnd(m.vec(iv, 11.0), seed)
    col = m.mix(tone.gt(0.72), (1.0, 0.66, 0.36), (0.75, 0.86, 1.0))
    col = m.mix(m.rnd(cell, seed + 5).gt(0.9), col, (1.0, 0.36, 0.12))
    inside = m.noise(m.vec(u * 1.9, pos[2] * 2.6, seed), 1.0, 2.0) * 0.9 + 0.35  # мебель, шторы, люди
    k = on * hole * inside * (m.rnd(cell, seed + 9) * 2.6 + 0.6) * (fv * 0.7 + 0.5)
    dirt = m.noise(m.vec(u * 0.35, pos[2] * 0.12, seed), 1.0, 4.0)
    base = m.mix(dirt, wall, tuple(c * 0.45 for c in wall))
    # первый этаж — витрины: широкие, яркие, у каждой свой свет
    bay = u / 6.5
    shop = pos[2].gt(0.7) * pos[2].lt(4.0) * bay.fract().gt(0.1) * bay.fract().lt(0.9) * (1 - up) * float(shops)
    sr = m.rnd(m.vec(bay.floor(), 5.0, side), seed)
    goods = m.noise(m.vec(u * 2.2, pos[2] * 1.6, seed), 1.0, 3.0).ramp(0.3, 0.7) * 1.4 + 0.5
    k = k * (1 - shop) + shop * sr.gt(0.25) * goods * (sr * 5 + 1.5)
    col = m.mix(shop * sr.gt(0.8), col, (0.55, 0.78, 1.0))
    hole = hole.max(shop)
    base = m.mix(hole, base, (0.012, 0.016, 0.022))
    snow = up * m.noise(geo.outputs['Position'], 0.6).ramp(0.25, 0.5)
    base = m.mix(snow, base, (0.72, 0.78, 0.88))
    rough = (1 - hole) * 0.65 + hole * 0.07 + snow * 0.2
    return m.done(m.pbr(base, rough, emit=col, emit_k=k))


def ground(clean=0.0):
    """clean — насколько проезжая часть расчищена до мокрого асфальта"""
    m = Mat('дорога')
    geo = m.nt.nodes.new('ShaderNodeNewGeometry').outputs['Position']
    x, y, _ = m.xyz(geo)
    wide = m.noise(geo, 0.12, 4.0)
    fine = m.noise(m.vec(x * 1.4, y * 0.22), 1.0, 5.0)
    lane = ((x / 4.2).fract() - 0.5).abs()  # колея: снег укатан до асфальта
    track = lane.ramp(0.08, 0.27)
    on_road = x.abs().lt(ROAD) * y.lt(PLAZA - 46)
    snow = (track * 0.75 + fine * 0.9 - 0.45 - clean).sat() * on_road + (1 - on_road)
    wet = m.noise(geo, 0.35, 3.0).ramp(0.42, 0.62)
    white = m.mix(wide, (0.60, 0.66, 0.78), (0.80, 0.84, 0.92))
    col = m.mix(snow, (0.014, 0.016, 0.02), white)
    rough = snow * 0.6 + (1 - snow) * (0.26 - wet * 0.2)
    bump = m.bump(fine * 0.5 + m.noise(geo, 3.0, 4.0) * snow * 0.4, 0.5, 0.12)
    return m.done(m.pbr(col, rough, normal=bump, spec=0.6))


def plain(name, col, rough=0.6, metal=0.0, snowy=True):
    m = Mat(name)
    if not snowy:
        return m.done(m.pbr(col, rough, metal))
    geo = m.nt.nodes.new('ShaderNodeNewGeometry')
    up = m.xyz(geo.outputs['Normal'])[2].ramp(0.35, 0.75)
    return m.done(m.pbr(m.mix(up, col, (0.78, 0.82, 0.9)), up * 0.3 + rough * 0.6, metal))


def tower(rng, mats, w, d, h, style):
    """Башня с уступами, рёбрами, карнизами и крышей. mats: фасад, камень, свет карниза, красный маяк, металл"""
    b = Build()
    z, cw, cd = 0.0, w, d
    b.box(0, 0, 0, w + 1.2, d + 1.2, 5.2, 0)  # первый этаж с витринами
    b.box(0, 0, 4.6, w + 2.2, d + 2.2, 0.5, 1, 0.1)
    z = 5.1
    steps = {0: [1.0], 1: [0.55, 0.3, 0.15], 2: [0.7, 0.3], 3: [0.42, 0.26, 0.18, 0.14]}[style]
    for i, part in enumerate(steps):
        hh = (h - 5.1) * part
        b.box(0, 0, z, cw, cd, hh, 0)
        if style != 2 or i == 0:  # вертикальные рёбра
            for side, (length, other) in enumerate(((cw, cd), (cd, cw))):
                n = max(2, int(length / 4.8))
                for j in range(n + 1):
                    p = -length / 2 + length * j / n
                    for sgn in (-1, 1):
                        x, y = (p, sgn * other / 2) if side == 0 else (sgn * other / 2, p)
                        b.box(x, y, z, 0.7, 0.7, hh, 1)
        z += hh
        b.box(0, 0, z - 0.2, cw + 1.1, cd + 1.1, 0.9, 1, 0.12)  # карниз
        if rng.random() < 0.4:
            b.box(0, 0, z + 0.7, cw + 0.5, cd + 0.5, 0.22, 2)  # светящаяся кромка
        cw, cd = cw * rng.uniform(0.66, 0.8), cd * rng.uniform(0.66, 0.8)
    tw, td = cw / 0.75, cd / 0.75
    for _ in range(rng.randint(3, 6)):  # крыша: вентиляция и надстройки
        s = rng.uniform(1.6, 4.0)
        b.box(rng.uniform(-tw, tw) * 0.3, rng.uniform(-td, td) * 0.3, z + 0.6, s, s * rng.uniform(0.7, 1.6), rng.uniform(1.2, 3.2), 1, 0.1)
    if h > 80:
        a = rng.uniform(12, 30)
        b.tube(0, 0, z, 0.35, a, 4, 8, 0.08)
        b.tube(0, 0, z, 1.0, a * 0.3, 4, 8, 0.5)
        b.ball(0, 0, z + a, 0.55, 3)
    return b.mesh('башня', mats)


def car(paint, dark, front, back):
    b = Build()
    b.box(0, 0, 0.32, 1.86, 4.5, 0.55, 0, 0.16)
    b.box(0, -0.25, 0.82, 1.6, 2.35, 0.58, 1, 0.24)
    b.box(0, -0.25, 1.33, 1.42, 1.7, 0.1, 0, 0.04)
    for x in (-0.86, 0.86):
        for y in (-1.4, 1.4):
            b.tube(x, y, 0.02, 0.34, 0.66, 1, 10)
    for x in (-0.64, 0.64):
        b.box(x, 2.24, 0.6, 0.42, 0.06, 0.14, 2)
        b.box(x, -2.24, 0.66, 0.5, 0.06, 0.12, 3)
    return b.mesh('машина', [paint, dark, front, back])


def tree(rng, needle, bulbs):
    b = Build()
    h = 8.5
    b.tube(0, 0, 0, 0.22, 1.6, 0, 8)
    for i in range(7):
        k = i / 7
        b.tube(0, 0, 1.0 + k * h * 0.86, 2.5 * (1 - k) + 0.25, 1.9 - k * 0.6, 0, 18, 0.12)
    for i in range(150):  # гирлянда спиралью
        k = i / 150
        a = k * math.tau * 9
        r = (2.45 * (1 - k) + 0.18)
        b.ball(math.cos(a) * r, math.sin(a) * r, 1.25 + k * h * 0.94, 0.055, 1 + (i % 5 == 0), 1)
    b.ball(0, 0, h + 1.35, 0.3, 2, 2)
    return b.mesh('ёлка', [needle, *bulbs])


def world(p):
    """Город, машины, площадь и снег; камеру ставит тот, кто снимает"""
    rng = random.Random(p.get('seed', 7))
    frames = p['frames']
    kit.fog(low=0.0052, high=0.0011, height=34, warm=(0.150, 0.098, 0.098), cold=(0.026, 0.044, 0.092))
    kit.sky((0.020, 0.034, 0.070), (0.0035, 0.007, 0.020), (0.115, 0.070, 0.070))

    stone = [plain('камень тёмный', (0.10, 0.10, 0.115)), plain('камень светлый', (0.26, 0.23, 0.21)), plain('сталь', (0.16, 0.19, 0.23), 0.35, 0.5)]
    faces = [
        facade('стекло', (0.05, 0.065, 0.085), 2.1, 3.6, 0.42, True),
        facade('кирпич', (0.17, 0.10, 0.075), 2.6, 3.8, 0.34),
        facade('бетон', (0.20, 0.195, 0.19), 2.3, 3.5, 0.38),
        facade('тёмный', (0.045, 0.045, 0.055), 3.0, 4.0, 0.46, True),
    ]
    edge = [glow('кромка тёплая', WARM, 5), glow('кромка голубая', ICE, 5)]
    beacon = glow('маяк', RED, 60)
    metal = plain('антенна', (0.1, 0.1, 0.11), 0.4, 0.8)

    protos = []
    for i in range(14):
        tall = i >= 5
        h = rng.uniform(95, 190) if tall else rng.uniform(34, 70)
        mats = [faces[i % 4], stone[i % 3], edge[i % 2], beacon, metal]
        w = rng.uniform(21, 29)
        protos.append((tower(rng, mats, w, rng.uniform(21, 29), h, rng.choice([0, 1, 2, 3]) if tall else rng.choice([0, 2])), h))

    def house(x, y, pool):
        me, _h = rng.choice(pool)
        o = obj('дом', me, None, (x, y, 0), rng.choice([0, math.pi / 2, math.pi]))
        o.scale.z = rng.uniform(0.85, 1.15)

    low, high = protos[:5], protos[5:]
    near = ROAD + WALK + 15.5
    y = -858.0
    while y < PLAZA + 620:
        cross = int((y + 858) / 33) % 5 == 4  # поперечная улица
        if not cross:
            for s in (-1, 1):
                if abs(y - PLAZA) > 62 or y < PLAZA - 62:
                    house(s * near, y, low if rng.random() < 0.38 else high)
                elif y > PLAZA:
                    house(s * (near + 20), y, high)
                for row in range(1, 13):
                    if rng.random() < 0.93:
                        house(s * (near + row * 35 + (12 if row > 2 else 0)), y + rng.uniform(-3, 3), high if rng.random() < 0.35 + row * 0.05 else low)
        y += 33
    for x in range(-60, 61, 34):  # задник площади
        house(x, PLAZA + 118 + rng.uniform(0, 12), high)
        house(x + 12, PLAZA + 165, high)

    g = Build()
    g.box(0, 100, -1, 5000, 5000, 1, 0)
    obj('земля', g.mesh('земля', [ground(p.get('clean', 0.0))]))
    w = Build()
    walk = plain('тротуар', (0.22, 0.22, 0.24))
    for s in (-1, 1):
        w.box(s * (ROAD + WALK / 2), (PLAZA - 46 - 420) / 2, 0, WALK, PLAZA - 46 + 420, 0.22, 0, 0.05)
    obj('тротуар', w.mesh('тротуар', [walk]))

    # фонари: столб и тёплый свет
    pole = plain('столб', (0.05, 0.05, 0.055), 0.4, 0.6)
    bulb = glow('лампа', (1.0, 0.70, 0.40), 55)
    b = Build()
    b.tube(0, 0, 0, 0.11, 8.2, 0, 8)
    b.tube(0, 0, 0, 0.24, 0.9, 0, 8)
    b.box(-1.1, 0, 8.1, 2.4, 0.12, 0.12, 0)
    b.box(-2.0, 0, 7.98, 0.95, 0.3, 0.1, 1)
    post = b.mesh('фонарь', [pole, bulb])
    needle = plain('хвоя', (0.02, 0.05, 0.03), 0.8)
    fir = tree(rng, needle, [glow('огонёк', (1.0, 0.62, 0.25), 45), glow('звезда', (1.0, 0.85, 0.55), 60)])
    for i, yy in enumerate(range(-240, int(PLAZA) - 50, 24)):
        for s in (-1, 1):
            obj('фонарь', post, None, (s * (ROAD + 0.9), yy, 0.2), 0 if s > 0 else math.pi)
            if yy > -170:
                lamp('SPOT', (s * (ROAD - 1.1), yy, 7.9), (1.0, 0.60, 0.30), 2600, 0.35, (s * (ROAD - 2), yy, 0), 118)
            if i % 2:
                obj('ёлка', fir, None, (s * (ROAD + 4.4), yy + 12, 0.2), rng.random() * 6, (1, 1, rng.uniform(0.85, 1.1)))

    # машины: к нам — фары, от нас — красные огни
    front, back = glow('фара', (1.0, 0.93, 0.82), 130), glow('стоп', (1.0, 0.03, 0.015), 38)
    dark = plain('стекло машины', (0.01, 0.01, 0.013), 0.1, 0, False)
    cars = [car(plain('краска', c, 0.25, 0.2, False), dark, front, back) for c in ((0.5, 0.5, 0.52), (0.02, 0.02, 0.025), (0.30, 0.02, 0.02), (0.03, 0.06, 0.16))]
    for lane, sgn in ((-10.2, -1), (-5.6, -1), (5.6, 1), (10.2, 1)):
        yy = -230.0
        while yy < PLAZA - 70:
            v = rng.uniform(11, 16) * sgn
            o = obj('машина', rng.choice(cars), None, (lane, yy, 0), 0 if sgn > 0 else math.pi)
            o.keyframe_insert('location', index=1, frame=-1)
            o.location.y = yy + v * frames / p['fps'] * p.get('pace', 1)
            o.keyframe_insert('location', index=1, frame=frames)
            for fc in kit.curves(o):
                for k in fc.keyframe_points:
                    k.interpolation = 'LINEAR'
            yy += rng.uniform(13, 34)

    hero(p, rng)
    snowfall(rng, frames, p['fps'])

    # луна сзади сбоку: холодный контур на домах
    lamp('SUN', (0, 0, 300), (0.50, 0.66, 1.0), 0.16, target=(140, -190, 0))

    lines = [s.strip() for s in p.get('lines') or [] if s.strip()][:2]
    slow = (lambda pts: [(kit.spline([(a, (b, 0, 0)) for a, b in SLOW], u).x, v) for u, v in pts]) if lines else (lambda pts: pts)


def build(p):
    world(p)
    frames = p['frames']
    tall = p['height'] / p['width']
    end = 38 if tall > 1 else 27  # в вертикальном кадре буквы должны занять почти всю ширину
    cam = kit.fly(slow(PATH), slow(LOOK), slow([(0.0, 24), (0.55, 20), (0.85, (20 + end) / 2), (1.0, end)]), frames, bank=0.35, shake=0.05, fps=p['fps'])
    for i, (body, (a, b)) in enumerate(zip(lines, ((0.05, 0.33), (0.56, 0.80)))):
        row = kit.fold(body.upper(), 15 if tall > 1 else 30)
        o = kit.phrase(row, p['line_font'], cam, frames, p['fps'], a, b, tall, near=20.0 if i else 30.0)  # над проспектом фраза меньше, чтобы не задеть дома
        for g in (0.25, 0.6, 0.8):
            p.setdefault('letters', []).append((f'фраза {i + 1}', o, round((a + (b - a) * g) * (frames - 1))))
    title = next(o for o in kit.bpy.data.objects if o.name == 'буквы')
    p.setdefault('letters', []).append(('надпись', title, frames - 1))
    return [(0, cam)]


def hero(p, rng):
    """Буквы на площади: снежно-белое лицо, светящийся контур, за ними световое кольцо"""
    face = Mat('лицо')
    geo = face.nt.nodes.new('ShaderNodeNewGeometry').outputs['Position']
    n = face.noise(geo, 1.4, 6.0)
    lit = p.get('title_glow', 0.0)
    face = face.done(face.pbr(face.mix(n, *(((0.42, 0.17, 0.02), (0.62, 0.28, 0.04)) if lit else ((0.62, 0.64, 0.70), (0.86, 0.87, 0.9)))), 0.32, 0.0, (1.0, 0.50, 0.07) if lit else None, lit, coat=0.4, normal=face.bump(n, 0.12, 0.05)))
    side = plain('бок', (0.06, 0.065, 0.08), 0.25, 0.7, True)
    rim = glow('контур', (1.0, 0.46, 0.14), 14)
    t = kit.text(p['title'], p['font'], p.get('size', 30), 7.5, 0.28, [face, side, rim], (0, PLAZA, 0.9), spacing=1.04)
    kit.fit_width(t, p.get('wide', 66))
    top = max(v.co.y for v in t.data.vertices) * t.scale.y
    b = Build()
    b.box(0, 0, 0, 84, 22, 0.9, 0, 0.2)
    b.box(0, 0, -0.1, 90, 28, 0.6, 0, 0.2)
    obj('помост', b.mesh('помост', [plain('помост', (0.06, 0.06, 0.07), 0.3)]), None, (0, PLAZA, 0))
    import bpy
    bpy.ops.mesh.primitive_torus_add(major_radius=34, minor_radius=0.42, major_segments=160, minor_segments=10, location=(0, PLAZA + 14, 27), rotation=(math.pi / 2, 0, 0))
    bpy.context.object.data.materials.append(glow('кольцо', p.get('accent', (0.36, 0.62, 1.0)), 26))
    for a in range(0, 360, 30):
        x, z = math.cos(math.radians(a)) * 33, 27 + math.sin(math.radians(a)) * 33
        if z > 1:
            lamp('POINT', (x, PLAZA + 12.5, z), p.get('accent', (0.40, 0.64, 1.0)), 9000, 1.5)
    for x in (-26, 0, 26):  # заполняющий свет на лицо букв
        lamp('AREA', (x, PLAZA - 34, 3), (1.0, 0.80, 0.62), 9000, 9, (x * 0.8, PLAZA, top * 0.55))
    for s in (-1, 1):
        lamp('SPOT', (s * 46, PLAZA - 6, 1), (1.0, 0.45, 0.16), 160000, 1.0, (s * 10, PLAZA, top), 60)


def snowfall(rng, frames, fps):
    flake = glow('снег', (0.72, 0.80, 1.0), 1.1, False)
    r, pts = 26, []
    for _ in range(5200):
        c = kit.spline(PATH, rng.random())
        pts.append((c.x + rng.uniform(-r, r), c.y + rng.uniform(-r, r) + 12, c.z + rng.uniform(-r, r) + 14, rng.uniform(0.018, 0.05)))
    o = obj('снегопад', kit.specks('снегопад', pts, flake))
    o.visible_shadow = o.visible_glossy = o.visible_diffuse = False
    for f, k in ((-1, 0), (frames, 1)):
        o.location = (k * 2.5, 0, -k * 2.3 * frames / fps)
        o.keyframe_insert('location', frame=f)
    for fc in kit.curves(o):
        for key in fc.keyframe_points:
            key.interpolation = 'LINEAR'
