/* ============================================================
   VENOM RUN — the light view: plain canvas 2D, for machines without a usable GPU
   (and Save-Data / lite mode). Same rules, same timing, same readability; fewer fireworks.
   Same surface as view3d.js.
   ============================================================ */
import { raging } from './core.js';
import { SKINS } from './skins.js';

const LW = 2.3, SPEED = 16, FAR = 70, HI = 1.35;

export function createView(canvas, { reduced = false } = {}) {
  const g = canvas.getContext('2d', { alpha: false }); let W = 1, H = 1, dpr = 1, sk = SKINS.slime, crown = false, shake = 0, hot = 0, kick = 0, kingY = 1, lift = 0, trail = [], sparks = [], last = null, stars = Array.from({ length: 46 }, () => [Math.random(), Math.random() * 0.5, Math.random()]);
  const sprites = {};
  const dot = (c) => sprites[c] || (sprites[c] = (() => { const s = document.createElement('canvas'); s.width = s.height = 64; const x = s.getContext('2d'), r = x.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, c); r.addColorStop(0.3, c + '99'); r.addColorStop(1, c + '00'); x.fillStyle = r; x.fillRect(0, 0, 64, 64); return s; })());
  const cam = { x: 0, y: 5.2, z: 8.2, f: 1, h: 0 };
  const px = (x, z) => W / 2 + (x - cam.x) * cam.f / (cam.z - z), py = (y, z) => cam.h + (cam.y - y) * cam.f / (cam.z - z), ps = (z) => cam.f / (cam.z - z);
  const glow = (x, y, r, c, a) => { g.globalAlpha = a; g.drawImage(dot(c), x - r, y - r, r * 2, r * 2); g.globalAlpha = 1; };
  const quad = (x0, x1, z0, z1, y = 0) => { g.beginPath(); g.moveTo(px(x0, z0), py(y, z0)); g.lineTo(px(x1, z0), py(y, z0)); g.lineTo(px(x1, z1), py(y, z1)); g.lineTo(px(x0, z1), py(y, z1)); g.closePath(); };
  function size(w, h) { W = Math.max(1, w); H = Math.max(1, h); dpr = Math.min(1.5, devicePixelRatio || 1); canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); const port = W / H < 0.8; cam.y = port ? 6.6 : 5; cam.z = port ? 9.6 : 8.2; cam.f = Math.min(H * 0.95, W / (port ? 8.6 : 9) * cam.z); cam.h = H * (port ? 0.26 : 0.3); }
  function event(e, run) {
    const x = run.x * LW, y = 0.5 + run.y * HI, put = (n, c, v) => { for (let i = 0; i < (reduced ? n / 3 : n); i++) sparks.push({ x, y, z: 0, vx: (Math.random() - 0.5) * v, vy: Math.random() * v * 0.7, l: 0.5 + Math.random() * 0.3, c }); };
    if (e.k === 'orb') { kick = 0.4; put(5, '#8dff2b', 7); } else if (e.k === 'gem') { kick = 0.8; put(10, '#c47bff', 10); } else if (e.k === 'hit') { hot = 1; shake = 1; put(18, '#ff1f2e', 14); } else if (e.k === 'smash' || e.k === 'rage') { put(18, '#ffb02b', 14); } else if (e.k === 'kingDown') { shake = 1; } else if (e.k === 'down') put(40, '#8dff2b', 18);
    if (sparks.length > 90) sparks.splice(0, sparks.length - 90);
  }
  function frame(run, t, dt, info) {
    const L = run.L, isRage = raging(run), king = run.king && run.king.on, bp = (t - L.off) / L.beat, ph = bp - Math.floor(bp), pulse = Math.exp(-ph * 4.2) * (0.35 + 0.65 * L.energyAt(t) / 9) * (reduced ? 0.4 : 1);
    if (run !== last) { last = run; trail = []; sparks = []; kingY = 1; }
    const acc = isRage ? '#ffb02b' : king ? '#ff1f2e' : Math.floor((t - L.off) / L.bar / 16) % 2 === 1 ? '#a24bff' : '#8dff2b', d1 = Math.exp(-dt * 7); kick *= d1; shake *= d1; hot *= d1;
    cam.x += (run.x * LW * 0.5 - cam.x) * (1 - Math.exp(-dt * 6)); kingY += ((king ? 0 : 1) - kingY) * (1 - Math.exp(-dt * 2.4));
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#050704'; g.fillRect(0, 0, W, H); if (shake > 0.03 && !reduced) g.translate((Math.random() - 0.5) * shake * 14, (Math.random() - 0.5) * shake * 14);
    lift += ((info.lift || 0) - lift) * (1 - Math.exp(-dt * 4)); g.translate(0, -H * lift);                 // the menu slides the road up, clear of the song cards
    /* sky, record, meters */
    for (const [x, y, s] of stars) { g.globalAlpha = 0.2 + s * 0.5; g.fillStyle = '#dfe'; g.fillRect(x * W, y * H, 1.4, 1.4); } g.globalAlpha = 1;
    const hz = py(0, -FAR), R = Math.min(W, H) * 0.17, rx = W / 2 - cam.x * 3, ry = Math.max(R * 0.95, hz - R * 1.05); glow(rx, ry, R * (2.1 + pulse * 0.3), acc, 0.3 + pulse * 0.2);
    g.fillStyle = '#0a0f09'; g.beginPath(); g.arc(rx, ry, R, 0, 7); g.fill(); g.strokeStyle = acc; g.lineWidth = 2 + pulse * 2; g.stroke(); g.lineWidth = 1; g.globalAlpha = 0.22; for (let i = 5; i < 10; i++) { g.beginPath(); g.arc(rx, ry, R * i / 10, 0, 7); g.stroke(); } g.globalAlpha = 0.75; g.fillStyle = acc; g.beginPath(); g.arc(rx, ry, R * 0.34, 0, 7); g.fill(); g.globalAlpha = 1; g.fillStyle = '#050704'; g.beginPath(); g.arc(rx, ry, R * 0.05, 0, 7); g.fill();
    const lv = info.levels, bw = W / 34; for (let i = 0; i < 34; i++) { const c = Math.abs(i - 16.5); if (c < 5) continue; const v = lv ? lv[(i * 5) % 48] : 0.3, n = Math.round(2 + v * 9 + (i * 7 % 5)); for (let k = 0; k < n; k++) { g.fillStyle = k > 9 ? '#ff1f2e' : k > 6 ? '#ff9c1b' : '#2f8a08'; g.globalAlpha = 0.28 + pulse * 0.25; g.fillRect(i * bw + 1, hz - (k + 1) * 6, bw - 3, 4); } } g.globalAlpha = 1;
    /* the king */
    if (run.king && kingY < 0.97) { const s = R * 0.62, kx = rx + Math.sin(bp * Math.PI / 2) * R * 0.4, ky = hz - R * 1.5 + kingY * R * 3.2; g.save(); g.beginPath(); g.rect(-50, -50, W + 100, hz + 50); g.clip(); g.strokeStyle = '#b30512'; g.lineCap = 'round'; g.lineWidth = s * 0.8; g.beginPath(); g.moveTo(kx, ky); g.bezierCurveTo(kx - s * 1.6, ky + s * 1.6, kx + s * 1.8, ky + s * 2.2, rx, hz + s); g.stroke(); g.fillStyle = '#d9101f'; g.beginPath(); g.ellipse(kx, ky, s, s * 0.72, 0, 0, 7); g.fill(); g.fillStyle = '#ffd21f'; for (const q of [-1, 1]) { g.beginPath(); g.ellipse(kx + q * s * 0.42, ky - s * 0.12, s * 0.17, s * 0.2, 0, 0, 7); g.fill(); } g.beginPath(); g.moveTo(kx - s * 0.6, ky - s * 0.55); for (let i = 0; i <= 6; i++) g.lineTo(kx - s * 0.6 + i * s * 0.2, ky - s * (i % 2 ? 1.15 : 0.72)); g.lineTo(kx + s * 0.6, ky - s * 0.5); g.fill(); g.fillStyle = '#050704'; for (const q of [-1, 1]) g.fillRect(kx + q * s * 0.42 - s * 0.03, ky - s * 0.28, s * 0.06, s * 0.32); g.restore(); }
    /* road */
    const e = LW * 1.5 + 0.28; quad(-e, e, 6.6, -FAR); g.fillStyle = '#0b120a'; g.fill();
    const lx = run.x * LW; quad(lx - LW * 0.48, lx + LW * 0.48, 6, -FAR * 0.6); g.fillStyle = acc; g.globalAlpha = 0.05 + pulse * 0.05; g.fill();
    g.strokeStyle = acc; for (let k = Math.ceil(bp - 1); ; k++) { const z = -((k - bp) * L.beat) * SPEED; if (z < -FAR) break; if (z > 6) continue; g.globalAlpha = (((k % 4) + 4) % 4 ? 0.16 : 0.5) * (1 + z / FAR); g.lineWidth = 1.5; g.beginPath(); g.moveTo(px(-e, z), py(0, z)); g.lineTo(px(e, z), py(0, z)); g.stroke(); }
    for (const x of [-LW / 2, LW / 2]) { g.globalAlpha = 0.3; g.beginPath(); g.moveTo(px(x, 6.6), py(0, 6.6)); g.lineTo(px(x, -FAR), py(0, -FAR)); g.stroke(); } g.globalAlpha = 1; g.lineWidth = 4 + pulse * 3; for (const x of [-e, e]) { g.beginPath(); g.moveTo(px(x, 6.6), py(0, 6.6)); g.lineTo(px(x, -FAR), py(0, -FAR)); g.stroke(); }
    /* objects, far to near; the snake goes in between */
    const O = L.objects, tmax = t + FAR / SPEED, vis = []; for (let i = run.i0; i < O.length && O[i].t < tmax; i++) if (run.taken[i] !== 1 && run.taken[i] !== 4) vis.push(i);
    let drew = false; for (let v = vis.length - 1; v >= 0; v--) { const i = vis[v], z = -(O[i].t - t) * SPEED; if (z > 5.5) break; if (z > 0 && !drew) { snake(run, t, bp, isRage); drew = true; } thing(O[i], z, i, run, t, pulse); } if (!drew) snake(run, t, bp, isRage);
    for (const p of sparks) { p.l -= dt; p.vy -= 14 * dt; p.x += p.vx * dt; p.y = Math.max(0, p.y + p.vy * dt); if (p.l > 0) glow(px(p.x, p.z), py(p.y, p.z), ps(p.z) * 0.2, p.c, Math.min(1, p.l * 2)); } sparks = sparks.filter((p) => p.l > 0);
    if (hot > 0.05) { g.globalAlpha = hot * 0.22; g.fillStyle = '#ff1f2e'; g.fillRect(-20, -20, W + 40, H + 40); g.globalAlpha = 1; }
  }
  function thing(e, z, i, run, t, pulse) {
    const s = ps(z), x = px(e.x * LW, z), y = py(0.5 + e.y * HI, z); g.globalAlpha = Math.min(1, (z + FAR) / 14);
    if (e.k === 'orb') { const r = s * (0.38 + pulse * 0.08); glow(x, y, r * 2.3, '#8dff2b', 0.35 * g.globalAlpha); g.fillStyle = '#5fe01a'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.fillStyle = '#eaffce'; g.beginPath(); g.arc(x - r * 0.3, y - r * 0.35, r * 0.24, 0, 7); g.fill(); }
    else if (e.k === 'gem') { const r = s * (0.62 + pulse * 0.12), yy = y - s * 0.25; glow(x, yy, r * 2.2, '#9b3cff', 0.6); g.fillStyle = '#a24bff'; g.beginPath(); g.moveTo(x, yy - r); g.lineTo(x + r * 0.72, yy); g.lineTo(x, yy + r); g.lineTo(x - r * 0.72, yy); g.fill(); g.fillStyle = '#e4c4ff'; g.beginPath(); g.moveTo(x, yy - r); g.lineTo(x + r * 0.2, yy); g.lineTo(x - r * 0.72, yy); g.fill(); }
    else if (e.k === 'pip') { g.fillStyle = '#d6ff9a'; g.beginPath(); g.arc(x, y, Math.max(1, s * 0.1), 0, 7); g.fill(); }
    else if (e.k === 'fang') { const b = py(0, z); g.fillStyle = '#e0101f'; for (const [dx, h, w] of [[-0.5, 0.95, 0.24], [0.5, 1.05, 0.24], [0, 1.6, 0.34]]) { g.beginPath(); g.moveTo(x + (dx - w) * s, b); g.lineTo(x + dx * s * 1.1, b - h * s); g.lineTo(x + (dx + w) * s, b); g.fill(); g.fillStyle = '#ff2a38'; } }
    else if (e.k === 'wall') { const x0 = px(-LW * 1.6, z), x1 = px(LW * 1.6, z), yt = py(1.05, z), yb = py(0, z); g.fillStyle = 'rgba(255,31,46,.22)'; g.fillRect(x0, yt, x1 - x0, yb - yt); g.strokeStyle = '#ff1f2e'; g.lineWidth = Math.max(2, s * 0.08); g.strokeRect(x0, yt, x1 - x0, yb - yt); g.strokeStyle = '#fff'; g.lineWidth = Math.max(1, s * 0.05); g.beginPath(); for (let k = 0; k <= 26; k++) g.lineTo(x0 + (x1 - x0) * k / 26, (yt + yb) / 2 + Math.sin(k * 1.7 + t * 20) * (yb - yt) * 0.22); g.stroke(); }
    else if (e.k === 'beam' && run.king && !run.king.dead) { const lead = e.t - t; if (lead < 1.15) { g.globalAlpha = Math.max(0, Math.min(1, 1.15 - lead)) * 0.4; g.fillStyle = '#ff1f2e'; quad(e.x * LW - LW * 0.45, e.x * LW + LW * 0.45, 4, -24); g.fill(); g.globalAlpha = 1; if (lead < 0.05) { const h = s * 9; g.fillStyle = '#ff5a4a'; g.fillRect(x - s * 0.5, py(0, z) - h, s, h); g.fillStyle = '#fff'; g.fillRect(x - s * 0.15, py(0, z) - h, s * 0.3, h); } } }
    g.globalAlpha = 1;
  }
  function snake(run, t, bp, isRage) {
    if (run.over === 'down') return; trail.unshift({ t, x: run.x, y: run.y }); if (trail.length > 150) trail.length = 150;
    const len = Math.min(5.2, 1.6 + run.len * 0.2), N = 54, inv = t < run.inv && !isRage && Math.sin(t * 34) > 0.2; let k = 0; const a = inv || hot > 0.4 ? '#fff' : isRage ? '#ffc04a' : sk.a, b = isRage ? '#a34a00' : sk.b;
    const pts = []; for (let i = 0; i <= N; i++) { const d = i / N * len, tt = t - d / SPEED * 1.35; while (k < trail.length - 1 && trail[k].t > tt) k++; const p = trail[k]; pts.push([p.x * LW + Math.sin(d * 1.75 - bp * Math.PI) * 0.24 * Math.min(1, d * 0.5), 0.42 + p.y * HI, d + 0.2, 0.4 * (1 - (i / N) ** 2.6) + 0.02]); }
    glow(px(run.x * LW, 0), py(0.5 + run.y * HI, 0), ps(0) * (1.7 + (isRage ? 1 : 0)), isRage ? '#ffb02b' : '#8dff2b', 0.3);
    for (let i = N; i >= 0; i--) { const [x, y, z, r] = pts[i]; if (z > cam.z - 1.5) continue; g.fillStyle = i % 10 > 7 ? b : a; g.beginPath(); g.arc(px(x, z), py(y, z), ps(z) * r, 0, 7); g.fill(); }
    const s = ps(0), x = px(run.x * LW, 0), y = py(0.55 + run.y * HI, 0); g.fillStyle = '#ff2440'; g.fillRect(x - s * 0.03, y - s * (0.75 + 0.25 * Math.sin(bp * Math.PI * 2)), s * 0.06, s * 0.5); g.fillStyle = a; g.beginPath(); g.ellipse(x, y, s * 0.54, s * (0.46 + kick * 0.05), 0, 0, 7); g.fill();
    for (const q of [-1, 1]) { g.fillStyle = '#f6ffd0'; g.beginPath(); g.arc(x + q * s * 0.3, y - s * 0.24, s * 0.14, 0, 7); g.fill(); g.fillStyle = '#050704'; g.fillRect(x + q * s * 0.3 - s * 0.03, y - s * 0.36, s * 0.06, s * 0.2); }
    if (crown) { g.fillStyle = '#ffc04a'; g.beginPath(); g.moveTo(x - s * 0.3, y - s * 0.3); for (let i = 0; i <= 6; i++) g.lineTo(x - s * 0.3 + i * s * 0.1, y - s * (i % 2 ? 0.78 : 0.5)); g.lineTo(x + s * 0.3, y - s * 0.3); g.fill(); }
  }
  return { kind: '2d', size, frame, event, skin(id, c) { sk = SKINS[id] || SKINS.slime; crown = !!c; }, snap(run, t, info) { frame(run, t, 0.0001, info); return canvas; }, info: () => ({}), dispose() {} };
}
