// ---------------------------------------------------------------- undo / reset

// A step can be older than a deletion at the end of the chat.
function fitToChat(memory) {
    const last = ctx().chat.length - 1;
    memory.timeline = memory.timeline.filter(n => !(n.from > last));
    for (const n of memory.timeline) if (n.to > last) { n.to = last; n.stale = true; }
    if (memory.saga?.coversTo > last) memory.saga.coversTo = last;
    if (memory.cursor > last) memory.cursor = last;
    // The archive is not part of a step. What is back in the timeline or the ledger leaves it
    // (a second copy there would also keep it from being archived again), and what a merged
    // chapter held goes back under that chapter.
    const live = new Set([...memory.timeline, ...memory.ledger.entries].map(x => x.id));
    memory.archive = memory.archive.filter(a => !live.has(a.id));
    for (const a of memory.archive) {
        if (a.kind !== 'timeline' || !a.ownerId || !(a.from >= 0)) continue;
        const inSaga = a.ownerId === SAGA_OWNER && memory.saga.text && a.to <= memory.saga.coversTo;
        if (inSaga || live.has(a.ownerId)) continue;
        const owner = memory.timeline.find(n => n.from >= 0 && a.from >= n.from && a.to <= n.to);
        if (owner) a.ownerId = owner.id;
    }
}

const UNDO_KEEPS = new Set(['history', 'archive', 'checkOk', 'usage', 'trimmedAt', 'opsSinceBackup', 'tagVersion', 'eventRangesFixed', 'castDedupeAt', 'wikiDedupeAt', 'castCompact',
    'verifyV252', 'whenV282', 'whenV2826', 'ensembleSeen', 'sagaCondenseFailed', 'sagaMergeFailed', 'hiddenRanges', 'evalSet', 'readings']);

async function runUndo() {
    if (busy) return toastr.warning('작업 중에는 되돌릴 수 없습니다.');
    const memory = getMemory(false);
    const last = memory?.history?.pop();
    if (!last) return toastr.info('되돌릴 작업이 없습니다.');
    const previous = JSON.parse(last.snap);
    delete previous.checkOk; // in steps from before v2.8.36
    const prevHidden = new Set(rangesToList(previous.hiddenRanges));
    // Hidden by us now = the recorded ranges plus any message still carrying our flag
    // (the ranges can drift from the flags after deletions or older versions).
    const nowHidden = new Set(rangesToList(memory.hiddenRanges));
    ctx().chat.forEach((m, i) => { if (m?.is_system && m.extra?.lm_hidden) nowHidden.add(i); });
    const toUnhide = [...nowHidden].filter(i => !prevHidden.has(i));
    // v2.8.27: and the other way round. A rewind (or deleting a memory) shows the originals again;
    // undoing it brought the summary back and left them visible, so the AI got the same scenes
    // twice. A message that still belongs to a summary was shown by the user's own hand: it stays.
    const { chat } = ctx();
    const toHide = [];
    for (const i of prevHidden) {
        const m = chat[i];
        if (!m) prevHidden.delete(i);
        else if (!m.is_system && m.extra?.lm_owner) prevHidden.delete(i);
        else if (!m.is_system) toHide.push(i);
    }
    setHidden(toHide, true);
    setHidden(toUnhide, false);
    for (const i of toUnhide) { const m = ctx().chat[i]; if (m?.extra) delete m.extra.lm_hidden; }
    // v2.8.40: what was added since and is not in the step goes too (a new "never recall" list
    // stayed). Left alone: what a step leaves out on purpose, and bookkeeping.
    for (const key of Object.keys(memory)) if (!(key in previous) && !UNDO_KEEPS.has(key)) delete memory[key];
    for (const key of Object.keys(previous)) if (key !== 'usage' && key !== 'trimmedAt') memory[key] = previous[key];
    memory.hiddenRanges = listToRanges([...prevHidden].sort((a, b) => a - b));
    fitToChat(memory);
    retagFromRanges(memory);
    // v2.8.32: the step can be older than a deletion: what the deleted replies told goes again.
    undoRemovedLiveTurns();
    marksWithinChat();
    await persistChat();
    refreshInjection();
    updateStatus();
    toastr.success(toUnhide.length ? `되돌림: ${last.label} · 숨겼던 원본 ${toUnhide.length}개를 다시 보이게 했어요` : `되돌림: ${last.label}`);
    syncAfter();
}

// What can be wiped, one category at a time. Summaries pull their events and key facts with them:
// those point at episodes, and summarizing again would otherwise add the same events twice.
const RESET_PARTS = [
    { id: 'summaries', label: '요약', desc: '지금까지의 이야기와 타임라인. 다시 압축하면 처음부터 요약해요', count: m => m.timeline.length + (m.saga.text.trim() ? 1 : 0) },
    { id: 'events', label: '사건', count: m => m.events.length },
    { id: 'shifts', label: '관계·감정 변화', desc: '관계·변화 탭의 변화 기록. 기록부의 관계 항목은 그대로예요', count: m => (m.shifts || []).length },
    { id: 'canon', label: '핵심 사실', count: m => m.canon?.facts?.length || 0 },
    { id: 'ledger', label: '기록부', desc: '물건·관계·상태 같은 현재 상태와 지금 장면', count: m => m.ledger.entries.length + (Object.values(m.ledger.scene || {}).some(Boolean) ? 1 : 0) },
    { id: 'hooks', label: '복선', count: m => (m.hooks || []).length },
    { id: 'cast', label: '캐릭터 노트', desc: '성격·말투 메모, 모아 둔 대사, 성격 기준', count: m => (m.cast || []).length || (m.follow ? 1 : 0) },
    { id: 'wiki', label: '위키', count: m => m.wiki?.pages?.length || 0 },
    { id: 'qna', label: '질문 기록', count: m => (m.qna || []).length },
    { id: 'archive', label: '보관함', desc: '지운 요약·기록을 모아 둔 곳. 되돌리기로 살릴 수 없어요', count: m => m.archive.length },
    { id: 'frame', label: '작품 설정', count: m => Object.values(m.frame || {}).some(v => typeof v === 'string' ? v.trim() : false) ? 1 : 0 },
];

function resetPartsHtml(memory, only) {
    // Nothing ticked unless a tab asked for its own part: wiping should always be a choice.
    const pre = new Set(only || []);
    return RESET_PARTS.map(p => {
        const n = p.count(memory);
        return `<label class="lm-reset-part${n ? '' : ' empty'}">
          <input type="checkbox" value="${p.id}" ${n && pre.has(p.id) ? 'checked' : ''} ${n ? '' : 'disabled'}>
          <span class="lm-reset-name">${esc(p.label)}</span><span class="lm-reset-count">${n ? `${n.toLocaleString()}` : '비어 있음'}</span>
          ${p.desc ? `<small>${esc(p.desc)}</small>` : ''}
        </label>`;
    }).join('');
}

function applyReset(memory, parts, { keepHidden = true } = {}) {
    const c = ctx();
    const has = (id) => parts.includes(id);
    if (has('summaries')) {
        if (keepHidden) {
            for (const msg of c.chat) if (msg?.extra) delete msg.extra.lm_owner;
        } else {
            setHidden(rangesToList(memory.hiddenRanges), false);
            clearTags();
            memory.hiddenRanges = [];
        }
        memory.timeline = [];
        memory.saga = { text: '', coversTo: -1 };
        memory.cursor = -1;
        memory.checkpoint = null;
        memory.merged = [];
        // Old undo steps point at summaries that are gone.
        memory.history = [];
    }
    if (has('events')) memory.events = [];
    if (has('shifts')) memory.shifts = [];
    if (has('canon')) memory.canon = { facts: [], pickedAt: 0, nodesAtPick: 0 };
    if (has('ledger')) memory.ledger = { scene: { time: '', place: '', present: '', mood: '' }, entries: [] };
    if (has('hooks')) memory.hooks = [];
    if (has('cast')) { memory.cast = []; memory.castSeeded = false; memory.follow = null; }
    if (has('wiki')) memory.wiki = { updatedAt: 0, pages: [] };
    if (has('qna')) memory.qna = [];
    if (has('archive')) memory.archive = [];
    if (has('frame')) memory.frame = emptyFrame();
    memory.rev = (memory.rev || 0) + 1;
}

async function runReset({ only = null } = {}) {
    if (busy) return toastr.warning('작업 중입니다.');
    const memory = getMemory(false);
    if (!memory) return toastr.info('기억이 없습니다.');
    const c = ctx();
    const chatId = chatMark();
    const hiddenCount = rangesToList(memory.hiddenRanges).length;
    const body = document.createElement('div');
    body.innerHTML = `<div class="lm-root lm-reset">
  <h3>${only?.length === 1 ? `${esc(RESET_PARTS.find(p => p.id === only[0])?.label || '')} 초기화` : '기억 초기화'}</h3>
  <p class="lm-hint">지울 것만 고르세요. 고르지 않은 건 그대로 남아요.</p>
  <div class="lm-reset-quick"><button type="button" class="lm-chipbtn" data-pick="all">작품 설정 빼고 전부 고르기</button><button type="button" class="lm-chipbtn" data-pick="none">모두 해제</button></div>
  <div class="lm-reset-parts">${resetPartsHtml(memory, only)}</div>
  <div class="lm-reset-hidden" hidden>
    <p><b>요약하면서 숨긴 원본 메시지 ${hiddenCount.toLocaleString()}개</b>는 어떻게 할까요?</p>
    <label class="lm-mode"><input type="radio" name="lm_reset_hidden" value="keep" checked><span class="lm-mode-name">숨긴 채로 두기</span><span class="lm-mode-desc">다시 압축할 때 그대로 요약해요. 그동안 AI는 지난 내용을 몰라요</span></label>
    <label class="lm-mode"><input type="radio" name="lm_reset_hidden" value="show"><span class="lm-mode-name">다시 보이기</span><span class="lm-mode-desc">긴 채팅은 다음 답변부터 원본이 한꺼번에 AI에게 가요</span></label>
  </div>
  <p class="lm-hint lm-reset-note"></p>
</div>`;
    applyThemeMode(body.firstElementChild);
    const boxes = () => [...body.querySelectorAll('.lm-reset-parts input[type=checkbox]')];
    const sync = (changed) => {
        const on = (id) => boxes().find(b => b.value === id);
        // Events and key facts point at summaries: they go together.
        if (changed?.value === 'summaries' && changed.checked) ['events', 'shifts', 'canon'].forEach(id => { const b = on(id); if (b && !b.disabled) b.checked = true; });
        const picked = boxes().filter(b => b.checked).map(b => b.value);
        body.querySelector('.lm-reset-hidden').hidden = !(picked.includes('summaries') && hiddenCount);
        const notes = [];
        if (picked.includes('summaries')) notes.push('요약을 지우면 되돌리기 기록도 비워져요. 혹시 모르니 백업이 있는지 먼저 확인하세요.');
        else if (picked.length) notes.push('되돌리기 한 번으로 살릴 수 있어요' + (picked.includes('archive') ? ' (보관함은 빼고요)' : '') + '.');
        if (picked.includes('summaries') && !picked.includes('events') && on('events') && !on('events').disabled) notes.push('사건을 남기면 다시 압축할 때 같은 사건이 한 번 더 쌓여요.');
        body.querySelector('.lm-reset-note').textContent = notes.join(' ');
    };
    body.addEventListener('change', (e) => { if (e.target.matches('input[type=checkbox]')) sync(e.target); });
    body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pick]');
        if (!b) return;
        boxes().forEach(x => { if (!x.disabled) x.checked = b.dataset.pick === 'all' && x.value !== 'frame'; });
        sync();
    });
    sync();
    const ok = await new c.Popup(body, c.POPUP_TYPE.CONFIRM, '', { okButton: '고른 것 지우기', cancelButton: '취소', leftAlign: true, allowVerticalScrolling: true }).show();
    if (ok !== c.POPUP_RESULT.AFFIRMATIVE || blockedAfterAsk(chatId)) return;
    const parts = boxes().filter(b => b.checked).map(b => b.value);
    if (!parts.length) return toastr.info('고른 게 없어서 아무것도 지우지 않았어요.');
    const keepHidden = body.querySelector('input[name=lm_reset_hidden]:checked')?.value !== 'show';
    const labels = parts.map(id => RESET_PARTS.find(p => p.id === id)?.label).filter(Boolean);
    if (!parts.includes('summaries')) pushHistory(memory, `초기화: ${labels.join(', ')}`);
    applyReset(memory, parts, { keepHidden });
    // Saved first: a chat switched while the index is cleared would keep the old memory (v2.8.32).
    const cleared = parts.includes('summaries') ? purgeVectors() : null;
    await persistChat();
    await cleared;
    if (!stillSameChat(chatId)) return;
    refreshInjection();
    updateStatus();
    syncAfter();
    toastr.success(parts.includes('summaries') && keepHidden && hiddenCount
        ? `${labels.join(', ')}을(를) 지웠어요. 숨긴 원본은 그대로 두었어요. 전체 압축을 누르면 처음부터 다시 요약해요.`
        : `${labels.join(', ')}을(를) 지웠어요.`, APP_NAME);
}

function syncAfter() {
    // Runs in the background once the current job has released the busy flag.
    if (!getSettings().autoIndex || chatOff()) return;
    setTimeout(() => syncVectors(), 0);
}

function runStop({ quiet = false } = {}) {
    if (syncing) syncStop = true;
    if (abortController) {
        abortController.abort();
        if (!quiet) toastr.info('중지 요청을 보냈습니다.');
    }
}

// ---------------------------------------------------------------- icons
// Hand-drawn line icons (24px grid, 1.7 stroke) used across the extension UI.

const ICONS = {
    compress: '<path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="m14 10 6.5-6.5"/><path d="M3.5 20.5 10 14"/>',
    layers: '<path d="M12 3 2.5 8 12 13l9.5-5z"/><path d="m2.5 12.5 9.5 5 9.5-5"/><path d="m2.5 17 9.5 5 9.5-5"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2.5"/>',
    scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.1 8.1 20 20"/><path d="M8.1 15.9 20 4"/>',
    book: '<path d="M4 19.5V5a2 2 0 0 1 2-2h13v14H6.5A2.5 2.5 0 0 0 4 19.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H19v-5"/>',
    sparkle: '<path d="m12 3.5 1.9 5.1 5.1 1.9-5.1 1.9-1.9 5.1-1.9-5.1-5.1-1.9 5.1-1.9z"/><path d="m19 15.5.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    feather: '<path d="M20.2 3.8a6 6 0 0 0-8.5 0L5 10.5V19h8.5l6.7-6.7a6 6 0 0 0 0-8.5z"/><path d="M16 8 2.5 21.5"/><path d="M17.5 15H9"/>',
    ruler: '<rect x="2.5" y="7" width="19" height="10" rx="2"/><path d="M7 7v3M11 7v4M15 7v3M19 7v4"/>',
    bulb: '<path d="M9 18h6M10 21.5h4"/><path d="M12 2.5a6.5 6.5 0 0 0-4 11.6c.7.6 1 1.4 1 2.4h6c0-1 .3-1.8 1-2.4a6.5 6.5 0 0 0-4-11.6z"/>',
    shield: '<path d="M12 2.8 4.5 5.8v5.7c0 4.6 3.1 8.4 7.5 9.7 4.4-1.3 7.5-5.1 7.5-9.7V5.8z"/><path d="m9 12 2 2 4-4.5"/>',
    plug: '<path d="M9 3v5M15 3v5"/><path d="M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0z"/><path d="M12 17v4"/>',
    db: '<ellipse cx="12" cy="5.5" rx="7.5" ry="2.8"/><path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13"/><path d="M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20.5 20.5-4.8-4.8"/>',
    export: '<path d="M12 15V3.5"/><path d="m7.5 8 4.5-4.5L16.5 8"/><path d="M5 14v5.5h14V14"/>',
    import: '<path d="M12 3.5V15"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 14v5.5h14V14"/>',
    download: '<path d="M12 3.5V15"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 19.5h14"/>',
    backup: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3.5 4v4.5H8"/><path d="M12 7.5V12l3 2"/>',
    handoff: '<path d="M4 12h15"/><path d="m13.5 6.5 5.5 5.5-5.5 5.5"/>',
    receive: '<path d="M20 12H5"/><path d="M10.5 6.5 5 12l5.5 5.5"/>',
    reset: '<path d="M20 20H8.5l-4.7-4.7a1.5 1.5 0 0 1 0-2.1l9.4-9.4a1.5 1.5 0 0 1 2.1 0l5 5a1.5 1.5 0 0 1 0 2.1L11 20"/><path d="m8.5 8.5 7 7"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
    play: '<path d="M8 5.5v13l10.5-6.5z"/>',
    trash: '<path d="M4 6.5h16"/><path d="M9.5 6.5V4h5v2.5"/><path d="m6.5 6.5.8 13.5h9.4l.8-13.5"/><path d="M10 10.5v6M14 10.5v6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    pin: '<path d="M9 3.5h6l-1 5 3.5 3.5v2h-11v-2L10 8.5z"/><path d="M12 14v6.5"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    frame: '<path d="M5 3.5h11.5L19 6v14.5H5z"/><path d="M8.5 9h7M8.5 13h7M8.5 17h4"/>',
    timeline: '<circle cx="6" cy="6" r="1.8"/><circle cx="6" cy="12" r="1.8"/><circle cx="6" cy="18" r="1.8"/><path d="M10.5 6H20M10.5 12H17M10.5 18H19"/>',
    ledger: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.2"/><path d="M5.8 16c.6-1.6 1.8-2.4 3.2-2.4s2.6.8 3.2 2.4"/><path d="M14.5 10h4M14.5 13.5h3"/>',
    events: '<path d="M13 2.5 4.5 13.5H11l-1 8 8.5-11H12z"/>',
    wiki: '<path d="M2.5 5h6A3.5 3.5 0 0 1 12 8.5V20a2.5 2.5 0 0 0-2.5-2.5h-7z"/><path d="M21.5 5h-6A3.5 3.5 0 0 0 12 8.5V20a2.5 2.5 0 0 1 2.5-2.5h7z"/>',
    ask: '<path d="M20.5 12a8.5 8.5 0 0 1-12.6 7.4l-4.4 1.1 1.1-4.4A8.5 8.5 0 1 1 20.5 12z"/><path d="M9.8 9.5a2.3 2.3 0 0 1 4.4.8c0 1.6-2.2 2-2.2 3.2"/><path d="M12 16.3v.2"/>',
    archive: '<rect x="3" y="3.5" width="18" height="4.5" rx="1"/><path d="M5 8v12.5h14V8"/><path d="M10 12h4"/>',
    userpen: '<circle cx="10" cy="7.5" r="4"/><path d="M3 20.5a7 7 0 0 1 10.5-6"/><path d="m17.5 13.5 3 3-5 5h-3v-3z"/>',
    range: '<rect x="3.5" y="4" width="5" height="5" rx="1"/><rect x="3.5" y="15" width="5" height="5" rx="1"/><path d="M12 6.5h8.5M12 17.5h8.5M6 10v4"/>',
    rotate: '<path d="M20 11.5A8 8 0 1 0 17.6 17"/><path d="M20.5 4.5v7h-7"/>',
    save: '<path d="M5 3.5h11.5L20 7v13.5H4V4.5a1 1 0 0 1 1-1z"/><path d="M8 3.5v5h7.5v-5"/><path d="M7.5 20.5v-6h9v6"/>',
    alert: '<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.3"/>',
    star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    graph: '<circle cx="6" cy="6.5" r="2.5"/><circle cx="18" cy="7.5" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M8.5 6.8l7 .5M7.2 8.8l3.6 6.9M16.8 9.8l-3.6 6"/>',
    table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4M7.5 14h2M11 14h2M14.5 14h2M7.5 17h2M11 17h2"/>',
    merge: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="12" r="2"/><path d="M6 7v10"/><path d="M6 7c0 4 3.5 5 10 5"/>',
    compare: '<rect x="3.5" y="4" width="7" height="16" rx="1.5"/><rect x="13.5" y="4" width="7" height="16" rx="1.5"/><path d="M6 9h2M6 12h2M16 9h2M16 12h2M16 15h2"/>',
    hook: '<path d="M15 3.5v9.5a5 5 0 0 1-10 0v-2.5"/><path d="m3 12.5 2-2.5 2 2.5"/><circle cx="15" cy="3.5" r="1"/>',
};

const ICON_ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';

function icon(name) {
    return `<svg class="lm-ic" ${ICON_ATTRS} aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;
}

// v2.8.13: the memory manager drew every icon in full, over and over (a big memory: more than a
// thousand copies, about half of the page). In the manager each one now points at a single
// drawing kept once on the page. Pages saved to a file keep the full icons (icon() is unchanged).
const ICON_SPRITE_ID = 'lm_icon_sprite';
let iconByMarkup = null;

function ensureIconSprite() {
    if (typeof document === 'undefined' || document.getElementById(ICON_SPRITE_ID)) return;
    const symbols = Object.entries(ICONS).map(([name, body]) => `<symbol id="lmi-${name}" ${ICON_ATTRS}>${body}</symbol>`).join('');
    document.body?.insertAdjacentHTML('beforeend', `<svg id="${ICON_SPRITE_ID}" xmlns="http://www.w3.org/2000/svg" style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true" focusable="false"><defs>${symbols}</defs></svg>`);
}

function iconsToRefs(html) {
    if (!iconByMarkup) iconByMarkup = new Map(Object.keys(ICONS).map(name => [icon(name), name]));
    ensureIconSprite();
    return String(html).replace(/<svg class="lm-ic" [^>]*>[\s\S]*?<\/svg>/g, (whole) => {
        const name = iconByMarkup.get(whole);
        return name ? `<svg class="lm-ic" aria-hidden="true" focusable="false"><use href="#lmi-${name}"></use></svg>` : whole;
    });
}

