/* ============================================================
   VENOM RUN — the page: menus, input, the song clock, sounds, saves, sharing.
   The rules live in core.js, the drawing in view3d.js / view2d.js. The music is the site's own
   player (window.SBPlayer): the game never loads audio itself, it asks for a song and then
   follows that song's clock.
   ============================================================ */
import { buildLevel, newRun, dropIn, settle, step, bot, result, mult, raging, toLane, leap, MODES, RAGE_BEATS, RANKS } from './core.js';
import { SKINS } from './skins.js';

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches, COARSE = matchMedia('(pointer:coarse)').matches;
const HERE = new URL('.', import.meta.url), nf = (n) => Math.round(n).toLocaleString('en-US');
const P = () => window.SBPlayer, S = () => window.SBSite || {};
const say = (m) => { try { S().toast(m); } catch (_) {} }, log = (n, m) => { try { S().track(n, m); } catch (_) {} };

/* ---------- what this browser remembers ---------- */
const KEY = 'sb_run';
const save = (() => { let d = {}; try { d = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) {} return Object.assign({ best: {}, skin: 'slime', mode: 'slime', sfx: true, sync: 0 }, typeof d === 'object' && !Array.isArray(d) ? d : {}); })();
const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);      // names come from links and storage: “__proto__” is not a mode
if (!has(MODES, save.mode)) save.mode = 'slime'; if (!has(SKINS, save.skin)) save.skin = 'slime'; if (!save.best || typeof save.best !== 'object' || Array.isArray(save.best)) save.best = {}; save.sync = Math.max(-300, Math.min(300, +save.sync || 0));
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (_) {} };
const RO = ['X', 'S', 'A', 'B', 'C', 'D', '–'];
const recOf = (slug, mode) => (save.best[slug] || {})[mode];
function progress(songs) {
  const all = songs.map((s) => Object.values(save.best[s.slug] || {}));
  return { total: songs.length, done: all.filter((r) => r.some((x) => x.rank !== '–')).length, crowns: all.filter((r) => r.some((x) => x.crown)).length, s: all.filter((r) => r.some((x) => 'XS'.includes(x.rank))).length };
}
const unlocked = (id, p) => { const [a, b] = SKINS[id].need(p); return a >= b; };

let maps = null, live = null;
async function mount(stage) {
  if (live && live.stage === stage) return; if (live) live.stop();
  const me = live = { stage, stop() {} };
  if (!maps) { try { const r = await fetch(new URL('beats.json', HERE)); if (!r.ok) throw 0; maps = await r.json(); } catch (_) { stage.dataset.state = 'menu'; say('the game couldn’t load — check your connection and refresh'); if (live === me) live = null; return; } }
  if (live !== me || !stage.isConnected) return;
  boot(stage, me);
}

function boot(stage, me) {
  const ac = new AbortController(), on = (t, ev, f, o) => t.addEventListener(ev, f, Object.assign({ signal: ac.signal }, o || {}));
  const $ = (q) => stage.querySelector(q), page = stage.closest('main') || document;
  const tracks = P().tracks(), songs = tracks.map((t, i) => ({ ...t, i })).filter((t) => maps[t.slug]);
  let state = 'menu', view = null, L = null, R = null, demo = true, sel = 0, mode = save.mode, dare = null, raf = 0, last = 0, seen = true, dead = false, endT = 0, drawT = 0, ghost = 0, loadAt = 0, lastErr = 0;
  try { localStorage.removeItem('sb_quest_best'); } catch (_) {}                       // the old game's score means nothing here

  /* ---------- difficulty at a glance: how much the slime level asks of you, against the rest of the tape ---------- */
  for (const s of songs) { const l = buildLevel(maps[s.slug], 'slime', s.slug), f = l.objects.filter((e) => e.k === 'orb' || e.k === 'gem'); let mv = 0; for (let i = 1; i < f.length; i++) if (f[i].x !== f[i - 1].x) mv++; s.heat = f.length / l.end + 2 * mv / l.end; s.bpm = Math.round(maps[s.slug].bpm); }
  { const h = songs.map((s) => s.heat), a = Math.min(...h), b = Math.max(...h); for (const s of songs) s.lvl = 1 + Math.round((s.heat - a) / (b - a || 1) * 4); }

  /* ---------- the view ---------- */
  let canvas = $('.vr-canvas');
  const thrifty = () => { try { return !!(navigator.connection && navigator.connection.saveData) || navigator.deviceMemory <= 2; } catch (_) { return false; } };   // data saver / tiny phones: skip the 3D download
  const want2d = () => window.SB_LITE || thrifty() || /[?&]no3d\b/.test(location.search) || typeof WebGL2RenderingContext === 'undefined' || (() => { try { return sessionStorage.getItem('sb_run_2d') === '1'; } catch (_) { return false; } })();
  async function makeView(flat) {
    const old = view; let v = null;
    if (!flat) { try { v = (await import('./view3d.js')).createView(canvas, { mobile: COARSE || innerWidth < 700, reduced: REDUCED }); } catch (_) { v = null; } }
    if (!v) { const c = document.createElement('canvas'); c.className = canvas.className; c.setAttribute('aria-hidden', 'true'); canvas.replaceWith(c); canvas = c; v = (await import('./view2d.js')).createView(canvas, { reduced: REDUCED }); }
    if (dead) { v.dispose(); return; }
    view = v; if (old) old.dispose(); fit(); dress(); stage.dataset.view = v.kind; still = true;
  }
  const fit = () => { if (view) { view.size(stage.clientWidth, stage.clientHeight); still = true; } };
  const ro = new ResizeObserver(fit); ro.observe(stage);
  const io = new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; if (seen) wake(); }); io.observe(stage);
  const dress = () => { if (view && L) view.skin(save.skin, Object.values(save.best[L.slug] || {}).some((r) => r.crown)); };

  /* ---------- the menu ---------- */
  const tape = $('.vr-tape'), modes = [...stage.querySelectorAll('.vr-modes button')];
  const day = songs.length ? Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5) % songs.length : 0;
  function drawTape() {
    tape.replaceChildren(...songs.map((s, k) => {
      const b = document.createElement('button'), r = recOf(s.slug, mode), crown = Object.values(save.best[s.slug] || {}).some((x) => x.crown); b.type = 'button'; b.className = 'vr-cass'; b.dataset.k = k; b.setAttribute('aria-pressed', String(k === sel));
      const el = (c, t) => { const x = document.createElement('span'); x.className = c; if (t != null) x.textContent = t; b.append(x); return x; };
      if (k === day) el('t', 'song of the day'); if (crown) { const c = el('c', '♛'); c.title = 'crown taken'; }
      el('n', s.title); const d = el('d'); d.append(`${s.bpm} bpm${s.dur ? ' · ' + s.dur : ''}`, document.createElement('br')); for (const n of [s.lvl, 5 - s.lvl]) { const i = document.createElement('i'); i.textContent = '●'.repeat(n); d.append(i); }
      el(r && r.rank !== '–' ? 'r' : 'r no', r ? (r.rank !== '–' ? r.rank.replace('X', 'S+') : Math.round(r.at * 100) + '%') : 'new');
      b.setAttribute('aria-label', `${s.title}, ${s.bpm} beats per minute, difficulty ${s.lvl} of 5${r && r.rank !== '–' ? ', best rank ' + r.rank.replace('X', 'S+') + ', ' + nf(r.score) + ' points' : ', not finished yet'}${crown ? ', crown taken' : ''}`); return b;
    }));
  }
  const centre = (smooth) => { hand = false; const c = tape.children[sel]; if (c) tape.scrollTo({ left: c.offsetLeft - (tape.clientWidth - c.offsetWidth) / 2, behavior: smooth && !REDUCED ? 'smooth' : 'instant' }); };
  function pick(k, scroll = true) {
    k = Math.max(0, Math.min(songs.length - 1, k)); const same = k === sel && L; sel = k; [...tape.children].forEach((c, i) => c.setAttribute('aria-pressed', String(i === k))); if (scroll) centre(true); if (!same) newDemo();
  }
  function setMode(m) { mode = save.mode = m; keep(); modes.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === m))); drawTape(); centre(false); newDemo(); }
  /* a swipe picks whichever song it settles on; a scroll we started ourselves must not (on a slow phone it would settle early) */
  let st = 0, hand = false; for (const ev of ['pointerdown', 'touchstart', 'wheel']) on(tape, ev, () => { hand = true; }, { passive: true });
  on(tape, 'scroll', () => { clearTimeout(st); if (!hand) return; st = setTimeout(() => { if (state !== 'menu') return; const mid = tape.scrollLeft + tape.clientWidth / 2; let k = 0, bd = 1e9; [...tape.children].forEach((c, i) => { const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid); if (d < bd) { bd = d; k = i; } }); if (k !== sel) pick(k, false); }, 110); }, { passive: true });
  on(tape, 'click', (e) => { const c = e.target.closest('.vr-cass'); if (!c) return; const k = +c.dataset.k; if (k === sel) start(); else pick(k); });
  stage.querySelectorAll('.vr-arrow').forEach((b) => on(b, 'click', () => pick((sel + +b.dataset.d + songs.length) % songs.length)));
  modes.forEach((b) => on(b, 'click', () => setMode(b.dataset.m)));

  /* ---------- the demo behind the menu: the game playing itself, to whatever is on ---------- */
  function newDemo(t) { const s = songs[sel]; L = buildLevel(maps[s.slug], mode, s.slug); demo = true; R = dropIn(L, t == null ? L.off + L.bar * 8 : t); drawT = R.t; dress(); still = true; }
  const onAir = () => { const s = songs[sel]; try { return P().mode() === 'local' && P().isPlaying() && tracks[P().index()].slug === s.slug; } catch (_) { return false; } };

  /* ---------- the clock: the song's own position, smoothed (some browsers only update it a few times a second) and
     pulled back by however long the sound takes to reach the speaker ---------- */
  let est = 0, rawAt = -1, rawWall = 0;
  function clock(dt, now) {
    const a = P().audio(); if (a.ended) { est += dt; }
    else if (!a.paused) { if (a.currentTime !== rawAt) { rawAt = a.currentTime; rawWall = now; } const raw = rawAt + Math.min(0.3, (now - rawWall) / 1000), err = raw - (est + dt); est = Math.abs(err) > 0.14 ? raw : est + dt + err * Math.min(1, dt * 5); }
    const c = P().ctx(); return est - Math.min(0.4, (c && (c.outputLatency || c.baseLatency)) || 0) + save.sync / 1000;
  }

  /* ---------- start / pause / end ---------- */
  const html = document.documentElement, panel = { pause: $('.vr-paused'), end: $('.vr-end') };
  function go(s) {
    state = s; stage.dataset.state = s; const full = s !== 'menu'; html.classList.toggle('run-live', full); html.classList.toggle('run-play', s === 'play' || s === 'load'); window.SB_GAME = full ? 'play' : 'menu';
    panel.pause.hidden = s !== 'pause'; panel.end.hidden = s !== 'end'; if (s !== 'play') coach(''); wake();
  }
  function start(again) {
    const s = songs[sel]; if (!s || !P()) return; demo = false; L = again && L && L.slug === s.slug && L.mode === mode ? L : buildLevel(maps[s.slug], mode, s.slug); R = newRun(L); est = 0; rawAt = -1; drawT = 0; endT = 0; ghost = 0; hudReset(); dress(); go('load'); loadAt = performance.now();
    P().hold(true); P().muffle(false); P().play(s.i); save.plays = (save.plays || 0) + 1; keep(); log('game_start', { track: s.title, mode });
    try { document.activeElement.blur(); } catch (_) {}
  }
  function pause() { if (state !== 'play') return; P().pause(); pausedAt = performance.now(); go('pause'); $('.vr-resume').focus({ preventScroll: true }); }
  function resume() { if (state !== 'pause') return; const a = P().audio(); try { a.currentTime = Math.max(0, a.currentTime - 1.8); } catch (_) {} est = a.currentTime; rawAt = -1; go('play'); resumeAt = performance.now(); P().start(); }   // a short run-up, so you're never dropped back in mid-move
  let resumeAt = -9999, pausedAt = 0;
  function quit() { P().hold(false); P().muffle(false); go('menu'); drawTape(); newDemo(); requestAnimationFrame(() => centre(false)); den(); const c = tape.children[sel]; if (c) c.focus({ preventScroll: true }); }
  function finish() {
    const s = songs[sel], r = result(R), was = progress(songs), old = recOf(L.slug, L.mode), had = Object.keys(SKINS).filter((k) => unlocked(k, was));
    const rec = Object.assign({ score: 0, rank: '–', at: 0, crown: false }, old), best = r.score > rec.score; if (best) rec.score = r.score; if (RO.indexOf(r.rank) < RO.indexOf(rec.rank)) rec.rank = r.rank; rec.at = Math.max(rec.at, r.at); rec.crown = rec.crown || r.crown;
    (save.best[L.slug] = save.best[L.slug] || {})[L.mode] = rec; keep();
    const now = progress(songs), fresh = Object.keys(SKINS).filter((k) => unlocked(k, now) && !had.includes(k)), E = panel.end, q = (x) => E.querySelector(x);
    E.classList.toggle('crowned', r.crown); E.classList.toggle('down', r.rank === '–'); q('.vr-rank span').textContent = r.rank === '–' ? Math.round(r.at * 100) + '%' : r.rank === 'X' ? 'S+' : r.rank;
    q('.vr-rname').textContent = r.rank === '–' ? 'snake down' : r.name; q('.vr-song').textContent = `${s.title} · ${MODES[L.mode].label}`; q('.vr-total b').textContent = nf(r.score);
    const beat = dare && dare.slug === L.slug && dare.mode === L.mode;
    q('.vr-total span').textContent = beat ? (r.score > dare.score ? `you beat the ${nf(dare.score)} challenge` : `${nf(dare.score - r.score)} short of the challenge`) : best ? (old ? `new best, up from ${nf(old.score)}` : 'first score on the board') : `your best is ${nf(rec.score)}`;
    q('.vr-stats').replaceChildren(...[['eaten', Math.round(r.food / Math.max(1, r.rank === '–' ? r.seen : r.total) * 100) + '%'], ['best streak', r.best], ['hits', r.hits], ['on beat', Math.round(r.groove * 100) + '%']].map(([k, v]) => { const d = document.createElement('div'), a = document.createElement('dt'), b = document.createElement('dd'); a.textContent = k; b.textContent = v; d.append(a, b); return d; }));
    q('.vr-news').textContent = fresh.length ? `new skin: ${fresh.map((k) => SKINS[k].name).join(', ')}. it’s under “your snake”` : r.crown && !(old && old.crown) ? 'the crown is yours. your snake wears it on this song' : '';
    card = null; const slug = L.slug; cardP = file(makeCard(s, r), slug).then((f) => (card = f));   // made now, so the share sheet can open inside the tap (iPhones insist)
    dress(); go('end'); log('game_end', { track: s.title, mode: L.mode, rank: r.rank, score: r.score, crown: r.crown, at: Math.round(r.at * 100) }); P().hold(false);
    setTimeout(() => { if (state === 'end' && !dead) { P().muffle(false); E.querySelector('.vr-again').focus({ preventScroll: true }); } }, 700);
  }

  /* ---------- HUD ---------- */
  const H = { line: $('.vr-line i'), pts: $('.vr-pts'), m: $('.vr-mult em'), mb: $('.vr-mult i'), beat: $('.vr-beat'), king: $('.vr-king'), kb: $('.vr-king i'), len: $('.vr-len'), ln: $('.vr-len b'), lb: $('.vr-len i'), rb: $('.vr-rage i'), rt: $('.vr-rage span'), pop: $('.vr-pop'), coach: $('.vr-coach') };
  const was = {}, put = (k, v, f) => { if (was[k] !== v) { was[k] = v; f(v); } }, sx = (el) => (v) => { el.style.transform = `scaleX(${v})`; };
  let shown = 0;
  function hudReset() { shown = 0; $('.vr-line b').style.width = L.king ? (100 - L.king.from / L.end * 100).toFixed(1) + '%' : '0'; }
  function hud() {
    shown += (R.score - shown) * 0.25; if (R.score - shown < 2) shown = R.score; const rg = raging(R);
    put('pts', nf(shown), (v) => { H.pts.textContent = v; }); put('line', Math.min(1, R.t / L.end).toFixed(3), sx(H.line)); const m = mult(R) * (rg ? 2 : 1); put('m', m, (v) => { H.m.textContent = '×' + v; }); put('mb', (mult(R) >= 8 ? 1 : R.streak % 12 / 12).toFixed(2), sx(H.mb));
    put('ln', R.len, (v) => { H.ln.textContent = v; H.len.classList.toggle('low', v <= L.M.bite && !L.M.safe); }); put('lb', Math.min(1, R.len / 20).toFixed(2), sx(H.lb));
    put('rb', (rg ? (R.rageEnd - R.t) / (RAGE_BEATS * L.beat) : R.meter).toFixed(2), sx(H.rb)); put('rt', rg ? 'raging' : R.meter >= 1 ? 'rage on the next bar' : 'rage', (v) => { H.rt.textContent = v; }); put('rg', rg, (v) => stage.classList.toggle('raging', v));
    put('king', !!(R.king && R.king.on), (v) => H.king.classList.toggle('on', v)); if (R.king) put('kb', (R.king.hp / R.king.max).toFixed(2), sx(H.kb));
  }
  function pop(t, c = '') { H.pop.className = 'vr-pop'; H.pop.textContent = t; void H.pop.offsetWidth; H.pop.className = 'vr-pop go ' + c; }
  function coach(t) { put('coach', t, (v) => { if (v) H.coach.textContent = v; H.coach.classList.toggle('on', !!v); }); }
  function teach() {                                                                     // first runs only: say the move right before it's needed
    if (save.leapt && save.steered) return; let m = '';
    if (!save.steered) { if (R.moves > 3 && R.food > 4) { save.steered = 1; keep(); } else if (R.t < 9) m = COARSE ? 'slide anywhere to steer' : '← → to steer'; }
    if (!save.leapt) { for (let i = R.i0; i < L.objects.length && L.objects[i].t < R.t + 1.6; i++) if (L.objects[i].k === 'wall' && L.objects[i].t > R.t) { m = COARSE ? 'tap to leap' : 'space to leap'; break; } if (R.leaps && R.hits < 9) { save.leapt = 1; keep(); } }
    coach(m);
  }

  /* ---------- sounds: small and unpitched, so they sit on any song in any key ---------- */
  let noise = null;
  function sfx(kind, k = 0) {
    if (!save.sfx) return; const c = P().ctx(); if (!c || c.state !== 'running') return; const t = c.currentTime, out = c.createGain(); out.gain.value = 0.75 * Math.sqrt(P().vol()); out.connect(c.destination);
    if (!noise) { noise = c.createBuffer(1, c.sampleRate, c.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    const hiss = (type, f0, f1, len, g, q = 1) => { const s = c.createBufferSource(), f = c.createBiquadFilter(), a = c.createGain(); s.buffer = noise; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + len); a.gain.setValueAtTime(g, t); a.gain.exponentialRampToValueAtTime(0.0008, t + len); s.connect(f); f.connect(a); a.connect(out); s.start(t, Math.random() * 0.4, len + 0.05); };
    const thud = (f0, f1, len, g) => { const o = c.createOscillator(), a = c.createGain(); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + len); a.gain.setValueAtTime(g, t); a.gain.exponentialRampToValueAtTime(0.0008, t + len); o.connect(a); a.connect(out); o.start(t); o.stop(t + len + 0.05); };
    if (kind === 'orb') hiss('bandpass', 1500 + Math.min(40, k) * 70, 900 + Math.min(40, k) * 50, 0.055, 0.22, 7); else if (kind === 'gem') { thud(190, 48, 0.26, 0.3); hiss('highpass', 5000, 9000, 0.16, 0.07); }
    else if (kind === 'leap') hiss('bandpass', 500, 2600, 0.2, 0.12, 2); else if (kind === 'hit') { thud(150, 32, 0.34, 0.5); hiss('lowpass', 3200, 200, 0.3, 0.4); } else if (kind === 'smash') { thud(120, 40, 0.18, 0.3); hiss('bandpass', 2600, 500, 0.2, 0.25); }
    else if (kind === 'rage') hiss('bandpass', 300, 7000, 0.55, 0.32, 1.4); else if (kind === 'king') { thud(70, 30, 0.9, 0.5); hiss('lowpass', 500, 90, 0.9, 0.35); } else if (kind === 'kingHit') thud(110, 36, 0.22, 0.42); else if (kind === 'down') { thud(220, 26, 0.9, 0.5); hiss('lowpass', 2500, 80, 0.9, 0.4); }
    setTimeout(() => { try { out.disconnect(); } catch (_) {} }, 1400);
  }
  const buzz = (n) => { if (!REDUCED && navigator.vibrate) try { navigator.vibrate(n); } catch (_) {} };
  let duck = 0;
  function happen() {
    for (const e of R.ev) {
      if (view) view.event(e, R);
      switch (e.k) {
        case 'orb': sfx('orb', R.streak); break; case 'gem': sfx('gem'); break; case 'leap': sfx('leap'); break; case 'smash': sfx('smash'); break;
        case 'mult': pop('×' + e.n); break; case 'beat': H.beat.classList.remove('on'); void H.beat.offsetWidth; H.beat.classList.add('on'); break;
        case 'hit': sfx('hit'); buzz(60); P().muffle(true); clearTimeout(duck); duck = setTimeout(() => { if (state === 'play') P().muffle(false); }, 420); break;
        case 'rage': sfx('rage'); buzz([20, 30, 60]); pop('rage', 'gold'); break;
        case 'king': sfx('king'); pop('here comes the king', 'red'); break; case 'kingHit': sfx('kingHit'); break; case 'kingDown': sfx('king'); buzz([40, 40, 120]); pop('king down', 'gold'); break; case 'kingLeft': pop('he got away', 'red'); break;
        case 'down': sfx('down'); buzz(200); P().muffle(true); break;
      }
    }
    R.ev.length = 0;
  }

  /* ---------- the loop ---------- */
  let still = true, slowN = 0;
  function wake() { if (!raf && !dead) { last = performance.now(); raf = requestAnimationFrame(tick); } }
  const air = { levels: null, bass: 0 };
  function tick(now) {
    raf = 0; if (dead) return; if (!stage.isConnected) { stop(); return; }
    if (state === 'menu' && (!seen || document.hidden)) return;                          // woken again by the observer / visibilitychange
    raf = requestAnimationFrame(tick); const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000)); last = now;
    air.levels = P().levels(); air.bass = air.levels ? (air.levels[0] + air.levels[1] + air.levels[2] + air.levels[3]) / 4 : 0.3; air.lift = state === 'menu' ? (stage.clientHeight < 500 ? 0.08 : COARSE || innerWidth < 700 ? 0.29 : 0.25) : 0; if (!L || !R) return;
    if (state === 'menu') {
      if (REDUCED) { if (still && view) { still = false; view.frame(R, R.t, 0.016, air); } return; }
      let t; if (onAir()) { t = clock(dt, now); if (Math.abs(t - R.t) > 0.6) { if (t > L.end) return; newDemo(Math.max(0, t)); } } else { t = R.t + dt; if (t > L.end - 1) { newDemo(); return; } }
      bot(R); step(R, t); if (view) { for (const e of R.ev) if (e.k !== 'down' && e.k !== 'hit') view.event(e, R); view.frame(R, t, dt, air); } R.ev.length = 0; return;
    }
    const strayed = () => P().index() !== songs[sel].i || P().mode() !== 'local';           // a headset's skip button, or the player moving past a song that won't load
    if (state === 'load') {
      const a = P().audio(); if (strayed()) { say('that song won’t play right now — pick another'); quit(); return; } if (view) view.frame(R, 0, dt, air);
      if (!a.paused && a.currentTime > 0.01) { est = a.currentTime; rawAt = -1; go('play'); pop('get ready'); }
      else if (now - loadAt > 9000 && now - lastErr > 9000) { lastErr = now; say('that song won’t start — check your connection, then try again'); quit(); }
      return;
    }
    if (state === 'pause') { const a = P().audio(); if (strayed()) quit(); else if (!a.paused && now - pausedAt > 400) { est = a.currentTime; rawAt = -1; resumeAt = now; go('play'); } return; }   // play pressed on the lock screen
    if (state === 'play') {
      const a = P().audio(); if (strayed()) { quit(); return; } if (a.paused && !a.ended && now - resumeAt > 1500 && !R.over) { pause(); return; }   // headphones out, a call, the lock screen's pause button
      const t = clock(dt, now); drawT = t; if (t < R.t - 0.02) settle(R, dt); else step(R, t); teach(); happen(); if (view) view.frame(R, t, dt, air); hud();
      if (R.over) { endT += dt; if (endT > (R.over === 'down' ? 1.1 : 0.7)) finish(); }
      if (view && view.kind === '3d') { const i = view.info(); if (i.q <= 0.75 && i.avg > 36) { if (++slowN > 150) { slowN = 0; try { sessionStorage.setItem('sb_run_2d', '1'); } catch (_) {} makeView(true); } } else slowN = 0; }
      return;
    }
    if (state === 'end') { ghost = Math.max(0, ghost + dt); drawT += dt * Math.exp(-ghost * 0.8); if (view) view.frame(R, drawT, dt, air); }
  }

  /* ---------- hands ----------
     Touch: slide from anywhere. The first bit of travel moves one lane; keep going for the next one; turning back
     is measured from the furthest point, so a change of mind is instant. A tap or an upward flick leaps.
     Mouse: the pointer's place over the road picks the lane, a click leaps. */
  let pid = null, lo = 0, hi = 0, x0 = 0, y0 = 0, t0 = 0, moved = false, flicked = false, came = 0; const STEP = 26, FAR = 84;
  const lane = (d) => { if (R && !R.over) toLane(R, R.lane + d); }, jump = () => { if (R && !R.over) leap(R); };
  on(stage, 'pointerdown', (e) => {
    if (state !== 'play' || e.target.closest('button')) return; e.preventDefault(); if (e.pointerType === 'mouse') { if (e.button === 0) jump(); return; }
    if (pid != null) { jump(); return; } pid = e.pointerId; x0 = lo = hi = e.clientX; y0 = e.clientY; t0 = e.timeStamp; moved = flicked = false; came = 0; try { stage.setPointerCapture(pid); } catch (_) {}   // a second finger is a leap
  });
  on(stage, 'pointermove', (e) => {
    if (state !== 'play') return;
    if (e.pointerType === 'mouse') { if (Math.abs(e.movementX) + Math.abs(e.movementY) < 1) return; const w = stage.clientWidth, half = Math.min(w * 0.17, stage.clientHeight * 0.2), d = e.clientX - w / 2, cur = R.lane, k = d < -half * (cur < 0 ? 0.8 : 1) ? -1 : d > half * (cur > 0 ? 0.8 : 1) ? 1 : 0; if (k !== cur) toLane(R, k); return; }
    if (e.pointerId !== pid) return; const x = e.clientX, dy = e.clientY - y0; lo = Math.min(lo, x); hi = Math.max(hi, x);
    if (x - lo > (came > 0 ? FAR : STEP)) { lane(1); came = 1; lo = hi = x; moved = true; } else if (hi - x > (came < 0 ? FAR : STEP)) { lane(-1); came = -1; lo = hi = x; moved = true; }
    else if (came > 0 && hi - x > STEP) { lane(-1); came = -1; lo = hi = x; } else if (came < 0 && x - lo > STEP) { lane(1); came = 1; lo = hi = x; }
    if (!flicked && dy < -34 && -dy > Math.abs(x - x0)) { flicked = moved = true; jump(); }
  });
  const lift = (e) => { if (e.pointerId !== pid) return; pid = null; if (state === 'play' && e.type === 'pointerup' && !moved && e.timeStamp - t0 < 320 && Math.hypot(e.clientX - x0, e.clientY - y0) < 16) jump(); };
  on(stage, 'pointerup', lift); on(stage, 'pointercancel', lift); on(stage, 'contextmenu', (e) => { if (state === 'play') e.preventDefault(); });
  on(window, 'keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; const c = e.code, eat = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (state === 'play') { const f = { ArrowLeft: () => lane(-1), KeyA: () => lane(-1), ArrowRight: () => lane(1), KeyD: () => lane(1), ArrowUp: jump, KeyW: jump, Space: jump, ArrowDown() {}, KeyS() {}, Enter() {}, Escape: pause, KeyP: pause }[c]; if (f) { eat(); if (!e.repeat) f(); } return; }
    if (state === 'load') { if (c === 'Escape') { eat(); P().pause(); quit(); } else if (c !== 'Tab') eat(); return; }
    if (state === 'pause') { if (c === 'Escape' || c === 'KeyP') { eat(); if (!e.repeat) resume(); } else if (c === 'Space' && !e.target.closest('button')) eat(); return trap(e, panel.pause); }
    if (state === 'end') { if (c === 'Escape') { eat(); quit(); } else if (c === 'Space' && !e.target.closest('button')) eat(); return trap(e, panel.end); }
    if (!seen || S().modalOpen && S().modalOpen()) return; const at = e.target; if (at !== document.body && !stage.contains(at) && at.id !== 'main') return;
    if (c === 'ArrowLeft' || c === 'ArrowRight') { eat(); pick(sel + (c === 'ArrowLeft' ? -1 : 1)); if (tape.contains(document.activeElement)) tape.children[sel].focus({ preventScroll: true }); } else if (c === 'Enter' && !at.closest('button,a')) { eat(); start(); }
  }, { capture: true });
  function trap(e, box) { if (e.code !== 'Tab') return; const f = [...box.querySelectorAll('button')].filter((b) => !b.disabled && b.offsetParent), a = document.activeElement, i = f.indexOf(a); e.preventDefault(); e.stopImmediatePropagation(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); }
  on(document, 'visibilitychange', () => { if (document.hidden) pause(); else wake(); }); on(window, 'blur', () => { pid = null; pause(); });
  on($('.vr-go'), 'click', () => start()); on($('.vr-pausebtn'), 'click', pause); on($('.vr-resume'), 'click', resume); stage.querySelectorAll('.vr-again').forEach((b) => on(b, 'click', () => start(true))); stage.querySelectorAll('.vr-quit').forEach((b) => on(b, 'click', quit));
  on($('.vr-next'), 'click', () => { pick((sel + 1) % songs.length); start(); });
  const sb = $('.vr-sfx'), drawSfx = () => { sb.textContent = 'game sounds: ' + (save.sfx ? 'on' : 'off'); sb.setAttribute('aria-pressed', String(save.sfx)); }; drawSfx(); on(sb, 'click', () => { save.sfx = !save.sfx; keep(); drawSfx(); });
  const yb = $('.vr-sync b'), drawSync = () => { yb.textContent = (save.sync > 0 ? '+' : '') + save.sync + ' ms'; }; drawSync(); stage.querySelectorAll('.vr-sync button').forEach((b) => on(b, 'click', () => { save.sync = Math.max(-300, Math.min(300, save.sync + +b.dataset.s)); keep(); drawSync(); }));

  /* ---------- sharing ---------- */
  let card = null, cardP = null;
  const link = () => { const r = result(R), u = new URL('quest.html', document.baseURI); u.search = ''; u.hash = ''; u.searchParams.set('song', L.slug); u.searchParams.set('mode', L.mode); u.searchParams.set('beat', String(r.score)); return u.href; };
  function makeCard(s, r) {
    const W = 1080, HH = 1920, c = document.createElement('canvas'); c.width = W; c.height = HH; const x = c.getContext('2d'); x.fillStyle = '#050704'; x.fillRect(0, 0, W, HH);
    if (view) { try { view.size(1080, 1000); const src = view.snap(R, Math.max(0, R.t - 0.2), { ...air, lift: 0 }); x.drawImage(src, 0, 850, W, 1000); } catch (_) {} fit(); }   // the road as it was, framed for the card
    let g = x.createLinearGradient(0, 855, 0, 1040); g.addColorStop(0, '#050704'); g.addColorStop(1, 'rgba(5,7,4,0)'); x.fillStyle = g; x.fillRect(0, 845, W, 200); g = x.createLinearGradient(0, 1600, 0, 1900); g.addColorStop(0, 'rgba(5,7,4,0)'); g.addColorStop(0.75, '#050704'); x.fillStyle = g; x.fillRect(0, 1600, W, 320);
    const t = (str, y, size, fam, colr, glow) => { x.font = `${fam === 'p' ? 400 : 700} ${size}px ${fam === 'p' ? "'Pirata One'" : 'Oswald'}, sans-serif`; while (x.measureText(str).width > W - 120 && size > 20) { size -= 4; x.font = `${fam === 'p' ? 400 : 700} ${size}px ${fam === 'p' ? "'Pirata One'" : 'Oswald'}, sans-serif`; } x.textAlign = 'center'; x.fillStyle = colr; x.shadowColor = glow || 'transparent'; x.shadowBlur = glow ? 60 : 0; x.fillText(str, W / 2, y); x.shadowBlur = 0; };
    const red = r.rank === '–'; t('Venom Run', 210, 130, 'p', '#f2efe9'); if (r.crown) t('♛', 330, 90, 'o', '#ffc04a', '#ffb02b'); t(red ? Math.round(r.at * 100) + '%' : r.rank === 'X' ? 'S+' : r.rank, 660, 380, 'p', red ? '#ff4a56' : '#8dff2b', red ? '#ff1f2e' : '#8dff2b'); t(red ? 'snake down' : r.name, 760, 76, 'p', '#f2efe9');
    t(nf(r.score), 890, 104, 'o', '#ffffff'); t(`${s.title} · ${MODES[L.mode].label}`, 960, 44, 'o', '#b6ff5a'); t('Slime By', 1790, 90, 'p', '#8dff2b'); t('run it at slimeby.com', 1852, 38, 'o', '#f2efe9'); return c;
  }
  const file = (c, slug) => new Promise((ok) => c.toBlob((b) => ok(b && new File([b], `venom-run-${slug}.png`, { type: 'image/png' })), 'image/png'));
  on($('.vr-share'), 'click', async () => {
    const r = result(R), s = songs[sel], url = link(), text = `${nf(r.score)} on “${s.title}” in VENOM RUN${r.rank === '–' ? '' : ` (${r.rank === 'X' ? 'S+' : r.rank})`}. your turn.`; log('share', { url: '/quest.html?song=' + L.slug });
    try { if (navigator.share) { await navigator.share({ title: 'VENOM RUN — Slime By', text, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text + ' ' + url); say('challenge link copied ☑'); } catch (_) { say(url); }
  });
  on($('.vr-card'), 'click', async () => {
    const f = card || await cardP; if (!f) return; try { if (COARSE && navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); say('card saved ☑');
  });

  /* ---------- your snake (below the stage) ---------- */
  function den() {
    const box = page.querySelector('.vr-skins'), p = progress(songs), pr = page.querySelector('.vr-prog'); if (pr) pr.textContent = `${p.done} of ${p.total} songs finished · ${p.crowns} crown${p.crowns === 1 ? '' : 's'}`; if (!box) return;
    if (!unlocked(save.skin, p)) save.skin = 'slime';
    box.replaceChildren(...Object.entries(SKINS).map(([id, s]) => {
      const b = document.createElement('button'), ok = unlocked(id, p), [a, n] = s.need(p); b.type = 'button'; b.disabled = !ok; b.dataset.skin = id; b.setAttribute('aria-pressed', String(save.skin === id));
      b.innerHTML = `<svg viewBox="0 0 84 58" aria-hidden="true" fill="none" stroke-linecap="round"><path d="M8 48c16 6 22-6 14-14s4-22 18-12 4 24 16 24 8-20 6-26" stroke="${s.a}" stroke-width="11"/><path d="M8 48c16 6 22-6 14-14s4-22 18-12 4 24 16 24 8-20 6-26" stroke="${s.b}" stroke-width="4" stroke-dasharray="3 9"/><ellipse cx="62" cy="16" rx="9.5" ry="11" fill="${s.a}"/><circle cx="58" cy="12" r="2.6" fill="#fff"/><circle cx="66" cy="12" r="2.6" fill="#fff"/><path d="M62 5V-1" stroke="#ff2440" stroke-width="1.6"/></svg><b></b><small></small>`;
      b.querySelector('b').textContent = s.name; b.querySelector('small').textContent = ok ? (save.skin === id ? 'wearing it' : 'put it on') : `${s.how} (${Math.min(a, n)}/${n})`; b.onclick = () => { save.skin = id; keep(); den(); dress(); const n2 = page.querySelector(`.vr-skins [data-skin="${id}"]`); if (n2) n2.focus({ preventScroll: true }); }; return b;
    }));
  }

  /* ---------- tidy up when the page is swapped out ---------- */
  function stop() { if (dead) return; dead = true; if (raf) cancelAnimationFrame(raf); raf = 0; ac.abort(); ro.disconnect(); io.disconnect(); clearTimeout(st); clearTimeout(duck); html.classList.remove('run-live', 'run-play'); window.SB_GAME = undefined; try { P().hold(false); P().muffle(false); } catch (_) {} if (view) view.dispose(); view = null; if (live === me) live = null; }
  me.stop = stop;

  /* ---------- first picture: a challenge link, else what's playing, else the song of the day ---------- */
  const qs = new URLSearchParams(location.search), qSong = songs.findIndex((s) => s.slug === (qs.get('song') || '').toLowerCase()), qMode = qs.get('mode'), qBeat = Math.min(9.9e7, Math.floor(+qs.get('beat')) || 0);
  if (has(MODES, qMode)) mode = qMode; if (qSong >= 0) sel = qSong; else { const c = P().isPlaying() ? songs.findIndex((s) => s.i === P().index()) : -1; sel = c >= 0 ? c : day; }
  if (qSong >= 0 && qBeat > 0) { dare = { slug: songs[sel].slug, mode, score: qBeat }; const d = $('.vr-dare'); d.textContent = `someone ran ${nf(qBeat)} on “${songs[sel].title}”. beat it.`; d.hidden = false; }
  if (!songs.length) { stage.dataset.state = 'menu'; return; }
  go('menu'); setMode(mode); den(); requestAnimationFrame(() => centre(false)); makeView(want2d());
  Object.assign(me, { debug: () => ({ state, R, L, view, est, save, sel, songs, mode, result, start, pause, resume, quit, finish, pick, setMode, bot: () => bot(R) }) });
}

window.SBQuest = { mount: (el) => { mount(el); }, unmount: () => { if (live) live.stop(); }, get _d() { return live && live.debug ? live.debug() : null; }, RANKS };
