/* CyberLab analysis engine — pure static analysis, no DOM, no network, no execution.
 * Uploaded bytes are only ever read as data. Works in browsers and in Node (for tests). */
(function (root) {
'use strict';

const LIMITS = { maxBytes: 25 * 1024 * 1024, minString: 5, maxStrings: 5000, maxStringLen: 300, blocks: 64, maxOccurrences: 8, maxFlagged: 2000, maxUrls: 300 };
const tick = () => new Promise(r => setTimeout(r, 0));
const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
/* Yield to the browser by elapsed time, not by byte count: work runs for up to ~60 ms, then the page gets one chance to paint and handle input.
 * (Yielding every fixed number of bytes made analysis wait for hundreds of page frames, which is very slow when frames are expensive.) */
function makeYielder(ms) { ms = ms || 60; let last = nowMs(); return async () => { if (nowMs() - last < ms) return false; await tick(); last = nowMs(); return true; }; }

/* ---------- SHA-256 (Web Crypto first, streaming JS fallback) ---------- */
const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
class Sha256 {
  constructor() { this.h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]); this.buf = new Uint8Array(64); this.bl = 0; this.len = 0; this.w = new Uint32Array(64); }
  _block(b, o) {
    const w = this.w, h = this.h;
    for (let i = 0; i < 16; i++) { const j = o + i * 4; w[i] = (b[j] << 24) | (b[j+1] << 16) | (b[j+2] << 8) | b[j+3]; }
    for (let i = 16; i < 64; i++) { const a = w[i-15], c = w[i-2]; w[i] = (w[i-16] + (((a>>>7)|(a<<25))^((a>>>18)|(a<<14))^(a>>>3)) + w[i-7] + (((c>>>17)|(c<<15))^((c>>>19)|(c<<13))^(c>>>10))) | 0; }
    let a = h[0], b1 = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (((e>>>6)|(e<<26))^((e>>>11)|(e<<21))^((e>>>25)|(e<<7))) + ((e&f)^(~e&g)) + K[i] + w[i]) | 0;
      const t2 = ((((a>>>2)|(a<<30))^((a>>>13)|(a<<19))^((a>>>22)|(a<<10))) + ((a&b1)^(a&c)^(b1&c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b1; b1 = a; a = (t1 + t2) | 0;
    }
    h[0]+=a; h[1]+=b1; h[2]+=c; h[3]+=d; h[4]+=e; h[5]+=f; h[6]+=g; h[7]+=hh;
  }
  update(data) {
    this.len += data.length; let i = 0;
    if (this.bl) { while (i < data.length && this.bl < 64) this.buf[this.bl++] = data[i++]; if (this.bl === 64) { this._block(this.buf, 0); this.bl = 0; } }
    for (; i + 64 <= data.length; i += 64) this._block(data, i);
    while (i < data.length) this.buf[this.bl++] = data[i++];
  }
  hex() {
    const bits = this.len * 8, pad = new Uint8Array(((this.bl < 56 ? 56 : 120) - this.bl) + 8);
    pad[0] = 0x80; const dv = new DataView(pad.buffer);
    dv.setUint32(pad.length - 8, Math.floor(bits / 4294967296)); dv.setUint32(pad.length - 4, bits >>> 0);
    const keep = this.len; this.update(pad); this.len = keep;
    return [...this.h].map(x => x.toString(16).padStart(8, '0')).join('');
  }
}
const hexOf = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
async function digestHex(algo, bytes, cryptoImpl) {
  const c = cryptoImpl === undefined ? root.crypto : cryptoImpl;
  if (c && c.subtle) { try { return hexOf(await c.subtle.digest(algo, bytes)); } catch (e) { /* unavailable: caller reports it honestly */ } }
  return null;
}
async function sha256(bytes, cryptoImpl) {
  const hex = await digestHex('SHA-256', bytes, cryptoImpl);
  if (hex) return { hex, method: 'Web Crypto API' };
  const s = new Sha256();
  const y = makeYielder();
  for (let i = 0; i < bytes.length; i += 1 << 20) { s.update(bytes.subarray(i, i + (1 << 20))); await y(); }
  return { hex: s.hex(), method: 'Built-in JavaScript implementation' };
}
/* SHA-256 always has a pure-JS fallback. SHA-1 and SHA-512 need Web Crypto; when it is missing they are reported as unavailable, never guessed. */
async function fingerprint(bytes, cryptoImpl) {
  const a = await sha256(bytes, cryptoImpl), sha1 = await digestHex('SHA-1', bytes, cryptoImpl), sha512 = await digestHex('SHA-512', bytes, cryptoImpl), NA = 'Unavailable (Web Crypto API needs a secure context)';
  return { sha256: a.hex, sha1, sha512, methods: { sha256: a.method, sha1: sha1 ? 'Web Crypto API' : NA, sha512: sha512 ? 'Web Crypto API' : NA } };
}

/* ---------- Signatures and format identification ----------
 * Confidence levels (never mixed up in the output):
 *   verified   magic bytes matched AND an internal structure check passed
 *   signature  magic bytes matched, no deeper validation possible or it failed
 *   partial    only a weak (2-byte) marker matched
 *   heuristic  no signature; judged from content (readable text)
 *   unknown    nothing recognised */
const A = s => Array.from(s, c => c.charCodeAt(0));
const SIGS = [
  ['elf','ELF executable / library','executable',[0x7f,0x45,0x4c,0x46]],
  ['macho','Mach-O executable','executable',[0xcf,0xfa,0xed,0xfe]], ['macho','Mach-O executable','executable',[0xce,0xfa,0xed,0xfe]], ['macho','Mach-O executable','executable',[0xfe,0xed,0xfa,0xcf]], ['macho','Mach-O executable','executable',[0xfe,0xed,0xfa,0xce]],
  ['lnk','Windows shortcut (.lnk)','shortcut',[0x4c,0,0,0,0x01,0x14,0x02,0]],
  ['zip','ZIP-based container','archive',[0x50,0x4b,3,4]], ['zip','ZIP container (empty archive)','archive',[0x50,0x4b,5,6]], ['zip','ZIP container (spanned marker)','archive',[0x50,0x4b,7,8]],
  ['pdf','PDF document','document',A('%PDF-')], ['ole2','OLE2 compound file (legacy Office / MSI)','document',[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]], ['rtf','RTF document','document',A('{\\rtf')],
  ['7z','7-Zip archive','archive',[0x37,0x7a,0xbc,0xaf,0x27,0x1c]], ['rar','RAR archive','archive',[0x52,0x61,0x72,0x21,0x1a,0x07]], ['xz','XZ archive','archive',[0xfd,0x37,0x7a,0x58,0x5a,0]], ['cab','Microsoft Cabinet archive','archive',A('MSCF')],
  ['zstd','Zstandard archive','archive',[0x28,0xb5,0x2f,0xfd]], ['lz4','LZ4 archive','archive',[0x04,0x22,0x4d,0x18]], ['ar','Unix ar archive (.a / .deb)','archive',A('!<arch>\n')], ['rpm','RPM package','archive',[0xed,0xab,0xee,0xdb]],
  ['png','PNG image','image',[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]], ['jpeg','JPEG image','image',[0xff,0xd8,0xff]], ['gif','GIF image','image',A('GIF87a')], ['gif','GIF image','image',A('GIF89a')],
  ['tiff','TIFF image','image',[0x49,0x49,0x2a,0]], ['tiff','TIFF image','image',[0x4d,0x4d,0,0x2a]], ['psd','Photoshop document','image',A('8BPS')],
  ['sqlite','SQLite database','data',A('SQLite format 3\0')], ['evtx','Windows event log (EVTX)','data',A('ElfFile\0')], ['regf','Windows registry hive','data',A('regf')],
  ['pcap','Packet capture (pcap)','data',[0xd4,0xc3,0xb2,0xa1]], ['pcap','Packet capture (pcap)','data',[0xa1,0xb2,0xc3,0xd4]], ['pcapng','Packet capture (pcapng)','data',[0x0a,0x0d,0x0d,0x0a]], ['minidump','Windows minidump','data',A('MDMP')], ['chm','Compiled HTML help (CHM)','document',A('ITSF')],
  ['ogg','Ogg media','media',A('OggS')], ['flac','FLAC audio','media',A('fLaC')], ['mkv','Matroska / WebM media','media',[0x1a,0x45,0xdf,0xa3]],
  ['woff','WOFF font','font',A('wOFF')], ['woff2','WOFF2 font','font',A('wOF2')], ['otf','OpenType font','font',A('OTTO')],
  ['wasm','WebAssembly module','executable',[0,0x61,0x73,0x6d]], ['dex','Android Dalvik executable (DEX)','executable',A('dex\n')]
];
const ID_LABEL = {}; SIGS.forEach(s => { ID_LABEL[s[0]] = ID_LABEL[s[0]] || s[1]; });
Object.assign(ID_LABEL, { pe: 'Windows PE executable', mz: 'DOS MZ executable', 'macho-fat': 'Mach-O universal binary', javaclass: 'Java class file', gzip: 'GZIP archive', bzip2: 'BZip2 archive', tar: 'TAR archive', iso: 'ISO 9660 image', bmp: 'BMP image', ico: 'Windows icon', webp: 'WebP image', wav: 'WAV audio', avi: 'AVI video', mp3: 'MP3 audio', mp4: 'MP4 media', mov: 'QuickTime media', ttf: 'TrueType font', text: 'plain text' });
const EXT_EXPECT = {}, X = (exts, ids) => exts.split(' ').forEach(e => { EXT_EXPECT[e] = ids.split(' '); });
X('exe dll scr sys ocx com cpl drv efi mui', 'pe mz'); X('elf so o ko', 'elf'); X('dylib bundle', 'macho macho-fat');
X('zip docx docm dotx dotm xlsx xlsm xlsb xltx pptx pptm potx ppsx odt ods odp odg epub apk aab xpi vsix nupkg whl', 'zip'); X('jar', 'zip javaclass'); X('war ear', 'zip'); X('class', 'javaclass');
X('doc dot xls xlt ppt pot pps msi msg', 'ole2'); X('doc', 'ole2 rtf'); X('pdf', 'pdf'); X('rtf', 'rtf'); X('lnk', 'lnk'); X('chm', 'chm');
X('png', 'png'); X('jpg jpeg jpe jfif', 'jpeg'); X('gif', 'gif'); X('bmp', 'bmp'); X('ico cur', 'ico'); X('webp', 'webp'); X('tif tiff', 'tiff'); X('psd', 'psd');
X('mp3', 'mp3'); X('mp4 m4a m4v mov', 'mp4 mov'); X('wav', 'wav'); X('avi', 'avi'); X('ogg oga ogv', 'ogg'); X('flac', 'flac'); X('mkv webm', 'mkv');
X('gz tgz', 'gzip'); X('bz2', 'bzip2'); X('xz', 'xz'); X('7z', '7z'); X('rar', 'rar'); X('cab', 'cab'); X('tar', 'tar'); X('iso', 'iso'); X('zst', 'zstd'); X('lz4', 'lz4'); X('deb', 'ar'); X('rpm', 'rpm');
X('sqlite sqlite3', 'sqlite'); X('evtx', 'evtx'); X('dmp', 'minidump'); X('pcap', 'pcap'); X('pcapng', 'pcapng pcap'); X('wasm', 'wasm'); X('dex', 'dex'); X('woff', 'woff'); X('woff2', 'woff2'); X('ttf', 'ttf'); X('otf', 'otf');
const EXT_SUBTYPE = { docx: 'docx', docm: 'docx', dotx: 'docx', dotm: 'docx', xlsx: 'xlsx', xlsm: 'xlsx', xltx: 'xlsx', xlsb: 'xlsx', pptx: 'pptx', pptm: 'pptx', potx: 'pptx', ppsx: 'pptx', apk: 'apk', epub: 'epub', odt: 'odf', ods: 'odf', odp: 'odf' };
const EXEC_EXT = ['exe','dll','scr','com','sys','ocx','msi','cpl','drv'], SCRIPT_EXT = ['js','vbs','vbe','ps1','bat','cmd','sh','py','hta','wsf','jse','php','rb','pl'];
const TEXT_EXT = ['txt','csv','tsv','log','md','json','xml','html','htm','css','ini','cfg','conf','yaml','yml','svg'];
const DISGUISE_FAMILIES = ['executable', 'shortcut'];

const le16 = (b, o) => b[o] | (b[o + 1] << 8), le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0, be16 = (b, o) => (b[o] << 8) | b[o + 1], be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const latin1 = () => new TextDecoder('latin1');
/* Readable-text test: no NUL bytes, almost no control characters, and valid UTF-8 (or plausible legacy 8-bit text). */
function looksText(head) {
  if (!head.length) return false;
  if (head.length >= 2 && ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff))) return true;
  let ctrl = 0, high = 0;
  for (const b of head) { if (b === 0) return false; if ((b < 32 && b !== 9 && b !== 10 && b !== 12 && b !== 13) || b === 127) ctrl++; else if (b >= 128) high++; }
  if (ctrl / head.length > 0.01) return false;
  if (!high) return true;
  for (let cut = 0; cut < 4; cut++) { try { new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, head.length - cut)); return true; } catch (e) { /* try a shorter prefix: the sample may end mid-character */ } }
  return high / head.length < 0.05;
}
const VALIDATE = {
  png: b => (b.length >= 16 && String.fromCharCode(b[12], b[13], b[14], b[15]) === 'IHDR') ? 'IHDR chunk present.' : '',
  pdf: b => /^%PDF-\d\.\d/.test(String.fromCharCode(...b.subarray(0, 8))) ? 'Version header present.' : '',
  elf: b => (b.length >= 20 && (b[4] === 1 || b[4] === 2) && (b[5] === 1 || b[5] === 2) && b[6] === 1) ? 'ELF identification bytes are valid.' : '',
  jpeg: b => (b.length > 4 && (b[3] >= 0xe0 && b[3] <= 0xef || b[3] === 0xdb || b[3] === 0xc0 || b[3] === 0xfe)) ? 'Valid marker follows the SOI.' : '',
  lnk: b => (b.length >= 20 && [0x01,0x14,0x02,0,0,0,0,0,0xc0,0,0,0,0,0,0,0x46].every((v, i) => b[4 + i] === v)) ? 'Shell link CLSID present.' : ''
};
function identify(bytes, name) {
  name = String(name || ''); const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  const n = bytes.length, head = bytes.subarray(0, 4096), text = looksText(head);
  const mk = (id, label, family, confidence, basis, extra) => Object.assign({ id, name: label, family, ext, matched: confidence === 'verified' || confidence === 'signature', confidence, basis }, extra || {});
  const at = (magic, off) => n >= off + magic.length && magic.every((v, i) => bytes[off + i] === v);
  const hx = magic => magic.map(v => v.toString(16).padStart(2, '0')).join(' ');
  if (!n) return mk('unknown', 'Empty file', 'unknown', 'unknown', 'The file contains no bytes.');
  for (const [id, label, family, magic] of SIGS) {
    if (!at(magic, 0)) continue;
    if (magic.length <= 4 && magic.every(v => v >= 32 && v < 127) && text) continue; // a text file that merely starts with these letters
    const note = VALIDATE[id] ? VALIDATE[id](bytes) : '';
    return mk(id, label, family, note ? 'verified' : 'signature', 'Magic bytes ' + hx(magic) + ' at offset 0.' + (note ? ' ' + note : ''));
  }
  if (at([0xca, 0xfe, 0xba, 0xbe], 0) && n >= 8) { // Java class and Mach-O universal binaries share this magic
    const count = be32(bytes, 4), major = be16(bytes, 6);
    if (count >= 1 && count <= 30) return mk('macho-fat', 'Mach-O universal binary', 'executable', 'signature', 'Magic CA FE BA BE; architecture count ' + count + '.');
    if (major >= 45 && major <= 80) return mk('javaclass', 'Java class file', 'executable', 'verified', 'Magic CA FE BA BE; class-file major version ' + major + '.');
    return mk('javaclass', 'Java class or Mach-O universal binary (ambiguous)', 'executable', 'partial', 'Magic CA FE BA BE only; version fields are not plausible for either format.');
  }
  if (at(A('RIFF'), 0) && n >= 12) { const t = String.fromCharCode(...bytes.subarray(8, 12)); const m = { 'WEBP': ['webp', 'WebP image', 'image'], 'WAVE': ['wav', 'WAV audio', 'media'], 'AVI ': ['avi', 'AVI video', 'media'] }[t]; if (m) return mk(m[0], m[1], m[2], 'verified', 'RIFF container with form type "' + t.trim() + '".'); return mk('riff', 'RIFF container (' + t.replace(/[^\x20-\x7e]/g, '?') + ')', 'media', 'signature', 'RIFF magic; form type not recognised.'); }
  if (n >= 12 && at(A('ftyp'), 4)) { const brand = String.fromCharCode(...bytes.subarray(8, 12)); return brand === 'qt  ' ? mk('mov', 'QuickTime movie', 'media', 'verified', 'ftyp box with brand "qt".') : mk('mp4', 'MP4 / ISO base media file', 'media', 'verified', 'ftyp box with brand "' + brand.replace(/[^\x20-\x7e]/g, '?') + '".'); }
  if (n > 262 && at(A('ustar'), 257)) return mk('tar', 'TAR archive', 'archive', 'verified', '"ustar" marker at offset 257.');
  if (n > 0x8005 && at(A('CD001'), 0x8001)) return mk('iso', 'ISO 9660 disc image', 'archive', 'verified', '"CD001" descriptor at offset 0x8001.');
  if (at([0x4d, 0x5a], 0)) {
    if (n >= 0x40) { const pe = le32(bytes, 0x3c); if (pe + 4 <= n && at([0x50, 0x45, 0, 0], pe)) return mk('pe', 'Windows PE executable (EXE / DLL / SYS)', 'executable', 'verified', 'MZ header at offset 0 and PE signature at 0x' + pe.toString(16) + '.'); }
    if (!text) return mk('mz', 'DOS MZ executable (PE header missing, damaged or truncated)', 'executable', 'partial', 'Only the 2-byte "MZ" marker matched and no valid PE header was found.');
  }
  if (at([0x1f, 0x8b, 0x08], 0)) return mk('gzip', 'GZIP archive', 'archive', 'signature', 'Magic 1F 8B with deflate method byte.');
  if (at(A('BZh'), 0) && n >= 10 && bytes[3] >= 0x31 && bytes[3] <= 0x39 && at([0x31, 0x41, 0x59, 0x26, 0x53, 0x59], 4)) return mk('bzip2', 'BZip2 archive', 'archive', 'verified', '"BZh" header and block magic present.');
  if (at(A('BM'), 0) && n >= 26 && le32(bytes, 6) === 0 && [12, 40, 52, 56, 64, 108, 124].includes(le32(bytes, 14))) return mk('bmp', 'BMP image', 'image', 'signature', '"BM" header with a valid DIB header size.');
  if (at([0, 0, 1, 0], 0) && n >= 22 && le16(bytes, 4) >= 1 && le16(bytes, 4) <= 255 && bytes[9] === 0 && n >= 6 + 16 * le16(bytes, 4)) return mk('ico', 'Windows icon', 'image', 'signature', 'Icon directory header with ' + le16(bytes, 4) + ' image(s).');
  if (at(A('ID3'), 0) && n >= 10 && bytes[3] <= 4 && bytes[4] !== 0xff && (bytes[5] & 0x0f) === 0) return mk('mp3', 'MP3 audio (ID3 tag)', 'media', 'signature', 'ID3v2 tag header.');
  if (at([0, 1, 0, 0], 0) && n >= 12 && be16(bytes, 4) >= 1 && be16(bytes, 4) <= 80 && n >= 12 + 16 * be16(bytes, 4)) return mk('ttf', 'TrueType font', 'font', 'signature', 'sfnt header with ' + be16(bytes, 4) + ' table(s).');
  if (text) {
    const bomLE = bytes[0] === 0xff && bytes[1] === 0xfe, bomBE = bytes[0] === 0xfe && bytes[1] === 0xff;
    let s = ''; try { s = new TextDecoder(bomLE ? 'utf-16le' : bomBE ? 'utf-16be' : 'utf-8').decode(head.subarray(0, 192)); } catch (e) { /* leave empty */ }
    s = s.replace(/^\ufeff/, '').trimStart().toLowerCase();
    const enc = bomLE || bomBE ? ' (UTF-16)' : '';
    if (/^#![ \t]*\/\S+/.test(s)) return mk('shebang', 'Script with interpreter line (#!)', 'script', 'signature', 'Text starts with "#!" and an interpreter path.');
    if (SCRIPT_EXT.includes(ext)) return mk('scripttext', 'Script / source text (extension hint)' + enc, 'script', 'heuristic', 'Readable text; script type is inferred from the ".' + ext + '" extension only.');
    const label = s.startsWith('<?xml') ? 'XML text' : (s.startsWith('<!doctype html') || s.startsWith('<html')) ? 'HTML text' : 'Plain text';
    return mk('text', label + enc, 'text', 'heuristic', 'Readable text with no binary signature.');
  }
  return mk('unknown', 'Unknown / generic binary', 'unknown', 'unknown', 'No known signature matched and the content is not readable text.');
}
const CLAIM = ext => EXT_EXPECT[ext] ? (ID_LABEL[EXT_EXPECT[ext][0]] || EXT_EXPECT[ext][0]) : TEXT_EXT.includes(ext) ? 'text' : SCRIPT_EXT.includes(ext) ? 'script text' : null;
/* Compare what the extension claims with what the bytes show. Returns a state plus plain-language detail. */
function compareExtension(sig, ext, subtype) {
  const textual = sig.family === 'text' || sig.family === 'script', disguise = DISGUISE_FAMILIES.includes(sig.family);
  const res = (state, detail, severity) => ({ state, detail, severity: severity || null, claims: CLAIM(ext) });
  if (!ext) return res('no-extension', 'The file has no extension, so there is nothing to compare.');
  const exp = EXT_EXPECT[ext];
  if (exp) {
    if (exp.includes(sig.id)) {
      const want = EXT_SUBTYPE[ext];
      if (sig.id === 'zip' && want && subtype && subtype !== want) return res('subtype-mismatch', '.' + ext + ' files are ZIP-based ' + want.toUpperCase() + ' packages, but this archive does not contain the expected ' + want.toUpperCase() + ' parts (found: ' + subtype + ').', 'low');
      return res('consistent', '.' + ext + ' is consistent with the identified signature (' + sig.name + ').');
    }
    if (textual || sig.id === 'unknown' || sig.id === 'mz' || (sig.id === 'riff')) return res('no-signature', '.' + ext + ' normally holds ' + (ID_LABEL[exp[0]] || exp[0]) + ', but the content is identified as: ' + sig.name + ' (' + sig.confidence + ').', 'low');
    return res('mismatch', '.' + ext + ' normally holds ' + (ID_LABEL[exp[0]] || exp[0]) + ', but the content has a ' + sig.name + ' signature.', disguise ? 'high' : 'medium');
  }
  if (TEXT_EXT.includes(ext) || SCRIPT_EXT.includes(ext)) {
    if (textual) return res('consistent', '.' + ext + ' is consistent with readable text content.');
    if (sig.id === 'unknown') return res('binary-in-text-ext', '.' + ext + ' suggests text, but the content is binary with no recognised signature (it may be compressed, encrypted or corrupt).', 'low');
    return res('mismatch', '.' + ext + ' suggests text, but the content has a ' + sig.name + ' signature.', disguise ? 'high' : 'medium');
  }
  if (sig.id === 'pe') return res('mismatch', 'A Windows PE executable is stored under the unrecognised extension ".' + ext + '".', 'medium');
  return res('unrecognized-extension', 'The extension ".' + ext + '" has no comparison rule, so no mismatch can be assessed.');
}

/* ---------- Keyword table: [term, label, group, severity, why it can matter] ---------- */
const KEYWORDS = [
  ['powershell','PowerShell reference','command','medium','PowerShell is a legitimate admin shell that is also widely used to run downloaded or encoded commands.'],
  ['cmd.exe','Command shell reference','command','low','Programs spawn the Windows command shell for both legitimate and abusive purposes.'],
  ['wscript.shell','Windows Script Host shell object','script','medium','Lets scripts run programs and edit the registry.'],
  ['mshta','MSHTA reference','command','medium','mshta.exe runs HTML applications and is commonly abused to proxy execution.'],
  ['rundll32','Rundll32 reference','command','low','A signed Windows binary frequently used to launch DLL code.'],
  ['regsvr32','Regsvr32 reference','command','medium','A signed Windows binary sometimes abused to run scripts or DLLs.'],
  ['certutil','Certutil reference','command','medium','A certificate tool that can also download and decode files.'],
  ['bitsadmin','BITS job reference','network','medium','Background Intelligent Transfer Service can download files quietly.'],
  ['/bin/sh','Unix shell path','command','low','A shell invoked by a program can run arbitrary commands.'],['/bin/bash','Unix shell path','command','low','A shell invoked by a program can run arbitrary commands.'],
  ['chmod +x','Permission change to executable','command','medium','Making a downloaded file executable is a typical step in Unix droppers.'],['wget ','wget download command','network','medium','Command-line download utility.'],['curl ','curl download command','network','low','Command-line transfer utility; very common in legitimate scripts.'],
  ['.onion','Tor hidden-service address','network','high','Onion addresses are used to hide server locations.'],
  ['urldownloadtofile','URLDownloadToFile API name','network','medium','Windows API that downloads a file from a URL.'],['internetopen','WinINet API name','network','low','Windows networking API used by many applications.'],['wsastartup','Winsock API name','network','low','Indicates socket networking support.'],
  ['currentversion\\run','Registry Run key path','persistence','high','Programs listed under Run keys start at logon, a common persistence location.'],['autorun','Autorun reference','persistence','medium','Autorun mechanisms start code automatically.'],['schtasks','Scheduled task utility','persistence','medium','Scheduled tasks can re-launch software repeatedly.'],['crontab','Cron reference','persistence','low','Cron entries can run commands on a schedule.'],['launchagents','macOS LaunchAgents path','persistence','medium','Launch agents run at login on macOS.'],
  ['virtualalloc','VirtualAlloc API name','api','low','Allocates memory; common in all software but also used by loaders.'],['virtualprotect','VirtualProtect API name','api','medium','Changes memory permissions, sometimes to make data executable.'],['writeprocessmemory','WriteProcessMemory API name','api','high','Writes into another process, a technique associated with injection.'],['createremotethread','CreateRemoteThread API name','api','high','Starts a thread in another process, a technique associated with injection.'],['loadlibrary','LoadLibrary API name','api','low','Very common dynamic-loading API.'],['getprocaddress','GetProcAddress API name','api','low','Resolves functions at runtime; common in legitimate and packed code.'],['isdebuggerpresent','Debugger check API name','api','medium','Programs may check for debuggers to hinder analysis.'],['winexec','WinExec API name','api','medium','Launches programs.'],['shellexecute','ShellExecute API name','api','low','Launches programs or documents.'],
  ['getasynckeystate','Key-state API name','credential','medium','Reads keyboard state; used by keyloggers but also by games and accessibility tools.'],['setwindowshookex','Windows hook API name','credential','medium','Installs input or event hooks.'],['keylog','Keylogging term','credential','high','Literal reference to keystroke logging.'],['password','Password term','credential','low','Appears in many legitimate programs and forms.'],['mimikatz','Credential-theft tool name','credential','high','Name of a well-known credential-dumping tool.'],['/etc/shadow','Unix shadow password file','credential','high','Holds password hashes on Unix systems.'],
  ['-encodedcommand','PowerShell encoded command flag','script','high','Hides the command being run behind Base64.'],['frombase64string','Base64 decode call','script','medium','Used to decode hidden payloads, but also common in normal code.'],['invoke-expression','Invoke-Expression','script','medium','Runs a string as code.'],['downloadstring','DownloadString call','script','high','Fetches text from a URL, often to run it.'],['eval(','eval( call','script','low','Runs a string as code; common in legitimate JavaScript.'],['fromcharcode','String.fromCharCode','script','low','Frequently used to assemble obfuscated strings.'],['activexobject','ActiveXObject','script','medium','Gives scripts access to Windows components.'],
  ['vbaproject.bin','Office VBA macro project','document','medium','Indicates the Office file contains macros, a common malware delivery format.'],['autoopen','AutoOpen macro name','document','high','Macro that runs automatically when a document opens.'],['document_open','Document_Open macro name','document','high','Macro that runs automatically when a document opens.'],['/javascript','PDF JavaScript action','document','medium','PDF JavaScript can run code in some readers.'],['/openaction','PDF OpenAction','document','medium','Action that runs when the PDF opens.'],['/launch','PDF Launch action','document','high','PDF action that can start external programs.'],['/embeddedfile','PDF embedded file','document','low','PDFs can carry other files inside.'],
  ['bitcoin','Cryptocurrency reference','impact','low','Payment demands often use cryptocurrency, but so do many legitimate apps.'],['ransom','Ransom term','impact','high','Literal ransom wording.'],['vssadmin','Volume Shadow Copy utility','impact','high','Deleting shadow copies prevents recovery; typical of ransomware.'],['bcdedit','Boot configuration tool','impact','medium','Can disable recovery options.']
];
const GROUP_LABEL = { command:'Command execution', network:'Network', persistence:'Persistence', api:'API usage', credential:'Credential access', script:'Scripting / obfuscation', document:'Document-borne', impact:'Impact / extortion' };

/* ---------- Entropy ---------- */
const H = c => { let t = 0; for (const n of c) t += n; let h = 0; if (t) for (const n of c) if (n) { const p = n / t; h -= p * Math.log2(p); } return h; };
function entropyBand(h, size) {
  if (size < 256) return 'Sample too small for a reliable estimate';
  return h < 2 ? 'Very low — highly repetitive' : h < 5 ? 'Typical of text or structured data' : h < 6.8 ? 'Typical of compiled code or mixed data' : h < 7.5 ? 'Elevated — possible compression or packing' : 'Very high — consistent with compression or encryption';
}
async function entropyProfile(bytes, progress) {
  const n = Math.max(1, Math.min(LIMITS.blocks, Math.ceil(bytes.length / 256))), size = Math.ceil(bytes.length / n), total = new Array(256).fill(0), blocks = [];
  const y = makeYielder();
  for (let b = 0; b < n; b++) {
    const c = new Array(256).fill(0), end = Math.min(bytes.length, (b + 1) * size);
    for (let i = b * size; i < end; i++) c[bytes[i]]++;
    for (let i = 0; i < 256; i++) total[i] += c[i];
    blocks.push({ start: b * size, end, h: H(c) });
    if (await y()) progress && progress((b + 1) / n);
  }
  return { overall: H(total), blocks, blockSize: size, histogram: total, band: entropyBand(H(total), bytes.length) };
}
function sectionEntropy(bytes, off, len) { const c = new Array(256).fill(0); for (let i = off; i < Math.min(bytes.length, off + len); i++) c[bytes[i]]++; return H(c); }

/* ---------- Strings + keyword scan (single chunked pass) ---------- */
const printable = b => (b >= 32 && b <= 126) || b === 9;
const WORDC = /[a-z0-9]/i, URL_RE = /\b(?:https?|ftp):\/\/[^\s"'<>\\)\]}|^`]+/gi, IP_RE = /\d{1,3}(?:\.\d{1,3}){3}/g;
const NAMESPACE_HOSTS = new Set(['www.w3.org', 'w3.org', 'schemas.microsoft.com', 'schemas.openxmlformats.org', 'purl.org', 'schemas.xmlsoap.org', 'xmlns.com', 'ns.adobe.com', 'www.openoffice.org', 'openoffice.org', 'docs.oasis-open.org', 'www.iana.org', 'www.apple.com', 'schemas.android.com']);
function isReservedIp(p) { const [a, b, c] = p; return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113); }
const parseIp = s => { const p = s.split('.'); return p.length === 4 && p.every(x => /^\d{1,3}$/.test(x) && +x <= 255 && !(x.length > 1 && x[0] === '0')) ? p.map(Number) : null; };
function classifyUrl(url) {
  const m = /^[a-z]+:\/\/(?:[^@\/?#]*@)?(\[[^\]]*\]|[^:\/?#]*)/i.exec(url), host = m ? m[1].toLowerCase() : '';
  let kind = 'external';
  if (!host) kind = 'malformed'; else if (/\.onion$/.test(host)) kind = 'onion';
  else if (parseIp(host)) kind = isReservedIp(parseIp(host)) ? 'local' : 'ip';
  else if (host === 'localhost' || host.endsWith('.localhost')) kind = 'local';
  else if (/(^|\.)example\.(com|org|net)$/.test(host) || /\.(invalid|example|test)$/.test(host)) kind = 'example';
  else if (NAMESPACE_HOSTS.has(host)) kind = 'namespace';
  return { host, kind };
}
async function extractStrings(bytes, progress) {
  const items = [], hits = new Map(), tags = {}, urlMap = new Map(), ipMap = new Map(), dec = latin1(), dec16 = new TextDecoder('utf-16le'); let total = 0, flagged = 0;
  const add = (text, offset, enc) => {
    if (text.trim().length < LIMITS.minString) return;
    total++; const lower = text.toLowerCase(), pos = i => offset + (enc === 'utf16' ? i * 2 : i); let tag = 'text';
    for (const k of KEYWORDS) {
      const term = k[0], leftBound = WORDC.test(term[0]); let from = 0, idx, h = null;
      while ((idx = lower.indexOf(term, from)) >= 0) {
        from = idx + term.length;
        if (leftBound && idx > 0 && WORDC.test(lower[idx - 1])) continue; // "retrieval(" must not match "eval("
        const ctx = text.slice(Math.max(0, idx - 40), idx + term.length + 40);
        h = h || hits.get(term) || { term, label: k[1], group: k[2], severity: k[3], why: k[4], count: 0, offset: pos(idx), sample: ctx.slice(0, 120), occurrences: [] };
        h.count++; if (h.occurrences.length < LIMITS.maxOccurrences) h.occurrences.push({ offset: pos(idx), enc, length: term.length * (enc === 'utf16' ? 2 : 1), context: ctx });
      }
      if (h) { hits.set(term, h); if (tag === 'text' || k[3] === 'high') tag = k[2]; }
    }
    const spans = [];
    if (text.includes('://')) { URL_RE.lastIndex = 0; let m; while ((m = URL_RE.exec(text))) { const u = m[0].replace(/[.,;:!?'"]+$/, ''); spans.push([m.index, m.index + u.length]); const old = urlMap.get(u); if (old) old.count++; else if (urlMap.size < LIMITS.maxUrls) { const c = classifyUrl(u); urlMap.set(u, { url: u.slice(0, 200), offset: pos(m.index), enc, length: u.length * (enc === 'utf16' ? 2 : 1), kind: c.kind, host: c.host, count: 1 }); } } }
    if (/\d\.\d/.test(text)) {
      IP_RE.lastIndex = 0; let m;
      while ((m = IP_RE.exec(text))) {
        const i = m.index, end = i + m[0].length, prev = text[i - 1] || '', next = text[end] || '';
        if (spans.some(s => i >= s[0] && i < s[1])) continue;
        if (/\d/.test(prev) || (prev === '.' && /\d/.test(text[i - 2] || '')) || /\d/.test(next) || (next === '.' && /\d/.test(text[end + 1] || ''))) continue;
        const p = parseIp(m[0]); if (!p) continue;
        const old = ipMap.get(m[0]); if (old) { old.count++; continue; } if (ipMap.size >= LIMITS.maxUrls) continue;
        const before = lower.slice(Math.max(0, i - 24), i), kind = isReservedIp(p) ? 'reserved' : /(?:version|ver|v|build|rev|release|assembly)[\s:=_"'-]*$/.test(before) ? 'version-like' : 'public';
        ipMap.set(m[0], { ip: m[0], offset: pos(i), enc, length: m[0].length * (enc === 'utf16' ? 2 : 1), kind, count: 1, context: text.slice(Math.max(0, i - 40), end + 40) });
      }
    }
    if (tag === 'text' && /^[a-z]:\\|^\/[\w.-]+\/[\w.\/-]+/i.test(text)) tag = 'path';
    tags[tag] = (tags[tag] || 0) + 1;
    const rec = { text: text.length > LIMITS.maxStringLen ? text.slice(0, LIMITS.maxStringLen) + '…' : text, offset, enc, tag };
    if (items.length < LIMITS.maxStrings) items.push(rec); else if (tag !== 'text' && flagged < LIMITS.maxFlagged) { items.push(rec); flagged++; } // flagged strings are never crowded out by ordinary ones
  };
  const n = bytes.length, y = makeYielder(); let start = -1;
  const flush = end => { if (start >= 0 && end - start >= LIMITS.minString) add(dec.decode(bytes.subarray(start, end)), start, 'ascii'); start = -1; };
  for (let i = 0; i < n; i++) {
    if (printable(bytes[i])) { if (start < 0) start = i; } else flush(i);
    if ((i & 0xffff) === 0xffff && await y()) progress && progress(0.9 * i / n);
  }
  flush(n);
  let nextCheck = 0;
  for (let i = 0; i < n - 1;) { // UTF-16LE: printable byte followed by 0x00
    if (printable(bytes[i]) && bytes[i + 1] === 0) { let j = i; while (j < n - 1 && printable(bytes[j]) && bytes[j + 1] === 0) j += 2; if ((j - i) / 2 >= LIMITS.minString) add(dec16.decode(bytes.subarray(i, j)), i, 'utf16'); i = j; } else i++;
    if (i >= nextCheck) { nextCheck = i + 65536; if (await y()) progress && progress(0.9 + 0.1 * i / n); }
  }
  items.sort((a, b) => a.offset - b.offset);
  const urlDetails = [...urlMap.values()], ipDetails = [...ipMap.values()], pub = ipDetails.filter(x => x.kind === 'public');
  return { items, total, truncated: total > items.length, tags, hits: [...hits.values()], urls: urlDetails.filter(u => u.kind !== 'namespace' && u.kind !== 'example').slice(0, 25).map(u => u.url), urlDetails, ips: pub.length, ipSample: pub.length ? pub[0].ip : '', ipDetails };
}

/* ---------- Format-specific structure parsing (bounds-checked) ---------- */
function parsePE(b) {
  if (b.length < 0x40) return null; const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), pe = dv.getUint32(0x3c, true);
  if (pe < 0 || pe + 24 > b.length || dv.getUint32(pe, true) !== 0x4550) return { valid: false };
  const machine = dv.getUint16(pe + 4, true), nsec = dv.getUint16(pe + 6, true), ts = dv.getUint32(pe + 8, true), optSize = dv.getUint16(pe + 20, true), chars = dv.getUint16(pe + 22, true);
  const opt = pe + 24, magic = opt + 2 <= b.length ? dv.getUint16(opt, true) : 0, sub = opt + 70 <= b.length ? dv.getUint16(opt + 68, true) : 0;
  const MACH = { 0x14c: 'x86 (32-bit)', 0x8664: 'x64', 0x1c0: 'ARM', 0xaa64: 'ARM64' }, SUB = { 1: 'Native', 2: 'Windows GUI', 3: 'Windows console' };
  const sections = []; let p = opt + optSize;
  for (let i = 0; i < Math.min(nsec, 96) && p + 40 <= b.length; i++, p += 40) {
    const name = String.fromCharCode(...b.subarray(p, p + 8)).replace(/\0+$/, '').replace(/[^\x20-\x7e]/g, '?'), rawSize = dv.getUint32(p + 16, true), rawPtr = dv.getUint32(p + 20, true), fl = dv.getUint32(p + 36, true);
    sections.push({ name, rawSize, rawPtr, exec: !!(fl & 0x20000000), write: !!(fl & 0x80000000), entropy: rawSize && rawPtr < b.length ? sectionEntropy(b, rawPtr, rawSize) : 0 });
  }
  const lastEnd = sections.reduce((m, x) => Math.max(m, x.rawSize ? x.rawPtr + x.rawSize : 0), 0), overlaySize = lastEnd && lastEnd < b.length ? b.length - lastEnd : 0;
  return { valid: true, lastEnd, overlaySize, overlayEntropy: overlaySize >= 1024 ? sectionEntropy(b, lastEnd, Math.min(overlaySize, 1 << 20)) : 0, sectionsPastEof: sections.some(x => x.rawSize && x.rawPtr + x.rawSize > b.length), machine: MACH[machine] || '0x' + machine.toString(16), bits: magic === 0x20b ? 'PE32+' : magic === 0x10b ? 'PE32' : 'unknown', isDll: !!(chars & 0x2000), subsystem: SUB[sub] || String(sub), sectionCount: nsec, timestamp: ts, sections };
}
function parseELF(b) {
  if (b.length < 20) return null; const le = b[5] !== 2, dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const TYPE = { 1: 'Relocatable', 2: 'Executable', 3: 'Shared object / PIE', 4: 'Core dump' }, MACH = { 3: 'x86', 0x3e: 'x86-64', 0x28: 'ARM', 0xb7: 'AArch64', 0xf3: 'RISC-V' };
  const t = dv.getUint16(16, le), m = dv.getUint16(18, le);
  return { bits: b[4] === 2 ? '64-bit' : '32-bit', endian: le ? 'little-endian' : 'big-endian', type: TYPE[t] || String(t), machine: MACH[m] || '0x' + m.toString(16) };
}

/* ---------- Container structure, integrity and hex helpers (all bounds-checked) ---------- */
const ZIP_LABEL = { docx: 'Office Open XML Word document (ZIP container)', xlsx: 'Office Open XML spreadsheet (ZIP container)', pptx: 'Office Open XML presentation (ZIP container)', ooxml: 'Office Open XML package (ZIP container)', apk: 'Android package (APK, ZIP container)', jar: 'Java archive (JAR, ZIP container)', epub: 'EPUB e-book (ZIP container)', odf: 'OpenDocument file (ZIP container)', zip: 'ZIP archive' };
function zipSubtype(names) {
  const has = p => names.some(n => n.startsWith(p)), lower = names.map(n => n.toLowerCase());
  if (lower.includes('[content_types].xml')) return has('word/') ? 'docx' : has('xl/') ? 'xlsx' : has('ppt/') ? 'pptx' : 'ooxml';
  if (lower.includes('androidmanifest.xml') && lower.includes('classes.dex')) return 'apk';
  if (lower.includes('meta-inf/manifest.mf') || lower.some(n => n.endsWith('.class'))) return 'jar';
  if (lower.includes('meta-inf/container.xml')) return 'epub';
  if (lower.includes('mimetype') && lower.includes('content.xml')) return 'odf';
  return 'zip';
}
function parseZip(b) {
  const n = b.length; if (n < 22) return { valid: false, reason: 'The file is shorter than a ZIP end record.' };
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength); let eocd = -1;
  for (let i = n - 22; i >= Math.max(0, n - 22 - 65535); i--) if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 5 && b[i + 3] === 6) { eocd = i; break; }
  if (eocd < 0) return { valid: false, reason: 'End-of-central-directory record not found (the file may be truncated or damaged).' };
  const declared = dv.getUint16(eocd + 10, true), cdSize = dv.getUint32(eocd + 12, true), cdOff = dv.getUint32(eocd + 16, true);
  if (declared === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) return { valid: true, zip64: true, declared, parsed: 0, entries: [], names: [], subtype: 'zip', macro: false, encrypted: 0, traversal: false, note: 'ZIP64 archive: entry listing was not parsed.' };
  const isCd = p => p >= 0 && p + 46 <= n && dv.getUint32(p, true) === 0x02014b50;
  const offsetAdjusted = !isCd(cdOff); let p = offsetAdjusted ? eocd - cdSize : cdOff; // fall back for archives with prepended data; reported, never silent
  if (!isCd(p) && declared > 0) return { valid: false, reason: 'The central directory is not where the end record says it is (damaged or tampered archive).' };
  const dec = new TextDecoder('utf-8'), names = [], entries = []; let encrypted = 0, total = 0, maxRatio = 0, traversal = false, macro = false;
  for (let i = 0; i < Math.min(declared, 20000); i++) {
    if (p + 46 > n || dv.getUint32(p, true) !== 0x02014b50) break;
    const flags = dv.getUint16(p + 8, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true), nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    if (p + 46 + nl > n) break;
    const name = dec.decode(b.subarray(p + 46, p + 46 + nl)), enc = !!(flags & 1);
    names.push(name); if (enc) encrypted++; total += usize; if (csize > 0) maxRatio = Math.max(maxRatio, usize / csize);
    if (/(^|[\/\\])\.\.([\/\\]|$)/.test(name) || /^([\/\\]|[a-z]:)/i.test(name)) traversal = true;
    if (/(^|\/)vbaproject\.bin$/i.test(name)) macro = true;
    if (entries.length < 500) entries.push({ name: name.slice(0, 200), size: usize, csize, encrypted: enc });
    p += 46 + nl + el + cl;
  }
  return { valid: true, zip64: false, offsetAdjusted, declared, parsed: names.length, entries, names, subtype: zipSubtype(names), macro, encrypted, traversal, totalUncompressed: total, maxRatio, truncatedListing: names.length < declared };
}
function inspectIntegrity(bytes, sig, st) {
  const out = [], n = bytes.length, tail = latin1().decode(bytes.subarray(Math.max(0, n - 1024))), note = (label, status, detail) => out.push({ label, status, detail });
  if (sig.id === 'pdf') { const v = /^%PDF-(\d\.\d)/.exec(latin1().decode(bytes.subarray(0, 16))); note('PDF header', v ? 'ok' : 'warn', v ? 'Header declares PDF version ' + v[1] + '.' : 'No well-formed %PDF-x.y version header.'); note('PDF end marker', tail.includes('%%EOF') ? 'ok' : 'warn', tail.includes('%%EOF') ? '%%EOF found in the last 1 KB.' : 'No %%EOF in the last 1 KB: the file may be truncated or have data appended.'); }
  if (sig.id === 'png') { const iend = n >= 12 && latin1().decode(bytes.subarray(n - 8, n - 4)) === 'IEND'; note('PNG end chunk', iend ? 'ok' : 'warn', iend ? 'IEND chunk is the last chunk.' : 'File does not end with an IEND chunk (truncated or data appended).'); }
  if (sig.id === 'jpeg') { const eoi = bytes.subarray(Math.max(0, n - 16)).some((v, i, a) => v === 0xff && a[i + 1] === 0xd9); note('JPEG end marker', eoi ? 'ok' : 'warn', eoi ? 'End-of-image marker found near the end.' : 'No end-of-image marker found (possibly truncated).'); }
  if (sig.id === 'gif') note('GIF trailer', bytes[n - 1] === 0x3b ? 'ok' : 'warn', bytes[n - 1] === 0x3b ? 'Trailer byte present.' : 'Last byte is not the GIF trailer (0x3B).');
  if (sig.id === 'sqlite' && n >= 18) { const ps = be16(bytes, 16) === 1 ? 65536 : be16(bytes, 16); note('SQLite page size', ps && n % ps === 0 ? 'ok' : 'warn', ps && n % ps === 0 ? 'File size is a whole number of ' + ps + '-byte pages.' : 'File size is not a multiple of the declared page size (' + ps + ').'); }
  if (sig.id === 'zip' && st.zip) note('ZIP central directory', st.zip.valid && !st.zip.offsetAdjusted ? 'ok' : 'warn', st.zip.valid ? (st.zip.zip64 ? st.zip.note : st.zip.parsed + ' of ' + st.zip.declared + ' declared entries listed.' + (st.zip.offsetAdjusted ? ' The stored directory offset was wrong; the directory was located from its size (data prepended to the archive, or the header was altered).' : '')) : st.zip.reason);
  const pe = st.pe; if (pe && pe.valid) { note('PE section bounds', pe.sectionsPastEof ? 'warn' : 'ok', pe.sectionsPastEof ? 'At least one section claims raw data beyond the end of the file (truncated or malformed).' : 'All section raw data lies inside the file.'); if (pe.overlaySize) note('PE overlay', 'info', pe.overlaySize.toLocaleString() + ' bytes follow the last section (installers and signed files commonly have overlays).'); }
  return out;
}
function hexDump(bytes, offset, length, width) {
  width = width || 16; offset = Math.max(0, offset | 0); const rows = [], end = Math.min(bytes.length, offset + Math.max(0, length | 0));
  for (let o = offset; o < end; o += width) { const row = bytes.subarray(o, Math.min(end, o + width)); rows.push({ offset: o, hex: [...row].map(x => x.toString(16).padStart(2, '0')), ascii: [...row].map(x => (x >= 32 && x <= 126) ? String.fromCharCode(x) : '.').join('') }); }
  return rows;
}

/* ---------- Indicators and scoring ---------- */
function buildFindings(r) {
  const checks = [], inds = [], f = r.file, sig = r.signature, e = r.entropy, idn = r.identification, st = r.structure;
  const ind = (id, title, category, severity, evidence, why, benign, extra) => inds.push(Object.assign({ id, title, category, severity, strength: (WEAK_IDS.includes(id) || severity === 'low') ? 'weak' : 'moderate', evidence, why, benign, kind: 'static' }, extra || {}));
  const CONF = { verified: 'verified by magic bytes and internal structure', signature: 'matched by file signature (not structurally validated)', partial: 'weak partial signature only', heuristic: 'content heuristic; no signature', unknown: 'no recognised signature' };
  const hx = o => '0x' + o.toString(16);
  checks.push(['Format identification', sig.name + ' — ' + CONF[sig.confidence]]);
  checks.push(['Fingerprints calculated', 'SHA-256' + (r.hashes.sha1 ? ', SHA-1' : '') + (r.hashes.sha512 ? ', SHA-512' : '') + '.' + (r.hashes.sha1 && r.hashes.sha512 ? '' : ' SHA-1 and SHA-512 need the Web Crypto API, which is unavailable in this context.')]);
  checks.push(['Extension compared with signature', idn.comparison.detail]);
  checks.push(['Entropy estimated', e.overall.toFixed(3) + ' bits/byte across ' + e.blocks.length + ' block(s). ' + e.band]);
  checks.push(['Printable strings extracted', r.strings.total + ' strings of ' + LIMITS.minString + '+ characters (ASCII and UTF-16LE).']);
  r.integrity.filter(i => i.status === 'warn').forEach(i => checks.push(['Integrity note: ' + i.label, i.detail]));
  const ext = f.ext, name = f.name;
  if (/[\u202e]/.test(name)) ind('rlo-name', 'Right-to-left override in file name', 'Naming', 'high', 'The file name contains U+202E.', 'This control character reverses how part of a name is displayed and can hide a real extension.', 'Rare in legitimate files.');
  if (/\.(pdf|docx?|xlsx?|pptx?|txt|jpe?g|png|gif|zip|rtf)\.(exe|scr|com|bat|cmd|js|vbs|ps1|hta|lnk|dll)$/i.test(name)) ind('double-ext', 'Double file extension', 'Naming', 'medium', 'Name: ' + name, 'A document-like name followed by an executable extension is a classic way to disguise a program.', 'Occasionally produced by careless naming.');
  const cmp = idn.comparison;
  if (cmp.state === 'mismatch') ind('ext-mismatch', 'Extension does not match file signature', 'Naming', cmp.severity, cmp.detail, 'Files whose content differs from their extension may be disguised, or may simply be misnamed.', 'Renamed or mis-saved files are common.');
  else if (cmp.state === 'no-signature') EXEC_EXT.includes(ext) ? ind('ext-exec-nohdr', 'Executable extension without executable header', 'Naming', 'low', cmp.detail, 'The name claims executable content that the bytes do not show; the file may be truncated, corrupted or mislabeled.', 'Test or placeholder files.') : ind('ext-nosig', 'Extension claims a format the content does not show', 'Naming', 'low', cmp.detail, 'The bytes lack the signature this extension normally has; the file may be damaged, truncated or mislabeled.', 'Placeholders and text exports saved under the wrong extension are common.');
  else if (cmp.state === 'binary-in-text-ext') ind('ext-binary-text', 'Binary content under a text extension', 'Naming', 'low', cmp.detail, 'A text-style name on unreadable binary data can hide compressed or encrypted content.', 'Encrypted or compressed exports are sometimes given generic names.');
  else if (cmp.state === 'subtype-mismatch') ind('ext-subtype', 'Container contents do not match the extension', 'Naming', 'low', cmp.detail, 'The ZIP is valid but is not the kind of package its extension promises.', 'Hand-built or repackaged archives.');
  if (['pe', 'elf', 'macho', 'macho-fat'].includes(sig.id)) ind('exec-header', 'Executable file structure', 'Structure', 'low', sig.name + ' (' + sig.confidence + ')', 'Executable content can run code when launched. This is expected for software and is not evidence of malicious intent.', 'Almost all software has this structure.');
  if (SCRIPT_EXT.includes(ext)) ind('script-type', 'Script file type', 'Structure', 'low', '.' + ext + ' script file.', 'Script files are run by interpreters and are a common delivery format.', 'Scripts are also everyday automation tools.');
  if (sig.id === 'lnk') ind('lnk', 'Windows shortcut file', 'Structure', 'medium', sig.name, 'Shortcuts can launch commands with arguments and are used as lures.', 'Normal shortcuts exist everywhere.');
  const expectHigh = ['archive', 'image', 'media', 'font'].includes(sig.family) || sig.id === 'pdf';
  if (e.overall > 7.2 && r.size >= 256) { if (expectHigh) checks.push(['High entropy (expected)', 'High entropy is normal for ' + sig.name + ', so it is not counted as an indicator.']); else ind('entropy', 'High overall entropy', 'Entropy', 'low', e.overall.toFixed(3) + ' bits/byte.', 'High entropy is consistent with compression, encryption or packing, which can hide content from static inspection.', 'Legitimate compressed or encrypted data is also high-entropy.'); }
  else checks.push(['Entropy check', 'No unusually high entropy detected.']);
  const pe = st.pe;
  if (pe && pe.valid) {
    const packed = pe.sections.filter(s => /^(\.?upx|\.aspack|\.themida|\.vmp|\.petite|\.mpress)/i.test(s.name));
    if (packed.length) ind('pe-packer', 'Packer-style section names', 'Structure', 'medium', packed.map(s => s.name).join(', '), 'Section names such as UPX or Themida are left by executable packers, which compress or protect code.', 'Legitimate software is sometimes packed to save space.');
    const hot = pe.sections.filter(s => s.exec && s.entropy > 7.0);
    if (hot.length) ind('pe-hot-exec', 'High-entropy executable section', 'Structure', 'medium', hot.map(s => s.name + ' (' + s.entropy.toFixed(2) + ')').join(', '), 'Executable sections that look compressed or encrypted may be unpacked at runtime.', 'Some protected commercial software does this.');
    const wx = pe.sections.filter(s => s.exec && s.write);
    if (wx.length) ind('pe-wx', 'Writable and executable section', 'Structure', 'low', wx.map(s => s.name).join(', '), 'Sections that are both writable and executable make self-modifying code possible.', 'Some old or hand-written toolchains produce these.');
    if (pe.overlaySize >= 1024 && pe.overlayEntropy > 7.2) ind('pe-overlay-hot', 'High-entropy data appended after the last section', 'Structure', 'low', pe.overlaySize.toLocaleString() + ' byte overlay, entropy ' + pe.overlayEntropy.toFixed(2) + ' (first MB sampled).', 'Compressed or encrypted data appended to an executable can be a hidden payload.', 'Installers, self-extractors and signed files normally carry overlays.');
  }
  const zip = st.zip;
  if (zip && zip.valid) {
    if (zip.macro) ind('zip-macro', 'Office VBA macro project', 'Structure', 'medium', 'The archive contains a vbaProject.bin entry.', 'Indicates the Office file contains macros, a common malware delivery format.', 'Macros are widely used in legitimate business documents.');
    if (zip.traversal) ind('zip-traversal', 'Archive entry with a parent-directory or absolute path', 'Structure', 'medium', 'At least one entry name starts with / or contains "..".', 'Extracting such entries with a careless tool can write files outside the target folder.', 'Rare in legitimate archives.');
    if (zip.encrypted) ind('zip-encrypted', 'Encrypted archive entries', 'Structure', 'low', zip.encrypted + ' of ' + zip.parsed + ' entries are encrypted.', 'Encrypted contents cannot be inspected statically.', 'Password-protected archives are common for legitimate transfers.');
    if (zip.maxRatio > 1000 && zip.totalUncompressed > 100 * 1048576) ind('zip-ratio', 'Extreme compression ratio', 'Structure', 'low', 'Largest entry ratio about ' + Math.round(zip.maxRatio) + ':1; ' + E_fmt(zip.totalUncompressed) + ' uncompressed in total.', 'Very high ratios are used in decompression-bomb archives.', 'Highly repetitive data compresses extremely well.');
    checks.push(['Archive structure parsed', zip.zip64 ? zip.note : zip.parsed + ' of ' + zip.declared + ' entries listed; package type: ' + zip.subtype + '.']);
  }
  for (const k of r.strings.hits) {
    if (k.term === 'vbaproject.bin' && zip && zip.macro) continue; // already reported from the archive's own entry list
    ind('kw-' + k.term, k.label, 'Strings', k.severity, '"' + k.term + '" found ' + k.count + '×. First at offset ' + hx(k.offset) + '.', k.why + ' Context is unknown.', 'Matching text alone does not show that anything is executed.', { occurrences: k.occurrences });
  }
  const ud = r.strings.urlDetails, extUrls = ud.filter(u => u.kind === 'external'), ipUrls = ud.filter(u => u.kind === 'ip');
  if (extUrls.length) ind('urls', 'Embedded URLs', 'Strings', 'low', extUrls.length + ' distinct external URL(s), e.g. ' + extUrls[0].url, 'Embedded URLs can point to servers the file contacts.', 'Most URLs in software are documentation, update checks or licence links.', { occurrences: extUrls.slice(0, LIMITS.maxOccurrences).map(u => ({ offset: u.offset, enc: u.enc, length: u.length, context: u.url })) });
  if (ipUrls.length) ind('url-ip-host', 'URL that uses a raw IP address', 'Strings', 'low', ipUrls.length + ' URL(s) with an IP-address host, e.g. ' + ipUrls[0].url, 'Legitimate services are usually reached by name; raw addresses are common in ad-hoc download and callback infrastructure.', 'Internal tools and test servers also use bare addresses.', { occurrences: ipUrls.slice(0, LIMITS.maxOccurrences).map(u => ({ offset: u.offset, enc: u.enc, length: u.length, context: u.url })) });
  const pubIps = r.strings.ipDetails.filter(x => x.kind === 'public');
  if (pubIps.length) ind('ipv4', 'Public-looking IPv4 strings', 'Strings', 'low', pubIps.length + ' address(es), e.g. ' + pubIps[0].ip, 'Hard-coded addresses may point to servers the file contacts.', 'Version numbers and sample data can look like IP addresses.', { occurrences: pubIps.slice(0, LIMITS.maxOccurrences).map(x => ({ offset: x.offset, enc: x.enc, length: x.length, context: x.context })) });
  const skipped = r.strings.ipDetails.length - pubIps.length, nsUrls = ud.filter(u => u.kind === 'namespace' || u.kind === 'example').length;
  if (skipped || nsUrls) checks.push(['False-positive filtering', (skipped ? skipped + ' reserved, private or version-like address(es) ignored. ' : '') + (nsUrls ? nsUrls + ' schema/namespace or documentation URL(s) ignored.' : '')]);
  if (!inds.length) checks.push(['No obvious static red flags', 'Basic heuristics did not match any listed indicator. This does not establish that the file is safe.']);
  return { checks, indicators: inds, assessment: assess(r, inds) };
}
const E_fmt = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(2) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(2) + ' MB' : (n / 1073741824).toFixed(2) + ' GB';

/* ---------- Transparent assessment (rule-based triage; no numeric score) ----------
 * Every indicator has a SEVERITY (how serious the clue is if real) and a STRENGTH (how much it proves on its own):
 *   weak      contextual clues that are common in benign files (entropy, extensions, URLs, executable structure, low-severity strings)
 *   moderate  medium/high-severity strings or structures. Even these are never proof: a single keyword is never "strong".
 * Only a COMBINATION of independent evidence types can raise the tier above Moderate. A combination is "strong" only when every part includes a high-severity indicator. */
const RULES_VERSION = 'indicator-rules-2';
const WEAK_IDS = ['entropy', 'pe-wx', 'pe-overlay-hot', 'urls', 'ipv4', 'url-ip-host', 'script-type', 'exec-header', 'ext-subtype', 'ext-nosig', 'ext-binary-text', 'ext-exec-nohdr', 'zip-encrypted', 'zip-ratio'];
const KWIDS = g => KEYWORDS.filter(k => k[2] === g).map(k => 'kw-' + k[0]);
const SETS = {
  DOWNLOAD: ['kw-downloadstring', 'kw-urldownloadtofile', 'kw-bitsadmin', 'kw-wget ', 'kw-curl ', 'kw-certutil', 'kw-internetopen', 'url-ip-host'],
  EXEC: ['kw-powershell', 'kw-cmd.exe', 'kw-mshta', 'kw-rundll32', 'kw-regsvr32', 'kw-wscript.shell', 'kw-invoke-expression', 'kw-activexobject', 'kw-winexec', 'kw-shellexecute', 'kw-/bin/sh', 'kw-/bin/bash', 'kw-chmod +x'],
  ENCODE: ['kw--encodedcommand', 'kw-frombase64string', 'kw-fromcharcode', 'kw-eval('],
  DISGUISE: ['rlo-name', 'double-ext', 'ext-mismatch'], EXECUTABLE: ['exec-header', 'lnk'], PACKED: ['pe-packer', 'pe-hot-exec', 'entropy', 'pe-overlay-hot'],
  PERSIST: KWIDS('persistence'), CRED: KWIDS('credential'), DOC: ['zip-macro'].concat(KWIDS('document')), IMPACT: KWIDS('impact'),
  NETWORK: ['urls', 'ipv4', 'kw-.onion', 'kw-wsastartup'], PROCESS: ['kw-virtualalloc', 'kw-virtualprotect', 'kw-writeprocessmemory', 'kw-createremotethread', 'kw-loadlibrary', 'kw-getprocaddress'], ANTIDEBUG: ['kw-isdebuggerpresent']
};
const has = (...sets) => { const ids = [].concat(...sets); return i => ids.includes(i.id); };
const COMBOS = [
  { id: 'download-execute', title: 'Download and execute pattern', categories: ['Network', 'Execution'], legs: [['Retrieves remote content', has(SETS.DOWNLOAD)], ['Runs commands or interpreters', has(SETS.EXEC)]], why: 'Fetching remote content and running commands are the two halves of a typical dropper or loader.' },
  { id: 'encoded-execution', title: 'Encoded or obfuscated command execution', categories: ['Obfuscation', 'Execution'], legs: [['Encodes or decodes content', has(SETS.ENCODE)], ['Runs commands or interpreters', has(SETS.EXEC)]], why: 'Hiding a command in an encoded blob and then running it is a common way to evade simple inspection.' },
  { id: 'persistence-execution', title: 'Persistence together with execution', categories: ['Persistence', 'Execution'], legs: [['Startup or scheduling reference', has(SETS.PERSIST)], ['Executable or command-running content', has(SETS.EXEC, SETS.EXECUTABLE)]], why: 'Code that can run and also references ways to restart itself is consistent with persistent malware.' },
  { id: 'injection-chain', title: 'Process injection API chain', categories: ['Process manipulation'], legs: [['Writes into another process', has(['kw-writeprocessmemory'])], ['Starts a thread in another process', has(['kw-createremotethread'])]], why: 'Writing memory and then starting a remote thread is the classic code-injection sequence.' },
  { id: 'credential-network', title: 'Credential-related strings with network capability', categories: ['Credential access', 'Network'], legs: [['Credential or input-capture strings', has(SETS.CRED)], ['Network or download strings', has(SETS.DOWNLOAD, SETS.NETWORK)]], why: 'Capturing credentials is most harmful when the data can also be sent somewhere.' },
  { id: 'disguised-executable', title: 'Executable disguised by its name', categories: ['Obfuscation'], legs: [['Deceptive file name or extension', has(SETS.DISGUISE)], ['Executable structure', has(SETS.EXECUTABLE)]], why: 'A program presented as a document, image or text file is a standard social-engineering trick.' },
  { id: 'packed-executable', title: 'Packed or protected executable', categories: ['Obfuscation'], legs: [['Packing or high-entropy signs', has(SETS.PACKED)], ['Executable structure', has(SETS.EXECUTABLE)]], why: 'Executables that hide their code from static inspection need dynamic analysis to be understood.' },
  { id: 'macro-active-content', title: 'Document with active content that can run or fetch code', categories: ['Document-borne code', 'Execution'], legs: [['Macro or document action', has(SETS.DOC)], ['Command or download strings', has(SETS.EXEC, SETS.DOWNLOAD)]], why: 'Macros and document actions become dangerous when paired with command-running or download strings.' },
  { id: 'ransom-pattern', title: 'Ransom wording with recovery-inhibiting or payment strings', categories: ['Impact'], legs: [['Ransom wording', has(['kw-ransom'])], ['Shadow-copy, boot-recovery or payment strings', has(['kw-vssadmin', 'kw-bcdedit', 'kw-bitcoin'])]], why: 'Ransomware typically combines extortion wording with deleting backups or requesting payment.' }
];
const TIER_LABEL = { none: 'No indicators', low: 'Low', moderate: 'Moderate', elevated: 'Elevated', high: 'High' };
const TIER_RULES = [
  ['none', 'No listed indicator matched. This does not show the file is safe.'],
  ['low', 'Only weak signals, or a single moderate signal.'],
  ['moderate', 'One high-severity moderate signal, or two or more moderate signals, with no corroborating combination.'],
  ['elevated', 'At least one corroborating combination: independent evidence types that together match a known attack pattern, with at least one moderate signal.'],
  ['high', 'A strong combination (every part includes a high-severity indicator), or two or more combinations of which at least one involves a high-severity indicator.']
];
const LIMITATIONS = [
  'Static analysis only: the specimen was never executed, so nothing here is observed run-time behavior.',
  'Pattern matching shows that text is present, not that it is used. Documentation, security tools and training material contain the same strings.',
  'Compressed, encrypted or packed content cannot be inspected. Finding nothing does not mean a file is safe.',
  'No signature database, reputation service or sandbox is used. The result is a rule-based triage, not a verdict and not a malware probability.',
  'Entropy, file extensions and single keywords are treated as clues and are never treated as proof.'
];
function evalCombos(inds) {
  const out = [];
  for (const c of COMBOS) {
    const legs = c.legs.map(([name, test]) => ({ name, items: inds.filter(test) }));
    if (legs.some(l => !l.items.length)) continue;
    const all = [].concat(...legs.map(l => l.items)); if (!all.some(i => i.strength === 'moderate')) continue; // weak + weak is noise
    out.push({ id: c.id, title: c.title, categories: c.categories, why: c.why, hasHigh: all.some(i => i.severity === 'high'), strength: legs.every(l => l.items.some(i => i.severity === 'high')) ? 'strong' : 'supported', legs: legs.map(l => ({ name: l.name, ids: l.items.map(i => i.id), titles: l.items.map(i => i.title) })) });
  }
  return out;
}
function assess(r, inds) {
  const sev = { high: 0, medium: 0, low: 0 }; inds.forEach(i => sev[i.severity]++);
  const moderate = inds.filter(i => i.strength === 'moderate'), combos = evalCombos(inds), strong = combos.filter(c => c.strength === 'strong'), reasoning = [];
  let tier, rule;
  if (!inds.length) { tier = 'none'; rule = 'none'; } else if (strong.length || (combos.length >= 2 && combos.some(c => c.hasHigh))) { tier = 'high'; rule = 'high'; } else if (combos.length) { tier = 'elevated'; rule = 'elevated'; } else if (moderate.some(i => i.severity === 'high') || moderate.length >= 2) { tier = 'moderate'; rule = 'moderate'; } else { tier = 'low'; rule = 'low'; }
  reasoning.push(inds.length + ' indicator(s): ' + sev.high + ' high, ' + sev.medium + ' medium, ' + sev.low + ' low severity.');
  reasoning.push(moderate.length + ' moderate-strength signal(s) and ' + (inds.length - moderate.length) + ' weak signal(s).');
  reasoning.push(combos.length ? 'Corroborating combination(s): ' + combos.map(c => c.title + ' (' + c.strength + ')').join('; ') + '.' : 'No corroborating combination of evidence was found.');
  reasoning.push('Tier rule applied: ' + TIER_LABEL[tier] + ' — ' + TIER_RULES.find(t => t[0] === rule)[1]);
  const sig = r.signature, uncertainty = [], zip = r.structure.zip;
  if (!inds.length || !moderate.length) uncertainty.push(inds.length ? 'The assessment rests on weak signals only.' : 'No indicator matched, which is not evidence that the file is benign.');
  if (r.strings.hits.some(k => k.count === 1)) uncertainty.push('Some string indicators rest on a single match with no way to tell how the text is used.');
  if (r.entropy.overall > 7.2 && r.size >= 256) uncertainty.push('High entropy means content may be compressed or encrypted, so strings and structure may be hidden from this analysis.');
  if (sig.family === 'archive' && !(zip && zip.valid)) uncertainty.push('Archive contents were not extracted; only the container was inspected.'); else if (zip && zip.valid) uncertainty.push('Archive entries were listed but not decompressed or inspected individually.');
  if (zip && zip.valid && zip.encrypted) uncertainty.push(zip.encrypted + ' encrypted archive entr' + (zip.encrypted === 1 ? 'y' : 'ies') + ' could not be inspected.');
  if (sig.family === 'text' && r.strings.hits.length) uncertainty.push('The specimen is plain readable text, so matched names and commands may simply be words in a document rather than code that can run.');
  if (sig.confidence === 'partial' || sig.confidence === 'unknown') uncertainty.push('The file format was not confidently identified, so format-specific checks were skipped.');
  r.integrity.filter(i => i.status === 'warn').forEach(i => uncertainty.push('Possible damage or truncation: ' + i.detail));
  if (r.strings.total === 0) uncertainty.push('No printable strings were found, so string-based indicators were not possible.');
  if (r.strings.truncated) uncertainty.push('Only part of the string list is retained for browsing; keyword scanning still covered every string.');
  const order = { high: 0, medium: 1, low: 2 }, drivers = [...inds].sort((a, b) => (order[a.severity] - order[b.severity]) || ((a.strength === 'moderate' ? 0 : 1) - (b.strength === 'moderate' ? 0 : 1))).slice(0, 8).map(i => i.id);
  const byCategory = {}; inds.forEach(i => byCategory[i.category] = (byCategory[i.category] || 0) + 1);
  return { rulesVersion: RULES_VERSION, tier, label: TIER_LABEL[tier], overall: (tier === 'none' ? 'No indicators matched.' : TIER_LABEL[tier] + ' indicator concern.') + ' ' + inds.length + ' indicator(s) (' + sev.high + ' high, ' + sev.medium + ' medium, ' + sev.low + ' low severity) and ' + combos.length + ' corroborating combination(s). This is a rule-based triage of static clues, not a verdict and not a malware probability.', counts: { total: inds.length, high: sev.high, medium: sev.medium, low: sev.low, moderateStrength: moderate.length, weakStrength: inds.length - moderate.length, byCategory }, combinations: combos, drivers, reasoning, limitations: LIMITATIONS.slice(), uncertainty };
}

/* ---------- Behavior hypotheses (inferred from static indicators; never observed) ----------
 * Confidence rules (the same rules are shown in the app and the report):
 *   low       one supporting indicator, or only weak ones
 *   moderate  two or more supporting indicators including at least one moderate-strength one, OR a corroborating combination that includes this category
 *   high      two or more moderate-strength supporting indicators AND a STRONG combination that includes this category */
const BEHAVIOR_RULES = [['low', 'One supporting indicator, or only weak ones.'], ['moderate', 'Two or more supporting indicators including at least one moderate-strength signal, or a corroborating combination that includes this category.'], ['high', 'Two or more moderate-strength supporting indicators and a strong combination (every part includes a high-severity indicator) that includes this category.']];
const BEHAVIORS = [
  { cat: 'Execution', ids: SETS.EXEC.concat(['lnk']), inference: 'If run or opened, the file may launch programs or shell commands.', verify: 'Read the commands in context; observe execution only in a managed, isolated sandbox.' },
  { cat: 'Network', ids: SETS.DOWNLOAD.concat(SETS.NETWORK), inference: 'If run, the file may contact remote servers or download further content.', verify: 'Check each URL and address against threat intelligence without visiting it; capture traffic in an isolated lab.' },
  { cat: 'Persistence', ids: SETS.PERSIST, inference: 'If run, the file may try to start again after reboot or logon.', verify: 'Compare registry run keys and scheduled tasks before and after execution in a sandbox.' },
  { cat: 'Obfuscation', ids: SETS.ENCODE.concat(SETS.DISGUISE, SETS.PACKED, SETS.ANTIDEBUG), inference: 'The file may be packed, encoded or disguised to hinder inspection or analysis.', verify: 'Identify the packer or encoding with a dedicated unpacker in an isolated environment.' },
  { cat: 'Process manipulation', ids: SETS.PROCESS, inference: 'If run, the file may allocate memory, load code or interact with other processes.', verify: 'These APIs are common in benign software; inspect how they are called.' },
  { cat: 'Credential access', ids: SETS.CRED, inference: 'If run, the file may read credentials or capture input.', verify: 'Inspect the code paths that reference these names.' },
  { cat: 'Document-borne code', ids: SETS.DOC, inference: 'If opened, the document may run embedded macros or actions.', verify: 'Extract macros or PDF actions with a dedicated document analysis tool and read them.' },
  { cat: 'Impact', ids: SETS.IMPACT, inference: 'The file may be associated with extortion or data destruction.', verify: 'Look for the surrounding code and notes; the same wording also appears in security tools and articles.' }
];
function deriveBehavior(r) {
  const out = [], combos = r.assessment.combinations;
  for (const b of BEHAVIORS) {
    const sup = r.indicators.filter(i => b.ids.includes(i.id)); if (!sup.length) continue;
    const mod = sup.filter(i => i.strength === 'moderate'), linked = combos.filter(c => c.categories.includes(b.cat));
    let confidence, rule;
    if (mod.length >= 2 && linked.some(c => c.strength === 'strong')) { confidence = 'high'; rule = 'Two or more moderate-strength indicators plus the strong combination "' + linked.find(c => c.strength === 'strong').title + '".'; }
    else if ((sup.length >= 2 && mod.length >= 1) || (linked.length && mod.length >= 1)) { confidence = 'moderate'; rule = linked.length ? 'A corroborating combination ("' + linked[0].title + '") includes this category.' : sup.length + ' supporting indicators, ' + mod.length + ' of moderate strength.'; }
    else { confidence = 'low'; rule = sup.length === 1 ? 'A single supporting indicator.' : 'Only weak supporting indicators.'; }
    out.push({ category: b.cat, inference: b.inference, statement: b.inference, confidence, confidenceRule: rule, observed: false, facts: sup.map(i => ({ id: i.id, title: i.title, severity: i.severity, strength: i.strength, evidence: i.evidence })), basis: sup.map(i => i.id), basisTitles: sup.map(i => i.title), linkedCombinations: linked.map(c => ({ id: c.id, title: c.title, strength: c.strength })), why: 'Detected facts: ' + sup.map(i => i.title).join('; ') + '.', benign: 'The same clues occur in legitimate software, so this is a prompt for review, not a finding about behavior.', verify: b.verify });
  }
  return out;
}

/* ---------- Viewer helpers (pure; used by the hex viewer and tested in Node) ---------- */
function parseOffset(str, size) {
  const t = String(str).trim(); let v;
  if (/^0x[0-9a-f]+$/i.test(t)) v = parseInt(t, 16); else if (/^\d+$/.test(t)) v = parseInt(t, 10); else return null;
  return Number.isSafeInteger(v) && v >= 0 && v < size ? v : null;
}
function parseHexPattern(str) {
  const t = String(str).replace(/0x/gi, '').replace(/[\s,:-]/g, '');
  if (!t || t.length % 2 || !/^[0-9a-f]+$/i.test(t) || t.length / 2 > 64) return null;
  return Uint8Array.from(t.match(/../g).map(x => parseInt(x, 16)));
}
function textPattern(str, enc) {
  str = String(str); if (!str || str.length > 64) return null;
  if (enc === 'utf16') { const out = []; for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); out.push(c & 255, c >> 8); } return Uint8Array.from(out); }
  return new TextEncoder().encode(str);
}
function findPattern(bytes, pat, from) {
  if (!pat || !pat.length) return -1; const last = bytes.length - pat.length; let i = Math.max(0, from | 0);
  while (i <= last) { i = bytes.indexOf(pat[0], i); if (i < 0 || i > last) return -1; let j = 1; while (j < pat.length && bytes[i + j] === pat[j]) j++; if (j === pat.length) return i; i++; }
  return -1;
}

/* ---------- Main entry ---------- */
async function analyze(file, onProgress, opts) {
  opts = opts || {}; const t0 = Date.now(), log = [], report = (stage, frac, label) => onProgress && onProgress({ stage, frac, label });
  const mark = (key, label, detail) => log.push({ key, label, detail, ms: Date.now() - t0 });
  if (file.size === 0) throw new Error('The file is empty (0 bytes).');
  if (file.size > LIMITS.maxBytes) throw new Error('File exceeds the ' + (LIMITS.maxBytes / 1048576) + ' MB inspection limit.');
  const bytes = new Uint8Array(file.size); let pos = 0;
  try { while (pos < file.size) { const buf = await file.slice(pos, pos + (4 << 20)).arrayBuffer(); if (!buf.byteLength) throw new Error('short read'); bytes.set(new Uint8Array(buf), pos); pos += buf.byteLength; report('read', pos / file.size, 'Reading bytes'); } }
  catch (e) { throw new Error('The file could not be read. Folders and unreadable files are not supported.'); }
  mark('read', 'Specimen received', 'Bytes read as inert data. No process was launched.');
  const fp = await fingerprint(bytes, opts.cryptoImpl); report('hash', 1, 'Fingerprinting'); mark('hash', 'Fingerprints generated', 'SHA-256 ' + fp.sha256.slice(0, 16) + '…' + (fp.sha1 && fp.sha512 ? ' (+ SHA-1, SHA-512)' : ''));
  const signature = identify(bytes, file.name); report('sig', 1, 'Checking signatures');
  const structure = signature.id === 'pe' ? { pe: parsePE(bytes) } : signature.id === 'elf' ? { elf: parseELF(bytes) } : {};
  if (signature.id === 'zip') {
    structure.zip = parseZip(bytes);
    if (structure.zip.valid) { signature.subtype = structure.zip.subtype; signature.name = ZIP_LABEL[structure.zip.subtype] || signature.name; if (!structure.zip.zip64) { signature.confidence = 'verified'; signature.matched = true; signature.basis += ' Central directory parsed (' + structure.zip.parsed + ' entries).'; } }
  }
  mark('sig', 'Structure inspected', signature.name + ' (' + signature.confidence + ')');
  const entropy = await entropyProfile(bytes, f => report('entropy', f, 'Estimating entropy')); mark('entropy', 'Entropy profiled', entropy.overall.toFixed(3) + ' bits/byte');
  const strings = await extractStrings(bytes, f => report('strings', f, 'Extracting strings')); mark('strings', 'Strings scanned', strings.total + ' strings, ' + strings.hits.length + ' keyword group hit(s), ' + strings.urlDetails.length + ' URL(s)');
  const comparison = compareExtension(signature, signature.ext, signature.subtype);
  const identification = { ext: signature.ext, claims: comparison.claims, signatureId: signature.id, signatureName: signature.name, confidence: signature.confidence, basis: signature.basis, subtype: signature.subtype || null, comparison };
  const integrity = inspectIntegrity(bytes, signature, structure);
  const r = { id: 'case-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), createdAt: Date.now(), demo: !!opts.demo, file: { name: file.name, ext: signature.ext, mime: file.type || 'Not declared', lastModified: file.lastModified || null }, size: file.size, sha256: fp.sha256, hashMethod: fp.methods.sha256, hashes: { sha256: fp.sha256, sha1: fp.sha1, sha512: fp.sha512 }, hashMethods: fp.methods, signature, identification, integrity, format: signature.name, magicHex: [...bytes.subarray(0, 16)].map(b => b.toString(16).padStart(2, '0')).join(' '), headerDump: hexDump(bytes, 0, 64), footerDump: hexDump(bytes, Math.max(0, bytes.length - 64), 64), entropy, strings, structure };
  Object.assign(r, buildFindings(r)); r.behavior = deriveBehavior(r); r.stageLog = log; r.durationMs = Date.now() - t0;
  r.caseId = 'CL-' + new Date(r.createdAt).toISOString().slice(0, 10).replace(/-/g, '') + '-' + r.sha256.slice(0, 6).toUpperCase();
  report('done', 1, 'Complete'); mark('assess', 'Assessment prepared', r.indicators.length + ' indicator(s); no runtime behavior observed.');
  return r;
}

const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(2) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
const api = { LIMITS, FORMAT_LABELS: ID_LABEL, EXT_EXPECT, KEYWORDS, GROUP_LABEL, analyze, sha256, fingerprint, Sha256, identify, compareExtension, looksText, classifyUrl, parseZip, hexDump, parseOffset, parseHexPattern, textPattern, findPattern, extractStrings, fmtSize, entropyBand, assess, COMBOS, TIER_RULES, TIER_LABEL, BEHAVIOR_RULES, LIMITATIONS, RULES_VERSION };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CyberLabEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
