'use strict';
/* The logo exists in several places (SVG files, the inline header mark, the favicon, the PDF banner). These tests keep them one design. */
const fs = require('fs'), path = require('path'), { assert, T, fakeFile, test, done } = require('./helpers.js');
const E = require('../analysis.js'), F = require('../findings.js'), P = require('../pdf-export.js');
const REPO = path.join(__dirname, '..', '..'), A = f => fs.readFileSync(path.join(REPO, 'assets', f), 'utf8'), html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
const dset = svg => new Set([...svg.matchAll(/ d="([^"]+)"/g)].map(m => m[1])), FILES = ['logo.svg', 'logo-light.svg', 'logo-mark.svg', 'favicon.svg'];
(async () => {
  for (const f of FILES) await test('assets/' + f + ': a small, self-contained, inert SVG (no script, style, external reference, image or handler)', () => {
    const s = A(f); assert.ok(s.startsWith('<svg ') && s.trim().endsWith('</svg>') && /viewBox="0 0 /.test(s)); assert.ok(s.length < 6000, 'size ' + s.length);
    for (const bad of [/<script/i, /<style/i, /\sstyle=/i, /<image/i, /<foreignObject/i, /\son[a-z]+=/i, /(href|src)=["'](?!#)/i, /https?:\/\/(?!www\.w3\.org)/i, /@import/i, /<!ENTITY/i]) assert.ok(!bad.test(s), String(bad));
  });
  await test('the inline header mark uses exactly the geometry of assets/logo-mark.svg (same path data)', () => {
    const inline = (/<svg[^>]*class="brand-mark"[\s\S]*?<\/svg>/.exec(html) || [])[0]; assert.ok(inline, 'no inline logo in index.html'); assert.deepStrictEqual([...dset(inline)].sort(), [...dset(A('logo-mark.svg'))].sort());
  });
  await test('the logo class does not collide with other UI classes (it once clashed with the legend item ".lg")', () => {
    assert.ok(!/class="lg"/.test(html)); const rules = [...css.matchAll(/(^|\})\s*([^{}@]+)\{/g)].map(m => m[2]); assert.ok(!rules.some(r => /(^|[\s,>])\.brand-mark\b/.test(r) && /\.legend/.test(r))); assert.ok(/\.brand-mark\{[^}]*border:0[^}]*background:none/.test(css), 'the logo must reset border and background');
  });
  await test('the lockup contains the mark and the same mark geometry, in both the dark and light versions', () => {
    const mark = dset(A('logo-mark.svg')); for (const f of ['logo.svg', 'logo-light.svg']) { const d = dset(A(f)); for (const p of mark) assert.ok(d.has(p), f + ' lacks a mark path'); }
  });
  await test('the favicon in index.html is exactly assets/favicon.svg as an inline data URI (the CSP allows img-src data: only)', () => {
    const href = /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,([^"]+)">/.exec(html); assert.ok(href, 'no data-URI favicon'); assert.strictEqual(decodeURIComponent(href[1]), A('favicon.svg').trim()); assert.ok(href[1].length < 4000);
  });
  await test('the wordmark is hand-built from strokes (no font needed): eight letters, with the byte-triple dots on the A', () => {
    const s = A('logo.svg'); assert.strictEqual((s.match(/<g transform="translate/g) || []).length, 8); assert.ok(!/<text|font-family/i.test(s), 'wordmark must not depend on a font'); const dots = s.match(/<circle cx="(4\.1|6|7\.9)" cy="11\.5"/g) || []; assert.strictEqual(dots.length, 3);
  });
  await test('the light logo is legible on white (dark ink) and the dark logo on dark (light ink)', () => { assert.ok(A('logo.svg').includes('#eef6f4')); assert.ok(!A('logo-light.svg').includes('#eef6f4')); assert.ok(A('logo-light.svg').includes('#10202b')); });
  await test('the favicon is bolder than the mark, and has a background so it works on light browser tabs', () => { const f = A('favicon.svg'), m = A('logo-mark.svg'); assert.ok(/<rect[^>]+fill="#0b1118"/.test(f)); assert.ok(/stroke-width="6.2"/.test(f) && /stroke-width="4"/.test(m)); });
  await test('the header carries the version from package.json and an accessible name', () => {
    const v = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version.split('.').slice(0, 2).join('.'); assert.ok(html.includes('<i>v' + v + '</i>')); assert.ok(/aria-label="CyberLab logo"/.test(html) && /<b>CYBER<em>LAB<\/em><\/b>/.test(html));
  });
  await test('the PDF report banner draws the logo as vector paths (ring, cube, dots, beam)', async () => {
    const r = await E.analyze(fakeFile('a.txt', T('hello\n'))), f = F.toFindings(r), pdf = P.build(f, F.reportBlocks(f)), page1 = pdf.split('endstream')[0];
    assert.ok((page1.match(/ l S/g) || []).length >= 40, 'ring segments'); assert.ok((page1.match(/ c /g) || []).length >= 24, 'dot circles'); assert.ok(/\[[\d.]+ [\d.]+\] 0 d/.test(page1), 'dashed scan beam'); assert.ok(/1 J 1 j/.test(page1), 'round caps');
  });
  done('brand.test');
})();
