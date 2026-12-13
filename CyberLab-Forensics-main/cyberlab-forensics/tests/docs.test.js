'use strict';
/* Keeps the README honest: every number, table entry, link and file it mentions is checked against the code. */
const fs = require('fs'), path = require('path'), E = require('../analysis.js'), F = require('../findings.js'), { assert, test, done } = require('./helpers.js');
const REPO = path.join(__dirname, '..', '..'), README = fs.readFileSync(path.join(REPO, 'README.md'), 'utf8'), pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
const slug = h => h.toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s/g, '-');
(async () => {
  await test('every supported format label is listed in the README exactly as the app shows it', () => { for (const label of Object.values(E.FORMAT_LABELS)) assert.ok(README.includes(label), 'missing format: ' + label); });
  await test('every assessment combination title is documented', () => { for (const c of E.COMBOS) assert.ok(README.includes(c.title), 'missing combination: ' + c.title); });
  await test('tiers, behavior confidence levels and the rules version are documented', () => {
    for (const t of ['None', 'Low', 'Moderate', 'Elevated', 'High']) assert.ok(README.includes('| **' + t + '** |'), 'tier ' + t); for (const [k] of E.BEHAVIOR_RULES) assert.ok(README.includes('| **' + k + '** |'), 'confidence ' + k);
    for (const k of ['verified', 'signature', 'partial', 'heuristic', 'unknown']) assert.ok(README.includes('| **' + k + '** |'), 'identification level ' + k); assert.ok(README.includes(E.RULES_VERSION), 'rules version');
  });
  await test('numbers quoted in the README match the code', () => {
    const groups = new Set(E.KEYWORDS.map(k => k[2])).size;
    assert.ok(README.includes('Files up to **' + E.LIMITS.maxBytes / 1048576 + ' MB**'), 'size limit'); assert.ok(README.includes(E.LIMITS.minString + '+ characters'), 'min string'); assert.ok(README.includes('up to ' + E.LIMITS.blocks + ' blocks'), 'entropy blocks');
    assert.ok(README.includes('up to ' + E.LIMITS.maxOccurrences + ' occurrences'), 'occurrences'); assert.ok(README.includes(E.KEYWORDS.length + ' keyword terms across ' + groups + ' categories'), 'keyword count'); assert.ok(README.includes(E.KEYWORDS.length + ' terms and ' + E.COMBOS.length + ' combinations'), 'terms/combos');
    assert.ok(Object.keys(E.FORMAT_LABELS).length >= 50 && README.includes('50+ formats'), '50+ formats'); assert.ok(Object.keys(E.EXT_EXPECT).length >= 100 && README.includes('100+ extensions'), '100+ extensions');
  });
  await test('the version agrees everywhere (README badge, package.json, findings schema, app header)', () => {
    const v = pkg.version; assert.ok(README.includes('Version-' + v), 'README badge'); assert.strictEqual(F.TOOL.version, v); const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'); assert.ok(html.includes('<i>v' + v.split('.').slice(0, 2).join('.') + '</i>'), 'app header');
  });
  await test('every relative link and image in the README points at a file that exists', () => {
    const refs = [...README.matchAll(/(?:\]\(|src=")((?!https?:|#|mailto:)[^)"\s]+)/g)].map(m => m[1].split('#')[0]).filter(Boolean); assert.ok(refs.length >= 10);
    for (const r of refs) assert.ok(fs.existsSync(path.join(REPO, decodeURI(r))), 'broken reference: ' + r);
  });
  await test('every in-page anchor link resolves to a heading', () => {
    const heads = new Set([...README.matchAll(/^#{1,4} (.+)$/gm)].map(m => slug(m[1]))); for (const [, a] of README.matchAll(/\]\(#([^)]+)\)/g)) assert.ok(heads.has(a), 'dead anchor #' + a);
  });
  await test('the README documents exactly the test suites that exist', () => {
    const files = fs.readdirSync(__dirname).filter(f => /\.test\.js$|^e2e.*\.py$/.test(f)); for (const f of files) assert.ok(README.includes('`' + f + '`'), 'undocumented suite ' + f);
    for (const [, f] of README.matchAll(/`([\w.]+\.(?:test\.js|py))`/g)) assert.ok(fs.existsSync(path.join(__dirname, f)) || fs.existsSync(path.join(REPO, 'tools', f)), 'README mentions missing file ' + f);
  });
  await test('the npm commands and workflow files in the README exist', () => {
    for (const [, s] of README.matchAll(/npm (?:run )?(test(?::e2e)?)\b/g)) assert.ok(pkg.scripts[s], 'missing script ' + s); for (const w of ['pages.yml', 'ci.yml']) assert.ok(fs.existsSync(path.join(REPO, '.github', 'workflows', w)), w);
    assert.ok(pkg.engines && pkg.engines.node === '>=20' && README.includes('Node 20+'));
  });
  await test('the CSP quoted in the README matches index.html', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1]; for (const d of ["default-src 'none'", "connect-src 'none'", "script-src 'self'"]) assert.ok(csp.includes(d) && README.includes(d), d);
  });
  await test('the README states the honest limitations it must (unencrypted cases, no audit, static only)', () => { for (const s of ['unencrypted', 'formal audit', 'Static only', 'What it is not:.*antivirus', 'frame-ancestors']) assert.ok(new RegExp(s, 'i').test(README), s); });
  done('docs.test');
})();
