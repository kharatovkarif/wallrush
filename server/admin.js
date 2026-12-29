/* ---------- the owner's admin ----------
   /admin, for one person with a phone who is not a programmer. Four tabs, one
   thought a line, plain Russian: is today better than yesterday, what has to
   be done, who the players are, what came in, who wrote. The numbers are in
   admin-data.js, the looks in admin-ui.js, here are the pages and the buttons.
   Made anew on 29 Dec 2026, like an iPhone, after the owner could not read
   the one before. Anything that needs explaining does not belong here. */
import express from 'express';
import { readFileSync } from 'node:fs';
import { supa, dbEnabled, forgetPoints, likeEscape } from './db.js';
import { adminDoor, esc } from './guard.js';
import { realOnline, liveGames, isDraining, onlineUserIds } from './rooms.js';
import { botStatus } from './bots.js';
import { queueStatus } from './queue.js';
import { syncFromLava, syncState, refreshUser, addPeriod, premiumConfigured } from './premium.js';
import { sendUserPush } from './push.js';
import { WITHDRAW_DAYS } from './privacy.js';
import { checkNick, randomNick } from '../public/js/nick.js';
import {
  DAY, DOORS, ago, clock, codeOf, count, country, countryName, dayAdd, dayFull, dayList, dayName, dayOf,
  forget, num, pl, read, span, staying, today, todos, total, troubles, verdict, week, windows,
} from './admin-data.js';
import { bars, btn, diff, doRow, face, fail, fold, group, icon, mark, page, row, seg, share, toggle, why, write } from './admin-ui.js';

const WHY_RU = { abuse: 'оскорбление, ненависть', personal: 'чужие личные данные', spam: 'реклама, спам', illegal: 'нарушает закон', other: 'другое' };
const PLAN_RU = { month: 'месяц', half: '6 месяцев', year: 'год' };
const GIFT_RU = { tester: 'за тест приложения', tourney: 'приз турнира', manual: 'твой подарок', gift: 'твой подарок' };
const STATUS_RU = { active: 'продлится сам', cancelled: 'больше не продлится', past_due: 'продление не прошло', refunded: 'деньги вернули', renew_off: 'игрок отказался продлевать' };
const MODE_RU = { duel: 'дуэль', race: 'гонка', quad: 'на четверых' };
const DOOR_PIC = { instagram: ['cam', 'pink'], google: ['G', 'blue'], direct: ['link', 'gray'], app: ['phone', 'green'], facebook: ['f', 'indigo'], tiktok: ['note', 'black'], search: ['find', 'orange'], other: ['globe', 'teal'], none: ['ask', 'gray'] };
const cash = (a, c) => c === 'RUB' ? `${num(a)} ₽` : `${c === 'EUR' ? '€' : '$'}${Number(a).toFixed(2).replace('.', ',')}`;
const sums = (o) => Object.entries(o || {}).map(([c, a]) => cash(a, c)).join(' + ') || '$0';
const left = (t) => count(Math.max(0, Math.ceil((new Date(t) - Date.now()) / DAY)), 'день', 'дня', 'дней');
const upTo = (t) => dayName(dayOf(t));
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const WHO = /^(u:[0-9a-f-]{36}|d:[A-Za-z0-9-]{8,64})$/;
const personUrl = (who) => '/admin/player?w=' + encodeURIComponent(who);
const stars = (n) => `<span class="st5" aria-label="${n} из 5">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>`;
const h2 = (t) => `<h2>${t}</h2>`;
const foot = (t) => `<p class="foot">${t}</p>`;

/* A page is made of parts, and a part the database did not answer says so by
   itself: one slow table must not take the whole page away. */
const inTime = (p, ms = 9000) => {
  let t;
  return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('no answer in time')), ms); })]).finally(() => clearTimeout(t));
};
async function part(what, load, draw) {
  try { return await draw(await inTime(load())); }
  catch (e) { console.error(`[admin] ${what}: ${e.message}`); return fail(what); }
}
const soft = (p, ms) => inTime(p, ms).catch((e) => { console.error('[admin]', e.message); return null; });

const wrong = (health) => {
  const q = queueStatus();
  return troubles({ bots: botStatus(), uptime: process.uptime(), sync: premiumConfigured() ? syncState() : null, held: (q.visitsHeld || 0) + (q.matchesHeld || 0) + (q.dayRowsHeld || 0), health });
};

/* ---------- Сегодня ---------- */
async function homePage() {
  const d = today();
  const [h, days, growth, app, money, health, knock] = await Promise.all(
    [read.home(), read.days(), read.growth(), read.app(), read.money(), read.health(), read.knock()].map((p, i) => soft(p, i < 6 ? 9000 : 2500)));
  const bad = wrong(health), v = verdict(h, bad.map(x => x.text).join(' ')), on = realOnline();
  const line = dayList(dayAdd(d, -6), d), was = new Map((days || []).map(x => [x.d, x.people]));
  const jobs = todos({ home: h || {}, money: money || {}, knock, refundDays: WITHDRAW_DAYS });
  const news = week({ growth, app, money, gaps: health?.gaps, day: d });
  const then = (n) => `вчера было ${num(n)}`;
  return { title: 'Сегодня', tab: 'home', right: `<a class="now" href="/admin/live"><i></i>${num(on)} сейчас</a>`, body: `<p class="eye">${cap(dayFull(d))}, ${clock(Date.now())}</p><h1>Сегодня</h1>
<div class="g hero"><div class="st">${mark(v.tone)}<span>${esc(v.title)}</span></div>
${h ? `<div class="big">${num(h.people)}</div><p class="un">${pl(h.people, 'человек зашёл', 'человека зашли', 'человек зашли')} в игру</p>` : ''}<p>${esc(v.text)}</p>
${days && h ? bars(line, line.map(x => x === d ? Math.max(h.people, was.get(x) || 0) : was.get(x) || 0), 'Сколько людей заходило, 7 дней') : ''}</div>
${h2('Надо сделать')}${jobs.length ? group(jobs.map(j => row({ pic: icon(j.icon, j.color), title: esc(j.title), text: esc(j.text), badge: j.n && num(j.n), href: j.href }))) : group([row({ pic: mark('ok'), title: h ? 'Всё сделано' : 'Не знаю', text: h ? 'Тебя ничего не ждёт' : 'База не ответила' })])}
${h ? h2('Цифры за сегодня') + group([
    row({ pic: icon('plus', 'blue'), title: 'Новые люди', text: then(h.fresh0), v: num(h.fresh), small: diff(h.fresh, h.fresh0), href: '/admin/number?k=fresh' }),
    row({ pic: icon('board', 'indigo'), title: 'Сыграли партий', text: then(h.games0), v: num(h.games), small: diff(h.games, h.games0), href: '/admin/number?k=games' }),
    row({ pic: icon('phone', 'green'), title: 'Скачали приложение', text: then(h.app0), v: num(h.app), small: diff(h.app, h.app0), href: '/admin/number?k=app' }),
    money && row({ pic: icon('card', 'orange'), title: 'Заработали', text: 'на Premium за 30 дней', v: sums(money.sums30), href: '/admin/money' }),
  ]) + foot('Сравниваю со вчера в это же время.') : fail('цифры за сегодня')}
${news.length ? h2('Что было за неделю') + `<div class="g">${news.map(why).join('')}</div>` : ''}
${h2('Работает ли игра')}${group([row({ pic: mark(bad.length ? 'bad down' : 'ok'), title: bad.length ? 'Есть поломка' : 'Всё работает', text: bad.length ? 'Нажми, там написано что' : 'Боты играют, партии записываются', href: '/admin/health' })])}` };
}

/* ---------- one number: seven days in bars, four weeks in lines ---------- */
const NUMBERS = {
  people: { title: 'Кто заходил', w: ['человек', 'человека', 'человек'], say: 'сегодня', now: 'people', was: 'people0', each: true },
  fresh: { title: 'Новые люди', w: ['новый человек', 'новых человека', 'новых людей'], say: 'сегодня', now: 'fresh', was: 'fresh0' },
  games: { title: 'Партии', w: ['партия', 'партии', 'партий'], say: 'сыграно сегодня', now: 'games', was: 'games0' },
  app: { title: 'Приложение', w: ['раз', 'раза', 'раз'], say: 'скачали сегодня', now: 'app', was: 'app0' },
};
async function numberPage(q) {
  const k = Object.hasOwn(NUMBERS, q.k) ? q.k : 'people', o = NUMBERS[k], d = today();
  const main = await part(o.title.toLowerCase(), () => Promise.all([read.home(), k === 'fresh' ? read.growth() : k === 'app' ? read.app() : read.days(), k === 'people' || k === 'games' ? soft(read.totals()) : null]), ([h, src, all]) => {
    const on = k === 'fresh' ? null : new Map((k === 'app' ? src.days : src).map(x => [x.d, k === 'app' ? x.n : x[k]]));
    const at = (x) => x === d ? Math.max(h[o.now], on?.get(x) || 0) : on ? on.get(x) || 0 : total(src, x, x).n;
    const line = dayList(dayAdd(d, -6), d), first = k === 'app' ? src.days[0]?.d || d : dayAdd(d, -56);
    const wk = (i) => { const w = windows(7, dayAdd(d, -7 * i)); if (w.from <= first) return null; const s = dayList(w.from, w.to).reduce((z, x) => z + at(x), 0); return { ...w, n: o.each ? s / 7 : s }; };
    const names = ['Последние 7 дней', 'Неделей раньше', '2 недели назад', '3 недели назад'];
    const weeks = names.map((name, i) => { const a = wk(i), b = wk(i + 1); return a && row({ title: name, text: `${dayName(a.from)} – ${dayName(a.to)}`, v: num(a.n), small: b ? diff(Math.round(a.n), Math.round(b.n)) : '' }); });
    return `<div class="g hero"><div class="big mid">${num(h[o.now])}</div><p class="un">${pl(h[o.now], ...o.w)} ${o.say}</p><p>Вчера в это же время: ${num(h[o.was])}.</p>${bars(line, line.map(at), o.title + ', 7 дней')}</div>
${k === 'games' ? group([row({ title: 'Человек с человеком', text: 'остальные партии с ботами', v: num(h.live), small: diff(h.live, h.live0) })]) : ''}
${weeks.some(Boolean) ? h2('По неделям') + group(weeks) + (o.each ? foot('Сколько людей заходит в среднем за день.') : '') : ''}
${all ? h2('За всё время') + group([row({ title: k === 'people' ? 'Людей' : 'Партий', v: num(k === 'people' ? all.people : all.games) })]) : ''}`;
  });
  const extra = k === 'fresh' ? await freshParts(d) : k === 'app' ? await appParts() : '';
  return { title: o.title, tab: 'home', back: ['/admin', 'Сегодня'], body: `<h1>${o.title}</h1>${main}${extra}` };
}
async function freshParts(d) {
  const [doors, places] = await Promise.all([
    part('откуда пришли', () => read.growth(), (g) => {
      const w = windows(7, d);
      const list = Object.keys(DOORS).map(s => ({ s, a: total(g, w.from, w.to, s).n, b: total(g, w.from0, w.to0, s).n, k: staying(g, d, s) }))
        .filter(x => x.a || x.b).sort((x, y) => (x.s === 'none') - (y.s === 'none') || y.a - x.a);
      const stay = list.filter(x => x.s !== 'none' && x.k.people >= 50).sort((x, y) => y.k.next - x.k.next);
      return `${h2('Откуда пришли за 7 дней')}${group(list.map(x => row({ pic: icon(...DOOR_PIC[x.s]), title: DOORS[x.s], text: `неделей раньше ${num(x.b)}`, v: num(x.a), small: diff(x.a, x.b) })), 'Пока никого.')}
${stay.length ? `${h2('Кто возвращается')}<div class="g">${stay.map(x => share(DOORS[x.s], `${x.k.next} из 100`, x.k.next)).join('')}</div>${foot('Из 100 новых людей столько зашли и на следующий день. Чем больше, тем лучше.')}` : ''}`;
    }),
    part('страны', () => read.places(7), (rows) => {
      const by = new Map();
      for (const r of rows) { const c = codeOf(r.tz); if (c && r.n) by.set(c, (by.get(c) || 0) + r.n); }
      const all = [...by].sort((x, y) => y[1] - x[1]);
      return all.length ? `${h2('Из каких стран')}${group(all.slice(0, 8).map(([c, n]) => row({ title: countryName(c), v: num(n) })))}${all.length > 8 ? foot(`И ещё ${count(all.length - 8, 'страна', 'страны', 'стран')}.`) : ''}` : '';
    }),
  ]);
  return doors + places;
}
async function appParts() {
  const [all, who] = await Promise.all([
    part('сколько скачали', () => read.app(), (a) => `${h2('Всего')}${group([row({ title: 'Скачали', text: 'считаю с 12 декабря', v: num(a.all) }), row({ title: 'Открывали за 7 дней', v: num(a.week) })])}
${foot('Считаю телефоны, где приложение открыли хотя бы раз.')}`),
    part('кто скачал', () => read.people('app', '', 0, 100), (rows) => {
      const prem = rows.filter(p => p.prem).sort((a, b) => a.prem < b.prem ? -1 : 1);
      return `${h2(`Скачали и имеют Premium: ${num(prem.length)}`)}${group(prem.slice(0, 5).map(p => person(p, 'premium')), 'Пока никого.')}
${group([row({ pic: icon('phone', 'green'), title: 'Все, кто скачал', href: '/admin/players?f=app' })])}`;
    }),
  ]);
  return all + who;
}

/* ---------- Игроки ---------- */
function person(p, kind = '') {
  const seen = p.last ? 'был ' + ago(p.last) : 'ещё не заходил', where = esc(country(p.tz));
  const o = { pic: face(p.nick, { gold: Boolean(p.prem) }), title: esc(p.nick || 'без ника'), href: personUrl(p.who), text: `${where}<br>${p.off ? '<span class="down">убран из рейтинга</span>' : esc(seen)}` };
  if (p.prem && (kind === 'premium' || kind === 'app')) Object.assign(o, { text: `Premium до ${upTo(p.prem)}<br>${esc(kind === 'app' && p.app_last ? 'был ' + ago(p.app_last) : seen)}`, v: left(p.prem), small: 'осталось' });
  else if (kind === 'app') o.text = `${where}<br>${p.app ? 'скачал ' + upTo(p.app) : esc(seen)}`;
  else if (kind === 'top') Object.assign(o, { v: num(p.points), small: 'очков' });
  else if (kind === 'new') Object.assign(o, { text: `${where}<br>пришёл ${esc(ago(p.first))}`, v: num(p.games), small: pl(p.games, 'партия', 'партии', 'партий') });
  else if (kind === 'week') Object.assign(o, { v: num(p.week), small: pl(p.week, 'партия', 'партии', 'партий') });
  return row(o);
}
const LISTS = {
  top: ['Лучшие по очкам', 'crown', 'yellow', 'Рейтинг за всё время, без ботов.'], week: ['Кто больше всех играл', 'fire', 'orange', 'За последние 7 дней.'],
  new: ['Новые', 'plus', 'blue', 'Кто пришёл последним.'], app: ['Скачали приложение', 'phone', 'green', 'Сначала те, у кого есть Premium.'],
  premium: ['С Premium', 'gem', 'purple', 'Сначала те, у кого он раньше кончится.'], odd: ['Играют подозрительно много', 'eye', 'gray', 'Может быть, за них играет программа.'], off: ['Убраны из рейтинга', 'stop', 'red', 'Кого ты убрал. Вернуть можно на странице игрока.'],
};
const finder = (v = '') => `<form class="find" method="get" action="/admin/players" role="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg><input type="search" name="q" value="${esc(v)}" placeholder="Ник игрока" aria-label="Ник игрока" autocomplete="off"><button type="submit">Найти</button></form>`;
async function playersPage(q) {
  const find = String(q.q || '').trim().slice(0, 40), f = Object.hasOwn(LISTS, q.f) ? q.f : '', p = Math.min(200, Math.max(1, parseInt(q.p, 10) || 1)), size = 50;
  if (!find && !f) {
    const [money, app, heavy, fresh] = await Promise.all([soft(read.money()), soft(read.app()), soft(read.heavy()), part('список игроков', () => read.people('new', '', 0, 50), (r) => group(r.slice(0, 5).map(x => person(x, 'new')), 'Пока никого.'))]);
    const n = { premium: money && num(money.now), app: app && num(app.all), odd: heavy && num(oddOnes(heavy).length) };
    return { title: 'Игроки', tab: 'players', body: `<h1>Игроки</h1>${finder()}
${group([row({ pic: icon('people', 'green'), title: 'На сайте сейчас', v: num(realOnline()), soft: true, href: '/admin/live' }), ...Object.entries(LISTS).map(([id, [name, pic, color]]) => row({ pic: icon(pic, color), title: name, v: n[id] || '', soft: true, href: '/admin/players?f=' + id }))])}
${h2('Пришли только что')}${fresh}` };
  }
  const back = ['/admin/players', 'Игроки'];
  if (f === 'odd' && !find) return { title: LISTS.odd[0], tab: 'players', back, body: `<h1>${LISTS.odd[0]}</h1>${await oddList()}` };
  const rows = await part('список игроков', () => read.people(find ? 'find' : f, find, (p - 1) * size, size), (r) => {
    const link = (x) => esc('/admin/players?' + new URLSearchParams({ ...(find ? { q: find } : { f }), p: x }));
    return `${group(r.map(x => person(x, find ? '' : f)), find ? 'С таким ником никого нет.' : 'Здесь пока пусто.')}
${p > 1 || r.length === size ? `<div class="more">${p > 1 ? `<a class="btn" href="${link(p - 1)}">Назад</a>` : ''}${r.length === size ? `<a class="btn" href="${link(p + 1)}">Дальше</a>` : ''}</div>` : ''}`;
  });
  return { title: find ? 'Поиск' : LISTS[f][0], tab: 'players', back, body: `<h1>${find ? 'Поиск' : LISTS[f][0]}</h1>${find ? finder(find) : `<p class="lead">${LISTS[f][3]}</p>`}${rows}` };
}
const oddOnes = (v) => { const seen = new Set(); return [...(v.many || []), ...(v.wins || [])].filter(x => !x.off && !seen.has(x.who) && seen.add(x.who)); };
const oddList = () => part('подозрительные игроки', () => read.heavy(), (v) => {
  const many = v.many.filter(x => !x.off);
  return `<p class="lead">Может быть, за них играет программа. Сам я никого не убираю: открой игрока и реши.</p>
${h2('Больше 150 партий в день')}${group(many.map(x => row({ pic: face(x.nick), title: esc(x.nick || 'без ника'), text: `так было ${count(x.days, 'день', 'дня', 'дней')} за неделю`, v: num(x.top), small: 'за день', href: personUrl(x.who) })), 'Никого.')}
${foot('Обычный человек играет 6 партий в день.')}
${h2('Почти не проигрывают')}${group(v.wins.map(x => row({ pic: face(x.nick), title: esc(x.nick), text: count(x.wins + x.losses, 'партия', 'партии', 'партий'), v: `${Math.round(100 * x.wins / (x.wins + x.losses))} из 100`, small: 'побед', href: personUrl(x.who) })), 'Никого.')}`;
});

async function playerPage(q) {
  const who = String(q.w || '');
  if (!WHO.test(who)) return playersPage({});
  let title = 'Игрок';
  const money = await soft(read.money(), 4000);
  const body = await part('игрок', () => read.person(who), (x) => {
    const p = x.profile, dv = x.devices;
    if (!p && !dv.length) return '<h1>Игрока нет</h1><p class="lead">Возможно, он удалил свои данные.</p>';
    const uid = p ? x.id : null, me = uid ? 'u:' + uid : who, nick = p?.nick || dv[0]?.last_nick || 'без ника', off = p ? p.flagged : dv[0].flagged;
    const sum = (k) => dv.reduce((s, v) => s + v[k], 0), first = dv.map(v => v.first_seen).sort()[0] || p?.created_at, last = dv[0]?.last_seen;
    const door = [...dv].sort((a, b) => a.first_seen < b.first_seen ? -1 : 1)[0], prem = p?.premium_until && new Date(p.premium_until) > Date.now();
    const app = dv.map(v => v.app_first).filter(Boolean).sort()[0], here = uid && new Set(onlineUserIds()).has(uid);
    const line = dayList(dayAdd(today(), -6), today()), on = new Map(x.days.map(v => [v.day, v.games]));
    const alive = x.premium.filter(c => new Date(c.paid_until) > Date.now() && c.status !== 'refunded');
    const own = alive.some(c => !c.contract_id.includes(':') && ['active', 'past_due', 'renew_off'].includes(c.status)), gifts = alive.filter(c => c.contract_id.includes(':'));
    const mail = uid && money?.subs.find(s => s.user_id === uid && s.email)?.email;
    title = nick;
    return `<div class="who">${face(nick, { gold: prem, big: true })}<h1>${esc(nick)}</h1><p>${esc(country(dv[0]?.tz))}</p>
${here ? '<span class="tag on">сейчас в игре</span>' : last ? `<span class="tag">был ${esc(ago(last))}</span>` : ''}${off ? '<span class="tag bad">убран из рейтинга</span>' : ''}</div>
<div class="g three"><div><b>${num(p ? p.points : Math.max(...dv.map(v => v.points)))}</b>очков</div><div><b>${num(sum('games'))}</b>${pl(sum('games'), 'партия', 'партии', 'партий')}</div><div><b>${p ? num(p.wins) : '—'}</b>${p ? pl(p.wins, 'победа', 'победы', 'побед') : 'побед'}</div></div>
${group([
      row({ title: 'Premium', soft: true, v: prem ? 'до ' + upTo(p.premium_until) : 'нет', small: prem ? 'осталось ' + left(p.premium_until) : '' }),
      row({ title: 'Приложение', soft: true, v: app ? 'скачал ' + upTo(app) : 'не скачивал' }),
      row({ title: 'Первый раз пришёл', soft: true, v: first ? upTo(first) : '—' }),
      row({ title: 'Откуда', soft: true, v: door ? DOORS[door.src] || '—' : '—' }),
      row({ title: 'Аккаунт', soft: true, v: p ? 'есть' : 'нет, гость' }),
      p && row({ title: 'Место в рейтинге', soft: true, v: off ? 'нет' : num(p.place) }),
      mail && row({ title: 'Почта покупателя', text: `<span class="sel">${esc(mail)}</span>` }),
    ])}
${h2('Партии за 7 дней')}<div class="g hero" style="padding-top:0">${bars(line, line.map(v => on.get(v) || 0), 'Партии за 7 дней')}</div>
${h2('Что можно сделать')}${group([
      p && !own && doRow({ do: 'gift', uid, plan: 'month', w: me }, { pic: icon('gift', 'purple'), title: 'Подарить Premium на месяц', kind: 'blue' }, { ask: `Подарить ${nick} Premium на месяц?`, yes: 'Подарить' }),
      p && !own && doRow({ do: 'gift', uid, plan: 'year', w: me }, { pic: icon('gift', 'purple'), title: 'Подарить Premium на год', kind: 'blue' }, { ask: `Подарить ${nick} Premium на год?`, yes: 'Подарить' }),
      ...gifts.map(c => doRow({ do: 'ungift', id: c.contract_id, w: me }, { pic: icon('stop', 'red'), title: 'Забрать Premium', text: `${esc(GIFT_RU[c.contract_id.split(':')[0]] || 'подарок')}, до ${upTo(c.paid_until)}`, kind: 'red' }, { ask: `Забрать этот Premium у ${nick}?`, yes: 'Забрать', bad: true })),
      p && fold({ pic: icon('pen', 'blue'), title: 'Сменить ник', kind: 'blue' }, `<p>Если ник плохой. Игрок увидит в игре, почему его сменили.</p>${write({ do: 'rename', uid, w: me }, { ask: 'Сменить ник этому игроку?', yes: 'Сменить' }, `<p style="margin-top:12px"><input type="text" name="nick" value="${esc(randomNick())}" maxlength="16" aria-label="Новый ник" autocomplete="off"></p><button class="btn go" type="submit">Сменить</button>`)}`),
      toggle({ do: 'flag', who: me, on: off ? 0 : 1, w: me }, { pic: icon('crown', 'yellow'), title: 'Показывать в рейтинге' }, !off, off ? {} : { ask: `Убрать ${nick} из рейтинга?`, yes: 'Убрать', bad: true }),
    ])}
${foot(`${own ? 'Premium этот игрок купил сам, поэтому подарить ещё один нельзя. ' : ''}Если убрать из рейтинга: очки не идут, играет только с ботами. Вернуть можно в любой момент.`)}
${p?.nick_notice ? foot(`Раньше его звали ${esc(p.nick_notice)}.`) : ''}
${x.reports.length ? h2('Жалобы на него') + group(x.reports.map(r => row({ pic: icon('flag', r.done_at ? 'gray' : 'orange'), title: cap(WHY_RU[r.reason] || 'жалоба'), text: `${upTo(r.created_at)}${r.done_at ? ', решено' : ''}`, href: '/admin/ask?id=' + r.id }))) : ''}
${x.reviews.length ? h2('Его отзывы') + group(x.reviews.map(r => row({ title: stars(r.stars), text: esc(r.body || 'без текста'), href: '/admin/letter?id=' + r.id }))) : ''}`;
  });
  return { title, tab: 'players', back: ['/admin/players', 'Игроки'], body };
}

/* ---------- Деньги ---------- */
async function moneyPage() {
  const w = windows(7, today());
  const [main, knock] = await Promise.all([part('деньги', () => read.money(), (m) => {
    const opened = m.days.filter(x => x.d >= w.from && x.d <= w.to).reduce((s, x) => s + x.opened, 0), paid = m.days.filter(x => x.d >= w.from && x.d <= w.to).reduce((s, x) => s + x.paid, 0);
    return `<div class="g hero"><div class="big mid">${sums(m.sums)}</div><p class="un">заработано на Premium за всё время</p><p>За последние 30 дней: ${sums(m.sums30)}. lava.top забирает себе 8%.</p></div>
${m.late.length ? group([fold({ pic: icon('stop', 'red'), title: 'Отмени подписку в lava.top', badge: num(m.late.length), kind: 'red' }, `<p>Эти игроки отказались от продления, а lava.top ещё спишет с них деньги: <b>${m.late.map(esc).join(', ')}</b>.</p><p>Открой lava.top → «Подписки» → найди их → отмени.</p>`, true)]) : ''}
${h2('За 7 дней')}${group([row({ pic: icon('eye', 'blue'), title: 'Открывали оплату', v: num(opened), small: pl(opened, 'раз', 'раза', 'раз') }), row({ pic: icon('check', 'green'), title: 'Купили', v: num(paid), small: pl(paid, 'раз', 'раза', 'раз') })])}
${h2('У кого есть Premium')}${group([
      row({ pic: icon('card', 'green'), title: 'Купили сами', v: num(m.bought) }), row({ pic: icon('gift', 'purple'), title: 'Подарил ты', v: num(m.now - m.bought) }),
      row({ pic: icon('gem', 'indigo'), title: 'Показать всех', text: 'и когда у кого кончится', href: '/admin/players?f=premium' }),
    ])}
${m.gifts.length ? h2('Когда кончатся подарки') + group(m.gifts.map(g => row({ title: cap(upTo(g.until)), text: esc(cap(GIFT_RU[g.why] || g.why)), v: num(g.n), small: pl(g.n, 'игрок', 'игрока', 'игроков') }))) : ''}
${h2('Кто купил')}${group(m.subs.map(s => {
      const live = new Date(s.paid_until) > Date.now() && s.status !== 'refunded', nick = s.nick || 'аккаунт удалён';
      return row({ pic: face(s.nick, { gold: live }), title: esc(nick), text: `${PLAN_RU[s.plan] || esc(s.plan)}, с ${upTo(s.created_at)}<br>${live || s.status === 'refunded' ? STATUS_RU[s.status] || esc(s.status) : 'закончился ' + upTo(s.paid_until)}`, v: live ? left(s.paid_until) : '', small: live ? 'осталось' : '', href: s.user_id ? personUrl('u:' + s.user_id) : '' });
    }), 'Пока никто.')}`;
  }), soft(read.knock(), 2500)]);
  const s = syncState(), ok = premiumConfigured() && s.ok, sick = !premiumConfigured() || s.ok === false && s.at;
  return { title: 'Деньги', tab: 'money', body: `<h1>Деньги</h1>${main}
${h2('Работает ли оплата')}${group([
    row({ pic: mark(ok ? 'ok' : sick ? 'bad down' : 'flat'), title: ok ? 'Работает' : sick ? 'Не работает' : 'Ещё не проверил', text: !premiumConfigured() ? 'На сервере нет ключа lava.top' : s.at ? `lava.top проверил ${ago(s.at)}` : 'Проверю сам в течение 10 минут' }),
    doRow({ do: 'lava' }, { title: 'Проверить сейчас', kind: 'blue' }),
    knock && fold({ id: 'fix', title: 'Premium приходит с опозданием', text: 'до 10 минут. Как исправить', kind: '' }, '<p>lava.top стучится к игре с неправильным ключом. Поэтому Premium после оплаты приходит не сразу.</p><p>1. Railway → проект wallrush → Variables → скопируй LAVA_WEBHOOK_SECRET.</p><p>2. lava.top → Интеграции → API → Webhooks → вставь его как ключ.</p>'),
    fold({ title: 'Как вернуть деньги игроку' }, `<p>Когда игрок попросит, просьба появится в «Письмах». Там по шагам написано, что нажать. На возврат есть ${WITHDRAW_DAYS} дней.</p>`),
    fold({ title: 'А деньги за рекламу?' }, '<p>Их видит только HilltopAds. Открой их кабинет → «Статистика».</p>'),
  ])}` };
}

/* ---------- Письма ---------- */
const THANKS = {
  ru: 'Спасибо! Рады, что тебе нравится WallRush 💙', en: 'Thank you! Glad you enjoy WallRush 💙', es: '¡Gracias! Nos alegra que te guste WallRush 💙',
  fr: 'Merci ! Content que WallRush te plaise 💙', tr: 'Teşekkürler! WallRush’ı sevmene sevindik 💙', fa: 'ممنون! خوشحالیم که WallRush را دوست داری 💙',
};
const SORRY = {
  ru: 'Спасибо за отзыв. Мы его прочитали и разберёмся.', en: 'Thanks for telling us. We read this and will look into it.', es: 'Gracias por avisar. Lo hemos leído y lo revisaremos.',
  fr: 'Merci de nous l’avoir dit. Nous l’avons lu et allons regarder.', tr: 'Yazdığın için teşekkürler. Okuduk ve ilgileneceğiz.', fa: 'ممنون که گفتی. خواندیم و بررسی می‌کنیم.',
};
const SHOWS = { bad: 'Плохие', good: 'Хорошие', all: 'Все', hidden: 'Скрытые' };
const askRow = (r) => {
  const back = r.kind === 'withdraw', who = r.nick || r.from_nick || 'игрок';
  return row({ pic: icon(back ? 'back' : 'flag', r.done_at ? 'gray' : back ? 'red' : 'orange'), title: back ? 'Просит вернуть деньги' : r.review_id ? 'Жалоба на отзыв' : 'Жалоба на ник',
    text: `${esc(back ? who : r.review_id ? r.review || 'отзыв без текста' : r.target || '—')}<br>${r.done_at ? 'решено ' + upTo(r.done_at) : back ? 'успей до ' + dayName(dayOf(new Date(r.created_at).getTime() + WITHDRAW_DAYS * DAY)) : ago(r.created_at)}`, href: '/admin/ask?id=' + r.id });
};
async function lettersPage(q) {
  const p = Math.min(100, Math.max(1, parseInt(q.p, 10) || 1)), size = 30;
  if (q.show === 'closed') {
    return { title: 'Решённые', tab: 'letters', back: ['/admin/letters', 'Письма'], body: `<h1>Решённые</h1><p class="lead">Просьбы и жалобы за 60 дней.</p>${await part('просьбы', () => read.asks(), (rows) => group(rows.filter(r => r.done_at).map(askRow), 'Пока пусто.'))}` };
  }
  const show = Object.hasOwn(SHOWS, q.show) ? q.show : 'bad', hid = show === 'hidden';
  const [asks, list, rate] = await Promise.all([
    hid || p > 1 ? '' : part('просьбы', () => read.asks(), (rows) => { const open = rows.filter(r => !r.done_at); return open.length ? `${h2('Надо решить')}${group(open.map(askRow))}` : ''; }),
    part('отзывы', () => read.reviews(show, (p - 1) * size, size), (rows) => `<div class="ml">${group(rows.map(r => {
      const o = { pic: face(r.nick), href: `/admin/letter?id=${r.id}&show=${show}`, title: '', text: '' };
      return row(o).replace('<b></b>', `<span class="top"><b>${esc(r.nick || 'без ника')}</b><small>${esc(ago(r.created_at))}</small></span>${stars(r.stars)}<small class="tx">${esc(r.body || 'без текста')}</small>${r.reply ? '<small class="up">ответ есть</small>' : ''}`);
    }), show === 'bad' ? 'Плохих отзывов без ответа нет.' : 'Здесь пусто.')}</div>${p > 1 || rows.length === size ? `<div class="more">${p > 1 ? `<a class="btn" href="/admin/letters?show=${show}&amp;p=${p - 1}">Назад</a>` : ''}${rows.length === size ? `<a class="btn" href="/admin/letters?show=${show}&amp;p=${p + 1}">Дальше</a>` : ''}</div>` : ''}`),
    hid ? '' : part('оценка', () => read.stars(), (rows) => { const n = rows.reduce((s, r) => s + Number(r.n), 0); return n ? `Оценка игры ${(rows.reduce((s, r) => s + r.stars * Number(r.n), 0) / n).toFixed(1).replace('.', ',')} из 5, ${count(n, 'отзыв', 'отзыва', 'отзывов')}.` : 'Отзывов пока нет.'; }),
  ]);
  if (hid) return { title: 'Скрытые отзывы', tab: 'letters', back: ['/admin/letters', 'Письма'], body: `<h1>Скрытые отзывы</h1><p class="lead">Их видишь только ты.</p>${list}` };
  return { title: 'Письма', tab: 'letters', body: `<h1>Письма</h1>${rate.startsWith('<') ? rate : `<p class="lead">${rate}</p>`}${asks}
${h2('Отзывы игроков')}${seg(['bad', 'good', 'all'].map(id => [id, SHOWS[id], '/admin/letters?show=' + id]), show, 'Какие отзывы')}${list}
${show === 'all' ? '' : foot('Здесь отзывы за 30 дней, на которые ещё нет ответа.')}
<div style="height:14px"></div>${group([row({ title: 'Скрытые отзывы', href: '/admin/letters?show=hidden' }), row({ title: 'Решённые просьбы и жалобы', href: '/admin/letters?show=closed' })])}` };
}

async function letterPage(q) {
  const id = Math.min(1e15, Math.max(0, parseInt(q.id, 10) || 0)), show = Object.hasOwn(SHOWS, q.show) ? q.show : 'bad', back = ['/admin/letters?show=' + show, 'Письма'];
  const body = await part('отзыв', () => read.review(id), (r) => {
    if (!r) return '<h1>Отзыва нет</h1><p class="lead">Игрок его удалил.</p>';
    const who = r.user_id ? 'u:' + r.user_id : 'd:' + r.device_id, tl = String(r.lang || 'en').slice(0, 2), set = r.stars > 3 ? THANKS : SORRY;
    return `<div class="who"><a href="${esc(personUrl(who))}">${face(r.nick, { big: true })}<h1>${esc(r.nick || 'без ника')}</h1><p>${stars(r.stars)}</p></a></div>
<div class="chat"><div class="say">${esc(r.body || 'Без текста, только оценка.')}</div><small>${esc(ago(r.created_at))}</small>${r.reply ? `<div class="say me">${esc(r.reply)}</div><small class="me">твой ответ</small>` : ''}</div>
${r.body ? group([row({ pic: icon('globe', 'blue'), title: 'Перевести на русский', kind: 'blue', out: true, href: `https://translate.google.com/?sl=auto&tl=ru&op=translate&text=${encodeURIComponent(r.body)}` })]) + h2(r.reply ? 'Изменить ответ' : 'Ответить')
    + write({ do: 'reply', id: r.id, show }, {}, `<textarea name="text" maxlength="500" aria-label="Ответ">${esc(r.reply || set[tl] || set.en)}</textarea><button class="btn go" type="submit">Отправить</button>`)
    + foot(r.reply ? 'Чтобы убрать ответ, сотри текст и отправь.' : 'Это готовый ответ на языке игрока, его можно изменить. Ответ увидят все на странице отзывов.') : ''}
<div style="height:22px"></div>${group([
      toggle({ do: 'hide', id: r.id, on: r.hidden ? 0 : 1, show }, { pic: icon('eye', 'green'), title: 'Показывать на сайте' }, !r.hidden, r.hidden ? {} : { ask: 'Скрыть этот отзыв с сайта?', yes: 'Скрыть', bad: true }),
      row({ pic: icon('people', 'blue'), title: 'Открыть игрока', href: personUrl(who) }),
    ])}${foot('Скрывай мат и спам. Критику лучше оставить и ответить.')}`;
  });
  return { title: 'Отзыв', tab: 'letters', back, body };
}

async function askPage(q) {
  const id = parseInt(q.id, 10) || 0;
  const body = await part('просьба', () => read.asks(), (rows) => {
    const r = rows.find(x => x.id === id) || (q.any && rows[0]);
    if (!r) return '<h1>Уже решено</h1><p class="lead">Этой просьбы здесь больше нет.</p>';
    const over = r.done_at ? `<div class="done">${mark('ok')}Решено ${upTo(r.done_at)}</div>` : '';
    const mail = r.email ? `<span class="sel">${esc(r.email)}</span>` : '';
    if (r.kind === 'withdraw') {
      const nick = esc(r.nick || r.from_nick || 'игрок удалил аккаунт');
      return `<h1>Вернуть деньги</h1>${over}${group([
        row({ title: 'Кто', v: nick, soft: true, href: r.user_id ? personUrl('u:' + r.user_id) : '' }), row({ title: 'Попросил', v: upTo(r.created_at), soft: true }),
        !r.done_at && row({ title: 'Успей до', v: dayName(dayOf(new Date(r.created_at).getTime() + WITHDRAW_DAYS * DAY)) }),
      ])}
${h2('Что сделать')}<div class="g"><div class="step"><i>1</i><div><b>Верни деньги в lava.top</b><p>Открой «Продажи», найди оплату и нажми «Вернуть». Номер: <span class="sel">${esc(r.target || 'не указан')}</span></p></div></div>
<div class="step"><i>2</i><div><b>Напиши игроку</b><p>Что деньги отправлены. ${mail ? 'Почта: ' + mail : 'Почты у него нет.'}</p></div></div>
<div class="step"><i>3</i><div><b>Нажми кнопку ниже</b><p>Premium у него выключится, просьба закроется.</p></div></div></div>
${r.done_at ? '' : `<div style="height:10px"></div>${btn({ do: 'refunded', id: r.id }, 'Деньги вернул', { kind: 'go', ask: 'Ты уже вернул деньги в lava.top?', yes: 'Да, вернул' })}${btn({ do: 'ask_done', id: r.id }, 'Закрыть без возврата', { kind: 'bad', ask: 'Закрыть просьбу и не возвращать деньги?', yes: 'Закрыть', bad: true })}`}`;
    }
    const spare = randomNick(), rev = r.review_id ? (r.review_uid ? 'u:' + r.review_uid : r.review_dev ? 'd:' + r.review_dev : '') : r.target_who, gone = r.review_id ? r.stars == null : !r.target_who;
    return `<h1>${r.review_id ? 'Жалоба на отзыв' : 'Жалоба на ник'}</h1>${over}
<div class="chat"><div class="say">${r.review_id ? (gone ? 'Отзыв уже удалён.' : `${stars(r.stars)}<br>${esc(r.review || 'без текста')}`) : `<b>${esc(r.target || '—')}</b>`}</div></div>
${group([row({ title: 'Почему жалуются', v: WHY_RU[r.reason] || 'не указано', soft: true }), r.note && row({ title: 'Что пишут', text: esc(r.note) }), row({ title: 'Когда', v: ago(r.created_at), soft: true }), mail && row({ title: 'Почта для ответа', text: mail }), rev && row({ title: 'Открыть игрока', kind: 'blue', href: personUrl(rev) })])}
${r.done_at ? '' : `${h2('Реши')}${r.review_id && !gone ? btn({ do: 'hide', id: r.review_id, on: 1, ask: r.id, back: 'letters' }, 'Скрыть отзыв', { kind: 'bad' }) : ''}${!r.review_id && !gone ? btn({ do: 'rename', uid: r.target_who.slice(2), nick: spare, ask: r.id, back: 'letters' }, 'Сменить ему ник', { kind: 'bad', ask: `Сменить ник ${r.target} на ${spare}?`, yes: 'Сменить' }) : ''}
${btn({ do: 'ask_done', id: r.id }, gone ? 'Закрыть' : 'Всё нормально, закрыть', { kind: 'go' })}${gone && !r.review_id ? foot('Игрока с таким ником уже нет.') : ''}`}`;
  });
  return { title: 'Просьба', tab: 'letters', back: ['/admin/letters', 'Письма'], body };
}

/* ---------- Сейчас, работает ли игра ---------- */
async function livePage() {
  const play = liveGames().filter(g => g.status === 'playing'), people = (g) => g.players.filter(p => !p.bot);
  const men = play.filter(g => people(g).length > 1), solo = play.filter(g => people(g).length === 1);
  const line = (g) => row({ title: people(g).map(p => p.who ? `<a href="${esc(personUrl(p.who))}">${esc(p.nick)}</a>` : esc(p.nick)).join(' и '), text: `${MODE_RU[g.mode] || esc(g.mode)}${people(g).length > 1 ? '' : ', с ботом'}`, v: g.since ? span(Date.now() - g.since) : '', soft: true });
  const block = (title, rows, none) => `${h2(title)}${group(rows.slice(0, 30).map(line), none)}${rows.length > 30 ? foot(`И ещё ${num(rows.length - 30)}.`) : ''}`;
  return { title: 'Сейчас', tab: 'home', back: ['/admin', 'Сегодня'], body: `<h1>Сейчас</h1><div class="g three"><div><b>${num(realOnline())}</b>на сайте</div><div><b>${num(men.length)}</b>${pl(men.length, 'партия', 'партии', 'партий')} между людьми</div><div><b>${num(solo.length)}</b>${pl(solo.length, 'партия', 'партии', 'партий')} с ботом</div></div>
${block('Играют друг с другом', men, 'Сейчас никто.')}${block('Играют с ботом', solo, 'Сейчас никто.')}` };
}

async function healthPage() {
  const h = await soft(read.health()), bad = new Map(wrong(h).map(x => [x.what, x.text])), s = syncState(), b = botStatus();
  const one = (what, title, good) => row({ pic: mark(bad.has(what) ? 'bad down' : what === 'pay' && !s.at ? 'flat' : 'ok'), title, text: esc(bad.get(what) || good) });
  return { title: 'Работает ли игра', tab: 'home', back: ['/admin', 'Сегодня'], body: `<h1>Работает ли игра</h1>${group([
    one('site', 'Сайт', `Открывается. Без остановки ${span(process.uptime() * 1e3)}`), one('bots', 'Боты', `Играют, за столами ${num(b.awake || 0)}`),
    h ? one('base', 'База', 'Партии и очки записываются') : row({ pic: mark('bad down'), title: 'База', text: 'Не ответила. Обнови страницу через минуту' }),
    one('pay', 'Оплата', !premiumConfigured() ? 'Не подключена' : s.at ? `lava.top отвечает, проверил ${ago(s.at)}` : 'Проверю в течение 10 минут'),
  ])}${bad.size ? foot('Если тут красное, сделай скрин и пришли в чат, где делаем игру.') : ''}
${h ? h2('Когда не работала') + group(h.gaps.map(g => row({ pic: mark('down'), title: cap(upTo(g.from)), text: `с ${clock(g.from)} до ${dayOf(g.from) === dayOf(g.to) ? '' : upTo(g.to) + ' '}${clock(g.to)}`, v: span(new Date(g.to) - new Date(g.from)), soft: true })), 'За 7 дней ни разу.') : ''}` };
}

/* ---------- the buttons ----------
   Every button is a POST here and comes back to the page it was on with a
   short word about how it went. The word is a name from this list, never text
   out of the address. */
const SAID = {
  off: 'Игрок убран из рейтинга', on: 'Игрок снова в рейтинге', nick: 'Ник изменён', gift: 'Premium подарен', ungift: 'Premium забран',
  reply: 'Ответ отправлен', noreply: 'Ответ убран', hide: 'Отзыв скрыт с сайта', show: 'Отзыв снова на сайте', done: 'Закрыто', refunded: 'Premium выключен, просьба закрыта', lava: 'Оплата работает',
};
const SORRY_SAID = {
  fail: 'Не получилось. Попробуй ещё раз', format: 'Нужно 3–16 букв, цифр или _', rude: 'Этот ник слишком грубый',
  taken: 'Этот ник занят', none: 'Такого игрока уже нет', gone: 'Эта просьба уже закрыта', own: 'У игрока своя подписка, подарить нельзя', lava: 'lava.top не ответила. Проверю сам позже',
};
const GIFT_PUSH = {
  ru: { title: '🎁 Подарок от WallRush!', body: 'Premium уже на твоём аккаунте', url: '/' }, en: { title: '🎁 A gift from WallRush!', body: 'Premium is now on your account', url: '/' },
  es: { title: '🎁 ¡Un regalo de WallRush!', body: 'Premium ya está en tu cuenta', url: '/' }, fr: { title: '🎁 Un cadeau de WallRush !', body: 'Premium est sur ton compte', url: '/' },
  tr: { title: '🎁 WallRush’tan bir hediye!', body: 'Premium artık hesabında', url: '/' }, fa: { title: '🎁 هدیه‌ای از WallRush!', body: 'Premium روی حسابت فعال شد', url: '/' },
};
const must = ({ data, error }) => { if (error) throw Object.assign(new Error(error.message), { code: error.code }); return data; };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const closeAsk = async (id) => { if (id) must(await supa.from('player_requests').update({ done_at: new Date().toISOString() }).eq('id', id).is('done_at', null)); };

const ACTIONS = {
  /* Taking somebody off the leaderboards, or putting them back. A flag hides
     the account from every table and stops it gaining points; nothing is
     deleted and the same button undoes it. The decision is the owner's. */
  async flag(b) {
    const who = String(b.who || ''), on = b.on === '1';
    if (/^u:/.test(who) && UUID.test(who.slice(2))) must(await supa.from('profiles').update({ flagged: on }).eq('id', who.slice(2)));
    else if (/^d:[A-Za-z0-9-]{8,64}$/.test(who)) must(await supa.from('visitors').update({ flagged: on }).eq('device_id', who.slice(2)));
    else return '!none';
    if (on) must(await supa.rpc('day_points_drop', { w: who }));
    forgetPoints(who[0] === 'u' ? { userId: who.slice(2) } : { deviceId: who.slice(2) });
    return on ? 'off' : 'on';
  },
  async rename(b) {
    const nick = String(b.nick || '').trim(), bad = checkNick(nick);
    if (bad) return bad === 'format' ? '!format' : bad === 'rude' ? '!rude' : '!taken';
    if (!UUID.test(b.uid)) return '!none';
    // our bots' names are not ours to hand out: two of one name in the rating
    const { data: bot } = await supa.from('bot_players').select('nick').ilike('nick', likeEscape(nick)).limit(1);
    if (bot?.length) return '!taken';
    const { data: old, error } = await supa.rpc('admin_rename', { uid: b.uid, new_nick: nick });
    if (error?.code === '23505') return '!taken';
    if (error) throw new Error(error.message);
    if (!old) return '!none';
    await closeAsk(Number(b.ask) || 0);
    return 'nick';
  },
  /* A month or a year of Premium from the owner: a contract like the testers'
     and the tournament's, after whatever the player already has. Not for
     somebody with a subscription of their own: the game shows the contract
     that ends last, and the button that stops the charges would be gone. */
  async gift(b) {
    if (!UUID.test(b.uid) || !PLAN_RU[b.plan]) return '!none';
    const p = must(await supa.from('profiles').select('premium_until').eq('id', b.uid).maybeSingle());
    if (!p) return '!none';
    const own = must(await supa.from('premium_contracts').select('contract_id').eq('user_id', b.uid).in('status', ['active', 'past_due', 'renew_off']).gt('paid_until', new Date().toISOString()));
    if (own.some(c => !c.contract_id.includes(':'))) return '!own';
    const from = Math.max(Date.now(), p.premium_until ? new Date(p.premium_until).getTime() : 0);
    must(await supa.from('premium_contracts').insert({ contract_id: `gift:${b.uid}:${Date.now()}`, user_id: b.uid, email: '', plan: b.plan, status: 'manual', paid_until: addPeriod(from, b.plan).toISOString() }));
    await refreshUser(b.uid);
    sendUserPush(b.uid, (l) => GIFT_PUSH[l] || GIFT_PUSH.en).catch(() => {});
    return 'gift';
  },
  async ungift(b) {
    const id = String(b.id || '');
    if (!id.includes(':')) return '!none';   // what was bought is not taken away here
    const c = must(await supa.from('premium_contracts').update({ paid_until: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('contract_id', id).select('user_id'));
    if (!c?.length) return '!none';
    await refreshUser(c[0].user_id);
    return 'ungift';
  },
  async reply(b) {
    const text = String(b.text || '').trim().slice(0, 500);
    must(await supa.from('reviews').update({ reply: text || null, reply_at: text ? new Date().toISOString() : null }).eq('id', Number(b.id) || 0));
    return text ? 'reply' : 'noreply';
  },
  async hide(b) {
    must(await supa.from('reviews').update({ hidden: b.on === '1' }).eq('id', Number(b.id) || 0));
    await closeAsk(Number(b.ask) || 0);
    return b.on === '1' ? 'hide' : 'show';
  },
  async ask_done(b) { await closeAsk(Number(b.id) || 0); return 'done'; },
  /* The money went back in lava.top, so the Premium it bought ends. lava.top
     is meant to report a refund itself, but a call that does not get through
     would leave the Premium running. Gifts and other payments stay. */
  async refunded(b) {
    const r = must(await supa.from('player_requests').select('id, user_id, target').eq('id', Number(b.id) || 0).eq('kind', 'withdraw').is('done_at', null).maybeSingle());
    if (!r) return '!gone';
    if (r.user_id) {
      const paid = must(await supa.from('premium_contracts').select('contract_id').eq('user_id', r.user_id).neq('status', 'refunded').not('paid_until', 'is', null).order('paid_until', { ascending: false }))
        .filter(c => !c.contract_id.includes(':'));
      // a renewal has an invoice number of its own: then it is the subscription that ends last
      const c = paid.find(x => x.contract_id === r.target) || paid[0];
      if (c) must(await supa.from('premium_contracts').update({ status: 'refunded', updated_at: new Date().toISOString() }).eq('contract_id', c.contract_id));
      await refreshUser(r.user_id);
    }
    await closeAsk(r.id);
    return 'refunded';
  },
  async lava() {
    const s = await Promise.race([syncFromLava(), new Promise(r => setTimeout(() => r(syncState()), 8000))]);
    return s.ok ? 'lava' : '!lava';
  },
};
// the page a button was on, put together again from its own fields
const backTo = (b) => b.do === 'lava' ? '/admin/money' : b.back === 'letters' || b.do === 'ask_done' || b.do === 'refunded' ? '/admin/letters'
  : b.do === 'reply' ? `/admin/letters?show=${Object.hasOwn(SHOWS, b.show) ? b.show : 'bad'}` : b.do === 'hide' ? `/admin/letter?id=${Number(b.id) || 0}&show=${Object.hasOwn(SHOWS, b.show) ? b.show : 'bad'}`
  : WHO.test(b.w) ? personUrl(b.w) : '/admin';

export const PAGES = { '/admin': homePage, '/admin/number': numberPage, '/admin/players': playersPage, '/admin/player': playerPage, '/admin/money': moneyPage,
  '/admin/letters': lettersPage, '/admin/letter': letterPage, '/admin/ask': askPage, '/admin/live': livePage, '/admin/health': healthPage };
// bookmarks of the two admins before this one
const OLD = { people: '/players', audience: '/number?k=fresh', sources: '/number?k=fresh', days: '', reviews: '/letters', watch: '/players?f=odd', premium: '/money', testers: '/number?k=app', app: '/number?k=app', asks: '/letters' };
const MOVED = { growth: OLD.sources, app: OLD.app, asks: OLD.asks, reviews: OLD.reviews, inbox: OLD.asks, fair: OLD.watch, day: '/number?k=people' };
const FONTS = new Map(['cyrillic', 'latin'].map(n => [`inter-${n}.woff2`, readFileSync(new URL(`./fonts/inter-${n}.woff2`, import.meta.url))]));

export async function draw(path, q = {}, note = '') {
  const [p, h] = await Promise.all([PAGES[path](q), soft(read.home())]);
  return page({ ...p, said: note, asks: h ? h.refunds + h.reports : 0 });
}

export function mountAdmin(app, key) {
  // never kept by the browser: the owner was reading hours-old numbers
  app.use('/admin', (req, res, next) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    next();
  }, adminDoor(key));

  app.post('/admin/do', express.urlencoded({ extended: false, limit: '64kb', parameterLimit: 20 }), async (req, res) => {
    const b = req.body || {}, act = Object.hasOwn(ACTIONS, b.do) ? ACTIONS[b.do] : null;
    let said = '!fail';
    try { if (act && dbEnabled) said = await act(b); }
    catch (e) { console.error(`[admin] ${b.do} failed: ${e.message}`); }
    forget('home', 'person|', 'people|', 'money', 'asks', 'heavy', 'reviews|', 'stars');
    const to = backTo(b);
    res.redirect(303, `${to}${to.includes('?') ? '&' : '?'}${said[0] === '!' ? 'no=' + said.slice(1) : 'ok=' + said}`);
  });

  app.get('/admin/font/:name', (req, res, next) => {
    const f = FONTS.get(req.params.name);
    if (!f) return next();
    res.set({ 'Content-Type': 'font/woff2', 'Cache-Control': 'private, max-age=31536000, immutable' }).send(f);
  });
  for (const path of Object.keys(PAGES)) {
    app.get(path, async (req, res) => {
      if (!dbEnabled) return res.send('DB is off');
      if (path === '/admin' && Object.hasOwn(OLD, req.query.view)) return res.redirect(302, '/admin' + OLD[req.query.view]);
      const q = Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, typeof v === 'string' ? v : '']));
      const ok = Object.hasOwn(SAID, q.ok) && SAID[q.ok], no = Object.hasOwn(SORRY_SAID, q.no) && SORRY_SAID[q.no];
      try { res.send(await draw(path, q, ok ? `<div class="done" role="status">${mark('ok')}${ok}</div>` : no ? `<div class="done no" role="alert">${mark('bad down')}${no}</div>` : '')); }
      catch (e) {
        console.error(`[admin] ${path}: ${e.stack}`);
        res.status(500).send(page({ title: 'Ошибка', tab: '', back: ['/admin', 'Сегодня'], body: '<h1>Страница сломалась</h1><p class="lead">Сделай скрин и пришли в чат, где делаем игру. Остальные страницы работают.</p>' }));
      }
    });
  }
  for (const [name, to] of Object.entries(MOVED)) app.get('/admin/' + name, (req, res) => res.redirect(302, '/admin' + to));
  app.get('/admin/v', (req, res) => res.redirect(302, personUrl('d:' + String(req.query.d || ''))));
  app.use('/admin', (req, res) => res.redirect(302, '/admin'));
  if (key && dbEnabled) setTimeout(() => { if (!isDraining()) selfCheck(); }, 90_000).unref?.();
}

/* After every start the admin opens each of its pages for itself and says in
   the log whether they are whole. Names of pages only: what is on them is
   about people. */
export async function selfCheck() {
  const t0 = Date.now(), bad = [], [some, said] = await Promise.all([soft(read.people('new', '', 0)), soft(read.reviews('all', 0, 30))]);
  const views = [...Object.keys(PAGES).map(p => [p, { w: some?.[0]?.who || '', id: said?.[0]?.id, any: true }]), ...Object.keys(NUMBERS).map(k => ['/admin/number', { k }]), ...Object.keys(LISTS).map(f => ['/admin/players', { f }]), ['/admin/letters', { show: 'closed' }]];
  for (const [path, q] of views) {
    try {
      const html = await draw(path, q), text = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ');
      const odd = /undefined|NaN|\[object Object\]|Invalid Date/.exec(text.replace(/<div class="say[\s\S]*?<\/div>/g, ' '));
      if (odd) bad.push(`${path}: ${odd[0]}`);
      const gone = [...text.matchAll(/Не получилось загрузить: ([^.<]+)/g)].map(x => x[1]);
      if (gone.length) bad.push(`${path}: no data for ${gone.join(', ')}`);
    } catch (e) { bad.push(`${path}: ${e.message}`); }
  }
  console.log(bad.length ? `[admin] self-check found: ${bad.join(' | ')}` : `[admin] self-check ok: ${views.length} pages, ${Date.now() - t0} ms`);
  return bad;
}
