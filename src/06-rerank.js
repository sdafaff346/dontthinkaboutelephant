// ---------------------------------------------------------------- v2.8.18 rerank (optional)
// Keyword and meaning search each rank by a rough score. A reranker reads the line and each
// candidate together and scores how well the candidate answers it, which sorts the top of the
// list better. Voyage (the key already saved for Voyage embeddings) or, from v2.8.19, Vertex AI
// Ranking (the service-account JSON already saved for the relay). Only for the reply's recall,
// and on any failure the usual order is kept.
const VOYAGE_RERANK_MODEL = 'rerank-2.5-lite';
const VERTEX_RANK_MODEL = 'semantic-ranker-default@latest';
const RERANK_TOP = 20;
const RERANK_TIMEOUT_MS = 4000;

// The reranker in use, or '' when off or its key is missing.
function rerankReady() {
    const s = getSettings();
    if (s.rerankSource === 'voyage') return String(s.voyageApiKey || '').trim() ? 'voyage' : '';
    if (s.rerankSource === 'vertex') return String(s.relayGoogleKey || '').trim().startsWith('{') ? 'vertex' : '';
    return '';
}

// Vertex AI Ranking API (Discovery Engine). It takes an OAuth token, not an API key, so it needs
// the service-account JSON; the project must have the Discovery Engine API turned on.
async function vertexRankScores(query, documents, signal = null) {
    const cred = relayCredential();
    if (!cred.sa) throw new RelayError('Vertex 리랭크는 서비스 계정 JSON이 있어야 해요 (Express API 키로는 안 돼요).', 400, 'nosa');
    const project = encodeURIComponent(cred.sa.project_id);
    const url = `https://discoveryengine.googleapis.com/v1/projects/${project}/locations/global/rankingConfigs/default_ranking_config:rank`;
    const payload = {
        model: VERTEX_RANK_MODEL,
        query,
        records: documents.map((content, i) => ({ id: String(i), content })),
        ignoreRecordDetailsInResponse: true,
    };
    const send = async (route) => {
        const token = await relayAccessToken(cred.sa, signal);
        const headers = route === 'proxy' ? { ...ctx().getRequestHeaders() } : {};
        headers['Content-Type'] = 'application/json';
        headers.Authorization = `Bearer ${token}`;
        headers['X-Goog-User-Project'] = cred.sa.project_id;
        return fetch(route === 'proxy' ? `/proxy/${url}` : url, { method: 'POST', headers, body: JSON.stringify(payload), signal });
    };
    let response;
    try {
        response = await send(vertexRankRoute);
    } catch (err) {
        if (signal?.aborted || vertexRankRoute === 'proxy') throw err;
        response = await send('proxy');
        if (response.ok) vertexRankRoute = 'proxy';
    }
    if (response.status === 401) relayState.token = null;
    if (!response.ok) {
        let detail = '';
        try { detail = String((await response.clone().json())?.error?.message || ''); } catch { /* not JSON */ }
        throw new RelayError(`Vertex 리랭크 실패 (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ''}`, response.status);
    }
    const json = await response.json();
    const scores = new Array(documents.length).fill(0);
    let seen = 0;
    for (const r of Array.isArray(json?.records) ? json.records : []) {
        const i = Number(r?.id);
        if (Number.isInteger(i) && i >= 0 && i < documents.length && Number.isFinite(r?.score)) { scores[i] = r.score; seen++; }
    }
    if (!seen) throw new RelayError('Vertex가 리랭크 점수를 돌려주지 않았어요.', 502);
    return scores;
}
let vertexRankRoute = 'direct';

// query + documents -> relevance (0..1) per document, in the documents' order.
async function voyageRerankScores(query, documents, signal = null) {
    const key = String(getSettings().voyageApiKey || '').trim();
    if (!key) throw new VoyageError('Voyage API 키가 없어요.', 401, 'nokey');
    const url = `${voyageBaseUrl()}/rerank`;
    const payload = { query, documents, model: VOYAGE_RERANK_MODEL, truncation: true };
    let response;
    try {
        response = await voyageFetch(voyageRoute, url, key, payload, signal);
    } catch (err) {
        if (signal?.aborted || voyageRoute === 'proxy') throw err;
        response = await voyageFetch('proxy', url, key, payload, signal);
        if (response.ok) voyageRoute = 'proxy';
    }
    if (!response.ok) throw new VoyageError(`Voyage 리랭크 실패 (HTTP ${response.status})`, response.status);
    const json = await response.json();
    const scores = new Array(documents.length).fill(null);
    for (const d of Array.isArray(json?.data) ? json.data : []) {
        if (Number.isInteger(d?.index) && d.index >= 0 && d.index < documents.length && Number.isFinite(d?.relevance_score)) scores[d.index] = d.relevance_score;
    }
    if (scores.some(x => x === null)) throw new VoyageError('Voyage가 리랭크 점수를 돌려주지 않았어요.', 502);
    return scores;
}

// Re-score the top of the ranked list with the reranker's relevance in place of the fused one.
// Returns true when it was applied. Never throws.
async function rerankTop(ranked, query, rescore, source = 'voyage') {
    const top = ranked.slice(0, RERANK_TOP);
    if (top.length < 2 || !String(query || '').trim()) return false;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), RERANK_TIMEOUT_MS);
    try {
        const scoreFn = source === 'vertex' ? vertexRankScores : voyageRerankScores;
        const scores = await scoreFn(String(query).slice(-2000), top.map(r => String(r.item.display || '').slice(0, 1500)), ctl.signal);
        const max = Math.max(...scores, 1e-9);
        top.forEach((r, i) => { r.relevance = scores[i] / max; r.score = rescore(r.item, r.relevance); });
        const floor = Math.min(...top.map(r => r.score));
        // Candidates below the reranked ones stay below them.
        for (const r of ranked.slice(RERANK_TOP)) r.score = Math.min(r.score, floor - 1e-6);
        ranked.sort((a, b) => b.score - a.score);
        return source;
    } catch (err) {
        console.warn(LOG_PREFIX, 'rerank skipped', err?.message || err);
        return false;
    } finally {
        clearTimeout(timer);
    }
}
