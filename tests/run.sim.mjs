/* ============================================================
   VENOM RUN — plays every song on every difficulty, no browser needed.
   Proves each level is fair and beatable, and that playing badly has consequences.
   Run with:  npm run test:game
   ============================================================ */
import { readFile } from 'node:fs/promises';
import { buildLevel, newRun, step, bot, result, rng, MODES, toLane, leap, raging, mult } from '../assets/game/core.js';

const maps = JSON.parse(await readFile(new URL('../assets/game/beats.json', import.meta.url), 'utf8'));
const app = await readFile(new URL('../assets/app.js', import.meta.url), 'utf8');
let bad = 0, n = 0;
const check = (name, ok, extra = '') => { n++; if (!ok) bad++; console.log((ok ? '  ✅' : '  ❌'), name, ok ? '' : '— ' + extra); };
const group = (g) => console.log('\n• ' + g);
function play(L, opt, fps = 60) { const s = newRun(L), log = {}; for (let t = 0; !s.over && t < L.dur + 5; t += 1 / fps) { if (opt) bot(s, opt); step(s, t); for (const e of s.ev) log[e.k] = (log[e.k] || 0) + 1; s.ev.length = 0; } return { s, r: result(s), log }; }

group('beat maps');
{
  const list = app.slice(app.indexOf('const LOCAL_TRACKS=['), app.indexOf('];', app.indexOf('const LOCAL_TRACKS=[')));
  const titles = [...list.matchAll(/title:'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
  const slug = (t) => t.toLowerCase().replace(/\s*\(.*?\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');   // = slugOf() in app.js
  const lost = titles.filter((t) => !maps[slug(t)]);
  check('every track in the player has one (else: npm run build:beats)', titles.length > 0 && !lost.length, lost.join(', '));
  const odd = Object.entries(maps).filter(([, m]) => !(m.bpm >= 100 && m.bpm < 200 && m.dur > 30 && m.low.length === m.mid.length));
  check('tempos and lengths are sane', !odd.length, odd.map((o) => o[0]).join());
}

group('every song × every difficulty');
const rows = [];
for (const mode of Object.keys(MODES)) {
  const fail = { unfair: [], reach: [], perfect: [], late: [], crown: [], same: [], dull: [] };
  for (const slug in maps) {
    const L = buildLevel(maps[slug], mode, slug), O = L.objects, M = L.M, food = O.filter((e) => e.k === 'orb' || e.k === 'gem'), id = slug;
    for (const h of O.filter((e) => e.k === 'fang' || e.k === 'beam')) if (food.some((f) => Math.abs(f.t - h.t) < 0.12 && Math.abs(f.x - h.x) < 0.5)) fail.unfair.push(id);
    for (const w of O.filter((e) => e.k === 'wall')) if (O.some((e) => (e.k === 'fang' || e.k === 'beam') && Math.abs(e.t - w.t) < 0.5)) fail.unfair.push(id + ' wall');
    for (let i = 1; i < food.length; i++) { const d = Math.abs(food[i].x - food[i - 1].x), g = food[i].t - food[i - 1].t; if ((d === 1 && g < M.t1 - 1e-6) || (d === 2 && g < M.t2 - 1e-6)) fail.reach.push(id + '@' + food[i].t.toFixed(1)); }
    const p = play(L, {}); if (p.r.rank !== 'X') fail.perfect.push(`${id} ${p.r.rank} ${p.r.food}/${p.r.total} hits ${p.r.hits}`);
    if (!p.r.crown) fail.crown.push(id);
    const h = play(L, { late: mode === 'venom' ? 0.03 : 0.06 }); if (!'XS'.includes(h.r.rank)) fail.late.push(`${id} ${h.r.rank} ${(h.r.acc * 100).toFixed(0)}% hits ${h.r.hits}`);
    /* the bot can only press on a frame, so its on-the-beat bonuses differ a little; nothing else may */
    const a = play(L, {}, 30).r, b = play(L, {}, 144).r; if (Math.abs(a.score - b.score) / b.score > 0.05 || a.food !== b.food || a.rank !== b.rank) fail.same.push(`${id} ${a.score} vs ${b.score}`);
    let gap = 0, lt = 2.7; for (const e of O) { gap = Math.max(gap, e.t - lt); lt = e.t; } if (gap > 4.5) fail.dull.push(`${id} ${gap.toFixed(1)}s`);
    rows.push([mode, slug, L.map.bpm.toFixed(0), L.end.toFixed(0) + 's', L.food, O.filter((e) => e.k === 'fang').length, O.filter((e) => e.k === 'beam').length, O.filter((e) => e.k === 'wall').length, p.r.rages, p.r.score]);
  }
  check(`${mode}: nothing that bites ever shares a lane with an orb, or crowds a leap`, !fail.unfair.length, [...new Set(fail.unfair)].join(', '));
  check(`${mode}: every move is humanly possible`, !fail.reach.length, fail.reach.slice(0, 5).join(', '));
  check(`${mode}: a perfect run exists for every song`, !fail.perfect.length, fail.perfect.join(' | '));
  check(`${mode}: the king can fall in every song`, !fail.crown.length, fail.crown.join(', '));
  check(`${mode}: slightly late hands still earn an S`, !fail.late.length, fail.late.join(' | '));
  check(`${mode}: 30 fps and 144 fps score the same`, !fail.same.length, fail.same.join(' | '));
  check(`${mode}: never more than a few seconds with nothing to do`, !fail.dull.length, fail.dull.join(' | '));
}
if (process.argv.includes('-v')) { console.log('\nmode   song              bpm end  food fang beam wall rage score'); for (const r of rows) console.log(r.map((v, i) => String(v).padEnd([7, 18, 4, 5, 5, 5, 5, 5, 5, 8][i])).join('')); }

group('playing badly costs something');
{
  const songs = Object.keys(maps), idle = songs.map((k) => play(buildLevel(maps[k], 'slime', k), null).r), out = idle.filter((r) => r.rank === '–').length;
  check('doing nothing on slime ends every run early', out === songs.length, `${out}/${songs.length}`);
  const c = songs.map((k) => play(buildLevel(maps[k], 'chill', k), null)); check('chill never ends a run, even hands-off', c.every((p) => p.s.over === 'done'), '');
  check('hands-off never ranks above D', c.every((p) => p.r.rank === 'D'), c.map((p) => p.r.rank).join());
  const R = rng(7), sloppy = songs.map((k) => play(buildLevel(maps[k], 'slime', k), { dumb: 0.25, late: 0.05, rand: R }).r);
  check('ignoring a quarter of the orbs is not an S', sloppy.every((r) => !'XS'.includes(r.rank)), sloppy.map((r) => r.rank).join());
}

group('rules');
{
  const k = 'flip', L = buildLevel(maps[k], 'slime', k);
  check('the same song always builds the same level', JSON.stringify(L.objects) === JSON.stringify(buildLevel(maps[k], 'slime', k).objects));
  let s = newRun(L); step(s, 1); leap(s); step(s, 1.3); check('a leap leaves the ground and lands', s.y > 1.2 && (step(s, 1.75), s.y === 0), 'y=' + s.y);
  s = newRun(L); const w = L.objects.find((e) => e.k === 'wall'); s.i0 = L.objects.indexOf(w); s.t = w.t - 0.1; step(s, w.t + 0.05);
  check('running into a wall costs length and the streak', s.hits === 1 && s.len === L.M.start - L.M.bite && s.streak === 0, JSON.stringify([s.hits, s.len]));
  step(s, w.t + 0.4); const len = s.len; check('and buys a moment of safety after', s.inv > s.t && s.len === len);
  s = newRun(L); s.i0 = L.objects.indexOf(w); s.t = w.t - 0.1; s.rageEnd = w.t + 1; step(s, w.t + 0.05); check('rage smashes straight through', s.hits === 0 && s.smash === 1);
  s = newRun(L); s.t = 5; s.meter = 1; for (let t = 5; !raging(s) && t < 5 + 2 * L.bar; t += 1 / 60) step(s, t); const on = s.rageEnd - 16 * L.beat; check('rage lets go on the first beat of a bar', raging(s) && Math.abs(((on - L.off) / L.bar) - Math.round((on - L.off) / L.bar)) < 0.02, String((on - L.off) / L.bar));
  s = newRun(L); s.t = L.off + 10 * L.beat; toLane(s, 1); const g = s.onBeat; s.t += L.beat * 0.5; toLane(s, 0); check('moving on the beat counts, off the beat does not', g === 1 && s.onBeat === 1 && s.moves === 2);
  s = newRun(L); s.streak = 500; check('the multiplier tops out at ×8', mult(s) === 8);
  s = newRun(L); step(s, 3); step(s, 60); check('a frozen tab is not punished for the time it was away', s.t > 59 && s.hits <= 1, `t=${s.t.toFixed(1)} hits=${s.hits}`);
}

console.log('\n' + (bad ? `❌ ${bad} of ${n} failed` : `✅ all ${n} checks passed`)); process.exit(bad ? 1 : 0);
