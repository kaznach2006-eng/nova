"""Распознавание речи для субтитров Nova.

Звук приходит в stdin: f32le, моно, 16 кГц. В stdout — по строке JSON:
{"total": сек} в начале, {"w": [начало, конец, "слово"]} на каждое слово, {"at": сек} — докуда дошли.
Запускает src/preload/speech.ts интерпретатором из папки Whisper.
"""
import json
import os
import sys
import sysconfig
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

# CUDA-библиотеки лежат внутри venv, Windows сам их там не найдёт
for sub in ("cublas", "cudnn"):
    d = Path(sysconfig.get_paths()["purelib"]) / "nvidia" / sub / "bin"
    if d.is_dir():
        os.add_dll_directory(str(d))
        os.environ["PATH"] = f"{d}{os.pathsep}{os.environ['PATH']}"

import numpy as np  # noqa: E402
from faster_whisper import WhisperModel  # noqa: E402


def say(**kw) -> None:
    print(json.dumps(kw, ensure_ascii=False), flush=True)


def main() -> None:
    model_dir, lang = sys.argv[1], sys.argv[2]
    audio = np.frombuffer(sys.stdin.buffer.read(), dtype=np.float32)
    say(total=len(audio) / 16000)
    try:
        model = WhisperModel(model_dir, device="cuda", compute_type="int8_float16")
    except Exception:  # нет видеокарты или CUDA — медленнее, но работает
        model = WhisperModel(model_dir, device="cpu", compute_type="int8")
    segments, _ = model.transcribe(
        audio,
        language=None if lang == "auto" else lang,
        vad_filter=True,
        word_timestamps=True,
        condition_on_previous_text=False,
    )
    for s in segments:
        for w in s.words or []:
            say(w=[round(w.start, 3), round(w.end, 3), w.word.strip()])
        say(at=s.end)


if __name__ == "__main__":
    main()
