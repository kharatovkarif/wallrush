// WallRush server: static frontend + REST API + WebSocket game server.
import { isYandexOrigin } from './portals.js';
import express from 'express';
import { createHash, createHmac, timingSafeEqual as safeEq } from 'node:crypto';
import fs from 'node:fs';
import compression from 'compression';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket as WsImpl } from 'ws';
import { tourneyInfo, tourneyBoard, myTourney, awardTourney } from './tourney.js';
import { cupView, cupJoin } from './cup.js';
import { attachWs, realOnline, onlineUserIds, roomStats, startDraining, isDraining } from './rooms.js';
import { fakeOnline, botStatus } from './bots.js';
import { checkNick } from '../public/js/nick.js';
import { localDay } from '../public/js/streak.js';
import { initPush, pushPublicKey, saveSub, dropSub, pushTick, sendTestPush, announceNow, sendUserPush } from './push.js';
import { mountPages } from './pages.js';
import { premiumConfigured, createCheckout, handleWebhook, claimByEmail, offerPrices, premiumState, cancelRenewal, stopCharging, CURRENCIES, startPremiumSync, resumeRenewal, REMIND_AHEAD, lastCharge, chargeText, rubToUsd, usdRates, stopPremiumSync } from './premium.js';
import { headers, limit, allow, ldJson, esc, TEXT_PAGE_CSP } from './guard.js';
import { mountAdmin } from './admin.js';
import { exportAccount, withdraw, withdrawState, report, reviewNick, startPrivacySweep } from './privacy.js';
import { createClient } from '@supabase/supabase-js';
import { logVisitLater, startWriteQueue, queueStatus, flushWrites } from './queue.js';
import { dbEnabled, dbStatus, dbDetail, cleanEnv, likeEscape, supa, verifyUser, getProfile, createProfile, claimGuestProgress, leaderboard, dailyLeaderboard, sweepDayPoints, mskDay, myRank, myDayRank, publicProfile, clearNickNotice, restoreStreak, deleteAccount, cacheStats } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
app.use(headers);

/* Everything we send is squeezed before it goes. Railway charges for every
   gigabyte that leaves the server, and nothing here was compressed: a first
   visit cost 674 KB of HTML, JavaScript and CSS that gzip brings to 193 KB.
   Text compresses about three and a half times; images and the video maker's
   files the browser has already cached are skipped by the library on its own.
   The game's socket is not touched — it is a few kilobytes a match anyway. */
app.use(compression({ threshold: 1024 }));

/* The Google Play app is this site in a Trusted Web Activity. Android shows it
   full-screen, without a browser address bar, only if the site vouches for the
   app here. Both values come from Railway variables so nothing about the app
   is baked into the code: TWA_PACKAGE (e.g. online.wallrush.twa) and
   TWA_SHA256 — the signing key fingerprint(s) from Play Console → App
   integrity, comma-separated if there is more than one. */
app.get('/.well-known/assetlinks.json', (req, res) => {
  const pkg = (process.env.TWA_PACKAGE || '').trim();
  const prints = (process.env.TWA_SHA256 || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!pkg || !prints.length) return res.status(404).json([]);
  res.set('Cache-Control', 'public, max-age=3600');
  res.json([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: prints },
  }]);
});
app.use(express.json({ limit: '64kb' }));

/* The Yandex Games archive calls this API from their servers' origin. Only
   that origin is answered with CORS headers; every other request is untouched
   and stays same-origin as it always was. */
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (!isYandexOrigin(origin)) return next();
  res.set('Access-Control-Allow-Origin', origin);
  res.set('Vary', 'Origin');
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-device');
  res.set('Access-Control-Max-Age', '86400');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

/* Pages a search engine can read: the Russian landing page, the rules, help,
   terms and privacy at addresses of their own, the sitemap, and "/" itself —
   which is why this goes in front of the static middleware and not after it.
   The home page is still the file in public/, handed over with the live rating
   written into it. If anything in there throws, the request falls through to
   express.static and the game is served exactly as before. */
mountPages(app, { reviewStats: () => reviewStats() });
// no-cache: browsers must revalidate every file, so deploys show up immediately
// (ETag still gives cheap 304 responses when nothing changed)
app.use(express.static(path.join(__dirname, '../public'), {
  etag: true,
  lastModified: true,
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
}));

// Frontend bootstrap config (anon key is public by design in Supabase).
app.get('/api/config', (req, res) => {
  const anon = cleanEnv(process.env.SUPABASE_ANON_KEY);
  res.json({
    auth: dbEnabled && Boolean(anon),
    vapid: pushPublicKey(),
    dbStatus: !dbEnabled ? dbStatus : (anon ? 'ok' : 'no_anon_key'),
    dbDetail,
    supabaseUrl: cleanEnv(process.env.SUPABASE_URL),
    supabaseAnonKey: anon,
  });
});

/* Two boards behind one address. "all" is the standing of everyone who has
   ever played here; "today" is what has been won since midnight in Moscow and
   is empty again tomorrow — the one a player who arrived this week can get on.
   An unknown scope falls back to the all-time board rather than erroring: an
   old cached page asking the old way must keep working. */
/* Ad health, counted per day, slot and event (index.html, wrAdNote). No ids,
   nothing about the player: the only question is whether the slots fill. */
const AD_SLOTS = new Set(['home', 'lb', 'profile']);
const AD_EVENTS = new Set(['asked', 'loaded', 'filled', 'empty', 'retry', 'failed']);
app.post('/api/adstat', async (req, res) => {
  res.status(204).end();
  if (!dbEnabled) return;
  const e = req.body?.e;
  if (!e || typeof e !== 'object') return;
  const day = mskDay();
  for (const [k, v] of Object.entries(e).slice(0, 20)) {
    const [slot, ev] = String(k).split('|');
    const n = Math.min(5, Math.max(0, Math.floor(Number(v) || 0)));
    if (!n || !AD_SLOTS.has(slot) || !AD_EVENTS.has(ev)) continue;
    supa.rpc('ad_stat', { d: day, s: slot, e: ev, k: n }).then(() => {}, () => {});
  }
});

/* The countries tournament (server/cup.js): the tables and my own line, and
   joining a country once per season. Only an account can join. */
app.get('/api/cup', async (req, res) => {
  const user = await verifyUser(bearer(req)).catch(() => null);
  res.set('Cache-Control', 'no-store');
  res.json(await cupView(user?.id || null));
});
app.post('/api/cup/join', async (req, res) => {
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  const prof = await getProfile(user.id);
  if (!prof) return res.status(400).json({ error: 'no_profile' });
  const out = await cupJoin(user.id, req.body?.country, prof.nick);
  res.status(out.error ? 400 : 200).json(out);
});

app.get('/api/leaderboard', async (req, res) => {
  /* Who is asking, if they are willing to say. An account proves it with the
     same token every other route takes; a guest has nothing to prove and sends
     the device the points are kept under. Both are optional — the boards
     themselves are public and render for anyone. */
  const user = await verifyUser(bearer(req));
  const dev = String(req.headers['x-device'] || '');
  const me = { userId: user?.id || null, deviceId: /^[A-Za-z0-9-]{8,64}$/.test(dev) ? dev : null };
  const anon = !me.userId && !me.deviceId;

  if (String(req.query.scope) === 'tourney') {
    const [rows, mine] = await Promise.all([tourneyBoard(), anon ? null : myTourney(me)]);
    return res.json({ scope: 'tourney', tourney: tourneyInfo(), rows, me: mine });
  }
  if (String(req.query.scope) === 'today') {
    sweepDayPoints().catch(() => {});   // yesterday's housekeeping, not this request's business
    const [rows, mine] = await Promise.all([
      dailyLeaderboard(100),
      anon ? null : myDayRank(me),
    ]);
    return res.json({ scope: 'today', day: mskDay(), rows, me: mine });
  }
  const [rows, mine] = await Promise.all([
    leaderboard(50),
    anon ? null : myRank(me),
  ]);
  res.json({ scope: 'all', rows, me: mine });
});

/* One player's card, by the name shown on whatever list was tapped — the
   friends list, the search, an incoming request, either leaderboard. Public,
   because every number on it is already public: the boards print the points,
   the wins and the losses of everyone on them.

   Who is asking matters only for the button at the bottom: an account that is
   already a friend gets no "add", and a request already sent says so. */
app.get('/api/player', async (req, res) => {
  const user = await verifyUser(bearer(req));
  const row = await publicProfile(String(req.query.nick || ''), user?.id || null);
  if (!row) return res.status(404).json({ error: 'not_found' });
  res.set('Cache-Control', 'no-store');
  res.json({ player: row });
});

function bearer(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : null;
}

// Fetch own profile (after login).
app.get('/api/profile', async (req, res) => {
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  // a payment that arrived before this account could be matched to it
  try { await claimByEmail(user.id, user.email); } catch (e) { console.error('[premium] claim', e.message); }
  res.set('Cache-Control', 'no-store');
  const prof = await getProfile(user.id);
  // the key to the 3D board module, for those who may use it
  if (prof && (prof.b3d_access || (prof.premium_until && new Date(prof.premium_until) > new Date()))) {
    prof.b3d_token = b3dToken(user.id);
  }
  if (prof?.premium_until) {
    try {
      const st = await premiumState(user.id);
      prof.premium_renews = Boolean(st?.renews);
      prof.premium_resumable = Boolean(st?.resumable);
      prof.premium_plan = st?.plan || null;
      // a yearly charge within a week: the game says so on its own screen too
      if (st?.renews && st.plan === 'year' && new Date(st.paidUntil).getTime() - Date.now() <= REMIND_AHEAD) {
        prof.premium_notice = { charge: chargeText(await lastCharge(st.email)) || null };
      }
      // the date actually paid for; premium_until carries two days of slack
      // so a renewal that clears late does not switch premium off overnight
      prof.premium_paid_until = st?.paidUntil || null;
      prof.premium_withdraw = await withdrawState(user);
    } catch { /* shown as not renewing */ }
    // a tester's month of Premium: the game says so once, in a window
    try {
      const { data: tr } = await supa.from('android_testers')
        .select('premium_given_at, reward_seen_at').eq('user_id', user.id).maybeSingle();
      if (tr?.premium_given_at && !tr.reward_seen_at) prof.tester_gift = { until: prof.premium_until };
    } catch { /* no window, the Premium is there all the same */ }
  }
  res.json({ profile: prof });
});

/* ---------- the 3D board module ----------
   Lives outside /public and is handed out only with a token that /api/profile
   gives to Premium players (and to profiles.b3d_access). The token names the
   player and the day and is signed with a key derived from the service key,
   so it cannot be made up and goes stale after a day. Somebody who has it can
   of course share the file — it is drawing code, it unlocks nothing on the
   server and nobody else's game. */
const B3D_KEY = createHash('sha256').update('wallrush-3d:' + (process.env.SUPABASE_SERVICE_KEY || 'local')).digest();
const b3dDay = (off = 0) => new Date(Date.now() - off * 86400e3).toISOString().slice(0, 10);
const b3dSign = (uid, day) => createHmac('sha256', B3D_KEY).update(uid + '|' + day).digest('base64url');
function b3dToken(uid) { return `${uid}.${b3dDay()}.${b3dSign(uid, b3dDay())}`; }
function b3dTokenOk(t) {
  const [uid, day, sig] = String(t || '').split('.');
  if (!uid || !sig || (day !== b3dDay() && day !== b3dDay(1))) return false;
  const want = Buffer.from(b3dSign(uid, day)), got = Buffer.from(sig);
  return want.length === got.length && safeEq(want, got);
}
const B3D_FILE = path.join(__dirname, 'private', 'board3d.js');
app.get('/api/premium/board3d.js', (req, res) => {
  // a local run without a database (development, filming reels) needs no key
  if (dbEnabled && !b3dTokenOk(req.query.t)) return res.status(403).type('text/plain').send('premium only');
  res.set('Cache-Control', 'private, max-age=3600');
  res.type('application/javascript').send(fs.readFileSync(B3D_FILE, 'utf8'));
});

/* ---------- Premium (see server/premium.js) ---------- */

// lava.top calls this; nobody else can, the secret is checked first.
// any content type: a body that is not labelled JSON is still read
app.post('/api/premium/lava', express.text({ type: () => true, limit: '200kb' }), async (req, res) => {
  if (!dbEnabled) return res.status(503).end();
  try {
    const r = await handleWebhook(req.headers, req.body);
    res.status(r.status).json({ ok: r.status === 200 });
  } catch (e) {
    // a 500 makes lava.top try again later, which is what we want
    console.error('[premium] webhook failed:', e.message);
    res.status(500).json({ ok: false });
  }
});

// Prices as set in the lava.top cabinet, so the screen never shows a number
// the payment page then contradicts.
const priceCache = new Map();   // currency -> {at, prices}
app.get('/api/premium/info', async (req, res) => {
  const fallback = { currency: 'USD', month: 5, half: 24.9, year: 39.9 };
  if (!premiumConfigured()) return res.json({ enabled: false, prices: fallback });
  const cur = CURRENCIES.includes(String(req.query.cur)) ? String(req.query.cur) : 'USD';
  let hit = priceCache.get(cur);
  if (!hit || Date.now() - hit.at > 3600_000) {
    try {
      const p = await offerPrices(cur);
      hit = { at: Date.now(), prices: p.month || p.year ? { ...p, month: p.month ?? fallback.month, half: p.half ?? null, year: p.year ?? fallback.year } : fallback };
    } catch (e) {
      console.error('[premium] prices', e.message);
      hit = { at: Date.now() - 3000_000, prices: fallback };
    }
    priceCache.set(cur, hit);
  }
  let prices = hit.prices;
  const rates = await usdRates();
  if (prices.currency === 'RUB') {
    const rate = Number(rates?.RUB) || 0;
    if (rate) prices = { ...prices, usdMonth: rubToUsd(prices.month, rate), usdYear: rubToUsd(prices.year, rate) };
  }
  // the player's own currency, for the "≈" line under the dollar price
  const local = /^[A-Z]{3}$/.test(String(req.query.local || '')) ? String(req.query.local) : '';
  const localRate = local && rates ? Number(rates[local]) || 0 : 0;
  res.json({ enabled: true, prices, local: localRate ? { code: local, perUsd: localRate } : null });
});

app.post('/api/premium/cancel', async (req, res) => {
  if (!dbEnabled || !premiumConfigured()) return res.status(503).json({ error: 'pay_off' });
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  try {
    const r = await cancelRenewal(user.id);
    res.status(r.error ? 400 : 200).json(r);
  } catch (e) {
    console.error('[premium] cancel error:', e.message);
    res.status(502).json({ error: 'cancel_failed' });
  }
});

// "Withdraw from contract": the 14-day right, one button and a confirmation.
app.post('/api/premium/withdraw', limit('withdraw', 20, 60 * 60_000), async (req, res) => {
  if (!dbEnabled) return res.status(503).json({ error: 'pay_off' });
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  try {
    const r = await withdraw(user, (await getProfile(user.id))?.nick || null);
    res.status(r.error ? 400 : 200).json(r);
  } catch (e) {
    console.error('[premium] withdraw error:', e.message);
    res.status(500).json({ error: 'failed' });
  }
});

app.post('/api/premium/resume', async (req, res) => {
  if (!dbEnabled || !premiumConfigured()) return res.status(503).json({ error: 'pay_off' });
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  try {
    const r = await resumeRenewal(user.id);
    res.status(r.error ? 400 : 200).json(r);
  } catch (e) {
    console.error('[premium] resume error:', e.message);
    res.status(502).json({ error: 'resume_failed' });
  }
});

const checkoutAt = new Map();
app.post('/api/premium/checkout', limit('pay', 60, 60 * 60_000), async (req, res) => {
  if (!dbEnabled || !premiumConfigured()) return res.status(503).json({ error: 'pay_off' });
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  if (!user.email) return res.status(400).json({ error: 'no_email' });
  const last = checkoutAt.get(user.id) || 0;
  if (Date.now() - last < 5000) return res.status(429).json({ error: 'slow_down' });
  checkoutAt.set(user.id, Date.now());
  if (checkoutAt.size > 5000) checkoutAt.clear();
  const plan = ['year', 'half'].includes(req.body?.plan) ? req.body.plan : 'month';
  try {
    const currency = CURRENCIES.includes(String(req.body?.currency)) ? String(req.body.currency) : 'USD';
    const r = await createCheckout({ userId: user.id, email: user.email, plan, currency });
    if (r.error) return res.status(400).json(r);
    res.json(r);
  } catch (e) {
    console.error('[premium] checkout failed:', e.message);
    res.status(502).json({ error: 'pay_failed' });
  }
});

/* Buys back a streak that was lost, after the player watched an ad for it.
   Guests get this too — they are 94% of players, and a streak on a device is
   the only progress most of them have.

   The client is not trusted with any of it: the day comes from the browser
   only as a timezone offset, and whether the streak is really lost, and
   recently enough, is decided against the stored row. */
app.post('/api/streak/restore', async (req, res) => {
  if (!dbEnabled) return res.status(503).json({ error: 'db_off' });
  const off = Number(req.body?.tz);
  const today = localDay(Number.isFinite(off) && Math.abs(off) <= 840 ? off : 0);
  const user = await verifyUser(bearer(req));
  const device = String(req.body?.device || '');
  const deviceId = /^[A-Za-z0-9-]{8,64}$/.test(device) ? device : null;
  if (!user && !deviceId) return res.status(400).json({ error: 'no_identity' });
  const done = await restoreStreak({ userId: user?.id, deviceId }, today);
  if (!done) return res.status(400).json({ error: 'nothing_to_restore' });
  res.json({ ok: true, streak: done.streak });
});

// A nickname the rules no longer allow is replaced by hand, and the player is
// told why the next time they open the game. This marks the note as read.
app.post('/api/tester/gift-ack', async (req, res) => {
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  if (dbEnabled) await supa.from('android_testers').update({ reward_seen_at: new Date().toISOString() })
    .eq('user_id', user.id).is('reward_seen_at', null);
  res.json({ ok: true });
});

app.post('/api/nick-notice/ack', async (req, res) => {
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  await clearNickNotice(user.id);
  res.json({ ok: true });
});

/* The closed test of the Google Play app. Play Console lets the app go public
   only after 12 testers have had it for 14 days, and testers are added by the
   Google address they use in the Play Store — so the site asks Android
   players for that address. Only a signed-in player can join: the reward, a
   month of Premium for the first 50 to play 14 days in the app, goes on the
   account. */
/* The thank-you to the testers who played the app (10+ days; Premium for a
   month, given by hand on 12 Dec 2026 as a 'tester:<id>' manual contract).
   Each gets one notification: the row is stamped before sending, so a second
   server or a restart cannot send it twice. */
const TESTER_THANKS = {
  ru: { title: '💎 Спасибо за тест WallRush!', body: 'За тест приложения — Premium на месяц уже на твоём аккаунте', url: '/' },
  en: { title: '💎 Thanks for testing WallRush!', body: 'For testing the app — a month of Premium is now on your account', url: '/' },
  es: { title: '💎 ¡Gracias por probar WallRush!', body: 'Por probar la app — ya tienes un mes de Premium en tu cuenta', url: '/' },
  fr: { title: '💎 Merci d’avoir testé WallRush !', body: 'Pour avoir testé l’app — un mois de Premium est sur ton compte', url: '/' },
  tr: { title: '💎 WallRush’ı test ettiğin için teşekkürler!', body: 'Uygulamayı test ettiğin için — bir aylık Premium hesabında', url: '/' },
  fa: { title: '💎 ممنون که WallRush را تست کردی!', body: 'برای تست اپ — یک ماه Premium روی حسابت فعال شد', url: '/' },
};
async function thankTesters() {
  if (!dbEnabled) return;
  try {
    const { data: rows } = await supa.from('android_testers').update({ reward_pushed_at: new Date().toISOString() })
      .not('premium_given_at', 'is', null).is('reward_pushed_at', null).select('user_id');
    for (const r of rows || []) await sendUserPush(r.user_id, (l) => (TESTER_THANKS[l] || TESTER_THANKS.en)).catch(() => {});
    if (rows?.length) console.log(`testers thanked: ${rows.length}`);
  } catch (e) { console.error('thankTesters failed:', e.message); }
}
setTimeout(thankTesters, 45_000);

// Play Console accepts only Google addresses here: on 26 Nov it turned down
// every ya.ru, mail.ru, ukr.net, yahoo and hotmail one in the list.
const TESTER_EMAIL = /^[^\s@,;<>"']{1,64}@(gmail|googlemail)\.com$/i;
async function testerRow(userId) {
  const { data } = await supa.from('android_testers')
    .select('gmail, app_days, added_at').eq('user_id', userId).maybeSingle();
  return data || null;
}
app.post('/api/tester/status', async (req, res) => {
  if (!dbEnabled) return res.status(503).json({ error: 'db_off' });
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  const row = await testerRow(user.id);
  res.json({ joined: Boolean(row?.gmail), gmail: row?.gmail || null, days: row?.app_days || 0, added: Boolean(row?.added_at) });
});
app.post('/api/tester/join', limit('tester', 20, 60 * 60_000), async (req, res) => {
  if (!dbEnabled) return res.status(503).json({ error: 'db_off' });
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  const gmail = String(req.body?.gmail || '').trim().toLowerCase();
  if (!TESTER_EMAIL.test(gmail)) return res.status(400).json({ error: 'bad_email' });
  const { error } = await supa.from('android_testers')
    .upsert({ user_id: user.id, gmail }, { onConflict: 'user_id' });
  if (error) { console.error('tester join failed:', error.message); return res.status(500).json({ error: 'failed' }); }
  res.json({ ok: true, gmail });
});
/* Every launch of the Google Play app, guest or not: one row per device, one
   day counted per date, the account attached when there is one. The admin's
   "Приложение" page counts these. */
app.post('/api/app/ping', async (req, res) => {
  res.json({ ok: true });
  if (!dbEnabled) return;
  try {
    const device = String(req.body?.device || '').slice(0, 64);
    if (!/^[\w-]{8,64}$/.test(device)) return;
    const user = await verifyUser(bearer(req)).catch(() => null);
    const today = new Date().toISOString().slice(0, 10);
    const { data: row } = await supa.from('app_devices')
      .select('days, last_day, user_id').eq('device_id', device).maybeSingle();
    await supa.from('app_devices').upsert({
      device_id: device,
      user_id: user?.id || row?.user_id || null,
      last_at: new Date().toISOString(),
      last_day: today,
      days: (row?.days || 0) + (row?.last_day === today ? 0 : 1),
    }, { onConflict: 'device_id' });
  } catch (e) {
    console.error('app ping failed:', e.message);
  }
});

// Sent by the app itself (the TWA) once per launch: one day counted per date.
app.post('/api/tester/ping', async (req, res) => {
  res.json({ ok: true });
  if (!dbEnabled) return;
  try {
    const user = await verifyUser(bearer(req));
    if (!user) return;
    const today = new Date().toISOString().slice(0, 10);
    const { data: row } = await supa.from('android_testers')
      .select('app_days, app_last, app_first').eq('user_id', user.id).maybeSingle();
    if (row?.app_last === today) return;
    await supa.from('android_testers').upsert({
      user_id: user.id,
      app_days: (row?.app_days || 0) + 1,
      app_last: today,
      app_first: row?.app_first || new Date().toISOString(),
    }, { onConflict: 'user_id' });
  } catch (e) {
    console.error('tester ping failed:', e.message);
  }
});

/* Delete my account, and mean it.

   Asked for twice, because it cannot be taken back: the client confirms, and
   the request has to carry the word as well, so a mis-tap or a stray script
   cannot empty somebody's account for them. Everything else is decided from
   the token — a person can only ever delete themselves. */
app.post('/api/account/delete', limit('delete', 20, 60 * 60_000), async (req, res) => {
  if (!dbEnabled) return res.status(503).json({ error: 'db_off' });
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  if (req.body?.confirm !== 'DELETE') return res.status(400).json({ error: 'not_confirmed' });
  // a subscription bought on the website must not go on charging somebody who left
  await stopCharging(user.id).catch(e => console.error('stopCharging failed:', e.message));
  const done = await deleteAccount(user.id, user.email);
  if (!done) return res.status(500).json({ error: 'delete_failed' });
  res.json({ ok: true });
});

// Everything we keep about the account, as one file.
app.get('/api/account/export', limit('export', 10, 60 * 60_000), async (req, res) => {
  if (!dbEnabled) return res.status(503).json({ error: 'db_off' });
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  try {
    const data = await exportAccount(user);
    res.set('Cache-Control', 'no-store');
    res.set('Content-Disposition', 'attachment; filename="wallrush-my-data.json"');
    res.type('application/json').send(JSON.stringify(data, null, 2));
  } catch (e) {
    console.error('export failed:', e.message);
    res.status(500).json({ error: 'failed' });
  }
});

// A complaint about a nickname or a review. No account needed.
app.post('/api/report', limit('report', 10, 60 * 60_000), async (req, res) => {
  if (!dbEnabled) return res.status(503).json({ error: 'db_off' });
  try {
    const r = await report(req.body, await verifyUser(bearer(req)));
    res.status(r.error ? 400 : 200).json(r);
  } catch (e) {
    console.error('report failed:', e.message);
    res.status(500).json({ error: 'failed' });
  }
});

// Create profile with chosen nick (right after signup).
// The device id as the client reports it, or '' when it is not a device id at
// all. Same shape the visitor log accepts, checked in one place so neither
// signup route has to trust the body.
const deviceOf = (req) => {
  const d = String(req.body?.device || '');
  return /^[A-Za-z0-9-]{8,64}$/.test(d) ? d : '';
};

app.post('/api/profile', limit('profile', 60, 60 * 60_000), async (req, res) => {
  const user = await verifyUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  const nick = String(req.body?.nick || '').trim();
  const bad = checkNick(nick);
  if (bad) return res.status(400).json({ error: bad === 'format' ? 'nick_bad' : 'nick_' + bad });
  const existing = await getProfile(user.id);
  if (existing) return res.json({ profile: existing });
  const result = await createProfile(user.id, nick);
  if (result.error) return res.status(400).json({ error: result.error });
  // the guest who has been playing on this device is the person who just
  // signed up: their points and streak come with them
  await claimGuestProgress(user.id, deviceOf(req));
  res.json({ profile: await getProfile(user.id) });
});

// Signups are confirmed without the address ever being checked, so a mistyped
// domain becomes a real account whose password-reset mail bounces forever.
// Supabase warns on the bounce rate and can cut off sending, so the obvious
// slips get caught here.
//
// Deliberately narrow: a false positive locks a person out of signing up over
// an address that works. Only two things are treated as typos — a domain one
// edit away from a big provider, and a hand-written list of the classics that
// sit further away. Regional domains (hotmail.fr, yahoo.co.uk) are three or
// more edits from their .com and never match.
const MAIL_HOSTS = [
  'gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com',
  'icloud.com', 'live.com', 'aol.com', 'proton.me', 'protonmail.com',
  'mail.ru', 'yandex.ru', 'bk.ru', 'list.ru', 'inbox.ru', 'rambler.ru',
];
const MAIL_TYPOS = {
  'gmial.com': 'gmail.com', 'gmali.com': 'gmail.com', 'gamil.com': 'gmail.com',
  'gmaill.com': 'gmail.com', 'ggmail.com': 'gmail.com', 'gmail.comm': 'gmail.com',
  'gmail.ru': 'gmail.com', 'gmail.co.com': 'gmail.com',
  'hotmial.com': 'hotmail.com', 'hotmall.com': 'hotmail.com',
  'yahooo.com': 'yahoo.com', 'yaho.com': 'yahoo.com',
  'outlok.com': 'outlook.com', 'outloock.com': 'outlook.com',
  'iclod.com': 'icloud.com', 'icloud.co': 'icloud.com',
  'mai.ru': 'mail.ru', 'maill.ru': 'mail.ru', 'yandex.com': 'yandex.ru',
};
function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2; // only "is it 0 or 1" matters
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = a[i - 1] === b[j - 1]
        ? row[j - 1]
        : 1 + Math.min(row[j - 1], row[j], next[j - 1]);
    }
    row = next;
  }
  return row[b.length];
}
function mailTypo(email) {
  const host = email.split('@')[1] || '';
  if (!host || MAIL_HOSTS.includes(host)) return '';
  if (MAIL_TYPOS[host]) return MAIL_TYPOS[host];
  for (const good of MAIL_HOSTS) {
    if (editDistance(host, good) === 1) return good;
  }
  return '';
}

// Server-side signup: creates the account already confirmed, so the game
// never depends on the "Confirm email" toggle in Supabase.
app.post('/api/register', limit('register', 30, 60 * 60_000), async (req, res) => {
  if (!dbEnabled) return res.status(503).json({ error: 'db_off' });
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const nick = String(req.body?.nick || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'email_bad' });
  const typo = mailTypo(email);
  if (typo) return res.status(400).json({ error: 'email_typo', suggest: typo });
  if (password.length < 6) return res.status(400).json({ error: 'password_short' });
  const badNick = checkNick(nick);
  if (badNick) return res.status(400).json({ error: badNick === 'format' ? 'nick_bad' : 'nick_' + badNick });

  // nick must be free (exact, case-insensitive — escape LIKE wildcards)
  const { data: taken } = await supa.from('profiles').select('id').ilike('nick', likeEscape(nick)).maybeSingle();
  if (taken) return res.status(400).json({ error: 'nick_taken' });

  const { data: created, error } = await supa.auth.admin.createUser({
    email, password, email_confirm: true,
  });
  let userId = created?.user?.id;
  if (error) {
    const msg = String(error.message || '').toLowerCase();
    if (msg.includes('already') || error.code === 'email_exists') {
      // The email may exist from an earlier half-finished signup — confirm it so
      // login works. This used to fetch a page of a thousand full user records
      // and scan it in JavaScript for one address: fat rows, every attempt, and
      // over a gigabyte of egress by itself. find_auth_user answers with the
      // two fields below, for the one address asked about.
      try {
        const { data: found } = await supa.rpc('find_auth_user', { p_email: email });
        const u = found?.[0];
        if (u && !u.confirmed) {
          await supa.auth.admin.updateUserById(u.id, { email_confirm: true });
        }
        if (u && !(await getProfile(u.id))) userId = u.id; // let them finish with this nick
        else return res.status(400).json({ error: 'email_taken' });
      } catch {
        return res.status(400).json({ error: 'email_taken' });
      }
    } else {
      console.error('register failed:', error.message);
      return res.status(400).json({ error: 'generic', detail: String(error.message || '').slice(0, 90) });
    }
  }
  const prof = await createProfile(userId, nick);
  if (prof.error) return res.status(400).json({ error: prof.error });
  await claimGuestProgress(userId, deviceOf(req));
  res.json({ ok: true });
});

// Visitor tracking: every device (guests included) is logged with first/last
// visit, visit count, games started and last known nick.
app.post('/api/visit', async (req, res) => {
  res.json({ ok: true }); // never block the client on analytics
  if (!dbEnabled) return;
  try {
    const device = String(req.body?.device || '');
    if (!/^[A-Za-z0-9-]{8,64}$/.test(device)) return;
    const nick = String(req.body?.nick || '').slice(0, 32) || null;
    const game = Boolean(req.body?.game);
    const lang = String(req.body?.lang || '').slice(0, 16) || null;
    const tz = String(req.body?.tz || '').slice(0, 48) || null;
    const installed = req.body?.installed === true;
    // Where they came from. Written once and never overwritten: the second
    // visit is almost always someone typing the address, and letting that win
    // would relabel every returning player as "direct".
    const rawSrc = String(req.body?.src || '').slice(0, 40).toLowerCase();
    const src = /^[a-z0-9_.:-]{1,40}$/.test(rawSrc) ? rawSrc : null;
    const user = await verifyUser(bearer(req));
    /* One call, not two. This used to read the counters and then write them
       back, which is two round trips on every page load and every game
       started — a third of everything the database was asked to do, and what
       ran it out of room twice in September. The adding up happens in SQL now,
       which also closes a real hole: two games finishing in the same moment
       read the same number and wrote the same number, losing one of them. */
    await supa.rpc('bump_visitor', {
      d: device,
      add_visits: game ? 0 : 1,
      add_games: game ? 1 : 0,
      p_nick: nick,
      p_lang: lang,
      p_tz: tz,
      p_user: user ? user.id : null,
      p_src: src,
      p_installed: installed,
    });
    // per-event log: powers the per-person timeline on the admin page. Held
    // for a few seconds and sent as one insert with everybody else's — this
    // single line was the busiest request the database had.
    logVisitLater(device, game ? 'game' : 'visit');
    // Keep 7 days of raw events. At ~90k games a day, 60 days of them filled
    // the whole 500 MB database — it reached 97% and was hours from going
    // read-only, which would have stopped new players and points being saved.
    // The per-day totals live in visitor_days for good, so trimming the log
    // costs only the hour-by-hour detail of older days. Invites are small and
    // worth keeping whole.
    if (Math.random() < 0.01) {
      await supa.from('visit_log').delete()
        .in('kind', ['game', 'visit'])
        .lt('at', new Date(Date.now() - 7 * 86400e3).toISOString());
    }
  } catch (e) {
    console.error('visit log failed:', e.message);
  }
});

// Product events worth counting, written into the same journal as visits so
// they inherit its 60-day cleanup. Deliberately a closed list: this endpoint
// is public, and an open one would let anyone fill the table.
const EVENT_KINDS = new Set(['invite_share', 'invite_join']);
app.post('/api/event', limit('event', 300, 60 * 60_000), async (req, res) => {
  res.json({ ok: true });                       // never block the client
  if (!dbEnabled) return;
  try {
    const device = String(req.body?.device || '');
    const kind = String(req.body?.kind || '');
    if (!EVENT_KINDS.has(kind)) return;
    if (!/^[A-Za-z0-9-]{8,64}$/.test(device)) return;
    logVisitLater(device, kind);
  } catch (e) {
    console.error('event log failed:', e.message);
  }
});

app.post('/api/push/subscribe', limit('push', 60, 60 * 60_000), async (req, res) => {
  const device = String(req.body?.device || '');
  if (!/^[A-Za-z0-9-]{8,64}$/.test(device)) return res.status(400).json({ error: 'bad_device' });
  const ok = await saveSub(req.body?.sub, {
    deviceId: device,
    tzOffset: Number(req.body?.tz),
    lang: String(req.body?.lang || '').slice(0, 8),
  });
  res.json({ ok });
});

// Proof that reminders reach this device, on demand from the profile.
app.post('/api/push/test', limit('push', 60, 60 * 60_000), async (req, res) => {
  const ok = await sendTestPush(
    String(req.body?.endpoint || '').slice(0, 600),
    String(req.body?.lang || '').slice(0, 8),
  );
  if (!ok) return res.status(429).json({ ok: false });
  res.json({ ok: true });
});

app.post('/api/push/unsubscribe', limit('push', 60, 60 * 60_000), async (req, res) => {
  await dropSub(String(req.body?.endpoint || ''));
  res.json({ ok: true });
});

/* Signing in with a nickname. The server used to answer a nickname with the
   account's email, and nicknames are public: anybody could turn the
   leaderboard into a list of addresses. Now the password comes here together
   with the nickname, the server signs in itself and hands back only the
   session. A wrong nickname and a wrong password get the same answer.
   A client of its own each time: signing in on the shared one would replace
   the server's own key with a player's. */
app.post('/api/login-nick', limit('login', 20, 10 * 60_000), async (req, res) => {
  if (!dbEnabled) return res.status(503).json({ error: 'db_off' });
  const nick = String(req.body?.nick || '').trim();
  const password = String(req.body?.password || '');
  const wrong = () => res.status(400).json({ error: 'wrong' });
  if (!nick || nick.length > 32 || !password || password.length > 200) return wrong();
  if (!allow('login-nick|' + nick.toLowerCase(), 15, 15 * 60_000)) return res.status(429).json({ error: 'slow_down' });
  try {
    const { data: prof } = await supa.from('profiles').select('id').ilike('nick', likeEscape(nick)).maybeSingle();
    if (!prof) return wrong();
    const { data: u } = await supa.auth.admin.getUserById(prof.id);
    if (!u?.user?.email) return wrong();
    const door = createClient(cleanEnv(process.env.SUPABASE_URL), cleanEnv(process.env.SUPABASE_ANON_KEY), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      realtime: { transport: WsImpl },
    });
    const { data, error } = await door.auth.signInWithPassword({ email: u.user.email, password });
    if (error?.status === 429) return res.status(429).json({ error: 'slow_down' });
    if (error || !data?.session) return wrong();
    res.set('Cache-Control', 'no-store');
    res.json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
  } catch (e) {
    console.error('login by nick failed:', e.message);
    res.status(500).json({ error: 'failed' });
  }
});
// The old address, for a page left open since before the change.
app.post('/api/resolve-login', (req, res) => res.status(410).json({ error: 'not_found' }));

/* ---------- reviews ----------
   A star out of five, and a couple of words if the player feels like it.
   Four and five go on /reviews, the page search engines see. One to three
   stay private and land in the admin page instead: a low rating is a bug
   report addressed to us, not something to hang on the wall.

   Google will only show stars in its results for ratings that come from real
   people and are visible on the page carrying them, so the average printed
   there is the average of the reviews printed under it — nothing invented,
   nothing counted that a visitor cannot read for themselves. */

const REVIEW_MAX = 400;
const REVIEW_MIN_GAMES = 10;   // for guests; an account needs none

// Not a filter so much as a doorman: a handful of words that have no business
// on a page anyone can open. A hit is hidden rather than dropped, so the
// message still reaches the owner and can be put back by hand.
const FOUL = /(х[уy]й|пизд|\bеб[аеиуё]|бляд|\bсук[аи]\b|\bfuck|\bshit\b|\bcunt|\bbitch|\bnigg)/i;

const starRow = (n) => '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);

/* Every rating and every word, one star to five. Complaints used to be held
   back and answered privately; they are published now, because a page where
   the bad reviews are missing is read as a page where they were removed, and
   because an answer underneath a complaint is worth more than the complaint
   is worth hiding.

   It is also what keeps the page honest with search engines: they require the
   average to be the average of what is actually on the page. */
/* The totals, counted by the database rather than by however many rows we
   happened to fetch. They used to come out of the same query that fills the
   list, so "382 ratings" on the page and "300" in the game were the same
   number seen through two different limits. */
async function reviewStats() {
  const { data } = await supa.rpc('review_stats');
  const rows = data || [];
  const count = rows.reduce((a, r) => a + Number(r.n || 0), 0);
  const sum = rows.reduce((a, r) => a + Number(r.n || 0) * Number(r.stars), 0);
  const spread = [5, 4, 3, 2, 1].map(n => {
    const c = Number(rows.find(r => Number(r.stars) === n)?.n || 0);
    return { stars: n, count: c, pct: count ? Math.round(100 * c / count) : 0 };
  });
  return { count, avg: count ? Math.round(10 * sum / count) / 10 : 0, spread };
}

async function readPublicReviews(limit = 400) {
  const { data } = await supa.from('reviews')
    .select('id, nick, stars, body, likes, reply, reply_at, created_at')
    .eq('hidden', false)
    .order('created_at', { ascending: false }).limit(limit);
  const all = data || [];
  const rows = all.map(r => ({
    id: r.id,
    nick: r.nick || 'Player',
    stars: r.stars,
    body: r.body || '',
    likes: r.likes || 0,
    reply: r.reply || '',
    at: r.created_at,
  }));
  return rows;
}

// Sorting and filtering, shared by the page and the game so both offer the
// same choices and mean the same thing by them.
function sortReviews(rows, f) {
  if (f === 'text') return rows.filter(r => r.body);
  if (f === 'good') return rows.filter(r => r.stars >= 4);
  if (f === 'bad') return rows.filter(r => r.stars <= 3);
  if (f === 'liked') return [...rows].sort((a, b) => b.likes - a.likes);
  if (f === 'old') return [...rows].reverse();
  return rows;   // newest first, as they come out of the database
}

app.post('/api/review', limit('review', 20, 60 * 60_000), async (req, res) => {
  if (!dbEnabled) return res.status(503).json({ error: 'db_off' });
  const device = String(req.body?.device || '');
  if (!/^[A-Za-z0-9-]{8,64}$/.test(device)) return res.status(400).json({ error: 'bad_device' });
  const stars = Number(req.body?.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return res.status(400).json({ error: 'bad_stars' });
  const body = String(req.body?.text || '').replace(/\s+/g, ' ').trim().slice(0, REVIEW_MAX) || null;
  const typed = String(req.body?.nick || '').trim().slice(0, 24) || null;
  const lang = String(req.body?.lang || '').slice(0, 8) || null;
  try {
    // An account, or ten matches. A browser is free and a new one is a new
    // device to us, so one game was no barrier at all: play once in Chrome,
    // write, open another browser, write again. Ten matches makes a fake
    // review cost an hour of play, and an account makes it cost a name.
    // Measured for the day: of 178 real reviews only ten came from someone
    // with fewer than ten matches and no account.
    const user = await verifyUser(bearer(req));
    const { data: v } = await supa.from('visitors').select('games').eq('device_id', device).maybeSingle();
    if (!user && (v?.games || 0) < REVIEW_MIN_GAMES) {
      return res.status(403).json({ error: 'need_more_games', need: REVIEW_MIN_GAMES, have: v?.games || 0 });
    }
    const nick = await reviewNick(user, typed);
    const foul = Boolean((body && FOUL.test(body)) || (nick && FOUL.test(nick)));
    const { error } = await supa.from('reviews').upsert({
      device_id: device,
      user_id: user ? user.id : null,
      nick, stars, body, lang,
      // kept for the admin's sake: which side of the line the rating fell on
      is_public: stars >= 4,
      hidden: foul,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'device_id' });
    if (error) throw new Error(error.message);
    res.json({ ok: true, published: !foul });
  } catch (e) {
    console.error('review failed:', e.message);
    res.status(500).json({ error: 'failed' });
  }
});

// What the game itself shows on its reviews screen.
app.get('/api/reviews', async (req, res) => {
  if (!dbEnabled) return res.json({ count: 0, avg: 0, spread: [], rows: [] });
  try {
    const [rows, { count, avg, spread }] = await Promise.all([readPublicReviews(300), reviewStats()]);
    const f = String(req.query.f || 'new');
    const device = String(req.query.device || '');
    // which of these the asker has already liked, so the heart comes back
    // filled in rather than empty every time the screen is opened
    let mine = new Set(), mineHidden = false;   // its author is told a review is hidden
    if (/^[A-Za-z0-9-]{8,64}$/.test(device)) {
      const { data } = await supa.from('review_likes').select('review_id').eq('device_id', device).limit(300);
      mine = new Set((data || []).map(r => r.review_id));
      const { data: own } = await supa.from('reviews').select('hidden').eq('device_id', device).maybeSingle();
      mineHidden = Boolean(own?.hidden);
    }
    res.json({
      count, avg, spread, mineHidden,
      rows: sortReviews(rows, f).slice(0, 80).map(r => ({
        id: r.id, nick: r.nick, stars: r.stars, text: r.body,
        likes: r.likes, liked: mine.has(r.id), reply: r.reply, at: r.at,
      })),
    });
  } catch (e) {
    console.error('reviews read failed:', e.message);
    res.json({ count: 0, avg: 0, spread: [], rows: [] });
  }
});

// A like is a tap, and tapping again takes it back.
app.post('/api/review/like', limit('like', 300, 60 * 60_000), async (req, res) => {
  if (!dbEnabled) return res.status(503).json({ error: 'db_off' });
  const device = String(req.body?.device || '');
  const id = Number(req.body?.id);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(device)) return res.status(400).json({ error: 'bad_device' });
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'bad_id' });
  try {
    const { data, error } = await supa.rpc('review_like', { rid: id, dev: device });
    if (error) throw new Error(error.message);
    const row = Array.isArray(data) ? data[0] : data;
    res.json({ likes: row?.likes || 0, liked: Boolean(row?.liked) });
  } catch (e) {
    console.error('review like failed:', e.message);
    res.status(500).json({ error: 'failed' });
  }
});

// The page for search engines and for anyone who wants to read before playing.
app.get('/reviews', async (req, res) => {
  let rows = [];
  let { count, avg, spread } = { count: 0, avg: 0, spread: [] };
  try {
    [rows, { count, avg, spread }] = await Promise.all([readPublicReviews(400), reviewStats()]);
  } catch { /* show the page anyway */ }
  const f = ['new', 'old', 'text', 'good', 'bad', 'liked'].includes(String(req.query.f)) ? String(req.query.f) : 'new';
  const shown = sortReviews(rows, f).slice(0, 120);
  const withText = rows.filter(r => r.body);
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'WallRush',
    url: 'https://wallrush.online/',
    applicationCategory: 'GameApplication',
    operatingSystem: 'Any (web browser)',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    ...(count ? {
      aggregateRating: {
        '@type': 'AggregateRating',
        // exactly the number printed on the page, over exactly the ratings
        // printed under it
        ratingValue: avg.toFixed(1), ratingCount: String(count),
        bestRating: '5', worstRating: '1',
      },
    } : {}),
    ...(withText.length ? {
      review: withText.slice(0, 30).map(r => ({
        '@type': 'Review',
        author: { '@type': 'Person', name: r.nick },
        reviewRating: { '@type': 'Rating', ratingValue: String(r.stars), bestRating: '5', worstRating: '1' },
        datePublished: new Date(r.at).toISOString().slice(0, 10),
        reviewBody: r.body,
      })),
    } : {}),
  };
  const tab = (id, label) => `<a class="${f === id ? 'on' : ''}" href="/reviews?f=${id}">${label}</a>`;
  const bars = spread.map(sp => `<div class="bar">
    <span class="bl">${'★'.repeat(sp.stars)}</span>
    <span class="bt"><i style="width:${sp.pct}%"></i></span>
    <span class="bn">${sp.count} <small>(${sp.pct}%)</small></span>
  </div>`).join('');
  const cards = shown.map(r => `<article class="rv">
  <div class="rv-top"><b>${esc(r.nick)}</b><span class="rv-stars" aria-label="${r.stars} out of 5">${starRow(r.stars)}</span></div>
  ${r.body ? `<p>${esc(r.body)}</p>` : ''}
  ${r.reply ? `<div class="rv-reply"><b>WallRush</b><p>${esc(r.reply)}</p></div>` : ''}
  <div class="rv-foot">
    <time datetime="${new Date(r.at).toISOString()}">${new Date(r.at).toISOString().slice(0, 10)}</time>
    ${r.likes ? `<span class="rv-likes">♥ ${r.likes}</span>` : ''}
  </div>
</article>`).join('\n');

  res.set('Cache-Control', 'public, max-age=300');
  res.set('Content-Security-Policy', TEXT_PAGE_CSP);
  res.send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WallRush reviews — what players say</title>
<meta name="description" content="${count ? `${avg.toFixed(1)} out of 5 from ${count} WallRush players.` : 'What players say about WallRush.'} Ratings and reviews left by the people who play the game.">
<link rel="canonical" href="https://wallrush.online/reviews">
<link rel="icon" href="/icons/icon-192.png">
<script type="application/ld+json">${ldJson(jsonLd)}</script>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #0e1015; color: #eef1f7; font: 16px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .wrap { max-width: 720px; margin: 0 auto; padding: 28px 18px 64px; }
  a { color: #8ab4ff; }
  h1 { font-size: 26px; margin: 0 0 6px; }
  .lede { color: #9aa3b2; margin: 0 0 22px; }
  .score { display: flex; align-items: center; gap: 18px; background: #171a22; border: 1px solid #232838; border-radius: 16px; padding: 18px; margin-bottom: 10px; flex-wrap: wrap; }
  .score .big { text-align: center; }
  .score .big b { font-size: 44px; line-height: 1; display: block; }
  .score .stars { color: #ffc531; font-size: 18px; letter-spacing: 2px; }
  .score small { color: #9aa3b2; }
  .bars { flex: 1; min-width: 230px; }
  .bar { display: flex; align-items: center; gap: 10px; font-size: 13px; margin: 3px 0; }
  .bar .bl { color: #ffc531; letter-spacing: 1px; width: 76px; white-space: nowrap; font-size: 11px; }
  .bar .bt { flex: 1; height: 7px; background: #232838; border-radius: 4px; overflow: hidden; }
  .bar .bt i { display: block; height: 100%; background: #ffc531; border-radius: 4px; }
  .bar .bn { width: 72px; text-align: right; color: #c7cddb; }
  .bar .bn small { color: #6f7787; }
  .tabs { display: flex; gap: 8px; flex-wrap: wrap; margin: 16px 0 14px; }
  .tabs a { display: inline-block; padding: 7px 13px; border-radius: 999px; background: #171a22; border: 1px solid #232838; color: #c7cddb; text-decoration: none; font-size: 13.5px; }
  .tabs a.on { background: #4c7dff; border-color: #4c7dff; color: #fff; }
  .play { display: inline-block; margin: 4px 0 20px; background: #4c7dff; color: #fff; text-decoration: none; font-weight: 600; padding: 13px 22px; border-radius: 12px; }
  .rv { background: #171a22; border: 1px solid #232838; border-radius: 14px; padding: 14px 16px; margin-bottom: 10px; }
  .rv-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  .rv-stars { color: #ffc531; letter-spacing: 2px; white-space: nowrap; }
  .rv p { margin: 8px 0 6px; overflow-wrap: anywhere; }
  .rv-reply { border-left: 3px solid #4c7dff; padding: 2px 0 2px 12px; margin: 10px 0 4px; }
  .rv-reply b { color: #8ab4ff; font-size: 13px; }
  .rv-reply p { margin: 3px 0 0; font-size: 14.5px; color: #c7cddb; }
  .rv-foot { display: flex; justify-content: space-between; align-items: center; color: #6f7787; font-size: 13px; margin-top: 6px; }
  .rv-likes { color: #ff6b81; }
  footer { margin-top: 30px; color: #6f7787; font-size: 14px; line-height: 1.7; }
</style>
</head>
<body>
<div class="wrap">
  <h1>What players say about WallRush</h1>
  <p class="lede">WallRush is a free 1v1 strategy game in the browser — the classic Quoridor, online. Every rating below was left by someone who played it.</p>
  ${count ? `<div class="score">
    <div class="big"><b>${avg.toFixed(1)}</b><div class="stars">${starRow(Math.round(avg))}</div><small>${count} rating${count === 1 ? '' : 's'}</small></div>
    <div class="bars">${bars}</div>
  </div>` : '<p class="lede">No ratings yet — be the first to leave one after a game.</p>'}
  ${count ? `<div class="tabs">
    ${tab('new', 'Newest')}${tab('old', 'Oldest')}${tab('text', 'With a comment')}${tab('good', '4–5 ★')}${tab('bad', '1–3 ★')}${tab('liked', 'Most liked')}
  </div>` : ''}
  <a class="play" href="/">Play WallRush</a>
  ${cards}
  <footer>
    Ratings are left inside the game after a match, by the players themselves — an account or ten matches played. Good and bad are both here, unedited; where we have answered, the answer is under the review.<br>
    Something here is illegal or insulting? Press ⚑ under the review inside the game, or write to us.<br>
    <a href="/">Play</a> · <a href="/rules">Rules</a> · <a href="/help">Help</a> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/cookies">Cookies</a> · <a href="/ru">Русский</a><br>
    Email: <a href="mailto:ads@wallrush.online">ads@wallrush.online</a>
  </footer>
</div>
</body>
</html>`);
});

/* The owner's admin: server/admin.js (pages and buttons), admin-data.js (the
   numbers and what they mean), admin-ui.js (the looks). No key set, no admin. */
mountAdmin(app, cleanEnv(process.env.ADMIN_KEY));

/* ---- staying alive ----

   Node kills the whole process on an unhandled promise rejection. For a game
   that keeps every live match in memory that means one stray error in one
   request drops nine thousand people at once, and the site is dark until
   somebody notices and presses a button.

   Nothing here excuses a bug. It turns a total outage into a line in the log
   with enough in it to find the cause: what threw, where, and what the server
   was carrying at the time. If the process is genuinely broken the next
   request will say so; if it was one bad request, everyone else keeps playing.

   Nothing is swallowed silently — every one of these prints. */
function survive(kind, err) {
  const m = process.memoryUsage();
  console.error(`[${kind}] ${err && err.stack ? err.stack : err}`);
  console.error(`[${kind}] uptime ${Math.round(process.uptime())}s, ` +
    `heap ${Math.round(m.heapUsed / 1048576)}/${Math.round(m.heapTotal / 1048576)}MB, ` +
    `rss ${Math.round(m.rss / 1048576)}MB, online ${realOnline()}`);
}
/* Stopping. SIGTERM comes from Railway on every deploy: play the live games
   out first (rooms.js, startDraining), then flush the counters and go. A cap
   just under Railway's draining time (900 s) makes sure the counters are
   flushed even if some game drags on. Ctrl-C locally stops at once. */
let stopping = false;
const exitNow = () => flushWrites().catch(() => {}).finally(() => process.exit(0));
process.on('SIGTERM', () => {
  if (stopping) return;
  stopping = true;
  stopPremiumSync();
  startDraining(exitNow);
  setTimeout(exitNow, 14 * 60_000).unref?.();
});
process.on('SIGINT', exitNow);

process.on('unhandledRejection', (err) => survive('unhandled-rejection', err));
process.on('uncaughtException', (err) => survive('uncaught-exception', err));

/* A line every half hour, so that "it died at four in the morning" has
   something to read next to it — chiefly whether memory was climbing before it
   went, and which part of it.

   The four memory numbers answer different questions. heap is JavaScript's own
   objects: that one climbing is a real leak in our code. external and buffers
   are memory held outside it (sockets, TLS, compression). rss is everything the
   process holds, and is what Railway's RAM graph draws: rss climbing while heap
   stays flat means the memory is not ours to free, it is the allocator keeping
   what it once used. The counts after it say which container grew. */
const MB = (n) => Math.round(n / 1048576);
function healthLine() {
  const m = process.memoryUsage();
  const r = roomStats(), c = cacheStats(), q = queueStatus();
  return `[health] uptime ${Math.round(process.uptime() / 60)}min, ` +
    `heap ${MB(m.heapUsed)}/${MB(m.heapTotal)}MB, external ${MB(m.external)}MB, ` +
    `buffers ${MB(m.arrayBuffers)}MB, rss ${MB(m.rss)}MB, online ${realOnline()} | ` +
    `clients ${r.clients} tokens ${r.tokens} results ${r.results} rooms ${r.rooms} ` +
    `(bot-only ${r.botOnlyRooms}) | cache points ${c.points} owners ${c.owners} ` +
    `streaks ${c.streaks} ranks ${c.ranks} | queue ${q.visitsHeld}/${q.matchesHeld}/${q.dayRowsHeld}`;
}
setInterval(() => console.log(healthLine()), 30 * 60 * 1000);
setTimeout(() => console.log(healthLine()), 60 * 1000);   // a baseline right after boot

app.get('/healthz', (req, res) => {
  const m = process.memoryUsage();
  res.json({
    ok: true,
    uptimeSec: Math.round(process.uptime()),
    heapMB: Math.round(m.heapUsed / 1048576),
    rssMB: Math.round(m.rss / 1048576),
    externalMB: Math.round(m.external / 1048576),
    rooms: roomStats(),
    caches: cacheStats(),
    online: realOnline(),
    db: dbEnabled ? 'on' : 'off',
    writes: queueStatus(),
    bots: botStatus(),
  });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
attachWs(wss);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`WallRush listening on :${PORT} (db: ${dbEnabled ? 'on' : 'off — guest mode'})`);
  startWriteQueue();
  initPush();
  startPrivacySweep();  // deletes what is older than the policy allows
  startPremiumSync();   // ask lava.top what was paid, in case a webhook never arrives
  // the tournament's prize, given once just after it ends (server/tourney.js)
  setInterval(() => { if (!isDraining()) awardTourney(); }, 60_000).unref?.();
  // the tournament announcement, to everyone who is awake (server/push.js)
  setTimeout(() => { if (!isDraining()) announceNow(); }, 30_000);
  setInterval(() => { if (!isDraining()) announceNow(); }, 10 * 60_000).unref?.();
  // Hourly, so every timezone gets its own evening. The tick decides who is
  // due; most hours it finds nobody and does nothing.
  setInterval(() => {
    if (isDraining()) return;   // the new server sends the reminders
    pushTick(realOnline() + fakeOnline(), onlineUserIds())
      .catch(e => console.error('[push-tick]', e && e.stack ? e.stack : e));
  }, 60 * 60 * 1000);
});
