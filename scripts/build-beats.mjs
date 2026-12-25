#!/usr/bin/env node
/* ============================================================
   build:beats — turns every song in the player into a level map for the game.
   Listens to each MP3 once, here, and commits the result (assets/game/beats.json), so
   players never wait on audio analysis and everyone gets the exact same level.

   Added or swapped a track in LOCAL_TRACKS (assets/app.js)?  →  npm run build:beats

   How it listens:
     1. Chromium decodes the file, so the timing matches the <audio> element that plays it.
     2. Onset strength from the spectrum, split in three: low (808 / kick), mid (snare /
        clap), high (hats).
     3. These songs are made to a click, so the tempo is one number for the whole track:
        find the (tempo, offset) grid the onsets line up with best.
     4. Pick which beat is the "one", and write each 16th note's strength as a digit 0–9.
   ============================================================ */
import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'assets/game/beats.json');
const RATE = 22050, N = 1024, HOP = 256, FPS = RATE / HOP;

/* the player's own list is the source of truth */
const app = await readFile(path.join(ROOT, 'assets/app.js'), 'utf8');
const list = app.slice(app.indexOf('const LOCAL_TRACKS=['), app.indexOf('];', app.indexOf('const LOCAL_TRACKS=[')));
const tracks = [...list.matchAll(/src:'([^']+)',\s*title:'((?:[^'\\]|\\.)*)'/g)].map((m) => ({ src: m[1], title: m[2].replace(/\\'/g, "'") }));
if (!tracks.length) throw new Error('no tracks found in assets/app.js');
export const slug = (t) => t.toLowerCase().replace(/\(.*?\)/g, '').trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/* ---------- DSP ---------- */
const hann = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
const rev = new Uint16Array(N), cosT = new Float32Array(N / 2), sinT = new Float32Array(N / 2);
for (let i = 0, b = Math.log2(N); i < N; i++) { let r = 0; for (let j = 0; j < b; j++) r |= ((i >> j) & 1) << (b - 1 - j); rev[i] = r; }
for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos((2 * Math.PI * i) / N); sinT[i] = Math.sin((2 * Math.PI * i) / N); }
const re = new Float32Array(N), im = new Float32Array(N);
function spectrum(x, at, out) {
  for (let i = 0; i < N; i++) { re[rev[i]] = (x[at + i] || 0) * hann[i]; im[i] = 0; }
  for (let s = 2; s <= N; s <<= 1) {
    const h = s >> 1, st = N / s;
    for (let i = 0; i < N; i += s) for (let j = 0, k = 0; j < h; j++, k += st) {
      const a = i + j, b = a + h, c = cosT[k], d = sinT[k];
      const tr = re[b] * c + im[b] * d, ti = im[b] * c - re[b] * d;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
  for (let i = 0; i < N / 2; i++) out[i] = Math.log1p(12 * Math.hypot(re[i], im[i]));
}
const BANDS = { low: [1, 7], mid: [70, 230], high: [280, 500] };   // ≈ 20–150 Hz, 1.5–5 kHz, 6–10.8 kHz
function onsets(x) {
  const F = Math.floor((x.length - N) / HOP), cur = new Float32Array(N / 2), prev = new Float32Array(N / 2);
  const o = { all: new Float32Array(F), low: new Float32Array(F), mid: new Float32Array(F), high: new Float32Array(F), rms: new Float32Array(F) };
  for (let f = 0; f < F; f++) {
    spectrum(x, f * HOP, cur);
    for (let i = 1; i < N / 2; i++) {
      const d = Math.max(0, cur[i] - prev[i]);
      o.all[f] += d;
      for (const b in BANDS) if (i >= BANDS[b][0] && i < BANDS[b][1]) o[b][f] += d;
    }
    let e = 0; for (let i = 0; i < HOP; i++) { const v = x[f * HOP + i] || 0; e += v * v; } o.rms[f] = Math.sqrt(e / HOP);
    prev.set(cur);
  }
  for (const k of ['all', 'low', 'mid', 'high']) {   // subtract the local average, keep what sticks out, normalise
    const a = o[k], r = Math.round(FPS * 0.5), out = new Float32Array(F); let s = 0;
    const pre = new Float64Array(F + 1); for (let i = 0; i < F; i++) pre[i + 1] = pre[i] + a[i];
    for (let i = 0; i < F; i++) { const l = Math.max(0, i - r), h = Math.min(F, i + r); out[i] = Math.max(0, a[i] - (pre[h] - pre[l]) / (h - l)); s += out[i] * out[i]; }
    const n = Math.sqrt(s / F) || 1; for (let i = 0; i < F; i++) out[i] /= n; o[k] = out;
  }
  return o;
}
const at = (a, t) => { const p = t * FPS, i = Math.floor(p), f = p - i; return (a[i] || 0) * (1 - f) + (a[i + 1] || 0) * f; };
const peak = (a, t, w = 0.03) => { let m = 0; for (let i = Math.round((t - w) * FPS); i <= Math.round((t + w) * FPS); i++) if (a[i] > m) m = a[i]; return m; };

function findGrid(o, dur) {
  const nov = o.all.map((v, i) => v * 0.6 + o.low[i] + o.mid[i] * 0.7);
  const score = (per, off) => { let s = 0, n = 0; for (let t = off; t < dur; t += per) { s += at(nov, t); n++; } return s / n; };
  /* coarse: autocorrelation, counting a lag's multiples so the pulse beats its subdivisions */
  const ac = (lag) => { let s = 0; const L = lag * FPS; for (let i = 0; i + L + 1 < nov.length; i += 2) { const j = Math.floor(i + L), f = i + L - j; s += nov[i] * (nov[j] * (1 - f) + nov[j + 1] * f); } return s; };
  const cand = [];
  for (let bpm = 68; bpm <= 176; bpm += 0.25) { const p = 60 / bpm, pr = Math.exp(-0.5 * (Math.log2(bpm / 118) / 0.75) ** 2); cand.push([(ac(p) + 0.6 * ac(2 * p) + 0.4 * ac(4 * p)) * pr, bpm]); }
  cand.sort((a, b) => b[0] - a[0]);
  const top = []; for (const c of cand) { if (top.every((t) => Math.abs(t - c[1]) > 2)) top.push(c[1]); if (top.length >= 5) break; }
  /* fine: slide the whole grid over the song; a 0.01 BPM slip drifts audibly by the end */
  let best = null;
  for (const b0 of top) {
    let loc = [-1, b0, 0];
    for (const [span, step, ph] of [[1, 0.05, 0.01], [0.06, 0.006, 0.004], [0.008, 0.001, 0.002]]) {
      const c = loc[1]; loc = [-1, c, 0];
      for (let b = c - span; b <= c + span; b += step) { const p = 60 / b; for (let off = 0; off < p; off += ph) { const s = score(p, off); if (s > loc[0]) loc = [s, b, off]; } }
    }
    let mean = 0; for (const v of nov) mean += v; mean /= nov.length;
    const pr = Math.exp(-0.5 * (Math.log2(loc[1] / 118) / 0.75) ** 2);
    const r = { fit: loc[0] / mean, bpm: loc[1], off: loc[2], rank: (loc[0] / mean) * (0.7 + 0.3 * pr) };
    if (!best || r.rank > best.rank) best = r;
  }
  return best;
}

function mapSong(x) {
  const dur = x.length / RATE, o = onsets(x), g = findGrid(o, dur);
  let { bpm, off } = g;
  if (bpm < 100) bpm *= 2;   // trap is written at 130–160 and felt at half that; the game always counts the fast one
  const beat = 60 / bpm;
  /* which beat is the "one": 808s land on it, and sections change on it */
  let bar = 0, bs = -1;
  for (let k = 0; k < 4; k++) { let s = 0, n = 0; for (let t = off + k * beat; t < dur; t += 4 * beat) { s += peak(o.low, t) + 0.35 * peak(o.all, t) - 0.5 * peak(o.mid, t); n++; } if (s / n > bs) { bs = s / n; bar = k; } }
  off += bar * beat; while (off - 4 * beat > -0.02) off -= 4 * beat;
  const steps = Math.floor((dur - off) / (beat / 4)), raw = { low: [], mid: [], high: [] };
  for (let i = 0; i < steps; i++) for (const k in raw) raw[k].push(peak(o[k], off + i * beat / 4));
  const digits = {};
  for (const k in raw) { const s = [...raw[k]].sort((a, b) => a - b), hi = s[Math.floor(s.length * 0.97)] || 1; digits[k] = raw[k].map((v) => Math.min(9, Math.round((v / hi) * 9))).join(''); }
  /* loudness per bar, 0–9 across the song's own range */
  const e = []; for (let t = off; t < dur; t += beat * 4) { let s = 0, n = 0; for (let i = Math.round(t * FPS); i < Math.min(o.rms.length, (t + beat * 4) * FPS); i++) { s += o.rms[i]; n++; } e.push(n ? s / n : 0); }
  const se = [...e].sort((a, b) => a - b), lo = se[Math.floor(se.length * 0.05)], hi = se[Math.floor(se.length * 0.95)] || 1;
  /* everything above is stamped with the START of its analysis window; what you hear is at the middle of it */
  return { bpm: +bpm.toFixed(3), off: +(off + N / 2 / RATE).toFixed(3), dur: +dur.toFixed(2), fit: +g.fit.toFixed(2), ...digits, energy: e.map((v) => Math.max(0, Math.min(9, Math.round(((v - lo) / (hi - lo || 1)) * 9)))).join('') };
}

/* ---------- decode in Chromium ---------- */
const srv = http.createServer(async (q, r) => {
  const p = path.normalize(path.join(ROOT, decodeURIComponent(q.url)));
  if (q.url === '/') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end('<!doctype html>'); }
  if (!p.startsWith(ROOT + path.sep)) { r.writeHead(403); return r.end(); }
  try { const b = await readFile(p); r.writeHead(200); r.end(b); } catch { r.writeHead(404); r.end(); }
}).listen(0);
await new Promise((r) => srv.once('listening', r));
const browser = await chromium.launch(), page = await browser.newPage();
await page.goto(`http://127.0.0.1:${srv.address().port}/`);
const out = {};
for (const t of tracks) {
  const b64 = await page.evaluate(async ([src, rate]) => {
    const ab = await (await fetch('/' + src.split('/').map(encodeURIComponent).join('/'))).arrayBuffer();
    const buf = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(ab);
    const c = new OfflineAudioContext(1, Math.ceil(buf.duration * rate), rate), n = c.createBufferSource();
    n.buffer = buf; n.connect(c.destination); n.start();
    const f = (await c.startRendering()).getChannelData(0), u = new Uint8Array(f.buffer); let s = '';
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
    return btoa(s);
  }, [t.src, RATE]);
  const raw = Buffer.from(b64, 'base64'), x = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const m = mapSong(x); out[slug(t.title)] = m;
  console.log(t.title.padEnd(28), `${m.bpm.toFixed(2)} bpm`.padEnd(12), `offset ${m.off}s`.padEnd(15), `fit ${m.fit}`, ' ', m.energy);
}
await browser.close(); srv.close();
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, '{\n' + Object.entries(out).map(([k, v]) => JSON.stringify(k) + ':' + JSON.stringify(v)).join(',\n') + '\n}\n');
console.log('wrote', path.relative(ROOT, OUT));
