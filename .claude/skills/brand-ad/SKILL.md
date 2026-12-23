---
name: brand-ad
description: Brand commercial for WallRush in the manner of Nike / Adidas / UFC spots (faces, neon walls, one idea, short lines), EN and RU, vertical 1080x1920, no narration. Use when the owner asks for "реклама", not for a normal reel (that is meme-reels).
---

# Rules
- An advert, not a game recap: people, light, smoke, a face-off, three or four words on screen, one idea. The idea used first: "There is always a way" / «Путь есть всегда» (a true rule of the game: a player can never be walled in completely).
- Two versions from one picture: English and Russian. No narration. Every pawn step and every wall has its own sound.
- No other brand's logo, slogan or song. Faces are invented, never a real person. People and music are AI-made: say so when handing the file over (TikTok and Instagram ask for the AI label).
- When reporting, name the length of the film and the working time separately, so they are not mixed up.

# How it is made (all free, runs on 4 CPU cores, about 2 hours)
1. `plan.mjs` plays the whole game through the real engine and writes `game.json`; `shots3d.py` + `board.py` turn it into 3D shots (Blender as a Python module, Cycles CPU).
   Fast settings that look the same as slow ones: 540x960, 5 samples, `TUNE="use_light_tree=0"`, two processes from both ends of the list (`render3d.sh`, `rev.sh`). About 1.7 s a frame.
2. `shots.py` + `zimg.py` make the stills of the players (Z-Image-Turbo, Apache-2.0), 608x1088, 8 steps, about 2.5 min each.
   Run it alone: the model fills the memory limit, anything else beside it doubles the time. Shots from behind never have a wrong face.
3. `relight.py` gives each player the colour of their side and draws neon edges on walls and floor, so the real world looks like the board. `up.py stills ...` enlarges them (Real-ESRGAN).
4. `life.py` moves the camera, brings the face forward, adds smoke, sparks, a rushing corridor. No video model is needed for 0.5 to 2 second shots.
5. `music.py` writes the track (ACE-Step 1.5, MIT); `mix.py` cuts it to the drop and adds effects (Freesound, CC0 only, `fs/licenses.txt`), one hit per move, -14 LUFS.
6. `cut.py` is the edit list (24 fps, 120 bpm, 12 frames = one beat) with both languages; `titles.py`, `post.py`, `edit.py` draw it; `final.sh` renders four parts at once and joins them.
   Look before rendering: `edit.py sheet 60,96,232 out.png ru`.
   One re-shot scene goes in with `pack.sh`: splice by frame number (trim + concat). `overlay` with a time offset started 7 frames late.
7. Checks on the files that are sent: `qc2.sh` (length, loudness, black gaps), `look.py EN|RU` (contact sheet), `heard.py` (every move has its own hit).
   Effects have silence before the strike (25 to 100 ms): `strike()` in `mix.py` finds the hit and puts it on the frame, `choke()` lowers what is still ringing so fast walls stay separate, and the mixer prints every move against the music.
   Zoom into shoes and clothes for anything like a brand mark before sending (a white curve on a toe was removed in `relight.py`).
