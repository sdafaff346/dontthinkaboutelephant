// ---------------------------------------------------------------- message buttons

function decorateMessage(id) {
    const el = document.querySelector(`#chat .mes[mesid="${id}"]`);
    const msg = ctx().chat[id];
    if (!el || !msg) return;
    const extra = el.querySelector('.extraMesButtons');
    if (extra && !extra.querySelector('.lm-mes-pin')) {
        const view = document.createElement('div');
        view.className = 'mes_button lm-mes-view fa-solid fa-layer-group';
        view.title = '코끼리: 이 메시지가 들어간 기억 보기';
        view.tabIndex = 0;
        const pin = document.createElement('div');
        pin.className = 'mes_button lm-mes-pin fa-solid fa-thumbtack';
        pin.title = '코끼리: 기억에 새기기';
        pin.tabIndex = 0;
        const star = document.createElement('div');
        star.className = 'mes_button lm-mes-star fa-regular fa-star';
        star.title = '코끼리: 중요 장면으로 표시 (요약할 때 자세히 남기고 줄이지 않아요)';
        star.tabIndex = 0;
        const upto = document.createElement('div');
        upto.className = 'mes_button lm-mes-upto fa-solid fa-scissors';
        upto.title = '코끼리: 여기까지 요약 (이 메시지까지를 에피소드 하나로)';
        upto.tabIndex = 0;
        extra.prepend(upto);
        extra.prepend(star);
        extra.prepend(pin);
        extra.prepend(view);
    }
    const starred = isStarred(msg);
    el.classList.toggle('lm-starred', starred);
    const starBtn = el.querySelector('.lm-mes-star');
    if (starBtn) {
        starBtn.classList.toggle('fa-solid', starred);
        starBtn.classList.toggle('fa-regular', !starred);
    }
    let starBadge = el.querySelector('.lm-star-badge');
    if (starred && !starBadge) {
        starBadge = document.createElement('span');
        starBadge.className = 'lm-star-badge fa-solid fa-star';
        starBadge.title = '코끼리: 중요 장면 (누르면 표시 해제)';
        starBadge.tabIndex = 0;
        el.querySelector('.name_text')?.after(starBadge);
    } else if (!starred && starBadge) {
        starBadge.remove();
    }
    // Already summarized: nothing left to summarize up to here.
    const upto = el.querySelector('.lm-mes-upto');
    if (upto) upto.style.display = id <= (getMemory(false)?.cursor ?? -1) ? 'none' : '';
    const view = el.querySelector('.lm-mes-view');
    if (view) view.style.display = msg.extra?.lm_owner && msg.extra.lm_owner !== SAGA_OWNER ? '' : 'none';
    const check = msg.extra?.lm_check;
    // The warning belongs to one swipe and one text: after a swipe is deleted (indexes shift) or
    // the reply is edited by hand, an old warning must not land on different text.
    const sameSwipe = (check?.swipe ?? 0) === (msg.swipe_id ?? 0) && (!check?.hash || check.hash === hashString(msg.mes));
    const held = heldChecks.get(msg);
    const warn = !held && sameSwipe && !!check?.issues?.length;
    // Only the ones that could be either way; a warning that was clearly wrong leaves no mark.
    const maybe = check?.filtered?.filter(x => x?.verdict === 'unsure').length || 0;
    const quiet = !held && sameSwipe && !warn && maybe > 0;
    let heldBadge = el.querySelector('.lm-check-held');
    if (held) {
        if (!heldBadge) {
            heldBadge = document.createElement('span');
            el.querySelector('.name_text')?.after(heldBadge);
        }
        heldBadge.className = `lm-check-held fa-solid ${held.state === 'rechecking' ? 'fa-hourglass-half' : 'fa-pen'}`;
        heldBadge.title = held.state === 'rechecking' ? '코끼리: 고친 답변을 다시 점검하는 중' : '코끼리: 경고 보류 중. 수정을 저장하면 다시 점검해요';
    } else if (heldBadge) {
        heldBadge.remove();
    }
    let badge = el.querySelector('.lm-check-badge');
    if (badge && ((warn && badge.classList.contains('lm-check-muted')) || (quiet && !badge.classList.contains('lm-check-muted')))) {
        badge.remove();
        badge = null;
    }
    if ((warn || quiet) && !badge) {
        badge = document.createElement('span');
        badge.className = warn ? 'lm-check-badge fa-solid fa-triangle-exclamation' : 'lm-check-badge lm-check-muted fa-solid fa-circle-info';
        badge.title = warn ? `코끼리: 기억과 다른 부분 ${check.issues.length}개` : `코끼리: 기억과 다른지 애매한 부분 ${maybe}개 (눌러서 보기)`;
        badge.tabIndex = 0;
        el.querySelector('.name_text')?.after(badge);
    } else if (!warn && !quiet && badge) {
        badge.remove();
    }
}

function decorateAll() {
    document.querySelectorAll('#chat .mes[mesid]').forEach(el => decorateMessage(Number(el.getAttribute('mesid'))));
}

// v2.2.0: one way in for "꼭 기억할 것", from a message, a summary, a recalled note or typed in.
// The same text twice is kept once.
function findMustRemember(memory, text) {
    const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
    const value = norm(String(text ?? '').trim().slice(0, 1500));
    return value ? memory?.ledger?.entries.find(e => e.cat === 'note' && norm(e.value) === value) : undefined;
}

function addMustRemember(memory, text, { key = '', at = null } = {}) {
    const value = String(text ?? '').trim().slice(0, 1500);
    if (!value || !memory?.ledger) return null;
    const dup = findMustRemember(memory, value);
    if (dup) return { entry: dup, dup: true };
    const where = Number.isInteger(at) && at >= 0 ? at : Math.max(0, (ctx().chat?.length || 1) - 1);
    const entry = { id: newId(), cat: 'note', key: String(key || `메모 #${where}`).slice(0, 80), value, importance: 5, pinned: true, status: 'open', updatedAt: where, knownBy: [], due: '' };
    memory.ledger.entries.push(entry);
    return { entry, dup: false };
}

async function saveMustRemember(text, { key = '', at = null, label = '꼭 기억할 것 추가' } = {}) {
    if (!hasChat()) { toastr.warning('채팅을 먼저 열어주세요.'); return false; }
    if (busy) { toastr.warning('코끼리가 작업 중이에요. 끝난 뒤에 다시 넣어 주세요.', APP_NAME); return false; }
    const memory = getMemory(true);
    // Looked at first: taking a new undo step can push the oldest one out for good (v2.8.32).
    const dup = !!findMustRemember(memory, text);
    if (dup || !String(text ?? '').trim()) {
        if (dup) toastr.info('이미 "꼭 기억할 것"에 있는 내용이에요.', APP_NAME);
        return false;
    }
    pushHistory(memory, label);
    const out = addMustRemember(memory, text, { key, at });
    await persistChat();
    refreshInjection();
    updateStatus();
    logActivity('compress', `꼭 기억할 것에 넣었어요 · ${out.entry.value.slice(0, 40)}`);
    toastr.success('"꼭 기억할 것"에 넣었어요. 답변마다 AI에게 늘 전달돼요.', APP_NAME);
    return true;
}

// Typed in from the 🐘 menu, the settings panel or the memory book.
async function promptMustRemember(prefill = '', opts = {}) {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const chatId = chatMark();
    const value = await lmInput('꼭 기억할 것 추가', '코끼리가 절대 잊으면 안 되는 내용을 적어 주세요. 요약·정리를 해도 바뀌거나 지워지지 않고, 답변마다 AI에게 늘 전달돼요. 짧고 분명하게 적을수록 좋아요.', prefill, { rows: 5, okButton: '넣기', cancelButton: '취소' });
    if (value == null || !String(value).trim()) return false;
    if (!stillSameChat(chatId)) {
        toastr.warning(`그 사이 채팅이 바뀌어서 넣지 않았어요. 적은 내용: ${esc(String(value).trim())}`, APP_NAME, { timeOut: 20000 });
        return false;
    }
    return saveMustRemember(value, opts);
}

async function pinMessage(id) {
    if (!hasChat()) return;
    const c = ctx();
    const msg = c.chat[id];
    if (!msg) return;
    const chatId = chatMark();
    const value = await lmInput('기억에 새기기', '코끼리가 꼭 기억할 내용으로 다듬어 주세요. 이 내용은 항상 AI에게 전달돼요.', stripMessage(msg.mes).slice(0, 500), { rows: 6 });
    const text = String(value ?? '').trim();
    if (!text || blockedAfterAsk(chatId)) return;
    const memory = getMemory(true);
    if (findMustRemember(memory, text)) { toastr.info('이미 "꼭 기억할 것"에 있는 내용이에요.', APP_NAME); return; }
    pushHistory(memory, '기억에 새기기');
    addMustRemember(memory, text, { key: `${msg.name || '메시지'} #${id}`, at: id });
    memory.events.push({ id: newId(), from: id, to: id, episodeId: null, text, characters: msg.name ? [msg.name] : [], place: '', items: [], keywords: [], when: '', importance: 5 });
    await persistChat();
    refreshInjection();
    updateStatus();
    syncAfter();
    toastr.success('"꼭 기억할 것"에 새겼어요.', APP_NAME);
}

function onDocumentClick(event) {
    const target = event.target.closest?.('.lm-mes-pin, .lm-mes-view, .lm-check-badge, .lm-mes-star, .lm-star-badge, .lm-mes-upto');
    if (!target) return;
    const id = Number(target.closest('.mes')?.getAttribute('mesid'));
    if (Number.isNaN(id)) return;
    event.stopPropagation();
    if (target.classList.contains('lm-mes-star') || target.classList.contains('lm-star-badge')) toggleStar(id);
    else if (target.classList.contains('lm-mes-pin')) pinMessage(id);
    else if (target.classList.contains('lm-mes-upto')) runCompressUpTo(id);
    else if (target.classList.contains('lm-check-badge')) showCheckIssues(id);
    else openManager({ focusOwner: ctx().chat[id]?.extra?.lm_owner });
}

function isPendingBackgroundReply(id) {
    const msg = ctx().chat[id];
    if (!msg) return false;
    if (msg.extra?.bg_reply) return true;
    const info = Array.isArray(msg.swipe_info) ? msg.swipe_info[Number(msg.swipe_id ?? 0)] : null;
    return !!info?.extra?.bg_reply;
}

function onMessageReceived(id, type) {
    runDeferredSync();
    // A new swipe starts from a copy of the previous swipe's extra, so that swipe's warning and
    // live-update tag came along. They belong to the other reply: drop them here.
    if (type === 'swipe') {
        try { forgetCarriedSwipeData(Number(id)); } catch (err) { console.warn(LOG_PREFIX, 'swipe cleanup failed', err); }
    }
    updateStatus();
    decorateMessage(Number(id));
    if (['quiet', 'impersonate', 'first_message'].includes(type)) return;
    // Background Reply (ST-Background-Reply): when the user leaves a chat mid-reply, SillyTavern
    // still "receives" the partial text, marked extra.bg_reply. The full reply arrives later with
    // its own MESSAGE_RECEIVED, so checking, live updates and auto-compress wait for that one.
    if (isPendingBackgroundReply(Number(id))) return;
    try { notePicksUsed(Number(id), type); } catch (err) { console.warn(LOG_PREFIX, 'recall picks', err); }
    try { if (tagQrMessage(Number(id), type)) return; } catch (err) { console.warn(LOG_PREFIX, 'qr tag failed', err); }
    try { latestStatus(); } catch (err) { console.warn(LOG_PREFIX, 'status bar read failed', err); }
    maybeAutoCompress();
    setTimeout(() => afterTurn(Number(id)), 0);
}

// ---------------------------------------------------------------- storage helpers (backups, hand-off)

function store() {
    return SillyTavern.libs?.localforage || globalThis.localforage || null;
}

function downloadFile(name, content, type = 'application/json') {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function fileSafe(str) {
    return String(str || 'chat').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);
}

// v2.8.36: events, hooks and what was learned about people count as well. Character notes that
// come from the card are in every new chat and are not a memory of the story yet.
function hasContent(memory) {
    if (!memory) return false;
    const learned = (m) => m && (m.growth?.length > 0 || m.lockCore || m.lockSpeech || (m.quotes || []).some(q => q && (q.pinned || q.at >= 0 || q.at === -2)) || m.calls?.length > 0);
    return memory.timeline?.length > 0 || memory.ledger?.entries?.length > 0 || !!memory.saga?.text
        || memory.events?.length > 0 || memory.hooks?.length > 0 || (memory.cast || []).some(learned);
}

// Anything at all that replacing the memory would take away. v2.8.40: a wiki, key facts, asked
// questions or a chosen personality alone were replaced without a question.
function hasAnything(memory) {
    return !!memory && (hasContent(memory) || memory.wiki?.pages?.length > 0 || memory.canon?.facts?.length > 0
        || memory.qna?.length > 0 || memory.archive?.length > 0 || !!memory.follow);
}

// v2.8.40: a stored copy is looked through before anything is changed. A broken one used to fail
// half way, when the memory it was to replace was already gone. Returns a clean copy or throws.
function checkedMemory(data) {
    const bad = (what) => { throw new Error(`기억 파일이 깨져 있어서 가져오지 않았어요 (${what}). 지금 기억은 그대로예요.`); };
    const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
    if (!isObj(data)) bad('내용 없음');
    const out = structuredClone(data);
    const base = emptyMemory();
    for (const key of Object.keys(out)) if (out[key] == null && base[key] != null) delete out[key]; // missing in an old file
    const list = (owner, key, label, ok = isObj) => {
        if (owner[key] == null) { delete owner[key]; return; }
        if (!Array.isArray(owner[key]) || !owner[key].every(ok)) bad(label);
    };
    for (const [key, label] of Object.entries({ timeline: '타임라인', archive: '보관함', events: '사건', shifts: '관계 변화', hooks: '복선', cast: '캐릭터 노트', qna: '질문 기록' })) list(out, key, label);
    list(out, 'hiddenRanges', '숨긴 구간', r => Array.isArray(r) && r.length === 2 && r.every(Number.isInteger));
    for (const [key, label] of Object.entries({ saga: '지금까지의 이야기', ledger: '기록부', wiki: '위키', canon: '핵심 사실', frame: '작품 설정' })) {
        if (out[key] === undefined) continue;
        if (!isObj(out[key])) bad(label);
        out[key] = { ...base[key], ...out[key] };
    }
    if (out.saga) { list(out.saga, 'parts', '지금까지의 이야기'); if (typeof out.saga.text !== 'string') bad('지금까지의 이야기'); }
    if (out.ledger) {
        list(out.ledger, 'entries', '기록부');
        out.ledger.entries ??= [];
        if (out.ledger.scene != null && !isObj(out.ledger.scene)) bad('지금 장면');
        out.ledger.scene = { ...base.ledger.scene, ...(out.ledger.scene || {}) };
    }
    if (out.wiki) { list(out.wiki, 'pages', '위키'); out.wiki.pages ??= []; }
    if (out.canon) { list(out.canon, 'facts', '핵심 사실', x => x != null); out.canon.facts ??= []; }
    if (out.cursor !== undefined && !Number.isInteger(out.cursor)) bad('기억된 지점');
    for (const m of out.cast || []) {
        for (const key of ['quotes', 'growth', 'calls']) list(m, key, '캐릭터 노트');
        for (const key of ['quotes', 'growth']) m[key] ??= [];
    }
    return out;
}

// Replaces the current memory with a stored copy and brings hidden flags in line. All of it or
// nothing: when something fails on the way, the memory from before is put back.
async function restoreMemory(data, label) {
    data = checkedMemory(data);
    const memory = getMemory(true);
    const old = { ...memory };
    const steps = memory.history.slice();
    const flags = ctx().chat.map(m => [m, m?.is_system, m?.extra && structuredClone(m.extra)]);
    try {
        await putMemory(memory, data, label);
    } catch (err) {
        for (const key of Object.keys(memory)) delete memory[key];
        Object.assign(memory, old);
        memory.history = steps;
        setHidden(flags.flatMap(([m, was], i) => (m && m.is_system && !was ? [i] : [])), false);
        setHidden(flags.flatMap(([m, was], i) => (m && !m.is_system && was ? [i] : [])), true);
        for (const [m, , extra] of flags) if (m && extra) m.extra = extra;
        try { refreshInjection(); updateStatus(); } catch (e) { console.warn(LOG_PREFIX, 'restore rolled back', e); }
        throw err;
    }
}

async function putMemory(memory, data, label) {
    pushHistory(memory, label);
    const history = memory.history;
    const before = new Set(rangesToList(memory.hiddenRanges));
    const after = new Set(rangesToList(data.hiddenRanges || []));
    setHidden([...before].filter(i => !after.has(i)), false);
    setHidden([...after].filter(i => !before.has(i)), true);
    for (const key of Object.keys(memory)) delete memory[key];
    Object.assign(memory, emptyMemory(), structuredClone(data), { history });
    memory.frame = { ...emptyFrame(), ...memory.frame };
    retagFromRanges(memory);
    await persistChat();
    refreshInjection();
    updateStatus();
    syncAfter();
}

// ---------------------------------------------------------------- backups

function backupKey(chatId = chatMark()) {
    return `lm_backups_${hashString(String(chatId))}`;
}

// v2.8.30: backups and undo steps are kept in the browser under the chat's name. The chat file
// remembers the name it had, so after a rename (or in a branch) they are found and copied over.
// What was saved further along than this chat goes (a branch made earlier) is left out.
const HOME_KEY = 'lm_home';
const HOME_OWNER_KEY = 'lm_home_owner'; // v2.8.40: whose chat it was (a renamed character has a new card file)

// The last message a stored memory knows of. v2.8.36: not only how far it was compressed. The
// memo and the events run ahead of that, and told a branch what had not happened in it.
function memoryReach(m) {
    const at = [m?.cursor, m?.memoAt, m?.saga?.coversTo, m?.ledger?.scene?.at];
    for (const x of [...(m?.timeline || []), ...(m?.events || []), ...(m?.archive || []), ...(m?.saga?.parts || [])]) at.push(x?.to, x?.from);
    for (const x of m?.shifts || []) at.push(x?.end);
    for (const x of m?.hooks || []) at.push(x?.from, x?.resolvedAt);
    for (const x of m?.ledger?.entries || []) at.push(x?.updatedAt);
    for (const x of m?.liveTurns || []) if (!x?.reverted) at.push(x?.at);
    for (const p of m?.cast || []) {
        for (const x of [...(p?.quotes || []), ...(p?.growth || [])]) at.push(x?.at);
        for (const x of p?.calls || []) if (!x?.manual) at.push(x?.first, x?.last);
    }
    at.push(m?.follow?.to);
    for (const r of m?.hiddenRanges || []) at.push(r?.[1]);
    return at.reduce((top, n) => (Number.isInteger(n) && n > top ? n : top), -1);
}

// v2.8.36: a list in the browser store is read, changed and written back. Two of those at once
// both started from the old list, and the first one's backup was gone.
const storeQueues = new Map();

function inStoreQueue(key, work) {
    // v2.8.40: two tabs are two queues. Where the browser offers a lock shared by its tabs (a
    // secure address or localhost), that is used as well.
    const locks = globalThis.navigator?.locks;
    const run = (storeQueues.get(key) || Promise.resolve()).catch(() => {}).then(() => (locks?.request ? locks.request(`lm:${key}`, work) : work()));
    storeQueues.set(key, run);
    const done = () => { if (storeQueues.get(key) === run) storeQueues.delete(key); };
    run.then(done, done);
    return run;
}

async function followChatName() {
    const lf = store();
    const c = ctx();
    const meta = c.chatMetadata;
    const mark = chatMark();
    if (!lf || !meta || !mark || !getMemory(false)) return;
    await claimOldBackups(mark);
    if (!stillSameChat(mark) || ctx().chatMetadata !== meta) return;
    const name = chatName(mark);
    const owner = chatOwner(c);
    const old = meta[HOME_KEY];
    const oldOwner = meta[HOME_OWNER_KEY];
    if (old === name && oldOwner === owner) return;
    // A home noted before v2.8.40 has no owner: what was kept then is under the bare name.
    if (old && !(old === name && oldOwner === undefined)) {
        const from = oldOwner === undefined ? [chatMark(old, owner), old] : [chatMark(old, oldOwner), old];
        const length = c.chat.length;
        const fits = (m) => memoryReach(m) < length && sameStory(m, getMemory(false)) !== false;
        const firstList = async (keyOf) => { for (const x of from) { const list = await lf.getItem(keyOf(x)); if (Array.isArray(list) && list.length) return list; } return null; };
        await inStoreQueue(backupKey(mark), async () => {
            const kept = await firstList(backupKey);
            if (!kept || (await lf.getItem(backupKey(mark)))?.length) return;
            const mine = kept.filter(b => fits(b?.data));
            if (mine.length) await lf.setItem(backupKey(mark), mine);
        });
        const steps = await firstList(undoKey);
        if (steps && !(await lf.getItem(undoKey(mark)))?.length) {
            const mine = steps.filter(x => { try { return fits(JSON.parse(x.snap)); } catch { return false; } });
            const memory = getMemory(false);
            if (mine.length && memory && stillSameChat(mark) && ctx().chatMetadata === meta) {
                const known = new Set(memory.history.map(x => x?.at));
                memory.history.unshift(...mine.filter(x => !known.has(x.at)));
                while (memory.history.length > Math.max(getSettings().maxUndo, 0)) memory.history.shift();
                undoStepsChanged(memory);
            }
        }
    }
    if (!stillSameChat(mark) || ctx().chatMetadata !== meta) return;
    meta[HOME_KEY] = name;
    meta[HOME_OWNER_KEY] = owner;
    c.saveMetadataDebounced?.();
}

// v2.8.40: backups were kept under the bare chat name. The ones that hold this chat's story move
// to its own place. The others stay where they are and are shown as unsure in the backup window.
async function claimOldBackups(mark) {
    const lf = store();
    const oldKey = backupKey(chatName(mark));
    const key = backupKey(mark);
    if (!lf || oldKey === key) return;
    await inStoreQueue(key, () => inStoreQueue(oldKey, async () => {
        const old = await lf.getItem(oldKey);
        const memory = stillSameChat(mark) ? getMemory(false) : null;
        if (!Array.isArray(old) || !memory) return;
        const mine = old.filter(b => sameStory(b?.data, memory));
        if (!mine.length) return;
        const list = (await lf.getItem(key)) || [];
        const have = new Set(list.map(b => b.at));
        await lf.setItem(key, trimBackups([...list, ...mine.filter(b => !have.has(b.at))].sort((a, b) => a.at - b.at)));
        const rest = old.filter(b => !mine.includes(b));
        if (rest.length) await lf.setItem(oldKey, rest); else await lf.removeItem(oldKey);
    }));
}

// The backups of a chat, with the ones of an older version that may be another chat's (unsure).
async function readBackups(mark) {
    const lf = store();
    const list = (await lf.getItem(backupKey(mark))) || [];
    const old = chatName(mark) === mark ? [] : (await lf.getItem(backupKey(chatName(mark)))) || [];
    return [...old.filter(b => b?.data && !list.some(x => x.at === b.at)).map(b => ({ ...b, unsure: true })), ...list];
}

// v2.7.9: a backup can be kept ("계속 보관"): automatic backups no longer push it out. Kept
// backups have their own limit so the browser storage stays small.
const BACKUP_KEEP_MAX = 5;

function trimBackups(list) {
    const limit = Math.max(1, getSettings().backupKeep);
    while (list.filter(b => !b.keep).length > limit) {
        const oldest = list.findIndex(b => !b.keep);
        if (oldest === -1) break;
        list.splice(oldest, 1);
    }
    return list;
}

async function saveBackup(label = '수동 백업', { keep = false } = {}) {
    const memory = getMemory(false);
    const lf = store();
    if (!memory || !lf) return false;
    // v2.8.32: the chat can be switched while the browser store answers. The key was asked for
    // again then, and one chat's list was written over the other's.
    const mark = chatMark();
    const where = backupKey(mark);
    const { history, ...data } = memory;
    const copy = structuredClone(data);
    await claimOldBackups(mark).catch(err => console.warn(LOG_PREFIX, 'old backups', err));
    const id = newId();
    const add = async () => {
        const list = (await lf.getItem(where)) || [];
        if (list.some(b => b.id === id)) return null;
        const kept = list.filter(b => b.keep).length;
        // at doubles as the backup's id in the window, so two saves in the same millisecond differ.
        const at = Math.max(Date.now(), ...list.map(b => (Number(b.at) || 0) + 1));
        const item = { id, at, label: String(label || '수동 백업').trim().slice(0, 40) || '수동 백업', data: copy };
        if (keep && kept < BACKUP_KEEP_MAX) item.keep = true;
        list.push(item);
        await lf.setItem(where, trimBackups(list));
        return item.keep ? 'kept' : true;
    };
    const saved = await inStoreQueue(where, async () => {
        const done = await add();
        // Without that lock another tab can write its own list over this one a moment later:
        // look again, and put this backup back when it is gone.
        for (let k = 0; k < 3 && !globalThis.navigator?.locks?.request; k++) {
            await sleep(40 + Math.floor(Math.random() * 60));
            if (await add() === null) break;
        }
        return done;
    });
    followChatName().catch(err => console.warn(LOG_PREFIX, 'chat name', err));
    return saved;
}

async function setBackupKeep(at, keep, chatId = chatMark()) {
    const lf = store();
    if (!lf) return false;
    const where = backupKey(chatId);
    return inStoreQueue(where, async () => {
        const list = (await lf.getItem(where)) || [];
        const item = list.find(b => b.at === at);
        if (!item) return false;
        if (keep && !item.keep && list.filter(b => b.keep).length >= BACKUP_KEEP_MAX) return 'full';
        if (keep) item.keep = true; else delete item.keep;
        await lf.setItem(where, trimBackups(list));
        return true;
    });
}

async function maybeAutoBackup(count) {
    const s = getSettings();
    const memory = getMemory(false);
    if (!s.autoBackupEvery || !memory) return;
    memory.opsSinceBackup = (memory.opsSinceBackup || 0) + count;
    if (memory.opsSinceBackup < s.autoBackupEvery) return;
    memory.opsSinceBackup = 0;
    try {
        await saveBackup('자동 백업');
    } catch (err) {
        console.warn(LOG_PREFIX, 'auto backup failed', err);
    }
}

function backupRowsHtml(list) {
    return list.map(b => `
<article class="lm-result lm-backup${b.keep ? ' lm-backup-kept' : ''}">
  <header>${b.keep ? `<span class="lm-chip lm-chip-star">${icon('star')}<span>계속 보관</span></span>` : ''}<span class="lm-chip lm-chip-archive">${esc(b.label)}</span><span class="lm-range">${new Date(b.at).toLocaleString()}</span></header>${b.unsure ? '<p class="lm-hint">⚠ 예전 버전에서 저장한 백업이에요. 이름이 같은 다른 채팅의 것일 수도 있으니 내용을 확인해 주세요.</p>' : ''}
  <p class="lm-hint">타임라인 ${b.data.timeline?.length ?? 0}개, 기록 ${b.data.ledger?.entries?.length ?? 0}개, 사건 ${b.data.events?.length ?? 0}개, #${b.data.cursor}까지</p>
  <div class="lm-actions lm-actions-inline">
    <button type="button" class="menu_button lm-btn lm-btn-quiet" data-restore="${b.at}">${icon('backup')}<span>이 백업으로 되돌리기</span></button>
    ${b.unsure ? '' : `<button type="button" class="menu_button lm-btn lm-btn-quiet" data-keep="${b.at}" data-keep-on="${b.keep ? '0' : '1'}">${icon('star')}<span>${b.keep ? '보관 풀기' : '계속 보관'}</span></button>`}
    <button type="button" class="menu_button lm-btn lm-btn-quiet" data-download="${b.at}">${icon('download')}<span>내려받기</span></button>
  </div>
</article>`).reverse().join('') || '<div class="lm-empty">아직 백업이 없어요. 지금 백업을 눌러 만들어 보세요.</div>';
}

async function openBackups() {
    const c = ctx();
    const lf = store();
    if (!lf) return toastr.error('이 브라우저에서는 백업 저장소를 쓸 수 없어요.');
    const chatId = chatMark();
    await claimOldBackups(chatId).catch(err => console.warn(LOG_PREFIX, 'old backups', err));
    let list = await readBackups(chatId);
    if (!stillSameChat(chatId)) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="lm-root lm-manager"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>백업</h3>
      <button type="button" class="menu_button lm-btn lm-btn-quiet" id="lm_backup_now">${icon('save')}<span>지금 백업</span></button></div>
      <p class="lm-hint lm-pane-intro">이 채팅의 기억을 브라우저에 최근 ${getSettings().backupKeep}개까지 보관해요. 압축을 ${getSettings().autoBackupEvery || '?'}번 할 때마다 자동으로 저장돼요. <b>계속 보관</b>한 백업은 ${BACKUP_KEEP_MAX}개까지 따로 두고, 새 백업에 밀려 지워지지 않아요.</p>
      <div class="lm-results" id="lm_backup_list">${backupRowsHtml(list)}</div></div>`;
    applyThemeMode(wrap.firstElementChild);
    const rerender = async () => {
        list = await readBackups(chatId);
        const box = wrap.querySelector('#lm_backup_list');
        if (box) box.innerHTML = backupRowsHtml(list);
    };
    const popup = new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, allowVerticalScrolling: true, leftAlign: true });
    wrap.addEventListener('click', async (event) => {
        const restore = event.target.closest('[data-restore]');
        const download = event.target.closest('[data-download]');
        const keep = event.target.closest('[data-keep]');
        if (event.target.closest('#lm_backup_now')) {
            if (!getMemory(false)) return toastr.info('아직 백업할 기억이 없어요.');
            const raw = await lmInput('지금 백업', `이 백업의 이름을 적어 주세요 (예: 전체 압축 전). 비우면 "수동 백업"이에요. 자리가 있으면 계속 보관으로 저장해요 (${BACKUP_KEEP_MAX}개까지).`, '');
            if (raw == null || raw === false) return;
            // The window belongs to the chat it was opened in.
            if (!stillSameChat(chatId)) return toastr.warning('그 사이 채팅이 바뀌어서 백업하지 않았어요. 창을 닫고 다시 열어 주세요.', APP_NAME);
            const saved = await saveBackup(String(raw).trim() || '수동 백업', { keep: true });
            if (!saved) return toastr.error('백업하지 못했어요.');
            toastr.success(saved === 'kept' ? '백업했어요. 계속 보관으로 저장했어요.' : `백업했어요. 계속 보관 자리(${BACKUP_KEEP_MAX}개)가 다 차서 보통 백업으로 저장했어요.`);
            await rerender();
        } else if (restore) {
            if (busy) return toastr.warning('작업 중에는 백업으로 되돌릴 수 없어요. 작업이 끝난 뒤에 해 주세요.');
            const item = list.find(b => b.at === Number(restore.dataset.restore));
            if (!item || !await lmConfirm('백업으로 되돌리기', `${esc(item.label)} (${new Date(item.at).toLocaleString()}) 백업으로 기억을 바꿀까요? 되돌리기로 취소할 수 있어요.${item.unsure ? '<br><br>⚠ 이름이 같은 다른 채팅의 백업일 수도 있어요.' : ''}`)) return;
            if (blockedAfterAsk(chatId)) return;
            try { await restoreMemory(item.data, '백업 복원'); } catch (err) { return toastr.error(esc(err.message), APP_NAME, { timeOut: 12000 }); }
            toastr.success('백업으로 되돌렸어요.');
            popup.completeCancelled();
        } else if (keep) {
            const result = await setBackupKeep(Number(keep.dataset.keep), keep.dataset.keepOn === '1', chatId);
            if (result === 'full') return toastr.warning(`계속 보관은 ${BACKUP_KEEP_MAX}개까지예요. 다른 백업의 보관을 먼저 풀어 주세요.`);
            if (!result) return toastr.error('백업을 찾지 못했어요. 창을 다시 열어 주세요.');
            await rerender();
        } else if (download) {
            const item = list.find(b => b.at === Number(download.dataset.download));
            if (item) downloadFile(`elephant-backup-${fileSafe(chatName(chatId))}-${item.at}.json`, JSON.stringify(item.data, null, 2));
        }
    });
    await popup.show();
}

// ---------------------------------------------------------------- carry memories into a new chat

function handoffKey() {
    const c = ctx();
    const id = c.groupId ? `g_${c.groupId}` : c.characters?.[c.characterId]?.avatar;
    return id ? `lm_handoff_${id}` : null;
}

function carryOver(memory) {
    const m = structuredClone(memory);
    const mark = (x) => { x.from = -1; x.to = -1; return x; };
    m.timeline.forEach(n => { mark(n); n.stale = false; n.msgCount = 0; });
    m.events.forEach(mark);
    (m.shifts || []).forEach(x => { x.start = -1; x.end = -1; });
    // Quiz questions point at messages of the old chat; its usage count is the old chat's too.
    m.evalSet = null;
    m.usage = null;
    m.archive.forEach(mark);
    (m.hooks || []).forEach(h => { h.from = -1; if (h.status === 'resolved') h.resolvedAt = -1; });
    m.timeline.forEach(n => { n.review = null; });
    m.saga.coversTo = -1;
    // v2.8.27: the parts of the story so far still named the old chat's messages in the prompt.
    (m.saga.parts || []).forEach(mark);
    m.ledger.entries.forEach(e => {
        e.updatedAt = -1;
        delete e.firstAt;
        (e.trail || []).forEach(t => { if (t.at >= 0) t.at = -1; });
    });
    // Notes about the old chat's own messages.
    m.liveTurns = [];
    m.checkpoint = null;
    m.statusBar = null;
    m.audit = null;
    carryFollow(m);
    (m.cast || []).forEach(member => {
        member.quotes.forEach(q => { if (q.at >= 0) q.at = -2; });
        member.growth.forEach(g => { g.at = -1; });
        // Message numbers mean nothing in the new chat; keep only which term was the newer one.
        const top = Math.max(0, ...(member.calls || []).filter(c => !c.manual).map(c => c.last ?? 0));
        (member.calls || []).forEach(c => { c.first = -1; if (!c.manual) c.last = (c.last ?? 0) - top - 1; });
    });
    if (m.ledger.scene) delete m.ledger.scene.at;
    Object.assign(m, { cursor: -1, memoAt: -1, hiddenRanges: [], history: [], opsSinceBackup: 0, tagVersion: 1 });
    return m;
}

async function saveHandoff() {
    const key = handoffKey();
    const lf = store();
    const memory = getMemory(false);
    if (!key || !lf) return toastr.warning('캐릭터 채팅에서만 쓸 수 있어요.');
    if (!hasAnything(memory)) return toastr.info('이어갈 기억이 아직 없어요.');
    await lf.setItem(key, { at: Date.now(), chatId: ctx().getCurrentChatId(), name: ctx().name2, memory: carryOver(memory), offered: [] });
    toastr.success('저장했어요. 이 캐릭터로 새 채팅을 열면 이어갈지 물어볼게요.', APP_NAME);
}

// chatId: the chat it was asked for in. Reading the store takes a moment, and another chat may
// be open by then (v2.8.36).
async function applyHandoff(data, chatId) {
    if (blockedAfterAsk(chatId)) return false;
    const current = getMemory(true);
    if (hasAnything(current) && !await lmConfirm('이어가기', '이 채팅에 이미 기억이 있어요. 이어온 기억으로 바꿀까요?')) return false;
    if (blockedAfterAsk(chatId)) return false;
    await restoreMemory({ ...data.memory, cursor: -1, memoAt: -1, hiddenRanges: [] }, '이어가기');
    toastr.success('이전 채팅의 기억을 이어받았어요.', APP_NAME);
    return true;
}

async function loadHandoff() {
    const key = handoffKey();
    const lf = store();
    if (!key || !lf) return toastr.warning('캐릭터 채팅에서만 쓸 수 있어요.');
    const chatId = chatMark();
    const data = await lf.getItem(key);
    if (!data) return toastr.info('저장된 이어가기 기억이 없어요. 이전 채팅의 기억장에서 "새 채팅으로 이어가기"를 먼저 눌러주세요.');
    if (data.chatId === chatName(chatId)) return toastr.info('기억을 저장한 바로 그 채팅이에요.');
    return applyHandoff(data, chatId);
}

const handoffAsking = new Set();

async function offerHandoff() {
    const chatId = chatMark();
    if (handoffAsking.has(chatId)) return;
    try {
        if (!hasChat() || hasContent(getMemory(false)) || ctx().chat.length > 4) return;
        if (externalTestRunning()) return noteExternalTest();
        const key = handoffKey();
        const lf = store();
        if (!key || !lf) return;
        handoffAsking.add(chatId);
        const data = await lf.getItem(key);
        if (!data || !stillSameChat(chatId) || data.chatId === chatName(chatId) || data.offered?.includes(chatName(chatId))) return;
        const ok = await lmConfirm('이어가기', `${data.name || '이 캐릭터'}와의 이전 채팅 기억이 있어요 (${new Date(data.at).toLocaleDateString()} 저장). 이 새 채팅으로 이어갈까요?`);
        // Noted once it was answered: a question that never got on screen is asked again. Read
        // anew, because a newer memory may have been saved for the next chat meanwhile.
        const now = await lf.getItem(key);
        if (now?.at === data.at) await lf.setItem(key, { ...now, offered: [...(now.offered || []), chatName(chatId)].slice(-50) });
        if (ok) await applyHandoff(data, chatId);
    } catch (err) {
        console.warn(LOG_PREFIX, 'hand-off offer failed', err);
    } finally {
        handoffAsking.delete(chatId);
    }
}

// ---------------------------------------------------------------- export

const WI_DEFAULTS = Object.freeze({
    key: [], keysecondary: [], comment: '', content: '', constant: false, vectorized: false, selective: true,
    selectiveLogic: 0, addMemo: true, order: 100, position: 0, disable: false, ignoreBudget: false,
    excludeRecursion: false, preventRecursion: false, matchPersonaDescription: false, matchCharacterDescription: false,
    matchCharacterPersonality: false, matchCharacterDepthPrompt: false, matchScenario: false, matchCreatorNotes: false,
    delayUntilRecursion: 0, probability: 100, useProbability: true, depth: 4, outletName: '', group: '',
    groupOverride: false, groupWeight: 100, scanDepth: null, caseSensitive: null, matchWholeWords: null,
    useGroupScoring: null, automationId: '', role: 0, sticky: null, cooldown: null, delay: null,
    characterFilterNames: [], characterFilterTags: [], characterFilterExclude: false, triggers: [],
});

function buildWorldInfo(memory) {
    const entries = {};
    let uid = 0;
    const add = (fields) => {
        entries[uid] = { ...structuredClone(WI_DEFAULTS), uid, displayIndex: uid, ...fields };
        uid++;
    };
    const frame = frameText(memory.frame);
    if (frame) add({ comment: '코끼리: 작품 설정', content: frame, constant: true, order: 90 });
    for (const m of memory.cast || []) {
        const body = castText({ ...memory, cast: [m] });
        if (body) add({ comment: `코끼리: 캐해 ${m.name}`, key: [m.name], content: body, constant: false, order: 92 });
    }
    if (memory.saga.text.trim()) add({ comment: '코끼리: 지금까지의 이야기', content: memory.saga.text.trim(), constant: true, order: 95 });
    for (const n of memory.timeline) {
        const keys = (n.keywords || []).slice(0, 10);
        add({ comment: `코끼리: ${n.title}`, key: keys, content: `${n.title}${n.when ? ` (${n.when})` : ''}: ${n.text}`, constant: keys.length === 0, order: 100 });
    }
    for (const e of memory.ledger.entries) {
        if (e.status === 'closed') continue;
        add({ comment: `코끼리 기록: ${CATEGORIES[e.cat] || e.cat} / ${e.key}`, key: [e.key], content: `${e.key}: ${e.value}${entryLimits(e)}`, constant: e.cat === 'note', order: 100 });
    }
    return { entries };
}

function buildMarkdown(memory) {
    const out = [`# 코끼리의 기억장`, '', `채팅: ${ctx().getCurrentChatId()}`, `기억된 지점: #${memory.cursor}`, ''];
    const frame = frameText(memory.frame);
    if (frame) out.push('## 작품 설정', '', frame, '');
    if (memory.cast?.length) {
        out.push('## 캐릭터', '');
        for (const m of memory.cast) {
            out.push(`### ${m.name}`, '');
            if (m.core) out.push(`- 핵심 캐해: ${m.core}`);
            if (m.speech) out.push(`- 말투 · 호칭: ${m.speech}`);
            for (const g of m.growth) out.push(`- ${g.once ? '한 번 보인 모습' : '변화'}: ${g.text}`);
            for (const q of m.quotes) out.push(`> ${q.text}`);
            out.push('');
        }
    }
    if (memory.saga.text.trim()) out.push('## 지금까지의 이야기', '', memory.saga.text.trim(), '');
    if (memory.timeline.length) {
        out.push('## 타임라인', '');
        for (const n of memory.timeline) {
            const where = n.from === -1 ? '이전 채팅' : `#${n.from}~#${n.to}`;
            out.push(`### ${n.tier === 'chapter' ? '챕터' : '에피소드'}: ${n.title}`, '', `${where}${n.when ? `, 작중 ${n.when}` : ''}, 중요도 ${n.importance}`, '', n.text, '');
        }
    }
    const sc = memory.ledger.scene;
    out.push('## 기록부', '', `현재 상황: ${[sc.time, sc.place, sc.present, sc.mood].filter(Boolean).join(' / ') || '-'}`, '');
    for (const [cat, label] of Object.entries(CATEGORIES)) {
        const list = memory.ledger.entries.filter(e => e.cat === cat);
        if (!list.length) continue;
        out.push(`### ${label}`, '');
        for (const e of list) {
            const extra = [e.knownBy?.length && `아는 사람: ${e.knownBy.join(', ')}`, e.due && `기한: ${e.due}`, e.status === 'closed' && '해결됨'].filter(Boolean);
            out.push(`- **${e.key}**: ${e.value}${extra.length ? ` (${extra.join(', ')})` : ''}`);
        }
        out.push('');
    }
    if (memory.hooks?.length) {
        out.push('## 복선', '');
        for (const h of memory.hooks) out.push(`- ${h.status === 'resolved' ? '[회수됨] ' : ''}${h.text}${h.how ? ` → ${h.how}` : ''}`);
        out.push('');
    }
    if (memory.events.length) {
        out.push('## 사건', '');
        for (const e of memory.events) out.push(`- ${e.from === -1 ? '이전 채팅' : `#${e.from}~#${e.to}`}${e.when ? `, ${e.when}` : ''}: ${e.text}`);
        out.push('');
    }
    return out.join('\n');
}

async function openExportMenu(getData) {
    const c = ctx();
    const name = fileSafe(c.getCurrentChatId());
    const wrap = document.createElement('div');
    const option = (id, ic, title, desc) => `
<button type="button" class="lm-export-option" data-export="${id}">
  ${icon(ic)}<span class="lm-export-text"><b>${title}</b><span class="lm-hint">${desc}</span></span>
</button>`;
    wrap.innerHTML = `<div class="lm-root lm-manager"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>내보내기</h3></div>
      <div class="lm-export-list">
        ${option('json', 'archive', '기억 백업 파일 (.json)', '그대로 다시 가져올 수 있는 전체 백업이에요.')}
        ${option('md', 'frame', '읽기용 문서 (.md)', '줄거리, 타임라인, 기록부, 사건을 사람이 읽기 좋게 정리해요.')}
        ${option('wi', 'wiki', '로어북 (월드인포 .json)', 'ST 월드인포에서 가져오기로 넣을 수 있는 형식이에요.')}
        ${option('settings', 'sliders', '확장 설정 (.json)', '이 확장의 설정만 저장해요. 다른 기기에서 가져오기로 똑같이 맞출 수 있어요.')}
      </div></div>`;
    applyThemeMode(wrap.firstElementChild);
    wrap.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-export]');
        if (!btn) return;
        const memory = getData();
        switch (btn.dataset.export) {
            case 'json': {
                const { history, ...data } = memory;
                downloadFile(`elephant-memory-${name}.json`, JSON.stringify(data, null, 2));
                break;
            }
            case 'md':
                downloadFile(`elephant-memory-${name}.md`, buildMarkdown(memory), 'text/markdown');
                break;
            case 'wi':
                downloadFile(`elephant-lorebook-${name}.json`, JSON.stringify(buildWorldInfo(memory), null, 2));
                break;
            case 'settings':
                downloadFile('elephant-settings.json', JSON.stringify({ type: 'dont-think-of-elephant-settings', version: 1, settings: { ...getSettings(), voyageApiKey: '', relayKey: '', relayGoogleKey: '' } }, null, 2));
                break;
        }
    });
    await new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', allowVerticalScrolling: true, leftAlign: true }).show();
}

function applyImportedSettings(data) {
    const s = getSettings();
    const given = data?.settings;
    if (!given || typeof given !== 'object' || Array.isArray(given)) throw new Error('설정 파일에 설정이 들어 있지 않아요.');
    const skipped = [];
    for (const key of Object.keys(defaultSettings)) {
        if (['voyageApiKey', 'relayKey', 'relayGoogleKey'].includes(key) && !given[key]) continue; // exports leave the keys out
        if (!Object.hasOwn(given, key)) continue;
        const value = cleanSettingValue(key, given[key]);
        if (value === undefined) skipped.push(key); else s[key] = value;
    }
    ctx().saveSettingsDebounced();
    syncSettingInputs();
    refreshInjection();
    updateStatus();
    return skipped;
}

// ---------------------------------------------------------------- injection presets

const INJECT_PRESETS = {
    stable: { label: '안정형 (추천)', desc: '기억은 캐릭터 설정 뒤에, 짧은 리마인더와 회상은 최근 대화 근처에 넣어요. 대부분의 모델에 잘 맞아요.', values: { injectPosition: 'in_prompt', injectRole: 'system', anchorEnabled: true, anchorDepth: 3, recallDepth: 2 } },
    recent: { label: '최근 강조형', desc: '긴 채팅에서 앞쪽 내용을 자주 놓칠 때. 기억 전체를 최근 대화 가까이에 넣어요.', values: { injectPosition: 'in_chat', injectDepth: 6, injectRole: 'system', anchorEnabled: true, anchorDepth: 2, recallDepth: 1 } },
    user: { label: '유저 메시지형', desc: 'system 지시를 약하게 따르는 모델용. 기억과 요약 지시를 유저 역할로 보내요.', values: { injectPosition: 'in_chat', injectDepth: 6, injectRole: 'user', anchorEnabled: true, anchorDepth: 2, recallDepth: 1, systemAsUser: true } },
    light: { label: '토큰 절약형', desc: '리마인더를 끄고 회상 양을 줄여서 토큰을 아껴요.', values: { injectPosition: 'in_prompt', injectRole: 'system', anchorEnabled: false, recallTopK: 3, recallTokenBudget: 800, recallDepth: 2 } },
};

// Set by every preset, so nothing of the one before is left.
const PRESET_ALWAYS = ['injectPosition', 'injectRole', 'anchorEnabled', 'recallDepth'];

function applyPreset(name) {
    const preset = INJECT_PRESETS[name];
    if (!preset) return;
    const s = getSettings();
    // v2.8.36: what only the preset before this one had set goes back to what it was. A value the
    // user changed since then is theirs and stays.
    const last = INJECT_PRESETS[s.injectPreset]?.values || {};
    const before = s.presetBefore || {};
    for (const key of Object.keys(last)) {
        if (s[key] === last[key] && !PRESET_ALWAYS.includes(key)) s[key] = before[key] ?? defaultSettings[key];
    }
    s.presetBefore = Object.fromEntries(Object.keys(preset.values).filter(k => !PRESET_ALWAYS.includes(k)).map(k => [k, s[k]]));
    Object.assign(s, preset.values, { injectPreset: name });
    ctx().saveSettingsDebounced();
    syncSettingInputs();
    refreshInjection();
    toastr.success(`"${preset.label}" 프리셋을 적용했어요.`);
}

function syncSettingInputs() {
    const root = document.getElementById('lm_settings');
    if (!root) return;
    const s = getSettings();
    root.querySelectorAll('[data-lm-setting]').forEach(el => {
        const key = el.dataset.lmSetting;
        if (el.type === 'checkbox') el.checked = !!s[key];
        else el.value = s[key];
    });
    const desc = root.querySelector('#lm_preset_desc');
    if (desc) desc.textContent = INJECT_PRESETS[s.injectPreset]?.desc || '';
    syncRelayFields(root);
    syncDependentFields(root);
}

// ---------------------------------------------------------------- questions about the story

let askBusy = false;
let askCtl = null;

// v2.8.6: 묻기 used to wait without any limit for meaning search, translation and the lorebook,
// so a slow embedding or proxy left it at "기억을 찾아보는 중…" for minutes. Each extra step now
// has a short limit and the keyword search (instant, no network) is always there to fall back on.
const ASK_STEP_MS = 6000;
const ASK_SEARCH_MS = 8000;

// Spoken question words and endings that only say "I forgot" or "tell me": 뭐더라, 누구였지,
// 있잖아. As search words they matched nothing in the notes and pushed real words down.
const KO_ASK_ENDINGS = ['이었더라', '였더라', '었더라', '았더라', '했더라', '더라고', '더라', '이었지', '였지', '었지', '았지', '했지', '이었나', '였나', '었나', '았나', '했나', '였던가', '었던가', '던가', '잖아요', '잖아'];
const KO_ASK_WORDS = new Set(['뭐', '뭔', '뭘', '뭐지', '뭐야', '무엇', '무슨', '누구', '누가', '언제', '어디', '어디서', '어떻게', '어땠', '왜', '몇', '어느', '그거', '그게', '그때', '있잖아', '알려줘', '말해줘', '혹시', '근데', '좀', '기억나', '기억나니', '기억해', '맞지', '맞나']);

function askSearchText(question) {
    const words = String(question || '').replace(/[?？!.,~…]+/g, ' ').split(/\s+/).filter(Boolean);
    const out = [];
    for (let w of words) {
        if (HANGUL_WORD_RE.test(w)) {
            for (const e of KO_ASK_ENDINGS) {
                if (w.length > e.length && w.endsWith(e)) { w = w.slice(0, -e.length); break; }
            }
            if (KO_ASK_WORDS.has(w) || KO_ASK_WORDS.has(koStem(w))) continue;
        }
        out.push(w);
    }
    return out.join(' ').trim() || String(question || '').trim();
}

// Names the memory knows, each with its other spellings: cast, wiki, and the two chat names.
function askKnownNames(memory) {
    const groups = [];
    for (const m of memory.cast || []) groups.push(memberNames(m));
    for (const p of memory.wiki?.pages || []) groups.push([p.title, ...(Array.isArray(p.aliases) ? p.aliases : [])]);
    const c = ctx();
    for (const n of [c.name1, c.name2]) if (n) groups.push([n]);
    return groups.map(g => [...new Set(g.map(x => String(x || '').trim()).filter(Boolean))]).filter(g => g.length);
}

// "준" in a question is "준 하트" in the notes, and their other names too. A word of the question
// that is a whole word of a known name (or the start of one, two syllables or more) brings in
// every spelling of that name, so keyword search meets the notes however they wrote it.
function askNameHints(memory, text) {
    const words = new Set();
    for (const w of String(text || '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) {
        words.add(w);
        const stem = koStem(w);
        if (stem) words.add(stem);
    }
    const hints = [];
    for (const group of askKnownNames(memory)) {
        const hit = group.some(name => (name.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
            .some(part => [...words].some(w => part === w || (w.length >= 2 && part.length > w.length && part.startsWith(w)))));
        if (hit) hints.push(...group);
        if (hints.length >= 8) break;
    }
    return [...new Set(hints)].slice(0, 8);
}

// One short call turns a casual question into the words the notes would use (Ye et al. 2023:
// standalone rewrites help keyword search most). Past the limit the question is used as it is.
async function askRewriteQueries(memory, question, signal) {
    const memLang = memoryLanguage(memory);
    const names = askKnownNames(memory).slice(0, 40).map(g => g.join(' / ')).join('\n');
    const system = `You turn a user's casual question about their role-play story into search queries for the story's memory notes. The question may use slang, a shortened name or nickname, typos or missing spaces. Write 1 to 3 short standalone queries: use full names from known_names, and add the words the notes would likely use (for example a "part-time job" may be written as work, a shift or the name of a shop). Write the queries in ${memLang || 'the language of the question'}. Reply with only: <queries>one query per line</queries>`;
    const user = `${names ? `<known_names>\n${names}\n</known_names>\n\n` : ''}<question>\n${question}\n</question>`;
    const out = await withTimeout(callModel(system, user, { task: 'recall', retries: 0, signal }), ASK_STEP_MS);
    return (extractTag(out, 'queries') || '').split('\n')
        .map(q => q.replace(/^[-*\d.)\s]+/, '').trim())
        .filter(q => q.length >= 2)
        .slice(0, 3);
}

// Meaning search with a time limit; past it, the same search with keywords only.
async function askRecall(memory, queries, opts, { log = true } = {}) {
    try {
        return await withTimeout(hybridRecall(memory, queries, opts), ASK_SEARCH_MS);
    } catch (err) {
        if (err?.message !== 'timeout') throw err;
        if (log) logActivity('recall', `묻기: 의미 검색이 ${ASK_SEARCH_MS / 1000}초 넘게 걸려서 키워드 검색으로 찾았어요`, 'warn');
        return hybridRecall(memory, queries, { ...opts, useDense: false });
    }
}

async function askMemory(question, { signal = null, onStep = null } = {}) {
    const s = getSettings();
    const step = (text) => { try { onStep?.(text); } catch { /* display only */ } };
    const stopped = () => { if (signal?.aborted) throw new Error('aborted'); };
    const memory = getMemory(false);
    if (!hasContent(memory)) {
        return { answer: '아직 코끼리가 기억한 이야기가 없어요. 먼저 압축해 주세요.', sources: [] };
    }
    step('질문 읽는 중');
    const plain = askSearchText(question);
    const hints = askNameHints(memory, plain);
    const queries = [[plain, ...hints].join(' ')];
    const memLang = memoryLanguage(memory);
    let rewritten = false;
    if (s.askRewrite) {
        try {
            const more = await askRewriteQueries(memory, question, signal);
            queries.push(...more);
            rewritten = more.length > 0;
        } catch (err) {
            stopped();
            console.warn(LOG_PREFIX, 'question rewrite skipped', err);
        }
    }
    if (!rewritten) {
        // A Korean question about notes in another language finds little by keywords;
        // search with a translated copy too. The answer is still written in Korean.
        if (memLang && !sameLanguage(memLang, scriptOf(question))) {
            try {
                const [translated] = await withTimeout(translateTexts([plain], memLang, { signal }), ASK_STEP_MS);
                if (translated && translated !== plain) queries.push(translated);
            } catch (err) {
                stopped();
                console.warn(LOG_PREFIX, 'question translation skipped', err);
            }
        }
        if (s.queryExpansion && !s.askRewrite) {
            try {
                queries.push(...await withTimeout(expandQueries(memory, [{ mes: question, name: ctx().name1, is_system: false }]), ASK_STEP_MS));
            } catch (err) {
                stopped();
                console.warn(LOG_PREFIX, 'query expansion skipped', err);
            }
        }
    }
    stopped();
    step('기억 찾는 중');
    const { results } = await askRecall(memory, queries, { topK: s.qnaTopK, budget: 3500 });
    stopped();
    const index = memory.timeline
        .map(n => `- ${n.title} (${rangeLabel(n.from, n.to)}${n.when ? `; in-story ${n.when}` : ''})`)
        .join('\n');
    const relevant = results.map(({ item }) => `- (${rangeLabel(item.from ?? -2, item.to ?? item.from ?? -2)}${item.when ? `; in-story ${item.when}` : ''}) ${item.display.replace(/\n+/g, ' / ')}`).join('\n');
    let lore = '';
    try {
        lore = await withTimeout(loreFor(`${question}\n${relevant}`, 1000), ASK_STEP_MS);
    } catch (err) {
        console.warn(LOG_PREFIX, 'lorebook skipped for the question', err);
    }
    stopped();
    step('답 쓰는 중');
    const system = getPrompt('ask');
    const user = [
        frameText(memory.frame) && `<story_frame>\n${frameText(memory.frame)}\n</story_frame>`,
        memory.saga.text.trim() && `<story_so_far>\n${memory.saga.text.trim()}\n</story_so_far>`,
        index && `<timeline_index>\n${index}\n</timeline_index>`,
        `<ledger>\n${ledgerText(memory.ledger, { includeClosed: true }) || '(empty)'}\n</ledger>`,
        relevant && `<relevant_memories>\n${relevant}\n</relevant_memories>`,
        lore && `<lorebook_reference>\n${lore}\n</lorebook_reference>`,
        `<question>\n${question}\n</question>`,
    ].filter(Boolean).join('\n\n');
    const answer = cleanOutput(await callModel(system, user, { task: 'recall', retries: 1, signal }));
    const sources = results.map(({ item }) => ({ kind: item.kind, from: item.from, to: item.to, when: item.when || '', text: item.display.slice(0, 300) }));
    memory.qna = [...(memory.qna || []), { q: question, a: answer, at: Date.now(), sources }].slice(-30);
    ctx().saveMetadataDebounced?.();
    return { answer, sources };
}

