'use strict';
const E = require('../analysis.js'), F = require('../findings.js'), { assert, T, fakeFile, concat, fakePE, makeZip, test, done } = require('./helpers.js');
const run = (name, c) => E.analyze(fakeFile(name, typeof c === 'string' ? T(c) : c));
const SAMPLE = 'run mimikatz now\nGET http://203.0.113.9/a and https://download.somehost.net/x\nserver 93.184.216.34\ncmd.exe URLDownloadToFile regsvr32\n';
(async () => {
  const r = await run('notes.txt', concat([fakePE(2048).subarray(0, 1000), T(SAMPLE)]));
  const f = F.toFindings(r, { caseInfo: { name: 'Case A', refId: 'REF-1' }, analystNotes: 'Looks staged.' });
  await test('findings declare schema, version, tool, rules version, and are plain JSON-safe data', () => {
    assert.strictEqual(f.schema, 'cyberlab-forensics/findings'); assert.strictEqual(f.schemaVersion, 1); assert.ok(f.tool.version && f.tool.rulesVersion);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(f)), f);
  });
  await test('findings never contain binary data and always state the specimen was not executed', () => {
    assert.ok(!require('../cases.js').hasBinary(f)); assert.strictEqual(f.examination.executed, false); assert.strictEqual(f.examination.mode, 'static'); assert.ok(f.behaviorHypotheses.every(b => b.observed === false));
  });
  await test('findings carry hashes, identification, assessment, indicators and hypotheses that match the analysis result', () => {
    assert.strictEqual(f.specimen.hashes.sha256, r.sha256); assert.strictEqual(f.specimen.format, r.format); assert.strictEqual(f.assessment.tier, r.assessment.tier); assert.strictEqual(f.indicators.length, r.indicators.length); assert.strictEqual(f.behaviorHypotheses.length, r.behavior.length);
    assert.strictEqual(f.case.refId, 'REF-1'); assert.strictEqual(f.analystNotes, 'Looks staged.'); assert.strictEqual(f.entropy.profile.length, r.entropy.blocks.length);
  });
  await test('includeText:false removes every specimen-derived string (contexts, URLs, IPs, section names) but keeps counts and offsets', () => {
    const g = F.toFindings(r, { includeText: false }), s = JSON.stringify(g);
    for (const secret of ['download.somehost.net', '203.0.113.9', '93.184.216.34', 'mimikatz now']) assert.ok(!s.includes(secret), 'leaked: ' + secret);
    assert.strictEqual(g.includesSpecimenText, false); assert.ok(g.indicators.every(i => i.occurrences.every(o => o.context === undefined && Number.isInteger(o.offset)))); assert.ok(g.strings.urls.total >= 2 && g.strings.urls.items.length === 0);
    assert.ok(g.indicators.find(i => i.id === 'urls').evidence.includes('omitted'));
  });
  await test('includeText:true keeps the evidence an analyst needs', () => { const s = JSON.stringify(f); assert.ok(s.includes('download.somehost.net')); assert.ok(f.indicators.find(i => i.id === 'kw-mimikatz').occurrences[0].context.includes('mimikatz')); });
  /* ---- JSON / CSV ---- */
  await test('JSON export round-trips to identical findings', () => assert.deepStrictEqual(JSON.parse(F.toJSON(f)), f));
  await test('CSV: header row, one row per indicator, CRLF line endings, BOM for Excel', () => {
    const c = F.toCSV(f, 'indicators'), lines = c.replace('\ufeff', '').trim().split('\r\n'); assert.ok(c.startsWith('\ufeff')); assert.strictEqual(lines[0].split(',')[0], 'indicator_id'); assert.strictEqual(lines.length, f.indicators.length + 1 + (c.match(/\r\n(?=[^"]*"[^"]*\r)/g) ? 0 : 0) >= lines.length ? lines.length : 0);
    assert.ok(lines.length >= f.indicators.length + 1);
  });
  await test('CSV neutralises spreadsheet formula injection from specimen-derived text', () => {
    for (const bad of ['=HYPERLINK("http://x","y")', '+1+1', '-2+3', '@SUM(1)', '\tcmd']) assert.ok(F.cell(bad).replace(/^"/, '').startsWith("'"), bad);
    assert.strictEqual(F.cell('plain'), 'plain'); assert.strictEqual(F.cell('a,b'), '"a,b"'); assert.strictEqual(F.cell('say "hi"'), '"say ""hi"""'); assert.strictEqual(F.cell('l1\nl2'), '"l1\nl2"'); assert.strictEqual(F.cell(null), ''); assert.strictEqual(F.cell(0), '0');
  });
  await test('CSV evidence export is parseable and has exact offsets', () => {
    const rows = parseCSV(F.toCSV(f, 'evidence')); assert.deepStrictEqual(rows[0], ['indicator_id', 'title', 'offset_decimal', 'offset_hex', 'length_bytes', 'encoding', 'context']);
    const m = rows.find(x => x[0] === 'kw-mimikatz'); assert.ok(m); assert.strictEqual(parseInt(m[2], 10).toString(16).toUpperCase(), m[3].slice(2)); assert.ok(/mimikatz/i.test(m[6]));
  });
  await test('CSV behavior export marks every row as not observed and unknown kinds throw', () => {
    const rows = parseCSV(F.toCSV(f, 'behavior')); assert.ok(rows.length > 1 && rows.slice(1).every(x => x[4] === 'false')); assert.throws(() => F.toCSV(f, 'nope'));
  });
  await test('a hostile indicator context cannot break CSV structure', async () => {
    const h = await run('a.txt', 'mimikatz ",\r\n=cmd|\' /C calc\'!A0 end\n'), rows = parseCSV(F.toCSV(F.toFindings(h), 'evidence')); assert.ok(rows.every(x => x.length === 7), JSON.stringify(rows.map(x => x.length)));
  });
  /* ---- report blocks / text ---- */
  const text = F.reportText(f), blocks = F.reportBlocks(f);
  await test('report contains every required section', () => {
    for (const s of ['CASE INFORMATION', 'SUMMARY OF ASSESSMENT', 'SPECIMEN IDENTIFICATION', 'CRYPTOGRAPHIC FINGERPRINTS', 'ANALYSIS METHODOLOGY', 'FILE METADATA AND STRUCTURE', 'ENTROPY', 'EXTRACTED STRINGS SUMMARY', 'RISK ASSESSMENT AND REASONING', 'DETECTED INDICATORS AND SUPPORTING EVIDENCE', 'BEHAVIOR HYPOTHESES', 'ANALYST NOTES', 'DISCLAIMER AND LIMITATIONS']) assert.ok(text.includes(s), s);
  });
  await test('report reflects the actual results: hashes, case info, every indicator title, notes, examination time', () => {
    assert.ok(text.includes(r.sha256) && text.includes(r.hashes.sha1) && text.includes(r.hashes.sha512)); assert.ok(text.includes('Case A') && text.includes('REF-1') && text.includes('Looks staged.')); assert.ok(text.includes(f.examination.analyzedAt));
    for (const i of f.indicators) assert.ok(text.includes(i.title), i.title);
  });
  await test('report has no placeholder text, no numeric score, and states every behavior is inferred and not observed', () => {
    assert.ok(!/TODO|lorem|placeholder|undefined|\[object|NaN|null\b/i.test(text), (text.match(/TODO|lorem|placeholder|undefined|\[object|NaN|null\b/i) || [])[0]); assert.ok(!/\/\s?100\b|\bscore\s*[:=]?\s*\d|\d+\s*(%|percent)\s*(malicious|likely|probab)/i.test(text), 'a numeric score or probability appeared'); assert.ok(/not observed/i.test(text)); assert.ok(/NOT EXECUTED/.test(text));
  });
  await test('report for an excluded-text record says so, and still lists indicators', () => {
    const g = F.toFindings(r, { includeText: false }), t = F.reportText(g); assert.ok(/omitted from this record by choice/.test(t)); assert.ok(!t.includes('download.somehost.net')); for (const i of g.indicators) assert.ok(t.includes(i.title));
  });
  await test('empty analyst notes and a no-indicator specimen produce honest wording', async () => {
    const g = F.toFindings(await run('n.txt', 'lunch at noon\n')), t = F.reportText(g); assert.ok(/No analyst notes were recorded/.test(t)); assert.ok(/does not establish that the file is safe/.test(t)); assert.ok(/Not assigned to a case/.test(t));
  });
  await test('report block list is well-formed (known block types, strings only)', () => { const known = ['title', 'h', 'h2', 'kv', 'p', 'li', 'sub', 'ind', 'chart', 'callout']; for (const b of blocks) { assert.ok(known.includes(b.t), b.t); if (b.t === 'kv') assert.ok(typeof b.k === 'string' && typeof b.v === 'string'); } });
  await test('report text uses readable titles, never internal indicator IDs', () => assert.ok(!/\bkw-[a-z]|\bexec-header\b|\bext-mismatch\b/.test(text.replace(/Evidence:[^\n]*/g, '')), (text.match(/\bkw-[a-z\-]+|exec-header|ext-mismatch/) || [])[0]));
  done('findings.test');
})();
/* tiny RFC4180 parser for tests */
function parseCSV(s) { s = s.replace(/^\ufeff/, ''); const rows = []; let row = [], cur = '', q = false; for (let i = 0; i < s.length; i++) { const c = s[i]; if (q) { if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\r' && s[i + 1] === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; i++; } else cur += c; } if (cur || row.length) { row.push(cur); rows.push(row); } return rows; }
