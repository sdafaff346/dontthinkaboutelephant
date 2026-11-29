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

function applyHookOps(memory, ops, batch, shownThen = null) {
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

// ---------------------------------------------------------------- summary verification ("요약 검수")

const VERIFY_MODES = { off: '끄기', flag: '틀린 곳만 표시', fix: '틀리면 고쳐서 다시 요약' };

// Rebuilds the transcript lines of a stored memory from the messages it owns.
function nodeBatch(node) {
    if (!node || node.from < 0) return null;
    const { chat } = ctx();
    const indices = [];
    chat.forEach((m, i) => { if (m?.extra?.lm_owner === node.id) indices.push(i); });
    const kept = indices.filter(i => !isQrMessage(chat[i])).filter(i => chat[i]?.extra?.lm_hidden || isSummarizable(chat[i]) || (node.includeHidden && String(chat[i]?.mes ?? '').trim()));
    if (!kept.length) return null;
    return { from: indices[0], to: indices[indices.length - 1], lines: kept.map(i => messageLine(chat[i], i)), indices, tokens: 0 };
}

async function verifySummary(node, batch) {
    const system = `${getPrompt('verify')}

Reply with exactly this block and nothing else:
<issues>
[JSON array; [] if the summary is faithful. Each item: {"problem":"<what the summary gets wrong or leaves out, in Korean>","fix":"<what the transcript actually shows, in Korean>","msg":<message number or null>}]
</issues>`;
    const user = [
        `<transcript messages="#${batch.from}-#${batch.to}">\n${batch.lines.join('\n\n')}\n</transcript>`,
        `<summary>\ntitle: ${node.title}\nwhen: ${node.when || ''}\n${node.text}\n</summary>`,
        'Check the summary against the transcript now.',
    ].join('\n\n');
    const out = await callModel(system, user, { task: 'check', expectTag: 'issues', retries: 1 });
    const list = parseJsonLenient(extractTag(out, 'issues') || '[]');
    if (!Array.isArray(list)) return [];
    return list
        .filter(x => x && typeof x === 'object' && String(x.problem || '').trim())
        .slice(0, 8)
        .map(x => ({
            problem: String(x.problem).trim().slice(0, 300),
            fix: String(x.fix || '').trim().slice(0, 300),
            msg: Number.isInteger(Number(x.msg)) && x.msg !== null && x.msg !== '' ? Number(x.msg) : null,
        }));
}

function reviewerNotes(issues) {
    return issues.map(x => `- ${x.problem}${x.fix ? ` -> ${x.fix}` : ''}${x.msg !== null ? ` (#${x.msg})` : ''}`).join('\n');
}

// Runs after a batch is summarized. Never fails the compression: a broken check only logs.
async function verifyAfterSummary(memory, batch, summary) {
    const mode = getSettings().verifySummaries;
    if (mode === 'off' || !VERIFY_MODES[mode] || summary.node.blocked) return summary;
    try {
        setProgress(`요약 검수 중 (#${batch.from}~#${batch.to})`);
        let issues = await verifySummary(summary.node, batch);
        if (issues.length && mode === 'fix') {
            logActivity('compress', `#${batch.from}~#${batch.to} 요약에서 틀린 곳 ${issues.length}개를 찾아 고쳐 쓰는 중`, 'warn');
            setProgress(`지적받은 곳을 고쳐서 다시 요약 중 (#${batch.from}~#${batch.to})`);
            const fixed = await summarizeBatch(memory, { ...batch, notes: reviewerNotes(issues) });
            if (!fixed.node.blocked) {
                summary = fixed;
                setProgress(`고친 요약 검수 중 (#${batch.from}~#${batch.to})`);
                issues = await verifySummary(summary.node, batch);
                summary.node.fixed = true;
            }
        }
        summary.node.review = issues.length ? issues : null;
        summary.node.verified = true;
        if (issues.length) logActivity('compress', `#${batch.from}~#${batch.to} 요약에 검토할 곳 ${issues.length}개`, 'warn');
    } catch (err) {
        if (String(err?.message) === 'aborted') throw err;
        console.warn(LOG_PREFIX, 'verify failed', err);
        logActivity('compress', `요약 검수를 건너뛰었어요 · ${errorDetail(err)}`, 'warn');
    }
    return summary;
}

async function runVerify({ nodeIds = null, last = 3 } = {}) {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    const memory = getMemory(false);
    const pool = (memory?.timeline || []).filter(n => n.from >= 0 && !n.blocked);
    const nodes = nodeIds ? pool.filter(n => nodeIds.includes(n.id)) : pool.filter(n => n.tier === 'episode').slice(-last);
    const work = nodes.map(n => ({ node: n, batch: nodeBatch(n) })).filter(x => x.batch);
    if (!work.length) return toastr.info('검수할 요약이 없어요. 원본 메시지가 남아 있는 에피소드만 검수할 수 있어요.');
    const chatId = ctx().getCurrentChatId();
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    let found = 0;
    let done = 0;
    try {
        for (const { node, batch } of work) {
            if (abortController.signal.aborted || !stillSameChat(chatId)) break;
            setProgress(`요약 검수 중 ${done + 1}/${work.length} (#${batch.from}~#${batch.to})`);
            const issues = await verifySummary(node, batch);
            node.review = issues.length ? issues : null;
            node.verified = true;
            found += issues.length;
            done++;
        }
        if (done && stillSameChat(chatId)) await ctx().saveMetadata();
        if (done) {
            const msg = found ? `${done}개 요약을 검수했어요. 검토할 곳 ${found}개를 표시해 뒀어요.` : `${done}개 요약을 검수했어요. 원본과 어긋난 곳이 없어요.`;
            (found ? toastr.warning : toastr.success)(msg, APP_NAME);
            logActivity('compress', msg, found ? 'warn' : 'ok');
        }
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info('중지했습니다.');
        else reportError('요약 검수 실패', err);
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        updateStatus();
    }
    return found;
}

// Returns 'resum', 'ok' or null.
async function showReview(node) {
    const c = ctx();
    const root = document.createElement('div');
    const canResum = node.from >= 0;
    root.innerHTML = `
<div class="lm-root lm-review-pop">
  <h3>${icon('alert')}검토할 곳 ${node.review.length}개</h3>
  <p class="lm-hint">“${esc(node.title)}” 요약을 원본(#${node.from}~#${node.to})과 대조했어요.</p>
  <ol class="lm-review-list">${node.review.map(x => `<li><p>${esc(x.problem)}</p>${x.fix ? `<p class="lm-review-fix">원본: ${esc(x.fix)}</p>` : ''}${x.msg !== null ? `<span class="lm-range">#${x.msg}</span>` : ''}</li>`).join('')}</ol>
  <div class="lm-review-actions">
    ${canResum ? `<button type="button" class="menu_button lm-btn lm-btn-primary" data-act="resum">${icon('rotate')}<span>지적한 곳 반영해서 다시 요약</span></button>` : ''}
    <button type="button" class="menu_button lm-btn" data-act="ok">${icon('check')}<span>괜찮아요, 표시 지우기</span></button>
  </div>
</div>`;
    applyThemeMode(root.firstElementChild);
    let action = null;
    const popup = new c.Popup(root, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: false, allowVerticalScrolling: true, leftAlign: true });
    root.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-act]');
        if (!btn) return;
        action = btn.dataset.act;
        popup.completeAffirmative();
    });
    await popup.show();
    return action;
}

// ---------------------------------------------------------------- cost estimate ("비용 예측")

function estimateCompress(batches) {
    const s = getSettings();
    const memory = getMemory(false) || emptyMemory();
    const system = estTokens(summarySystemPrompt());
    const context = estTokens(summaryUserPrompt(memory, { from: 0, to: 0, lines: [], indices: [] }));
    const lore = s.loreEnabled ? Math.round(s.loreTokenBudget * 0.5) : 0;
    const ratio = { concise: 0.06, standard: 0.1, detailed: 0.15 }[s.detail] ?? 0.1;
    const verify = s.verifySummaries === 'fix' || s.verifySummaries === 'flag' ? s.verifySummaries : 'off';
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

