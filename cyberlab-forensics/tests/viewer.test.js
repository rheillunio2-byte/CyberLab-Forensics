'use strict';
const E = require('../analysis.js'), { assert, T, fakeFile, concat, test, done } = require('./helpers.js');
(async () => {
  await test('parseOffset accepts hex and decimal, rejects junk and out-of-range values', () => {
    assert.strictEqual(E.parseOffset('0x1A0', 1000), 416); assert.strictEqual(E.parseOffset(' 416 ', 1000), 416); assert.strictEqual(E.parseOffset('0', 1), 0);
    for (const bad of ['', 'abc', '-1', '1e3', '0x', '1000', '0xFFFFFFFFFFFFFFFFFF', '12 34', '<script>']) assert.strictEqual(E.parseOffset(bad, 1000), null, bad);
  });
  await test('parseHexPattern tolerates separators and 0x prefixes, rejects odd or invalid input', () => {
    assert.deepStrictEqual([...E.parseHexPattern('4d 5A')], [0x4d, 0x5a]); assert.deepStrictEqual([...E.parseHexPattern('0x4d,0x5a')], [0x4d, 0x5a]); assert.deepStrictEqual([...E.parseHexPattern('4d5a-00')], [0x4d, 0x5a, 0]);
    for (const bad of ['', '4', '4d5', 'zz', '4d 5g', '00'.repeat(65)]) assert.strictEqual(E.parseHexPattern(bad), null, bad);
  });
  await test('textPattern encodes ASCII/UTF-8 and UTF-16LE and caps the length', () => {
    assert.deepStrictEqual([...E.textPattern('Hi', 'ascii')], [0x48, 0x69]); assert.deepStrictEqual([...E.textPattern('Hi', 'utf16')], [0x48, 0, 0x69, 0]); assert.deepStrictEqual([...E.textPattern('é', 'ascii')], [0xc3, 0xa9]);
    assert.strictEqual(E.textPattern('', 'ascii'), null); assert.strictEqual(E.textPattern('x'.repeat(65), 'ascii'), null);
  });
  await test('findPattern finds first, later and overlapping matches, honours the start offset, and handles edges', () => {
    const b = T('abcabcabd'); assert.strictEqual(E.findPattern(b, T('abc'), 0), 0); assert.strictEqual(E.findPattern(b, T('abc'), 1), 3); assert.strictEqual(E.findPattern(b, T('abd'), 0), 6); assert.strictEqual(E.findPattern(b, T('abx'), 0), -1);
    assert.strictEqual(E.findPattern(T('aaa'), T('aa'), 1), 1); assert.strictEqual(E.findPattern(b, T('d'), 8), 8); assert.strictEqual(E.findPattern(b, T('abcabcabdX'), 0), -1); assert.strictEqual(E.findPattern(b, new Uint8Array(0), 0), -1); assert.strictEqual(E.findPattern(new Uint8Array(0), T('a'), 0), -1);
  });
  await test('UTF-16 text patterns are found at the right byte offset', () => {
    const wide = E.textPattern('secret', 'utf16'), b = concat([new Uint8Array(10).fill(1), wide, new Uint8Array(4)]); assert.strictEqual(E.findPattern(b, wide, 0), 10);
  });
  await test('every reported occurrence has a byte length that exactly covers the matched bytes (ASCII and UTF-16)', async () => {
    const wide = Uint8Array.from([...'run mimikatz'].flatMap(c => [c.charCodeAt(0), 0])), ascii = T('x mimikatz y http://files.badhost.net/a z 93.184.216.34\n'), bytes = concat([ascii, new Uint8Array(6).fill(1), wide]);
    const r = await E.analyze(fakeFile('a.bin', bytes)), dec = (o, n, e) => new TextDecoder(e === 'utf16' ? 'utf-16le' : 'utf-8').decode(bytes.subarray(o, o + n));
    for (const i of r.indicators) for (const o of (i.occurrences || [])) { assert.ok(o.length > 0, i.id); const got = dec(o.offset, o.length, o.enc).toLowerCase(); assert.ok(got.length && (o.context.toLowerCase().includes(got) || i.id === 'urls' || i.id === 'ipv4'), i.id + ': ' + got); }
    const m = r.indicators.filter(i => i.id === 'kw-mimikatz')[0].occurrences; assert.deepStrictEqual(m.map(o => dec(o.offset, o.length, o.enc).toLowerCase()), ['mimikatz', 'mimikatz']);
    assert.strictEqual(r.indicators.find(i => i.id === 'urls').occurrences[0].length, 'http://files.badhost.net/a'.length); assert.strictEqual(r.indicators.find(i => i.id === 'ipv4').occurrences[0].length, '93.184.216.34'.length);
  });
  done('viewer.test');
})();
