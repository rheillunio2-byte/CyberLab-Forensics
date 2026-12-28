'use strict';
const V = require('../viz3d.js'), { assert, T, test, done } = require('./helpers.js');
/* mulberry32: a real PRNG with exact 32-bit arithmetic (a naive LCG overflows JS's exact integer range and collapses into a short cycle) */
const rnd = n => { let a = 7; return Uint8Array.from({ length: n }, () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) & 255; }); };
const english = n => T('The quick brown fox jumps over the lazy dog while reading a long plain text document about nothing in particular. '.repeat(Math.ceil(n / 110))).subarray(0, n);
const seg = b => [{ bytes: b, offset: 0 }];
(async () => {
  await test('rotate preserves length, is the identity at zero, and the two axes behave', () => {
    const p = [0.3, -0.7, 0.5], q = V.rotate(p, 1.1, -0.4); assert.ok(Math.abs(Math.hypot(...q) - Math.hypot(...p)) < 1e-12); assert.deepStrictEqual(V.rotate(p, 0, 0), p);
    const y = V.rotate([1, 0, 0], Math.PI / 2, 0); assert.ok(Math.abs(y[0]) < 1e-12 && Math.abs(y[2] + 1) < 1e-12, 'yaw 90deg maps +x to -z'); const x = V.rotate([0, 1, 0], 0, Math.PI / 2); assert.ok(Math.abs(x[1]) < 1e-12 && Math.abs(x[2] - 1) < 1e-12, 'pitch 90deg maps +y to +z');
  });
  await test('project: nearer points are drawn larger and the centre stays at the centre', () => {
    const near = V.project([0.5, 0, -1], 3.4, 100, 200, 150), far = V.project([0.5, 0, 1], 3.4, 100, 200, 150); assert.ok(near.s > far.s && near.x - 200 > far.x - 200); const c = V.project([0, 0, 0], 3.4, 100, 200, 150); assert.deepStrictEqual([c.x, c.y], [200, 150]); assert.ok(V.project([0, 1, 0], 3.4, 100, 200, 150).y < 150, 'up is up on screen');
  });
  await test('icosahedron: 12 unit vertices, 30 equal edges, 5 edges per vertex', () => {
    const { verts, edges } = V.icosahedron(); assert.strictEqual(verts.length, 12); assert.strictEqual(edges.length, 30); verts.forEach(v => assert.ok(Math.abs(Math.hypot(...v) - 1) < 1e-9));
    const len = edges.map(([a, b]) => Math.hypot(verts[a][0] - verts[b][0], verts[a][1] - verts[b][1], verts[a][2] - verts[b][2])); assert.ok(Math.max(...len) - Math.min(...len) < 1e-9); const deg = Array(12).fill(0); edges.forEach(([a, b]) => { deg[a]++; deg[b]++; }); assert.ok(deg.every(x => x === 5));
  });
  await test('fibonacciSphere: points lie on the unit sphere and are spread out', () => {
    const pts = V.fibonacciSphere(200); assert.strictEqual(pts.length, 200); pts.forEach(p => assert.ok(Math.abs(Math.hypot(...p) - 1) < 1e-9)); const cz = pts.reduce((a, p) => a + p[2], 0) / 200; assert.ok(Math.abs(cz) < 0.05, 'centred');
  });
  await test('trigramPoints: coordinates are the actual byte triples and counts add up', () => {
    const p = V.trigramPoints(seg(Uint8Array.from([1, 2, 3, 1, 2, 3, 1, 2, 3, 9])), { size: 10 }); assert.strictEqual(p.visited, 8); const found = []; for (let i = 0; i < p.n; i++) found.push([p.x[i], p.y[i], p.z[i], p.count[i]].join());
    assert.ok(found.includes('1,2,3,3') && found.includes('2,3,1,2') && found.includes('3,1,2,2') && found.includes('2,3,9,1') && found.length === 4); assert.strictEqual([...p.count].reduce((a, b) => a + b, 0), p.visited);
  });
  await test('trigramPoints: deterministic, bounded values, positions inside 0..1, first occurrence wins', () => {
    const b = rnd(5000), a1 = V.trigramPoints(seg(b), { size: 5000 }), a2 = V.trigramPoints(seg(b), { size: 5000 }); assert.deepStrictEqual([...a1.x], [...a2.x]); assert.deepStrictEqual([...a1.count], [...a2.count]); assert.ok([...a1.pos].every(v => v >= 0 && v <= 1)); assert.strictEqual(a1.pos[0], 0);
  });
  await test('trigramPoints: the point cap bounds memory but counts of known points keep rising and drops are reported', () => {
    const p = V.trigramPoints(seg(rnd(60000)), { maxPoints: 1000, maxVisits: 6000, size: 60000 }); assert.strictEqual(p.n, 1000); assert.ok(p.dropped > 0); assert.strictEqual(p.visited, p.n + p.dropped + ([...p.count].reduce((a, b) => a + b, 0) - p.n));
  });
  await test('trigramPoints: large inputs are strided so work stays bounded, and tiny or empty inputs are safe', () => {
    const p = V.trigramPoints(seg(rnd(400000)), { maxVisits: 50000, size: 400000 }); assert.ok(p.stride >= 8 && p.visited <= 50000 * 1.1 && p.visited >= 50000 * 0.9, 'visited ' + p.visited); for (const b of [new Uint8Array(0), Uint8Array.from([1]), Uint8Array.from([1, 2])]) { const q = V.trigramPoints(seg(b), { size: 1 }); assert.strictEqual(q.n, 0); assert.strictEqual(V.coverage(q).verdict, 'tiny'); }
  });
  await test('the test PRNG really is random (guards the other tests): nearly every byte triple is distinct', () => { const b = rnd(100000), s = new Set(); for (let i = 0; i < b.length - 2; i++) s.add((b[i] << 16) | (b[i + 1] << 8) | b[i + 2]); assert.ok(s.size > 99000, 'distinct ' + s.size); });
  await test('trigramPoints: the whole file is represented, not just the start (regression: the point cap used to hide the rest)', () => {
    const p = V.trigramPoints(seg(rnd(600000)), { size: 600000 }); const late = [...p.pos].filter(v => v > 0.75).length, early = [...p.pos].filter(v => v < 0.25).length; assert.ok(late > p.n * 0.15, 'late share ' + late / p.n); assert.ok(early > p.n * 0.15); assert.ok(Math.max(...p.pos) > 0.95);
  });
  await test('trigramPoints: irregular stride does not alias with periodic data (4-byte records still show all four phases)', () => {
    const b = new Uint8Array(400000); for (let i = 0; i < b.length; i++) b[i] = [10, 20, 30, 40][i % 4]; const p = V.trigramPoints(seg(b), { size: 400000, maxVisits: 20000 }); assert.ok(p.stride > 4); assert.strictEqual(p.n, 4, 'all four phases of the repeating pattern must be seen');
  });
  await test('trigramPoints: multiple segments keep their own file offsets', () => {
    const p = V.trigramPoints([{ bytes: Uint8Array.from([5, 5, 5, 5]), offset: 0 }, { bytes: Uint8Array.from([9, 8, 7, 6]), offset: 900 }], { size: 1000 }); const i = [...p.x].findIndex((x, k) => x === 9 && p.y[k] === 8); assert.ok(Math.abs(p.pos[i] - 0.9) < 1e-6);
  });
  await test('projectTriple agrees with rotate + project (one projection for drawing and picking)', () => {
    const m = V.viewMatrix(0.9, -0.3, 1.4, 800, 500), o = [0, 0, 0, 0];
    for (const [bx, by, bz] of [[0, 0, 0], [255, 255, 255], [10, 200, 90], [127, 128, 255]]) { V.projectTriple(m, bx, by, bz, o); const q = V.project(V.rotate([(bx - 127.5) / 127.5, (by - 127.5) / 127.5, (bz - 127.5) / 127.5], 0.9, -0.3), m.D, m.sc, m.cx, m.cy); assert.ok(Math.abs(o[0] - q.x) < 1e-9 && Math.abs(o[1] - q.y) < 1e-9 && Math.abs(o[2] - q.z) < 1e-9); }
    V.projectTriple(m, 127.5, 127.5, 127.5, o); assert.ok(Math.abs(o[0] - 400) < 1e-9 && Math.abs(o[1] - 250) < 1e-9, 'the cube centre is the screen centre');
  });
  await test('trigramPoints: every stored offset really holds that byte triple (ASCII data, strided data, several segments)', () => {
    const a = rnd(20000), b = english(5000), segs = [{ bytes: a, offset: 100 }, { bytes: b, offset: 90000 }], all = new Uint8Array(100000); all.set(a, 100); all.set(b, 90000);
    for (const opts of [{ size: 100000 }, { size: 100000, maxVisits: 3000 }]) { const p = V.trigramPoints(segs, opts); assert.ok(p.n > 0); for (let i = 0; i < p.n; i++) { const o = p.off[i]; assert.deepStrictEqual([all[o], all[o + 1], all[o + 2]], [p.x[i], p.y[i], p.z[i]], 'offset ' + o); assert.ok(Math.abs(p.pos[i] - o / 100000) < 1e-5); } }
  });
  await test('describeTriple and topTriples: readable hex and ASCII, counts, order, ties by earliest offset, k larger than the data', () => {
    const p = V.trigramPoints(seg(T('ABCABCABCxyz')), { size: 12 }), top = V.topTriples(p, 3); assert.strictEqual(top[0].count, 3); assert.strictEqual(top[0].hex, '41 42 43'); assert.strictEqual(top[0].ascii, 'ABC'); assert.strictEqual(top[0].offset, 0);
    assert.ok(top[1].count >= top[2].count); assert.strictEqual(V.topTriples(p, 999).length, p.n); assert.deepStrictEqual(V.topTriples({ n: 0, x: [], y: [], z: [], count: [], off: [] }, 5), []);
    const tie = V.topTriples(V.trigramPoints(seg(Uint8Array.from([9, 9, 9, 1, 2, 3, 1, 2, 3, 9, 9, 9])), { size: 12 }), 2); assert.ok(tie[0].offset <= tie[1].offset || tie[0].count > tie[1].count);
    assert.strictEqual(V.describeTriple(V.trigramPoints(seg(Uint8Array.from([0, 7, 255, 65])), { size: 4 }), 0).ascii, '...');
  });
  await test('pickPoint: exact hit, nearest within the radius, nothing when too far, nearer point wins a tie, empty data', () => {
    const p = V.trigramPoints(seg(Uint8Array.from([10, 10, 10, 200, 200, 200, 10, 200, 100])), { size: 9 }), m = V.viewMatrix(0.6, 0.4, 1, 600, 400), o = [0, 0, 0, 0];
    for (let i = 0; i < p.n; i++) { V.projectTriple(m, p.x[i], p.y[i], p.z[i], o); assert.strictEqual(V.pickPoint(p, m, o[0], o[1], 10), i, 'exact hit ' + i); assert.strictEqual(V.pickPoint(p, m, o[0] + 4, o[1] - 3, 10), i, 'within radius'); }
    V.projectTriple(m, p.x[0], p.y[0], p.z[0], o); assert.strictEqual(V.pickPoint(p, m, o[0] + 80, o[1] + 80, 10), -1); assert.strictEqual(V.pickPoint({ n: 0 }, m, 0, 0, 10), -1); assert.strictEqual(V.pickPoint(null, m, 0, 0, 10), -1);
    const two = { n: 2, x: Uint8Array.from([128, 128]), y: Uint8Array.from([128, 128]), z: Uint8Array.from([60, 200]) }, mm = V.viewMatrix(0, 0, 1, 600, 400); V.projectTriple(mm, 128, 128, 60, o); const near = o[2]; V.projectTriple(mm, 128, 128, 200, o); assert.ok(o[2] > near); assert.strictEqual(V.pickPoint(two, mm, 300, 200, 12), 0, 'two points on the same ray: the nearer one is picked');
  });
  await test('pickPoint follows the view: after rotating, a click picks the point where the rotated view draws it', () => {
    const p = V.trigramPoints(seg(rnd(3000)), { size: 3000 }), b = V.viewMatrix(1.4, 0.1, 1, 600, 400), o = [0, 0, 0, 0]; V.projectTriple(b, p.x[5], p.y[5], p.z[5], o); assert.strictEqual(p.x[V.pickPoint(p, b, o[0], o[1], 1)], p.x[5]);
  });
  await test('coverage separates random, structured and text-like data (the whole point of the map)', () => {
    const r = V.coverage(V.trigramPoints(seg(rnd(300000)), { size: 300000 })), t = V.coverage(V.trigramPoints(seg(english(300000)), { size: 300000 })), z = V.coverage(V.trigramPoints(seg(new Uint8Array(300000)), { size: 300000 }));
    assert.strictEqual(r.verdict, 'broad', JSON.stringify(r)); assert.ok(r.ratio > 0.9); assert.strictEqual(t.verdict, 'concentrated'); assert.strictEqual(z.verdict, 'concentrated'); assert.ok(z.cells === 1);
    const code = new Uint8Array(300000); const x = rnd(300000); for (let i = 0; i < code.length; i++) code[i] = i % 3 === 0 ? 0 : x[i] & 0x3f; assert.ok(['mixed', 'concentrated'].includes(V.coverage(V.trigramPoints(seg(code), { size: 300000 })).verdict));
  });
  await test('coverage accounts for small samples: a small random file still reads as broad, not as concentrated', () => {
    const c = V.coverage(V.trigramPoints(seg(rnd(3000)), { size: 3000 })); assert.strictEqual(c.verdict, 'broad'); assert.ok(c.fraction < 0.8 && c.fraction > 0.3, 'the raw fraction is well below 1 only because the file is small: ' + c.fraction);
  });
  await test('every verdict has explanatory text that calls it a hint, never proof', () => { for (const k of ['broad', 'mixed', 'concentrated', 'tiny']) assert.ok(V.VERDICT_TEXT[k]); assert.ok(/not proof|hint/i.test(V.VERDICT_TEXT.broad)); });
  await test('sampleRanges: whole small files; evenly spaced, non-overlapping, in-bounds chunks for large ones', () => {
    assert.deepStrictEqual(V.sampleRanges(1000), [{ start: 0, len: 1000 }]); assert.deepStrictEqual(V.sampleRanges(0), []);
    const size = 25 * 1048576, r = V.sampleRanges(size); assert.ok(r.length >= 2); assert.strictEqual(r[0].start, 0); assert.strictEqual(r[r.length - 1].start + r[r.length - 1].len, size); assert.ok(r.reduce((a, x) => a + x.len, 0) <= 8 * 1048576);
    for (let i = 1; i < r.length; i++) assert.ok(r[i].start >= r[i - 1].start + r[i - 1].len, 'overlap at ' + i); r.forEach(x => assert.ok(x.start >= 0 && x.start + x.len <= size));
  });
  await test('colour ramps stay in 0..255, are continuous at the ends and hit their stops', () => {
    for (const f of [V.positionColor, V.densityColor]) for (let t = -0.5; t <= 1.5; t += 0.05) f(t).forEach(c => assert.ok(Number.isInteger(c) && c >= 0 && c <= 255)); assert.deepStrictEqual(V.positionColor(0), [112, 224, 191]); assert.deepStrictEqual(V.densityColor(1), [255, 255, 255]); assert.deepStrictEqual(V.positionColor(-9), V.positionColor(0));
  });
  await test('every assessment tier has a scene colour', () => { for (const t of ['idle', 'scan', 'none', 'low', 'moderate', 'elevated', 'high']) assert.ok(V.TIER_RGB[t] && V.TIER_RGB[t].length === 3, t); });
  await test('the renderer classes exist but do nothing harmful when loaded outside a browser', () => { assert.strictEqual(typeof V.ByteMap, 'function'); assert.strictEqual(typeof V.HeroScene, 'function'); });
  done('viz3d.test');
})();
