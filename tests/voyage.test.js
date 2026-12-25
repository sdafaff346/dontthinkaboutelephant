// Voyage AI embeddings: ST has no Voyage source, so the extension fetches the vectors itself
// and stores them through ST's "webllm" source (precomputed embeddings).
'use strict';
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    const calls = [];
    let voyageMode = 'ok';
    const fetchImpl = async (url, opts) => {
        const body = JSON.parse(opts.body || '{}');
        calls.push({ url, body, headers: opts.headers });
        if (String(url).endsWith('/embeddings')) {
            if (voyageMode === 'cors' && !String(url).startsWith('/proxy/')) throw new TypeError('Failed to fetch');
            if (voyageMode === 'badkey') return { ok: false, status: 401, clone() { return this; }, json: async () => ({ detail: 'Provided API key is invalid.' }) };
            return { ok: true, status: 200, json: async () => ({ data: body.input.map((t, i) => ({ index: i, embedding: [i, t.length] })).reverse() }) };
        }
        if (String(url).endsWith('/query')) return { ok: true, json: async () => ({ hashes: [], metadata: [] }) };
        return { ok: true, json: async () => [] };
    };
    const h = load({ fetchImpl });
    const T = h.get('({ getSettings, vectorBody, vectorRequest, EMBED_SOURCES, insertBatchSize, getVoyageRoute: () => voyageRoute })');
    const s = T.getSettings();
    assert.ok(T.EMBED_SOURCES.voyage, 'Voyage is in the source list');
    Object.assign(s, { embedSource: 'voyage', embedModel: '', voyageApiKey: 'pa-test' });

    const body = T.vectorBody({ collectionId: 'c1' });
    assert.strictEqual(body.source, 'voyage');
    assert.strictEqual(body.model, 'voyage-3.5', 'default model');
    assert.strictEqual(T.insertBatchSize(body), 32);

    // insert: documents embedded, then sent to ST as webllm with the vectors
    await T.vectorRequest('insert', { ...body, items: [{ hash: 1, text: 'alpha', index: 0 }, { hash: 2, text: 'beta!', index: 1 }] });
    const v = calls.find(c => c.url.includes('voyageai.com'));
    assert.strictEqual(v.url, 'https://api.voyageai.com/v1/embeddings');
    assert.strictEqual(v.headers.Authorization, 'Bearer pa-test');
    assert.strictEqual(v.body.input_type, 'document');
    assert.deepStrictEqual(v.body.input, ['alpha', 'beta!']);
    const ins = calls.find(c => c.url === '/api/vector/insert');
    assert.strictEqual(ins.body.source, 'webllm');
    assert.strictEqual(ins.body.model, 'voyage_voyage-3.5');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(ins.body.embeddings)), { alpha: [0, 5], 'beta!': [1, 5] }, 'vectors matched to texts in order');
    assert.ok(!JSON.stringify(ins.body).includes('pa-test'), 'the key is never sent to ST');

    // query: embedded as a query
    calls.length = 0;
    await T.vectorRequest('query', { ...body, searchText: '내일 뭐 해?', topK: 3 });
    assert.strictEqual(calls[0].body.input_type, 'query');
    assert.deepStrictEqual(Object.keys(calls[1].body.embeddings), ['내일 뭐 해?']);

    // list/delete need no embedding call
    calls.length = 0;
    await T.vectorRequest('list', body);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].body.source, 'webllm');

    // browser blocked (CORS): falls back to ST's proxy and remembers it
    calls.length = 0;
    voyageMode = 'cors';
    await T.vectorRequest('query', { ...body, searchText: 'x' });
    assert.ok(calls.some(c => c.url === '/proxy/https://api.voyageai.com/v1/embeddings'), 'went through the proxy');
    assert.strictEqual(T.getVoyageRoute(), 'proxy');

    // a wrong key fails at once with a hint, no retries
    calls.length = 0;
    voyageMode = 'badkey';
    await assert.rejects(T.vectorRequest('query', { ...body, searchText: 'x' }, null, { retries: 3 }), (err) => /401/.test(err.message) && /Voyage/.test(err.hint));
    assert.strictEqual(calls.length, 1, 'not retried');

    // no key: clear message
    s.voyageApiKey = '';
    await assert.rejects(T.vectorRequest('query', { ...body, searchText: 'x' }), (err) => /키/.test(err.message));

    // custom model and endpoint
    Object.assign(s, { voyageApiKey: 'k', embedModel: 'voyage-3-large', embedApiUrl: 'https://example.test/v1/' });
    voyageMode = 'ok';
    calls.length = 0;
    await T.vectorRequest('query', { ...T.vectorBody({ collectionId: 'c1' }), searchText: 'x' });
    assert.ok(calls[0].url.endsWith('example.test/v1/embeddings') && calls[0].body.model === 'voyage-3-large');
    console.log('voyage ok');
})().catch(e => { console.error(e); process.exit(1); });
