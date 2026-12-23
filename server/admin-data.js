/* ---------- what the admin knows ----------
   The numbers come added up from the database (db/schema.sql, "the owner's
   admin") and are kept here for minutes, so opening pages costs it next to
   nothing. The second half turns numbers into sentences: the owner asked for a
   page that says what is going on, not for a page of digits. Those parts touch
   nothing outside and are tested in test/admin.mjs. */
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
export const dayWeek = (d) => `${WEEK[at(d).getUTCDay()]}, ${dayName(d)}`;
export const dayFull = (d) => `${WEEK_FULL[at(d).getUTCDay()]}, ${dayName(d)}`;
export const dayShort = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const msk = (t) => new Date(new Date(t).getTime() + 3 * 3600e3).toISOString();
export const dayOf = (t) => msk(t).slice(0, 10);
export const clock = (t) => msk(t).slice(11, 16);
export const stamp = (t) => t ? `${dayShort(dayOf(t))} ${clock(t)}` : '—';
export const startOf = (d) => new Date(Date.parse(d + 'T00:00:00Z') - 3 * 3600e3).toISOString();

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
// per cent of change, or nothing when there was nothing to compare with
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
  instagram: 'Instagram', google: 'Google', direct: 'Напрямую', app: 'Приложение', facebook: 'Facebook',
  tiktok: 'TikTok', search: 'Другие поисковики', other: 'Другие сайты', none: 'Не записано',
};
export const DOOR_WHAT = {
  direct: 'набрали адрес, открыли закладку или ссылку от друга', app: 'начали сразу в приложении из Google Play',
  search: 'Яндекс, Bing, Brave, DuckDuckGo и другие',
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
  between: (from, to) => keep(`between|${from}|${to}`, 300, () => perDay(from, to), 600),
  totals: () => keep('totals', 3600, async () => (await ask('admin_totals'))[0], 7200),
  app: () => keep('app', 300, () => ask('admin_app', { from_day: dayAdd(today(), -WEEKS8) }), 600),
  places: (days) => keep('places' + days, 900, () => ask('admin_places', { days }), 1800),
  invites: () => keep('invites', 1800, () => ask('admin_invites'), 3600),
  levels: (mins) => keep('levels', 3600, () => ask('admin_levels', { mins }), 7200),
  sites: () => keep('sites', 1800, () => ask('admin_sites', { from_day: dayAdd(today(), -28) }), 3600),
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
  health: () => keep('health', 300, () => ask('admin_health'), 600),
  reviews: (show, off, lim) => keep(`reviews|${show}|${off}`, 60, () => reviews(show, off, lim)),
  stars: () => keep('stars', 300, () => ask('review_stats')),
  hours: (d) => keep('hours|' + d, d === today() ? 60 : 3600, () => ask('admin_buckets', {
    from_ts: startOf(d), to_ts: startOf(dayAdd(d, 1)), bucket_secs: 3600, offset_secs: 10800 })),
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

/* ---------- what is going on, in sentences ----------
   Worst news first, five at the most. A change under ten per cent is a quiet
   week and is said as such. */
export function signals({ growth, days, app, money, gaps = [], day = today() }) {
  const out = [], w = windows(7, day);
  for (const g of gaps) {
    const ms = new Date(g.to) - new Date(g.from);
    if (ms < 30 * 60e3) continue;
    const a = dayOf(g.from), b = dayOf(g.to);
    out.push({ tone: 'warn', rank: 100, title: `Сайт не работал ${span(ms)}`, href: '/admin/health',
      text: `${dayName(a)} с ${clock(g.from)} до ${a === b ? '' : dayName(b) + ' '}${clock(g.to)}. Поэтому цифры за этот день и за неделю ниже обычных.` });
  }
  if (growth?.length) {
    const a = total(growth, w.from, w.to), b = total(growth, w.from0, w.to0), c = change(a.n, b.n);
    if (c !== null) {
      const moved = Object.keys(DOORS).map((s) => {
        const x = total(growth, w.from, w.to, s).n, y = total(growth, w.from0, w.to0, s).n;
        return { s, x, y, diff: x - y };
      }).sort((x, y) => c < 0 ? x.diff - y.diff : y.diff - x.diff)[0];
      const why = Math.abs(moved.diff) >= Math.abs(a.n - b.n) * 0.25
        ? ` Сильнее всего ${c < 0 ? 'просел' : 'вырос'} источник «${DOORS[moved.s]}»: ${num(moved.x)}, было ${num(moved.y)}.` : '';
      const help = c < 0 && ['instagram', 'tiktok', 'facebook'].includes(moved.s) && why ? ' Люди оттуда приходят в первые дни после нового ролика.' : '';
      out.push(Math.abs(c) < 10
        ? { tone: 'flat', rank: 40, href: '/admin/growth', title: 'Новых игроков столько же, сколько неделей раньше', text: `За 7 дней пришли ${num(a.n)}, неделей раньше ${num(b.n)}.` }
        : { tone: c < 0 ? 'down' : 'up', rank: c < 0 ? 90 : 60, href: '/admin/growth',
          title: `Новых игроков стало ${c < 0 ? 'меньше' : 'больше'} на ${Math.abs(c)}%`,
          text: `За 7 дней пришли ${num(a.n)}, неделей раньше ${num(b.n)}.${why}${help}` });
    }
  }
  const l = launches(app, day), lc = l.now !== null && l.was >= 10 ? change(l.now, l.was) : null;
  if (lc !== null && Math.abs(lc) >= 10) {
    out.push({ tone: lc < 0 ? 'down' : 'up', rank: lc < 0 ? 80 : 55, href: '/admin/app',
      title: `Приложение ставят ${lc < 0 ? 'реже' : 'чаще'}: ${lc < 0 ? '−' : '+'}${Math.abs(lc)}%`,
      text: `В день его впервые открывают ${count(l.now, 'человек', 'человека', 'человек')}, неделей раньше ${num(l.was)}.` });
  }
  if (days?.length) {
    const t = (from, to) => { const r = days.filter(x => x.d >= from && x.d <= to); return r.length ? r.reduce((s, x) => s + x.people, 0) / r.length : 0; };
    const a = t(w.from, w.to), b = t(w.from0, w.to0), c = change(a, b);
    if (c !== null && Math.abs(c) >= 10) {
      out.push({ tone: c < 0 ? 'down' : 'up', rank: c < 0 ? 70 : 50, href: '/admin/growth',
        title: `В день заходят ${c < 0 ? 'меньше' : 'больше'} людей: ${c < 0 ? '−' : '+'}${Math.abs(c)}%`,
        text: `В среднем ${num(a)} в день за неделю, неделей раньше ${num(b)}.` });
    }
  }
  if (money?.days) {
    const mine = money.days.filter(x => x.d >= w.from && x.d <= w.to);
    const opened = mine.reduce((s, x) => s + x.opened, 0), paid = mine.reduce((s, x) => s + x.paid, 0);
    if (opened >= 5 || paid) {
      out.push(paid
        ? { tone: 'up', rank: 65, href: '/admin/money', title: `Premium купили ${count(paid, 'раз', 'раза', 'раз')} за неделю`, text: `Страницу оплаты открыли ${count(opened, 'раз', 'раза', 'раз')}.` }
        : { tone: 'warn', rank: 60, href: '/admin/money', title: 'Premium смотрят, но не покупают',
          text: `За 7 дней страницу оплаты открыли ${count(opened, 'раз', 'раза', 'раз')}, оплат нет.` });
    }
  }
  if (growth?.length) {
    const all = Object.keys(DOORS).filter(s => s !== 'none').map(s => ({ s, ...staying(growth, day, s) })).filter(x => x.people >= 100).sort((a, b) => b.next - a.next);
    const best = all[0], worst = all.at(-1);
    if (best && worst && best.next >= worst.next + 5) {
      out.push({ tone: 'ok', rank: 45, href: '/admin/growth',
        title: best.s === 'app' ? 'Лучше всего остаются те, кто начал в приложении' : `Лучше всего остаются из источника «${DOORS[best.s]}»`,
        text: `На следующий день возвращаются ${num(best.next)} из 100. Хуже всего — «${DOORS[worst.s]}»: ${num(worst.next)} из 100.` });
    }
  }
  return out.sort((a, b) => b.rank - a.rank).slice(0, 6);
}

/* ---------- what is waiting for the owner ---------- */
export function todos({ home = {}, heavy = {}, money = {}, bots = '', sync = null, knock = false, refundDays = 14 }) {
  const out = [], add = (o) => out.push(o);
  if (home.refunds) {
    const till = dayOf(new Date(home.refund_at).getTime() + refundDays * DAY);
    add({ icon: '💸', tone: 'bad', n: home.refunds, href: '/admin/asks', title: 'Вернуть деньги за Premium', text: `первую заявку — до ${dayName(till)}` });
  }
  if (money.late?.length) add({ icon: '✋', tone: 'bad', n: money.late.length, href: '/admin/money', title: 'Отменить подписку в lava.top вручную', text: 'игрок выключил автопродление, а lava.top не отменила' });
  if (bots) add({ icon: '🤖', tone: 'bad', n: '!', href: '/admin/health', title: 'Боты', text: bots });
  if (sync && sync.at && sync.ok === false) add({ icon: '💳', tone: 'bad', n: '!', href: '/admin/health', title: 'lava.top не отвечает', text: 'новые оплаты пока не видны, проверка повторится сама' });
  if (knock) add({ icon: '🔑', tone: 'warn', n: '!', href: '/admin/money', title: 'lava.top не может достучаться до игры', text: 'Premium после оплаты приходит с опозданием до 10 минут. Как исправить — внутри' });
  if (home.reports) add({ icon: '🚩', tone: 'warn', n: home.reports, href: '/admin/asks', title: 'Жалобы игроков', text: 'посмотреть и решить' });
  if (home.bad) add({ icon: '😕', tone: 'warn', n: home.bad, href: '/admin/reviews?show=bad', title: 'Плохие отзывы без ответа', text: '1–3 звезды, за 30 дней' });
  if (home.reviews - home.bad > 0) add({ icon: '💬', tone: 'flat', n: home.reviews - home.bad, href: '/admin/reviews', title: 'Хорошие отзывы без ответа', text: '4–5 звёзд, за 30 дней' });
  const odd = (heavy.many || []).filter(x => !x.off).length;
  if (odd) add({ icon: '🕵️', tone: 'flat', n: odd, href: '/admin/fair', title: 'Играют подозрительно много', text: '150 партий в день и больше' });
  return out;
}

// what is wrong with the bots, or nothing
export function botTrouble(b, uptime) {
  if (!b.ready) return 'не запустились';
  if (b.lastError) return 'сбой в лобби: ' + String(b.lastError).slice(0, 120);
  if (b.awake === 0) return 'ни одного за столом';
  if (b.idle === 0) return 'свободных нет, новых партий с ботами не будет';
  if (uptime > 900 && b.gamesSinceBoot === 0) return 'ни одной партии после запуска сервера';
  if (b.waitingTooLong > 5) return `${b.waitingTooLong} застряли в комнатах`;
  return '';
}
