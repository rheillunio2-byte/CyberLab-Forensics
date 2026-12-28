'use strict';
/* Runs every test file in its own process so one failure cannot hide another. Usage: node tests/run-all.js */
const { spawnSync } = require('child_process'), path = require('path');
let bad = 0;
for (const f of ['engine.test.js', 'identify.test.js', 'evidence.test.js', 'assessment.test.js', 'viewer.test.js', 'findings.test.js', 'cases.test.js', 'pdf.test.js', 'security.test.js', 'docs.test.js', 'viz3d.test.js', 'brand.test.js']) { const r = spawnSync(process.execPath, [path.join(__dirname, f)], { encoding: 'utf8' }); process.stdout.write(r.stdout); process.stderr.write(r.stderr); if (r.status !== 0) bad++; }
if (bad) { console.error('\n' + bad + ' test file(s) failed'); process.exit(1); }
console.log('\nAll test files passed');
