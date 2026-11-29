// index.js is built from src/: the two must never drift apart, and each file has one job.
'use strict';
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
execFileSync(process.execPath, [path.join(root, 'tools', 'build.js'), '--check'], { stdio: 'pipe' });
const files = fs.readdirSync(path.join(root, 'src')).filter(f => /^\d\d-.*\.js$/.test(f));
assert.ok(files.length >= 20, 'split into parts');
for (const f of files) {
    const n = fs.readFileSync(path.join(root, 'src', f), 'utf8').split('\n').length;
    assert.ok(n < 2000, `${f} stays readable (${n} lines)`);
}
// A function name defined twice anywhere silently replaces the first one.
const all = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
const names = [...all.matchAll(/^(?:async )?function (\w+)\s*\(/gm)].map(m => m[1]);
const dup = names.filter((n, i) => names.indexOf(n) !== i);
assert.deepStrictEqual(dup, [], `defined twice: ${dup.join(', ')}`);
console.log('build ok');
