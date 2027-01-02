// ---------------------------------------------------------------- established facts (canon)
// A short list of the facts the rest of the story cannot be understood without. Instead of
// asking the model to rate every note (it calls everything important), it is asked to pick
// exactly N facts from the whole record, and each fact names the records it rests on. A fact
// whose records are gone (deleted, merged away) is dropped, so a wrong pick does not live on.
function canonIndex(memory) {
    const rows = [];
    if (memory.saga?.text?.trim()) rows.push({ id: 'saga', text: `[saga] The story so far: ${memory.saga.text.trim().replace(/\s+/g, ' ').slice(0, 2500)}` });
    for (const n of memory.timeline) {
        const range = n.from >= 0 ? `#${n.from}-#${n.to}` : 'earlier chat';
        rows.push({ id: n.id, text: `[${n.id}] (${range}${n.when ? `, ${n.when}` : ''}) ${n.title}: ${String(n.text || '').replace(/\s+/g, ' ').slice(0, 700)}` });
    }
    return rows;
}

function validCanon(memory) {
    // Archived summaries count only while they still belong to a chapter, the story-so-far or a
    // shortened episode. One archived with no owner was taken out (rewind), so its facts go too.
    const ids = new Set(['saga', ...memory.timeline.map(n => n.id), ...memory.archive.filter(a => a.ownerId).map(a => a.id)]);
    return (memory.canon?.facts || []).filter(f => f?.text && Array.isArray(f.cites) && f.cites.some(id => ids.has(id)));
}

function parseCanon(out, validIds, max, normId = (x) => x) {
    const body = extractTag(out, 'facts') ?? out;
    const facts = [];
    const seen = new Set();
    for (const raw of String(body).split('\n')) {
        const m = raw.match(/^\s*(?:[-*•]|\d+[.)])?\s*\[([^\]]+)\]\s*(.+?)\s*$/);
        if (!m) continue;
        const cites = m[1].split(/[,\s]+/).map(x => normId(x.trim())).filter(x => validIds.has(x));
        if (!cites.length) continue; // a fact that rests on nothing would be permanent again
        let text = m[2].replace(/^[-:–—]\s*/, '').trim();
        const words = text.split(/\s+/);
        if (words.length > 45) text = `${words.slice(0, 45).join(' ')}…`;
        const norm = text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
        if (!norm || seen.has(norm)) continue;
        seen.add(norm);
        facts.push({ text, cites });
        if (facts.length >= max) break;
    }
    return facts;
}

async function pickCanon(memory, { signal = null } = {}) {
    const s = getSettings();
    // Records are numbered R1, R2... for the model (long ids get mistyped) and mapped back.
    let k = 0;
    const rows = canonIndex(memory).map(r => {
        if (r.id === 'saga') return { ...r, alias: 'saga' };
        const alias = `R${++k}`;
        return { ...r, alias, text: r.text.replace(`[${r.id}]`, `[${alias}]`) };
    });
    if (rows.length < 2) return false;
    const n = Math.max(3, Math.min(20, Number(s.canonCount) || 10));
    const system = `${baseArchivistRules()}

Task: from the story record below, pick exactly ${n} facts that the rest of the story cannot be understood without. Good picks are permanent or load-bearing: deaths and births, vows and promises still binding, debts, betrayals, secrets and who knows them, true identities, permanent injuries or losses, relationships that changed for good, things won or lost for good. Do not pick scenery, moods, outfits, passing events or anything already undone. If fewer than ${n} such facts exist, pick the most important ones that do.
Each fact is one plain sentence (at most 25 words) with concrete names, written as established truth. Cite the ids of the records it rests on.
${languageRule()}
Output only:
<facts>
- [R3, R7] fact
</facts>
Use the record numbers exactly as shown in square brackets (R1, R2, ... or saga).`;
    const user = `<story_record>\n${rows.map(r => r.text).join('\n')}\n</story_record>`;
    const out = await callModel(system, user, { task: 'character', writesMemory: true, retries: 1, expectTag: 'facts', signal });
    // A model that copies a real id anyway is fine too.
    const byAlias = new Map([...rows.map(r => [r.id.toLowerCase(), r.id]), ...rows.map(r => [r.alias.toLowerCase(), r.id])]);
    const facts = parseCanon(out, new Set(byAlias.keys()), n, (x) => x.toLowerCase())
        .map(f => ({ ...f, cites: [...new Set(f.cites.map(c => byAlias.get(c)))].filter(Boolean) }));
    if (!facts.length) throw new Error('핵심 사실을 해석하지 못했어요.');
    memory.canon = { facts, pickedAt: Date.now(), nodesAtPick: memory.timeline.length + (memory.saga?.text ? 1 : 0) };
    logActivity('compact', `핵심 사실 ${facts.length}개를 골랐어요`);
    return true;
}

// Picks again every few new summaries, inside the summary job (one extra small call).
async function maybePickCanon(memory, chatId) {
    const s = getSettings();
    if (!s.canonEnabled || !stillSameChat(chatId)) return;
    const size = memory.timeline.length + (memory.saga?.text ? 1 : 0);
    const since = size - (memory.canon?.nodesAtPick || 0);
    const stale = (memory.canon?.facts || []).length !== validCanon(memory).length;
    if (size < 3 || (since < Math.max(1, Number(s.canonEvery) || 3) && !stale && memory.canon?.facts?.length)) return;
    try {
        setProgress('핵심 사실 고르는 중');
        await pickCanon(memory, { signal: abortController?.signal });
    } catch (err) {
        if (String(err?.message) === 'aborted') throw err;
        logActivity('compact', `핵심 사실을 고르지 못했어요: ${errorDetail(err)}`, 'warn');
    }
}

function canonPanelHtml(memory) {
    if (!getSettings().canonEnabled) return '';
    const byId = new Map([...memory.timeline, ...memory.archive].map(n => [n.id, n]));
    const range = (id) => {
        if (id === 'saga') return '지금까지의 이야기';
        const n = byId.get(id);
        return n ? (n.from >= 0 ? `#${n.from}~#${n.to}` : '이전 채팅') : '';
    };
    const valid = new Set(validCanon(memory));
    const facts = memory.canon?.facts || [];
    const rows = facts.map((f, i) => `
      <div class="lm-canon-row ${valid.has(f) ? '' : 'lm-canon-gone'}">
        <span class="lm-canon-text">${esc(f.text)}</span>
        <span class="lm-canon-cite">${esc([...new Set(f.cites.map(range).filter(Boolean))].join(', ') || '근거 기억이 사라짐')}</span>
        <button type="button" class="lm-canon-del lm-icon-btn" data-i="${i}" title="이 사실 빼기" aria-label="이 사실 빼기">${icon('trash')}</button>
      </div>`).join('');
    return `<div class="lm-canon">
      <div class="lm-canon-head"><span class="lm-field-label">핵심 사실</span><span class="lm-hint">기억 맨 위에 들어가는, 이야기를 받치는 사실이에요. 근거 기억이 지워지면 함께 빠져요.</span>${tool_('lm_canon_pick', 'rotate', facts.length ? '다시 고르기' : '지금 고르기')}</div>
      ${rows || '<div class="lm-empty">아직 고른 사실이 없어요. 요약이 몇 개 쌓이면 자동으로 골라요.</div>'}
    </div>`;
}

function tool_(id, ic, label) {
    return `<button type="button" class="lm-toolbtn" id="${id}">${icon(ic)}<span>${label}</span></button>`;
}

async function runCanonPick() {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    const memory = getMemory(false);
    if (!memory || canonIndex(memory).length < 2) return toastr.info('요약이 두 개 이상 쌓이면 고를 수 있어요.', APP_NAME);
    const chatId = ctx().getCurrentChatId();
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    setProgress('핵심 사실 고르는 중');
    try {
        pushHistory(memory, '핵심 사실 고르기');
        await pickCanon(memory, { signal: abortController.signal });
        if (!stillSameChat(chatId)) return;
        await persistChat();
        toastr.success(`핵심 사실 ${memory.canon.facts.length}개를 골랐어요.`, APP_NAME);
    } catch (err) {
        // Nothing was changed, so there is nothing to undo.
        if (memory.history[memory.history.length - 1]?.label === '핵심 사실 고르기') memory.history.pop();
        if (String(err?.message) === 'aborted') toastr.info('중지했습니다.');
        else reportError('핵심 사실 고르기 실패', err);
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        refreshInjection();
        updateStatus();
    }
}

// ---------------------------------------------------------------- stable memory block
// Providers cache the start of a prompt, and the memory block sits near the top, right after
// the character card. If anything inside it changes, everything after it (the whole chat
// history) has to be read again. So the block is split by how often things change:
// - the stable block (frame, cast notes, established facts, story so far, timeline, the fact
//   sheet as of the last checkpoint, foreshadowing) changes only when a summary or an edit
//   changes the memory;
// - the reminder near the newest message carries what changes between replies: the scene,
//   fact-sheet updates since the checkpoint, voice samples of who is present.
function stableInputsKey(memory) {
    const s = getSettings();
    const parts = [
        memory.rev || 0,
        JSON.stringify(memory.frame || {}),
        (memory.cast || []).map(m => [m.name, m.core, m.speech, habits(m).map(g => g.text).join('|')].join('~')).join('\n'),
        memory.castCompact || 0,
        memory.saga?.text || '',
        JSON.stringify((memory.saga?.parts || []).map(p => [p.from, p.to, p.when || ''])),
        s.layeredMemory, s.coreRecentNodes,
        memory.timeline.map(n => `${n.id}|${n.title}|${n.when || ''}|${n.from}|${n.to}|${hashString(n.text || '')}`).join('\n'),
        JSON.stringify((memory.canon?.facts || []).map(f => f.text)),
        JSON.stringify((memory.hooks || []).map(h => [h.id, h.status, h.text])),
        s.voiceEnabled, s.hooksEnabled, s.canonEnabled, s.bannedWords, promptTemplate('header'),
    ];
    return hashString(parts.join('\u0001'));
}

const ledgerLine = (e) => `${e.cat}|${e.key}|${e.value}|${e.status}|${(e.knownBy || []).join(',')}|${e.due || ''}`;

// The sentences of a changed value that the record does not already have. The record keeps the
// old value, so repeating the sentences that did not change only made the reminder longer.
// v2.8.13: a sentence end inside quotes ('…맛있어. 또 구워…') is not a sentence end of the
// note; splitting there sent the second half of a quoted line on its own.
function splitSentences(text) {
    const QUOTE = /(^|[\s(\[{])(['‘"“「『])([^'’"”」』\n]{1,300}?)(['’"”」』])(?=[\s,.;:!?)\]}…]|$)/g;
    const guarded = String(text || '').replace(QUOTE, (_, pre, open, body, close) => `${pre}${open}${body.replace(/ /g, '\u0001')}${close}`);
    return guarded.split(/(?<=[.!?。！？])\s+/).map(x => x.replace(/\u0001/g, ' ').trim()).filter(Boolean);
}

function changedSentences(before, after) {
    const split = splitSentences;
    const old = new Set(split(before));
    const fresh = split(after).filter(x => !old.has(x));
    return old.size && fresh.length ? fresh.join(' ') : after;
}

// Changes to the fact sheet since the checkpoint, as short lines for the reminder.
function ledgerDiff(memory) {
    const base = new Map((memory.checkpoint?.entries || []).map(e => [e.id, e]));
    const out = [];
    const seen = new Set();
    for (const e of memory.ledger.entries) {
        seen.add(e.id);
        const old = base.get(e.id);
        if (old && ledgerLine(old) === ledgerLine(e)) continue;
        if (e.status === 'closed' && (!old || old.status !== 'closed')) out.push(`${e.key}: resolved`);
        else out.push(`${e.key}: ${changedSentences(old && cleanLedgerValue(e.cat, e.key, old.value), cleanLedgerValue(e.cat, e.key, e.value))}${e.knownBy?.length && !/known only by/i.test(e.value) ? ` (known only by: ${e.knownBy.join(', ')})` : ''}`);
    }
    for (const [id, e] of base) if (!seen.has(id)) out.push(`${e.key}: no longer applies`);
    return out;
}

// Takes a new checkpoint when the stable inputs changed, or when the fact sheet has drifted so
// far from the last one that the reminder would get long (rebuilding once is cheaper then).
// v2.8.15: a checkpoint from before that version can hold the state of a reply that was later
// swiped away or deleted (the rollback did not reach it). It is taken again once.
const CHECKPOINT_VERSION = 2;

function ensureCheckpoint(memory) {
    const key = stableInputsKey(memory);
    const cp = memory.checkpoint;
    if (cp && cp.key === key && cp.v === CHECKPOINT_VERSION && ledgerDiff(memory).length <= 12) return false;
    memory.checkpoint = { key, v: CHECKPOINT_VERSION, at: Date.now(), upto: stateAt(memory), entries: structuredClone(memory.ledger.entries) };
    return true;
}

function canonText(memory) {
    if (!getSettings().canonEnabled) return '';
    const facts = validCanon(memory);
    return facts.length ? `[Established facts the story rests on]\n${facts.map(f => `- ${f.text}`).join('\n')}` : '';
}

// ---------------------------------------------------------------- memory budget
// How much memory goes with each reply: the limit in the settings, whatever the model's context
// size. (v2.6.0 cut it to a quarter of a small context; users found that too little, and ST often
// reports 8k for models that read far more, so v2.6.3 sends what the setting says.)
function memoryBudgetNow() {
    return Math.max(2000, Number(getSettings().memoryBudget) || 8000);
}

function buildStableMemoryText(memory) {
    if (!memory) return '';
    ensureCheckpoint(memory);
    // The stable block shows the ledger as of the checkpoint.
    const base = layeredView({ ...memory, ledger: { scene: {}, entries: memory.checkpoint?.entries || [] } });
    const budget = memoryBudgetNow();
    const full = buildStableMemoryTextRaw(base);
    if (estTokens(full) <= budget * 1.1) return full;
    return buildStableMemoryTextRaw(fitMemoryView(base, budget, buildStableMemoryTextRaw));
}

// True once something of the story itself is in the memory. A new chat with only the
// character's saved frame and character notes has nothing summarized yet, and must not be told
// that "earlier messages were compressed" (the model would invent a past).
function storyRecorded(memory) {
    return !!(memory && (memory.cursor >= 0 || memory.timeline?.length || memory.saga?.text || memory.earlier?.length
        || memory.ledger?.entries?.some(e => e.cat !== 'note' || e.value) || memory.canon?.facts?.length));
}

function notesOnlyBlock(sections) {
    return [
        '<story_notes>',
        'Notes about this story and its characters, kept for consistency. Nothing has been summarized yet: the story so far is the messages themselves. Use these notes silently; do not repeat them in replies.',
        '',
        sections.join('\n\n'),
        '</story_notes>',
    ].join('\n');
}

// v2.8.4: the card, not a twist made up in one reply, says who the characters are.
const CARD_FIRST_NOTE = 'Who the characters are (background, habits, vices, tastes, temperament) comes from the character card: where this record contradicts it, follow the card. Do not invent hidden truths or twists that contradict the card, such as revealing that a habit or vice it gives a character was only an act. When someone objects to such a habit, the character reacts in character instead of turning out never to have had it.';

function buildStableMemoryTextRaw(memory) {
    memory = layeredView(memory);
    const sections = [];
    const frame = frameText(memory.frame);
    if (frame) sections.push(`[Story frame]\n${frame}`);
    const cast = getSettings().voiceEnabled ? castText(memory, { quotes: false, stable: true }) : '';
    if (cast) sections.push(`[Characters: personality and voice]\n${cast}`);
    const canon = canonText(memory);
    if (canon) sections.push(canon);
    const saga = sagaSection(memory);
    if (saga) sections.push(saga);
    const earlier = earlierIndexText(memory);
    if (earlier) sections.push(earlier);
    if (memory.timeline.length) sections.push(`[${memory.earlier?.length ? 'Recent timeline, in full' : 'Timeline'}, oldest to newest]\n${timelineText(memory)}`);
    const ledger = ledgerText(memory.ledger, { hangulLabels: promptHangulLabels(memory), nicknames: memory });
    if (ledger) sections.push(ledger);
    const hooks = getSettings().hooksEnabled ? hooksMemoryText(memory) : '';
    if (hooks) sections.push(hooks);
    if (!sections.length) return '';
    if (!storyRecorded(memory)) return notesOnlyBlock(sections);
    const covered = memory.cursor >= 0 ? `messages #0-#${memory.cursor}` : 'earlier messages';
    return [
        '<story_memory>',
        cast || promptTemplate('header') !== PROMPT_DEFS.header.text
            ? getPrompt('header', { covered })
            : getPrompt('header', { covered }).replace(' and the [Characters] notes', ''),
        CARD_FIRST_NOTE,
        ...(getSettings().keepFun ? [KEEP_FUN_NOTE] : []),
        'The current scene and anything that changed since this record was written are in the [Continuity] note near the latest messages, and the latest messages themselves are newer still; where they differ, the newer one is right.',
        // v2.8.34: the fact sheet is updated while the story goes on, so it can be ahead of the
        // summaries. Under "messages #0-#20" its newest entries read like old events.
        ...(memory.cursor >= 0 && memory.checkpoint?.upto > memory.cursor && memory.ledger.entries.length ? [`The timeline ends at message #${memory.cursor}, but the notes on people, relationships, threads, facts and items are kept up to message #${memory.checkpoint.upto}. What they mention from after #${memory.cursor} is the same thing the messages themselves show: it happened once, so do not play it again.`] : []),
        '',
        sections.join('\n\n'),
        '</story_memory>',
    ].join('\n');
}

// The newest recorded feeling of each person toward each other person, for those in the scene
// (or the most recent few when the scene is unknown). Short: it rides along with every reply.
function latestFeelings(memory, max = 4) {
    if (!getSettings().changesEnabled) return '';
    const shifts = (memory.shifts || []).filter(x => (x.kind === 'emotion' || x.kind === 'relation') && x.toward && x.after);
    if (!shifts.length) return '';
    const latest = new Map();
    for (const x of [...shifts].sort((a, b) => (a.end ?? -1) - (b.end ?? -1))) latest.set(`${normName(x.who)}|${normName(x.toward)}`, x);
    let list = [...latest.values()].sort((a, b) => (b.end ?? -1) - (a.end ?? -1));
    const present = new Set(sceneNames(memory));
    // v2.8.13: both people have to be here. The user is in almost every scene, so "either one"
    // let through how the user felt about people who had left long ago (a captor two towns back)
    // and crowded out the people actually in the room. The user counts as here even when the
    // scene note leaves them out.
    if (present.size) {
        present.add(normName(ctx().name1 || ''));
        list = list.filter(x => present.has(normName(x.who)) && present.has(normName(x.toward)));
    }
    // Feelings are read when messages are summarized; the scene and the relationship notes move on
    // after every few replies. A feeling from before the newest note on the same pair is out of
    // date, and an old one with nothing newer says how old it is.
    const at = stateAt(memory);
    const noted = new Map();
    for (const e of memory.ledger.entries) {
        if (e.cat !== 'relation' || e.status === 'closed' || !Number.isInteger(e.updatedAt)) continue;
        const pair = String(e.key || '').split(/\s*(?:->|→)\s*/).map(normName);
        if (pair.length === 2) noted.set(pair.join('|'), Math.max(e.updatedAt, noted.get(pair.join('|')) ?? -1));
    }
    list = list.filter(x => !Number.isInteger(x.end) || (noted.get(`${normName(x.who)}|${normName(x.toward)}`) ?? -1) <= x.end);
    return list.slice(0, max).map(x => `${x.who} → ${x.toward}: ${x.after}${Number.isInteger(x.end) && at - x.end >= STALE_AFTER ? ` (as of message #${x.end}; later messages may have changed it)` : ''}`).join('; ');
}

// The volatile part, placed near the newest messages.
// ---------------------------------------------------------------- how old the "now" is
// The scene, feelings and open threads in the memory describe the story where the last summary
// (or the last per-reply update) stopped. Everything after that is only in the chat. The reminder
// used to call that older state "Now" right next to the newest messages, so after many
// unsummarized turns with big changes the model went back to it: people who had left were
// present again, and finished events happened a second time. Now the reminder says which
// message it describes, and once the chat has moved well past it, leaves the scene out.
const STALE_AFTER = 6;

function stateAt(memory) {
    // Messages deleted from the end can leave the mark past the last message.
    const last = (ctx().chat?.length || 0) - 1;
    return Math.min(last, Math.max(memory.cursor ?? -1, memory.ledger?.scene?.at ?? -1));
}

// How far the light memo has read, whether or not it changed anything. Only for deciding when
// the next memo runs and where it starts reading; the scene's own age is stateAt().
function memoAt(memory) {
    const last = (ctx().chat?.length || 0) - 1;
    return Math.min(last, Math.max(stateAt(memory), memory.memoAt ?? -1));
}

function messagesSince(index) {
    const chat = ctx().chat || [];
    // v2.8.0: on a swipe the reply being replaced is not in the prompt, so it is not counted;
    // the note then matches the first try word for word and the prompt cache still fits.
    const end = statusCutoff !== null && statusCutoff >= 0 ? Math.min(statusCutoff, chat.length) : chat.length;
    let n = 0;
    for (let i = Math.max(0, index + 1); i < end; i++) {
        const m = chat[i];
        if (!m || m.is_system || isQrMessage(m)) continue;
        n++;
    }
    return n;
}

function staleness(memory) {
    const at = stateAt(memory);
    const newer = at >= 0 ? messagesSince(at) : 0;
    return { at, newer, stale: newer >= STALE_AFTER };
}

function situationLabel(memory) {
    const { at, newer, stale } = staleness(memory);
    if (at < 0 || !newer) return '[Current situation]';
    if (stale) return '';
    return `[Situation at message #${at}; the ${newer} newer ${newer === 1 ? 'message wins' : 'messages win'} where they differ]`;
}

function freshnessLine(memory) {
    const { at, newer } = staleness(memory);
    if (at < 0 || !newer) return '';
    return `These notes describe the story up to message #${at}, including any of those messages that appear below them. The ${newer} ${newer === 1 ? 'message after it is' : 'messages after it are'} newer: wherever they differ (who is present, where, what has already happened, how people feel), follow the messages. Never re-run an event the messages or the memory show as already done.`;
}

// Secrets with a list of who knows them. The memory already says "known only by", but a model
// that is writing a scene easily lets everyone act on it. Say it plainly next to the scene,
// and name who is in the scene without knowing.
function secretsText(memory) {
    // Names stay as written for the prompt. Notes in brackets go first: "Miru (tired, by the
    // door)" is one person, and where she stands has nothing to do with what she knows.
    const present = String(memory.ledger.scene?.present || '').replace(/[(（][^()（）]*[)）]/g, ' ').split(/[,，、;；/]+/).map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const list = memory.ledger.entries
        .filter(e => e.status !== 'closed' && e.knownBy?.length && ['fact', 'note', 'item', 'character', 'thread'].includes(e.cat))
        .sort((a, b) => (b.pinned - a.pinned) || (b.importance - a.importance))
        .slice(0, 6);
    if (!list.length) return '';
    const lines = list.map(e => {
        const knows = e.knownBy.map(normName);
        for (const m of memory.cast || []) {
            const own = memberNames(m).map(normName);
            if (own.some(n => knows.includes(n))) knows.push(...own);
        }
        const unaware = present.filter(p => !knows.includes(normName(p)));
        return `- ${e.key}: known only by ${e.knownBy.join(', ')}${unaware.length ? `; ${unaware.join(', ')} ${unaware.length > 1 ? 'do' : 'does'} not know it` : ''}`;
    });
    return `Secrets (people who do not know a secret act and speak without that knowledge; those who know keep it unsaid unless the story reveals it; someone who hears it in the newest messages knows it from then on):\n${lines.join('\n')}`;
}

function buildNowText(memory) {
    const s = getSettings();
    const sc = memory.ledger.scene || {};
    const lines = [];
    const { at, stale } = staleness(memory);
    const fresh = freshnessLine(memory);
    if (fresh) lines.push(fresh);
    // The note stands a few messages above the end of the chat. Without this line its scene
    // looked older than the messages under it.
    else if (at >= 0 && s.anchorDepth > 0) lines.push('These notes already cover the newest message, even though a few messages appear below them: the scene here is where the story stands after those messages, not before them.');
    const dated = lines.length;
    const status = s.statusInject ? latestStatus(memory, statusCutoff) : null;
    if (status) lines.push(`Latest status bar (message #${status.at}): ${statusOneLine(status)}. Carry the in-story time, date and place on from here; move them forward only as the story does.`);
    const scene = stale ? [] : [!status && sc.time && `Time: ${sc.time}`, !status && sc.place && `Place: ${sc.place}`, sc.present && `Present: ${sc.present}`, sc.mood && moodLine(sc.mood)].filter(Boolean);
    if (scene.length) lines.push(scene.join(' | '));
    const diff = ledgerDiff(memory);
    if (diff.length) lines.push(`Changed since the memory record: ${diff.join('; ')}`);
    if (s.voiceEnabled) {
        const present = new Set(sceneNames(memory));
        const here = (memory.cast || []).filter(m => memberNames(m).some(n => present.has(normName(n))) || memory.cast.length <= 2);
        const voiced = here.filter(m => m.speech).slice(0, 3);
        if (voiced.length) lines.push(`Stay in character. ${voiced.map(speaksLine).join(' | ')}`);
        if (s.voiceQuotes > 0) {
            const samples = here.slice(0, 3).map(m => {
                const usable = usableQuotes(memory, m);
                const picked = pickQuotes(usable, Math.min(2, s.voiceQuotes));
                return picked.length ? `${m.name}: ${picked.map(q => `"${q.text}"`).join(' / ')}` : '';
            }).filter(Boolean);
            if (samples.length) lines.push(`Voice samples (match the voice, never repeat them): ${samples.join(' | ')}`);
        }
    }
    const feelings = stale ? '' : latestFeelings(memory);
    if (feelings) lines.push(`Where feelings stand (show them through behaviour, in the way that fits each character's own temperament; they keep changing only as the story does): ${feelings}`);
    const secrets = secretsText(memory);
    if (secrets) lines.push(secrets);
    const address = addressNowText(memory);
    if (address) lines.push(address);
    const belongings = belongingsNowText(memory);
    if (belongings) lines.push(belongings);
    const threads = memory.ledger.entries.filter(e => e.cat === 'thread' && e.status !== 'closed').sort((a, b) => b.importance - a.importance).slice(0, 6).map(e => e.key);
    if (threads.length) lines.push(`${stale ? `Open threads as of message #${at} (some may have been settled since; do not restart them)` : 'Open threads'}: ${threads.join('; ')}`);
    const divergences = memory.ledger.entries.filter(e => e.cat === 'divergence').slice(0, 4).map(e => e.key);
    if (divergences.length) lines.push(`Story overrides canon on: ${divergences.join('; ')}`);
    if (lines.length === dated) return '';
    return `[Continuity: stay consistent with <${storyRecorded(memory) ? 'story_memory' : 'story_notes'}>]\n${lines.join('\n')}`;
}

// What goes into the prompt, in both layouts.
function composeInjection(memory) {
    if (!memory) return { main: '', anchor: '' };
    const view = followView(memory);
    const out = composeLayers(view);
    if (view !== memory) memory.checkpoint = view.checkpoint; // taken on the copy, kept in the chat
    const follow = scrubBanned(followText(memory));
    if (!follow) return out;
    const layer = getSettings().anchorEnabled ? 'anchor' : 'main';
    return { ...out, [layer]: [out[layer], follow].filter(Boolean).join('\n\n') };
}

function composeLayers(memory) {
    const s = getSettings();
    if (s.stableBlock && s.anchorEnabled) {
        const main = scrubBanned(buildStableMemoryText(memory));
        const anchor = [main || memory.ledger.entries.length ? scrubBanned(buildNowText(memory)) : '', bannedNote()].filter(Boolean).join('\n');
        return { main, anchor };
    }
    const main = scrubBanned(buildMemoryText(memory));
    const anchor = s.anchorEnabled && main ? [scrubBanned(buildAnchorText(memory)), bannedNote()].filter(Boolean).join('\n') : bannedNote();
    return { main, anchor };
}

function buildAnchorText(memory) {
    if (!memory) return '';
    const sc = memory.ledger.scene || {};
    const bits = [];
    const { at, newer, stale } = staleness(memory);
    if (at >= 0 && newer) bits.push(`The memory covers up to message #${at}; the ${newer} newer ${newer === 1 ? 'message wins' : 'messages win'} where they differ, and events they or the memory show as done are not repeated`);
    // A status bar in the chat is newer and more exact than the time and place in the fact sheet.
    const status = getSettings().statusInject ? latestStatus(memory, statusCutoff) : null;
    const scene = stale ? '' : (status ? [sc.present] : [sc.time, sc.place, sc.present]).filter(Boolean).join(' | ');
    if (status) bits.push(`Latest status bar (message #${status.at}): ${statusOneLine(status)}. Carry the in-story time, date and place on from here; move them forward only as the story does`);
    if (scene) bits.push(`${status ? 'Present' : newer ? `Scene at #${at}` : 'Now'}: ${scene}`);
    const threads = memory.ledger.entries
        .filter(e => e.cat === 'thread' && e.status !== 'closed')
        .sort((a, b) => b.importance - a.importance)
        .slice(0, 6)
        .map(e => e.key);
    if (threads.length) bits.push(`${stale ? `Open threads as of #${at} (some may be settled since)` : 'Open threads'}: ${threads.join('; ')}`);
    const feelings = stale ? '' : latestFeelings(memory);
    if (feelings) bits.push(`Feelings${newer ? ` at #${at}` : ' now'}: ${feelings}`);
    const divergences = memory.ledger.entries.filter(e => e.cat === 'divergence').slice(0, 4).map(e => e.key);
    if (divergences.length) bits.push(`Story overrides canon on: ${divergences.join('; ')}`);
    if (getSettings().voiceEnabled) {
        const present = new Set(sceneNames(memory));
        const voiced = (memory.cast || []).filter(m => m.speech && (memberNames(m).some(n => present.has(normName(n))) || memory.cast.length <= 2)).slice(0, 3);
        if (voiced.length) bits.push(`Stay in character. ${voiced.map(speaksLine).join(' | ')}`);
    }
    const belongings = belongingsNowText(memory);
    if (belongings) bits.push(belongings);
    if (!bits.length && !memory.timeline.length && !memory.saga.text) return '';
    return `[Continuity check: stay consistent with <${storyRecorded(memory) ? 'story_memory' : 'story_notes'}>. ${bits.join(' / ')}]`;
}

