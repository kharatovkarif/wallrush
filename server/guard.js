/* ---------- the doorman ----------
   Rate limits, response headers, the owner's sign-in to /admin, and the safe
   ways to print somebody else's words: esc() in HTML, ldJson() in <script>. */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* JSON inside HTML. JSON.stringify leaves "</script>" exactly as it was typed,
   so a review could close our tag and open its own. "<" written as \u003c is
   the same JSON and can close nothing. Every ld+json block goes through here. */
export const ldJson = (o) => JSON.stringify(o)
  .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
  .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/* ---------- rate limits ----------
   Counted in memory and forgotten with the window: an address is never written
   to the database. Whole mobile networks sit behind one address in half of our
   countries, so the numbers per address are generous. */
const buckets = new Map();   // key -> { n, until }
export function allow(key, max, windowMs, now = Date.now()) {
  let b = buckets.get(key);
  if (!b || b.until <= now) buckets.set(key, b = { n: 0, until: now + windowMs });
  return ++b.n <= max;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.until <= now) buckets.delete(k);
}, 60_000).unref?.();

export const addressOf = (req) => String(req.headers['cf-connecting-ip'] || req.headers['x-real-ip']
  || String(req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket?.remoteAddress || '?').trim().slice(0, 64);

export const limit = (name, max, windowMs) => (req, res, next) => {
  if (allow(`${name}|${addressOf(req)}`, max, windowMs)) return next();
  res.set('Retry-After', String(Math.ceil(windowMs / 1000)));
  res.status(429).json({ error: 'slow_down' });
};

/* ---------- headers ----------
   The game itself gets no list of allowed scripts: the ad networks load from
   addresses that change. Pages that are only text get a strict one. Framing is
   left open for the game (portals show it in a frame) and shut for /admin. */
export function headers(req, res, next) {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('Strict-Transport-Security', 'max-age=15552000');
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
}
/* Our address on those pages. Cloudflare swaps every address it finds for
   "[email protected]" and a script that puts it back, and these pages run no
   scripts, so readers saw no address at all. The comments tell it to leave
   this one alone. */
export const MAIL = '<!--email_off--><a href="mailto:ads@wallrush.online">ads@wallrush.online</a><!--/email_off-->';
export const TEXT_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'";

/* ---------- the owner's sign-in ----------
   The key used to travel in the address of every admin page and so ended up in
   the browser history and in the logs. The bookmark with ?key= still works: it
   is exchanged once for a cookie and the address is cleaned. Lax rather than
   Strict, because the bookmark is often opened from a messenger; everything
   that changes something is a POST, which Lax does not send from other sites. */
const COOKIE = 'wr_admin';
const DAYS = 30;
const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
export function adminDoor(key) {
  const sign = (exp) => createHmac('sha256', 'wr-admin:' + key).update(String(exp)).digest('base64url');
  const fromCookie = (req) => {
    const raw = String(req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='));
    const [exp, sig] = raw ? raw.slice(COOKIE.length + 1).split('.') : [];
    return Boolean(exp && sig && Number(exp) > Date.now() && same(sig, sign(exp)));
  };
  return (req, res, next) => {
    res.set('X-Frame-Options', 'DENY');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.set('Referrer-Policy', 'same-origin');
    const no = () => res.status(404).send('Not found');
    if (!key) return no();
    if (req.method === 'GET' && req.query.key !== undefined) {
      if (!allow('admin|' + addressOf(req), 10, 10 * 60_000)) return no();
      if (!same(req.query.key, key)) return no();
      const exp = Date.now() + DAYS * 86400e3;
      const https = req.headers['x-forwarded-proto'] === 'https' || req.secure;
      res.set('Set-Cookie', `${COOKIE}=${exp}.${sign(exp)}; Path=/admin; Max-Age=${DAYS * 86400}; HttpOnly; SameSite=Lax${https ? '; Secure' : ''}`);
      const u = new URL(req.originalUrl, 'http://x');
      u.searchParams.delete('key');
      return res.redirect(302, u.pathname + u.search);
    }
    if (!fromCookie(req)) return no();
    // a POST has to come from our own page
    if (req.method !== 'GET') {
      const from = req.headers.origin;
      let host = ''; try { host = new URL(from).hostname; } catch { /* none */ }
      if (!host || host !== String(req.headers.host || '').split(':')[0]) return no();
    }
    next();
  };
}
