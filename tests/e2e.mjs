/* ============================================================
   SLIME BY — end-to-end smoke + security suite
   No test runner / config: a tiny static server + Playwright.
   Run with:  npm run test:e2e
   ============================================================ */
import http from 'http';
import { readFile } from 'fs/promises';
import { extname, join, normalize, dirname } from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const ROOT = normalize(join(dirname(fileURLToPath(import.meta.url)), '..'));
const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.mp3':'audio/mpeg', '.jpg':'image/jpeg', '.png':'image/png', '.svg':'image/svg+xml', '.json':'application/json', '.woff2':'font/woff2', '.webmanifest':'application/manifest+json' };

const server = http.createServer(async (req, res) => {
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
const base = `http://127.0.0.1:${server.address().port}`;

const results = [];
const check = (name, ok, extra='') => { results.push({ name, ok: !!ok }); console.log((ok?'  ✅':'  ❌'), name, ok?'':('— '+extra)); };
const group = (n) => console.log('\n• ' + n);

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
// Hermetic: every page in this context gets "nothing published" from the CMS and a black-holed
// analytics endpoint, so CI never depends on (or writes to) the live Supabase project and
// the assertions below run against the built-in defaults, not whatever was last published.
const ctx = await browser.newContext();
await ctx.route('**/rest/v1/site_content**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
await ctx.route('**/rest/v1/analytics_events**', r => r.fulfill({ status: 201, body: '' }));

try {
  // ---------------------------------------------------------------
  group('sanitization + XSS');
  {
    const page = await ctx.newPage();
    let xss = false;
    page.on('dialog', d => { xss = true; d.dismiss().catch(()=>{}); });
    await page.exposeFunction('__xss', () => { xss = true; });
    await page.goto(base + '/index.html', { waitUntil: 'load' });
    await page.waitForTimeout(700);
    const s = await page.evaluate(() => ({
      js: safeUrl('javascript:alert(1)'), tab: safeUrl('java\tscript:alert(1)'),
      dataTxt: safeUrl('data:text/html,x'), https: safeUrl('https://x.com/a'),
      imgData: safeImg('data:image/png;base64,AAAA'), imgJs: safeImg('javascript:alert(1)'),
      htmlScript: sanitizeHtml('<b>ok</b><script>__xss()</script>'),
      htmlImg: sanitizeHtml('<img src=x onerror=__xss()>hi'),
      color: safeColor('red;background:url(x)'),
    }));
    check('safeUrl drops javascript:', s.js === '');
    check('safeUrl drops tab-smuggled javascript:', s.tab === '');
    check('safeUrl drops data:text/html', s.dataTxt === '');
    check('safeUrl keeps https', s.https === 'https://x.com/a');
    check('safeImg keeps data:image, drops javascript:', s.imgData.startsWith('data:image/') && s.imgJs === '');
    check('sanitizeHtml strips <script>, keeps <b>', !/script/i.test(s.htmlScript) && /<b>ok<\/b>/.test(s.htmlScript));
    check('sanitizeHtml strips <img onerror>', !/onerror|img/i.test(s.htmlImg) && s.htmlImg.includes('hi'));
    check('safeColor rejects CSS injection', s.color === '');
    await page.evaluate(() => applyContent({
      hero:{ title:'X', sub:'safe <b>b</b> <img src=x onerror="__xss()"><script>__xss()</script>' },
      music:{ releases:[{ title:'r', sub:'s', url:'javascript:__xss()', img:'javascript:__xss()' }] },
    }));
    await page.waitForTimeout(300);
    await page.evaluate(() => new Promise(r => { window.postMessage({ __sb:'preview', content:{ hero:{ title:'PWNED' } } }, '*'); setTimeout(r, 250); }));
    const title = await page.evaluate(() => (document.querySelector('.hero h1.glitch')||{}).textContent || '');
    check('malicious CMS + spoofed preview never execute', xss === false);
    check('spoofed preview postMessage ignored', title !== 'PWNED');
    await page.close();
  }

  // ---------------------------------------------------------------
  group('player: persists across pages, normal by default, lab = slowed');
  {
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', e => errs.push(e.message));
    await page.goto(base + '/index.html', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    // Music starts on the first real interaction — browsers block autoplay-with-sound, and we no
    // longer fire a blocked play() on load (a pending blocked play resolved late and fought the
    // play button: start → instant pause). A tap on a neutral spot is the gesture that starts it.
    await page.mouse.click(8, 300);
    await page.waitForTimeout(1200);
    await page.evaluate(() => { window.__alive = 'Y'; document.getElementById('audio').__persist = 'KEEP'; });
    await page.waitForTimeout(800);
    const home = await page.evaluate(() => ({ paused: audio.paused, t: audio.currentTime, rate: audio.playbackRate }));
    check('index: starts on first interaction at normal rate (≈1.0)', !home.paused && Math.abs(home.rate-1) < 0.001, 'rate='+home.rate);
    await page.click('#nav .navlinks a[href="music.html"]');
    await page.waitForFunction(() => location.pathname.endsWith('music.html'), null, { timeout: 5000 });
    await page.waitForTimeout(1200);
    const music = await page.evaluate(() => ({ alive: window.__alive==='Y', persist: document.getElementById('audio').__persist, paused: audio.paused, t: audio.currentTime, rels: document.querySelectorAll('#mgrid .rel').length }));
    check('music: no reload (same window + audio element)', music.alive && music.persist === 'KEEP');
    check('music: audio kept playing + advanced', !music.paused && music.t > home.t, `t ${home.t.toFixed(2)}→${music.t.toFixed(2)}`);
    check('music: releases rendered', music.rels > 0);
    await page.click('#nav .navlinks a[href="lab.html"]');
    await page.waitForFunction(() => location.pathname.endsWith('lab.html'), null, { timeout: 5000 });
    // The lab bends a DECODED copy of the song (AudioBufferSourceNode.playbackRate), never the
    // <audio> element — the element path (playbackRate + preservesPitch through a
    // MediaElementSource) is what Safari / every iPhone browser doesn't honour. Entering the lab
    // with the song playing hands it over once the copy is decoded; the element then holds still.
    await page.waitForFunction(() => labLive && labPlaying, null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(600);
    const lab = await page.evaluate(() => ({ rate: userRate, live: labLive, playing: labPlaying, t: curTime(), elPaused: audio.paused, elRate: audio.playbackRate, srcRate: labSrc ? labSrc.playbackRate.value : null, dur: curDur() }));
    check('lab: the bent copy is live + slowed (< 0.95), element parked at 1.0', lab.live && lab.playing && lab.rate < 0.95 && Math.abs(lab.srcRate - lab.rate) < 0.001 && lab.elPaused && lab.elRate === 1, JSON.stringify(lab));
    check('lab: hand-off kept the position (took over near where the song was)', lab.t > music.t - 0.5 && lab.t < music.t + 6, `t ${music.t.toFixed(2)}→${lab.t.toFixed(2)}`);
    check('lab: decoded duration is the song (> 30s)', isFinite(lab.dur) && lab.dur > 30, 'dur='+lab.dur);
    // the knobs act on the live copy: speed re-anchors the clock + sets the source rate, reverb opens the wet gain
    const bend = await page.evaluate(async () => {
      const t0 = curTime();
      const sp = document.getElementById('srSpeed'); sp.value = 60; sp.dispatchEvent(new Event('input', { bubbles: true }));
      const rv = document.getElementById('srReverb'); rv.value = 80; rv.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(s => setTimeout(s, 700));
      return { t0, t1: curTime(), rate: labSrc && labSrc.playbackRate.value, wet: wet.gain.value, mode: document.getElementById('srMode').textContent };
    });
    check('lab: speed knob bends the live copy (0.60×) and the clock keeps running', Math.abs(bend.rate - 0.6) < 0.001 && bend.t1 > bend.t0, JSON.stringify(bend));
    check('lab: reverb knob opens the wet path', bend.wet > 0.5 && /reverb/.test(bend.mode), JSON.stringify(bend));
    // pause / resume / seek all go through the engine while the lab is live
    const tr = await page.evaluate(async () => {
      document.getElementById('srPlay').click(); await new Promise(s => setTimeout(s, 300));
      const paused = localPaused(), srcGone = !labSrc, tp = curTime();
      await new Promise(s => setTimeout(s, 400));
      const held = curTime();
      seekLocal(30); document.getElementById('srPlay').click(); await new Promise(s => setTimeout(s, 700));
      return { paused, srcGone, tp, held, t: curTime(), playing: labPlaying && !!labSrc, elPaused: audio.paused };
    });
    check('lab: pause stops the copy + holds the position', tr.paused && tr.srcGone && Math.abs(tr.held - tr.tp) < 0.01, JSON.stringify(tr));
    check('lab: seek + play resumes the copy from the new spot', tr.playing && tr.t > 30 && tr.t < 32 && tr.elPaused, JSON.stringify(tr));
    // the lab now has its own "load a track" picker — every catalog song selectable, bent
    const labRows = await page.$$eval('#srTracks .trk', els => els.length);
    const catalog = await page.evaluate(() => LOCAL_TRACKS.length);
    check('lab: track picker lists the catalog', labRows === catalog && catalog > 1, 'rows='+labRows+' catalog='+catalog);
    const labPick = await page.evaluate(async () => {
      const row = document.querySelector('#srTracks .trk[data-i="4"]');
      row.click();                                   // load a different song into the bender
      const t0 = Date.now(); while (!(labLive && labPlaying && curTime() > 0.2) && Date.now() - t0 < 15000) await new Promise(s => setTimeout(s, 100));
      await new Promise(s => setTimeout(s, 300));
      return { idx: trackIdx, paused: localPaused(), rate: userRate, srcRate: labSrc ? labSrc.playbackRate.value : null, t: curTime(), elRate: audio.playbackRate,
               active: !!document.querySelector('#srTracks .trk[data-i="4"].active') };
    });
    check('lab: picking a track loads + plays its bent copy, still slowed', labPick.idx === 4 && !labPick.paused && labPick.t > 0.2 && labPick.rate < 0.95 && Math.abs(labPick.srcRate - labPick.rate) < 0.001 && labPick.elRate === 1 && labPick.active, JSON.stringify(labPick));
    const beforeLeave = await page.evaluate(() => curTime());
    await page.click('#nav .navlinks a[href="music.html"]');
    await page.waitForFunction(() => location.pathname.endsWith('music.html'), null, { timeout: 5000 });
    await page.waitForTimeout(900);
    const back = await page.evaluate(() => ({ rate: audio.playbackRate, paused: audio.paused, t: audio.currentTime, labOn, labLive, srcGone: !labSrc, bufGone: !labBuf }));
    check('leaving lab hands the song back to the element at normal rate', Math.abs(back.rate-1) < 0.001 && !back.paused && !back.labOn && !back.labLive && back.srcGone && back.bufGone, JSON.stringify(back));
    check('leaving lab keeps the position (no restart)', back.t >= beforeLeave - 0.5 && back.t < beforeLeave + 5, `t ${beforeLeave.toFixed(2)}→${back.t.toFixed(2)}`);
    check('player flow: no JS errors', errs.length === 0, errs.join(' | '));
    await page.close();
  }

  // ---------------------------------------------------------------
  // Regression: the very first thing a visitor does is click the play button. The first-
  // interaction "kick" must not race the button's own toggle (kick starts → toggle pauses), or
  // the player looks dead. Each control, clicked cold as the first gesture, must START the track.
  group('transport: first click on a play control starts the music');
  for (const sel of ['#pwplay', '#pbtn', '#disc']) {
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', e => errs.push(e.message));
    await page.goto(base + '/music.html', { waitUntil: 'load' });
    await page.waitForTimeout(700);
    await page.click(sel);                       // the visitor's FIRST interaction
    await page.waitForTimeout(1400);
    const s = await page.evaluate(() => ({ paused: audio.paused, t: audio.currentTime }));
    check(`first click ${sel} → plays (not paused by the kick)`, !s.paused && s.t > 0.3, JSON.stringify(s) + (errs.length ? ' err:'+errs[0] : ''));
    await page.close();
  }

  // ---------------------------------------------------------------
  group('accessibility: modal focus management');
  {
    const page = await ctx.newPage();
    await page.goto(base + '/world.html', { waitUntil: 'load' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const o = document.querySelector('#nav .navlinks a'); o.id = o.id || '__opener'; o.focus();
      openModal('<div class="mbody"><h3>Dialog</h3><a href="https://ok.com">l</a></div>');
    });
    await page.waitForTimeout(450);
    const m = await page.evaluate(() => ({ onClose: document.activeElement && document.activeElement.id==='modalX', labelled: !!document.getElementById('modal').getAttribute('aria-labelledby') }));
    check('modal: focus moves to close button', m.onClose);
    check('modal: aria-labelledby set from heading', m.labelled);
    await page.evaluate(() => { const f = _modalFocusable(); f[f.length-1].focus(); });
    await page.keyboard.press('Tab');
    check('modal: Tab wraps (focus trapped)', await page.evaluate(() => document.activeElement && document.activeElement.id==='modalX'));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    check('modal: Escape closes + restores focus to opener', await page.evaluate(() => !document.getElementById('modal').classList.contains('open') && document.activeElement && document.activeElement.id==='__opener'));
    await page.close();
  }

  // ---------------------------------------------------------------
  group('reduced motion');
  {
    const page = await ctx.newPage();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(base + '/index.html', { waitUntil: 'load' });
    await page.waitForTimeout(700);
    const rm = await page.evaluate(() => {
      audio.pause();
      // `embers` is a top-level binding (not on window) — read it directly so this
      // actually asserts emit() was suppressed instead of comparing 0 to 0.
      const before = embers.length;
      for (let i=0;i<50;i++) emit(100,100,1);
      return { flag: sbReduceMotion, added: embers.length - before };
    });
    check('prefers-reduced-motion detected', rm.flag === true);
    check('reduced-motion: passive cursor embers suppressed', rm.added === 0);
    await page.close();
  }

  // ---------------------------------------------------------------
  group('join form: consent gate + retry queue (no permanent PII)');
  {
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', e => errs.push(e.message));
    // Intercept the sign-up POST so the test never depends on (or pollutes) the real
    // Supabase backend. `mode` lets each sub-test pick the response sbSubscribe should see.
    let mode = 'offline', direct = 0;
    page.on('request', r => { if (/\/rest\/v1\/subscribers/.test(r.url())) direct++; });
    await page.route('**/rest/v1/rpc/subscribe', route => {
      if (mode === 'offline') return route.abort();            // network failure → fetch throws
      if (mode === 'ok') return route.fulfill({ status: 204, body: '' });   // new or already listed: the database answers the same
      return route.fulfill({ status: 500, body: 'err' });
    });
    await page.goto(base + '/connect.html', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    await page.fill('#gemail', 'fan@example.com');
    await page.click('#join button');
    await page.waitForTimeout(300);
    const noConsent = await page.evaluate(() => ({ note: joinnote.textContent, pending: localStorage.getItem('sb_pending') }));
    check('no consent → submission blocked, nothing stored', /tick the box/i.test(noConsent.note) && !noConsent.pending);
    await page.check('#gconsent');
    await page.click('#join button');
    await page.waitForTimeout(1500);
    const withConsent = await page.evaluate(() => ({ pending: JSON.parse(localStorage.getItem('sb_pending')||'null'), list: localStorage.getItem('sb_list'), cleared: document.getElementById('gemail').value==='' }));
    check('consent + offline → queued under sb_pending, no sb_list', Array.isArray(withConsent.pending) && withConsent.pending.length===1 && !withConsent.list);
    check('join form cleared after submit', withConsent.cleared);

    // Backend reachable → a successful insert (201) must land AND flush the queued entry,
    // leaving sb_pending empty. This is the regression guard for the ON CONFLICT + RLS bug
    // that silently queued every sign-up forever.
    mode = 'ok';
    await page.check('#gconsent');
    await page.fill('#gemail', 'fan2@example.com');
    await page.click('#join button');
    await page.waitForTimeout(1500);
    const ok = await page.evaluate(() => ({ pending: JSON.parse(localStorage.getItem('sb_pending')||'null'), note: joinnote.textContent }));
    check('success → not queued, queue flushed', (!ok.pending || ok.pending.length===0) && /you in/i.test(ok.note));

    // Joining again with the same address reads exactly like the first time — nothing tells a
    // stranger it was already there — and nothing is queued.
    await page.check('#gconsent');
    await page.fill('#gemail', 'fan2@example.com');
    await page.click('#join button');
    await page.waitForTimeout(800);
    const dup = await page.evaluate(() => ({ pending: JSON.parse(localStorage.getItem('sb_pending')||'null'), note: joinnote.textContent }));
    check('same address again → same answer, not queued', (!dup.pending || dup.pending.length===0) && /you in/i.test(dup.note));

    check('sign-ups never touch the table directly', direct === 0, 'direct=' + direct);
    check('connect: no JS errors', errs.length === 0, errs.join(' | '));
    await page.close();
  }

  // ---------------------------------------------------------------
  group('persistent music bar: cover follows CMS, title follows the live track');
  {
    const page = await ctx.newPage();
    await page.goto(base + '/world.html', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    const r = await page.evaluate(() => {
      // the cover is CMS-driven; the now-playing title always reflects the loaded track now
      // (no fixed override — that used to pin every page to one stale name)
      applyContent({ music: { playerCover: 'assets/slime-by.jpg', releases: [] } });
      return { title: document.querySelector('#musicbar .stitle').textContent, live: curTrack().title, disc: document.getElementById('disc').style.backgroundImage };
    });
    check('bar cover follows CMS; title follows the live track', r.title === r.live && /slime-by\.jpg/.test(r.disc), JSON.stringify(r));
    await page.close();
  }

  // ---------------------------------------------------------------
  group('drop countdown: a passed date never claims the track is out');
  {
    const page = await ctx.newPage();
    await page.goto(base + '/index.html', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    const r = await page.evaluate(() => {
      const cd = () => document.getElementById('cd').textContent;
      const past = '2020-01-01T00:00:00-04:00', future = '2099-01-01T00:00:00-04:00';
      const out = {};
      applyContent({ drop: { dropDate: past, released: false } });   out.expiredUnreleased = cd();
      applyContent({ drop: { dropDate: past, released: true } });    out.expiredReleased   = cd();
      applyContent({ drop: { dropDate: future, released: false } }); out.pending           = cd();
      applyContent({ drop: { dropDate: future, released: true } });  out.earlyReleased     = cd();
      return out;
    });
    check('expired + not released → holding state, never "OUT NOW"',
      !/out now/i.test(r.expiredUnreleased) && /soon/i.test(r.expiredUnreleased), r.expiredUnreleased);
    check('expired + released → OUT NOW', /out now/i.test(r.expiredReleased), r.expiredReleased);
    check('future date → counts down', /days/i.test(r.pending) && !/out now/i.test(r.pending), r.pending);
    check('released early → OUT NOW beats the clock', /out now/i.test(r.earlyReleased), r.earlyReleased);
    await page.close();
  }

  group('shows: ticket links sanitized');
  {
    const page = await ctx.newPage();
    let xss = false;
    page.on('dialog', d => { xss = true; d.dismiss().catch(()=>{}); });
    await page.exposeFunction('__xss', () => { xss = true; });
    await page.goto(base + '/shows.html', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    const r = await page.evaluate(() => {
      renderShows([
        { date:'JUL 4', venue:'Bad', city:'X', url:'javascript:__xss()' },
        { date:'JUL 5', venue:'Good', city:'Y', url:'https://tickets.com/sb' },
      ]);
      const as = [...document.querySelectorAll('#showlist a.tix')];
      return { hrefs: as.map(a => a.getAttribute('href') || '') };
    });
    await page.waitForTimeout(150);
    check('shows: javascript: ticket URL dropped (renders no link)', !r.hrefs.some(h => /javascript:/i.test(h)));
    check('shows: safe ticket URL kept', r.hrefs.includes('https://tickets.com/sb'));
    check('shows: malicious ticket link never executes', xss === false);
    await page.close();
  }

  // ---------------------------------------------------------------
  group('local playlist: the uploaded catalog cycles + loops');
  {
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', e => errs.push(e.message));
    await page.goto(base + '/music.html', { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    const has = await page.evaluate(() => ({
      prev: !!document.getElementById('prevbtn'), next: !!document.getElementById('nextbtn'),
      count: Array.isArray(LOCAL_TRACKS) ? LOCAL_TRACKS.length : 0,
      first: (LOCAL_TRACKS[0]||{}).title, last: (LOCAL_TRACKS[LOCAL_TRACKS.length-1]||{}).title,
      rows: document.querySelectorAll('#tracklist .trk, .trk[data-i]').length,
    }));
    check('playlist: skip buttons present in the music bar', has.prev && has.next);
    check('playlist: My Time catalog + Man Of My Word loaded in order', has.count > 1 && has.first === 'My Time' && has.last === 'Man Of My Word' && has.rows >= has.count, 'count='+has.count+' rows='+has.rows);
    const r = await page.evaluate(async () => {
      loadTrack(0, true);
      // wait until the track can really be seeked — setting currentTime before that only raced the load
      for (let i = 0; i < 50 && !(audio.readyState >= 2 && audio.currentTime > 0); i++) await new Promise(s => setTimeout(s, 100));
      audio.currentTime = 5;
      await new Promise(s => audio.addEventListener('seeked', s, { once: true }));
      bgPrev();   // >3s in → restart the current song, don't change track
      await new Promise(s => setTimeout(s, 150));
      return { mode: bgMode, t: audio.currentTime, idx: trackIdx };
    });
    check('playlist: prev mid-track restarts the current song', r.mode === 'local' && r.t < 1.5 && r.idx === 0, 't='+r.t+' idx='+r.idx);
    const nx = await page.evaluate(async () => {
      loadTrack(0, false);
      bgNext();   // advance to track 2
      await new Promise(s => setTimeout(s, 200));
      return { idx: trackIdx, title: document.querySelector('#musicbar .stitle').textContent, src: decodeURIComponent(audio.getAttribute('src')||'') };
    });
    check('playlist: next advances to the following track + updates the title', nx.idx === 1 && nx.title === 'Turn This Up' && /Turn This Up/.test(nx.src), JSON.stringify(nx));
    const wrap = await page.evaluate(() => {
      loadTrack(LOCAL_TRACKS.length, false);   // one past the end → wraps to the first
      const a = trackIdx;
      loadTrack(-1, false);                     // before the first → wraps to the last
      const b = trackIdx;
      loadTrack(0, false);
      return { a, b, last: LOCAL_TRACKS.length - 1 };
    });
    check('playlist: index wraps around both ends', wrap.a === 0 && wrap.b === wrap.last, JSON.stringify(wrap));
    const skip = await page.evaluate(async () => {
      _skipGuard = 0;
      loadTrack(2, false);                       // sit on a known-good track
      const before = trackIdx;
      audio.dispatchEvent(new Event('error'));   // a track that won't decode (e.g. a bad upload)
      await new Promise(s => setTimeout(s, 200));
      const after = trackIdx;
      loadTrack(0, false);  // reset for the next sub-test
      return { before, after };
    });
    check('playlist: an undecodable track is auto-skipped, not stuck', skip.after === skip.before + 1, JSON.stringify(skip));
    const duck = await page.evaluate(async () => {
      loadTrack(0, true);
      await new Promise(s => setTimeout(s, 250));
      const wasPlaying = !audio.paused;
      openModal('<div class="mbody"><h3>Clip</h3><div class="vembed"><iframe src="about:blank" title="x"></iframe></div></div>');
      await new Promise(s => setTimeout(s, 150));
      const duckedPaused = audio.paused;
      closeModal();
      await new Promise(s => setTimeout(s, 300));
      return { wasPlaying, duckedPaused, resumed: !audio.paused };
    });
    check('playlist: ducks for an embedded video, resumes on close', duck.wasPlaying && duck.duckedPaused && duck.resumed);
    check('playlist: skip controls raise no JS errors', errs.length === 0, errs.join(' | '));
    await page.close();
  }

  // ---------------------------------------------------------------
  group('analytics: uniform batch keys + decline really stops tracking');
  {
    const page = await ctx.newPage();
    const batches = [];
    await page.route('**/rest/v1/analytics_events**', r => {
      try { batches.push(JSON.parse(r.request().postData() || '[]')); } catch (_) { batches.push('unparseable'); }
      r.fulfill({ status: 201, body: '' });
    });
    await page.addInitScript(() => { try { localStorage.setItem('sb_consent', 'granted'); sessionStorage.setItem('sb_track_local', '1'); } catch (_) {} });
    await page.goto(base + '/index.html', { waitUntil: 'load' });
    await page.waitForTimeout(600);
    // a nav click queues a click + the exit of this page + the next pageview inside one 1.5s window
    await page.click('#nav .navlinks a[href="music.html"]');
    await page.waitForFunction(() => location.pathname.endsWith('music.html'), null, { timeout: 5000 });
    await page.waitForTimeout(2200);
    const rows = batches.flat();
    const keysets = [...new Set(rows.map(r => Object.keys(r).sort().join(',')))];
    check('analytics: events sent after consent', rows.length >= 3 && !batches.includes('unparseable'), 'rows=' + rows.length);
    check('analytics: batches mix event types (the case PostgREST rejects when keys differ)', batches.some(b => Array.isArray(b) && new Set(b.map(r => r.type)).size > 1));
    check('analytics: every row carries the same key set', keysets.length === 1 && /meta/.test(keysets[0]) && /target/.test(keysets[0]) && /referrer/.test(keysets[0]), keysets.join(' | '));
    const n0 = batches.length;
    await page.evaluate(() => window.sbConsent('denied'));
    await page.click('#nav .navlinks a[href="lab.html"]');
    await page.waitForFunction(() => location.pathname.endsWith('lab.html'), null, { timeout: 5000 });
    await page.waitForTimeout(2200);
    const after = await page.evaluate(() => ({ vid: localStorage.getItem('sb_vid'), consent: localStorage.getItem('sb_consent') }));
    check('analytics: decline mid-visit → nothing more is sent', batches.length === n0, `batches ${n0}→${batches.length}`);
    check('analytics: decline drops the visitor id', after.vid === null && after.consent === 'denied', JSON.stringify(after));
    await page.close();
  }

  // ---------------------------------------------------------------
  group('clean-URL router: a custom page keeps the visitor’s query string');
  {
    const page = await ctx.newPage();
    await page.goto(base + '/404.html?utm_source=ig&x=1#top', { waitUntil: 'load' });
    await page.waitForTimeout(500);
    await page.evaluate(() => renderRoute({ links: [], pages: [{ slug: '404', title: 'T', blocks: [] }] }));
    await page.waitForFunction(() => location.pathname.endsWith('page.html'), null, { timeout: 5000 });
    const u = await page.evaluate(() => location.search + location.hash);
    check('custom-page redirect appends the query as extra params', u === '?p=404&utm_source=ig&x=1#top', u);
    await page.close();
  }

  // ---------------------------------------------------------------
  group('privacy page: styled + state shown when reached through the in-app router');
  {
    const page = await ctx.newPage();
    await page.addInitScript(() => { try { localStorage.setItem('sb_consent', 'denied'); sessionStorage.setItem('sb_track_local', '1'); } catch (_) {} });
    await page.goto(base + '/index.html', { waitUntil: 'load' });
    await page.waitForTimeout(600);
    await page.evaluate(() => document.querySelector('.flinks a[href="privacy.html"]:not([data-track])').click());
    await page.waitForFunction(() => location.pathname.endsWith('privacy.html'), null, { timeout: 5000 });
    await page.waitForTimeout(800);
    const st = await page.evaluate(() => ({
      state: (document.getElementById('privacy-state') || {}).textContent || '',
      maxw: getComputedStyle(document.querySelector('.legal')).maxWidth,
    }));
    check('privacy: consent state rendered via the router', /analytics OFF/.test(st.state), st.state);
    check('privacy: page styles apply via the router', st.maxw === '760px', st.maxw);
    await page.click('.privacy-actions button.primary');
    await page.waitForTimeout(250);
    const st2 = await page.evaluate(() => document.getElementById('privacy-state').textContent);
    check('privacy: accepting updates the state line', /analytics ON/.test(st2), st2);
    await page.close();
  }

  // ---------------------------------------------------------------
  group('join popup: explicit opt-in required (same gate as the page forms)');
  {
    const page = await ctx.newPage();
    await page.route('**/rest/v1/rpc/subscribe', r => r.fulfill({ status: 204, body: '' }));
    await page.goto(base + '/index.html', { waitUntil: 'load' });
    await page.waitForTimeout(600);
    await page.evaluate(() => { localStorage.removeItem('sb_joined'); openJoinPopup(); });   // the flag is shared with the join-form test above
    await page.waitForSelector('#jpGo', { timeout: 3000 });
    await page.fill('#jpEmail', 'fan@example.com');
    await page.click('#jpGo');
    await page.waitForTimeout(250);
    const r1 = await page.evaluate(() => ({ note: document.getElementById('jpNote').textContent, joined: localStorage.getItem('sb_joined') }));
    check('popup: no consent → blocked, not marked joined', /tick the box/i.test(r1.note) && !r1.joined, r1.note);
    await page.check('#jpConsent');
    await page.click('#jpGo');
    await page.waitForTimeout(500);
    const r2 = await page.evaluate(() => ({ note: document.getElementById('jpNote').textContent, joined: localStorage.getItem('sb_joined') }));
    check('popup: consent ticked → joins', /you in/i.test(r2.note) && r2.joined === '1', r2.note);
    await page.close();
  }

  // ---------------------------------------------------------------
  group('3D layer (three.js): optional, never breaks the 2D site');
  {
    // ?no3d (and lite mode) must never even fetch the module layer
    const page = await ctx.newPage();
    const fetched = [];
    page.on('request', r => { if (/\/assets\/3d\//.test(r.url())) fetched.push(r.url()); });
    await page.goto(base + '/lab.html?no3d', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    check('3d: ?no3d never loads assets/3d/', fetched.length === 0, fetched.join(', '));
    await page.goto(base + '/lab.html?lite', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    check('3d: lite mode never loads assets/3d/', fetched.length === 0, fetched.join(', '));
    check('3d: 2D visualizer still drawn without the 3D layer', await page.evaluate(() => getComputedStyle(document.getElementById('vizCanvas')).display !== 'none'));
    await page.close();

    // ?full forces the full path. Where this CI browser can make a WebGL2 context the
    // scenes must mount + tear down cleanly; where it can't, the 2D site must be intact.
    const p2 = await ctx.newPage();
    const errs = [];
    p2.on('pageerror', e => errs.push(e.message));
    await p2.goto(base + '/index.html?full', { waitUntil: 'load' });
    const gl2 = await p2.evaluate(() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch (_) { return false; } });
    const until = (fn) => p2.waitForFunction(fn, null, { timeout: 10000 }).then(() => true, () => false);
    if (gl2) {
      check('3d: hero mark mounts (?full)', await until(() => !!document.querySelector('.hero.has-3d canvas.hero3d')));
      await p2.evaluate(() => sbNavigate('world.html', true));
      check('3d: router tears the hero down + mounts the SB World orbit', await until(() => !document.querySelector('canvas.hero3d') && document.querySelectorAll('.orbit3d .olabel').length === 5));
      await p2.evaluate(() => sbLite(true));
      await p2.waitForTimeout(500);
      check('3d: governor flip to lite unmounts every scene', await p2.evaluate(() => !document.querySelector('.orbit3d, canvas.hero3d, canvas.viz3d, .deck3d')));
    } else {
      await p2.waitForTimeout(1500);
      console.log('  (no WebGL2 in this browser — mount checks skipped)');
      check('3d: no WebGL → 2D hero canvas intact', await p2.evaluate(() => !!document.getElementById('heroCanvas') && !document.querySelector('.hero.has-3d')));
    }
    check('3d: no page errors', errs.length === 0, errs.join(' | '));
    await p2.close();

    // merch AR files referenced by shows.html exist + every card is wired for the 3D viewer
    const p3 = await ctx.newPage();
    await p3.goto(base + '/shows.html', { waitUntil: 'load' });
    const cards = await p3.evaluate(() => [...document.querySelectorAll('#pgrid .prod')].map(c => ({ kind: c.dataset.kind, glb: c.dataset.arGlb, usdz: c.dataset.usdz })));
    check('3d: every merch card has a kind + AR files', cards.length > 0 && cards.every(c => c.kind && c.glb && c.usdz), JSON.stringify(cards));
    const missing = [];
    for (const c of cards) for (const u of [c.glb, c.usdz]) { const r = await p3.request.get(base + '/' + u); if (r.status() !== 200) missing.push(u); }
    check('3d: AR model files are present', missing.length === 0, missing.join(', '));
    await p3.close();
  }

  // ---------------------------------------------------------------
  group('layout: marquee always fills the screen, nav collapses before it wraps');
  {
    const page = await ctx.newPage();
    for (const w of [821, 900, 1366, 2560]) {
      await page.setViewportSize({ width: w, height: 800 });
      await page.goto(base + '/index.html', { waitUntil: 'load' });
      await page.waitForTimeout(400);
      const r = await page.evaluate(() => {
        const t = document.querySelector('.marquee > *'), nav = document.querySelector('nav');
        return { half: t ? t.scrollWidth / 2 : 0, w: innerWidth, navH: nav.getBoundingClientRect().height, over: document.documentElement.scrollWidth - innerWidth };
      });
      check(`layout @${w}: marquee half covers the viewport, one-line nav, no sideways scroll`, r.half >= r.w && r.navH < 90 && r.over <= 0, JSON.stringify(r));
    }
    await page.close();
  }

  // ---------------------------------------------------------------
  group('player extras: saved tracks, song links, home tracklist');
  {
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', e => errs.push(e.message));
    await page.goto(base + '/music.html?song=nighttime', { waitUntil: 'load' });
    await page.waitForTimeout(600);
    check('song link: ?song= cues that track without autoplaying', await page.evaluate(() => curTrack().title === 'NightTime' && audio.paused), await page.evaluate(() => curTrack().title));
    await page.evaluate(() => { localStorage.removeItem('sb_fav'); document.querySelectorAll('#tracklist .tfav')[2].click(); });
    const fav = await page.evaluate(() => ({ stored: JSON.parse(localStorage.getItem('sb_fav') || '[]').length, pressed: document.querySelectorAll('#tracklist .tfav')[2].getAttribute('aria-pressed'), paused: audio.paused }));
    check('saving a track stores it and does not start playback', fav.stored === 1 && fav.pressed === 'true' && fav.paused, JSON.stringify(fav));
    await page.reload({ waitUntil: 'load' }); await page.waitForTimeout(500);
    check('saved tracks survive a reload', await page.evaluate(() => document.querySelectorAll('#tracklist .tfav')[2].getAttribute('aria-pressed') === 'true'));
    await page.evaluate(() => localStorage.removeItem('sb_fav'));
    await page.goto(base + '/index.html', { waitUntil: 'load' }); await page.waitForTimeout(500);
    const home = await page.evaluate(() => { const l = document.querySelectorAll('#hometracks .trk'); l[1].querySelector('.tmain').click(); return { n: l.length, t: curTrack().title, want: LOCAL_TRACKS[1].title }; });
    check('home: the short tracklist plays the track you tap', home.n === 6 && home.t === home.want, JSON.stringify(home));
    check('home: links to the lab, the game and sb world', await page.evaluate(() => ['lab.html', 'quest.html', 'world.html'].every(h => document.querySelector('#play a[href="' + h + '"]'))));
    check('player extras: no page errors', errs.length === 0, errs.join(' | '));
    await page.close();
  }

  // ---------------------------------------------------------------
  group('router: back returns to where you were');
  {
    const page = await ctx.newPage();
    await page.goto(base + '/index.html', { waitUntil: 'load' }); await page.waitForTimeout(500);
    await page.evaluate(() => window.scrollTo({ top: 1200, behavior: 'instant' })); await page.waitForTimeout(400);
    await page.evaluate(() => sbNavigate('shows.html', true)); await page.waitForTimeout(1200);
    check('a new page opens at the top', await page.evaluate(() => /shows/.test(location.pathname) && scrollY < 50));
    await page.goBack(); await page.waitForTimeout(1200);
    const y = await page.evaluate(() => scrollY);
    check('back restores the scroll position', Math.abs(y - 1200) < 120, 'y=' + y);
    await page.close();
  }

  // ---------------------------------------------------------------
  group('the game in a real browser: menus, d-pad, both phone orientations');
  {
    const page = await ctx.newPage();
    await page.goto(base + '/quest.html', { waitUntil: 'load' });
    await page.waitForFunction(() => window.SBQuest && SBQuest._mounted);
    check('quest: a keyboard device sees keyboard help only', await page.evaluate(() => getComputedStyle(document.querySelector('.q-tip-key')).display !== 'none' && getComputedStyle(document.querySelector('.q-tip-touch')).display === 'none'));
    await page.evaluate(() => document.querySelector('#qStart').click()); await page.waitForTimeout(500);
    const played = await page.evaluate(() => SBPlayer.isPlaying());
    await page.evaluate(() => { const d = SBQuest._debug(); d.player.inv = 0; d.setHp(1); d.hurt(1); });
    await page.keyboard.press('Space'); await page.waitForTimeout(120);
    const sp = await page.evaluate(() => ({ st: SBQuest._debug().state, on: SBPlayer.isPlaying() }));
    check('quest: mashing Space as you go down neither skips the screen nor toggles the music', sp.st === 'over' && sp.on === played, JSON.stringify(sp));
    await page.close();

    for (const [name, viewport] of [['portrait', { width: 390, height: 844 }], ['landscape', { width: 844, height: 390 }]]) {
      const pc = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
      await pc.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
      const m = await pc.newPage();
      await m.addInitScript(() => localStorage.setItem('sb_consent', 'denied'));
      await m.goto(base + '/quest.html', { waitUntil: 'load' });
      await m.waitForFunction(() => window.SBQuest && SBQuest._mounted);
      await m.waitForFunction(() => { const l = document.getElementById('loader'); return !l || getComputedStyle(l).visibility === 'hidden' || getComputedStyle(l).display === 'none' || getComputedStyle(l).pointerEvents === 'none'; });   // intro curtain up
      await m.evaluate(() => document.querySelector('#qStart').click()); await m.waitForTimeout(400);
      const r = await m.evaluate(() => {
        const pad = document.querySelector('.q-dpad'), b = pad.getBoundingClientRect(), K = SBQuest._debug().K, out = [];
        const go = (t, x) => { pad.dispatchEvent(new PointerEvent(t, { pointerId: 7, bubbles: true, clientX: b.left + b.width * x, clientY: b.top + b.height / 2 })); out.push((K.l ? 'l' : '') + (K.r ? 'r' : '')); };
        go('pointerdown', .85); go('pointermove', .15); go('pointerup', .15);
        const c = document.querySelector('#qCabinet').getBoundingClientRect(), top = document.elementFromPoint(b.left + b.width * .85, b.top + b.height / 2);
        return { seq: out.join(','), cab: Math.round(c.height), vh: innerHeight, reach: !!(top && top.closest('.q-dpad')) };
      });
      check(`quest ${name}: a thumb slides ► to ◄ without lifting, and the pad is reachable`, r.seq === 'r,l,' && r.reach, JSON.stringify(r));
      check(`quest ${name}: the playfield is a usable size`, r.cab >= (name === 'landscape' ? r.vh * .95 : r.vh * .35), JSON.stringify(r));
      await pc.close();
    }
  }

  // ---------------------------------------------------------------
  group('admin: publishing never loses work');
  {
    const ac = await browser.newContext({ viewport: { width: 1300, height: 800 } });
    let live = {}, saves = 0;
    const H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    await ac.route('**/rest/v1/**', r => r.fulfill({ status: 200, headers: H, contentType: 'application/json', body: JSON.stringify([{ data: live }]) }));
    await ac.route('**/functions/v1/**', async r => {
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: H });
      const j = JSON.parse(r.request().postData() || '{}');
      if (j.action === 'save') { await new Promise(x => setTimeout(x, 500)); live = j.payload; saves++; }
      return r.fulfill({ status: 200, headers: H, contentType: 'application/json', body: JSON.stringify({ ok: true, token: 't' }) });
    });
    const page = await ac.newPage(); const asked = [];
    page.on('dialog', d => { asked.push(d.message()); d.dismiss().catch(() => {}); });
    await page.goto(base + '/admin.html', { waitUntil: 'load' });
    await page.fill('#pw', 'pw'); await page.click('#loginBtn');
    await page.waitForSelector('#app', { state: 'visible' });
    await page.evaluate(() => { model.hero.t1 = 'a'; onChange(); });
    await page.click('#publishBtn'); await page.waitForTimeout(250);
    await page.evaluate(() => { model.hero.t1 = 'b'; onChange(); }); await page.waitForTimeout(700);
    check('admin: edits typed while publishing stay marked unsaved', saves === 1 && await page.evaluate(() => isDirty() && !!localStorage.getItem(DRAFT_KEY)));
    await page.click('#publishBtn'); await page.waitForTimeout(800);
    check('admin: publishing again raises no false conflict', saves === 2 && asked.length === 0, JSON.stringify(asked));
    live = { ...live, elsewhere: 1 };
    await page.evaluate(() => { model.hero.t1 = 'c'; onChange(); });
    await page.click('#publishBtn'); await page.waitForTimeout(800);
    check('admin: warns before overwriting a publish from elsewhere', saves === 2 && asked.length === 1, 'saves=' + saves + ' asked=' + asked.length);
    await ac.close();
  }
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter(r => !r.ok);
console.log(`\n==== ${results.length - failed.length}/${results.length} checks passed ====`);
if (failed.length) { console.log('FAILED:', failed.map(f=>f.name).join('; ')); process.exit(1); }
process.exit(0);
