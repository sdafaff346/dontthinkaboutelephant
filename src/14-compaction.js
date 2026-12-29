// ---------------------------------------------------------------- automatic compression

let autoTimer = null;

function stIsGenerating() {
    const stop = document.getElementById('mes_stop');
    return !!(stop && stop.offsetParent !== null && getComputedStyle(stop).display !== 'none');
}

// Waits until the reply is fully rendered and other work (answer check, ST's own saving and
// regex/lorebook processing) has settled before starting, so the two never pile up.
// Bot Tester (봇 테스터) drives whole test chats by itself. Checking, compressing or offering a
// carried-over memory in those chats would add API calls between its turns and could mix an old
// memory into the bot being tested, so the elephant stays quiet while a test runs.
function externalTestRunning() {
    try { return !!document.querySelector('#bt_panel.bt-busy, .bt-busy[id^="bt_"]'); } catch { return false; }
}

let externalTestNoted = false;
function noteExternalTest() {
    if (externalTestNoted) return;
    externalTestNoted = true;
    logActivity('check', '봇 테스터가 테스트하는 동안에는 답변 점검·자동 압축·이어가기를 쉬어요');
}

// Auto compress waits while the user is writing their next message: a summary that starts
// then would still be running when they send it, and both requests would share the API.
let lastTypingAt = 0;
document.addEventListener('input', (e) => { if (e.target?.id === 'send_textarea') lastTypingAt = Date.now(); }, true);
function userIsTyping() {
    const box = document.getElementById('send_textarea');
    return !!box && String(box.value || '').trim().length > 0 && Date.now() - lastTypingAt < 20000;
}

function maybeAutoCompress() {
    const s = getSettings();
    if (!memoryOn() || !s.autoCompress || busy || !hasChat() || autoTimer) return;
    if (externalTestRunning()) return noteExternalTest();
    if (unsummarizedRange().count < s.autoCompressAt) return;
    const chatId = ctx().getCurrentChatId();
    let tries = 0;
    const attempt = () => {
        autoTimer = null;
        if (!stillSameChat(chatId) || busy) return;
        if ((turnBusy || stIsGenerating() || userIsTyping()) && tries++ < 100) {
            autoTimer = setTimeout(attempt, 3000);
            return;
        }
        runCompress({ auto: true });
    };
    autoTimer = setTimeout(attempt, 4000);
}

// ---------------------------------------------------------------- compaction

function compactSystemPrompt(task) {
    return `${baseArchivistRules()}

${task}${extraRules()}`;
}

// The last n items; none for 0 (slice(-0) would be all of them, so "protect 0" protected everything).
function lastN(list, n) {
    n = Number(n) || 0;
    return n > 0 ? list.slice(-n) : [];
}

async function stepCondense(memory, { allowImportant = false, allowAll = false, allowRecent = false } = {}) {
    const s = getSettings();
    const episodes = memory.timeline.filter(n => n.tier === 'episode');
    const protectedIds = new Set(lastN(episodes, allowRecent ? 1 : s.protectRecent).map(n => n.id));
    // Models rate most scenes 4, so when nothing else is left, importance 4 notes get one light pass too.
    const fits = (n) => (n.importance <= 3 && (n.condensed || 0) < 2)
        || (allowImportant && n.importance === 4 && !(n.condensed || 0))
        || (allowAll && !(n.condensed || 0))
        || (allowRecent && (n.condensed || 0) < 2);
    // Older summaries outside the always-on core are not in the block, so shortening them would
    // only wear them down without making the block smaller: they stay as written.
    const core = coreNodeIds(memory);
    const candidates = memory.timeline
        .filter(n => !n.pinned && !n.starred && !protectedIds.has(n.id) && (!core || core.has(n.id)) && fits(n) && estTokens(n.text) > 60)
        .sort((a, b) => (a.importance - b.importance) || (a.from - b.from))
        .slice(0, 8);
    if (!candidates.length) return false;
    const task = `${getPrompt('condense')}${funRule(KEEP_FUN_SHORTEN)}

Reply with one block per note, using the same id (N1, N2, ...), and nothing else:
<note id="N1">condensed text</note>`;
    // Short ids (N1, N2...): small models mistype long ones, and a miss used to mark the notes
    // as "will not shorten" for good.
    const user = candidates
        .map((n, i) => `<note id="N${i + 1}" importance="${n.importance}" messages="#${n.from}-#${n.to}">\n${n.text}\n</note>`)
        .join('\n\n');
    const out = await callModel(compactSystemPrompt(task), user, { task: 'tidy', writesMemory: true, expectTag: 'note' });
    const results = extractAllTags(out, 'note');
    let changed = 0;
    for (const { id, text } of results) {
        const k = String(id || '').match(/^N?(\d+)$/i);
        const node = k ? candidates[Number(k[1]) - 1] : memory.timeline.find(n => n.id === id);
        if (!node || !text || text.length >= node.text.length) continue;
        if (!node.condensed) archiveNode(memory, node, 'timeline', node.id);
        node.text = text;
        node.condensed = (node.condensed || 0) + 1;
        changed++;
    }
    if (!changed) {
        // Prevent retrying the same notes forever when the model refuses to shorten them.
        for (const n of candidates) n.condensed = 2;
    }
    return true;
}

async function stepChapter(memory, force) {
    const s = getSettings();
    const episodes = memory.timeline.filter(n => n.tier === 'episode');
    if (!force && episodes.length <= s.maxEpisodes) return false;
    const protectedIds = new Set(lastN(episodes, s.protectRecent).map(n => n.id));
    let run = [];
    for (const node of memory.timeline) {
        const usable = node.tier === 'episode' && !node.pinned && !protectedIds.has(node.id);
        if (usable) {
            run.push(node);
            if (run.length >= s.chapterSize) break;
        } else if (run.length >= 2) {
            break;
        } else {
            run = [];
        }
    }
    if (run.length < 2) return false;
    const task = `${getPrompt('chapter')}${funRule(KEEP_FUN_SHORTEN)}

Reply with exactly this block and nothing else:
<chapter>
title: <short title, at most 10 words>
keywords: <5-15 comma-separated recall cues>
summary:
<the chapter summary>
</chapter>`;
    const user = run
        .map(n => `<episode importance="${n.importance}"${n.starred ? ' marked_important="yes"' : ''} messages="#${n.from}-#${n.to}" title="${esc(n.title)}">\n${n.text}\n</episode>`)
        .join('\n\n');
    const out = await callModel(compactSystemPrompt(task), user, { task: 'tidy', writesMemory: true, expectTag: 'chapter' });
    // v2.8.32: their messages were deleted (or the last summary rewound) while the model wrote.
    if (run.some(n => !memory.timeline.includes(n))) return false;
    const parsed = parseNodeBlock(extractTag(out, 'chapter'));
    if (!parsed) throw new Error('챕터 병합 응답을 해석하지 못했습니다.');
    const chapterId = newId();
    for (const n of run) archiveNode(memory, n, 'timeline', chapterId);
    const runIds = run.map(n => n.id);
    retagOwners(runIds, chapterId);
    for (const e of memory.events) if (runIds.includes(e.episodeId)) e.episodeId = chapterId;
    for (const x of memory.shifts || []) if (runIds.includes(x.episodeId)) x.episodeId = chapterId;
    for (const a of memory.archive) if (runIds.includes(a.ownerId)) a.ownerId = chapterId;
    const chapter = {
        id: chapterId,
        tier: 'chapter',
        msgCount: run.reduce((sum, n) => sum + (n.msgCount || (n.to - n.from + 1)), 0),
        when: parsed.when || joinWhen(run[0].when, run[run.length - 1].when),
        from: run[0].from,
        to: run[run.length - 1].to,
        title: parsed.title,
        text: parsed.text,
        importance: Math.max(...run.map(n => n.importance)),
        starred: run.some(n => n.starred),
        keywords: [...new Set([...parsed.keywords, ...run.flatMap(n => n.keywords || [])])].slice(0, 24),
        pinned: false,
        condensed: 0,
        // Already looked through for relation/emotion changes when every part was.
        ...(run.every(n => n.shiftScan) ? { shiftScan: true } : {}),
        ...(run.every(n => n.fun) ? { fun: 1 } : {}),
    };
    const firstIdx = memory.timeline.indexOf(run[0]);
    memory.timeline.splice(firstIdx, run.length, chapter);
    return true;
}

async function stepSaga(memory, force) {
    const s = getSettings();
    syncSagaParts(memory);
    const chapters = memory.timeline.filter(n => n.tier === 'chapter');
    if (!force && chapters.length <= s.maxChapters) return false;
    const run = [];
    // When forced (over budget), an old episode left at the front, or one stuck between chapters,
    // must not block folding: take the oldest chapters and unprotected episodes, and step over
    // pinned ones (they stay in the timeline).
    const episodes = memory.timeline.filter(n => n.tier === 'episode');
    const protectedIds = new Set(lastN(episodes, s.protectRecent).map(n => n.id));
    for (const node of memory.timeline) {
        if (run.length >= 3) break;
        // ★ episodes stay in the timeline like pinned ones (a chapter holding one is still folded).
        if (node.pinned || (node.tier === 'episode' && node.starred)) { if (force) continue; break; }
        if (node.tier === 'chapter' || (force && !protectedIds.has(node.id))) run.push(node);
        else break;
    }
    if (!run.length) return false;
    // The chapters are not rewritten into one growing text any more: they get one short part of
    // their own, added after the earlier parts, which stay exactly as they were. The chapters
    // themselves are frozen in the archive, where recall finds them in full.
    const words = sagaPartWords();
    const earlier = sagaPartsText(memory, { labels: true });
    const task = `${getPrompt('saga', { sagaWords: words })}${funRule('If a running joke or an unanswered challenge still lives on between the characters, name it in a few words.')}

Write ONLY the new part, about the chapters in <new_chapters>. The earlier parts in <story_so_far> stay exactly as they are: do not repeat, retell or rewrite them; read them only to keep names and threads consistent, and name an earlier event briefly when a chapter pays it off. Stay under ${words} words.

Reply with exactly this block and nothing else:
<saga>
<the new part>
</saga>`;
    const user = [
        `<story_so_far>\n${earlier || '(empty)'}\n</story_so_far>`,
        `<new_chapters>\n${run.map(n => `<chapter messages="#${n.from}-#${n.to}" title="${esc(n.title)}">\n${n.text}\n</chapter>`).join('\n\n')}\n</new_chapters>`,
    ].join('\n\n');
    const part = (extractTag(await callModel(compactSystemPrompt(task), user, { task: 'tidy', writesMemory: true, expectTag: 'saga' }), 'saga') || '').trim();
    if (!part) throw new Error('지금까지의 이야기에 덧붙일 단락을 해석하지 못했습니다.');
    if (run.some(n => !memory.timeline.includes(n))) return false;
    const runIds = run.map(n => n.id);
    for (const n of run) archiveNode(memory, n, 'timeline', SAGA_OWNER);
    retagOwners(runIds, SAGA_OWNER);
    for (const e of memory.events) if (runIds.includes(e.episodeId)) e.episodeId = SAGA_OWNER;
    for (const x of memory.shifts || []) if (runIds.includes(x.episodeId)) x.episodeId = SAGA_OWNER;
    for (const a of memory.archive) if (runIds.includes(a.ownerId)) a.ownerId = SAGA_OWNER;
    const from = run.reduce((m, n) => (n.from >= 0 && (m < 0 || n.from < m) ? n.from : m), -1);
    const to = Math.max(run[run.length - 1].to, memory.saga.coversTo ?? -1);
    setSagaParts(memory, [...(memory.saga.parts || []), { id: newId(), from, to, text: part, when: joinWhen(run[0].when, run[run.length - 1].when) }], to);
    memory.timeline = memory.timeline.filter(n => !runIds.includes(n.id));
    return true;
}

// How long one new part of the story so far may be: the whole overview is kept under
// sagaMaxWords by merging the oldest parts, so each part is a slice of it.
function sagaPartWords() {
    const s = getSettings();
    return Math.max(120, Math.min(400, Math.round((Number(s.sagaMaxWords) || 1500) / 6)));
}

function sagaPartRange(p) {
    if (!(p.to >= 0)) return 'earlier story';
    return p.from >= 0 ? `#${p.from}-#${p.to}` : `up to #${p.to}`;
}

// The parts in order, each with the messages it covers when labels are wanted (for the prompt).
function sagaPartsText(memory, { labels = false } = {}) {
    const parts = memory.saga?.parts || [];
    if (!labels || parts.length < 2) return String(memory.saga?.text || '').trim();
    return parts.map(p => `(${sagaPartRange(p)}${p.when ? `; in-story ${p.when}` : ''}) ${String(p.text).trim()}`).join('\n\n');
}

// How the injected memory splits up, so the status panel can show what is large.
function memoryBreakdown(memory) {
    const s = getSettings();
    return {
        saga: estTokens(memory.saga.text || ''),
        timeline: estTokens(timelineText(layeredView(memory))) + estTokens(earlierIndexText(layeredView(memory))),
        ledger: estTokens(ledgerText(memory.ledger)),
        cast: s.voiceEnabled ? estTokens(castText(memory)) : 0,
        hooks: s.hooksEnabled ? estTokens(hooksMemoryText(memory)) : 0,
    };
}

// The ledger had no size limit, so long chats could carry tens of thousands of tokens of
// facts. When the memory is over budget, move the least important, longest-untouched entries
// to the archive (still found by recall) until the ledger fits its share of the budget.
function trimLedger(memory, share = 0.4, { deep = false, deepest = false, last = false, limit: forced = null } = {}) {
    const s = getSettings();
    const limit = forced ?? Math.floor(s.memoryBudget * share);
    if (estTokens(ledgerText(memory.ledger)) <= limit) return false;
    const present = new Set(presentNames(memory));
    // The very last pass only keeps what changed in the newest batch of messages.
    const recentFrom = memory.cursor - (last ? Math.max(5, Math.floor(s.keepRecent / 2)) : s.keepRecent * 3);
    const mentionsPresent = (e) => [...present].some(n => n && normName(e.key).includes(n));
    // Models mark many facts as importance 5. In the deep pass those can move too once they
    // have not been touched for a long while; recall still brings them back when relevant.
    const oldFrom = memory.cursor - s.staleAfter;
    // The deepest pass is the last resort: anything not pinned and not touched recently may move,
    // including facts about the characters in the scene.
    const movable = (e) => e.importance < 5 || deepest || (deep && (e.updatedAt ?? -1) < oldFrom);
    // Open threads with a deadline and important items still held move last (v2.8.2): losing the
    // debt due in spring costs more than an old line about someone's mood.
    const keepLonger = (e) => ((e.cat === 'thread' && String(e.due || '').trim()) || (e.cat === 'item' && e.importance >= 4 && !e.gone) ? 1 : 0);
    const shielded = (e) => (!deepest || last) && ['character', 'relation'].includes(e.cat) && mentionsPresent(e) && !(last && e.importance < 5);
    const candidates = memory.ledger.entries
        .filter(e => !e.pinned && !e.manual && e.cat !== 'note' && movable(e) && e.status !== 'closed'
            && (e.updatedAt ?? -1) < recentFrom && !shielded(e))
        .sort((a, b) => (keepLonger(a) - keepLonger(b)) || (a.importance - b.importance) || ((a.updatedAt ?? -1) - (b.updatedAt ?? -1)));
    let moved = 0;
    for (const e of candidates) {
        if (estTokens(ledgerText(memory.ledger)) <= limit) break;
        archiveNode(memory, { id: e.id, title: `${CATEGORY_EN[e.cat] || e.cat}: ${e.key}`, text: e.value, keywords: [e.key], importance: e.importance, from: e.updatedAt, to: e.updatedAt }, 'ledger');
        memory.ledger.entries = memory.ledger.entries.filter(x => x !== e);
        moved++;
    }
    // Closed threads are not injected but still cost a little in prompts; archive old ones too.
    return moved > 0;
}

// Shortens long ledger values with the model (one pass per entry), keeping every fact.
async function condenseLedger(memory, forced = null, { again = false } = {}) {
    const s = getSettings();
    const limit = forced ?? Math.floor(s.memoryBudget * 0.4);
    if (estTokens(ledgerText(memory.ledger)) <= limit) return false;
    const sent = new Map();
    const picks = memory.ledger.entries
        // Items the user wrote or fixed by hand keep their words, as in every other clean-up step (v2.8.7).
        .filter(e => !e.pinned && !e.manual && e.cat !== 'note' && (Number(e.shortened) || 0) < (again ? 2 : 1) && e.status !== 'closed' && estTokens(e.value) > (again ? 30 : 45))
        .sort((a, b) => estTokens(b.value) - estTokens(a.value))
        .slice(0, 20);
    if (!picks.length) return false;
    const task = `Task: rewrite each fact sheet entry below to about half its length. Keep every name, number, state, secret and who knows it, and the current status; drop history, repetition and description. ${rewriteLanguageRule('each entry')}

Reply with one block per entry, using the same id, and nothing else:
<entry id="ID">shortened value</entry>`;
    for (const e of picks) sent.set(e, e.value);
    const user = picks.map(e => `<entry id="${e.id}" key="${esc(e.key)}">\n${e.value}\n</entry>`).join('\n\n');
    const out = await callModel(compactSystemPrompt(task), user, { task: 'tidy', writesMemory: true, expectTag: 'entry' });
    let changed = 0;
    for (const { id, text } of extractAllTags(out, 'entry')) {
        // Only entries that were sent: a model echoing another id must not rewrite it.
        const e = picks.find(x => x.id === id);
        // v2.8.32: noted anew while the model shortened the old wording: the new one stays.
        if (!e || !text || text.length >= e.value.length || e.value !== sent.get(e)) continue;
        e.value = text;
        changed++;
    }
    // Never try the same entries again in a loop, even if the model refused.
    for (const e of picks) e.shortened = (Number(e.shortened) || 0) + 1;
    return changed > 0 || picks.length > 0;
}

// "The story so far" was only asked to stay under the word limit. Models often re-copy it and
// add the new chapters, so it can grow to tens of thousands of tokens. Shrink it back in parts.
// Each part used to have its own fixed share (story 30%, fact sheet 40%, characters 20%), and
// those shares plus the timeline added up to more than the budget. So every part could be
// "within its share" while the whole was still far over. Now the overflow is split across the
// parts in proportion to how much each one can still give up.
function sectionLimits(memory) {
    const s = getSettings();
    const b = memoryBreakdown(memory);
    const excess = Math.max(0, estTokens(buildMemoryTextRaw(memory)) - s.memoryBudget);
    const floors = { saga: 600, timeline: 0, ledger: Math.floor(s.memoryBudget * 0.15), cast: Math.floor(s.memoryBudget * 0.08) };
    const room = {};
    let sum = 0;
    for (const k of Object.keys(floors)) { room[k] = Math.max(0, b[k] - floors[k]); sum += room[k]; }
    const out = {};
    for (const k of Object.keys(floors)) out[k] = sum ? Math.max(floors[k], Math.floor(b[k] - (excess * 1.1 + 50) * room[k] / sum)) : b[k];
    return out;
}

function sagaTarget() {
    const s = getSettings();
    return Math.max(800, Math.min(Math.floor(s.memoryBudget * 0.3), Math.round(s.sagaMaxWords * 2.2)));
}

function splitParagraphs(text, maxTokens) {
    const paras = String(text).split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
    const out = [];
    let cur = [];
    let size = 0;
    for (const p of paras) {
        const t = estTokens(p);
        if (cur.length && size + t > maxTokens) { out.push(cur.join('\n\n')); cur = []; size = 0; }
        if (t > maxTokens) {
            // One giant paragraph: cut at sentence ends.
            const sentences = p.split(/(?<=[.!?。！？다요])\s+/);
            let part = '';
            for (const sen of sentences) {
                if (part && estTokens(part + sen) > maxTokens) { out.push(part.trim()); part = ''; }
                part += `${sen} `;
            }
            if (part.trim()) out.push(part.trim());
            continue;
        }
        cur.push(p);
        size += t;
    }
    if (cur.length) out.push(cur.join('\n\n'));
    return out;
}

async function condenseSaga(memory, target = sagaTarget()) {
    syncSagaParts(memory);
    let changed = false;
    // First the layered way: the oldest parts become one shorter part. Each piece of the story is
    // only summarized again when the overview really is too long, not every time a chapter folds.
    for (let pass = 0; pass < 4; pass++) {
        if (!(await mergeOldestSagaParts(memory, target))) break;
        changed = true;
    }
    if (changed || (memory.saga.parts || []).length > 1) return changed;
    // A single old-style text (from before v2.1.0) can only be shortened as a whole.
    for (let pass = 0; pass < 3; pass++) {
        if (!(await condenseSagaOnce(memory, pass, target))) break;
        changed = true;
    }
    if (changed) setSagaParts(memory, [{ ...(memory.saga.parts?.[0] || { id: newId(), from: -1 }), text: memory.saga.text, to: memory.saga.coversTo }], memory.saga.coversTo);
    return changed;
}

// Folds the oldest parts (at least two, never one the user edited) into one part about half as
// long. The parts it replaces go to the archive, so recall still finds their wording.
async function mergeOldestSagaParts(memory, target) {
    const parts = memory.saga.parts || [];
    const total = estTokens(memory.saga.text || '');
    if (parts.length < 2 || total <= target * 1.15) return false;
    if (memory.sagaMergeFailed?.n >= 2 && memory.sagaMergeFailed.len === memory.saga.text.length) return false;
    const run = [];
    for (const p of parts) {
        if (p.edited) { if (run.length >= 2) break; run.length = 0; continue; }
        run.push(p);
        // Take the oldest third of the overview (at least two parts), so later parts stay as written.
        if (run.length >= 2 && run.reduce((n, x) => n + estTokens(x.text), 0) >= total / 3) break;
    }
    if (run.length < 2) return false;
    const size = run.reduce((n, x) => n + estTokens(x.text), 0);
    const goal = Math.max(150, Math.round(size * Math.max(0.35, Math.min(0.6, 1 - (total - target) / size))));
    const words = Math.max(80, Math.round(goal / 1.6));
    setProgress('지금까지의 이야기 앞부분 묶는 중');
    const task = `Task: these are the oldest consecutive parts of "the story so far", in order. Merge them into one part of about ${words} words (Korean/Japanese/Chinese text: at most ${goal} characters). Keep who the characters are to each other, major turning points, lasting promises and secrets (and who knows them), deaths and injuries with lasting effect, and anything still unresolved. Drop scene detail and repetition. Do not flatten or reinterpret personalities. ${rewriteLanguageRule('the text')}

Reply with exactly this block and nothing else:
<part>
<the merged part>
</part>`;
    const textBefore = memory.saga.text;
    const user = run.map(p => `<part messages="${sagaPartRange(p)}">\n${p.text}\n</part>`).join('\n\n');
    let merged = '';
    try {
        merged = (extractTag(await callModel(compactSystemPrompt(task), user, { task: 'tidy', writesMemory: true, expectTag: 'part' }), 'part') || '').trim();
    } catch (err) {
        if (isAuthError?.(err) || String(err?.message) === 'aborted') throw err;
        console.warn(LOG_PREFIX, 'saga merge failed', err);
    }
    if (memory.saga.text !== textBefore) return false; // its messages were deleted meanwhile
    if (!merged || estTokens(merged) >= size * 0.9) {
        memory.sagaMergeFailed = { len: memory.saga.text.length, n: (memory.sagaMergeFailed?.n || 0) + 1 };
        return false;
    }
    for (const p of run) archiveNode(memory, { id: p.id, title: `Story so far, part (${sagaPartRange(p)})`, text: p.text, keywords: [], importance: 4, from: p.from, to: p.to }, 'timeline', SAGA_OWNER);
    const first = parts.indexOf(run[0]);
    const froms = run.map(p => p.from).filter(f => f >= 0);
    const next = [...parts];
    next.splice(first, run.length, { id: newId(), from: froms.length === run.length ? Math.min(...froms) : -1, to: run[run.length - 1].to, text: merged, merged: run.length + run.reduce((n, p) => n + (p.merged ? p.merged - 1 : 0), 0) });
    setSagaParts(memory, next);
    delete memory.sagaMergeFailed;
    return true;
}

async function condenseSagaOnce(memory, pass, target) {
    const text = memory.saga.text.trim();
    const now = estTokens(text);
    const tries = memory.sagaCondenseFailed?.len === text.length ? memory.sagaCondenseFailed.n : 0;
    if (!text || now <= target * 1.15 || tries >= 2) return false;
    const parts = splitParagraphs(text, 5000);
    const ratio = Math.max(0.08, Math.min(0.8, target / now));
    const out = [];
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const goal = Math.max(150, Math.round(estTokens(part) * ratio));
        const words = Math.max(60, Math.round(goal / 1.6));
        setProgress(`지금까지의 이야기 줄이는 중 ${i + 1}/${parts.length}`);
        const task = `Task: condense this part of "the story so far" to about ${words} words (Korean/Japanese/Chinese text: at most ${goal} characters). This is a hard limit; shorter is fine. It is part ${i + 1} of ${parts.length}, in chronological order. Keep who the characters are to each other, major turning points, lasting promises and secrets (and who knows them), deaths and injuries with lasting effect, and anything still unresolved. Drop scene detail, dialogue and repetition. Do not flatten or reinterpret personalities. ${rewriteLanguageRule('the text')}

Reply with exactly this block and nothing else:
<part>
<the condensed text>
</part>`;
        let condensed = '';
        try {
            condensed = (extractTag(await callModel(compactSystemPrompt(task), part, { task: 'tidy', writesMemory: true, expectTag: 'part' }), 'part') || '').trim();
        } catch (err) {
            if (isAuthError?.(err) || String(err?.message) === 'aborted') throw err;
            console.warn('[elephant] saga part failed', err);
        }
        if (condensed && estTokens(condensed) > goal * 1.4) {
            // The model ignored the limit; ask once more for half the length and keep the shorter one.
            const strict = task.replace(`about ${words} words`, `about ${Math.max(40, Math.round(words / 2))} words`).replace(`at most ${goal} characters`, `at most ${Math.max(100, Math.round(goal / 2))} characters`);
            const again = (extractTag(await callModel(compactSystemPrompt(strict), part, { task: 'tidy', writesMemory: true, expectTag: 'part' }).catch(err => { if (String(err?.message) === 'aborted') throw err; return ''; }), 'part') || '').trim();
            if (again && again.length < condensed.length) condensed = again;
        }
        out.push(condensed && condensed.length < part.length ? condensed : part);
    }
    if (memory.saga.text.trim() !== text) return false; // its messages were deleted meanwhile
    const next = out.join('\n\n');
    if (estTokens(next) >= now * 0.95) {
        memory.sagaCondenseFailed = { len: text.length, n: tries + 1 };
        return false;
    }
    // Keep the long version searchable for recall (only the original, not every pass).
    if (!pass) parts.forEach((part, i) => archiveNode(memory, { id: newId(), title: `Story so far, earlier version (${i + 1}/${parts.length})`, text: part, keywords: [], importance: 3, from: -1, to: memory.saga.coversTo ?? -1 }, 'timeline', SAGA_OWNER));
    memory.saga.text = next;
    return true;
}

function pruneLedger(memory) {
    const s = getSettings();
    const before = memory.ledger.entries.length;
    memory.ledger.entries = memory.ledger.entries.filter(e => {
        if (e.pinned || e.manual) return true;
        const stale = memory.cursor - (e.updatedAt ?? memory.cursor) > s.staleAfter;
        const drop = (e.status === 'closed' && e.importance <= 2) || (e.importance <= 1 && stale);
        if (drop) {
            archiveNode(memory, { id: e.id, title: `${CATEGORY_EN[e.cat] || e.cat}: ${e.key}`, text: e.value, keywords: [e.key], importance: e.importance, from: e.updatedAt, to: e.updatedAt }, 'ledger');
        }
        return !drop;
    });
    return memory.ledger.entries.length < before;
}

let lastCompactRefused = [];

async function compactInternal(chatId, opts) {
    const mark = beginUndoGroup(getMemory(true));
    try {
        return await compactInternalImpl(chatId, opts);
    } finally {
        endUndoGroup(stillSameChat(chatId) ? getMemory(false) : null, mark, '기억 정리');
    }
}

async function compactInternalImpl(chatId, { force }) {
    const s = getSettings();
    let didAnything = false;
    const failed = new Set();
    const failCount = new Map();
    let lastError = null;
    let retry = false;
    // A manual 정리 may use a different model, so let it try the saga again.
    if (force) { const m0 = getMemory(true); if (m0) delete m0.sagaCondenseFailed; }
    for (let iteration = 0; iteration < (force ? 60 : 25); iteration++) {
        if (abortController?.signal.aborted || !stillSameChat(chatId)) break;
        const memory = getMemory(true);
        const overBudget = estTokens(buildMemoryTextRaw(memory)) > s.memoryBudget;
        const forceThisRound = force && (iteration === 0 || retry);
        retry = false;
        let step = null;
        const structural = memory.timeline.filter(n => n.tier === 'episode').length > s.maxEpisodes
            || memory.timeline.filter(n => n.tier === 'chapter').length > s.maxChapters;
        if (!structural && !overBudget && !forceThisRound) break;

        setProgress('덜 중요한 기억 정리 중...');
        pushHistory(memory, '기억 정리');
        // A step the model keeps refusing or garbling is skipped for the rest of this run
        // instead of ending the whole clean-up.
        const tryStep = async (name, fn) => {
            if (step || failed.has(name)) return;
            try {
                if (await fn()) step = name.split(':')[0];
            } catch (err) {
                if (String(err?.message) === 'aborted') throw err;
                // Models sometimes refuse once and then comply, so give each step a second chance.
                failCount.set(name, (failCount.get(name) || 0) + 1);
                if (failCount.get(name) >= 2 || isAuthError(err)) failed.add(name);
                else retry = true;
                lastError = err;
                console.warn(LOG_PREFIX, `compaction step ${name} failed`, err);
            }
        };
        const pruned = pruneLedger(memory);
        if (pruned && !structural) step = 'prune';
        await tryStep('chapter', () => stepChapter(memory, false));
        await tryStep('saga', () => stepSaga(memory, false));
        if (overBudget || forceThisRound) {
            await tryStep('condense', () => stepCondense(memory));
            await tryStep('chapter:force', () => stepChapter(memory, true));
            await tryStep('saga:force', () => stepSaga(memory, true));
        }
        const lim = overBudget ? sectionLimits(memory) : null;
        const sagaGoal = lim ? Math.min(sagaTarget(), lim.saga) : sagaTarget();
        if (overBudget || forceThisRound || estTokens(memory.saga.text) > sagaTarget() * ((memory.saga.parts || []).length > 1 ? 1.15 : 2)) await tryStep('saga:shrink', () => condenseSaga(memory, sagaGoal));
        if (overBudget) {
            const ledgerLimit = Math.min(Math.floor(s.memoryBudget * 0.4), lim.ledger);
            const castLimit = Math.min(Math.floor(s.memoryBudget * 0.2), lim.cast);
            await tryStep('ledger', () => trimLedger(memory, 0.4, { limit: ledgerLimit }));
            await tryStep('condense:important', () => stepCondense(memory, { allowImportant: true }));
            await tryStep('ledger:shorten', () => condenseLedger(memory, ledgerLimit));
            await tryStep('ledger:deep', () => trimLedger(memory, 0.4, { deep: true, limit: ledgerLimit }));
            await tryStep('cast', () => trimCast(memory, castLimit));
            await tryStep('condense:all', () => stepCondense(memory, { allowAll: true }));
            await tryStep('ledger:deepest', () => trimLedger(memory, 0.4, { deepest: true, limit: ledgerLimit }));
            // Last resort: recent scenes (all but the newest) get a light pass, long facts a second
            // shortening, and facts not touched in the newest messages move to the archive.
            await tryStep('condense:recent', () => stepCondense(memory, { allowAll: true, allowRecent: true }));
            await tryStep('ledger:again', () => condenseLedger(memory, ledgerLimit, { again: true }));
            await tryStep('ledger:last', () => trimLedger(memory, 0.4, { deepest: true, last: true, limit: ledgerLimit }));
        }
        // Small records moved to the archive are a change too, also when merging did not work.
        if (!step && pruned) step = 'prune';
        if (!step) {
            memory.history.pop();
            // v2.8.27: the second chance promised above. The run used to end here instead.
            if (retry) continue;
            break;
        }
        if (!stillSameChat(chatId)) break;
        didAnything = true;
        if (!force) logActivity('compact', `기억 예산에 맞춰 정리 (${({ prune: '사소한 기록 보관', chapter: '챕터로 합침', saga: '지금까지의 이야기 정리', condense: '요약 줄임', ledger: '오래된 기록을 보관함으로', cast: '자리에 없는 인물 설명 줄임' })[step]})`);
        await persistChat();
        refreshInjection();
        updateStatus();
    }
    lastCompactRefused = [...failed];
    if (failed.size && lastError) logActivity('compact', `정리 일부를 건너뛰었어요 (${[...failed].join(', ')}) · ${errorDetail(lastError)}`, 'warn');
    return didAnything;
}

async function runCompact() {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    const memory = getMemory(false);
    if (!memory || (!memory.timeline.length && !memory.ledger.entries.length)) return toastr.info('정리할 기억이 없습니다.');
    const chatId = ctx().getCurrentChatId();
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    try {
        const did = await compactInternal(chatId, { force: true });
        if (did) syncAfter();
        toastr[did ? 'success' : 'info'](did ? '덜 중요한 기억을 압축했습니다.' : lastCompactRefused.length ? '모델이 두 번 다 거부하거나 형식을 틀려서 정리하지 못했어요. 활동 기록에 이유가 있어요.' : '더 압축할 기억이 없습니다.');
        const after = getMemory(false);
        const total = after ? estTokens(buildMemoryText(after)) : 0;
        if (after && total > getSettings().memoryBudget) {
            const b = memoryBreakdown(after);
            const keep = after.ledger.entries.filter(e => e.pinned || e.cat === 'note').length;
            const refusedNote = lastCompactRefused.length ? ` 이번 정리에서 모델이 ${lastCompactRefused.length}개 단계를 거부하거나 형식을 틀렸어요. 한 번 더 누르면 다시 시도해요.` : '';
            toastr.warning(`아직 예산보다 커요 (약 ${total.toLocaleString()}토큰: 이야기 ${b.saga.toLocaleString()} · 타임라인 ${b.timeline.toLocaleString()} · 기록부 ${b.ledger.toLocaleString()} · 캐릭터 ${b.cast.toLocaleString()}). 남은 건 직접 고정한 것(기록 ${keep}개), ★ 장면, 가장 최근 장면, 이미 한계까지 줄인 내용이에요. 모델이 정리를 거부했다면 활동 기록에 이유가 남아 있어요. 기억 크기 한도를 조금 올리거나 다른 요약 모델로 한 번 더 정리해 보세요.${refusedNote}`, APP_NAME, { timeOut: 15000 });
        }
        if (did) logActivity('compact', '덜 중요한 기억을 줄였어요');
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info('중지했습니다.');
        else {
            reportError('정리 실패', err);
        }
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        refreshInjection();
        updateStatus();
    }
}

