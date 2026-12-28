/* CyberLab findings model.
 * One structured "findings" object is the single source of truth for everything that leaves the analysis engine:
 * the saved case record, the JSON export, the CSV exports, and the TXT/PDF report blocks. Because they all derive from the
 * same object, an export can never disagree with what the analyst saw.
 * Findings contain NO specimen bytes. Specimen-derived text (string snippets, URLs, IPs, PE section names) is included
 * only when includeText is true. */
(function (root) {
'use strict';
const TOOL = { name: 'CyberLab Forensics Workbench', version: '5.5.0' };
const SCHEMA = 'cyberlab-forensics/findings', SCHEMA_VERSION = 1;
const DISCLAIMER = 'This report is the result of static analysis only. The specimen was read as inert data and was never executed, so nothing in it is observed run-time behavior. Indicators are clues produced by documented rules, the assessment is a triage aid and not a verdict, and no numeric score or malware probability is given. The absence of indicators does not show that a file is safe. Findings should be corroborated with other tools and, where appropriate, by analysis in a managed, isolated environment.';
const METHODOLOGY = [
  'The specimen was read into memory in the analyst\'s browser as inert bytes. It was not executed, opened, rendered or uploaded.',
  'Cryptographic fingerprints (SHA-256, plus SHA-1 and SHA-512 where the browser provides them) were calculated over the complete file.',
  'The format was identified from magic bytes and, where possible, validated against internal structure. The file extension was then compared with the identified format.',
  'Shannon entropy was estimated per block and for the whole file. Entropy is a hint about compression or encryption and is never treated as proof of malicious content.',
  'Printable ASCII and UTF-16LE strings were extracted. Keyword, URL and IPv4 patterns were matched with word-boundary rules, and benign look-alikes (namespaces, documentation addresses, version numbers, private ranges) were filtered out.',
  'PE, ELF and ZIP container structures were parsed with bounds checking where applicable, and format-specific integrity checks were run.',
  'Each indicator was classed as a weak or moderate signal. Only corroborating combinations of independent evidence can raise the assessment above Moderate, following the published rule set.',
  'Behavior hypotheses were inferred from the detected indicators and given a low, moderate or high confidence label under documented rules. They are hypotheses, not observations.'
];
const SPECIMEN_TEXT_IDS = ['urls', 'url-ip-host', 'ipv4', 'pe-packer', 'pe-hot-exec', 'pe-wx'];
const round = (n, d) => Math.round(n * Math.pow(10, d)) / Math.pow(10, d);
const iso = t => new Date(t).toISOString();

/* Build the findings object from an engine result. opts: { includeText (default true), caseInfo: {name, refId}, analystNotes, now } */
function toFindings(r, opts) {
  opts = opts || {}; const text = opts.includeText !== false, a = r.assessment, pe = r.structure && r.structure.pe, elf = r.structure && r.structure.elf, zip = r.structure && r.structure.zip;
  const occCount = i => (i.occurrences || []).length;
  const indicators = r.indicators.map(i => ({
    id: i.id, title: i.title, category: i.category, severity: i.severity, strength: i.strength,
    evidence: (!text && SPECIMEN_TEXT_IDS.includes(i.id)) ? 'Specimen-derived text was omitted by choice; ' + occCount(i) + ' location(s) are recorded.' : i.evidence,
    why: i.why, benign: i.benign,
    occurrences: (i.occurrences || []).map(o => { const x = { offset: o.offset, length: o.length || null, encoding: o.enc }; if (text) x.context = o.context; return x; })
  }));
  const urls = r.strings.urlDetails || [], ips = r.strings.ipDetails || [];
  const f = {
    schema: SCHEMA, schemaVersion: SCHEMA_VERSION, tool: { name: TOOL.name, version: TOOL.version, rulesVersion: a.rulesVersion },
    generatedAt: iso(opts.now || Date.now()), includesSpecimenText: text,
    case: opts.caseInfo ? { name: opts.caseInfo.name || '', refId: opts.caseInfo.refId || '' } : null,
    examination: { id: r.caseId, analyzedAt: iso(r.createdAt), durationMs: r.durationMs, mode: 'static', executed: false, source: r.demo ? 'built-in demo specimen' : 'local file' },
    specimen: {
      name: r.file.name, size: r.size, extension: r.file.ext || '', declaredMime: r.file.mime, format: r.format, formatConfidence: r.signature.confidence, formatBasis: r.signature.basis,
      extensionCheck: { state: r.identification.comparison.state, claims: r.identification.comparison.claims || null, detail: r.identification.comparison.detail },
      hashes: { sha256: r.hashes.sha256, sha1: r.hashes.sha1 || null, sha512: r.hashes.sha512 || null }, hashMethods: r.hashMethods, firstBytesHex: r.magicHex,
      integrity: r.integrity.map(x => ({ check: x.label, status: x.status, detail: x.detail }))
    },
    entropy: { overall: round(r.entropy.overall, 4), band: r.entropy.band, blockSize: r.entropy.blockSize, profile: r.entropy.blocks.map(b => round(b.h, 3)) },
    structure: {
      pe: pe && pe.valid ? { bits: pe.bits, machine: pe.machine, subsystem: pe.subsystem, isDll: pe.isDll, claimedTimestamp: pe.timestamp ? iso(pe.timestamp * 1000) : null, overlayBytes: pe.overlaySize, sections: pe.sections.map((s, n) => ({ name: text ? s.name : 'section ' + (n + 1), rawSize: s.rawSize, entropy: round(s.entropy, 3), executable: !!s.exec, writable: !!s.write })) } : null,
      elf: elf || null, zip: zip && zip.valid ? { packageType: zip.subtype, declaredEntries: zip.declared, listedEntries: zip.parsed, macroProject: !!zip.macro, encryptedEntries: zip.encrypted || 0, unsafePaths: !!zip.traversal, zip64: !!zip.zip64 } : null
    },
    strings: {
      total: r.strings.total, retainedForBrowsing: r.strings.items.length, byCategory: r.strings.tags,
      keywordHits: r.strings.hits.map(k => ({ term: k.term, label: k.label, group: k.group, severity: k.severity, count: k.count })),
      urls: { total: urls.length, external: urls.filter(u => u.kind === 'external').length, ipHost: urls.filter(u => u.kind === 'ip').length, ignoredNamespaceOrExample: urls.filter(u => u.kind === 'namespace' || u.kind === 'example').length, items: text ? urls.slice(0, 100).map(u => ({ url: u.url, kind: u.kind, count: u.count, offset: u.offset })) : [] },
      ipv4: { total: ips.length, publicLooking: ips.filter(x => x.kind === 'public').length, ignoredReservedOrVersionLike: ips.filter(x => x.kind !== 'public').length, items: text ? ips.slice(0, 100).map(x => ({ ip: x.ip, kind: x.kind, count: x.count, offset: x.offset })) : [] }
    },
    assessment: { tier: a.tier, label: a.label, summary: a.overall, counts: a.counts, reasoning: a.reasoning, combinations: a.combinations.map(c => ({ id: c.id, title: c.title, strength: c.strength, why: c.why, parts: c.legs.map(l => ({ name: l.name, indicatorIds: l.ids })) })), uncertainty: a.uncertainty, limitations: a.limitations },
    indicators,
    behaviorHypotheses: r.behavior.map(b => ({ category: b.category, confidence: b.confidence, confidenceRule: b.confidenceRule, inference: b.inference, observed: false, supportingIndicatorIds: b.basis, relatedCombinations: b.linkedCombinations.map(c => c.id) })),
    methodology: METHODOLOGY.slice(), analystNotes: String(opts.analystNotes || '').slice(0, 5000), disclaimer: DISCLAIMER
  };
  return f;
}

/* ---------- JSON ---------- */
const toJSON = f => JSON.stringify(f, null, 2) + '\n';

/* ---------- CSV (RFC 4180, with spreadsheet formula-injection protection) ---------- */
function cell(v) {
  let s = v === null || v === undefined ? '' : String(v).replace(/\u0000/g, '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheets would otherwise evaluate specimen-derived text as a formula
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
const csv = (head, rows) => '\ufeff' + [head].concat(rows).map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
const hex = n => '0x' + n.toString(16).toUpperCase();
const CSV_KINDS = {
  indicators: f => csv(['indicator_id', 'title', 'category', 'severity', 'signal_strength', 'occurrence_count', 'first_offset', 'evidence', 'why_it_may_matter', 'benign_explanations'], f.indicators.map(i => [i.id, i.title, i.category, i.severity, i.strength, i.occurrences.length, i.occurrences.length ? hex(i.occurrences[0].offset) : '', i.evidence, i.why, i.benign])),
  evidence: f => csv(['indicator_id', 'title', 'offset_decimal', 'offset_hex', 'length_bytes', 'encoding', 'context'], [].concat(...f.indicators.map(i => i.occurrences.map(o => [i.id, i.title, o.offset, hex(o.offset), o.length, o.encoding, o.context === undefined ? '' : o.context])))),
  behavior: f => csv(['category', 'confidence', 'confidence_rule', 'inference', 'observed', 'supporting_indicator_ids', 'related_combinations'], f.behaviorHypotheses.map(b => [b.category, b.confidence, b.confidenceRule, b.inference, 'false', b.supportingIndicatorIds.join('; '), b.relatedCombinations.join('; ')]))
};
const toCSV = (f, kind) => { if (!CSV_KINDS[kind]) throw new Error('Unknown CSV export: ' + kind); return CSV_KINDS[kind](f); };
/* One row per saved examination in a case. */
const caseCSV = (c, exams) => csv(['case_name', 'case_reference', 'examination_id', 'analyzed_at_utc', 'saved_at_utc', 'file_name', 'size_bytes', 'sha256', 'format', 'assessment', 'indicator_count', 'includes_specimen_text'],
  exams.map(e => [c.name, c.refId, e.findings.examination.id, e.findings.examination.analyzedAt, iso(e.savedAt), e.findings.specimen.name, e.findings.specimen.size, e.findings.specimen.hashes.sha256, e.findings.specimen.format, e.findings.assessment.label, e.findings.indicators.length, e.findings.includesSpecimenText]));

/* ---------- Report blocks (consumed by the TXT renderer and the PDF writer) ----------
 * Block types: title, h, h2, kv {k,v,mono}, p, li, sub, ind {...}, chart {values}, callout */
const SEV_ORDER = { high: 0, medium: 1, low: 2 };
const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(2) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
function reportBlocks(f) {
  const ttl = id => (f.indicators.find(i => i.id === id) || { title: id }).title, B = [], h2 = s => B.push({ t: 'h2', v: s }), kv = (k, v, mono) => B.push({ t: 'kv', k, v: String(v), mono: !!mono }), h = s => B.push({ t: 'h', v: s }), p = s => B.push({ t: 'p', v: s }), li = s => B.push({ t: 'li', v: s }), sub = s => B.push({ t: 'sub', v: s });
  const sp = f.specimen, a = f.assessment, when = new Date(f.examination.analyzedAt);
  B.push({ t: 'title', v: 'CYBERLAB STATIC ANALYSIS REPORT', tier: a.tier, ref: f.examination.id });
  h('CASE INFORMATION');
  kv('Case name', f.case && f.case.name ? f.case.name : 'Not assigned to a case'); kv('Case reference', f.case && f.case.refId ? f.case.refId : 'None'); kv('Examination ID', f.examination.id);
  kv('Examination date and time', when.toLocaleString() + ' (UTC ' + f.examination.analyzedAt + ')'); kv('Report generated', f.generatedAt + ' (UTC)'); kv('Specimen source', f.examination.source);
  kv('Execution status', 'NOT EXECUTED (static analysis only)'); kv('Tool', f.tool.name + ' ' + f.tool.version + ', rule set ' + f.tool.rulesVersion);
  h('SUMMARY OF ASSESSMENT'); p(a.summary);
  kv('Indicator concern', a.label); kv('Indicators', a.counts.total + ' (' + a.counts.high + ' high, ' + a.counts.medium + ' medium, ' + a.counts.low + ' low severity; ' + a.counts.moderateStrength + ' moderate and ' + a.counts.weakStrength + ' weak signals)');
  h('SPECIMEN IDENTIFICATION');
  kv('File name', sp.name); kv('File size', fmtSize(sp.size) + ' (' + sp.size + ' bytes)'); kv('Extension', sp.extension ? '.' + sp.extension : 'none'); kv('Declared MIME type', sp.declaredMime + ' (reported by the browser, not verified)');
  kv('Identified format', sp.format); kv('Identification confidence', sp.formatConfidence + '. ' + sp.formatBasis); kv('Extension check', sp.extensionCheck.detail); kv('First bytes', sp.firstBytesHex, true);
  h('CRYPTOGRAPHIC FINGERPRINTS');
  kv('SHA-256', sp.hashes.sha256, true); kv('SHA-1', sp.hashes.sha1 || sp.hashMethods.sha1, !!sp.hashes.sha1); kv('SHA-512', sp.hashes.sha512 || sp.hashMethods.sha512, !!sp.hashes.sha512); kv('Method', sp.hashMethods.sha256);
  h('ANALYSIS METHODOLOGY'); f.methodology.forEach(li);
  h('FILE METADATA AND STRUCTURE');
  if (sp.integrity.length) sp.integrity.forEach(i => kv('Integrity: ' + i.check, '[' + i.status + '] ' + i.detail)); else kv('Integrity checks', 'No format-specific checks apply to this format.');
  const st = f.structure;
  if (st.pe) { kv('PE header', st.pe.bits + ', ' + st.pe.machine + ', ' + st.pe.subsystem + (st.pe.isDll ? ', DLL' : '')); kv('PE claimed timestamp', (st.pe.claimedTimestamp || 'not set') + ' (set by the builder; not trustworthy)'); kv('PE sections', st.pe.sections.map(s => s.name + ' H=' + s.entropy.toFixed(2) + (s.executable ? ' X' : '') + (s.writable ? ' W' : '')).join('; ') || 'none parsed'); if (st.pe.overlayBytes) kv('PE overlay', st.pe.overlayBytes + ' bytes after the last section'); }
  if (st.elf) kv('ELF header', st.elf.bits + ', ' + st.elf.endian + ', ' + st.elf.type + ', ' + st.elf.machine);
  if (st.zip) kv('Archive structure', st.zip.zip64 ? 'ZIP64 (not listed)' : st.zip.listedEntries + ' of ' + st.zip.declaredEntries + ' entries; package type ' + st.zip.packageType + (st.zip.macroProject ? '; contains a VBA macro project' : '') + (st.zip.encryptedEntries ? '; ' + st.zip.encryptedEntries + ' encrypted entries' : '') + (st.zip.unsafePaths ? '; contains unsafe paths' : ''));
  h('ENTROPY');
  kv('Whole-file entropy', f.entropy.overall.toFixed(3) + ' bits per byte (maximum 8). ' + f.entropy.band); kv('Blocks', f.entropy.profile.length + ' blocks of ' + f.entropy.blockSize + ' bytes; lowest ' + Math.min(...f.entropy.profile).toFixed(2) + ', highest ' + Math.max(...f.entropy.profile).toFixed(2));
  B.push({ t: 'chart', title: 'Entropy per block across the file (0 to 8 bits per byte)', values: f.entropy.profile });
  h('EXTRACTED STRINGS SUMMARY');
  const S = f.strings; kv('Printable strings', S.total + ' (ASCII and UTF-16LE, 5+ characters); ' + S.retainedForBrowsing + ' retained for browsing'); kv('Keyword groups matched', S.keywordHits.length ? S.keywordHits.length + ' term(s)' : 'none');
  kv('URLs', S.urls.total + ' total; ' + S.urls.external + ' external, ' + S.urls.ipHost + ' with an IP-address host, ' + S.urls.ignoredNamespaceOrExample + ' namespace or example URLs ignored'); kv('IPv4 addresses', S.ipv4.total + ' found; ' + S.ipv4.publicLooking + ' public-looking, ' + S.ipv4.ignoredReservedOrVersionLike + ' reserved, private or version-like ignored');
  if (f.includesSpecimenText) { S.urls.items.filter(u => u.kind === 'external' || u.kind === 'ip' || u.kind === 'onion').slice(0, 15).forEach(u => li('URL (' + u.kind + ', offset ' + hex(u.offset) + '): ' + u.url)); S.ipv4.items.filter(x => x.kind === 'public').slice(0, 15).forEach(x => li('IPv4 (offset ' + hex(x.offset) + '): ' + x.ip)); } else p('Specimen-derived text (URL and address values) was omitted from this record by choice.');
  h('RISK ASSESSMENT AND REASONING');
  kv('Assessment', (a.tier === 'none' ? 'No indicators matched' : a.label + ' indicator concern') + ' (rule-based triage; not a verdict)'); a.reasoning.forEach(li);
  if (a.combinations.length) { h2('Corroborating combinations of evidence'); a.combinations.forEach(c => { li(c.title + ' [' + c.strength + ']'); sub(c.why); c.parts.forEach(pt => sub(pt.name + ': ' + pt.indicatorIds.map(ttl).join('; '))); }); }
  h2('Reasons for uncertainty'); if (a.uncertainty.length) a.uncertainty.forEach(li); else li('No specific reasons beyond the general limitations.');
  h('DETECTED INDICATORS AND SUPPORTING EVIDENCE');
  if (!f.indicators.length) p('No listed static indicator matched. This does not establish that the file is safe.');
  [...f.indicators].sort((x, y) => (SEV_ORDER[x.severity] - SEV_ORDER[y.severity]) || ((x.strength === 'moderate' ? 0 : 1) - (y.strength === 'moderate' ? 0 : 1))).forEach(i => B.push({ t: 'ind', id: i.id, sev: i.severity, strength: i.strength, title: i.title, category: i.category, evidence: i.evidence, why: i.why, benign: i.benign, occ: i.occurrences.slice(0, 5).map(o => ({ off: hex(o.offset), enc: o.encoding, ctx: o.context === undefined ? null : o.context })), more: Math.max(0, i.occurrences.length - 5) }));
  h('BEHAVIOR HYPOTHESES (INFERRED FROM STATIC CLUES, NOT OBSERVED)');
  p('Static analysis cannot observe behavior. Each hypothesis below is inferred from the listed indicators and carries a confidence label defined by the rules in the methodology.');
  if (!f.behaviorHypotheses.length) p('No indicator mapped to a behavior hypothesis.');
  f.behaviorHypotheses.forEach(b => { li(b.category + ': ' + b.confidence + ' confidence. ' + b.inference); sub('Why this confidence: ' + b.confidenceRule); sub('Supporting indicators: ' + b.supportingIndicatorIds.map(ttl).join('; ')); sub('Limitation: inferred only; the specimen was not executed and this behavior was not observed.'); });
  h('ANALYST NOTES'); p(f.analystNotes ? f.analystNotes : 'No analyst notes were recorded.');
  h('DISCLAIMER AND LIMITATIONS'); B.push({ t: 'callout', v: f.disclaimer }); a.limitations.forEach(li);
  return B;
}
function reportText(f) {
  const out = [];
  reportBlocks(f).forEach(b => {
    if (b.t === 'title') out.push(b.v, '='.repeat(b.v.length));
    else if (b.t === 'h') out.push('', b.v, '-'.repeat(b.v.length));
    else if (b.t === 'kv') out.push(b.k + ': ' + b.v);
    else if (b.t === 'li') out.push('- ' + b.v);
    else if (b.t === 'h2') out.push('', b.v + ':');
    else if (b.t === 'sub') out.push('    ' + b.v);
    else if (b.t === 'ind') { out.push('', '[' + b.sev.toUpperCase() + ' / ' + b.strength + ' signal] ' + b.title + ' (' + b.category + ')', '    Evidence: ' + b.evidence, '    Why it may matter: ' + b.why, '    Benign explanations: ' + b.benign); b.occ.forEach(o => out.push('    at ' + o.off + (o.enc === 'utf16' ? ' (UTF-16)' : '') + (o.ctx !== null ? ': ' + o.ctx : ''))); if (b.more) out.push('    ... and ' + b.more + ' more location(s) in the JSON export'); }
    else if (b.t === 'chart') out.push(b.title + ': ' + b.values.map(v => v.toFixed(1)).join(' '));
    else out.push(b.v);
  });
  return out.join('\n') + '\n';
}
const api = { TOOL, SCHEMA, SCHEMA_VERSION, SPECIMEN_TEXT_IDS, toFindings, toJSON, toCSV, caseCSV, CSV_KINDS, cell, reportBlocks, reportText, DISCLAIMER, METHODOLOGY };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CyberLabFindings = api;
})(typeof window !== 'undefined' ? window : globalThis);
