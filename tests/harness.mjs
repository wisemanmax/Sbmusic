/* ============================================================
   What both browser suites stand on: a tiny static server, one Chromium, one hermetic
   context, and check() / group() / finish().
   ============================================================ */
import http from 'http';
import { readFile } from 'fs/promises';
import { extname, join, normalize, dirname } from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const ROOT = normalize(join(dirname(fileURLToPath(import.meta.url)), '..'));
const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.mp3':'audio/mpeg', '.jpg':'image/jpeg', '.png':'image/png', '.svg':'image/svg+xml', '.json':'application/json', '.woff2':'font/woff2', '.webmanifest':'application/manifest+json' };

export const server = http.createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
    if (p === '/') p = '/index.html';
    const file = normalize(join(ROOT, p));
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('no'); }
    const body = await readFile(file), type = MIME[extname(file)] || 'application/octet-stream';
    // real hosts answer byte ranges, and a media element can't seek ahead of its buffer without them
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (m) {
      const a = +m[1], b = m[2] ? Math.min(+m[2], body.length - 1) : body.length - 1;
      res.writeHead(206, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${a}-${b}/${body.length}` });
      return res.end(body.subarray(a, b + 1));
    }
    res.writeHead(200, { 'Content-Type': type, 'Accept-Ranges': 'bytes' });
    res.end(body);
  } catch { res.writeHead(404); res.end('404'); }
});
await new Promise(r => server.listen(0, r));
export const base = `http://127.0.0.1:${server.address().port}`;

export const results = [];
export const check = (name, ok, extra='') => { results.push({ name, ok: !!ok }); console.log((ok?'  ✅':'  ❌'), name, ok?'':('— '+extra)); };
export const group = (n) => console.log('\n• ' + n);

export const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
// Hermetic: every page in this context gets "nothing published" from the CMS and a black-holed
// analytics endpoint, so CI never depends on (or writes to) the live Supabase project and
// the assertions below run against the built-in defaults, not whatever was last published.
export const ctx = await browser.newContext();
await ctx.route('**/rest/v1/site_content**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
await ctx.route('**/rest/v1/analytics_events**', r => r.fulfill({ status: 201, body: '' }));

export async function finish() {
  await browser.close();
  server.close();
  const failed = results.filter(r => !r.ok);
  console.log(`\n==== ${results.length - failed.length}/${results.length} checks passed ====`);
  if (failed.length) { console.log('FAILED:', failed.map(f => f.name).join('; ')); process.exit(1); }
  process.exit(0);
}
/* a suite that throws halfway is a failure, not a short pass */
export async function run(suite) {
  try { await suite(); } catch (e) { check('the suite ran to the end', false, e && e.stack || String(e)); }
  await finish();
}
