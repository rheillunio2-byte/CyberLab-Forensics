'use strict';
const E = require('../analysis.js'), F = require('../findings.js'), C = require('../cases.js'), { assert, T, fakeFile, fakePE, test, done } = require('./helpers.js');
const mk = () => { let t = 1700000000000; return new C.CaseStore(C.memoryAdapter(), { now: () => (t += 1000) }); };
const find = async (name, text, opts) => F.toFindings(await E.analyze(fakeFile(name, typeof text === 'string' ? T(text) : text)), opts);
const assertRejects = async (p, code) => { try { await p; } catch (e) { assert.strictEqual(e.code, code, e.message); return; } assert.fail('expected rejection ' + code); };
(async () => {
  await test('create a case: trims, defaults a reference ID, logs creation, starts empty', async () => {
    const s = mk(), c = await s.create({ name: '  Invoice phish  ', notes: 'first look' }); assert.strictEqual(c.name, 'Invoice phish'); assert.ok(/^CASE-\d{8}-[0-9A-F]{4}$/.test(c.refId)); assert.strictEqual(c.activity.length, 1); assert.strictEqual(c.activity[0].type, 'case-created');
    assert.deepStrictEqual((await s.list()).map(x => [x.name, x.examinationCount]), [['Invoice phish', 0]]);
  });
  await test('validation: name required, reference IDs unique (case-insensitive), lengths capped, control characters stripped', async () => {
    const s = mk(); await assertRejects(s.create({ name: '   ' }), 'invalid'); await s.create({ name: 'A', refId: 'REF-1' }); await assertRejects(s.create({ name: 'B', refId: 'ref-1' }), 'duplicate');
    const long = await s.create({ name: 'x'.repeat(500), refId: 'r\u0000e\u0007f2', notes: 'n'.repeat(9000) }); assert.strictEqual(long.name.length, C.LIMITS.MAX_NAME); assert.strictEqual(long.refId, 'ref2'); assert.strictEqual(long.notes.length, C.LIMITS.MAX_NOTES);
  });
  await test('update changes only what changed, logs it without copying note text, and rejects duplicate references', async () => {
    const s = mk(), a = await s.create({ name: 'A', refId: 'R1' }), b = await s.create({ name: 'B', refId: 'R2' }); await assertRejects(s.update(b.id, { refId: 'r1' }), 'duplicate');
    const u = await s.update(a.id, { name: 'A2', notes: 'secret finding', refId: 'R1' }), last = u.activity[u.activity.length - 1]; assert.strictEqual(u.name, 'A2'); assert.ok(/name, notes/.test(last.text)); assert.ok(!last.text.includes('secret finding'));
    const n = u.activity.length; await s.update(a.id, { name: 'A2' }); assert.strictEqual((await s.get(a.id)).activity.length, n, 'no-op update logs nothing');
  });
  await test('save examinations to a case; list, reopen, and keep the findings intact', async () => {
    const s = mk(), c = await s.create({ name: 'Case', refId: 'R' }), f = await find('a.txt', 'run mimikatz\n', { includeText: false }), { id } = await s.addExamination(c.id, f), got = await s.getExamination(id);
    assert.strictEqual(got.caseId, c.id); assert.strictEqual(got.findings.specimen.hashes.sha256, f.specimen.hashes.sha256); assert.strictEqual(got.findings.case.refId, 'R'); assert.strictEqual((await s.listExaminations(c.id)).length, 1); assert.strictEqual((await s.list())[0].examinationCount, 1);
    const after = await s.get(c.id); assert.strictEqual(after.activity[after.activity.length - 1].type, 'specimen-added'); assert.ok(/omitted/.test(after.activity[after.activity.length - 1].text));
  });
  await test('saving the same specimen twice is allowed but recorded as a re-examination', async () => {
    const s = mk(), c = await s.create({ name: 'C' }), f = await find('a.txt', 'hello\n'), one = await s.addExamination(c.id, f), two = await s.addExamination(c.id, f);
    assert.strictEqual(one.duplicateOf, null); assert.strictEqual(two.duplicateOf, one.id); assert.strictEqual((await s.listExaminations(c.id)).length, 2); assert.ok(/Re-examination/.test((await s.get(c.id)).activity.pop().text));
  });
  await test('PRIVACY: refuses binary data anywhere in a record', async () => {
    const s = mk(), c = await s.create({ name: 'C' }), f = await find('a.txt', 'x\n'); f.leaked = new Uint8Array([1, 2, 3]); await assertRejects(s.addExamination(c.id, f), 'privacy'); const g = await find('a.txt', 'x\n'); g.indicators.push({ blob: new ArrayBuffer(8) }); await assertRejects(s.addExamination(c.id, g), 'privacy');
  });
  await test('PRIVACY: a record marked "no specimen text" cannot smuggle snippets, URLs, IPs or section names', async () => {
    const s = mk(), c = await s.create({ name: 'C' }), body = 'mimikatz http://download.somehost.net/x 93.184.216.34\n';
    const withText = await find('a.txt', body, { includeText: true }); withText.includesSpecimenText = false; await assertRejects(s.addExamination(c.id, withText), 'privacy');
    const honest = await find('a.txt', body, { includeText: false }); await s.addExamination(c.id, honest); const dump = JSON.stringify(await s.listExaminations(c.id)); assert.ok(!dump.includes('somehost') && !dump.includes('93.184') && !/mimikatz http/.test(dump));
    const pe = await find('x.exe', fakePE(2048), { includeText: false }); await s.addExamination(c.id, pe);
  });
  await test('rejects foreign JSON, missing cases and oversized records', async () => {
    const s = mk(), c = await s.create({ name: 'C' }); await assertRejects(s.addExamination(c.id, { schema: 'other' }), 'invalid'); await assertRejects(s.addExamination('case_nope', await find('a.txt', 'x\n')), 'missing');
    const big = await find('a.txt', 'x\n'); big.analystNotes = 'x'.repeat(10); big.padding = 'y'.repeat(C.LIMITS.MAX_RECORD_CHARS); await assertRejects(s.addExamination(c.id, big), 'too-large');
  });
  await test('analyst notes on a saved examination update, are capped, and are logged', async () => {
    const s = mk(), c = await s.create({ name: 'C' }), { id } = await s.addExamination(c.id, await find('a.txt', 'x\n')); const e = await s.updateExaminationNotes(id, 'Line1\r\nLine2'); assert.strictEqual(e.findings.analystNotes, 'Line1\nLine2');
    assert.strictEqual((await s.getExamination(id)).findings.analystNotes, 'Line1\nLine2'); assert.strictEqual((await s.get(c.id)).activity.pop().type, 'notes-updated'); await assertRejects(s.updateExaminationNotes('exam_nope', 'x'), 'missing');
  });
  await test('deleting an examination removes only it and logs it', async () => {
    const s = mk(), c = await s.create({ name: 'C' }), a = await s.addExamination(c.id, await find('a.txt', 'a\n')), b = await s.addExamination(c.id, await find('b.txt', 'b\n')); await s.removeExamination(a.id);
    assert.deepStrictEqual((await s.listExaminations(c.id)).map(x => x.id), [b.id]); assert.strictEqual((await s.get(c.id)).activity.pop().type, 'specimen-removed'); await s.removeExamination('exam_missing');
  });
  await test('deleting a case deletes every associated examination and nothing else', async () => {
    const s = mk(), c1 = await s.create({ name: 'One' }), c2 = await s.create({ name: 'Two' }); await s.addExamination(c1.id, await find('a.txt', 'a\n')); await s.addExamination(c1.id, await find('b.txt', 'b\n')); const keep = await s.addExamination(c2.id, await find('c.txt', 'c\n'));
    assert.deepStrictEqual(await s.remove(c1.id), { deletedExaminations: 2 }); assert.strictEqual(await s.get(c1.id), undefined); assert.deepStrictEqual((await s.list()).map(c => c.name), ['Two']); assert.ok(await s.getExamination(keep.id));
  });
  await test('clearAll wipes cases and examinations', async () => { const s = mk(), c = await s.create({ name: 'C' }); await s.addExamination(c.id, await find('a.txt', 'a\n')); await s.clearAll(); assert.deepStrictEqual(await s.list(), []); });
  await test('activity history is chronological and capped', async () => {
    const s = mk(), c = await s.create({ name: 'C' }); for (let i = 0; i < C.LIMITS.MAX_ACTIVITY + 20; i++) await s.logActivity(c.id, 'export', 'export ' + i);
    const got = await s.get(c.id); assert.strictEqual(got.activity.length, C.LIMITS.MAX_ACTIVITY); assert.ok(got.activity.every((x, i, a) => !i || a[i - 1].ts <= x.ts)); assert.ok(/export 519|export 5\d\d/.test(got.activity[got.activity.length - 1].text));
  });
  await test('stored records are independent copies (mutating a read does not change storage)', async () => { const s = mk(), c = await s.create({ name: 'C' }); const x = await s.get(c.id); x.name = 'HACKED'; assert.strictEqual((await s.get(c.id)).name, 'C'); });
  await test('case CSV lists one row per examination with the SHA-256 and the text-inclusion flag', async () => {
    const s = mk(), c = await s.create({ name: 'C', refId: 'R' }); await s.addExamination(c.id, await find('a.txt', 'a\n', { includeText: false })); const ex = await s.listExaminations(c.id), csv = F.caseCSV(await s.get(c.id), ex);
    assert.ok(csv.includes(ex[0].findings.specimen.hashes.sha256) && csv.includes('false') && csv.split('\r\n').length === 3);
  });
  done('cases.test');
})();
