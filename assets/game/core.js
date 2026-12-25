/* ============================================================
   VENOM RUN — the rules. No DOM, no graphics, no audio: this file only knows about a song's
   beat map (beats.json), the level laid out from it, and what happens as time passes.
   The two renderers draw it, main.js feeds it input and the clock, and
   tests/run.sim.mjs plays every song with it.

   Everything is measured in SONG TIME (seconds) rather than distance: an orb at t=12.5 is an
   orb you eat 12.5 seconds into the track. That is what keeps the game on the beat no matter
   the frame rate.
   ============================================================ */

export const MODES = {
  /* perBar: orbs per bar, quiet → loud · grid: finest step an orb may sit on (4 = beats, 2 = eighths)
     move: how readily the line changes lane · t1 / t2: least time allowed to cross one / two lanes · fang: how often other lanes bite */
  chill: { label: 'chill', perBar: [2, 4], grid: 4, move: 0.2, t1: 0.38, t2: 0.8, fang: 0.22, wallEvery: 8, start: 9, bite: 2, kingHp: 0.4, mult: 1, safe: true },
  slime: { label: 'slime', perBar: [2, 5], grid: 2, move: 0.28, t1: 0.19, t2: 0.4, fang: 0.5, wallEvery: 5, start: 7, bite: 3, kingHp: 0.6, mult: 1.5 },
  venom: { label: 'venom', perBar: [3, 7], grid: 2, move: 0.46, t1: 0.18, t2: 0.36, fang: 0.8, wallEvery: 3, start: 5, bite: 3, kingHp: 0.75, mult: 2 },
};
export const MAX_LEN = 30, RAGE_BEATS = 16, JUMP_T = 0.6, JUMP_H = 1.7;
const LATE = 0.1, EARLY = 0.035;          // an orb can still be caught this long after it reaches the head

/* ---------- small deterministic helpers ---------- */
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function rng(seed) { let a = typeof seed === 'string' ? hash(seed) : seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const lerp = (a, b, t) => a + (b - a) * t, smooth = (t) => t * t * (3 - 2 * t);

/* ============================================================
   LEVEL — a safe line through the song first, then everything else around it.
   Because the line is laid first and nothing that bites is ever put on it, every song is
   beatable by construction (and the sim suite proves it on all of them).
   ============================================================ */
export function buildLevel(map, modeKey = 'slime', slug = '') {
  const M = MODES[modeKey] || MODES.slime, beat = 60 / map.bpm, q = beat / 4, bar = beat * 4;
  const bars = map.energy.length, E = (b) => +(map.energy[b] || 0), D = (k, i) => +(map[k][i] || 0);
  const T = (i) => map.off + i * q;
  let last = bars - 1; while (last > 8 && E(last) < 3) last--;          // the run ends when the song starts to fade
  const end = Math.min(map.dur - 0.5, T((last + 1) * 16));

  /* the Red Serpent King shows up for the closing stretch */
  const kingBars = Math.max(8, Math.min(16, Math.round((last + 1) * 0.24 / 4) * 4));
  const kingFrom = last + 1 - kingBars - 1, kingTo = last;             // one clear bar to finish on
  const inKing = (b) => b >= kingFrom && b < kingTo;

  /* ---- 1. walls: which bars ask for a leap ---- */
  const walls = new Set(); let since = 0;
  for (let b = 4; b <= last - 1; b++) { since++; if (since >= M.wallEvery && E(b) >= 4 && b !== kingFrom) { walls.add(b); since = 0; } }

  /* ---- 2. rhythm: the strongest steps of each bar become orbs ---- */
  const notes = [], FIRST = 2.7;
  for (let b = 0; b <= last; b++) {
    const K = Math.round(lerp(M.perBar[0], M.perBar[1], E(b) / 9)), pick = [];
    for (let i = 0; i < 16; i += M.grid) {
      const s = b * 16 + i, t = T(s);
      if (t < FIRST || t > end - 0.2) continue;
      if (walls.has(b) && Math.abs(i - 8) * q < 0.34) continue;       // leave room around the leap
      const metric = i === 0 ? 7 : i === 8 ? 5 : i % 4 === 0 ? 4 : 0;
      pick.push({ i, s, t, w: metric + D('low', s) * 0.9 + D('mid', s) * 0.8 + D('high', s) * 0.3 });
    }
    pick.sort((a, c) => c.w - a.w || a.i - c.i);
    const keep = pick.slice(0, K);
    if (inKing(b)) for (const p of pick) if ((p.i === 0 || p.i === 8) && !keep.includes(p)) keep.push(p);
    keep.sort((a, c) => a.i - c.i);
    for (const p of keep) notes.push({ t: p.t, b, i: p.i, low: D('low', p.s), mid: D('mid', p.s) });
  }

  /* ---- 3. lanes: the safe line. Bars in a section share seeds (A B A x), so moves repeat the
     way the music does and can be learned. ---- */
  let lane = 0, dir = 1, lastT = -9, rb = -1, R = null;
  for (const n of notes) {
    if (n.b !== rb) { rb = n.b; const p = n.b % 4; R = rng(`${slug}:${modeKey}:${n.b >> 4}:${p === 3 ? 'x' + (n.b >> 2) : p % 2}`); }
    const gap = n.t - lastT, r1 = R(), r2 = R(), r3 = R();
    /* 808s pull you sideways more than hats do, and the whole song tightens up as it goes */
    const urge = (M.move + n.low * 0.022 + (n.i === 0 ? 0.14 : 0)) * lerp(0.72, 1.2, n.t / end);
    if (gap >= M.t1 && r1 < urge) {
      if (r2 < 0.38) dir = -dir;
      if (lane + dir > 1 || lane + dir < -1) dir = -dir;
      const two = gap >= M.t2 && r3 < 0.22 && Math.abs(lane + 2 * dir) <= 1;
      lane += two ? 2 * dir : dir;
    }
    n.x = lane; lastT = n.t;
  }

  /* ---- 4. dress it ---- */
  const o = [], R2 = rng(slug + modeKey + 'dress');
  let gemBar = -9, kingGems = 0;
  notes.forEach((n, k) => {
    const prev = notes[k - 1], next = notes[k + 1], strong = n.i === 0 || n.i === 8, king = inKing(n.b);
    const gem = king ? strong : n.i === 0 && n.low >= 4 && n.b - gemBar >= 2;
    if (gem) { gemBar = n.b; if (king) kingGems++; }
    o.push({ t: n.t, x: n.x, y: 0, k: gem ? 'gem' : 'orb', king: king && gem });

    /* hazards sit exactly beside an orb: if you're where the orb is, you are safe */
    const wallNear = walls.has(n.b) && Math.abs(n.i - 8) * q < 0.62;
    if (!wallNear && n.b >= 4) {                          // the first bars are for finding your feet
      const others = [-1, 0, 1].filter((x) => x !== n.x);
      const heat = M.fang * (0.45 + 0.55 * E(n.b) / 9);
      const kind = king && strong ? 'beam' : 'fang';
      if (kind === 'beam' || R2() < heat) {
        const from = prev && prev.x !== n.x && !M.safe ? prev.x : others[R2() < 0.5 ? 0 : 1];   // the lane you just left closes behind you
        o.push({ t: n.t, x: from, y: 0, k: kind });
        const both = kind === 'beam' ? !M.safe && R2() < 0.55 : R2() < heat * 0.45;
        if (both && (!next || next.t - n.t > 0.3)) o.push({ t: n.t, x: others.find((x) => x !== from), y: 0, k: kind });
      } else R2();
    }
    /* droplets: a trail to follow from this orb to the next one */
    if (next && next.t - n.t < beat * 2.1 && next.t - n.t > q * 1.5 && !(walls.has(n.b) && n.i < 8 && (next.i > 8 || next.b > n.b))) {
      for (let t = n.t + q; t < next.t - q * 0.5; t += q) { const f = (t - n.t) / (next.t - n.t); o.push({ t, x: lerp(n.x, next.x, smooth(Math.min(1, Math.max(0, (f - 0.15) / 0.7)))), y: 0, k: 'pip' }); }
    }
  });
  for (const b of walls) {
    const t = T(b * 16 + 8); if (t < FIRST || t > end - 0.4) continue;
    let x = 0; for (const n of notes) { if (n.t < t) x = n.x; else break; }
    o.push({ t, x: 0, y: 0, k: 'wall' });
    for (const d of [-0.13, 0, 0.13]) o.push({ t: t + d, x, y: 1.35 - Math.abs(d) * 2.4, k: 'pip' });
  }
  o.sort((a, b) => a.t - b.t); o.forEach((e, i) => { e.id = i; });

  const food = o.filter((e) => e.k === 'orb' || e.k === 'gem').length;
  const kings = kingGems ? { from: T(kingFrom * 16), to: T(kingTo * 16), hp: Math.max(3, Math.ceil(kingGems * M.kingHp)), gems: kingGems } : null;
  return { slug, mode: modeKey, M, map, beat, bar, off: map.off, end, dur: map.dur, bars: last + 1, objects: o, food, king: kings, energyAt: (t) => E(Math.max(0, Math.min(bars - 1, Math.floor((t - map.off) / bar)))) };
}

/* ============================================================
   RUN — advance with step(run, t). Input is lane / jump calls in between.
   Whatever happened lands in run.ev for the renderer, the HUD and the sounds to pick up.
   ============================================================ */
export function newRun(level) {
  return {
    L: level, t: 0, x: 0, lane: 0, y: 0, jt: -1, jumpBuf: -1,
    len: level.M.start, eat: 0, score: 0, streak: 0, best: 0, food: 0, miss: 0, hits: 0, leaps: 0, smash: 0,
    moves: 0, onBeat: 0, _beat: -1, meter: 0, armed: false, rageEnd: -1, rages: 0, inv: -1,
    king: level.king ? { hp: level.king.hp, max: level.king.hp, dead: false, on: false } : null,
    i0: 0, taken: new Uint8Array(level.objects.length), over: null, ev: [],
  };
}
export const mult = (s) => Math.min(8, 1 + Math.floor(s.streak / 12));
export const raging = (s) => s.t < s.rageEnd;
const pts = (s, n) => { const p = Math.round(n * mult(s) * (raging(s) ? 2 : 1) * s.L.M.mult); s.score += p; return p; };

/* moving ON the beat is its own reward — once per beat, so wiggling doesn't pay */
function groove(s) {
  s.moves++;
  const n = (s.t - s.L.off) / s.L.beat, k = Math.round(n);
  if (Math.abs(n - k) * s.L.beat <= 0.085) { s.onBeat++; if (k !== s._beat) { s._beat = k; s.ev.push({ k: 'beat', p: pts(s, 40) }); } }
}
export function toLane(s, l) { l = Math.max(-1, Math.min(1, l)); if (l === s.lane || s.over) return; s.lane = l; groove(s); s.ev.push({ k: 'move' }); }
export function leap(s) { if (s.over) return; if (s.jt >= 0) { s.jumpBuf = s.t; return; } s.jt = 0; groove(s); s.ev.push({ k: 'leap' }); }

/* before the song reaches the point you were at (the run-up after a pause) the head still answers your hands */
export function settle(s, dt) { s.x += (s.lane - s.x) * (1 - Math.exp(-dt / 0.042)); if (s.jt >= 0) { s.jt = -1; s.y = 0; } }
/* drop a run into the middle of its level (the menu's demo) */
export function dropIn(level, t) { const s = newRun(level), O = level.objects; s.t = t; s.len = 14; while (s.i0 < O.length && O[s.i0].t < t + 0.3) s.i0++; const n = O.slice(s.i0).find((e) => e.k === 'orb' || e.k === 'gem'); if (n) s.x = s.lane = n.x; return s; }

const H = 1 / 120;
export function step(s, t) {
  if (s.over) return;
  if (t - s.t > 0.5) s.t = t - 0.5;                         // a long stall is not a chance to be hit by everything at once
  while (s.t + H <= t && !s.over) tick(s);
}
function tick(s) {
  const L = s.L, bar0 = Math.floor((s.t - L.off) / L.bar);
  s.t += H; const t = s.t;
  s.x += (s.lane - s.x) * (1 - Math.exp(-H / 0.042));
  if (s.jt >= 0) {
    s.jt += H; const p = s.jt / JUMP_T;
    if (p >= 1) { s.jt = -1; s.y = 0; s.ev.push({ k: 'land' }); if (t - s.jumpBuf < 0.16) { s.jumpBuf = -1; leap(s); } }
    else s.y = JUMP_H * 4 * p * (1 - p);
  }
  /* rage: the meter fills whenever, but it always lets go on the "one" */
  if (s.meter >= 1 && !raging(s) && Math.floor((t - L.off) / L.bar) !== bar0 && t < L.end - L.bar * 2) { s.rageEnd = t + RAGE_BEATS * L.beat; s.meter = 0; s.rages++; s.ev.push({ k: 'rage' }); }
  if (s.rageEnd > 0 && t >= s.rageEnd) { s.rageEnd = -1; s.inv = t + 0.5; s.ev.push({ k: 'rageEnd' }); }
  if (s.king && !s.king.on && !s.king.dead && t >= L.king.from - L.bar) { s.king.on = true; s.ev.push({ k: 'king' }); }
  if (s.king && s.king.on && !s.king.dead && t > L.king.to + 0.2) { s.king.on = false; s.ev.push({ k: 'kingLeft' }); }

  const O = L.objects;
  while (s.i0 < O.length && O[s.i0].t < t - LATE - 0.02) s.i0++;
  for (let i = s.i0; i < O.length && O[i].t <= t + EARLY; i++) {
    if (s.taken[i]) continue;
    const e = O[i], food = e.k === 'orb' || e.k === 'gem';
    if (food || e.k === 'pip') {
      const near = Math.abs(s.x - e.x) < 0.52 && (e.y > 0.5 ? Math.abs(s.y - e.y) < 0.8 : s.y < 1.15);
      if (near) { s.taken[i] = 1; eat(s, e); }
      else if (t > e.t + LATE) { s.taken[i] = 2; if (food) { s.miss++; s.streak = Math.floor(s.streak / 2); s.ev.push({ k: 'miss', e }); } }
    } else if (t >= e.t) {
      s.taken[i] = 3;
      const touch = e.k === 'wall' ? s.y < 0.5 : Math.abs(s.x - e.x) < 0.45 && (e.k === 'beam' || s.y < 0.6);
      if (e.k === 'beam' && s.king && s.king.dead) continue;
      if (!touch) { if (e.k === 'wall') { s.leaps++; s.ev.push({ k: 'clear', p: pts(s, 150) }); } continue; }
      if (raging(s)) { s.taken[i] = 4; s.smash++; s.ev.push({ k: 'smash', e, p: pts(s, 120) }); continue; }
      if (t < s.inv) continue;
      s.hits++; s.streak = 0; s.len -= L.M.bite; s.inv = t + 1.2; s.ev.push({ k: 'hit', e });
      if (s.len <= 0) { if (L.M.safe) s.len = 2; else { s.len = 0; s.over = 'down'; s.ev.push({ k: 'down' }); return; } }
    }
  }
  if (t >= L.end + 0.4) { s.over = 'done'; s.ev.push({ k: 'done' }); }
}
function eat(s, e) {
  if (e.k === 'pip') { s.ev.push({ k: 'pip', e, p: pts(s, 10) }); return; }
  const m0 = mult(s); s.food++; s.streak++; if (s.streak > s.best) s.best = s.streak;
  if (++s.eat >= 10) { s.eat = 0; if (s.len < MAX_LEN) { s.len++; s.ev.push({ k: 'grow' }); } }
  if (!raging(s)) s.meter = Math.min(1, s.meter + (e.k === 'gem' ? 0.07 : 0.018));
  s.ev.push({ k: e.k, e, p: pts(s, e.k === 'gem' ? 400 : 100) });
  if (mult(s) > m0) s.ev.push({ k: 'mult', n: mult(s) });
  if (e.king && s.king && !s.king.dead) {
    s.king.hp -= raging(s) ? 2 : 1; s.ev.push({ k: 'kingHit' });
    if (s.king.hp <= 0) { s.king.hp = 0; s.king.dead = true; s.king.on = false; s.ev.push({ k: 'kingDown', p: pts(s, 2500) }); }
  }
}

/* ---------- how did it go ---------- */
export const RANKS = { X: 'slime god', S: 'pure venom', A: 'cold blooded', B: 'moving right', C: 'shedding skin', D: 'fresh hatched' };
export function result(s) {
  const seen = s.food + s.miss, total = s.L.food, acc = s.over === 'done' ? s.food / total : s.food / Math.max(1, total);
  const eff = acc - s.hits * 0.022;                         // eating well while hitting everything isn't running well
  const rank = s.over !== 'done' ? '–' : acc >= 0.999 && !s.hits ? 'X' : acc >= 0.94 && s.hits <= 1 ? 'S' : eff >= 0.84 ? 'A' : eff >= 0.68 ? 'B' : eff >= 0.5 ? 'C' : 'D';
  return { score: s.score, rank, name: RANKS[rank] || 'snake down', acc, food: s.food, total, seen, hits: s.hits, best: s.best, crown: !!(s.king && s.king.dead), rages: s.rages, groove: s.moves ? s.onBeat / s.moves : 0, at: Math.min(1, s.t / s.L.end) };
}

/* ---------- a player that never blinks: drives the menu's demo run and the tests ----------
   `late` holds every move back by that many seconds; `dumb` (0–1) is how often it ignores an orb. */
export function bot(s, { late = 0, dumb = 0, rand = Math.random } = {}) {
  const O = s.L.objects, t = s.t;
  for (let i = s.i0; i < O.length; i++) {
    const e = O[i]; if (e.t < t || (e.k !== 'orb' && e.k !== 'gem')) continue;
    if (s._bi !== i) { s._bi = i; s._bt = t + 0.03 + late; s._skip = rand() < dumb; }
    if (t >= s._bt && !s._skip) toLane(s, e.x);
    break;
  }
  for (let i = s.i0; i < O.length && O[i].t < t + 0.32; i++) if (O[i].k === 'wall' && O[i].t > t && O[i].t - t < 0.3 && s.jt < 0 && !(s._skip && dumb)) leap(s);
}
