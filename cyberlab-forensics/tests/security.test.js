'use strict';
/* Source-level guards for the security claims in the README. These scan the code; the browser suites check the behavior. */
const fs = require('fs'), path = require('path'), { assert, test, done } = require('./helpers.js');
const ROOT = path.join(__dirname, '..'), REPO = path.join(ROOT, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
/* Whole-line and block comments are documentation, not code (a header comment may say "never innerHTML"). */
const code = f => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const JS = ['analysis.js', 'findings.js', 'cases.js', 'pdf-export.js', 'viz3d.js', 'app.js'], html = read('index.html');
/* A call counts only when the identifier is not part of a quoted keyword/label such as 'eval(' or 'kw-eval('. */
const call = (name, re) => new RegExp('(^|[^\\w\'"\\-.$])' + (re || name) + '\\s*\\(', 'm');
(async () => {
  for (const f of JS) {
    const src = code(f);
    await test(f + ': no eval, Function constructor or string timers', () => { assert.ok(!call('eval').test(src), 'eval'); assert.ok(!/new\s+Function\s*\(/.test(src), 'new Function'); assert.ok(!/set(Timeout|Interval)\s*\(\s*['"`]/.test(src), 'string timer'); });
    await test(f + ': no unsafe HTML insertion', () => { for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'createContextualFragment', 'srcdoc', 'DOMParser']) assert.ok(!src.includes(bad), bad); });
    await test(f + ': no network, worker or navigation APIs', () => { for (const re of [call('fetch'), /XMLHttpRequest/, /\bWebSocket\b/, /sendBeacon/, /\bEventSource\b/, /importScripts/, /serviceWorker/, call('open', 'window\\.open'), /location\s*(\.href|\.assign|\.replace)?\s*=[^=]/, /document\.cookie/, /\bnew\s+Worker\s*\(/]) assert.ok(!re.test(src), String(re)); });
    await test(f + ': no web storage (cases use IndexedDB only; nothing else is persisted)', () => { assert.ok(!/\b(localStorage|sessionStorage)\b/.test(src)); });
  }
  await test('index.html: CSP forbids network, inline code and eval', () => {
    const csp = (/Content-Security-Policy" content="([^"]+)"/.exec(html) || [])[1]; assert.ok(csp, 'CSP meta tag missing'); const d = Object.fromEntries(csp.split(';').map(x => x.trim().split(/\s+/)).filter(x => x[0]).map(x => [x[0], x.slice(1).join(' ')]));
    assert.strictEqual(d['default-src'], "'none'"); assert.strictEqual(d['script-src'], "'self'"); assert.strictEqual(d['connect-src'], "'none'"); assert.strictEqual(d['form-action'], "'none'"); assert.strictEqual(d['base-uri'], "'none'"); assert.strictEqual(d['style-src'], "'self'"); assert.ok(!/unsafe-/.test(csp), 'unsafe-* in CSP'); assert.ok(!/https?:|\*/.test(csp), 'remote host or wildcard in CSP');
  });
  await test('index.html: only local scripts that exist, no inline scripts, no inline handlers or styles, no remote resources', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]; assert.ok(scripts.length >= 5);
    for (const [, attrs, body] of scripts) { const src = /src="([^"]+)"/.exec(attrs); assert.ok(src && !body.trim(), 'inline script'); assert.ok(!/^[a-z]+:|^\/\//i.test(src[1]), 'remote script ' + src[1]); assert.ok(fs.existsSync(path.join(ROOT, src[1])), 'missing ' + src[1]); }
    assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<noscript>[\s\S]*?<\/noscript>/, '')), 'inline event handler'); assert.ok(!/(src|href|action)\s*=\s*["'](https?:)?\/\//i.test(html), 'remote resource'); assert.ok(!/<(iframe|object|embed|form)\b/i.test(html), 'embedding or form element');
  });
  await test('index.html: sends no referrer, and loads scripts in dependency order', () => {
    assert.ok(/name="referrer" content="no-referrer"/.test(html)); const order = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]), i = f => order.indexOf(f);
    assert.ok(i('analysis.js') < i('findings.js') && i('findings.js') < i('app.js') && i('cases.js') < i('app.js') && i('pdf-export.js') < i('app.js') && i('viz3d.js') > -1 && i('viz3d.js') < i('app.js'), order.join(','));
  });
  await test('styles.css makes no remote requests', () => { const css = read('styles.css'); assert.ok(!/@import|url\(\s*['"]?(https?:)?\/\//i.test(css)); });
  await test('the project has no runtime or dev dependencies and no install step', () => { const p = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')); assert.ok(!p.dependencies && !p.devDependencies); assert.ok(!fs.existsSync(path.join(REPO, 'node_modules'))); });
  await test('the repository contains no executable binaries or specimens (PE, ELF, Mach-O) outside images', () => {
    const bad = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (['.git', 'node_modules'].includes(e.name)) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (!/\.(png|jpe?g|gif|webp)$/i.test(e.name)) { const b = fs.readFileSync(p).subarray(0, 4); if ((b[0] === 0x4d && b[1] === 0x5a) || (b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) || (b[0] === 0xcf && b[1] === 0xfa) || (b[0] === 0xca && b[1] === 0xfe)) bad.push(p); } } })(REPO); assert.deepStrictEqual(bad, []);
  });
  await test('test fixtures are synthetic: tests never spawn the specimens they build', () => {
    for (const f of fs.readdirSync(path.join(ROOT, 'tests')).filter(x => x.endsWith('.js') && !['run-all.js', 'security.test.js'].includes(x))) { const src = fs.readFileSync(path.join(ROOT, 'tests', f), 'utf8'); assert.ok(!/child_process/.test(src) || f === 'pdf.test.js', f + ' uses child_process'); }
  });
  done('security.test');
})();
