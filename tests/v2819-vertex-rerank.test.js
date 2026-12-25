'use strict';
// v2.8.19: the rerank choice can also be Vertex AI Ranking, signed with the service-account JSON
// saved for the relay. The old Voyage-only switch moves to the new choice.
const assert = require('assert');
const nodeCrypto = require('crypto');
const { load } = require('./harness');

(async () => {
    const { privateKey } = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    let rankCalls = 0;
    let mode = 'ok';
    let last = null;
    const res = (status, obj) => ({ ok: status >= 200 && status < 300, status, json: async () => obj, text: async () => JSON.stringify(obj), clone() { return this; } });
    const h = load({ fetchImpl: async (url, opts = {}) => {
        url = String(url);
        if (url === 'https://oauth2.googleapis.com/token') return res(200, { access_token: 'ya29.tok', expires_in: 3600 });
        if (url.includes('discoveryengine.googleapis.com')) {
            rankCalls++;
            last = { url, headers: opts.headers, body: JSON.parse(opts.body) };
            if (mode === 'fail') return res(403, { error: { message: 'Discovery Engine API has not been used in project p1' } });
            // Sorted by score, as the API returns them; the lighthouse note is best.
            const records = last.body.records.map(r => ({ id: r.id, score: /등대/.test(r.content) ? 0.92 : 0.08 })).sort((a, b) => b.score - a.score);
            return res(200, { records });
        }
        return res(200, []);
    } });
    Object.assign(h.sandbox, { URL, URLSearchParams, TextEncoder, btoa, atob, crypto: globalThis.crypto });
    const T = h.get('({ getSettings, getMemory, hybridRecall, turnFocus, rerankReady })');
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
    const top = (r) => [...r.results].sort((x, y) => y.score - x.score)[0]?.item.text || '';

    // Vertex chosen with only an Express key: not ready, no call.
    s.rerankSource = 'vertex';
    s.relayGoogleKey = 'AQ.express-key';
    assert.strictEqual(T.rerankReady(), '');
    let r = await send('바다 얘기 기억나?');
    assert.strictEqual(rankCalls, 0);

    // With the service-account JSON: one call, OAuth token and project header, lighthouse first.
    s.relayGoogleKey = JSON.stringify({ type: 'service_account', project_id: 'p1', client_email: 'bot@p1.iam.gserviceaccount.com', private_key: pem });
    assert.strictEqual(T.rerankReady(), 'vertex');
    r = await send('바다 얘기 기억나?');
    assert.strictEqual(rankCalls, 1);
    assert.strictEqual(r.reranked, 'vertex');
    assert.ok(/projects\/p1\/locations\/global\/rankingConfigs\/default_ranking_config:rank$/.test(last.url), last.url);
    assert.strictEqual(last.headers.Authorization, 'Bearer ya29.tok');
    assert.strictEqual(last.headers['X-Goog-User-Project'], 'p1');
    assert.strictEqual(last.body.model, 'semantic-ranker-default@latest');
    assert.ok(/등대/.test(top(r)), top(r));

    // API turned off in the project: usual order, no error.
    mode = 'fail';
    r = await send('바다 얘기 기억나?');
    assert.strictEqual(r.reranked, false);
    assert.ok(/카페/.test(top(r)), top(r));

    // Off: no call.
    mode = 'ok';
    s.rerankSource = 'off';
    const before = rankCalls;
    await send('바다 얘기 기억나?');
    assert.strictEqual(rankCalls, before);
    // v2.8.18 settings: the Voyage switch on becomes the 'voyage' choice.
    const h2 = load();
    h2.context.extensionSettings.long_memory = { voyageRerank: true };
    const s2 = h2.get('getSettings()');
    assert.strictEqual(s2.rerankSource, 'voyage');
    assert.ok(!('voyageRerank' in s2));
    console.log('v2819-vertex-rerank ok');
})().catch(e => { console.error(e); process.exit(1); });
