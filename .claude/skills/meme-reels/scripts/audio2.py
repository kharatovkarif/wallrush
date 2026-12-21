import json, sys, wave, numpy as np
K = sys.argv[3] if len(sys.argv) > 3 else 'sfxkit'
E = json.load(open(sys.argv[1])); out = sys.argv[2]; SR = 48000
def load(n):
    w = wave.open(f'{K}/{n}.wav'); a = np.frombuffer(w.readframes(w.getnframes()), dtype='<i2').astype(float) / 32768
    return a.reshape(-1, w.getnchannels())
total = E['total'] / 1000 + .3; n = int(total * SR)
bed = np.zeros((n, 2)); fx = np.zeros((n, 2))
loop = load('beatloop'); L = len(loop)
for i in range(0, n, L):
    j = min(n, i + L); bed[i:j] += loop[:j - i]
lib = {k: load(k) for k in ['impact', 'ooh', 'riser', 'trombone', 'win', 'crowd', 'whoosh', 'horn', 'move']}
# owner's rule (21.12.2026): EVERY move has its own sound — a pawn step and a wall alike
lib['wall'] = lib['impact'][: int(.35 * SR)]
gain = {'move': .9, 'wall': .55, 'impact': 1.0, 'ooh': .8, 'riser': .9, 'trombone': 1.0, 'win': 1.0, 'crowd': .8, 'whoosh': .7, 'horn': .8}
alias = {'boom': 'impact', 'fail': 'trombone', 'pop': 'whoosh'}
for e in E['ev']:
    k = alias.get(e['k'], e['k'])
    if k not in lib: continue
    s = lib[k]; i = int(e['t'] / 1000 * SR); j = min(n, i + len(s))
    if i < n: fx[i:j] += s[:j - i] * gain[k]
# duck the bed under effects
env = np.convolve(np.abs(fx).mean(1), np.ones(2400) / 2400, 'same'); duck = (1 - np.clip(env * 2.0, 0, .55))[:, None]
mix = bed * .75 * duck + fx
fade = int(.5 * SR); mix[-fade:] *= np.linspace(1, 0, fade)[:, None]
mix = mix / (np.abs(mix).max() + 1e-9) * .95
with wave.open(out, 'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype('<i2').tobytes())
print('audio ok', round(total, 1))
