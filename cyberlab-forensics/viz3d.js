/* CyberLab 3D visualisation: dependency-free, canvas 2D with its own projection (no WebGL, no libraries, CSP-safe).
 *
 *   Pure functions (tested in Node): rotate, project, icosahedron, fibonacciSphere, trigramPoints, coverage, sampleRanges, colours
 *   Renderers (browser only):        ByteMap  - the 3D byte-trigram map of a specimen
 *                                    HeroScene - the animated wireframe scene behind the navigation
 *
 * Byte map: every run of three consecutive bytes (a, b, c) becomes one point at (a, b, c) inside a 256 x 256 x 256 cube.
 * Different kinds of data leave different shapes: readable text clusters in a small region, compressed or encrypted
 * data fills the cube evenly, code and structured data form bands and planes. It is a visual hint, never proof. */
(function (root) {
'use strict';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const LIMITS = { maxPoints: 80000, budgetBytes: 8 * 1048576, chunkBytes: 131072 }; // points drawn, bytes read per specimen, and the chunk size used to sample large files

/* ---------- pure math ---------- */
function rotate(p, yaw, pitch) { // rotate about Y (yaw) then X (pitch); preserves length
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), x1 = p[0] * cy + p[2] * sy, z1 = -p[0] * sy + p[2] * cy;
  return [x1, p[1] * cp - z1 * sp, p[1] * sp + z1 * cp];
}
function project(p, dist, scale, cx, cy) { const s = dist / (dist + p[2]); return { x: cx + p[0] * scale * s, y: cy - p[1] * scale * s, s, z: p[2] }; } // larger z = farther away
function icosahedron() {
  const t = (1 + Math.sqrt(5)) / 2, raw = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]], verts = raw.map(v => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; }), edges = [];
  const d = Math.hypot(verts[0][0] - verts[1][0], verts[0][1] - verts[1][1], verts[0][2] - verts[1][2]); // adjacent vertices are exactly one edge length apart
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) if (Math.abs(Math.hypot(verts[i][0] - verts[j][0], verts[i][1] - verts[j][1], verts[i][2] - verts[j][2]) - d) < 1e-6) edges.push([i, j]);
  return { verts, edges };
}
function fibonacciSphere(n) { const out = [], ga = Math.PI * (3 - Math.sqrt(5)); for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(Math.max(0, 1 - y * y)), th = i * ga; out.push([Math.cos(th) * r, y, Math.sin(th) * r]); } return out; }

/* ---------- byte-trigram data ---------- */
/* segments: [{ bytes: Uint8Array, offset }]. Distinct triples become points; repeats raise the count. Memory is bounded by maxPoints.
 * The whole input is sampled (with an irregular stride), so the map reflects the entire file and not just its first part. */
function trigramPoints(segments, opts) {
  opts = opts || {}; const maxPoints = opts.maxPoints || LIMITS.maxPoints, maxVisits = opts.maxVisits || maxPoints, size = Math.max(1, opts.size || 1);
  let total = 0; for (const s of segments) total += Math.max(0, s.bytes.length - 2); const stride = Math.max(1, Math.ceil(total / maxVisits));
  const index = new Map(), xs = [], ys = [], zs = [], counts = [], pos = [], offs = []; let visited = 0, dropped = 0, maxCount = 1, rng = 12345;
  const jitter = () => 1 + (rng = (rng * 1103515245 + 12345) & 0x7fffffff) % (2 * stride - 1); // average step = stride, but irregular so periodic data cannot alias with it
  for (const seg of segments) {
    const b = seg.bytes, last = b.length - 2;
    for (let i = 0; i < last; i += stride === 1 ? 1 : jitter()) {
      visited++; const key = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2]; let k = index.get(key);
      if (k === undefined) { if (xs.length >= maxPoints) { dropped++; continue; } k = xs.length; index.set(key, k); xs.push(b[i]); ys.push(b[i + 1]); zs.push(b[i + 2]); counts.push(1); offs.push(seg.offset + i); pos.push(clamp((seg.offset + i) / size, 0, 1)); }
      else { if (counts[k] < 65535) counts[k]++; if (counts[k] > maxCount) maxCount = counts[k]; }
    }
  }
  return { n: xs.length, x: Uint8Array.from(xs), y: Uint8Array.from(ys), z: Uint8Array.from(zs), count: Uint16Array.from(counts), pos: Float32Array.from(pos), off: Uint32Array.from(offs), visited, dropped, maxCount, totalTriples: total, stride, sampled: !!opts.sampled };
}
/* ---------- shared view maths: the renderer and the click-picker both use projectTriple, so they can never disagree ---------- */
const CAM = 4.6;
function viewMatrix(yaw, pitch, zoom, W, H) { return { cyw: Math.cos(yaw), syw: Math.sin(yaw), cp: Math.cos(pitch), sp: Math.sin(pitch), sc: Math.min(W, H) * 0.27 * zoom, cx: W / 2, cy: H / 2, D: CAM }; }
function projectTriple(m, bx, by, bz, out) { // byte values 0..255 -> screen x, y, depth (larger = farther), perspective scale
  const x = (bx - 127.5) / 127.5, y = (by - 127.5) / 127.5, z = (bz - 127.5) / 127.5, x1 = x * m.cyw + z * m.syw, z1 = -x * m.syw + z * m.cyw, y2 = y * m.cp - z1 * m.sp, z2 = y * m.sp + z1 * m.cp, s = m.D / (m.D + z2);
  out[0] = m.cx + x1 * m.sc * s; out[1] = m.cy - y2 * m.sc * s; out[2] = z2; out[3] = s; return out;
}
/* The point closest to (px, py) on screen within `radius`; ties go to the nearer point. -1 when nothing is close enough. */
function pickPoint(pts, m, px, py, radius) {
  if (!pts || !pts.n) return -1; const o = [0, 0, 0, 0], r2 = radius * radius; let best = -1, bd = Infinity, bz = Infinity;
  for (let i = 0; i < pts.n; i++) {
    projectTriple(m, pts.x[i], pts.y[i], pts.z[i], o); const dx = o[0] - px, dy = o[1] - py, d = dx * dx + dy * dy; if (d > r2) continue;
    if (d < bd - 1 || (d <= bd + 1 && o[2] < bz)) { best = i; bd = Math.min(bd, d); bz = o[2]; } // closest wins; within a pixel of a tie, the nearer point wins
  }
  return best;
}
const hex2 = v => v.toString(16).toUpperCase().padStart(2, '0'), asciiOf = (...b) => b.map(v => v >= 32 && v <= 126 ? String.fromCharCode(v) : '.').join('');
function describeTriple(pts, i) { return { index: i, bytes: [pts.x[i], pts.y[i], pts.z[i]], hex: [pts.x[i], pts.y[i], pts.z[i]].map(hex2).join(' '), ascii: asciiOf(pts.x[i], pts.y[i], pts.z[i]), count: pts.count[i], offset: pts.off[i] }; }
/* The k most repeated triples (ties: earliest in the file first). Gives a keyboard-friendly way to explore the map. */
function topTriples(pts, k) { const idx = Array.from({ length: pts.n }, (_, i) => i).sort((a, b) => (pts.count[b] - pts.count[a]) || (pts.off[a] - pts.off[b])); return idx.slice(0, k).map(i => describeTriple(pts, i)); }

/* How much of a coarse 16x16x16 grid the points occupy, compared with what random data of the same size would occupy. */
function coverage(pts) {
  const cells = new Set(); for (let i = 0; i < pts.n; i++) cells.add(((pts.x[i] >> 4) << 8) | ((pts.y[i] >> 4) << 4) | (pts.z[i] >> 4));
  const fraction = cells.size / 4096, expected = 1 - Math.pow(1 - 1 / 4096, pts.visited), ratio = expected > 0 ? fraction / expected : 0;
  const verdict = pts.visited < 256 ? 'tiny' : ratio >= 0.85 ? 'broad' : ratio >= 0.35 ? 'mixed' : 'concentrated';
  return { cells: cells.size, fraction, expected, ratio, verdict };
}
const VERDICT_TEXT = {
  broad: 'Broad, even coverage. This is consistent with compressed, encrypted or random data. It is a visual hint only and not proof of anything.',
  mixed: 'Mixed structure. This is typical of code, formatted data, or partly compressed content.',
  concentrated: 'Concentrated in a small part of the cube. This is typical of readable text, sparse data or highly repetitive content.',
  tiny: 'Too few byte triples to judge the shape.'
};
/* Which parts of a large file to read: the whole file when it fits the budget, otherwise evenly spaced chunks including the first and last bytes. */
function sampleRanges(size, budget, chunk) {
  budget = budget || LIMITS.budgetBytes; chunk = chunk || LIMITS.chunkBytes; if (size <= budget) return size > 0 ? [{ start: 0, len: size }] : [];
  const k = Math.max(2, Math.floor(budget / chunk)), step = (size - chunk) / (k - 1), out = []; for (let i = 0; i < k; i++) out.push({ start: Math.round(i * step), len: chunk }); return out;
}
const lerp = (a, b, t) => a + (b - a) * t;
function gradient(stops, t) { t = clamp(t, 0, 1) * (stops.length - 1); const i = Math.min(stops.length - 2, Math.floor(t)), f = t - i, a = stops[i], b = stops[i + 1]; return [Math.round(lerp(a[0], b[0], f)), Math.round(lerp(a[1], b[1], f)), Math.round(lerp(a[2], b[2], f))]; }
const POS_STOPS = [[112, 224, 191], [120, 170, 255], [200, 140, 255], [255, 150, 170]], DEN_STOPS = [[70, 110, 170], [112, 224, 191], [255, 214, 120], [255, 255, 255]];
const positionColor = t => gradient(POS_STOPS, t), densityColor = t => gradient(DEN_STOPS, t);
const TIER_RGB = { idle: [112, 224, 191], scan: [130, 185, 255], none: [112, 224, 191], low: [112, 224, 191], moderate: [240, 185, 90], elevated: [255, 140, 80], high: [255, 110, 125] };

/* ---------- renderers (browser only) ---------- */
const dprOf = () => Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
function sizeCanvas(c) { const d = dprOf(), w = Math.max(1, Math.round(c.clientWidth * d)), h = Math.max(1, Math.round(c.clientHeight * d)); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; return true; } return false; }
function watchVisibility(self) { // pause drawing when the canvas is off-screen or the tab is hidden
  if (typeof IntersectionObserver !== 'undefined') { self.io = new IntersectionObserver(es => { self.visible = es[es.length - 1].isIntersecting; if (self.visible) self.kick(); }); self.io.observe(self.c); }
  self.onVis = () => { if (!document.hidden) self.kick(); }; document.addEventListener('visibilitychange', self.onVis);
}

class ByteMap {
  constructor(canvas, opts) {
    opts = opts || {}; this.c = canvas; this.ctx = canvas.getContext('2d', { willReadFrequently: true }); /* pixels are written from JS every frame: keeping this canvas on the CPU avoids a costly GPU round trip */ this.onChange = opts.onChange || null; this.onPick = opts.onPick || null; this.sel = -1; this.down = null; this.animated = opts.animated !== false;
    Object.assign(this, { yaw: opts.yaw !== undefined ? opts.yaw : 0.7, pitch: opts.pitch !== undefined ? opts.pitch : 0.45, zoom: opts.zoom || 1, auto: opts.auto !== false, mode: opts.mode || 'position', pts: null, img: null, stride: 1, ema: 0, settle: 0, raf: 0, visible: true, drag: null, last: 0, dpr: 1 });
    this._down = e => { this.c.focus({ preventScroll: true }); try { this.c.setPointerCapture(e.pointerId); } catch (x) { /* synthetic events */ } this.drag = { x: e.clientX, y: e.clientY }; this.down = { x: e.clientX, y: e.clientY }; this.c.classList.add('grabbing'); };
    this._move = e => { if (!this.drag) return; this.yaw += (e.clientX - this.drag.x) * 0.008; this.pitch = clamp(this.pitch + (e.clientY - this.drag.y) * 0.008, -1.5, 1.5); this.drag = { x: e.clientX, y: e.clientY }; this.changed(); this.kick(); };
    this._up = e => { this.drag = null; this.c.classList.remove('grabbing'); const d = this.down; this.down = null; if (e && e.type === 'pointerup' && d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) this.pickAt(e.clientX, e.clientY); }; // a press that barely moves is a click, not a drag
    this._wheel = e => { if (document.activeElement !== this.c) return; e.preventDefault(); this.zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1); }; // wheel only zooms while the map has focus, so page scrolling is never trapped
    this._key = e => { const m = { ArrowLeft: () => this.rotateBy(-0.12, 0), ArrowRight: () => this.rotateBy(0.12, 0), ArrowUp: () => this.rotateBy(0, -0.12), ArrowDown: () => this.rotateBy(0, 0.12), '+': () => this.zoomBy(1.15), '=': () => this.zoomBy(1.15), '-': () => this.zoomBy(1 / 1.15), '0': () => this.reset(), ' ': () => this.setAuto(!this.auto) }[e.key]; if (m) { e.preventDefault(); m(); } };
    this.c.addEventListener('pointerdown', this._down); this.c.addEventListener('pointermove', this._move); this.c.addEventListener('pointerup', this._up); this.c.addEventListener('pointercancel', this._up); this.c.addEventListener('wheel', this._wheel, { passive: false }); this.c.addEventListener('keydown', this._key);
    this._rs = () => { sizeCanvas(this.c); this.img = null; this.dpr = dprOf(); this.kick(); }; window.addEventListener('resize', this._rs); watchVisibility(this); this.resize();
  }
  changed() { if (this.onChange) this.onChange({ yaw: this.yaw, pitch: this.pitch, zoom: this.zoom, mode: this.mode, auto: this.auto }); }
  resize() { sizeCanvas(this.c); this.dpr = dprOf(); this.img = null; this.kick(); }
  setPoints(p) { this.pts = p; this.sel = -1; this.prepare(); this.kick(); }
  select(i) { this.sel = i >= 0 && this.pts && i < this.pts.n ? i : -1; this.kick(); }
  pickAt(clientX, clientY) { const r = this.c.getBoundingClientRect(); if (!r.width || !this.pts) return -1; const k = this.c.width / r.width, m = viewMatrix(this.yaw, this.pitch, this.zoom, this.c.width, this.c.height), i = pickPoint(this.pts, m, (clientX - r.left) * k, (clientY - r.top) * k, 14 * this.dpr); this.select(i); if (this.onPick) this.onPick(i); return i; }
  setMode(m) { this.mode = m; this.prepare(); this.changed(); this.kick(); }
  setAuto(a) { this.auto = !!a; this.changed(); this.kick(); }
  setAnimated(a) { this.animated = !!a; this.kick(); }
  rotateBy(dy, dp) { this.yaw += dy; this.pitch = clamp(this.pitch + dp, -1.5, 1.5); this.changed(); this.kick(); }
  zoomBy(f) { this.zoom = clamp(this.zoom * f, 0.5, 3); this.changed(); this.kick(); }
  reset() { this.yaw = 0.7; this.pitch = 0.45; this.zoom = 1; this.changed(); this.kick(); }
  prepare() { // everything that does not change from frame to frame is computed once per data set / colour mode
    const p = this.pts; if (!p) { this.fx = null; return; } const n = p.n, fx = new Float32Array(n), fy = new Float32Array(n), fz = new Float32Array(n), cr = new Float32Array(n), cg = new Float32Array(n), cb = new Float32Array(n), lm = Math.log(1 + p.maxCount);
    for (let i = 0; i < n; i++) { const w = Math.log(1 + p.count[i]) / lm, c = this.mode === 'density' ? densityColor(w) : positionColor(p.pos[i]), k = 0.4 + 0.6 * w; fx[i] = (p.x[i] - 127.5) / 127.5; fy[i] = (p.y[i] - 127.5) / 127.5; fz[i] = (p.z[i] - 127.5) / 127.5; cr[i] = c[0] * k; cg[i] = c[1] * k; cb[i] = c[2] * k; }
    Object.assign(this, { fx, fy, fz, cr, cg, cb });
  }
  get running() { return this.auto && this.animated && this.visible && !document.hidden && !!this.pts; }
  kick() { if (!this.raf) this.raf = requestAnimationFrame(t => { this.raf = 0; this.frame(t); }); }
  frame(t) {
    const moving = (this.running && !this.drag) || !!this.drag;
    if (this.running && !this.drag) { const dt = this.last ? Math.min(0.1, (t - this.last) / 1000) : 0; this.yaw += dt * 0.28; }
    this.last = this.running ? t : 0;
    if (this.visible) {
      const t0 = performance.now(); this.render(moving && this.pts && this.pts.n > 20000 ? this.stride : 1); const ms = performance.now() - t0;
      if (moving) { this.ema = this.ema ? this.ema * 0.8 + ms * 0.2 : ms; if (this.ema > 22 && this.stride < 4) { this.stride++; this.ema = 0; } else if (this.ema && this.ema < 9 && this.stride > 1) { this.stride--; this.ema = 0; } // keep motion smooth: draw fewer points while moving if frames are slow
        clearTimeout(this.settle); this.settle = setTimeout(() => { this.settle = 0; if (this.visible) this.render(1); }, 160); } // a full-detail frame once motion stops
    }
    if (this.running) this.kick();
  }
  stop() { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; this.last = 0; }
  render(step) {
    step = step || 1; const c = this.c, ctx = this.ctx, W = c.width, H = c.height; if (!W || !H) return; ctx.clearRect(0, 0, W, H);
    const m = viewMatrix(this.yaw, this.pitch, this.zoom, W, H), D = m.D, sc = m.sc, cx = m.cx, cy = m.cy, d = this.dpr;
    if (this.pts && this.pts.n && this.fx) {
      if (!this.img || this.img.width !== W || this.img.height !== H) this.img = ctx.createImageData(W, H);
      const px = this.img.data, n = this.pts.n, fx = this.fx, fy = this.fy, fz = this.fz, cr = this.cr, cg = this.cg, cb = this.cb, ne = n / step, unit = Math.round(d), blk = (ne < 3000 ? 4 : ne < 20000 ? 3 : ne < 45000 ? 2 : 1) * unit, gain = clamp(34000 / ne, 0.3, 1.1) * 0.95 * (blk === unit ? 5.4 : ne < 20000 ? 1.4 : 1), cyw = m.cyw, syw = m.syw, cp = m.cp, sp = m.sp, lim = W - blk, limY = H - blk;
      px.fill(0); // dense clouds use 1-pixel dots (a quarter of the writes) with the brightness compensated; sparse ones use bigger dots so they stay visible
      for (let i = 0; i < n; i += step) {
        const x = fx[i], z = fz[i], z1 = -x * syw + z * cyw, z2 = fy[i] * sp + z1 * cp, s = D / (D + z2), sx = (cx + (x * cyw + z * syw) * sc * s) | 0, sy = (cy - (fy[i] * cp - z1 * sp) * sc * s) | 0; if (sx < 0 || sy < 0 || sx >= lim || sy >= limY) continue;
        let sh = 0.5 - z2 * 0.2778; sh = 0.3 + 0.7 * (sh < 0 ? 0 : sh > 1 ? 1 : sh); const v = gain * sh, r = (cr[i] * v) | 0, g = (cg[i] * v) | 0, b = (cb[i] * v) | 0, a = r > g ? (r > b ? r : b) : (g > b ? g : b);
        for (let dy = 0; dy < blk; dy++) { let k = ((sy + dy) * W + sx) * 4; for (let dx = 0; dx < blk; dx++, k += 4) { px[k] += r; px[k + 1] += g; px[k + 2] += b; if (px[k + 3] < a) px[k + 3] = a; } }
      }
      ctx.putImageData(this.img, 0, 0);
    }
    this.drawCube(ctx, W, H, sc, cx, cy, D); this.drawSelection(ctx, m);
  }
  drawSelection(ctx, m) { // a ring and crosshair on the selected triple, with its bytes as a label
    if (this.sel < 0 || !this.pts || this.sel >= this.pts.n) return; const d = this.dpr, p = this.pts, o = projectTriple(m, p.x[this.sel], p.y[this.sel], p.z[this.sel], [0, 0, 0, 0]), r = 9 * d;
    ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 1.6 * d; ctx.beginPath(); ctx.arc(o[0], o[1], r, 0, 6.2832); ctx.stroke(); ctx.strokeStyle = 'rgba(112,224,191,.7)'; ctx.lineWidth = d; ctx.beginPath(); ctx.moveTo(o[0] - r * 2, o[1]); ctx.lineTo(o[0] - r * 1.3, o[1]); ctx.moveTo(o[0] + r * 1.3, o[1]); ctx.lineTo(o[0] + r * 2, o[1]); ctx.moveTo(o[0], o[1] - r * 2); ctx.lineTo(o[0], o[1] - r * 1.3); ctx.moveTo(o[0], o[1] + r * 1.3); ctx.lineTo(o[0], o[1] + r * 2); ctx.stroke();
    ctx.font = Math.round(11 * d) + 'px ui-monospace,Menlo,Consolas,monospace'; ctx.fillStyle = '#ffffff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillText(describeTriple(p, this.sel).hex, o[0] + r * 2.2, o[1] - r * 0.4); ctx.restore();
  }
  drawCube(ctx, W, H, sc, cx, cy, D) {
    const rot = p => rotate(p, this.yaw, this.pitch), C = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map(p => project(rot(p), D, sc, cx, cy)), d = this.dpr;
    const E = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]; ctx.lineWidth = Math.max(1, d * 0.9); ctx.lineCap = 'round';
    for (const [a, b] of E) { const depth = clamp(1 - ((C[a].z + C[b].z) / 2 + 1.8) / 3.6, 0, 1); ctx.strokeStyle = 'rgba(140,190,200,' + (0.1 + 0.28 * depth).toFixed(3) + ')'; ctx.beginPath(); ctx.moveTo(C[a].x, C[a].y); ctx.lineTo(C[b].x, C[b].y); ctx.stroke(); }
    if (W > 320 * d) { // axis labels at the three edges leaving the (0,0,0) corner
      ctx.font = Math.round(10 * d) + 'px ui-monospace,Menlo,Consolas,monospace'; ctx.fillStyle = 'rgba(150,200,205,.75)'; ctx.textBaseline = 'middle';
      const lab = (pt, text) => { let vx = pt.x - cx, vy = pt.y - cy; const l = Math.hypot(vx, vy) || 1; vx /= l; vy /= l; ctx.textAlign = vx < -0.2 ? 'right' : vx > 0.2 ? 'left' : 'center'; ctx.fillText(text, pt.x + vx * 14 * d, pt.y + vy * 14 * d); }; // labels sit outside the cube, away from the points
      lab(C[0], '0'); lab(C[1], 'byte n \u2192 255'); lab(C[3], 'byte n+1 \u2192 255'); lab(C[4], 'byte n+2 \u2192 255');
    }
  }
  toBlob(cb) { const o = document.createElement('canvas'); o.width = this.c.width; o.height = this.c.height; const x = o.getContext('2d'); x.fillStyle = '#070b11'; x.fillRect(0, 0, o.width, o.height); x.drawImage(this.c, 0, 0); o.toBlob(cb, 'image/png'); }
  destroy() { this.stop(); clearTimeout(this.settle); window.removeEventListener('resize', this._rs); document.removeEventListener('visibilitychange', this.onVis); if (this.io) this.io.disconnect(); for (const [ev, fn] of [['pointerdown', this._down], ['pointermove', this._move], ['pointerup', this._up], ['pointercancel', this._up], ['wheel', this._wheel], ['keydown', this._key]]) this.c.removeEventListener(ev, fn); }
}

class HeroScene {
  constructor(canvas, opts) {
    opts = opts || {}; this.c = canvas; this.ctx = canvas.getContext('2d'); this.ico = icosahedron(); this.dots = fibonacciSphere(110); this.animated = opts.animated !== false;
    Object.assign(this, { yaw: 0.4, pitch: 0.35, px: 0, py: 0, tx: 0, ty: 0, t: 0, last: 0, raf: 0, visible: true, mood: 'idle', scanning: false, rgb: TIER_RGB.idle.slice(), speed: 1 });
    this._ptr = e => { const w = window.innerWidth || 1, h = window.innerHeight || 1; this.tx = (e.clientX / w - 0.5) * 2; this.ty = (e.clientY / h - 0.5) * 2; if (!this.running) this.kick(); };
    window.addEventListener('pointermove', this._ptr, { passive: true }); this._rs = () => { sizeCanvas(this.c); this.kick(); }; window.addEventListener('resize', this._rs); watchVisibility(this); sizeCanvas(this.c);
  }
  setMood(m) { this.mood = TIER_RGB[m] ? m : 'idle'; this.kick(); }
  setScanning(s) { this.scanning = !!s; this.kick(); }
  setAnimated(a) { this.animated = !!a; this.last = 0; this.kick(); }
  get running() { return this.animated && this.visible && !document.hidden; }
  kick() { if (!this.raf) this.raf = requestAnimationFrame(t => { this.raf = 0; this.frame(t); }); }
  stop() { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; this.last = 0; }
  frame(t) {
    const dt = this.last ? Math.min(0.1, (t - this.last) / 1000) : 0.016; this.last = this.running ? t : 0;
    const target = TIER_RGB[this.scanning ? 'scan' : this.mood]; for (let i = 0; i < 3; i++) this.rgb[i] += (target[i] - this.rgb[i]) * Math.min(1, dt * 4); // colours ease towards the current mood
    const want = this.scanning ? 3.2 : 1; this.speed += (want - this.speed) * Math.min(1, dt * 3);
    if (this.animated) { this.t += dt; this.yaw += dt * 0.32 * this.speed; this.pitch = 0.35 + Math.sin(this.t * 0.4) * 0.12; }
    this.px += (this.tx - this.px) * Math.min(1, dt * 5); this.py += (this.ty - this.py) * Math.min(1, dt * 5); if (this.visible) this.render(); if (this.running) this.kick();
  }
  render() {
    const c = this.c, ctx = this.ctx, W = c.width, H = c.height; if (!W || !H) return; ctx.clearRect(0, 0, W, H);
    const d = dprOf(), R = Math.min(W, H) * 0.3, cx = W / 2, cy = H / 2, yaw = this.yaw + this.px * 0.45, pitch = this.pitch + this.py * 0.3, D = 3.6, rgb = this.rgb.map(Math.round), col = a => 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + clamp(a, 0, 1).toFixed(3) + ')';
    ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
    for (const p of this.dots) { const q = project(rotate(p, -yaw * 0.6, pitch * 0.8), D, R * 1.45, cx, cy), depth = clamp(1 - (q.z + 1) / 2, 0, 1); ctx.fillStyle = col(0.05 + 0.2 * depth); ctx.fillRect(q.x, q.y, d * (0.8 + depth), d * (0.8 + depth)); }
    const V = this.ico.verts.map(v => project(rotate(v, yaw, pitch), D, R, cx, cy)); ctx.lineWidth = Math.max(1, d);
    for (const [a, b] of this.ico.edges) { const depth = clamp(1 - ((V[a].z + V[b].z) / 2 + 1) / 2, 0, 1); ctx.strokeStyle = col(0.1 + 0.5 * depth); ctx.beginPath(); ctx.moveTo(V[a].x, V[a].y); ctx.lineTo(V[b].x, V[b].y); ctx.stroke(); }
    const sweep = this.scanning ? Math.sin(this.t * 2.4) : 2;
    for (const v of V) { const depth = clamp(1 - (v.z + 1) / 2, 0, 1), hit = this.scanning && Math.abs((cy - v.y) / R - sweep) < 0.22, r = d * (1.8 + 2.6 * depth) * (hit ? 1.9 : 1); ctx.fillStyle = col((0.35 + 0.65 * depth) * (hit ? 1 : 0.8)); ctx.beginPath(); ctx.arc(v.x, v.y, r, 0, 6.2832); ctx.fill(); ctx.fillStyle = col(0.08 + (hit ? 0.2 : 0)); ctx.beginPath(); ctx.arc(v.x, v.y, r * 3.2, 0, 6.2832); ctx.fill(); }
    for (let i = 0; i < 56; i++) { const a = i / 56 * 6.2832 + this.t * 0.6 * this.speed, q = project(rotate([Math.cos(a) * 1.35, Math.sin(a * 3) * 0.12, Math.sin(a) * 1.35], yaw * 0.5, pitch + 0.5), D, R, cx, cy), depth = clamp(1 - (q.z + 1.6) / 3.2, 0, 1); ctx.fillStyle = col(0.12 + 0.5 * depth); ctx.fillRect(q.x, q.y, d * (1 + depth * 1.4), d * (1 + depth * 1.4)); }
    if (this.scanning) { const y = cy - sweep * R; const g = ctx.createLinearGradient(cx - R * 1.3, y, cx + R * 1.3, y); g.addColorStop(0, col(0)); g.addColorStop(0.5, col(0.55)); g.addColorStop(1, col(0)); ctx.fillStyle = g; ctx.fillRect(cx - R * 1.3, y - d, R * 2.6, d * 2); }
    ctx.globalCompositeOperation = 'source-over';
  }
  destroy() { this.stop(); window.removeEventListener('pointermove', this._ptr); window.removeEventListener('resize', this._rs); document.removeEventListener('visibilitychange', this.onVis); if (this.io) this.io.disconnect(); }
}

const api = { LIMITS, viewMatrix, projectTriple, pickPoint, describeTriple, topTriples, rotate, project, icosahedron, fibonacciSphere, trigramPoints, coverage, sampleRanges, positionColor, densityColor, gradient, clamp, VERDICT_TEXT, TIER_RGB, ByteMap, HeroScene };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CyberLabViz = api;
})(typeof window !== 'undefined' ? window : globalThis);
