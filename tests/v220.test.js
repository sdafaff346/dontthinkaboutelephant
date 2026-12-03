// v2.2.0: switches toggle only on the switch, "꼭 기억할 것" helpers, background line safety.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

(async () => {
    const chat = makeChat(30);
    const h = load({ chat });
    const T = h.get('({ checkRow, addMustRemember, saveMustRemember, getMemory, bgOtherTab, bgHoldLock, bgStallMs, memoryFingerprint, buildCorpus, getSettings })');

    // --- a settings switch: the row is not a label, only the switch is
    const row = T.checkRow('autoCompress', '자동 압축', '설명 글');
    assert.ok(/^\s*<div class="lm-field lm-field-toggle">/.test(row), 'row is a div');
    assert.ok(/<label class="lm-switch"[^>]*><input type="checkbox" data-lm-setting="autoCompress"/.test(row), 'the switch is the label');
    assert.strictEqual((row.match(/<label/g) || []).length, 1, 'no other label around the text');

    // --- 꼭 기억할 것: added once, pinned, top importance
    const m = T.getMemory(true);
    const a = T.addMustRemember(m, '  레온은 고양이 알레르기가 있다 ', { key: '요약 #2~#5', at: 5 });
    assert.ok(a && !a.dup);
    assert.strictEqual(a.entry.cat, 'note');
    assert.strictEqual(a.entry.pinned, true);
    assert.strictEqual(a.entry.importance, 5);
    assert.strictEqual(a.entry.value, '레온은 고양이 알레르기가 있다');
    const b = T.addMustRemember(m, '레온은  고양이 알레르기가   있다', {});
    assert.ok(b.dup, 'same text kept once');
    assert.strictEqual(m.ledger.entries.filter(e => e.cat === 'note').length, 1);
    assert.strictEqual(T.addMustRemember(m, '   '), null, 'empty ignored');
    assert.ok(await T.saveMustRemember('린은 등대지기의 딸이다'));
    assert.strictEqual(T.getMemory(false).ledger.entries.filter(e => e.cat === 'note').length, 2);
    assert.ok(T.getMemory(false).history.some(x => /꼭 기억/.test(x.label)), 'can be undone');
    assert.strictEqual(await T.saveMustRemember('린은 등대지기의 딸이다'), false, 'duplicate not saved');

    // --- background line: another tab's fresh heartbeat blocks, a stale one does not
    const store = new Map();
    h.sandbox.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
    assert.strictEqual(T.bgOtherTab(), null);
    T.bgHoldLock(true);
    assert.strictEqual(T.bgOtherTab(), null, 'own lock is not another tab');
    store.set('lm_bg_lock', JSON.stringify({ tab: 'other', at: Date.now(), label: 'Rin' }));
    assert.strictEqual(T.bgOtherTab()?.label, 'Rin', 'fresh lock from another tab');
    store.set('lm_bg_lock', JSON.stringify({ tab: 'other', at: Date.now() - 60000 }));
    assert.strictEqual(T.bgOtherTab(), null, 'stale lock ignored');
    T.bgHoldLock(false);
    assert.ok(store.has('lm_bg_lock'), 'another tab’s lock is not removed by this tab');
    assert.ok(T.bgStallMs({ callTimeoutSec: 180, retries: 2 }) >= 10 * 60 * 1000);
    assert.ok(T.bgStallMs({ callTimeoutSec: 600, retries: 2 }) > 30 * 60 * 1000, 'slow models get more time');

    // --- an edit to events or hooks counts as a change made meanwhile
    const fp = T.memoryFingerprint(m);
    m.events.push({ id: 'x', text: 'new', importance: 3 });
    assert.notStrictEqual(T.memoryFingerprint(m), fp);

    // --- recall corpus survives hand-edited notes
    m.events.push({ id: 'bad1', text: undefined }, { id: 'bad2', text: 'ok', keywords: 'a, b', characters: 'Rin' }, null);
    m.archive.push({ id: 'ar', title: 't' });
    const corpus = T.buildCorpus(m);
    const bad2 = corpus.find(x => x.kind === 'event' && x.display === 'ok');
    assert.strictEqual(JSON.stringify(bad2.keywords), '["a","b"]');
    assert.ok(!corpus.some(x => x.display == null), 'no empty notes');
    console.log('v220 ok');
})().catch(e => { console.error(e); process.exit(1); });
