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
const { bars, diff, face } = await import('../server/admin-ui.js');

// ---- words and days
assert.equal(D.count(1, 'день', 'дня', 'дней'), '1 день'); assert.equal(D.count(22, 'день', 'дня', 'дней'), '22 дня'); assert.equal(D.count(112, 'день', 'дня', 'дней'), '112 дней');
assert.equal(D.span(15.6 * 3600e3), '15 ч 36 мин'); assert.equal(D.dayFull('2026-12-23'), 'среда, 23 декабря');
assert.equal(D.dayOf('2026-12-22T21:30:00Z'), '2026-12-23', 'a Moscow day'); assert.equal(D.weekDay('2026-12-23'), 'ср');
assert.equal(D.dayAdd('2026-12-31', 1), '2027-01-01'); assert.equal(D.dayList('2026-12-30', '2027-01-02').length, 4);
assert.equal(D.change(50, 0), null, 'nothing to compare with'); assert.equal(D.change(75, 100), -25);
assert.match(D.country('Asia/Calcutta'), /Индия/); assert.match(D.country('Europe/Kyiv'), /Украина/); assert.equal(D.country('Etc/GMT+6'), 'страна неизвестна'); assert.equal(D.country(null), 'страна неизвестна');

// ---- today in one line
const v = (people, people0) => D.verdict({ people, people0 });
assert.deepEqual([v(120, 100).tone, v(80, 100).tone, v(103, 100).tone, v(5, 9).tone, D.verdict(null).tone], ['up', 'down', 'ok', 'flat', 'flat']);
assert.match(v(2521, 1919).text, /было 1\s919\. Сегодня на 602 больше/); assert.match(v(80, 100).text, /на 20 меньше/); assert.equal(D.verdict({ people: 9, people0: 1 }, 'Боты').title, 'Есть поломка');

// ---- what it says about the week
const day = D.today(), g = answers.admin_growth;
const say = D.week({ growth: g, app: answers.admin_app, money: answers.admin_money, gaps: answers.admin_health.gaps, day });
const has = (re) => say.find(s => re.test(s.title + ' ' + s.text));
assert.match(say[0].title, /Игра не работала 14 ч 24 мин/, 'an outage comes first'); assert(say.length <= 4);
assert(has(/стало меньше.*2\s800.*3\s500.*Instagram, 350 вместо 1\s050.*ролик/s), JSON.stringify(say));
assert(has(/Приложение скачивают реже/)); assert(has(/Premium смотрят, но не покупают/)); assert(!/%/.test(JSON.stringify(say)), 'no per cent');
const calm = D.week({ growth: g.map(x => ({ ...x, n: 100, b1: 10, b7: 12 })), app: null, money: { days: [] }, day });
assert.deepEqual(calm.map(s => s.tone), ['ok'], 'a quiet week is one calm line');
assert(D.week({ growth: g.map(x => ({ ...x, n: 100 })), day }).some(s => /Кто скачал приложение, тот остаётся/.test(s.title)));
assert.deepEqual(D.week({ day }), [], 'no numbers, no claims');
// a day whose tomorrow is not over is not counted as "did not come back"
const fresh = [{ d: day, s: 'app', n: 100, p: 0, r: 0, b1: 0, b7: 0 }, { d: D.dayAdd(day, -1), s: 'app', n: 100, p: 0, r: 0, b1: 0, b7: 0 }, { d: D.dayAdd(day, -2), s: 'app', n: 10, p: 9, r: 1, b1: 4, b7: 0 }];
assert.equal(D.staying(fresh, day).people, 10); assert.equal(D.staying(fresh, day).next, 40);
// counting that began mid-week is compared by whole days only
const began = { days: [{ d: D.dayAdd(day, -11), n: 5 }, ...Array.from({ length: 10 }, (_, i) => ({ d: D.dayAdd(day, i - 10), n: 100 }))] };
assert.deepEqual(D.launches(began, day), { now: 100, was: 100 }); assert.equal(D.launches({ days: began.days.slice(-8) }, day).was, null);
const jobs = D.todos({ home: answers.admin_home, money: answers.admin_money, refundDays: 14 });
assert.deepEqual(jobs.map(j => j.n), [1, 1, 2, 2]); assert.match(jobs[0].text, new RegExp(D.dayName(D.dayAdd(D.dayOf(answers.admin_home.refund_at), 14))));
assert.deepEqual(D.todos({}), []); assert.match(D.todos({ knock: await D.read.knock() })[0].title, /Починить оплату/);
const fine = { ready: true, awake: 5, idle: 2, gamesSinceBoot: 9, waitingTooLong: 0 }, now = Date.now();
assert.deepEqual(D.troubles({ bots: fine, uptime: 5000, sync: { at: 1, ok: true }, health: { last: new Date(now - 60e3), asked: now } }), []);
assert.deepEqual(D.troubles({ bots: { ready: true, awake: 0 }, uptime: 5000, sync: { at: 1, ok: false }, held: 9000 }).map(x => x.what), ['bots', 'pay', 'base']);
assert.equal(D.botTrouble({ ...fine, lastError: 'once' }, 5000), '', 'an old slip that passed is no trouble'); assert.equal(D.botTrouble({ ready: false }, 20), '', 'still starting');
// an answer kept in memory for ten minutes does not look like a silent base
assert.deepEqual(D.troubles({ bots: fine, uptime: 5000, health: { last: new Date(now - 900e3 - 5e3), asked: now - 900e3 } }), []);

// ---- memory: one question at a time, the old answer while a new one is fetched, a failure is not kept
let n = 0; const slow = () => new Promise(r => setTimeout(() => r(++n), 20));
assert.deepEqual(await Promise.all([D.keep('t', 60, slow), D.keep('t', 60, slow)]), [1, 1]);
D.forget('t'); assert.equal(await D.keep('t', 0, slow, 60), 2); assert.equal(await D.keep('t', 0, slow, 60), 2, 'the old one at once'); await new Promise(r => setTimeout(r, 40)); assert.equal(await D.keep('t', 60, slow), 3);
await assert.rejects(D.keep('f', 60, () => Promise.reject(new Error('no')))); assert.equal(await D.keep('f', 60, async () => 'yes'), 'yes');

// ---- the pages
assert.deepEqual(await selfCheck(), []);
const who = 'u:' + UID, all = [...Object.keys(PAGES).map(p => [p, {}]), ...['people', 'fresh', 'games', 'app', EVIL, 'constructor'].map(k => ['/admin/number', { k }]), ...['top', 'week', 'new', 'app', 'premium', 'odd', 'off', 'constructor'].map(f => ['/admin/players', { f }]), ['/admin/players', { q: EVIL, p: '3' }],
  ['/admin/player', { w: who }], ['/admin/player', { w: 'd:dev-00000001' }], ['/admin/player', { w: EVIL }], ...['good', 'all', 'hidden', 'closed', EVIL].map(show => ['/admin/letters', { show }]), ['/admin/letters', { p: '2' }], ...['9', '8', EVIL].map(id => ['/admin/letter', { id }]), ...['1', '2', '3', '99', EVIL].map(id => ['/admin/ask', { id }])];
for (const [p, q] of all) {
  const html = await draw(p, q), text = html.replace(/<(script|style)>[\s\S]*?<\/\1>/g, '');
  assert(!/<img|onerror=alert\(1\)>/.test(html), `${p} ${JSON.stringify(q)}: somebody's words became a tag`);
  assert(!/undefined|NaN|\[object|Invalid Date|Infinity|Не получилось/.test(text), `${p} ${JSON.stringify(q)}: ${/.{40}(undefined|NaN|\[object|Invalid Date|Infinity|Не получилось).{40}/s.exec(text)?.[0]}`);
  assert.equal((html.match(/<script/g) || []).length, 1, 'only our own script');
  for (const t of ['div', 'a', 'span', 'form', 'details', 'b', 'small', 'p', 'button', 'svg', 'i']) assert.equal((text.match(new RegExp(`<${t}[ >]`, 'g')) || []).length, (text.match(new RegExp(`</${t}>`, 'g')) || []).length, `${p} ${JSON.stringify(q)}: <${t}> left open`);
  assert(!/<a [^>]*href="\/admin\/do/.test(html), 'nothing is changed by a link'); assert(!/<table|\d%[< ]/.test(text), `${p}: a table or a per cent, the owner asked for neither`);
}
assert.match(await draw('/admin/letters'), /Просит вернуть деньги[\s\S]*Жалоба на ник/); assert.match(await draw('/admin/ask', { id: '1' }), /Деньги вернул[\s\S]*Закрыть без возврата/);
assert(!(await draw('/admin/ask', { id: '3' })).includes('value="ask_done"'), 'a closed one has no buttons');
assert.match(await draw('/admin/money'), /Premium приходит с опозданием/); assert((await draw('/admin/letter', { id: '9' })).includes('data-ask="Скрыть этот отзыв с сайта?"'));
assert.match(await draw('/admin/player', { w: who }), /Почта покупателя/);
// a gift can be taken back
assert.match(await draw('/admin/player', { w: who }), /Забрать Premium/);
// a part without data says so and the rest of the page stands
D.forget(); down = new Set(['admin_places', 'admin_app']);
const quiet = console.error; console.error = () => {};
const half = await draw('/admin/number', { k: 'fresh' }); assert.match(half, /Не получилось загрузить: страны/); assert.match(half, /Откуда пришли/);
assert.match(await draw('/admin'), /в игру/); assert((await selfCheck()).some(x => /\/admin\/number: no data/.test(x)));
console.error = quiet; down.clear(); D.forget();
// opening the same pages again asks the database nothing
for (const p of Object.keys(PAGES)) await draw(p); asked = []; for (const p of Object.keys(PAGES)) await draw(p); assert.deepEqual(asked, []);
assert(bars([day], [1], EVIL).includes('&lt;img')); assert(face(EVIL).includes('>S<')); assert(face('<').includes('&lt;')); assert.match(diff(3, 9), /−6/); assert.equal(diff(0, 0), '');
console.log('admin: all checks passed');
process.exit(0);
