/* CyberLab case store.
 * Cases and saved examinations live ONLY in this browser (IndexedDB). Nothing is uploaded.
 * The store enforces its own privacy rules regardless of what the caller passes:
 *   - a record may never contain binary data (specimen bytes);
 *   - a record that says includesSpecimenText=false may not contain any specimen-derived text snippets.
 * The storage layer is an adapter so the same logic runs on IndexedDB (browser) and in memory (tests). */
(function (root) {
'use strict';
const DB_NAME = 'cyberlab-forensics', DB_VERSION = 1, MAX_ACTIVITY = 500, MAX_NOTES = 5000, MAX_NAME = 120, MAX_REF = 60, MAX_RECORD_CHARS = 1500000;
const clone = o => JSON.parse(JSON.stringify(o));
const uid = () => { const b = new Uint8Array(8); const c = root.crypto; if (c && c.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 8; i++) b[i] = Math.floor(Math.random() * 256); return [...b].map(x => x.toString(16).padStart(2, '0')).join(''); };
const clean = (s, max) => String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
const err = (code, message) => Object.assign(new Error(message), { code });

/* ---------- adapters ---------- */
function memoryAdapter() {
  const st = { cases: new Map(), examinations: new Map() };
  return {
    kind: 'memory',
    async get(s, k) { return st[s].has(k) ? clone(st[s].get(k)) : undefined; },
    async put(s, o) { st[s].set(o.id, clone(o)); },
    async del(s, k) { st[s].delete(k); },
    async all(s) { return [...st[s].values()].map(clone); },
    async byCase(caseId) { return [...st.examinations.values()].filter(e => e.caseId === caseId).map(clone); },
    async clear() { st.cases.clear(); st.examinations.clear(); }
  };
}
function idbAdapter() {
  const idb = root.indexedDB; if (!idb) throw err('unavailable', 'This browser does not provide IndexedDB, so cases cannot be saved.');
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    let req; try { req = idb.open(DB_NAME, DB_VERSION); } catch (e) { rej(err('unavailable', 'Local storage is unavailable in this browsing mode.')); return; }
    req.onupgradeneeded = () => { const db = req.result; db.createObjectStore('cases', { keyPath: 'id' }); const ex = db.createObjectStore('examinations', { keyPath: 'id' }); ex.createIndex('caseId', 'caseId'); };
    req.onsuccess = () => res(req.result); req.onerror = () => rej(err('unavailable', 'Local storage is unavailable in this browsing mode.')); req.onblocked = () => rej(err('blocked', 'Storage is blocked by another tab that has an older version open.'));
  }));
  const run = async (stores, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      let tx; try { tx = db.transaction(stores, mode); } catch (e) { rej(err('unavailable', 'Local storage could not be opened.')); return; }
      let out; tx.oncomplete = () => res(out);
      tx.onerror = tx.onabort = () => { const e = tx.error; rej(e && e.name === 'QuotaExceededError' ? err('quota', 'Browser storage is full. Delete old cases or free up space, then try again.') : err('storage', 'The browser could not complete the storage operation' + (e && e.message ? ': ' + e.message : '.'))); };
      Promise.resolve(fn(tx)).then(v => { out = v; }).catch(rej);
    });
  };
  const rq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return {
    kind: 'indexeddb',
    get: (s, k) => run([s], 'readonly', tx => rq(tx.objectStore(s).get(k))),
    put: (s, o) => run([s], 'readwrite', tx => { tx.objectStore(s).put(o); }),
    del: (s, k) => run([s], 'readwrite', tx => { tx.objectStore(s).delete(k); }),
    all: s => run([s], 'readonly', tx => rq(tx.objectStore(s).getAll())),
    byCase: id => run(['examinations'], 'readonly', tx => rq(tx.objectStore('examinations').index('caseId').getAll(id))),
    clear: () => run(['cases', 'examinations'], 'readwrite', tx => { tx.objectStore('cases').clear(); tx.objectStore('examinations').clear(); })
  };
}

/* ---------- privacy guards ---------- */
function hasBinary(o, depth) { if (depth > 12 || o === null || typeof o !== 'object') return false; if (ArrayBuffer.isView(o) || o instanceof ArrayBuffer) return true; return Object.values(o).some(v => hasBinary(v, (depth || 0) + 1)); }
function hasSnippets(f) {
  if (f.indicators.some(i => (i.occurrences || []).some(o => o.context !== undefined))) return true;
  const s = f.strings; if (s.urls.items.length || s.ipv4.items.length) return true;
  return !!(f.structure.pe && f.structure.pe.sections.some(x => !/^section \d+$/.test(x.name)));
}

function CaseStore(adapter, opts) {
  opts = opts || {}; const now = opts.now || (() => Date.now()), A = adapter;
  const log = (c, type, text) => { c.activity.push({ ts: now(), type, text: clean(text, 300) }); if (c.activity.length > MAX_ACTIVITY) c.activity.splice(0, c.activity.length - MAX_ACTIVITY); c.updatedAt = now(); };
  const autoRef = () => { const d = new Date(now()).toISOString().slice(0, 10).replace(/-/g, ''); return 'CASE-' + d + '-' + uid().slice(0, 4).toUpperCase(); };
  const mustGet = async id => { const c = await A.get('cases', id); if (!c) throw err('missing', 'That case no longer exists.'); return c; };
  const refTaken = async (ref, exceptId) => (await A.all('cases')).some(c => c.id !== exceptId && c.refId.toLowerCase() === ref.toLowerCase());
  return {
    adapterKind: A.kind,
    async create(input) {
      input = input || {}; const name = clean(input.name, MAX_NAME); if (!name) throw err('invalid', 'A case needs a name.');
      let refId = clean(input.refId, MAX_REF) || autoRef(); if (await refTaken(refId)) throw err('duplicate', 'A case with the reference "' + refId + '" already exists.');
      const t = now(), c = { id: 'case_' + uid(), name, refId, notes: clean(input.notes, MAX_NOTES), createdAt: t, updatedAt: t, activity: [] };
      log(c, 'case-created', 'Case created with reference ' + refId + '.'); c.updatedAt = t; await A.put('cases', c); return c;
    },
    async list() {
      const [cases, exams] = await Promise.all([A.all('cases'), A.all('examinations')]), n = {}; exams.forEach(e => { n[e.caseId] = (n[e.caseId] || 0) + 1; });
      return cases.map(c => Object.assign(c, { examinationCount: n[c.id] || 0 })).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    get: id => A.get('cases', id),
    async update(id, patch) {
      const c = await mustGet(id), changes = [];
      if (patch.name !== undefined) { const v = clean(patch.name, MAX_NAME); if (!v) throw err('invalid', 'A case needs a name.'); if (v !== c.name) { c.name = v; changes.push('name'); } }
      if (patch.refId !== undefined) { const v = clean(patch.refId, MAX_REF); if (!v) throw err('invalid', 'A case needs a reference ID.'); if (v !== c.refId) { if (await refTaken(v, id)) throw err('duplicate', 'A case with the reference "' + v + '" already exists.'); c.refId = v; changes.push('reference ID'); } }
      if (patch.notes !== undefined) { const v = clean(patch.notes, MAX_NOTES); if (v !== c.notes) { c.notes = v; changes.push('notes'); } }
      if (changes.length) { log(c, 'case-updated', 'Updated ' + changes.join(', ') + '.'); await A.put('cases', c); }
      return c;
    },
    async remove(id) { const exams = await A.byCase(id); for (const e of exams) await A.del('examinations', e.id); await A.del('cases', id); return { deletedExaminations: exams.length }; },
    async addExamination(caseId, findings) {
      const c = await mustGet(caseId);
      if (!findings || findings.schema !== 'cyberlab-forensics/findings') throw err('invalid', 'Only CyberLab findings can be saved to a case.');
      if (hasBinary(findings)) throw err('privacy', 'Refusing to store binary data: specimen bytes are never saved.');
      if (findings.includesSpecimenText === false && hasSnippets(findings)) throw err('privacy', 'Refusing to store specimen-derived text in a record marked as excluding it.');
      const rec = { id: 'exam_' + uid(), caseId, savedAt: now(), findings: Object.assign(clone(findings), { case: { name: c.name, refId: c.refId } }) };
      if (JSON.stringify(rec).length > MAX_RECORD_CHARS) throw err('too-large', 'This examination is too large to save.');
      const prior = (await A.byCase(caseId)).filter(e => e.findings.specimen.hashes.sha256 === findings.specimen.hashes.sha256);
      await A.put('examinations', rec);
      log(c, 'specimen-added', 'Saved "' + findings.specimen.name + '" (SHA-256 ' + findings.specimen.hashes.sha256.slice(0, 12) + '..., ' + findings.assessment.label + ' indicator concern, specimen text ' + (findings.includesSpecimenText ? 'included' : 'omitted') + ')' + (prior.length ? '. Re-examination of a specimen with an identical SHA-256.' : '.'));
      await A.put('cases', c); return { id: rec.id, duplicateOf: prior.length ? prior[0].id : null };
    },
    async listExaminations(caseId) { return (await A.byCase(caseId)).sort((a, b) => b.savedAt - a.savedAt); },
    getExamination: id => A.get('examinations', id),
    async updateExaminationNotes(id, notes) {
      const e = await A.get('examinations', id); if (!e) throw err('missing', 'That examination no longer exists.'); const c = await mustGet(e.caseId), v = clean(notes, MAX_NOTES).replace(/\r\n/g, '\n');
      if (v === e.findings.analystNotes) return e; e.findings.analystNotes = v; await A.put('examinations', e); log(c, 'notes-updated', 'Analyst notes updated for "' + e.findings.specimen.name + '".'); await A.put('cases', c); return e;
    },
    async removeExamination(id) {
      const e = await A.get('examinations', id); if (!e) return; const c = await A.get('cases', e.caseId); await A.del('examinations', id);
      if (c) { log(c, 'specimen-removed', 'Removed saved examination of "' + e.findings.specimen.name + '".'); await A.put('cases', c); }
    },
    async logActivity(caseId, type, text) { const c = await mustGet(caseId); log(c, type, text); await A.put('cases', c); return c; },
    clearAll: () => A.clear()
  };
}
const api = { CaseStore, memoryAdapter, idbAdapter, hasBinary, hasSnippets, LIMITS: { MAX_NAME, MAX_REF, MAX_NOTES, MAX_ACTIVITY, MAX_RECORD_CHARS } };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CyberLabCases = api;
})(typeof window !== 'undefined' ? window : globalThis);
