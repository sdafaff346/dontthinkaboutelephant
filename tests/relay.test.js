// Vertex AI embeddings through DreamLand's Cloudflare relay: the browser sends its own Google key
// to https://<worker>/<region>/<RELAY_KEY>/v1/...:predict, hops to the next region on 429, and
// stores the vectors through ST's "webllm" source.
'use strict';
const assert = require('assert');
const nodeCrypto = require('crypto');
const { load } = require('./harness');

(async () => {
    const calls = [];
    let regionBusy = new Set();
    let mode = 'ok';
    let healthRegions = ['wnam', 'weur', 'bogus'];
    let tokenCalls = 0;
    const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const res = (status, text) => ({ ok: status >= 200 && status < 300, status, text: async () => text, json: async () => JSON.parse(text) });
    const fetchImpl = async (url, opts = {}) => {
        url = String(url);
        let body = {};
        try { body = JSON.parse(opts.body || '{}'); } catch { body = opts.body; }
        calls.push({ url, body, headers: opts.headers || {} });
        if (url.endsWith('/health')) return mode === 'nohealth' ? res(404, 'nope') : res(200, JSON.stringify({ ok: true, regions: healthRegions }));
        if (url === 'https://oauth2.googleapis.com/token') {
            tokenCalls++;
            const jwt = new URLSearchParams(opts.body).get('assertion').split('.');
            const ok = nodeCrypto.verify('RSA-SHA256', Buffer.from(`${jwt[0]}.${jwt[1]}`), publicKey, Buffer.from(jwt[2], 'base64url'));
            const claim = JSON.parse(Buffer.from(jwt[1], 'base64url').toString());
            return ok && claim.iss === 'bot@p1.iam.gserviceaccount.com' ? res(200, JSON.stringify({ access_token: 'ya29.tok', expires_in: 3600 })) : res(400, JSON.stringify({ error: 'invalid_grant' }));
        }
        const m = url.match(/^https:\/\/relay\.example\.workers\.dev\/([a-z-]+)\/([^/]+)(\/v1\/.*)$/);
        if (m) {
            if (m[2] !== 'secret') return res(403, JSON.stringify({ error: 'forbidden' }));
            if (mode === 'googleauth') return res(403, JSON.stringify({ error: { code: 403, message: 'Permission denied on resource project p1.', status: 'PERMISSION_DENIED' } }));
            if (regionBusy.has(m[1])) {
                // the slow path: 200 opened early, spaces, then Google's 429 in the body
                if (m[1] === 'weur') return res(200, '     ' + JSON.stringify([{ error: { code: 429, message: 'Resource exhausted', status: 'RESOURCE_EXHAUSTED' } }]));
                return res(429, JSON.stringify({ error: { code: 429, message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' } }));
            }
            return res(200, '  ' + JSON.stringify({ predictions: body.instances.map(x => ({ embeddings: { values: [x.content.length, x.task_type === 'RETRIEVAL_QUERY' ? 1 : 0] } })) }));
        }
        if (url.endsWith('/query')) return { ok: true, json: async () => ({ hashes: [], metadata: [] }) };
        return { ok: true, json: async () => [] };
    };
    const h = load({ fetchImpl });
    Object.assign(h.sandbox, { URL, URLSearchParams, TextEncoder, btoa, atob, crypto: globalThis.crypto });
    const T = h.get('({ getSettings, vectorBody, vectorRequest, EMBED_SOURCES, insertBatchSize, relayState, relayBase })');
    const s = T.getSettings();
    assert.ok(T.EMBED_SOURCES.vertex_relay, 'relay is in the source list');
    Object.assign(s, { embedSource: 'vertex_relay', embedModel: '', relayUrl: 'https://relay.example.workers.dev/v1/', relayKey: 'secret', relayGoogleKey: 'AQ.express-key' });

    // any pasted form comes down to the worker origin
    assert.strictEqual(T.relayBase(), 'https://relay.example.workers.dev');
    s.relayUrl = 'relay.example.workers.dev/enam/secret';
    assert.strictEqual(T.relayBase(), 'https://relay.example.workers.dev');

    const body = T.vectorBody({ collectionId: 'c1' });
    assert.strictEqual(body.model, 'text-multilingual-embedding-002', 'default model');
    assert.strictEqual(T.insertBatchSize(body), 10);
    assert.strictEqual(T.insertBatchSize({ source: 'vertex_relay', model: 'gemini-embedding-001' }), 1);

    // Express key: publishers path, x-goog-api-key, first region from /health (unknown ones dropped)
    await T.vectorRequest('insert', { ...body, items: [{ hash: 1, text: 'alpha', index: 0 }, { hash: 2, text: 'beta!!', index: 1 }] });
    const e1 = calls.find(c => c.url.includes('/v1/publishers/'));
    assert.strictEqual(e1.url, 'https://relay.example.workers.dev/wnam/secret/v1/publishers/google/models/text-multilingual-embedding-002:predict');
    assert.strictEqual(e1.headers['x-goog-api-key'], 'AQ.express-key');
    assert.strictEqual(e1.body.instances[0].task_type, 'RETRIEVAL_DOCUMENT');
    const ins = calls.find(c => c.url === '/api/vector/insert');
    assert.strictEqual(ins.body.source, 'webllm');
    assert.strictEqual(ins.body.model, 'vertexrelay_text-multilingual-embedding-002');
    assert.strictEqual(JSON.stringify(ins.body.embeddings), JSON.stringify({ alpha: [5, 0], 'beta!!': [6, 0] }));
    assert.ok(!JSON.stringify(ins.body).includes('express-key') && !JSON.stringify(ins.body).includes('secret'), 'keys never go to ST');

    // 429 in wnam (status) and weur (200 + body) -> apac... order is wnam, weur only here, so add a third
    healthRegions = ['wnam', 'weur', 'enam'];
    T.relayState.regions = null;
    regionBusy = new Set(['wnam', 'weur']);
    calls.length = 0;
    await T.vectorRequest('query', { ...body, searchText: '내일', topK: 3 });
    const tried = calls.filter(c => c.url.includes(':predict')).map(c => c.url.split('/')[3]);
    assert.strictEqual(tried.join(','), 'wnam,weur,enam', 'hopped to the next regions');
    assert.strictEqual(calls.find(c => c.url.includes(':predict')).body.instances[0].task_type, 'RETRIEVAL_QUERY');
    // the region that worked is tried first next time
    calls.length = 0;
    await T.vectorRequest('query', { ...body, searchText: 'x' });
    assert.strictEqual(calls.filter(c => c.url.includes(':predict')).map(c => c.url.split('/')[3]).join(','), 'enam');

    // every region busy: one error per round, retried by the usual back-off (retries=0 here)
    regionBusy = new Set(['wnam', 'weur', 'enam']);
    await assert.rejects(T.vectorRequest('query', { ...body, searchText: 'x' }), err => err.status === 429 && /3곳/.test(err.hint) && /중계/.test(err.message));
    regionBusy = new Set();

    // wrong RELAY_KEY: stops at once, no hopping, no retries
    s.relayKey = 'wrong';
    calls.length = 0;
    await assert.rejects(T.vectorRequest('query', { ...body, searchText: 'x' }, null, { retries: 3 }), err => err.status === 403 && /RELAY_KEY/.test(err.hint));
    assert.strictEqual(calls.filter(c => c.url.includes(':predict')).length, 1, 'not hopped or retried');
    s.relayKey = 'secret';

    // Google refuses the key: also stops at once
    mode = 'googleauth';
    calls.length = 0;
    await assert.rejects(T.vectorRequest('query', { ...body, searchText: 'x' }, null, { retries: 3 }), err => err.status === 403 && /Permission denied/.test(err.message));
    assert.strictEqual(calls.filter(c => c.url.includes(':predict')).length, 1);
    mode = 'ok';

    // /health missing: default seven regions
    mode = 'nohealth';
    T.relayState.regions = null;
    calls.length = 0;
    await T.vectorRequest('query', { ...body, searchText: 'x' });
    assert.ok(calls.some(c => c.url.startsWith('https://relay.example.workers.dev/enam/secret/')), 'default first region enam');
    mode = 'ok';

    // service account JSON: browser-signed JWT, token reused, project path in us-central1
    s.relayGoogleKey = JSON.stringify({ type: 'service_account', project_id: 'p1', client_email: 'bot@p1.iam.gserviceaccount.com', private_key: pem });
    calls.length = 0;
    await T.vectorRequest('query', { ...body, searchText: 'x' });
    await T.vectorRequest('query', { ...body, searchText: 'y' });
    const sa = calls.find(c => c.url.includes(':predict'));
    assert.strictEqual(sa.url, 'https://relay.example.workers.dev/enam/secret/v1/projects/p1/locations/us-central1/publishers/google/models/text-multilingual-embedding-002:predict');
    assert.strictEqual(sa.headers.Authorization, 'Bearer ya29.tok');
    assert.strictEqual(tokenCalls, 1, 'token reused');

    // plain http: no crypto.subtle -> plain-JS RS256 gives the same, valid signature
    const P = h.get('({ sha256Plain, rs256SignPlain })');
    for (const len of [0, 1, 55, 56, 63, 64, 65, 1000]) {
        const msg = nodeCrypto.randomBytes(len);
        assert.strictEqual(Buffer.from(P.sha256Plain(new Uint8Array(msg))).toString('hex'), nodeCrypto.createHash('sha256').update(msg).digest('hex'), `sha256 len ${len}`);
    }
    const der = new Uint8Array(privateKey.export({ type: 'pkcs8', format: 'der' }));
    for (const text of ['', 'a.b', 'eyJhbGciOiJSUzI1NiJ9.' + 'x'.repeat(300)]) {
        const plain = Buffer.from(P.rs256SignPlain(der, new TextEncoder().encode(text)));
        assert.ok(plain.equals(nodeCrypto.sign('RSA-SHA256', Buffer.from(text), privateKey)), `same signature as WebCrypto/OpenSSL for ${text.length} chars`);
    }
    const key3072 = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 3072 }).privateKey;
    assert.ok(Buffer.from(P.rs256SignPlain(new Uint8Array(key3072.export({ type: 'pkcs8', format: 'der' })), new TextEncoder().encode('k'))).equals(nodeCrypto.sign('RSA-SHA256', Buffer.from('k'), key3072)), '3072-bit key');
    h.sandbox.crypto = {};
    T.relayState.token = null;
    const before = tokenCalls;
    calls.length = 0;
    await T.vectorRequest('query', { ...body, searchText: 'http' });
    assert.strictEqual(tokenCalls, before + 1, 'token fetched without crypto.subtle');
    assert.strictEqual(calls.find(c => c.url.includes(':predict')).headers.Authorization, 'Bearer ya29.tok');
    h.sandbox.crypto = globalThis.crypto;

    // missing / broken inputs: clear messages, no network call
    for (const [patch, re] of [
        [{ relayGoogleKey: '{ "type": "service_account", ' }, /JSON이 깨졌어요/],
        [{ relayGoogleKey: '{"project_id":"p1"}' }, /client_email/],
        [{ relayGoogleKey: '' }, /구글 키가 없어요/],
        [{ relayKey: '' }, /RELAY_KEY가 없어요/],
        [{ relayKey: 'a/b' }, /\/ \? #/],
        [{ relayUrl: '' }, /중계 주소가 없어요/],
    ]) {
        const keep = { relayGoogleKey: s.relayGoogleKey, relayKey: s.relayKey, relayUrl: s.relayUrl };
        Object.assign(s, patch);
        calls.length = 0;
        await assert.rejects(T.vectorRequest('query', { ...body, searchText: 'x' }, null, { retries: 2 }), err => re.test(`${err.message} ${err.hint}`));
        assert.ok(!calls.some(c => c.url.includes(':predict')), `no call for ${JSON.stringify(patch)}`);
        Object.assign(s, keep);
    }

    // address (and key, when ST allows it) from an existing connection profile
    h.context.extensionSettings.connectionManager = { profiles: [
        { id: 'p1', name: 'Gemini direct', api: 'makersuite' },
        { id: 'p2', name: 'Other custom', 'api-url': 'https://example.com/v1' },
        { id: 'p3', name: 'DreamLand', 'api-url': 'https://dreamland-relay.me.workers.dev/v1', 'secret-id': 'sec-9' },
    ] };
    const R = h.get('({ relayProfiles, importRelayFromProfile, readProfileKey })');
    assert.strictEqual(R.relayProfiles().map(p => p.id).join(','), 'p3,p2', 'workers.dev first, profiles without an address left out');
    let exposure = false; const finds = [];
    const prevFetch = h.sandbox.fetch;
    h.sandbox.fetch = async (url, opts) => {
        if (url === '/api/secrets/find') { finds.push(JSON.parse(opts.body)); return exposure ? res(200, JSON.stringify({ value: 'relay-pass' })) : res(403, 'Forbidden'); }
        return prevFetch(url, opts);
    };
    h.context.extensionSettings.connectionManager.profiles = [h.context.extensionSettings.connectionManager.profiles[2]];
    Object.assign(s, { relayUrl: '', relayKey: '' });
    assert.strictEqual(await R.importRelayFromProfile(), true);
    assert.strictEqual(s.relayUrl, 'https://dreamland-relay.me.workers.dev/v1');
    assert.strictEqual(s.relayKey, '', 'key hidden by ST: left empty');
    assert.strictEqual(JSON.stringify(finds[0]), JSON.stringify({ key: 'api_key_custom', id: 'sec-9' }));
    assert.ok(h.toasts.some(t => /직접 넣어 주세요/.test(t)));
    exposure = true;
    await R.importRelayFromProfile();
    assert.strictEqual(s.relayKey, 'relay-pass', 'key read when ST allows it');
    h.context.extensionSettings.connectionManager.profiles = [];
    assert.strictEqual(await R.importRelayFromProfile(), false);
    assert.ok(h.toasts.some(t => /연결 프로필이 없어요/.test(t)));
    h.sandbox.fetch = prevFetch;

    // custom model
    s.embedModel = 'models/gemini-embedding-001';
    assert.strictEqual(T.vectorBody({}).model, 'gemini-embedding-001');
    console.log('relay ok');
})().catch(err => { console.error(err); process.exit(1); });
