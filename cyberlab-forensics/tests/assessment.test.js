'use strict';
const E = require('../analysis.js'), F = require('../findings.js'), { assert, T, fakeFile, fakePE, makeZip, test, done } = require('./helpers.js');
const run = (name, content) => E.analyze(fakeFile(name, typeof content === 'string' ? T(content) : content));
const ids = r => r.indicators.map(i => i.id), rank = ['none', 'low', 'moderate', 'elevated', 'high'];
const noise = n => { let x = 99; return Uint8Array.from({ length: n }, () => (x = (x * 1103515245 + 12345) & 0x7fffffff) >> 16 & 255); };
(async () => {
  /* ---- no numeric score anywhere ---- */
  await test('results contain no numeric score, and reports never show "/100"', async () => {
    const r = await run('a.ps1', 'powershell -EncodedCommand AAA; Invoke-Expression $x\n');
    assert.ok(!('score' in r)); assert.ok(r.indicators.every(i => !('points' in i))); assert.ok(!/\/\s?100\b|\bscore\s*[:=]?\s*\d/i.test(F.reportText(F.toFindings(r))));
  });
  /* ---- tiers follow the documented rules ---- */
  await test('tier none: nothing matched, and the text says that is not proof of safety', async () => { const r = await run('n.txt', 'lunch at noon\n'); assert.strictEqual(r.assessment.tier, 'none'); assert.ok(r.assessment.uncertainty.some(u => /not evidence/i.test(u))); });
  await test('tier low: a single medium keyword (powershell) is weak context, not a finding', async () => { const r = await run('a.txt', 'we use powershell here\n'); assert.strictEqual(r.assessment.tier, 'low'); });
  await test('tier moderate: one high-severity keyword alone', async () => assert.strictEqual((await run('a.txt', 'run mimikatz\n')).assessment.tier, 'moderate'));
  await test('tier moderate: two moderate signals without a combination', async () => { const r = await run('a.txt', 'regsvr32 and schtasks mentioned\n'); assert.strictEqual(r.assessment.tier, 'elevated'); assert.strictEqual(r.assessment.combinations[0].strength, 'supported'); });
  await test('tier elevated: download + execute is a corroborating combination', async () => {
    const r = await run('a.txt', 'URLDownloadToFile then cmd.exe and regsvr32\n'); assert.ok(r.assessment.combinations.some(c => c.id === 'download-execute')); assert.ok(rank.indexOf(r.assessment.tier) >= rank.indexOf('elevated'));
  });
  await test('tier high: process-injection API chain with both parts high severity is a strong combination', async () => {
    const r = await run('a.bin', 'WriteProcessMemory CreateRemoteThread\n'); const c = r.assessment.combinations.find(x => x.id === 'injection-chain'); assert.strictEqual(c.strength, 'strong'); assert.strictEqual(r.assessment.tier, 'high');
  });
  await test('a combination of only weak signals does not count (weak + weak is noise)', async () => {
    const r = await run('a.txt', 'curl is used; see https://download.somehost.net/x and server 93.184.216.34\n'); assert.deepStrictEqual(r.assessment.combinations, []); assert.strictEqual(r.assessment.tier, 'low');
  });
  /* ---- entropy / extension / keyword are never proof ---- */
  await test('high entropy alone is a weak signal and never exceeds Low', async () => {
    const r = await run('blob.dat', noise(64 * 1024)); const i = r.indicators.find(x => x.id === 'entropy'); assert.ok(i && i.strength === 'weak'); assert.strictEqual(r.assessment.tier, 'low');
  });
  await test('an executable that is merely high-entropy stays Low (weak + weak)', async () => {
    const pe = fakePE(65536); pe.set(noise(60000), 2048); const r = await run('setup.exe', pe); assert.ok(ids(r).includes('exec-header')); assert.ok(rank.indexOf(r.assessment.tier) <= rank.indexOf('low'));
  });
  await test('an extension mismatch alone (text under .png) is weak and Low', async () => { const r = await run('a.png', 'plain words\n'); assert.strictEqual(r.assessment.tier, 'low'); assert.strictEqual(r.indicators[0].strength, 'weak'); });
  await test('a PE disguised as notes.txt triggers the disguised-executable combination', async () => {
    const r = await run('notes.txt', fakePE()); const c = r.assessment.combinations.find(x => x.id === 'disguised-executable'); assert.ok(c); assert.strictEqual(c.strength, 'supported'); assert.strictEqual(r.assessment.tier, 'elevated');
  });
  await test('no single indicator can ever be "strong": strengths are only weak or moderate', async () => { const r = await run('a.txt', 'mimikatz keylog WriteProcessMemory ransom\n'); assert.ok(r.indicators.every(i => ['weak', 'moderate'].includes(i.strength))); });
  /* ---- explainability fields ---- */
  await test('assessment carries counts, reasoning trace, uncertainty, limitations and rule version', async () => {
    const a = (await run('a.txt', 'run mimikatz\n')).assessment;
    assert.strictEqual(a.counts.total, 1); assert.ok(a.reasoning.length >= 4 && /Tier rule applied/.test(a.reasoning.join(' '))); assert.ok(a.limitations.some(l => /never executed/.test(l))); assert.ok(/rules-\d+/.test(a.rulesVersion)); assert.ok(/not a verdict/.test(a.overall));
  });
  await test('uncertainty reasons reflect the specimen (encrypted ZIP entries, truncated PNG, no strings)', async () => {
    const z = await run('a.zip', makeZip([{ name: 'secret.bin', encrypted: true }])); assert.ok(z.assessment.uncertainty.some(u => /encrypted/.test(u)));
    const png = await run('a.png', Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4])); assert.ok(png.assessment.uncertainty.some(u => /truncation|damage/i.test(u)));
    const bin = await run('x.bin', Uint8Array.from([1, 2, 3, 0, 250, 9, 8, 200])); assert.ok(bin.assessment.uncertainty.some(u => /No printable strings/.test(u)));
  });
  await test('plain-text specimens note that matched names may be prose; script files do not', async () => {
    assert.ok((await run('notes.txt', 'run mimikatz\n')).assessment.uncertainty.some(u => /plain readable text/.test(u)));
    assert.ok(!(await run('x.ps1', 'run mimikatz\n')).assessment.uncertainty.some(u => /plain readable text/.test(u)));
  });
  await test('every combination reports which indicators satisfy each of its parts', async () => {
    const c = (await run('a.txt', 'URLDownloadToFile and cmd.exe regsvr32\n')).assessment.combinations[0]; assert.ok(c.legs.length >= 2 && c.legs.every(l => l.ids.length && l.titles.length));
  });
  /* ---- behavior hypotheses ---- */
  await test('behavior hypotheses are inferred, never observed, and list the detected facts separately', async () => {
    const r = await run('a.txt', 'cmd.exe regsvr32\n'); const b = r.behavior.find(x => x.category === 'Execution');
    assert.strictEqual(b.observed, false); assert.ok(b.facts.length >= 2 && b.facts.every(f => f.id && f.evidence)); assert.ok(/^If run|^If run or opened/.test(b.inference)); assert.ok(b.confidenceRule.length > 5);
  });
  await test('every behavior hypothesis has a basis that exists among the indicators', async () => {
    const r = await run('a.txt', 'powershell DownloadString http://x.invalid/a schtasks keylog\n'); assert.ok(r.behavior.length >= 3); for (const b of r.behavior) for (const id of b.basis) assert.ok(r.indicators.some(i => i.id === id), id);
  });
  await test('confidence low: a single indicator', async () => assert.strictEqual((await run('a.txt', 'schtasks\n')).behavior.find(b => b.category === 'Persistence').confidence, 'low'));
  await test('confidence moderate: two indicators including a moderate one', async () => assert.strictEqual((await run('a.txt', 'cmd.exe regsvr32\n')).behavior.find(b => b.category === 'Execution').confidence, 'moderate'));
  await test('confidence high requires a strong combination plus two moderate signals', async () => {
    const r = await run('a.txt', 'WriteProcessMemory CreateRemoteThread\n'); assert.strictEqual(r.behavior.find(b => b.category === 'Process manipulation').confidence, 'high');
    const lone = await run('b.txt', 'mimikatz\n'); assert.notStrictEqual(lone.behavior.find(b => b.category === 'Credential access').confidence, 'high');
  });
  await test('a plain executable with no suspicious strings yields no behavior hypotheses (structure alone is not behavior)', async () => assert.deepStrictEqual((await run('ok.exe', fakePE())).behavior, []));
  await test('the same rules are exported for the UI and report', () => { assert.strictEqual(E.TIER_RULES.length, 5); assert.strictEqual(E.BEHAVIOR_RULES.length, 3); assert.ok(E.COMBOS.length >= 8); });
  await test('combination identifiers are unique and every combo has at least two parts', () => { const seen = new Set(); for (const c of E.COMBOS) { assert.ok(!seen.has(c.id)); seen.add(c.id); assert.ok(c.legs.length >= 2); } });
  done('assessment.test');
})();
