/* ---------- how the admin looks ----------
   One dark page for a phone: the owner opens it with a thumb, not a mouse.
   Night navy with cyan for the one thing that matters (their own reference,
   15 Nov 2026); green and red only for "grew" and "fell", always with an arrow
   beside them. Nothing is loaded from outside. */
import { esc } from './guard.js';
import { num, change, dayWeek, dayShort } from './admin-data.js';

const CSS = `
:root{color-scheme:dark;--bg:#060e22;--card:#101d3e;--card2:#1b2d5e;--line:#24396c;--ink:#f5f8ff;--txt:#d3dcf4;--dim:#a0b0d8;--cy:#46e2ff;--bar:#5a80dc;--up:#63e6ac;--down:#ff93a0;--warn:#ffcd6b}
*{box-sizing:border-box;min-width:0}
html{-webkit-text-size-adjust:100%;background:var(--bg)}
body{margin:0;color:var(--txt);font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:radial-gradient(130% 460px at 50% -120px,#14348a,transparent) no-repeat;min-height:100vh;padding-bottom:calc(84px + env(safe-area-inset-bottom,0px));overflow-x:clip}
a{color:inherit;text-decoration:none;-webkit-tap-highlight-color:transparent}
a.link,.txt a{color:var(--cy)}
button,input,textarea,select{font:inherit;color:inherit}
:focus-visible{outline:2px solid var(--cy);outline-offset:2px}
main{max-width:720px;margin:0 auto;padding:4px 16px 24px}
h1{font-size:26px;line-height:1.15;font-weight:800;letter-spacing:-.02em;color:var(--ink);margin:14px 0 12px}h1+.sub{margin-top:-8px}
h2{font-size:19px;line-height:1.25;font-weight:750;color:var(--ink);margin:30px 0 10px}
p{margin:0 0 10px}.sub{color:var(--dim);font-size:14px;margin:0 0 14px}.note{color:var(--dim);font-size:14px;margin:8px 0 0}
b{color:var(--ink);font-weight:700}
.top{position:sticky;top:0;z-index:5;background:rgba(6,14,34,.94);border-bottom:1px solid var(--line)}
.top>div{max-width:720px;margin:0 auto;padding:10px 16px;display:flex;align-items:center;gap:8px}
.brand{font-weight:800;font-size:17px;letter-spacing:-.01em;color:var(--ink);margin-right:auto}
.pill{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 12px;border-radius:18px;background:var(--card2);font-size:14px;white-space:nowrap}
.pill i{width:8px;height:8px;border-radius:50%;background:var(--up)}
.pill.hot{background:var(--cy);color:#04223a}.pill.hot b{color:#04223a}
nav.tabs{position:fixed;left:0;right:0;bottom:0;z-index:5;background:#081228;border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom,0px)}
nav.tabs>div{max-width:720px;margin:0 auto;display:grid;grid-template-columns:repeat(5,1fr)}
nav.tabs a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;height:64px;font-size:12px;color:var(--dim)}
nav.tabs svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
nav.tabs a.on{color:var(--cy);font-weight:700}
.card{background:var(--card);border-radius:18px;padding:16px;margin:0 0 10px}
.tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:0 0 10px}
.tile{display:block;background:var(--card);border-radius:18px;padding:14px 14px 12px}
.tile .k{font-size:14px;color:var(--dim);line-height:1.25}
.tile .v{font-size:27px;font-weight:800;letter-spacing:-.02em;color:var(--ink);line-height:1.2;margin:2px 0}
.tile .s,.hero .s{font-size:13px;color:var(--dim);line-height:1.35}
.hero{background:linear-gradient(168deg,#2148b8 0,#16296a 34%,var(--card) 72%)}.hero .k{font-size:15px;color:var(--txt)}.hero>.s{color:var(--txt)}.hero .v{font-size:52px;font-weight:800;letter-spacing:-.03em;color:var(--ink);line-height:1.05;margin:2px 0 6px}
.d{font-weight:700;white-space:nowrap}.d.up{color:var(--up)}.d.down{color:var(--down)}.d.flat{color:var(--dim)}
.list{background:var(--card);border-radius:18px;overflow:hidden;margin:0 0 10px}
.li{display:flex;align-items:center;gap:12px;padding:13px 14px;min-height:56px}
.li+.li{border-top:1px solid var(--line)}
.li .t{flex:1}.li .t b{display:block;line-height:1.3;overflow-wrap:anywhere}.li .t small{display:block;font-size:14px;color:var(--dim);line-height:1.35;overflow-wrap:anywhere}
.li .n{font-weight:800;font-size:18px;color:var(--ink);white-space:nowrap;text-align:right}.li .n small{display:block;font-weight:400;font-size:12px;line-height:1.25;color:var(--dim);max-width:76px;margin-left:auto;white-space:normal}
.li .go{color:var(--dim);font-size:20px;line-height:1}
.li .em{font-size:20px;width:26px;text-align:center;flex:none}
.li.gold{background:rgba(255,205,107,.07)}.li.gold .t b{color:#ffd97a}.li.bad{background:rgba(255,120,140,.12)}.li.warn .n{color:var(--warn)}.li.bad .n{color:var(--down)}
.sig{display:flex;gap:12px;padding:14px;background:var(--card);border-radius:18px;margin:0 0 8px}
.sig .mk{flex:none;width:32px;height:32px;border-radius:10px;display:grid;place-items:center;font-size:15px;font-weight:800;background:var(--card2);color:var(--ink)}
.sig.down .mk{background:rgba(255,147,160,.18);color:var(--down)}.sig.up .mk,.sig.ok .mk{background:rgba(99,230,172,.16);color:var(--up)}.sig.warn .mk{background:rgba(255,205,107,.16);color:var(--warn)}
.sig b{display:block;font-size:16px;line-height:1.3;margin-bottom:3px}.sig span{font-size:15px;line-height:1.42;color:var(--txt)}
.seg{display:flex;gap:4px;background:var(--card);border-radius:14px;padding:4px;margin:0 0 12px;overflow-x:auto;scrollbar-width:none}
.seg::-webkit-scrollbar{display:none}
.seg a,.seg button{flex:1 0 auto;min-height:40px;padding:0 11px;border:0;border-radius:11px;background:none;color:var(--dim);display:flex;align-items:center;justify-content:center;white-space:nowrap;font-size:15px;cursor:pointer}
.seg .on{background:var(--card2);color:var(--ink);font-weight:700}
.ch{user-select:none;-webkit-user-select:none}
.ch .rd{min-height:46px;margin-bottom:8px;font-size:14px;color:var(--dim);line-height:1.35}.ch .rd b{font-size:20px;font-weight:800}.ch .rd a{color:var(--cy);white-space:nowrap}
.ch .pl{position:relative;height:132px;touch-action:pan-y;cursor:pointer;border-radius:6px}
.ch .gl{position:absolute;left:0;right:0;border-top:1px solid var(--line);font-size:12px;color:var(--dim);line-height:1}.ch .gl span{position:absolute;right:0;top:3px;background:var(--card);padding-left:4px}
.ch .bs{position:absolute;inset:0;display:flex;align-items:flex-end;gap:2px;padding-right:38px}
.ch .bs i{flex:1;max-width:24px;min-height:2px;background:var(--bar);border-radius:3px 3px 0 0}
.ch .bs i.now{background:repeating-linear-gradient(135deg,var(--bar) 0 4px,#8aa6ea 4px 7px)}
.ch .bs i.on{background:var(--cy)}
.ch .xs{display:flex;justify-content:space-between;font-size:12px;color:var(--dim);padding:6px 38px 0 0}
details>summary{cursor:pointer;color:var(--cy);font-size:15px;min-height:40px;display:flex;align-items:center;list-style:none}
details>summary::-webkit-details-marker{display:none}details>summary::before{content:"›";display:inline-block;margin-right:8px;transition:transform .15s}details[open]>summary::before{transform:rotate(90deg)}
.tb{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px;font-variant-numeric:tabular-nums}th{font-weight:500;color:var(--dim);text-align:right;padding:6px 4px;font-size:13px}td{padding:9px 4px;text-align:right;border-top:1px solid var(--line);white-space:nowrap}th:first-child,td:first-child{text-align:left}td a{color:var(--cy)}
.src{padding:14px}.src+.src{border-top:1px solid var(--line)}
.src .h{display:flex;align-items:baseline;gap:8px}.src .h b{flex:1;font-size:16px}.src .h .n{font-size:19px;font-weight:800;color:var(--ink)}
.src svg{display:block;width:100%;height:34px;margin:8px 0 6px}
.src small{display:block;font-size:14px;color:var(--dim);line-height:1.4}
.hb{padding:9px 0}.hb .h{display:flex;justify-content:space-between;gap:10px;font-size:15px}.hb .h b{white-space:nowrap}
.hb .tr{height:8px;border-radius:4px;background:var(--card2);margin-top:6px;overflow:hidden}.hb .tr i{display:block;height:100%;border-radius:4px;background:var(--cy)}
.form{display:flex;gap:8px;margin:0 0 12px}.form .btn{white-space:nowrap}
input[type=text],input[type=search],textarea,select{width:100%;min-height:48px;font-size:16px;color:var(--ink);background:var(--card2);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
textarea{min-height:92px;resize:vertical}::placeholder{color:var(--dim)}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border:0;border-radius:12px;background:var(--card2);color:var(--ink);font-size:15px;font-weight:650;cursor:pointer;text-align:center}
.btn.go{background:var(--cy);color:#04223a}.btn.bad{background:rgba(255,120,140,.18);color:var(--down)}
.acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}.acts .btn{padding:0 11px}.acts form{margin:0}.acts details[open]{flex:1 0 100%}.acts summary.btn{color:var(--ink);min-height:44px}.acts summary.btn::before{content:none}.acts details[open]>summary{margin-bottom:10px}
.kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 14px;font-size:15px}.kv span{color:var(--dim)}.kv b{text-align:right;font-weight:600;overflow-wrap:anywhere}
.tag{display:inline-block;font-size:13px;line-height:1.3;padding:3px 9px;border-radius:9px;background:var(--card2);color:var(--txt);margin:0 6px 6px 0}.tag.on{background:var(--cy);color:#04223a;font-weight:650}.tag.bad{background:rgba(255,120,140,.18);color:var(--down)}
.ask .h{display:flex;justify-content:space-between;gap:10px;align-items:baseline}.ask .h small{color:var(--dim);font-size:13px;white-space:nowrap}
.say{background:var(--card2);border-radius:12px;padding:10px 12px;margin:10px 0 0;font-size:15px;overflow-wrap:anywhere;white-space:pre-line}
.say.me{background:rgba(70,226,255,.12)}
.sel{user-select:all;-webkit-user-select:all}
.done{background:rgba(99,230,172,.16);color:var(--up);border-radius:14px;padding:12px 14px;margin:12px 0 0;font-weight:650}.done.no{background:rgba(255,120,140,.16);color:var(--down)}
.back{display:inline-flex;align-items:center;min-height:40px;color:var(--cy);font-size:15px;margin-top:6px}
.more{display:flex;justify-content:space-between;gap:10px;margin:12px 0}
.ends{color:var(--dim);font-size:13px;text-align:center;margin:26px 0 0}
@media(min-width:620px){.tiles{grid-template-columns:repeat(4,minmax(0,1fr))}.tiles.two{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
`;

const TABS = [
  ['home', '/admin', 'Главная', '<path d="M4 11.5 12 4l8 7.5V20h-5.5v-5h-5v5H4z"/>'],
  ['growth', '/admin/growth', 'Рост', '<path d="M4 18l5.5-6 4 3.5L20 7M15 7h5v5"/>'],
  ['app', '/admin/app', 'Приложение', '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>'],
  ['players', '/admin/players', 'Игроки', '<circle cx="9" cy="8.5" r="3.5"/><path d="M3 20c.6-3.6 3-5.5 6-5.5s5.4 1.9 6 5.5M16 5.3a3.5 3.5 0 0 1 0 6.4M18 15c1.7.8 2.7 2.5 3 5"/>'],
  ['money', '/admin/money', 'Деньги', '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10.5h18M7 15h3"/>'],
];

/* The bar chart: a thumb on it reads a day out, the table under it says the
   same in words. Several numbers of the same days share one chart, one shown
   at a time, never two scales at once.
   sets: [{ label, unit(v), values }], days: ['2026-12-01', …] */
const SCRIPT = `
(function(){'use strict';
document.querySelectorAll('.ch').forEach(function(c){
  var D=JSON.parse(c.dataset.c),pl=c.querySelector('.pl'),bs=c.querySelector('.bs'),rd=c.querySelector('.rd'),set=0,cur=-1;
  var f=function(n){return Math.round(n).toLocaleString('ru-RU')};
  function nice(m){var p=Math.pow(10,Math.floor(Math.log(m)/Math.LN10)),s=[1,2,3,4,5,6,8,10];for(var i=0;i<s.length;i++)if(s[i]*p>=m)return s[i]*p;return m}
  function draw(){var v=D.sets[set].v,m=nice(Math.max.apply(null,v.concat([4])));
    v.forEach(function(x,i){bs.children[i].style.height=(100*x/m)+'%'});
    var g=c.querySelectorAll('.gl span');g[0].textContent=f(m);g[1].textContent=f(m/2)}
  function pick(i){if(i<0||i>=D.n.length)return;if(cur>=0)bs.children[cur].classList.remove('on');cur=i;bs.children[i].classList.add('on');
    rd.textContent='';var b=document.createElement('b');b.textContent=f(D.sets[set].v[i])+' '+D.sets[set].u;rd.appendChild(b);
    rd.appendChild(document.createTextNode(' '+D.n[i]+(i===D.now?' (ещё идёт)':'')));
    var o=D.sets.filter(function(s,k){return k!==set}).map(function(s){return f(s.v[i])+' '+s.u}).join(', ');
    rd.appendChild(document.createElement('br'));if(o)rd.appendChild(document.createTextNode(o+' '));
    if(D.go){var a=document.createElement('a');a.href='/admin/day?d='+D.k[i];a.textContent='Открыть день ›';rd.appendChild(a)}}
  function hit(e){var r=bs.children,x=e.clientX;for(var i=0;i<r.length;i++)if(x<r[i].getBoundingClientRect().right+1)return pick(i);pick(r.length-1)}
  pl.addEventListener('pointerdown',hit);
  pl.addEventListener('pointermove',function(e){if(e.pointerType==='mouse'||e.pressure>0)hit(e)});
  pl.addEventListener('keydown',function(e){if(e.key==='ArrowLeft'){pick(cur-1);e.preventDefault()}if(e.key==='ArrowRight'){pick(cur+1);e.preventDefault()}});
  c.querySelectorAll('.seg button').forEach(function(b,i){b.addEventListener('click',function(){c.querySelector('.seg .on').classList.remove('on');b.classList.add('on');set=i;draw();pick(cur)})});
  draw();pick(D.at);
});
document.querySelectorAll('.seg>.on').forEach(function(e){e.parentNode.scrollLeft=e.offsetLeft-e.parentNode.offsetLeft-60});
document.addEventListener('submit',function(e){var q=e.target.dataset.ask;if(q&&!confirm(q)){e.preventDefault();return}
  var b=e.target.querySelector('button[type=submit]');if(b)setTimeout(function(){b.disabled=true},0)});
if(/[?&](ok|no)=/.test(location.search))history.replaceState(null,'',location.pathname+location.search.replace(/([?&])(ok|no)=[^&]*&?/g,'$1').replace(/[?&]$/,'')+location.hash);
})();`;

export function page({ title, tab, body, online, asks = 0, said = '' }) {
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#060e22"><meta name="robots" content="noindex">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%23101d3e'/%3E%3Cpath d='M6 9h9v6H6zM17 9h9v6h-9zM6 17h20v6H6z' fill='%2346e2ff'/%3E%3C/svg%3E">
<title>${esc(title)}</title><style>${CSS}</style></head><body>
<header class="top"><div><a class="brand" href="/admin">WallRush</a>
<a class="pill" href="/admin/live"><i></i><b>${num(online)}</b> на сайте</a>
<a class="pill${asks ? ' hot' : ''}" href="/admin/inbox" aria-label="Письма игроков${asks ? ', ждут ответа: ' + asks : ''}">✉${asks ? ` <b>${num(asks)}</b>` : ''}</a></div></header>
<main>${said}${body}</main>
<nav class="tabs"><div>${TABS.map(([id, href, name, d]) => `<a href="${href}"${tab === id ? ' class="on" aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>${name}</a>`).join('')}</div></nav>
<script>${SCRIPT}</script></body></html>`;
}

/* ---------- the pieces ---------- */
export const delta = (now, was) => {
  const c = change(now, was);
  if (c === null) return '';
  return c > 0 ? `<span class="d up">▲ ${c}%</span>` : c < 0 ? `<span class="d down">▼ ${-c}%</span>` : '<span class="d flat">= так же</span>';
};
export const tile = (k, v, s = '', href = '') => `<${href ? `a href="${href}"` : 'div'} class="tile"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</${href ? 'a' : 'div'}>`;
export const row = ({ icon, title, text = '', n = '', small = '', href = '', tone = '' }) =>
  `<${href ? `a href="${esc(href)}"` : 'div'} class="li ${tone}">${icon ? `<span class="em" aria-hidden="true">${icon}</span>` : ''}<span class="t"><b>${title}</b>${text ? `<small>${text}</small>` : ''}</span>${n !== '' ? `<span class="n">${n}${small ? `<small>${small}</small>` : ''}</span>` : ''}${href ? '<span class="go" aria-hidden="true">›</span>' : ''}</${href ? 'a' : 'div'}>`;
export const list = (rows, empty = 'Пусто.') => rows.length ? `<div class="list">${rows.join('')}</div>` : `<div class="card"><p class="note" style="margin:0">${empty}</p></div>`;
export const seg = (items, on, label) => `<div class="seg" role="group" aria-label="${esc(label)}">${items.map(([id, name, href]) => `<a href="${esc(href)}"${id === on ? ' class="on" aria-current="true"' : ''}>${name}</a>`).join('')}</div>`;
export const share = (name, value, part, text = '') => `<div class="hb"><div class="h"><span>${name}</span><b>${value}</b></div><div class="tr"><i style="width:${Math.max(part > 0 ? 1.5 : 0, Math.min(100, part)).toFixed(1)}%"></i></div>${text ? `<small class="note">${text}</small>` : ''}</div>`;
export const fail = (what) => `<div class="card"><b>Не получилось загрузить: ${esc(what)}.</b><p class="note">База не ответила. Обнови страницу через минуту.</p></div>`;

/* Everything that changes something is a POST to one address: a link can be
   followed by a preview, a prefetch or another site; a form sent from our own
   page cannot (see adminDoor). `ask` is the question before it happens. */
export const btn = (fields, label, { kind = '', ask = '' } = {}) => `<form method="post" action="/admin/do"${ask ? ` data-ask="${esc(ask)}"` : ''}>${
  Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')}<button class="btn ${kind}" type="submit">${label}</button></form>`;

export function chart({ days, sets, go = true, now = -1, at = days.length - 1, name, names = days.map(dayWeek), edge = days.map(dayShort) }) {
  const data = { k: go ? days : [], n: names, sets: sets.map(s => ({ u: s.unit, v: s.values })), go, now, at };
  const last = days.length - 1, mid = Math.round(last / 2);
  return `<div class="ch" data-c="${esc(JSON.stringify(data))}">
${sets.length > 1 ? `<div class="seg">${sets.map((s, i) => `<button type="button"${i ? '' : ' class="on"'}>${s.label}</button>`).join('')}</div>` : ''}
<div class="rd" aria-live="polite"></div>
<div class="pl" tabindex="0" role="img" aria-label="${esc(name)}: столбики по ${days.length} значениям, те же числа в таблице ниже"><div class="gl" style="top:0"><span></span></div><div class="gl" style="top:50%"><span></span></div><div class="gl" style="bottom:0"></div>
<div class="bs">${days.map((_, i) => `<i${i === now ? ' class="now"' : ''}></i>`).join('')}</div></div>
<div class="xs"><span>${edge[0]}</span><span>${edge[mid]}</span><span>${edge[last]}</span></div>
<details><summary>Таблицей</summary><div class="tb"><table><tr><th>${go ? 'День' : ''}</th>${sets.map(s => `<th>${s.label}</th>`).join('')}</tr>${
  days.map((d, i) => `<tr><td>${go ? `<a href="/admin/day?d=${d}">${dayWeek(d)}</a>` : esc(names[i])}</td>${sets.map(s => `<td>${num(s.values[i])}</td>`).join('')}</tr>`).reverse().join('')}</table></div></details></div>`;
}

// a small line without axes: only the shape, the numbers stand beside it
export function spark(values, mark) {
  const m = Math.max(1, ...values), n = values.length, w = 300, h = 34, b = w / n;
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${values.map((v, i) => {
    const y = v ? Math.max(1.5, (h - 2) * v / m) : 0.8;
    return `<rect x="${(i * b + 1).toFixed(1)}" y="${(h - y).toFixed(1)}" width="${(b - 2).toFixed(1)}" height="${y.toFixed(1)}" rx="1" fill="${i >= n - mark ? '#46e2ff' : '#5a80dc'}"/>`;
  }).join('')}</svg>`;
}
