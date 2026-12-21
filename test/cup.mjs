// The countries tournament: seasons and which wins count (server/cup.js)
import assert from 'assert';
process.env.SUPABASE_URL = ''; // no database in tests
const { cupSeason, COUNTRIES } = await import('../server/cup.js');
const s1 = cupSeason(Date.parse('2026-12-25T10:00:00Z'));
assert.equal(s1.id, 'S1'); assert.equal(s1.n, 1);
assert.equal(s1.end, Date.parse('2027-01-31T21:00:00Z'));            // 1 Feb 00:00 Moscow
const feb = cupSeason(Date.parse('2027-01-31T21:00:01Z'));
assert.equal(feb.id, '2027-02'); assert.equal(feb.n, 2);
assert.equal(feb.end, Date.parse('2027-02-28T21:00:00Z'));
const dec = cupSeason(Date.parse('2027-12-31T20:59:00Z'));
assert.equal(dec.id, '2027-12'); assert.equal(dec.n, 12);
assert.equal(cupSeason(Date.parse('2027-12-31T21:00:00Z')).id, '2028-01');
assert(COUNTRIES.has('RU') && COUNTRIES.has('IN') && COUNTRIES.has('IR') && !COUNTRIES.has('ZZ'));
console.log('cup: all checks passed');
