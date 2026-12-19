'use strict';
// v2.8.13: the memory manager draws its long lists only when their tab is opened, and a list
// that was never opened is saved unchanged. Icons in the manager point at one shared drawing.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const h = load({ chat: makeChat(40) });
const T = h.get('({ getMemory, managerHtml, collectManager, iconsToRefs, icon, LAZY_LISTS })');
const m = T.getMemory(true);
m.timeline.push({ id: 'n1', tier: 'episode', from: 0, to: 9, title: 'Ep', text: '첫 이야기', importance: 3, keywords: [] });
m.ledger.entries.push({ id: 'l1', cat: 'fact', key: '열쇠', value: '서랍 안', importance: 3, status: 'open' });
m.cast.push({ id: 'c1', name: 'Rin', core: '차분함', speech: '반말', quotes: [], growth: [], calls: [], aliases: [] });
m.events.push({ id: 'v1', episodeId: 'n1', from: 1, to: 1, text: '열쇠를 숨김', who: ['Rin'], importance: 2, keywords: [] });
m.archive.push({ id: 'a1', kind: 'summary', from: 0, to: 3, title: 'A', text: '옛 요약' });

// 1. Lists go into the map, and putting them back gives the same page as before.
const full = T.managerHtml(m);
const lazy = new Map();
const page = T.managerHtml(m, lazy);
assert.deepStrictEqual([...lazy.keys()].sort(), ['lm_archive', 'lm_cast', 'lm_entries', 'lm_events', 'lm_timeline'], 'five long lists wait');
assert.ok(page.length < full.length, 'the first page is smaller');
assert.ok(!page.includes('첫 이야기') && !page.includes('서랍 안'), 'list contents are not on the first page');
let rebuilt = page;
for (const [id, inner] of lazy) {
    const open = new RegExp(`(<div[^>]*id="${id}"[^>]*>)</div>`);
    assert.ok(open.test(rebuilt), `${id} placeholder is empty`);
    rebuilt = rebuilt.replace(open, (_, tag) => `${tag}${inner}</div>`);
}
// Radio groups get a running number, so two drawings differ only there.
const plain = (x) => x.replace(/lm_imp_\d+/g, 'lm_imp_N');
assert.strictEqual(plain(rebuilt), plain(full), 'filled lists are the same as drawing everything at once');
const panes = JSON.parse(JSON.stringify(T.LAZY_LISTS));
assert.deepStrictEqual(Object.values(panes).flat().sort(), [...lazy.keys()].sort(), 'every waiting list belongs to a tab');

// 2. Icons become references to one drawing, and only exact icons are swapped.
const pin = T.icon('pin');
const swapped = T.iconsToRefs(`<b>${pin}</b><svg class="lm-ic" viewBox="0 0 1 1"><path d="custom"/></svg>`);
assert.ok(swapped.includes('<use href="#lmi-pin"></use>'), 'pin icon is a reference');
assert.ok(swapped.includes('d="custom"'), 'a drawing that is not a known icon stays');
assert.ok(T.iconsToRefs(full).length < full.length, 'the page gets smaller');

// 3. Saving with unopened lists keeps them as they are.
const el = (extra = {}) => ({ value: '', checked: false, dataset: {}, classList: { contains: () => false }, ...extra });
const lazyEl = el({ dataset: { lmLazy: '1' } });
const root = {
    querySelector(sel) {
        if (['#lm_timeline', '#lm_entries', '#lm_cast'].includes(sel)) return lazyEl;
        if (/^#lm_(f_|s_)/.test(sel) || sel === 'input[name="lm_f_mode"]:checked') return el();
        return null;
    },
    querySelectorAll: () => [],
};
const out = T.collectManager(root, m);
assert.strictEqual(JSON.stringify(out.timeline), JSON.stringify(m.timeline), 'timeline kept');
assert.strictEqual(JSON.stringify(out.ledger.entries), JSON.stringify(m.ledger.entries), 'records kept');
assert.strictEqual(JSON.stringify(out.cast), JSON.stringify(m.cast), 'characters kept');
assert.strictEqual(JSON.stringify(out.events), JSON.stringify(m.events), 'events kept');
assert.strictEqual(JSON.stringify(out.archive), JSON.stringify(m.archive), 'archive kept');

// An opened (empty) list is read as it is: deleting everything still works.
lazyEl.dataset = {};
const out2 = T.collectManager(root, m);
assert.strictEqual(out2.timeline.length, 0, 'an opened list with no cards saves as empty');

console.log('v2813-manager ok');
