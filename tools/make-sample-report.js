'use strict';
/* Builds docs/sample-report.pdf from a harmless SYNTHETIC specimen (no real malware): a minimal PE-shaped file named
 * "notes.txt" carrying a few inert indicator words. Run from the repository root: node tools/make-sample-report.js */
const fs = require('fs'), path = require('path'), E = require('../cyberlab-forensics/analysis.js'), F = require('../cyberlab-forensics/findings.js'), P = require('../cyberlab-forensics/pdf-export.js');
const pe = new Uint8Array(4096); pe[0] = 0x4d; pe[1] = 0x5a; pe[0x3c] = 0x80; new DataView(pe.buffer).setUint32(0x80, 0x4550, true);
const text = new TextEncoder().encode('SYNTHETIC SAMPLE. Inert words only: powershell -EncodedCommand AAAA, URLDownloadToFile, cmd.exe, regsvr32, schtasks /create, WriteProcessMemory, CreateRemoteThread, keylog. Fetch from https://download.example.invalid/payload and server 93.184.216.34.\n');
pe.set(text, 1500);
const file = { name: 'notes.txt', size: pe.length, type: 'text/plain', lastModified: Date.now(), slice: (s, e) => ({ arrayBuffer: async () => pe.buffer.slice(s, Math.min(e, pe.length)) }) };
E.analyze(file).then(r => {
  const f = F.toFindings(r, { includeText: true, caseInfo: { name: 'Sample case (synthetic)', refId: 'CASE-SAMPLE-001' }, analystNotes: 'Example analyst notes. This report was generated from a synthetic specimen for documentation; no real malware was analyzed.' });
  const out = path.join(__dirname, '..', 'docs', 'sample-report.pdf'); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, P.build(f, F.reportBlocks(f)), 'latin1'); console.log('wrote', path.relative(process.cwd(), out));
});
