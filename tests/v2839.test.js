'use strict';
// v2.8.39: what the user deletes on purpose is not reported as a loss, wherever it was deleted,
// and a real loss is told without a window in the way.
const assert = require('assert');
const { load, makeChat, until } = require('./harness');
const NAMES = '({ getSettings, getMemory, checkMemoryLoss, updateStatus, persistChat, saveMemorySoon, onMessageDeleted, saveBackup })';
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));
const big = 'The oven was repaired and the dough was kneaded again. '.repeat(40);

function browser(metadata, { db = new Map(), toasts = true } = {}) {
    const h = load({ chat: makeChat(50, i => `Bakery line ${i}.`), globals: { performance } });
    const lf = { getItem: async k => structuredClone(db.get(k) ?? null), setItem: async (k, v) => { db.set(k, structuredClone(v)); }, removeItem: async k => { db.delete(k); } };
    h.sandbox.SillyTavern.libs.localforage = lf;
    const asked = [];
    h.context.Popup.show.confirm = async (t) => { asked.push(t); return false; };
    if (metadata) h.context.chatMetadata = structuredClone(metadata);
    const T = h.get(NAMES);
    Object.assign(T.getSettings(), { vectorEnabled: false, verifyMode: 'off', autoBackupEvery: 0, autoCompress: false, canonEnabled: false, liveStateUpdate: false });
    const m = T.getMemory(true);
    if (!metadata) {
        Object.assign(m, { tagVersion: 1, eventRangesFixed: 1, cursor: 29 });
        m.timeline = [0, 1, 2].map(i => ({ id: `n${i}`, tier: 'episode', title: `E${i}`, text: big, from: i * 10, to: i * 10 + 9, msgCount: 10, importance: 3, keywords: [] }));
    }
    return { h, T, m, db, asked, file: () => structuredClone(h.context.chatMetadata), warned: () => h.toasts.filter(t => /직접 지웠다면/.test(t)).length };
}
const nodes = (o) => Object.values(o.db.get('lm_sizes') || {})[0]?.nodes;

const tests = {
    'a deletion that is only saved, without a status update, is known': async () => {
        for (const save of ['persistChat', 'saveMemorySoon']) {
            const o = browser();
            await o.T.checkMemoryLoss();
            o.m.timeline.length = 0;
            await o.T[save]();
            await until(() => nodes(o) === 0);
            assert.strictEqual(await o.T.checkMemoryLoss(), false, save);
            assert.strictEqual(o.warned() + o.asked.length, 0);
        }
    },
    'deleted on another device: no notice here': async () => {
        const pc = browser();
        await pc.T.checkMemoryLoss();
        await until(() => nodes(pc) === 3);
        const phone = browser(pc.file());
        await phone.T.checkMemoryLoss();
        // One at a time: no single step is a big loss.
        while (phone.m.timeline.length) { phone.m.timeline.pop(); await phone.T.persistChat(); }
        const back = browser(phone.file(), { db: pc.db });
        assert.strictEqual(await back.T.checkMemoryLoss(), false);
        assert.strictEqual(back.warned() + back.asked.length, 0);
        await until(() => nodes(back) === 0);
    },
    'the page closed before this browser noted the deletion': async () => {
        const o = browser();
        await o.T.checkMemoryLoss();
        await until(() => nodes(o) === 3);
        const before = structuredClone([...o.db]);
        o.m.timeline.length = 0;
        await o.T.persistChat();
        const again = browser(o.file(), { db: new Map(before) });
        assert.strictEqual(await again.T.checkMemoryLoss(), false);
    },
    'deleting messages updates what was seen': async () => {
        const o = browser();
        await o.T.checkMemoryLoss();
        await until(() => nodes(o) === 3);
        o.m.liveTurns = [];
        o.m.timeline.length = 0;
        o.h.context.chat.length = 2;
        await o.T.onMessageDeleted();
        await until(() => nodes(o) === 0);
        assert.strictEqual(await o.T.checkMemoryLoss(), false);
    },
    'an old copy of the file is still told, once, with no window': async () => {
        const o = browser();
        o.m.timeline.length = 1;
        o.m.timeline[0].text = 'short';
        const old = o.file();
        o.m.timeline = [0, 1, 2].map(i => ({ id: `x${i}`, tier: 'episode', title: 'E', text: big, from: i * 10, to: i * 10 + 9, msgCount: 10, importance: 3, keywords: [] }));
        await o.T.checkMemoryLoss();
        // A small deletion before the loss does not hide it.
        o.m.timeline[0].text = big.slice(0, -60);
        await o.T.persistChat();
        await o.T.saveBackup('before');
        await wait();
        const again = browser(old, { db: o.db });
        assert.strictEqual(await again.T.checkMemoryLoss(), true);
        assert.strictEqual(again.asked.length, 0, 'no window');
        assert.strictEqual(again.warned(), 1);
        await wait();
        assert.strictEqual(await again.T.checkMemoryLoss(), false, 'not told again');
    },
    'it can be turned off': async () => {
        const o = browser();
        await o.T.checkMemoryLoss();
        await until(() => nodes(o) === 3);
        o.T.getSettings().lossNotice = false;
        o.h.context.chatMetadata = {};
        await o.T.checkMemoryLoss();
        assert.strictEqual(o.warned() + o.asked.length, 0);
        await until(() => nodes(o) === 0);
    },
    'growing and plain saves leave no mark': async () => {
        const o = browser();
        await o.T.checkMemoryLoss();
        o.m.timeline.push({ ...o.m.timeline[0], id: 'n9' });
        await o.T.persistChat();
        o.T.updateStatus();
        assert.ok(!('trimmedAt' in o.m));
    },
};
(async () => {
    let bad = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (e) { bad++; console.error('FAIL', name, '\n', String(e.stack || e).slice(0, 400)); }
    }
    console.log(bad ? `${bad} failed` : 'v2839 ok');
    process.exit(bad ? 1 : 0);
})();
