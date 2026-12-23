import { initialState, applyMove, cloneState, distanceLeft } from '/home/user/wallrush/public/js/engine.js';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import fs from 'fs'; import { spawn } from 'child_process';
GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'B');
GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'E');
const [GAME, CFG, OUT, PREVIEW] = process.argv.slice(2);
const game = JSON.parse(fs.readFileSync(GAME)); const cfg = JSON.parse(fs.readFileSync(CFG));
const W = 1080, H = 1920, FPS = 30;
const S = [initialState('quad')]; for (const m of game.moves) { const s = cloneState(S.at(-1)); applyMove(s, m); S.push(s); }
const COL = [{ c: '#3d7bff', g: '#7aa6ff' }, { c: '#ff4560', g: '#ff8597' }, { c: '#ffc531', g: '#ffdc7a' }, { c: '#2bd46f', g: '#79f2a8' }];
const N = 11, BS = 980, BX = (W - BS) / 2, BY = 470, CELL = BS / N;
const icon = await loadImage(fs.readFileSync('icon.png'));
const MEMES = {}; for (const st of cfg.steps) for (const r of [].concat(st.react || [])) if (r.f && !MEMES[r.f]) MEMES[r.f] = await loadImage(fs.readFileSync(`memes/${r.f}.jpg`));
const cx = c => BX + (c + .5) * CELL, cy = r => BY + (r + .5) * CELL;
// ---- timeline ----
const BEAT = cfg.beat; const segs = []; const ev = []; let T = 0; const plyAt = {};
const steps = cfg.steps;
for (const st of steps) {
  if (st.plies) { for (let i = st.plies[0]; i <= st.plies[1]; i++) { segs.push({ t0: T, t1: T + st.per, ply: i }); plyAt[i] = T + st.per; ev.push({ t: T, k: game.moves[i-1].type === 'wall' ? 'wall' : 'move' }); T += st.per; } continue; }
  const i = st.ply; const per = st.per || BEAT;
  if (i > 0) { segs.push({ t0: T, t1: T + per, ply: i }); ev.push({ t: T, k: game.moves[i-1].type === 'wall' ? 'wall' : 'move' }); }
  T += i > 0 ? per : 0; plyAt[i] = T; st._at = T;
  const hold = st.hold || 0; segs.push({ t0: T, t1: T + hold, ply: i, hold: true }); 
  for (const s of [].concat(st.sfx || [])) ev.push({ t: T + (s.d || 0), k: s.k || s });
  for (const r of [].concat(st.react || [])) ev.push({ t: T + (r.d || 0), k: 'pop' });
  T += hold;
}
for (const st of steps) if (st.react && st.react.length && !st.fixed) {
  const pts = (st.tags || []).map(t => { const q = S[st.ply].pawns[t.p]; return [cx(q.c), cy(q.r) - 30]; });
  const free = (x, y) => pts.length ? Math.min(...pts.map(([a, b]) => Math.max(Math.abs(a - x), Math.abs(b - y)))) : 999;
  const L = 300, R = W - 300, Tp = BY + 270, Bt = BY + 730;
  if (st.react.length === 1) { const c = [[W/2, Tp], [W/2, Bt], [L, Tp], [R, Tp], [L, Bt], [R, Bt], [L, BY + 500], [R, BY + 500]].sort((p, q) => free(...q) - free(...p))[0]; st.react[0].x = c[0]; st.react[0].y = c[1]; }
  else { const c = [[[L, Tp], [R, Bt]], [[R, Tp], [L, Bt]]].sort((p, q) => Math.min(...q.map(z => free(...z))) - Math.min(...p.map(z => free(...z))))[0]; st.react.forEach((r, i) => { r.x = c[i][0]; r.y = c[i][1]; }); }
}
const TOTAL = T + (cfg.tail || 0) + (cfg.end ? cfg.end.dur : 0);
fs.writeFileSync(OUT.replace(/\.mp4$/, '.events.json'), JSON.stringify({ total: TOTAL, beat: BEAT, ev }));
// ---- drawing helpers ----
const cv = createCanvas(W, H), ctx = cv.getContext('2d');
const ease = t => t < 0 ? 0 : t > 1 ? 1 : 1 - Math.pow(1 - t, 3);
function rr(x,y,w,h,r){ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();}
function text(t, x, y, size, color = '#fff', align = 'center', alpha = 1, stroke = .16, maxW = W - 80) {
  ctx.save(); ctx.font = `${size}px B, E`; const tw = ctx.measureText(t).width; if (tw > maxW) size *= maxW / tw;
  ctx.globalAlpha = alpha; ctx.font = `${size}px B, E`; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.lineWidth = size * stroke; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.lineJoin = 'round'; ctx.strokeText(t, x, y); ctx.fillStyle = color; ctx.fillText(t, x, y); ctx.restore(); }
const owners = game.moves.filter(m => m.type === 'wall').map(m => m.p);
function drawBoard(state, newWall) {
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  ctx.save(); rr(BX - 12, BY - 12, BS + 24, BS + 24, 30);
  const g = ctx.createLinearGradient(BX, BY, BX + BS, BY + BS); g.addColorStop(0, '#2bd46f'); g.addColorStop(.33, '#3d7bff'); g.addColorStop(.66, '#ff4560'); g.addColorStop(1, '#ffc531');
  ctx.strokeStyle = g; ctx.lineWidth = 5; ctx.shadowColor = 'rgba(120,140,255,.5)'; ctx.shadowBlur = 30; ctx.stroke(); ctx.fillStyle = '#0d1430'; ctx.fill(); ctx.restore();
  ctx.strokeStyle = 'rgba(140,170,255,.09)'; ctx.lineWidth = 2;
  for (let i = 1; i < N; i++) { ctx.beginPath(); ctx.moveTo(BX + i*CELL, BY); ctx.lineTo(BX + i*CELL, BY + BS); ctx.stroke(); ctx.beginPath(); ctx.moveTo(BX, BY + i*CELL); ctx.lineTo(BX + BS, BY + i*CELL); ctx.stroke(); }
  ctx.save(); const gx = BX + 5*CELL, gy = BY + 5*CELL; rr(gx + 12, gy + 12, CELL - 24, CELL - 24, 10); ctx.strokeStyle = '#ffd25a'; ctx.lineWidth = 5; ctx.shadowColor = '#ffd25a'; ctx.shadowBlur = 22; ctx.stroke(); ctx.restore();
  state.walls.forEach((w, i) => {
    const col = COL[owners[i]]; const fresh = newWall && i === state.walls.length - 1 ? newWall : 0;
    ctx.save(); ctx.strokeStyle = col.c; ctx.lineCap = 'round'; ctx.lineWidth = 11 + fresh * 8; ctx.shadowColor = col.g; ctx.shadowBlur = 16 + fresh * 40;
    ctx.beginPath();
    if (w.o === 'h') { const y = BY + (w.r + 1) * CELL; ctx.moveTo(BX + w.c * CELL + 8, y); ctx.lineTo(BX + (w.c + 2) * CELL - 8, y); }
    else { const x = BX + (w.c + 1) * CELL; ctx.moveTo(x, BY + w.r * CELL + 8); ctx.lineTo(x, BY + (w.r + 2) * CELL - 8); }
    ctx.stroke(); ctx.restore(); });
}
function drawPawn(p, x, y, lift) {
  const col = COL[p]; const r = CELL * .33;
  ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.beginPath(); ctx.ellipse(x, y + r * .8, r * .9, r * .3, 0, 0, Math.PI*2); ctx.fill();
  const gy = y - lift; const gr = ctx.createRadialGradient(x - r*.35, gy - r*.4, r*.1, x, gy, r);
  gr.addColorStop(0, '#fff'); gr.addColorStop(.25, col.g); gr.addColorStop(1, col.c);
  ctx.shadowColor = col.g; ctx.shadowBlur = 24; ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, gy, r, 0, Math.PI*2); ctx.fill(); ctx.restore(); }
const at = (st, d = 0) => st._at + d;
function frame(tm) {
  const sg = segs.find(s => tm >= s.t0 && tm < s.t1) || segs.at(-1);
  let state, pos, newWall = 0;
  if (sg.hold) { state = S[sg.ply]; pos = state.pawns.map(q => ({ x: cx(q.c), y: cy(q.r), l: 0 })); newWall = 0; }
  else { const i = sg.ply, k = ease((tm - sg.t0) / (sg.t1 - sg.t0)), a = S[i-1], b = S[i], m = game.moves[i-1];
    state = m.type === 'wall' && k < .35 ? a : b; if (m.type === 'wall' && k >= .35) newWall = 1 - (k - .35) / .65;
    pos = b.pawns.map((q, p) => { const o = a.pawns[p]; if (m.type === 'pawn' && p === m.p) { const jump = Math.abs(q.r-o.r)+Math.abs(q.c-o.c) >= 2; return { x: cx(o.c)+(cx(q.c)-cx(o.c))*k, y: cy(o.r)+(cy(q.r)-cy(o.r))*k, l: jump ? Math.sin(Math.PI*k)*CELL*.8 : Math.sin(Math.PI*k)*CELL*.15 }; } return { x: cx(q.c), y: cy(q.r), l: 0 }; }); }
  // shake
  let sx = 0, sy = 0; for (const st of steps) if (st.shake && st._at != null) { const a = st._at, d = tm - a; if (d >= 0 && d < 500) { const f = 1 - d / 500; sx += Math.sin(tm*.9)*st.shake*f; sy += Math.cos(tm*1.3)*st.shake*f; } }
  ctx.save(); ctx.translate(sx, sy);
  drawBoard(state, newWall);
  pos.forEach((q, p) => drawPawn(p, q.x, q.y, q.l));
  ctx.restore();
  // reactions (emoji sticker + label), board dimmed behind
  const live = []; for (const st of steps) for (const r of [].concat(st.react || [])) { const a = at(st, r.d || 0), b = at(st, st.hold || 0); if (tm >= a && tm < b) live.push({ r, a, b }); }
  if (live.length) { const al = Math.min(1, Math.max(...live.map(L => Math.min((tm - L.a) / 150, (L.b - tm) / 150)))); ctx.save(); ctx.globalAlpha = .45 * al; ctx.fillStyle = '#000'; ctx.fillRect(0, BY - 20, W, BS + 40); ctx.restore(); }
  ctx.save(); ctx.translate(sx, sy);
  ctx.restore();

  for (const { r, a, b } of live) {
    const age = tm - a, left = b - tm; const s = age < 140 ? .3 + .9 * (age / 140) : age < 260 ? 1.2 - .2 * ((age - 140) / 120) : 1 + .03 * Math.sin(age / 120);
    const al = left < 160 ? left / 160 : 1; const x = r.x || W/2, y = r.y || (BY + BS/2), w = r.w || 360;
    ctx.save(); ctx.globalAlpha = al; ctx.translate(x, y); ctx.rotate((r.rot || 0) + (age < 260 ? .18 * (1 - age / 260) : 0)); ctx.scale(s, s);
    let hh = w;
    if (r.f) { const img = MEMES[r.f]; hh = w * img.height / img.width; ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 14; rr(-w/2 - 12, -hh/2 - 12, w + 24, hh + 24, 22); ctx.fillStyle = '#fff'; ctx.fill(); ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
      ctx.save(); rr(-w/2, -hh/2, w, hh, 14); ctx.clip(); ctx.drawImage(img, -w/2, -hh/2, w, hh); ctx.restore(); }
    else { ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 40; rr(-w/2, -w/2, w, w, 46); ctx.fillStyle = '#fff'; ctx.fill(); ctx.shadowBlur = 0;
      ctx.font = `${Math.round(w * .62)}px E`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(r.e, 0, w * .04); }
    if (r.label) text(r.label, 0, -hh/2 - 50, 50, '#fff', 'center', 1, .18, 2 * Math.min(x, W - x) - 30);
    ctx.restore(); }
  ctx.save(); ctx.translate(sx, sy);
  // tags
  for (const st of steps) for (const tg of st.tags || []) { const a = at(st, tg.d || 0), b = at(st, st.hold || 0); if (tm < a || tm >= b) continue;
    const q0 = pos[tg.p]; drawPawn(tg.p, q0.x, q0.y, q0.l); const q = { ...q0, x: Math.max(110, Math.min(W - 110, q0.x)) }; const al = Math.min(1, (tm - a) / 200, (b - tm) / 200); const yy = q.y - q.l - CELL * .9;
    ctx.save(); ctx.globalAlpha = al; ctx.font = '38px B, E'; const w = ctx.measureText(tg.text).width + 30; rr(q.x - w/2, yy - 28, w, 56, 28); ctx.fillStyle = COL[tg.p].c; ctx.fill(); ctx.restore();
    text(tg.text, q.x, yy, 38, '#fff', 'center', al, .1); }
  ctx.restore();
  // caption under the board
  for (const st of steps) if (st.cap) { const a = at(st, 0), b = at(st, st.hold || 0); if (tm < a || tm >= b) continue; const age = tm - a, left = b - tm;
    const sc = age < 120 ? .5 + .65 * (age / 120) : age < 220 ? 1.15 - .15 * ((age - 120) / 100) : 1; const al = left < 150 ? left / 150 : 1;
    ctx.save(); ctx.globalAlpha = al; ctx.translate(W/2, BY + BS + 70); ctx.rotate(-.02); ctx.scale(sc, sc); text(st.cap, 0, 0, 58, st.capColor || '#ffd24a', 'center', 1, .16); ctx.restore(); }
  // title (whole video)
  text(cfg.title[0], W/2, 150, 50, '#fff'); text(cfg.title[1], W/2, 228, 66, '#fff');
  text('wallrush.online', W/2, 312, 30, 'rgba(255,255,255,.8)', 'center', 1, .1);
  // footer
  ctx.save(); ctx.globalAlpha = .9; ctx.drawImage(icon, W/2 - 340, BY + BS + 160, 70, 70); ctx.restore();
  text('WallRush on Google Play', W/2 + 40, BY + BS + 195, 42, '#fff', 'center', .9, .12);
  // end card
  if (cfg.end && tm >= TOTAL - cfg.end.dur) { const k = Math.min(1, (tm - (TOTAL - cfg.end.dur)) / 300); ctx.save(); ctx.globalAlpha = .88 * k; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.restore();
    cfg.end.lines.forEach((ln, i) => text(ln.t, W/2, 760 + i * 120, ln.px || 70, ln.c || '#fff', 'center', k, .1)); }
}
if (PREVIEW) { for (const t of PREVIEW.split(',').map(Number)) { frame(t); fs.writeFileSync(`vp_${t}.png`, cv.toBuffer('image/png')); } console.log('total', TOTAL); process.exit(0); }
const ff = spawn('ffmpeg', ['-y','-loglevel','error','-f','rawvideo','-pix_fmt','rgba','-s',`${W}x${H}`,'-r',`${FPS}`,'-i','-','-c:v','libx264','-preset','medium','-crf','19','-pix_fmt','yuv420p',OUT]);
const nF = Math.ceil(TOTAL / 1000 * FPS);
const [pi, pn] = (process.env.PART || '0/1').split('/').map(Number);
for (let f = Math.floor(nF * pi / pn); f < Math.floor(nF * (pi + 1) / pn); f++) { frame(f * 1000 / FPS); const buf = Buffer.from(cv.data().buffer); if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r)); }
ff.stdin.end(); await new Promise(r => ff.on('close', r)); console.log('video done', TOTAL);
