'use strict';
const E = require('../analysis.js'), { assert, T, fakeFile, concat, padded, nodeHash, fakePE, makeZip, test, done } = require('./helpers.js');
(async () => {
  /* ---- fingerprints ---- */
  const vectors = [new Uint8Array(0), T('abc'), T('The quick brown fox jumps over the lazy dog'), Uint8Array.from({ length: 3 << 20 }, (_, i) => (i * 131 + (i >> 8)) & 255)];
  for (const [i, v] of vectors.entries()) await test('fingerprint SHA-256/SHA-1/SHA-512 match Node crypto (vector ' + i + ')', async () => {
    const fp = await E.fingerprint(v); assert.strictEqual(fp.sha256, nodeHash('sha256', v)); assert.strictEqual(fp.sha1, nodeHash('sha1', v)); assert.strictEqual(fp.sha512, nodeHash('sha512', v));
  });
  await test('known answer: SHA-1 of "abc"', async () => assert.strictEqual((await E.fingerprint(T('abc'))).sha1, 'a9993e364706816aba3e25717850c26c9cd0d89d'));
  await test('SHA-256 falls back to built-in JS when Web Crypto is missing; SHA-1/512 are reported unavailable, not invented', async () => {
    const fp = await E.fingerprint(T('abc'), {}); assert.strictEqual(fp.sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'); assert.strictEqual(fp.sha1, null); assert.strictEqual(fp.sha512, null);
    assert.ok(/Built-in/.test(fp.methods.sha256)); assert.ok(/Unavailable/.test(fp.methods.sha1));
  });
  /* ---- signature identification ---- */
  const cases = [
    ['PNG', padded([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]), 'png', 'verified'],
    ['PNG (magic only)', padded([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'png', 'signature'],
    ['JPEG', padded([0xff, 0xd8, 0xff, 0xe0]), 'jpeg', 'verified'], ['GIF89a', padded(T('GIF89a')), 'gif', 'signature'],
    ['PDF', padded(T('%PDF-1.7\n')), 'pdf', 'verified'], ['ELF', padded([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]), 'elf', 'verified'],
    ['7z', padded([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]), '7z', 'signature'], ['GZIP', padded([0x1f, 0x8b, 0x08]), 'gzip', 'signature'],
    ['BZip2', padded([0x42, 0x5a, 0x68, 0x39, 0x31, 0x41, 0x59, 0x26, 0x53, 0x59]), 'bzip2', 'verified'],
    ['WebP', padded([...T('RIFF'), 0, 0, 0, 0, ...T('WEBP')]), 'webp', 'verified'], ['WAV', padded([...T('RIFF'), 0, 0, 0, 0, ...T('WAVE')]), 'wav', 'verified'],
    ['MP4', padded([0, 0, 0, 0x18, ...T('ftypisom')]), 'mp4', 'verified'], ['WASM', padded([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), 'wasm', 'signature'],
    ['Java class (v52)', padded([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 52]), 'javaclass', 'verified'], ['Mach-O universal (2 archs)', padded([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 2]), 'macho-fat', 'signature'],
    ['SQLite', padded([...T('SQLite format 3'), 0]), 'sqlite', 'signature'], ['PE', fakePE(), 'pe', 'verified'],
    ['BMP', (() => { const b = new Uint8Array(64); b[0] = 0x42; b[1] = 0x4d; b[14] = 40; return b; })(), 'bmp', 'signature'],
    ['Shebang script', T('#!/bin/sh\necho hi\n'), 'shebang', 'signature']
  ];
  for (const [label, bytes, id, conf] of cases) await test('identify ' + label + ' -> ' + id + ' (' + conf + ')', () => { const s = E.identify(bytes, 'x.bin'); assert.strictEqual(s.id, id); assert.strictEqual(s.confidence, conf); });
  /* ---- weak magic must NOT be reported as a verified format ---- */
  await test('text that starts with "MZ" is plain text, not a PE', () => { const s = E.identify(T('MZ Corp quarterly report\nrevenue is up\n'), 'r.txt'); assert.strictEqual(s.id, 'text'); assert.strictEqual(s.confidence, 'heuristic'); });
  await test('text that starts with "BZh" is plain text, not bzip2', () => assert.strictEqual(E.identify(T('BZh is a phrase in this note\n'), 'a.txt').id, 'text'));
  await test('text that starts with "regf" is not a registry hive', () => assert.strictEqual(E.identify(T('regf notes: nothing binary here\n'), 'n.txt').id, 'text'));
  await test('MZ-only binary stub is "partial", not matched', () => { const s = E.identify(Uint8Array.from([0x4d, 0x5a, 1, 0, 2, 0, 3, 0, 4, 0]), 'a.exe'); assert.strictEqual(s.id, 'mz'); assert.strictEqual(s.confidence, 'partial'); assert.strictEqual(s.matched, false); });
  await test('unknown binary and empty input are handled', () => { assert.strictEqual(E.identify(Uint8Array.from([1, 2, 3, 0, 250, 9]), 'f.dat').id, 'unknown'); assert.strictEqual(E.identify(new Uint8Array(0), 'e').id, 'unknown'); });
  await test('UTF-16 text with BOM is recognised as text', () => assert.strictEqual(E.identify(Uint8Array.from([0xff, 0xfe, 0x68, 0, 0x69, 0]), 'u.txt').family, 'text'));
  await test('tiny truncated files never throw', () => { for (let n = 1; n < 40; n++) for (const first of [0x4d, 0x50, 0x7f, 0x89, 0xca, 0x52, 0x1f]) E.identify(Uint8Array.from({ length: n }, (_, i) => i === 0 ? first : (i * 7) & 255), 'x'); });
  /* ---- extension vs signature ---- */
  const cmp = (bytes, name, sub) => { const s = E.identify(bytes, name); return E.compareExtension(s, s.ext, sub); };
  await test('PE named notes.txt -> mismatch, high', () => { const c = cmp(fakePE(), 'notes.txt'); assert.strictEqual(c.state, 'mismatch'); assert.strictEqual(c.severity, 'high'); });
  await test('PE named photo.jpg -> mismatch, high', () => assert.strictEqual(cmp(fakePE(), 'photo.jpg').severity, 'high'));
  await test('PE named data.dat (unknown ext) -> mismatch, medium', () => assert.strictEqual(cmp(fakePE(), 'data.dat').severity, 'medium'));
  await test('PNG named .jpg -> mismatch, medium (not an executable disguise)', () => { const c = cmp(padded([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'a.jpg'); assert.strictEqual(c.state, 'mismatch'); assert.strictEqual(c.severity, 'medium'); });
  await test('PE named .exe / .dll is consistent', () => { assert.strictEqual(cmp(fakePE(), 'setup.exe').state, 'consistent'); assert.strictEqual(cmp(fakePE(), 'lib.dll').state, 'consistent'); });
  await test('ELF with no extension or odd extension is not flagged', () => { const elf = padded([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1], 64); assert.strictEqual(cmp(elf, 'tool').state, 'no-extension'); assert.strictEqual(cmp(elf, 'tool.run').state, 'unrecognized-extension'); });
  await test('text content named .png -> no-signature (low), not a high alarm', () => { const c = cmp(T('just words in here\n'), 'a.png'); assert.strictEqual(c.state, 'no-signature'); assert.strictEqual(c.severity, 'low'); });
  await test('random binary named .txt -> binary-in-text-ext (low)', () => assert.strictEqual(cmp(Uint8Array.from([1, 2, 3, 0, 250, 9, 8]), 'a.txt').state, 'binary-in-text-ext'));
  await test('.docx must be a ZIP; Word parts make it consistent, a plain zip makes it a subtype mismatch', () => {
    const docx = makeZip([{ name: '[Content_Types].xml' }, { name: 'word/document.xml' }]), plain = makeZip([{ name: 'readme.txt' }]);
    assert.strictEqual(E.parseZip(docx).subtype, 'docx'); assert.strictEqual(cmp(docx, 'a.docx', 'docx').state, 'consistent'); assert.strictEqual(cmp(plain, 'a.docx', 'zip').state, 'subtype-mismatch');
  });
  /* ---- ZIP structure ---- */
  await test('parseZip lists entries, detects macro project, encrypted and traversal entries', () => {
    const z = E.parseZip(makeZip([{ name: '[Content_Types].xml' }, { name: 'word/vbaProject.bin' }, { name: '../evil.txt', encrypted: true }]));
    assert.ok(z.valid); assert.strictEqual(z.parsed, 3); assert.ok(z.macro); assert.ok(z.traversal); assert.strictEqual(z.encrypted, 1);
  });
  await test('truncated and corrupt ZIPs are reported invalid, never thrown', () => {
    const z = makeZip([{ name: 'a.txt', data: 'hello' }, { name: 'b.txt', data: 'world' }]);
    assert.strictEqual(E.parseZip(z.subarray(0, z.length - 10)).valid, false); assert.strictEqual(E.parseZip(z.subarray(0, 12)).valid, false);
    const off = z.slice(); new DataView(off.buffer).setUint32(off.length - 6, 0x7fffffff, true); const ro = E.parseZip(off); assert.ok(ro.valid && ro.offsetAdjusted, 'wrong offset is recovered from the size, and flagged');
    const bad = z.slice(); new DataView(bad.buffer).setUint32(bad.length - 6, 0x7fffffff, true); new DataView(bad.buffer).setUint32(bad.length - 10, 0x7ffffff0, true); assert.strictEqual(E.parseZip(bad).valid, false);
  });
  /* ---- hex dump ---- */
  await test('hexDump gives offsets, hex and ASCII, and clamps ranges', () => {
    const d = E.hexDump(T('ABC\x00xyz'), 0, 100, 4); assert.strictEqual(d.length, 2); assert.deepStrictEqual(d[0].hex, ['41', '42', '43', '00']); assert.strictEqual(d[0].ascii, 'ABC.'); assert.strictEqual(d[1].offset, 4);
    assert.strictEqual(E.hexDump(T('abc'), -5, 3).length, 1); assert.strictEqual(E.hexDump(T('abc'), 10, 5).length, 0);
  });
  /* ---- full pipeline: identification surfaces in results ---- */
  await test('analyze() reports PE-as-txt as high-severity ext-mismatch with identification detail', async () => {
    const r = await E.analyze(fakeFile('notes.txt', fakePE())); const i = r.indicators.find(x => x.id === 'ext-mismatch');
    assert.ok(i && i.severity === 'high'); assert.strictEqual(r.identification.comparison.state, 'mismatch'); assert.strictEqual(r.signature.confidence, 'verified'); assert.ok(r.headerDump.length && r.footerDump.length);
    assert.strictEqual(r.hashes.sha1, nodeHash('sha1', fakePE())); assert.strictEqual(r.hashes.sha512, nodeHash('sha512', fakePE()));
  });
  await test('analyze() upgrades a parsed ZIP to verified and names its package type', async () => {
    const r = await E.analyze(fakeFile('report.docx', makeZip([{ name: '[Content_Types].xml' }, { name: 'word/document.xml' }, { name: 'word/vbaProject.bin' }])));
    assert.strictEqual(r.signature.confidence, 'verified'); assert.ok(/Word document/.test(r.format)); assert.ok(r.indicators.some(i => i.id === 'zip-macro')); assert.ok(!r.indicators.some(i => i.id === 'kw-vbaproject.bin'), 'macro must not be double-reported');
  });
  await test('analyze() rejects empty and oversized input with clear errors', async () => {
    await assert.rejects(() => E.analyze(fakeFile('e.bin', new Uint8Array(0))), /empty/i);
    await assert.rejects(() => E.analyze({ name: 'big.bin', size: E.LIMITS.maxBytes + 1, slice() {} }), /limit/i);
  });
  await test('analyze() reports unreadable files instead of crashing', async () => {
    await assert.rejects(() => E.analyze({ name: 'x', size: 10, slice: () => ({ arrayBuffer: async () => { throw new Error('denied'); } }) }), /could not be read/);
  });
  done('identify.test');
})();
