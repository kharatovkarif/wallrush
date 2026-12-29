// Runs the real server against a stand-in for the database and checks the
// doors: sign-in by nickname, the admin, headers, limits, escaping.
import assert from 'node:assert';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ldJson, allow } from '../server/guard.js';
import { readReport, withinWithdraw } from '../server/privacy.js';
import { LEGAL, legalDoc } from '../public/js/legal.js';
import { I18N } from '../public/js/i18n.js';
import { answers } from './admin-rows.mjs';

// ---- the pure parts
const evil = { a: '</script><script>alert(1)</script>', b: 'x\u2028y & z' };
assert(!/[<>&\u2028]/.test(ldJson(evil)));
assert.deepEqual(JSON.parse(ldJson(evil)), evil);
assert([1, 2, 3].map(() => allow('t', 2, 1000, 5)).join() === 'true,true,false');
assert(allow('t', 2, 1000, 2000), 'the window ends');
assert.equal(readReport({ reason: 'nope', nick: 'a' }), null);
assert.equal(readReport({ reason: 'spam' }), null);
assert.equal(readReport({ reason: 'spam', nick: 'a', email: 'bad' }), null);
assert.equal(readReport({ reason: 'spam', review: 7 }).review_id, 7);
const day = 86400e3, now = Date.now();
assert(withinWithdraw(new Date(now - 13 * day), now) && !withinWithdraw(new Date(now - 15 * day), now) && !withinWithdraw(null));

// ---- the documents: the same sections in both languages, nothing missing
for (const k of ['terms', 'privacy', 'cookies', 'deletion']) {
  const n = (l) => (LEGAL[l][k].match(/^## /gm) || []).length;
  assert.equal(n('en'), n('ru'), k);
  for (const l of ['en', 'ru']) if (k !== 'deletion') assert(I18N[l][k + '_title'], `${k}_title ${l}`);
}
for (const l of ['es', 'fr', 'tr', 'fa']) for (const k of ['terms', 'privacy', 'cookies']) {
  const d = legalDoc(k, l); assert(d.lead && d.text === LEGAL.en[k]);
}

// ---- the server
const plain = globalThis.fetch;
const fetch = (u, o = {}) => plain(u, { ...o, signal: AbortSignal.timeout(6000) }).catch(e => { throw new Error(`${u}: ${e.message}\n${log.slice(-800)}`); });
let log = '';
const UID = '11111111-2222-4333-8444-555555555555';
const jwt = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ sub: UID, exp: 4e9 })).toString('base64url') + '.AAAA';
const writes = [];
const rowsOf = {
  profiles: [{ id: UID, nick: 'Alice', premium_until: '2099-01-01T00:00:00Z', points: 5, wins: 1, losses: 1, created_at: '2026-12-01T00:00:00Z' }],
  premium_contracts: [{ contract_id: 'c1', user_id: UID, email: 'a@example.com', plan: 'month', status: 'active', paid_until: '2099-01-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z' }],
  premium_events: [{ event_type: 'payment.success', contract_id: 'c1', created_at: new Date(now - 3 * day).toISOString(), email: 'a@example.com', amount: 5, currency: 'USD' }],
  reviews: [{ id: 9, stars: 5, body: '</script><script>alert(1)</script>', nick: '</script><b>', user_id: null, device_id: 'dev-00000001', lang: 'en', reply: null, hidden: false, likes: 0, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }],
  player_requests: [],
};
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', d => body += d).on('end', () => {
    const u = new URL(req.url, 'http://x');
    const send = (code, o, h = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
    const user = { id: UID, aud: 'authenticated', email: 'a@example.com', created_at: '2026-12-01T00:00:00Z' };
    if (u.pathname === '/auth/v1/token') {
      const b = JSON.parse(body);
      return b.password === 'right' && b.email === 'a@example.com'
        ? send(200, { access_token: jwt, refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600, expires_at: 4e9, user })
        : send(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    }
    if (u.pathname === '/auth/v1/user') return req.headers.authorization === 'Bearer ' + jwt ? send(200, user) : send(401, {});
    if (u.pathname.startsWith('/auth/v1/admin/users/')) { if (req.method === 'DELETE') writes.push({ deleted: u.pathname }); return send(200, user); }
    const table = u.pathname.split('/').pop();
    if (table === 'admin_asks') return send(200, rowsOf.player_requests);
    if (u.pathname.includes('/rpc/') && answers[table]) return send(200, answers[table]);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      writes.push({ table, method: req.method, body: body ? JSON.parse(body) : null, q: u.search });
      if (table === 'player_requests' && req.method === 'POST') {
        const r = { id: rowsOf.player_requests.length + 1, created_at: new Date().toISOString(), done_at: null, ...JSON.parse(body) };
        rowsOf.player_requests.unshift(r);
        return send(201, r);
      }
    }
    let rows = (rowsOf[table] || []).filter(r => [...u.searchParams].every(([k, v]) => {
      if (!(k in r)) return true;
      const m = /^(eq|ilike|is)\.(.*)$/.exec(v);
      return !m || (m[2] === 'null' ? r[k] == null : String(r[k]).toLowerCase() === m[2].replace(/\\/g, '').toLowerCase());
    }));
    const one = /pgrst\.object/.test(req.headers.accept || '');
    if (one && !rows.length) return send(406, { code: 'PGRST116', details: 'The result contains 0 rows', message: '' });
    send(200, one ? rows[0] : rows, { 'content-range': `0-0/${rows.length}` });
  });
});
await new Promise(r => fake.listen(0, r));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
// db.js accepts only a real *.supabase.co address, so requests to one are sent here
const detour = 'data:text/javascript,' + encodeURIComponent(`const f = globalThis.fetch;
globalThis.fetch = (u, o) => f(typeof u === 'string' || u instanceof URL ? String(u).replace('https://fake.supabase.co', 'http://127.0.0.1:${fake.address().port}') : u, o);`);
const child = spawn(process.execPath, ['--import', detour, fileURLToPath(new URL('../server/index.js', import.meta.url))], {
  env: { PATH: process.env.PATH, PORT: String(port), ADMIN_KEY: 'test-key', SUPABASE_URL: 'https://fake.supabase.co',
    SUPABASE_ANON_KEY: 'eyJhbm9u', SUPABASE_SERVICE_KEY: 'eyJzZXJ2aWNl' },
});
child.stdout.on('data', d => log += d); child.stderr.on('data', d => log += d);
try {
  for (let i = 0; i < 60; i++) { try { await fetch(base + '/api/config'); break; } catch { await new Promise(r => setTimeout(r, 150)); } }
  const post = (p, body, h = {}) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });
  const me = { authorization: 'Bearer ' + jwt };

  // the email behind a nickname never comes out
  const old = await post('/api/resolve-login', { nick: 'Alice' });
  assert.equal(old.status, 410); assert(!(await old.text()).includes('@'));
  const good = await post('/api/login-nick', { nick: 'alice', password: 'right' });
  const session = await good.json();
  assert.equal(good.status, 200, JSON.stringify(session)); assert.deepEqual(Object.keys(session).sort(), ['access_token', 'refresh_token']);
  const answers = [];
  for (const b of [{ nick: 'alice', password: 'no' }, { nick: 'nobody', password: 'no' }, {}]) {
    const r = await post('/api/login-nick', b); answers.push(r.status + await r.text());
  }
  assert.equal(new Set(answers).size, 1, 'a wrong nick and a wrong password look the same');
  let last; for (let i = 0; i < 25; i++) last = await post('/api/login-nick', { nick: 'alice', password: 'no' });
  assert.equal(last.status, 429);

  // headers and the reviews page
  const home = await fetch(base + '/');
  assert.equal(home.headers.get('x-powered-by'), null);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert(home.headers.get('strict-transport-security'));
  assert.equal(home.headers.get('content-security-policy'), null, 'the game itself is not restricted');
  const rv = await fetch(base + '/reviews'); const html = await rv.text();
  assert(!html.includes('<script>alert') && html.includes('\\u003c/script'), 'a review cannot open a tag');
  assert(rv.headers.get('content-security-policy'));
  for (const p of ['/terms', '/privacy', '/cookies', '/delete-account', '/ru/cookies', '/ru/usloviya', '/ru/konfidencialnost', '/ru/udalenie-akkaunta']) {
    const r = await fetch(base + p), t = await r.text(); assert.equal(r.status, 200, p); assert(/Revision of 22|Редакция от 22/.test(t), p);
    // Cloudflare hides an address that is not between its own marks
    assert(t.includes('mailto:ads@') && !t.replace(/<!--email_off-->[\s\S]*?<!--\/email_off-->/g, '').replace(/<(script|head)[\s\S]*?<\/\1>/g, '').includes('ads@'), p + ': a bare address');
  }

  // the admin
  const adm = (p, h = {}) => fetch(base + p, { redirect: 'manual', headers: h });
  assert.equal((await adm('/admin')).status, 404);
  assert.equal((await adm('/admin?key=wrong')).status, 404);
  const into = await adm('/admin?key=test-key&view=premium');
  assert.equal(into.status, 302); assert.equal(into.headers.get('location'), '/admin?view=premium');
  const set = into.headers.get('set-cookie'); assert(/HttpOnly/.test(set) && /SameSite=Lax/.test(set) && !set.includes('test-key'));
  const cookie = set.split(';')[0];
  assert.equal((await adm('/admin?view=premium', { cookie })).headers.get('location'), '/admin/money', 'an old bookmark finds its page');
  assert.equal((await adm('/admin/growth', { cookie })).headers.get('location'), '/admin/number?k=fresh'); assert.equal((await adm('/admin/asks', { cookie })).headers.get('location'), '/admin/letters');
  assert.equal((await adm('/admin/font/inter-latin.woff2')).status, 404); const font = await adm('/admin/font/inter-latin.woff2', { cookie });
  assert.equal(font.headers.get('content-type'), 'font/woff2'); assert.match(font.headers.get('cache-control'), /private.*immutable/); assert.equal((await adm('/admin/font/..%2fguard.js', { cookie })).status, 302);
  assert.equal((await adm('/admin?view=constructor', { cookie })).status, 200);
  for (const p of ['', '/number?k=fresh', '/number?k=app', '/players', '/players?f=odd', '/player?w=u:' + UID, '/money', '/letters', '/letter?id=9', '/ask?id=1', '/live', '/health']) {
    assert.equal((await adm('/admin' + p)).status, 404, p + ' without the key');
    const r = await adm('/admin' + p, { cookie }); const t = await r.text();
    assert.equal(r.status, 200, p + log.slice(-300)); assert(!t.includes('test-key') && !/undefined|NaN|\[object|Не получилось/.test(t.replace(/<script[\s\S]*?<\/script>/g, '')), p);
    assert.match(r.headers.get('cache-control'), /no-store/); assert.equal(r.headers.get('x-frame-options'), 'DENY');
  }
  assert.equal((await adm('/admin', { cookie: cookie + 'x' })).status, 404, 'a forged cookie');
  const act = (b, h) => fetch(base + '/admin/do', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', ...h }, body: new URLSearchParams(b) });
  assert.equal((await act({ do: 'hide', id: 9, on: 1 }, { cookie, origin: 'https://evil.example' })).status, 404);
  assert.equal((await act({ do: 'hide', id: 9, on: 1 }, { origin: base })).status, 404);
  assert.equal(writes.filter(w => w.table === 'reviews').length, 0, 'nothing written by either');
  assert.equal((await act({ do: 'hide', id: 9, on: 1 }, { cookie, origin: base })).status, 303);
  assert.deepEqual(writes.find(w => w.table === 'reviews').body, { hidden: true });
  const to = async (b) => (await act(b, { cookie, origin: base })).headers.get('location');
  assert.equal(await to({ do: 'nothing', w: '//evil.example' }), '/admin?no=fail', 'back to our own pages only');
  assert.match(await to({ do: 'gift', uid: UID, plan: 'month', w: 'u:' + UID }), /no=own$/, 'no gift over a paid subscription');
  assert.equal(await to({ do: 'ungift', id: 'c1' }), '/admin?no=none', 'what was bought is not taken away');
  assert(!writes.some(w => w.table === 'premium_contracts'));
  await adm('/admin?hide=9&flag=u:' + UID + '&on=1', { cookie });
  assert(!writes.some(w => w.table === 'profiles'), 'a link changes nothing');

  // complaint, withdrawal, copy, deletion
  assert.equal((await post('/api/report', { reason: 'x', nick: 'Bob' })).status, 400);
  assert((await (await post('/api/report', { reason: 'abuse', review: 9, note: 'bad' })).json()).ok);
  assert.equal((await post('/api/premium/withdraw', {})).status, 401);
  const wd = await (await post('/api/premium/withdraw', {}, me)).json(); assert(wd.ok && wd.id && wd.at, JSON.stringify(wd) + log.slice(-400));
  const wd2 = await (await post('/api/premium/withdraw', {}, me)).json(); assert.equal(wd2.id, wd.id, 'asked twice, one request');
  assert.equal((await (await fetch(base + '/api/profile', { headers: me })).json()).profile?.premium_withdraw?.id, wd.id);
  assert.match(await (await adm('/admin/letters', { cookie })).text(), /Просит вернуть деньги[\s\S]*Жалоба/); assert.match(await (await adm('/admin/ask?id=' + wd.id, { cookie })).text(), /Верни деньги в lava\.top[\s\S]*Деньги вернул/);
  assert.equal(await to({ do: 'refunded', id: wd.id }), '/admin/letters?ok=refunded', log.slice(-300));
  assert(writes.some(w => w.table === 'premium_contracts' && w.body.status === 'refunded' && w.q.includes('c1')), 'the Premium goes with the money');
  assert(writes.some(w => w.table === 'player_requests' && w.method === 'PATCH' && w.body.done_at && w.q.includes('eq.' + wd.id)));
  assert.equal(await to({ do: 'refunded', id: 999 }), '/admin/letters?no=gone');
  assert.equal((await adm('/api/account/export')).status, 401);
  const copy = await (await fetch(base + '/api/account/export', { headers: me })).json();
  assert.equal(copy.account.email, 'a@example.com'); assert.equal(copy.profile.nick, 'Alice');
  assert.equal((await post('/api/account/delete', { confirm: 'DELETE' }, me)).status, 200, log.slice(-400));
  assert(writes.some(w => w.table === 'forget_account' && w.body.uid === UID) && writes.some(w => w.deleted));
  console.log('guard: all checks passed');
} finally { child.kill(); fake.close(); }
process.exit(0);
