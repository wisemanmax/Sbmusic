/* ============================================================
   VENOM RUN in a real browser: menu, input, the song clock, saves, links, clean-up.
   (Fairness and rules are proved without a browser in tests/run.sim.mjs.)
   Run with:  npm run test:game:e2e
   ============================================================ */
import { base, browser, ctx, check, group, run } from './harness.mjs';

await run(async () => {
  group('venom run: a whole song, by keyboard, thumb and link');
  {
    const ready = (p) => p.waitForFunction(() => window.SBQuest && SBQuest._d && SBQuest._d.view);
    const playing = (p) => p.waitForFunction(() => SBQuest._d.state === 'play');
    const peek = (p) => p.evaluate(() => { const d = SBQuest._d; return { st: d.state, lane: d.R.lane, up: d.R.jt >= 0, t: d.R.t, at: SBPlayer.audio().currentTime, on: SBPlayer.isPlaying(), song: SBPlayer.tracks()[SBPlayer.index()].slug, live: document.documentElement.classList.contains('run-live') }; });
    /* jump ahead: let the bot play the rules up to second T, then put the song there too */
    const skipTo = (p, T) => p.evaluate(async (T) => { const C = await import(new URL('assets/game/core.js', document.baseURI)), d = SBQuest._d; let t = d.R.t; while (t < T && !d.R.over) { t += 1 / 60; d.bot(); C.step(d.R, t); d.R.ev.length = 0; } SBPlayer.audio().currentTime = T; clearInterval(window.__b); window.__b = setInterval(() => { const x = SBQuest._d; if (x && x.state === 'play') x.bot(); }, 12); }, T);

    const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
    await page.goto(base + '/quest.html?song=flip', { waitUntil: 'load' }); await ready(page);
    const m = await page.evaluate(() => ({ n: document.querySelectorAll('.vr-cass').length, tracks: SBPlayer.tracks().length, sel: document.querySelector('.vr-cass[aria-pressed=true] .n').textContent, key: getComputedStyle(document.querySelector('.vr-key')).display !== 'none' && getComputedStyle(document.querySelector('.vr-touch')).display === 'none', kind: SBQuest._d.view.kind }));
    check('run: every song on the tape is a level, and ?song= opens on it', m.n === m.tracks && m.n > 0 && m.sel === 'Flip', JSON.stringify(m));
    check('run: a keyboard device is told about keys', m.key);
    check('run: no GPU → the light 2D view takes over', m.kind === '2d', m.kind);
    await page.keyboard.press('ArrowRight'); await page.waitForTimeout(300);
    check('run: arrow keys change the song', await page.evaluate(() => document.querySelector('.vr-cass[aria-pressed=true] .n').textContent !== 'Flip'));
    await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(400);
    await page.click('.vr-go'); await playing(page); await page.waitForTimeout(500);
    let s = await peek(page);
    check('run: play starts that song from the top, full screen, on its own clock', s.song === 'flip' && s.on && s.live && s.at < 6 && Math.abs(s.t - s.at) < 0.35, JSON.stringify(s));
    await page.keyboard.press('ArrowLeft'); const l1 = (await peek(page)).lane; await page.keyboard.press('ArrowRight'); await page.keyboard.press('d'); const l2 = (await peek(page)).lane;
    await page.keyboard.press('Space'); s = await peek(page);
    check('run: keys steer one lane a press, space leaps and leaves the music alone', l1 === -1 && l2 === 1 && s.up && s.on, JSON.stringify([l1, l2, s]));
    await page.keyboard.press('Escape'); await page.waitForTimeout(250); const p1 = await peek(page); await page.waitForTimeout(400); const p2 = await peek(page);
    check('run: escape pauses the song and the road together', p1.st === 'pause' && !p1.on && p1.t === p2.t && p1.at === p2.at, JSON.stringify([p1, p2]));
    await page.keyboard.press('Escape'); await page.waitForTimeout(300); s = await peek(page);
    check('run: and escape again carries on', s.st === 'play' && s.on, JSON.stringify(s));
    await page.evaluate(() => SBPlayer.audio().pause()); await page.waitForTimeout(1900);
    check('run: headphones out / lock-screen pause → the run waits for you', (await peek(page)).st === 'pause');
    await page.click('.vr-resume'); await page.waitForTimeout(200);
    await skipTo(page, 86); await page.waitForFunction(() => SBQuest._d.state === 'end', null, { timeout: 20000 });
    const e = await page.evaluate(() => ({ rank: document.querySelector('.vr-rank span').textContent, crown: document.querySelector('.vr-end').classList.contains('crowned'), rec: JSON.parse(localStorage.getItem('sb_run')).best.flip.slime, song: SBPlayer.tracks()[SBPlayer.index()].slug }));
    check('run: finishing ranks the run, takes the crown and saves it', /^S/.test(e.rank) && e.crown && e.rec.crown && e.rec.score > 1e5 && e.song === 'flip', JSON.stringify(e));
    const url = await page.evaluate(async () => { let got = ''; Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { got = t; } }, configurable: true }); document.querySelector('.vr-share').click(); await new Promise(r => setTimeout(r, 100)); return got.slice(got.lastIndexOf('http')); });
    await page.waitForTimeout(800); await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    check('run: back to the menu gives the page back, with the rank on the tape', await page.evaluate(() => SBQuest._d.state === 'menu' && !document.documentElement.classList.contains('run-live') && /S/.test(document.querySelector('.vr-cass[aria-pressed=true] .r').textContent)));
    await page.evaluate(() => { const d = SBQuest._d; d.start(); }); await playing(page);
    await page.evaluate(() => document.querySelector('#nav a[href="music.html"]').click()); await page.waitForFunction(() => document.querySelector('.playerwin')); await page.waitForTimeout(300);
    check('run: leaving mid-run cleans up and the player works as before', await page.evaluate(() => !document.documentElement.classList.contains('run-live') && window.SB_GAME === undefined && SBQuest._d === null));
    check('run: no script errors along the way', !errs.length, errs.join(' | '));
    await page.close();

    const p2nd = await ctx.newPage(); await p2nd.goto(url, { waitUntil: 'load' }); await ready(p2nd);
    check('run: a challenge link names the song and the score to beat', await p2nd.evaluate(() => { const d = document.querySelector('.vr-dare'); return !d.hidden && /Flip/.test(d.textContent) && /\d,\d{3}/.test(d.textContent); }), url);
    await p2nd.goto(base + '/quest.html?song=%3Cimg%20src%3Dx%3E&beat=%3Cb%3E&mode=__proto__', { waitUntil: 'load' }); await ready(p2nd);
    check('run: a junk link is just the menu', await p2nd.evaluate(() => document.querySelector('.vr-dare').hidden && !document.querySelector('.vr-stage img') && ['chill', 'slime', 'venom'].includes(SBQuest._d.mode)));
    await p2nd.close();

    const d3 = await ctx.newPage(); const e3 = []; d3.on('pageerror', e => e3.push(e.message)); d3.on('console', m => { if (m.type() === 'error' && /shader|WebGL|THREE/i.test(m.text())) e3.push(m.text().slice(0, 200)); });
    await d3.setViewportSize({ width: 480, height: 360 }); await d3.goto(base + '/quest.html?full&song=blitz', { waitUntil: 'load' }); await ready(d3); await d3.waitForTimeout(600);
    const g3 = await d3.evaluate(() => { const d = SBQuest._d, c = document.querySelector('.vr-canvas'), k = document.createElement('canvas'); k.width = 48; k.height = 36; const x = k.getContext('2d'); d.view.snap(d.R, d.R.t, { levels: SBPlayer.levels(), bass: .4 }); x.drawImage(c, 0, 0, 48, 36); const px = x.getImageData(0, 0, 48, 36).data; let lit = 0; for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 90) lit++; return { kind: d.view.kind, lit }; });
    check('run: with a GPU the 3D road draws, with every shader compiling', g3.kind === '3d' && g3.lit > 40 && !e3.length, JSON.stringify([g3, e3]));
    await d3.close();

    for (const [name, viewport] of [['portrait', { width: 390, height: 844 }], ['landscape', { width: 844, height: 390 }]]) {
      const pc = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
      await pc.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
      const m = await pc.newPage(); await m.addInitScript(() => localStorage.setItem('sb_consent', 'denied'));
      await m.goto(base + '/quest.html?song=my-time', { waitUntil: 'load' }); await ready(m);
      await m.waitForFunction(() => { const l = document.getElementById('loader'); return !l || getComputedStyle(l).visibility === 'hidden'; });
      const fit = await m.evaluate(() => { const go = document.querySelector('.vr-go').getBoundingClientRect(), top = document.elementFromPoint(go.left + go.width / 2, go.top + go.height / 2); return { y: go.bottom <= innerHeight, hit: !!(top && top.closest('.vr-go')), wide: document.documentElement.scrollWidth <= innerWidth }; });
      check(`run ${name}: the play button is on screen and nothing covers it`, fit.y && fit.hit && fit.wide, JSON.stringify(fit));
      await m.tap('.vr-go'); await playing(m); await m.waitForTimeout(250);
      const r = await m.evaluate(async () => {
        const st = document.querySelector('.vr-stage'), d = SBQuest._d, y = innerHeight * .7, out = [], w = (ms) => new Promise(r => setTimeout(r, ms));
        const ev = (t, x, yy = y) => st.dispatchEvent(new PointerEvent(t, { pointerId: 5, pointerType: 'touch', bubbles: true, clientX: x, clientY: yy })), L = () => out.push(d.R.lane);
        ev('pointerdown', 200); ev('pointermove', 240); L(); ev('pointermove', 260); L(); ev('pointermove', 225); L(); ev('pointermove', 195); ev('pointermove', 130); L(); ev('pointerup', 130); const noLeap = d.R.jt < 0;
        ev('pointerdown', 200); ev('pointerup', 202); const tap = d.R.jt >= 0; await w(750); ev('pointerdown', 200); ev('pointermove', 202, y - 60); const flick = d.R.jt >= 0; ev('pointerup', 202, y - 60);
        const c = document.querySelector('.vr-canvas').getBoundingClientRect(); return { lanes: out.join(), noLeap, tap, flick, full: c.width === innerWidth && Math.abs(c.height - innerHeight) < 2, nav: getComputedStyle(document.getElementById('nav')).visibility };
      });
      check(`run ${name}: one thumb slides lane to lane and straight back, a tap or a flick up leaps`, r.lanes === '1,1,0,-1' && r.noLeap && r.tap && r.flick, JSON.stringify(r));
      check(`run ${name}: the road fills the screen`, r.full && r.nav === 'hidden', JSON.stringify(r));
      await pc.close();
    }
  }
});
