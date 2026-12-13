'use strict';
/* Shared test helpers. All fixtures are harmless synthetic bytes: nothing here is malware and nothing is executed. */
const assert = require('assert'), nodeCrypto = require('crypto');
const T = s => new TextEncoder().encode(s);
const fakeFile = (name, bytes, type) => ({ name, size: bytes.length, type: type || '', lastModified: 0, slice: (s, e) => ({ arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset + s, bytes.byteOffset + Math.min(e, bytes.length)) }) });
const concat = parts => { const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const padded = (head, size) => { const b = new Uint8Array(size || 64); b.set(head); return b; };
const nodeHash = (algo, bytes) => nodeCrypto.createHash(algo).update(bytes).digest('hex');
/* Minimal PE: MZ header, e_lfanew -> "PE\0\0". Not runnable; just enough structure to be recognised. */
function fakePE(size) { const b = new Uint8Array(size || 1024); b[0] = 0x4d; b[1] = 0x5a; b[0x3c] = 0x80; new DataView(b.buffer).setUint32(0x80, 0x4550, true); return b; }
/* Minimal ZIP writer (stored entries, CRC left at 0: the engine never inflates or extracts). */
function makeZip(entries) {
  const u16 = v => [v & 255, (v >> 8) & 255], u32 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255], parts = [], cds = []; let off = 0;
  for (const e of entries) {
    const name = T(e.name), data = T(e.data || ''), flags = e.encrypted ? 1 : 0;
    const lh = Uint8Array.from([0x50, 0x4b, 3, 4, ...u16(20), ...u16(flags), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)]);
    parts.push(lh, name, data); cds.push({ name, data, flags, off }); off += lh.length + name.length + data.length;
  }
  const cdStart = off;
  for (const c of cds) { const ch = Uint8Array.from([0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), ...u16(c.flags), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(c.data.length), ...u32(c.data.length), ...u16(c.name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(c.off)]); parts.push(ch, c.name); off += ch.length + c.name.length; }
  parts.push(Uint8Array.from([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(entries.length), ...u16(entries.length), ...u32(off - cdStart), ...u32(cdStart), ...u16(0)]));
  return concat(parts);
}
let passed = 0, failed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; } catch (e) { failed++; failures.push(name + '\n      ' + (e && e.message || e).split('\n')[0]); } }
function done(suite) { if (failed) { console.error(suite + ': ' + failed + ' FAILED, ' + passed + ' passed'); failures.forEach(f => console.error('  x ' + f)); process.exit(1); } console.log(suite + ': ' + passed + ' passed'); }
module.exports = { assert, T, fakeFile, concat, padded, nodeHash, fakePE, makeZip, test, done };
