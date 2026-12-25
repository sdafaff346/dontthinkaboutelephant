'use strict';
// v2.8.21: the two "fix the memory" buttons sit in plain sight under the manager's title,
// not inside the 더보기 menu, and there is only one of each.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const h = load({ chat: makeChat(4) });
const T = h.get('({ getMemory, managerHtml })');
const html = T.managerHtml(T.getMemory(true));
const menus = html.match(/<details class="lm-menu[\s\S]*?<\/details>/g) || [];
assert.ok(menus.length >= 2, 'the menus are found');
for (const id of ['lm_audit', 'lm_fix_words']) {
    assert.strictEqual(html.split(`id="${id}"`).length - 1, 1, `${id} appears once`);
    assert.ok(!menus.some(m => m.includes(`id="${id}"`)), `${id} is not hidden in a menu`);
    assert.ok(html.indexOf(`id="${id}"`) < html.indexOf('role="tablist"'), `${id} is above the tabs`);
}
console.log('v2821 fix buttons ok');
