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
import { attachWs, realOnline, onlineUserIds, roomStats, endingStats, startDraining, isDraining } from './rooms.js';
import { fakeOnline, botStatus } from './bots.js';
import { RANKS } from '../public/js/ranks.js';
import { checkNick } from '../public/js/nick.js';
import { localDay } from '../public/js/streak.js';
import { taskForDay } from '../public/js/daily.js';
import { initPush, pushPublicKey, saveSub, dropSub, pushTick, sendTestPush, announceNow, sendUserPush } from './push.js';
import { mountPages } from './pages.js';
import { premiumConfigured, createCheckout, handleWebhook, claimByEmail, offerPrices, premiumState, cancelRenewal, stopCharging, CURRENCIES, syncFromLava, syncState, startPremiumSync, resumeRenewal, REMIND_AHEAD, lastCharge, chargeText, usdRub, rubToUsd, usdRates, stopPremiumSync } from './premium.js';
import { headers, limit, allow, ldJson, adminDoor, TEXT_PAGE_CSP } from './guard.js';
import { exportAccount, withdraw, withdrawState, report, reviewNick, startPrivacySweep, WITHDRAW_DAYS } from './privacy.js';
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
const AD_NAMES = { home: 'Главная (300×100)', lb: 'Рейтинг (300×250)', profile: 'Профиль (300×250)' };
// the admin's "is the advertising working" block: last 7 days, per slot
async function adHealth() {
  try {
    const since = new Date(Date.now() - 6 * 86400e3 + 3 * 3600e3).toISOString().slice(0, 10);
    const { data } = await supa.from('ad_stats').select('day, slot, event, n').gte('day', since);
    const today = mskDay();
    const sum = (slot, ev, onlyToday) => (data || []).filter(r => r.slot === slot && r.event === ev && (!onlyToday || r.day === today)).reduce((a, r) => a + r.n, 0);
    const rows = ['home', 'lb', 'profile'].map((slot) => {
      const asked = sum(slot, 'asked'), filled = sum(slot, 'filled'), failed = sum(slot, 'failed'), retry = sum(slot, 'retry');
      const pct = asked ? Math.round(100 * filled / asked) : 0;
      return `<div class="li"><span class="ic${pct < 50 && asked ? ' warn' : ''}">📢</span><span class="t"><b>${AD_NAMES[slot]}</b>`
        + `<small>сегодня показано ${sum(slot, 'filled', true).toLocaleString('ru')} · за 7 дней: запросов ${asked.toLocaleString('ru')}, показано ${filled.toLocaleString('ru')}, сбоев сети ${failed.toLocaleString('ru')} (повторов ${retry.toLocaleString('ru')})</small></span>`
        + `<span class="n ${pct >= 70 ? 'ok' : asked ? 'warn' : ''}">${asked ? pct + '%' : '—'}</span></div>`;
    });
    return `<p class="sect">📢 Реклама — работает ли</p><div class="list">${rows.join('')}</div>
<p class="note">«Показано» — в блоке появилась реклама. Процент — сколько запросов закончились показом. Учёт с 18.11.2026. Деньги — в кабинете HilltopAds.</p>`;
  } catch (e) { return ''; }
}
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
const TESTER_PUSH = {
  ru: { title: '📱 Доступ к тесту WallRush открыт!', body: 'Нажми, чтобы скачать WallRush для Android', url: '/?tester=1' },
  en: { title: '📱 Your WallRush test access is open!', body: 'Tap to download WallRush for Android', url: '/?tester=1' },
  es: { title: '📱 ¡Tu acceso a la prueba de WallRush está abierto!', body: 'Toca para descargar WallRush para Android', url: '/?tester=1' },
  fr: { title: '📱 Ton accès au test WallRush est ouvert !', body: 'Touche pour télécharger WallRush pour Android', url: '/?tester=1' },
  tr: { title: '📱 WallRush test erişimin açıldı!', body: 'Android için WallRush’ı indirmek için dokun', url: '/?tester=1' },
  fa: { title: '📱 دسترسی تست WallRush باز شد!', body: 'برای دانلود WallRush اندروید بزن', url: '/?tester=1' },
};
// Play Console accepts only Google addresses here: on 26 Nov it turned down
// every ya.ru, mail.ru, ukr.net, yahoo and hotmail one in the list.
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

/* ---------- owner's private stats page ----------
   /admin?key=<ADMIN_KEY> — full visitor journal: every device, when it came,
   whether it played, how many games; plus live online and daily growth. */
const ADMIN_KEY = cleanEnv(process.env.ADMIN_KEY);   // no key set, no admin

const TASK_RU = {
  play4: 'сыграть 4 партии', win2: 'выиграть 2 партии', walls12: 'поставить 12 стен',
  win_human: 'выиграть 2 партии у живых', win_thrifty: 'выиграть, потратив ≤3 стен',
  win3: 'выиграть 3 партии', win_strong: 'обыграть соперника сильнее себя',
};
const RANK_RU = {
  rank_rookie: 'Новичок', rank_student: 'Ученик', rank_strategist: 'Стратег',
  rank_master: 'Мастер стен', rank_pro: 'Про', rank_legend: 'Легенда', rank_goat: 'GOAT',
};

// never cache admin pages — the browser was showing hours-old stats
app.use('/admin', (req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  next();
}, adminDoor(ADMIN_KEY));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const mskFmt = (iso) => {
  const d = new Date(new Date(iso).getTime() + 3 * 3600e3);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};

const dayMs = 86400e3;
const mskDayStart = (t) => Math.floor((t + 3 * 3600e3) / dayMs);
const mskDayLabel = (dayIdx) => {
  const d = new Date(dayIdx * dayMs - 3 * 3600e3 + 12 * 3600e3);
  return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
// '2026-07-19' -> '19.07'
const mskDdMm = (ymd) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || ''));
  return m ? `${m[3]}.${m[2]}` : '—';
};

const ADMIN_CSS = `
  /* The owner's palette, darkest to lightest, and nothing else for surfaces:
     #06141B #11212D #253745 #4A5C6A #9BA8AB #CCD0CF. Depth comes from stacking
     those six as layers — the way the reference picture stacks its capsules —
     not from borders. Green and red are kept for one job only, up and down,
     and toned down to sit inside the slate. */
  /* 15 Nov 2026: the owner's new reference — a night-navy screen that turns
     royal blue and then cyan towards the bottom, big wide bold headings,
     glass capsules with a light rim, white blocks for lists, cyan for the one
     thing that matters, dashed rules between sections. */
  :root {
    --c1: #030a1a; --c2: rgba(58, 98, 190, .26); --c3: rgba(255, 255, 255, .10); --c4: #7d97d8; --c5: #b4c4ea; --c6: #ffffff;
    --c25: rgba(44, 80, 165, .22);
    --cy: #46e2ff; --navy: #06143a; --rim: rgba(160, 190, 255, .28);
    --bg: var(--c1); --card: var(--c2); --line: rgba(160, 190, 255, .16);
    --ink: var(--c6); --dim: var(--c5); --faint: #8ea3d4;
    --accent: var(--cy); --accent-soft: rgba(70, 226, 255, .12);
    --up: #5ff0b4; --down: #ff8f9d;
    --lift: 0 18px 40px rgba(0, 4, 20, .45), inset 0 1px 0 rgba(255, 255, 255, .10);
    --lift-sm: 0 10px 26px rgba(0, 4, 20, .38), inset 0 1px 0 rgba(255, 255, 255, .08);
    --disp: "Unbounded", "Montserrat", system-ui, sans-serif;
  }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; background: var(--c1); }
  a, button, .card2, .dayrow, .geo, .pcard, .an-btn, .tabs a, .seg a, .li { -webkit-tap-highlight-color: transparent; }
  a, button { touch-action: manipulation; }
  body {
    margin: 0; color: var(--ink); min-height: 100vh;
    font: 15px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; -webkit-font-smoothing: antialiased;
    background:
      radial-gradient(90% 45% at 0% 100%, rgba(40, 200, 235, .55), transparent 70%),
      radial-gradient(70% 40% at 100% 70%, rgba(30, 80, 220, .45), transparent 70%),
      linear-gradient(180deg, #02060f 0%, #041233 30%, #06257a 70%, #0b3fa8 100%);
    background-attachment: fixed;
    padding: 18px 16px 30px;
  }
  a { color: var(--c6); text-decoration: none; }
  h1 { font-size: 20px; margin: 4px 0; }
  h2 { font-size: 22px; font-weight: 800; letter-spacing: -.02em; margin: 6px 4px 14px; color: var(--c6); }
  .sect, .h { font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase;
              color: var(--c5); margin: 26px 4px 10px; }
  .subsect { font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--c5); margin: 26px 4px 10px; }
  .note { color: var(--faint); font-size: 12.5px; line-height: 1.6; margin: 8px 4px; }
  .back { display: inline-flex; align-items: center; gap: 6px; margin: 0 0 14px; font-size: 14px; font-weight: 600;
          background: var(--c2); border-radius: 999px; padding: 8px 14px; box-shadow: var(--lift-sm); }

  /* ---------- header on every page ---------- */
  .adm-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
  .brand { font-weight: 800; font-size: 19px; letter-spacing: -.01em; }
  .brand small { display: block; font-weight: 500; font-size: 12px; color: var(--c5); letter-spacing: 0; }
  .livepill { display: flex; align-items: center; gap: 8px; background: var(--c2); border-radius: 999px;
              padding: 8px 14px 8px 12px; box-shadow: var(--lift-sm); font-size: 13px; color: var(--c5); flex: none; }
  .livepill b { color: var(--c6); font-size: 15px; }
  .livepill .dot, .live-strip .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--up);
              box-shadow: 0 0 0 4px rgba(127, 200, 169, .15); flex: none; animation: lpulse 2.4s infinite; }
  @keyframes lpulse { 50% { opacity: .45; } }

  /* ---------- switches: one capsule, the chosen part lifted out of it ---------- */
  .seg, .tabs { display: flex; background: var(--c2); border-radius: 999px; padding: 4px; margin: 0 0 20px;
                box-shadow: inset 0 2px 6px rgba(0, 0, 0, .35); gap: 0; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
  .seg::-webkit-scrollbar, .tabs::-webkit-scrollbar { display: none; }
  .seg a, .tabs a { flex: 1; text-align: center; padding: 9px 12px; border-radius: 999px; color: var(--c5);
                    font-size: 13px; font-weight: 600; white-space: nowrap; background: none; border: 0; }
  .seg a.on, .tabs a.on { background: var(--c4); color: var(--c6);
                          box-shadow: 0 6px 16px rgba(0, 0, 0, .35), inset 0 1px 0 rgba(204, 208, 207, .12); }

  /* ---------- the hero and the stack under it ---------- */
  .hero { position: relative; z-index: 3; border-radius: 30px; padding: 22px 22px 16px;
          background: linear-gradient(160deg, #2c4253, var(--c3) 55%, #1d3040); box-shadow: var(--lift); }
  .hero .k { font-size: 12.5px; color: var(--c5); font-weight: 700; letter-spacing: .05em; text-transform: uppercase; }
  .hero .v { font-size: 52px; font-weight: 800; letter-spacing: -.03em; line-height: 1.05; margin: 4px 0 8px; font-variant-numeric: tabular-nums; }
  .hero .d { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 13px; color: var(--c5); }
  .hero svg { display: block; width: 100%; height: 58px; margin-top: 12px; overflow: visible; }
  .pill { border-radius: 999px; padding: 3px 10px; font-weight: 700; font-size: 12.5px; white-space: nowrap; }
  .pill.up { background: rgba(127, 200, 169, .14); color: var(--up); }
  .pill.down { background: rgba(227, 154, 159, .14); color: var(--down); }
  .pill.flat { background: var(--accent-soft); color: var(--c5); }
  .stack { display: flex; flex-direction: column; margin-top: -26px; }
  .layer { position: relative; border-radius: 30px; padding: 42px 22px 20px; margin-top: -26px; box-shadow: var(--lift); }
  .layer:first-child { margin-top: 0; }
  .layer.l1 { background: var(--c2); z-index: 2; }
  .layer.l2 { background: var(--c25); z-index: 1; }
  .cells { display: grid; grid-template-columns: 1fr 1fr; gap: 16px 14px; }
  .cell .k { font-size: 12.5px; color: var(--c5); }
  .cell .v { font-size: 25px; font-weight: 800; letter-spacing: -.02em; font-variant-numeric: tabular-nums; margin-top: 2px; line-height: 1.15; }
  .cell .s { font-size: 12px; margin-top: 3px; color: var(--faint); }
  .cell .s.up { color: var(--up); } .cell .s.down { color: var(--down); }

  /* ---------- lists: one capsule, rows inside it ---------- */
  .list { background: var(--c2); border-radius: 24px; overflow: hidden; box-shadow: var(--lift-sm); }
  .li { display: flex; align-items: center; gap: 12px; padding: 14px 18px; color: var(--c6); }
  .li + .li { border-top: 1px solid var(--line); }
  .li .ic { width: 38px; height: 38px; border-radius: 13px; background: var(--c3); display: grid; place-items: center; font-size: 17px; flex: none; }
  .li .ic.warn { background: rgba(227, 154, 159, .16); }
  .li .t { flex: 1; min-width: 0; }
  .li .t b { display: block; font-size: 14.5px; }
  .li .t small { color: var(--c5); font-size: 12px; }
  .li .n { font-weight: 800; font-size: 17px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .li .go { color: var(--c4); font-size: 20px; margin-left: -4px; }
  .li .n.warn { color: var(--down); } .li .n.ok { color: var(--up); }
  .meter { height: 8px; border-radius: 999px; background: var(--c3); overflow: hidden; margin-top: 8px; }
  .meter i { display: block; height: 100%; border-radius: 999px; background: linear-gradient(90deg, var(--c4), var(--c5)); }

  /* ---------- the older building blocks, in the same language ---------- */
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 12px; }
  .card2, .c { background: var(--c2); border-radius: 24px; padding: 16px 16px 14px; display: flex; flex-direction: column;
               min-width: 0; box-shadow: var(--lift-sm); border: 0; }
  .c b { font-size: 25px; font-weight: 800; display: block; line-height: 1.15; letter-spacing: -.02em; }
  .c span { font-size: 12px; color: var(--c5); display: block; margin-top: 3px; }
  .c.hi b, .c.good b { color: var(--c6); }
  .c2-top { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .c2-ic { font-size: 14px; flex: none; }
  .c2-label { font-size: 12.5px; color: var(--c5); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .c2-val { font-size: 27px; font-weight: 800; margin: 6px 0 0; line-height: 1.1; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
  .c2-foot { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; margin-top: 10px; }
  .c2-was { font-size: 11px; color: var(--faint); }
  .delta { display: inline-flex; align-items: center; gap: 3px; font-size: 11.5px; font-weight: 700; padding: 3px 9px; border-radius: 999px; }
  .delta.up { color: var(--up); background: rgba(127, 200, 169, .14); }
  .delta.down { color: var(--down); background: rgba(227, 154, 159, .14); }
  .delta.flat { color: var(--c5); background: var(--accent-soft); font-weight: 600; }
  .totals-grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 0; background: var(--c2);
                 border-radius: 24px; overflow: hidden; box-shadow: var(--lift-sm); }
  .totals-grid > div { padding: 14px 16px; border-top: 1px solid var(--line); }
  .totals-grid .t2 { grid-column: span 2; } .totals-grid .t3 { grid-column: span 3; }
  .totals-grid b { display: block; font-size: 18px; font-weight: 800; line-height: 1.2; }
  .totals-grid i { display: block; font-style: normal; font-size: 11px; color: var(--c5); margin-top: 3px; }
  .cmp-note { font-size: 12px; line-height: 1.55; color: var(--faint); margin: -8px 4px 16px; }
  .cmp-note b { color: var(--c5); }
  .live-strip { display: flex; align-items: center; gap: 10px; background: var(--c2); border-radius: 22px;
                padding: 13px 16px; margin-bottom: 12px; flex-wrap: wrap; box-shadow: var(--lift-sm); }
  .live-strip .ls-main { font-size: 14px; } .live-strip .ls-main b { font-size: 17px; margin-right: 3px; }
  .live-strip .ls-sub { font-size: 12px; color: var(--faint); flex-basis: 100%; margin: -4px 0 0 18px; }
  .live-strip.bad { background: linear-gradient(160deg, rgba(227, 154, 159, .18), var(--c2)); }
  .live-strip.bad .dot { background: var(--down); box-shadow: 0 0 0 4px rgba(227, 154, 159, .18); }
  .live-strip .ls-warn { font-size: 12.5px; color: var(--down); flex-basis: 100%; margin: 2px 0 0 18px; font-weight: 600; }
  .dayrow, .pcard, .geo, .person, .adreq { background: var(--c2); border-radius: 22px; padding: 14px 16px; margin-bottom: 10px;
                                          box-shadow: var(--lift-sm); border: 0; display: block; }
  .dayrow { display: flex; align-items: center; gap: 12px; }
  .dayrow .d { font-size: 15px; font-weight: 800; min-width: 76px; }
  .dayrow .m { display: flex; gap: 18px; flex: 1; flex-wrap: wrap; }
  .dayrow .m i { font-style: normal; font-size: 11px; color: var(--c5); display: block; }
  .dayrow .m u { text-decoration: none; font-size: 16px; font-weight: 700; }
  .dayrow .go, .pc-go { color: var(--c4); font-size: 22px; }
  .geo .top { display: flex; align-items: baseline; gap: 8px; }
  .geo .name { font-size: 14.5px; font-weight: 600; flex: 1; }
  .geo .pct { font-size: 16px; font-weight: 800; color: var(--c6); }
  .geo .num { font-size: 11.5px; color: var(--c5); margin-left: 6px; }
  .geo .track { height: 8px; background: var(--c3); border-radius: 999px; margin-top: 9px; overflow: hidden; }
  .geo .track i { display: block; height: 100%; border-radius: 999px; background: linear-gradient(90deg, var(--c4), var(--c5)); }
  .pcard { display: flex; align-items: center; gap: 12px; }
  .pc-avatar { width: 40px; height: 40px; border-radius: 14px; flex: none; background: var(--c3); display: grid; place-items: center; font-weight: 800; color: var(--c6); }
  .pc-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .pc-info b { font-size: 14.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 5px; }
  .pc-info small { font-size: 12px; color: var(--c5); }
  .pc-right { text-align: right; flex: none; } .pc-right b { font-size: 16px; display: block; } .pc-right small { font-size: 10.5px; color: var(--c5); }
  .badge-reg { color: var(--up); font-size: 12px; }
  .person b.nick { font-size: 22px; font-weight: 800; }
  .kv { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; margin-top: 12px; font-size: 13.5px; }
  .kv span { color: var(--c5); }
  .adreq.done { opacity: .5; }
  .ar-top { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; margin-bottom: 8px; }
  .ar-top b { font-size: 15.5px; line-height: 1.3; }
  .ar-price { font-size: 20px; font-weight: 800; white-space: nowrap; }
  .ar-price small { font-size: 11px; font-weight: 600; color: var(--c5); }
  .ar-line { font-size: 13.5px; line-height: 1.7; color: var(--c5); } .ar-line b { color: var(--c6); }
  .ar-line a { display: inline-block; margin-top: 6px; background: var(--c3); border-radius: 999px; padding: 6px 13px; font-weight: 600; font-size: 13px; }
  .search-box { width: 100%; padding: 13px 18px; border-radius: 999px; border: 0; background: var(--c2); color: var(--c6);
                font: inherit; font-size: 14.5px; margin-bottom: 12px; box-shadow: inset 0 2px 6px rgba(0, 0, 0, .35); outline: none; }
  .search-box::placeholder { color: var(--c4); }
  .do-form { display: contents; }
  .do-form button { border: 0; background: none; padding: 6px 0; font: inherit; color: var(--c4); text-decoration: underline; cursor: pointer; text-align: left; }
  .ar-line .do-form button { font-weight: 700; }
  .rv-reply-form { display: flex; gap: 8px; width: 100%; margin: 10px 0 0; }
  .rv-reply-form .search-box { margin: 0; flex: 1; }
  .rv-reply-go { border: 0; border-radius: 999px; padding: 0 16px; background: var(--c4); color: var(--c6); font: inherit; font-size: 13px; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
  th { color: var(--c5); font-size: 11px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; position: sticky; top: 0; background: var(--c1); }
  tr.click { cursor: pointer; } tr.click:active { background: var(--c2); }
  .wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; background: var(--c2); border-radius: 22px; padding: 4px 10px; box-shadow: var(--lift-sm); }
  .wrap th { background: var(--c2); }
  .chart { display: flex; align-items: flex-end; gap: 5px; height: 120px; padding-top: 14px; }
  .bar { flex: 1; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; height: 100%; }
  .bar .fill { width: 100%; background: linear-gradient(180deg, var(--c5), var(--c4)); border-radius: 8px 8px 0 0; min-height: 2px; }
  .bar small { font-size: 10px; color: var(--c6); margin: 3px 0 1px; } .bar span { font-size: 9px; color: var(--c4); }

  /* ---------- the 14-day chart ---------- */
  .tchart { position: relative; margin: 4px 0 2px; padding-top: 46px; touch-action: pan-y; user-select: none; -webkit-user-select: none;
            background: var(--c2); border-radius: 26px; padding: 50px 14px 12px; box-shadow: var(--lift-sm); }
  .tchart svg { display: block; width: 100%; height: 170px; overflow: visible; }
  .tc-line { fill: none; stroke: var(--c6); stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
  .tc-grid { stroke: var(--line); stroke-width: 1; }
  .tc-ax { fill: var(--c4); font-size: 9.5px; }
  .tc-cross { stroke: var(--c5); stroke-width: 1; opacity: 0; }
  .tc-dot { fill: var(--c1); stroke: var(--c6); stroke-width: 3; opacity: 0; }
  .tchart.live .tc-cross, .tchart.live .tc-dot { opacity: 1; }
  .tc-tip { position: absolute; top: 10px; pointer-events: none; opacity: 0; transform: translateX(-50%);
            background: var(--c3); border-radius: 14px; padding: 6px 12px; font-size: 11.5px; white-space: nowrap; line-height: 1.35;
            box-shadow: 0 10px 24px rgba(0, 0, 0, .45); transition: opacity .14s; }
  .tchart.live .tc-tip { opacity: 1; }
  .tc-tip b { font-size: 14px; font-weight: 800; margin-left: 5px; }
  .tc-tip i { font-style: normal; color: var(--c5); }
  .tc-tip u { display: block; text-decoration: none; color: var(--faint); font-size: 10.5px; }
  .tc-hint { font-size: 11.5px; color: var(--faint); text-align: center; margin: 8px 0 0; }

  /* ---------- bottom: refresh, then the floating menu ---------- */
  .adm-body { padding-bottom: 104px; animation: sectionIn .26s cubic-bezier(.2, .7, .3, 1); }
  .adm-body.leaving { opacity: .32; transition: opacity .12s; }
  @keyframes sectionIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  .refresh-bar { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 10px 14px;
                 margin: 26px 0 6px; font-size: 12px; color: var(--faint); }
  .rb-btn { background: var(--c2); border: 0; border-radius: 999px; color: var(--c6); font: inherit; font-size: 13px;
            font-weight: 600; padding: 10px 18px; cursor: pointer; box-shadow: var(--lift-sm); }
  .rb-auto { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .rb-auto input { width: 15px; height: 15px; accent-color: var(--c5); }
  .rb-time { flex-basis: 100%; text-align: center; }
  .adm-nav { position: fixed; left: 12px; right: 12px; bottom: calc(12px + env(safe-area-inset-bottom)); z-index: 50;
             display: grid; grid-template-columns: repeat(5, 1fr); background: rgba(17, 33, 45, .92);
             backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); border-radius: 26px; padding: 7px;
             box-shadow: 0 18px 40px rgba(0, 0, 0, .55), inset 0 1px 0 rgba(204, 208, 207, .08); max-width: 560px; margin: 0 auto; }
  .an-btn { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 8px 0; border-radius: 19px;
            color: var(--c4); font-size: 10.5px; font-weight: 600; }
  .an-btn svg { width: 21px; height: 21px; }
  .an-btn.on { background: var(--c3); color: var(--c6); }
  #admProg { position: fixed; top: 0; left: 0; height: 2.5px; width: 0; z-index: 90; opacity: 0;
             background: var(--c6); transition: width .2s ease-out, opacity .2s; }
  #admProg.on { opacity: 1; }

  /* the part you feel: anything tappable dips under the finger */
  .card2, .dayrow, .geo, .pcard, .seg a, .tabs a, .rb-btn, .an-btn, .c, .li, .back {
    transition: transform .12s cubic-bezier(.2, .7, .3, 1), background-color .16s;
  }
  .dayrow:active, .geo:active, .pcard:active, .c:active, a.li:active { transform: scale(.978); }
  .card2:active { transform: scale(.978); }
  .seg a:active, .tabs a:active, .rb-btn:active, .back:active { transform: scale(.94); }
  .an-btn:active { transform: scale(.9); }
  /* ================= the new look (15 Nov 2026) ================= */
  .brand { font-family: var(--disp); font-size: 22px; font-weight: 800; letter-spacing: .01em; }
  .brand small { font-family: system-ui, sans-serif; color: var(--c5); }
  .livepill { background: var(--c2); border: 1.5px solid var(--rim); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); color: var(--c5); }
  .livepill .dot { background: var(--cy); box-shadow: 0 0 0 4px rgba(70, 226, 255, .18); }
  h2 { font-family: var(--disp); font-size: 30px; font-weight: 800; letter-spacing: 0; margin: 10px 2px 18px; line-height: 1.15; }
  .sect, .h, .subsect { font-family: var(--disp); font-size: 22px; font-weight: 700; letter-spacing: 0; text-transform: none;
    color: #fff; margin: 30px 2px 14px; padding-top: 26px; border-top: 2px dashed rgba(160, 190, 255, .28); }
  .note, .cmp-note { color: var(--faint); }
  .back { background: var(--c2); border: 1.5px solid var(--rim); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); }

  /* capsules of glass with a light rim, like the reference's buttons */
  .card2, .c, .dayrow, .pcard, .geo, .person, .adreq, .live-strip, .tchart, .wrap, .totals-grid, .layer, .seg, .tabs, .search-box {
    border: 1.5px solid var(--rim) !important;
    backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
  }
  .card2, .c, .dayrow, .pcard, .geo, .person, .adreq, .live-strip, .tchart, .wrap, .totals-grid { background: var(--c2); border-radius: 26px; }
  .dayrow .go, .pc-go, .li .go { color: #fff; opacity: .8; font-size: 24px; }

  /* the hero is the cyan block of the reference: dark ink on bright cyan */
  .hero { background: linear-gradient(135deg, #5ce8ff, #3fd3f5 55%, #2bb8ee); color: var(--navy); border-radius: 30px;
          box-shadow: 0 20px 44px rgba(20, 160, 220, .35), inset 0 1px 0 rgba(255, 255, 255, .5); }
  .hero .k { color: rgba(6, 20, 58, .7); }
  .hero .v { font-family: var(--disp); font-weight: 800; color: var(--navy); font-size: 48px; }
  .hero .d { color: rgba(6, 20, 58, .75); }
  .hero .pill.up { background: rgba(6, 20, 58, .12); color: #046c45; }
  .hero .pill.down { background: rgba(6, 20, 58, .12); color: #a3122a; }
  .hero .pill.flat { background: rgba(6, 20, 58, .1); color: var(--navy); }
  .hero svg path, .hero svg polyline { stroke: var(--navy) !important; }
  .layer.l1 { background: rgba(58, 98, 190, .34); }
  .layer.l2 { background: rgba(40, 72, 160, .28); }

  /* lists are the white block of the reference: navy ink, dashed rules */
  .list { background: #fff; color: var(--navy); border-radius: 26px; box-shadow: 0 18px 40px rgba(0, 4, 20, .4); }
  .li { color: var(--navy); }
  .li + .li { border-top: 1.5px dashed rgba(6, 20, 58, .16); }
  .li .ic { background: #eaf2ff; }
  .li .ic.warn { background: #ffe6ea; }
  .li .t small { color: #5a6b95; }
  .li .go { color: var(--navy); opacity: .7; }
  .li .n.warn { color: #d0213f; } .li .n.ok { color: #0b9a62; }
  .meter { background: #e3ebff; } .meter i { background: linear-gradient(90deg, #2b6cf0, var(--cy)); }

  /* numbers in the wide display face */
  .c2-val, .c b, .cell .v, .totals-grid b, .ar-price, .person b.nick, .dayrow .d { font-family: var(--disp); font-weight: 700; }
  .c2-val { font-size: 25px; } .cell .v { font-size: 22px; }

  /* switches: a glass capsule, the chosen one white */
  .seg, .tabs { background: rgba(10, 30, 80, .45); box-shadow: none; }
  .seg a.on, .tabs a.on { background: #fff; color: var(--navy); box-shadow: 0 6px 16px rgba(0, 0, 0, .3); }
  .seg a, .tabs a { color: var(--c5); }

  .geo .track, .meter { background: rgba(255, 255, 255, .12); }
  .geo .track i { background: linear-gradient(90deg, #2b6cf0, var(--cy)); }
  .pc-avatar { background: linear-gradient(135deg, #2b6cf0, var(--cy)); color: #fff; border-radius: 50%; }
  .bar .fill { background: linear-gradient(180deg, var(--cy), #2b6cf0); }
  .tc-line { stroke: var(--cy); }
  .tc-dot { stroke: var(--cy); }
  .tc-tip { background: #fff; color: var(--navy); }
  .tc-tip i, .tc-tip u { color: #5a6b95; }
  th { background: #071a4a; } .wrap th { background: transparent; }
  .search-box { background: rgba(10, 30, 80, .45); color: #fff; }
  .search-box::placeholder { color: var(--c4); }
  .rv-reply-go, .ar-line a { background: #fff; color: var(--navy); }
  .live-strip .dot { background: var(--cy); box-shadow: 0 0 0 4px rgba(70, 226, 255, .18); }
  .live-strip.bad { background: linear-gradient(160deg, rgba(255, 143, 157, .25), var(--c2)); }
  .live-strip.bad .dot { background: var(--down); }

  /* the floating menu: dark glass, the open section in cyan */
  .adm-nav { background: rgba(3, 10, 30, .78); border: 1.5px solid var(--rim); }
  .an-btn { color: var(--c4); }
  .an-btn.on { background: rgba(70, 226, 255, .14); color: var(--cy); }
  #admProg { background: var(--cy); }
  .adm-stamp { text-align: center; font-size: 12px; color: var(--faint); margin: 26px 0 6px; }

  @media (min-width: 700px) { .adm-body, .adm-top { max-width: 620px; margin-left: auto; margin-right: auto; } }
  @media (prefers-reduced-motion: reduce) {
    .adm-body { animation: none; }
    .card2, .dayrow, .geo, .pcard, .seg a, .tabs a, .rb-btn, .an-btn, .c, .li, .back { transition: none; }
  }`;

const nowMskHms = () => {
  const d = new Date(Date.now() + 3 * 3600e3);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
};
const nowMskHm = () => nowMskHms().slice(0, 5);
// The five sections the owner actually checks, reached from a fixed bottom
// bar instead of scrolling past everything else to get to one of them.
const NAV_ITEMS = [
  ['obzor', 'Обзор', '<path d="M4 13h4v7H4zM10 8h4v12h-4zM16 4h4v16h-4z"/>'],
  ['people', 'Игроки', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14.8c1.6.8 2.6 2.5 3 5.2"/>'],
  ['sources', 'Откуда', '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>'],
  ['reviews', 'Отзывы', '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>'],
  ['watch', 'Честность', '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/>'],
];
// Sections that are not on the menu light up the one they belong to.
const NAV_PARENT = { days: 'obzor', audience: 'sources', premium: 'obzor', testers: 'obzor', app: 'obzor', asks: 'obzor' };
/* Живы ли боты — так, чтобы это было видно сразу, а не пришлось искать.

   Они существуют внутри процесса и не оставляют следов, пока их партия не
   закончится, поэтому «ботов нет» и «боты есть, просто не нужны» снаружи
   выглядят одинаково. Один раз это уже стоило суток на выяснение самого
   факта. Теперь полоска краснеет и говорит, что именно не так. */
const botStrip = () => {
  // A fault here must never take the dashboard down with it: this is the
  // widget that exists to report trouble, not to cause it.
  try { return renderBotStrip(); }
  catch (e) { return `<div class="live-strip bad"><span class="dot"></span>
    <span class="ls-main"><b>Не удалось прочитать состояние ботов</b></span>
    <span class="ls-warn">${esc(String(e && e.message || e))}</span></div>`; }
};

const renderBotStrip = () => {
  const b = botStatus();
  const up = process.uptime();
  if (!b.ready) {
    return `<div class="live-strip bad"><span class="dot"></span>
      <span class="ls-main"><b>Боты не запустились</b></span>
      <span class="ls-warn">${esc(b.reason || 'причина неизвестна')}</span></div>`;
  }
  const trouble = b.lastError ? `сбой в лобби: ${esc(b.lastError)}`
    : b.awake === 0 ? 'ни одного за столом'
    : b.idle === 0 ? 'все заняты — свободных нет, новых партий не будет'
    : (up > 900 && b.gamesSinceBoot === 0) ? 'ни одной партии за всё время работы'
    : b.waitingTooLong > 5 ? `${b.waitingTooLong} застряли в комнатах` : '';
  const inRooms = b.inRooms || {};
  return `<div class="live-strip ${trouble ? 'bad' : ''}">
  <span class="dot"></span>
  <span class="ls-main">🤖 <b>${b.awake}</b> ботов сейчас за столом, всего ${b.total}</span>
  <span class="ls-sub">свободных ${b.idle} · играют ${inRooms.playing || 0} · ждут в комнатах ${inRooms.open || 0} · партий с запуска ${b.gamesSinceBoot} · работает ${Math.round(up / 60)} мин</span>
  ${trouble ? `<span class="ls-warn">⚠️ ${trouble}</span>` : ''}
</div>`;
};

const bottomNav = (active) => {
  const on = NAV_PARENT[active] || active;
  return `<nav class="adm-nav">${NAV_ITEMS.map(([id, label, icon]) =>
    `<a class="an-btn ${on === id ? 'on' : ''}" href="/admin?view=${id}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>${label}</a>`
  ).join('')}</nav>`;
};

// "Пятница, 13 ноября" in Moscow time, for the header
const WEEKDAY_RU = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
const MONTH_RU_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const mskDateLong = () => {
  const d = new Date(Date.now() + 3 * 3600e3);
  return `${WEEKDAY_RU[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTH_RU_GEN[d.getUTCMonth()]}`;
};

// The page used to carry <meta http-equiv="refresh" content="60">, which
// reloaded it out from under whoever was reading — mid-scroll, mid-tap, every
// minute, on every section. Refreshing is now a button. Auto-refresh is still
// available for leaving the dashboard up on a screen, but it is off unless
// asked for, it holds its place on the page, and it stops while the tab is in
// the background.
const adminPage = (title, body, active = 'obzor') => `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#02060f">
<meta http-equiv="Cache-Control" content="no-store">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%23253745'/%3E%3Crect x='6' y='9' width='9' height='6' rx='2' fill='white'/%3E%3Crect x='17' y='9' width='9' height='6' rx='2' fill='white'/%3E%3Crect x='6' y='17' width='20' height='6' rx='2' fill='white'/%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Unbounded:wght@500;700;800&display=swap">
<title>${title}</title><style>${ADMIN_CSS}</style></head><body>
<div id="admProg"></div>
<header class="adm-top">
  <div class="brand">WallRush<small>${mskDateLong()} · ${nowMskHm()} МСК</small></div>
  <div class="livepill"><span class="dot"></span><b>${realOnline().toLocaleString('ru')}</b> сейчас</div>
</header>
<div class="adm-body">${body}
<p class="adm-stamp">данные на ${nowMskHms()} МСК · потяни вниз, чтобы обновить</p>
</div>
${bottomNav(active)}
<script>
(function () {
'use strict';
var KEY = 'adm-auto', POS = 'adm-scroll';
var prog = document.getElementById('admProg');
var timer = null;

/* ---------- scroll position across a manual refresh ---------- */
var saved = sessionStorage.getItem(POS);
if (saved) {
  sessionStorage.removeItem(POS);
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  var y0 = parseInt(saved, 10) || 0;
  window.scrollTo(0, y0);
  requestAnimationFrame(function () { window.scrollTo(0, y0); });
}
window.admReload = function () {
  sessionStorage.setItem(POS, String(window.scrollY));
  location.reload();
};

/* ---------- numbers count up when they come into view ---------- */
function countUp(root) {
  var els = root.querySelectorAll('.c2-val, .totals-grid b, .hero .v, .cell .v, .li .n');
  if (!window.IntersectionObserver) return;
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      io.unobserve(e.target);
      run(e.target);
    });
  }, { threshold: .25 });
  for (var i = 0; i < els.length; i++) {
    /* Only whole numbers count up. Stripping every non-digit turned the rating
       4.6 into 46 and left it there — the animation writes the number back, so
       the average on this page had been wrong since the day it was added. Any
       value that is not plain digits (a rating, a percentage, a dash) is left
       exactly as the server wrote it. */
    var raw = els[i].textContent.replace(/[\s\u00a0]/g, '');
    if (!/^\d+$/.test(raw)) continue;
    var target = parseInt(raw, 10);
    if (!target || target < 2) continue;
    els[i].dataset.to = target;
    io.observe(els[i]);
  }
  function run(el) {
    var to = parseInt(el.dataset.to, 10), t0 = 0;
    var dur = 620;
    function step(ts) {
      if (!t0) t0 = ts;
      var k = Math.min(1, (ts - t0) / dur);
      k = 1 - Math.pow(1 - k, 3);                       // ease out, lands softly
      el.textContent = Math.round(to * k).toLocaleString('ru');
      if (k < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
}

/* ---------- the 14-day chart, drawn to the real pixel width so the
     finger lands exactly where the eye says it should ---------- */
function chart(root) {
  var box = root.querySelector('.tchart');
  if (!box) return;
  var data;
  try { data = JSON.parse(box.getAttribute('data-series') || '[]'); } catch (e) { return; }
  if (!data.length) return;
  var NS = 'http://www.w3.org/2000/svg';
  var tip = document.createElement('div');
  tip.className = 'tc-tip';
  var svg, pts, dot, cross, W, H = 170, PADL = 30, PADR = 8, PADT = 14, PADB = 20;

  function draw() {
    W = box.clientWidth || 340;
    box.textContent = '';
    svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', W); svg.setAttribute('height', H);
    var max = 1;
    for (var i = 0; i < data.length; i++) max = Math.max(max, data[i][1]);
    // round the scale top to a step a human would pick (1/2/2.5/5 x 10^n).
    // ceil(max/4)*4 gave gridlines like 605 and 1815, which both printed "2k".
    var raw = max / 4, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var norm = raw / mag;
    var step = mag * (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10);
    step = Math.max(1, step);   // these are counts of people, never fractions
    var nice = step * 4;
    var axLabel = function (v) {
      if (v >= 1000) { var k = v / 1000; return (k === Math.round(k) ? k : k.toFixed(1)) + 'k'; }
      return String(Math.round(v));
    };
    var x = function (i) { return PADL + (W - PADL - PADR) * (data.length < 2 ? .5 : i / (data.length - 1)); };
    var yv = function (v) { return PADT + (H - PADT - PADB) * (1 - v / nice); };

    for (var g = 0; g <= 4; g++) {
      var gv = nice * g / 4, gy = yv(gv);
      var ln = document.createElementNS(NS, 'line');
      ln.setAttribute('class', 'tc-grid');
      ln.setAttribute('x1', PADL); ln.setAttribute('x2', W - PADR);
      ln.setAttribute('y1', gy); ln.setAttribute('y2', gy);
      svg.appendChild(ln);
      var tx = document.createElementNS(NS, 'text');
      tx.setAttribute('class', 'tc-ax'); tx.setAttribute('x', 0); tx.setAttribute('y', gy + 3);
      tx.textContent = axLabel(gv);
      svg.appendChild(tx);
    }
    pts = [];
    var d = '', a = '';
    for (var j = 0; j < data.length; j++) {
      var px = x(j), py = yv(data[j][1]);
      pts.push([px, py]);
      d += (j ? 'L' : 'M') + px.toFixed(1) + ' ' + py.toFixed(1);
    }
    a = d + 'L' + x(data.length - 1).toFixed(1) + ' ' + yv(0) + 'L' + x(0).toFixed(1) + ' ' + yv(0) + 'Z';
    var grad = document.createElementNS(NS, 'linearGradient');
    grad.setAttribute('id', 'tcFill'); grad.setAttribute('x1', '0'); grad.setAttribute('y1', '0');
    grad.setAttribute('x2', '0'); grad.setAttribute('y2', '1');
    grad.innerHTML = '<stop offset="0" stop-color="#8FB3C9" stop-opacity=".38"/>' +
                     '<stop offset="1" stop-color="#8FB3C9" stop-opacity="0"/>';
    svg.appendChild(grad);
    var area = document.createElementNS(NS, 'path');
    area.setAttribute('d', a); area.setAttribute('fill', 'url(#tcFill)');
    svg.appendChild(area);
    var line = document.createElementNS(NS, 'path');
    line.setAttribute('d', d); line.setAttribute('class', 'tc-line');
    svg.appendChild(line);
    // the line draws itself in, left to right
    try {
      var len = line.getTotalLength();
      line.style.strokeDasharray = len; line.style.strokeDashoffset = len;
      line.style.transition = 'stroke-dashoffset .9s ease-out';
      requestAnimationFrame(function () { line.style.strokeDashoffset = 0; });
    } catch (e) {}

    for (var k2 = 0; k2 < data.length; k2++) {
      if (data.length > 7 && k2 % 2) continue;
      var lb = document.createElementNS(NS, 'text');
      lb.setAttribute('class', 'tc-ax'); lb.setAttribute('text-anchor', 'middle');
      lb.setAttribute('x', x(k2)); lb.setAttribute('y', H - 4);
      lb.textContent = data[k2][0];
      svg.appendChild(lb);
    }
    cross = document.createElementNS(NS, 'line');
    cross.setAttribute('class', 'tc-cross');
    cross.setAttribute('y1', PADT - 6); cross.setAttribute('y2', H - PADB);
    svg.appendChild(cross);
    dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('class', 'tc-dot'); dot.setAttribute('r', 4.5);
    svg.appendChild(dot);
    box.appendChild(svg);
    box.appendChild(tip);
  }

  function at(clientX) {
    var r = svg.getBoundingClientRect();
    var px = clientX - r.left, best = 0, bd = 1e9;
    for (var i = 0; i < pts.length; i++) {
      var d2 = Math.abs(pts[i][0] - px);
      if (d2 < bd) { bd = d2; best = i; }
    }
    return best;
  }
  function show(i) {
    box.classList.add('live');
    cross.setAttribute('x1', pts[i][0]); cross.setAttribute('x2', pts[i][0]);
    dot.setAttribute('cx', pts[i][0]); dot.setAttribute('cy', pts[i][1]);
    var row = data[i];
    tip.innerHTML = '<i>' + row[0] + '</i><b>' + Number(row[1]).toLocaleString('ru') + '</b>' +
      (row[2] === undefined ? '' : '<u>' + row[2] + '</u>');
    // keep the bubble inside the card
    var half = tip.offsetWidth / 2 + 6;
    tip.style.left = Math.max(half, Math.min(W - half, pts[i][0])) + 'px';
  }
  function hide() { box.classList.remove('live'); }

  draw();
  box.addEventListener('pointerdown', function (e) { show(at(e.clientX)); box.setPointerCapture(e.pointerId); });
  box.addEventListener('pointermove', function (e) { if (box.classList.contains('live')) show(at(e.clientX)); });
  box.addEventListener('pointerup', hide);
  box.addEventListener('pointercancel', hide);
  box.addEventListener('pointerleave', hide);
  // one resize handler for the page, not a new one per section swap
  chartRedraw = function () { if (document.body.contains(box)) draw(); };
}
var chartRedraw = null, chartResizeTimer = null;
window.addEventListener('resize', function () {
  clearTimeout(chartResizeTimer);
  chartResizeTimer = setTimeout(function () { if (chartRedraw) chartRedraw(); }, 150);
});

/* No refresh button and no refreshing by itself any more (owner, 15 Nov
   2026): the browser's own pull-down does it. */
try { localStorage.removeItem(KEY); } catch (e) {}

function enhance(root) { countUp(root); chart(root); }

/* ---------- section switching without the white blink ---------- */
var busy = false;
function go(url, push, form) {
  if (busy) return;
  busy = true;
  var old = document.querySelector('.adm-body');
  old.classList.add('leaving');
  prog.classList.add('on'); prog.style.width = '45%';
  fetch(url, form ? { method: 'POST', body: form, credentials: 'same-origin' } : { headers: { 'X-Requested-With': 'adm' }, credentials: 'same-origin' })
    .then(function (r) { if (!r.ok) throw 0; if (form) { var u = new URL(r.url); url = u.pathname + u.search; } return r.text(); })
    .then(function (html) {
      var doc = new DOMParser().parseFromString(html, 'text/html');
      var fresh = doc.querySelector('.adm-body');
      var nav = doc.querySelector('.adm-nav');
      if (!fresh) throw 0;
      prog.style.width = '100%';
      old.replaceWith(fresh);
      if (nav) document.querySelector('.adm-nav').replaceWith(nav);
      if (doc.title) document.title = doc.title;
      if (push) history.pushState({}, '', url);
      window.scrollTo(0, 0);
      enhance(fresh);
      busy = false;
      setTimeout(function () { prog.classList.remove('on'); prog.style.width = '0'; }, 220);
    })
    .catch(function () { busy = false; location.href = form ? '/admin' : url; });   // fall back to a plain load
}

document.addEventListener('click', function (e) {
  var a = e.target.closest && e.target.closest('a[href]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target) return;
  var href = a.getAttribute('href') || '';
  if (href.indexOf('/admin') !== 0) return;
  e.preventDefault();
  go(href, true);
});
document.addEventListener('submit', function (e) {
  var f = e.target;
  if (!f.action || f.action.indexOf('/admin') === -1) return;
  e.preventDefault();
  var q = new URLSearchParams(new FormData(f));
  if (f.method === 'post') return go(f.getAttribute('action'), true, q);
  go(f.getAttribute('action') + '?' + q.toString(), true);
});
window.addEventListener('popstate', function () { go(location.pathname + location.search, false); });

enhance(document);
})();
</script>
</body></html>`;

// ---- period ranges for the Обзор dashboard: today / yesterday / 7d / 30d.
//
// The rule that makes a percentage mean anything: the two windows must cover
// the same amount of clock. "Today" is only a few hours old, so it is compared
// against yesterday CUT AT THE SAME TIME OF DAY, not against all 24 hours of
// it — that mistake made every morning look like a collapse. The multi-day
// windows use whole finished days and leave today out, because half a day
// dropped into a 7-day total drags it down for no real reason.
const mskMidnightIso = (dayIndex) => new Date(dayIndex * dayMs - 3 * 3600e3).toISOString();
function periodRange(p) {
  const now = Date.now();            // read once, so "now" and "now − 24h" line up exactly
  const today = mskDayStart(now);
  const nowIso = new Date(now).toISOString();
  if (p === 'yesterday') {
    return {
      from: mskMidnightIso(today - 1), to: mskMidnightIso(today),
      prevFrom: mskMidnightIso(today - 2), prevTo: mskMidnightIso(today - 1),
      label: 'вчера', vs: 'позавчера',
    };
  }
  if (p === 'week' || p === 'month') {
    const days = p === 'week' ? 7 : 30;
    return {
      from: mskMidnightIso(today - days), to: mskMidnightIso(today),
      prevFrom: mskMidnightIso(today - 2 * days), prevTo: mskMidnightIso(today - days),
      label: `${days} полных дней (без сегодня)`, vs: `прошлые ${days} дней`,
    };
  }
  return {
    from: mskMidnightIso(today), to: nowIso,
    // yesterday, same midnight-to-now slice of the day
    prevFrom: mskMidnightIso(today - 1), prevTo: new Date(now - dayMs).toISOString(),
    label: 'сегодня', vs: `вчера к ${nowMskHm()}`,
  };
}
async function periodStats(from, to) {
  const { data } = await supa.rpc('admin_period_stats', { from_ts: from, to_ts: to });
  const r = data?.[0] || {};
  return {
    newPeople: Number(r.new_people || 0), active: Number(r.active || 0),
    games: Number(r.games || 0), humans: Number(r.humans || 0),
  };
}
// null = refuse to print a number (nothing to compare against) rather than
// invent "+100%" out of a previous window that was empty.
const pct = (cur, prev) => prev ? Math.round(100 * (cur - prev) / prev) : null;
// The previous value is printed next to the arrow on purpose: a percentage
// nobody can check is a percentage nobody should trust.
const deltaHtml = (p, was, vs) => {
  if (was === undefined) return '';                       // card with nothing to compare to
  if (p === null) return `<div class="c2-foot"><span class="delta flat">нет данных за тот период</span></div>`;
  const cls = p > 0 ? 'up' : p < 0 ? 'down' : 'flat';
  const arrow = p > 0 ? '▲' : p < 0 ? '▼' : '=';
  // Name the period the number belongs to. It used to just say "было 29 449",
  // which reads as yesterday's total — while the Дни page showed 32 097 for
  // the same day, because that one counts the whole 24 hours and this one
  // stops at the same time of day as now.
  return `<div class="c2-foot"><span class="delta ${cls}">${arrow} ${Math.abs(p)}%</span>` +
    `<span class="c2-was">${vs ? esc(vs) + ' — ' : 'было '}${was}</span></div>`;
};
const statCard = (icon, label, value, p, was, vs) =>
  `<div class="card2"><div class="c2-top"><span class="c2-ic">${icon}</span><span class="c2-label">${esc(label)}</span></div>` +
  `<div class="c2-val">${value}</div>${deltaHtml(p, was, vs)}</div>`;

// display name for a visitor row: 📲 = installed the game as an app
// installed but hasn't launched from the icon for a week while still visiting
// in the browser → most likely removed the app (the platform gives no direct
// uninstall signal, this is the honest best guess)
const maybeDeleted = (v) => Boolean(v.installed_at) &&
  (!v.standalone_at || (Date.now() - new Date(v.standalone_at).getTime() > 7 * dayMs &&
    new Date(v.last_seen).getTime() > new Date(v.standalone_at).getTime()));

/* The browser gives us a timezone, not a country, so map the common zones to
   a country name. Anything unknown falls back to the zone's own city. */
const COUNTRY_BY_TZ = {
  'Asia/Tehran': '🇮🇷 Иран',
  'Asia/Calcutta': '🇮🇳 Индия', 'Asia/Kolkata': '🇮🇳 Индия',
  'Asia/Tashkent': '🇺🇿 Узбекистан', 'Asia/Samarkand': '🇺🇿 Узбекистан',
  'Europe/Istanbul': '🇹🇷 Турция', 'Asia/Istanbul': '🇹🇷 Турция',
  'Asia/Dushanbe': '🇹🇯 Таджикистан',
  'Asia/Bishkek': '🇰🇬 Киргизия',
  'Asia/Ashgabat': '🇹🇲 Туркменистан',
  'Asia/Baku': '🇦🇿 Азербайджан', 'Asia/Yerevan': '🇦🇲 Армения', 'Asia/Tbilisi': '🇬🇪 Грузия',
  'Europe/Kiev': '🇺🇦 Украина', 'Europe/Kyiv': '🇺🇦 Украина', 'Europe/Uzhgorod': '🇺🇦 Украина', 'Europe/Zaporozhye': '🇺🇦 Украина',
  'Europe/Minsk': '🇧🇾 Беларусь',
  'Europe/Chisinau': '🇲🇩 Молдова', 'Europe/Tiraspol': '🇲🇩 Молдова',
  'Asia/Baghdad': '🇮🇶 Ирак', 'Asia/Kabul': '🇦🇫 Афганистан', 'Asia/Karachi': '🇵🇰 Пакистан',
  'Asia/Dhaka': '🇧🇩 Бангладеш', 'Asia/Kathmandu': '🇳🇵 Непал', 'Asia/Colombo': '🇱🇰 Шри-Ланка',
  'Asia/Dubai': '🇦🇪 ОАЭ', 'Asia/Riyadh': '🇸🇦 Саудовская Аравия', 'Asia/Qatar': '🇶🇦 Катар',
  'Asia/Kuwait': '🇰🇼 Кувейт', 'Asia/Muscat': '🇴🇲 Оман', 'Asia/Bahrain': '🇧🇭 Бахрейн',
  'Asia/Amman': '🇯🇴 Иордания', 'Asia/Beirut': '🇱🇧 Ливан', 'Asia/Damascus': '🇸🇾 Сирия',
  'Asia/Jerusalem': '🇮🇱 Израиль', 'Asia/Tel_Aviv': '🇮🇱 Израиль',
  'Asia/Tokyo': '🇯🇵 Япония', 'Asia/Seoul': '🇰🇷 Южная Корея', 'Asia/Shanghai': '🇨🇳 Китай',
  'Asia/Hong_Kong': '🇭🇰 Гонконг', 'Asia/Taipei': '🇹🇼 Тайвань',
  'Asia/Jakarta': '🇮🇩 Индонезия', 'Asia/Manila': '🇵🇭 Филиппины', 'Asia/Bangkok': '🇹🇭 Таиланд',
  'Asia/Ho_Chi_Minh': '🇻🇳 Вьетнам', 'Asia/Saigon': '🇻🇳 Вьетнам',
  'Asia/Kuala_Lumpur': '🇲🇾 Малайзия', 'Asia/Singapore': '🇸🇬 Сингапур',
  'Africa/Accra': '🇬🇭 Гана', 'Africa/Dakar': '🇸🇳 Сенегал', 'Africa/Abidjan': '🇨🇮 Кот-д’Ивуар',
  'Africa/Mogadishu': '🇸🇴 Сомали', 'Africa/Addis_Ababa': '🇪🇹 Эфиопия', 'Africa/Douala': '🇨🇲 Камерун',
  'Africa/Dar_es_Salaam': '🇹🇿 Танзания', 'Africa/Bamako': '🇲🇱 Мали', 'Africa/Kampala': '🇺🇬 Уганда',
  'Africa/Ouagadougou': '🇧🇫 Буркина-Фасо', 'Africa/Lome': '🇹🇬 Того', 'Africa/Conakry': '🇬🇳 Гвинея',
  'Africa/Kinshasa': '🇨🇩 ДР Конго', 'Africa/Lubumbashi': '🇨🇩 ДР Конго', 'Africa/Luanda': '🇦🇴 Ангола',
  'Africa/Niamey': '🇳🇪 Нигер', 'Africa/Ndjamena': '🇹🇩 Чад', 'Africa/Freetown': '🇸🇱 Сьерра-Леоне',
  'Africa/Monrovia': '🇱🇷 Либерия', 'Africa/Banjul': '🇬🇲 Гамбия', 'Africa/Bissau': '🇬🇼 Гвинея-Бисау',
  'Africa/Nouakchott': '🇲🇷 Мавритания', 'Africa/Harare': '🇿🇼 Зимбабве', 'Africa/Lusaka': '🇿🇲 Замбия',
  'Africa/Maputo': '🇲🇿 Мозамбик', 'Africa/Kigali': '🇷🇼 Руанда', 'Africa/Juba': '🇸🇸 Южный Судан',
  'Indian/Reunion': '🇷🇪 Реюньон', 'Indian/Antananarivo': '🇲🇬 Мадагаскар', 'Indian/Mauritius': '🇲🇺 Маврикий',
  'Asia/Ulaanbaatar': '🇲🇳 Монголия', 'Asia/Katmandu': '🇳🇵 Непал',
  'Asia/Rangoon': '🇲🇲 Мьянма', 'Asia/Yangon': '🇲🇲 Мьянма', 'Asia/Makassar': '🇮🇩 Индонезия',
  'Asia/Pontianak': '🇮🇩 Индонезия', 'Asia/Phnom_Penh': '🇰🇭 Камбоджа', 'Asia/Vientiane': '🇱🇦 Лаос',
  'America/Sao_Paulo': '🇧🇷 Бразилия', 'America/Fortaleza': '🇧🇷 Бразилия', 'America/Bahia': '🇧🇷 Бразилия',
  'America/Recife': '🇧🇷 Бразилия', 'America/Manaus': '🇧🇷 Бразилия',
  'America/Caracas': '🇻🇪 Венесуэла', 'America/Mexico_City': '🇲🇽 Мексика', 'America/Monterrey': '🇲🇽 Мексика',
  'America/Bogota': '🇨🇴 Колумбия', 'America/Lima': '🇵🇪 Перу', 'America/Santiago': '🇨🇱 Чили',
  'America/Buenos_Aires': '🇦🇷 Аргентина', 'America/Argentina/Buenos_Aires': '🇦🇷 Аргентина',
  'America/Guayaquil': '🇪🇨 Эквадор', 'America/La_Paz': '🇧🇴 Боливия', 'America/Asuncion': '🇵🇾 Парагвай',
  'America/Montevideo': '🇺🇾 Уругвай', 'America/Santo_Domingo': '🇩🇴 Доминикана',
  'America/Guatemala': '🇬🇹 Гватемала', 'America/Tegucigalpa': '🇭🇳 Гондурас',
  'America/Port-au-Prince': '🇭🇹 Гаити', 'America/Havana': '🇨🇺 Куба',
  'America/Toronto': '🇨🇦 Канада', 'America/Vancouver': '🇨🇦 Канада', 'America/Edmonton': '🇨🇦 Канада',
  'Europe/Belgrade': '🇷🇸 Сербия', 'Europe/Bucharest': '🇷🇴 Румыния', 'Europe/Sofia': '🇧🇬 Болгария',
  'Europe/Athens': '🇬🇷 Греция', 'Europe/Zagreb': '🇭🇷 Хорватия', 'Europe/Sarajevo': '🇧🇦 Босния',
  'Europe/Skopje': '🇲🇰 Македония', 'Europe/Tirane': '🇦🇱 Албания', 'Europe/Bratislava': '🇸🇰 Словакия',
  'Europe/Ljubljana': '🇸🇮 Словения', 'Europe/Stockholm': '🇸🇪 Швеция', 'Europe/Oslo': '🇳🇴 Норвегия',
  'Europe/Copenhagen': '🇩🇰 Дания', 'Europe/Helsinki': '🇫🇮 Финляндия',
  'Australia/Sydney': '🇦🇺 Австралия', 'Australia/Melbourne': '🇦🇺 Австралия',
  'Pacific/Auckland': '🇳🇿 Новая Зеландия',
  'Africa/Cairo': '🇪🇬 Египет', 'Africa/Algiers': '🇩🇿 Алжир', 'Africa/Casablanca': '🇲🇦 Марокко',
  'Africa/Tunis': '🇹🇳 Тунис', 'Africa/Tripoli': '🇱🇾 Ливия', 'Africa/Lagos': '🇳🇬 Нигерия',
  'Africa/Nairobi': '🇰🇪 Кения', 'Africa/Johannesburg': '🇿🇦 ЮАР', 'Africa/Khartoum': '🇸🇩 Судан',
  'Europe/London': '🇬🇧 Великобритания', 'Europe/Dublin': '🇮🇪 Ирландия',
  'Europe/Berlin': '🇩🇪 Германия', 'Europe/Paris': '🇫🇷 Франция', 'Europe/Madrid': '🇪🇸 Испания',
  'Europe/Rome': '🇮🇹 Италия', 'Europe/Lisbon': '🇵🇹 Португалия', 'Europe/Amsterdam': '🇳🇱 Нидерланды',
  'Europe/Brussels': '🇧🇪 Бельгия', 'Europe/Vienna': '🇦🇹 Австрия', 'Europe/Zurich': '🇨🇭 Швейцария',
  'Europe/Warsaw': '🇵🇱 Польша', 'Europe/Prague': '🇨🇿 Чехия', 'Europe/Budapest': '🇭🇺 Венгрия',
  'Europe/Bucharest': '🇷🇴 Румыния', 'Europe/Sofia': '🇧🇬 Болгария', 'Europe/Athens': '🇬🇷 Греция',
  'Europe/Stockholm': '🇸🇪 Швеция', 'Europe/Oslo': '🇳🇴 Норвегия', 'Europe/Helsinki': '🇫🇮 Финляндия',
  'Europe/Copenhagen': '🇩🇰 Дания', 'Europe/Belgrade': '🇷🇸 Сербия', 'Europe/Zagreb': '🇭🇷 Хорватия',
  'Europe/Vilnius': '🇱🇹 Литва', 'Europe/Riga': '🇱🇻 Латвия', 'Europe/Tallinn': '🇪🇪 Эстония',
  'America/Sao_Paulo': '🇧🇷 Бразилия', 'America/Bahia': '🇧🇷 Бразилия', 'America/Fortaleza': '🇧🇷 Бразилия',
  'America/Recife': '🇧🇷 Бразилия', 'America/Manaus': '🇧🇷 Бразилия', 'America/Belem': '🇧🇷 Бразилия',
  'America/Mexico_City': '🇲🇽 Мексика', 'America/Bogota': '🇨🇴 Колумбия', 'America/Lima': '🇵🇪 Перу',
  'America/Santiago': '🇨🇱 Чили', 'America/Caracas': '🇻🇪 Венесуэла',
  'America/Argentina/Buenos_Aires': '🇦🇷 Аргентина', 'America/Buenos_Aires': '🇦🇷 Аргентина',
  'America/Toronto': '🇨🇦 Канада', 'America/Vancouver': '🇨🇦 Канада', 'America/Edmonton': '🇨🇦 Канада',
  'America/Winnipeg': '🇨🇦 Канада', 'America/Halifax': '🇨🇦 Канада',
  'Australia/Sydney': '🇦🇺 Австралия', 'Australia/Melbourne': '🇦🇺 Австралия',
  'Australia/Brisbane': '🇦🇺 Австралия', 'Australia/Perth': '🇦🇺 Австралия',
  'Pacific/Auckland': '🇳🇿 Новая Зеландия',
};
// whole-country zone families that would be tedious to list one by one
const TZ_PREFIX_COUNTRY = [
  [/^Asia\/(Almaty|Qostanay|Kostanay|Aqtobe|Aktobe|Aqtau|Aktau|Atyrau|Oral|Qyzylorda|Kyzylorda)$/, '🇰🇿 Казахстан'],
  [/^America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Detroit|Anchorage|Boise|Indiana|Kentucky|Juneau|Nome|Sitka|Adak|Menominee|North_Dakota)/, '🇺🇸 США'],
  [/^Pacific\/(Honolulu)$/, '🇺🇸 США'],
  [/^Europe\/(Moscow|Kaliningrad|Samara|Volgograd|Saratov|Astrakhan|Kirov|Ulyanovsk)$/, '🇷🇺 Россия'],
  [/^Asia\/(Yekaterinburg|Omsk|Novosibirsk|Barnaul|Tomsk|Novokuznetsk|Krasnoyarsk|Irkutsk|Chita|Yakutsk|Khandyga|Vladivostok|Ust-Nera|Magadan|Sakhalin|Srednekolymsk|Kamchatka|Anadyr)$/, '🇷🇺 Россия'],
];
function countryOf(tz) {
  if (!tz) return '🏳️ Неизвестно';
  if (COUNTRY_BY_TZ[tz]) return COUNTRY_BY_TZ[tz];
  for (const [re, name] of TZ_PREFIX_COUNTRY) if (re.test(tz)) return name;
  return '🌍 ' + String(tz).split('/').pop().replace(/_/g, ' ');
}

const visName = (v, byId) => {
  const prof = v.user_id ? byId.get(v.user_id) : null;
  const base = prof ? prof.nick : (v.last_nick || '—');
  return (v.installed_at ? (maybeDeleted(v) ? '📲❓ ' : '📲 ') : '') + base;
};

/* Everything in the admin that changes something is a POST to one address: a
   link can be followed by a preview, a prefetch or another site; a form sent
   from our own page cannot (see adminDoor). */
const doBtn = (fields, label, style = '') => `<form method="post" action="/admin/do" class="do-form">${
  Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')
}<button type="submit"${style ? ` style="${style}"` : ''}>${label}</button></form>`;
const BLUE_BTN = 'padding:8px 12px;border-radius:10px;background:#1a73e8;color:#fff;text-decoration:none;font-weight:700';

app.post('/admin/do', express.urlencoded({ extended: false, limit: '64kb', parameterLimit: 20 }), async (req, res) => {
  if (!dbEnabled) return res.send('DB is off');
  const b = req.body || {};
  const back = (view) => res.redirect(303, '/admin?view=' + view);
  const id = Number(b.id) || 0;
  try {
    /* Taking somebody off the leaderboards, or putting them back. A flag hides
       the account from both tables and stops it gaining points; nothing is
       deleted, and the same button undoes it. The decision is the owner's. */
    if (b.do === 'flag') {
      const who = String(b.who || ''), on = b.on === '1';
      if (/^u:[0-9a-f-]{36}$/.test(who)) await supa.from('profiles').update({ flagged: on }).eq('id', who.slice(2));
      else if (/^d:[A-Za-z0-9-]{8,64}$/.test(who)) await supa.from('visitors').update({ flagged: on }).eq('device_id', who.slice(2));
      if (on) await supa.rpc('day_points_drop', { w: who });
      return back('watch');
    }
    if (b.do === 'reply' && id) {
      const text = String(b.text || '').trim().slice(0, 500);
      await supa.from('reviews').update({ reply: text || null, reply_at: text ? new Date().toISOString() : null }).eq('id', id);
      return back('reviews');
    }
    if (b.do === 'hide' && id) {
      await supa.from('reviews').update({ hidden: b.on === '1' }).eq('id', id);
      return back(b.from === 'asks' ? 'asks' : 'reviews');
    }
    if (b.do === 'ask_done' && id) {
      await supa.from('player_requests').update({ done_at: new Date().toISOString() }).eq('id', id).is('done_at', null);
      return back('asks');
    }
    /* The owner has put these testers' addresses into the list in Play Console:
       mark them, and tell each one on their phone that the test is open. */
    if (b.do === 'tester_add') {
      const ids = String(b.ids || '').split(',').filter(x => /^[0-9a-f-]{36}$/.test(x)).slice(0, 200);
      if (ids.length) {
        const { data: fresh } = await supa.from('android_testers').update({ added_at: new Date().toISOString() })
          .in('user_id', ids).is('added_at', null).select('user_id');
        for (const r of fresh || []) {
          sendUserPush(r.user_id, (l) => (TESTER_PUSH[l] || TESTER_PUSH.en)).catch(() => {});
        }
      }
      return back('testers');
    }
  } catch (e) { console.error(`admin ${b.do} failed:`, e.message); }
  back('obzor');
});

app.get('/admin', async (req, res) => {
  if (!dbEnabled) return res.send('DB is off');

  const num = (n) => Number(n || 0).toLocaleString('ru');
  const cnt = async (q) => (await q).count || 0;
  const today = mskDayStart(Date.now());
  const todayStartIso = new Date(today * dayMs - 3 * 3600e3).toISOString();
  const view = ['obzor', 'people', 'audience', 'sources', 'days', 'reviews', 'watch', 'premium', 'testers', 'app', 'asks'].includes(String(req.query.view))
    ? String(req.query.view) : 'obzor';


  let content = '';

  if (view === 'people') {
    // ----- journal: filtered and paged IN the database so the filters and
    // counts apply to everyone, not just the first page -----
    const [totalPeople, played, installs, regs] = await Promise.all([
      cnt(supa.from('visitors').select('*', { count: 'exact', head: true })),
      cnt(supa.from('visitors').select('*', { count: 'exact', head: true }).gt('games', 0)),
      cnt(supa.from('visitors').select('*', { count: 'exact', head: true }).not('installed_at', 'is', null)),
      cnt(supa.from('visitors').select('*', { count: 'exact', head: true }).not('user_id', 'is', null)),
    ]);

    const f = String(req.query.f || 'all');
    const q = String(req.query.q || '').trim().slice(0, 40);
    const PAGE = 100;
    const page = Math.max(1, parseInt(String(req.query.pg || '1'), 10) || 1);

    const applyFilter = (sel) => {
      let x = sel;
      if (f === 'played') x = x.gt('games', 0);
      else if (f === 'zero') x = x.eq('games', 0);
      else if (f === 'inst') x = x.not('installed_at', 'is', null);
      else if (f === 'reg') x = x.not('user_id', 'is', null);
      if (q) x = x.ilike('last_nick', `%${likeEscape(q)}%`);
      return x;
    };
    const [{ count: found }, { data: pageRows }] = await Promise.all([
      applyFilter(supa.from('visitors').select('*', { count: 'exact', head: true })),
      applyFilter(supa.from('visitors')
        .select('device_id, first_seen, last_seen, visits, games, last_nick, user_id, lang, tz, installed_at, standalone_at'))
        .order('last_seen', { ascending: false })
        .range((page - 1) * PAGE, page * PAGE - 1),
    ]);
    // Only the nicknames for the rows actually on screen. This used to pull
    // every profile in the database (4000+ rows) on every single page view,
    // just to look up a hundred names.
    const pageUserIds = [...new Set((pageRows || []).map(v => v.user_id).filter(Boolean))];
    const { data: profs } = pageUserIds.length
      ? await supa.from('profiles').select('id, nick, wins, losses').in('id', pageUserIds)
      : { data: [] };
    const byId = new Map((profs || []).map(p => [p.id, p]));
    const total = found || 0;
    const pages = Math.max(1, Math.ceil(total / PAGE));
    const link = (o = {}) => {
      const p = { view: 'people', f, ...(q ? { q } : {}), ...o };
      return '/admin?' + Object.entries(p).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    };
    const tab = (id, label, n) =>
      `<a class="${f === id ? 'on' : ''}" href="${link({ f: id, pg: 1 })}">${label} (${num(n)})</a>`;
    const cardsHtml = (pageRows || []).map(v => {
      const prof = v.user_id ? byId.get(v.user_id) : null;
      const href = `/admin/v?d=${encodeURIComponent(v.device_id)}`;
      return `<a class="pcard" href="${href}">
        <div class="pc-avatar">${esc((v.last_nick || '?')[0].toUpperCase())}</div>
        <div class="pc-info">
          <b>${esc(visName(v, byId))}${prof ? ' <span class="badge-reg">✔</span>' : ''}</b>
          <small>${esc(countryOf(v.tz))} · заходил ${mskFmt(v.last_seen)}</small>
        </div>
        <div class="pc-right"><b${v.games > 0 ? '' : ' style="color:var(--down)"'}>${num(v.games)}</b><small>партий</small></div>
        <span class="pc-go">›</span>
      </a>`;
    }).join('') || '<p class="note">Никого не нашлось</p>';
    const pager = pages > 1 ? `<div class="tabs" style="margin-top:12px">
      ${page > 1 ? `<a href="${link({ pg: page - 1 })}">‹ Назад</a>` : ''}
      <a class="on">${page} из ${pages}</a>
      ${page < pages ? `<a href="${link({ pg: page + 1 })}">Дальше ›</a>` : ''}
    </div>` : '';

    content = `
<h2>Люди (📲 = установил приложение)</h2>
<form method="get" action="/admin">
  <input type="hidden" name="view" value="people">
  <input type="hidden" name="f" value="${esc(f)}">
  <input class="search-box" name="q" value="${esc(q)}" placeholder="Поиск по нику…" autocomplete="off">
</form>
<div class="tabs">
  ${tab('all', 'Все', totalPeople)}
  ${tab('played', '🎮 Играли', played)}
  ${tab('zero', '👀 Только смотрели', totalPeople - played)}
  ${tab('inst', '📲 Установили', installs)}
  ${tab('reg', '✔ Регистрация', regs)}
</div>
<p class="note">${q ? `Найдено: ${num(total)}` : `Всего в этом фильтре: ${num(total)}`} · показано по ${PAGE} на странице</p>
${pager}
${cardsHtml}
${pager}`;
  } else if (view === 'audience') {
    // ----- who the audience is: countries, ranks, streaks -----
    const geoPeriod = String(req.query.p || 'all');
    const geoFromTs = geoPeriod === 'today' ? todayStartIso
      : geoPeriod === 'week' ? new Date(Date.now() - 7 * dayMs).toISOString() : null;

    const dayAgoIso = new Date(Date.now() - dayMs).toISOString().slice(0, 10);
    const rankBand = (table, r, i, extra) => {
      const next = RANKS[i + 1];
      let q = supa.from(table).select('*', { count: 'exact', head: true }).gte('points', r.min);
      if (next) q = q.lt('points', next.min);
      if (extra) q = extra(q);
      return cnt(q);
    };
    const [tzRes, streakAliveN, streak3, streak7, streakTopRow, guestBands, accountBands, botBands] = await Promise.all([
      supa.rpc('admin_timezones', { from_ts: geoFromTs }),
      cnt(supa.from('visitors').select('*', { count: 'exact', head: true }).gte('streak_day', dayAgoIso).gt('streak', 0)),
      cnt(supa.from('visitors').select('*', { count: 'exact', head: true }).gte('streak_day', dayAgoIso).gte('streak', 3)),
      cnt(supa.from('visitors').select('*', { count: 'exact', head: true }).gte('streak_day', dayAgoIso).gte('streak', 7)),
      supa.from('visitors').select('streak_best').order('streak_best', { ascending: false }).limit(1).maybeSingle(),
      // guests who never played are not "Rookies", they are visitors — exclude them
      Promise.all(RANKS.map((r, i) => rankBand('visitors', r, i, (q) => q.gt('games', 0)))),
      Promise.all(RANKS.map((r, i) => rankBand('profiles', r, i))),
      Promise.all(RANKS.map((r, i) => rankBand('bot_players', r, i))),
    ]);
    const bestStreak = streakTopRow?.data?.streak_best || 0;
    const rankCounts = RANKS.map((_, i) => guestBands[i] + accountBands[i]);
    const botTotal = botBands.reduce((a, b) => a + b, 0);
    const ranked = rankCounts.reduce((a, b) => a + b, 0) - (rankCounts[0] || 0);

    const agg = new Map(); // country -> { people, games }
    for (const r of (tzRes?.data || [])) {
      const name = countryOf(r.tz);
      const c = agg.get(name) || { people: 0, games: 0 };
      c.people += Number(r.people) || 0;
      c.games += Number(r.games) || 0;
      agg.set(name, c);
    }
    const list = [...agg.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.people - a.people);
    const sum = list.reduce((s, c) => s + c.people, 0) || 1;
    const pTab = (id, label) =>
      `<a class="${geoPeriod === id ? 'on' : ''}" href="/admin?view=audience&p=${id}">${label}</a>`;
    const geoRows = list.slice(0, 30).map(c => {
      const p = 100 * c.people / sum;
      return `<div class="geo">
        <div class="top"><span class="name">${esc(c.name)}</span><span class="pct">${p.toFixed(1)}%</span></div>
        <div class="track"><i style="width:${Math.max(1, p).toFixed(1)}%"></i></div>
        <div class="num">${num(c.people)} чел. · ${num(c.games)} партий за всё время</div>
      </div>`;
    }).join('');
    const rest = list.slice(30).reduce((s, c) => s + c.people, 0);

    content = `<h2>Откуда</h2>
<div class="seg"><a class="${view === 'audience' ? 'on' : ''}" href="/admin?view=audience">Страны и звания</a><a class="${view === 'sources' ? 'on' : ''}" href="/admin?view=sources">Источники</a></div>
<p class="sect">🔥 Серии дней <span class="note" style="font-weight:400">— живая = играл сегодня или вчера</span></p>
<div class="grid2">
  ${statCard('🔥', 'Живых серий', num(streakAliveN), null)}
  ${statCard('📈', '3 дня и больше', num(streak3), null)}
  ${statCard('🗓️', 'Неделя и больше', num(streak7), null)}
  ${statCard('🏅', 'Рекорд серии', num(bestStreak), null)}
</div>

<p class="sect" style="margin-top:22px">🏆 Звания <span class="note" style="font-weight:400">— ${num(ranked)} выбрались из Новичка · ${num(botTotal)} ботов в таблице лидеров не учтены</span></p>
<div class="grid2">
  ${RANKS.map((r, i) => statCard(r.icon, RANK_RU[r.key] || r.key, num(rankCounts[i]), null)).join('')}
</div>

<p class="sect" style="margin-top:22px">🌍 Страны — ${list.length}</p>
<div class="tabs">${pTab('all', 'За всё время')}${pTab('week', '7 дней')}${pTab('today', 'Сегодня')}</div>
${geoRows || '<p class="note">Пока нет данных за этот период.</p>'}
${rest ? `<p class="note">+ ещё ${num(rest)} чел. из остальных стран</p>` : ''}
<p class="note">Страна определяется по часовому поясу устройства — это близко к правде, но не паспорт: через VPN человек может выглядеть как из другой страны.</p>`;
  } else if (view === 'sources') {
    /* ----- where the traffic comes from -----
       Arrivals alone decide nothing, so each channel is shown with what
       happened after the click: how many started a game at all, and how many
       were still here the next day. */
    const period = String(req.query.p || 'week');
    const fromTs = period === 'today' ? todayStartIso
      : period === 'week' ? new Date(Date.now() - 7 * dayMs).toISOString() : null;
    const { data: srcRows } = await supa.rpc('admin_sources', { from_ts: fromTs });
    const list = (srcRows || []).map(r => ({
      name: r.source, people: Number(r.people) || 0,
      played: Number(r.played) || 0, kept: Number(r.kept) || 0, games: Number(r.games) || 0,
    }));
    const sum = list.reduce((s, c) => s + c.people, 0) || 1;
    const pTab = (id, label) =>
      `<a class="${period === id ? 'on' : ''}" href="/admin?view=sources&p=${id}">${label}</a>`;
    const rowsHtml = list.map(c => {
      const p = 100 * c.people / sum;
      const pPlayed = c.people ? Math.round(100 * c.played / c.people) : 0;
      const pKept = c.people ? Math.round(100 * c.kept / c.people) : 0;
      return `<div class="geo">
        <div class="top"><span class="name">${esc(c.name)}</span><span class="pct">${p.toFixed(1)}%</span></div>
        <div class="track"><i style="width:${Math.max(1, p).toFixed(1)}%"></i></div>
        <div class="num">${num(c.people)} чел. · сыграли ${pPlayed}% · вернулись ${pKept}% · ${num(c.games)} партий</div>
      </div>`;
    }).join('');
    content = `<h2>Откуда</h2>
<div class="seg"><a class="${view === 'audience' ? 'on' : ''}" href="/admin?view=audience">Страны и звания</a><a class="${view === 'sources' ? 'on' : ''}" href="/admin?view=sources">Источники</a></div>
<div class="tabs">${pTab('all', 'За всё время')}${pTab('week', 'За 7 дней')}${pTab('today', 'Сегодня')}</div>
${rowsHtml || '<p class="note">Пока нет данных за этот период.</p>'}
<p class="note"><b>Определяется само.</b> Instagram, TikTok, Facebook и Telegram открывают ссылки во встроенном браузере, который называет себя по имени — такие заходы распознаются без всяких меток. Google, Яндекс, Reddit и обычные сайты видно по переходу. «Прямые» — это те, кто набрал адрес руками с экрана видео: их не определить никак.</p>
<p class="note"><b>Метки нужны только для мелочей.</b> Отличить один ролик от другого или проверить платный посев: <code>wallrush.online/?f=reels_walls</code>, <code>/?f=tg_kanal1</code>. Метка сильнее автоопределения и запоминается при первом заходе навсегда.</p>
<p class="note">«Сыграли» — начали хотя бы одну партию. «Вернулись» — заходили ещё через сутки после первого раза.</p>`;
  } else if (view === 'reviews') {
    /* ----- what players think -----
       Everything is here, not only what the site shows: the ones and twos are
       the whole point of asking. Two averages, deliberately: the one visitors
       see (four and five stars, the ones printed on /reviews) and the real one
       across every rating given. */
    // The numbers are counted by the database; the list below it is the last
    // 300, which is all anyone reads. Counting from the list is what made this
    // page say 300 when there were 382.
    const [{ data: all }, stats] = await Promise.all([
      supa.from('reviews')
        .select('id, nick, stars, body, lang, is_public, hidden, likes, reply, created_at, device_id')
        .order('created_at', { ascending: false }).limit(300),
      reviewStats(),
    ]);
    const list = all || [];
    const total = stats.count;
    const trueAvg = stats.avg;
    const goodCount = stats.spread.filter(x => x.stars >= 4).reduce((a, x) => a + x.count, 0);
    const goodSum = stats.spread.filter(x => x.stars >= 4).reduce((a, x) => a + x.count * x.stars, 0);
    const shownAvg = goodCount ? goodSum / goodCount : 0;
    const byStar = stats.spread.map(x => [x.stars, x.count]);
    const maxStar = Math.max(1, ...byStar.map(([, n]) => n));
    const bars = byStar.map(([n, c]) => `<div class="geo">
      <div class="top"><span class="name">${'★'.repeat(n)}</span><span class="pct">${num(c)}</span></div>
      <div class="track"><i style="width:${Math.max(1, 100 * c / maxStar).toFixed(1)}%"></i></div>
    </div>`).join('');
    const card = (r) => {
      const bad = r.stars <= 3;
      // every rating is on the page now; what differs is whether the words are
      const state = r.hidden ? 'скрыт' : 'на сайте';
      return `<div class="pcard" style="align-items:flex-start;flex-wrap:wrap">
        <div class="pc-avatar" style="background:${bad ? 'var(--down)' : 'var(--up)'}">${r.stars}</div>
        <div class="pc-info">
          <b>${esc(r.nick || 'без ника')} <span class="note" style="font-weight:400">· ${state} · ${mskFmt(r.created_at)}${r.likes ? ' · ♥ ' + r.likes : ''}</span></b>
          <small>${r.body ? esc(r.body) : '<i>без текста, только оценка</i>'}</small>
          ${r.reply ? `<small style="color:var(--accent)"><b>Твой ответ:</b> ${esc(r.reply)}</small>` : ''}
          ${doBtn({ do: 'hide', id: r.id, on: r.hidden ? 0 : 1 }, r.hidden ? '↩︎ вернуть на сайт' : '✕ убрать с сайта')}
        </div>
        ${r.body ? `<form class="rv-reply-form" method="post" action="/admin/do">
          <input type="hidden" name="do" value="reply">
          <input type="hidden" name="id" value="${r.id}">
          <input class="search-box" name="text" maxlength="500" placeholder="${r.reply ? 'Изменить ответ…' : 'Ответить на отзыв…'}" value="${esc(r.reply || '')}" autocomplete="off">
          <button class="rv-reply-go" type="submit">Ответить</button>
        </form>` : ''}
      </div>`;
    };
    const bad = list.filter(r => r.stars <= 3);
    content = `<h2>Отзывы игроков</h2>
<div class="grid2">
  ${statCard('🌐', 'Средняя на сайте', trueAvg ? trueAvg.toFixed(1) : '—')}
  ${statCard('🙂', 'Средняя по хорошим', shownAvg ? shownAvg.toFixed(1) : '—')}
  ${statCard('⭐', 'Всего оценок', num(total))}
  ${statCard('✍️', 'С текстом', num(list.filter(r => r.body).length) + (total > list.length ? ' из 300' : ''))}
</div>
<p class="note">На странице <a href="/reviews">wallrush.online/reviews</a> видно <b>всё</b>: и оценки, и тексты, включая плохие. Писать может только тот, у кого есть аккаунт или сыграно 10+ партий. Любой отзыв можно убрать с сайта одним нажатием — но убирать стоит мат и спам, а не критику: страница без единой жалобы читается как подчищенная.</p>
<p class="sect">Как распределились</p>
${bars}
${total > list.length ? `<p class="note">Цифры выше — по всем ${num(total)} оценкам. Списки ниже — последние ${num(list.length)}.</p>` : ''}
<p class="sect" style="margin-top:22px">😕 Недовольные (1–3) <span class="note" style="font-weight:400">— ${num(bad.length)}, наружу не попадают</span></p>
${bad.map(card).join('') || '<p class="note">Пока никто не жаловался.</p>'}
<p class="sect" style="margin-top:22px">🙂 Довольные (4–5)</p>
${list.filter(r => r.stars >= 4).map(card).join('') || '<p class="note">Пока пусто.</p>'}`;
  } else if (view === 'premium') {
    /* ----- Premium: who paid, when, how much; cancellations and refunds -----
       Read only when this page is opened: a few small queries, nothing that
       runs in the background or costs anything while nobody looks. */
    // ask lava.top what has been paid before showing anything (bounded wait)
    const sync = await Promise.race([syncFromLava({ sample: req.query.sync === '1' }), new Promise(r => setTimeout(() => r(syncState()), 8000))]);
    const nowIso = new Date().toISOString();
    const [{ data: events }, { data: contracts }, { count: tried }] = await Promise.all([
      supa.from('premium_events').select('event_type, contract_id, email, amount, currency, outcome, created_at')
        .order('id', { ascending: false }).limit(200),
      supa.from('premium_contracts').select('contract_id, user_id, email, plan, status, paid_until, created_at')
        .not('paid_until', 'is', null).order('paid_until', { ascending: false }).limit(300),
      supa.from('premium_contracts').select('contract_id', { count: 'exact', head: true }).is('paid_until', null),
    ]);
    const uids = [...new Set((contracts || []).map(c => c.user_id).filter(Boolean))];
    const nicks = new Map();
    if (uids.length) {
      const { data: ps } = await supa.from('profiles').select('id, nick').in('id', uids);
      for (const p of ps || []) nicks.set(p.id, p.nick);
    }
    const money = (a, c) => a == null ? '' : (c === 'RUB' ? `${num(a)} ₽` : `$${a}`);
    const paidEv = (events || []).filter(e => /payment\.success/.test(e.event_type));
    const sum = {};
    for (const e of paidEv) sum[e.currency || '?'] = (sum[e.currency || '?'] || 0) + Number(e.amount || 0);
    const sumTxt = Object.entries(sum).map(([c, a]) => money(Math.round(a * 100) / 100, c)).join(' + ') || '0';
    const active = (contracts || []).filter(c => c.paid_until > nowIso && c.status !== 'refunded');
    const STATUS_RU = { active: 'продлевается', cancelled: 'автопродление выключено', renew_off: 'игрок выключил автопродление (в lava.top отменим за 2 дня до списания)', past_due: 'продление не прошло', refunded: 'деньги возвращены', manual: 'выдан вручную', failed: 'оплата не прошла' };
    const EV_RU = {
      'payment.success': '✅ оплата', 'payment.failed': '❌ оплата не прошла',
      'subscription.recurring.payment.success': '🔁 продление', 'subscription.recurring.payment.failed': '⚠️ продление не прошло',
      'subscription.cancelled': '⏹ автопродление выключено',
    };
    const evName = (t) => EV_RU[t] || (/refund/i.test(t) ? '↩️ возврат денег' : /chargeback/i.test(t) ? '🏦 чарджбэк (через банк)' : t);
    const buyer = (c) => `<div class="adreq${c.paid_until > nowIso ? '' : ' done'}">
        <div class="ar-top"><b>${esc(nicks.get(c.user_id) || '— аккаунт не найден')}</b><span class="ar-price">${c.plan === 'year' ? 'год' : 'месяц'}</span></div>
        <div class="ar-line">${esc(c.email)}</div>
        <div class="ar-line">Куплено ${mskDdMm(c.created_at.slice(0, 10))} · до <b>${mskDdMm(c.paid_until.slice(0, 10))}</b> · ${esc(STATUS_RU[c.status] || c.status)}</div>
      </div>`;
    const evRow = (e) => `<div class="ar-line">${mskDdMm(e.created_at.slice(0, 10))} ${e.created_at.slice(11, 16)} UTC · ${evName(e.event_type)} ${money(e.amount, e.currency)} · ${esc(e.email || '')}${/no_user/.test(e.outcome || '') ? ' · <b>игрок не найден</b>' : ''}</div>`;
    const stops = (events || []).filter(e => /refund|chargeback|cancel/i.test(e.event_type));
    // switched off in the game, charge in under two days, still not cancelled at lava.top
    const soonIso = new Date(Date.now() + 2 * dayMs).toISOString();
    const overdue = (contracts || []).filter(c => c.status === 'renew_off' && c.paid_until < soonIso);
    const { data: cancelFails } = await supa.from('premium_hooks').select('at, body')
      .eq('reason', 'cancel_failed').order('id', { ascending: false }).limit(5);
    content = `<h2>💎 Premium</h2>
<div class="grid2">
  ${statCard('💎', 'Сейчас с Premium', num(active.length))}
  ${statCard('💵', 'Оплачено всего', sumTxt)}
  ${statCard('🧾', 'Оплат и продлений', num(paidEv.length))}
  ${statCard('👀', 'Открыли оплату, не заплатили', num(tried || 0))}
</div>
<p class="note" style="margin:6px 0 6px">Сверка с lava.top: ${sync.ok ? `оплаченных счетов там ${num(sync.found)}, новых сейчас добавлено ${num(sync.applied)}` : `не удалась${sync.error ? ' — ' + esc(sync.error) : ''}`} · <a href="/admin?view=premium&sync=1">проверить ещё раз</a></p>
<p class="note" style="margin:6px 0 14px">Суммы — до комиссии lava.top (8%). Деньги и возвраты — в кабинете lava.top → «Продажи». Возврат: игрок пишет на ads@wallrush.online в течение 14 дней с оплаты → возвращаешь в lava.top → Premium снимется сам.</p>
${overdue.length ? `<div class="adreq" style="border:1px solid var(--down)"><div class="ar-top"><b>⚠️ Не удалось отменить в lava.top: ${num(overdue.length)}</b></div><div class="ar-line">Эти игроки выключили автопродление, а lava.top не дала отменить подписку. Отмени вручную в кабинете lava.top, иначе их спишут: ${overdue.map(c => esc(nicks.get(c.user_id) || c.email)).join(', ')}</div>${(cancelFails || []).map(f => `<div class="ar-line">${mskDdMm(f.at.slice(0, 10))} ${f.at.slice(11, 16)} UTC · ответ lava.top: ${esc(JSON.stringify(f.body).slice(0, 160))}</div>`).join('')}</div>` : ''}
${await adHealth()}
<p class="sect">Покупатели</p>
${(contracts || []).map(buyer).join('') || '<p class="note">Пока никто не купил.</p>'}
<p class="sect" style="margin-top:22px">Отмены и возвраты</p>
<div class="adreq">${stops.map(evRow).join('') || '<p class="note">Ни одной.</p>'}</div>
<p class="sect" style="margin-top:22px">Все события от lava.top — последние 200</p>
<div class="adreq">${(events || []).map(evRow).join('') || '<p class="note">Пока ни одного.</p>'}</div>`;
  } else if (view === 'app') {
    /* ----- the Google Play app -----
       Devices: every launch since 12 Dec 2026 (/api/app/ping). Accounts: also
       the signed-in players the closed test counted from 25 Nov. Premium rows
       on top and lit, with when it started and when it ends. */
    const now = Date.now(), nowIso = new Date(now).toISOString();
    const ago = (d) => new Date(now - d * dayMs).toISOString();
    const devCount = async (since) => {
      let q = supa.from('app_devices').select('device_id', { count: 'exact', head: true });
      if (since) q = q.gte('last_at', since);
      const { count } = await q; return count || 0;
    };
    const [devAll, dev1, dev7] = await Promise.all([devCount(null), devCount(ago(1)), devCount(ago(7))]);
    const acc = new Map();   // user_id -> { days, first, last }
    const { data: tr } = await supa.from('android_testers').select('user_id, app_days, app_first, app_last').gt('app_days', 0).limit(5000);
    for (const r of tr || []) acc.set(r.user_id, { days: r.app_days, first: r.app_first, last: r.app_last });
    const { data: dv } = await supa.from('app_devices').select('user_id, days, first_at, last_at').not('user_id', 'is', null).limit(5000);
    for (const r of dv || []) {
      const a = acc.get(r.user_id) || { days: 0, first: null, last: null };
      a.days = Math.max(a.days, r.days);
      if (!a.first || r.first_at < a.first) a.first = r.first_at;
      if (!a.last || r.last_at.slice(0, 10) > String(a.last).slice(0, 10)) a.last = r.last_at;
      acc.set(r.user_id, a);
    }
    const ids = [...acc.keys()];
    const prof = new Map(), deals = new Map();
    for (let i = 0; i < ids.length; i += 300) {
      const part = ids.slice(i, i + 300);
      const { data: ps } = await supa.from('profiles').select('id, nick, premium_until').in('id', part);
      for (const x of ps || []) prof.set(x.id, x);
      const { data: cs } = await supa.from('premium_contracts').select('user_id, contract_id, plan, status, created_at, paid_until')
        .in('user_id', part).gt('paid_until', nowIso);
      for (const c of cs || []) { if (!deals.has(c.user_id)) deals.set(c.user_id, []); deals.get(c.user_id).push(c); }
    }
    const kind = (c) => c.contract_id.startsWith('tester:') ? 'тест' : c.contract_id.startsWith('tourney:') ? 'турнир' : `куплен (${c.plan === 'year' ? 'год' : c.plan === 'half' ? '6 мес' : 'месяц'})`;
    const list = ids.map(id => {
      const p = prof.get(id) || {}, a = acc.get(id), cs = deals.get(id) || [];
      const on = Boolean(p.premium_until && p.premium_until > nowIso);
      const from = cs.length ? cs.map(c => c.created_at).sort()[0] : null;
      return { id, nick: p.nick || '—', ...a, on, until: p.premium_until, from, why: [...new Set(cs.map(kind))].join(' + ') };
    }).sort((x, y) => (y.on - x.on) || String(y.last || '').localeCompare(String(x.last || '')));
    const prem = list.filter(r => r.on);
    const d = (iso) => iso ? mskDdMm(String(iso).slice(0, 10)) : '—';
    const left = (iso) => Math.max(0, Math.ceil((new Date(iso).getTime() - now) / dayMs));
    const row = (r) => `<div class="ar-line" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;${r.on ? 'background:linear-gradient(90deg,#fff3c4,#ffe08a);border-radius:12px;padding:10px 12px;margin:6px 0;color:#3a2a00' : ''}">
      <b>${r.on ? '💎 ' : ''}${esc(r.nick)}</b>
      <small>· дней в приложении: <b>${r.days || 0}</b> · первый раз ${d(r.first)} · последний ${d(r.last)}</small>
      ${r.on ? `<small style="width:100%">Premium: с <b>${d(r.from)}</b> до <b>${d(r.until)}</b> (осталось ${left(r.until)} дн.)${r.why ? ` · ${esc(r.why)}` : ''}</small>` : ''}
    </div>`;
    content = `<h2>📲 Приложение Google Play</h2>
<div class="grid2">
  ${statCard('📲', 'Устройств открывали', num(devAll))}
  ${statCard('🟢', 'Открывали за сутки', num(dev1))}
  ${statCard('📅', 'Открывали за 7 дней', num(dev7))}
  ${statCard('👤', 'Аккаунтов в приложении', num(list.length))}
  ${statCard('💎', 'Из них с Premium', num(prem.length))}
</div>
<p class="note" style="margin:6px 0 14px">Устройства считаются с 12 декабря (все запуски, и гости). Аккаунты — вошедшие в приложении игроки, с 25 ноября. Сколько всего скачиваний — в Play Console → Статистика.</p>
<p class="sect">С Premium (${num(prem.length)})</p>
<div class="adreq">${prem.map(row).join('') || '<p class="note">Пока никого.</p>'}</div>
<p class="sect" style="margin-top:22px">Остальные (${num(list.length - prem.length)})</p>
<div class="adreq">${list.filter(r => !r.on).map(row).join('') || '<p class="note">Пока никого.</p>'}</div>`;
  } else if (view === 'testers') {
    /* ----- testers of the Google Play app -----
       New requests on top. The owner copies the addresses into Play Console
       (Closed testing → Testers → the list → paste, comma-separated), then
       taps "Добавил", and the player gets a notification that the test is open. */
    const { data: rows } = await supa.from('android_testers')
      .select('user_id, gmail, created_at, added_at, app_days, app_last, premium_given_at')
      .not('gmail', 'is', null).order('created_at', { ascending: false }).limit(500);
    const list = rows || [];
    const nicks = new Map();
    const uids = list.map(r => r.user_id);
    if (uids.length) {
      const { data: ps } = await supa.from('profiles').select('id, nick').in('id', uids);
      for (const p of ps || []) nicks.set(p.id, p.nick);
    }
    const waiting = list.filter(r => !r.added_at);
    const added = list.filter(r => r.added_at);
    const playing = list.filter(r => r.app_days > 0);
    const done14 = list.filter(r => r.app_days >= 14);
    const row = (r) => `<div class="ar-line" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <b>${esc(nicks.get(r.user_id) || '—')}</b> <span style="user-select:all">${esc(r.gmail)}</span>
      <small>· заявка ${mskDdMm(r.created_at.slice(0, 10))}${r.added_at ? ` · добавлен ${mskDdMm(r.added_at.slice(0, 10))}` : ''} · дней в приложении: <b>${r.app_days}</b>${r.premium_given_at ? ' · 💎 выдан' : ''}</small>
      ${r.added_at ? '' : `${doBtn({ do: 'tester_add', ids: r.user_id }, '✅ Добавил', 'margin-left:auto;' + BLUE_BTN)}`}
    </div>`;
    content = `<h2>📱 Тестировщики Android</h2>
<div class="grid2">
  ${statCard('🆕', 'Ждут добавления', num(waiting.length))}
  ${statCard('✅', 'Добавлены', num(added.length))}
  ${statCard('📲', 'Играли в приложении', num(playing.length))}
  ${statCard('🏁', '14 дней и больше', num(done14.length))}
</div>
<p class="note" style="margin:6px 0 14px">Как добавить: скопируй почты ниже → Play Console → ракета → «Закрытое тестирование» → alpha → «Количество тестировщиков» → стрелка → у «WallRush testers» → вставь в поле → Enter → «Сохранить изменения». Потом нажми здесь «✅ Добавил» — игрокам придёт уведомление, что можно скачивать.</p>
${waiting.length ? `<p class="sect">Почты всех, кто ждёт (скопируй разом)</p>
<textarea readonly style="width:100%;min-height:70px;box-sizing:border-box;font:inherit;padding:10px;border-radius:10px" onclick="this.select()">${esc(waiting.map(r => r.gmail).join(', '))}</textarea>
<p style="margin:8px 0 18px">${doBtn({ do: 'tester_add', ids: waiting.map(r => r.user_id).join(',') }, `✅ Добавил всех (${num(waiting.length)})`, BLUE_BTN)}</p>` : ''}
<p class="sect">Ждут добавления</p>
<div class="adreq">${waiting.map(row).join('') || '<p class="note">Новых заявок нет.</p>'}</div>
<p class="sect" style="margin-top:22px">Добавлены</p>
<div class="adreq">${added.map(row).join('') || '<p class="note">Пока никого.</p>'}</div>`;
  } else if (view === 'asks') {
    /* ----- withdrawals from Premium and complaints ----- */
    const { data: rows } = await supa.from('player_requests').select('*').order('id', { ascending: false }).limit(200);
    const open = (rows || []).filter(r => !r.done_at), old = (rows || []).filter(r => r.done_at).slice(0, 50);
    const rids = open.map(r => r.review_id).filter(Boolean);
    const texts = new Map();
    if (rids.length) {
      const { data: rv } = await supa.from('reviews').select('id, body, hidden').in('id', rids);
      for (const r of rv || []) texts.set(r.id, r);
    }
    const WHY = { abuse: 'оскорбление, ненависть', personal: 'чужие личные данные', spam: 'реклама, спам', illegal: 'нарушает закон', other: 'другое' };
    const ask = (r) => {
      const rv = texts.get(r.review_id);
      const till = new Date(new Date(r.created_at).getTime() + WITHDRAW_DAYS * 86400e3).toISOString().slice(0, 10);
      const head = r.kind === 'withdraw' ? '💸 Вернуть деньги за Premium' : `⚑ Жалоба: ${WHY[r.reason] || ''}`;
      return `<div class="adreq${r.done_at ? ' done' : ''}">
        <div class="ar-top"><b>№${r.id} · ${head}</b><span class="note">${mskFmt(r.created_at)}</span></div>
        ${r.kind === 'withdraw'
          ? `<div class="ar-line">Ник <b>${esc(r.nick || '—')}</b> · <span style="user-select:all">${esc(r.email || '')}</span></div>
             <div class="ar-line">Счёт lava.top: <span style="user-select:all">${esc(r.target || '')}</span></div>
             ${r.done_at ? '' : `<div class="ar-line">Верните деньги в кабинете lava.top до <b>${mskDdMm(till)}</b>, напишите игроку письмо «Отказ получен ${mskFmt(r.created_at)}, деньги отправлены» и нажмите «Готово».</div>`}`
          : `<div class="ar-line">На кого: <b>${esc(r.target || '—')}</b>${rv ? ` · отзыв: «${esc(rv.body || 'без текста')}»` : ''}</div>
             ${r.note ? `<div class="ar-line">Пояснение: ${esc(r.note)}</div>` : ''}
             ${r.email ? `<div class="ar-line">Ответить на <span style="user-select:all">${esc(r.email)}</span>: что решили и почему</div>` : ''}
             ${rv && !r.done_at ? `<div class="ar-line">${doBtn({ do: 'hide', id: rv.id, on: rv.hidden ? 0 : 1, from: 'asks' }, rv.hidden ? '↩︎ вернуть отзыв' : '✕ скрыть отзыв')}</div>` : ''}`}
        ${r.done_at ? '' : `<div class="ar-line">${doBtn({ do: 'ask_done', id: r.id }, '✅ Готово')}</div>`}
      </div>`;
    };
    content = `<h2>📨 Заявки и жалобы</h2>
<p class="note">Возврат денег: 14 дней с заявки. На жалобу отвечайте за несколько дней.</p>
${open.map(ask).join('') || '<p class="note">Новых нет.</p>'}
${old.length ? `<p class="sect" style="margin-top:22px">Закрытые</p>${old.map(ask).join('')}` : ''}`;
  } else if (view === 'watch') {
    /* ----- fair play -----
       Half of all players finish six games a day and ninety-nine in a hundred
       stay under about a hundred. Somebody on several hundred a day, every day,
       is a script or a farm, and the rules forbid both. */
    const since = new Date(Date.now() + 3 * 3600e3 - 7 * dayMs).toISOString().slice(0, 10);
    const { data: heavy } = await supa.from('points_days')
      .select('day, who, nick, kind, points, wins, losses')
      .gte('day', since).neq('kind', 'bot').gte('wins', 100)
      .order('wins', { ascending: false }).limit(300);
    const by = new Map();
    for (const r of heavy || []) {
      const g = r.wins + r.losses;
      if (g < 150) continue;
      const e = by.get(r.who) || { who: r.who, nick: r.nick, kind: r.kind, days: 0, max: 0, games: 0, wins: 0, pts: 0 };
      e.days++; e.max = Math.max(e.max, g); e.games += g; e.wins += r.wins; e.pts += r.points; e.nick = r.nick;
      by.set(r.who, e);
    }
    const sus = [...by.values()].sort((a, b) => b.max - a.max).slice(0, 40);
    const ids = sus.filter(x => x.who.startsWith('u:')).map(x => x.who.slice(2));
    const flagged = new Set();
    if (ids.length) {
      const { data: fl } = await supa.from('profiles').select('id').in('id', ids).is('flagged', true);
      for (const f of fl || []) flagged.add('u:' + f.id);
    }
    const [flAcc, flDev] = await Promise.all([
      cnt(supa.from('profiles').select('id', { count: 'exact', head: true }).is('flagged', true)),
      cnt(supa.from('visitors').select('device_id', { count: 'exact', head: true }).is('flagged', true)),
    ]);
    const row = (x) => {
      const off = flagged.has(x.who);
      return `<div class="adreq${off ? ' done' : ''}">
        <div class="ar-top"><b>${esc(x.nick)}${x.kind === 'guest' ? ' <span class="note">гость</span>' : ''}</b><span class="ar-price">${num(x.max)} <small>в день</small></span></div>
        <div class="ar-line">Дней с 150+ партиями: <b>${x.days}</b> · побед <b>${x.games ? Math.round(100 * x.wins / x.games) : 0}%</b> · очков за эти дни <b>${num(x.pts)}</b></div>
        <div class="ar-line">${doBtn({ do: 'flag', who: x.who, on: off ? 0 : 1 }, off ? '↩︎ вернуть в рейтинг' : '🚫 убрать из рейтинга')}</div>
      </div>`;
    };
    /* Second list (owner, 21 Dec 2026): high in the table on a win rate no
       real person keeps up. Our bots are beatable, so a script — or someone
       farming bots on purpose — wins 9 games in 10 for thousands of games.
       Shown to the owner, never acted on automatically. */
    const { data: tops } = await supa.from('profiles').select('id, nick, points, wins, losses')
      .not('flagged', 'is', true).order('points', { ascending: false }).limit(300);
    const winners = (tops || []).filter(p => (p.wins + p.losses) >= 800 && p.wins / (p.wins + p.losses) >= 0.88).slice(0, 40);
    const wrow = (p) => `<div class="adreq">
        <div class="ar-top"><b>${esc(p.nick)}</b><span class="ar-price">${Math.round(100 * p.wins / (p.wins + p.losses))}% <small>побед</small></span></div>
        <div class="ar-line">Партий: <b>${num(p.wins + p.losses)}</b> · очков <b>${num(p.points)}</b></div>
        <div class="ar-line">${doBtn({ do: 'flag', who: 'u:' + p.id, on: 1 }, '🚫 убрать из рейтинга')}</div>
      </div>`;
    const ends = endingStats();
    const END_RU = { goal: 'дошёл до цели', resign: 'сдался', opponent_left: 'вышел или пропала связь', timeout: 'кончилось время', move_timeout: 'не сделал ход за 30 сек', quad_goal: 'на четверых: дошёл до цели', quad_last_standing: 'на четверых: остался один' };
    const endRows = (o) => {
      const total = Object.values(o).reduce((a, b) => a + b, 0);
      return total ? Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) =>
        `<div class="ar-line">${esc(END_RU[k] || k)}: <b>${num(v)}</b> · ${Math.round(100 * v / total)}%</div>`).join('') : '<p class="note">Пока ни одной партии.</p>';
    };
    content = `<h2>Честная игра</h2>
<div class="grid2">
  ${statCard('🚫', 'Аккаунтов убрано', num(flAcc))}
  ${statCard('📵', 'Устройств убрано', num(flDev))}
</div>
<p class="sect">🤖 Играют больше, чем может человек — за 7 дней</p>
<p class="note" style="margin:0 0 10px">Обычный игрок — 6 партий в день, 99 из 100 — меньше ста. Здесь те, у кого было 150 и больше за день. «Убрать из рейтинга» скрывает из обеих таблиц и останавливает очки; ничего не удаляется, вернуть можно той же кнопкой.</p>
${sus.map(row).join('') || '<p class="note">Никого.</p>'}
<p class="sect" style="margin-top:22px">🎯 Слишком много побед — 800+ партий и 88%+ побед</p>
<p class="note" style="margin:0 0 10px">Живой игрок так долго так часто не выигрывает. Чаще всего это программа или человек, который нарочно играет только с лёгкими ботами. Проверьте и решите сами: «убрать из рейтинга» прячет игрока из всех таблиц и из турнира стран, и дальше он играет только с ботами. Вернуть можно в любой момент.</p>
${winners.map(wrow).join('') || '<p class="note">Никого.</p>'}
<p class="sect" style="margin-top:22px">🏁 Чем кончаются партии — с последнего запуска сервера</p>
<div class="adreq"><div class="ar-top"><b>Человек против человека</b></div>${endRows(ends.human)}</div>
<div class="adreq"><div class="ar-top"><b>С ботом за столом</b></div>${endRows(ends.bot)}</div>`;
  } else if (view === 'days') {
    // ----- days: each day a block with its own numbers, plus a 14-day chart -----
    const fromTs = new Date((today - 13) * dayMs - 3 * 3600e3).toISOString();
    const dayStr = (d) => new Date(d * dayMs).toISOString().slice(0, 10);
    const [{ data: buckets }, { data: npd }, invites] = await Promise.all([
      // per-day totals come from the permanent rollup, not the raw log — the log
      // only keeps the last 7 days now, the rollup keeps every day for good
      supa.rpc('admin_days', { from_day: dayStr(today - 13), to_day: dayStr(today) }),
      supa.rpc('new_per_day', { from_ts: fromTs }),
      Promise.all([
        cnt(supa.from('visit_log').select('*', { count: 'exact', head: true }).eq('kind', 'invite_share').gte('at', todayStartIso)),
        cnt(supa.from('visit_log').select('*', { count: 'exact', head: true }).eq('kind', 'invite_join').gte('at', todayStartIso)),
        cnt(supa.from('visit_log').select('*', { count: 'exact', head: true }).eq('kind', 'invite_share').gte('at', new Date(Date.now() - 7 * dayMs).toISOString())),
        cnt(supa.from('visit_log').select('*', { count: 'exact', head: true }).eq('kind', 'invite_join').gte('at', new Date(Date.now() - 7 * dayMs).toISOString())),
      ]),
    ]);
    const [invShareToday, invJoinToday, invShareWeek, invJoinWeek] = invites;
    const npdMap = new Map((npd || []).map(r => [Number(r.day), Number(r.n)]));
    const dmap = new Map();
    for (const b of (buckets || [])) dmap.set(Number(b.bucket), { people: Number(b.people), games: Number(b.games) });

    // [label, new people, the rest of the day in the bubble]
    const series = [];
    for (let i = 13; i >= 0; i--) {
      const d = today - i;
      const rec = dmap.get(d);
      series.push([
        mskDayLabel(d), npdMap.get(d) || 0,
        `${rec ? num(rec.people) : '—'} заходили · ${rec ? num(rec.games) : '—'} партий`,
      ]);
    }
    const bars = `<div class="tchart" data-series='${esc(JSON.stringify(series))}'></div>
<p class="tc-hint">Веди пальцем по графику</p>`;

    const blocks = [];
    for (let day = today; day > today - 14; day--) {
      const rec = dmap.get(day);
      const fresh = npdMap.get(day) || 0;
      if (!rec && !fresh) continue;
      blocks.push(`<a class="dayrow" href="/admin/day?day=${day}">
        <span class="d">${mskDayLabel(day)}${day === today ? ' <span style="color:var(--up);font-size:11px">сегодня</span>' : ''}</span>
        <span class="m">
          <span><i>Новых</i><u style="color:var(--accent)">${num(fresh)}</u></span>
          <span><i>Заходили</i><u>${rec ? num(rec.people) : '—'}</u></span>
          <span><i>Партий</i><u>${rec ? num(rec.games) : '—'}</u></span>
        </span>
        <span class="go">›</span>
      </a>`);
    }

    content = `
<h2>Новые люди по дням (14 дней)</h2>
${bars}
<p class="sect" style="margin-top:20px">🔗 Приглашения по ссылке</p>
<div class="grid2">
  ${statCard('📨', 'Позвали сегодня', num(invShareToday), null)}
  ${statCard('✅', 'Пришли сегодня', num(invJoinToday), null)}
  ${statCard('📨', 'Позвали за неделю', num(invShareWeek), null)}
  ${statCard('✅', 'Пришли за неделю', num(invJoinWeek), null)}
</div>
<p class="subsect">По дням — нажми на день, чтобы увидеть по часам</p>
${blocks.join('') || '<p class="note">Подневная история пишется с 19.07 — строки появятся по мере заходов.</p>'}`;
  } else {
    // ----- obzor: the dashboard landing tab — live now, a period pick, and lifetime totals -----
    const period = ['today', 'yesterday', 'week', 'month'].includes(String(req.query.p)) ? String(req.query.p) : 'today';
    const range = periodRange(period);
    // Lifetime totals come from the permanent rollup in one call. "Games for
    // all time" used to be counted straight out of visit_log, which keeps only
    // the last 7 days — it read 244,777 when the real figure was 1,639,335.
    const todayStr = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
    const dayStr = (d) => new Date(d * dayMs).toISOString().slice(0, 10);
    const since7 = new Date(Date.now() + 3 * 3600e3 - 7 * dayMs).toISOString().slice(0, 10);
    const countIn = (table, col, from, to) =>
      cnt(supa.from(table).select(col, { count: 'exact', head: true }).gte('created_at', from).lt('created_at', to));
    const [cur, prev, dataStart, tot, dailyTook, dailyDone, spark, regsNow, regsPrev, revNow, revPrev, unreplied, heavy] = await Promise.all([
      periodStats(range.from, range.to),
      periodStats(range.prevFrom, range.prevTo),
      supa.rpc('admin_data_start').then(r => r.data || null),
      supa.rpc('admin_totals').then(r => r.data?.[0] || {}),
      // how the task of the day is going. Rows are per player per local day,
      // so this counts everyone who moved it at all and everyone who finished.
      cnt(supa.from('daily_progress').select('key', { count: 'exact', head: true }).eq('day', todayStr)),
      cnt(supa.from('daily_progress').select('key', { count: 'exact', head: true }).eq('day', todayStr).eq('done', true)),
      // the line under the big number: people per day, the last two weeks
      supa.rpc('admin_days', { from_day: dayStr(today - 13), to_day: dayStr(today) }).then(r => r.data || []),
      countIn('profiles', 'id', range.from, range.to),
      countIn('profiles', 'id', range.prevFrom, range.prevTo),
      countIn('reviews', 'id', range.from, range.to),
      countIn('reviews', 'id', range.prevFrom, range.prevTo),
      // written in the last month, with words in them, not hidden, not answered
      cnt(supa.from('reviews').select('id', { count: 'exact', head: true })
        .is('reply', null).eq('hidden', false).not('body', 'is', null)
        .gte('created_at', new Date(Date.now() - 30 * dayMs).toISOString())),
      supa.from('points_days').select('who, wins, losses').gte('day', since7).neq('kind', 'bot').gte('wins', 100)
        .limit(400).then(r => r.data || []),
    ]);
    const dailyTask = taskForDay(todayStr);
    const totalPeople = Number(tot.people || 0);
    const totalGames = Number(tot.games || 0);
    const humansTotal = Number(tot.humans || 0);
    const installs = Number(tot.installs || 0);
    const regs = Number(tot.regs || 0);
    // A window that reaches back further than the statistics themselves cannot
    // be compared to anything, so say so instead of printing a made-up number.
    const short = dataStart && new Date(range.prevFrom) < new Date(`${dataStart}T00:00:00+03:00`);
    const cmp = (c, pv) => short ? null : pct(c, pv);
    const pTab = (id, label) => `<a class="${period === id ? 'on' : ''}" href="/admin?view=obzor&p=${id}">${label}</a>`;
    const arrow = (d) => d === null ? '' : d > 0 ? `↑ ${d}%` : d < 0 ? `↓ ${Math.abs(d)}%` : '= как было';
    const tone = (d) => d === null ? '' : d > 0 ? 'up' : d < 0 ? 'down' : '';
    const cell = (label, value, d) =>
      `<div class="cell"><div class="k">${esc(label)}</div><div class="v">${value}</div><div class="s ${tone(d)}">${arrow(d)}</div></div>`;

    // the line: two weeks of people, scaled to the box
    const pts = [];
    const byDay = new Map(spark.map(b => [Number(b.bucket), Number(b.people || 0)]));
    for (let i = 13; i >= 0; i--) pts.push(byDay.get(today - i) || 0);
    const hi = Math.max(1, ...pts);
    const xy = pts.map((v, i) => `${(i * 300 / 13).toFixed(1)},${(52 - 46 * v / hi).toFixed(1)}`);
    const sparkSvg = `<svg viewBox="0 0 300 58" preserveAspectRatio="none" aria-hidden="true">
  <defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9BA8AB" stop-opacity=".32"/><stop offset="1" stop-color="#9BA8AB" stop-opacity="0"/></linearGradient></defs>
  <path d="M${xy.join(' L')} L300,58 L0,58Z" fill="url(#sg)"/>
  <path d="M${xy.join(' L')}" fill="none" stroke="#CCD0CF" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>
</svg>`;

    // who plays more than a person can: 150+ games in a day, last 7 days
    const heavyWho = new Set(heavy.filter(r => r.wins + r.losses >= 150).map(r => r.who));
    const bots = botStatus();
    const botTrouble = !bots.ready ? 'не запустились'
      : bots.lastError ? 'сбой в лобби'
      : bots.awake === 0 ? 'ни одного за столом'
      : bots.idle === 0 ? 'свободных нет' : '';

    const heroLabel = { today: 'Игроков сегодня', yesterday: 'Игроков вчера', week: 'Игроков за 7 дней', month: 'Игроков за 30 дней' }[period];
    const dActive = cmp(cur.active, prev.active);
    const returning = Math.max(0, cur.active - cur.newPeople);
    const returningPrev = Math.max(0, prev.active - prev.newPeople);
    const taskPct = dailyTook ? Math.round(100 * dailyDone / dailyTook) : 0;
    // one head-count, only when this page is opened
    const asksOpen = await cnt(supa.from('player_requests').select('id', { count: 'exact', head: true }).is('done_at', null));
    const testersWaiting = await cnt(supa.from('android_testers').select('user_id', { count: 'exact', head: true })
      .not('gmail', 'is', null).is('added_at', null));
    const premiumNow = await cnt(supa.from('profiles').select('id', { count: 'exact', head: true })
      .gt('premium_until', new Date().toISOString()));

    content = `
<div class="seg">${pTab('today', 'Сегодня')}${pTab('yesterday', 'Вчера')}${pTab('week', '7 дней')}${pTab('month', '30 дней')}</div>

<div class="hero">
  <div class="k">${heroLabel}</div>
  <div class="v">${num(cur.active)}</div>
  <div class="d">${dActive === null
      ? `<span class="pill flat">сравнить не с чем</span>`
      : `<span class="pill ${tone(dActive) || 'flat'}">${arrow(dActive)}</span>${esc(range.vs)} · было ${num(prev.active)}`}</div>
  ${sparkSvg}
</div>
<div class="stack">
  <div class="layer l1"><div class="cells">
    ${cell('Новых', num(cur.newPeople), cmp(cur.newPeople, prev.newPeople))}
    ${cell('Вернулись', num(returning), cmp(returning, returningPrev))}
    ${cell('Партий', num(cur.games), cmp(cur.games, prev.games))}
    ${cell('С живыми', num(cur.humans), cmp(cur.humans, prev.humans))}
  </div></div>
  <div class="layer l2"><div class="cells">
    ${cell('Регистраций', num(regsNow), cmp(regsNow, regsPrev))}
    ${cell('Отзывов', num(revNow), cmp(revNow, revPrev))}
  </div></div>
</div>
${period === 'today' && !short ? `<p class="cmp-note" style="margin-top:12px">День ещё идёт: сравнение со вчера к ${nowMskHm()}, а не с целыми сутками.</p>` : ''}

<p class="h">Требует внимания</p>
<div class="list">
  <a class="li" href="/admin?view=asks"><div class="ic ${asksOpen ? 'warn' : ''}">📨</div><div class="t"><b>Заявки и жалобы</b><small>вернуть деньги за Premium · жалобы на ники и отзывы</small></div><div class="n ${asksOpen ? 'warn' : 'ok'}">${asksOpen || '✓'}</div><span class="go">›</span></a>
  <a class="li" href="/admin?view=watch"><div class="ic ${heavyWho.size ? 'warn' : ''}">🛡</div><div class="t"><b>Слишком много партий</b><small>150+ в день за неделю · проверить</small></div><div class="n ${heavyWho.size ? 'warn' : 'ok'}">${heavyWho.size || '✓'}</div><span class="go">›</span></a>
  <a class="li" href="/admin?view=reviews"><div class="ic">⭐</div><div class="t"><b>Отзывы без ответа</b><small>с текстом, за 30 дней</small></div><div class="n">${num(unreplied)}</div><span class="go">›</span></a>
  <div class="li"><div class="ic ${botTrouble ? 'warn' : ''}">🤖</div><div class="t"><b>Боты</b><small>${bots.ready ? `${bots.awake} за столом из ${bots.total} · свободных ${bots.idle}` : 'не запущены'}</small></div><div class="n ${botTrouble ? 'warn' : 'ok'}">${botTrouble ? esc(botTrouble) : '✓'}</div></div>
</div>

<p class="h">Задача дня</p>
<div class="list">
  <div class="li"><div class="ic">🎯</div><div class="t"><b>${esc(TASK_RU[dailyTask.id] || dailyTask.id)}</b><small>взялись ${num(dailyTook)} · выполнили ${num(dailyDone)} · награда +${dailyTask.reward}</small><div class="meter"><i style="width:${taskPct}%"></i></div></div><div class="n">${taskPct}%</div></div>
</div>

<p class="h">Подробнее</p>
<div class="list">
  <a class="li" href="/admin?view=premium"><div class="ic">💎</div><div class="t"><b>Premium</b><small>кто купил, когда, сколько, отмены и возвраты</small></div><div class="n">${num(premiumNow)}</div><span class="go">›</span></a>
  <a class="li" href="/admin?view=app"><div class="ic">📲</div><div class="t"><b>Приложение Google Play</b><small>кто скачал и играет · у кого Premium и до какого</small></div><span class="go">›</span></a>
  <a class="li" href="/admin?view=testers"><div class="ic">📱</div><div class="t"><b>Тестировщики Android</b><small>заявки в тест Google Play: добавить и уведомить</small></div><div class="n">${num(testersWaiting)}</div><span class="go">›</span></a>
  <a class="li" href="/admin?view=days"><div class="ic">📅</div><div class="t"><b>По дням</b><small>две недели: новые, заходы, партии, по часам</small></div><span class="go">›</span></a>
</div>

<p class="h">За всё время</p>
<div class="list">
  <div class="li"><div class="ic">👥</div><div class="t"><b>Игроков</b><small>${dataStart ? 'считаем с ' + mskDdMm(dataStart) : 'с самого начала'}</small></div><div class="n">${num(totalPeople)}</div></div>
  <div class="li"><div class="ic">🎮</div><div class="t"><b>Партий</b><small>из них с живыми ${num(humansTotal)}</small></div><div class="n">${num(totalGames)}</div></div>
  <div class="li"><div class="ic">✔︎</div><div class="t"><b>Аккаунтов</b><small>установили на экран ${num(installs)}</small></div><div class="n">${num(regs)}</div></div>
</div>`;
  }

  res.send(adminPage('WallRush — статистика', content, view));
});

// one day's page: hour-by-hour breakdown (people + games per MSK hour)
app.get('/admin/day', async (req, res) => {
  if (!dbEnabled) return res.send('DB is off');
  const day = parseInt(String(req.query.day || ''), 10);
  if (!Number.isFinite(day)) return res.redirect(`/admin`);
  const startIso = new Date(day * dayMs - 3 * 3600e3).toISOString();
  const endIso = new Date((day + 1) * dayMs - 3 * 3600e3).toISOString();
  // per-hour counts aggregated in the DB (immune to the 1000-row API limit)
  const { data: hbk } = await supa.rpc('admin_buckets', {
    from_ts: startIso, to_ts: endIso, bucket_secs: 3600, offset_secs: 10800,
  });
  // day totals and new-people count come from DB aggregates — counting fetched
  // rows here silently truncated the numbers (11 355 visitors showed as ~500)
  const dayIso = new Date(day * dayMs).toISOString().slice(0, 10);
  const [{ data: dayBk }, { data: npdDay }] = await Promise.all([
    supa.rpc('admin_days', { from_day: dayIso, to_day: dayIso }),
    supa.rpc('new_per_day', { from_ts: startIso }),
  ]);
  const dayDevices = Number(dayBk?.[0]?.people || 0);
  const dayGamesTotal = Number(dayBk?.[0]?.games || 0);
  const fresh = Number((npdDay || []).find(r => Number(r.day) === day)?.n || 0);

  const hours = Array.from({ length: 24 }, () => ({ people: 0, games: 0 }));
  let dayGames = 0;
  for (const b of (hbk || [])) {
    const h = Number(b.bucket) % 24;
    hours[h] = { people: Number(b.people), games: Number(b.games) };
    dayGames += Number(b.games);
  }
  const peakHour = hours.reduce((best, x, h) => (x.people > hours[best].people ? h : best), 0);
  const trs = hours.map((x, h) => {
    const dim = x.people === 0 && x.games === 0;
    const href = `/admin/hour?day=${day}&h=${h}`;
    return `<tr class="click"${dim ? ' style="opacity:.35"' : ''} onclick="location.href='${href}'"><td>${String(h).padStart(2, '0')}:00 ›</td><td>${x.people ? `<b>${x.people}</b>` : 0}</td><td>${x.games ? `<b>${x.games}</b>` : 0}</td></tr>`;
  }).join('');
  const n = (x) => Number(x || 0).toLocaleString('ru');
  res.send(adminPage(`${mskDayLabel(day)} — WallRush`, `
<a class="back" href="/admin?view=days">‹ Назад к дням</a>
<h1>${mskDayLabel(day)}${day === mskDayStart(Date.now()) ? ' — сегодня' : ''}</h1>
<div class="cards">
  <div class="c hi"><b>${n(fresh)}</b><span>новых людей</span></div>
  <div class="c"><b>${n(dayDevices)}</b><span>заходили</span></div>
  <div class="c"><b>${n(dayGamesTotal || dayGames)}</b><span>партий</span></div>
  <div class="c"><b>${String(peakHour).padStart(2, '0')}:00</b><span>пик посещений</span></div>
</div>
<h2>По часам (МСК) — нажми на час, чтобы увидеть людей</h2>
${day < mskDayStart(Date.now()) - 7
    ? '<p class="note">Разбивка по часам хранится 7 дней, для этого дня её уже нет. Итоги дня выше — они сохраняются навсегда.</p>'
    : ''}
<div class="wrap"><table><tr><th>Час</th><th>Людей</th><th>Партий</th></tr>${trs}</table></div>`, 'days'));
});

// one hour's page: minute-by-minute breakdown inside a chosen hour
app.get('/admin/hour', async (req, res) => {
  if (!dbEnabled) return res.send('DB is off');
  const day = parseInt(String(req.query.day || ''), 10);
  const h = parseInt(String(req.query.h || ''), 10);
  if (!Number.isFinite(day) || !Number.isFinite(h) || h < 0 || h > 23) {
    return res.redirect(`/admin`);
  }
  const startMs = day * dayMs - 3 * 3600e3 + h * 3600e3;
  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(startMs + 3600e3).toISOString();
  // per-minute counts aggregated in the DB
  const { data: mbk } = await supa.rpc('admin_buckets', {
    from_ts: startIso, to_ts: endIso, bucket_secs: 60, offset_secs: 10800,
  });
  // exact hour total from the DB aggregate; the device list below is only for
  // showing who was here and is deliberately capped
  const [{ data: hourBk }, { data: devs }] = await Promise.all([
    supa.rpc('admin_buckets', { from_ts: startIso, to_ts: endIso, bucket_secs: 3600, offset_secs: 10800 }),
    supa.rpc('admin_devices', { from_ts: startIso, to_ts: endIso }),
  ]);
  const hourDevices = Number(hourBk?.[0]?.people || 0);
  const shownDevs = (devs || []).slice(0, 150).map(d => d.device_id);
  const { data: rows } = shownDevs.length
    ? await supa.from('visitors')
        .select('device_id, last_nick, user_id, installed_at, standalone_at').in('device_id', shownDevs)
    : { data: [] };
  // names only for the visitors listed on this page, not the whole table
  const hourUserIds = [...new Set((rows || []).map(v => v.user_id).filter(Boolean))];
  const { data: profs } = hourUserIds.length
    ? await supa.from('profiles').select('id, nick').in('id', hourUserIds)
    : { data: [] };
  const byId = new Map((profs || []).map(p => [p.id, p]));
  const byDevice = new Map((rows || []).map(v => [v.device_id, v]));

  const mins = Array.from({ length: 60 }, () => ({ people: 0, games: 0 }));
  let hourGames = 0;
  for (const b of (mbk || [])) {
    const m = Number(b.bucket) % 60;
    mins[m] = { people: Number(b.people), games: Number(b.games) };
    hourGames += Number(b.games);
  }
  const hh = String(h).padStart(2, '0');
  const trs = mins.map((x, m) => {
    const dim = x.people === 0 && x.games === 0;
    return `<tr${dim ? ' style="opacity:.3"' : ''}><td>${hh}:${String(m).padStart(2, '0')}</td><td>${x.people ? `<b>${x.people}</b>` : 0}</td><td>${x.games ? `<b>${x.games}</b>` : 0}</td></tr>`;
  }).join('');
  const people = shownDevs.map(id => byDevice.get(id)).filter(Boolean).map(v =>
    `<a href="/admin/v?d=${encodeURIComponent(v.device_id)}">${esc(visName(v, byId))}</a>`).join(', ') || '—';

  res.send(adminPage(`${mskDayLabel(day)} ${hh}:00 — WallRush`, `
<a class="back" href="/admin/day?day=${day}">‹ Назад ко дню ${mskDayLabel(day)}</a>
<div class="person">
  <b>${mskDayLabel(day)}, час ${hh}:00–${hh}:59 (МСК)</b>
  <div class="kv">
    <span>Людей за час</span><b>${hourDevices.toLocaleString('ru')}</b>
    <span>Партий за час</span><b>${hourGames.toLocaleString('ru')}</b>
  </div>
</div>
<h2>По минутам</h2>
${day < mskDayStart(Date.now()) - 7
    ? '<p class="note">Поминутная разбивка хранится 7 дней — за этот день её уже нет.</p>' : ''}
<div class="wrap"><table><tr><th>Минута</th><th>Людей</th><th>Партий</th></tr>${trs}</table></div>
<h2>Кто был в этот час (нажми на ник)</h2>
<p style="font-size:13px;line-height:1.9">${people}</p>
${hourDevices > shownDevs.length ? `<p class="note">Показаны первые ${shownDevs.length} из ${hourDevices.toLocaleString('ru')} — полный список ищи во вкладке «Люди».</p>` : ''}`, 'days'));
});

// one person's page: everything about a single device + day-by-day timeline
app.get('/admin/v', async (req, res) => {
  if (!dbEnabled) return res.send('DB is off');
  const device = String(req.query.d || '');
  const { data: v } = await supa.from('visitors')
    .select('device_id, first_seen, last_seen, visits, games, last_nick, user_id, lang, tz, installed_at, standalone_at')
    .eq('device_id', device).maybeSingle();
  if (!v) return res.send(adminPage('Не найден', `<a class="back" href="/admin?view=people">‹ Назад</a><p>Человек не найден.</p>`, 'people'));
  const prof = v.user_id ? (await supa.from('profiles').select('nick, wins, losses').eq('id', v.user_id).maybeSingle()).data : null;
  // From the permanent rollup, not the raw log — the log keeps 7 days, so this
  // table used to stop a week back while the totals above it covered the whole
  // history, and the two openly disagreed.
  const { data: pdays } = await supa.rpc('admin_person_days', { dev: device });
  const dayRows = (pdays || []).map(r =>
    `<tr><td>${mskDdMm(r.day)}</td><td>${r.visits > 0 ? r.visits : '—'}</td>` +
    `<td>${r.games > 0 ? `<b>${r.games}</b>` : '<span style="color:var(--down)">0</span>'}</td></tr>`
  ).join('');

  const nick = prof ? prof.nick : (v.last_nick || '—');
  const region = v.tz ? v.tz.split('/').pop().replace(/_/g, ' ') : '—';
  res.send(adminPage(`${nick} — WallRush`, `
<a class="back" href="/admin?view=people">‹ Назад к списку</a>
<div class="person">
  <b class="nick">${esc(nick)}</b>
  ${prof ? '<b style="color:var(--up)"> ✔ зарегистрирован</b>' : '<span style="color:var(--dim)"> · гость</span>'}
  <div class="kv">
    <span>Первый заход</span><b>${mskFmt(v.first_seen)} (МСК)</b>
    <span>Последний раз</span><b>${mskFmt(v.last_seen)}</b>
    <span>Всего заходов</span><b>${v.visits}</b>
    <span>Всего партий</span><b>${v.games}</b>
    <span>Язык устройства</span><b>${esc(v.lang || 'неизвестно')}</b>
    <span>Регион</span><b>${esc(region)}</b>
    <span>Приложение</span><b>${!v.installed_at ? 'не устанавливал'
      : maybeDeleted(v) ? `📲❓ установил ${mskFmt(v.installed_at)}, но с иконки давно не заходил — возможно удалил`
      : `📲 установил (${mskFmt(v.installed_at)})${v.standalone_at ? `, запуск с иконки: ${mskFmt(v.standalone_at)}` : ''}`}</b>
    ${prof ? `<span>Побед / поражений</span><b>${prof.wins} / ${prof.losses} (против живых)</b>` : ''}
  </div>
</div>
<h2>По дням: когда заходил и сколько играл</h2>
${dayRows
    ? `<div class="wrap"><table><tr><th>День</th><th>Заходов</th><th>Партий</th></tr>${dayRows}</table></div>
       <p class="note">Партии считаются с 19.07. «Заходов» стали считать отдельно с 17.08 — за более ранние дни там прочерк.</p>`
    : '<p class="note">Подробная история пишется с 19.07 — у этого человека записей пока нет. Появятся при следующем его заходе.</p>'}`, 'people'));
});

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
