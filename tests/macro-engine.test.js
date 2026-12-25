// v2.7.4: with SillyTavern's experimental macro engine off, the macros must go to the old list
// (ctx.registerMacro); before, they went only to the new registry and stayed raw in the prompt.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

for (const [flag, expectNew] of [[false, false], [true, true], [undefined, true]]) {
    const h = load();
    const newReg = [], oldReg = [];
    h.context.macros = { register: (name) => newReg.push(name), category: { MISC: 'misc' } };
    h.context.registerMacro = (name) => oldReg.push(name);
    h.context.powerUserSettings = Object.assign({}, h.context.powerUserSettings, { experimental_macro_engine: flag });
    h.get('registerMacros')();
    const names = ['elephantMemory', 'elephantNow', 'elephantRecall', 'elephant'];
    assert.deepStrictEqual(expectNew ? newReg : oldReg, names, `engine=${flag}`);
    assert.deepStrictEqual(expectNew ? oldReg : newReg, [], `engine=${flag} other list empty`);
}
console.log('macro-engine ok');
