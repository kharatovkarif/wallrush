---
name: meme-reels
description: Make a WallRush meme reel (Instagram/TikTok, 1080x1920) of a 4-player match with photo memes labelled by player, captions under the board, step tags over pawns, an end card and the owner's approved sound. Use whenever the owner asks for a WallRush video/reel.
---

# WallRush meme reels (the format the owner approved)

Everything needed is in this folder, so a new container can make the same video:
`memes/` (17 photo memes the owner sent on 21.12.2026), `sfx/` (the sound kit cut
from an approved older reel), `scripts/` (renderer, audio mixer, game simulator,
an example config).

## Owner's rules (do not break)
- **No narration** in WallRush reels.
- **Photo memes, not emoji.** Each meme has a label above it with the player:
  `Red:`, `Blue & Red:`, `Everyone:`, `Yellow's brain:` …
- A meme goes **only on a turning point**: a wall that sends someone back, a
  player 1 step from the goal, the win. Pick the meme by the player's emotion in
  that moment (the one hurt → crying/shocked, the one who placed it → laughing/smug).
- Memes sit over the middle of the board (board dimmed). Board is centred.
- Title on top for the whole video (question/hook), coloured caption under the
  board at the big moments, end card «🔴 RED WINS · from last place · Which color
  are you? · 🔵🔴🟡🟢 · WallRush · Google Play · wallrush.online».
- **Sound inside the file**: the beat loop + effects from `sfx/` (the owner said
  the old sound was right; a synthesized beat was rejected). Moves land on the
  beat: one move = 484.5 ms. Loudness −14 LUFS.
- **Every move has its own sound** (owner, 21.12.2026): each pawn step plays `sfx/move.wav`, each wall plays a short wall hit — 100 steps + 10 walls = 110 sounds, none silent. `viral.mjs` emits a `move`/`wall` event per ply and `audio2.py` plays them; never drop them.
- No copyrighted music in the file (e.g. QKThr / Aphex Twin): the owner adds
  trending tracks in Instagram himself.

## Memes (file → when to use)
| file | emotion / use |
|---|---|
| cj_cry | the one who got sent back, lost, "so close" |
| cj_scream | huge shock: sent back many steps |
| cj_loading | confused, processing what just happened |
| cj_smoke_calm | calm, unbothered, cold move |
| cj_phone_happy | relaxed, winning, "chilling in the lead" |
| bean_what | "what?!", confused annoyance |
| skeptic_kid | "really?", doubt |
| hold_laugh | trying not to laugh / shocked hand on mouth |
| old_man_laugh | laughing hard at someone |
| jim_laugh | laughing (Jim Carrey) |
| roll_safe | smart/smug move |
| watching_you | "I'm watching you" — threat / revenge coming |
| kid_no_comment | "no comment" — everyone after a disaster |
| brain_left | dumb move ("X's brain:"), e.g. a wall that also hurt himself |
| bluetooth_brains | two players with the same idea / teaming up |
| handshake | alliance, deal |
| gorilla_finger | rude — avoid (Instagram may cut reach) |

## Steps
```bash
W=<scratchpad>/reel; mkdir -p $W && cd $W
cp -r /home/user/wallrush/.claude/skills/meme-reels/{memes,scripts/*} .
mkdir -p sfxkit && cp /home/user/wallrush/.claude/skills/meme-reels/sfx/*.wav sfxkit/
npm init -y >/dev/null && npm i @napi-rs/canvas@0.1.65
node sim.mjs 8001 9000          # writes games/g<seed>.json for dramatic games, prints the best
# list the game's moves (who walled whom, steps left) and write the config like mkcfg2.mjs
node mkcfg2.mjs                 # -> viral8674b.json (edit K[] for a new game)
node viral.mjs games/g8674.json viral8674b.json v.mp4 9000,25000   # preview frames vp_<ms>.png
node viral.mjs games/g8674.json viral8674b.json v.mp4               # full render, writes v.events.json
python3 audio2.py v.events.json v.wav sfxkit
ffmpeg -i v.mp4 -i v.wav -map 0:v -map 1:a -c:v copy -af "loudnorm=I=-14:TP=-1.5:LRA=9" -c:a aac -b:a 256k -ar 48000 -shortest reel.mp4
```
Always look at frames at every meme moment before sending (labels must not overlap,
tags readable), then send with SendUserFile.

## Config (`mkcfg2.mjs`)
`K = [[ply, memes, tags, kind, caption, captionColor], …]` — `one(meme, label)` or
`two(meme1, label1, meme2, label2)`; `tags` = `[[player, 'text']]` over pawns;
kind `big` (long hold, trombone, strong shake) / `tense` (riser, no shake).
Players: 0 Blue, 1 Red, 2 Yellow, 3 Green. Board is the 11×11 quad mode.

## Made so far (do not reuse the game or the title)
g8674 "Red was in LAST place", g20356 "1 step from winning… and ended 16 steps away" (22.12.2026, `mkcfg3.mjs`), g40697 "Red sent everyone back, so why did they all block BLUE?" (23.12.2026, `mkcfg4.mjs`; a step with `fixed: true` keeps its own meme x/y).

## Notes from 22.12.2026
- `sim.mjs A B` now ranks short (50-100 moves) dramatic games; run 4 ranges in parallel. `list.mjs <seed>` prints the turning points.
- `viral.mjs` fits long text to the frame, puts memes where they do not cover the tagged pawns, and draws tags above memes.
- Render in 4 slices at once: `PART=0/4 … PART=3/4 node viral.mjs …`, then join with `ffmpeg -f concat -c copy`.
- After mixing, check that the number of `move`+`wall` events equals the number of moves in the game.
