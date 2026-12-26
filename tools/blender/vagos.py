# Вступление «Vagos»: шесть планов со склейками.
# 1 дисклеймер над городом · 2 персонаж и банда на проспекте · 3 форт · 4 цеха · 5 дилеры · 6 площадь с надписью.
# Каждое место стоит в своём углу мира, чтобы планы не мешали друг другу.
import math
import random
import textwrap

import bpy
from mathutils import Vector

import city
import hero
import kit
from city import PLAZA, facade, plain
from kit import Build, Mat, glow, lamp, obj

NEON = (1.0, 0.30, 0.006)  # вывески: насыщеннее, иначе при ярком свечении выгорают в белый
GOLD, SUN, ICE, RED = (1.0, 0.60, 0.07), (1.0, 0.78, 0.28), (0.45, 0.66, 1.0), (1.0, 0.05, 0.02)
CUTS = (0.0, 0.25, 0.50, 0.615, 0.72, 0.825, 1.0)  # начала планов в долях ролика
# подписи по порядку полей окна: дисклеймер, завязка, вывеска, три места, маска
USUAL = ('Все события вымышлены. Это игра', 'Я встал на лидерку', 'VAGOS', 'Форт Занкудо', 'Цеха', 'Дилеры', 'AGNES')
FORT, HALL, ALLEY = 4000.0, 5000.0, 6000.0


def sign(body, font, wide, depth, loc, color, k, turn=0.0, spacing=1.04):
    """Вывеска: светящееся лицо, тёмный бок, шириной wide"""
    o = kit.text(body, font, 10, depth, 0.02 * wide / 10, [glow('вывеска', color, k), plain('короб', (0.03, 0.03, 0.035), 0.4, 0.5, False), glow('кант', color, k * 0.6)], loc, turn, spacing)
    kit.fit_width(o, wide)
    return o


def ground(name, x, size, col, snow=0.5, wet=0.2):
    m = Mat(name)
    pos = m.nt.nodes.new('ShaderNodeNewGeometry').outputs['Position']
    n, f = m.noise(pos, 0.35, 5.0), m.noise(pos, 4.0, 4.0)
    cover = (n + f * 0.25).ramp(0.75 - snow * 0.35, 0.9 - snow * 0.35)
    rough = cover * 0.5 + (1 - cover) * (0.5 - m.noise(pos, 0.5, 2.0).ramp(0.4, 0.6) * wet)
    mat = m.done(m.pbr(m.mix(cover, col, (0.62, 0.67, 0.76)), rough, normal=m.bump(f, 0.4, 0.05)))
    b = Build()
    b.box(0, 0, -1, size, size, 1, 0)
    return obj(name, b.mesh(name, [mat]), None, (x, 0, 0))


# ---------- 2: персонаж и банда ----------
def crew(p, members, spots, y0, x0, start, n, back=False, move='stand', cycle=1.28):
    for i, (x, y, size) in enumerate(spots):
        turn = math.radians((-9, 12, 5, -14, 8, -4, 10, -7)[i % 8]) * (1 if move == 'stand' else 0.25) + (math.pi if back else 0)
        hero.person(members[i % len(members)], (x0 + x, y0 + y, 0.015), turn, size, move, start, n, p['fps'], i * 1.9 + 0.7, cycle * (0.97 + 0.02 * (i % 4)))


def ride(lights, way, start, n):
    """Свет едет вместе с идущими"""
    for o in lights:
        a = o.location.copy()
        for f in (0, n):
            o.location = a + Vector((0, way * f / n, 0))
            o.keyframe_insert('location', frame=start + f)
        for c in kit.curves(o):
            for k in c.keyframe_points:
                k.interpolation = 'LINEAR'


LINE = [(-1.15, 1.3, 1.0), (1.2, 1.2, 1.02), (-2.2, 2.3, 0.97), (2.3, 2.5, 1.0), (-0.55, 2.9, 1.04), (0.7, 3.1, 0.98), (-3.3, 3.6, 1.0), (3.4, 3.8, 1.02)]


def street(p, me, members, start, n):
    y = 60.0
    y0 = y + 2.6
    root, gone = hero.person(me, (0, y0, 0.015), 0, 1, 'walk', start, n, p['fps'], 0.4, 1.36, head=[(0, 0.50), (0.22, 0.48), (0.48, -0.02), (1, 0.0)])  # поднимает голову на ходу
    crew(p, members, LINE, y0, 0, start, n, move='walk', cycle=1.36)
    # свет: контур сзади, мягкое лицо, холод сбоку
    for s in (-1, 1):
        lamp('SPOT', (s * 4.6, y + 8.5, 1.3), SUN, 1300, 0.25, (s * 0.4, y, 1.3), 70)
    ride([lamp('AREA', (0, y0 + 5.5, 5.5), GOLD, 420, 2.5, (0, y0, 1.2)),
          lamp('AREA', (-2.6, y0 - 3.2, 2.5), (1.0, 0.86, 0.68), 62, 1.2, (0, y0, 1.25)),
          lamp('AREA', (2.8, y0 - 2.0, 1.6), ICE, 75, 0.8, (0, y0, 1.2))], -gone, start, n)
    lights = [glow('фара ближняя', (1.0, 0.93, 0.8), 260, False)]
    for s in (-1, 1):  # две машины за спиной светят в кадр
        for d in (-0.62, 0.62):
            b = Build()
            b.ball(0, 0, 0, 0.11, 0, 2)
            obj('фара', b.mesh('фара', lights), None, (s * 4.6 + d, y + 9.2, 0.72))
    paint = city.car(plain('краска чёрная', (0.012, 0.012, 0.014), 0.2, 0.2, False), plain('стекло', (0.01, 0.01, 0.012), 0.1, 0, False), lights[0], lights[0])
    for s in (-1, 1):
        obj('машина банды', paint, None, (s * 4.6, y + 11.6, 0), math.pi, (1.1, 1.1, 1.15))
    for i, (x, dy, z, w, h) in enumerate(((-4, 4.6, 1.6, 12, 6), (4, 5.6, 1.8, 13, 6.5), (0, 7.6, 2.6, 18, 8), (-6, 10, 3.4, 18, 10), (6, 12.5, 4, 20, 11))):
        kit.smoke('дым', (x, y + dy, z), (w, h), (0.62, 0.27, 0.025), 0.5, i * 7.3, 0.5, start + n)
    a, b = p['lines'][1], p['gang']
    sign(b, p['font'], 9.4, 0.9, (0, y + 14.2, 6.1), NEON, 2.0)  # выше голов: иначе герой закрывает середину слова
    sign(a.upper(), p['line_font'], 9.2, 0.2, (0, y + 14.2, 9.0), (1.0, 0.93, 0.82), 1.9, spacing=1.1)
    b = Build()  # опоры вывески
    for s in (-1, 1):
        b.box(s * 4.1, y + 14.8, 0, 0.16, 0.16, 10.2, 0)
    for z in (6.0, 8.75):
        b.box(0, y + 14.8, z, 8.4, 0.1, 0.1, 0)
    obj('опоры', b.mesh('опоры', [plain('опора', (0.03, 0.03, 0.035), 0.5, 0.6)]))
    return dict(path=[(0, (-0.45, y0 - 4.0, 0.40)), (0.5, (-0.2, y0 - gone / 2 - 3.1, 0.92)), (1, (0.0, y0 - gone - 2.35, 1.38))], look=[(0, (0.0, y0, 1.40)), (0.5, (0, y0 - gone / 2, 1.72)), (1, (0, y0 - gone, 1.92))], lens=[(0, 36), (1, 38)], bank=0, shake=0.006, focus=root, fstop=2.0)


# ---------- 3: форт ----------
def fort(p, me, members, start, n):
    rng, x = random.Random(5), FORT
    kit.fog(low=0.006, high=0.0016, height=20, warm=(0.17, 0.085, 0.04), cold=(0.025, 0.035, 0.06))
    ground('плац', x, 900, (0.10, 0.085, 0.065), 0.35)
    steel, wall = plain('ангар', (0.17, 0.19, 0.17), 0.45, 0.4), plain('бетон базы', (0.22, 0.21, 0.19))
    dark, lampm = plain('сетка', (0.02, 0.02, 0.022), 0.5, 0.6, False), glow('свет ангара', (1.0, 0.78, 0.48), 5)
    red = glow('маяк базы', RED, 70)
    for s in (-1, 1):
        for i in range(4):  # арочные ангары с приоткрытыми воротами
            b, r, deep = Build(), 12.0, 34.0
            for k in range(16):
                a0, a1 = math.pi * k / 16, math.pi * (k + 1) / 16
                vs = [b.bm.verts.new((r * math.cos(a), yy, r * 0.82 * math.sin(a))) for a, yy in ((a0, 0), (a1, 0), (a1, deep), (a0, deep))]
                b.bm.faces.new(vs)
            for k in range(6):
                b.box(-r * 0.86 + r * 1.72 * (k + 0.5) / 6, 0.6, 0, r * 0.27 if k in (2, 3) else r * 0.285, 0.3, (6.0, 8.0, 0.01, 0.01, 8.0, 6.0)[k], 0)
            b.box(0, 5, 0, r * 1.2, 0.2, 7.4, 1)
            o = obj('ангар', b.mesh('ангар', [steel, lampm]), None, (x + s * (30 + 8 * (i % 2)), 34 + i * 30, 0), s * -0.5)
            lamp('AREA', (o.location.x - s * 2.5, o.location.y - 5, 5), (1.0, 0.74, 0.42), 3500, 5, (x + s * 14, 20, 0))
    b = Build()  # забор с колючкой
    for i in range(-30, 31):
        b.tube(i * 3.0, 15, 0, 0.05, 3.4, 0, 6)
    for z in (0.4, 1.1, 1.8, 2.5, 3.1, 3.4):
        b.box(0, 15, z, 180, 0.025, 0.025, 0)
    for i in range(600):
        if abs(i - 300) > 18:
            b.box(i * 0.3 - 90, 15, 0.1, 0.014, 0.014, 3.1, 0)
    obj('забор', b.mesh('забор', [dark]), None, (x, 0, 0))
    wires = glow('прожектор', (1.0, 0.95, 0.85), 180, False)
    for s in (-1, 1):  # вышки с прожекторами
        b = Build()
        for dx in (-1.3, 1.3):
            for dy in (-1.3, 1.3):
                b.box(dx, dy, 0, 0.24, 0.24, 9.5, 0)
        for z in (2.6, 5.2, 7.8):
            for d in (-1.3, 1.3):
                b.box(d, 0, z, 0.12, 2.6, 0.12, 0)
                b.box(0, d, z, 2.6, 0.12, 0.12, 0)
        b.box(0, 0, 9.4, 3.8, 3.8, 0.3, 1)
        b.box(0, 0, 9.7, 3.6, 3.6, 1.1, 1)
        b.box(0, 0, 12.0, 4.4, 4.4, 0.35, 1)
        for dx in (-1.6, 1.6):
            for dy in (-1.6, 1.6):
                b.box(dx, dy, 10.8, 0.16, 0.16, 1.3, 0)
        b.ball(0, -1.9, 11.2, 0.34, 2, 2)
        b.ball(0, 0, 12.9, 0.16, 3, 1)
        obj('вышка', b.mesh('вышка', [dark, wall, wires, red]), None, (x + s * 10.5, 20, 0))
        loc = Vector((x + s * 10.5, 18, 11.2))
        ray = kit.beam('луч', loc, (x + s * 12, -14, 0), 30, 0.3, 3.4, (1.0, 0.93, 0.80), 0.42)
        spot = lamp('SPOT', loc, (1.0, 0.93, 0.80), 26000, 0.4, (x, 0, 0), 14)
        spot.rotation_mode = 'QUATERNION'
        for f in range(0, n + 1, 3):  # лучи шарят по земле
            u = f / n
            aim = Vector((x + s * (17 - 13 * u), 1 + 3 * math.sin(u * 3 + s), 0))
            ray.rotation_quaternion = (aim - loc).to_track_quat('Z', 'Y')
            spot.rotation_quaternion = (aim - loc).to_track_quat('-Z', 'Y')
            ray.keyframe_insert('rotation_quaternion', frame=start + f)
            spot.keyframe_insert('rotation_quaternion', frame=start + f)
    for s, lean, far in ((-1, 0.34, 120), (1, 0.30, 135), (-1, 0.10, 170), (1, 0.62, 150)):  # лучи в небо
        loc = Vector((x + s * 26, far, 2))
        ray = kit.beam('луч в небо', loc, loc + Vector((0, 0, 1)), 190, 1.2, 9, (0.85, 0.90, 1.0), 0.30)
        for f in range(0, n + 1, 4):
            a = s * (0.05 - lean * (0.35 + 0.65 * f / n))
            ray.rotation_quaternion = Vector((math.sin(a), 0.1, math.cos(a))).to_track_quat('Z', 'Y')
            ray.keyframe_insert('rotation_quaternion', frame=start + f)
    b = Build()  # диспетчерская
    b.tube(0, 0, 0, 3.4, 26, 0, 12, 2.6)
    b.tube(0, 0, 26, 5.2, 3.4, 1, 16, 6.0)
    b.tube(0, 0, 29.4, 6.4, 0.8, 0, 16)
    b.tube(0, 0, 30, 0.15, 9, 0, 6)
    b.ball(0, 0, 39, 0.5, 2, 1)
    obj('диспетчерская', b.mesh('диспетчерская', [wall, glow('окна вышки', (1.0, 0.8, 0.5), 3), red]), None, (x + 41, 104, 0))
    top, low = textwrap.wrap(p['chapters'][0].upper(), 8)[:2] if ' ' in p['chapters'][0] else (p['chapters'][0].upper(), '')
    o = sign(low or top, p['font'], 36, 2.4, (x, 46, 8.0), NEON, 2.0)
    if low:
        sign(top, p['font'], 25, 2.4, (x, 46, 8.0 + max(v.co.y for v in o.data.vertices) * o.scale.y + 1.5), (1.0, 0.90, 0.75), 1.7)
    for dx, yy, k, at in ((-19, 62, 1.3e6, 0.08), (20, 58, 1.8e6, 0.38), (-5, 84, 3.4e6, 0.62)):  # взрывы за ангарами
        f = start + round(n * at)
        kit.pulse(lamp('POINT', (x + dx, yy, 9), (1.0, 0.42, 0.10), 0, 3.0), [(start - 1, 0), (f - 1, 0), (f + 1, k), (f + 5, k * 0.35), (f + 16, k * 0.06), (start + n, k * 0.02)])
        sparks('искры взрыва', (x + dx, yy, 6), 260, f, p['fps'], 40, 0.16, rng, 1.4, 1.5)
        for j in range(2):
            kit.smoke('дым взрыва', (x + dx + j * 6, yy + 3 + j, 16 + 6 * j), (34, 32), (0.85, 0.24, 0.03), 0.8, dx + j * 3, 0.8, start + n)
    _, gone = hero.person(me, (x + 0.1, 0.5, 0.015), math.pi, 1, 'walk', start, n, p['fps'], 0.2, 1.0)
    crew(p, members, [(-1.25, -0.1, 1.0), (1.35, 0.0, 1.02), (-2.5, 0.7, 1.0), (2.65, 0.6, 1.0)], 0, x, start, n, True, 'walk', 1.0)
    ride([lamp('AREA', (x, -5, 4), (0.5, 0.62, 1.0), 260, 3, (x, 0, 1))], gone, start, n)
    return dict(path=[(0, (x - 0.9, -4.6, 0.7)), (1, (x + 0.4, gone - 3.4, 1.7))], look=[(0, (x, 46, 21)), (1, (x, 46, 18))], lens=[(0, 30), (1, 32)], bank=0, shake=0.05)


def sparks(name, loc, count, f0, fps, speed, size, rng, life=1.1, up=0.9):
    """Искры одной сеткой, движутся покадровой формой: разлёт и падение"""
    mat = glow(name, (1.0, 0.52, 0.14), 60, False)
    dirs = [Vector((rng.gauss(0, 0.6), rng.gauss(0, 0.6), rng.uniform(0.15, 1) * up)) * rng.uniform(0.3, 1) * speed for _ in range(count)]
    o = obj(name, kit.specks(name, [(0, 0, 0, size * rng.uniform(0.4, 1)) for _ in dirs], mat), None, loc)
    base = [v.co.copy() for v in o.data.vertices]
    o.shape_key_add(name='0')
    steps = 8
    for i in range(1, steps + 1):
        t = life * i / steps
        key = o.shape_key_add(name=str(i))
        for j, d in enumerate(dirs):
            at = d * (1 - math.exp(-t * 1.6)) / 1.6 + Vector((0, 0, -4.9 * t * t))
            for q in range(6):
                key.data[j * 6 + q].co = at + base[j * 6 + q] * max(0.0, 1 - (i / steps) ** 2)
        a, b, c = (f0 + round(life * fps * k / steps) for k in (i - 1, i, i + 1))
        for f, v in ((a, 0), (b, 1), (c, 0 if i < steps else 1)):
            key.value = v
            key.keyframe_insert('value', frame=f)
    for fc in kit.curves(o.data.shape_keys):
        for k in fc.keyframe_points:
            k.interpolation = 'LINEAR'
    for f, hide in ((f0 - 1, True), (f0, False), (f0 + round(life * fps), True)):
        o.hide_render = hide
        o.keyframe_insert('hide_render', frame=f)
    o.visible_shadow = False
    return o


# ---------- 4: цеха ----------
def hall(p, me, members, start, n):
    rng, x = random.Random(9), HALL
    kit.fog(low=0.009, high=0.007, height=8, warm=(0.055, 0.050, 0.038), cold=(0.020, 0.030, 0.036))
    concrete, rust = plain('бетон цеха', (0.17, 0.16, 0.145), 0.55, 0, False), plain('ржавчина', (0.16, 0.07, 0.035), 0.6, 0.5, False)
    steel, dark = plain('станок', (0.10, 0.13, 0.13), 0.35, 0.7, False), plain('железо', (0.03, 0.03, 0.035), 0.4, 0.8, False)
    tube, hot = glow('лампа цеха', (1.0, 0.74, 0.42), 14), glow('экран станка', (0.35, 1.0, 0.55), 7)
    ground('пол цеха', x, 140, (0.05, 0.05, 0.052), 0.0, 0.42)
    b = Build()
    for s in (-1, 1):
        b.box(s * 8, 15, 0, 0.6, 90, 9.4, 0)
        for i in range(12):
            yy = -22 + i * 6
            b.box(s * 5.6, yy, 0, 0.5, 0.5, 9, 1, 0.04)
            b.box(s * 5.6, yy, 0, 0.9, 0.9, 0.35, 0)
        for z, r in ((6.6, 0.22), (7.2, 0.14), (5.9, 0.10)):
            b.box(s * 7.3, 15, z, r * 2, 88, r * 2, 1, r * 0.8)
    b.box(0, 60, 0, 17, 0.6, 9.4, 0)
    b.box(0, 15, 9.2, 17, 90, 0.4, 0)
    for i in range(12):  # фермы
        yy = -22 + i * 6
        b.box(0, yy, 8.6, 16, 0.22, 0.22, 3)
        b.box(0, yy, 7.7, 16, 0.16, 0.16, 3)
        for k in range(-7, 8):
            b.box(k * 1.05, yy, 7.75, 0.08, 0.08, 0.95, 3)
        if i % 2 == 0:
            for s in (-1, 1):
                b.box(s * 3.4, yy + 3, 7.1, 0.22, 2.6, 0.1, 4)
    for s in (-1, 1):  # станки, столы, бочки, ящики
        for i in range(8):
            yy, xx = -12 + i * 5.6, s * 4.2
            b.box(xx, yy, 0, 1.5, 2.6, 0.95, 2, 0.06)
            b.box(xx + s * 0.35, yy + 0.4, 0.95, 0.7, 1.1, rng.uniform(0.7, 1.4), 2, 0.05)
            b.box(xx - s * 0.1, yy - 0.5, 0.95, 0.5, 0.06, 0.42, 5)
            b.tube(xx, yy + 0.9, 0.95, 0.12, 1.5, 3, 10)
            if rng.random() < 0.8:
                for _ in range(3):
                    b.tube(xx + s * rng.uniform(1.4, 2.4), yy + rng.uniform(1.4, 2.8), 0, 0.32, 0.92, 1, 14)
            b.box(xx + s * 1.9, yy - 1.2, 0, 1.1, 1.1, rng.uniform(0.7, 1.9), 0, 0.04)
    obj('цех', b.mesh('цех', [concrete, rust, steel, dark, tube, hot]), None, (x, 0, 0))
    for i in range(0, 12, 2):
        for s in (-1, 1):
            lamp('AREA', (x + s * 3.4, -19 + i * 6, 6.9), (1.0, 0.74, 0.42), 120, 1.4, (x + s * 3.0, -19 + i * 6, 0))
            kit.beam('свет лампы', (x + s * 3.4, -19 + i * 6, 7.1), (x + s * 3.4, -19 + i * 6, 0), 7, 0.5, 2.6, (1.0, 0.68, 0.34), 0.13)
    sign(p['chapters'][1].upper(), p['font'], 8.2, 0.5, (x, 4, 3.9), NEON, 2.0)
    b = Build()
    for s in (-1, 1):
        b.box(s * 3.4, 4, 6.0, 0.06, 0.06, 2.8, 0)
    obj('тросы', b.mesh('тросы', [dark]), None, (x, 0, 0))
    hero.person(me, (x, -3.6, 0.015), 0, 1, 'walk', start, n, p['fps'], 1.0, 1.3)
    crew(p, members, [(-1.9, -4.4, 1.0), (1.95, -3.0, 1.0), (-2.5, 1.6, 1.0), (2.6, 3.0, 1.0)], 0, x, start, n)
    lamp('AREA', (x, -9, 3), (1.0, 0.85, 0.65), 45, 2, (x, 0, 1.2))
    for at, s in ((0.0, 1), (0.3, -1), (0.55, 1)):
        f = start + round(n * at)
        place = (x + s * 3.6, -3.5 + at * 6, 1.6)
        sparks('сварка', place, 130, f, p['fps'], 7, 0.022, rng, 0.8, 0.8)
        kit.pulse(lamp('POINT', place, (1.0, 0.62, 0.25), 0, 0.15), [(start - 1, 0), (f, 0), (f + 1, 900), (f + 4, 250), (f + 7, 800), (f + 14, 0)])
    return dict(path=[(0, (x - 1.4, -15.5, 0.7)), (1, (x + 0.5, -8.2, 1.7))], look=[(0, (x, 4, 5.2)), (1, (x, 4, 5.0))], lens=[(0, 34), (1, 33)], bank=0, shake=0.02)


# ---------- 5: дилеры ----------
def alley(p, me, members, start, n):
    rng, x = random.Random(21), ALLEY
    kit.fog(low=0.014, high=0.006, height=12, warm=(0.15, 0.06, 0.07), cold=(0.035, 0.03, 0.06))
    ground('асфальт', x, 300, (0.022, 0.022, 0.026), 0.12, 0.44)
    faces = [facade('кирпич переулка', (0.16, 0.075, 0.05), 1.9, 3.3, 0.22, shops=False), facade('штукатурка', (0.13, 0.12, 0.12), 2.1, 3.5, 0.2, shops=False)]
    rust, dark = plain('лестница', (0.035, 0.03, 0.03), 0.5, 0.6), plain('мусорный бак', (0.04, 0.10, 0.07), 0.45, 0.4)
    for s in (-1, 1):
        for i in range(6):
            b, h = Build(), rng.uniform(15, 27)
            b.box(0, 0, 0, 9, 12, h, 0)
            b.box(0, 0, h - 0.2, 9.5, 12.4, 0.6, 1)
            obj('стена', b.mesh('стена', [faces[(i + (s > 0)) % 2], rust]), None, (x + s * 8.2, -14 + i * 12.3, 0))
        b = Build()  # пожарная лестница, бак, трубы
        for k in range(5):
            b.box(0, 0, 4 + k * 3.4, 1.3, 4.2, 0.08, 0)
            for d in range(9):
                b.box(-s * 0.62, -2.1 + d * 0.52, 4 + k * 3.4, 0.04, 0.04, 1.0, 0)
            b.box(-s * 0.62, 0, 5 + k * 3.4, 0.05, 4.2, 0.05, 0)
            for d in range(12):
                b.box(0, -1.6 + d * 0.27, 4.1 + k * 3.4 + d * 0.28, 0.7, 0.26, 0.05, 0)
        obj('лестница', b.mesh('лестница', [rust]), None, (x + s * 3.05, 3 - s * 7, 0))
        b = Build()
        b.box(0, 0, 0.15, 1.3, 2.2, 1.25, 0, 0.05)
        b.box(0, 0, 1.4, 1.4, 2.3, 0.12, 0, 0.04)
        obj('бак', b.mesh('бак', [dark]), None, (x + s * 2.75, -1.5 + s * 4.5, 0))
    sign(p['chapters'][2].upper(), p['font'], 5.9, 0.28, (x, 7, 3.6), (1.0, 0.02, 0.04), 2.6)
    lamp('AREA', (x, 5.8, 4.4), (1.0, 0.10, 0.16), 300, 3, (x, 0, 0.6))
    b = Build()
    for z in (3.55, 5.35):
        b.box(0, 7.3, z, 7.6, 0.07, 0.07, 0)
    obj('рейки', b.mesh('рейки', [rust]), None, (x, 0, 0))
    front, back = glow('фары в переулке', (1.0, 0.93, 0.8), 150), glow('стопы в переулке', RED, 30)
    obj('машина дилера', city.car(plain('краска дилера', (0.30, 0.012, 0.012), 0.22, 0.3, False), plain('стекло дилера', (0.01, 0.01, 0.012), 0.1, 0, False), front, back), None, (x + 1.15, 13.5, 0), math.pi * 0.96)
    for s in (-0.64, 0.64):
        lamp('SPOT', (x + 1.15 + s, 11.0, 0.72), (1.0, 0.93, 0.8), 900, 0.12, (x - 0.5 + s, -6, 0.2), 60)
    lamp('SPOT', (x - 2.2, 2.2, 6.5), GOLD, 1700, 0.25, (x - 0.9, 2.4, 0), 62)
    kit.beam('фонарь переулка', (x - 2.2, 2.2, 6.5), (x - 1.2, 2.3, 0), 6.6, 0.15, 2.4, GOLD, 0.10)
    hero.person(members[2 % len(members)], (x - 0.95, 2.3, 0.015), 1.0, 1.02, 'stand', start, n, p['fps'], 2.0)
    hero.person(me, (x + 0.30, 1.9, 0.015), -1.0, 1, 'stand', start, n, p['fps'], 4.0)
    hero.person(members[1], (x + 1.75, 3.6, 0.015), -0.5, 1, 'stand', start, n, p['fps'], 5.5)
    lamp('AREA', (x + 1.5, -5, 2.4), ICE, 90, 1.5, (x - 0.6, 2, 1.2))
    for i in range(4):
        kit.smoke('пар', (x + rng.uniform(-2, 2), 5.2 + i * 2.4, 1.6 + i * 0.5), (7, 5.5), (0.62, 0.16, 0.13), 0.35, i * 5.1, 0.6, start + n)
    return dict(path=[(0, (x + 0.8, -7.0, 0.7)), (1, (x - 0.1, -2.6, 1.3))], look=[(0, (x - 0.1, 7, 4.3)), (1, (x - 0.1, 7, 4.0))], lens=[(0, 40), (1, 38)], bank=0, shake=0.02)


# ---------- 6: площадь ----------
def finale(p, me, members, start, n):
    y = PLAZA - 78
    _, gone = hero.person(me, (0, y, 0.015), math.pi, 1, 'walk', start, n, p['fps'], 0.0, 1.4)
    crew(p, members, [(-1.35, -0.5, 1.0), (1.3, -0.4, 1.02), (-2.5, -1.0, 0.98), (2.5, -0.9, 1.0), (-3.6, -1.6, 1.0), (3.6, -1.5, 1.02)], y, 0, start, n, True, 'walk', 1.4)
    lamp('AREA', (0, y - 6, 4.5), (0.55, 0.68, 1.0), 150, 3, (0, y, 1))
    lamp('AREA', (0, y + 9, 5), GOLD, 420, 4, (0, y, 1))
    return dict(path=[(0, (0.6, y - 2.6, 1.35)), (1, (0.0, y - 2.2, 2.0))], look=[(0, (0, PLAZA, 30)), (1, (0, PLAZA, 27))], lens=[(0, 31), (1, 34)], bank=0, shake=0.012)


def clear_road(spans):
    """Убрать с дороги машины, которые на плане проезжают там, где идёт банда"""
    s = bpy.context.scene
    cars = [o for o in bpy.data.objects if o.name.startswith('машина') and o.animation_data]
    for a, b, near, far in spans:
        bad = set()
        for f in (a, (a + b) // 2, b):
            s.frame_set(f)
            bad |= {o for o in cars if near < o.matrix_world.translation.y < far}
        for o in bad:
            for f, hide in ((a - 1, False), (a, True), (b - 1, True), (b, False)):
                o.hide_render = hide
                o.keyframe_insert('hide_render', frame=f)


def build(p):
    said = p.get('lines') or []
    texts = [(said[i].strip() if i < len(said) else '') or usual for i, usual in enumerate(USUAL)]
    p['lines'], p['gang'], p['chapters'], p['mask'] = texts[:2], texts[2].upper(), texts[3:6], texts[6].upper()
    p.setdefault('title_glow', 0.8)
    p.setdefault('clean', 0.55)
    kit.bloom()
    p.setdefault('accent', (1.0, 0.62, 0.10))
    frames, fps, tall = p['frames'], p['fps'], p['height'] / p['width']
    cut = [round(c * frames) for c in CUTS]
    long = [b - a for a, b in zip(cut, cut[1:])]
    city.world(p)
    clear_road([(cut[1], cut[2], 45, 80), (cut[5], frames, PLAZA - 95, PLAZA - 45)])
    me = hero.body(p['font'], p['mask'])
    gang = [hero.body(p['font'], '', c, pose, True) for c, pose in (((0.52, 0.40, 0.012), 'bat'), ((0.60, 0.47, 0.015), 'cross'), ((0.10, 0.085, 0.02), 'down'), ((0.50, 0.42, 0.02), 'down'))]
    shots = [dict(path=[(0, (-95, -600, 262)), (0.5, (-42, -455, 236)), (1, (-4, -300, 196))], look=[(0, (10, -150, 96)), (0.5, (4, -60, 78)), (1, (0, 40, 52))], lens=[(0, 25), (1, 22)], bank=0.5, shake=0.05)]
    shots.append(street(p, me, gang, cut[1], long[1]))
    shots.append(fort(p, me, gang, cut[2], long[2]))
    shots.append(hall(p, me, gang, cut[3], long[3]))
    shots.append(alley(p, me, gang, cut[4], long[4]))
    shots.append(finale(p, me, gang, cut[5], long[5]))
    out = []
    for i, s in enumerate(shots):
        wide = 1 if tall > 1 else 0.68  # в горизонтальном кадре объектив шире, чтобы буквы и люди не резались
        c = kit.fly(s['path'], s['look'], [(k, v * wide) for k, v in s['lens']], long[i], s['bank'], s['shake'], fps, cut[i])
        if s.get('focus'):
            c.data.dof.use_dof, c.data.dof.focus_object, c.data.dof.aperture_fstop = True, s['focus'], s['fstop']
        if i == 0:
            row = kit.fold(p['lines'][0].upper(), 15 if tall > 1 else 30)
            kit.phrase(row, p['line_font'], c, long[0], fps, 0.07, 0.985, tall, start=0)
        out.append((cut[i], c))
    return out
