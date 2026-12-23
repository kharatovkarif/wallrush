/* ---------- the owner's admin ----------
   /admin, for one person with a phone: what is going on, why, and what to do
   about it, in plain Russian. The numbers are in admin-data.js, the looks in
   admin-ui.js, here are the pages and the buttons. Written anew on 24 Dec 2026:
   the owner found the old one had digits and no answers. */
import express from 'express';
import { supa, dbEnabled, forgetPoints, likeEscape } from './db.js';
import { adminDoor, esc } from './guard.js';
import { realOnline, onlineUserIds, roomStats, endingStats, liveGames, isDraining } from './rooms.js';
import { botStatus } from './bots.js';
import { queueStatus } from './queue.js';
import { syncFromLava, syncState, refreshUser, addPeriod, premiumConfigured } from './premium.js';
import { sendUserPush } from './push.js';
import { WITHDRAW_DAYS } from './privacy.js';
import { taskForDay } from '../public/js/daily.js';
import { RANKS, rankIndex } from '../public/js/ranks.js';
import { checkNick, randomNick } from '../public/js/nick.js';
import {
  DAY, DOORS, DOOR_WHAT, ago, botTrouble, clock, codeOf, count, country, countryName, dayAdd, dayFull, dayList, dayName, dayOf,
  dayWeek, forget, launches, num, pl, read, signals, span, stamp, startOf, staying, today, todos, total, windows,
} from './admin-data.js';
import { btn, chart, delta, fail, list, page, row, seg, share, spark, tile } from './admin-ui.js';

const TASK_RU = {
  play4: 'сыграть 4 партии', win2: 'выиграть 2 партии', walls12: 'поставить 12 стен', win_human: 'выиграть 2 партии у живых',
  win_thrifty: 'выиграть, потратив не больше 3 стен', win3: 'выиграть 3 партии', win_strong: 'обыграть того, кто сильнее',
  quad_play: 'сыграть 2 партии на четверых',
};
const RANK_RU = ['Новичок', 'Ученик', 'Стратег', 'Мастер стен', 'Про', 'Легенда', 'GOAT'];
const WHY_RU = { abuse: 'оскорбление, ненависть', personal: 'чужие личные данные', spam: 'реклама, спам', illegal: 'нарушает закон', other: 'другое' };
const PLAN_RU = { month: 'месяц', half: '6 месяцев', year: 'год' };
const GIFT_RU = { tester: 'за тест приложения', tourney: 'приз турнира', manual: 'выдан вручную', gift: 'подарок' };
const STATUS_RU = {
  active: 'продлевается сама', cancelled: 'автопродление выключено', past_due: 'продление не прошло', refunded: 'деньги возвращены',
  renew_off: 'игрок выключил автопродление', manual: 'подарок', failed: 'оплата не прошла',
};
const END_RU = {
  goal: 'дошёл до цели', resign: 'сдался', opponent_left: 'соперник вышел или пропала связь', timeout: 'кончилось время',
  move_timeout: 'не сделал ход за 30 секунд', quad_goal: 'на четверых: дошёл до цели', quad_last_standing: 'на четверых: остался один',
};
const MODE_RU = { duel: 'дуэль', race: 'гонка', quad: 'на четверых' };
const evName = (t) => /payment\.success/.test(t) ? (/recurring/.test(t) ? '🔁 продление' : '✅ оплата')
  : /payment\.failed/.test(t) ? '❌ оплата не прошла' : /refund/i.test(t) ? '↩️ возврат денег'
  : /chargeback/i.test(t) ? '🏦 возврат через банк' : /cancel/i.test(t) ? '⏹ автопродление выключено' : esc(t);
const cash = (a, c) => a == null ? '' : c === 'RUB' ? `${num(a)} ₽` : c === 'EUR' ? `€${Number(a).toFixed(2)}` : `$${Number(a).toFixed(2)}`;
const sums = (o) => Object.entries(o || {}).map(([c, a]) => cash(a, c)).join(' + ') || '$0';
const left = (t) => count(Math.max(0, Math.ceil((new Date(t) - Date.now()) / DAY)), 'день', 'дня', 'дней');
const upTo = (t) => dayName(dayOf(t));
const personUrl = (who) => '/admin/player?w=' + encodeURIComponent(who);
const card = (html) => `<div class="card">${html}</div>`;
const more = (label, html) => `<details class="card"><summary>${label}</summary>${html}</details>`;
const head = (title, sub = '') => `<h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}`;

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

/* ---------- Главная ---------- */
async function homePage() {
  const d = today(), t = clock(Date.now());
  const [h, days, growth, app, money, health, heavy, all, knock] = await Promise.all(
    [read.home(), read.days(), read.growth(), read.app(), read.money(), read.health(), read.heavy(), read.totals(), read.knock()].map((p, i) => soft(p, i < 8 ? 9000 : 2500)));
  const news = signals({ growth, days, app, money, gaps: health?.gaps, day: d });
  const jobs = todos({ home: h || {}, heavy: heavy || {}, money: money || {}, bots: botTrouble(botStatus(), process.uptime()),
    sync: premiumConfigured() ? syncState() : null, knock, refundDays: WITHDRAW_DAYS });
  const task = taskForDay(d);
  const sigs = { down: '▼', up: '▲', ok: '✓', warn: '!', flat: '=' };
  let top = fail('цифры за сегодня');
  if (h) {
    const line = days && growth && dayList(dayAdd(d, -14), d);
    const was = new Map((days || []).map(x => [x.d, x]));
    const val = (x, k) => x === d ? (k === 'fresh' ? h.fresh : Math.max(h[k], was.get(x)?.[k] || 0)) : k === 'fresh' ? total(growth, x, x).n : was.get(x)?.[k] || 0;
    top = `<div class="card hero"><div class="k">Игроков сегодня</div><div class="v">${num(h.people)}</div>
<div class="s">${delta(h.people, h.people0)} вчера к ${t} было ${num(h.people0)}</div>
${line ? `<div style="margin-top:14px">${chart({ days: line, now: 14, name: 'Последние 15 дней', sets: [
    { label: 'Игроки', unit: 'игроков', values: line.map(x => val(x, 'people')) },
    { label: 'Новые', unit: 'новых', values: line.map(x => val(x, 'fresh')) },
    { label: 'Партии', unit: 'партий', values: line.map(x => val(x, 'games')) }] })}</div>` : ''}</div>
<div class="tiles">
${tile('Новых', num(h.fresh), `${delta(h.fresh, h.fresh0)} вчера ${num(h.fresh0)}`, '/admin/growth')}
${tile('Партий', num(h.games), `${delta(h.games, h.games0)} вчера ${num(h.games0)}`, '/admin/day?d=' + d)}
${tile('Партий с живыми', num(h.live), `${delta(h.live, h.live0)} вчера ${num(h.live0)}`, '/admin/live')}
${tile('Новых в приложении', num(h.app), `${delta(h.app, h.app0)} вчера ${num(h.app0)}`, '/admin/app')}
</div>`;
  }
  const b = botStatus();
  return { title: 'Главная', tab: 'home', body: `${head(dayFull(d)[0].toUpperCase() + dayFull(d).slice(1), `${t} по Москве. День ещё идёт, поэтому сравниваю со вчера к этому же времени.`)}
${top}
<h2>Что происходит</h2>
${news.map(s => `<a class="sig ${s.tone}" href="${s.href}"><span class="mk" aria-hidden="true">${sigs[s.tone]}</span><span><b>${esc(s.title)}</b>${esc(s.text)}</span></a>`).join('') || card('Заметных перемен за неделю нет.')}
<h2>Что сделать</h2>
${list(jobs.map(j => row({ ...j, tone: j.tone === 'flat' ? '' : j.tone, title: esc(j.title), text: esc(j.text), n: esc(typeof j.n === 'number' ? num(j.n) : j.n) })), 'Всё разобрано, ничего не ждёт.')}
<h2>Сегодня ещё</h2>
${list([
    h && row({ icon: '👤', title: 'Новых аккаунтов', text: `вчера к ${t} было ${num(h.regs0)}`, n: num(h.regs), href: '/admin/players?f=acc' }),
    h && row({ icon: '🎯', title: 'Задача дня: ' + (TASK_RU[task.id] || esc(task.id)), text: `взялись ${num(h.took)}, выполнили ${num(h.did)}`, n: h.took ? Math.round(100 * h.did / h.took) + '%' : '—' }),
    row({ icon: '🟢', title: 'Сервер работает', text: `${span(process.uptime() * 1e3)} без перезапуска, ботов за столами ${num(b.awake || 0)}`, href: '/admin/health' }),
  ].filter(Boolean))}
${all ? `<h2>За всё время</h2><div class="tiles">${tile('Игроков', num(all.people))}${tile('Партий', num(all.games))}${tile('Партий с живыми', num(all.humans))}${tile('Аккаунтов', num(all.regs))}</div>` : ''}` };
}

/* ---------- Рост ---------- */
async function growthPage(q) {
  const n = q.d === '28' ? 28 : 7, d = today(), w = windows(n, d), before = n === 7 ? 'неделей раньше' : 'за 28 дней до этого';
  const main = await part('новые игроки', () => Promise.all([read.growth(), read.days()]), ([g, days]) => {
    const now = total(g, w.from, w.to), was = total(g, w.from0, w.to0);
    const line = dayList(dayAdd(d, n === 7 ? -14 : -28), d), seen = new Map(days.map(x => [x.d, x]));
    const doors = Object.keys(DOORS).map(s => ({ s, a: total(g, w.from, w.to, s), b: total(g, w.from0, w.to0, s), k: staying(g, d, s) }))
      .filter(x => x.a.n || x.b.n).sort((x, y) => (x.s === 'none') - (y.s === 'none') || y.a.n - x.a.n);
    const month = dayList(dayAdd(d, -28), dayAdd(d, -1)), all = staying(g, d);
    const loyal = doors.filter(x => x.s !== 'none' && x.k.people >= 50).sort((x, y) => y.k.next - x.k.next), top = loyal[0], low = loyal.at(-1);
    return `<div class="card hero"><div class="k">Новых игроков за ${n} дней</div><div class="v">${num(now.n)}</div>
<div class="s">${delta(now.n, was.n)} ${before} ${num(was.n)}</div><div style="margin-top:14px">${chart({ days: line, now: line.length - 1, name: 'По дням', sets: [
      { label: 'Новые', unit: 'новых', values: line.map(x => total(g, x, x).n) },
      { label: 'Все игроки', unit: 'игроков', values: line.map(x => seen.get(x)?.people || 0) }] })}</div></div>
<h2>Откуда приходят и остаются ли</h2>
${top && low && top.k.next > low.k.next ? `<p class="sub">Лучше всех остаются: ${DOORS[top.s]}, ${top.k.next} из 100. Хуже всех: ${DOORS[low.s]}, ${low.k.next} из 100.</p>` : ''}
<div class="list">${doors.map(x => `<div class="src"><div class="h"><b>${DOORS[x.s]}</b>${delta(x.a.n, x.b.n)}<span class="n">${num(x.a.n)}</span></div>
${spark(month.map(m => total(g, m, m, x.s).n), n === 7 ? 7 : 28)}
<small>${before} ${num(x.b.n)}${x.k.people >= 50 ? `, остаются <b>${x.k.next} из 100</b>` : ''}</small>${DOOR_WHAT[x.s] ? `<small>${DOOR_WHAT[x.s]}</small>` : ''}</div>`).join('')}</div>
<p class="note">Столбики — последние 28 дней${n === 7 ? ', голубые — последние 7' : ''}. «Остаются» — из 100 новых столько зашли и на следующий день, по последним 4 неделям.</p>
<h2>Из 100 новых игроков</h2>
${card(share('сыграли хотя бы одну партию', all.played, all.played) + share('вернулись на следующий день', all.next, all.next) + share('вернулись за неделю', all.week, all.week) + share('завели аккаунт', all.joined, all.joined))}`;
  });
  const [places, invites, sites] = await Promise.all([
    part('страны', () => read.places(n), (rows) => {
      const by = new Map();
      for (const r of rows) {
        const k = codeOf(r.tz) || '';
        const c = by.get(k) || { k, a: 0, n: 0, p: 0 };
        c.a += r.a; c.n += r.n; c.p += r.p; by.set(k, c);
      }
      const all = [...by.values()].filter(c => c.k && c.a).sort((x, y) => y.n - x.n), sum = all.reduce((s, c) => s + c.n, 0) || 1, odd = by.get('');
      const line = (c) => share(countryName(c.k), `${c.p >= 20 ? delta(c.n, c.p) + ' ' : ''}${num(c.n)}`, 100 * c.n / sum);
      return `<h2>Страны</h2>${card(`<p>Новые игроки за ${n} дней по странам:</p>${all.slice(0, 8).map(line).join('') || 'Пока пусто.'}
${all.length > 8 ? `<details><summary>Ещё ${count(all.length - 8, 'страна', 'страны', 'стран')}</summary>${all.slice(8).map(line).join('')}</details>` : ''}
<p class="note">Страна — по часовому поясу телефона${odd?.n ? `, у ${num(odd.n)} новых она неизвестна` : ''}.</p>`)}`;
    }),
    part('приглашения', () => read.invites(), (v) => `<h2>Друзья по ссылке, 7 дней</h2><div class="tiles two">${tile('Позвали', num(v.called), 'раз отправили ссылку другу')}${tile('Пришли', num(v.came), 'раз открыли такую ссылку')}</div>`),
    part('адреса', () => read.sites(), (rows) => more('Точные адреса, откуда пришли, 28 дней', `<div class="tb"><table><tr><th>Адрес</th><th>Новых</th></tr>${rows.map(r => `<tr><td style="white-space:normal;overflow-wrap:anywhere">${esc(r.s)}</td><td>${num(r.n)}</td></tr>`).join('')}</table></div>
<p class="note">Чтобы отличить один ролик от другого, дай ссылку с меткой: wallrush.online/?f=rolik1. Метка появится в этом списке.</p>`)),
  ]);
  return { title: 'Рост', tab: 'growth', body: `${head('Рост', 'Сколько новых игроков, откуда они и кто из них остаётся.')}
${seg([['7', '7 дней', '/admin/growth'], ['28', '28 дней', '/admin/growth?d=28']], String(n), 'Период')}${main}${places}${invites}${sites}` };
}

/* ---------- Приложение ---------- */
async function appPage() {
  const d = today(), w = windows(7, d);
  const main = await part('приложение', () => Promise.all([read.app(), soft(read.growth()), soft(read.home())]), ([a, g, h]) => {
    const on = new Map(a.days.map(x => [x.d, x])), sum = (from, to, k) => a.days.filter(x => x.d >= from && x.d <= to).reduce((s, x) => s + x[k], 0);
    const line = dayList(dayAdd(d, -28), d).filter(x => x >= (a.days[0]?.d || d)), wk = sum(w.from, w.to, 'n'), l = launches(a, d);
    // only days whose "came back the next day" is already known
    const f = sum(dayAdd(d, -29), dayAdd(d, -2), 'f'), f1 = sum(dayAdd(d, -29), dayAdd(d, -2), 'f1');
    const all = sum(dayAdd(d, -29), dayAdd(d, -2), 'n'), o = all - f, o1 = sum(dayAdd(d, -29), dayAdd(d, -2), 'o1');
    const site = g ? staying(g.filter(x => x.s !== 'app'), d) : null;
    const old = sum(w.from, w.to, 'n') - sum(w.from, w.to, 'f');
    return `<div class="card hero"><div class="k">Телефонов, где открывали приложение</div><div class="v">${num(a.all)}</div>
<div class="s">считаем с 12 декабря</div></div>
<div class="tiles">
${tile('Сегодня впервые', num(h?.app ?? on.get(d)?.n ?? 0), h ? `вчера к этому времени ${num(h.app0)}` : '')}
${tile('За 7 дней впервые', num(wk), l.was ? `${delta(l.now, l.was)} в день ${num(l.now)}, неделей раньше ${num(l.was)}` : 'сравнить пока не с чем')}
${tile('Открывали за сутки', num(a.day), 'телефонов')}
${tile('Открывали за 7 дней', num(a.week), 'телефонов')}
</div>
<h2>Первые открытия по дням</h2>
${card(chart({ days: line, now: line.length - 1, name: 'Первые открытия', sets: [
      { label: 'Всего', unit: 'телефонов впервые', values: line.map(x => on.get(x)?.n || 0) },
      { label: 'Новые игроки', unit: 'новых игроков', values: line.map(x => on.get(x)?.f || 0) },
      { label: 'С сайта', unit: 'уже играли на сайте', values: line.map(x => (on.get(x)?.n || 0) - (on.get(x)?.f || 0)) }] })
      + `<p class="note">За неделю ${num(old)} из ${num(wk)} сначала играли на сайте и потом поставили приложение.</p>`)}
<h2>Возвращаются ли</h2>
${card(`<p>Из 100 человек сколько вернулись на следующий день:</p>${share('новые, начали в приложении', f ? Math.round(100 * f1 / f) : '—', f ? 100 * f1 / f : 0)}
${share('с сайта перешли в приложение', o ? Math.round(100 * o1 / o) : '—', o ? 100 * o1 / o : 0)}${site ? share('новые на сайте, для сравнения', site.next, site.next) : ''}`)}
<h2>В каких странах</h2>
${card((() => {
      const by = new Map(); for (const p of a.places) { const k = codeOf(p.tz); if (k) by.set(k, (by.get(k) || 0) + p.n); }
      const top = [...by].sort((x, y) => y[1] - x[1]), s = top.reduce((z, x) => z + x[1], 0) || 1;
      return top.slice(0, 8).map(([k, v]) => share(countryName(k), num(v), 100 * v / s)).join('') || 'Пока пусто.';
    })())}`;
  });
  const who = await part('кто скачал', () => read.people('app', '', 0, 100), (rows) => {
    const prem = rows.filter(p => p.prem), rest = rows.filter(p => !p.prem).slice(0, 8);
    return `<h2>Скачали и имеют Premium: ${num(prem.length)}</h2>${list(prem.map(p => person(p, 'premium')), 'Пока никого.')}
<h2>Скачали, без Premium</h2>${list(rest.map(p => person(p, 'app')), 'Пока никого.')}
<div class="more"><a class="btn" href="/admin/players?f=app">Весь список</a></div>`;
  });
  return { title: 'Приложение', tab: 'app', body: `${head('Приложение', 'WallRush из Google Play: кто открывает и кто остаётся.')}${main}${who}
<h2>Чего здесь нет</h2>${card('Сколько людей увидели страницу в Google Play и сколько установили, знает только Google. Смотри в Play Console: «Статистика» и «Привлечение пользователей». Здесь — кто приложение открыл.')}` };
}

/* ---------- Игроки ---------- */
const why = (list) => [...new Set((list || []).map(x => GIFT_RU[x] || `купил: ${PLAN_RU[x] || x}`))].map(esc).join(', ');
function person(p, kind = '') {
  const nick = esc(p.nick || 'без ника') + (p.prem ? ' 💎' : '') + (p.off ? ' 🚫' : '');
  const where = esc(country(p.tz)), seen = p.last ? ago(p.last) : 'ещё не заходил';
  const o = { title: nick, href: personUrl(p.who), n: num(p.week), small: 'партий<br>за 7 дней', tone: p.prem ? 'gold' : '' };
  if (kind === 'premium' && p.prem) Object.assign(o, { text: `Premium ${p.prem_from ? `с ${upTo(p.prem_from)} ` : ''}до ${upTo(p.prem)}${p.prem_why?.length ? ' · ' + why(p.prem_why) : ''}<br>был ${esc(seen)}`, n: left(p.prem), small: 'осталось' });
  else if (kind === 'app') Object.assign(o, { text: `${where}${p.app ? `, с ${upTo(p.app)}` : ''}<br>был ${esc(p.app_last ? ago(p.app_last) : seen)}` });
  else if (kind === 'top') Object.assign(o, { text: `${where} · ${p.wins != null ? `${num(p.wins)} ${pl(p.wins, 'победа', 'победы', 'побед')}, ` : ''}был ${esc(seen)}`, n: num(p.points), small: 'очков' });
  else if (kind === 'new') Object.assign(o, { text: `${where} · ${DOORS[p.src] || ''}<br>пришёл ${esc(ago(p.first))}`, n: num(p.games), small: pl(p.games, 'партия', 'партии', 'партий') });
  else if (kind === 'acc') Object.assign(o, { text: `${where} · завёл ${esc(ago(p.since))}<br>был ${esc(seen)}`, n: num(p.games), small: pl(p.games, 'партия', 'партии', 'партий') });
  else o.text = `${where}${p.acc ? '' : ' · гость'} · был ${esc(seen)}`;
  return row(o);
}
const LISTS = [
  ['week', 'Активные', 'Кто больше всех сыграл за 7 дней.'], ['top', 'Рейтинг', 'По очкам за всё время, без ботов.'],
  ['new', 'Новые', 'Пришли за 14 дней, сначала последние.'], ['seen', 'Сейчас и недавно', 'Кто заходил последним.'],
  ['acc', 'Аккаунты', 'Кто последним завёл аккаунт.'], ['app', 'Приложение', 'Кто играл в приложении, сначала с Premium.'],
  ['premium', 'Premium', 'У кого есть Premium, сначала те, у кого кончается раньше.'], ['off', 'Убранные', 'Кого ты убрал из рейтинга. На странице игрока можно вернуть.'],
];
async function playersPage(q) {
  const find = String(q.q || '').trim().slice(0, 40), f = LISTS.find(x => x[0] === q.f) || LISTS[0];
  const p = Math.min(200, Math.max(1, parseInt(q.p, 10) || 1)), size = 50, kind = find ? 'find' : f[0];
  const rows = await part('список игроков', () => read.people(kind, find, (p - 1) * size, size), (r) => {
    const link = (x) => esc('/admin/players?' + new URLSearchParams({ ...(find ? { q: find } : { f: f[0] }), p: x }));
    return list(r.map(x => person(x, kind)),
      find ? 'С таким ником никого нет.' : 'Здесь пока пусто.')
      + `<div class="more">${p > 1 ? `<a class="btn" href="${link(p - 1)}">‹ Назад</a>` : '<span></span>'}${r.length === size ? `<a class="btn" href="${link(p + 1)}">Дальше ›</a>` : ''}</div>`;
  });
  const levels = find || p > 1 ? '' : await part('звания', () => read.levels(RANKS.map(r => r.min)), (v) => {
    const s = v.ranks.reduce((a, b) => a + b, 0) || 1;
    return `${more('Звания и серии дней', `${v.ranks.map((n, i) => share(`${RANKS[i].icon} ${RANK_RU[i]}`, num(n), 100 * n / s)).join('')}
<p class="note">Серии: играют каждый день подряд ${num(v.alive)}, из них 3 дня и больше ${num(v.three)}, неделю и больше ${num(v.week)}. Рекорд ${count(v.best || 0, 'день', 'дня', 'дней')}.</p>`)}`;
  });
  return { title: 'Игроки', tab: 'players', body: `${head('Игроки')}
<form class="form" method="get" action="/admin/players"><input type="search" name="q" value="${esc(find)}" placeholder="Найти по нику" aria-label="Ник" autocomplete="off"><button class="btn go" type="submit">Найти</button></form>
${seg(LISTS.map(([id, name]) => [id, name, '/admin/players?f=' + id]), find ? '' : f[0], 'Список')}
<p class="sub">${find ? `Ник похож на «${esc(find)}».` : f[2]}</p>${rows}${levels}` };
}

async function playerPage(q) {
  const who = String(q.w || '');
  if (!/^(u:[0-9a-f-]{36}|d:[A-Za-z0-9-]{8,64})$/.test(who)) return playersPage({});
  const body = await part('игрок', () => read.person(who), (x) => {
    const p = x.profile, dv = x.devices;
    if (!p && !dv.length) return card('Такого игрока нет. Возможно, он удалил свои данные.');
    const uid = p ? x.id : null, me = uid ? 'u:' + uid : who, nick = p?.nick || dv[0]?.last_nick || 'без ника', off = p ? p.flagged : dv[0].flagged;
    const sum = (k) => dv.reduce((s, v) => s + v[k], 0), first = dv.map(v => v.first_seen).sort()[0] || p?.created_at, last = dv[0]?.last_seen;
    const door = [...dv].sort((a, b) => a.first_seen < b.first_seen ? -1 : 1)[0], prem = p?.premium_until && new Date(p.premium_until) > Date.now();
    const points = p ? p.points : Math.max(...dv.map(v => v.points)), streak = p ? p.streak : Math.max(...dv.map(v => v.streak));
    const app = dv.filter(v => v.app_first), now = new Set(onlineUserIds()).has(uid);
    const line = dayList(dayAdd(today(), -29), today()), on = new Map(x.days.map(v => [v.day, v]));
    const kv = [['Очки', `${num(points)}, ${RANK_RU[rankIndex(points)]}`], p && ['Место', num(p.place)], p && ['Победы и поражения', `${num(p.wins)} и ${num(p.losses)}`],
      ['Партий всего', num(sum('games'))], ['Заходил', count(sum('visits'), 'раз', 'раза', 'раз')], ['Серия дней', num(streak)],
      ['Первый раз', stamp(first)], ['Последний раз', last ? `${stamp(last)}, ${ago(last)}` : '—'], ['Пришёл из', door ? DOORS[door.src] : '—'],
      ['Приложение', app.length ? `с ${upTo(app.map(v => v.app_first).sort()[0])}, был ${ago(app.map(v => v.app_last).sort().at(-1))}` : 'не открывал'],
      ['Уведомления', x.push ? 'включены' : 'выключены'], p && ['Друзей', num(x.friends)], x.cup && ['Турнир стран', `${countryName(x.cup.country)}, ${num(x.cup.points)}`]].filter(Boolean);
    const own = x.premium.some(c => !c.contract_id.includes(':') && ['active', 'past_due', 'renew_off'].includes(c.status) && new Date(c.paid_until) > Date.now());
    const paid = x.premium.map(c => {
      const gift = c.contract_id.includes(':'), live = new Date(c.paid_until) > Date.now() && c.status !== 'refunded';
      return `<div class="li"><span class="t"><b>${gift ? esc(GIFT_RU[c.contract_id.split(':')[0]] || 'подарок') : 'купил: ' + (PLAN_RU[c.plan] || esc(c.plan))}</b><small>с ${upTo(c.created_at)} до ${upTo(c.paid_until)}${live ? `, осталось ${left(c.paid_until)}` : ', закончился'}${gift ? '' : ' · ' + (STATUS_RU[c.status] || esc(c.status))}</small></span>${
        gift && live ? btn({ do: 'ungift', id: c.contract_id, w: me }, 'Забрать', { kind: 'bad', ask: `Забрать этот Premium у ${nick}?` }) : ''}</div>`;
    });
    return `<h1 style="overflow-wrap:anywhere">${esc(nick)}</h1><p class="sub">${p ? `Аккаунт с ${upTo(p.created_at)}` : 'Гость, без аккаунта'} · ${esc(country(dv[0]?.tz))}</p>
<div>${now ? '<span class="tag on">сейчас в игре</span>' : ''}${prem ? `<span class="tag">💎 Premium до ${upTo(p.premium_until)}</span>` : ''}${off ? '<span class="tag bad">🚫 убран из рейтинга</span>' : ''}${p?.nick_notice ? `<span class="tag">раньше: ${esc(p.nick_notice)}</span>` : ''}</div>
${card(`<div class="kv">${kv.map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('')}</div>`)}
<h2>Последние 30 дней</h2>
${card(chart({ days: line, now: 29, at: Math.max(0, line.findLastIndex(v => on.has(v))), go: false, name: 'Партии по дням', sets: [{ label: 'Партии', unit: 'партий', values: line.map(v => on.get(v)?.games || 0) }, { label: 'Заходы', unit: 'заходов', values: line.map(v => on.get(v)?.visits || 0) }] }))}
${p ? `<h2>Premium</h2>${paid.length ? `<div class="list">${paid.join('')}</div>` : ''}${card(`${paid.length ? '' : `<p>Premium не было${x.opened ? `, но страницу оплаты открывал: ${count(x.opened, 'раз', 'раза', 'раз')}` : ''}.</p>`}${own
      ? '<p style="margin:0">Подписка оплачена самим игроком, поэтому подарок сейчас недоступен: он спрятал бы от игрока кнопку отмены.</p>'
      : `<p style="margin:0">Подарить Premium:</p><div class="acts">${['month', 'year'].map(k => btn({ do: 'gift', uid, plan: k, w: me }, `На ${PLAN_RU[k]}`, { ask: `Подарить ${nick} Premium на ${PLAN_RU[k]}?` })).join('')}</div>`}`)}` : ''}
<h2>Решения</h2>
${card(`${p ? `<form class="form" method="post" action="/admin/do" data-ask="Сменить ник? Игрок увидит объяснение в игре."><input type="hidden" name="do" value="rename"><input type="hidden" name="uid" value="${uid}"><input type="hidden" name="w" value="${me}">
<input type="text" name="nick" value="${esc(randomNick())}" maxlength="16" aria-label="Новый ник" autocomplete="off"><button class="btn" type="submit">Сменить ник</button></form>` : ''}
${btn({ do: 'flag', who: me, on: off ? 0 : 1, w: me }, off ? 'Вернуть в рейтинг' : 'Убрать из рейтинга', { kind: off ? 'go' : 'bad', ask: off ? '' : `Убрать ${nick} из рейтинга?` })}
<p class="note">${off ? 'Сейчас игрока нет в рейтинге, очки ему не идут, играет только с ботами.' : 'Если убрать: пропадёт из всех таблиц, очки не идут, играет только с ботами. Ничего не удаляется, вернуть можно в любой момент.'}</p>`)}
${x.reports.length ? `<h2>Жалобы на этот ник</h2>${list(x.reports.map(r => row({ title: WHY_RU[r.reason] || 'жалоба', text: `${stamp(r.created_at)}${r.note ? ' · ' + esc(r.note) : ''}${r.done_at ? ' · закрыта' : ''}`, href: r.done_at ? '' : '/admin/asks' })))}` : ''}
${x.reviews.length ? `<h2>Отзывы игрока</h2>${x.reviews.map(r => card(`<b>${'★'.repeat(r.stars)}</b> ${stamp(r.created_at)}${r.hidden ? ' · скрыт' : ''}${r.body ? `<div class="say">${esc(r.body)}</div>` : ''}${r.reply ? `<div class="say me">${esc(r.reply)}</div>` : ''}`)).join('')}` : ''}
${more('С каких устройств', dv.map(v => `<div class="kv" style="padding:10px 0;border-top:1px solid var(--line)"><span>Первый раз</span><b>${stamp(v.first_seen)}</b><span>Последний</span><b>${stamp(v.last_seen)}</b><span>Партий</span><b>${num(v.games)}</b><span>Язык</span><b>${esc(v.lang || '—')}</b><span>Откуда</span><b>${esc(v.source || '—')}</b></div>`).join('') || '<p class="note">Устройств нет.</p>')}`;
  });
  return { title: 'Игрок', tab: 'players', body: `<a class="back" href="/admin/players">‹ Игроки</a>${body}` };
}

/* ---------- Деньги ---------- */
async function moneyPage() {
  const d = today(), w = windows(7, d);
  const main = await part('деньги', () => read.money(), (m) => {
    const wk = (from, to, k) => m.days.filter(x => x.d >= from && x.d <= to).reduce((s, x) => s + x[k], 0);
    const line = dayList(dayAdd(d, -28), d), on = new Map(m.days.map(x => [x.d, x])), o = wk(w.from, w.to, 'opened'), o0 = wk(w.from0, w.to0, 'opened');
    const subs = m.subs.map(s => ({ ...s, live: new Date(s.paid_until) > Date.now() && s.status !== 'refunded' }));
    const mail = (e) => e ? `<details><summary>Почта</summary><span class="sel">${esc(e)}</span></details>` : '';
    return `${m.late.length ? card(`<b>✋ Отмени вручную в lava.top: ${num(m.late.length)}</b><p style="margin:8px 0 0">Эти игроки выключили автопродление, а lava.top не дала отменить. Открой lava.top → «Подписки» и отмени, иначе их спишет: ${m.late.map(esc).join(', ')}.</p>`) : ''}
<div class="card hero"><div class="k">Оплачено за всё время</div><div class="v">${sums(m.sums)}</div><div class="s">${count(m.paid, 'оплата', 'оплаты', 'оплат')}, за 30 дней ${sums(m.sums30)}. До комиссии lava.top (8%).</div></div>
<div class="tiles">
${tile('Открыли оплату за 7 дней', num(o), `${delta(o, o0)} неделей раньше ${num(o0)}`)}
${tile('Оплатили за 7 дней', num(wk(w.from, w.to, 'paid')), m.last_opened ? 'последний раз открыли ' + ago(m.last_opened) : '')}
${tile('С Premium сейчас', num(m.now), `купили ${num(m.bought)}, подарено ${num(m.now - m.bought)}`, '/admin/players?f=premium')}
${tile('Доходят до оплаты', m.openers ? `${num(subs.length ? new Set(subs.map(s => s.user_id || s.email)).size : 0)} из ${num(m.openers)}` : '—', 'за всё время, людей')}
</div>
<h2>Сколько раз открыли страницу оплаты</h2>
${card(chart({ days: line, now: 28, name: 'Открытия страницы оплаты', sets: [{ label: 'Открыли', unit: 'раз открыли', values: line.map(x => on.get(x)?.opened || 0) }, { label: 'Оплатили', unit: 'оплат', values: line.map(x => on.get(x)?.paid || 0) }] }))}
<h2>Кто купил</h2>
${subs.length ? subs.map(s => card(`<div class="ask"><div class="h">${s.user_id ? `<a class="link" href="${personUrl('u:' + s.user_id)}"><b>${esc(s.nick || 'игрок')}</b></a>` : '<b>Аккаунт не найден</b>'}<small>${PLAN_RU[s.plan] || esc(s.plan)}</small></div>
<p class="note">Купил ${upTo(s.created_at)}, Premium до ${upTo(s.paid_until)}${s.live ? `, осталось ${left(s.paid_until)}` : ', закончился'} · ${STATUS_RU[s.status] || esc(s.status)}</p>${mail(s.email)}</div>`)).join('') : card('Пока никто.')}
<h2>Когда кончатся подарки</h2>
${list(m.gifts.map(g => row({ title: 'До ' + upTo(g.until), text: GIFT_RU[g.why] || esc(g.why), n: num(g.n), small: pl(g.n, 'игрок', 'игрока', 'игроков') })), 'Подарков сейчас нет.')}
${more('Все события от lava.top', m.events.length ? `<div class="tb"><table><tr><th>Когда</th><th>Что</th><th>Кто</th><th></th></tr>${m.events.map(e => `<tr><td>${stamp(e.created_at)}</td><td style="text-align:left;white-space:normal">${evName(e.t)}</td><td>${e.uid ? `<a href="${personUrl('u:' + e.uid)}">${esc(e.nick)}</a>` : 'не найден'}</td><td>${cash(e.amount, e.currency)}</td></tr>`).join('')}</table></div>` : '<p class="note">Ни одного.</p>')}`;
  });
  const s = syncState(), knock = await soft(read.knock(), 2500);
  return { title: 'Деньги', tab: 'money', body: `${head('Деньги', 'Premium: кто смотрит, кто покупает, у кого кончается.')}${main}
<h2>Связь с lava.top</h2>
${card(`<p>${!premiumConfigured() ? 'Не настроена: на сервере нет ключа.' : !s.at ? 'Ещё не проверял после запуска сервера.' : s.ok ? `Работает. Проверил ${ago(s.at)}, оплаченных счетов ${num(s.found)}.` : `Не отвечает. Последняя попытка ${ago(s.at)}. Проверка повторяется сама каждые 10 минут.`}</p>${knock ? `<p><b>🔑 Сама lava.top до игры не достучалась:</b> её ключ не подошёл. Поэтому Premium после оплаты приходит не сразу, а при проверке, до 10 минут. Исправить: скопируй в Railway → Variables значение LAVA_WEBHOOK_SECRET и вставь его ключом вебхука в lava.top → Интеграции → API → Webhooks.</p>` : ''}${btn({ do: 'lava' }, 'Проверить сейчас')}`)}
${more('Как вернуть деньги', `<p>Просьбы приходят в «Письма» (✉ наверху). На возврат ${WITHDRAW_DAYS} дней с просьбы.</p><p>1. lava.top → «Продажи» → нужная оплата → вернуть.<br>2. Напиши игроку, что деньги отправлены.<br>3. Нажми «Деньги вернул» у просьбы: Premium снимется, просьба закроется.</p>`)}
${more('А реклама?', '<p style="margin:0">Показы и деньги за рекламу видит только HilltopAds, сюда они не приходят. Смотри в кабинете HilltopAds: «Статистика».</p>')}` };
}

/* ---------- Письма: просьбы, отзывы, честность ---------- */
const letters = (h, on) => seg([
  ['asks', `Просьбы${h?.refunds + h?.reports ? ` ${num(h.refunds + h.reports)}` : ''}`, '/admin/asks'],
  ['reviews', `Отзывы${h?.bad ? ` ${num(h.bad)}` : ''}`, '/admin/reviews'], ['fair', 'Честность', '/admin/fair']], on, 'Раздел');

async function asksPage() {
  const body = await part('просьбы', () => read.asks(), (rows) => {
    const one = (r) => {
      const due = dayOf(new Date(r.created_at).getTime() + WITHDRAW_DAYS * DAY), closed = Boolean(r.done_at);
      const mail = r.email ? `<p class="note">Ответить: <span class="sel">${esc(r.email)}</span></p>` : '';
      if (r.kind === 'withdraw') return card(`<div class="ask"><div class="h"><b>💸 Вернуть деньги за Premium</b><small>${stamp(r.created_at)}</small></div>
<p class="note">${r.user_id ? `<a class="link" href="${personUrl('u:' + r.user_id)}">${esc(r.nick || r.from_nick || 'игрок')}</a>` : esc(r.nick || 'игрок удалил аккаунт')} · счёт lava.top: <span class="sel">${esc(r.target || '—')}</span></p>${mail}
${closed ? `<p class="note">Закрыта ${stamp(r.done_at)}</p>` : `<p style="margin:10px 0 0">Верни в lava.top до <b>${dayName(due)}</b>, напиши игроку, потом нажми «Деньги вернул».</p><div class="acts">${btn({ do: 'refunded', id: r.id }, 'Деньги вернул', { kind: 'go', ask: 'Деньги уже возвращены в lava.top? Premium за эту оплату закончится.' })}${btn({ do: 'ask_done', id: r.id }, 'Закрыть без возврата', { ask: 'Закрыть просьбу, а деньги не возвращать?' })}</div>`}</div>`);
      const spare = randomNick(), rev = r.review_id ? (r.review_uid ? 'u:' + r.review_uid : r.review_dev ? 'd:' + r.review_dev : '') : r.target_who;
      return card(`<div class="ask"><div class="h"><b>🚩 ${r.review_id ? 'Жалоба на отзыв' : 'Жалоба на ник'}</b><small>${stamp(r.created_at)}</small></div>
<p class="note">Причина: ${WHY_RU[r.reason] || 'не указана'}</p>
<div class="say">${r.review_id ? (r.review == null && r.stars == null ? 'отзыв уже удалён' : `${'★'.repeat(r.stars || 0)} ${esc(r.review || 'без текста')}`) : `<b>${esc(r.target || '—')}</b>`}</div>
${r.note ? `<p class="note">Пишет: ${esc(r.note)}</p>` : ''}${mail}
${closed ? `<p class="note">Закрыта ${stamp(r.done_at)}</p>` : `<div class="acts">
${r.review_id && r.stars != null ? btn({ do: 'hide', id: r.review_id, on: r.hidden ? 0 : 1, ask: r.id, back: 'asks' }, r.hidden ? 'Вернуть отзыв' : 'Скрыть отзыв и закрыть', { kind: 'bad' }) : ''}
${!r.review_id && r.target_who ? btn({ do: 'rename', uid: r.target_who.slice(2), nick: spare, ask: r.id, back: 'asks' }, `Сменить ник на ${spare}`, { kind: 'bad', ask: `Сменить ник ${r.target} на ${spare}?` }) : ''}
${rev ? `<a class="btn" href="${personUrl(rev)}">Игрок</a>` : ''}${btn({ do: 'ask_done', id: r.id }, 'Нарушения нет')}</div>
${!r.review_id && !r.target_who ? '<p class="note">Игрока с таким ником уже нет.</p>' : ''}`}</div>`);
    };
    const open = rows.filter(r => !r.done_at), done = rows.filter(r => r.done_at);
    return `${open.map(one).join('') || card('Новых просьб и жалоб нет.')}${done.length ? more(`Закрытые за 60 дней: ${num(done.length)}`, done.map(one).join('')) : ''}`;
  });
  return { title: 'Письма', tab: '', body: `${head('Письма')}${letters(await soft(read.home()), 'asks')}<p class="sub">Возврат денег — ${WITHDRAW_DAYS} дней с просьбы. На жалобу лучше ответить за несколько дней.</p>${body}` };
}

const THANKS = {
  ru: 'Спасибо! Рады, что тебе нравится WallRush 💙', en: 'Thank you! Glad you enjoy WallRush 💙', es: '¡Gracias! Nos alegra que te guste WallRush 💙',
  fr: 'Merci ! Content que WallRush te plaise 💙', tr: 'Teşekkürler! WallRush’ı sevmene sevindik 💙', fa: 'ممنون! خوشحالیم که WallRush را دوست داری 💙',
};
const SORRY = {
  ru: 'Спасибо за отзыв. Мы его прочитали и разберёмся.', en: 'Thanks for telling us. We read this and will look into it.', es: 'Gracias por avisar. Lo hemos leído y lo revisaremos.',
  fr: 'Merci de nous l’avoir dit. Nous l’avons lu et allons regarder.', tr: 'Yazdığın için teşekkürler. Okuduk ve ilgileneceğiz.', fa: 'ممنون که گفتی. خواندیم و بررسی می‌کنیم.',
};
const SHOWS = { bad: 'Плохие', good: 'Хорошие', all: 'Все', hidden: 'Скрытые' };
async function reviewsPage(q) {
  const show = SHOWS[q.show] ? q.show : 'bad', p = Math.min(100, Math.max(1, parseInt(q.p, 10) || 1)), size = 30;
  const body = await part('отзывы', () => read.reviews(show, (p - 1) * size, size), (rows) => rows.map(r => {
    const who = r.user_id ? 'u:' + r.user_id : 'd:' + r.device_id, tl = String(r.lang || 'en').slice(0, 2), ready = (r.stars > 3 ? THANKS : SORRY)[tl] || (r.stars > 3 ? THANKS : SORRY).en;
    return card(`<div class="ask"><div class="h"><a class="link" href="${esc(personUrl(who))}"><b>${esc(r.nick || 'без ника')}</b></a><small>${stamp(r.created_at)}</small></div>
<p style="margin:4px 0 0;color:var(--warn)" aria-label="${r.stars} из 5">${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)}</p>${r.hidden ? '<p class="note">Скрыт с сайта</p>' : ''}
${r.body ? `<div class="say">${esc(r.body)}</div>
${r.reply ? `<div class="say me"><b>Твой ответ</b>\n${esc(r.reply)}</div>` : ''}` : '<p class="note">Без текста, только оценка.</p>'}
<div class="acts">${r.body ? `<details><summary class="btn">${r.reply ? 'Изменить ответ' : 'Ответить'}</summary><form method="post" action="/admin/do"><input type="hidden" name="do" value="reply"><input type="hidden" name="id" value="${r.id}"><input type="hidden" name="show" value="${show}">
<textarea name="text" maxlength="500" aria-label="Ответ">${esc(r.reply || ready)}</textarea><div class="acts"><button class="btn go" type="submit">Опубликовать ответ</button></div><p class="note">Ответ увидят все на странице отзывов. Чтобы убрать его, сотри текст и опубликуй.</p></form></details>
<a class="btn" target="_blank" rel="noopener noreferrer" href="https://translate.google.com/?sl=auto&amp;tl=ru&amp;op=translate&amp;text=${encodeURIComponent(r.body)}">Перевести</a>` : ''}
${btn({ do: 'hide', id: r.id, on: r.hidden ? 0 : 1, show }, r.hidden ? 'Вернуть на сайт' : 'Скрыть', { ask: r.hidden ? '' : 'Скрыть этот отзыв с сайта?' })}</div></div>`);
  }).join('') || card(show === 'bad' ? 'Плохих отзывов без ответа нет.' : 'Здесь пусто.'));
  const [h, stars] = await Promise.all([soft(read.home()), part('оценка', () => read.stars(), (rows) => {
    const n = rows.reduce((s, r) => s + Number(r.n), 0) || 1, avg = rows.reduce((s, r) => s + r.stars * Number(r.n), 0) / n;
    return more(`Оценка на сайте ${avg.toFixed(1).replace('.', ',')} из 5`, [5, 4, 3, 2, 1].map(k => { const v = Number(rows.find(r => r.stars === k)?.n || 0); return share('★'.repeat(k), num(v), 100 * v / n); }).join('')
      + '<p class="note">На сайте видны все отзывы, и плохие тоже. Скрывай мат и спам, а критику лучше оставить и ответить: страница без единой жалобы выглядит подделкой.</p>');
  })]);
  const link = (x) => `/admin/reviews?show=${show}&amp;p=${x}`;
  const hint = { bad: '1–3 звезды с текстом, без ответа, за 30 дней.', good: '4–5 звёзд с текстом, без ответа, за 30 дней.', all: 'Все отзывы, сначала новые.', hidden: 'Скрытые тобой.' }[show];
  return { title: 'Отзывы', tab: '', body: `${head('Письма')}${letters(h, 'reviews')}${stars}${seg(Object.entries(SHOWS).map(([id, n]) => [id, n, '/admin/reviews?show=' + id]), show, 'Какие отзывы')}<p class="sub">${hint}</p>${body}
<div class="more">${p > 1 ? `<a class="btn" href="${link(p - 1)}">‹ Назад</a>` : '<span></span>'}${body.split('class="ask"').length - 1 === size ? `<a class="btn" href="${link(p + 1)}">Дальше ›</a>` : ''}</div>` };
}

async function fairPage() {
  const body = await part('честная игра', () => read.heavy(), (v) => `<h2>Играют больше, чем может человек</h2>
<p class="sub">150 партий в день и больше, за 7 дней. Обычный игрок играет 6 партий, 99 из 100 — меньше сотни.</p>
${list(v.many.map(x => row({ title: esc(x.nick || 'без ника') + (x.off ? ' 🚫' : ''), text: `таких дней ${num(x.days)}, побед ${Math.round(100 * x.wins / Math.max(1, x.games))}%, очков за эти дни ${num(x.points)}`, n: num(x.top), small: 'за день', href: personUrl(x.who) })), 'Никого.')}
<h2>Слишком много побед</h2>
<p class="sub">Больше 800 партий и 88% побед. Живой человек так долго не выигрывает: это программа или кто-то нарочно играет с лёгкими ботами.</p>
${list(v.wins.map(x => row({ title: esc(x.nick), text: `${count(x.wins + x.losses, 'партия', 'партии', 'партий')}, ${num(x.points)} очков`, n: Math.round(100 * x.wins / (x.wins + x.losses)) + '%', small: 'побед', href: personUrl(x.who) })), 'Никого.')}
<p class="note">Сам я никого не убираю. Открой игрока, посмотри дни и реши. <a class="link" href="/admin/players?f=off">Кого ты уже убрал</a></p>`);
  return { title: 'Честная игра', tab: '', body: `${head('Письма')}${letters(await soft(read.home()), 'fair')}${body}` };
}

/* ---------- Сейчас, день, состояние ---------- */
async function livePage() {
  const all = liveGames(), on = realOnline(), inn = onlineUserIds().size, play = all.filter(g => g.status === 'playing');
  const men = play.filter(g => g.players.filter(p => !p.bot).length > 1), solo = play.filter(g => g.players.filter(p => !p.bot).length === 1);
  const wait = all.filter(g => g.status === 'open' && g.players.some(p => !p.bot));
  const name = (p) => p.bot ? `🤖 ${esc(p.nick)}` : p.who ? `<a class="link" href="${esc(personUrl(p.who))}">${esc(p.nick)}</a>` : esc(p.nick);
  const line = (g) => `<div class="li"><span class="t"><b style="font-weight:600">${g.players.map(name).join(' — ')}</b><small>${MODE_RU[g.mode] || esc(g.mode)}${g.closed ? ', по ссылке для друга' : ''}</small></span><span class="n" style="font-size:15px">${g.since ? span(Date.now() - g.since) : ''}</span></div>`;
  const block = (title, rows, empty) => `<h2>${title}: ${num(rows.length)}</h2>${rows.length ? `<div class="list">${rows.slice(0, 40).map(line).join('')}</div>${rows.length > 40 ? `<p class="note">Показаны первые 40.</p>` : ''}` : card(empty)}`;
  return { title: 'Сейчас', tab: '', body: `${head('Сейчас', `${clock(Date.now())} по Москве. Обнови страницу, чтобы увидеть новое.`)}
<div class="tiles">${tile('На сайте', num(on), `с аккаунтом ${num(inn)}`)}${tile('Играют люди с людьми', num(men.length), pl(men.length, 'партия', 'партии', 'партий'))}${tile('Играют с ботом', num(solo.length), pl(solo.length, 'партия', 'партии', 'партий'))}${tile('Ждут соперника', num(wait.length), 'в открытых комнатах')}</div>
${block('Люди с людьми', men, 'Сейчас ни одной партии.')}${block('Ждут соперника', wait, 'Никто не ждёт.')}${block('С ботом', solo, 'Сейчас ни одной партии.')}
<p class="note">🤖 — наш бот. В самой игре это не подписано.</p>` };
}

async function dayPage(q) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(q.d) && q.d <= today() && q.d >= '2026-07-19' && dayAdd(q.d, 0) === q.d ? q.d : today();
  const cur = d === today(), prev = dayAdd(d, -7);
  const body = await part('день', () => Promise.all([read.between(prev, d), read.growth(), read.hours(d), soft(read.app()), soft(read.money()), soft(read.health())]), ([days, g, hrs, a, m, hl]) => {
    const x = days.find(v => v.d === d) || { people: 0, games: 0 }, y = days.find(v => v.d === prev), known = g[0]?.d <= d, was = g[0]?.d <= prev;
    const n = total(g, d, d).n, n0 = total(g, prev, prev).n, ap = a?.days.find(v => v.d === d), mo = m?.days.find(v => v.d === d);
    const cmp = (now, old) => cur || !old ? (cur ? 'день ещё идёт' : '') : `${delta(now, old)} неделей раньше ${num(old)}`;
    const h = Array.from({ length: 24 }, () => ({ people: 0, games: 0 }));
    for (const b of hrs) h[Number(b.bucket) % 24] = { people: Number(b.people), games: Number(b.games) };
    const last = cur ? Number(clock(Date.now()).slice(0, 2)) : 23, peak = h.reduce((b, v, i) => v.people > h[b].people ? i : b, 0), hh = (i) => String(i).padStart(2, '0') + ':00';
    const gap = (hl?.gaps || []).filter(z => dayOf(z.from) <= d && dayOf(z.to) >= d && new Date(z.to) - new Date(z.from) > 30 * 60e3);
    const doors = Object.keys(DOORS).map(s => [s, total(g, d, d, s).n]).filter(v => v[1]).sort((v, z) => z[1] - v[1]);
    return `${gap.map(z => card(`<b>⚠️ Сайт не работал ${span(new Date(z.to) - new Date(z.from))}</b><p class="note">с ${stamp(z.from)} до ${stamp(z.to)}</p>`)).join('')}
<div class="tiles">${tile('Игроков', num(x.people), cmp(x.people, y?.people))}${tile('Новых', known ? num(n) : '—', known && was ? cmp(n, n0) : '')}${tile('Партий', num(x.games), cmp(x.games, y?.games))}${tile('Приложение впервые', ap ? num(ap.n) : '—', mo ? `оплату открыли ${num(mo.opened)}, оплатили ${num(mo.paid)}` : '')}</div>
<h2>По часам</h2>${h.some(v => v.people) ? card(chart({ days: h.map((_, i) => String(i)), names: h.map((_, i) => `в ${hh(i)}`), edge: h.map((_, i) => hh(i)), go: false, at: cur ? last : peak, now: cur ? last : -1, name: 'По часам',
      sets: [{ label: 'Игроки', unit: 'игроков', values: h.map(v => v.people) }, { label: 'Партии', unit: 'партий', values: h.map(v => v.games) }] }) + `<p class="note">Больше всего людей ${cur ? 'пока ' : ''}в ${hh(peak)} по Москве.</p>`) : card('По часам хранится только последняя неделя.')}
${known && doors.length ? `<h2>Откуда новые</h2>${card(doors.map(([s, v]) => share(DOORS[s], num(v), 100 * v / n)).join(''))}` : ''}`;
  });
  return { title: dayName(d), tab: 'home', body: `<a class="back" href="/admin">‹ Главная</a>${head(dayFull(d)[0].toUpperCase() + dayFull(d).slice(1))}
<div class="more"><a class="btn" href="/admin/day?d=${dayAdd(d, -1)}">‹ ${dayName(dayAdd(d, -1))}</a>${cur ? '' : `<a class="btn" href="/admin/day?d=${dayAdd(d, 1)}">${dayName(dayAdd(d, 1))} ›</a>`}</div>${body}` };
}

async function healthPage() {
  const b = botStatus(), up = process.uptime(), bad = botTrouble(b, up), m = process.memoryUsage(), r = roomStats(), qu = queueStatus(), s = syncState(), e = endingStats();
  const mb = (n) => `${num(n / 1048576)} МБ`, held = (qu.visitsHeld || 0) + (qu.matchesHeld || 0) + (qu.dayRowsHeld || 0);
  const db = await part('база', () => read.health(), (h) => list([
    row({ icon: '🗄', title: 'База данных', text: `из 8 ГБ, что входят в оплату`, n: h.size > 1e9 ? `${(h.size / 1073741824).toFixed(1).replace('.', ',')} ГБ` : mb(h.size) }),
    row({ icon: '🎮', title: 'Последняя запись', text: 'партия или заход', n: ago(h.last) }),
    row({ icon: '🔔', title: 'Подписаны на уведомления', n: num(h.push) }),
  ]) + `<h2>Остановки за 7 дней</h2>${list(h.gaps.map(g => row({ icon: '⚠️', title: `Не работал ${span(new Date(g.to) - new Date(g.from))}`, text: `с ${stamp(g.from)} до ${stamp(g.to)}`, tone: 'bad' })), 'Ни одной. Остановкой считается тишина дольше 10 минут.')}`);
  const ends = (o) => { const t = Object.values(o).reduce((x, y) => x + y, 0); return t ? Object.entries(o).sort((x, y) => y[1] - x[1]).map(([k, v]) => share(END_RU[k] || esc(k), num(v), 100 * v / t)).join('') : 'Пока ни одной партии.'; };
  return { title: 'Состояние', tab: '', body: `<a class="back" href="/admin">‹ Главная</a>${head('Состояние', 'Всё ли работает прямо сейчас.')}
${list([
    row({ icon: '🟢', title: 'Сервер', text: 'без перезапуска', n: span(up * 1e3) }),
    row({ icon: '🤖', title: bad ? 'Боты: ' + esc(bad) : 'Боты играют', text: b.ready ? `за столами ${num(b.awake)} из ${num(b.total)}, свободных ${num(b.idle)}, сыграли партий ${num(b.gamesSinceBoot)}` : 'не запустились', tone: bad ? 'bad' : '', n: bad ? '!' : '✓' }),
    row({ icon: '🚪', title: 'Комнаты', text: `играют ${num(r.roomsByStatus.playing || 0)}, открыты ${num(r.roomsByStatus.open || 0)}`, n: num(r.rooms) }),
    row({ icon: '🧠', title: 'Память сервера', n: mb(m.rss) }),
    row({ icon: '✍️', title: 'Ждёт записи в базу', text: held > 5000 ? 'много: база не успевает' : 'это нормально', n: num(held), tone: held > 5000 ? 'warn' : '' }),
    row({ icon: '💳', title: 'lava.top', text: !premiumConfigured() ? 'не настроена' : s.at ? `проверил ${ago(s.at)}` : 'ещё не проверял', n: s.ok === false ? '!' : s.ok ? '✓' : '—', tone: s.ok === false ? 'bad' : '' }),
  ])}${db}
<h2>Чем кончаются партии</h2>
${card(`<p>Человек с человеком</p>${ends(e.human)}`)}${card(`<p>С ботом</p>${ends(e.bot)}`)}<p class="note">С последнего запуска сервера.</p>` };
}

/* ---------- the buttons ----------
   Every button is a POST here and comes back to the page it was on with a
   short word about how it went. The word is a name from this list, never text
   out of the address. */
const SAID = {
  off: 'Игрок убран из рейтинга', on: 'Игрок снова в рейтинге', nick: 'Ник изменён. Игрок увидит объяснение в игре', gift: 'Premium подарен', ungift: 'Подарок забран',
  reply: 'Ответ опубликован', noreply: 'Ответ убран', hide: 'Отзыв скрыт с сайта', show: 'Отзыв снова на сайте', done: 'Закрыто', refunded: 'Premium снят, просьба закрыта', lava: 'Проверил: связь с lava.top есть',
};
const SORRY_SAID = {
  fail: 'Не получилось: база не ответила. Попробуй ещё раз', format: 'Такой ник нельзя: нужно 3–16 букв, цифр или _', rude: 'Этот ник не проходит проверку на грубость',
  taken: 'Этот ник занят', none: 'Такого игрока уже нет', gone: 'Эта просьба уже закрыта', own: 'У игрока своя подписка, подарить сейчас нельзя', lava: 'lava.top не ответила. Проверка повторится сама',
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
const backTo = (b) => b.do === 'lava' ? '/admin/money' : b.back === 'asks' || b.do === 'ask_done' || b.do === 'refunded' ? '/admin/asks'
  : b.do === 'reply' || b.do === 'hide' ? `/admin/reviews?show=${SHOWS[b.show] ? b.show : 'bad'}`
  : /^(u:[0-9a-f-]{36}|d:[A-Za-z0-9-]{8,64})$/.test(b.w) ? personUrl(b.w) : '/admin';

export const PAGES = { '/admin': homePage, '/admin/growth': growthPage, '/admin/app': appPage, '/admin/players': playersPage, '/admin/player': playerPage, '/admin/money': moneyPage,
  '/admin/asks': asksPage, '/admin/reviews': reviewsPage, '/admin/fair': fairPage, '/admin/live': livePage, '/admin/day': dayPage, '/admin/health': healthPage };
// bookmarks of the old admin
const OLD = { people: '/players', audience: '/growth', sources: '/growth', days: '', reviews: '/reviews', watch: '/fair', premium: '/money', testers: '/app', app: '/app', asks: '/asks' };

export async function draw(path, q = {}, note = '') {
  const [p, h] = await Promise.all([PAGES[path](q), soft(read.home())]);
  return page({ ...p, said: note, online: realOnline(), asks: h ? h.refunds + h.reports : 0 });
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

  app.get('/admin/inbox', async (req, res) => {
    const h = await soft(read.home());
    res.redirect(302, h && !(h.refunds + h.reports) ? '/admin/reviews' : '/admin/asks');
  });
  for (const path of Object.keys(PAGES)) {
    app.get(path, async (req, res) => {
      if (!dbEnabled) return res.send('DB is off');
      if (path === '/admin' && Object.hasOwn(OLD, req.query.view)) return res.redirect(302, '/admin' + OLD[req.query.view]);
      const q = Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, typeof v === 'string' ? v : '']));
      const ok = Object.hasOwn(SAID, q.ok) && SAID[q.ok], no = Object.hasOwn(SORRY_SAID, q.no) && SORRY_SAID[q.no];
      try { res.send(await draw(path, q, ok ? `<div class="done" role="status">✓ ${ok}</div>` : no ? `<div class="done no" role="alert">${no}</div>` : '')); }
      catch (e) {
        console.error(`[admin] ${path}: ${e.stack}`);
        res.status(500).send(page({ title: 'Ошибка', tab: '', body: head('Страница сломалась') + card('Я записал ошибку в журнал сервера. Остальные страницы работают.'), online: realOnline() }));
      }
    });
  }
  // addresses of the old admin
  app.get('/admin/v', (req, res) => res.redirect(302, personUrl('d:' + String(req.query.d || ''))));
  app.use('/admin', (req, res) => res.redirect(302, '/admin'));
  if (key && dbEnabled) setTimeout(() => { if (!isDraining()) selfCheck(); }, 90_000).unref?.();
}

/* After every start the admin opens each of its pages for itself and says in
   the log whether they are whole. Names of pages only: what is on them is
   about people. */
export async function selfCheck() {
  const t0 = Date.now(), bad = [], some = await soft(read.people('week', '', 0)), q = { w: some?.[0]?.who || '' };
  for (const path of Object.keys(PAGES)) {
    try {
      const html = await draw(path, q), text = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ');
      const odd = /undefined|NaN|\[object Object\]|Invalid Date/.exec(text.replace(/<div class="say[\s\S]*?<\/div>/g, ' '));
      if (odd) bad.push(`${path}: ${odd[0]}`);
      const gone = [...text.matchAll(/Не получилось загрузить: ([^.<]+)/g)].map(x => x[1]);
      if (gone.length) bad.push(`${path}: no data for ${gone.join(', ')}`);
    } catch (e) { bad.push(`${path}: ${e.message}`); }
  }
  console.log(bad.length ? `[admin] self-check found: ${bad.join(' | ')}` : `[admin] self-check ok: ${Object.keys(PAGES).length} pages, ${Date.now() - t0} ms`);
  return bad;
}
