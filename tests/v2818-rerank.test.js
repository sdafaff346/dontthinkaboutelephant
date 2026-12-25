'use strict';
// v2.8.18: optional Voyage rerank of the reply's recall. Off by default, needs the Voyage key,
// skipped on small talk, and a failure keeps the usual order.
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    let calls = 0;
    let mode = 'ok';
    let lastBody = null;
    const h = load({ fetchImpl: async (url, opts) => {
        if (!String(url).includes('/rerank')) return { ok: true, json: async () => [] };
        calls++;
        lastBody = JSON.parse(opts.body);
        if (mode === 'fail') return { ok: false, status: 500, json: async () => ({}) };
        if (mode === 'throw') throw new Error('network');
        // The note about the lighthouse is the best answer.
        const data = lastBody.documents.map((d, index) => ({ index, relevance_score: /등대/.test(d) ? 0.9 : 0.1 }));
        return { ok: true, status: 200, json: async () => ({ data }) };
    } });
    const T = h.get('({ getSettings, getMemory, hybridRecall, turnFocus })');
    const s = T.getSettings();
    Object.assign(s, { vectorEnabled: false, queryExpansion: false, indexRawMessages: false, indexAllMessages: false, recallTopK: 1, recallTokenBudget: 4000 });
    const m = T.getMemory(true);
    m.cursor = 400;
    m.timeline = [];
    m.events = [
        { id: 'a', from: 100, to: 104, text: '깡이 바다 앞 카페에서 린에게 바다 이야기를 길게 했다. 바다, 바다, 바다.', importance: 5 },
        { id: 'b', from: 150, to: 155, text: '린이 바다 끝 등대에 열쇠를 묻었다.', importance: 2 },
    ];
    const chat = h.context.chat;
    chat.length = 0;
    for (let i = 0; i < 400; i++) chat.push({ name: 'x', is_user: false, is_system: true, mes: 'old', extra: {} });
    chat.push({ name: '깡', is_user: false, is_system: false, mes: '파도 소리가 들렸다.', extra: {} });
    const send = (text) => {
        chat.push({ name: '미루', is_user: true, is_system: false, mes: text, extra: {} });
        return T.hybridRecall(m, [text], { forTurn: true, focus: T.turnFocus(chat), recentChat: chat });
    };
    // Results come in story order; the best one is the highest score.
    const top = (r) => [...r.results].sort((x, y) => y.score - x.score)[0]?.item.text || '';

    // Off by default: no call, keyword order (the long sea note wins).
    let r = await send('바다 얘기 기억나?');
    assert.strictEqual(calls, 0);
    assert.ok(/카페/.test(top(r)), top(r));

    // On without a key: still no call.
    s.rerankSource = "voyage";
    r = await send('바다 얘기 기억나?');
    assert.strictEqual(calls, 0, 'needs the Voyage key');

    // On with the key: one call, and the reranker's pick comes first.
    s.voyageApiKey = 'pa-test';
    r = await send('바다 얘기 기억나?');
    assert.strictEqual(calls, 1);
    assert.strictEqual(r.reranked, "voyage");
    assert.strictEqual(lastBody.model, 'rerank-2.5-lite');
    assert.ok(/등대/.test(top(r)), top(r));

    // Small talk: no call.
    r = await send('ㅋㅋㅋ');
    assert.strictEqual(calls, 1, 'no rerank on small talk');

    // Keyword-only fallback (useDense false): no call.
    chat.push({ name: '미루', is_user: true, is_system: false, mes: '바다 얘기', extra: {} });
    r = await T.hybridRecall(m, ['바다 얘기'], { useDense: false, forTurn: true, focus: T.turnFocus(chat), recentChat: chat });
    assert.strictEqual(calls, 1, 'no rerank in the fallback');

    // A failure keeps the usual order, no error.
    for (const bad of ['fail', 'throw']) {
        mode = bad;
        r = await send('바다 얘기 기억나?');
        assert.strictEqual(r.reranked, false, bad);
        assert.ok(/카페/.test(top(r)), `${bad}: ${top(r)}`);
    }
    console.log('v2818-rerank ok');
})().catch(e => { console.error(e); process.exit(1); });
