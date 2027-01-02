// ---------------------------------------------------------------- v2.8.33: off for one chat, sudden loss, summary model test, all marked summaries at once

// ---- 이 채팅에서 쓰기

const CHAT_OFF_KEY = 'lm_off';

function chatOff() {
    return !!ctx()?.chatMetadata?.[CHAT_OFF_KEY];
}

// Whether the elephant sends memory and works on its own in the open chat.
function memoryOn() {
    return !!getSettings().enabled && !chatOff();
}

async function setChatOff(off) {
    if (!hasChat()) { toastr.info('채팅을 먼저 열어 주세요.', APP_NAME); return false; }
    const chatId = chatMark();
    const hidden = (ctx().chat || []).filter(m => m?.is_system && m.extra?.lm_hidden).length;
    if (off && hidden) {
        const ok = await lmConfirm('이 채팅에서만 끄기',
            `이 채팅에서는 AI에게 기억을 보내지 않고, 자동 압축과 자동 메모도 쉬어요. 기억은 지우지 않아요.<br><br>⚠ 요약한 원본 메시지 <b>${hidden}개</b>는 계속 숨겨져 있어요. 그래서 AI가 그 부분의 이야기를 모르게 돼요. AI가 원본을 읽게 하려면 끈 뒤에 설정 → 요약 → "숨긴 메시지 모두 보이기"를 눌러 주세요.`,
            { okButton: '이 채팅에서 끄기', cancelButton: '그대로 쓰기' });
        if (!ok || !stillSameChat(chatId)) return false;
    }
    const meta = ctx().chatMetadata;
    if (off) meta[CHAT_OFF_KEY] = true; else delete meta[CHAT_OFF_KEY];
    if (off) {
        turnController?.abort();
        if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
        macroTexts.recall = '';
        placeLayer(PROMPT_KEY_RECALL, 'recall', '', POSITIONS.in_chat, 0);
    }
    refreshInjection();
    updateStatus();
    logActivity('inject', off ? '이 채팅에서는 코끼리를 꺼 뒀어요' : '이 채팅에서 코끼리를 다시 켰어요', off ? 'warn' : 'ok');
    toastr.info(off ? '이 채팅에서는 쉬어요. 다른 채팅은 그대로예요.' : '이 채팅에서 다시 기억을 보내요.', APP_NAME);
    await ctx().saveMetadata();
    if (!off) syncAfter();
    return true;
}

function syncChatSwitch() {
    const row = document.getElementById('lm_chat_row');
    const box = document.getElementById('lm_chat_on');
    if (!row || !box) return;
    // With the main switch off this one changes nothing, so it is not shown.
    row.hidden = !hasChat() || !getSettings().enabled;
    box.checked = !chatOff();
    row.classList.toggle('lm-chat-row-off', chatOff());
    const note = row.querySelector('.lm-chat-row-text span');
    if (note) note.textContent = chatOff() ? '꺼 뒀어요. 이 채팅에서는 AI가 기억을 못 받아요' : '끄면 이 채팅에서만 기억을 안 보내고 자동 작업도 쉬어요';
}

// ---- 기억이 갑자기 줄었을 때

// How big each chat's memory was when it was last seen, kept in the browser and not in the chat
// file: the file is what gets overwritten (an old copy synced back, two tabs, a failed save).
const SIZES_KEY = 'lm_sizes';
const SIZES_MAX = 200;
let sizeReadyFor = null; // the chat whose stored size has been compared; nothing is written before
let sizeLast = '';
let lossRun = 0;
let sizeSeen = null; // { chatId, chars, trimmedAt } of the open chat

// The archive counts too: a clean-up moves text there, and that is not a loss.
function memorySize(memory) {
    const len = (list) => (list || []).reduce((n, x) => n + String(x?.text ?? x?.value ?? '').length, 0);
    return {
        cursor: memory?.cursor ?? -1,
        nodes: memory?.timeline?.length || 0,
        entries: memory?.ledger?.entries?.length || 0,
        // v2.8.40: these could all vanish without a word as long as the summaries were there.
        events: memory?.events?.length || 0,
        cast: memory?.cast?.length || 0,
        pages: memory?.wiki?.pages?.length || 0,
        chars: memory ? String(memory.saga?.text || '').length + len(memory.timeline) + len(memory.ledger?.entries) + len(memory.archive)
            + len(memory.events) + len(memory.wiki?.pages) + (memory.cast || []).reduce((n, m) => n + String(m?.core || '').length + String(m?.speech || '').length + len(m?.quotes) + len(m?.growth), 0) : 0,
    };
}

const SIZE_PARTS = { nodes: '요약', entries: '기록', events: '사건', cast: '캐릭터', pages: '위키' };

// "요약 5개 → 1개, 사건 30개 → 0개": only what became less.
function shrunkText(was, now) {
    return Object.entries(SIZE_PARTS).filter(([k]) => (was[k] || 0) > (now[k] || 0)).map(([k, label]) => `${label} ${was[k]}개 → ${now[k] || 0}개`).join(', ')
        || `요약 ${was.nodes}개 → ${now.nodes}개`;
}

function memoryShrank(was, now) {
    if (!was || !(was.chars > 0)) return false;
    if (!now.chars) return was.nodes > 0 || was.chars >= 300;
    if (was.chars >= 3000 && now.chars < was.chars * 0.5) return true;
    return (was.events >= 10 && !now.events) || (was.cast >= 2 && !now.cast) || (was.pages >= 2 && !now.pages);
}

async function storeMemorySize(chatId, size) {
    const lf = store();
    if (!lf) return;
    await inStoreQueue(SIZES_KEY, async () => {
        const all = (await lf.getItem(SIZES_KEY)) || {};
        all[hashString(String(chatId))] = { ...size, at: Date.now() };
        const keys = Object.keys(all);
        if (keys.length > SIZES_MAX) keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)).slice(0, keys.length - SIZES_MAX).forEach(k => delete all[k]);
        await lf.setItem(SIZES_KEY, all);
    });
}

// Called before every save and after every job. What was taken out while the chat was open is the
// user's own doing. v2.8.39: that is also written in the memory itself (trimmedAt), so another
// device, or this one when the page closed early, does not take it for a loss. An old copy of the
// file cannot carry a mark newer than the one seen here.
function noteMemorySize() {
    const chatId = chatMark();
    if (!chatId || sizeReadyFor !== chatId) return false;
    const memory = getMemory(false);
    const size = memorySize(memory);
    let marked = false;
    if (memory && sizeSeen?.chatId === chatId && size.chars < sizeSeen.chars) {
        memory.trimmedAt = Math.max(Date.now(), (memory.trimmedAt || 0) + 1, (sizeSeen.trimmedAt || 0) + 1);
        marked = true;
    }
    // Undoing brings back a memory with an older mark; the newest one seen still counts.
    size.trimmedAt = Math.max(memory?.trimmedAt || 0, sizeSeen?.chatId === chatId ? sizeSeen.trimmedAt || 0 : 0);
    sizeSeen = { chatId, chars: size.chars, trimmedAt: size.trimmedAt };
    const sig = `${chatId}|${JSON.stringify(size)}`;
    if (sig === sizeLast) return marked;
    sizeLast = sig;
    storeMemorySize(chatId, size).catch(err => console.warn(LOG_PREFIX, 'memory size', err));
    return marked;
}

async function checkMemoryLoss() {
    sizeReadyFor = null;
    const run = ++lossRun;
    const lf = store();
    const chatId = chatMark();
    if (!lf || !chatId || !hasChat()) return false;
    const was = ((await lf.getItem(SIZES_KEY)) || {})[hashString(String(chatId))];
    const list = await readBackups(chatId);
    // Start-up reports the same chat twice; only the last look counts.
    if (run !== lossRun || !stillSameChat(chatId)) return false;
    const memory = getMemory(false);
    const now = memorySize(memory);
    const onPurpose = (memory?.trimmedAt || 0) > (was?.trimmedAt || 0);
    const lost = !onPurpose && memoryShrank(was, now);
    sizeSeen = { chatId, chars: now.chars, trimmedAt: Math.max(memory?.trimmedAt || 0, was?.trimmedAt || 0) };
    sizeReadyFor = chatId;
    noteMemorySize();
    if (!lost) return false;
    logActivity('error', `기억이 갑자기 줄었어요: ${shrunkText(was, now)}`, 'warn');
    // v2.8.39: a short notice instead of a window in the way, and it can be turned off.
    if (getSettings().lossNotice) {
        const useful = list.filter(b => memorySize(b?.data).chars > now.chars).length;
        toastr.warning(`${shrunkText(was, now)}. ${useful ? `여기를 누르면 백업 ${useful}개를 볼 수 있어요.` : '이 브라우저에는 더 큰 백업이 없어요.'} 직접 지웠다면 그냥 두세요.`,
            '기억이 줄었어요', { timeOut: 12000, ...(useful ? { onclick: () => { if (stillSameChat(chatId)) openBackups(); } } : {}) });
    }
    return true;
}

// ---- 요약 형식 시험

// A made-up scene. Nothing of the open chat, its cards or lorebooks is sent.
const FORM_TEST_LINES = [
    '#0 깡: "린, 오늘 빵집 문 닫는 시간이 몇 시야?" 깡은 젖은 우산을 문 옆에 세웠다.',
    '#1 린: "일곱 시. 근데 오븐이 또 고장 났어." 린은 앞치마에 손을 닦으며 한숨을 쉬었다.',
    '#2 깡: "그럼 내가 토요일 아침에 공구 들고 올게. 약속."',
    '#3 린: 린은 서랍에서 작은 구리 열쇠를 꺼내 깡에게 건넸다. "뒷문 열쇠야. 잃어버리면 진짜 화낼 거야."',
    '#4 깡: 깡은 열쇠를 지갑 안쪽에 넣었다. "절대 안 잃어버려. 대신 첫 식빵은 내 거다."',
    '#5 린: "탄 거라도 먹을 거면." 린이 웃음을 터뜨렸고, 두 사람은 가게 불을 끄고 함께 나섰다.',
];

function formTestPrompt() {
    const s = getSettings();
    const batch = { from: 0, to: FORM_TEST_LINES.length - 1, lines: FORM_TEST_LINES, indices: [] };
    const user = [
        '<current_ledger>\n(empty)\n</current_ledger>',
        s.voiceEnabled ? '<cast>\n(empty)\n</cast>' : '',
        s.hooksEnabled ? '<open_hooks>\n(none)\n</open_hooks>' : '',
        `<transcript messages="#${batch.from}-#${batch.to}">\n${batch.lines.join('\n\n')}\n</transcript>`,
        summaryChecklist(batch),
    ].filter(Boolean).join('\n\n');
    return { batch, user };
}

// Reads an answer the way a real compress would. level: ok | warn | bad.
function judgeSummaryForm(out, target, ms = 0) {
    const rows = [];
    const add = (level, label, hint = '') => rows.push({ level, label, hint });
    const node = parseNodeBlock(extractTag(out, 'episode'));
    const cut = episodeCutOff(out);
    if (!node) add('bad', '요약 칸을 읽지 못했어요', looksRefused(String(out || '').trim()) ? '모델이 요약을 거절했어요. 다른 모델을 골라 보세요.' : '정해 준 형식대로 답하지 않았어요. 다른 모델을 골라 보세요.');
    else add('ok', '요약 칸을 제대로 썼어요');
    const blocks = summaryBlocks();
    const has = (b) => new RegExp(`<${b}(?:\\s[^>]*)?>`, 'i').test(out);
    const closed = (b) => new RegExp(`</${b}>`, 'i').test(out);
    const last = blocks.filter(has).pop();
    const half = cut || (!!last && !closed(last));
    if (half) add('bad', '답이 중간에 잘렸어요', '설정 → 요약 → 고급 설정의 "응답 최대 토큰"을 늘려 보세요. 생각(추론) 모델은 8000 이상이 좋아요.');
    else if (node) add('ok', '끝까지 답했어요');
    if (node) {
        const ops = parseJsonLenient(extractTag(out, 'ledger') || '');
        if (!Array.isArray(ops)) add('bad', '기록부를 읽지 못했어요', '물건·약속·관계 기록이 비게 돼요. 요약 글은 저장돼요.');
        else if (!ops.some(o => o && typeof o === 'object')) add('warn', '기록부가 비어 있어요', '시험 글에는 열쇠와 약속이 있는데 적지 않았어요.');
        else add('ok', `기록부에 ${ops.length}건을 적었어요`);
        const missing = half ? [] : blocks.filter(b => b !== 'episode' && b !== 'ledger' && !has(b));
        if (missing.length) {
            const names = { events: '사건', changes: '관계 변화', voices: '말투', hooks: '복선' };
            add('warn', `빠진 칸: ${missing.map(b => names[b] || b).join(', ')}`, '그 칸의 기억은 안 쌓일 수 있어요.');
        }
        // Twice over: the check skips short texts, and a summary of six lines can be one.
        if (summaryOffLanguage(`${node.text} ${node.text}`, target)) add('bad', '다른 언어로 답했어요', '설정 → 요약의 "요약 언어"를 직접 골라 보세요.');
        if (!/열쇠|\bkey\b|鍵|钥匙|鑰匙/i.test(out)) add('warn', '중요한 물건(열쇠)을 빠뜨렸어요', '이 모델은 작은 일을 놓칠 수 있어요.');
    }
    if (ms > 90000) add('warn', `답이 느려요 (${Math.round(ms / 1000)}초)`, '긴 구간은 훨씬 오래 걸릴 수 있어요.');
    const level = rows.some(r => r.level === 'bad') ? 'bad' : rows.some(r => r.level === 'warn') ? 'warn' : 'ok';
    return { level, rows, text: node?.text || '' };
}

async function runFormTest() {
    if (busy) { toastr.warning('이미 작업 중입니다.'); return null; }
    const { batch, user } = formTestPrompt();
    const profile = taskProfile('compress');
    const result = await runFixJob('요약 시험', async () => {
        setProgress('짧은 글로 요약을 시험하는 중…');
        const t0 = Date.now();
        const out = await callModel(summarySystemPrompt(), user, { task: 'compress', writesMemory: true, expectTag: 'episode', retries: 0, noFallback: true });
        return { out, ms: Date.now() - t0 };
    });
    updateStatus();
    if (!result) return null;
    const { out, ms } = result;
    const judged = judgeSummaryForm(out, summaryTargetLanguage(batch), ms);
    const title = { ok: '요약에 쓰기 좋아요', warn: '쓸 수 있지만 아쉬운 점이 있어요', bad: '이 모델은 요약에 맞지 않을 수 있어요' }[judged.level];
    const name = profile ? profileName(profile) : '지금 쓰는 API';
    logActivity('model', `요약 시험 (${name}): ${title}`, judged.level === 'ok' ? 'ok' : 'warn');
    const mark = { ok: 'check', warn: 'alert', bad: 'alert' };
    const c = ctx();
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="lm-root lm-formtest">
  <h3>${title}</h3>
  <p class="lm-hint">${esc(name)} · ${(ms / 1000).toFixed(1)}초 · 지어낸 여섯 줄짜리 글로 한 번 시험했어요. 채팅과 기억은 바뀌지 않아요.</p>
  <ul class="lm-form-rows">${judged.rows.map(r => `<li class="lm-form-${r.level}">${icon(mark[r.level])}<span><b>${esc(r.label)}</b>${r.hint ? `<small>${esc(r.hint)}</small>` : ''}</span></li>`).join('')}</ul>
  <details class="lm-more"><summary>모델이 보낸 답 보기</summary><pre class="lm-peek-text">${esc(String(out || '').slice(0, 6000))}</pre></details>
  <p class="lm-hint">짧은 글로 한 시험이라, 긴 대화나 수위 높은 장면에서는 결과가 다를 수 있어요.</p>
</div>`;
    applyThemeMode(wrap.firstElementChild);
    await new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', allowVerticalScrolling: true, leftAlign: true }).show();
    return judged;
}

// ---- "다시 요약" 표시를 한 번에

// In story order, so the newest summary, the only one that may touch the fact sheet, comes last.
function staleTargets(memory) {
    const limit = getSettings().batchTokens;
    const ready = [];
    let long = 0;
    let gone = 0;
    for (const node of memory?.timeline || []) {
        if (!node.stale) continue;
        const batch = resummaryBatch(node);
        if (!batch) { gone++; continue; }
        const tokens = estTokens(batch.lines.join('\n'));
        if (tokens > limit) { long++; continue; }
        ready.push({ id: node.id, batch: { ...batch, tokens } });
    }
    return { ready, long, gone };
}

function staleLeftText({ long, gone }) {
    return [
        long ? `${long}개는 한 번에 다시 요약하기엔 길어서 빼요 (설정 → 요약 → 고급 설정의 "한 구간 최대 토큰"을 늘리면 돼요)` : '',
        gone ? `${gone}개는 원본 메시지가 없어서 빼요` : '',
    ].filter(Boolean);
}

async function resummarizeAllStale() {
    if (busy) { toastr.warning('이미 작업 중입니다.'); return 0; }
    if (!hasChat()) { toastr.warning('채팅을 먼저 열어주세요.'); return 0; }
    if (bgRunningFor()) { toastr.info('이 채팅은 지금 백그라운드에서 압축하고 있어요. 끝난 뒤에 해 주세요.', APP_NAME); return 0; }
    const chatId = chatMark();
    const targets = staleTargets(getMemory(false));
    const left = staleLeftText(targets);
    if (!targets.ready.length) {
        toastr.info(left.length ? `지금 다시 요약할 수 있는 게 없어요. ${left.join('. ')}.` : '"다시 요약" 표시가 붙은 요약이 없어요.', APP_NAME, { timeOut: 9000 });
        return 0;
    }
    const est = estimateCompress(targets.ready.map(x => x.batch));
    const ok = await lmConfirm('표시된 요약 한 번에 다시 요약',
        `메시지가 바뀌거나 지워져서 "다시 요약" 표시가 붙은 요약 <b>${targets.ready.length}개</b>를 지금 남아 있는 원본으로 다시 만들어요.${left.length ? `<br><br>${left.join('.<br>')}.` : ''}<br><br>예상: 모델 호출 약 <b>${est.calls || targets.ready.length}번</b> · 입력 약 ${fmtTokens(est.input)} 토큰 · 출력 약 ${fmtTokens(est.output)} 토큰<br><br>직접 고친 문장도 새 요약으로 바뀌어요. 되돌리기 한 번으로 모두 취소할 수 있어요.`,
        { okButton: '모두 다시 요약', cancelButton: '취소' });
    if (!ok || blockedAfterAsk(chatId)) return 0;
    const memory = getMemory(false);
    const undoMark = beginUndoGroup(memory);
    let done = 0;
    let saved = 0;
    let failed = 0;
    let inARow = 0;
    let stopped = '';
    let lastError = null;
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    try {
        for (const [i, { id }] of targets.ready.entries()) {
            if (abortController.signal.aborted) { stopped = 'aborted'; break; }
            if (!stillSameChat(chatId) || getMemory(false) !== memory) { stopped = 'chat'; break; }
            const node = memory.timeline.find(n => n.id === id);
            // Its messages were deleted meanwhile, or it was summarized again already.
            const batch = node?.stale ? resummaryBatch(node) : null;
            if (!batch) continue;
            setProgress(`표시된 요약 다시 만드는 중 ${i + 1}/${targets.ready.length} (#${batch.from}~#${batch.to})`);
            let result;
            try {
                result = await resummarizeCore(memory, node, batch, chatId);
            } catch (err) {
                if (String(err?.message) === 'aborted' || abortController.signal.aborted) { stopped = 'aborted'; break; }
                failed++;
                lastError = err;
                if (isAuthError?.(err) || ++inARow >= 3) { stopped = 'error'; break; }
                continue;
            }
            if (result === 'chat') { stopped = 'chat'; break; }
            if (result !== 'ok') { failed++; continue; }
            inARow = 0;
            done++;
            // The chat file is written every few summaries: each write can take seconds in a long chat.
            if (done - saved >= 4) { await persistChat(); saved = done; }
        }
    } finally {
        const here = stillSameChat(chatId) && getMemory(false) === memory;
        endUndoGroup(here ? memory : null, undoMark, done ? `다시 요약 (${done}개)` : '');
        if (here && done > saved) {
            try { await persistChat(); } catch (err) { reportError('다시 요약한 기억을 저장하지 못했어요', err); }
        }
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        refreshInjection();
        updateStatus();
    }
    if (stopped === 'chat') return done;
    if (done) {
        logActivity('compress', `표시된 요약 ${done}개를 다시 요약했어요${failed ? ` · ${failed}개는 못 했어요` : ''}`, failed ? 'warn' : 'ok');
        notifyWorkDone(`다시 요약이 끝났어요 · ${done}개`);
        syncAfter();
    }
    const tail = failed ? ` ${failed}개는 못 해서 표시를 남겨 뒀어요.` : '';
    if (stopped === 'aborted') toastr.info(`중지했어요. 그때까지 다시 요약한 ${done}개는 남겨 뒀어요.`, APP_NAME);
    else if (stopped === 'error' || (failed && !done)) {
        if (lastError) reportError(`다시 요약 실패 (${done}개 완료)`, lastError);
        else toastr.warning(`다시 요약하지 못했어요.${tail}`, APP_NAME);
    } else if (failed) toastr.warning(`${done}개를 다시 요약했어요.${tail}`, APP_NAME, { timeOut: 9000 });
    else if (done) toastr.success(`${done}개를 다시 요약했어요.`, APP_NAME);
    return done;
}

function staleCardHtml(memory) {
    const n = memory.timeline.filter(x => x.stale).length;
    if (!n) return '';
    return `<div class="lm-gap-card lm-stale-card">${icon('rotate')}<div class="lm-gap-text"><b>다시 요약이 필요한 기억 ${n}개</b><span>요약한 뒤에 원본 메시지가 바뀌거나 지워졌어요. 지금 남은 원본으로 한 번에 다시 만들어요.</span></div><button type="button" class="lm-chipbtn lm-stale-all">${icon('rotate')}<span>한 번에 다시 요약</span></button></div>`;
}

// ---- 사건 탭: 전체에서 찾기와 더 보기

const EVENTS_PAGE = 300;

function eventMatches(e, q) {
    return `${e.text} ${(e.characters || []).join(', ')} ${e.place || ''} ${(e.items || []).join(' ')} ${(e.tags || []).join(' ')} #${e.from}~#${e.to}`.toLowerCase().includes(q);
}

// Only the newest events are drawn at first (thousands of cards made the window slow). Older ones
// are added by "더 보기" and by a search; what is not drawn is saved unchanged (collectManager).
function bindEventsPane(root, memory, onChange = () => {}) {
    const filter = root.querySelector('#lm_event_filter');
    const list = root.querySelector('#lm_events');
    const more = root.querySelector('#lm_events_more');
    const note = root.querySelector('#lm_events_note');
    if (!filter || !list) return;
    const order = new Map(memory.events.map((e, i) => [e.id, i]));
    let page = EVENTS_PAGE; // how many of the newest are shown without a search
    const rows = () => [...list.querySelectorAll('.lm-event')];
    const draw = (events) => {
        const have = new Set(rows().map(r => r.dataset.eventId));
        const fresh = events.filter(e => !have.has(e.id));
        if (!fresh.length) return;
        const box = document.createElement('div');
        box.innerHTML = iconsToRefs(fresh.map(eventRow).join(''));
        // Newest first, whatever order they were added in. Moving a row keeps what was typed in it.
        const all = [...rows(), ...box.querySelectorAll('.lm-event')].sort((a, b) => (order.get(b.dataset.eventId) ?? -1) - (order.get(a.dataset.eventId) ?? -1));
        list.append(...all);
    };
    const sync = () => {
        const q = filter.value.trim().toLowerCase();
        const total = memory.events.length;
        let found = [];
        if (q) {
            found = memory.events.filter(e => eventMatches(e, q)).reverse();
            draw(found.slice(0, EVENTS_PAGE));
        } else draw(memory.events.slice(-page).reverse());
        const first = total - page;
        rows().forEach(row => {
            // A row that was edited is searched by what it says now.
            row.hidden = q
                ? !`${row.querySelector('.lm-text').value} ${row.querySelector('.lm-entry-top').textContent} ${row.querySelector('.lm-event-tags')?.textContent || ''}`.toLowerCase().includes(q) && !found.some(e => e.id === row.dataset.eventId)
                : (order.get(row.dataset.eventId) ?? 0) < first && !row.classList.contains('lm-deleted');
        });
        if (more) more.hidden = !!q || page >= total;
        if (note) {
            note.textContent = q
                ? (found.length > EVENTS_PAGE ? `전체 ${total.toLocaleString()}개에서 ${found.length.toLocaleString()}개를 찾았어요. 최근 ${EVENTS_PAGE}개만 보여줘요. 더 자세히 적어 보세요.` : `전체 ${total.toLocaleString()}개에서 ${found.length.toLocaleString()}개를 찾았어요.`)
                : `전체 ${total.toLocaleString()}개 중 최근 ${Math.min(page, total).toLocaleString()}개를 보여줘요. 찾기는 전체에서 해요.`;
        }
        onChange();
    };
    let timer = null;
    filter.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(sync, 150); });
    more?.addEventListener('click', () => { page += EVENTS_PAGE; sync(); });
}
