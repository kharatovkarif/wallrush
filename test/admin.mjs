// The owner's admin: what it concludes from the numbers, and that every page
// is whole and safe with the worst a player can type (server/admin*.js)
import assert from 'node:assert';
import { answers, EVIL, UID } from './admin-rows.mjs';
Object.assign(process.env, { SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_SERVICE_KEY: 'eyJ0ZXN0' });
let down = new Set(), asked = [];
globalThis.fetch = async (u) => {
  const at = new URL(typeof u === 'string' ? u : u.url || u), name = at.pathname.split('/').pop(), a = answers[name];
  asked.push(name);
  const json = (code, o) => new Response(JSON.stringify(o), { status: code, headers: { 'content-type': 'application/json' } });
  return down.has(name) ? json(500, { message: 'down' }) : json(200, typeof a === 'function' ? a(at.search) : a ?? []);
};
const D = await import('../server/admin-data.js');
const { PAGES, draw, selfCheck } = await import('../server/admin.js');
const { chart } = await import('../server/admin-ui.js');

// ---- words and days
assert.equal(D.count(1, 'день', 'дня', 'дней'), '1 день'); assert.equal(D.count(22, 'день', 'дня', 'дней'), '22 дня'); assert.equal(D.count(112, 'день', 'дня', 'дней'), '112 дней');
assert.equal(D.span(15.6 * 3600e3), '15 ч 36 мин'); assert.equal(D.dayFull('2026-12-23'), 'среда, 23 декабря');
assert.equal(D.dayOf('2026-12-22T21:30:00Z'), '2026-12-23', 'a Moscow day'); assert.equal(D.startOf('2026-12-23'), '2026-12-22T21:00:00.000Z');
assert.equal(D.dayAdd('2026-12-31', 1), '2027-01-01'); assert.equal(D.dayList('2026-12-30', '2027-01-02').length, 4);
assert.equal(D.change(50, 0), null, 'nothing to compare with'); assert.equal(D.change(75, 100), -25);
assert.match(D.country('Asia/Calcutta'), /Индия/); assert.match(D.country('Europe/Kyiv'), /Украина/); assert.equal(D.country('Etc/GMT+6'), 'страна неизвестна'); assert.equal(D.country(null), 'страна неизвестна');

// ---- what it says about the week
const day = D.today(), g = answers.admin_growth, days = answers.admin_days.map(r => ({ d: new Date(r.bucket * 86400e3).toISOString().slice(0, 10), people: r.people, games: r.games }));
const say = D.signals({ growth: g, days, app: answers.admin_app, money: answers.admin_money, gaps: answers.admin_health.gaps, day });
const has = (re) => say.find(s => re.test(s.title + ' ' + s.text));
assert.match(say[0].title, /Сайт не работал 14 ч 24 мин/, 'an outage comes first');
assert(has(/меньше на 20%.*2\s800.*3\s500.*Instagram.*350, было 1\s050.*ролика/s), JSON.stringify(say));
assert(has(/Приложение ставят реже/)); assert(has(/Premium смотрят, но не покупают/)); assert(has(/остаются те, кто начал в приложении.*42 из 100.*«Instagram»: 9 из 100/s));
const calm = D.signals({ growth: g.map(x => ({ ...x, n: 100, b1: 10, b7: 12 })), days: days.map(x => ({ ...x, people: 2000 })), app: null, money: { days: [] }, day });
assert.deepEqual(calm.map(s => s.tone), ['flat'], 'a quiet week is one calm line');
assert.deepEqual(D.signals({ day }), [], 'no numbers, no claims');
// a day whose tomorrow is not over is not counted as "did not come back"
const fresh = [{ d: day, s: 'app', n: 100, p: 0, r: 0, b1: 0, b7: 0 }, { d: D.dayAdd(day, -1), s: 'app', n: 100, p: 0, r: 0, b1: 0, b7: 0 }, { d: D.dayAdd(day, -2), s: 'app', n: 10, p: 9, r: 1, b1: 4, b7: 0 }];
assert.equal(D.staying(fresh, day).people, 10); assert.equal(D.staying(fresh, day).next, 40);
// counting that began mid-week is compared by whole days only
const began = { days: [{ d: D.dayAdd(day, -11), n: 5 }, ...Array.from({ length: 10 }, (_, i) => ({ d: D.dayAdd(day, i - 10), n: 100 }))] };
assert.deepEqual(D.launches(began, day), { now: 100, was: 100 }); assert.equal(D.launches({ days: began.days.slice(-8) }, day).was, null);
const jobs = D.todos({ home: answers.admin_home, heavy: answers.admin_heavy, money: answers.admin_money, bots: 'сбой', sync: { at: 1, ok: false }, refundDays: 14 });
assert.deepEqual(jobs.map(j => j.n), [1, 1, '!', '!', 2, 2, 3, 1]); assert.match(jobs[0].text, new RegExp(D.dayName(D.dayAdd(D.dayOf(answers.admin_home.refund_at), 14))));
assert.deepEqual(D.todos({}), []); assert.match(D.todos({ knock: await D.read.knock() })[0].title, /lava\.top не может достучаться/);
assert.equal(D.botTrouble({ ready: true, awake: 5, idle: 2, gamesSinceBoot: 9, waitingTooLong: 0 }, 5000), ''); assert(D.botTrouble({ ready: true, awake: 0 }, 1));

// ---- memory: one question at a time, the old answer while a new one is fetched, a failure is not kept
let n = 0; const slow = () => new Promise(r => setTimeout(() => r(++n), 20));
assert.deepEqual(await Promise.all([D.keep('t', 60, slow), D.keep('t', 60, slow)]), [1, 1]);
D.forget('t'); assert.equal(await D.keep('t', 0, slow, 60), 2); assert.equal(await D.keep('t', 0, slow, 60), 2, 'the old one at once'); await new Promise(r => setTimeout(r, 40)); assert.equal(await D.keep('t', 60, slow), 3);
await assert.rejects(D.keep('f', 60, () => Promise.reject(new Error('no')))); assert.equal(await D.keep('f', 60, async () => 'yes'), 'yes');

// ---- the pages
assert.deepEqual(await selfCheck(), []);
const who = 'u:' + UID, all = [...Object.keys(PAGES).map(p => [p, {}]), ['/admin/growth', { d: '28' }], ...['top', 'new', 'seen', 'acc', 'app', 'premium', 'off'].map(f => ['/admin/players', { f }]), ['/admin/players', { q: EVIL, p: '3' }],
  ['/admin/player', { w: who }], ['/admin/player', { w: EVIL }], ...['good', 'all', 'hidden', EVIL].map(show => ['/admin/reviews', { show }]), ['/admin/day', { d: D.dayAdd(day, -2) }], ['/admin/day', { d: '2026-02-31' }], ['/admin/day', { d: EVIL }]];
for (const [p, q] of all) {
  const html = await draw(p, q), text = html.replace(/<(script|style)>[\s\S]*?<\/\1>/g, '');
  assert(!/<img|onerror=alert\(1\)>/.test(html), `${p} ${JSON.stringify(q)}: somebody's words became a tag`);
  assert(!/undefined|NaN|\[object|Invalid Date|Infinity|Не получилось/.test(text), `${p} ${JSON.stringify(q)}: ${/.{40}(undefined|NaN|\[object|Invalid Date|Infinity|Не получилось).{40}/s.exec(text)?.[0]}`);
  assert.equal((html.match(/<script/g) || []).length, 1, 'only our own script');
  for (const t of ['div', 'a', 'span', 'form', 'details', 'b', 'small', 'p', 'table']) assert.equal((text.match(new RegExp(`<${t}[ >]`, 'g')) || []).length, (text.match(new RegExp(`</${t}>`, 'g')) || []).length, `${p}: <${t}> left open`);
  assert(!/<a [^>]*href="\/admin\/do/.test(html), 'nothing is changed by a link');
}
assert(!(await draw('/admin/money')).includes('onerror=alert(1)>')); assert.match(await draw('/admin/asks'), /Вернуть деньги за Premium[\s\S]*Деньги вернул[\s\S]*Жалоба на ник/);
assert.match(await draw('/admin/money'), /не достучалась/);
// a part without data says so and the rest of the page stands
D.forget(); down = new Set(['admin_places', 'admin_app']);
const quiet = console.error; console.error = () => {};
const half = await draw('/admin/growth'); assert.match(half, /Не получилось загрузить: страны/); assert.match(half, /Откуда приходят/);
assert.match(await draw('/admin'), /Игроков сегодня/); assert((await selfCheck()).some(x => /\/admin\/app: no data/.test(x)));
console.error = quiet; down.clear(); D.forget();
// opening the same pages again asks the database nothing
for (const p of Object.keys(PAGES)) await draw(p); asked = []; for (const p of Object.keys(PAGES)) await draw(p); assert.deepEqual(asked, []);
assert(chart({ days: ['2026-12-01'], sets: [{ label: 'a', unit: 'b', values: [1] }], name: EVIL }).includes('&lt;img'));
console.log('admin: all checks passed');
process.exit(0);
