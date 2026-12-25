// v2.8.8: undo steps live in the browser store, not in the chat file; recall leftovers.
'use strict';
const assert = require('assert');
const { load, makeChat, until } = require('./harness');

const failed = [];
async function part(name, fn) {
    try { await fn(); } catch (err) { failed.push(name); console.log(`FAIL ${name}: ${err.message}`); }
}

function fakeStore() {
    const data = new Map();
    return {
        data,
        async getItem(k) { return data.has(k) ? structuredClone(data.get(k)) : null; },
        async setItem(k, v) { data.set(k, structuredClone(v)); return v; },
        async removeItem(k) { data.delete(k); },
    };
}

(async () => {
    await part('3 되돌리기는 채팅 파일 밖에', async () => {
        const lf = fakeStore();
        const h = load({ chat: makeChat(10), globals: { localforage: lf } });
        const T = h.get('({ getMemory, pushHistory, persistChat, getSettings })');
        T.getSettings().maxUndo = 10;
        const m = T.getMemory(true);
        m.events.push({ id: 'e1', from: 0, to: 1, text: '린이 반지를 받았다.' });
        T.pushHistory(m, '첫 단계');
        m.events.push({ id: 'e2', from: 2, to: 3, text: '깡이 떠났다.' });
        T.pushHistory(m, '둘째 단계');
        assert.strictEqual(m.history.length, 2, 'steps still there in memory');
        const file = JSON.stringify(h.context.chatMetadata);
        assert.ok(!file.includes('"snap"') && !file.includes('"history"'), 'the chat file has no undo steps');
        await T.persistChat();
        await until(() => [...lf.data.keys()].some(k => k.startsWith('lm_undo_') && k !== 'lm_undo_index'), 3000);
        const key = [...lf.data.keys()].find(k => k.startsWith('lm_undo_') && k !== 'lm_undo_index');
        assert.ok(key, 'stored in the browser');
        assert.deepStrictEqual(lf.data.get(key).map(x => x.label), ['첫 단계', '둘째 단계']);

        // Reopening the chat (a fresh page): the steps come back from the browser and undo works.
        const h2 = load({ chat: makeChat(10), globals: { localforage: lf } });
        h2.context.chatMetadata = JSON.parse(file);
        const U = h2.get('({ getMemory, runUndo })');
        const m2 = U.getMemory(false);
        await until(() => m2.history.length === 2, 3000);
        assert.strictEqual(m2.history.length, 2, 'loaded back');
        m2.events.push({ id: 'e3', from: 4, to: 5, text: '나중 일' });
        await U.runUndo();
        assert.strictEqual(m2.events.map(e => e.id).join(','), 'e1,e2', 'undo went back to the last saved step');
        assert.strictEqual(m2.history.length, 1);
    });

    await part('3b 예전 채팅 파일의 되돌리기는 옮김', async () => {
        const lf = fakeStore();
        const h = load({ chat: makeChat(10), globals: { localforage: lf } });
        h.context.chatMetadata = { long_memory: { cursor: -1, events: [], history: [{ label: '옛 단계', at: 5, snap: '{"cursor":-1}' }] } };
        const T = h.get('({ getMemory, persistChat })');
        const m = T.getMemory(false);
        assert.strictEqual(m.history.length, 1, 'kept in memory');
        assert.ok(!JSON.stringify(h.context.chatMetadata).includes('옛 단계'), 'gone from the file on the next save');
        await T.persistChat();
        await until(() => [...lf.data.keys()].some(k => k.startsWith('lm_undo_') && k !== 'lm_undo_index'), 3000);
        const key = [...lf.data.keys()].find(k => k.startsWith('lm_undo_') && k !== 'lm_undo_index');
        assert.deepStrictEqual(lf.data.get(key).map(x => x.label), ['옛 단계']);
    });

    await part('3c 백업 되살리기·초기화', async () => {
        const h = load({ chat: makeChat(10) });
        const T = h.get('({ getMemory, pushHistory, restoreMemory, applyReset, getSettings })');
        T.getSettings().maxUndo = 10;
        const m = T.getMemory(true);
        await T.restoreMemory({ cursor: -1, events: [{ id: 'b', from: 0, to: 0, text: 'x' }] }, '백업 되살리기');
        assert.strictEqual(m.history.length, 1, 'restore keeps the undo step');
        assert.ok(!JSON.stringify(h.context.chatMetadata).includes('백업 되살리기'), 'still not in the file');
        T.applyReset(m, ['summaries']);
        assert.strictEqual(m.history.length, 0);
        assert.ok(!Object.keys(m).includes('history'), 'stays out of the file after a reset');
    });

    await part('3d 오래된 채팅의 되돌리기는 지움', async () => {
        const lf = fakeStore();
        const h = load({ chat: makeChat(10), globals: { localforage: lf } });
        const T = h.get('({ getMemory, pushHistory, persistChat, getSettings, UNDO_CHATS_MAX })');
        T.getSettings().maxUndo = 3;
        const max = T.UNDO_CHATS_MAX;
        for (let i = 0; i < max + 2; i++) {
            h.state.chatId = `chat${i}`;
            h.context.chatMetadata = {};
            const m = T.getMemory(true);
            T.pushHistory(m, `단계 ${i}`);
            await T.persistChat();
            await until(() => (lf.data.get('lm_undo_index') || []).length === Math.min(i + 1, max), 3000);
        }
        const keys = [...lf.data.keys()].filter(k => k.startsWith('lm_undo_') && k !== 'lm_undo_index');
        assert.strictEqual(keys.length, max, `only the ${max} most recent chats keep undo steps`);
    });

    await part('회상 오류 때 지난 회상이 남지 않게', async () => {
        const h = load({ chat: makeChat(10) });
        const T = h.get('({ getMemory, placeLayer, PROMPT_KEY_RECALL, POSITIONS, getSettings })');
        T.getSettings().enabled = true;
        T.getMemory(true);
        T.placeLayer(T.PROMPT_KEY_RECALL, 'recall', '지난 턴 회상', T.POSITIONS.in_chat, 2);
        h.get('hybridRecall = async () => { throw new Error("boom"); }');
        await h.get('longMemoryInterceptor')(makeChat(10), 0, null, 'normal');
        assert.ok(!String(h.prompts[T.PROMPT_KEY_RECALL] || '').includes('지난 턴 회상'), 'old recall cleared');
    });

    await part('검색어 늘리기는 시간이 넘으면 멈춤', async () => {
        // A connection profile: its request can be cancelled (SillyTavern's own generateRaw cannot).
        const h = load({ chat: makeChat(10), profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
        const T = h.get('({ getMemory, expandQueries, getSettings })');
        const s = T.getSettings();
        s.profileId = 'p1';
        s.queryExpansion = true;
        s.expansionTimeoutMs = 50;
        let aborted = false;
        h.context.generateRaw = (args) => new Promise((resolve, reject) => {
            const sig = args?.signal;
            sig?.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); });
            setTimeout(() => resolve('<queries>a</queries>'), 2000);
        });
        h.context.ConnectionManagerRequestService.sendRequest = (id, msgs, max, custom) => new Promise((resolve, reject) => {
            const sig = custom?.signal;
            sig?.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); });
            setTimeout(() => resolve({ content: '<queries>a</queries>' }), 2000);
        });
        const m = T.getMemory(true);
        await assert.rejects(T.expandQueries(m, makeChat(4)), /timeout/);
        await until(() => aborted, 500);
        assert.ok(aborted, 'the model call was stopped');
    });

    if (failed.length) { console.log(`failed: ${failed.join(', ')}`); process.exit(1); }
    console.log('v288 ok');
})();
