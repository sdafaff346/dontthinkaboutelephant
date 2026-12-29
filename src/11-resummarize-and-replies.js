// ---------------------------------------------------------------- re-summarize one memory

// ---------------------------------------------------------------- gaps: summarized parts with no memory
// Compress only continues after the cursor. Deleting a memory in the middle (#22-#39 of
// #0-#61) shows its originals again but leaves the cursor at #61, so nothing ever summarized
// that part again and there was no button for it. A gap is a run of story messages before the
// cursor that no memory covers.
function summaryGaps(memory) {
    const { chat } = ctx();
    if (!memory || memory.cursor < 0) return [];
    const start = memory.saga.text && memory.saga.coversTo >= 0 ? memory.saga.coversTo + 1 : 0;
    const end = Math.min(memory.cursor, chat.length - 1);
    const gaps = [];
    let cur = null;
    // v2.8.28: before v2.8.27 a summary could be lost while its messages kept its mark. Such a mark
    // stands for nothing, unless another summary covers that message.
    const live = new Set([SAGA_OWNER, ...memory.timeline.map(n => n.id)]);
    const covered = (i) => memory.timeline.some(n => n.from >= 0 && n.from <= i && i <= n.to);
    for (let i = start; i <= end; i++) {
        const m = chat[i];
        const owner = m?.extra?.lm_owner;
        if (owner && (live.has(owner) || covered(i))) {
            if (cur) gaps.push(cur);
            cur = null;
            continue;
        }
        const story = m && !isQrMessage(m) && String(m.mes ?? '').trim() && (isSummarizable(m) || m.extra?.lm_hidden);
        if (!story) continue;
        if (!cur) cur = { from: i, to: i, count: 0 };
        cur.to = i;
        cur.count++;
    }
    if (cur) gaps.push(cur);
    return gaps;
}

function gapLabel(gaps) {
    return gaps.map(g => `#${g.from}~#${g.to}`).join(', ');
}

// Summarizes the gaps and puts each new episode in story order. Ledger, foreshadowing and voice
// updates are left out: they would overwrite what the story has moved on to since.
// Memories in story order with a card for each gap where it belongs.
function timelineCards(memory) {
    const gaps = summaryGaps(memory);
    if (!gaps.length) return memory.timeline.map(nodeCard).join('');
    const items = [
        ...memory.timeline.map(n => ({ from: n.from, html: nodeCard(n) })),
        ...gaps.map(g => ({ from: g.from, html: `<div class="lm-gap-card" data-gap-from="${g.from}" data-gap-to="${g.to}">${icon('alert')}<div class="lm-gap-text"><b>#${g.from}~#${g.to} 요약 없음</b><span>이 구간은 요약한 기억이 없어요. 다시 요약하면 이 자리에 들어가요.</span></div><button type="button" class="lm-chipbtn lm-fill-gap">${icon('sparkle')}<span>다시 요약</span></button></div>` })),
    ];
    // Stable: a memory and a gap never share a start.
    return items.sort((a, b) => a.from - b.from).map(x => x.html).join('');
}

async function runFillGaps({ asked = false } = {}) {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const memory = getMemory(false);
    const gaps = summaryGaps(memory);
    if (!gaps.length) return toastr.info('요약이 빠진 구간이 없어요.');
    const chatId = ctx().getCurrentChatId();
    if (!asked) {
        const ok = await lmConfirm('빈 구간 다시 요약',
            `요약이 빠진 구간이 있어요: ${gapLabel(gaps)}.<br><br>지금 다시 요약할까요? 요약한 뒤 원본은 다른 구간처럼 숨겨요. 되돌리기로 되돌릴 수 있어요.`);
        if (!ok || blockedAfterAsk(chatId)) return;
        if (JSON.stringify(summaryGaps(memory)) !== JSON.stringify(gaps)) return toastr.info('창이 열려 있는 동안 기억이 바뀌었어요. 한 번 더 눌러 주세요.', APP_NAME);
    }
    const s = getSettings();
    const { chat } = ctx();
    const batches = gaps.flatMap(g => planBatches(g.from, g.to));
    if (!batches.length) return toastr.info('요약할 내용이 없어요.');
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    const undoMark = beginUndoGroup(memory);
    let added = 0;
    let saved = 0;
    try {
        for (const batch of batches) {
            if (abortController.signal.aborted || !stillSameChat(chatId)) break;
            setProgress(`빈 구간 요약 중 ${added + 1}/${batches.length} (#${batch.from}~#${batch.to})`);
            let summary = await summarizeBatch(memory, batch);
            summary = await verifyAfterSummary(memory, batch, summary);
            if (!stillSameChat(chatId) || getMemory(false) !== memory) break;
            if (batchMoved(batch)) { noteBatchMoved(); break; }
            const { node, events, changes } = summary;
            markStarredNode(node, batch);
            pushHistory(memory, `빈 구간 요약 #${batch.from}-#${batch.to}`);
            const episodeId = newId();
            addEvents(memory, events, batch, episodeId);
            addShifts(memory, changes, batch, episodeId);
            const fresh = {
                id: episodeId, tier: 'episode', from: batch.from, to: batch.to,
                title: node.title, when: node.when || '', text: node.text,
                importance: node.importance, keywords: node.keywords,
                pinned: false, condensed: 0, includeHidden: false,
                stale: !!node.stale, starred: !!node.starred, review: node.review || null, verified: node.verified || false,
                msgCount: batch.to - batch.from + 1,
                shiftScan: !!s.changesEnabled,
                ...(s.keepFun ? { fun: 1 } : {}),
            };
            const at = memory.timeline.findIndex(n => n.from > batch.from);
            if (at < 0) memory.timeline.push(fresh); else memory.timeline.splice(at, 0, fresh);
            tagMessages(rangeIndices(batch.from, batch.to), episodeId);
            if (s.hideSummarized) {
                const toHide = batch.indices.filter(i => !chat[i]?.is_system);
                setHidden(toHide, true);
                for (const i of toHide) {
                    memory.hiddenRanges = addRange(memory.hiddenRanges, i, i);
                    chat[i].extra.lm_hidden = true;
                }
            }
            memory.rev = (memory.rev || 0) + 1;
            if (node.cutOff) toastr.warning(cutOffText(1), APP_NAME, { timeOut: 12000 });
            added++;
        }
        if (added && stillSameChat(chatId)) {
            await persistChat();
            saved = added;
            const left = summaryGaps(memory);
            toastr.success(`빈 구간을 에피소드 ${added}개로 채웠어요.${left.length ? ` 남은 구간: ${gapLabel(left)}` : ''}`, APP_NAME);
            logActivity('compress', `빈 구간 요약: 에피소드 ${added}개`);
            notifyWorkDone(`빈 구간 요약이 끝났어요 · 에피소드 ${added}개`);
            syncAfter();
        }
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info('중지했습니다.');
        else reportError('빈 구간 요약 실패', err);
    } finally {
        endUndoGroup(stillSameChat(chatId) ? getMemory(false) : null, undoMark, added ? `빈 구간 요약 (${added}개)` : '');
        // v2.8.27: stopped or failed part way: the gaps filled before that are kept as well.
        if (added > saved && stillSameChat(chatId)) {
            try { await persistChat(); } catch (err) { console.warn(LOG_PREFIX, 'gap save failed', err); }
        }
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        refreshInjection();
        updateStatus();
    }
}

// The messages a summary covers, as they are in the chat now. null when none can be read.
function resummaryBatch(node, notes = '') {
    if (!node || node.from < 0) return null;
    const { chat } = ctx();
    const indices = [];
    chat.forEach((m, i) => { if (m?.extra?.lm_owner === node.id) indices.push(i); });
    const used = indices.filter(i => !isQrMessage(chat[i])).filter(i => chat[i]?.extra?.lm_hidden || isSummarizable(chat[i]) || (node.includeHidden && String(chat[i]?.mes ?? '').trim()));
    const lines = used.map(i => messageLine(chat[i], i, { thoughts: true }));
    if (!lines.length) return null;
    const batch = { from: indices[0], to: indices[indices.length - 1], lines, indices: used, notes }; // one number per line
    Object.defineProperty(batch, 'owned', { value: indices.length, enumerable: false });
    return rememberMessages(batch);
}

// Writes one summary again and puts it in place. 'ok', or why nothing was changed: 'chat' (another
// chat is open), 'moved' (messages were deleted meanwhile), 'cut' (half an answer). The caller
// holds the busy flag and saves.
async function resummarizeCore(memory, node, batch, chatId) {
    const { notes, lines } = batch;
    const s = getSettings();
    // v2.8.7: only the newest memory may update the fact sheet, scene and foreshadowing. An older
    // stretch describes how things were back then (strangers, the first place they met), and
    // writing that over the present turned a married couple back into strangers. This is what
    // filling a gap already did.
    const newest = !memory.timeline.some(n => n !== node && n.from > node.from);
    const unseen = newest ? unshownLedgerKeys(memory, lines.join('\n')) : null;
    if (unseen) for (const e of memory.ledger.entries) if ((e.updatedAt ?? -1) > batch.to) unseen.add(ledgerKey(e.cat, e.key));
    let summary = await summarizeBatch(memory, batch);
    // A summary written again because of a check is checked again, so the user sees whether it helped.
    const vmode = verifyMode();
    if (!summary.node.blocked && (notes || VERIFY_MODEL_MODES.has(vmode))) {
        summary = await verifyAfterSummary(memory, { ...batch, notes: '' }, summary, { mode: vmode === 'patch' ? 'patch' : 'flag' });
    } else if (!summary.node.blocked && vmode === 'local') {
        // The default quick check (no API) runs here too, so a summary written again does not
        // fall back to "not checked" while every other one shows "quick check".
        summary = await verifyAfterSummary(memory, { ...batch, notes: '' }, summary, { mode: 'local' });
    }
    const { node: fresh, ops, events, hooks, changes } = summary;
    if (!stillSameChat(chatId)) return 'chat';
    if (batchMoved(batch) || !memory.timeline.includes(node)) return 'moved';
    // v2.8.30: half an answer does not replace the summary there is.
    if (fresh.cutOff) return 'cut';
    markStarredNode(fresh, batch);
    pushHistory(memory, `다시 요약 #${batch.from}-#${batch.to}`);
    Object.assign(node, {
        title: fresh.title,
        when: fresh.when || node.when || '',
        text: fresh.text,
        keywords: fresh.keywords,
        importance: fresh.importance,
        stale: !!fresh.stale,
        condensed: 0,
        from: batch.from,
        to: batch.to,
        msgCount: batch.owned,
        starred: !!fresh.starred || !!node.starred,
        review: fresh.review || null,
        verified: fresh.verified || false,
        fixedCount: fresh.fixedCount || 0,
        waved: [],
        fun: s.keepFun ? 1 : 0,
    });
    memory.events = memory.events.filter(e => e.episodeId !== node.id);
    memory.shifts = (memory.shifts || []).filter(x => x.episodeId !== node.id);
    const ledgerBefore = ledgerSnapshot(memory, Array.isArray(ops) ? ops : []);
    const hooksBefore = hookStates(memory);
    if (newest && getSettings().hooksEnabled) applyHookOps(memory, hooks, batch);
    addEvents(memory, events, batch, node.id);
    addShifts(memory, changes, batch, node.id);
    if (newest) {
        // A scene noted after this stretch (the light memo) is newer than it: keep that one.
        const sceneNewer = (memory.ledger.scene?.at ?? -1) > batch.to;
        const own = (Array.isArray(ops) ? ops : []).filter(op => !(sceneNewer && op && typeof op === 'object' && ledgerOpKind(op) === 'scene'));
        applyLedgerOps(memory, own, batch.to, { unseen });
        recordSummaryTurn(memory, node.id, batch.to, ops, ledgerBefore, hooksBefore);
    }
    return 'ok';
}

async function resummarizeNode(nodeId, { notes = '' } = {}) {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    const s = getSettings();
    const memory = getMemory(false);
    const node = memory?.timeline.find(n => n.id === nodeId);
    if (!node || node.from < 0) return toastr.warning('원본 메시지가 없어서 다시 요약할 수 없어요.');
    const batch = resummaryBatch(node, notes);
    if (!batch) return toastr.warning('원본 메시지를 찾지 못했어요.');
    if (estTokens(batch.lines.join('\n')) > s.batchTokens) {
        return toastr.warning('이 구간은 한 번에 다시 요약하기엔 길어요. 설정의 "한 구간 최대 토큰"을 늘려주세요.');
    }
    const chatId = ctx().getCurrentChatId();
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    setProgress(`다시 요약 중 (#${batch.from}~#${batch.to})`);
    try {
        const result = await resummarizeCore(memory, node, batch, chatId);
        if (result === 'chat') return;
        if (result === 'moved') return noteBatchMoved();
        // v2.8.30: half an answer does not replace the summary there is.
        if (result === 'cut') {
            toastr.warning('모델의 답이 나눠서 물어도 중간에 잘려서 지금 요약을 그대로 뒀어요. 설정 → 요약 → 고급 설정의 "응답 최대 토큰"을 늘린 뒤 다시 해 주세요.', APP_NAME, { timeOut: 12000 });
            return;
        }
        await ctx().saveMetadata();
        toastr.success('다시 요약했어요.');
        notifyWorkDone('다시 요약이 끝났어요.');
        syncAfter();
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info('중지했습니다.');
        else reportError('다시 요약 실패', err);
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        refreshInjection();
        updateStatus();
    }
}

// ---------------------------------------------------------------- after each reply: contradiction check + live state

let turnBusy = false;
let turnStartedAt = 0;
// Lets a new reply cut the answer check of the previous one short (see onGenerationStarted).
let turnController = null;
let pendingTurn = null;

// Runs the answer check that had to wait for a summary job, if that reply is still there.
function runPendingTurn() {
    if (pendingTurn === null || turnBusy || busy) return;
    const next = pendingTurn;
    pendingTurn = null;
    setTimeout(() => { if (!busy && ctx().chat[next]) afterTurn(next); }, 0);
}
const TURN_TIMEOUT_MS = 120000;
const CHECK_SWIPE = 1002;
const CHECK_CLEAR = 1003;
const CHECK_EDIT = 1004;
// Warnings put on hold while the user edits the reply ("직접 수정"). Kept in memory only, so a
// reload never leaves a warning hidden. msg -> { mes, state: 'editing' | 'rechecking' }
const heldChecks = new WeakMap();

// Story replies after message `index`, up to and including `upTo`.
function repliesSince(index, upTo = ctx().chat.length - 1) {
    const chat = ctx().chat || [];
    let n = 0;
    for (let i = Math.max(0, index + 1); i <= upTo && i < chat.length; i++) {
        const m = chat[i];
        if (m && !m.is_user && !m.is_system && !isQrMessage(m)) n++;
    }
    return n;
}

function afterTurnSystemPrompt(doCheck, doState, doVoice = false, medium = 'inperson', since = -1) {
    const parts = ['You review one new reply of an ongoing interactive story against its established memory.', ''];
    parts.push('Reply with only these blocks:');
    if (doCheck) {
        parts.push(`
<issues>
[JSON array; [] if none]
</issues>
Each issue: {"quote":"<short exact quote from the new reply>","evidence":"<short exact quote from the context that states the conflicting latest fact>","source":"<message number like #123, or memory, or cast>","problem":"<what it contradicts and what the established fact is>"}
How to judge (these rules always apply):
- The new reply continues directly from the last of the recent messages. Facts change as the story goes on, and the newest information wins: recent messages > established memory > related earlier moments. The memory only covers the story up to the message number it states and may be out of date.
- Before reporting anything, look through ALL recent messages for something that changes, explains or sets up what the new reply says (a move, a new item, a healed wound, a changed relationship, a time skip). If you find it, it is not a contradiction.
- Never report something only because the memory does not mention it, or because an older summary said otherwise while the recent messages moved on.
- If part of the story after the memory is not shown to you, do not report a conflict with the memory that those messages could have changed.
- When in doubt, do not report. A false warning is worse than a missed one.
${MEDIUM_CHECK_EN[medium] ? `- ${MEDIUM_CHECK_EN[medium]}\n` : ''}${getPrompt('check')}${doVoice ? `
${getPrompt('voiceCheck')}` : ''}`);
    }
    if (doState) {
        parts.push(`
<ledger>
[JSON array of updates; [] if nothing changed]
</ledger>
Update the established memory for everything that happened ${since >= 0 ? `after message #${since} (the recent messages after it and the new reply)` : 'in the new reply'}: where people are now, who is present, items that changed hands, promises made or kept, secrets someone learned. Finished events go into closed threads so they are not started again. Always include one scene op for the situation at the end of the new reply (time, place, who is present, mood), even when nothing about it changed; a phone call or messages count as their own place and time.
Allowed operations: {"op":"scene","time":"...","place":"...","present":"...","mood":"..."}, {"op":"set","cat":"character|relation|thread|item|fact","key":"...","value":"<complete updated fact>","importance":1-5,"knownBy":["names, for secrets"]}, {"op":"learn","cat":"...","key":"<key of a secret in the memory>","who":["<everyone who found it out>"]}, {"op":"close","cat":"thread","key":"..."}.${getSettings().lockerEnabled ? ' An item that changed hands or was used up also gets "holder":"<who has it now>","prev":"<who had it>","how":"<gift|bought|found|stolen|lent|returned|took|lost|used|broken>" and "gone":true when it no longer exists.' : ''} Reuse existing keys exactly. Go through every entry marked "known only by" and send a learn op when someone else was told it or saw it. ${unlinkedNote(getMemory(false), 'send {"op":"same","name":"<name in the notes>","also":"<scene name>"}.')} Keep it minimal. ${languageRule()}`);
    }
    return parts.join('\n');
}

async function afterTurn(messageId, { recheck = false } = {}) {
    const s = getSettings();
    // A recheck after the user edited a flagged reply only checks; it does not update the fact sheet again.
    const doCheck = recheck || s.checkContradictions;
    // The scene notes only need to keep up with the story, not follow every reply: update them
    // once every few replies (one call for several), and sooner when a check runs anyway.
    const memNow = getMemory(false);
    const every = Math.max(1, Number(s.liveEvery) || 1);
    const sinceState = memNow ? repliesSince(memoAt(memNow), messageId) : 0;
    const doState = !recheck && s.liveStateUpdate && !!memNow && memNow.cursor >= 0 && !bgRunningFor()
        // v2.8.32: newer replies have been noted already; an older one must not write over them.
        && messageId >= memoAt(memNow) && (every <= 1 || doCheck || sinceState >= every);
    // A request that never came back used to leave the check "running" forever, so no later
    // reply was ever checked. Give up on it after the timeout.
    if (turnBusy && Date.now() - turnStartedAt > TURN_TIMEOUT_MS + 10000) turnBusy = false;
    if (turnBusy) {
        if (recheck) return false;
        // Check the newest reply once the current check finishes instead of skipping it.
        pendingTurn = messageId;
        return;
    }
    if (!memoryOn() || (!doCheck && !doState) || !hasChat()) return;
    // One model job at a time: while a summary job runs, check this reply when it is done.
    if (busy && !recheck) {
        pendingTurn = messageId;
        return;
    }
    if (externalTestRunning()) return noteExternalTest();
    const memory = getMemory(false);
    if (!memory) return;
    const doVoice = doCheck && s.voiceEnabled && s.checkCharacter && memory.cast.some(m => m.core || m.speech);
    const { chat } = ctx();
    const msg = chat[messageId];
    if (!msg || msg.is_user || msg.is_system || isQrMessage(msg)) return;
    const chatId = ctx().getCurrentChatId();
    // Swipes share one message object. Remember which swipe (and text) is being checked, so a
    // result that arrives after the user swiped to another reply is not pinned on that reply.
    const startSwipe = msg.swipe_id ?? 0;
    const startMes = msg.mes;
    const moved = () => (msg.swipe_id ?? 0) !== startSwipe || msg.mes !== startMes;
    turnBusy = true;
    turnController = new AbortController();
    const turnSignal = turnController.signal;
    turnStartedAt = Date.now();
    renderLive();
    const turnNotes = [];
    let turnLevel = 'ok';
    try {
        // Everything after the memory's cursor is what the chat model sees in full ("최근 원본"),
        // and it is newer than the memory. Showing only the last few turns made the check judge
        // the reply against an outdated summary, so show the whole gap (within a token budget),
        // plus a few earlier turns when the gap is short.
        const recent = [];
        let recentTokens = 0;
        let firstShown = messageId;
        // A memo alone only needs what happened since the last memo; it does not need the whole
        // stretch after the summary, the lorebook or a search.
        const memoOnly = doState && !doCheck;
        const gapStart = Math.max(0, (memoOnly ? memoAt(memory) : memory.cursor) + 1);
        const budget = memoOnly ? 4000 : Math.max(2000, Number(s.checkContextTokens) || 12000);
        let omittedFrom = -1;
        for (let i = messageId - 1; i >= 0; i--) {
            if (i < gapStart && recent.length >= (memoOnly ? 2 : 12)) break;
            if (!chat[i] || isQrMessage(chat[i]) || (chat[i].is_system && !chat[i].extra?.lm_hidden && i >= gapStart)) continue;
            if (i < gapStart && chat[i].is_system) continue;
            const line = messageLine(chat[i], i);
            const t = estTokens(line);
            if (recent.length && recentTokens + t > budget) {
                if (i >= gapStart) omittedFrom = i;
                break;
            }
            recent.unshift(line);
            recentTokens += t;
            firstShown = i;
        }
        const replyLine = messageLine(msg, messageId);
        const lore = memoOnly ? '' : await loreFor(`${recent.slice(-2).join('\n')}\n${replyLine}`, 1200);
        // Earlier moments related to the new reply, from the same search used for recall.
        let past = '';
        if (memory.cursor >= 0 && !memoOnly) {
            try {
                const { results } = await withTimeout(hybridRecall(memory, [replyLine.slice(0, 1200), recent.slice(-1)[0] || ''], { topK: 6, budget: 1500 }), s.queryTimeoutMs);
                past = results.map(({ item }) => `- [${rangeLabel(item.from ?? -2, item.to ?? item.from ?? -2)}] ${item.display.replace(/\n+/g, ' / ')}`).join('\n');
            } catch (err) {
                console.warn(LOG_PREFIX, 'check recall skipped', err);
            }
        }
        const sc = memory.ledger.scene || {};
        const scene = [sc.time && `time: ${sc.time}`, sc.place && `place: ${sc.place}`, sc.present && `present: ${sc.present}`].filter(Boolean).join(' | ');
        const card = doState ? cardReferenceText(`${recent.slice(-2).join('\n')}\n${replyLine}`) : '';
        // v2.8.7: a memo sees only part of a big fact sheet; what it did not see is merged, not replaced.
        const unseen = memoOnly ? unshownLedgerKeys(memory, `${recent.join('\n')}\n${replyLine}`) : null;
        const user = [
            frameText(memory.frame) && `<story_frame>\n${frameText(memory.frame)}\n</story_frame>`,
            lore && `<lorebook_reference>\n${lore}\n</lorebook_reference>`,
            // v2.8.4: the scene notes write to the ledger too, so they also get the card and the twist rule.
            doState && card && `<character_card>\nReference only: who the characters are, as the user wrote them.\n${card}\n</character_card>\nIf the new reply suddenly contradicts <character_card> about a character's background, habits, tastes, past or nature (for example by revealing that a trait the card lists was only an act or a lie), do not write it into the ledger as a fact.`,
            `<established_memory>\nSummary of the story up to message #${memory.cursor}. It is older than the recent messages below; where they differ, the recent messages are right.\n${scene ? `Last recorded scene: ${scene}\n\n` : ''}${(memoOnly ? ledgerText({ ...memory.ledger, entries: relevantLedgerEntries(memory, `${recent.join('\n')}\n${replyLine}`) }) : ledgerText(memory.ledger)) || '(empty)'}\n\n${timelineText(memory, { lastN: memoOnly ? 1 : 2 })}\n</established_memory>`,
            past && `<related_earlier_moments>\nOlder excerpts found by search, for background only. Anything later overrides them.\n${past}\n</related_earlier_moments>`,
            doVoice && `<cast>\n${castText(memory, { quotes: true })}\n</cast>`,
            recent.length && `<recent_messages>\nMessages #${firstShown}-#${messageId - 1}, right before the new reply, in order. ${omittedFrom >= 0 ? `Messages #${gapStart}-#${omittedFrom} (also after the memory) are not shown; do not report a conflict with the memory that they could explain. ` : 'Every message after the memory is included. '}These are the newest established facts, including small physical details (what someone holds, wears, drinks, where they stand).\n${recent.join('\n\n')}\n</recent_messages>`,
            `<new_reply>\n${replyLine}\n</new_reply>`,
        ].filter(Boolean).join('\n\n');
        const out = await withTimeout(callModel(afterTurnSystemPrompt(doCheck, doState, doVoice, storyMedium(memory.frame), doState ? memoAt(memory) : -1), user, { task: 'check', writesMemory: doState ? 'ledger' : false, retries: 0, signal: turnSignal }), TURN_TIMEOUT_MS);
        if (!stillSameChat(chatId) || ctx().chat[messageId] !== msg) return;
        if (doCheck) {
            let issues = (parseJsonLenient(extractTag(out, 'issues') || '') || [])
                .filter(i => i && typeof i === 'object' && String(i.problem || '').trim())
                .slice(0, 6)
                .map(i => ({ quote: String(i.quote || '').slice(0, 200), evidence: String(i.evidence || '').slice(0, 300), source: String(i.source || '').slice(0, 40), problem: String(i.problem).slice(0, 400) }));
            const found = issues.length;
            const { sure, unsure } = filterIssues(issues, user, replyLine);
            let filtered = [];
            let rechecked = false;
            issues = [...sure, ...unsure];
            if (issues.length && s.checkDoubleCheck) {
                try {
                    const res = await doubleCheckIssues(issues, user, turnSignal);
                    if (!stillSameChat(chatId) || ctx().chat[messageId] !== msg) return;
                    issues = res.kept;
                    filtered = res.dropped;
                    rechecked = true;
                } catch (err) {
                    if (turnSignal.aborted) throw err;
                    console.warn(LOG_PREFIX, 'double check skipped', err);
                }
            }
            const stats = { found, unverified: unsure.length, dropped: filtered.length, rechecked };
            const result = { issues, filtered, stats, at: Date.now(), swipe: startSwipe, hash: hashString(startMes), ...(recheck ? { edited: true } : {}) };
            if (moved()) {
                // The user swiped (or edited) while this ran: file the result under the swipe it
                // belongs to, quietly, and leave the reply on screen alone.
                const info = msg.swipe_info?.[startSwipe];
                if (!recheck && info && msg.swipes?.[startSwipe] === startMes) {
                    info.extra = info.extra || {};
                    info.extra.lm_check = result;
                    ctx().saveMetadataDebounced?.();
                }
                logActivity('check', `#${messageId} 점검하는 동안 다른 답변으로 바뀌어서, 결과는 원래 답변(${startSwipe + 1}번째)에만 남겼어요`);
                return;
            }
            msg.extra = msg.extra || {};
            msg.extra.lm_check = result;
            if (recheck) heldChecks.delete(msg);
            decorateMessage(messageId);
            ctx().saveMetadataDebounced ? ctx().saveMetadataDebounced() : await persistChat();
            if (recheck) {
                if (issues.length) toastr.warning(`수정한 답변에도 기억과 다른 부분이 ${issues.length}개 있어요. ⚠ 표시를 눌러 확인하세요.`, APP_NAME);
                else toastr.success('수정한 답변을 다시 점검했어요. 기억과 다른 부분이 없어요.', APP_NAME);
                turnNotes.push('수정 후 다시 점검');
            }
            // A new warning is shown by the ⚠ next to the reply name (and the activity log), not a pop-up.
            const ooc = issues.filter(i => i.problem.startsWith('[캐해]')).length;
            turnNotes.push(issues.length
                ? `#${messageId} 모순 ${issues.length - ooc}개${ooc ? ` · 캐해 어긋남 ${ooc}개` : ''}`
                : `#${messageId} 모순 없음${doVoice ? ' · 캐해 유지' : ''}`);
            // How the warnings were narrowed down, so users can tell if the check is too strict or too loose.
            if (found) {
                const steps = [
                    stats.unverified ? `근거 확인 안 됨 ${stats.unverified}개` : '',
                    rechecked ? `재확인에서 ${stats.dropped}개 걸러짐` : (s.checkDoubleCheck ? '재확인 실패(걸러내지 않음)' : '재확인 꺼짐'),
                ].filter(Boolean).join(' · ');
                turnNotes.push(`찾은 경고 ${found}개 → ${steps} → 최종 ${issues.length}개`);
            }
            if (issues.length) turnLevel = 'warn';
        }
        if (doState && !moved()) {
            // v2.8.7: read op and category names the way summaries do ("update", "characters").
            const sent = parseJsonLenient(extractTag(out, 'ledger') || '') || [];
            let linked = 0;
            for (const op of sent) if (op?.op === 'same' && linkSpelling(memory, op.name, op.also)) linked++;
            const ops = sent.filter(op => {
                if (!op || typeof op !== 'object') return false;
                const kind = ledgerOpKind(op);
                if (kind === 'scene') return true;
                return ['set', 'close', 'learn'].includes(kind) && ['character', 'relation', 'thread', 'item', 'fact'].includes(ledgerCat(op.cat ?? op.category));
            });
            const before = ledgerSnapshot(memory, ops);
            // "Nothing changed" is an answer too: the notes are checked as of this reply, so the
            // next memo waits its turn instead of asking again after every reply.
            // v2.8.13: that mark is kept apart from the scene's own mark. The scene used to be
            // stamped "as of this reply" even when the memo left its time and place alone, so an
            // old park bench stayed the "current" place through a later phone call at night.
            const memoFrom = memoAt(memory);
            memory.memoAt = Math.max(memory.memoAt ?? -1, messageId);
            const applied = applyLedgerOps(memory, ops, messageId, { unseen });
            // v2.8.31: a scene that was only confirmed is noted too. Its mark moved, and without
            // the note the reply before it could not be rolled back any more.
            if (applied || memory.ledger.scene.at !== before.scene.at) recordLiveTurn(memory, msg, messageId, ops, before, unseen, memoFrom);
            if (applied) {
                turnNotes.push(`상태 ${ops.length}건 갱신`);
                ctx().saveMetadataDebounced ? ctx().saveMetadataDebounced() : await persistChat();
                refreshInjection();
                updateStatus();
            } else if (linked) {
                ctx().saveMetadataDebounced ? ctx().saveMetadataDebounced() : await persistChat();
                refreshInjection();
            }
            if (linked) turnNotes.push(`같은 인물의 다른 이름 ${linked}개 연결`);
        }
        if (doState && !turnNotes.some(n => n.startsWith('상태'))) turnNotes.push('상태 변화 없음');
        logActivity('check', turnNotes.join(' · '), turnLevel);
        if (recheck) return true;
    } catch (err) {
        if (turnSignal.aborted) {
            logActivity('check', `#${messageId} 새 답변 생성이 시작돼서 점검을 멈췄어요 (답변이 먼저예요)`, 'warn');
            if (recheck) {
                toastr.info('새 답변 생성이 시작돼서 다시 점검을 멈췄어요. 이전 경고를 그대로 둘게요.', APP_NAME);
                return false;
            }
            return;
        }
        if (recheck) {
            toastr.warning(`수정한 답변을 다시 점검하지 못해서 이전 경고를 그대로 둘게요. ${errorDetail(err)}`, APP_NAME);
            return false;
        }
        console.warn(LOG_PREFIX, 'after-turn review failed', err);
        logActivity('check', String(err?.message) === 'timeout'
            ? `점검 시간 초과 (${TURN_TIMEOUT_MS / 1000}초) · 다음 답변부터 다시 점검해요`
            : `점검 실패: ${errorDetail(err)}`, 'err');
    } finally {
        turnBusy = false;
        turnController = null;
        renderLive();
        const next = pendingTurn;
        pendingTurn = null;
        // The same number can be another reply by now: the user swiped while this one was checked.
        if (next !== null && (next !== messageId || moved()) && stillSameChat(chatId)) setTimeout(() => afterTurn(next), 0);
    }
}

// Drops issues the model could not back up: an "evidence" quote that is not in the context,
// or a quote that is not in the reply. Model-invented facts were a common cause of false alarms.
function filterIssues(issues, context, reply) {
    const ctxNorm = normQuote(context);
    const replyNorm = normQuote(reply);
    const found = (text, hay) => {
        const n = normQuote(text);
        if (n.length < 4) return false;
        if (hay.includes(n)) return true;
        // Allow quotes shortened with an ellipsis: every longer piece must be present.
        const pieces = String(text).split(/\.{3}|…/).map(normQuote).filter(x => x.length >= 4);
        return pieces.length > 1 && pieces.every(x => hay.includes(x));
    };
    // Unverified warnings are not thrown away: models often paraphrase or skip the evidence even
    // when the contradiction is real. They go to the second check, which must confirm them.
    const sure = [];
    const unsure = [];
    for (const i of issues) {
        let why = '';
        if (i.quote && !found(i.quote, replyNorm)) why = 'quote';
        else if (!i.problem.startsWith('[캐해]') && (!i.evidence || !found(i.evidence, ctxNorm))) why = 'evidence';
        if (why) unsure.push({ ...i, unverified: why });
        else sure.push(i);
    }
    return { sure, unsure };
}

// Second opinion on flagged issues only: is each one still a contradiction once the recent
// messages are taken into account?
async function doubleCheckIssues(issues, context, signal = null) {
    const system = `You double-check warnings from a continuity checker for an ongoing interactive story. The checker often makes these mistakes: it trusts an older summary over newer messages, it misses that the recent messages already changed or explained something, it treats new information as a contradiction, or it misreads who did what.

For each numbered warning, look again at the recent messages (newest information wins) and decide whether the new reply really contradicts the latest established state. Keep a warning only if you are sure.

Reply with only:
<verdicts>
[{"i":<warning number>,"keep":true|false,"why":"<one short reason>"}]
</verdicts>`;
    const list = issues.map((x, i) => `${i}. reply says: "${x.quote}" | conflicts with: "${x.evidence || '(no evidence given)'}" (${x.source || '?'}) | ${x.problem}${x.unverified ? ` [the checker's ${x.unverified === 'quote' ? 'quote from the reply' : 'evidence'} was not found word for word; check the text yourself and keep it only if the contradiction is clearly real]` : ''}`).join('\n');
    const out = await withTimeout(callModel(system, `${context}\n\n<warnings>\n${list}\n</warnings>`, { task: 'check', retries: 0, expectTag: 'verdicts', signal }), TURN_TIMEOUT_MS);
    const verdicts = parseJsonLenient(extractTag(out, 'verdicts') || '');
    if (!Array.isArray(verdicts)) throw new Error('재확인 응답을 해석하지 못했어요');
    const byIndex = new Map(verdicts.filter(v => v && Number.isInteger(Number(v.i))).map(v => [Number(v.i), v]));
    const kept = [];
    const dropped = [];
    issues.forEach((x, i) => {
        const v = byIndex.get(i);
        const yes = v && (v.keep === true || v.keep === 'true');
        // A verified warning the second pass did not mention stays; an unverified one needs a clear yes.
        if (yes || (!v && !x.unverified)) kept.push(x);
        else dropped.push({ ...x, why: String(v?.why || (v ? '' : '재확인에서 언급 없음')).slice(0, 200) });
    });
    return { kept, dropped };
}

async function showCheckIssues(messageId) {
    const c = ctx();
    const msg = c.chat[messageId];
    const check = msg?.extra?.lm_check || {};
    const issues = check.issues || [];
    const filtered = check.filtered || [];
    if (!issues.length && !filtered.length) return;
    const isLast = messageId === c.chat.length - 1;
    const sourceLabel = (x) => (x === 'memory' ? '기억' : x === 'cast' ? '캐해' : x);
    const card = (i, extra = '') => `
<article class="lm-result lm-issue">
  ${i.quote ? `<p class="lm-quote">“${esc(i.quote)}”</p>` : ''}
  <p>${esc(i.problem)}</p>
  ${i.evidence ? `<p class="lm-hint">근거: “${esc(i.evidence)}”${i.source ? ` (${esc(sourceLabel(i.source))})` : ''}</p>` : ''}
  ${i.unverified ? `<p class="lm-hint">${i.unverified === 'quote' ? '답변에서 이 문장을 그대로 찾지 못했어요.' : '근거 문장을 원문에서 그대로 찾지 못했어요.'}</p>` : ''}
  ${extra}
</article>`;
    const list = issues.map(i => card(i)).join('') || '<p class="lm-hint">남은 경고는 없어요.</p>';
    const st = check.stats;
    const summary = st?.found ? `<p class="lm-hint">점검 모델이 찾은 경고 ${st.found}개 중 ${st.unverified ? `근거를 그대로 찾지 못한 것 ${st.unverified}개, ` : ''}${st.rechecked ? `재확인에서 걸러진 것 ${st.dropped}개` : '재확인은 하지 않았어요'} → 남은 경고 ${issues.length}개</p>` : '';
    const dropped = filtered.length ? `<details class="lm-more"><summary>걸러진 경고 ${filtered.length}개 보기</summary><div class="lm-results">${filtered.map(i => card(i, i.why ? `<p class="lm-hint">걸러진 이유: ${esc(i.why)}</p>` : '')).join('')}</div><p class="lm-hint">걸러진 것 중 진짜 모순이 있었다면 알려 주세요. 점검 기준을 맞추는 데 도움이 돼요.</p></details>` : '';
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="lm-root lm-manager"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>기억과 다른 부분</h3></div><p class="lm-hint lm-pane-intro">코끼리가 기억과 맞지 않는다고 본 곳이에요. 맞지 않으면 직접 고치거나 새로 생성하고, 괜찮으면 경고를 지우세요.${issues.length && !msg.is_user ? ' <b>직접 수정</b>을 누르면 경고를 잠시 보류하고, 고친 답변을 다시 점검해요.' : ''}</p>${check.edited ? '<p class="lm-hint">직접 수정한 답변을 다시 점검한 결과예요.</p>' : ''}${summary}<div class="lm-results">${list}</div>${dropped}</div>`;
    applyThemeMode(wrap.firstElementChild);
    const buttons = [{ text: '경고 지우기', result: CHECK_CLEAR, icon: 'fa-eraser' }];
    if (isLast) buttons.unshift({ text: '새로 생성', result: CHECK_SWIPE, icon: 'fa-rotate-right' });
    if (issues.length && !msg.is_user) buttons.unshift({ text: '직접 수정', result: CHECK_EDIT, icon: 'fa-pen' });
    const result = await new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, allowVerticalScrolling: true, leftAlign: true, customButtons: buttons }).show();
    if (result === CHECK_EDIT) {
        editFlaggedMessage(messageId);
    } else if (result === CHECK_SWIPE) {
        await c.executeSlashCommandsWithOptions('/swipes-swipe');
    } else if (result === CHECK_CLEAR) {
        delete msg.extra.lm_check;
        decorateMessage(messageId);
        await c.saveChat();
    }
}

// "직접 수정": the warning is put on hold and SillyTavern's own editor opens. If the user saves a
// changed reply it is checked again (warning back only if something is still wrong); if they
// cancel or save it unchanged, the old warning comes back as it was.
function editFlaggedMessage(id) {
    const msg = ctx().chat[id];
    const el = document.querySelector(`#chat .mes[mesid="${id}"]`);
    const editBtn = el?.querySelector('.mes_edit');
    if (!msg || !editBtn) return toastr.warning('이 메시지의 편집 버튼을 찾지 못했어요. 메시지가 화면에 보이게 한 뒤 다시 눌러 주세요.', APP_NAME);
    heldChecks.set(msg, { mes: msg.mes, state: 'editing' });
    decorateMessage(id);
    editBtn.click();
    const started = Date.now();
    let opened = false;
    const timer = setInterval(() => {
        const held = heldChecks.get(msg);
        if (!held || held.state !== 'editing') return clearInterval(timer);
        if (el.isConnected && el.querySelector('#curEditTextarea')) { opened = true; return; }
        if (!opened && Date.now() - started < 3000) return;
        // The editor closed without a save event (cancelled), or never opened.
        clearInterval(timer);
        setTimeout(() => finishFlaggedEdit(msg), 400);
    }, 300);
}

function finishFlaggedEdit(msg) {
    const held = heldChecks.get(msg);
    if (!held || held.state !== 'editing') return;
    const id = ctx().chat.indexOf(msg);
    if (id < 0) { heldChecks.delete(msg); return; }
    if (msg.mes === held.mes) {
        heldChecks.delete(msg);
        decorateMessage(id);
        toastr.info('답변을 고치지 않아서 경고를 그대로 둘게요.', APP_NAME);
        return;
    }
    held.state = 'rechecking';
    decorateMessage(id);
    recheckEditedMessage(msg);
}

async function recheckEditedMessage(msg) {
    // Wait for a check that is already running, then check the edited reply.
    const started = Date.now();
    while (turnBusy && Date.now() - started < TURN_TIMEOUT_MS + 15000) await sleep(500);
    try {
        const id = ctx().chat.indexOf(msg);
        const done = id >= 0 && heldChecks.get(msg) ? await afterTurn(id, { recheck: true }) : undefined;
        // true: checked; false: failed and already said so; undefined: could not run at all.
        if (done === undefined) toastr.info('지금은 다시 점검할 수 없어서 이전 경고를 그대로 둘게요. (이 채팅에 코끼리 기억이 없거나, 코끼리가 꺼져 있거나, 채팅이 바뀌었어요)', APP_NAME);
    } catch (err) {
        console.warn(LOG_PREFIX, 'recheck failed', err);
    } finally {
        // Not checked (no memory, chat changed, error): the old warning stays, now on the edited text.
        const check = msg.extra?.lm_check;
        if (heldChecks.get(msg) && check?.hash && check.hash !== hashString(msg.mes)) check.hash = hashString(msg.mes);
        heldChecks.delete(msg);
        const id = ctx().chat.indexOf(msg);
        if (id >= 0) decorateMessage(id);
    }
}

