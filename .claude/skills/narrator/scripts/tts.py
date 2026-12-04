"""Speak one line with Kokoro: tts.py "text" voice out.wav [speed]"""
import os, sys
import soundfile as sf
from kokoro_onnx import Kokoro

D = os.path.expanduser('~/.cache/kokoro')
text, voice, out = sys.argv[1], sys.argv[2], sys.argv[3]
speed = float(sys.argv[4]) if len(sys.argv) > 4 else 1.0
k = Kokoro(os.path.join(D, 'kokoro-v1.0.onnx'), os.path.join(D, 'voices-v1.0.bin'))
lang = {'a': 'en-us', 'b': 'en-gb', 'e': 'es', 'f': 'fr-fr', 'i': 'it', 'p': 'pt-br'}.get(voice[0], 'en-us')
samples, sr = k.create(text, voice=voice, speed=speed, lang=lang)
sf.write(out, samples, sr)
print(out, round(len(samples) / sr, 1), 's')
