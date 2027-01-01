'use strict';
/** QA R3 red-team sequential runner. Every suite spawns its own isolated DATA_DIR server (24MB heap). */
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');

const SUITES = [
  'test_qa_r3_redteam_host.js',
  'test_qa_r3_redteam_auth.js',
  'test_qa_r3_redteam_parser.js',
  'test_qa_r3_redteam_path.js',
  'test_qa_r3_redteam_injection.js',
];
let failures = 0;
for (const s of SUITES) {
  console.log(`\n########## ${s} ##########`);
  const r = spawnSync(process.execPath, [path.join(__dirname, s)], {
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=20' },
    encoding: 'utf8', timeout: 180000, maxBuffer: 4 * 1024 * 1024,
  });
  process.stdout.write(r.stdout || '');
  process.stderr.write(r.stderr || '');
  if (r.error || r.status !== 0) {
    failures++;
    console.log(`  suite exit=${r.status ?? 'signal'} error=${r.error?.message || ''}`);
  }
}
const strays = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('huwayni-qa-r3-redteam-'));
console.log(`\nR3 RED-TEAM SUMMARY: suites failing expectation=${failures}/${SUITES.length}; leftover temp dirs=${strays.length}`);
process.exitCode = failures ? 1 : 0;
