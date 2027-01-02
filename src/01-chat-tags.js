// ---------------------------------------------------------------- hidden ranges

function addRange(ranges, from, to) {
    const all = [...ranges, [from, to]].sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const [a, b] of all) {
        const last = merged[merged.length - 1];
        if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
        else merged.push([a, b]);
    }
    return merged;
}

function rangesToList(ranges) {
    const out = [];
    // Normally [from, to] pairs; tolerate {from, to} objects from hand-edited or imported memories.
    for (const r of Array.isArray(ranges) ? ranges : []) {
        const a = Array.isArray(r) ? r[0] : r?.from;
        const b = Array.isArray(r) ? r[1] : r?.to;
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        for (let i = a; i <= b; i++) out.push(i);
    }
    return out;
}

function listToRanges(list) {
    let ranges = [];
    for (const i of [...list].sort((a, b) => a - b)) ranges = addRange(ranges, i, i);
    return ranges;
}

const ownHideToggles = new Set();
function setHidden(indices, hide) {
    const { chat } = ctx();
    for (const i of indices) ownHideToggles.add(i);
    setTimeout(() => { for (const i of indices) ownHideToggles.delete(i); }, 1500);
    for (const i of indices) {
        const msg = chat[i];
        if (!msg) continue;
        msg.is_system = hide;
        const block = document.querySelector(`#chat .mes[mesid="${i}"]`);
        if (block) block.setAttribute('is_system', String(hide));
    }
}

// ---------------------------------------------------------------- message tags
// Every summarized message carries extra.lm_owner (the memory node covering it), so
// deletions and edits can be traced even after message indices shift.

const SAGA_OWNER = 'saga';

function rangeIndices(from, to) {
    const out = [];
    for (let i = from; i <= to; i++) out.push(i);
    return out;
}

function tagMessages(indices, ownerId) {
    const { chat } = ctx();
    for (const i of indices) {
        const msg = chat[i];
        if (!msg) continue;
        msg.extra = msg.extra || {};
        msg.extra.lm_owner = ownerId;
        // Where the message was when tagged. After a deletion, old -> new positions of these
        // messages tell exactly how every stored message number has to move.
        msg.extra.lm_at = i;
        // Fingerprint of the summarized text, so a change made by another extension (which may
        // only announce MESSAGE_UPDATED, not MESSAGE_EDITED) can still be told apart from a redraw.
        msg.extra.lm_sig = hashString(String(msg.mes ?? ''));
    }
}

function retagOwners(fromIds, toId) {
    const set = new Set(fromIds);
    for (const msg of ctx().chat) {
        if (msg?.extra?.lm_owner && set.has(msg.extra.lm_owner)) msg.extra.lm_owner = toId;
    }
}

// v2.8.30: a word of one Hangul syllable ("진", "검") is part of countless others (사진, 진짜, 검사).
// It counts only when it stands alone, with or without a particle or a form of address behind it.
const LONE_TAIL = '(?:이(?=[가는를도의랑와에야]))?(?:이라고|라고|에게서|한테서|에게|한테|에서|으로|까지|부터|처럼|보다|이랑|하고|이나|이라|께서|은|는|이|가|을|를|의|에|와|과|도|만|로|랑|야|아|씨|님|들|군|양)?(?![가-힣])';

function loneSyllable(text, syllable) {
    return new RegExp(`(?<![가-힣])${syllable}${LONE_TAIL}`).test(String(text || ''));
}

function clearTags() {
    for (const msg of ctx().chat) {
        if (!msg?.extra) continue;
        delete msg.extra.lm_owner;
        delete msg.extra.lm_hidden;
    }
}

// Rebuilds tags from stored ranges (migration, undo, import).
function retagFromRanges(memory) {
    const { chat } = ctx();
    const last = chat.length - 1;
    for (const msg of chat) {
        if (msg?.extra) delete msg.extra.lm_owner;
    }
    if (memory.saga.text && memory.saga.coversTo >= 0) {
        tagMessages(rangeIndices(0, Math.min(memory.saga.coversTo, last)), SAGA_OWNER);
    }
    for (const node of memory.timeline) {
        if (node.from < 0) continue;
        const to = Math.min(node.to, last);
        tagMessages(rangeIndices(node.from, to), node.id);
        node.msgCount = Math.max(0, to - node.from + 1);
    }
    const hidden = new Set(rangesToList(memory.hiddenRanges));
    chat.forEach((msg, i) => {
        if (!msg) return;
        if (hidden.has(i)) {
            msg.extra = msg.extra || {};
            msg.extra.lm_hidden = true;
        } else if (msg.extra) {
            delete msg.extra.lm_hidden;
        }
    });
    memory.tagVersion = 1;
}

// ---------------------------------------------------------------- moving message numbers
// Events, archived scenes, changes and hooks keep their own message numbers, which may be a
// small part of the memory node that now owns them (an event from one episode inside a merged
// chapter). After a deletion they must move with their own messages, not be stretched to the
// owner's range. Every summarized message remembers where it was (extra.lm_at); comparing
// that with where it is now gives the move for any number.
function positionMap(chat) {
    const olds = [];
    const now = new Map();
    chat.forEach((m, i) => {
        const at = m?.extra?.lm_at;
        if (Number.isInteger(at) && !now.has(at)) { now.set(at, i); olds.push(at); }
    });
    olds.sort((a, b) => a - b);
    // Last known position at or below x / at or above x, by binary search.
    // v2.8.27: whether any message moved at all (deleting only the newest ones moves none).
    const moved = olds.some(at => now.get(at) !== at);
    const below = (x) => { let lo = 0, hi = olds.length - 1, r = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (olds[mid] <= x) { r = mid; lo = mid + 1; } else hi = mid - 1; } return r; };
    return {
        size: olds.length,
        moved,
        top: olds.length ? olds[olds.length - 1] : -1,
        // Where exactly this message is now, or -1 when it is gone (or was never summarized).
        exact(x) { return now.has(x) ? now.get(x) : -1; },
        // A range [from, to]: its first and last surviving message. null when none survived.
        range(from, to) {
            let a = below(from - 1) + 1;
            const b = below(to);
            if (a > b || a >= olds.length || olds[a] > to) return null;
            return [now.get(olds[a]), now.get(olds[b])];
        },
        // One number (also one outside the summarized part): moved like its nearest known
        // neighbour below, or kept when nothing below it moved.
        point(x) {
            const k = below(x);
            if (k >= 0 && olds[k] === x) return now.get(x);
            const y = k < 0 ? x : x - (olds[k] - now.get(olds[k]));
            // A deleted message's number stays before the next one that is still there.
            return k + 1 < olds.length ? Math.min(y, now.get(olds[k + 1])) : y;
        },
    };
}

function stampPositions(chat) {
    let changed = false;
    chat.forEach((m, i) => {
        // v2.8.27: also a message whose summary was taken away (rewind, reset). Its old position
        // stayed behind and moved the same numbers a second time at the next deletion.
        if ((m?.extra?.lm_owner || Number.isInteger(m?.extra?.lm_at)) && m.extra.lm_at !== i) { m.extra.lm_at = i; changed = true; }
    });
    return changed;
}

// Moves every stored message number after a deletion. `before` is each node's range before the
// deletion, used only for messages tagged by older versions that have no stored position.
function remapStoredNumbers(memory, map, before, byId) {
    const viaNode = (from, to, ownerId) => {
        const old = before.get(ownerId);
        const node = byId.get(ownerId);
        if (!old || !node || node.from < 0) return null;
        const d = node.from - old.from;
        const clamp = (x) => Math.max(node.from, Math.min(node.to, x));
        return [clamp(from + d), clamp(to + d)];
    };
    const move = (from, to, ownerId) => {
        if (!(from >= 0) || !(to >= 0)) return null;
        if (map.size) {
            const r = map.range(from, to);
            if (r) return r;
            // All of its own messages are gone: keep it beside where they were.
            const p = map.point(from);
            return [p, Math.max(p, map.point(to))];
        }
        return viaNode(from, to, ownerId);
    };
    for (const e of memory.events || []) {
        const r = move(e.from, e.to, e.episodeId);
        if (r) [e.from, e.to] = r;
    }
    for (const a of memory.archive || []) {
        const r = move(a.from, a.to, a.ownerId);
        if (r) [a.from, a.to] = r;
    }
    for (const x of memory.shifts || []) {
        const r = move(x.start, x.end, x.episodeId);
        if (r) [x.start, x.end] = r;
    }
    moveAuditMarks(memory, map);
    if (!map.size) return;
    const shift = (obj, key) => { if (obj && Number.isInteger(obj[key]) && obj[key] >= 0) obj[key] = map.point(obj[key]); };
    if (memory.follow?.from >= 0) { const r = move(memory.follow.from, memory.follow.to); if (r) [memory.follow.from, memory.follow.to] = r; }
    for (const h of memory.hooks || []) { shift(h, 'from'); shift(h, 'resolvedAt'); }
    for (const m of memory.cast || []) {
        for (const q of m.quotes || []) shift(q, 'at');
        // v2.8.27: when a trait changed and when a form of address was first and last heard.
        for (const g of m.growth || []) shift(g, 'at');
        for (const c of m.calls || []) { shift(c, 'first'); shift(c, 'last'); }
    }
    // v2.8.27: the parts of the story so far, which show the model the messages they cover.
    for (const p of memory.saga?.parts || []) {
        if (p.from >= 0) { const r = move(p.from, p.to, SAGA_OWNER); if (r) [p.from, p.to] = r; } else shift(p, 'to');
    }
    // v2.8.27: when a record last changed. Left behind, a relation note looked newer than the
    // feelings after it, and the scene looked fresher than it was.
    const entry = (e) => {
        shift(e, 'updatedAt');
        shift(e, 'firstAt');
        for (const t of e?.trail || []) shift(t, 'at'); // 사물함: where each item changed hands
    };
    for (const e of memory.ledger?.entries || []) entry(e);
    shift(memory.ledger?.scene, 'at');
    shift(memory, 'memoAt');
    // Copies that are compared with the records above when a reply is swiped away.
    for (const e of memory.checkpoint?.entries || []) entry(e);
    for (const t of memory.liveTurns || []) {
        shift(t, 'at');
        shift(t, 'memoFrom');
        for (const side of [t.before, t.after]) {
            shift(side?.scene, 'at');
            for (const e of Object.values(side?.entries || {})) entry(e);
        }
    }
    for (const q of memory.evalSet?.questions || []) { shift(q, 'from'); shift(q, 'to'); }
    for (const q of memory.qna || []) for (const src of q?.sources || []) { shift(src, 'from'); shift(src, 'to'); }
}

// v2.8.27: undo steps are copies of the memory with the numbers of their time. After a deletion
// in the middle, undoing put the old numbers back and tied summaries to the wrong messages.
function remapUndoSteps(memory, map) {
    if (!memory.history?.length) return;
    const forget = getSettings().autoForgetDeleted;
    let changed = false;
    for (const step of memory.history) {
        // v2.8.32: nothing moves when the newest summarized messages go, but a step that covers
        // them must still let go of them: undoing it later tied its summary to the messages
        // written since, which were then hidden without ever being read. Read from the text, so
        // a deletion that touches no step stays cheap.
        const covers = Math.max(-1, ...[...String(step.snap).matchAll(/"cursor":(\d+)/g)].map(x => Number(x[1])));
        if (!(map.size && map.moved) && covers <= map.top) continue;
        let prev;
        try { prev = JSON.parse(step.snap); } catch { continue; }
        if (!prev?.ledger || !prev.saga || !Array.isArray(prev.timeline)) continue;
        const before = new Map(prev.timeline.map(n => [n.id, { from: n.from, to: n.to }]));
        const gone = new Set();
        prev.timeline = prev.timeline.filter(n => {
            if (!(n.from >= 0)) return true;
            const left = rangeIndices(n.from, n.to).filter(i => map.exact(i) >= 0).length;
            const r = map.range(n.from, n.to);
            if (!r) {
                if (forget) { gone.add(n.id); return false; }
                Object.assign(n, { from: -2, to: -2, stale: true });
                return true;
            }
            if (n.msgCount && left < n.msgCount) n.stale = true;
            [n.from, n.to] = r;
            return true;
        });
        if (prev.saga.text && prev.saga.coversTo >= 0) {
            const r = map.range(0, prev.saga.coversTo);
            if (r) prev.saga.coversTo = r[1];
            else if (forget) { prev.saga = { text: '', coversTo: -1 }; gone.add(SAGA_OWNER); }
        }
        if (gone.size) {
            prev.events = (prev.events || []).filter(e => !gone.has(e.episodeId));
            prev.shifts = (prev.shifts || []).filter(x => !gone.has(x.episodeId));
        }
        prev.cursor = prev.cursor >= 0 ? map.range(0, prev.cursor)?.[1] ?? -1 : prev.cursor;
        prev.hiddenRanges = listToRanges(rangesToList(prev.hiddenRanges).map(i => map.exact(i)).filter(i => i >= 0));
        remapStoredNumbers(prev, map, before, new Map(prev.timeline.map(n => [n.id, n])));
        step.snap = JSON.stringify(prev);
        changed = true;
    }
    if (changed) undoStepsChanged(memory);
}

// Older versions stretched every event inside a merged chapter to the whole chapter's range
// after any deletion. An event is made right after its episode (both ids start with the time
// they were made), and the merged episodes are kept in the 보관함 with their own ranges, so
// each stretched event is given back the range of the episode made just before it.
function repairStretchedEvents(memory) {
    const chapters = new Map((memory.timeline || []).filter(n => n.tier !== 'episode' && n.from >= 0).map(n => [n.id, n]));
    if (!chapters.size) return 0;
    const born = (id) => { const t = parseInt(String(id || '').slice(0, 8), 36); return Number.isFinite(t) ? t : NaN; };
    // Merged episodes of each chapter, also through chapters merged into it.
    const parentOf = new Map((memory.archive || []).map(a => [a.id, a.ownerId]));
    const top = (id) => { const seen = new Set(); while (parentOf.get(id) && !seen.has(id)) { seen.add(id); id = parentOf.get(id); } return id; };
    let fixed = 0;
    for (const [cid, ch] of chapters) {
        const eps = (memory.archive || []).filter(a => a.tier === 'episode' || (!a.tier && a.kind === 'timeline'))
            .filter(a => a.from >= 0 && top(a.id) === cid && Number.isFinite(born(a.id)))
            .sort((a, b) => born(a.id) - born(b.id));
        if (eps.length < 2) continue;
        // The 보관함 keeps the ranges from merge time; earlier deletions moved the chapter since.
        const shift = ch.from - Math.min(...eps.map(a => a.from));
        for (const e of memory.events || []) {
            if (e.episodeId !== cid || e.from !== ch.from || e.to !== ch.to) continue;
            const t = born(e.id);
            if (!Number.isFinite(t)) continue;
            let ep = null;
            for (const a of eps) if (born(a.id) <= t + 1000) ep = a;
            // An event made long after its episode is not one of its own.
            if (!ep || t - born(ep.id) > 30 * 60 * 1000) continue;
            const from = Math.max(ch.from, ep.from + shift);
            const to = Math.min(ch.to, ep.to + shift);
            if (from > to || (from === e.from && to === e.to)) continue;
            e.from = from;
            e.to = to;
            fixed++;
        }
    }
    return fixed;
}

// After messages are deleted: drop memories whose messages are all gone, flag partly
// deleted ones for re-summarizing, and recompute ranges from the surviving tags.
async function reconcileAfterDeletion() {
    const memory = getMemory(false);
    if (!memory) return;
    const s = getSettings();
    const { chat } = ctx();
    const owned = new Map();
    const hidden = [];
    chat.forEach((msg, i) => {
        const owner = msg?.extra?.lm_owner;
        if (owner) {
            if (!owned.has(owner)) owned.set(owner, []);
            owned.get(owner).push(i);
        }
        if (msg?.extra?.lm_hidden && msg.is_system) hidden.push(i);
    });
    let removed = 0;
    let staled = 0;
    const removedIds = new Set();
    const keep = [];
    const before = new Map(memory.timeline.map(n => [n.id, { from: n.from, to: n.to }]));
    const positions = positionMap(chat);
    for (const node of memory.timeline) {
        if (node.from < 0) {
            keep.push(node);
            continue;
        }
        const list = owned.get(node.id);
        if (!list?.length) {
            if (s.autoForgetDeleted) {
                removed++;
                removedIds.add(node.id);
                continue;
            }
            if (!node.stale) staled++;
            node.stale = true;
            node.from = -2;
            node.to = -2;
            keep.push(node);
            continue;
        }
        if (node.msgCount && list.length < node.msgCount && !node.stale) {
            node.stale = true;
            staled++;
        }
        node.from = list[0];
        node.to = list[list.length - 1];
        node.msgCount = list.length;
        keep.push(node);
    }
    memory.timeline = keep;
    if (memory.saga.text && memory.saga.coversTo >= 0) {
        const sagaList = owned.get(SAGA_OWNER);
        if (sagaList?.length) {
            memory.saga.coversTo = sagaList[sagaList.length - 1];
        } else if (s.autoForgetDeleted) {
            memory.saga = { text: '', coversTo: -1 };
            removedIds.add(SAGA_OWNER);
            removed++;
        }
    }
    if (removedIds.size) {
        forgetSummaryTurns(memory, removedIds);
        memory.events = memory.events.filter(e => !removedIds.has(e.episodeId));
        memory.shifts = (memory.shifts || []).filter(x => !removedIds.has(x.episodeId));
        memory.archive = memory.archive.filter(a => !removedIds.has(a.ownerId));
    }
    // Each event, archived scene and change moves with its own messages; it is never stretched
    // to the range of the chapter that now holds it.
    remapStoredNumbers(memory, positions, before, new Map(memory.timeline.map(n => [n.id, n])));
    remapUndoSteps(memory, positions);
    movePicks(positions);
    // Saved right away: a stale stored position would move the same numbers twice next time.
    const restamped = stampPositions(chat);
    let maxOwned = -1;
    for (const list of owned.values()) maxOwned = Math.max(maxOwned, list[list.length - 1]);
    memory.cursor = maxOwned >= 0 ? maxOwned : Math.min(memory.cursor, chat.length - 1, removed ? -1 : memory.cursor);
    memory.hiddenRanges = listToRanges(hidden);
    const rewound = rewindIfTailHidden(memory);
    if (restamped) await ctx().saveChat?.();
    await persistChat();
    // Background bookkeeping: the activity log and the timeline badges say it, no pop-up.
    if (removed || staled) logActivity('forget', `지운 메시지의 기억 ${removed}개를 지움 · 일부가 지워진 기억 ${staled}개에 다시 요약 표시`, staled ? 'warn' : 'ok');
    refreshInjection();
    updateStatus();
    if (removed || staled || rewound) syncAfter();
}

// Deleting replies until the chat ends inside an already-summarized part leaves the last message
// hidden: the AI then gets no recent lines at all, and the memory still describes the deleted
// scenes, so continuing from there goes wrong. Rewind: the episode that holds the last message goes
// to the 보관함, its messages come back, and compress picks them up again later together with the
// new replies. A merged chapter or the story-so-far is too big to undo that way, so then only the
// last few messages are shown again.
// v2.8.18: the same when the deletion stops just short of the summarized part. Deleting the
// recent replies left one or two (or no) original lines after the summary, and the next reply was
// written from the summary alone. Now, when fewer originals than RECENT_FLOOR (or the 'keep
// recent' setting, if smaller) stay after the summary, the last summary is rewound the same way.
// One summary per deletion: rewinding a second one would only add a few lines and cost a whole
// summary again.
const RECENT_FLOOR = 6;

function visibleAfterSummary(chat) {
    let lastHidden = -1;
    for (let i = chat.length - 1; i >= 0; i--) if (chat[i]?.is_system && chat[i].extra?.lm_hidden) { lastHidden = i; break; }
    if (lastHidden < 0) return { lastHidden, visible: Infinity };
    let visible = 0;
    for (let i = lastHidden + 1; i < chat.length; i++) if (chat[i] && !chat[i].is_system) visible++;
    return { lastHidden, visible };
}

function rewindIfTailHidden(memory) {
    const keep = Number(getSettings().keepRecent) || 0;
    const floor = Math.max(1, Math.min(keep, RECENT_FLOOR));
    const { lastHidden, visible } = visibleAfterSummary(ctx().chat);
    if (lastHidden < 0 || visible >= floor) return false;
    return rewindLastSummary(memory, lastHidden, visible);
}

function rewindLastSummary(memory, lastHidden, visibleBefore) {
    const { chat } = ctx();
    const last = chat.length - 1;
    const s = getSettings();
    const ownerId = chat[lastHidden].extra.lm_owner;
    const node = memory.timeline.find(n => n.id === ownerId);
    let shown = [];
    let note = '';
    if (node && node.tier === 'episode') {
        pushHistory(memory, `되감기: ${node.title}`);
        archiveNode(memory, node, 'timeline');
        forgetSummaryTurns(memory, [node.id]);
        // Kept for the user to look at, but not recalled: part of it describes deleted messages,
        // and the rest is summarized again from the messages shown below.
        const kept = memory.archive.find(a => a.id === node.id);
        if (kept) kept.rewound = true;
        memory.timeline = memory.timeline.filter(n => n !== node);
        memory.events = memory.events.filter(e => e.episodeId !== node.id);
        memory.shifts = (memory.shifts || []).filter(x => x.episodeId !== node.id);
        shown = chat.map((m, i) => (m?.extra?.lm_owner === node.id ? i : -1)).filter(i => i >= 0);
        for (const i of shown) delete chat[i].extra.lm_owner;
        const before = memory.timeline.filter(n => n.from >= 0).reduce((mx, n) => Math.max(mx, n.to), -1);
        memory.cursor = Math.max(before, memory.saga.coversTo ?? -1);
        note = `마지막 요약 "${node.title}"(#${node.from}~#${node.to})을 보관함으로 옮기고`;
    } else {
        // Chapter or story-so-far: keep the summary, show the newest messages again so the AI has context.
        const n = Math.max(4, Math.min(s.keepRecent || 10, 20));
        for (let i = lastHidden; i >= 0 && shown.length < n; i--) if (chat[i]?.is_system && chat[i].extra?.lm_hidden) shown.push(i);
        if (node) node.stale = true;
        memory.cursor = Math.min(memory.cursor, last);
        note = '요약은 그대로 두고';
    }
    if (!shown.length) return false;
    setHidden(shown, false);
    for (const i of shown) delete chat[i].extra.lm_hidden;
    const showSet = new Set(shown);
    memory.hiddenRanges = listToRanges(rangesToList(memory.hiddenRanges).filter(i => !showSet.has(i)));
    memory.checkpoint = null;
    memory.rev = (memory.rev || 0) + 1;
    const why = lastHidden === last ? '대화 끝이 이미 요약한 부분 안으로 들어갔어요' : `요약 뒤에 남은 원본이 ${visibleBefore}개뿐이에요`;
    logActivity('forget', `지운 메시지 때문에 ${why}. ${note} 원본 ${shown.length}개를 다시 보이게 했어요`, 'warn');
    toastr.info(`지운 메시지 때문에 ${why}. ${note} 숨겼던 원본 ${shown.length}개를 다시 보이게 했어요. 여기서 이어 채팅하면 돼요. 그 요약이 적은 기록부와 복선도 되돌려요. v2.8.31 전에 요약한 내용은 남아 있을 수 있으니 기억장에서 확인하세요.`, APP_NAME, { timeOut: 12000 });
    return true;
}

// Show every message the extension hid, in this chat. The memory stays; only the hiding goes.
// A chat message hidden from the AI (the 👻 eye in SillyTavern): a normal user or character
// message with is_system set. Real system notes (/sys, /comment, narrator) also carry
// is_system but have their own type and are not "hidden"; showing them would send them as
// chat lines, so they are left alone.
function isHiddenChatMessage(m) {
    if (!m?.is_system) return false;
    if (m.extra?.type || m.extra?.isSmallSys) return false;
    if (m.name === 'SillyTavern System') return false;
    return true;
}

// Show hidden messages again in this chat: by default every hidden one (hidden by the
// extension, by hand with the eye button or /hide, or by another extension). The memory stays.
async function runUnhideAll({ scope = null } = {}) {
    if (busy) return toastr.warning('작업 중입니다.');
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const c = ctx();
    const chatId = chatMark();
    const memory = getMemory(false);
    const ours = new Set();
    c.chat.forEach((m, i) => { if (m?.is_system && m.extra?.lm_hidden) ours.add(i); });
    if (memory) for (const i of rangesToList(memory.hiddenRanges)) if (c.chat[i]?.is_system) ours.add(i);
    const others = [];
    c.chat.forEach((m, i) => { if (!ours.has(i) && isHiddenChatMessage(m)) others.push(i); });
    if (!ours.size && !others.length) return toastr.info('숨겨진 메시지가 없어요.', APP_NAME);
    const s = getSettings();
    let pick = scope || 'all';
    if (!scope) {
        const body = document.createElement('div');
        body.innerHTML = `<div class="lm-root"><h3>숨긴 메시지 모두 보이기</h3>
<p>이 채팅에서 AI에게 안 보내지는(👻) 메시지를 다시 보이게 해요. 요약한 기억은 그대로 남아요.</p>
<label class="lm-mode"><input type="radio" name="lm_unhide_scope" value="all" checked><span class="lm-mode-name">숨겨진 메시지 전부 (${(ours.size + others.length).toLocaleString()}개)</span><span class="lm-mode-desc">코끼리가 숨긴 것 ${ours.size.toLocaleString()}개 + 직접 숨기거나 다른 확장이 숨긴 것 ${others.length.toLocaleString()}개</span></label>
<label class="lm-mode"><input type="radio" name="lm_unhide_scope" value="ours" ${ours.size ? '' : 'disabled'}><span class="lm-mode-name">코끼리가 숨긴 것만 (${ours.size.toLocaleString()}개)</span><span class="lm-mode-desc">요약하면서 숨긴 원본만 다시 보이게 해요</span></label>
<label class="lm-mode"><input type="radio" name="lm_unhide_scope" value="others" ${others.length ? '' : 'disabled'}><span class="lm-mode-name">코끼리가 안 숨긴 것만 (${others.length.toLocaleString()}개)</span><span class="lm-mode-desc">직접 숨기거나 다른 확장이 숨긴 메시지만 다시 보이게 해요</span></label>
<p class="lm-hint">긴 채팅은 다음 답변부터 원본이 한꺼번에 AI에게 가서 토큰이 크게 늘어요. /sys·/comment 같은 시스템 메모는 숨긴 메시지가 아니라서 건드리지 않아요.</p>
<label class="checkbox_label"><input type="checkbox" id="lm_unhide_stop" ${s.hideSummarized ? '' : 'checked'}><span>앞으로 요약할 때도 숨기지 않기 (설정 → 요약의 '요약한 원본은 AI에게서 숨기기' 끄기)</span></label></div>`;
        applyThemeMode(body.firstElementChild);
        const ok = await new c.Popup(body, c.POPUP_TYPE.CONFIRM, '', { okButton: '보이게 하기', cancelButton: '취소', leftAlign: true, allowVerticalScrolling: true }).show();
        if (ok !== c.POPUP_RESULT.AFFIRMATIVE) return;
        pick = body.querySelector('input[name=lm_unhide_scope]:checked')?.value || 'all';
        if (body.querySelector('#lm_unhide_stop')?.checked && s.hideSummarized) {
            s.hideSummarized = false;
            c.saveSettingsDebounced();
            syncSettingInputs();
        }
    }
    const mine = pick === 'others' ? [] : [...ours];
    const theirs = pick === 'ours' ? [] : others;
    if (blockedAfterAsk(chatId)) return;
    const idx = [...mine, ...theirs];
    if (!idx.length) return toastr.info('다시 보이게 할 메시지가 없어요.', APP_NAME);
    setHidden(idx, false);
    for (const i of mine) if (c.chat[i]?.extra) delete c.chat[i].extra.lm_hidden;
    if (memory && mine.length) {
        memory.hiddenRanges = [];
        memory.rev = (memory.rev || 0) + 1;
    }
    await persistChat();
    refreshInjection();
    updateStatus();
    logActivity('forget', `숨긴 메시지 ${idx.length}개를 다시 보이게 했어요 (코끼리가 숨긴 것 ${mine.length}개, 그 밖 ${theirs.length}개)`);
    toastr.success(`숨긴 메시지 ${idx.length}개를 다시 보이게 했어요.`, APP_NAME);
}

// Other extensions (for example a reply rewriter or translator) change a message and announce it
// with MESSAGE_UPDATED. SillyTavern also sends it for redraws that change nothing, so only act
// when the text really differs: refresh the ⚠ badge, and mark a summarized message for re-summary.
function onMessageUpdated(id) {
    const n = Number(id);
    const msg = ctx().chat[n];
    if (!msg) return;
    decorateMessage(n);
    const owner = msg.extra?.lm_owner;
    if (!owner) return;
    const sig = hashString(String(msg.mes ?? ''));
    if (!msg.extra.lm_sig) { msg.extra.lm_sig = sig; return; }
    if (msg.extra.lm_sig === sig) return;
    msg.extra.lm_sig = sig;
    const memory = getMemory(false);
    const node = memory?.timeline.find(x => x.id === owner);
    if (!node || node.stale) return;
    node.stale = true;
    ctx().saveMetadataDebounced?.();
    updateStatus();
    logActivity('forget', `#${n} 요약된 메시지가 다른 확장에서 바뀌어서 그 기억에 다시 요약 표시를 했어요`, 'warn');
}

// SillyTavern has no event for hiding a message, but it flips the block's is_system attribute.
// A message the user hides after it was summarized is still inside that memory; mark the memory
// "다시 요약" so one click summarizes the part again without it.
function onUserHidMessage(id) {
    const msg = ctx().chat[id];
    if (!msg?.is_system || msg.extra?.lm_hidden || isQrMessage(msg)) return;
    // v2.8.11: with 숨긴 메시지도 요약하기 on, a re-summary would keep it anyway.
    if (getSettings().summarizeHidden) return;
    const owner = msg.extra?.lm_owner;
    if (!owner) return;
    const memory = getMemory(false);
    const node = memory?.timeline.find(n => n.id === owner);
    if (!node) {
        if (owner === SAGA_OWNER) logActivity('forget', `#${id}을(를) 숨겼지만 이미 '지금까지의 이야기'에 합쳐져서 다시 요약할 수 없어요. 필요하면 기억장에서 직접 고쳐 주세요`, 'warn');
        return;
    }
    if (node.stale) return;
    node.stale = true;
    ctx().saveMetadataDebounced?.();
    updateStatus();
    logActivity('forget', `#${id} 요약된 메시지를 숨겨서 그 기억에 다시 요약 표시를 했어요. 다시 요약하면 숨긴 메시지는 빠져요`, 'warn');
}

let hideObserver = null;
function watchUserHiding() {
    const chatEl = document.getElementById('chat');
    if (!chatEl || hideObserver || typeof MutationObserver === 'undefined') return;
    hideObserver = new MutationObserver((records) => {
        for (const r of records) {
            const el = r.target;
            if (!el?.classList?.contains('mes') || el.getAttribute('is_system') !== 'true') continue;
            const id = Number(el.getAttribute('mesid'));
            if (!Number.isInteger(id) || ownHideToggles.has(id)) continue;
            try { onUserHidMessage(id); } catch (err) { console.warn(LOG_PREFIX, 'hide watch', err); }
        }
    });
    hideObserver.observe(chatEl, { subtree: true, attributes: true, attributeFilter: ['is_system'] });
}

function onMessageEdited(id) {
    runDeferredSync();
    const edited = ctx().chat[Number(id)];
    if (edited && heldChecks.get(edited)?.state === 'editing') finishFlaggedEdit(edited);
    try { refreshPicks(); } catch (err) { console.warn(LOG_PREFIX, 'picks', err); }
    const memory = getMemory(false);
    if (!memory) return;
    const owner = ctx().chat[Number(id)]?.extra?.lm_owner;
    if (!owner) return;
    const node = memory.timeline.find(n => n.id === owner);
    // v2.8.10: SillyTavern sends this when the edit box closes even if nothing was changed. A
    // message whose text is what was summarized keeps its memory as it is.
    const sig = hashString(String(edited?.mes ?? ''));
    if (edited?.extra) {
        const same = edited.extra.lm_sig === sig;
        edited.extra.lm_sig = sig;
        if (same) return;
    }
    if (!node || node.stale) return;
    node.stale = true;
    ctx().saveMetadataDebounced?.();
    updateStatus();
    logActivity('forget', `#${id} 요약된 메시지가 바뀌어서 그 기억에 다시 요약 표시를 했어요`, 'warn');
}

