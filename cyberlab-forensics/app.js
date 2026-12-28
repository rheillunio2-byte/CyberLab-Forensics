/* CyberLab UI layer. All file-derived text is inserted with textContent (never innerHTML),
 * so specimen content can never become markup or script. Analysis lives in analysis.js. */
(function () {
'use strict';
const E = window.CyberLabEngine, PDF = window.CyberLabPDF, F = window.CyberLabFindings, C = window.CyberLabCases;
let store = null, storeError = ''; try { store = new C.CaseStore(C.idbAdapter()); } catch (e) { storeError = e.message || 'Local case storage is unavailable.'; }
const $ = id => document.getElementById(id);
const REDUCED_PREF = window.matchMedia('(prefers-reduced-motion: reduce)').matches, FX = { on: !REDUCED_PREF }, noFx = () => !FX.on; // FX off = no animation or 3D motion; the OS reduced-motion setting turns it off by default
document.documentElement.dataset.fx = FX.on ? 'on' : 'off';
const V = window.CyberLabViz; let hero = null, byteMap = null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MAP_DEFAULTS = { yaw: 0.7, pitch: 0.45, zoom: 1, mode: 'position', auto: true };
const state = { cases: [], current: null, busy: false, view: 'analyze', tab: 'info', strings: { q: '', tag: 'all', enc: 'all', min: 5, shown: 200 }, bf: { kind: 'all', cat: 'all', conf: 'any' }, hex: { offset: 0, mark: null, finding: false }, hexFor: null, map: Object.assign({}, MAP_DEFAULTS), mapFor: null, repTab: 'current', notes: {}, exportText: true, caseOf: {}, caseView: { id: null, examId: null }, ind: { q: '', sev: 'all', str: 'all', cat: 'all', shown: 40 } };
const cur = () => state.cases.find(c => c.id === state.current) || null;

/* ---------- DOM helpers ---------- */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v;
    else if (k === 'style') for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const svg = (tag, attrs) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v); return el; };
const clear = el => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
const hex = n => '0x' + n.toString(16).toUpperCase();
const slug = s => s.toLowerCase().replace(/[^a-z]+/g, '-');
const fmtTime = t => new Date(t).toLocaleString();

/* ---------- Notifications, modal, tooltip, clipboard, download ---------- */
function toast(msg, type) {
  const box = $('toasts'); while (box.children.length >= 4) box.firstChild.remove();
  const t = h('div', { class: 'toast ' + (type || 'info'), role: 'status', onclick: () => t.remove() }, h('i', {}, { ok: '✓', warn: '△', error: '✕', info: '◈' }[type || 'info']), h('span', { text: msg }));
  box.append(t); setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, 3600);
}
let lastFocus = null, modalDone = null;
function modal(title, body, actions) {
  return new Promise(resolve => {
    lastFocus = document.activeElement; modalDone = resolve;
    $('modal-title').textContent = title; clear($('modal-body')).append(body); clear($('modal-actions'));
    actions.forEach(a => { const btn = h('button', { class: 'action' + (a.primary ? ' primary' : '') + (a.danger ? ' danger' : ''), text: a.label, onclick: async () => { if (a.validate) { btn.disabled = true; const ok = await a.validate(); btn.disabled = false; if (!ok) return; } closeModal(a.value); } }); $('modal-actions').append(btn); });
    $('modal').hidden = false; requestAnimationFrame(() => { $('modal').classList.add('open'); ($('modal-body').querySelector('input,select,textarea') || $('modal-actions').lastChild).focus(); });
  });
}
function closeModal(v) { $('modal').classList.remove('open'); $('modal').hidden = true; if (modalDone) modalDone(v); modalDone = null; if (lastFocus) lastFocus.focus(); }
const confirmBox = (title, text, label) => modal(title, h('p', { text }), [{ label: 'Cancel', value: false }, { label, value: true, primary: true, danger: true }]);
$('modal').addEventListener('click', e => { if (e.target === $('modal')) closeModal(false); });
document.addEventListener('keydown', e => {
  if (!$('modal').hidden) { if (e.key === 'Escape') closeModal(false); if (e.key === 'Tab') { const f = [...$('modal').querySelectorAll('button,input,select,textarea')].filter(x => !x.disabled && !x.closest('[hidden]')); const i = f.indexOf(document.activeElement); e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); } }
});
function tip(e, text) { const t = $('tooltip'); t.textContent = text; t.hidden = false; const x = Math.min(e.clientX + 14, window.innerWidth - t.offsetWidth - 8); t.style.setProperty('left', x + 'px'); t.style.setProperty('top', (e.clientY - 38) + 'px'); }
const hideTip = () => { $('tooltip').hidden = true; };
async function copyText(text, btn, okMsg) {
  try { await navigator.clipboard.writeText(text); }
  catch (e) { const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } }); ta.value = text; document.body.append(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (x) { /* ignored */ } ta.remove(); if (!ok) { toast('Clipboard unavailable. Select the text and copy manually.', 'error'); return; } }
  toast(okMsg || 'Copied to clipboard.', 'ok');
  if (btn) { const old = btn.textContent; btn.textContent = 'COPIED ✓'; btn.classList.add('done'); setTimeout(() => { btn.textContent = old; btn.classList.remove('done'); }, 1300); }
}
const copyBtn = (label, getText, msg) => h('button', { class: 'copy', text: label, onclick: e => copyText(getText(), e.currentTarget, msg) });
function download(name, blob) { const url = URL.createObjectURL(blob), a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000); }

/* ---------- Counters ---------- */
function countTo(el, to, dec) {
  dec = dec || 0; const from = parseFloat(el.dataset.v || '0') || 0; el.dataset.v = to;
  const set = v => { el.textContent = dec ? v.toFixed(dec) : Math.round(v).toLocaleString(); };
  if (noFx() || from === to) { set(to); return; }
  const t0 = performance.now(), dur = 750;
  (function step(t) { const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3); set(from + (to - from) * e); if (p < 1) requestAnimationFrame(step); })(t0);
}
const counter = (to, dec) => { const s = h('span', { class: 'num' }); countTo(s, to, dec); return s; };

/* ---------- Navigation (radial) ---------- */
const ORDER = ['analyze', 'specimen', 'behavior', 'reports'], ANGLE = { analyze: -90, specimen: 0, behavior: 90, reports: 180 };
let arm = -90, navToken = 0;
function setArm(view) { const d = ((ANGLE[view] - arm) % 360 + 540) % 360 - 180; arm += d; $('orbit-arm').style.setProperty('--ang', arm + 'deg'); }
function go(id, opts) {
  if (!ORDER.includes(id)) return; opts = opts || {};
  if (id === state.view && !opts.force) return;
  const token = ++navToken, prev = $(state.view), next = $(id);
  state.view = id; setArm(id);
  document.querySelectorAll('[data-view]').forEach(b => { const on = b.dataset.view === id; b.classList.toggle('active', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
  if (location.hash.slice(1) !== id) history.pushState(null, '', '#' + id);
  const show = () => { if (token !== navToken) return; document.querySelectorAll('.view').forEach(v => { v.classList.remove('active', 'leaving'); }); next.classList.add('active'); if (id === 'behavior') replayTimeline(); if (!opts.silent) next.scrollIntoView({ behavior: noFx() ? 'auto' : 'smooth', block: 'start' }); };
  if (prev !== next && !noFx() && !opts.silent) { prev.classList.add('leaving'); setTimeout(show, 170); } else show();
}
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
document.querySelectorAll('[data-jump]').forEach(b => b.addEventListener('click', () => go(b.dataset.jump)));
window.addEventListener('hashchange', () => go(location.hash.slice(1)));
document.addEventListener('keydown', e => {
  if (!$('modal').hidden || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
  if (e.key >= '1' && e.key <= '4') go(ORDER[+e.key - 1]);
  if (document.activeElement.closest && document.activeElement.closest('#orbit') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { const i = ORDER.indexOf(state.view), n = ORDER[(i + (e.key === 'ArrowRight' ? 1 : 3)) % 4]; go(n); document.querySelector('#orbit [data-view="' + n + '"]').focus(); }
});
new IntersectionObserver(([en]) => $('dock').classList.toggle('show', !en.isIntersecting), { threshold: 0.05 }).observe(document.querySelector('.hero'));
function clock() { $('clock').textContent = new Date().toLocaleTimeString(); } clock(); setInterval(clock, 1000);
$('safety-btn').addEventListener('click', () => modal('Safety model', h('div', { class: 'modal-list' },
  ['Files are read as bytes by the browser File API and are never executed, opened, rendered or emulated.', 'A strict Content-Security-Policy blocks all network requests and inline scripts, so nothing can be uploaded.', 'Extracted text is displayed with textContent, so specimen content cannot become markup.', 'Results are heuristic. A clean result does not prove safety and a flagged one does not prove malice.', 'Analyses live in memory only and disappear when you close or reload the tab.'].map(t => h('p', { text: '◈ ' + t }))), [{ label: 'Close', value: true, primary: true }]));

/* ---------- Charts ---------- */
function barChart(vals, o) { // o: {max, h, cls(i), tip(i), label}
  const n = vals.length, W = 640, H = 150, bw = W / n, s = svg('svg', { viewBox: `0 0 ${W} ${H + 18}`, class: 'chart', role: 'img', 'aria-label': o.label, preserveAspectRatio: 'none' });
  (o.lines || []).forEach(l => { const y = H - l.v / o.max * (H - 14); s.append(svg('line', { x1: 0, x2: W, y1: y, y2: y, class: 'c-line' })); const t = svg('text', { x: W - 4, y: y - 3, 'text-anchor': 'end', class: 'c-lab' }); t.textContent = l.t; s.append(t); });
  vals.forEach((v, i) => {
    const bh = Math.max(1.5, v / o.max * (H - 14)), r = svg('rect', { x: i * bw + (n > 100 ? 0 : 1), y: H - bh, width: Math.max(1, bw - (n > 100 ? 0.4 : 2)), height: bh, rx: n > 100 ? 0 : 2, class: 'c-bar ' + o.cls(i) });
    r.style.setProperty('animation-delay', noFx() ? '0ms' : (i * (600 / n)) + 'ms');
    r.addEventListener('mousemove', e => { tip(e, o.tip(i)); r.classList.add('hot'); }); r.addEventListener('mouseleave', () => { hideTip(); r.classList.remove('hot'); });
    s.append(r);
  });
  return s;
}

/* ---------- Dashboard / intake ---------- */
function buildStats() {
  const defs = [['spec', 'SPECIMENS ANALYZED', 'this session'], ['ind', 'INDICATORS DETECTED', 'current specimen'], ['str', 'STRINGS EXTRACTED', 'current specimen'], ['ent', 'ENTROPY (BITS/BYTE)', 'current specimen']];
  const box = clear($('stats'));
  defs.forEach(([k, label, sub]) => box.append(h('div', { class: 'stat', 'data-k': k }, h('label', { text: label }), h('strong', {}, h('span', { class: 'num', id: 'st-' + k, 'data-v': '0', text: '0' })), h('small', { id: 'sub-' + k, text: sub }))));
  box.append(h('div', { class: 'chips' }, h('span', { class: 'chip', id: 'chip-engine' }, h('i'), 'Engine ', h('b', { id: 'chip-engine-t', text: 'idle' })), h('span', { class: 'chip ok' }, h('i'), 'Execution ', h('b', { text: 'none' })), h('span', { class: 'chip ok', 'data-tip': 'Enforced by the page Content-Security-Policy' }, h('i'), 'Network ', h('b', { text: 'blocked' })), h('span', { class: 'chip', id: 'chip-level' }, h('i'), 'Indicator level ', h('b', { id: 'chip-level-t', text: '—' }))));
}
function renderStats() {
  const r = cur();
  countTo($('st-spec'), state.cases.length); countTo($('st-ind'), r ? r.indicators.length : 0); countTo($('st-str'), r ? r.strings.total : 0); countTo($('st-ent'), r ? r.entropy.overall : 0, 2);
  $('sub-ind').textContent = r ? 'in ' + r.file.name : 'current specimen'; $('sub-str').textContent = r ? (r.strings.items.length < r.strings.total ? r.strings.items.length + ' retained for browsing' : 'all retained for browsing') : 'current specimen'; $('sub-ent').textContent = r ? r.entropy.band : 'current specimen';
  $('chip-level-t').textContent = r ? r.assessment.label : '—'; $('chip-level').className = 'chip ' + (r ? 'lvl-' + r.assessment.tier : '');
  const t = state.busy ? 'ANALYZING…' : r ? 'SPECIMEN READY' : 'ENGINE IDLE';
  $('engine-state').textContent = t; $('chip-engine-t').textContent = state.busy ? 'analyzing' : r ? 'ready' : 'idle'; $('chip-engine').className = 'chip ' + (state.busy ? 'busy' : 'ok'); $('engine-led').classList.toggle('busy', state.busy);
}
function renderCurrentCard() {
  const box = clear($('current-card')), r = cur(); if (!r) return;
  box.append(h('div', { class: 'current-card' }, h('div', { class: 'ext-badge', text: r.file.ext ? '.' + r.file.ext.slice(0, 5) : 'FILE' }), h('div', { class: 'cc-main' }, h('b', { text: r.file.name }), h('small', { text: E.fmtSize(r.size) + ' · ' + r.format + ' · analyzed ' + new Date(r.createdAt).toLocaleTimeString() })), h('span', { class: 'badge lvl-' + r.assessment.tier, text: r.assessment.label + ' · ' + r.indicators.length + ' indicator' + (r.indicators.length === 1 ? '' : 's') }), h('button', { class: 'action', text: 'OPEN DOSSIER ↗', onclick: () => go('specimen') })));
}
const CONF_LABEL = { verified: 'Verified (signature + structure)', signature: 'Signature match only', partial: 'Weak partial signature', heuristic: 'Content heuristic, no signature', unknown: 'Unrecognised' };
const STAGES = [['read', 'Read bytes', .2], ['hash', 'Fingerprints', .1], ['sig', 'File signatures', .05], ['entropy', 'Entropy profile', .25], ['strings', 'Strings & keywords', .4]];
function showError(msg) { const e = $('drop-error'); e.hidden = false; clear(e).append(h('b', { text: '△ Specimen rejected' }), h('p', { text: msg }), h('button', { class: 'action', text: 'TRY ANOTHER FILE', onclick: () => { e.hidden = true; $('dropzone').dataset.state = 'idle'; } })); $('dropzone').dataset.state = 'error'; $('drop-idle').hidden = true; toast(msg, 'error'); }
function resetDrop() { $('drop-error').hidden = true; $('drop-busy').hidden = true; $('drop-idle').hidden = false; $('dropzone').dataset.state = 'idle'; }
async function handleFile(file, opts) {
  if (!file) return; if (state.busy) { toast('An analysis is already running.', 'warn'); return; }
  resetDrop();
  if (file.size === 0) { showError('The file is empty (0 bytes), so there is nothing to inspect.'); return; }
  if (file.size > E.LIMITS.maxBytes) { showError('"' + file.name + '" is ' + E.fmtSize(file.size) + '. The inspection limit is 25 MB.'); return; }
  state.busy = true; if (hero) hero.setScanning(true); document.documentElement.dataset.busy = '1'; renderStats(); go('analyze', { silent: true });
  const bar = h('div', { class: 'bar' }, h('i')), pct = h('b', { text: '0%' }), rows = STAGES.map(s => h('li', { 'data-s': s[0], class: 'pending' }, h('span', { class: 'dot' }), s[1], h('em')));
  const ext = file.name.includes('.') ? '.' + file.name.split('.').pop().slice(0, 6) : 'FILE';
  clear($('drop-busy')).append(h('div', { class: 'busy-file' }, h('div', { class: 'ext-badge', text: ext }), h('div', {}, h('b', { text: file.name }), h('small', { text: E.fmtSize(file.size) + ' · ' + (file.type || 'type not declared') }))), h('div', { class: 'busy-head' }, h('span', { text: 'STATIC INSPECTION IN PROGRESS' }), pct), bar, h('ul', { class: 'stage-list' }, rows), h('p', { class: 'busy-note', text: 'The specimen is only being read as data. Nothing is executed or transmitted.' }));
  $('drop-idle').hidden = true; $('drop-busy').hidden = false; $('dropzone').dataset.state = 'busy';
  const t0 = performance.now(); let result = null, failure = null;
  const onProgress = ({ stage, frac }) => {
    let done = 0, idx = STAGES.findIndex(s => s[0] === stage); if (stage === 'done') idx = STAGES.length;
    STAGES.forEach((s, i) => { if (i < idx) done += s[2]; else if (i === idx) done += s[2] * frac; const li = rows[i]; li.className = i < idx ? 'done' : i === idx ? 'active' : 'pending'; li.lastChild.textContent = i === idx ? Math.round(frac * 100) + '%' : i < idx ? '✓' : ''; });
    const p = Math.min(100, Math.round(done * 100)); bar.firstChild.style.setProperty('width', p + '%'); pct.textContent = p + '%';
  };
  try { result = await E.analyze(file, onProgress, opts); } catch (e) { failure = e; }
  if (!noFx()) await sleep(Math.max(0, 900 - (performance.now() - t0)));
  state.busy = false; if (hero) hero.setScanning(false); delete document.documentElement.dataset.busy;
  if (failure) { showError(failure.message || 'Analysis failed.'); renderStats(); return; }
  onProgress({ stage: 'done', frac: 1 }); await sleep(noFx() ? 0 : 350);
  state.cases.push(result); SOURCES.set(result.id, file); if (state.cases.length > 10) state.cases.shift(); state.current = result.id; state.tab = 'info'; state.strings = { q: '', tag: 'all', enc: 'all', min: 5, shown: 200 }; state.ind = { q: '', sev: 'all', str: 'all', cat: 'all', shown: 40 };
  renderAll(); resetDrop(); toast('Static inspection complete. The sample was not executed.', 'ok'); go('specimen');
}
const dz = $('dropzone');
['dragenter', 'dragover'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); if (!state.busy) dz.classList.add('drag'); }));
['dragleave', 'drop'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); dz.classList.remove('drag'); }));
dz.addEventListener('drop', e => { const f = e.dataTransfer && e.dataTransfer.files; if (!f || !f.length) { showError('No readable file was dropped. Folders are not supported.'); return; } if (f.length > 1) toast('Only the first of ' + f.length + ' files will be analyzed.', 'warn'); handleFile(f[0]); });
['dragover', 'drop'].forEach(t => window.addEventListener(t, e => e.preventDefault())); // never let the browser open a dropped file
$('file-input').addEventListener('change', e => { handleFile(e.target.files[0]); e.target.value = ''; });
const demo = (name, text) => handleFile(new File([new Blob([text], { type: 'text/plain' })], name, { type: 'text/plain' }), { demo: true });
$('demo-btn').addEventListener('click', () => demo('harmless-demo.txt', 'CYBERLAB HARMLESS DEMO FILE\nThis is a plain text specimen for static inspection only.\nExample URL: https://example.invalid/demo\nNo executable instructions are included.\n'));
$('demo-btn-2').addEventListener('click', () => demo('indicator-showcase.txt', 'CYBERLAB INDICATOR SHOWCASE (harmless text)\nThese lines are only words that match the keyword heuristics.\npowershell -EncodedCommand AAAA\nhttps://example.invalid/payload\nSoftware\\Microsoft\\Windows\\CurrentVersion\\Run\nVirtualAlloc WriteProcessMemory CreateRemoteThread\nkeylog password schtasks /create\nServer 93.184.216.34\n'));

/* ---------- Specimen dossier ---------- */
const TABS = [['info', 'File information'], ['static', 'Static analysis'], ['strings', 'Strings'], ['hex', 'Hex viewer'], ['map', '3D byte map'], ['assess', 'Security assessment']];
function kvRow(k, v, extra) { return h('div', { class: 'kv' }, h('span', { text: k, 'data-tip': extra }), h('b', { text: v })); }
function renderSpecimen() {
  if (byteMap) { byteMap.destroy(); byteMap = null; }
  const r = cur(), box = $('specimen-data'); $('empty-specimen').hidden = !!r; box.hidden = !r; $('spec-status').textContent = r ? 'SPECIMEN LOADED' : 'AWAITING SPECIMEN';
  if (!r) return; clear(box);
  box.append(h('div', { class: 'specimen-banner' }, h('div', {}, h('div', { class: 'kicker', text: 'CURRENT SPECIMEN · ' + r.caseId }), h('h3', { id: 'file-name', text: r.file.name }), h('p', { id: 'file-meta', text: r.file.mime + '  /  ' + fmtTime(r.createdAt) + '  /  ' + (r.demo ? 'BUILT-IN DEMO' : 'LOCAL FILE') })), h('div', { class: 'banner-side' }, h('span', { class: 'badge lvl-' + r.assessment.tier, text: (r.assessment.tier === 'none' ? 'No indicators found' : r.assessment.label + ' indicator concern') }), h('button', { class: 'copy', text: 'COPY TECHNICAL SUMMARY', onclick: e => copyText(F.reportText(currentFindings(r)), e.currentTarget, 'Technical summary copied.') })), h('div', { class: 'file-emblem', text: (r.file.ext || 'file').slice(0, 5).toUpperCase() })));
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, TABS.map(([k, l]) => h('button', { role: 'tab', 'data-tab': k, class: k === state.tab ? 'on' : '', 'aria-selected': k === state.tab ? 'true' : 'false', onclick: () => setTab(k) }, l, k === 'assess' ? h('em', { text: r.indicators.length }) : k === 'strings' ? h('em', { text: r.strings.total > 999 ? '999+' : r.strings.total }) : null)));
  box.append(tabs, h('div', { class: 'tab-panel', 'data-p': 'info' }, infoTab(r)), h('div', { class: 'tab-panel', 'data-p': 'static' }, staticTab(r)), h('div', { class: 'tab-panel', 'data-p': 'strings' }, stringsTab(r)), h('div', { class: 'tab-panel', 'data-p': 'hex' }, hexTab(r)), h('div', { class: 'tab-panel', 'data-p': 'map' }, mapTab(r)), h('div', { class: 'tab-panel', 'data-p': 'assess' }, assessTab(r)));
  setTab(state.tab, true); applyIndFilter(); if (state.tab === 'hex') refreshHex(); if (state.tab === 'map') refreshMap();
}
function setTab(k, quiet) {
  state.tab = k; document.querySelectorAll('#specimen-data .tabs button').forEach(b => { const on = b.dataset.tab === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  document.querySelectorAll('#specimen-data .tab-panel').forEach(p => { p.hidden = p.dataset.p !== k; });
  if (k === 'strings' && !quiet) refreshStrings();
  if (k === 'hex' && !quiet) refreshHex();
  if (k === 'map') { if (!quiet) refreshMap(); } else if (byteMap) byteMap.stop();
}
function infoTabBase(r) {
  const meter = (h_) => h('div', { class: 'meter' }, h('i', { style: { left: Math.min(100, h_ / 8 * 100) + '%' } }));
  return h('div', {},
    h('div', { class: 'data-grid' },
      h('article', { class: 'data-card' }, h('label', { text: 'FILE SIZE' }), h('strong', { id: 'size', text: E.fmtSize(r.size) }), h('small', { text: r.size.toLocaleString() + ' bytes' })),
      h('article', { class: 'data-card' }, h('label', { text: 'FORMAT' }), h('strong', { id: 'format', class: 'sm', text: r.format }), h('small', { text: CONF_LABEL[r.signature.confidence] || r.signature.confidence })),
      h('article', { class: 'data-card' }, h('label', { text: 'ENTROPY' }), h('strong', {}, counter(r.entropy.overall, 3)), meter(r.entropy.overall), h('small', { id: 'entropy-note', text: r.entropy.band })),
      h('article', { class: 'data-card' }, h('label', { text: 'INDICATORS' }), h('strong', {}, counter(r.indicators.length)), h('small', { text: r.strings.total.toLocaleString() + ' strings extracted' })),
      h('article', { class: 'data-card wide' }, h('label', { text: 'SHA-256 FINGERPRINT' }), h('code', { id: 'sha', text: r.sha256 }), copyBtn('COPY HASH', () => r.sha256, 'SHA-256 copied.'), h('small', { text: 'Computed with: ' + r.hashMethod }))),
    h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'FILE INFORMATION', copyBtn('COPY', () => ['Name: ' + r.file.name, 'Size: ' + r.size + ' bytes', 'Extension: ' + (r.file.ext || 'none'), 'MIME: ' + r.file.mime, 'Format: ' + r.format, 'SHA-256: ' + r.sha256].join('\n'), 'File information copied.')),
      h('div', { class: 'kv-grid' }, kvRow('File name', r.file.name), kvRow('File size', E.fmtSize(r.size) + ' (' + r.size.toLocaleString() + ' B)'), kvRow('Extension', r.file.ext ? '.' + r.file.ext : 'none'), kvRow('Declared MIME type', r.file.mime, 'Guessed by the browser from the extension; not verified.'), kvRow('Identified format', r.format), kvRow('First 16 bytes', r.magicHex), kvRow('Last modified', r.file.lastModified ? fmtTime(r.file.lastModified) : 'not available'), kvRow('Analyzed', fmtTime(r.createdAt) + ' (' + r.durationMs + ' ms)'))));
}
const CMP_LABEL = { consistent: 'Consistent', mismatch: 'Mismatch', 'no-signature': 'Content lacks the expected signature', 'binary-in-text-ext': 'Binary under a text extension', 'subtype-mismatch': 'Package type differs', 'no-extension': 'No extension', 'unrecognized-extension': 'No rule for this extension' };
function infoTab(r) {
  const base = infoTabBase(r), c = r.identification.comparison, tone = c.state === 'consistent' ? 'ok' : c.state === 'mismatch' ? 'bad' : (c.state === 'no-extension' || c.state === 'unrecognized-extension') ? 'neutral' : 'warn';
  const fps = [['SHA-256', r.hashes.sha256, r.hashMethods.sha256], ['SHA-1', r.hashes.sha1, r.hashMethods.sha1], ['SHA-512', r.hashes.sha512, r.hashMethods.sha512]];
  const stamp = new Date(r.createdAt), icon = { ok: '✓', warn: '⚠', info: 'ℹ' };
  base.append(
    h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'CRYPTOGRAPHIC FINGERPRINTS', copyBtn('COPY ALL', () => fps.map(([n, v]) => n + ': ' + (v || 'unavailable')).join('\n'), 'Hashes copied.')),
      fps.map(([n, v, m]) => h('div', { class: 'fp-row' }, h('label', { text: n }), v ? h('code', { text: v }) : h('code', { class: 'na', text: 'Unavailable' }), v ? copyBtn('COPY', () => v, n + ' copied.') : h('span'), h('small', { text: v ? 'Computed with: ' + m : m })))),
    h('div', { class: 'panel' }, h('div', { class: 'panel-title', text: 'EXTENSION VS SIGNATURE' }),
      h('div', { class: 'cmp' }, h('div', { class: 'cmp-side' }, h('small', { text: 'EXTENSION SAYS' }), h('b', { text: r.file.ext ? '.' + r.file.ext : 'none' }), h('span', { text: c.claims ? 'Normally: ' + c.claims : 'No expectation' })),
        h('div', { class: 'cmp-state ' + tone, text: CMP_LABEL[c.state] || c.state }), h('div', { class: 'cmp-side' }, h('small', { text: 'BYTES SAY' }), h('b', { text: r.format }), h('span', { text: CONF_LABEL[r.signature.confidence] }))), h('p', { class: 'muted', text: c.detail })),
    h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'FORMAT INTEGRITY', h('span', { text: 'FORMAT-SPECIFIC CHECKS' })),
      r.integrity.length ? h('div', { class: 'indicators' }, r.integrity.map(i => h('div', { class: 'indicator ' + i.status }, h('span', { class: 'mark', text: icon[i.status] }), h('div', {}, h('b', { text: i.label }), h('small', { text: i.detail }))))) : h('p', { class: 'muted', text: 'No format-specific integrity checks apply to ' + r.format + '.' })),
    h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'FILE HEADER AND FOOTER', h('button', { class: 'copy', text: 'OPEN IN HEX VIEWER', onclick: () => openHex(0, 0) })),
      h('small', { class: 'muted', text: 'First ' + r.headerDump.reduce((a, x) => a + x.hex.length, 0) + ' bytes' }), hexRowsEl(r.headerDump),
      r.size > 64 ? [h('small', { class: 'muted', text: 'Last ' + r.footerDump.reduce((a, x) => a + x.hex.length, 0) + ' bytes' }), hexRowsEl(r.footerDump)] : null),
    h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'PROCESSING', h('span', { text: 'COMPLETED' })),
      h('div', { class: 'kv-grid' }, kvRow('Analysis time (local)', stamp.toLocaleString()), kvRow('Analysis time (UTC)', stamp.toISOString()), kvRow('Duration', r.durationMs + ' ms'), kvRow('Status', 'Completed. Read as inert data; never executed.'), kvRow('Assessment rules', r.assessment.rulesVersion), kvRow('Errors', 'None')),
      h('div', { class: 'indicators' }, r.stageLog.map(s => h('div', { class: 'indicator ok' }, h('span', { class: 'mark', text: '✓' }), h('div', {}, h('b', { text: s.label }), h('small', { text: s.detail + ' · T+' + s.ms + ' ms' })))))));
  return base;
}
function staticTab(r) {
  const e = r.entropy, wrap = h('div', {}), chart = h('div', { class: 'chart-wrap' });
  const drawProfile = () => { clear(chart).append(barChart(e.blocks.map(b => b.h), { max: 8, label: 'Entropy per block across the file', cls: i => e.blocks[i].h > 7 ? 'hi' : e.blocks[i].h > 5 ? 'mid' : 'lo', lines: [{ v: 7, t: '7.0' }, { v: 4, t: '4.0' }], tip: i => 'Block ' + (i + 1) + '/' + e.blocks.length + ' · ' + hex(e.blocks[i].start) + '–' + hex(e.blocks[i].end) + ' · ' + e.blocks[i].h.toFixed(2) + ' bits/byte' })); };
  const drawHist = () => { const mx = Math.sqrt(Math.max(...e.histogram, 1)), tot = r.size; clear(chart).append(barChart(e.histogram.map(Math.sqrt), { max: mx, label: 'Byte value distribution (square-root scale)', cls: i => i === 0 ? 'zero' : i >= 32 && i < 127 ? 'lo' : 'dim', tip: i => 'Byte ' + hex(i) + (i >= 32 && i < 127 ? " ('" + String.fromCharCode(i) + "')" : '') + ' · ' + e.histogram[i].toLocaleString() + ' (' + (e.histogram[i] / tot * 100).toFixed(2) + '%)' })); };
  const seg = h('div', { class: 'seg' }, h('button', { class: 'on', text: 'Entropy profile', onclick: ev => { seg.querySelectorAll('button').forEach(b => b.classList.remove('on')); ev.currentTarget.classList.add('on'); drawProfile(); } }), h('button', { text: 'Byte distribution', onclick: ev => { seg.querySelectorAll('button').forEach(b => b.classList.remove('on')); ev.currentTarget.classList.add('on'); drawHist(); } }));
  drawProfile();
  wrap.append(h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'ENTROPY ESTIMATE', h('span', { text: 'HEURISTIC · HOVER THE CHART' })), h('div', { class: 'entropy-head' }, h('div', {}, h('strong', { class: 'big' }, counter(e.overall, 3)), h('small', { text: ' bits per byte (max 8)' }), h('p', { text: e.band })), seg), chart));
  const sigPanel = h('div', { class: 'panel' }, h('div', { class: 'panel-title', text: 'FILE SIGNATURE' }), h('div', { class: 'kv-grid' }, kvRow('Identified as', r.format), kvRow('Confidence', CONF_LABEL[r.signature.confidence] || r.signature.confidence), kvRow('Basis', r.signature.basis), kvRow('Leading bytes', r.magicHex), kvRow('Extension check', (() => { const i = r.indicators.find(x => x.id === 'ext-mismatch'); return i ? 'MISMATCH — ' + i.evidence : r.file.ext ? 'No conflict found for .' + r.file.ext : 'No extension'; })())));
  wrap.append(sigPanel);
  const pe = r.structure.pe, elf = r.structure.elf;
  if (pe && pe.valid) wrap.append(h('div', { class: 'panel' }, h('div', { class: 'panel-title', text: 'PE STRUCTURE' }, h('span', { text: 'PARSED FROM HEADERS' })), h('div', { class: 'kv-grid' }, kvRow('Format', pe.bits + (pe.isDll ? ' DLL' : ' executable')), kvRow('Machine', pe.machine), kvRow('Subsystem', pe.subsystem), kvRow('Compile timestamp (claimed)', pe.timestamp ? new Date(pe.timestamp * 1000).toISOString().slice(0, 10) : 'not set', 'Can be forged; do not rely on it.')), pe.sections.length ? h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Section', 'Raw size', 'Flags', 'Entropy'].map(t => h('th', { text: t })))), h('tbody', {}, pe.sections.map(s => h('tr', {}, h('td', { text: s.name }), h('td', { text: s.rawSize.toLocaleString() }), h('td', { text: (s.exec ? 'X ' : '') + (s.write ? 'W' : '') || '—' }), h('td', { class: s.entropy > 7 ? 'hot' : '', text: s.entropy.toFixed(2) }))))) : null));
  else if (pe) wrap.append(h('div', { class: 'panel' }, h('div', { class: 'panel-title', text: 'PE STRUCTURE' }), h('p', { class: 'muted', text: 'The file starts with MZ but no valid PE header was found (could be a DOS program or a damaged file).' })));
  if (elf) wrap.append(h('div', { class: 'panel' }, h('div', { class: 'panel-title', text: 'ELF STRUCTURE' }), h('div', { class: 'kv-grid' }, kvRow('Class', elf.bits), kvRow('Byte order', elf.endian), kvRow('Type', elf.type), kvRow('Machine', elf.machine))));
  const hits = r.strings.hits, groups = {}; hits.forEach(k => (groups[k.group] = groups[k.group] || []).push(k));
  wrap.append(h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'SUSPICIOUS KEYWORDS', h('span', { text: hits.length + ' TERM(S) · CONTEXT UNKNOWN' })),
    hits.length ? h('div', { class: 'kw-groups' }, Object.entries(groups).map(([g, list]) => h('div', { class: 'kw-group' }, h('h4', { text: E.GROUP_LABEL[g] || g }), list.map(k => h('div', { class: 'kw' }, h('span', { class: 'sev ' + k.severity, text: k.severity }), h('div', {}, h('b', { text: k.label }), h('code', { text: k.term }), h('small', { text: k.count + '× · first at ' + hex(k.offset) })), h('button', { class: 'copy', text: 'FIND', 'data-tip': 'Search the strings list', onclick: () => { state.strings.q = k.term; state.strings.tag = 'all'; setTab('strings'); syncStringControls(); refreshStrings(); } })))))) : h('p', { class: 'muted', text: 'No listed keyword appeared in the extracted strings. This does not mean the file is safe.' })));
  wrap.append(h('div', { class: 'panel' }, h('div', { class: 'panel-title', text: 'ANALYSIS CHECKS PERFORMED' }), h('div', { class: 'indicators' }, r.checks.map(([a, b]) => h('div', { class: 'indicator' }, h('span', { class: 'mark', text: '✓' }), h('div', {}, h('b', { text: a }), h('small', { text: b })))))));
  return wrap;
}
/* Strings tab: search, filters, highlight, copy */
function filteredStrings(r) { const f = state.strings, q = f.q.toLowerCase(); return r.strings.items.filter(s => (f.tag === 'all' || s.tag === f.tag) && (f.enc === 'all' || s.enc === f.enc) && s.text.length >= f.min && (!q || s.text.toLowerCase().includes(q))); }
function highlight(text, q) { if (!q) return text; const out = [], lo = text.toLowerCase(), ql = q.toLowerCase(); let i = 0, j; while ((j = lo.indexOf(ql, i)) >= 0) { out.push(text.slice(i, j), h('mark', { text: text.slice(j, j + q.length) })); i = j + q.length; } out.push(text.slice(i)); return out; }
function stringsTab(r) {
  const tags = Object.entries(r.strings.tags).sort((a, b) => b[1] - a[1]), f = state.strings;
  return h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'READABLE STRINGS', h('span', { id: 'str-note', text: '' })),
    h('div', { class: 'str-tools' },
      h('input', { id: 'str-q', type: 'search', placeholder: 'Search strings…', 'aria-label': 'Search strings', value: f.q, oninput: debounce(e => { state.strings.q = e.target.value; state.strings.shown = 200; refreshStrings(); }, 120) }),
      h('select', { id: 'str-enc', 'aria-label': 'Encoding', onchange: e => { state.strings.enc = e.target.value; state.strings.shown = 200; refreshStrings(); } }, h('option', { value: 'all', text: 'ASCII + UTF-16' }), h('option', { value: 'ascii', text: 'ASCII only' }), h('option', { value: 'utf16', text: 'UTF-16LE only' })),
      h('label', { class: 'minlen' }, 'Min length ', h('b', { id: 'str-min-t', text: f.min }), h('input', { id: 'str-min', type: 'range', min: 5, max: 40, value: f.min, oninput: e => { state.strings.min = +e.target.value; $('str-min-t').textContent = e.target.value; state.strings.shown = 200; refreshStrings(); } })),
      h('button', { class: 'copy', text: 'COPY FILTERED', onclick: e => { const l = filteredStrings(r).slice(0, 1000); copyText(l.map(s => s.text).join('\n'), e.currentTarget, l.length + ' string(s) copied.'); } })),
    h('div', { class: 'chip-row', id: 'str-tags' }, [['all', 'All', r.strings.items.length], ...tags.map(([t, n]) => [t, E.GROUP_LABEL[t] || (t === 'path' ? 'Paths' : 'Other'), n])].map(([t, l, n]) => h('button', { class: 'fchip' + (f.tag === t ? ' on' : ''), 'data-tag': t, onclick: () => { state.strings.tag = t; state.strings.shown = 200; syncStringControls(); refreshStrings(); } }, l, h('em', { text: n })))),
    h('div', { class: 'str-list', id: 'str-list' }), h('div', { class: 'more-row', id: 'str-more' }));
}
function syncStringControls() { const f = state.strings; if ($('str-q')) { $('str-q').value = f.q; $('str-enc').value = f.enc; $('str-min').value = f.min; $('str-min-t').textContent = f.min; document.querySelectorAll('#str-tags .fchip').forEach(c => c.classList.toggle('on', c.dataset.tag === f.tag)); } }
function refreshStrings() {
  const r = cur(); if (!r || !$('str-list')) return; const list = filteredStrings(r), f = state.strings, box = clear($('str-list'));
  $('str-note').textContent = list.length.toLocaleString() + ' MATCH' + (list.length === 1 ? '' : 'ES') + (r.strings.truncated ? ' · FIRST ' + r.strings.items.length + ' OF ' + r.strings.total.toLocaleString() + ' RETAINED' : '');
  if (!list.length) box.append(h('div', { class: 'empty-mini', text: r.strings.items.length ? 'No strings match the current filters.' : 'No printable strings of 5+ characters were found.' }));
  list.slice(0, f.shown).forEach(s => box.append(h('div', { class: 'str-row' }, h('button', { class: 'off linkbtn', title: 'View in hex viewer', 'aria-label': 'View offset ' + hex(s.offset) + ' in hex viewer', text: hex(s.offset), onclick: () => openHex(s.offset, Math.min(s.text.length, 64) * (s.enc === 'utf16' ? 2 : 1)) }), h('span', { class: 'enc', text: s.enc === 'utf16' ? 'U16' : 'ASC' }), h('span', { class: 'txt' }, highlight(s.text, f.q)), s.tag !== 'text' ? h('span', { class: 'tag t-' + s.tag, text: E.GROUP_LABEL[s.tag] || s.tag }) : null, h('button', { class: 'copy mini', text: 'COPY', 'aria-label': 'Copy string', onclick: e => copyText(s.text, e.currentTarget, 'String copied.') }))));
  clear($('str-more')); if (list.length > f.shown) $('str-more').append(h('button', { class: 'action', text: 'SHOW ' + Math.min(200, list.length - f.shown) + ' MORE', onclick: () => { state.strings.shown += 200; refreshStrings(); } }));
}
function debounce(fn, ms) { let t; return e => { clearTimeout(t); t = setTimeout(() => fn(e), ms); }; }
const TIERS = ['none', 'low', 'moderate', 'elevated', 'high'], LADDER = { none: 'None', low: 'Low', moderate: 'Moderate', elevated: 'Elevated', high: 'High' };
function tierLadder(a, small) {
  return h('div', { class: 'ladder' + (small ? ' sm' : ''), role: 'img', 'aria-label': 'Indicator concern: ' + a.label + '. Scale: ' + TIERS.map(t => LADDER[t]).join(', ') }, TIERS.map(t => h('span', { class: 'tier t-' + t + (t === a.tier ? ' on' : '') , text: LADDER[t] })));
}
function indicatorText(i) {
  return ['[' + i.severity.toUpperCase() + ' / ' + i.strength + ' signal] ' + i.title + ' (' + i.category + ')', 'Evidence: ' + i.evidence, 'Why it may matter: ' + i.why, 'Benign explanations: ' + i.benign]
    .concat((i.occurrences || []).map(o => '  at ' + hex(o.offset) + (o.enc === 'utf16' ? ' (UTF-16)' : '') + ': ' + o.context)).concat(['(Static analysis only; the specimen was not executed.)']).join('\n');
}
function occList(list) {
  if (!list || !list.length) return null;
  return h('div', { class: 'occ' }, h('strong', { text: 'Where it was found (' + list.length + ' shown):' }), list.map(o => h('div', { class: 'occ-row' },
    h('code', { class: 'occ-off', text: '0x' + o.offset.toString(16).toUpperCase().padStart(6, '0') + (o.enc === 'utf16' ? ' · UTF-16' : '') }), h('code', { class: 'occ-ctx', text: o.context }),
    h('button', { class: 'copy', text: 'VIEW IN HEX', 'aria-label': 'View in hex at offset ' + hex(o.offset), onclick: () => openHex(o.offset, o.length || 1) }))));
}
function applyIndFilter() {
  const f = state.ind, cards = [...document.querySelectorAll('#ind-list .ind-card')]; if (!cards.length) return;
  let match = 0, shown = 0;
  cards.forEach(c => { const ok = (f.sev === 'all' || c.dataset.sev === f.sev) && (f.str === 'all' || c.dataset.str === f.str) && (f.cat === 'all' || c.dataset.cat === f.cat) && (!f.q || c.dataset.q.includes(f.q)); if (ok) match++; const vis = ok && shown < f.shown; if (vis) shown++; c.hidden = !vis; });
  if ($('ind-note')) $('ind-note').textContent = match === cards.length ? cards.length + ' STATIC FINDING(S) · TAP TO EXPAND' : match + ' OF ' + cards.length + ' MATCH';
  const more = $('ind-more'); if (more) { clear(more); if (match > shown) more.append(h('button', { class: 'action', text: 'SHOW ' + Math.min(40, match - shown) + ' MORE', onclick: () => { state.ind.shown += 40; applyIndFilter(); } })); else if (!match) more.append(h('div', { class: 'empty-mini', text: 'No indicators match the current filters.' })); }
}
function resetIndFilter() { state.ind = { q: '', sev: 'all', str: 'all', cat: 'all', shown: 1000 }; ['ind-q', 'ind-sev', 'ind-str', 'ind-cat'].forEach(id => { if ($(id)) $(id).value = id === 'ind-q' ? '' : 'all'; }); applyIndFilter(); }
function assessTab(r) {
  const a = r.assessment, so = { high: 0, medium: 1, low: 2 }, sorted = [...r.indicators].sort((x, y) => (so[x.severity] - so[y.severity]) || ((x.strength === 'moderate' ? 0 : 1) - (y.strength === 'moderate' ? 0 : 1)));
  const top = h('div', { class: 'assess-top' },
    h('div', { class: 'panel tier-panel' }, h('div', { class: 'panel-title', text: 'INDICATOR CONCERN' }), h('div', { class: 'tier-big lvl-' + a.tier, text: a.label }), tierLadder(a),
      h('div', { class: 'sev-counts' }, [['high', a.counts.high], ['medium', a.counts.medium], ['low', a.counts.low]].map(([k, n]) => h('span', { class: 'sev ' + k }, k + ' ', h('b', { text: n })))),
      h('small', { text: 'RULE-BASED TRIAGE — NOT A VERDICT OR A MALWARE PROBABILITY' })),
    h('div', { class: 'panel' }, h('div', { class: 'panel-title', text: 'HOW THIS WAS DETERMINED' }), h('p', { class: 'summary', text: a.overall }), h('ol', { class: 'trace' }, a.reasoning.map(x => h('li', { text: x })))));
  const combos = h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'CORROBORATING COMBINATIONS', h('span', { text: a.combinations.length ? a.combinations.length + ' FOUND' : 'NONE FOUND' })),
    a.combinations.length ? a.combinations.map(c => h('div', { class: 'combo ' + c.strength }, h('div', { class: 'combo-head' }, h('b', { text: c.title }), h('span', { class: 'str ' + (c.strength === 'strong' ? 'strong' : 'moderate'), text: c.strength })), h('p', { class: 'muted', text: c.why }),
      c.legs.map(l => h('div', { class: 'leg' }, h('small', { text: l.name.toUpperCase() }), h('div', { class: 'ev-links' }, l.ids.map((id, n) => h('button', { class: 'copy', text: l.titles[n], onclick: () => openIndicator(id) }))))))) : h('p', { class: 'muted', text: 'No two independent kinds of evidence were found that together match a known pattern. Single clues alone cannot raise the assessment above Moderate.' }));
  const cards = sorted.map(i => h('details', { class: 'ind-card ' + i.severity, id: 'ind-' + i.id.replace(/[^\w-]/g, '_'), 'data-sev': i.severity, 'data-str': i.strength, 'data-cat': i.category, 'data-q': [i.title, i.category, i.evidence, i.why].concat((i.occurrences || []).map(o => o.context)).join(' ').toLowerCase() },
    h('summary', {}, h('span', { class: 'sev ' + i.severity, text: i.severity }), h('b', { text: i.title }), h('em', { text: i.category }), h('span', { class: 'str ' + i.strength, text: i.strength + ' signal' })),
    h('div', { class: 'ind-body' }, h('p', {}, h('strong', { text: 'Evidence: ' }), i.evidence), h('p', {}, h('strong', { text: 'Why it may matter: ' }), i.why), h('p', {}, h('strong', { text: 'Benign explanations: ' }), i.benign), occList(i.occurrences), h('div', { class: 'ind-actions' }, copyBtn('COPY EVIDENCE', () => indicatorText(i), 'Evidence copied.')), h('span', { class: 'kind', text: 'DETECTED STATIC INDICATOR' }))));
  const cats = [...new Set(r.indicators.map(i => i.category))], sel = (id, label, opts, key) => h('select', { id, 'aria-label': label, onchange: e => { state.ind[key] = e.target.value; state.ind.shown = 40; applyIndFilter(); } }, opts.map(([v, t]) => h('option', { value: v, text: t })));
  const tools = r.indicators.length ? h('div', { class: 'str-tools ind-tools' }, h('input', { id: 'ind-q', type: 'search', placeholder: 'Search indicators and evidence…', 'aria-label': 'Search indicators', oninput: debounce(e => { state.ind.q = e.target.value.toLowerCase(); state.ind.shown = 40; applyIndFilter(); }, 120) }),
    sel('ind-sev', 'Severity', [['all', 'Any severity'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']], 'sev'), sel('ind-str', 'Signal strength', [['all', 'Any strength'], ['moderate', 'Moderate'], ['weak', 'Weak']], 'str'), sel('ind-cat', 'Category', [['all', 'Any category']].concat(cats.map(c => [c, c])), 'cat'),
    copyBtn('COPY ALL EVIDENCE', () => sorted.map(indicatorText).join('\n\n'), 'All evidence copied.')) : null;
  const inds = h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'DETECTED INDICATORS', h('span', { id: 'ind-note', text: r.indicators.length + ' STATIC FINDING(S) · TAP TO EXPAND' })), tools, h('div', { id: 'ind-list' }, cards.length ? cards : h('div', { class: 'empty-mini', text: 'No indicators to show.' })), h('div', { class: 'more-row', id: 'ind-more' }));
  const unc = h('div', { class: 'assess-bottom' },
    h('div', { class: 'panel' }, h('div', { class: 'panel-title', text: 'REASONS FOR UNCERTAINTY' }), a.uncertainty.length ? h('ul', { class: 'plain' }, a.uncertainty.map(x => h('li', { text: x }))) : h('p', { class: 'muted', text: 'No specific reasons beyond the general limitations.' })),
    h('div', { class: 'panel' }, h('div', { class: 'panel-title', text: 'LIMITATIONS' }), h('ul', { class: 'plain' }, a.limitations.map(x => h('li', { text: x })))));
  const rules = h('details', { class: 'panel rules' }, h('summary', { text: 'How the assessment rules work (' + a.rulesVersion + ')' }),
    h('p', { class: 'muted', text: 'Each indicator is a weak or moderate signal. Only combinations of independent evidence can raise the tier above Moderate. Tiers:' }), h('ul', { class: 'plain' }, E.TIER_RULES.map(([k, t]) => h('li', {}, h('b', { text: LADDER[k] + ': ' }), t))));
  return h('div', {}, top, combos, inds, unc, rules);
}
function openIndicator(id) { setTab('assess'); go('specimen'); resetIndFilter(); const el = $('ind-' + id.replace(/[^\w-]/g, '_')); if (el) { el.open = true; el.scrollIntoView({ behavior: noFx() ? 'auto' : 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); } }

/* ---------- Hex viewer: reads ranges from the original file on demand; bytes are never kept, uploaded or persisted ---------- */
const SOURCES = new Map(), HEX_PAGE = 256;
const hexDefaults = () => ({ offset: 0, mark: null, finding: false });
async function readRange(r, start, len) {
  const src = SOURCES.get(r.id); if (!src) throw new Error('The original file is no longer available in this session, so its bytes cannot be shown.');
  return new Uint8Array(await src.slice(start, Math.min(r.size, start + len)).arrayBuffer());
}
function hexRowsEl(rows, mark) {
  const inMark = o => mark && o >= mark.start && o < mark.start + mark.length;
  return h('div', { class: 'hx', role: 'table', 'aria-label': 'Hexadecimal dump with byte offsets and ASCII' }, rows.map(row => h('div', { class: 'hx-row', role: 'row' },
    h('code', { class: 'hx-off', text: row.offset.toString(16).toUpperCase().padStart(8, '0') }),
    h('span', { class: 'hx-bytes' }, row.hex.map((b, i) => h('span', { class: 'hb' + (inMark(row.offset + i) ? ' mk' : '') + (i === 7 ? ' gap' : ''), text: b.toUpperCase() }))),
    h('span', { class: 'hx-ascii' }, [...row.ascii].map((c, i) => h('span', { class: inMark(row.offset + i) ? 'mk' : '', text: c }))))));
}
const hexClamp = (r, off) => Math.min(Math.max(0, Math.floor((r.size - 1) / 16) * 16), Math.max(0, off - (off % 16)));
const hexStatus = (msg, bad) => { const s = $('hx-status'); if (s) { s.textContent = msg || ''; s.classList.toggle('bad', !!bad); } };
async function refreshHex() {
  const r = cur(), view = $('hx-view'); if (!r || !view) return; const st = state.hex; st.offset = hexClamp(r, st.offset);
  try {
    const bytes = await readRange(r, st.offset, HEX_PAGE); if (cur() !== r || !$('hx-view')) return;
    clear($('hx-view')).append(hexRowsEl(E.hexDump(bytes, 0, bytes.length).map(row => ({ offset: row.offset + st.offset, hex: row.hex, ascii: row.ascii })), st.mark));
    $('hx-range').textContent = hex(st.offset) + ' – ' + hex(st.offset + bytes.length - 1) + ' OF ' + r.size.toLocaleString() + ' BYTES';
    $('hx-prev').disabled = $('hx-start').disabled = st.offset === 0; $('hx-next').disabled = $('hx-end').disabled = st.offset + HEX_PAGE >= r.size;
  } catch (e) { clear($('hx-view')).append(h('div', { class: 'empty-mini', text: e.message || 'The bytes could not be read.' })); }
}
function hexSet(off, mark) { const r = cur(); if (!r) return; state.hex.offset = hexClamp(r, off); if (mark !== undefined) state.hex.mark = mark; refreshHex(); }
function hexGo() {
  const r = cur(), v = E.parseOffset($('hx-go').value, r.size);
  if (v === null) { hexStatus('Enter an offset between 0 and ' + hex(r.size - 1) + ' (hex like 0x1A0, or decimal).', true); return; }
  hexStatus('Showing offset ' + hex(v) + '.'); hexSet(v - (v % 16) - 16 * 3, { start: v, length: 1 });
}
function hexKey(e) {
  const r = cur(); if (!r || e.target !== $('hx-view')) return;
  const map = { PageDown: () => hexSet(state.hex.offset + HEX_PAGE), PageUp: () => hexSet(state.hex.offset - HEX_PAGE), Home: () => hexSet(0), End: () => hexSet(r.size) };
  if (map[e.key]) { e.preventDefault(); map[e.key](); }
}
async function searchFile(r, pat, from, to) {
  const CH = 4 << 20; let pos = from;
  while (pos < to) { const bytes = await readRange(r, pos, Math.min(CH + pat.length - 1, to - pos)), i = E.findPattern(bytes, pat, 0); if (i >= 0) return pos + i; if (pos + CH >= to) break; pos += CH; await sleep(0); }
  return -1;
}
async function hexFind() {
  const r = cur(), st = state.hex, mode = $('hx-mode').value, q = $('hx-find').value; if (st.finding) return;
  const pat = mode === 'hex' ? E.parseHexPattern(q) : E.textPattern(q, mode);
  if (!pat) { hexStatus(mode === 'hex' ? 'Enter an even number of hex digits (up to 64 bytes), e.g. 4D 5A.' : 'Enter 1 to 64 characters to search for.', true); return; }
  st.finding = true; hexStatus('Searching…'); const from = st.mark ? st.mark.start + 1 : st.offset;
  try {
    let at = await searchFile(r, pat, from, r.size), wrapped = false;
    if (at < 0 && from > 0) { at = await searchFile(r, pat, 0, Math.min(r.size, from + pat.length - 1)); wrapped = at >= 0; }
    if (at < 0) hexStatus('Not found in the whole file.', true); else { hexStatus('Found at ' + hex(at) + (wrapped ? ' (wrapped to the start)' : '') + '.'); hexSet(at - (at % 16) - 16 * 3, { start: at, length: pat.length }); }
  } catch (e) { hexStatus(e.message || 'Search failed.', true); }
  st.finding = false;
}
function hexTab(r) {
  if (state.hexFor !== r.id) { state.hex = hexDefaults(); state.hexFor = r.id; }
  const btn = (id, text, fn, label) => h('button', { id, class: 'action', text, 'aria-label': label || text, onclick: fn });
  return h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'HEX VIEWER', h('span', { id: 'hx-range', text: '' })),
    h('div', { class: 'str-tools hx-tools' }, h('input', { id: 'hx-go', type: 'text', placeholder: 'Go to offset: 0x1A0 or 416', 'aria-label': 'Go to offset', onkeydown: e => { if (e.key === 'Enter') hexGo(); } }), btn('hx-go-b', 'GO', hexGo, 'Go to offset'),
      btn('hx-start', '⏮ START', () => hexSet(0), 'First page'), btn('hx-prev', '◀ PREV', () => hexSet(state.hex.offset - HEX_PAGE), 'Previous page'), btn('hx-next', 'NEXT ▶', () => hexSet(state.hex.offset + HEX_PAGE), 'Next page'), btn('hx-end', 'END ⏭', () => hexSet(r.size), 'Last page'),
      copyBtn('COPY PAGE', () => { const rows = [...document.querySelectorAll('#hx-view .hx-row')]; return rows.map(x => x.children[0].textContent + '  ' + [...x.children[1].children].map(c => c.textContent).join(' ') + '  ' + x.children[2].textContent).join('\n'); }, 'Hex page copied.')),
    h('div', { class: 'str-tools hx-tools' }, h('input', { id: 'hx-find', type: 'text', placeholder: 'Find in the whole file…', 'aria-label': 'Search the file', onkeydown: e => { if (e.key === 'Enter') hexFind(); } }),
      h('select', { id: 'hx-mode', 'aria-label': 'Search type' }, h('option', { value: 'ascii', text: 'Text (UTF-8)' }), h('option', { value: 'utf16', text: 'Text (UTF-16LE)' }), h('option', { value: 'hex', text: 'Hex bytes' })), btn('hx-find-b', 'FIND NEXT', hexFind)),
    h('div', { id: 'hx-status', class: 'hx-status', role: 'status', 'aria-live': 'polite' }),
    h('div', { id: 'hx-view', class: 'hx-wrap', tabindex: '0', 'aria-label': 'Hex viewer. Page Up and Page Down move by 256 bytes. Home and End jump to the start and end.', onkeydown: hexKey }),
    h('small', { class: 'muted', text: 'Read-only. Bytes are read from your original file on demand and shown as inert text; they are never executed, uploaded or stored.' }));
}
function openHex(offset, length) { const r = cur(); if (!r) return; state.hex.mark = length > 0 ? { start: offset, length } : null; state.hex.offset = Math.max(0, offset - 48); setTab('hex'); go('specimen'); }

/* ---------- Behavior observatory ---------- */
const CATS = ['Execution', 'Network', 'Persistence', 'Obfuscation', 'Process manipulation', 'Credential access', 'Document-borne code', 'Impact'], CONF_ORDER = { high: 0, moderate: 1, low: 2 }, CONF_LEVEL = { low: 1, moderate: 2, high: 3 };
const KINDS = { static: ['Detected fact', 'Found by CyberLab in the bytes, or a real step of this analysis.'], inferred: ['Inference', 'A hypothesis derived from detected facts. Not observed and not confirmed.'] };
function behaviorEvents(r) {
  const ev = [];
  r.stageLog.forEach(s => ev.push({ kind: 'static', cat: 'Analysis', title: s.label, text: s.detail, meta: 'T+' + s.ms + ' ms (real analysis time)' }));
  ev.push({ kind: 'static', cat: 'Analysis', title: r.indicators.length + ' static indicator' + (r.indicators.length === 1 ? '' : 's') + ' detected', text: r.indicators.length ? 'Select an item below to view it in the assessment.' : 'No listed indicator matched.', links: r.indicators.map(i => i.id), linkTitles: r.indicators.map(i => i.title) });
  [...r.behavior].sort((a, b) => CONF_ORDER[a.confidence] - CONF_ORDER[b.confidence]).forEach(b => ev.push({ kind: 'inferred', cat: b.category, conf: b.confidence, title: b.category + ' — ' + b.confidence + ' confidence', text: b.inference, facts: b.facts, rule: b.confidenceRule, combos: b.linkedCombinations, benign: b.benign, verify: b.verify }));
  return ev;
}
function renderBehavior() {
  const r = cur(), box = $('behavior-data'); $('empty-behavior').hidden = !!r; box.hidden = !r; if (!r) return; clear(box);
  const events = behaviorEvents(r), counts = k => events.filter(e => k === 'all' || e.kind === k).length, confCount = k => events.filter(e => e.kind === 'inferred' && (k === 'any' || e.conf === k)).length;
  const kindChips = h('div', { class: 'chip-row', 'aria-label': 'Filter by type' }, ['all', 'static', 'inferred'].map(k => h('button', { class: 'fchip k-' + k + (state.bf.kind === k ? ' on' : ''), 'data-kind': k, 'data-tip': k === 'all' ? 'Everything' : KINDS[k][1], onclick: () => { state.bf.kind = k; applyBF(); } }, k === 'all' ? 'All events' : KINDS[k][0] + 's', h('em', { text: counts(k) }))));
  const confChips = h('div', { class: 'chip-row', 'aria-label': 'Filter inferences by confidence' }, ['any', 'high', 'moderate', 'low'].map(k => h('button', { class: 'fchip c-' + k + (state.bf.conf === k ? ' on' : ''), 'data-conf': k, onclick: () => { state.bf.conf = k; if (k !== 'any') state.bf.kind = 'inferred'; applyBF(); } }, k === 'any' ? 'Any confidence' : k[0].toUpperCase() + k.slice(1) + ' confidence', h('em', { text: confCount(k) }))));
  const list = h('div', { class: 'timeline', id: 'timeline' }, events.map((e, i) => {
    const inner = h('div', {},
      e.facts ? h('div', { class: 'facts' }, h('strong', { text: 'Detected facts (found in the bytes):' }), e.facts.map(f => h('button', { class: 'fact', onclick: () => openIndicator(f.id) }, h('span', { class: 'sev ' + f.severity, text: f.severity }), h('span', {}, h('b', { text: f.title }), h('small', { text: f.evidence }))))) : null,
      e.rule ? h('p', {}, h('strong', { text: 'Why this confidence: ' }), e.rule) : null,
      e.combos && e.combos.length ? h('p', {}, h('strong', { text: 'Related combinations: ' }), e.combos.map(c => c.title + ' (' + c.strength + ')').join('; ')) : null,
      e.benign ? h('p', {}, h('strong', { text: 'Benign alternatives: ' }), e.benign) : null, e.verify ? h('p', {}, h('strong', { text: 'How it would be verified: ' }), e.verify) : null,
      e.links && e.links.length ? h('div', { class: 'ev-links' }, e.links.map((id, n) => h('button', { class: 'copy', text: e.linkTitles[n], onclick: () => openIndicator(id) }))) : null), det = h('div', { class: 'ev-detail' }, inner), hasDet = inner.children.length > 0;
    return h('article', { class: 'ev k-' + e.kind + ' c-' + slug(e.cat), 'data-kind': e.kind, 'data-cat': e.cat, 'data-conf': e.conf || '', style: { '--d': i * 70 + 'ms' } }, h('div', { class: 'ev-mark' }),
      h('div', { class: 'ev-card' }, h('button', { class: 'ev-head', 'aria-expanded': 'false', disabled: !hasDet, onclick: ev => { const c = ev.currentTarget.parentNode; const o = c.classList.toggle('open'); ev.currentTarget.setAttribute('aria-expanded', o); } }, h('span', { class: 'kbadge', text: KINDS[e.kind][0].toUpperCase() }), h('b', { text: e.title }), hasDet ? h('i', { class: 'chev', text: '▾' }) : null),
        e.kind === 'inferred' ? h('small', { class: 'inf-label', text: 'INFERENCE (NOT OBSERVED)' }) : null, h('p', { text: e.text }), e.meta ? h('small', { class: 'muted', text: e.meta }) : null, hasDet ? det : null, e.kind === 'inferred' ? h('span', { class: 'kind', text: 'INFERRED FROM STATIC CLUES — NOT OBSERVED' }) : null));
  }));
  const catPanel = h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'BEHAVIOR CATEGORIES', h('span', { text: 'UNCONFIRMED · CLICK TO FILTER' })),
    h('div', { class: 'categories' }, CATS.map(c => { const b = r.behavior.find(x => x.category === c), lv = b ? CONF_LEVEL[b.confidence] : 0; return h('button', { class: 'category lvl' + lv + (state.bf.cat === c ? ' on' : ''), 'data-cat': c, onclick: () => { state.bf.cat = state.bf.cat === c ? 'all' : c; applyBF(); } }, h('b', { text: c }), h('span', { class: 'pips' }, h('i'), h('i'), h('i')), h('small', { text: lv ? b.confidence[0].toUpperCase() + b.confidence.slice(1) + ' confidence · inferred' : 'No static clue' })); })),
    h('p', { class: 'muted note', text: '"No static clue" means nothing was found in the bytes. It is not evidence that the behavior is absent.' }),
    h('details', { class: 'conf-rules' }, h('summary', { text: 'How confidence is decided' }), h('ul', { class: 'plain' }, E.BEHAVIOR_RULES.map(([k, t]) => h('li', {}, h('b', { text: k[0].toUpperCase() + k.slice(1) + ': ' }), t)))));
  box.append(h('div', { class: 'legend two' }, ['static', 'inferred'].map(k => h('div', { class: 'lg k-' + k }, h('i'), h('div', {}, h('b', { text: KINDS[k][0] }), h('small', { text: KINDS[k][1] }))))),
    h('p', { class: 'static-note', text: 'This is static analysis. The specimen was never executed, so every behavior below is a hypothesis from detected strings and structure, not something observed.' }),
    h('div', { class: 'bar-tools' }, kindChips, h('button', { class: 'action', id: 'replay', text: '↻ REPLAY', onclick: replayTimeline })), confChips,
    h('div', { class: 'behavior-grid' }, h('div', { class: 'panel' }, h('div', { class: 'panel-title', text: 'ANALYSIS TIMELINE' }, h('span', { id: 'tl-count' })), list), catPanel));
  applyBF();
}
function applyBF() {
  document.querySelectorAll('#timeline .ev').forEach(e => { e.hidden = !((state.bf.kind === 'all' || e.dataset.kind === state.bf.kind) && (state.bf.cat === 'all' || e.dataset.cat === state.bf.cat) && (state.bf.conf === 'any' || e.dataset.conf === state.bf.conf)); });
  document.querySelectorAll('#behavior-data .fchip[data-kind]').forEach(c => c.classList.toggle('on', c.dataset.kind === state.bf.kind));
  document.querySelectorAll('#behavior-data .fchip[data-conf]').forEach(c => c.classList.toggle('on', c.dataset.conf === state.bf.conf));
  document.querySelectorAll('#behavior-data .category').forEach(c => c.classList.toggle('on', c.dataset.cat === state.bf.cat));
  const n = [...document.querySelectorAll('#timeline .ev')].filter(e => !e.hidden).length; if ($('tl-count')) $('tl-count').textContent = n + ' EVENT' + (n === 1 ? '' : 'S') + (state.bf.cat !== 'all' ? ' · ' + state.bf.cat.toUpperCase() : '');
}
function replayTimeline() { const t = $('timeline'); if (!t) return; t.classList.remove('play'); void t.offsetWidth; t.classList.add('play'); }

/* ---------- Reports ---------- */
/* ---------- Reports, exports and case files ---------- */
const safeName = s => String(s).replace(/[^\w.-]+/g, '_').slice(0, 60) || 'file';
function exportFindings(f, kind, base) {
  try {
    let blob, name;
    if (kind === 'txt') { blob = new Blob([F.reportText(f)], { type: 'text/plain;charset=utf-8' }); name = base + '.txt'; }
    else if (kind === 'json') { blob = new Blob([F.toJSON(f)], { type: 'application/json' }); name = base + '.json'; }
    else if (kind === 'pdf') { const s = PDF.build(f, F.reportBlocks(f)), u8 = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i) & 255; blob = new Blob([u8], { type: 'application/pdf' }); name = base + '.pdf'; }
    else { blob = new Blob([F.toCSV(f, kind)], { type: 'text/csv;charset=utf-8' }); name = base + '-' + kind + '.csv'; }
    download(name, blob); toast(name.split('.').pop().toUpperCase() + ' exported to your device.', 'ok'); return true;
  } catch (e) { toast('Export failed: ' + e.message, 'error'); return false; }
}
const currentFindings = r => F.toFindings(r, { includeText: state.exportText, analystNotes: state.notes[r.id] || '', caseInfo: state.caseOf[r.id] || null });
const CSV_OPTS = [['indicators', 'Indicators'], ['evidence', 'Evidence locations'], ['behavior', 'Behavior hypotheses']];
function exportControls(getFindings, base) {
  const sel = h('select', { 'aria-label': 'CSV export type', class: 'csv-kind' }, CSV_OPTS.map(([v, t]) => h('option', { value: v, text: t })));
  const go = kind => () => { const f = getFindings(); if (f) exportFindings(f, kind, base); };
  return h('div', { class: 'btn-row wrap' }, h('button', { class: 'action', 'data-export': 'pdf', text: 'EXPORT PDF ↓', onclick: go('pdf') }), h('button', { class: 'action', 'data-export': 'txt', text: 'EXPORT TXT ↓', onclick: go('txt') }), h('button', { class: 'action', 'data-export': 'json', text: 'EXPORT JSON ↓', onclick: go('json') }), sel, h('button', { class: 'action', 'data-export': 'csv', text: 'EXPORT CSV ↓', onclick: () => go(sel.value)() }));
}
function exportBar(r) {
  const base = 'cyberlab-' + safeName(r.caseId), chk = { type: 'checkbox', id: 'exp-text', onchange: e => { state.exportText = e.target.checked; } }; if (state.exportText) chk.checked = true;
  return h('div', { class: 'panel export-bar' }, h('div', { class: 'panel-title' }, 'EXPORT AND SAVE', h('span', { text: 'FILES ARE CREATED ON YOUR DEVICE · NOTHING IS UPLOADED' })),
    exportControls(() => currentFindings(r), base),
    h('label', { class: 'check' }, h('input', chk), ' Include specimen-derived text (URLs, string snippets) in exports'),
    h('label', { class: 'field-label', for: 'analyst-notes', text: 'ANALYST NOTES (included in exports and saved with the case)' }), h('textarea', { id: 'analyst-notes', rows: '4', maxlength: '5000', placeholder: 'Observations, ticket numbers, next steps…', oninput: e => { state.notes[r.id] = e.target.value; }, text: state.notes[r.id] || '' }),
    h('div', { class: 'btn-row' }, h('button', { class: 'action primary', id: 'save-case', text: 'SAVE TO CASE…', disabled: !store, onclick: saveToCase }), !store ? h('small', { class: 'muted', text: storeError }) : h('small', { class: 'muted', text: 'Saved cases keep findings only. Specimen bytes are never stored.' })));
}
function repTabs() {
  return h('div', { class: 'tabs', role: 'tablist' }, [['current', 'Current report'], ['cases', 'Case files']].map(([k, t]) => h('button', { role: 'tab', 'data-rtab': k, class: state.repTab === k ? 'on' : '', 'aria-selected': state.repTab === k ? 'true' : 'false', onclick: () => { state.repTab = k; renderReports(); } }, t)));
}
function renderReports() {
  const r = cur(), curBox = $('report-content'), onCases = state.repTab === 'cases'; clear($('rep-tabs')).append(repTabs());
  $('empty-report').hidden = onCases || !!r; curBox.hidden = onCases || !r; $('cases-content').hidden = !onCases;
  if (onCases) { renderCases(); return; } if (!r) return; clear(curBox);
  const side = h('aside', { class: 'archive' }, h('div', { class: 'panel-title', text: 'SESSION ARCHIVE' }, h('span', { text: state.cases.length + ' / 10' })),
    [...state.cases].reverse().map(c => h('div', { class: 'arch-item' + (c.id === r.id ? ' on' : '') }, h('button', { class: 'arch-open', onclick: () => { state.current = c.id; renderAll(); } }, h('b', { text: c.file.name }), h('small', { text: c.caseId + ' · ' + new Date(c.createdAt).toLocaleTimeString() }), h('span', { class: 'badge lvl-' + c.assessment.tier, text: c.assessment.label })), h('button', { class: 'arch-del', 'aria-label': 'Remove ' + c.file.name, text: '✕', onclick: async () => { if (await confirmBox('Remove report?', 'Remove "' + c.file.name + '" from this session? It cannot be recovered. Saved case files are not affected.', 'Remove')) removeCase(c.id); } }))),
    h('button', { class: 'action danger', text: 'CLEAR SESSION', onclick: async () => { if (await confirmBox('Clear this session?', 'All ' + state.cases.length + ' analyses held in this session will be deleted. Saved case files are not affected.', 'Clear all')) { state.cases = []; state.current = null; renderAll(); toast('Session cleared.', 'info'); } } }));
  const sorted = [...r.indicators].sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.severity] - { high: 0, medium: 1, low: 2 }[b.severity]));
  const notable = [...r.strings.urls.map(u => ['URL', u]), ...r.strings.hits.filter(k => k.severity !== 'low' || k.group !== 'network').slice(0, 10).map(k => [k.label, k.sample])].slice(0, 20);
  const cinfo = state.caseOf[r.id];
  const doc = h('div', { class: 'report-card' },
    h('div', { class: 'rep-head' }, h('div', {}, h('div', { class: 'kicker', text: 'CYBERLAB / STATIC ANALYSIS REPORT' }), h('h3', { text: r.file.name }), h('p', { class: 'muted', text: r.caseId + ' · analyzed ' + fmtTime(r.createdAt) + (cinfo ? ' · case ' + cinfo.name + ' (' + cinfo.refId + ')' : '') })), h('span', { class: 'chip ok' }, h('i'), 'Execution ', h('b', { text: 'NOT EXECUTED' }))),
    h('p', { text: 'This report summarizes static observations only. It is not a malware verdict and contains no runtime execution results.' }),
    h('div', { class: 'rep-summary' }, h('div', { class: 'rep-tier' }, tierLadder(r.assessment, true)), h('div', {}, h('b', { text: 'Indicator concern: ' + r.assessment.label + ' (rule-based triage, not a verdict)' }), h('p', { class: 'muted', text: r.indicators.length + ' static indicator(s) · entropy ' + r.entropy.overall.toFixed(3) + ' bits/byte · ' + r.strings.total.toLocaleString() + (r.strings.total === 1 ? ' string' : ' strings') }))),
    [['SHA-256', r.hashes.sha256], ['SHA-1', r.hashes.sha1], ['SHA-512', r.hashes.sha512]].map(([n, v]) => h('div', { class: 'rep-sha' }, h('label', { text: n }), h('code', { text: v || 'Unavailable in this browser context' }), v ? copyBtn('COPY', () => v, n + ' copied.') : null)),
    h('div', { class: 'rep-grid' }, [['File size', E.fmtSize(r.size)], ['Extension', r.file.ext ? '.' + r.file.ext : 'none'], ['Format', r.format], ['Declared MIME', r.file.mime], ['Entropy', r.entropy.overall.toFixed(3) + ' bits/byte'], ['Execution status', 'NOT EXECUTED']].map(([k, v]) => h('div', { class: 'report-table' }, h('span', { text: k }), h('b', { text: v })))),
    h('h4', { text: 'Detected indicators' }), sorted.length ? sorted.map(i => h('div', { class: 'rep-ind' }, h('span', { class: 'sev ' + i.severity, text: i.severity }), h('div', {}, h('b', { text: i.title }), h('small', { text: i.evidence })))) : h('p', { class: 'muted', text: 'No listed static indicator matched. This does not establish that the file is safe.' }),
    notable.length ? [h('h4', { text: 'Notable strings' }), notable.map(([k, v]) => h('div', { class: 'rep-ind' }, h('span', { class: 'sev info', text: 'text' }), h('div', {}, h('b', { text: k }), h('small', { text: v }))))] : null,
    h('h4', { text: 'Inferred behavior hypotheses' }), r.behavior.length ? r.behavior.map(b => h('div', { class: 'rep-ind' }, h('span', { class: 'sev info', text: b.confidence }), h('div', {}, h('b', { text: b.category }), h('small', { text: b.inference + ' (inferred from: ' + b.basisTitles.join('; ') + '. Not observed.)' })))) : h('p', { class: 'muted', text: 'No static clue mapped to a behavior hypothesis.' }),
    state.notes[r.id] ? [h('h4', { text: 'Analyst notes' }), h('p', { class: 'notes-view', text: state.notes[r.id] })] : null,
    (r.assessment.uncertainty.length ? [h('h4', { text: 'Reasons for uncertainty' }), h('ul', { class: 'plain' }, r.assessment.uncertainty.map(x => h('li', { text: x })))] : null), h('div', { class: 'limits' }, h('b', { text: 'Limitations' }), h('ul', { class: 'plain' }, r.assessment.limitations.map(x => h('li', { text: x })))));
  curBox.append(side, h('div', { class: 'rep-main' }, exportBar(r), doc));
}
function removeCase(id) { SOURCES.delete(id); state.cases = state.cases.filter(c => c.id !== id); if (state.current === id) state.current = state.cases.length ? state.cases[state.cases.length - 1].id : null; renderAll(); toast('Report removed from this session.', 'info'); }

/* ---------- Case files (IndexedDB, local only) ---------- */
const errMsg = e => (e && e.message) || 'Something went wrong with local storage.';
function formField(label, el) { return h('div', { class: 'form-field' }, h('label', { text: label, for: el.id }), el); }
async function saveToCase() {
  const r = cur(); if (!r || !store) return; let cases; try { cases = await store.list(); } catch (e) { toast(errMsg(e), 'error'); return; }
  const mode = h('select', { id: 'sv-case' }, h('option', { value: '__new', text: 'Create a new case…' }), cases.map(c => h('option', { value: c.id, text: c.name + ' (' + c.refId + ')' }))), name = h('input', { id: 'sv-name', type: 'text', maxlength: '120', placeholder: 'e.g. Invoice phishing wave' }), ref = h('input', { id: 'sv-ref', type: 'text', maxlength: '60', placeholder: 'Optional; generated if left empty' });
  const notes = h('textarea', { id: 'sv-notes', rows: '3', maxlength: '5000', text: state.notes[r.id] || '' }), incl = h('input', { id: 'sv-text', type: 'checkbox' });
  const fresh = h('div', { class: 'form-grid' }, formField('Case name', name), formField('Reference ID', ref)); mode.addEventListener('change', () => { fresh.hidden = mode.value !== '__new'; });
  if (cases.length) mode.value = state.caseView.id && cases.some(c => c.id === state.caseView.id) ? state.caseView.id : cases[0].id; fresh.hidden = mode.value !== '__new';
  const body = h('div', { class: 'save-form' }, h('p', { class: 'muted', text: 'Saves the findings for "' + r.file.name + '" in this browser. The specimen itself (its bytes) is never saved.' }), formField('Case', mode), fresh, formField('Analyst notes for this examination', notes),
    h('label', { class: 'check' }, incl, ' Also save specimen-derived text (URLs, IP addresses, string snippets around matches, PE section names)'), h('small', { class: 'muted', text: 'Off by default so specimen content is not left on disk. Offsets, counts, hashes and indicator titles are always saved.' }));
  await modal('Save examination to a case', body, [{ label: 'Cancel', value: false }, { label: 'Save', value: true, primary: true, validate: async () => {
    try {
      if (mode.value === '__new' && !name.value.trim()) { toast('Enter a case name.', 'warn'); name.focus(); return false; }
      const c = mode.value === '__new' ? await store.create({ name: name.value, refId: ref.value }) : await store.get(mode.value); if (!c) { toast('That case no longer exists.', 'error'); return false; }
      state.notes[r.id] = notes.value; state.caseOf[r.id] = { name: c.name, refId: c.refId };
      await store.addExamination(c.id, F.toFindings(r, { includeText: incl.checked, analystNotes: notes.value, caseInfo: state.caseOf[r.id] }));
      toast('Saved to case "' + c.name + '"' + (incl.checked ? '.' : ' without specimen text.'), 'ok'); state.repTab = 'cases'; state.caseView = { id: c.id, examId: null }; return true;
    } catch (e) { toast(errMsg(e), 'error'); return false; }
  } }]);
  renderReports();
}
async function newCase() {
  const name = h('input', { id: 'nc-name', type: 'text', maxlength: '120' }), ref = h('input', { id: 'nc-ref', type: 'text', maxlength: '60', placeholder: 'Optional; generated if left empty' }), notes = h('textarea', { id: 'nc-notes', rows: '3', maxlength: '5000' });
  await modal('New case', h('div', { class: 'save-form' }, formField('Case name', name), formField('Reference ID', ref), formField('Case notes', notes)), [{ label: 'Cancel', value: false }, { label: 'Create case', value: true, primary: true, validate: async () => {
    try { if (!name.value.trim()) { toast('Enter a case name.', 'warn'); name.focus(); return false; } const c = await store.create({ name: name.value, refId: ref.value, notes: notes.value }); state.caseView = { id: c.id, examId: null }; toast('Case created.', 'ok'); return true; } catch (e) { toast(errMsg(e), 'error'); return false; }
  } }]);
  renderCases();
}
let casesToken = 0;
async function renderCases() {
  const box = $('cases-content'), token = ++casesToken; clear(box);
  if (!store) { box.append(h('div', { class: 'empty-panel' }, h('div', { class: 'empty-symbol', text: '▤' }), h('h3', { text: 'Case files are unavailable' }), h('p', { text: storeError || 'This browser cannot store cases locally.' }))); return; }
  let cases; try { cases = await store.list(); } catch (e) { if (token === casesToken) box.append(h('div', { class: 'empty-panel' }, h('h3', { text: 'Case files could not be opened' }), h('p', { text: errMsg(e) }))); return; }
  if (token !== casesToken || state.repTab !== 'cases') return;
  const sel = cases.find(c => c.id === state.caseView.id) || null; if (!sel) state.caseView = { id: null, examId: null };
  const side = h('aside', { class: 'archive', id: 'case-list' }, h('div', { class: 'panel-title', text: 'CASE FILES' }, h('span', { text: cases.length + ' SAVED' })),
    cases.length ? cases.map(c => h('div', { class: 'arch-item' + (sel && c.id === sel.id ? ' on' : '') }, h('button', { class: 'arch-open', onclick: () => { state.caseView = { id: c.id, examId: null }; renderCases(); } }, h('b', { text: c.name }), h('small', { text: c.refId + ' · ' + c.examinationCount + ' examination' + (c.examinationCount === 1 ? '' : 's') }), h('small', { text: 'Updated ' + fmtTime(c.updatedAt) })))) : h('p', { class: 'muted', text: 'No cases yet. Create one, or analyze a specimen and choose SAVE TO CASE.' }),
    h('button', { class: 'action primary', id: 'new-case', text: '+ NEW CASE', onclick: newCase }),
    cases.length ? h('button', { class: 'action danger', text: 'DELETE ALL LOCAL DATA', onclick: async () => { if (await confirmBox('Delete all saved case data?', 'Every case and every saved examination in this browser (' + cases.length + ' case' + (cases.length === 1 ? '' : 's') + ') will be permanently deleted. Exports you already downloaded are not affected.', 'Delete everything')) { try { await store.clearAll(); state.caseView = { id: null, examId: null }; toast('All saved case data deleted.', 'info'); renderCases(); } catch (e) { toast(errMsg(e), 'error'); } } } }) : null);
  let main;
  try { main = sel ? await caseDetail(sel) : h('div', { class: 'panel' }, h('div', { class: 'panel-title', text: 'CASE FILES' }), h('p', { text: 'Case files group your examinations, notes and activity history. They are stored only in this browser (IndexedDB) and are never sent anywhere.' }), h('ul', { class: 'plain' }, h('li', { text: 'Only findings are saved: hashes, metadata, indicators, assessments and your notes.' }), h('li', { text: 'Specimen bytes are never saved. Specimen-derived text (URLs, snippets) is saved only if you opt in.' }), h('li', { text: 'Clearing site data in your browser also deletes case files. Export a case if you need a durable copy.' }))); } catch (e) { main = h('div', { class: 'panel' }, h('p', { text: errMsg(e) })); }
  if (token !== casesToken || state.repTab !== 'cases') return; box.append(h('div', { class: 'report-layout' }, side, h('div', { class: 'rep-main' }, main)));
}
async function caseDetail(c) {
  const exams = await store.listExaminations(c.id), name = h('input', { id: 'cd-name', type: 'text', maxlength: '120', value: c.name }), ref = h('input', { id: 'cd-ref', type: 'text', maxlength: '60', value: c.refId }), notes = h('textarea', { id: 'cd-notes', rows: '3', maxlength: '5000', text: c.notes });
  const exportCase = async kind => { try { const full = await store.listExaminations(c.id), cc = await store.get(c.id); await store.logActivity(c.id, 'export', 'Case exported as ' + kind.toUpperCase() + '.'); if (kind === 'json') download('cyberlab-case-' + safeName(cc.refId) + '.json', new Blob([JSON.stringify({ schema: 'cyberlab-forensics/case', schemaVersion: 1, exportedAt: new Date().toISOString(), case: { name: cc.name, refId: cc.refId, notes: cc.notes, createdAt: new Date(cc.createdAt).toISOString(), updatedAt: new Date(cc.updatedAt).toISOString(), activity: cc.activity.map(a => ({ at: new Date(a.ts).toISOString(), type: a.type, text: a.text })) }, examinations: full.map(e => Object.assign({ savedAt: new Date(e.savedAt).toISOString() }, { findings: e.findings })) }, null, 2) + '\n'], { type: 'application/json' })); else download('cyberlab-case-' + safeName(cc.refId) + '.csv', new Blob([F.caseCSV(cc, full)], { type: 'text/csv;charset=utf-8' })); toast('Case exported to your device.', 'ok'); renderCases(); } catch (e) { toast(errMsg(e), 'error'); } };
  const head = h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'CASE DETAILS', h('span', { text: 'CREATED ' + fmtTime(c.createdAt).toUpperCase() })),
    h('div', { class: 'form-grid' }, formField('Case name', name), formField('Reference ID', ref)), formField('Case notes', notes),
    h('div', { class: 'btn-row wrap' }, h('button', { class: 'action primary', id: 'save-details', text: 'SAVE CHANGES', onclick: async () => { try { await store.update(c.id, { name: name.value, refId: ref.value, notes: notes.value }); toast('Case updated.', 'ok'); renderCases(); } catch (e) { toast(errMsg(e), 'error'); } } }), h('button', { class: 'action', text: 'EXPORT CASE JSON ↓', onclick: () => exportCase('json') }), h('button', { class: 'action', text: 'EXPORT CASE CSV ↓', onclick: () => exportCase('csv') }),
      h('button', { class: 'action danger', id: 'delete-case', text: 'DELETE CASE', onclick: async () => { if (await confirmBox('Delete this case?', 'Delete "' + c.name + '" and its ' + exams.length + ' saved examination' + (exams.length === 1 ? '' : 's') + ' from this browser? This cannot be undone.', 'Delete case')) { try { const out = await store.remove(c.id); state.caseView = { id: null, examId: null }; toast('Case deleted with ' + out.deletedExaminations + ' examination(s).', 'info'); renderCases(); } catch (e) { toast(errMsg(e), 'error'); } } } })));
  const list = h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'SAVED EXAMINATIONS', h('span', { text: exams.length + ' RECORD(S)' })),
    exams.length ? exams.map(e => { const f = e.findings; return h('div', { class: 'exam-row' + (state.caseView.examId === e.id ? ' on' : '') }, h('div', {}, h('b', { text: f.specimen.name }), h('small', { text: f.specimen.hashes.sha256.slice(0, 16) + '… · ' + E.fmtSize(f.specimen.size) + ' · saved ' + fmtTime(e.savedAt) }), h('small', { text: 'Specimen text ' + (f.includesSpecimenText ? 'included' : 'omitted') })), h('span', { class: 'badge lvl-' + f.assessment.tier, text: f.assessment.label }),
      h('button', { class: 'action', text: state.caseView.examId === e.id ? 'CLOSE' : 'OPEN', onclick: () => { state.caseView.examId = state.caseView.examId === e.id ? null : e.id; renderCases(); } }),
      h('button', { class: 'arch-del', 'aria-label': 'Delete saved examination of ' + f.specimen.name, text: '✕', onclick: async () => { if (await confirmBox('Delete this examination?', 'Delete the saved examination of "' + f.specimen.name + '" from this case? This cannot be undone.', 'Delete')) { try { await store.removeExamination(e.id); if (state.caseView.examId === e.id) state.caseView.examId = null; toast('Examination deleted.', 'info'); renderCases(); } catch (x) { toast(errMsg(x), 'error'); } } } })); }) : h('p', { class: 'muted', text: 'No specimens saved to this case yet. Analyze a file, open its report, and choose SAVE TO CASE.' }));
  const open = exams.find(e => e.id === state.caseView.examId), view = open ? savedExamView(open, c) : null;
  const act = h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, 'ACTIVITY HISTORY', h('span', { text: c.activity.length + ' EVENT(S)' })), h('ol', { class: 'activity' }, [...c.activity].reverse().map(a => h('li', {}, h('time', { text: fmtTime(a.ts) }), h('span', { class: 'act-type', text: a.type.replace(/-/g, ' ') }), h('span', { text: a.text })))));
  return h('div', {}, head, list, view, act);
}
function savedExamView(e, c) {
  const f = e.findings, a = f.assessment, base = 'cyberlab-' + safeName(f.examination.id) + '-saved', notes = h('textarea', { id: 'se-notes', rows: '4', maxlength: '5000', text: f.analystNotes || '' }), ttl = id => (f.indicators.find(i => i.id === id) || { title: id }).title, sevO = { high: 0, medium: 1, low: 2 };
  return h('div', { class: 'panel saved-view', id: 'saved-view' }, h('div', { class: 'panel-title' }, 'SAVED EXAMINATION', h('span', { text: f.examination.id })),
    h('h3', { text: f.specimen.name }), h('div', { class: 'priv-tags' }, h('span', { class: 'tag ok', text: 'Specimen bytes: never saved' }), h('span', { class: 'tag ' + (f.includesSpecimenText ? 'warn' : 'ok'), text: 'Specimen text: ' + (f.includesSpecimenText ? 'included' : 'omitted') }), h('span', { class: 'tag ok', text: 'Static analysis · not executed' })),
    h('div', { class: 'rep-summary' }, h('div', { class: 'rep-tier' }, tierLadder(a, true)), h('div', {}, h('b', { text: 'Indicator concern: ' + a.label + ' (rule-based triage, not a verdict)' }), h('p', { class: 'muted', text: a.summary }))),
    h('div', { class: 'kv-grid' }, kvRow('Format', f.specimen.format + ' (' + f.specimen.formatConfidence + ')'), kvRow('Extension check', f.specimen.extensionCheck.detail), kvRow('File size', E.fmtSize(f.specimen.size)), kvRow('Analyzed', fmtTime(f.examination.analyzedAt)), kvRow('Saved', fmtTime(e.savedAt)), kvRow('Assessment rules', f.tool.rulesVersion)),
    [['SHA-256', f.specimen.hashes.sha256], ['SHA-1', f.specimen.hashes.sha1], ['SHA-512', f.specimen.hashes.sha512]].map(([n, v]) => h('div', { class: 'rep-sha' }, h('label', { text: n }), h('code', { text: v || 'Unavailable in the browser that created this record' }), v ? copyBtn('COPY', () => v, n + ' copied.') : null)),
    h('h4', { text: 'How the assessment was determined' }), h('ol', { class: 'trace' }, a.reasoning.map(x => h('li', { text: x }))),
    a.combinations.length ? [h('h4', { text: 'Corroborating combinations' }), a.combinations.map(cb => h('div', { class: 'combo ' + cb.strength }, h('div', { class: 'combo-head' }, h('b', { text: cb.title }), h('span', { class: 'str ' + (cb.strength === 'strong' ? 'strong' : 'moderate'), text: cb.strength })), h('p', { class: 'muted', text: cb.why }), cb.parts.map(pt => h('small', { class: 'muted', text: pt.name + ': ' + pt.indicatorIds.map(ttl).join('; ') }))))] : null,
    h('h4', { text: 'Indicators (' + f.indicators.length + ')' }), f.indicators.length ? [...f.indicators].sort((x, y) => sevO[x.severity] - sevO[y.severity]).map(i => h('details', { class: 'ind-card ' + i.severity }, h('summary', {}, h('span', { class: 'sev ' + i.severity, text: i.severity }), h('b', { text: i.title }), h('em', { text: i.category }), h('span', { class: 'str ' + i.strength, text: i.strength + ' signal' })),
      h('div', { class: 'ind-body' }, h('p', {}, h('strong', { text: 'Evidence: ' }), i.evidence), h('p', {}, h('strong', { text: 'Why it may matter: ' }), i.why), i.occurrences.length ? h('div', { class: 'occ' }, h('strong', { text: 'Recorded locations:' }), i.occurrences.map(o => h('div', { class: 'occ-row saved' }, h('code', { class: 'occ-off', text: '0x' + o.offset.toString(16).toUpperCase().padStart(6, '0') + (o.encoding === 'utf16' ? ' · UTF-16' : '') }), h('code', { class: 'occ-ctx', text: o.context === undefined ? '(specimen text not saved)' : o.context })))) : null))) : h('p', { class: 'muted', text: 'No indicators were recorded.' }),
    h('h4', { text: 'Behavior hypotheses (inferred, not observed)' }), f.behaviorHypotheses.length ? f.behaviorHypotheses.map(b => h('div', { class: 'rep-ind' }, h('span', { class: 'sev info', text: b.confidence }), h('div', {}, h('b', { text: b.category }), h('small', { text: b.inference + ' Rule: ' + b.confidenceRule + ' Based on: ' + b.supportingIndicatorIds.map(ttl).join('; ') + '.' })))) : h('p', { class: 'muted', text: 'None.' }),
    a.uncertainty.length ? [h('h4', { text: 'Reasons for uncertainty' }), h('ul', { class: 'plain' }, a.uncertainty.map(x => h('li', { text: x })))] : null,
    h('h4', { text: 'Analyst notes' }), notes, h('div', { class: 'btn-row' }, h('button', { class: 'action primary', id: 'save-notes', text: 'SAVE NOTES', onclick: async () => { try { await store.updateExaminationNotes(e.id, notes.value); toast('Notes saved.', 'ok'); renderCases(); } catch (x) { toast(errMsg(x), 'error'); } } })),
    h('h4', { text: 'Export this saved examination' }), exportControls(() => { const g = JSON.parse(JSON.stringify(f)); g.analystNotes = notes.value; return g; }, base),
    h('small', { class: 'muted', text: 'The hex viewer and string explorer need the original file, which is never saved. Re-analyze the file to use them.' }));
}

/* ---------- Effects (FX), hero scene and pointer tilt. Everything honours reduced motion and the FX toggle. ---------- */
function setFx(on) {
  FX.on = !!on; document.documentElement.dataset.fx = FX.on ? 'on' : 'off'; const b = $('fx-btn');
  if (b) { b.setAttribute('aria-pressed', FX.on ? 'true' : 'false'); b.textContent = FX.on ? '◈ FX ON' : '◇ FX OFF'; }
  if (hero) hero.setAnimated(FX.on); if (byteMap) byteMap.setAnimated(FX.on); syncAutoBtn(); if (!FX.on) document.querySelectorAll('.tilting').forEach(resetTilt);
}
function initHero() { const c = $('hero-3d'); if (!c || !V) return; try { hero = new V.HeroScene(c, { animated: FX.on }); } catch (e) { hero = null; } }
function resetTilt(el) { el.classList.remove('tilting'); ['--rx', '--ry'].forEach(k => el.style.removeProperty(k)); }
function initTilt() {
  const SEL = '.stat,.data-card,.aside-card,.current-card,.combo,.exam-row,.report-card'; let el = null, raf = 0, ev = null;
  document.addEventListener('pointermove', e => {
    if (noFx() || e.pointerType !== 'mouse') return; const t = e.target.closest ? e.target.closest(SEL) : null;
    if (t !== el) { if (el) resetTilt(el); el = t; } if (!t) return; ev = e;
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (!el) return; const r = el.getBoundingClientRect(), px = (ev.clientX - r.left) / Math.max(1, r.width), py = (ev.clientY - r.top) / Math.max(1, r.height); el.style.setProperty('--ry', ((px - 0.5) * 6).toFixed(2) + 'deg'); el.style.setProperty('--rx', ((0.5 - py) * 6).toFixed(2) + 'deg'); el.classList.add('tilting'); });
  }, { passive: true });
  document.addEventListener('pointerout', e => { if (el && !el.contains(e.relatedTarget)) { resetTilt(el); el = null; } }, { passive: true });
}

/* ---------- 3D byte map tab: every run of three bytes is a point in a 256^3 cube ---------- */
const MAP_BUDGET = V.LIMITS.budgetBytes, MAP_CHUNK = V.LIMITS.chunkBytes; let mapCache = null;
function syncAutoBtn() { const b = $('bm-auto'); if (!b || !byteMap) return; const on = byteMap.auto && FX.on; b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.textContent = on ? '⏸ AUTO-ROTATE' : '▶ AUTO-ROTATE'; b.disabled = !FX.on; b.title = FX.on ? '' : 'Turn FX on to enable auto-rotation'; }
function syncLegend() { const l = $('bm-legend'); if (!l) return; const pos = state.map.mode === 'position'; l.dataset.mode = state.map.mode; l.children[0].textContent = pos ? 'start of file' : 'seen once'; l.children[2].textContent = pos ? 'end of file' : 'repeated often'; }
function showPick(i) {
  const box = $('bm-inspector'); if (!box) return; clear(box);
  if (i < 0 || !mapCache) { box.append(h('span', { class: 'muted', text: 'Nothing selected. Click a point in the map, or choose a triple from the list below.' })); return; }
  const t = V.describeTriple(mapCache.pts, i);
  box.append(h('div', { class: 'bm-sel' }, h('b', { text: 'Selected triple' }), h('code', { text: t.hex }), h('code', { class: 'asc', text: t.ascii, 'aria-label': 'as text: ' + t.ascii }), h('span', { text: 'seen ' + t.count.toLocaleString() + '× in the sampled bytes' }), h('span', { text: 'first seen in the sample at offset ' + hex(t.offset) })),
    h('div', { class: 'btn-row' }, h('button', { class: 'action', id: 'bm-tohex', text: 'VIEW IN HEX', onclick: () => openHex(t.offset, 3) }), copyBtn('COPY BYTES', () => t.hex, 'Bytes copied.')));
}
function renderHot(pts) {
  const box = $('bm-hot'); if (!box) return; clear(box); const top = V.topTriples(pts, 10);
  if (!top.length) return;
  if (top[0].count < 5) { box.append(h('p', { class: 'muted', text: 'No byte triple repeats often in the sampled bytes (the most repeated appears only ' + top[0].count + ' times), which is typical of compressed, encrypted or random data.' })); return; }
  box.append(h('h4', { class: 'bm-h', text: 'Most repeated byte triples' }), h('div', { class: 'table-wrap' }, h('table', { class: 'bm-table' }, h('caption', { class: 'sr-only', text: 'The ten most repeated byte triples in the sampled bytes' }),
    h('thead', {}, h('tr', {}, ['#', 'Bytes', 'Text', 'Seen in sample', 'First seen at offset', ''].map(c => h('th', { scope: 'col', text: c })))),
    h('tbody', {}, top.map((t, n) => h('tr', {}, h('td', { text: String(n + 1) }), h('td', {}, h('code', { text: t.hex })), h('td', {}, h('code', { text: t.ascii })), h('td', { text: t.count.toLocaleString() + '×' }), h('td', {}, h('code', { text: hex(t.offset) })),
      h('td', { class: 'acts' }, h('button', { class: 'action sm', text: 'SHOW', 'aria-label': 'Show ' + t.hex + ' in the map', onclick: () => { if (byteMap) byteMap.select(t.index); showPick(t.index); } }), h('button', { class: 'action sm', text: 'HEX', 'aria-label': 'View ' + t.hex + ' in the hex viewer', onclick: () => openHex(t.offset, 3) }))))))));
}
function mapTab(r) {
  state.map = state.mapFor === r.id ? state.map : Object.assign({}, MAP_DEFAULTS); state.mapFor = r.id;
  const canvas = h('canvas', { id: 'bm-canvas', class: 'bm-canvas', tabindex: '0', role: 'img', 'aria-label': '3D byte map of the specimen. Drag to rotate. Arrow keys rotate, plus and minus zoom, space toggles auto-rotation, zero resets the view.' });
  const mode = h('select', { id: 'bm-mode', 'aria-label': 'Colour the points by', onchange: e => { state.map.mode = e.target.value; if (byteMap) byteMap.setMode(e.target.value); syncLegend(); } }, h('option', { value: 'position', text: 'Colour: position in file' }), h('option', { value: 'density', text: 'Colour: how often repeated' })); mode.value = state.map.mode;
  const act = (id, text, fn, label) => h('button', { id, class: 'action', text, 'aria-label': label || text, onclick: fn });
  return h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, '3D BYTE MAP', h('span', { text: 'DRAG TO ORBIT · SCROLL OR +/- TO ZOOM WHILE FOCUSED' })),
    h('div', { class: 'str-tools bm-tools' }, mode, act('bm-auto', '⏸ AUTO-ROTATE', () => { if (byteMap) { byteMap.setAuto(!byteMap.auto); syncAutoBtn(); } }, 'Toggle auto-rotation'), act('bm-zout', '−', () => byteMap && byteMap.zoomBy(1 / 1.2), 'Zoom out'), act('bm-zin', '+', () => byteMap && byteMap.zoomBy(1.2), 'Zoom in'), act('bm-reset', '↺ RESET', () => byteMap && byteMap.reset(), 'Reset the view'),
      act('bm-png', 'SAVE PNG ↓', () => { if (byteMap && byteMap.pts) byteMap.toBlob(b => { download('cyberlab-bytemap-' + safeName(r.caseId) + '.png', b); toast('Image saved to your device.', 'ok'); }); }, 'Save the view as an image')),
    h('div', { class: 'bm-stage' }, canvas, h('div', { id: 'bm-loading', class: 'bm-loading', role: 'status', text: 'Sampling bytes…' })),
    h('div', { id: 'bm-legend', class: 'bm-legend', 'data-mode': state.map.mode }, h('span'), h('i'), h('span')),
    h('p', { id: 'bm-summary', class: 'bm-summary', role: 'status', text: '' }),
    h('div', { id: 'bm-inspector', class: 'bm-inspector', role: 'status', 'aria-live': 'polite' }), h('div', { id: 'bm-hot', class: 'bm-hot' }),
    h('details', { class: 'rules' }, h('summary', { text: 'How to read this map' }), h('ul', { class: 'plain' },
      h('li', {}, h('b', { text: 'What a point is: ' }), 'three consecutive bytes (n, n+1, n+2) placed at that position inside a 256 × 256 × 256 cube. Repeated triples brighten a point.'),
      h('li', {}, h('b', { text: 'Readable text ' }), 'stays in a small, tight region, because most bytes are printable characters.'),
      h('li', {}, h('b', { text: 'Compressed or encrypted data ' }), 'fills the cube evenly, like a cloud.'),
      h('li', {}, h('b', { text: 'Code and structured data ' }), 'form bands, planes and streaks (for example runs of zero bytes show up along the cube edges).'),
      h('li', {}, h('b', { text: 'Inspect it: ' }), 'click any point to see which three bytes it is, how often it repeats in the sampled bytes and where it was first seen, then jump to those bytes in the hex viewer. (Large files are sampled, so an earlier occurrence may exist that the sample skipped.) The list below the map offers the same for the most repeated triples.'),
      h('li', {}, h('b', { text: 'A hint, not a verdict. ' }), 'The shape suggests what kind of data a region holds. It cannot show that a file is malicious or safe.'))),
    h('small', { class: 'muted', text: 'Built locally from sampled bytes of your original file. Nothing is uploaded.' }));
}
async function refreshMap() {
  const r = cur(), canvas = $('bm-canvas'); if (!r || !canvas || !V) return;
  if (byteMap && byteMap.c !== canvas) { byteMap.destroy(); byteMap = null; }
  if (!byteMap) byteMap = new V.ByteMap(canvas, Object.assign({}, state.map, { animated: FX.on, onChange: s => Object.assign(state.map, s), onPick: showPick }));
  byteMap.resize(); syncAutoBtn(); syncLegend();
  if (mapCache && mapCache.id === r.id) { applyMap(mapCache); return; }
  $('bm-loading').hidden = false; $('bm-loading').textContent = 'Sampling bytes…';
  try {
    const ranges = V.sampleRanges(r.size, MAP_BUDGET, MAP_CHUNK), segs = []; for (const g of ranges) segs.push({ bytes: await readRange(r, g.start, g.len), offset: g.start }); if (cur() !== r) return;
    const pts = V.trigramPoints(segs, { size: r.size, sampled: r.size > MAP_BUDGET }); mapCache = { id: r.id, pts, cov: V.coverage(pts) }; applyMap(mapCache);
  } catch (e) { const l = $('bm-loading'); if (l) { l.hidden = false; l.textContent = e.message || 'The bytes could not be read.'; } }
}
function applyMap(m) {
  const canvas = $('bm-canvas'); if (!byteMap || !canvas) return; $('bm-loading').hidden = true; byteMap.setPoints(m.pts); const p = m.pts, c = m.cov;
  $('bm-summary').textContent = 'Showing ' + p.n.toLocaleString() + ' distinct byte triples from ' + p.visited.toLocaleString() + ' sampled' + (p.sampled ? ' (evenly spaced sections of this large file)' : '') + '. Coverage of the coarse 16 × 16 × 16 grid: ' + (c.fraction * 100).toFixed(1) + '% (random data of this size would cover about ' + (c.expected * 100).toFixed(1) + '%). ' + V.VERDICT_TEXT[c.verdict] + (p.dropped ? ' Rare triples beyond the display limit are left out.' : '');
  showPick(-1); renderHot(p);
  canvas.setAttribute('aria-label', '3D byte map of the specimen showing ' + p.n.toLocaleString() + ' byte triples. ' + V.VERDICT_TEXT[c.verdict] + ' Drag to rotate; arrow keys rotate; plus and minus zoom; space toggles auto-rotation; zero resets.');
}

function renderAll() { if (hero) hero.setMood(cur() ? cur().assessment.tier : 'idle'); for (const k of [...SOURCES.keys()]) if (!state.cases.some(c => c.id === k)) SOURCES.delete(k); renderStats(); renderCurrentCard(); renderSpecimen(); renderBehavior(); renderReports(); }
initHero(); initTilt(); if ($('fx-btn')) $('fx-btn').addEventListener('click', () => setFx(!FX.on)); setFx(FX.on);
buildStats(); renderAll(); setArm('analyze');
if (ORDER.includes(location.hash.slice(1))) go(location.hash.slice(1), { silent: true, force: true });
})();
