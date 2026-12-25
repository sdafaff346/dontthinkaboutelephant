// Joins src/*.js (in file-name order) into index.js, the one file SillyTavern loads.
// Edit the files in src/, then run:  node tools/build.js
// `node tools/build.js --check` only says whether index.js is up to date.
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const dir = path.join(root, 'src');
const files = fs.readdirSync(dir).filter(f => /^\d\d-.*\.js$/.test(f)).sort();
const out = files.map(f => {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    return text.endsWith('\n') ? text : `${text}\n`;
}).join('');
const target = path.join(root, 'index.js');
if (process.argv.includes('--check')) {
    const same = fs.existsSync(target) && fs.readFileSync(target, 'utf8') === out;
    console.log(same ? 'index.js is up to date' : 'index.js is out of date: run node tools/build.js');
    process.exit(same ? 0 : 1);
}
fs.writeFileSync(target, out);
console.log(`index.js built from ${files.length} files (${out.split('\n').length - 1} lines)`);
