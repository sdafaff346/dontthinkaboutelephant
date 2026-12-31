// ---------------------------------------------------------------- background result + what changed meanwhile
// v2.8.36: a background compress works on a copy of the memory. The chat goes on meanwhile: the
// user edits, the light memo writes. Only a short list of fields used to be brought over, so
// anything else changed in that time was put back without a word. Now the memory the job started
// from is kept with its result (result.base), and whatever differs from it is a change to keep.

// A compress never touches these: the ones in the chat always stay.
const BG_UNTOUCHED = ['frame', 'wiki', 'wikiDedupeAt', 'qna', 'evalSet', 'audit', 'merged', 'recallMute', 'cutDeclined', 'checkOk'];
// Merged below, or bookkeeping of the job itself. Every other field follows the general rule:
// changed in the chat = keep the chat's.
const BG_HANDLED = new Set([...BG_UNTOUCHED, 'version', 'cursor', 'memoAt', 'hiddenRanges', 'saga', 'timeline', 'events', 'shifts', 'archive', 'hooks',
    'cast', 'ledger', 'liveTurns', 'checkpoint', 'rev', 'usage', 'history', 'tagVersion', 'opsSinceBackup', 'castDedupeAt', 'castCompact']);

const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// The memory a job started from, without what is never compared.
function bgBaseline(memory) {
    const out = {};
    for (const [k, v] of Object.entries(memory || {})) if (k !== 'history' && !BG_UNTOUCHED.includes(k)) out[k] = v;
    return structuredClone(out);
}

// Lists without ids (quotes, growth, forms of address): what the user added, removed or changed
// is put on what the job has.
function mergeKeyedList(base, mine, now) {
    const key = (x) => (x && typeof x === 'object' ? String(x.text ?? x.end ?? (x.to !== undefined ? `${x.to}|${x.term ?? ''}` : JSON.stringify(x))) : String(x));
    const was = new Map((base || []).map(x => [key(x), x]));
    const cur = new Map((mine || []).map(x => [key(x), x]));
    const out = [];
    for (const x of now || []) {
        const k = key(x);
        if (was.has(k) && !cur.has(k)) continue;
        out.push(cur.has(k) && !sameValue(cur.get(k), was.get(k)) ? cur.get(k) : x);
    }
    const have = new Set(out.map(key));
    for (const [k, x] of cur) if (!was.has(k) && !have.has(k)) out.push(x);
    return out;
}

function mergeMeanwhileCast(base, mine, out) {
    const was = new Map(base.map(m => [m.id, m]));
    const cur = new Map(mine.map(m => [m.id, m]));
    const put = (from, to, before) => {
        for (const k of new Set([...Object.keys(before || {}), ...Object.keys(from)])) {
            if (k === 'id' || sameValue(from[k], before?.[k])) continue;
            to[k] = Array.isArray(from[k]) || Array.isArray(before?.[k]) ? mergeKeyedList(before?.[k], from[k], to[k]) : structuredClone(from[k]);
        }
    };
    out.cast = (out.cast || []).filter(m => cur.has(m.id) || !was.has(m.id));
    for (const [id, m] of cur) {
        const there = out.cast.find(x => x.id === id);
        if (there) { put(m, there, was.get(id)); continue; }
        if (was.has(id)) continue; // the job folded this person into another
        // New on both sides under one name: one person, with the words written in the chat.
        const twin = castFind(out, m.name);
        if (twin) put(m, twin, emptyCastMember(m.name));
        else out.cast.push(structuredClone(m));
    }
}

// Changed in the chat, and tidied away by the job: what the user wrote comes back.
function editedButGone(base, mine, now) {
    const was = new Map(base.map(x => [x.id, x]));
    const there = new Set(now.map(x => x.id));
    return mine.filter(x => was.has(x.id) && !there.has(x.id) && !sameValue(x, was.get(x.id)));
}

function mergeMeanwhileLedger(base, mine, out) {
    const was = new Map(base.ledger.entries.map(e => [e.id, e]));
    const cur = new Map(mine.ledger.entries.map(e => [e.id, e]));
    const jobs = new Map(out.ledger.entries.map(e => [e.id, e]));
    const entries = mergeEditedList(base.ledger.entries, mine.ledger.entries, out.ledger.entries).map(e => {
        const now = cur.get(e.id);
        // The memo read further than the job did: its state of the matter is the newer one.
        if (!now || !was.has(e.id) || sameValue(now, was.get(e.id)) || !((now.updatedAt ?? -1) > (jobs.get(e.id)?.updatedAt ?? -1))) return e;
        return { ...e, value: now.value, status: now.status, due: now.due, updatedAt: now.updatedAt };
    });
    // Written on both sides under one name: one of the two is enough.
    const drop = new Set();
    const name = (e) => `${e.cat}|${normName(e.cat === 'relation' ? relationKey(e.key) : e.key)}`;
    const fresh = new Map(entries.filter(e => !was.has(e.id) && cur.has(e.id)).map(e => [name(e), e]));
    for (const e of entries) {
        const own = cur.has(e.id) ? null : fresh.get(name(e));
        if (own && !was.has(e.id)) drop.add(own.pinned || (own.updatedAt ?? -1) >= (e.updatedAt ?? -1) ? e.id : own.id);
    }
    const scene = mine.ledger.scene;
    out.ledger = {
        ...out.ledger,
        entries: [...entries.filter(e => !drop.has(e.id)), ...editedButGone(base.ledger.entries, mine.ledger.entries, out.ledger.entries)],
        scene: (scene.at ?? -1) > (out.ledger.scene?.at ?? -1) ? structuredClone(scene) : mergeEditedFields(base.ledger.scene, scene, out.ledger.scene),
    };
}

function mergeMeanwhileSaga(base, mine, out) {
    const text = (m) => String(m.saga.text || '').trim();
    if (text(base) === text(mine)) return true;
    if (text(base) === text(out)) { out.saga = { ...structuredClone(mine.saga), coversTo: out.saga.coversTo }; return true; }
    if (![base, mine, out].every(m => Array.isArray(m.saga.parts))) return false;
    // A story so far that was rewritten as a whole comes back as one new part: it goes first.
    const parts = mergeEditedList(base.saga.parts, mine.saga.parts, out.saga.parts).sort((a, b) => (a.from ?? -1) - (b.from ?? -1));
    out.saga = { ...out.saga, parts, text: joinSagaParts(parts) };
    return true;
}

// Edits to a memory the job has folded into a chapter have no place left. They are counted, so
// that the user is asked instead of losing them.
function editsWithoutPlace(base, mine, out) {
    let n = 0;
    for (const [list, fields] of [[(m) => m.timeline, ['title', 'text']], [(m) => m.events, ['text']]]) {
        const was = new Map(list(base).map(x => [x.id, x]));
        const there = new Set(list(out).map(x => x.id));
        for (const x of list(mine)) if (was.has(x.id) && !there.has(x.id) && fields.some(k => (x[k] ?? '') !== (was.get(x.id)[k] ?? ''))) n++;
    }
    return n;
}

// { memory, lost }: the job's result with what changed in the chat since the job began.
function mergeMeanwhile(result, current) {
    const out = normalizeMemory(result.memory);
    const base = normalizeMemory(result.base);
    const mine = normalizeMemory(current);
    let lost = editsWithoutPlace(base, mine, out);
    const hooks = editedButGone(base.hooks, mine.hooks, out.hooks);
    for (const k of ['timeline', 'events', 'shifts', 'archive', 'hooks']) out[k] = mergeEditedList(base[k], mine[k], out[k]);
    out.hooks.push(...hooks);
    mergeMeanwhileCast(base.cast, mine.cast, out);
    mergeMeanwhileLedger(base, mine, out);
    if (!mergeMeanwhileSaga(base, mine, out)) lost++;
    // What came back is not kept in the archive as well.
    const live = new Set([...out.timeline, ...out.ledger.entries].map(x => x.id));
    out.archive = out.archive.filter(a => !live.has(a.id));
    const turns = (m) => (Array.isArray(m.liveTurns) ? m.liveTurns : []);
    const before = new Map(turns(base).map(t => [t.id, t]));
    const now = new Map(turns(mine).map(t => [t.id, t]));
    out.liveTurns = [...turns(out).map(t => (now.has(t.id) && !sameValue(now.get(t.id), before.get(t.id)) ? now.get(t.id) : t)),
        ...turns(mine).filter(t => !before.has(t.id))].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    const hidden = (m) => new Set(rangesToList(m.hiddenRanges || []));
    const [hidBase, hidMine, hidOut] = [hidden(base), hidden(mine), hidden(out)];
    for (const i of hidBase) if (!hidMine.has(i)) hidOut.delete(i);
    for (const i of hidMine) if (!hidBase.has(i)) hidOut.add(i);
    out.hiddenRanges = listToRanges([...hidOut].sort((a, b) => a - b));
    out.memoAt = Math.max(out.memoAt ?? -1, mine.memoAt ?? -1);
    out.rev = Math.max(out.rev || 0, mine.rev || 0) + 1;
    delete out.castDedupeAt;
    for (const k of new Set([...Object.keys(base), ...Object.keys(mine)])) {
        if (!BG_HANDLED.has(k) && !sameValue(mine[k], base[k])) out[k] = mine[k];
    }
    for (const k of BG_UNTOUCHED) if (current?.[k] !== undefined) out[k] = structuredClone(current[k]);
    return { memory: out, lost };
}

// Who said it and whether it was hidden by hand: a compress reads these too. Messages this
// extension hid count as shown.
function messageMarks(chat, upTo) {
    const out = [];
    for (let i = 0; i <= upTo && i < chat.length; i++) {
        const m = chat[i];
        out.push(hashString(`${m?.is_user ? 1 : 0}|${m?.name ?? ''}|${m?.is_system && !m.extra?.lm_hidden && m.extra?.type !== 'narrator' ? 1 : 0}`));
    }
    return out;
}

// Why the user has to be asked before a result goes in: '' when it can go in as it is.
function bgConflict(result, current, chat) {
    const from = (result.baseCursor ?? -1) + 1;
    if ((result.marks || []).some((h, i, all) => i >= from && messageMarks([chat[i]], 0)[0] !== all[i])) return 'marks';
    if (!result.base) { // stored by an older version
        const fp = memoryFingerprint(current);
        return fp !== result.baseFp && fp !== result.lastFp ? 'changed' : '';
    }
    if ((current?.cursor ?? -1) !== (result.base.cursor ?? -1)) return 'changed';
    return mergeMeanwhile(result, current).lost ? 'lost' : '';
}

const BG_CONFLICT_TEXT = {
    marks: '백그라운드 압축이 도는 동안, 요약한 메시지의 말한 사람이나 숨김 표시가 바뀌었어요. 결과는 바뀌기 전의 대화로 만든 요약이에요. 그 사이 기억에서 고친 내용은 그대로 남아요.',
    changed: '백그라운드 압축이 도는 동안 이 채팅의 기억이 되감기거나 크게 바뀌었어요. 결과를 넣으면 그 사이 바꾼 내용은 백그라운드 결과로 바뀌어요.',
    lost: '백그라운드 압축이 도는 동안 고친 기억 가운데 일부는, 그 사이 다른 기억으로 합쳐져서 넣을 자리가 없어요. 결과를 넣으면 나머지 고친 내용은 남고, 그 일부만 빠져요.',
};
