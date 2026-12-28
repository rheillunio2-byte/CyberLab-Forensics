'use strict';
const E = require('../analysis.js'), F = require('../findings.js'), P = require('../pdf-export.js'), { assert, T, fakeFile, concat, fakePE, test, done } = require('./helpers.js');
const { spawnSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const mk = async (name, content, opts) => { const r = await E.analyze(fakeFile(name, typeof content === 'string' ? T(content) : content)), f = F.toFindings(r, opts); return { r, f, pdf: P.build(f, F.reportBlocks(f)) }; };
const ALL_KW = E.KEYWORDS.map(k => k[0]).join('\n') + '\n';
/* Structural parse of our own output: object offsets, stream lengths, page tree */
function inspect(pdf) {
  const out = { objs: {}, errors: [] }, sx = /startxref\n(\d+)\n%%EOF$/.exec(pdf); if (!sx) { out.errors.push('no startxref'); return out; }
  const xr = pdf.indexOf('xref\n', +sx[1]); if (xr !== +sx[1]) out.errors.push('startxref does not point at xref');
  const lines = pdf.slice(xr).split('\n'), n = +lines[1].split(' ')[1]; out.count = n;
  for (let i = 1; i < n; i++) { const off = +lines[2 + i].slice(0, 10); if (pdf.slice(off, off + String(i).length + 6) !== i + ' 0 obj') out.errors.push('bad offset for object ' + i); }
  for (const m of pdf.matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)) if (+m[1] !== m[2].length) out.errors.push('stream length mismatch');
  out.pageCount = +(/\/Count (\d+)/.exec(pdf) || [])[1]; out.streams = [...pdf.matchAll(/<< \/Length \d+ >>\nstream\n([\s\S]*?)\nendstream/g)].map(m => m[1]); return out;
}
(async () => {
  const demo = await mk('notes.txt', concat([fakePE(2048).subarray(0, 1000), T('run mimikatz now http://203.0.113.9/a https://download.somehost.net/x 93.184.216.34 cmd.exe URLDownloadToFile\n')]), { caseInfo: { name: 'Case A', refId: 'R-1' }, analystNotes: 'Note one.\nNote two.' });
  await test('font width tables cover ASCII 32..126 and are plausible', () => { assert.strictEqual(P.HELV.length, 95); assert.strictEqual(P.HELVB.length, 95); assert.ok(P.HELV['i'.charCodeAt(0) - 32] < P.HELV['W'.charCodeAt(0) - 32]); assert.strictEqual(P.HELV[0], 278); assert.ok(P.HELVB['A'.charCodeAt(0) - 32] >= P.HELV['A'.charCodeAt(0) - 32]); });
  await test('PDF is structurally valid: header, trailer, exact xref offsets, exact stream lengths, page tree', () => {
    const i = inspect(demo.pdf); assert.ok(demo.pdf.startsWith('%PDF-1.4\n')); assert.ok(demo.pdf.endsWith('%%EOF')); assert.deepStrictEqual(i.errors, [], i.errors.join('; ')); assert.strictEqual(i.streams.length, i.pageCount); assert.ok(i.count === 6 + 2 * i.pageCount + 0 || i.count === 7 + 2 * i.pageCount, 'object count ' + i.count);
  });
  await test('the PDF is pure ASCII, so byte offsets equal string offsets', () => assert.ok(/^[\x00-\x7f]*$/.test(demo.pdf)));
  await test('every page carries "Page x of N" and the correct page numbers', () => {
    const i = inspect(demo.pdf); i.streams.forEach((s, k) => assert.ok(s.includes('(Page ' + (k + 1) + ' of ' + i.pageCount + ') Tj'), 'page ' + (k + 1)));
  });
  await test('text strings are properly escaped: parentheses and backslashes in names cannot break the document', async () => {
    const x = await mk('we(ird)\\na)me.txt', 'a (b) \\ c ) ( mimikatz\n'), i = inspect(x.pdf); assert.deepStrictEqual(i.errors, []);
    for (const s of i.streams) { const tj = (s.match(/ Tj ET/g) || []).length, ok = (s.match(/\((?:[^()\\]|\\.)*\) Tj ET/g) || []).length; assert.strictEqual(ok, tj, 'unbalanced string literal'); }
  });
  await test('report content reaches the PDF: case, hashes, indicator titles, notes, disclaimer', () => {
    const body = inspect(demo.pdf).streams.join('\n'); for (const needle of ['Case A', 'R-1', demo.r.sha256.slice(0, 40), 'Note one.', 'Note two.', 'not a verdict']) assert.ok(body.includes(needle), needle); for (const ind of demo.f.indicators) assert.ok(body.includes(ind.title.replace(/[()\\]/g, m => '\\' + m).slice(0, 40)) || body.includes(ind.title.slice(0, 20)), ind.title);
  });
  await test('large reports paginate (all keywords, many occurrences) and stay valid', async () => {
    const big = await mk('big.txt', ALL_KW.repeat(5) + ('x\n'.repeat(5)), { analystNotes: 'n '.repeat(2000) }), i = inspect(big.pdf); assert.deepStrictEqual(i.errors, []); assert.ok(i.pageCount >= 6, 'pages ' + i.pageCount); assert.ok(big.f.indicators.length > 40);
    i.streams.forEach((s, k) => assert.ok(s.includes('Page ' + (k + 1) + ' of ' + i.pageCount)));
  });
  await test('content never runs off the page: every text origin lies inside the margins', async () => {
    const big = await mk('big.txt', ALL_KW + 'http://averyveryveryverylonghostname.example.org/' + 'p'.repeat(300) + '\n'), s = inspect(big.pdf).streams.join('\n');
    for (const m of s.matchAll(/ ([\d.]+) ([\d.]+) Td \(/g)) { assert.ok(+m[1] >= 0 && +m[1] <= 595 - 20, 'x ' + m[1]); assert.ok(+m[2] >= 10 && +m[2] <= 842, 'y ' + m[2]); }
  });
  await test('non-ASCII specimen text is replaced and the report says so', async () => {
    const x = await mk('caf\u00e9-\u4e2d\u6587.txt', 'mimikatz\n', { analystNotes: 'r\u00e9sum\u00e9' }), body = inspect(x.pdf).streams.join('\n'); assert.ok(/non-ASCII character/.test(body) && /JSON export preserves/.test(body), 'footnote missing'); assert.ok(x.f.specimen.name.includes('\u00e9') && JSON.parse(F.toJSON(x.f)).analystNotes === 'r\u00e9sum\u00e9', 'JSON must keep the original text'); assert.ok(/^[\x00-\x7f]*$/.test(x.pdf));
  });
  await test('no-indicator and no-case reports render with honest wording', async () => {
    const x = await mk('n.txt', 'lunch at noon\n'), body = inspect(x.pdf).streams.join('\n'); assert.ok(body.includes('does not establish that the file is safe')); assert.ok(body.includes('Not assigned to a case')); assert.deepStrictEqual(inspect(x.pdf).errors, []);
  });
  await test('independent validation with qpdf and pdfinfo (skipped when not installed)', () => {
    const q = spawnSync('qpdf', ['--version']); if (q.error) return; const f = path.join(os.tmpdir(), 'cyberlab-test-' + process.pid + '.pdf'); fs.writeFileSync(f, demo.pdf, 'latin1');
    try { const c = spawnSync('qpdf', ['--check', f], { encoding: 'utf8' }); assert.strictEqual(c.status, 0, c.stdout + c.stderr); assert.ok(/No syntax or stream encoding errors/.test(c.stdout + c.stderr)); const p = spawnSync('pdfinfo', [f], { encoding: 'utf8' }); if (!p.error) { assert.ok(new RegExp('Pages:\\s+' + inspect(demo.pdf).pageCount).test(p.stdout)); assert.ok(/CyberLab static analysis report/.test(p.stdout)); } } finally { fs.unlinkSync(f); }
  });
  done('pdf.test');
})();
