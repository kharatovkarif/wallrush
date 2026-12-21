import fs from 'fs';
const B = 484.5; const BY = 470;
const one = (f, label) => [{ f, label, d: 0, w: 420, rot: .05 }];
const two = (f1, l1, f2, l2) => [{ f: f1, label: l1, d: 0, w: 380, x: 320, y: BY + 300, rot: -.07 }, { f: f2, label: l2, d: B * 2, w: 380, x: 760, y: BY + 690, rot: .07 }];
const K = [
 [6, one('bean_what', 'Yellow:'), [[2, '9 steps']]],
 [8, one('skeptic_kid', 'Blue:'), [[0, '9 steps']]],
 [11, two('roll_safe', 'Yellow:', 'cj_cry', 'Green:'), [[3, '13 steps']]],
 [15, two('old_man_laugh', 'Yellow:', 'cj_scream', 'Blue:'), [[0, '17 steps']], 'big', 'Yellow sent Blue HOME 💀', '#ffd24a'],
 [25, one('cj_loading', 'Red:'), [[1, '17 steps']]],
 [30, one('watching_you', 'Red:'), [[0, '+4'], [3, '+4']]],
 [33, one('hold_laugh', 'Yellow:'), [[2, '14 steps']]],
 [38, two('cj_smoke_calm', 'Red:', 'kid_no_comment', 'Everyone:'), [[0, '+4'], [2, '+2'], [3, '+4']]],
 [42, one('cj_scream', 'Yellow:'), [[2, '20 steps']]],
 [49, two('cj_cry', 'Red (LAST):', 'jim_laugh', 'Blue:'), [[1, '22 steps 💀']], 'big', 'Red is in LAST place 😭', '#ff6b80'],
 [72, two('cj_phone_happy', 'Yellow:', 'roll_safe', 'Green:'), [[2, '8 steps'], [3, '7 steps']], 'tense', 'Yellow & Green take the lead 😎', '#7dffb5'],
 [83, two('brain_left', "Yellow's brain:", 'bean_what', 'Everyone:'), [[0, '+4'], [1, '+4'], [2, '+6'], [3, '+6']], 'big', 'ONE wall… EVERYONE back 🤡', '#ffd24a'],
 [98, one('bluetooth_brains', 'Red & Blue:'), [[1, '10 steps'], [0, '11 steps']], null, 'Red & Blue start jumping 👀', '#ff6b80'],
 [102, one('handshake', 'Red & Blue:'), [[1, '8 steps'], [0, '9 steps']]],
 [108, one('skeptic_kid', 'Yellow:'), [[2, '7 steps']]],
 [116, one('cj_phone_happy', 'Green:'), [[3, '1 STEP']], 'tense', 'Green: 1 STEP… 😳', '#7dffb5'],
];
const steps = [{ ply: 0, hold: B * 2 }]; let prev = 0;
for (const [p, react, tg, kind, cap, capColor] of K) {
  if (p - 1 > prev) steps.push({ plies: [prev + 1, p - 1], per: B });
  const big = kind === 'big', two_ = react.length > 1;
  steps.push({ ply: p, per: B, hold: B * (big ? 8 : two_ ? 6 : 4), react, cap, capColor, tags: tg.map(([pp, text]) => ({ p: pp, text })),
    sfx: kind === 'tense' ? ['riser'] : ['impact'].concat(big ? [{ k: 'trombone', d: B * 2 }] : [{ k: 'ooh', d: B }]), shake: kind === 'tense' ? 0 : big ? 18 : 8 });
  prev = p;
}
steps.push({ plies: [117, 117], per: B });
steps.push({ ply: 118, per: B * 1.5, hold: B * 8, react: two('old_man_laugh', 'Red:', 'cj_cry', 'Green (1 step away):'), cap: 'RED WINS from LAST place 🏆', capColor: '#ff6b80', tags: [{ p: 1, text: 'WIN' }], sfx: ['impact', { k: 'win', d: 0 }, { k: 'crowd', d: B * 3 }], shake: 14 });
const end = { dur: B * 6, lines: [{ t: '🔴 RED WINS', px: 92, c: '#ff6b80' }, { t: 'from last place 😳', px: 54 }, { t: 'Which color are you?', px: 54 }, { t: '🔵 🔴 🟡 🟢', px: 90 }, { t: 'WallRush · Google Play', px: 60, c: '#ffd25a' }, { t: 'wallrush.online', px: 54, c: '#ffd25a' }] };
fs.writeFileSync('viral8674b.json', JSON.stringify({ beat: B, title: ['Red was in LAST place…', 'then THIS happened 😳'], steps, end }, null, 1));
