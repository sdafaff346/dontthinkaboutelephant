// ---------------------------------------------------------------- foreshadowing tracker ("복선")
// Setups the story may pay off later. The summarizer adds and resolves them; open ones
// are kept in front of the AI so they are not forgotten.

const HOOK_KINDS = { hint: '암시', mystery: '수수께끼', promise: '약속·위협', object: '심어 둔 물건', secret: '숨긴 비밀' };

function hooksFormat() {
    return `
<hooks>
[JSON array of foreshadowing operations; [] if nothing changed]
</hooks>

Foreshadowing operations (open setups are listed in <open_hooks>):
{"op":"add","kind":"hint|mystery|promise|object|secret","text":"<the setup in one or two self-contained sentences, naming the characters>","keywords":["..."],"importance":<1-5>}
{"op":"resolve","id":"<the number from <open_hooks>, like H2>","how":"<how it was paid off or explained>"}
${getPrompt('hooks')}
`;
}

function openHooks(memory) {
    return (memory?.hooks || []).filter(h => h.status !== 'resolved');
}

// The open hooks shown to the summary model, numbered H1, H2... Small models mistype long ids,
// so the model answers with these short numbers and applyHookOps maps them back.
function shownHooks(memory, limit = 30) {
    return openHooks(memory).slice(-limit);
}

function openHooksText(memory, limit = 30) {
    return shownHooks(memory, limit)
        .map((h, i) => `[H${i + 1}] (${h.kind || 'hint'}, ${h.from >= 0 ? `set up at #${h.from}` : 'set up earlier'}) ${h.text}`)
        .join('\n');
}

// How much two short texts share, by two-character pieces (0 to 1).
function textOverlap(a, b) {
    const grams = (t) => { const x = String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); const g = new Set(); for (let i = 0; i < x.length - 1; i++) g.add(x.slice(i, i + 2)); return g; };
    const A = grams(a), B = grams(b);
    if (!A.size || !B.size) return 0;
    let both = 0;
    for (const g of A) if (B.has(g)) both++;
    return (2 * both) / (A.size + B.size);
}

// sameWave: hooks added by stretches summarized at the same time, which this answer did not see.
// A new hook that says much the same as one of them is left out (v2.8.2).
function applyHookOps(memory, ops, batch, shownThen = null, { sameWave = null } = {}) {
    if (!Array.isArray(ops)) return 0;
    memory.hooks = memory.hooks || [];
    // H-numbers mean the list the model was shown. When several stretches were summarized at
    // once, an earlier answer may have changed the list since.
    const shown = shownThen || shownHooks(memory);
    const hookById = (raw) => {
        const id = String(raw || '').trim().replace(/^\[|\]$/g, '');
        const k = id.match(/^H(\d+)$/i);
        return k ? shown[Number(k[1]) - 1] : memory.hooks.find(x => x.id === id);
    };
    let n = 0;
    for (const op of ops) {
        if (!op || typeof op !== 'object') continue;
        const kind = String(op.op || '').toLowerCase();
        if (kind === 'add') {
            const text = String(op.text || '').trim();
            if (!text || memory.hooks.some(h => normQuote(h.text) === normQuote(text))) continue;
            if (sameWave?.some(h => textOverlap(h.text, text) >= 0.45)) continue;
            memory.hooks.push({
                id: newId(),
                kind: HOOK_KINDS[op.kind] ? op.kind : 'hint',
                text: text.slice(0, 400),
                keywords: toList(op.keywords),
                importance: clampInt(op.importance, 1, 5, 3),
                from: batch.from,
                status: 'open',
                how: '',
                resolvedAt: null,
            });
            n++;
        } else if (kind === 'resolve') {
            const h = hookById(op.id);
            if (!h || h.status === 'resolved') continue;
            h.status = 'resolved';
            h.how = String(op.how || '').trim().slice(0, 300);
            h.resolvedAt = batch.to;
            n++;
        }
    }
    return n;
}

function hooksMemoryText(memory) {
    const open = openHooks(memory)
        .slice()
        .sort((a, b) => (b.importance - a.importance) || (b.from - a.from))
        .slice(0, 8);
    if (!open.length) return '';
    return `[Setups not yet paid off: keep them consistent and remember them; pay one off only when it fits the scene naturally, never several at once]\n${open.map(h => `- ${h.text}`).join('\n')}`;
}

// ---------------------------------------------------------------- starred messages ("중요 장면")

function isStarred(msg) {
    return !!msg?.extra?.lm_star;
}

function batchHasStar(batch) {
    const { chat } = ctx();
    return (batch?.indices || []).some(i => isStarred(chat[i]));
}

function markStarredNode(node, batch) {
    if (!batchHasStar(batch)) return;
    node.starred = true;
    node.importance = Math.max(node.importance || 3, 4);
}

async function toggleStar(id) {
    if (!hasChat()) return;
    const c = ctx();
    const msg = c.chat[id];
    if (!msg) return;
    msg.extra = msg.extra || {};
    const on = !msg.extra.lm_star;
    if (on) msg.extra.lm_star = true;
    else delete msg.extra.lm_star;
    const memory = getMemory(false);
    const owner = msg.extra.lm_owner;
    let note = '중요 장면으로 표시했어요. 요약할 때 자세히 남기고, 정리할 때 줄이지 않아요.';
    if (on && memory && owner) {
        const node = owner !== SAGA_OWNER ? memory.timeline.find(n => n.id === owner) : null;
        if (node) {
            // Already summarized: protect the memory that holds this message from now on.
            node.starred = true;
            node.importance = Math.max(node.importance || 3, 4);
            refreshInjection();
            note = '중요 장면으로 표시했어요. 이 장면이 든 요약은 이제부터 줄이지 않고, 회상할 때 원문을 먼저 꺼내 와요.';
        } else {
            note = '중요 장면으로 표시했어요. 이미 지금까지의 이야기로 합쳐진 장면이라 요약은 그대로지만, 회상할 때 이 원문을 먼저 꺼내 와요.';
        }
    }
    await persistChat();
    decorateMessage(id);
    toastr.success(on ? note : '중요 표시를 지웠어요.', APP_NAME, { timeOut: 4000 });
}

// ---------------------------------------------------------------- cost estimate ("비용 예측")

function estimateCompress(batches) {
    const s = getSettings();
    const memory = getMemory(false) || emptyMemory();
    const system = estTokens(summarySystemPrompt());
    const context = estTokens(summaryUserPrompt(memory, { from: 0, to: 0, lines: [], indices: [] }));
    const lore = s.loreEnabled ? Math.round(s.loreTokenBudget * 0.5) : 0;
    const ratio = { concise: 0.06, standard: 0.1, detailed: 0.15 }[s.detail] ?? 0.1;
    const verify = VERIFY_MODEL_MODES.has(s.verifySummaries) ? s.verifySummaries : 'off';
    let input = 0;
    let output = 0;
    let calls = 0;
    let growth = 0;
    for (const b of batches) {
        const tokens = b.tokens || estTokens(b.lines.join('\n'));
        const out = Math.min(s.maxOutputTokens, Math.round(tokens * ratio + 250
            + (s.eventsEnabled ? tokens * 0.04 : 0) + (s.voiceEnabled ? 120 : 0) + (s.hooksEnabled ? 60 : 0)));
        input += system + context + lore + growth + tokens;
        output += out;
        calls++;
        if (verify !== 'off') {
            input += 500 + tokens + out;
            output += 250;
            calls++;
        }
        // Ledger, cast and recent episodes grow as the story is remembered.
        growth = Math.min(growth + Math.round(out * 0.25), 6000);
    }
    if (s.autoCompact) {
        const episodes = memory.timeline.filter(n => n.tier === 'episode').length + batches.length;
        const chapters = Math.max(0, Math.ceil((episodes - s.maxEpisodes) / Math.max(2, s.chapterSize)));
        calls += chapters;
        input += chapters * (system + Math.round(1500 * s.chapterSize));
        output += chapters * 900;
    }
    // In "fix" mode a summary with mistakes is written and checked once more.
    const maybeMore = verify === 'fix' ? batches.length * 2 : 0;
    return { batches: batches.length, calls, maybeMore, input, output };
}

function fmtTokens(n) {
    if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
    if (n >= 1e4) return `${Math.round(n / 1e3)}K`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return String(Math.round(n));
}

function estimateText(est) {
    return `API 약 ${est.calls}번${est.maybeMore ? ` (틀린 곳이 있으면 최대 ${est.maybeMore}번 더)` : ''} · 입력 약 ${fmtTokens(est.input)} 토큰 · 출력 약 ${fmtTokens(est.output)} 토큰`;
}

function estimateRemaining() {
    if (!hasChat()) return null;
    const { start, end, count } = unsummarizedRange();
    if (count <= 0) return { ...estimateCompress([]), start, end, count: 0 };
    return { ...estimateCompress(planBatches(start, end)), start, end, count };
}

