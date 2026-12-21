/* ---------- the countries tournament (owner, 21 Dec 2026) ----------

   A player with an account picks a country once per season and plays for it
   until the season ends: no switching. Every win that counts gives points to
   the player and, through them, to their country. The world table ranks the
   countries; under it the best players, each with their flag.

   What counts as a win here is stricter than for the ordinary points:
   • only a game that was scored at all (ranked, long enough, within the hourly
     and daily limits — rooms.js decides that before calling us);
   • at least one real person among the opponents: wins over our bots do not
     count, otherwise the table is a race of who farms bots longest;
   • not against yourself: an opponent on the same device does not count;
   • at most CUP.dayCap wins a day per player.
   A country scores the sum of its best CUP.topN players, so a big country does
   not win on numbers alone and a country of three strong players can still
   climb. Accounts the owner marked (flagged) are left out of every table.

   Seasons: the first runs from the launch to the end of January 2027 (Moscow
   time); after that, every calendar month is a season. */

import { dbEnabled, supa, mskDay } from './db.js';

export const CUP = {
  winDuel: 10,     // a won duel or race against a person
  winQuad: 15,     // a won table of four with at least one person at it
  dayCap: 40,      // wins a day that count for the tournament
  topN: 20,        // a country's score: the sum of its best 20 players
  shownPlayers: 50,
};

// Moscow midnight at the start of a month, as a timestamp
const mskMonthStart = (y, m) => Date.UTC(y, m, 1) - 3 * 3600_000;
const FIRST_END = mskMonthStart(2027, 1);   // 1 Feb 2027 00:00 Moscow

export function cupSeason(now = Date.now()) {
  if (now < FIRST_END) return { id: 'S1', start: Date.parse('2026-12-21T00:00:00Z'), end: FIRST_END, n: 1 };
  const msk = new Date(now + 3 * 3600_000);
  const y = msk.getUTCFullYear(), m = msk.getUTCMonth();
  const id = `${y}-${String(m + 1).padStart(2, '0')}`;
  const n = (y - 2027) * 12 + m + 1;          // Feb 2027 is season 2
  return { id, start: mskMonthStart(y, m), end: mskMonthStart(y, m + 1), n };
}

// ISO 3166-1 alpha-2: what a player may pick
export const COUNTRIES = new Set(('AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW').split(' '));

/* ---- wins: buffered like every other counter, written every few seconds ---- */
const pending = new Map();   // season|uid -> { s, uid, pts, n, wins }

/* Called by rooms.js for the winner of a game that was scored. `room` is the
   table, `winner` the player object. Decides whether the win counts here. */
export function cupWinLater(room, winner) {
  if (!dbEnabled || !winner || winner.isBot || !winner.userId) return;
  const rivals = room.players.filter(p => p !== winner);
  const people = rivals.filter(p => !p.isBot);
  if (!people.length) return;                                            // only bots at the table
  if (winner.deviceId && people.some(p => p.deviceId && p.deviceId === winner.deviceId)) return;  // yourself
  if (people.some(p => p.userId && p.userId === winner.userId)) return;
  const pts = (room.mode || 'duel') === 'quad' ? CUP.winQuad : CUP.winDuel;
  const s = cupSeason().id;
  const k = s + '|' + winner.userId;
  const e = pending.get(k) || { s, uid: winner.userId, pts: 0, wins: 0, n: winner.nick };
  e.pts += pts; e.wins++; e.n = winner.nick || e.n;
  pending.set(k, e);
}

export async function flushCup() {
  if (!dbEnabled || !pending.size) return;
  const list = [...pending.values()]; pending.clear();
  const d = mskDay();
  for (const e of list) {
    // one call per win keeps the daily cap exact; a few calls a second at most
    const per = Math.round(e.pts / e.wins);
    for (let i = 0; i < e.wins; i++) {
      try {
        const { error } = await supa.rpc('cup_win', { s: e.s, uid: e.uid, pts: per, n: String(e.n || '?').slice(0, 40), cap: CUP.dayCap, d });
        if (error) throw new Error(error.message);
      } catch (err) { console.error('[cup] win failed:', err.message); break; }
    }
  }
  if (list.length) cache.at = 0;
}

/* ---- the tables ---- */
const TTL = 30_000;
let cache = { at: 0, season: '', countries: [], players: [] };

async function boards(season) {
  if (cache.season === season && Date.now() - cache.at < TTL) return cache;
  const [{ data: countries, error: e1 }, { data: top, error: e2 }] = await Promise.all([
    supa.rpc('cup_countries', { s: season, top_n: CUP.topN }),
    supa.from('cup_players').select('user_id, nick, country, points, wins')
      .eq('season', season).gt('points', 0)
      .order('points', { ascending: false }).order('updated_at', { ascending: true })
      .limit(CUP.shownPlayers + 20),
  ]);
  if (e1 || e2) throw new Error((e1 || e2).message);
  let flagged = new Set();
  const ids = (top || []).map(r => r.user_id);
  if (ids.length) {
    const { data: marks } = await supa.from('profiles').select('id').in('id', ids).is('flagged', true);
    flagged = new Set((marks || []).map(m => m.id));
  }
  const players = (top || []).filter(r => !flagged.has(r.user_id)).slice(0, CUP.shownPlayers)
    .map(r => ({ nick: r.nick, country: r.country, points: r.points, wins: r.wins }));
  cache = { at: Date.now(), season, countries: (countries || []).map(c => ({ country: c.country, players: Number(c.players), score: Number(c.score) })), players };
  return cache;
}

export async function cupView(userId) {
  const season = cupSeason();
  const out = { season: { id: season.id, n: season.n, end: season.end }, countries: [], players: [], me: null, rules: CUP };
  if (!dbEnabled) return out;
  try {
    const b = await boards(season.id);
    out.countries = b.countries; out.players = b.players;
    if (userId) {
      const { data: me } = await supa.from('cup_players').select('country, points, wins, updated_at')
        .eq('season', season.id).eq('user_id', userId).maybeSingle();
      if (me) {
        const { count } = await supa.from('cup_players').select('user_id', { count: 'exact', head: true })
          .eq('season', season.id).eq('country', me.country)
          .or(`points.gt.${me.points},and(points.eq.${me.points},updated_at.lt."${me.updated_at}")`);
        out.me = { country: me.country, points: me.points, wins: me.wins, rankInCountry: (count || 0) + 1,
          countryRank: Math.max(0, b.countries.findIndex(c => c.country === me.country)) + 1 };
      }
    }
  } catch (e) { console.error('[cup] view failed:', e.message); }
  return out;
}

export async function cupJoin(userId, country, nick) {
  const c = String(country || '').toUpperCase();
  if (!COUNTRIES.has(c)) return { error: 'bad_country' };
  const season = cupSeason();
  const { data, error } = await supa.rpc('cup_join', { s: season.id, uid: userId, c, n: String(nick || '?').slice(0, 40) });
  if (error) return { error: 'failed' };
  cache.at = 0;
  const row = Array.isArray(data) ? data[0] : data;
  return { ok: true, country: row?.country || c, locked: (row?.country || c) !== c };
}
