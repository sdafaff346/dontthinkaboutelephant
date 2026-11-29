// 1.9.95: a background compress result is put into the chat only when the chat still is what
// was summarized.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
(async () => {
    const chat = makeChat(50);
    const h = load({ chat });
    const db = new Map();
    h.sandbox.SillyTavern.libs.localforage = { getItem: async k => db.get(k) ?? null, setItem: async (k, v) => { db.set(k, structuredClone(v)); }, removeItem: async k => { db.delete(k); } };
    const T = h.get('({ getSettings, getMemory, applyBackgroundResult, memoryFingerprint, messageHashes, bgKey, bgSave, hashString, bgRunningFor })');
    Object.assign(T.getSettings(), { vectorEnabled: false });
    const m = T.getMemory(true);
    m.cursor = 9;
    m.timeline.push({ id: 'e0', tier: 'episode', from: 0, to: 9, title: 'first', text: 'First part.', importance: 3, keywords: [] });
    const make = () => {
        const data = JSON.parse(JSON.stringify(m));
        delete data.history;
        data.cursor = 29;
        data.timeline.push({ id: 'e1', tier: 'episode', from: 10, to: 29, title: 'second', text: 'Second part.', importance: 3, keywords: [] });
        data.hiddenRanges = [[10, 29]];
        return { chatId: 'c', label: 'Rin', at: Date.now(), baseLen: 50, baseCursor: 9, baseFp: T.memoryFingerprint(m), hashes: T.messageHashes(chat, 29), memory: data };
    };
    assert.strictEqual(T.bgRunningFor(), false);
    assert.strictEqual(await T.applyBackgroundResult(), false, 'nothing stored');

    // --- a message in the summarized stretch changed: not applied, and said so
    await T.bgSave(make());
    const keep = chat[15].mes;
    chat[15].mes = 'changed after the job';
    assert.strictEqual(await T.applyBackgroundResult(), false);
    assert.strictEqual(m.cursor, 9);
    assert.ok(!db.has(T.bgKey('c')), 'stale result dropped');
    assert.ok(h.toasts.some(t => t.startsWith('warn:') && t.includes('바뀌거나')), 'user told why');
    chat[15].mes = keep;

    // --- unchanged: applied, messages hidden and tagged, one undo step
    await T.bgSave(make());
    assert.strictEqual(await T.applyBackgroundResult(), true);
    const after = T.getMemory(false);
    assert.strictEqual(after.cursor, 29);
    assert.strictEqual(after.timeline.length, 2);
    assert.strictEqual(chat[20].extra.lm_owner, 'e1');
    assert.strictEqual(chat[20].is_system, true, 'summarized messages hidden');
    assert.strictEqual(chat[40].is_system, false);
    assert.ok(after.history.length >= 1 && /백그라운드/.test(after.history[after.history.length - 1].label), 'can be undone');
    assert.ok(!db.has(T.bgKey('c')));

    // --- a result that is not ahead of the memory is ignored
    const old = make();
    old.memory.cursor = 20;
    await T.bgSave(old);
    assert.strictEqual(await T.applyBackgroundResult(), false);
    assert.strictEqual(T.getMemory(false).cursor, 29);
    console.log('background ok');
})().catch(e => { console.error(e); process.exit(1); });
