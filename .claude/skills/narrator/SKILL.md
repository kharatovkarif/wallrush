---
name: narrator
description: Free voice-over (narrator voice) for WallRush videos and reels, generated locally with the open-source Kokoro TTS — no paid service, no API key, no connector. Use when the owner asks for a video with a voice, narration, озвучка, голос рассказчика, or a reel "with a narrator".
---

# Narrator voice for videos

**Owner's rule (4.12.2026): WallRush reels go WITHOUT narration.** A narrated
WallRush reel was made once and the owner called it unnecessary. Use this skill
only when a voice is asked for explicitly, for other videos.

Kokoro (open source, Apache-2.0) runs on the CPU inside the session. The code
comes from PyPI (`kokoro-onnx`), the model files from GitHub releases — both
reachable from a cloud session without changing the network. Hugging Face is
NOT reachable here, so models hosted only there (Piper voices) do not work.

**English only** (plus es/fr/it/pt/hi/ja/zh). There is no Russian voice in
Kokoro; our reels are in English, so that is fine.

## 1. Set up (once per session, ~1 min, ~350 MB)

```bash
bash .claude/skills/narrator/scripts/setup.sh      # venv + models in ~/.cache/kokoro
```

## 2. Speak a line

```bash
~/.cache/kokoro/venv/bin/python .claude/skills/narrator/scripts/tts.py \
  "Red was in last place. Fifteen steps behind." am_onyx out.wav 0.95
```
Arguments: text, voice, output .wav, speed (1.0 normal; 0.9–0.95 for a
dramatic narrator). Prints the length in seconds.

Narrator voices that suit a game trailer (samples sent to the owner 4.12.2026):
`am_onyx` (deep), `am_michael` (warm), `bm_george` (British, calm),
`bm_lewis` (British, low). The owner picks; use their pick from then on.

## 3. Writing the lines

- Short sentences, 3–8 words. A pause («...») before the twist.
- Say what the viewer cannot see yet: who is behind, what is at stake.
  Never describe the obvious ("Blue moves up").
- One line per highlight; leave the end (the win) to the sound effects and
  one closing line ("And that... is WallRush.").
- Check every claim against the move log (racelog/duellog/events) — the
  caption rule from the reels work applies: nothing the game did not do.

## 4. Putting it on a video

Generate each line separately, then place it at its moment and duck the game
sounds under the voice:

```bash
ffmpeg -i video.mp4 -i line1.wav -i line2.wav -filter_complex \
 "[1]adelay=1200|1200[a1];[2]adelay=9800|9800[a2];[a1][a2]amix=inputs=2:normalize=0[v];\
  [0:a][v]sidechaincompress=threshold=0.05:ratio=8:attack=20:release=300[g];\
  [g][v]amix=inputs=2:normalize=0,loudnorm=I=-14[out]" \
 -map 0:v -map "[out]" -c:v copy -c:a aac -b:a 192k out.mp4
```
(`adelay` is in milliseconds; when the video has no audio track, mix only the
voice lines.) Music, if any, the owner adds in Instagram — keep ours quiet.
