/* Dependency-free PDF writer for CyberLab forensic reports.
 * Consumes the neutral block list from CyberLabFindings.reportBlocks so PDF, TXT, JSON and CSV always agree.
 * Output: A4, standard Helvetica / Helvetica-Bold / Courier fonts (no embedding), ASCII text only.
 * Non-ASCII characters are replaced by "?" and the report says so; the JSON export keeps the original text. */
(function (root) {
'use strict';
const PAGE = { w: 595, h: 842, m: 48 }, CW = PAGE.w - PAGE.m * 2, FOOT = 40;
/* Standard Helvetica advance widths (per 1000 em) for ASCII 32..126 */
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const HELVB = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
const SEV = { high: '0.80 0.18 0.27', medium: '0.86 0.52 0.10', low: '0.15 0.60 0.50', info: '0.35 0.45 0.60' };
const TIER = { none: '0.15 0.60 0.50', low: '0.15 0.60 0.50', moderate: '0.86 0.60 0.10', elevated: '0.90 0.40 0.15', high: '0.80 0.18 0.27' };
const INK = '0.10 0.12 0.15', MUTED = '0.38 0.42 0.46', TEAL = '0.04 0.45 0.38';
const FONT = { F1: HELV, F2: HELVB };

function build(f, blocks) {
  const pages = []; let ops, y, replaced = 0;
  const ascii = s => String(s === undefined || s === null ? '' : s).replace(/[\u2014\u2013]/g, '-').replace(/\u2026/g, '...').replace(/\u00d7/g, 'x').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\t/g, ' ').replace(/[^\x20-\x7e\n]/g, () => { replaced++; return '?'; });
  const esc = s => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const tw = (s, font, size) => { if (font === 'F3') return s.length * 0.6 * size; const t = FONT[font]; let w = 0; for (let i = 0; i < s.length; i++) w += t[s.charCodeAt(i) - 32] || 556; return w * size / 1000 * 1.015; };
  function wrap(text, font, size, maxW) {
    const out = [];
    for (const para of ascii(text).split('\n')) {
      let line = '';
      for (let word of para.split(' ')) {
        while (tw(word, font, size) > maxW) { // hard-break very long tokens (hashes, URLs)
          let n = word.length; while (n > 1 && tw(word.slice(0, n), font, size) > maxW) n--;
          if (line) { out.push(line); line = ''; } out.push(word.slice(0, n)); word = word.slice(n);
        }
        const trial = line ? line + ' ' + word : word;
        if (line && tw(trial, font, size) > maxW) { out.push(line); line = word; } else line = trial;
      }
      out.push(line);
    }
    return out;
  }
  const txt = (font, size, s, x, yy, rgb) => ops.push('BT /' + font + ' ' + size + ' Tf ' + (rgb || INK) + ' rg ' + x.toFixed(2) + ' ' + yy.toFixed(2) + ' Td (' + esc(s) + ') Tj ET');
  const rect = (x, yy, w, h, rgb) => ops.push(rgb + ' rg ' + x.toFixed(2) + ' ' + yy.toFixed(2) + ' ' + w.toFixed(2) + ' ' + h.toFixed(2) + ' re f');
  const hline = (x1, x2, yy, rgb, wd) => ops.push(rgb + ' RG ' + (wd || 0.5) + ' w ' + x1.toFixed(2) + ' ' + yy.toFixed(2) + ' m ' + x2.toFixed(2) + ' ' + yy.toFixed(2) + ' l S');
  /* The CyberLab mark drawn with vector paths (mirrors assets/logo-mark.svg, viewBox 64): lens-shaped C, cube, linked triple, scan beam. */
  const mixc = (a, b, t) => a.map((v, i) => (v + (b[i] - v) * t).toFixed(3)).join(' '), MINTC = [0.44, 0.88, 0.75], BLUEC = [0.48, 0.55, 1], BG = [0.06, 0.09, 0.12];
  function circle(x, y, r, rgb) { const k = 0.5523 * r; ops.push(rgb + ' rg ' + [[x + r, y, 'm'], [x + r, y + k, x + k, y + r, x, y + r, 'c'], [x - k, y + r, x - r, y + k, x - r, y, 'c'], [x - r, y - k, x - k, y - r, x, y - r, 'c'], [x + k, y - r, x + r, y - k, x + r, y, 'c']].map(s => s.slice(0, -1).map(v => (+v).toFixed(2)).join(' ') + ' ' + s[s.length - 1]).join(' ') + ' f'); }
  function drawLogo(ox, oy, S) {
    const k = S / 64, X = x => ox + x * k, Y = y => oy + S - y * k, P = (a, r) => [32 + r * Math.cos(a * Math.PI / 180), 32 + r * Math.sin(a * Math.PI / 180)];
    ops.push('1 J 1 j ' + (4 * k).toFixed(2) + ' w'); const N = 40;
    for (let i = 0; i < N; i++) { const p = P(-38 - 284 * i / N, 27), q = P(-38 - 284 * (i + 1) / N, 27); ops.push(mixc(MINTC, BLUEC, i / (N - 1)) + ' RG ' + X(p[0]).toFixed(2) + ' ' + Y(p[1]).toFixed(2) + ' m ' + X(q[0]).toFixed(2) + ' ' + Y(q[1]).toFixed(2) + ' l S'); }
    const H = [-90, -30, 30, 90, 150, 210].map(a => P(a, 13.5)), line = pts => pts.map((p, i) => X(p[0]).toFixed(2) + ' ' + Y(p[1]).toFixed(2) + (i ? ' l' : ' m')).join(' ');
    ops.push((1.7 * k).toFixed(2) + ' w 0.62 0.91 0.83 RG ' + line(H) + ' h S ' + mixc([0.62, 0.91, 0.83], BG, 0.45) + ' RG ' + line([H[5], [32, 32], H[1]]) + ' S ' + line([[32, 32], H[3]]) + ' S');
    ops.push((1 * k).toFixed(2) + ' w ' + mixc([1, 1, 1], BG, 0.45) + ' RG ' + line([[26.2, 35], [32, 25], [38.2, 36.5]]) + ' S');
    [[26.2, 35, 2.1, MINTC], [32, 25, 2.4, [1, 1, 1]], [38.2, 36.5, 2.1, BLUEC]].forEach(d => { circle(X(d[0]), Y(d[1]), d[2] * 2.2 * k, mixc(d[3], BG, 0.84)); circle(X(d[0]), Y(d[1]), d[2] * k, d[3].join(' ')); });
    ops.push((1.6 * k).toFixed(2) + ' w ' + MINTC.join(' ') + ' RG [' + (2.2 * k).toFixed(2) + ' ' + (2.8 * k).toFixed(2) + '] 0 d ' + line([[59.5, 32], [48, 32]]) + ' S [] 0 d'); circle(X(60.6), Y(32), 1.7 * k, MINTC.join(' '));
  }
  const examId = ascii(f.examination.id), tier = f.assessment.tier;
  function newPage() {
    ops = []; pages.push(ops); y = PAGE.h - PAGE.m;
    if (pages.length === 1) {
      rect(PAGE.m - 12, PAGE.h - PAGE.m - 46, CW + 24, 64, '0.06 0.09 0.12'); rect(PAGE.m - 12, PAGE.h - PAGE.m - 46, 7, 64, TIER[tier]);
      drawLogo(PAGE.m + 4, PAGE.h - PAGE.m - 44, 46);
      txt('F2', 16, 'CYBERLAB STATIC ANALYSIS REPORT', PAGE.m + 58, PAGE.h - PAGE.m - 8, '1 1 1');
      txt('F1', 8, ascii('Examination ' + examId + '   |   NOT EXECUTED   |   indicator concern: ' + f.assessment.label + ' (rule-based triage, not a verdict)'), PAGE.m + 58, PAGE.h - PAGE.m - 24, '0.62 0.90 0.80');
      txt('F1', 8, ascii((f.case && f.case.name ? 'Case: ' + f.case.name + (f.case.refId ? ' (' + f.case.refId + ')' : '') : 'Not assigned to a case') + '   |   ' + f.examination.analyzedAt), PAGE.m + 58, PAGE.h - PAGE.m - 37, '0.62 0.70 0.75');
      y -= 66;
    } else { txt('F1', 7.5, ascii('CyberLab static analysis report - ' + examId), PAGE.m, y, MUTED); hline(PAGE.m, PAGE.w - PAGE.m, y - 5, '0.80 0.84 0.86'); y -= 22; }
  }
  const need = h => { if (y - h < PAGE.m + FOOT) newPage(); };
  const para = (text, font, size, x, w, rgb, lead) => { for (const l of wrap(text, font, size, w)) { need(lead); txt(font, size, l, x, y - size, rgb); y -= lead; } };

  newPage();
  const list = blocks.filter(b => b.t !== 'title');
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (b.t === 'h') { need(70); y -= 12; txt('F2', 10.5, ascii(b.v), PAGE.m, y - 10, TEAL); hline(PAGE.m, PAGE.w - PAGE.m, y - 15, '0.55 0.75 0.70', 0.8); y -= 24; continue; }
    if (b.t === 'kv') { // consecutive kv blocks become one table
      const rows = []; while (i < list.length && list[i].t === 'kv') rows.push(list[i++]); i--;
      const LW = 132, VW = CW - LW - 14; let shade = false;
      for (const r of rows) {
        const mono = r.mono, vl = wrap(r.v, mono ? 'F3' : 'F1', mono ? 7.6 : 8.8, VW), kl = wrap(r.k, 'F2', 8.2, LW - 8), n = Math.max(vl.length, kl.length), lead = mono ? 10 : 11.5, h = n * lead + 7;
        need(h); if (shade) rect(PAGE.m, y - h, CW, h, '0.955 0.965 0.975'); shade = !shade;
        kl.forEach((l, k) => txt('F2', 8.2, l, PAGE.m + 6, y - 11 - k * lead, '0.25 0.30 0.35')); vl.forEach((l, k) => txt(mono ? 'F3' : 'F1', mono ? 7.6 : 8.8, l, PAGE.m + LW + 6, y - 11 - k * lead, INK));
        y -= h;
      }
      hline(PAGE.m, PAGE.w - PAGE.m, y, '0.80 0.84 0.86'); y -= 6; continue;
    }
    if (b.t === 'h2') { need(40); y -= 6; txt('F2', 9.2, ascii(b.v), PAGE.m, y - 9, '0.20 0.26 0.32'); y -= 17; continue; }
    if (b.t === 'p') { para(b.v, 'F1', 9.2, PAGE.m, CW, INK, 12.8); y -= 4; continue; }
    if (b.t === 'li') { const ls = wrap(b.v, 'F1', 9, CW - 16); ls.forEach((l, k) => { need(12.5); if (!k) rect(PAGE.m + 4, y - 7.5, 2.6, 2.6, TEAL); txt('F1', 9, l, PAGE.m + 14, y - 9, INK); y -= 12.5; }); y -= 1.5; continue; }
    if (b.t === 'sub') { para(b.v, 'F1', 8.4, PAGE.m + 16, CW - 16, MUTED, 11.4); continue; }
    if (b.t === 'callout') {
      const ls = wrap(b.v, 'F1', 8.6, CW - 24); need(Math.min(ls.length * 11.6 + 16, 200)); y -= 4;
      let used = 0; while (used < ls.length) { const fit = Math.max(1, Math.min(ls.length - used, Math.floor((y - PAGE.m - FOOT - 12) / 11.6))), hh = fit * 11.6 + 12; rect(PAGE.m, y - hh, CW, hh, '0.99 0.96 0.88'); rect(PAGE.m, y - hh, 4, hh, '0.86 0.60 0.10'); ls.slice(used, used + fit).forEach((l, k) => txt('F1', 8.6, l, PAGE.m + 14, y - 14 - k * 11.6, '0.30 0.24 0.10')); y -= hh + 4; used += fit; if (used < ls.length) newPage(); }
      continue;
    }
    if (b.t === 'chart') {
      const H = 64, W = CW - 34, n = Math.max(1, b.values.length); need(H + 42); txt('F1', 8, ascii(b.title), PAGE.m, y - 8, MUTED); const base = y - 16 - H;
      rect(PAGE.m + 24, base, W, H, '0.955 0.965 0.975'); txt('F1', 6.5, '8', PAGE.m + 12, base + H - 5, MUTED); txt('F1', 6.5, '4', PAGE.m + 12, base + H / 2 - 3, MUTED); txt('F1', 6.5, '0', PAGE.m + 12, base - 2, MUTED);
      const bw = W / n; b.values.forEach((v, k) => { const hh = Math.max(0.8, Math.min(8, v) / 8 * H); rect(PAGE.m + 24 + k * bw + 0.4, base, Math.max(0.8, bw - 0.8), hh, v >= 7.2 ? SEV.high : v >= 6.2 ? SEV.medium : SEV.low); });
      hline(PAGE.m + 24, PAGE.m + 24 + W, base + H * 0.9, '0.85 0.20 0.25', 0.9);
      txt('F1', 6.5, 'start of file', PAGE.m + 24, base - 10, MUTED); txt('F1', 6.5, 'end of file', PAGE.m + 24 + W - 36, base - 10, MUTED); txt('F1', 6.5, 'red line: 7.2 bits/byte, typical of compressed or encrypted data', PAGE.m + 24 + W / 2 - 110, base - 10, MUTED);
      y = base - 20; continue;
    }
    if (b.t === 'ind') { // finding card
      const x0 = PAGE.m + 12, W = CW - 20, items = [];
      const add = (font, size, text, rgb, lead, indent) => wrap(text, font, size, W - (indent || 0)).forEach(l => items.push({ font, size, l, rgb, lead, indent: indent || 0 }));
      add('F2', 10, b.title, INK, 13); add('F1', 8.6, 'Evidence: ' + b.evidence, INK, 11.6); add('F1', 8.2, 'Why it may matter: ' + b.why, MUTED, 11); add('F1', 8.2, 'Benign explanations: ' + b.benign, MUTED, 11);
      b.occ.forEach(o => add('F3', 7.2, o.off + (o.enc === 'utf16' ? ' (UTF-16)' : '') + (o.ctx !== null ? '  ' + o.ctx : ''), '0.15 0.30 0.28', 9.6, 6));
      if (b.more) add('F1', 7.6, '... and ' + b.more + ' more location(s) are listed in the JSON export.', MUTED, 10);
      const total = items.reduce((a, it) => a + it.lead, 0) + 24; y -= 6; need(Math.min(total, 230));
      let k = 0;
      while (k < items.length) {
        const room = y - PAGE.m - FOOT; let h = 24, take = 0; while (k + take < items.length && h + items[k + take].lead <= room) { h += items[k + take].lead; take++; } if (!take) { newPage(); continue; }
        const top = y; rect(PAGE.m, top - h, CW, h, '0.975 0.98 0.985'); rect(PAGE.m, top - h, 4, h, SEV[b.sev] || SEV.info);
        if (k === 0) { const label = b.sev.toUpperCase(), lw = tw(label, 'F2', 7) + 10; rect(x0, top - 15, lw, 11, SEV[b.sev] || SEV.info); txt('F2', 7, label, x0 + 5, top - 12.5, '1 1 1'); txt('F1', 7.4, ascii(b.strength + ' signal  |  ' + b.category), x0 + lw + 8, top - 12.5, MUTED); }
        let yy = top - 28; items.slice(k, k + take).forEach(it => { txt(it.font, it.size, it.l, x0 + it.indent, yy - it.size + 2, it.rgb); yy -= it.lead; }); y = top - h - 6; k += take; if (k < items.length) newPage();
      }
      continue;
    }
  }
  if (replaced) { need(30); y -= 6; para(replaced + ' non-ASCII character(s) in specimen-derived text were replaced by "?" in this PDF. The JSON export preserves the original text.', 'F1', 7.6, PAGE.m, CW, MUTED, 10.5); }
  pages.forEach((p, i) => { ops = p; hline(PAGE.m, PAGE.w - PAGE.m, 38, '0.80 0.84 0.86'); txt('F1', 7, 'CyberLab Forensics Workbench - static analysis only - not a verdict', PAGE.m, 26, MUTED); const pn = 'Page ' + (i + 1) + ' of ' + pages.length; txt('F1', 7.5, pn, PAGE.w - PAGE.m - tw(pn, 'F1', 7.5), 26, MUTED); });
  /* Assemble: 1 catalog, 2 pages, 3-5 fonts, 6 info, then (page, content) pairs */
  const title = ascii('CyberLab static analysis report - ' + (f.specimen.name || '') + ' - ' + examId).slice(0, 200), d = new Date(f.generatedAt), p2 = n => String(n).padStart(2, '0');
  const stamp = 'D:' + d.getUTCFullYear() + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + p2(d.getUTCHours()) + p2(d.getUTCMinutes()) + p2(d.getUTCSeconds()) + 'Z';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>', '<< /Title (' + esc(title) + ') /Subject (Static analysis report; specimen not executed) /Creator (CyberLab Forensics Workbench) /Producer (CyberLab PDF writer) /CreationDate (' + stamp + ') >>'], kids = [];
  pages.forEach(p => { const content = p.join('\n'), c = objs.length + 2; kids.push((objs.length + 1) + ' 0 R'); objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE.w + ' ' + PAGE.h + '] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ' + c + ' 0 R >>'); objs.push('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream'); });
  objs[1] = '<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + pages.length + ' >>';
  let pdf = '%PDF-1.4\n'; const offs = []; objs.forEach((o, i) => { offs.push(pdf.length); pdf += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const xref = pdf.length; pdf += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R /Info 6 0 R >>\nstartxref\n' + xref + '\n%%EOF';
  return pdf; // every character is ASCII, so string length equals byte length and the xref offsets are exact
}
const api = { build, PAGE, HELV, HELVB };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CyberLabPDF = api;
})(typeof window !== 'undefined' ? window : globalThis);
