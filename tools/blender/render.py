# blender -b --factory-startup -P render.py -- задание.json
# Задание: {scene, width, height, fps, seconds, samples, out, only:[кадры] | null, …поля сцены}. Печатает «КАДР n из N».
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import importlib  # noqa: E402
import subprocess  # noqa: E402
import kit  # noqa: E402


GAMES = ('gta5', 'ragemp', 'stalcraft')


def whole(path):
    """Кадр дописан до конца: после внезапного отключения компьютера файл бывает забит нулями"""
    try:
        with open(path, 'rb') as f:
            head = f.read(8)
            f.seek(-8, 2)
            return head == b'\x89PNG\r\n\x1a\n' and f.read(4) == b'IEND'
    except OSError:
        return False


def busy():
    r = subprocess.run(['tasklist', '/FO', 'CSV', '/NH'], capture_output=True)
    return any(g in r.stdout.decode('utf8', 'ignore').lower() for g in GAMES)


def main():
    with open(sys.argv[sys.argv.index('--') + 1], encoding='utf8') as f:
        p = json.load(f)
    p['frames'] = round(p['seconds'] * p['fps'])
    kit.clear()
    kit.setup(p['width'], p['height'], p['fps'], p['frames'], p.get('samples', 64))
    t = time.time()
    shots = importlib.import_module(p['scene']).build(p)
    if 'track.json' not in os.listdir(p['out']):  # в готовом дворе путь камеры постоянный и проверен
        near, at = kit.clearance(shots, p['frames'])
        print(f'ЗАЗОР {near:.1f} м на кадре {at}', flush=True)
    print(f'СОБРАНО за {time.time() - t:.1f} с, объектов {len(bpy.data.objects)}, сеток {len(bpy.data.meshes)}', flush=True)
    for line in kit.layout(shots, p.pop('letters', []), p['frames']):
        print('КАДРИРОВКА', line, flush=True)
    if p.get('check'):
        return
    s = bpy.context.scene
    todo = p.get('only') or range(p['frames'])
    for n, f in enumerate(todo):
        path = os.path.join(p['out'], f'{f:05d}.png')
        if not p.get('only') and whole(path):
            continue  # продолжаем прерванный рендер
        if busy():  # вместе с игрой видеокарта и блок питания не тянут: ждём, пока её закроют
            print('ЖДУ: запущена игра', flush=True)
            while busy():
                time.sleep(20)
        t = time.time()
        s.frame_set(f)
        s.camera = kit.camera_at(shots, f)
        s.render.filepath = path + '.part.png'
        bpy.ops.render.render(write_still=True)
        os.replace(path + '.part.png', path)
        print(f'КАДР {n + 1} из {len(todo)} {time.time() - t:.1f} с', flush=True)


try:
    main()
except Exception:
    import traceback

    traceback.print_exc()
    print('ОШИБКА', flush=True)
    sys.exit(1)
