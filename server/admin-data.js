/* ---------- what the admin knows ----------
   The numbers come added up from the database (db/schema.sql, "the owner's
   admin") and are kept here for minutes, so opening pages costs it next to
   nothing. The second half turns numbers into plain words: better or worse
   than yesterday, why, and what is waiting. Those parts touch nothing outside
   and are tested in test/admin.mjs. */
import { supa, mskDay } from './db.js';
import { COUNTRIES } from './cup.js';

/* ---------- days, all of them Moscow's ---------- */
export const DAY = 86400e3;
export const today = () => mskDay();
export const dayAdd = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
export const dayList = (from, to) => { const out = []; for (let d = from; d <= to; d = dayAdd(d, 1)) out.push(d); return out; };
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WEEK = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const WEEK_FULL = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const at = (d) => new Date(d + 'T00:00:00Z');
export const dayName = (d) => `${at(d).getUTCDate()} ${MONTHS[at(d).getUTCMonth()]}`;
export const weekDay = (d) => WEEK[at(d).getUTCDay()];
export const dayFull = (d) => `${WEEK_FULL[at(d).getUTCDay()]}, ${dayName(d)}`;
export const dayShort = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const msk = (t) => new Date(new Date(t).getTime() + 3 * 3600e3).toISOString();
export const dayOf = (t) => msk(t).slice(0, 10);
export const clock = (t) => msk(t).slice(11, 16);
export const stamp = (t) => t ? `${dayShort(dayOf(t))} ${clock(t)}` : '—';

/* ---------- words ---------- */
export const num = (n) => Math.round(Number(n) || 0).toLocaleString('ru-RU');
export const pl = (n, one, few, many) => {
  const a = Math.abs(Math.round(n)) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
};
export const count = (n, ...w) => `${num(n)} ${pl(n, ...w)}`;
export const span = (ms) => {
  const m = Math.max(0, Math.round(ms / 60e3)), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d} д ${h % 24} ч` : h ? `${h} ч${m % 60 ? ` ${m % 60} мин` : ''}` : `${m} мин`;
};
export const ago = (t, now = Date.now()) => {
  if (!t) return 'никогда';
  const m = Math.floor((now - new Date(t).getTime()) / 60e3);
  if (m < 2) return 'только что';
  if (m < 60) return `${m} мин назад`;
  if (m < 24 * 60) return `${Math.floor(m / 60)} ч назад`;
  const d = Math.floor(m / 1440);
  return d < 31 ? `${count(d, 'день', 'дня', 'дней')} назад` : dayShort(dayOf(t)) + '.' + dayOf(t).slice(2, 4);
};
// per cent of change, or nothing when there was nothing to compare with: it
// decides which words to use and is never shown, the owner is told in people
export const change = (now, was) => was > 0 ? Math.round(100 * (now - was) / was) : null;
const of100 = (part, all) => all ? Math.round(100 * part / all) : 0;

/* ---------- countries ----------
   A browser tells its time zone, not its country. Which zones belong to which
   country is already known to the runtime, so nothing is listed by hand. */
const zones = new Map();
for (const c of COUNTRIES) {
  try {
    const l = new Intl.Locale('und-' + c);
    for (const z of l.getTimeZones?.() ?? l.timeZones ?? []) if (!zones.has(z)) zones.set(z, c);
  } catch { /* an old runtime: the city's name is shown instead */ }
}
const regions = new Intl.DisplayNames(['ru'], { type: 'region' });
const codes = new Map();
export function codeOf(tz) {
  if (!tz) return null;
  if (codes.has(tz)) return codes.get(tz);
  let c = zones.get(tz) || null;
  if (!c) try { c = zones.get(new Intl.DateTimeFormat('en', { timeZone: tz }).resolvedOptions().timeZone) || null; } catch { /* not a zone */ }
  if (codes.size > 2000) codes.clear();
  codes.set(tz, c);
  return c;
}
const flag = (c) => String.fromCodePoint(...[...c].map(x => 0x1F1A5 + x.charCodeAt(0)));
export const countryName = (c) => !c ? '' : `${flag(c)} ${c === 'US' ? 'США' : c === 'MM' ? 'Мьянма' : regions.of(c)}`;
export const country = (tz) => {
  const c = codeOf(tz);
  if (c) return countryName(c);
  return !tz || /^(UTC|Etc|GMT|[+-])/.test(tz) ? 'страна неизвестна' : tz.split('/').pop().replace(/_/g, ' ');
};

/* ---------- where players come from ---------- */
export const DOORS = {
  instagram: 'Instagram', google: 'Поиск Google', direct: 'Сами или по ссылке друга', app: 'Приложение', facebook: 'Facebook',
  tiktok: 'TikTok', search: 'Яндекс и другой поиск', other: 'Другие сайты', none: 'Неизвестно',
};

/* ---------- memory ----------
   One question at a time for each thing. Past its time the old answer is still
   given at once while a new one is fetched behind it, unless it is too old. */
const kept = new Map();
export async function keep(key, seconds, load, late = 0) {
  const hit = kept.get(key), age = hit ? Date.now() - hit.at : Infinity;
  if (hit?.at && age < seconds * 1e3) return hit.value;
  const e = hit || { at: 0, value: null, wait: null };
  if (!e.wait) {
    e.wait = load().then((v) => { e.value = v; e.at = Date.now(); return v; }).finally(() => { e.wait = null; });
    kept.set(key, e);
    if (kept.size > 300) for (const [k, v] of kept) if (!v.wait && Date.now() - v.at > 600e3) kept.delete(k);
  }
  if (e.at && age < (seconds + late) * 1e3) { e.wait.catch(() => {}); return e.value; }
  return e.wait;
}
export const forget = (...start) => { for (const k of kept.keys()) if (!start.length || start.some(s => k.startsWith(s))) kept.delete(k); };

async function ask(fn, args = {}) {
  const { data, error } = await supa.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
}
const perDay = async (from, to) => (await ask('admin_days', { from_day: from, to_day: to }))
  .map(r => ({ d: new Date(r.bucket * DAY).toISOString().slice(0, 10), people: Number(r.people), games: Number(r.games) }));
async function reviews(show, off, lim) {
  let q = supa.from('reviews').select('id, nick, stars, body, lang, hidden, reply, created_at, user_id, device_id');
  if (show === 'hidden') q = q.eq('hidden', true);
  if (show === 'bad' || show === 'good') {
    q = (show === 'bad' ? q.lte('stars', 3) : q.gte('stars', 4)).is('reply', null).eq('hidden', false)
      .not('body', 'is', null).neq('body', '').gte('created_at', new Date(Date.now() - 30 * DAY).toISOString());
  }
  const { data, error } = await q.order('created_at', { ascending: false }).range(off, off + lim - 1);
  if (error) throw new Error('reviews: ' + error.message);
  return data;
}
const WEEKS8 = 56;
export const read = {
  home: () => keep('home', 45, () => ask('admin_home')),
  growth: () => keep('growth', 600, () => ask('admin_growth', { from_day: dayAdd(today(), -WEEKS8 - 1) }), 1800),
  days: () => keep('days', 300, () => perDay(dayAdd(today(), -WEEKS8), today()), 600),
  totals: () => keep('totals', 3600, async () => (await ask('admin_totals'))[0], 7200),
  app: () => keep('app', 300, () => ask('admin_app', { from_day: dayAdd(today(), -WEEKS8) }), 600),
  places: (days) => keep('places' + days, 900, () => ask('admin_places', { days }), 1800),
  people: (kind, q, off, lim = 50) => keep(`people|${kind}|${off}|${lim}|${q}`, 60, () => ask('admin_people', { kind, q, lim, off })),
  person: (who) => keep('person|' + who, 15, () => ask('admin_person', { who })),
  money: () => keep('money', 120, () => ask('admin_money', { from_day: dayAdd(today(), -WEEKS8) })),
  /* Does lava.top get through to us by itself? It signs its calls with a key,
     and the ones with a wrong key are turned away (premium_hooks). True when
     the last call we know of was turned away. */
  knock: () => keep('knock', 600, async () => {
    const last = (q) => q.order('id', { ascending: false }).limit(1), hooks = () => supa.from('premium_hooks').select('id');
    const [bad, good] = await Promise.all([last(hooks().like('reason', 'bad_secret%')), last(hooks().eq('reason', 'accepted'))]);
    if (bad.error || good.error) throw new Error('premium_hooks: ' + (bad.error || good.error).message);
    return (bad.data[0]?.id || 0) > (good.data[0]?.id || 0);
  }, 1800),
  asks: () => keep('asks', 20, () => ask('admin_asks')),
  heavy: () => keep('heavy', 600, () => ask('admin_heavy'), 1800),
  health: () => keep('health', 300, async () => ({ ...await ask('admin_health'), asked: Date.now() }), 600),
  reviews: (show, off, lim) => keep(`reviews|${show}|${off}`, 60, () => reviews(show, off, lim)),
  review: (id) => keep('reviews|one|' + id, 15, async () => {
    const { data, error } = await supa.from('reviews').select('id, nick, stars, body, lang, hidden, reply, created_at, user_id, device_id').eq('id', id).limit(1);
    if (error) throw new Error('reviews: ' + error.message);
    return data[0] || null;
  }),
  stars: () => keep('stars', 300, () => ask('review_stats')),
};

/* ---------- sums over the growth rows ({d, s, n, p, r, b1, b7}) ---------- */
export const total = (rows, from, to, door = null) => {
  const t = { n: 0, p: 0, r: 0, b1: 0, b7: 0 };
  for (const x of rows) if (x.d >= from && x.d <= to && (!door || x.s === door)) for (const k in t) t[k] += x[k];
  return t;
};
// the last `n` full days and the `n` before them; today is not over and stays out
export const windows = (n, day = today()) => ({ from: dayAdd(day, -n), to: dayAdd(day, -1), from0: dayAdd(day, -2 * n), to0: dayAdd(day, -n - 1) });

/* First launches of the app a day, this week and the one before. Counting began
   in the middle of a day (12 Dec 2026), so that day and those before it are
   left out, and fewer than three days to compare with are no comparison. */
export function launches(app, day = today()) {
  const w = windows(7, day), first = app?.days?.[0]?.d, on = new Map((app?.days || []).map(x => [x.d, x.n]));
  const avg = (from, to) => { const l = first ? dayList(from, to).filter(d => d > first) : []; return l.length < 3 ? null : l.reduce((s, d) => s + (on.get(d) || 0), 0) / l.length; };
  return { now: avg(w.from, w.to), was: avg(w.from0, w.to0) };
}

/* Of a hundred new players, how many came back. A day counts only when its
   answer is complete: the next day must be over, and for the week all seven. */
export function staying(rows, day = today(), door = null) {
  const a = total(rows, dayAdd(day, -29), dayAdd(day, -2), door), b = total(rows, dayAdd(day, -35), dayAdd(day, -8), door);
  return { people: a.n, played: of100(a.p, a.n), joined: of100(a.r, a.n), next: of100(a.b1, a.n), week: of100(b.b7, b.n) };
}

/* ---------- today in one line ----------
   What the owner reads first. A trouble comes before any number; less than
   thirty people by this minute yesterday is too few to compare with. */
export function verdict(home, trouble = '') {
  if (trouble) return { tone: 'down', title: 'Есть поломка', text: trouble };
  if (!home) return { tone: 'flat', title: 'Цифры не загрузились', text: 'База не ответила. Обнови страницу через минуту.' };
  const a = home.people, b = home.people0, c = change(a, b), more = `Сегодня на ${num(Math.abs(a - b))} ${a > b ? 'больше' : 'меньше'}.`;
  if (b < 30) return { tone: 'flat', title: 'День только начался', text: 'Сравнивать со вчера ещё рано.' };
  const was = `Вчера в это же время было ${num(b)}.`;
  if (c >= 5) return { tone: 'up', title: 'Лучше, чем вчера', text: `${was} ${more}` };
  if (c <= -5) return { tone: 'down', title: 'Хуже, чем вчера', text: `${was} ${more}` };
  return { tone: 'ok', title: 'Так же, как вчера', text: was };
}

/* ---------- the week, in sentences ----------
   Worst news first, four at the most. A change under ten per cent is a quiet
   week and is said as such. */
export function week({ growth, app, money, gaps = [], day = today() }) {
  const out = [], w = windows(7, day), from = (s) => DOORS[s].replace(/^С/, 'с').replace(/^П/, 'п').replace(/^Д/, 'д').replace(/^Н/, 'н');
  for (const g of gaps) {
    const ms = new Date(g.to) - new Date(g.from);
    if (ms < 30 * 60e3) continue;
    const a = dayOf(g.from), b = dayOf(g.to);
    out.push({ tone: 'down', rank: 100, href: '/admin/health', title: `Игра не работала ${span(ms)}`,
      text: `${dayName(a)} с ${clock(g.from)} до ${a === b ? '' : dayName(b) + ' '}${clock(g.to)}. Поэтому людей за неделю меньше.` });
  }
  if (growth?.length) {
    const a = total(growth, w.from, w.to).n, b = total(growth, w.from0, w.to0).n, c = change(a, b);
    if (c !== null) {
      const moved = Object.keys(DOORS).filter(s => s !== 'none').map((s) => {
        const x = total(growth, w.from, w.to, s).n, y = total(growth, w.from0, w.to0, s).n;
        return { s, x, y, diff: x - y };
      }).sort((x, y) => c < 0 ? x.diff - y.diff : y.diff - x.diff)[0];
      const why = Math.abs(moved.diff) >= Math.abs(a - b) * 0.25 ? ` Больше всего ${c < 0 ? 'убавилось' : 'прибавилось'} здесь: ${from(moved.s)}, ${num(moved.x)} вместо ${num(moved.y)}.` : '';
      const help = c < 0 && why && ['instagram', 'tiktok', 'facebook'].includes(moved.s) ? ' Поможет новый ролик.' : '';
      out.push(Math.abs(c) < 10
        ? { tone: 'ok', rank: 40, href: '/admin/number?k=fresh', title: 'Новых людей столько же', text: `За неделю пришли ${num(a)}, неделей раньше ${num(b)}.` }
        : { tone: c < 0 ? 'down' : 'up', rank: c < 0 ? 90 : 60, href: '/admin/number?k=fresh', title: `Новых людей стало ${c < 0 ? 'меньше' : 'больше'}`,
          text: `За неделю пришли ${num(a)}, неделей раньше ${num(b)}.${why}${help}` });
    }
  }
  const l = launches(app, day), lc = l.now !== null && l.was >= 10 ? change(l.now, l.was) : null;
  if (lc !== null && Math.abs(lc) >= 10) {
    out.push({ tone: lc < 0 ? 'down' : 'up', rank: lc < 0 ? 80 : 55, href: '/admin/number?k=app', title: `Приложение скачивают ${lc < 0 ? 'реже' : 'чаще'}`,
      text: `Сейчас в день ${num(l.now)}, неделей раньше было ${num(l.was)}.` });
  }
  if (money?.days) {
    const mine = money.days.filter(x => x.d >= w.from && x.d <= w.to);
    const opened = mine.reduce((s, x) => s + x.opened, 0), paid = mine.reduce((s, x) => s + x.paid, 0);
    if (paid) out.push({ tone: 'up', rank: 65, href: '/admin/money', title: `Premium купили ${count(paid, 'раз', 'раза', 'раз')}`, text: `За неделю оплату открывали ${count(opened, 'раз', 'раза', 'раз')}.` });
    else if (opened >= 5) out.push({ tone: 'flat', rank: 60, href: '/admin/money', title: 'Premium смотрят, но не покупают', text: `За неделю оплату открывали ${count(opened, 'раз', 'раза', 'раз')}, никто не купил.` });
  }
  if (growth?.length) {
    const all = Object.keys(DOORS).filter(s => s !== 'none').map(s => ({ s, ...staying(growth, day, s) })).filter(x => x.people >= 100).sort((a, b) => b.next - a.next);
    const best = all[0], worst = all.at(-1);
    if (best && worst && best.next >= worst.next + 5) {
      out.push({ tone: 'ok', rank: 45, href: '/admin/number?k=fresh', title: best.s === 'app' ? 'Кто скачал приложение, тот остаётся' : `Лучше всех остаются: ${from(best.s)}`,
        text: `Из 100 новых людей назавтра возвращаются ${num(best.next)}. Хуже всего: ${from(worst.s)}, только ${num(worst.next)}.` });
    }
  }
  return out.sort((a, b) => b.rank - a.rank).slice(0, 4);
}

/* ---------- what is waiting for the owner ----------
   Only what needs a decision or a hand. Good reviews and players who play too
   much can wait: they are on their own pages, not here. */
export function todos({ home = {}, money = {}, knock = false, refundDays = 14 }) {
  const out = [], add = (o) => out.push(o);
  if (home.refunds) add({ icon: 'back', color: 'red', n: home.refunds, href: '/admin/letters', title: 'Вернуть деньги игроку', text: `Успей до ${dayName(dayOf(new Date(home.refund_at).getTime() + refundDays * DAY))}` });
  if (money.late?.length) add({ icon: 'stop', color: 'red', n: money.late.length, href: '/admin/money', title: 'Отменить подписку в lava.top', text: 'Игрок отказался, а lava.top ещё спишет деньги' });
  if (home.reports) add({ icon: 'flag', color: 'orange', n: home.reports, href: '/admin/letters', title: 'Разобрать жалобы', text: 'Посмотри и нажми одну кнопку' });
  if (home.bad) add({ icon: 'star', color: 'yellow', n: home.bad, href: '/admin/letters?show=bad', title: 'Ответить на плохие отзывы', text: 'Готовый ответ уже написан' });
  if (knock) add({ icon: 'card', color: 'blue', n: '', href: '/admin/money#fix', title: 'Починить оплату', text: 'Premium приходит с опозданием, до 10 минут' });
  return out;
}

/* What does not work right now, in a few words, or nothing. */
export function troubles({ bots, uptime, sync, held = 0, health = null }) {
  const b = botTrouble(bots, uptime), out = [];
  if (b) out.push({ what: 'bots', text: 'Боты не играют: ' + b + '.' });
  if (sync?.at && sync.ok === false) out.push({ what: 'pay', text: 'Оплата: lava.top не отвечает.' });
  // a quiet quarter of an hour does not happen here: the log gets a line every few seconds
  if (held > 5000 || (health?.last && health.asked - new Date(health.last) > 15 * 60e3)) out.push({ what: 'base', text: 'База не записывает партии.' });
  return out;
}
export function botTrouble(b, uptime) {
  if (!b.ready) return uptime < 120 ? '' : 'не запустились';
  if (b.awake === 0) return 'ни одного за столом' + (b.lastError ? ` (${String(b.lastError).slice(0, 80)})` : '');
  if (b.idle === 0) return 'свободных нет';
  if (uptime > 900 && b.gamesSinceBoot === 0) return 'ни одной партии после запуска';
  if (b.waitingTooLong > 5) return `${b.waitingTooLong} застряли`;
  return '';
}
