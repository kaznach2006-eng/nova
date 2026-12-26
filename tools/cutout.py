"""Вырезание объекта из видео для Nova: SAM 2 ведёт маску по кадрам, край уточняется по картинке.

Запускает src/preload/cutout.ts интерпретатором из папки cutout. Задания — строки JSON в stdin:
{"cmd": "pick", "path", "t", "points": [[x, y, 1|0], ...]}  — маска объекта на одном кадре (точки в долях кадра)
{"cmd": "run", "path", "from", "fps", "count", "at", "points", "out", "args"} — весь отрезок в файл с прозрачностью
Ответы — строки JSON в stdout: {"ready"}, {"pick": png в base64}, {"part": доля}, {"done", "lost"}, {"error"}.
"""
import base64
import json
import os
import subprocess
import sys
import threading
from pathlib import Path

HOME = Path(sys.argv[1])
FFMPEG = sys.argv[2]
sys.path.insert(0, str(HOME))
sys.stdout.reconfigure(encoding="utf-8")
sys.stdin.reconfigure(encoding="utf-8")

import cv2  # noqa: E402
import numpy as np  # noqa: E402
import torch  # noqa: E402
import torch.nn.functional as F  # noqa: E402
import sam2.sam2_video_predictor as video_predictor  # noqa: E402
from sam2.build_sam import build_sam2_video_predictor  # noqa: E402
from sam2.sam2_image_predictor import SAM2ImagePredictor  # noqa: E402

SIDE = 1024  # в таком размере кадр видит нейросеть
CHUNK = 160  # кадров за один заход: дальше маска последнего кадра подсказывает следующему куску
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)
HIDDEN = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0


SPEAK = threading.Lock()  # пишут два потока: строки не должны перемешаться


def say(**kw) -> None:
    with SPEAK:
        sys.stdout.write(json.dumps(kw) + "\n")
        sys.stdout.flush()


def reader(path: str, start: float, fps: float, count: int, size: tuple[int, int], color: list[str]):
    """Кадры RGB подряд; первый — тот, что на экране в секунду start (как в reverse.ts)."""
    w, h = size
    seek = max(0.0, start - 0.5)
    vf = (
        f"setpts=PTS-{start - seek:.6f}/TB,fps={fps}:round=up:start_time=0,"
        f"tpad=stop_mode=clone:stop={count},trim=end_frame={count},"
        f"scale={w}:{h}:flags=bicubic:in_color_matrix={color[0]}:in_range={color[1]}:out_range=pc,format=rgb24"
    )
    p = subprocess.Popen(
        [FFMPEG, "-v", "error", "-hwaccel", "auto", "-ss", f"{seek:.6f}", "-t", f"{start - seek + count / fps + 0.2:.6f}",
         "-i", path, "-map", "0:v:0", "-vf", vf, "-f", "rawvideo", "pipe:1"],
        stdout=subprocess.PIPE, stdin=subprocess.DEVNULL, creationflags=HIDDEN, bufsize=1 << 24,
    )
    try:
        for _ in range(count):
            b = p.stdout.read(w * h * 3)
            if len(b) < w * h * 3:
                break
            yield np.frombuffer(b, np.uint8).reshape(h, w, 3)
    finally:
        p.kill()
        p.wait()


class Cutter:
    def __init__(self) -> None:
        self.model = build_sam2_video_predictor(
            "configs/sam2.1/sam2.1_hiera_l.yaml", str(HOME / "models" / "sam2.1_hiera_large.pt"), device="cuda"
        )
        # разбор кадра — самое долгое место; веса сразу в половинной точности дают −14% времени при той же маске
        eyes = self.model.image_encoder.to(torch.bfloat16)
        look = eyes.forward
        eyes.forward = lambda x: look(x.to(torch.bfloat16))
        self.still = SAM2ImagePredictor(self.model)
        self.seen = None  # кадр, который уже разобран
        self.image = None
        self.detector = None
        self.found = None

    # ---- люди на кадре: рамки по убыванию уверенности и размера
    def people(self) -> list[list[float]]:
        if self.found is None:
            if self.detector is None:
                from torchvision.models.detection import fasterrcnn_resnet50_fpn_v2

                net = fasterrcnn_resnet50_fpn_v2(weights=None, weights_backbone=None, box_score_thresh=0.35)
                net.load_state_dict(torch.load(HOME / "models" / "det.pth", weights_only=True))
                self.detector = net.eval().cuda()
            x = torch.from_numpy(self.image).cuda().permute(2, 0, 1).float() / 255
            with torch.autocast("cuda", enabled=False):
                r = self.detector([x])[0]
            boxes = [(b, s) for b, s, k in zip(r["boxes"].tolist(), r["scores"].tolist(), r["labels"].tolist()) if k == 1]
            self.found = [b for b, _ in sorted(boxes, key=lambda v: -v[1] * (v[0][3] - v[0][1]))]
        return self.found

    def thing(self, x: float, y: float) -> np.ndarray:
        masks, scores, _ = self.still.predict(np.array([[x, y]], np.float32), np.array([1]), multimask_output=True)
        return masks[int(scores.argmax())] > 0

    # ---- один кадр: что выбрано щелчками; без щелчков — самый заметный человек
    def pick(self, job: dict) -> np.ndarray:
        key = (job["path"], round(job["t"], 4))
        if self.seen != key:
            self.image = next(reader(job["path"], job["t"], job["fps"], 1, job["size"], job["color"]), None)
            if self.image is None:
                raise RuntimeError("кадр не читается")
            self.image = self.image.copy()
            self.still.set_image(self.image)
            self.seen, self.found = key, None
        h, w = self.image.shape[:2]
        pts = np.array([[x * w, y * h] for x, y, _ in job["points"]], np.float32)
        lab = np.array([k for *_, k in job["points"]], np.int32)
        # один щелчок двусмысленный: рукав, кофта или весь человек. Попал в человека — берём его целиком
        plus, minus = pts[lab == 1], pts[lab == 0]
        inside = [b for b in self.people() if not len(plus) or (b[0] <= plus[0][0] <= b[2] and b[1] <= plus[0][1] <= b[3])]
        if inside:
            box = np.array(min(inside, key=lambda b: (b[2] - b[0]) * (b[3] - b[1])) if len(plus) else inside[0], np.float32)
            mask = self.still.predict(minus if len(minus) else None, np.zeros(len(minus), np.int32) if len(minus) else None, box=box[None], multimask_output=False)[0][0] > 0
        elif len(plus):
            mask = np.zeros((h, w), bool)
        else:
            return np.zeros((h, w), np.uint8)
        # щелчок мимо выбранного добавляет предмет (птица на плече), щелчок «убрать» вычитает его
        for x, y in plus:
            if not mask[int(y), int(x)]:
                mask |= self.thing(x, y)
        for x, y in minus:
            if mask[int(y), int(x)]:
                mask &= ~self.thing(x, y)
        return clean(mask.astype(np.uint8))

    # ---- кусок записи: маски кадров по одной, по подсказке на первом (или на последнем, если back)
    def chunk(self, frames: list[np.ndarray], hint: np.ndarray, box: tuple[int, int, int, int]):
        x0, y0, x1, y1 = box
        h, w = y1 - y0, x1 - x0
        small = [cv2.resize(f[y0:y1, x0:x1], (SIDE, SIDE), interpolation=cv2.INTER_AREA if w > SIDE else cv2.INTER_CUBIC) for f in frames]
        images = torch.empty(len(small), 3, SIDE, SIDE, dtype=torch.float16)
        for i, s in enumerate(small):
            images[i] = torch.from_numpy(((s.astype(np.float32) / 255 - MEAN) / STD).transpose(2, 0, 1).copy())
        video_predictor.load_video_frames = lambda **_: (images, h, w)  # кадры уже в памяти, папка с JPEG не нужна
        st = self.model.init_state(video_path="", offload_video_to_cpu=True)
        self.model.add_new_mask(st, frame_idx=0, obj_id=1, mask=torch.from_numpy(hint[y0:y1, x0:x1] > 0))
        try:
            for _, _, logits in self.model.propagate_in_video(st):
                yield (torch.sigmoid(logits[0, 0].float()) * 255).byte().cpu().numpy()
        finally:
            self.model.reset_state(st)

    def run(self, job: dict) -> None:
        total, fps, (W, H) = job["count"], job["fps"], job["size"]
        at = min(total - 1, max(0, round((job["at"] - job["from"]) * fps)))
        first = self.pick({**job, "t": job["from"] + at / fps})
        if first.sum() < 40:
            raise RuntimeError("на этом кадре объект не найден")
        self.seen = None
        self.still.reset_predictor()
        # на 50–60 к/с нейросеть смотрит через кадр, а маска между ними переносится по движению картинки
        step = 2 if fps >= 48 else 1
        need = len(range(at % step, total, step))
        store: dict[int, tuple[bytes, tuple[int, int, int, int]]] = {}
        done = 0
        wrote = 0
        fresh = threading.Condition()  # маски готовит нейросеть, а файл в это же время пишет второй поток
        stop = False
        result: list = []

        def tell() -> None:
            say(part=round(0.85 * done / need + 0.15 * wrote / total, 4))

        def ready(n: int) -> None:
            nonlocal wrote
            # между кадрами нейросети нужны обе соседние маски
            want = [k for k in ((n,) if (n - at) % step == 0 else (n - 1, n + 1)) if 0 <= k < total]
            with fresh:
                fresh.wait_for(lambda: stop or all(k in store for k in want))
            if stop:
                raise InterruptedError
            for k in [k for k in store if k < n - 1]:
                del store[k]
            wrote = n
            if n % 15 == 0:
                tell()

        def writing() -> None:
            try:
                with torch.inference_mode(), torch.autocast("cuda", dtype=torch.bfloat16):
                    result.append(self.write(job, store, ready))
            except BaseException as e:  # noqa: BLE001 — ошибку поднимет главный поток
                result.append(e)

        def walk(back: bool) -> None:
            nonlocal done
            hint, i, wide = first, at, False
            while True:
                far = min(CHUNK - 1, (i if back else total - 1 - i) // step)  # на сколько шагов уйдёт этот кусок
                if far == 0 and done:
                    break
                if result:
                    return  # запись сорвалась: дальше считать незачем
                a, b = (i - far * step, i + 1) if back else (i, i + far * step + 1)
                frames = [f.copy() for k, f in enumerate(reader(job["path"], job["from"] + a / fps, fps, b - a, (W, H), job["color"])) if k % step == 0]
                if len(frames) < far + 1:
                    raise RuntimeError(f"прочитано {len(frames)} кадров из {far + 1}")
                if back:
                    frames.reverse()
                box = around(hint)
                if wide:
                    box, wide = (0, 0, W, H), False
                m, last = None, 0
                for k, m in enumerate(self.chunk(frames, hint, box)):
                    if k and box != (0, 0, W, H) and touches(m, box, (W, H)):
                        wide = True  # объект выходит за рамку, в которой его искали: дальше смотрим весь кадр
                        break
                    last = k
                    if k or not done:  # первый кадр куска уже посчитан прошлым куском
                        item = (cv2.imencode(".png", m, [cv2.IMWRITE_PNG_COMPRESSION, 1])[1].tobytes(), box)
                        with fresh:
                            store[i - k * step if back else i + k * step] = item
                            done += 1
                            fresh.notify_all()
                    if k % 8 == 0:
                        tell()
                    if k == 0 or m.max() > 127:
                        good = m
                full = np.zeros((H, W), np.uint8)
                full[box[1]:box[3], box[0]:box[2]] = (good if wide else m) > 127
                if full.sum() >= 40:
                    hint = full
                i += -last * step if back else last * step

        # сначала к началу отрезка: тогда файл можно писать подряд, пока считается остальное
        pen = threading.Thread(target=writing, daemon=True)
        try:
            walk(True)
            pen.start()
            walk(False)
            pen.join()
        except BaseException:
            with fresh:
                stop = True
                fresh.notify_all()
            if pen.ident:
                pen.join()
            raise
        lost = result[0]
        if isinstance(lost, BaseException):
            raise lost
        say(done=True, lost=round(lost / total, 4))

    # ---- второй проход: мягкий край по картинке, чистый цвет на краю, файл с прозрачностью
    def write(self, job: dict, store: dict, ready) -> int:
        total, fps, (W, H) = job["count"], job["fps"], job["size"]
        enc = subprocess.Popen(
            [FFMPEG, "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{W}x{H}", "-r", str(fps), "-i", "pipe:0", *job["args"], job["out"]],
            stdin=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=HIDDEN,
        )
        lost = 0
        try:
            frames = with_next(reader(job["path"], job["from"], fps, total, (W, H), job["color"]))
            for n, (prev, img, after) in enumerate(frames):
                ready(n)
                if n in store:
                    m, (x0, y0, x1, y1) = unpack(store[n])
                else:
                    m, (x0, y0, x1, y1) = between(store.get(n - 1), store.get(n + 1), prev, img, after)
                out = np.zeros((H, W, 4), np.uint8)
                hard = clean((m > 100).astype(np.uint8))
                ys, xs = np.where(hard.any(1))[0], np.where(hard.any(0))[0]
                if len(ys) == 0:
                    lost += 1
                else:
                    pad = 24
                    a, b = max(0, ys[0] - pad), min(m.shape[0], ys[-1] + pad + 1)
                    c, d = max(0, xs[0] - pad), min(m.shape[1], xs[-1] + pad + 1)
                    out[y0 + a:y0 + b, x0 + c:x0 + d] = edge(img[y0 + a:y0 + b, x0 + c:x0 + d], m[a:b, c:d], hard[a:b, c:d])
                enc.stdin.write(out.tobytes())
            enc.stdin.close()
        except InterruptedError:
            enc.kill()
            raise
        except OSError:
            pass  # кодировщик закрылся раньше: причину скажет он сам
        log = enc.stderr.read().decode("utf-8", "replace").strip()
        if enc.wait() != 0:
            raise RuntimeError("ffmpeg: " + " ".join(log.splitlines()[-2:]))
        return lost


def with_next(frames):
    """Тройки кадров: прошлый, этот, следующий (на краях None)."""
    prev, cur = None, None
    for f in frames:
        if cur is not None:
            yield prev, cur, f
        prev, cur = cur, f
    if cur is not None:
        yield prev, cur, None


def unpack(item: tuple[bytes, tuple[int, int, int, int]]) -> tuple[np.ndarray, tuple[int, int, int, int]]:
    return cv2.imdecode(np.frombuffer(item[0], np.uint8), 0), item[1]


def between(before, after, prev, img, nxt) -> tuple[np.ndarray, tuple[int, int, int, int]]:
    """Маска кадра, который нейросеть не смотрела: соседние маски сдвигаются по движению картинки и усредняются."""
    sides = [(unpack(s), f) for s, f in ((before, prev), (after, nxt)) if s is not None and f is not None]
    x0 = min(s[0][1][0] for s in sides)
    y0 = min(s[0][1][1] for s in sides)
    x1 = max(s[0][1][2] for s in sides)
    y1 = max(s[0][1][3] for s in sides)
    h, w = y1 - y0, x1 - x0
    # считаем только вокруг объекта
    whole = []
    for (m, (a, b, c, d)), f in sides:
        full = np.zeros((h, w), np.uint8)
        full[b - y0:d - y0, a - x0:c - x0] = m
        whole.append((full, f))
    hit = np.maximum.reduce([m for m, _ in whole]) > 60
    if not hit.any():
        return whole[0][0], (x0, y0, x1, y1)
    ys, xs = np.where(hit.any(1))[0], np.where(hit.any(0))[0]
    t, e, l, r = max(0, ys[0] - 32), min(h, ys[-1] + 33), max(0, xs[0] - 32), min(w, xs[-1] + 33)
    gray = lambda f: cv2.cvtColor(np.ascontiguousarray(f[y0 + t:y0 + e, x0 + l:x0 + r]), cv2.COLOR_RGB2GRAY)  # noqa: E731
    g = gray(img)
    flow = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_FAST)
    gx, gy = np.meshgrid(np.arange(r - l, dtype=np.float32), np.arange(e - t, dtype=np.float32))
    acc = np.zeros((e - t, r - l), np.float32)
    for m, f in whole:
        v = flow.calc(g, gray(f), None)
        acc += cv2.remap(m[t:e, l:r], gx + v[..., 0], gy + v[..., 1], cv2.INTER_LINEAR)
    out = np.zeros((h, w), np.uint8)
    out[t:e, l:r] = (acc / len(whole)).astype(np.uint8)
    return out, (x0, y0, x1, y1)


def clean(m: np.ndarray) -> np.ndarray:
    """Без мусора вокруг и дырок внутри; просветы (между рукой и телом) остаются."""
    n, lab, st, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
    if n > 2:
        big = st[1:, cv2.CC_STAT_AREA].max()
        keep = np.zeros(n, np.uint8)
        keep[1:] = st[1:, cv2.CC_STAT_AREA] > big * 0.004
        m = keep[lab]
    area = int(m.sum())
    n, lab, st, _ = cv2.connectedComponentsWithStats(1 - m, connectivity=4)
    if n > 2:
        fill = np.zeros(n, np.uint8)
        fill[1:] = st[1:, cv2.CC_STAT_AREA] < area * 0.0015
        m = m | fill[lab]
    return m


def around(mask: np.ndarray) -> tuple[int, int, int, int]:
    """Рамка вокруг объекта с запасом на движение: чем крупнее объект для нейросети, тем точнее край."""
    H, W = mask.shape
    ys, xs = np.where(mask.any(1))[0], np.where(mask.any(0))[0]
    if len(ys) == 0:
        return (0, 0, W, H)
    pad = int(max(ys[-1] - ys[0], xs[-1] - xs[0]) * 0.3) + 40
    x0, x1, y0, y1 = max(0, xs[0] - pad), min(W, xs[-1] + pad), max(0, ys[0] - pad), min(H, ys[-1] + pad)
    return (int(x0), int(y0), int(x1), int(y1)) if (x1 - x0) * (y1 - y0) < W * H * 0.7 else (0, 0, W, H)


def touches(m: np.ndarray, box: tuple[int, int, int, int], size: tuple[int, int]) -> bool:
    x0, y0, x1, y1 = box
    b = m > 127
    return bool((x0 > 0 and b[:, :3].any()) or (y0 > 0 and b[:3].any()) or (x1 < size[0] and b[:, -3:].any()) or (y1 < size[1] and b[-3:].any()))


def box_blur(x: torch.Tensor, r: int) -> torch.Tensor:
    x = F.avg_pool2d(F.pad(x, (r, r, 0, 0), mode="replicate"), (1, 2 * r + 1), 1)
    return F.avg_pool2d(F.pad(x, (0, 0, r, r), mode="replicate"), (2 * r + 1, 1), 1)


def edge(img: np.ndarray, soft: np.ndarray, hard: np.ndarray) -> np.ndarray:
    """Управляемый фильтр: край маски ложится по краю на картинке, волосы не режутся лесенкой."""
    I = torch.from_numpy(img.copy()).cuda().permute(2, 0, 1)[None].float() / 255
    p = torch.from_numpy(np.where(hard > 0, np.maximum(soft, 128), np.minimum(soft, 100))).cuda()[None, None].float() / 255
    r = max(3, round(max(img.shape[:2]) / 220))
    mI, mp = box_blur(I, r), box_blur(p, r)
    cov = box_blur(I * p, r) - mI * mp
    ii = [[box_blur(I[:, i:i + 1] * I[:, j:j + 1], r) - mI[:, i:i + 1] * mI[:, j:j + 1] for j in range(3)] for i in range(3)]
    S = torch.stack([torch.cat(row, 1) for row in ii], 1)[0].permute(2, 3, 0, 1) + torch.eye(3, device="cuda") * 4e-4
    a = torch.linalg.solve(S, cov[0].permute(1, 2, 0)[..., None])[..., 0].permute(2, 0, 1)[None]
    b = mp - (a * mI).sum(1, keepdim=True)
    g = (box_blur(a, r) * I).sum(1, keepdim=True) + box_blur(b, r)
    # фильтр решает только у самого края: внутри объект сплошной, снаружи пусто
    M = torch.from_numpy(hard).cuda()[None, None].float()
    inner = 1 - F.max_pool2d(1 - M, 2 * r + 1, 1, r)
    outer = F.max_pool2d(M, 2 * r + 1, 1, r)
    alpha = torch.where(inner > 0, torch.ones_like(g), torch.where(outer > 0, ((g - 0.12) / 0.76).clamp(0, 1), torch.zeros_like(g)))
    # цвет края берём изнутри объекта, иначе по контуру светится старый фон
    core = (alpha > 0.96).float()
    k = 2 * r
    near = box_blur(box_blur(I * core, k), k) / box_blur(box_blur(core, k), k).clamp(min=1e-3)
    has = (box_blur(box_blur(core, k), k) > 1e-3).float()
    mix = ((1 - alpha) * has).clamp(0, 1)
    rgb = I * (1 - mix) + near * mix
    return (torch.cat([rgb, alpha], 1)[0].permute(1, 2, 0) * 255).round().clamp(0, 255).byte().cpu().numpy()


def main() -> None:
    cutter = Cutter()
    say(ready=True)
    for line in sys.stdin:
        if not line.strip():
            continue
        job = json.loads(line)
        try:
            with torch.inference_mode(), torch.autocast("cuda", dtype=torch.bfloat16):
                if job["cmd"] == "pick":
                    m = cutter.pick(job)
                    k = min(1.0, 960 / max(m.shape))
                    s = cv2.resize(m * 255, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
                    png = cv2.imencode(".png", np.dstack([np.full_like(s, 255)] * 3 + [s]))[1]
                    ys, xs = np.where(m.any(1))[0], np.where(m.any(0))[0]
                    box = [xs[0] / m.shape[1], ys[0] / m.shape[0], xs[-1] / m.shape[1], ys[-1] / m.shape[0]] if len(ys) else None
                    say(pick=base64.b64encode(png).decode(), box=box)
                else:
                    cutter.run(job)
        except torch.cuda.OutOfMemoryError:
            torch.cuda.empty_cache()
            say(error="видеокарте не хватило памяти: закрой игру и попробуй ещё раз")
        except Exception as e:  # noqa: BLE001 — любую ошибку показываем в окне, процесс живёт дальше
            say(error=str(e) or type(e).__name__)


if __name__ == "__main__":
    main()
