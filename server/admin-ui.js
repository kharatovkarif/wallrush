/* ---------- how the admin looks ----------
   Like the settings of an iPhone: grey ground, white rounded groups, one line
   for one thing, a chevron where there is more. Light by day and black by
   night, as the phone is set. The owner asked for it on 29 Dec 2026: the page
   before this one had tables and switchable charts, and could not be read.
   No table, no chart one has to press, no per cent. Nothing from outside. */
import { esc } from './guard.js';
import { num, weekDay } from './admin-data.js';

const CSS = `
@font-face{font-family:Inter;font-weight:100 900;font-display:swap;src:url(/admin/font/inter-cyrillic.woff2) format("woff2");unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}
@font-face{font-family:Inter;font-weight:100 900;font-display:swap;src:url(/admin/font/inter-latin.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
:root{color-scheme:light dark;--bg:#f2f2f7;--card:#fff;--fill:#e5e5ea;--line:#dcdce0;--ink:#000;--dim:#636368;--far:#8e8e93;--tint:#0066d6;--go:#0071e3;--up:#1c7a34;--down:#d70015;--glass:rgba(250,250,252,.86);--bub:#e5e5ea;
--blue:#007aff;--green:#34c759;--red:#ff3b30;--orange:#ff9500;--yellow:#f0b400;--purple:#af52de;--pink:#ff2d55;--teal:#30b0c7;--indigo:#5856d6;--gray:#8e8e93;--black:#1c1c1e}
@media(prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--fill:#2c2c2e;--line:#38383a;--ink:#fff;--dim:#a1a1a8;--far:#77777d;--tint:#4da3ff;--go:#0a74e6;--up:#34d65c;--down:#ff6b61;--glass:rgba(36,36,38,.86);--bub:#2c2c2e;--black:#3a3a3c}}
*{box-sizing:border-box;min-width:0}
html{-webkit-text-size-adjust:100%;background:var(--bg)}
body{margin:0;color:var(--ink);background:var(--bg);font:17px/1.35 -apple-system,Inter,system-ui,Roboto,sans-serif;letter-spacing:-.015em;min-height:100vh;padding-bottom:calc(112px + env(safe-area-inset-bottom,0px));overflow-x:clip;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}a,button,summary{-webkit-tap-highlight-color:transparent}
button,input,textarea{font:inherit;color:inherit;letter-spacing:inherit}
:focus-visible{outline:3px solid var(--tint);outline-offset:2px}
main{max-width:640px;margin:0 auto;padding:0 16px}
p{margin:0}b{font-weight:600}
.bar{position:sticky;top:0;z-index:5;height:calc(48px + env(safe-area-inset-top,0px));padding-top:env(safe-area-inset-top,0px);background:var(--bg)}
.bar>div{max-width:640px;height:48px;margin:0 auto;padding:0 16px;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px}
.bar .back{justify-self:start;display:flex;align-items:center;gap:3px;height:44px;margin-left:-6px;color:var(--tint)}.bar .back svg{width:22px;height:22px}
.bar .t{font-weight:600;opacity:0;transition:opacity .18s;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:48vw}
.bar.on{border-bottom:1px solid var(--line)}.bar.on .t{opacity:1}
.now{grid-column:3;justify-self:end;display:flex;align-items:center;gap:7px;height:36px;padding:0 13px;border-radius:18px;background:var(--card);font-size:15px;white-space:nowrap}.now i{width:9px;height:9px;border-radius:50%;background:var(--green)}
.eye{color:var(--dim);font-size:15px;font-weight:500;margin:0 0 1px}
h1{font-size:33px;line-height:1.12;font-weight:750;letter-spacing:-.03em;margin:0 0 16px;overflow-wrap:anywhere}
h2{font-size:21px;line-height:1.2;font-weight:700;letter-spacing:-.022em;margin:30px 4px 10px}
.lead{color:var(--dim);margin:-8px 0 18px}
.foot{color:var(--dim);font-size:14px;line-height:1.4;margin:8px 16px 0}
.g{background:var(--card);border-radius:22px;overflow:hidden;margin:0 0 10px}
.pad{padding:17px 18px}
.r{display:flex;align-items:center;gap:13px;width:100%;min-height:58px;padding:10px 16px;position:relative;text-align:left;background:none;border:0;cursor:inherit}
a.r,button.r,summary.r{cursor:pointer}a.r:active,button.r:active,summary.r:active{background:var(--fill)}
.g>*+*>.r::before,.g>.r+.r::before,.g>.r+form>.r::before,.g>details+.r::before,.g>form+.r::before{content:"";position:absolute;top:0;right:0;left:16px;border-top:1px solid var(--line)}
.g .r.ic::before{left:61px!important}
.r .x{flex:1}.r .x b{display:block;font-weight:500;line-height:1.28;overflow-wrap:anywhere}.r .x small{display:block;font-size:14.5px;line-height:1.35;color:var(--dim);margin-top:1px;overflow-wrap:anywhere}
.r .v{text-align:right;font-weight:600;font-size:18px;white-space:nowrap;max-width:46%}.r .v small{display:block;font-weight:500;font-size:14px;color:var(--dim)}.r .v.soft{font-weight:400;font-size:16px;color:var(--dim);white-space:normal;overflow-wrap:anywhere}
.r .v .up,.up{color:var(--up)}.r .v .down,.down{color:var(--down)}
.r>.go{flex:none;width:9px;height:15px;color:var(--far);margin-left:-3px}
.r.blue .x b{color:var(--tint)}.r.red .x b{color:var(--down)}
.i{flex:none;width:32px;height:32px;border-radius:9px;display:grid;place-items:center;color:#fff;font-weight:700;font-size:17px;background:var(--gray)}
.i svg{width:21px;height:21px;fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.n{flex:none;min-width:26px;height:26px;padding:0 8px;border-radius:13px;background:var(--down);color:#fff;font-weight:600;font-size:15px;display:grid;place-items:center}
@media(prefers-color-scheme:dark){.n{background:#d93025}}
.av{flex:none;width:42px;height:42px;border-radius:50%;display:grid;place-items:center;color:#fff;font-weight:600;font-size:19px;letter-spacing:0;overflow:hidden}
.av.big{width:92px;height:92px;font-size:42px;margin:4px auto 12px}
.av.gold{box-shadow:0 0 0 2.5px var(--card),0 0 0 5px var(--yellow)}.av.big.gold{box-shadow:0 0 0 3px var(--bg),0 0 0 7px var(--yellow)}
.hero{padding:18px 18px 16px;margin-bottom:10px}
.hero .st{display:flex;align-items:center;gap:9px;font-weight:650;font-size:19px;letter-spacing:-.02em}
.mk{flex:none;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:var(--gray);color:#fff}.mk svg{width:17px;height:17px;fill:none;stroke:#fff;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}
.mk.up,.mk.ok{background:#1f9d43}.mk.down{background:#e0322a}
.big{font-size:62px;line-height:1;font-weight:750;letter-spacing:-.045em;margin:16px 0 3px;font-variant-numeric:tabular-nums}
.big.mid{font-size:50px;margin-top:0}
.hero p{color:var(--dim);line-height:1.4}.hero p.un{color:var(--ink);font-weight:500;margin-bottom:9px}
.bars{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:6px;height:158px;margin:20px 0 0}
.bars div{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:5px;font-size:12.5px;line-height:1.1;color:var(--dim);letter-spacing:-.03em;white-space:nowrap}
.bars i{width:100%;border-radius:7px;background:#b9b9c0;min-height:3px}.bars .now2 i{background:var(--blue)}.bars .now2{color:var(--ink);font-weight:650}
@media(prefers-color-scheme:dark){.bars i{background:#5a5a60}}
.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:15px 0}.three div{text-align:center;padding:0 6px;font-size:14px;color:var(--dim)}.three div+div{border-left:1px solid var(--line)}.three b{display:block;font-size:22px;font-weight:700;letter-spacing:-.03em;color:var(--ink)}
.why{display:flex;align-items:center;gap:13px;padding:15px 16px;position:relative}.why:active{background:var(--fill)}.why .mk{align-self:flex-start}.why>div{flex:1}.why>.go{flex:none;width:9px;height:15px;color:var(--far)}.why+.why::before{content:"";position:absolute;top:0;right:0;left:57px;border-top:1px solid var(--line)}
.why b{display:block;margin:2px 0 3px}.why p{color:var(--dim);font-size:16px;line-height:1.4}
.sh{padding:11px 18px;position:relative}.sh+.sh::before{content:"";position:absolute;top:0;right:0;left:18px;border-top:1px solid var(--line)}.sh div{display:flex;justify-content:space-between;gap:12px}.sh b{white-space:nowrap}
.sh i{display:block;height:7px;border-radius:4px;background:var(--fill);margin-top:7px;overflow:hidden}.sh i::before{content:"";display:block;height:100%;width:var(--w);border-radius:4px;background:var(--blue)}
.who{text-align:center;margin:0 0 18px;padding-top:8px}.who h1{margin:0 0 3px;font-size:28px}.who p{color:var(--dim)}
.tag{display:inline-block;margin:9px 3px 0;padding:4px 12px;border-radius:14px;font-size:15px;font-weight:550;background:var(--card)}.tag.on{color:var(--up)}.tag.bad{color:var(--down)}
.btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:52px;padding:8px 16px;border:0;border-radius:26px;background:var(--card);color:var(--tint);font-weight:600;text-align:center;cursor:pointer;margin:0 0 10px}
.btn.go{background:var(--go);color:#fff}.btn.bad{color:var(--down)}
input[type=text],input[type=search],textarea{width:100%;min-height:48px;padding:11px 16px;font-size:17px;border:0;border-radius:24px;background:var(--fill);-webkit-appearance:none;appearance:none}::placeholder{color:var(--dim);opacity:1}
.find{position:relative;margin:0 0 16px}.find input{padding-left:46px;padding-right:92px}.find svg{position:absolute;left:16px;top:14px;width:20px;height:20px;fill:none;stroke:var(--dim);stroke-width:2.2;stroke-linecap:round}
.find button{position:absolute;right:4px;top:4px;height:40px;padding:0 15px;border:0;border-radius:20px;background:var(--go);color:#fff;font-size:15px;font-weight:600;cursor:pointer}
.seg{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;background:var(--fill);border-radius:22px;padding:3px;margin:0 0 14px}.seg a{display:grid;place-items:center;height:40px;border-radius:20px;font-size:15.5px;font-weight:500}.seg a.on{background:var(--card);font-weight:650;box-shadow:0 1px 4px rgba(0,0,0,.12)}
@media(prefers-color-scheme:dark){.seg a.on{background:#636366}}
.sw{flex:none;width:58px;height:34px;border-radius:17px;background:var(--far);position:relative;transition:background .2s}.sw::after{content:"";position:absolute;top:3px;left:3px;width:28px;height:28px;border-radius:50%;background:#fff;box-shadow:0 2px 5px rgba(0,0,0,.25)}.sw.on{background:#2fb350}.sw.on::after{left:27px}
details>summary{list-style:none}details>summary::-webkit-details-marker{display:none}details[open]>summary>.go{transform:rotate(90deg)}details>summary>.go{transition:transform .18s}
.in{padding:4px 16px 16px;color:var(--dim)}.in p+p{margin-top:9px}.in .btn{margin:10px 0 0;background:var(--fill)}.in .btn.go{background:var(--go)}
.ml .r{align-items:flex-start;padding-top:13px;padding-bottom:13px}.ml .g .r::before{left:71px}.ml .top{display:flex;gap:8px;align-items:baseline}.ml .top b{flex:1}.ml .top small{margin:0;white-space:nowrap}.ml .tx{display:-webkit-box!important;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.st5{color:#b07800;font-size:15px;letter-spacing:1px}
@media(prefers-color-scheme:dark){.st5{color:var(--yellow)}}
.chat{display:flex;flex-direction:column;gap:6px;margin:6px 0 20px}.say{max-width:84%;align-self:flex-start;background:var(--card);border-radius:22px 22px 22px 7px;padding:11px 16px;overflow-wrap:anywhere;white-space:pre-line}.say.me{align-self:flex-end;background:var(--go);color:#fff;border-radius:22px 22px 7px 22px}.chat small{color:var(--dim);font-size:14px;margin:0 8px 6px}.chat small.me{align-self:flex-end}
.write{display:block}.write textarea{min-height:112px;border-radius:22px;background:var(--card);resize:vertical;display:block;margin:0 0 10px}
.step{display:flex;gap:13px;padding:14px 16px;position:relative}.step+.step::before{content:"";position:absolute;top:0;right:0;left:59px;border-top:1px solid var(--line)}.step>i{flex:none;width:30px;height:30px;border-radius:50%;background:var(--go);color:#fff;font-style:normal;font-weight:650;display:grid;place-items:center}.step p{color:var(--dim);font-size:16px}.step b{display:block;margin-top:3px}
.sel{user-select:all;-webkit-user-select:all;color:var(--ink);overflow-wrap:anywhere}
.done{display:flex;align-items:center;gap:10px;background:var(--card);border-radius:22px;padding:13px 16px;margin:0 0 14px;font-weight:550}
.more{display:flex;gap:10px;margin-top:12px}
nav.tabs{position:fixed;left:0;right:0;bottom:calc(14px + env(safe-area-inset-bottom,0px));z-index:6;pointer-events:none;padding:0 16px}
nav.tabs>div{pointer-events:auto;max-width:400px;margin:0 auto;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));padding:4px;border-radius:34px;background:var(--glass);-webkit-backdrop-filter:blur(22px) saturate(1.7);backdrop-filter:blur(22px) saturate(1.7);box-shadow:0 8px 30px rgba(0,0,0,.18),0 0 0 1px rgba(128,128,136,.22)}
nav.tabs a{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;height:58px;border-radius:30px;font-size:12.5px;font-weight:550}
nav.tabs svg{width:26px;height:26px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
nav.tabs a.on{background:rgba(120,120,128,.2);color:var(--tint);font-weight:650}
nav.tabs .n{position:absolute;top:3px;left:calc(50% + 5px);min-width:20px;height:20px;padding:0 6px;font-size:13px;border-radius:10px}
dialog{border:0;padding:0;width:min(320px,calc(100vw - 48px));border-radius:30px;background:var(--card);color:var(--ink);box-shadow:0 20px 60px rgba(0,0,0,.35)}dialog::backdrop{background:rgba(0,0,0,.4)}
dialog p{padding:26px 24px 20px;font-size:18px;font-weight:600;line-height:1.35;text-align:center;overflow-wrap:anywhere}dialog div{display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:0 14px 14px}dialog .btn{background:var(--fill);margin:0;color:var(--ink)}dialog .btn.yes{background:var(--go);color:#fff}dialog.bad .btn.yes{background:#d70015}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
`;

/* ---------- pictures ---------- */
const PIC = {
  people: '<circle cx="9" cy="8.5" r="3.5"/><path d="M3 20c.5-3.7 3-5.6 6-5.6s5.5 1.9 6 5.6M16 5.2a3.5 3.5 0 0 1 0 6.6M18 14.9c1.8.8 2.8 2.6 3 5.1"/>',
  plus: '<circle cx="10" cy="8.5" r="3.5"/><path d="M3.5 20c.5-3.7 3.2-5.6 6.5-5.6 1.3 0 2.5.3 3.5.8M18 14v6M15 17h6"/>',
  board: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 12h8M12 8v8"/>',
  phone: '<rect x="7" y="2.8" width="10" height="18.4" rx="2.6"/><path d="M11 18h2"/>',
  card: '<rect x="3" y="5.5" width="18" height="13" rx="2.8"/><path d="M3 10h18M7 14.7h3"/>',
  mail: '<rect x="3" y="5.5" width="18" height="13" rx="2.8"/><path d="m4 7.5 8 6 8-6"/>',
  home: '<path d="M5 20V11M12 20V4M19 20v-6"/>',
  star: '<path d="m12 3.8 2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/>',
  flag: '<path d="M6 21V4M6 5c4-2.2 7 2 12 0v8.5c-5 2-8-2.2-12 0"/>',
  back: '<path d="M8 5 4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11H9"/>',
  stop: '<circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/>',
  crown: '<path d="M4 18h16M4.5 15 3.5 7l5 3.5L12 5l3.5 5.5 5-3.5-1 8z"/>',
  fire: '<path d="M12 21a6.3 6.3 0 0 1-6.3-6.3c0-4 3.3-5.4 3.8-9.7 3 1.3 4.3 3.5 4.3 5.7 1-.4 1.6-1.3 1.8-2.3 1.7 1.5 2.7 3.7 2.7 6.3A6.3 6.3 0 0 1 12 21z"/>',
  gem: '<path d="M7 4h10l4 5.5L12 20 3 9.5zM3 9.5h18M9.5 9.5 12 20l2.5-10.5L12 4z"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  gift: '<path d="M4 11h16v9H4zM3 7.5h18V11H3zM12 7.5V20M12 7.5C9 7.5 7 6.5 7.5 4.7 8 3 11.5 3.5 12 7.5c.5-4 4-4.5 4.5-2.8C17 6.5 15 7.5 12 7.5z"/>',
  pen: '<path d="M4 20l1-4.5L16.5 4l3.5 3.5L8.5 19z"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', up: '<path d="M12 19V5M6 11l6-6 6 6"/>', down: '<path d="M12 5v14M6 13l6 6 6-6"/>', flat: '<path d="M6 12h12"/>', cross: '<path d="M7 7l10 10M17 7 7 17"/>',
  find: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c5 5.2 5 11.8 0 17M12 3.5c-5 5.2-5 11.8 0 17"/>',
  cam: '<rect x="4" y="4" width="16" height="16" rx="4.8"/><circle cx="12" cy="12" r="3.7"/><path d="M16.6 7.4h.01"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  note: '<path d="M10 17.5V5c1 3 3.5 4.5 7 4.5"/><circle cx="7.3" cy="17.5" r="2.7"/>',
  ask: '<circle cx="12" cy="12" r="8.5"/><path d="M9.7 9.5a2.4 2.4 0 1 1 3.5 2.2c-.8.4-1.2 1-1.2 1.8M12 16.5h.01"/>',
  bot: '<rect x="4" y="8" width="16" height="11" rx="3.5"/><path d="M12 8V4.5M9 13h.01M15 13h.01"/>',
  base: '<ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v12c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8V6M5 12c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5h4"/>',
};
const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${PIC[name]}</svg>`;
const GO = '<svg class="go" viewBox="0 0 9 15" aria-hidden="true"><path d="m1.5 1.5 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
export const icon = (name, color = 'gray') => `<span class="i" style="background:var(--${color})">${PIC[name] ? svg(name) : esc(name)}</span>`;
export const mark = (tone) => `<span class="mk ${tone}">${svg({ up: 'up', down: 'down', ok: 'check', bad: 'cross' }[tone.split(' ')[0]] || 'flat')}</span>`;
const FACES = ['#d1495b', '#0a7d8c', '#7a55c7', '#b8620e', '#2c7a47', '#2f6bd0', '#a83f8f', '#5f6b7a'];
export const face = (nick, { gold = false, big = false } = {}) => {
  const a = [...String(nick || '?').trim()], k = a.reduce((s, c) => (s * 31 + c.codePointAt(0)) >>> 0, 7);
  return `<span class="av${big ? ' big' : ''}${gold ? ' gold' : ''}" style="background:${FACES[k % FACES.length]}" aria-hidden="true">${esc((a.find(c => /[\p{L}\p{N}]/u.test(c)) || a[0] || '?').toUpperCase())}</span>`;
};

const TABS = [['home', '/admin', 'Сегодня', 'home'], ['players', '/admin/players', 'Игроки', 'people'], ['money', '/admin/money', 'Деньги', 'card'], ['letters', '/admin/letters', 'Письма', 'mail']];

/* The small title in the bar appears when the big one has gone under it; a
   question is asked before a serious button; coming back to the page after a
   minute away loads it again, unless something is being written. */
const SCRIPT = `
(function(){'use strict';
var bar=document.querySelector('.bar'),h=document.querySelector('h1');
if(h&&'IntersectionObserver' in window)new IntersectionObserver(function(e){bar.classList.toggle('on',!e[0].isIntersecting)},{rootMargin:'-50px 0px 0px'}).observe(h);
var d=document.querySelector('dialog'),form=null;
document.addEventListener('submit',function(e){var f=e.target,q=f.dataset.ask;
  if(q&&f!==form&&d.showModal){e.preventDefault();form=f;d.querySelector('p').textContent=q;var y=d.querySelector('.yes');y.textContent=f.dataset.yes||'Да';d.className=f.dataset.bad?'bad':'';d.showModal();return}
  if(q&&f!==form&&!confirm(q)){e.preventDefault();return}
  var b=f.querySelector('button[type=submit]');if(b)setTimeout(function(){b.disabled=true},0)});
d.querySelector('.yes').addEventListener('click',function(){var f=form;d.close('yes');form=f;f.requestSubmit()});
d.addEventListener('close',function(){if(d.returnValue!=='yes')form=null;d.returnValue=''});
d.querySelector('.no').addEventListener('click',function(){d.close()});
if(/[?&](ok|no)=/.test(location.search))history.replaceState(null,'',location.pathname+location.search.replace(/([?&])(ok|no)=[^&]*&?/g,'$1').replace(/[?&]$/,'')+location.hash);
var left=0;document.addEventListener('visibilitychange',function(){if(document.hidden){left=Date.now();return}
  var typed=[].some.call(document.querySelectorAll('textarea,input[type=text],input[type=search]'),function(x){return x.value!==x.defaultValue});
  if(left&&Date.now()-left>60000&&!typed&&!d.open)location.reload()});
})();`;

export function page({ title, tab, body, back = null, right = '', asks = 0, said = '' }) {
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#f2f2f7" media="(prefers-color-scheme:light)"><meta name="theme-color" content="#000000" media="(prefers-color-scheme:dark)"><meta name="robots" content="noindex">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%23007aff'/%3E%3Cpath d='M6 9h9v6H6zM17 9h9v6h-9zM6 17h20v6H6z' fill='%23fff'/%3E%3C/svg%3E">
<title>${esc(title)}</title><style>${CSS}</style></head><body>
<header class="bar"><div>${back ? `<a class="back" href="${esc(back[0])}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>${esc(back[1])}</a>` : '<span></span>'}<span class="t" aria-hidden="true">${esc(title)}</span>${right}</div></header>
<main>${said}${body}</main>
<nav class="tabs"><div>${TABS.map(([id, href, name, pic]) => `<a href="${href}"${tab === id ? ' class="on" aria-current="page"' : ''}>${svg(pic)}${name}${id === 'letters' && asks ? `<span class="n" aria-label="ждут: ${asks}">${num(asks)}</span>` : ''}</a>`).join('')}</div></nav>
<dialog><p></p><div><button class="btn no" type="button">Отмена</button><button class="btn yes" type="button">Да</button></div></dialog>
<script>${SCRIPT}</script></body></html>`;
}

/* ---------- the pieces ----------
   Titles and texts come here ready: whatever a player typed is escaped by the
   page that puts it in. */
export const group = (rows, empty = '') => { const r = rows.filter(Boolean); return r.length ? `<div class="g">${r.join('')}</div>` : empty ? `<div class="g pad" style="color:var(--dim)">${empty}</div>` : ''; };
const inside = ({ pic = '', title, text = '', v = '', small = '', soft = false, badge = 0, go = false }) =>
  `${pic}<span class="x"><b>${title}</b>${text ? `<small>${text}</small>` : ''}</span>${v !== '' ? `<span class="v${soft ? ' soft' : ''}">${v}${small ? `<small>${small}</small>` : ''}</span>` : ''}${badge ? `<span class="n">${badge}</span>` : ''}${go ? GO : ''}`;
const cls = (o) => `r${o.pic ? ' ic' : ''}${o.kind ? ' ' + o.kind : ''}`;
export const row = (o) => o.href ? `<a class="${cls(o)}" href="${esc(o.href)}"${o.out ? ' target="_blank" rel="noopener noreferrer"' : ''}>${inside({ ...o, go: true })}</a>` : `<div class="${cls(o)}">${inside(o)}</div>`;
export const fold = (o, html, open = false) => `<details${o.id ? ` id="${o.id}"` : ''}${open ? ' open' : ''}><summary class="${cls(o)}">${inside({ ...o, go: true })}</summary><div class="in">${html}</div></details>`;

/* Everything that changes something is a POST to one address: a link can be
   followed by a preview, a prefetch or another site; a form sent from our own
   page cannot (see adminDoor). `ask` is the question before it happens. */
const send = (fields, { ask = '', yes = '', bad = false, cl = '' }, html) => `<form method="post" action="/admin/do"${cl ? ` class="${cl}"` : ''}${ask ? ` data-ask="${esc(ask)}" data-yes="${esc(yes || 'Да')}"${bad ? ' data-bad="1"' : ''}` : ''}>${
  Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')}${html}</form>`;
export const btn = (fields, label, o = {}) => send(fields, o, `<button class="btn ${o.kind || ''}" type="submit">${label}</button>`);
export const doRow = (fields, r, o = {}) => send(fields, o, `<button class="${cls(r)}" type="submit">${inside(r)}</button>`);
export const toggle = (fields, r, on, o = {}) => send(fields, o, `<button class="${cls(r)}" type="submit" role="switch" aria-checked="${on}">${inside(r)}<span class="sw${on ? ' on' : ''}" aria-hidden="true"></span></button>`);
export const write = (fields, o, html) => send(fields, { ...o, cl: 'write' }, html);

export const seg = (items, on, label) => `<div class="seg" role="group" aria-label="${esc(label)}">${items.map(([id, name, href]) => `<a href="${esc(href)}"${id === on ? ' class="on" aria-current="true"' : ''}>${name}</a>`).join('')}</div>`;
export const share = (name, value, part) => `<div class="sh"><div><span>${name}</span><b>${value}</b></div><i style="--w:${Math.max(part > 0 ? 2 : 0, Math.min(100, part || 0)).toFixed(1)}%"></i></div>`;
export const why = (s) => `<a class="why" href="${esc(s.href)}">${mark(s.tone)}<div><b>${esc(s.title)}</b><p>${esc(s.text)}</p></div>${GO}</a>`;
export const fail = (what) => `<div class="g pad"><b>Не получилось загрузить: ${esc(what)}.</b><p style="color:var(--dim)">База не ответила. Обнови страницу через минуту.</p></div>`;
/* Bars with the number on top of each: nothing to press, nothing to work out.
   The last one is today, blue, and still growing. */
export const bars = (days, values, name) => {
  const m = Math.max(1, ...values);
  return `<div class="bars" role="img" aria-label="${esc(name)}">${days.map((d, i) => `<div${i === days.length - 1 ? ' class="now2"' : ''}><span>${num(values[i])}</span><i style="height:${Math.round(100 * values[i] / m)}px"></i><span>${weekDay(d)}</span></div>`).join('')}</div>`;
};
// how much more or fewer than before, in people
export const diff = (now, was) => !was && !now ? '' : now === was ? '<span>так же</span>' : now > was ? `<span class="up">+${num(now - was)}</span>` : `<span class="down">−${num(was - now)}</span>`;
