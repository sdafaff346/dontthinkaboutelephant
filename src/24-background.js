// ---------------------------------------------------------------- compress in the background
// "다른 채팅 하면서 이 채팅 요약": each job works on a copy of a chat inside a hidden frame that
// runs a second copy of this script against that copy, so the user can keep chatting anywhere.
// - Several chats can wait in line; they run one after another.
// - Every finished stretch is written straight into that chat's file on the server (when the
//   chat is not open here), so it is there on every device, and closing the tab loses only the
//   stretch in progress.
// - The line is kept on this device: after a reload it offers to carry on.
// A chat that is open in this tab is never written from underneath; its result goes in when
// the job ends (or the next time it is opened).
const SELF_URL = (() => {
    try {
        const m = String(new Error().stack || '').match(/(https?:\/\/[^\s()]+\/index\.js)/);
        if (m) return m[1];
    } catch { /* below */ }
    try {
        return [...document.scripts].map(x => x.src).find(src => /\/index\.js(\?|$)/.test(src) && /elephant|long.?memory/i.test(src)) || '';
    } catch { return ''; }
})();

const BG_QUEUE_KEY = 'lm_bg_queue';
let bgJob = null;      // the running job
let bgQueue = [];      // chats waiting: [{ ref, label, settings, at }]
let bgNotice = null;   // the last finished job, for the status row
let bgPumping = false;
let bgResumeAsked = false;
let bgWaitingTab = null; // another tab of this device is running the line

// Two tabs share one line (it is kept on this device). Only one runs it at a time: the tab that
// runs it writes a heartbeat; another tab waits instead of compressing the same chat twice.
const BG_LOCK_KEY = 'lm_bg_lock';
const BG_LOCK_FRESH_MS = 15000;
const BG_TAB_ID = Math.random().toString(36).slice(2);

function bgOtherTab() {
    try {
        const l = JSON.parse(globalThis.localStorage?.getItem(BG_LOCK_KEY) || 'null');
        return l && l.tab !== BG_TAB_ID && Date.now() - Number(l.at || 0) < BG_LOCK_FRESH_MS ? l : null;
    } catch { return null; }
}

function bgHoldLock(on) {
    try {
        const ls = globalThis.localStorage;
        if (!ls) return;
        if (on) ls.setItem(BG_LOCK_KEY, JSON.stringify({ tab: BG_TAB_ID, at: Date.now(), label: bgJob?.label || '' }));
        else if (JSON.parse(ls.getItem(BG_LOCK_KEY) || 'null')?.tab === BG_TAB_ID) ls.removeItem(BG_LOCK_KEY);
    } catch { /* private mode: one tab is the usual case */ }
}

// How long a job may go without any sign of progress before it is given up: longer than the
// slowest model call with all its retries.
function bgStallMs(settings = getSettings()) {
    const perCall = (Number(settings.callTimeoutSec) || 180) * 1000 * ((Number(settings.retries) || 0) + 1);
    return Math.max(10 * 60 * 1000, perCall * 1.5);
}

// The mark (chatMark) of the chat a job is for.
function refMark(ref) {
    return chatMark(ref?.chatId, ref?.groupId ? `g_${ref.groupId}` : String(ref?.avatar || ''));
}

// A finished result waiting for a chat, also one an older version kept under the bare name.
async function bgLoad(mark) {
    const own = await store()?.getItem(bgKey(mark));
    if (own || chatName(mark) === mark) return own || null;
    const old = await store()?.getItem(bgKey(chatName(mark)));
    return old && refMark(old.ref) === mark ? old : null;
}

async function bgDrop(mark) {
    const old = chatName(mark) === mark ? null : await store()?.getItem(bgKey(chatName(mark)));
    await store()?.removeItem(bgKey(mark));
    if (old && refMark(old.ref) === mark) await store()?.removeItem(bgKey(chatName(mark)));
}

function bgKey(chatId) {
    return `lm_bg_${hashString(String(chatId))}`;
}

function bgRunningFor(chatId = chatMark()) {
    return !!bgJob && (bgJob.state === 'running' || bgJob.state === 'stopping') && refMark(bgJob.ref) === chatId;
}

function bgQueuedFor(chatId = chatMark()) {
    return bgQueue.some(q => refMark(q.ref) === chatId);
}

// What a compress or an edit in the memory book changes. (Character notes are left out: opening
// a chat can fill them in from the card, which is not a change the user made.)
function memoryFingerprint(memory) {
    const m = { ...emptyMemory(), ...(memory || {}) };
    return String(hashString(JSON.stringify([
        m.cursor ?? -1,
        m.saga?.text || '',
        (m.timeline || []).map(n => [n.id, n.title, n.text, n.when, n.importance, !!n.pinned]),
        (m.ledger?.entries || []).map(e => [e.cat, e.key, e.value, e.status, e.importance, !!e.pinned, e.knownBy || [], e.due || '']),
        (m.events || []).map(e => [e.id, e.text, e.importance]),
        (m.hooks || []).map(h => [h.id, h.text, h.status, h.importance]),
        (m.canon?.facts || []).map(f => f?.text ?? f),
    ])));
}

// Only for results stored by v2.8.32 to v2.8.35, which kept no more than these.
const BG_CAST_FIELDS = ['name', 'core', 'speech', 'self', 'aliases', 'calls', 'endings', 'levels', 'lockSpeech', 'lockCore'];

function withMeanwhile(result, current) {
    // A chat that was rewound meanwhile has another beginning: nothing to put side by side.
    if (result.base && (current?.cursor ?? -1) === (result.base.cursor ?? -1)) return mergeMeanwhile(result, current).memory;
    const out = structuredClone(result.memory);
    if (!current) return out;
    for (const k of BG_UNTOUCHED) if (current[k] !== undefined) out[k] = structuredClone(current[k]);
    const scene = current.ledger?.scene;
    if ((scene?.at ?? -1) > (out.ledger?.scene?.at ?? -1)) out.ledger.scene = structuredClone(scene);
    if (!Array.isArray(result.baseCast)) return out; // stored by an older version
    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const base = new Map(result.baseCast.map(m => [m.id, m]));
    const now = new Map((current.cast || []).map(m => [m.id, m]));
    out.cast = (out.cast || []).filter(m => now.has(m.id) || !base.has(m.id));
    for (const [id, m] of now) {
        const was = base.get(id);
        const mine = out.cast.find(x => x.id === id);
        if (!was) { if (!mine && !castFind(out, m.name)) out.cast.push(structuredClone(m)); continue; }
        if (mine) for (const k of BG_CAST_FIELDS) if (!same(m[k], was[k])) mine[k] = structuredClone(m[k]);
    }
    return out;
}

function messageHashes(chat, upTo) {
    const out = [];
    for (let i = 0; i <= upTo && i < chat.length; i++) out.push(hashString(String(chat[i]?.mes ?? '')));
    return out;
}

// For the copy of this script that runs inside the frame.
function detachedStatus() {
    const memory = getMemory(false);
    return { busy, progress: activity.progress || '', cursor: memory?.cursor ?? -1 };
}

// "Seraphina (11월 29일 11:05)": two chats with the same character must be told apart.
function chatLabel(name, chatId) {
    const id = String(chatId || '');
    const m = id.match(/(\d{4})-(\d{2})-(\d{2})\s*@(\d{2})h(\d{2})m/);
    const when = m ? `${Number(m[2])}월 ${Number(m[3])}일 ${m[4]}:${m[5]}` : (id && id !== name ? id.slice(0, 30) : '');
    return when ? `${name} (${when})` : name;
}

// Which file a chat lives in, so it can be read and written without opening it.
function currentChatRef() {
    const c = ctx();
    const chatId = c.getCurrentChatId?.();
    if (!chatId) return null;
    if (c.groupId) {
        const g = (c.groups || []).find(x => x.id === c.groupId);
        return { chatId, groupId: c.groupId, label: chatLabel(g?.name || '그룹', chatId) };
    }
    const ch = c.characters?.[c.characterId];
    if (!ch?.avatar) return null;
    return { chatId, characterId: c.characterId, avatar: ch.avatar, chName: ch.name, label: chatLabel(ch.name || c.name2 || '채팅', chatId) };
}

// v2.8.30: where the job's character is now. A job can wait through a reload, and the list may
// have been reordered since; the card file tells which one it is.
function bgCharacter(ref, characters) {
    const id = (characters || []).findIndex(c => c?.avatar === ref.avatar);
    return id >= 0 ? { id, name: characters[id].name || ref.chName } : { id: undefined, name: ref.chName };
}

async function readChatFile(ref) {
    const headers = ctx().getRequestHeaders();
    const res = ref.groupId
        ? await fetch('/api/chats/group/get', { method: 'POST', headers, body: JSON.stringify({ id: ref.chatId }) })
        : await fetch('/api/chats/get', { method: 'POST', headers, body: JSON.stringify({ ch_name: ref.chName, file_name: ref.chatId, avatar_url: ref.avatar }) });
    if (!res.ok) throw new Error(`채팅 파일을 읽지 못했어요 (${res.status})`);
    const data = await res.json();
    if (!Array.isArray(data) || !data.length) throw new Error('채팅 파일이 비어 있어요');
    // The first line is the header that carries chat_metadata.
    const hasHeader = !!data[0] && typeof data[0] === 'object' && 'chat_metadata' in data[0] && !('mes' in data[0]);
    const header = hasHeader ? data[0] : { chat_metadata: {}, user_name: 'unused', character_name: 'unused' };
    const messages = hasHeader ? data.slice(1) : data;
    header.chat_metadata = header.chat_metadata || {};
    return { header, messages };
}

async function writeChatFile(ref, header, messages) {
    const headers = ctx().getRequestHeaders();
    const chat = [header, ...messages];
    const res = ref.groupId
        ? await fetch('/api/chats/group/save', { method: 'POST', headers, body: JSON.stringify({ id: ref.chatId, chat }) })
        : await fetch('/api/chats/save', { method: 'POST', headers, body: JSON.stringify({ ch_name: ref.chName, file_name: ref.chatId, chat, avatar_url: ref.avatar }) });
    if (!res.ok) {
        let why = '';
        try { why = (await res.json())?.error || ''; } catch { /* plain status */ }
        throw new Error(why === 'integrity' ? '다른 곳에서 그 채팅 파일이 바뀌어서 쓰지 않았어요' : `채팅 파일을 저장하지 못했어요 (${res.status})`);
    }
}

// Tags and hidden flags on a message list for a memory, the way a compress leaves them.
function retagMessages(messages, oldMemory, newMemory) {
    const last = messages.length - 1;
    for (const msg of messages) if (msg?.extra) delete msg.extra.lm_owner;
    const tag = (from, to, owner) => {
        for (let i = Math.max(0, from); i <= Math.min(to, last); i++) {
            const msg = messages[i];
            if (!msg) continue;
            msg.extra = msg.extra || {};
            msg.extra.lm_owner = owner;
            msg.extra.lm_at = i; // as tagMessages does: later deletions count from here (v2.8.27)
            msg.extra.lm_sig = hashString(String(msg.mes ?? ''));
        }
    };
    if (newMemory.saga?.text && newMemory.saga.coversTo >= 0) tag(0, newMemory.saga.coversTo, SAGA_OWNER);
    for (const n of newMemory.timeline || []) if (n.from >= 0) tag(n.from, n.to, n.id);
    const before = new Set(rangesToList(oldMemory?.hiddenRanges || []));
    const after = new Set(rangesToList(newMemory.hiddenRanges || []));
    messages.forEach((msg, i) => {
        if (!msg) return;
        if (after.has(i)) {
            msg.is_system = true;
            msg.extra = msg.extra || {};
            msg.extra.lm_hidden = true;
        } else if (before.has(i)) {
            msg.is_system = false;
            if (msg.extra) delete msg.extra.lm_hidden;
        }
    });
}

// Puts a result into a chat that is not open here. Returns 'ok', 'open', 'behind', 'changed',
// 'edited' (the memory there was changed by hand meanwhile: asked about when it is opened).
async function writeResultToChat(result) {
    const ref = result.ref;
    if (!ref || stillSameChat(refMark(ref))) return 'open';
    // v2.8.36: everything that takes time comes before the file is read, so that a message saved
    // from another tab has next to no time to fall between the reading and the writing.
    const lf = store();
    const mark = refMark(ref);
    let kept = null;
    let older = null; // kept under the bare chat name by an older version
    if (lf) {
        try { kept = await lf.getItem(undoKey(mark)); if (!kept && mark !== chatName(mark)) older = await lf.getItem(undoKey(chatName(mark))); } catch (err) { console.warn(LOG_PREFIX, 'undo steps not loaded', err); }
    }
    const { header, messages } = await readChatFile(ref);
    const oldMem = header.chat_metadata[META_KEY] || null;
    const cursor = result.memory.cursor;
    if ((oldMem?.cursor ?? -1) >= cursor) return 'behind';
    const same = messages.length > cursor && result.hashes.every((h, i) => hashString(String(messages[i]?.mes ?? '')) === h);
    if (!same) return 'changed';
    if (bgConflict(result, oldMem, messages)) return 'edited';
    // v2.8.8: that chat's undo steps are in the browser (or still in a file saved before v2.8.8).
    let history = Array.isArray(oldMem?.history) ? oldMem.history.slice() : [];
    if (!history.length) history = Array.isArray(kept) ? kept.slice() : ownSteps(older, oldMem);
    if (oldMem && getSettings().maxUndo > 0) {
        history.push({ label: `백그라운드 압축 #${(oldMem.cursor ?? -1) + 1}-#${cursor}`, at: Date.now(), snap: snapshot({ ...emptyMemory(), ...oldMem }) });
        while (history.length > getSettings().maxUndo) history.shift();
    }
    const newMem = withMeanwhile(result, oldMem);
    delete newMem.history;
    retagMessages(messages, oldMem, newMem);
    header.chat_metadata[META_KEY] = newMem;
    // The chat may have been opened while the file was being read.
    if (stillSameChat(refMark(ref))) return 'open';
    await writeChatFile(ref, header, messages);
    if (lf) {
        try { await storeUndo(lf, mark, history); undoSaved.delete(mark); } catch (err) { console.warn(LOG_PREFIX, 'undo steps not stored', err); }
    }
    return 'ok';
}

async function bgSave(result) {
    try { await store()?.setItem(bgKey(refMark(result.ref) ?? result.chatId), result); } catch (err) { console.warn(LOG_PREFIX, 'background result not stored', err); }
}

async function bgSaveQueue() {
    try {
        const list = [...(bgJob && bgJob.state !== 'done' ? [{ ref: bgJob.ref, label: bgJob.label, settings: bgJob.settings, at: bgJob.startedAt }] : []), ...bgQueue];
        if (list.length) await store()?.setItem(BG_QUEUE_KEY, list);
        else await store()?.removeItem(BG_QUEUE_KEY);
    } catch (err) { console.warn(LOG_PREFIX, 'background queue not stored', err); }
}

function bgSnapshot(job) {
    const memory = job.win.getMemory(false);
    if (!memory) return null;
    const { history, ...data } = memory;
    return {
        chatId: job.ref.chatId,
        ref: job.ref,
        label: job.label,
        at: Date.now(),
        baseCursor: job.baseCursor,
        baseFp: job.baseFp,
        lastFp: job.lastFp,
        base: job.base,
        hashes: job.hashes.slice(0, memory.cursor + 1),
        marks: job.marks.slice(0, memory.cursor + 1),
        memory: JSON.parse(JSON.stringify(data)),
    };
}

// Keeps what is done: in the chat's own file when it is not open here, and on this device.
async function bgKeep(job, { partial }) {
    const result = bgSnapshot(job);
    if (!result || result.memory.cursor <= job.baseCursor) return null;
    result.partial = partial;
    await bgSave(result);
    try {
        const outcome = await writeResultToChat(result);
        if (outcome === 'ok') {
            job.written = result.memory.cursor;
            job.lastFp = memoryFingerprint(result.memory);
            result.lastFp = job.lastFp;
            // The file now holds what this job learned; only what differs from it is the user's.
            job.base = result.base = bgBaseline(result.memory);
            await bgSave(result);
        }
        // The last stretch was already written by the progress save a moment ago: that is done,
        // not "open the chat to put it in".
        if (outcome === 'behind' && job.written >= result.memory.cursor) return 'ok';
        return outcome;
    } catch (err) {
        console.warn(LOG_PREFIX, 'background result not written to the chat file', err);
        return 'later';
    }
}

// Starts a job for a chat. The chat that is open is copied from memory (it may have changes
// that are not saved yet); any other chat is read from its file.
async function runBackgroundJob(entry) {
    const ref = entry.ref;
    const isOpen = stillSameChat(refMark(ref));
    let chat;
    let meta;
    if (isOpen) {
        await persistChat();
        const c = ctx();
        chat = structuredClone(c.chat.map(m => ({ ...m, swipes: undefined, swipe_info: undefined })));
        meta = structuredClone(c.chatMetadata || {});
    } else {
        const file = await readChatFile(ref);
        chat = file.messages.map(m => ({ ...m, swipes: undefined, swipe_info: undefined }));
        meta = file.header.chat_metadata;
    }
    const baseMemory = { ...emptyMemory(), ...(meta[META_KEY] || {}) };
    const settings = { ...structuredClone(entry.settings || getSettings()) };
    Object.assign(settings, { previewBeforeSave: false, vectorEnabled: false, webFont: false, quickButton: false, checkContradictions: false, liveStateUpdate: false, autoBackupEvery: 0, autoCompress: false });
    const real = SillyTavern.getContext();
    const name1 = real.name1;
    const who = ref.groupId ? { id: ref.characterId, name: real.name2 } : bgCharacter(ref, real.characters);
    const name2 = who.name || real.name2;
    const keepRecent = Number(settings.keepRecent) || 0;
    const end = chat.length - 1 - keepRecent;
    if (end <= (baseMemory.cursor ?? -1)) return { nothing: true };

    const fixed = {
        chat,
        chatMetadata: meta,
        name1,
        name2,
        characterId: who.id,
        groupId: ref.groupId,
        extensionSettings: new Proxy({}, { get: (_t, k) => (k === MODULE ? settings : SillyTavern.getContext().extensionSettings[k]), has: (_t, k) => k === MODULE || k in SillyTavern.getContext().extensionSettings }),
        getCurrentChatId: () => ref.chatId,
        saveSettingsDebounced() {},
        saveMetadataDebounced() {},
        async saveMetadata() {},
        async saveChat() {},
        setExtensionPrompt() {},
        eventSource: { on() {}, once() {}, removeListener() {}, emit: async () => {} },
        substituteParams: (t) => String(t ?? '').replace(/\{\{user\}\}/gi, name1 || '').replace(/\{\{char\}\}/gi, name2 || ''),
        Popup: Object.assign(function Popup() { this.show = async () => null; }, { show: { confirm: async () => true, input: async () => null, text: async () => null } }),
        callGenericPopup: async () => null,
        executeSlashCommandsWithOptions: async () => ({}),
        loader: null,
    };
    // Anything else (model calls, request headers, world info, the character list) is the real thing.
    const fake = new Proxy(fixed, { get: (t, k) => (k in t ? t[k] : SillyTavern.getContext()[k]) });

    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.dataset.lmBg = '1';
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden;';
    document.body.appendChild(frame);
    const win = frame.contentWindow;
    const errors = [];
    const quiet = () => ({ hide() {}, remove() {} });
    win.__LM_DETACHED__ = true;
    win.SillyTavern = { getContext: () => fake, libs: SillyTavern.libs };
    win.toastr = { success: quiet, info: quiet, warning: (m, t) => { errors.push(`${t || ''} ${m || ''}`.trim()); return quiet(); }, error: (m, t) => { errors.push(`${t || ''} ${m || ''}`.trim()); return quiet(); }, clear() {}, remove() {} };
    win.moment = globalThis.moment;
    try {
        await new Promise((resolve, reject) => {
            const sc = win.document.createElement('script');
            sc.src = SELF_URL;
            sc.onload = resolve;
            sc.onerror = () => reject(new Error('스크립트를 불러오지 못했어요'));
            (win.document.head || win.document.documentElement).appendChild(sc);
        });
        if (typeof win.runCompress !== 'function' || typeof win.getMemory !== 'function') throw new Error('백그라운드 작업을 준비하지 못했어요');
    } catch (err) {
        frame.remove();
        throw err;
    }

    const job = bgJob = {
        ref, label: entry.label, settings: entry.settings, frame, win, errors,
        baseCursor: baseMemory.cursor ?? -1,
        baseFp: memoryFingerprint(baseMemory),
        base: bgBaseline(baseMemory),
        lastFp: null,
        hashes: messageHashes(chat, end),
        marks: messageMarks(chat, end),
        target: end,
        state: 'running',
        startedAt: Date.now(),
        lastSaved: baseMemory.cursor ?? -1,
        written: -1,
        progress: '',
        lastMove: Date.now(),
        seen: '',
    };
    let killNow = null;
    const killed = new Promise(resolve => { killNow = resolve; });
    job.kill = (why) => {
        if (job.killedWhy) return;
        job.killedWhy = why;
        if (why) errors.push(why);
        try { win.runStop({ quiet: true }); } catch { /* frame gone */ }
        killNow();
    };
    const stallMs = bgStallMs(settings);
    await bgSaveQueue();
    logActivity('compress', `백그라운드 압축 시작 · ${entry.label} · #${job.baseCursor + 1}~#${end}`);
    job.timer = setInterval(() => {
        bgHoldLock(true);
        const now = Date.now();
        // The frame went away (or the page tore it down): end the job with what is kept.
        if (!frame.isConnected || !frame.contentWindow) { job.kill('작업 창이 닫혔어요'); return; }
        // A stop that the model call does not answer to is finished from outside.
        if (job.state === 'stopping' && now - (job.stopAt || now) > 45000) { job.kill(''); return; }
        if (now - job.lastMove > stallMs) { job.kill(`${Math.round(stallMs / 60000)}분 넘게 진행이 없어서 멈췄어요`); return; }
        if (job.saving) return;
        try {
            const st = win.detachedStatus();
            const sign = `${st.cursor}|${st.progress}`;
            if (sign !== job.seen) { job.seen = sign; job.lastMove = now; }
            job.progress = st.progress;
            if (st.cursor > job.lastSaved) {
                job.lastSaved = st.cursor;
                job.saving = true;
                bgKeep(job, { partial: true }).finally(() => { job.saving = false; });
            }
        } catch { /* frame is going away */ }
        renderLive();
    }, 2000);
    renderLive();
    updateStatus();

    await Promise.race([
        Promise.resolve().then(() => win.runCompress({ all: true, skipGaps: true })).catch(err => errors.push(errorDetail(err))),
        killed,
    ]);
    clearInterval(job.timer);
    const waitSave = Date.now();
    while (job.saving && Date.now() - waitSave < 30000) await sleep(200);
    job.saving = false;
    const stopped = job.state === 'stopping';
    let result = null;
    let outcome = null;
    try {
        result = bgSnapshot(job);
        if (result && result.memory.cursor > job.baseCursor) outcome = await bgKeep(job, { partial: !(result.memory.cursor >= job.target) });
    } catch (err) { errors.push(errorDetail(err)); }
    try { frame.remove(); } catch { /* gone */ }
    job.state = 'done';
    return { job, result, outcome, stopped, errors };
}

async function startBackgroundCompress({ asked = false } = {}) {
    if (!getSettings().bgCompress) return toastr.info('백그라운드 압축이 꺼져 있어요. 설정 → 자동에서 켤 수 있어요.', APP_NAME);
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    if (busy) return toastr.warning('이미 작업 중입니다.');
    if (!SELF_URL) return toastr.warning('이 브라우저에서는 백그라운드 압축을 시작할 수 없어요. 보통 압축을 써 주세요.');
    const ref = currentChatRef();
    if (!ref) return toastr.warning('이 채팅은 백그라운드로 압축할 수 없어요. 보통 압축을 써 주세요.');
    if (bgRunningFor(refMark(ref)) || bgQueuedFor(refMark(ref))) return toastr.info('이 채팅은 이미 백그라운드 압축 중이거나 줄에 있어요.', APP_NAME);
    const { start, end, count } = unsummarizedRange();
    const batches = count > 0 ? planBatches(start, end) : [];
    if (!batches.length) return toastr.info(`압축할 메시지가 없습니다. (최근 ${getSettings().keepRecent}개는 원본 유지)`);
    const running = bgJob && bgJob.state !== 'done';
    if (!asked) {
        const est = estimateCompress(batches);
        const ok = await lmConfirm(running ? '백그라운드 압축 줄에 넣기' : '백그라운드로 압축',
            `<p><b>${esc(ref.label)}</b> 채팅의 #${start}~#${end}를 ${batches.length}구간으로 요약해요. 예상: ${estimateText(est)}</p>
${running ? `<p>지금 <b>${esc(bgJob.label)}</b> 채팅을 압축하고 있어요. 끝나면 이어서 해요.${bgQueue.length ? ` (앞에 ${bgQueue.length}개 더 있어요)` : ''}</p>` : ''}
<p>시작한 뒤에는 다른 채팅으로 가서 대화해도 계속돼요. 끝난 구간은 바로 그 채팅에 저장돼서, 다른 기기에서 열어도 들어가 있어요.</p>
<p class="lm-hint">실리태번 탭은 열어 두세요. 탭을 닫거나 새로고침하면 하던 구간만 멈추고, 다시 열면 이어서 할지 물어봐요.</p>`,
            { okButton: running ? '줄에 넣기' : '백그라운드로 시작', cancelButton: '그만두기' });
        if (!ok) return;
    }
    await persistChat();
    bgQueue.push({ ref, label: ref.label, settings: structuredClone(getSettings()), at: Date.now() });
    await bgSaveQueue();
    toastr.info(running ? `줄에 넣었어요. 앞의 ${bgQueue.length}개가 끝나면 시작해요.` : '백그라운드에서 압축을 시작했어요. 다른 채팅으로 가도 계속돼요.', APP_NAME);
    renderLive();
    bgPump();
}

// Runs the line, one chat after another.
async function bgPump() {
    if (bgPumping) return;
    bgPumping = true;
    try {
        while (bgQueue.length) {
            // Another tab is running the line: wait for it instead of doing the same chat twice.
            for (let other = bgOtherTab(); other; other = bgOtherTab()) {
                if (bgWaitingTab?.tab !== other.tab) { bgWaitingTab = other; renderLive(); }
                await sleep(5000);
                if (!bgQueue.length) break;
            }
            if (bgWaitingTab) { bgWaitingTab = null; renderLive(); }
            if (!bgQueue.length) break;
            bgHoldLock(true);
            const entry = bgQueue.shift();
            let out;
            try {
                out = await runBackgroundJob(entry);
            } catch (err) {
                bgJob = null;
                bgNotice = { label: entry.label, text: `시작하지 못했어요 · ${errorDetail(err).slice(0, 120)}`, level: 'err', at: Date.now() };
                logActivity('compress', `백그라운드 압축 · ${entry.label} · ${bgNotice.text}`, 'warn');
                await bgSaveQueue();
                renderLive();
                continue;
            }
            if (out?.nothing) {
                bgJob = null;
                await bgSaveQueue();
                continue;
            }
            await bgFinish(out);
            bgJob = null;
            await bgSaveQueue();
            renderLive();
            updateStatus();
        }
    } finally {
        bgPumping = false;
        bgHoldLock(false);
    }
}

async function bgFinish({ job, result, outcome, stopped, errors }) {
    const label = job.label;
    const chatId = refMark(job.ref);
    const advanced = !!result && result.memory.cursor > job.baseCursor;
    const lastErr = errors.length ? errors[errors.length - 1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 120) : '';
    if (!advanced) {
        bgNotice = { label, text: stopped ? '중지했어요. 끝난 구간이 없어요' : `끝내지 못했어요${lastErr ? ` · ${lastErr}` : ''}`, level: stopped ? 'warn' : 'err', at: Date.now() };
        try { await bgDrop(chatId); } catch { /* nothing stored */ }
        logActivity('compress', `백그라운드 압축 · ${label} · ${bgNotice.text}`, 'warn');
        if (!stopped) toastr.error(esc(bgNotice.text), `${label} 백그라운드 압축`, { timeOut: 15000 });
        if (!stopped) notifyWorkDone(`${label} · 백그라운드 압축을 ${bgNotice.text}`);
        return;
    }
    const reached = result.memory.cursor;
    const tail = reached >= job.target ? '' : stopped ? ' (중지해서 여기까지만)' : ` (#${reached}까지만 끝났어요${lastErr ? `: ${lastErr}` : ''})`;
    if (stillSameChat(chatId)) {
        // Another job may be running in this chat right now; try again a few times.
        let applied = await applyBackgroundResult({ quiet: false });
        for (let k = 0; k < 6 && !applied && stillSameChat(chatId) && busy; k++) {
            await sleep(5000);
            applied = await applyBackgroundResult({ quiet: false });
        }
        if (!applied && await bgLoad(chatId)) bgNotice = { label, text: `요약이 끝났어요${tail}. 이 채팅을 다시 열면 기억에 넣어요`, level: 'ok', at: Date.now(), chatId };
        else bgNotice = { label, text: `요약이 끝나서 기억에 넣었어요${tail}`, level: tail ? 'warn' : 'ok', at: Date.now() };
        notifyWorkDone(`${label} · ${bgNotice.text}`);
        return;
    }
    if (outcome === 'ok') {
        try { await bgDrop(chatId); } catch { /* fine */ }
        bgNotice = { label, text: `요약이 끝나서 그 채팅에 저장했어요${tail}`, level: tail ? 'warn' : 'ok', at: Date.now() };
        toastr.success(`${esc(label)} 채팅 요약이 끝나서 그 채팅에 저장했어요${esc(tail)}.`, APP_NAME, { timeOut: 10000 });
    } else if (outcome === 'changed') {
        try { await bgDrop(chatId); } catch { /* fine */ }
        bgNotice = { label, text: '요약하는 동안 그 채팅의 메시지가 바뀌어서 저장하지 않았어요. 다시 압축해 주세요', level: 'warn', at: Date.now() };
        toastr.warning(esc(bgNotice.text), `${label} 백그라운드 압축`, { timeOut: 12000 });
    } else {
        bgNotice = { label, text: `요약이 끝났어요${tail}. 그 채팅을 열면 기억에 넣어요`, level: tail ? 'warn' : 'ok', at: Date.now(), chatId };
        toastr.success(`${esc(label)} 채팅 요약이 끝났어요${esc(tail)}. 그 채팅을 열면 기억에 넣어요.`, APP_NAME, { timeOut: 12000 });
    }
    logActivity('compress', `백그라운드 압축 끝 · ${label} · ${bgNotice.text}`);
    notifyWorkDone(`${label} · ${bgNotice.text}`);
}

function stopBackgroundCompress() {
    if (bgQueue.length) {
        const n = bgQueue.length;
        bgQueue = [];
        bgSaveQueue();
        toastr.info(`줄에 있던 ${n}개도 뺐어요.`, APP_NAME);
    }
    if (!bgJob || bgJob.state !== 'running') { renderLive(); return; }
    bgJob.state = 'stopping';
    bgJob.stopAt = Date.now();
    try { bgJob.win.runStop({ quiet: true }); } catch { /* frame gone */ }
    toastr.info('백그라운드 압축을 멈추는 중이에요. 끝난 구간은 남아요.', APP_NAME);
    renderLive();
}

// After a reload: a line that was interrupted is offered again.
async function resumeBackgroundQueue() {
    if (globalThis.__LM_DETACHED__ || bgJob || bgQueue.length) return;
    // The line belongs to another tab that is still working on it.
    if (bgOtherTab()) return;
    let list = null;
    try { list = await store()?.getItem(BG_QUEUE_KEY); } catch { return; }
    if (!Array.isArray(list) || !list.length) return;
    // Results finished before the tab closed go in first.
    for (const e of list) {
        try {
            const r = await bgLoad(refMark(e.ref));
            if (r?.ref && !stillSameChat(refMark(e.ref))) {
                const outcome = await writeResultToChat(r).catch(() => 'later');
                if (outcome === 'ok' || outcome === 'behind' || outcome === 'changed') await bgDrop(refMark(e.ref));
            }
        } catch { /* try again later */ }
    }
    const names = list.map(e => e.label).join(', ');
    const ok = await lmConfirm('멈춘 백그라운드 압축',
        `<p>탭을 닫거나 새로고침해서 멈춘 백그라운드 압축이 있어요: <b>${esc(names)}</b></p><p>끝난 구간은 이미 저장돼 있어요. 남은 부분을 이어서 할까요?</p>`,
        { okButton: '이어서 하기', cancelButton: '그만두기' });
    if (!ok) {
        try { await store()?.removeItem(BG_QUEUE_KEY); } catch { /* fine */ }
        return;
    }
    bgQueue = list;
    await bgSaveQueue();
    renderLive();
    bgPump();
}

// Puts a finished background result into the open chat, if there is one for it and the chat
// still is what the job summarized.
async function applyBackgroundResult({ quiet = true } = {}) {
    const lf = store();
    if (!lf || !hasChat() || globalThis.__LM_DETACHED__) return false;
    const chatId = chatMark();
    if (bgRunningFor(chatId)) return false;
    let result = null;
    try { result = await bgLoad(chatId); } catch { return false; }
    if (!result || result.chatId !== chatName(chatId) || !result.memory) return false;
    if (!stillSameChat(chatId) || busy) return false;
    const drop = async () => { try { await bgDrop(chatId); } catch { /* fine */ } };
    const memory = getMemory(true);
    const { chat } = ctx();
    const cursor = result.memory.cursor;
    if (cursor <= memory.cursor) { await drop(); return false; }
    // The messages it summarized must still be there, unchanged.
    const unchanged = () => chat.length > cursor && result.hashes.every((h, i) => hashString(String(chat[i]?.mes ?? '')) === h);
    const refuse = async () => {
        await drop();
        toastr.warning('백그라운드로 요약한 뒤에 그 구간의 메시지가 바뀌거나 지워져서, 그 요약은 넣지 않았어요. 다시 압축해 주세요.', APP_NAME, { timeOut: 12000 });
        logActivity('compress', '백그라운드 압축 결과를 넣지 않았어요: 요약한 메시지가 그 뒤에 바뀌었어요', 'warn');
        return false;
    };
    if (!unchanged()) return refuse();
    const conflict = bgConflict(result, memory, chat);
    if (conflict) {
        const ok = await lmConfirm('백그라운드 압축 결과',
            `<p>${BG_CONFLICT_TEXT[conflict]}</p><p class="lm-hint">넣은 뒤에도 기억장의 되돌리기로 돌아갈 수 있어요.</p>`,
            { okButton: '결과 넣기', cancelButton: '버리기' });
        if (!ok) { await drop(); return false; }
        if (!stillSameChat(chatId) || busy) return false;
        // The window can stay open for long: the messages and the memory are looked at again.
        if (!unchanged()) return refuse();
        if (cursor <= memory.cursor) { await drop(); return false; }
    }
    const before = memory.cursor;
    await restoreMemory(withMeanwhile(result, memory), `백그라운드 압축 #${before + 1}-#${cursor}`);
    await drop();
    if (bgNotice?.chatId === chatId) bgNotice = null;
    decorateAll();
    logActivity('compress', `백그라운드 압축 결과를 기억에 넣었어요 · #${before + 1}~#${cursor}${result.partial ? ' (끝난 구간까지)' : ''}`);
    toastr.success(`백그라운드에서 요약한 결과를 기억에 넣었어요 (#${cursor}까지).`, APP_NAME, { timeOut: quiet ? 6000 : 9000 });
    emitElephantEvent(ELEPHANT_EVENTS.compressed, { upTo: cursor, background: true });
    renderLive();
    return true;
}


// Closing or reloading the tab stops the stretch in progress: the browser asks first.
if (!globalThis.__LM_DETACHED__) {
    globalThis.addEventListener?.('beforeunload', (e) => {
        if (bgJob?.state === 'running' && getSettings().bgCompress) {
            e.preventDefault();
            e.returnValue = '';
        }
    });
}
