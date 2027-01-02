// ---------------------------------------------------------------- button by the chat input
// The extension panel is far away on a phone. A small button next to the input opens the
// things people use while chatting.
function quickMenuItems() {
    const memory = hasChat() ? getMemory(false) : null;
    const pending = memory ? unsummarizedRange().count : null;
    const bgOn = getSettings().bgCompress || bgJob?.state === 'running';
    return [
        ['compress', 'feather', `압축${Number.isFinite(pending) && pending > 0 ? ` · 미요약 ${pending}` : ''}`, () => runCompress({ all: false })],
        bgOn && ['bg', 'layers', bgJob?.state === 'running' ? `백그라운드 압축 중 · ${bgJob.label}${bgQueue.length ? ` 외 ${bgQueue.length}` : ''}` : '백그라운드로 압축 (다른 채팅 가능)', () => (bgRunningFor() ? toastr.info(`이 채팅을 압축하고 있어요. ${bgJob.progress || ''}`, APP_NAME) : startBackgroundCompress())],
        ['manager', 'book', '기억장', () => openManager()],
        getSettings().lockerEnabled && ['locker', 'locker', '사물함 (물건·편지)', () => openLocker()],
        ['remember', 'pin', '꼭 기억할 것 추가', () => promptMustRemember()],
        ['injected', 'search', '방금 넣은 기억 보기', () => openPeek()],
        ['picks', 'bulb', `다음 답변에 회상 넣기${picksWaiting() ? ` · ${picksWaiting()}개 예약` : ''}`, () => openRecallPicker()],
        ['ask', 'ask', '기억에 묻기', () => openAsk()],
        ['fix', 'userpen', '말로 기억 고치기', () => fixMemoryByWords()],
        ['memtest', 'target', '기억력 시험', () => openMemTest()],
    ].filter(Boolean);
}

function closeQuickMenu() {
    document.getElementById('lm_quick_menu')?.remove();
    document.removeEventListener('pointerdown', quickOutside, true);
    document.removeEventListener('keydown', quickKeys, true);
    window.removeEventListener('resize', closeQuickMenu);
}

// v2.8.40: Esc closes the menu, the arrow keys walk through it.
function quickKeys(event) {
    const menu = document.getElementById('lm_quick_menu');
    if (!menu) return;
    if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeQuickMenu();
        document.getElementById('lm_quick_btn')?.focus();
        return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || !(menu.contains(document.activeElement) || document.activeElement?.id === 'lm_quick_btn')) return;
    event.preventDefault();
    const items = [...menu.querySelectorAll('[data-q]')];
    const at = items.indexOf(document.activeElement);
    items[at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length]?.focus();
}

function quickOutside(event) {
    if (event.target.closest('#lm_quick_menu, #lm_quick_btn')) return;
    closeQuickMenu();
}

function openQuickMenu({ keyboard = false } = {}) {
    if (document.getElementById('lm_quick_menu')) return closeQuickMenu();
    const btn = document.getElementById('lm_quick_btn');
    if (!btn) return;
    const menu = document.createElement('div');
    menu.id = 'lm_quick_menu';
    menu.className = 'lm-root lm-quick-menu';
    menu.setAttribute('role', 'menu');
    const items = quickMenuItems();
    menu.innerHTML = `<div class="lm-quick-head"><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>코끼리</div>${items.map(([id, ic, label]) => `<button type="button" class="lm-quick-item" data-q="${id}" role="menuitem">${icon(ic)}<span>${esc(label)}</span></button>`).join('')}`;
    applyThemeMode(menu);
    document.body.appendChild(menu);
    // <html> may carry a transform, so place it from the top, measured after it is drawn.
    const r = btn.getBoundingClientRect();
    const h = menu.offsetHeight;
    const w = menu.offsetWidth;
    menu.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
    // A phone held sideways is lower than the menu: it then fills the height and scrolls.
    menu.style.top = `${Math.max(8, Math.min(r.top - h - 8, window.innerHeight - h - 8))}px`;
    menu.addEventListener('click', (event) => {
        const b = event.target.closest('[data-q]');
        if (!b) return;
        const it = items.find(x => x[0] === b.dataset.q);
        closeQuickMenu();
        it?.[3]();
    });
    setTimeout(() => document.addEventListener('pointerdown', quickOutside, true), 0);
    document.addEventListener('keydown', quickKeys, true);
    window.addEventListener('resize', closeQuickMenu);
    if (keyboard) menu.querySelector('[data-q]')?.focus();
}

function addQuickButton() {
    const want = getSettings().quickButton && getSettings().enabled;
    const old = document.getElementById('lm_quick_btn');
    if (!want) { old?.remove(); closeQuickMenu(); return; }
    if (old) return;
    const host = document.getElementById('leftSendForm');
    if (!host) return;
    const btn = document.createElement('div');
    btn.id = 'lm_quick_btn';
    btn.className = 'interactable lm-quick-btn';
    btn.tabIndex = 0;
    btn.title = '코끼리: 압축 · 기억장 · 묻기';
    btn.setAttribute('role', 'button');
    btn.innerHTML = `<span class="lm-quick-ic">${ELEPHANT_SVG}</span><span class="lm-quick-dot" hidden></span><span class="lm-quick-picks" hidden></span>`;
    btn.addEventListener('click', () => openQuickMenu());
    btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openQuickMenu({ keyboard: true }); } });
    host.appendChild(btn);
    updateQuickDot();
}

// A dot on the button when there is a lot left to summarize.
function updateQuickDot() {
    const dot = document.querySelector('#lm_quick_btn .lm-quick-dot');
    if (!dot) return;
    const memory = hasChat() ? getMemory(false) : null;
    const pending = memory ? unsummarizedRange().count : 0;
    const s = getSettings();
    dot.hidden = !(pending >= Math.max(40, (Number(s.autoCompressAt) || 40)));
    // v2.7.0: how many picked memories wait for the next reply.
    const badge = document.querySelector('#lm_quick_btn .lm-quick-picks');
    if (badge) {
        const n = picksWaiting();
        badge.hidden = !n;
        badge.textContent = n ? String(n) : '';
        badge.title = n ? `다음 답변에 넣을 기억 ${n}개` : '';
        dot.classList.toggle('lm-quick-dot-shift', !!n);
    }
}

function addWandMenu() {
    const menu = document.getElementById('extensionsMenu');
    if (!menu || document.getElementById('lm_wand_compress')) return;
    const make = (id, icon, label, handler) => {
        const item = document.createElement('div');
        item.id = id;
        item.className = 'list-group-item flex-container flexGap5 interactable';
        item.tabIndex = 0;
        item.innerHTML = `<div class="fa-solid ${icon} extensionsMenuExtensionButton"></div><span>${label}</span>`;
        item.addEventListener('click', handler);
        menu.appendChild(item);
    };
    make('lm_wand_compress', 'fa-feather-pointed', '코끼리: 기억 압축', () => runCompress({ all: false }));
    make('lm_wand_manager', 'fa-book-open', '코끼리: 기억장 열기', () => openManager());
}

// ---------------------------------------------------------------- chat events

function onChatChanged() {
    checkMemoryLoss().catch(err => console.warn(LOG_PREFIX, 'memory size', err));
    if (busy) runStop({ quiet: true });
    setTimeout(refreshMemTestOnChatChange, 300);
    setTimeout(renderStatusPinNote, 300);
    setTimeout(() => { maybeAwayRecap().catch(err => console.warn(LOG_PREFIX, 'away recap', err)); }, 1500);
    setTimeout(() => { applyBackgroundResult().catch(err => console.warn(LOG_PREFIX, 'background result', err)); }, 1200);
    if (!bgResumeAsked) {
        bgResumeAsked = true;
        setTimeout(() => { resumeBackgroundQueue().catch(err => console.warn(LOG_PREFIX, 'background resume', err)); }, 4000);
    }
    // Work started for the previous chat must not keep running (or holding locks) in this one.
    turnController?.abort();
    pendingTurn = null;
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    statusCutoff = null;
    // v2.8.8: the last chat's recalled memories must not ride along into this chat's prompts.
    macroTexts.recall = '';
    compressYielded = false;
    autoYields = 0;
    remindedFor = null;
    // Settings first: everything below (injection, status) should see this chat's bundle.
    try { applyBundleForChat(); } catch (err) { console.warn(LOG_PREFIX, 'settings bundle', err); }
    const c = ctx();
    if (hasChat() && !c.chatMetadata?.[META_KEY] && c.characterId !== undefined && c.characterId !== null) {
        const ext = c.characters?.[c.characterId]?.data?.extensions || {};
        const frame = ext[CHAR_FIELD];
        const cast = ext[CHAR_CAST_FIELD];
        if ((frame && typeof frame === 'object') || (Array.isArray(cast) && cast.length)) {
            const memory = getMemory(true);
            if (frame && typeof frame === 'object') memory.frame = { ...emptyFrame(), ...frame };
            if (Array.isArray(cast) && cast.length) {
                memory.cast = cast.filter(x => x?.name).map(x => ({ ...emptyCastMember(x.name), ...x, growth: [], quotes: Array.isArray(x.quotes) ? x.quotes : [] }));
                memory.castSeeded = true;
            }
            c.saveMetadataDebounced?.();
        }
    }
    placeLayer(PROMPT_KEY_RECALL, 'recall', '', POSITIONS.in_chat, 0);
    // v2.8.31: a branch carries the memo of the chat it came from, with what happened after the
    // branch point. New messages would soon reach those numbers, so this is done right away.
    try {
        const ahead = getMemory(false);
        if (ahead && (c.chat || []).length && ahead.liveTurns?.some(t => !t.reverted && !t.node && t.at >= c.chat.length)) {
            const undone = undoRemovedLiveTurns({ beyondOnly: true });
            marksWithinChat();
            if (undone) logActivity('forget', `분기한 채팅이라, 여기에 없는 뒷이야기로 적은 기록 ${undone}건을 되돌렸어요`, 'ok');
        }
    } catch (err) { console.warn(LOG_PREFIX, 'branch memo', err); }
    const existing = getMemory(false);
    if (existing && existing.tagVersion !== 1) {
        retagFromRanges(existing);
        c.saveChat?.();
        c.saveMetadataDebounced?.();
    }
    // Events stretched to a whole chapter by older versions get their own range back, once.
    if (existing && !existing.eventRangesFixed) {
        const fixed = repairStretchedEvents(existing);
        existing.eventRangesFixed = 1;
        if (fixed) logActivity('forget', `챕터 범위로 늘어나 있던 사건 ${fixed}개의 메시지 번호를 원래 에피소드 범위로 되돌렸어요`, 'ok');
        c.saveMetadataDebounced?.();
    }
    // Summarized messages from older versions learn where they are, so later deletions can move
    // every stored message number exactly.
    if (existing && stampPositions(c.chat || [])) c.saveChat?.();
    refreshInjection();
    updateStatus();
    syncRecallMute();
    setTimeout(decorateAll, 300);
    // Opening a chat (or reloading the page) makes no model or embedding call. Background
    // indexing waits until something happens in this chat, so a chat opened by mistake is free.
    deferredSyncChat = getMemory(false) ? chatMark() : null;
    // A branch brings the memory of the chat it came from; offer to cut it at the branch point.
    const openedId = chatMark();
    if (memoryOn() && getMemory(false)) {
        setTimeout(() => {
            if (stillSameChat(openedId)) checkBranchMemory().catch(err => console.warn(LOG_PREFIX, 'branch check', err));
        }, 1500);
    }
    followChatName().catch(err => console.warn(LOG_PREFIX, 'backups of a renamed chat', err));
    setTimeout(offerHandoff, 600);
    setTimeout(checkOtherMemoryExtensions, 1500);
}

let deferredSyncChat = null;
function runDeferredSync() {
    if (!deferredSyncChat || !stillSameChat(deferredSyncChat)) { deferredSyncChat = null; return; }
    deferredSyncChat = null;
    syncAfter();
}

// Two memory extensions both summarising and injecting would put the story in the prompt twice.
let otherMemoryWarned = false;
function checkOtherMemoryExtensions() {
    if (otherMemoryWarned || !memoryOn() || !getMemory(false)) return;
    const c = ctx();
    const disabled = c.extensionSettings?.disabledExtensions || [];
    // Settings outlive an extension, so "running" means its manifest is loaded and it is not disabled.
    const loaded = (folder) => !!c.getExtensionManifest?.(folder) && !disabled.includes(folder);
    const prompts = Object.keys(c.extensionPrompts || {});
    const others = [];
    if (loaded('third-party/cairn-memory') || prompts.some(k => /^cairn/i.test(k))) others.push('Cairn');
    if ((loaded('third-party/SillyTavern-MessageSummarize') || prompts.some(k => /^qvink_memory/.test(k))) && (c.extensionSettings?.qvink_memory?.auto_summarize ?? true)) others.push('Qvink Memory');
    if (!others.length) return;
    otherMemoryWarned = true;
    toastr.warning(`${others.join(', ')}도 켜져 있어요. 기억 확장 둘이 함께 요약하고 넣으면 같은 이야기가 프롬프트에 두 번 들어가고 API도 두 배로 써요. 하나만 켜 두세요.`, APP_NAME, { timeOut: 12000 });
}

// v2.8.27: another reply now stands where the memo had read up to. It has not been read yet.
function memoNotRead(id) {
    const memory = getMemory(false);
    const n = Number(id);
    if (!memory || !Number.isInteger(n) || ctx().chat[n]?.extra?.lm_turn || n <= memory.cursor) return;
    let changed = false;
    if (memory.memoAt >= n) { memory.memoAt = n - 1; changed = true; }
    if (memory.ledger.scene.at === n) { memory.ledger.scene.at = n - 1; changed = true; }
    if (changed) ctx().saveMetadataDebounced?.();
}

function forgetCarriedSwipeData(id) {
    const msg = ctx().chat[id];
    if (!msg?.extra) return;
    let changed = false;
    if (msg.extra.lm_check) { delete msg.extra.lm_check; changed = true; }
    if (msg.extra.lm_turn) { delete msg.extra.lm_turn; changed = true; }
    if (!changed) return;
    decorateMessage(id);
    // The swipe the user left made live changes to the fact sheet; roll them back like a swipe away.
    undoRemovedLiveTurns();
    memoNotRead(id);
}

async function onMessageDeleted() {
    try {
        await reconcileAfterDeletion();
    } catch (err) {
        console.error(LOG_PREFIX, 'deletion reconcile failed', err);
    }
    try { undoRemovedLiveTurns(); } catch (err) { console.error(LOG_PREFIX, 'live state undo failed', err); }
    marksWithinChat();
    try { noteMemorySize(); } catch (err) { console.warn(LOG_PREFIX, 'memory size', err); }
}

function marksWithinChat() {
    // v2.8.21: marks past the new end would hold back the scene and the memo until the chat grew
    // past them again. After the undo above, which compares the scene with its mark.
    const memory = getMemory(false);
    const last = ctx().chat.length - 1;
    if (!memory) return;
    if (memory.ledger.scene.at > last) memory.ledger.scene.at = last;
    if (memory.memoAt > last) memory.memoAt = last;
    for (const e of memory.ledger.entries) if (e.updatedAt > last) e.updatedAt = last;
    for (const h of memory.hooks || []) if (h.resolvedAt > last) h.resolvedAt = last;
    // v2.8.40: what was learned only from messages that are not in this chat (a branch).
    for (const m of memory.cast || []) cutCalls(m, last + 1);
    if (memory.follow?.from > last) memory.follow = null;
    else if (memory.follow?.to > last) memory.follow.to = last;
    moveAuditMarks(memory);
    ctx().saveMetadataDebounced?.();
}

function onMessageSwiped(id) {
    onMessageEdited(id);
    try { undoRemovedLiveTurns(); memoNotRead(id); } catch (err) { console.error(LOG_PREFIX, 'live state undo failed', err); }
}

// ---------------------------------------------------------------- init

// The web font used to load with the extension. Its Korean subsets are fetched the first time
// Korean text is shown, which is when the extensions menu opens: dozens of files, and the
// whole drawer laid out again as each one arrives. Now it is opt-in; a Pretendard installed on
// the device is still used, and otherwise the system font.
function loadFont() {
    const old = document.getElementById('lm_font');
    if (!getSettings().webFont) {
        old?.remove();
        return;
    }
    if (old) return;
    const link = document.createElement('link');
    link.id = 'lm_font';
    link.rel = 'stylesheet';
    link.href = 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css';
    link.onerror = () => link.remove(); // falls back to the system font
    document.head.appendChild(link);
}

function mountPanel() {
    try {
        const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
        if (host && !document.getElementById('lm_settings')) {
            host.insertAdjacentHTML('beforeend', settingsHtml());
            bindSettings(document.getElementById('lm_settings'));
            fixUnknownChoices(document.getElementById('lm_settings'));
            applySimpleView(document.getElementById('lm_settings'));
            setBusyUI(false);
            updateStatus();
        }
    } catch (err) {
        console.error(LOG_PREFIX, 'settings panel failed', err);
    }
}

let commandsRegistered = false;

// An error in one handler must not break SillyTavern's own flow or the next event. It is
// written to the console and, once per kind, to the activity log.
const guardedLogged = new Set();
function guarded(label, fn) {
    const report = (err) => {
        console.error(LOG_PREFIX, `${label} handler failed`, err);
        if (guardedLogged.has(label)) return;
        guardedLogged.add(label);
        try { logActivity('error', `${label} 처리 중 오류: ${errorDetail(err)} (콘솔 F12에 자세히 남아요)`, 'err'); } catch { /* ignore */ }
    };
    return (...args) => {
        try {
            const out = fn(...args);
            if (out && typeof out.catch === 'function') return out.catch(report);
            return out;
        } catch (err) {
            report(err);
        }
    };
}

// v2.8.0 safe mode (?lm_safe=1): only the panel, to look at or back up the memory. Nothing goes in
// prompts (macros stay empty), and no event handler, automatic compress, recap or background job runs.
const SAFE_NOTE = '안전 모드로 켜졌어요. 코끼리가 AI에게 기억을 넣지 않고 자동 작업도 하지 않아요. 주소 끝의 ?lm_safe=1을 지우고 새로고침하면 원래대로 돌아와요.';

function showSafeNote() {
    const head = document.querySelector('#lm_settings .lm-head');
    if (!head || document.getElementById('lm_safe_note')) return;
    head.insertAdjacentHTML('afterend', `<div class="lm-callout" id="lm_safe_note" role="status"><div class="lm-callout-icon" aria-hidden="true">🛟</div><div class="lm-callout-text"><b>안전 모드</b><span>${esc(SAFE_NOTE)}</span></div></div>`);
}

function startSafeMode(eventSource, event_types) {
    mountPanel();
    showSafeNote();
    eventSource.on(event_types.APP_READY, () => {
        mountPanel();
        showSafeNote();
        // Registered so {{elephant…}} macros in a preset become empty instead of raw text.
        if (!commandsRegistered) {
            commandsRegistered = true;
            try { registerMacros(); } catch (err) { console.error(LOG_PREFIX, 'macros failed', err); }
        }
        toastr.warning(esc(SAFE_NOTE), `${APP_NAME} · 안전 모드`, { timeOut: 15000 });
    });
    eventSource.on(event_types.CHAT_CHANGED, guarded('채팅 전환', () => { if (busy) runStop({ quiet: true }); updateStatus(); }));
    console.log(LOG_PREFIX, 'loaded in safe mode');
}

(function init() {
    // A copy running inside the background frame only lends its functions.
    if (globalThis.__LM_DETACHED__) return;
    getSettings();
    try { checkLocalEmbedCrash(); } catch (err) { console.warn(LOG_PREFIX, 'local embed check failed', err); }
    const { eventSource, event_types } = ctx();
    if (SAFE_MODE) return startSafeMode(eventSource, event_types);
    try { loadFont(); } catch { /* cosmetic only */ }
    try { exposeReadApi(); } catch (err) { console.warn(LOG_PREFIX, 'read api', err); }
    try { watchAwake(); } catch (err) { console.warn(LOG_PREFIX, 'wake lock', err); }
    // Show the panel right away. Waiting only for APP_READY left it missing whenever another
    // extension or a slow network stalled SillyTavern's start-up.
    mountPanel();
    eventSource.on(event_types.APP_READY, () => {
        mountPanel();
        addWandMenu();
        try { addQuickButton(); } catch (err) { console.warn(LOG_PREFIX, 'quick button', err); }
        if (!commandsRegistered) {
            commandsRegistered = true;
            try { registerCommands(); } catch (err) { console.error(LOG_PREFIX, 'slash commands failed', err); }
            try { registerMacros(); } catch (err) { console.error(LOG_PREFIX, 'macros failed', err); }
        }
        onChatChanged();
    });
    eventSource.on(event_types.CHAT_CHANGED, guarded('채팅 전환', onChatChanged));
    watchUserHiding();
    eventSource.on(event_types.MESSAGE_DELETED, guarded('메시지 삭제', onMessageDeleted));
    eventSource.on(event_types.MESSAGE_EDITED, guarded('메시지 수정', onMessageEdited));
    if (event_types.MESSAGE_UPDATED) eventSource.on(event_types.MESSAGE_UPDATED, guarded('메시지 갱신', onMessageUpdated));
    eventSource.on(event_types.MESSAGE_SWIPED, guarded('스와이프', onMessageSwiped));
    eventSource.on(event_types.MESSAGE_RECEIVED, guarded('새 답변', onMessageReceived));
    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, guarded('메시지 표시', (id) => decorateMessage(Number(id))));
    eventSource.on(event_types.USER_MESSAGE_RENDERED, guarded('메시지 표시', (id) => decorateMessage(Number(id))));
    eventSource.on(event_types.MORE_MESSAGES_LOADED, guarded('메시지 표시', () => decorateAll()));
    document.addEventListener('click', onDocumentClick, true);
    eventSource.on(event_types.MESSAGE_SENT, guarded('메시지 보냄', () => { updateStatus(); runDeferredSync(); }));
    if (event_types.GENERATION_STARTED) eventSource.on(event_types.GENERATION_STARTED, guarded('답변 생성 시작', onGenerationStarted));
    if (event_types.CHAT_COMPLETION_PROMPT_READY) {
        cachePromptListener = guarded('캐시 진단', onCachePromptReady);
        eventSource.on(event_types.CHAT_COMPLETION_PROMPT_READY, cachePromptListener);
    }
    // Keeps the "n분 전" labels in the status panel fresh without touching anything else.
    setInterval(() => {
        if (document.getElementById('lm_fold')?.closest('.inline-drawer-content')?.offsetParent) renderLive();
    }, 30000);
    console.log(LOG_PREFIX, 'loaded');
})();
