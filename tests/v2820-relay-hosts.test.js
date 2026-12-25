// Vertex relay embeddings through the Vercel, Supabase and local-PC relays, not only Cloudflare:
// each takes /<region>/<RELAY_KEY>/v1/... with its own region names (Vercel's /health lists none),
// Supabase keeps /functions/v1/<name> in front, and the local relay has no region part at all.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    const calls = [];
    let health = {};
    let busy = new Set();
    const res = (status, text) => ({ ok: status >= 200 && status < 300, status, text: async () => text, json: async () => JSON.parse(text) });
    const fetchImpl = async (url, opts = {}) => {
        url = String(url);
        let body = {};
        try { body = JSON.parse(opts.body || '{}'); } catch { body = opts.body; }
        calls.push({ url, body });
        if (url.endsWith('/health')) return health === null ? res(404, 'no') : res(200, JSON.stringify(health));
        if (url.includes(':predict')) {
            const hop = [...busy].find(r => url.includes(`/${r}/`));
            if (hop) return res(429, JSON.stringify({ error: { code: 429, message: 'busy', status: 'RESOURCE_EXHAUSTED' } }));
            return res(200, JSON.stringify({ predictions: body.instances.map(() => ({ embeddings: { values: [1, 2] } })) }));
        }
        if (url.endsWith('/query')) return { ok: true, json: async () => ({ hashes: [], metadata: [] }) };
        return { ok: true, json: async () => [] };
    };
    const h = load({ fetchImpl });
    Object.assign(h.sandbox, { URL, URLSearchParams, TextEncoder, btoa, atob, crypto: globalThis.crypto });
    const T = h.get('({ getSettings, vectorBody, vectorRequest, relayState, relayBase })');
    const s = T.getSettings();
    Object.assign(s, { embedSource: 'vertex_relay', embedModel: '', relayKey: 'secret', relayGoogleKey: 'AQ.express-key' });
    const predicts = () => calls.filter(c => c.url.includes(':predict')).map(c => c.url);
    const run = async () => {
        calls.length = 0;
        T.relayState.regions = null;
        await T.vectorRequest('query', { ...T.vectorBody({ collectionId: 'c1' }), searchText: '바다', topK: 3 });
    };
    const tail = '/secret/v1/publishers/google/models/text-multilingual-embedding-002:predict';

    // Vercel: /health has only colo, so its six region names are used; 429 moves to the next one
    s.relayUrl = 'https://dl-relay.vercel.app/v1';
    health = { ok: true, rev: 8, colo: 'iad1', googleKeys: 1 };
    busy = new Set(['iad1']);
    await run();
    assert.deepStrictEqual(predicts(), [`https://dl-relay.vercel.app/iad1${tail}`, `https://dl-relay.vercel.app/cle1${tail}`]);
    // Vercel with /health unreachable: still its own names, from the host
    health = null;
    busy = new Set();
    await run();
    assert.deepStrictEqual(predicts(), [`https://dl-relay.vercel.app/iad1${tail}`]);

    // Supabase: keeps /functions/v1/relay, uses the region list from /health
    s.relayUrl = 'https://abc.supabase.co/functions/v1/relay/v1';
    assert.strictEqual(T.relayBase(), 'https://abc.supabase.co/functions/v1/relay');
    health = { ok: true, regions: ['us-east-1', 'eu-west-2', 'bogus'] };
    busy = new Set(['us-east-1']);
    await run();
    assert.strictEqual(calls[0].url, 'https://abc.supabase.co/functions/v1/relay/health');
    assert.deepStrictEqual(predicts(), [
        `https://abc.supabase.co/functions/v1/relay/us-east-1${tail}`,
        `https://abc.supabase.co/functions/v1/relay/eu-west-2${tail}`,
    ]);

    // Local PC relay: no region part
    s.relayUrl = 'http://127.0.0.1:4190/v1';
    health = { ok: true, colo: 'local', googleKeys: 0 };
    busy = new Set();
    await run();
    assert.deepStrictEqual(predicts(), [`http://127.0.0.1:4190${tail}`]);

    // Cloudflare unchanged
    s.relayUrl = 'https://dl.example.workers.dev/v1';
    health = { ok: true, regions: ['wnam', 'weur'] };
    await run();
    assert.deepStrictEqual(predicts(), [`https://dl.example.workers.dev/wnam${tail}`]);
    console.log('relay hosts ok');
})().catch(e => { console.error(e); process.exit(1); });
