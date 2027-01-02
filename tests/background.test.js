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

// 1.9.96: a result is written straight into a chat that is not open; the line survives a reload.
(async () => {
    const files = new Map();
    const fileChat = makeChat(40);
    files.set('other', [{ chat_metadata: { integrity: 'abc' }, user_name: 'unused', character_name: 'unused' }, ...fileChat]);
    const saves = [];
    const fetchImpl = async (url, opts) => {
        const body = JSON.parse(opts.body);
        if (url === '/api/chats/get') return { ok: true, json: async () => structuredClone(files.get(body.file_name)) };
        if (url === '/api/chats/save') { saves.push(body); files.set(body.file_name, structuredClone(body.chat)); return { ok: true, json: async () => ({ ok: true }) }; }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    const h = load({ chat: makeChat(10), fetchImpl });
    const db = new Map();
    h.sandbox.SillyTavern.libs.localforage = { getItem: async k => db.get(k) ?? null, setItem: async (k, v) => { db.set(k, structuredClone(v)); }, removeItem: async k => { db.delete(k); } };
    const T = h.get('({ getSettings, writeResultToChat, memoryFingerprint, messageHashes, emptyMemory, resumeBackgroundQueue, bgKey, undoKey })');
    Object.assign(T.getSettings(), { vectorEnabled: false, maxUndo: 10 });
    const ref = { chatId: 'other', characterId: 0, avatar: 'rin.png', chName: 'Rin', label: 'Rin' };
    const mem = { ...T.emptyMemory(), cursor: 19, timeline: [{ id: 'x1', tier: 'episode', from: 0, to: 19, title: 'A', text: 'Part A.', importance: 3, keywords: [] }], hiddenRanges: [[0, 19]] };
    const result = { chatId: 'other', ref, baseCursor: -1, baseFp: T.memoryFingerprint(null), lastFp: null, hashes: T.messageHashes(fileChat, 19), memory: mem };

    assert.strictEqual(await T.writeResultToChat(result), 'ok', 'written');
    const saved = files.get('other');
    assert.strictEqual(saved[0].chat_metadata.integrity, 'abc', 'integrity mark kept, so ST accepts the save');
    assert.strictEqual(saved[0].chat_metadata.long_memory.cursor, 19);
    assert.strictEqual(saved[6].is_system, true, 'summarized messages hidden in the file');
    assert.strictEqual(saved[6].extra.lm_owner, 'x1');
    assert.strictEqual(saved[25].is_system, false);
    assert.strictEqual(await T.writeResultToChat(result), 'behind', 'not written twice');

    // a later stretch on top of what was written: allowed (its base is what we wrote)
    const mem2 = structuredClone(mem);
    mem2.cursor = 29;
    mem2.timeline.push({ id: 'x2', tier: 'episode', from: 20, to: 29, title: 'B', text: 'Part B.', importance: 3, keywords: [] });
    mem2.hiddenRanges = [[0, 29]];
    const r2 = { ...result, lastFp: T.memoryFingerprint(mem), hashes: T.messageHashes(fileChat, 29), memory: mem2 };
    assert.strictEqual(await T.writeResultToChat(r2), 'ok');
    // v2.8.8: the undo step goes to the browser store, not into the chat file.
    assert.ok(!('history' in files.get('other')[0].chat_metadata.long_memory), 'no undo steps in the file');
    assert.strictEqual((await h.sandbox.SillyTavern.libs.localforage.getItem(T.undoKey('other\u0001rin.png')))?.length, 1, 'undo step for the earlier state');

    // edited by hand meanwhile: left for the user to decide when the chat is opened
    const f = files.get('other');
    f[0].chat_metadata.long_memory.timeline[0].text = 'Edited by hand.';
    const mem3 = structuredClone(mem2); mem3.cursor = 35; mem3.hiddenRanges = [[0, 35]];
    assert.strictEqual(await T.writeResultToChat({ ...r2, lastFp: T.memoryFingerprint(mem2), hashes: T.messageHashes(fileChat, 35), memory: mem3 }), 'edited');

    // a message in the summarized stretch changed in the file
    f[0].chat_metadata.long_memory.timeline[0].text = 'Part A.';
    f[3].mes = 'changed';
    assert.strictEqual(await T.writeResultToChat({ ...r2, lastFp: T.memoryFingerprint(mem2), hashes: T.messageHashes(fileChat, 35), memory: mem3 }), 'changed');

    // the open chat is never written from underneath
    assert.strictEqual(await T.writeResultToChat({ ...result, ref: { ...ref, chatId: 'c' }, chatId: 'c' }), 'open');
    console.log('background file ok');
})().catch(e => { console.error(e); process.exit(1); });
