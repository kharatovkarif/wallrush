// What the database answers the admin with, made up: a week that fell, an
// outage, somebody hostile in every field a player can fill in.
const DAY = 86400e3, now = Date.now(), iso = (d) => new Date(now + d * DAY).toISOString();
const msk = (d) => new Date(now + 3 * 3600e3 + d * DAY).toISOString().slice(0, 10);
export const EVIL = `</script><img src=x onerror=alert(1)>"'&`;
export const UID = '11111111-2222-4333-8444-555555555555';
const growth = [];
for (let i = -57; i <= 0; i++) for (const [s, n, b1] of [['direct', 200, 20], ['instagram', i >= -7 ? 50 : 150, 12], ['google', 100, 19], ['app', 50, 21]]) growth.push({ d: msk(i), s, n, p: n - 10, r: 5, b1, b7: b1 + 5 });
const bucket = (d) => Math.floor((now + 3 * 3600e3) / DAY) + d;
const days = Array.from({ length: 57 }, (_, i) => ({ bucket: bucket(i - 56), people: i > 49 ? 1500 : 2100, games: 20000 }));
const one = { who: 'u:' + UID, nick: EVIL, acc: true, games: 10, week: 3, visits: 4, first: iso(-9), last: iso(-1), since: iso(-9), tz: 'Asia/Tehran', src: 'google', points: 120, wins: 3, losses: 1, off: false,
  app: iso(-5), app_last: iso(-1), prem: iso(5), prem_from: iso(-20), prem_why: ['tester', 'month', EVIL] };
export const answers = {
  admin_home: { people: 900, people0: 1000, games: 9000, games0: 0, fresh: 200, fresh0: 200, live: 700, live0: 800, app: 3, app0: 9, app_week: 40, app_all: 300, regs: 5, regs0: 4,
    refunds: 1, refund_at: iso(-3), reports: 2, reviews: 5, bad: 2, took: 10, did: 4 },
  admin_growth: growth, admin_days: days, admin_totals: [{ people: 90000, games: 2000000, humans: 300000, installs: 900, regs: 9000 }],
  admin_app: { days: Array.from({ length: 12 }, (_, i) => ({ d: msk(i - 11), n: i < 5 ? 200 : 80, f: 50, f1: 20, f7: 25, o1: 9, o7: 12 })), all: 1300, day: 200, week: 700, places: [{ tz: 'Asia/Tehran', n: 5 }, { tz: EVIL, n: 1 }] },
  admin_places: [{ tz: 'Asia/Kolkata', a: 30, n: 20, p: 40 }, { tz: 'Asia/Calcutta', a: 3, n: 2, p: 4 }, { tz: EVIL, a: 1, n: 1, p: 0 }],
  admin_sites: [{ s: EVIL, g: 'other', n: 3 }], admin_invites: { called: 10, came: 14 }, admin_levels: { ranks: [9, 8, 7, 6, 5, 4, 3], alive: 5, three: 2, week: 1, best: 40 },
  admin_people: [one, { ...one, who: 'd:guest-device-1', acc: false, nick: null, tz: null, src: 'none', wins: null, losses: null, off: true, prem: null, prem_from: null, prem_why: null, app: null, app_last: null, since: null }],
  admin_person: { id: UID, profile: { nick: EVIL, wins: 3, losses: 1, points: 120, streak: 2, streak_best: 5, streak_day: msk(0), created_at: iso(-9), flagged: false, premium_until: iso(5), nick_notice: EVIL, place: 7 },
    devices: [{ device_id: 'dev-00000001', first_seen: iso(-9), last_seen: iso(-1), visits: 4, games: 10, last_nick: EVIL, lang: EVIL, tz: EVIL, source: EVIL, src: 'other', points: 0, streak: 0, flagged: false, installed_at: null, app_first: iso(-5), app_last: iso(-1) }],
    days: [{ day: msk(-1), games: 5, visits: 2 }], premium: [{ contract_id: 'tester:1', plan: 'month', status: 'manual', paid_until: iso(5), created_at: iso(-20) }, { contract_id: 'c-1', plan: 'year', status: 'refunded', paid_until: iso(-1), created_at: iso(-50) }],
    opened: 2, reports: [{ id: 1, kind: 'report', created_at: iso(-1), reason: 'abuse', note: EVIL, done_at: null }], reviews: [{ id: 2, stars: 2, body: EVIL, hidden: false, reply: EVIL, created_at: iso(-2) }], friends: 3, push: 1, cup: { country: 'IR', points: 40, wins: 4 } },
  admin_money: { days: [{ d: msk(-2), opened: 9, people: 8, paid: 0 }], opened: 224, openers: 200, paid: 2, sums: { USD: 3.62 }, sums30: {}, now: 70, bought: 1,
    subs: [{ contract_id: 'c-1', user_id: UID, nick: EVIL, email: EVIL, plan: 'month', status: 'renew_off', paid_until: iso(1), created_at: iso(-29) }], gifts: [{ why: 'tourney', until: iso(4), n: 50 }],
    events: [{ id: 1, t: 'payment.success', amount: 1.81, currency: 'USD', outcome: 'extend', created_at: iso(-30), email: EVIL, nick: EVIL, uid: UID }, { id: 2, t: EVIL, amount: null, currency: null, outcome: null, created_at: iso(-30), email: null, nick: null, uid: null }],
    late: [EVIL], refused: [], last_opened: iso(-1) },
  admin_asks: [{ id: 1, kind: 'withdraw', user_id: UID, nick: EVIL, email: EVIL, target: EVIL, reason: null, note: null, review_id: null, created_at: iso(-3), done_at: null },
    { id: 2, kind: 'report', user_id: null, nick: null, email: EVIL, target: EVIL, reason: 'abuse', note: EVIL, review_id: null, created_at: iso(-1), done_at: null, target_who: 'u:' + UID, target_off: false },
    { id: 3, kind: 'report', user_id: null, nick: null, email: null, target: null, reason: 'spam', note: null, review_id: 9, created_at: iso(-1), done_at: iso(0), review: EVIL, stars: 1, hidden: true, review_uid: null, review_dev: 'dev-00000001' }],
  admin_heavy: { many: [{ who: 'd:dev-00000001', nick: EVIL, days: 6, top: 400, games: 1900, wins: 1700, points: 9000, off: false }], wins: [{ who: 'u:' + UID, nick: EVIL, points: 9000, wins: 900, losses: 20 }] },
  admin_health: { gaps: [{ from: iso(-1.6), to: iso(-1) }], last: iso(0), size: 8e8, push: 900 },
  // the last call of lava.top was turned away
  premium_hooks: (q) => [{ id: q.includes('bad_secret') ? 9 : 3 }],
  admin_buckets: [{ bucket: 24 * 20000 + 9, people: 50, games: 200 }], review_stats: [{ stars: 5, n: 9 }, { stars: 1, n: 2 }],
  reviews: [{ id: 9, nick: EVIL, stars: 2, body: EVIL, lang: 'ru', hidden: false, reply: EVIL, created_at: iso(-1), user_id: null, device_id: 'dev-00000001' }, { id: 8, nick: null, stars: 5, body: null, lang: null, hidden: true, reply: null, created_at: iso(-1), user_id: UID, device_id: 'dev-00000001' }],
};
