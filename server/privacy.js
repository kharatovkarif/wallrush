/* ---------- a person's data: copy, complaint, withdrawal, retention ----------
   What the privacy policy and the terms promise, done by code. */
import { supa, dbEnabled, likeEscape } from './db.js';
import { stopCharging } from './premium.js';

/* A copy of everything kept about an account, in one file. */
export async function exportAccount(user) {
  const id = user.id;
  const get = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data || []; };
  const devices = await get(supa.from('visitors').select('*').eq('user_id', id));
  const devs = devices.map(d => d.device_id).slice(0, 200);
  const none = Promise.resolve({ data: [] });
  const [{ data: auth }, profile, friends, requests, reviews, cup, tourney, days, tester, app, contracts, payments, push, asks] = await Promise.all([
    supa.auth.admin.getUserById(id),
    get(supa.from('profiles').select('*').eq('id', id)),
    get(supa.from('friends').select('friend_id, added_at').eq('user_id', id)),
    get(supa.from('friend_requests').select('*').or(`from_id.eq.${id},to_id.eq.${id}`)),
    get(supa.from('reviews').select('stars, body, nick, lang, hidden, likes, reply, created_at, updated_at').eq('user_id', id)),
    get(supa.from('cup_players').select('*').eq('user_id', id)),
    get(supa.from('tourney_wins').select('*').eq('who', 'u:' + id)),
    get(supa.from('points_days').select('*').eq('who', 'u:' + id)),
    get(supa.from('android_testers').select('*').eq('user_id', id)),
    get(supa.from('app_devices').select('*').eq('user_id', id)),
    get(supa.from('premium_contracts').select('contract_id, email, plan, status, paid_until, created_at').eq('user_id', id)),
    user.email ? get(supa.from('premium_events').select('event_type, contract_id, amount, currency, created_at').eq('email', user.email.toLowerCase())) : [],
    get(devs.length ? supa.from('push_subs').select('device_id, lang, tz_offset, created_at, last_sent').in('device_id', devs) : none),
    get(supa.from('player_requests').select('*').eq('user_id', id)),
  ]);
  const u = auth?.user || {};
  return {
    service: 'WallRush (wallrush.online)', made_at: new Date().toISOString(),
    account: { id, email: u.email, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at },
    profile: profile[0] || null, devices, friends, friend_requests: requests, reviews,
    countries_tournament: cup, tournament: tourney, points_by_day: days,
    android_test: tester, android_app: app, premium: contracts, payments,
    notifications: push, requests: asks,
  };
}

/* ---------- withdrawing from Premium ----------
   Fourteen days from the first payment and from every renewal. The money goes
   back by hand, in lava.top; this writes the request down with its time, which
   is the moment that counts, and stops the renewal at once. */
export const WITHDRAW_DAYS = 14;
export const withinWithdraw = (paidAt, now = Date.now()) =>
  Boolean(paidAt) && now - new Date(paidAt).getTime() <= WITHDRAW_DAYS * 86400e3;

export async function withdrawState(user) {
  if (!dbEnabled) return null;
  const { data: open } = await supa.from('player_requests').select('id, created_at')
    .eq('user_id', user.id).eq('kind', 'withdraw').is('done_at', null).limit(1);
  if (open?.[0]) return { id: open[0].id, at: open[0].created_at };
  const { data: mine } = await supa.from('premium_contracts').select('contract_id')
    .eq('user_id', user.id).in('status', ['active', 'past_due', 'renew_off', 'cancelled']).not('paid_until', 'is', null);
  const ids = (mine || []).map(c => c.contract_id);
  if (!ids.length) return null;
  // a renewal is recorded under an invoice number of its own, so the address
  // is asked about as well as the contract
  const success = () => supa.from('premium_events').select('contract_id, created_at')
    .like('event_type', '%payment.success').order('created_at', { ascending: false }).limit(1);
  const found = await Promise.all([success().in('contract_id', ids), ...(user.email ? [success().eq('email', user.email.toLowerCase())] : [])]);
  const last = found.map(r => r.data?.[0]).filter(Boolean).sort((x, y) => y.created_at.localeCompare(x.created_at))[0];
  return withinWithdraw(last?.created_at) ? { can: true, contract: last.contract_id, paidAt: last.created_at } : null;
}

export async function withdraw(user, nick) {
  const st = await withdrawState(user);
  if (!st) return { error: 'too_late' };
  if (st.id) return { ok: true, id: st.id, at: st.at };
  const { data, error } = await supa.from('player_requests')
    .insert({ kind: 'withdraw', user_id: user.id, nick, email: user.email, target: st.contract, reason: `paid ${st.paidAt}` })
    .select('id, created_at').single();
  if (error) throw new Error(error.message);
  await stopCharging(user.id).catch(e => console.error('[withdraw] renewal', e.message));
  return { ok: true, id: data.id, at: data.created_at };
}

/* ---------- a complaint about a nickname or a review ---------- */
export const REPORT_REASONS = new Set(['abuse', 'personal', 'spam', 'illegal', 'other']);
export function readReport(b = {}) {
  const reason = String(b.reason || '');
  const review = Number(b.review) || null;
  const nick = String(b.nick || '').trim().slice(0, 40) || null;
  const email = String(b.email || '').trim().toLowerCase().slice(0, 120) || null;
  if (!REPORT_REASONS.has(reason) || (!review && !nick)) return null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return { reason, review_id: Number.isInteger(review) ? review : null, target: nick, email,
    note: String(b.note || '').replace(/\s+/g, ' ').trim().slice(0, 500) || null };
}
export async function report(body, user) {
  const r = readReport(body);
  if (!r) return { error: 'bad_report' };
  if (r.review_id) {
    const { data } = await supa.from('reviews').select('nick').eq('id', r.review_id).maybeSingle();
    if (!data) return { error: 'not_found' };
    r.target = data.nick;
  }
  const { data, error } = await supa.from('player_requests')
    .insert({ kind: 'report', user_id: user?.id || null, ...r }).select('id').single();
  if (error) throw new Error(error.message);
  return { ok: true, id: data.id };
}

/* The name under a review: the account's own, or a guest's as long as it is
   not somebody's account. Otherwise anybody could sign as another player. */
export async function reviewNick(user, typed) {
  if (user) {
    const { data } = await supa.from('profiles').select('nick').eq('id', user.id).maybeSingle();
    if (data?.nick) return data.nick;
  }
  if (!typed) return null;
  const { data } = await supa.from('profiles').select('id').ilike('nick', likeEscape(typed)).limit(1);
  return data?.length ? null : typed;
}

// once a day: what is older than the policy says is deleted
export function startPrivacySweep() {
  if (!dbEnabled) return;
  const run = async () => {
    const { data, error } = await supa.rpc('privacy_sweep');
    if (error) return console.error('[privacy] sweep failed:', error.message);
    if (Object.values(data || {}).some(Boolean)) console.log('[privacy] removed by age', JSON.stringify(data));
  };
  setTimeout(() => run().catch(() => {}), 5 * 60_000).unref?.();
  setInterval(() => run().catch(() => {}), 24 * 3600_000).unref?.();
}
