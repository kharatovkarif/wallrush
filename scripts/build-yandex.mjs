/* The Yandex Games archive.

   Yandex hosts the game itself, so they get the files as a ZIP rather than an
   address: this copies public/ and rewrites index.html for their rules.

     node scripts/build-yandex.mjs                 → dist/wallrush-yandex.zip
     node scripts/build-yandex.mjs --server=http://localhost:8099 --no-zip
                                                   → dist/yandex/ for a local look

   What changes in the copy, and why:
     - WR_YANDEX and WR_SERVER are set first thing: portal.js then talks to
       their SDK, and the socket and every /api call go to our server.
     - the page counts as embedded even when opened on its own, so our ad
       network never loads there (their rules allow their ads only).
     - our banner slots, the search-engine tags, the manifest and the
       structured data are taken out — none of it means anything on their
       site, and links out of the game are against their rules.
     - their SDK is loaded from /sdk.js, the path their hosting serves it on.
   Nothing in public/ is touched. */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? true];
}));
const SERVER = String(args.server || 'https://wallrush.online').replace(/\/$/, '');
const out = path.join(root, 'dist', 'yandex');

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), out, {
  recursive: true,
  // a worker and an install manifest belong to wallrush.online, not to them
  filter: (src) => !/[\\/](sw\.js|manifest\.json|robots\.txt|admin-\d+\.png)$/.test(src) && !/[\\/]dl([\\/]|$)/.test(src),
});

const file = path.join(out, 'index.html');
let html = fs.readFileSync(file, 'utf8');
const must = (re, what) => { if (!re.test(html)) throw new Error('build-yandex: not found — ' + what); };

// 1. our banner slots, each a <div class="hta …" id="hta-…"> with its script inside
must(/<div class="hta[^"]*" id="hta-[a-z]+">/, 'banner slots');
html = html.replace(/<div class="hta[^"]*" id="hta-[a-z]+">[\s\S]*?<\/script>\s*<\/div>/g, '');
// 2. tags for search engines and installs, structured data
html = html
  .replace(/<link rel="(canonical|alternate|manifest|apple-touch-icon|preconnect|dns-prefetch)"[^>]*>\s*/g, '')
  .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>\s*/g, '');
// social links and the Play Store link: hidden by CSS too, but taken out so
// nothing in the archive points out of the game at all
must(/<div class="social-row">/, 'social links');
html = html
  .replace(/<div class="social-row">[\s\S]*?<\/div>/, '')
  .replace(/href="https:\/\/play\.google\.com[^"]*"/g, 'href="#"')   // the element stays: the script looks it up
  .replace(/<meta (property="og:|name="twitter:)[^>]*>\s*/g, '');
// 3. embedded always, so nothing of our ad network is ever requested
must(/window\.WR_EMBED = window\.self !== window\.top;/, 'embed check');
html = html.replace('window.WR_EMBED = window.self !== window.top;',
  'window.WR_EMBED = true;');
// 4. the flags, the API address and the SDK, before any other script
const head = `
  <script>
    window.WR_YANDEX = true;
    window.WR_SERVER = ${JSON.stringify(SERVER)};
    document.documentElement.className += ' yandex';
    /* every fetch('/api/…') in the game goes to our server, not theirs */
    (function () {
      var f = window.fetch, base = window.WR_SERVER;
      window.fetch = function (u, o) {
        if (typeof u === 'string' && u.charAt(0) === '/' && u.charAt(1) !== '/') u = base + u;
        return f.call(this, u, o);
      };
    })();
  </script>`;
must(/<meta charset="[^"]*">/i, 'charset');
html = html.replace(/(<meta charset="[^"]*">)/i, `$1${head}`);

// nothing may point out of the game except to our own API host
const leftover = [...html.matchAll(/(?:src|href)="(https?:)?\/\/[^"]+"/g)].map(m => m[0])
  .filter(s => !s.includes('fonts.googleapis') && !s.includes('fonts.gstatic'));
fs.writeFileSync(file, html);

const files = [];
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : files.push(p); } })(out);
const bytes = files.reduce((a, f) => a + fs.statSync(f).size, 0);
console.log(`dist/yandex: ${files.length} files, ${(bytes / 1048576).toFixed(1)} MB, server ${SERVER}`);
if (leftover.length) console.log('external links still in index.html (social links are hidden by CSS):\n  ' + [...new Set(leftover)].join('\n  '));

if (!args['no-zip']) {
  const zip = path.join(root, 'dist', 'wallrush-yandex.zip');
  fs.rmSync(zip, { force: true });
  // index.html at the root of the archive, which is what their upload expects
  execFileSync('zip', ['-qr9D', zip, '.'], { cwd: out });
  console.log(`zip: ${path.relative(root, zip)} (${(fs.statSync(zip).size / 1048576).toFixed(1)} MB)`);
}
