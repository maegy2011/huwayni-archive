/* QA runner: executes all independent client QA suites (read-only, no live mutations). */
'use strict';
const { execFileSync } = require('child_process');
const path = require('path');

const suites = [
  'test_qa_client_logic.js',
  'test_qa_client_contract.js',
  'test_qa_client_regressions.js',
  'test_qa_client_a11y.js',
  'test_qa_client_smoke.js',
];
let totalPass = 0, totalFail = 0;
for (const file of suites) {
  try {
    const out = execFileSync(process.execPath, [path.join(__dirname, file)], {
      encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=48' },
    });
    process.stdout.write(out);
    const m = /(\d+)\/(\d+) PASS, (\d+) FAIL/.exec(out);
    if (m) { totalPass += Number(m[1]); totalFail += Number(m[3]); }
  } catch (e) {
    process.stdout.write(e.stdout || '');
    process.stderr.write(e.stderr || '');
    const m = /(\d+)\/(\d+) PASS, (\d+) FAIL/.exec(String(e.stdout || ''));
    if (m) { totalPass += Number(m[1]); totalFail += Number(m[3]); }
    else totalFail++;
  }
}
console.log(`\n=== QA CLIENT TOTAL: ${totalPass}/${totalPass + totalFail} PASS, ${totalFail} FAIL ===`);
process.exitCode = totalFail ? 1 : 0;
