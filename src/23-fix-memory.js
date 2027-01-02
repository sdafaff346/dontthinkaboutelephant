// ---------------------------------------------------------------- fix the memory: in words, or by a check
// 말로 기억 고치기 (v1.9.3) and 기억 점검해서 고치기 (v2.8.14), rebuilt in v2.8.22 so that one run
// finds more. What the research says and what is done with it:
// - one reading of a long text misses about half of the mistakes (FIND, arXiv 2512.18601), and
//   more so the longer it is (FlawedFictions, 2504.11900): the memory is checked in short parts
//   by topic, and every numbered entry gets a verdict, so skipped ones are known;
// - looking again and joining the results finds much more (SWR-Bench, 2509.01494; EVE,
//   2602.06103): each part is read again, told what was found, until nothing new turns up;
// - old facts usually end without anyone saying so (STALE, 2605.06527): the summaries written
//   after an entry are looked up and sent next to it, not only the latest messages;
// - more finds also means more false ones, and a model checks itself well only against outside
//   evidence (2310.01798, 2309.11495): every find is checked once more against the original
//   messages.
// v2.8.24, so that checking comes to an end and says yes or no:
// - a check that is run again and again ends up damaging what was right (VRR-Stop, 2607.17641;
//   DISC, 2606.21724): what was checked is written down (memory.audit) and is only looked at
//   again when it changed or when something newer speaks about it;
// - vague criteria give a different answer each time, yes/no questions do not (CheckEval,
//   2403.18771): a closed list of mistakes, three questions for the judge, and the code decides;
// - "not enough information" is mostly a search that failed (2511.03217; DeepSciVerify,
//   2605.27710): the judge gets the passage itself, the summaries and entries a find rests on,
//   and when it still cannot tell, one wider search with its own search words. After that the
//   note stays as it is;
// - v2.8.29: summaries were only compared with each other, so a summary that was wrong from the
//   start was never found. They are now read next to the messages they were made from
//   (sourceParts), once, and again only after they changed (memory.audit.src).
// - v2.8.35: evidence is searched by meaning too (06-story-search.js), lines written after a note
//   are marked, and a corrected summary is followed into what was built on it (PACMI, 2610.05732);
// - what was built on a wrong memory stays behind when only the source is fixed (2608.10502):
//   confirmed fixes are followed into the other parts in the same run.
const FIX_KINDS = ['scene', 'set', 'close', 'delete', 'episode', 'saga', 'cast', 'hook', 'event'];
const AUDIT_TIMELINE_CHARS = 24000;
const AUDIT_ENTRIES_CHARS = 9000;
const AUDIT_MAX_OPS = 25;
const AUDIT_MAX_LOOKS = 3;
const AUDIT_VERIFY_EACH = 12;
const AUDIT_SOURCE_AUTO = 6;
const FIX_TIMELINE_CHARS = 40000;
const AUDIT_TYPES = { done: '이미 끝난 일', changed: '그 뒤에 바뀜', card: '카드와 다름', clash: '서로 안 맞음', dup: '같은 내용 두 번', who: '다른 사람 이야기', name: '이름이 다름', when: '기준 없는 날짜', broken: '잘린 글·상태창', source: '원래 대화와 다름', missing: '중요한 장면 빠짐', fun: '재미', habit: '한때를 습관으로 적음' };
const SCENE_NAMES = { time: '시간', place: '장소', present: '함께 있는 인물', mood: '분위기' };

// Every piece of the memory gets a short id the model can point at.
function fixRefs(memory) {
    const ids = new Map();
    memory.timeline.forEach((n, i) => ids.set(`E${i + 1}`, n));
    memory.ledger.entries.forEach((e, i) => ids.set(`L${i + 1}`, e));
    openHooks(memory).forEach((x, i) => ids.set(`H${i + 1}`, x));
    (memory.events || []).forEach((e, i) => ids.set(`V${i + 1}`, e));
    return ids;
}

function refIds(ids) {
    return new Map([...ids].map(([id, obj]) => [obj, id]));
}

function fixEntryLine(e, id) {
    const extra = [
        e.knownBy?.length && `known only by: ${e.knownBy.join(', ')}`,
        e.due && `due: ${e.due}`,
        e.status === 'closed' && 'resolved',
        e.cat === 'item' && e.gone && 'gone',
        e.cat === 'item' && !e.gone && e.holder && `held by ${e.holder}`,
        Number.isInteger(e.updatedAt) && e.updatedAt >= 0 && `as of #${e.updatedAt}`,
        (e.pinned || e.manual || e.cat === 'note') && 'kept by the user',
    ].filter(Boolean);
    return `[${id}] ${e.cat} | ${e.key}: ${e.value}${extra.length ? ` (${extra.join('; ')})` : ''}`;
}

const fixEpisodeText = (n, id) => `[${id}] ${n.title}${n.when ? ` (in-story: ${n.when})` : ''} · ${rangeLabel(n.from, n.to)}\n${n.text}`;
const fixCastLine = (m) => `- ${m.name}${m.aliases?.length ? ` (also: ${m.aliases.join(', ')})` : ''}: ${m.core || '(empty)'}${m.speech ? ` | speech: ${m.speech}` : ''}${habits(m).length ? ` | changes noted in the story: ${habits(m).map(g => `"${g.text}"${g.at >= 0 ? ` (by #${g.at})` : ''}`).join('; ')}` : ''}`;

function fixSceneText(memory) {
    const sc = memory.ledger.scene || {};
    const bits = Object.keys(SCENE_NAMES).filter(k => sc[k]).map(k => `${k}: ${sc[k]}`);
    return `<current_scene${Number.isInteger(sc.at) ? ` as_of="#${sc.at}"` : ''}>${bits.join(' | ') || '(empty)'}</current_scene>`;
}

// A message the story is made of, also when a summary has hidden it.
const isStoryMessage = (m) => !!m && (!m.is_system || !!m.extra?.lm_hidden);

function auditRecentText(limit = 16000) {
    const { chat, name1 } = ctx();
    const lines = [];
    let used = 0;
    for (let i = (chat || []).length - 1; i >= 0 && used < limit; i--) {
        const m = chat[i];
        if (!isStoryMessage(m)) continue;
        const t = stripMessage(m.mes).replace(/\s+/g, ' ').trim();
        if (!t) continue;
        // The newest messages say what is true now, so they go in almost whole.
        const line = `#${i} ${m.is_user ? name1 : m.name}: ${clipAtBreak(t, used < 6000 ? 2000 : 800)}`;
        lines.unshift(line);
        used += line.length;
    }
    return lines.join('\n');
}

// The passages of a list that are about something, best first.
function findAbout(docs, query, limit) {
    return bm25Search(docs, query, limit).map(x => x.ref);
}

function timelineDocs(memory, ids) {
    const names = refIds(ids);
    return memory.timeline.map(n => ({ hash: hashString(`fixtl|${n.title}|${n.text}`), text: `${n.title} ${n.text}`, ref: n, id: names.get(n) }));
}

// Summaries that came after an entry was written and are about it, plus the newest ones.
function laterNotes(memory, ids, entries, limit = 14000) {
    const docs = timelineDocs(memory, ids);
    const picked = new Set(memory.timeline.slice(-2));
    for (const e of entries) {
        const after = docs.filter(d => d.ref.to >= (e.updatedAt ?? e.from ?? -1));
        for (const n of findAbout(after, `${e.key || ''} ${e.value || e.text || ''}`, 2)) picked.add(n);
    }
    const names = refIds(ids);
    let used = 0;
    return memory.timeline.filter(n => picked.has(n)).reverse().filter(n => {
        used += n.text.length;
        return used <= limit || used === n.text.length;
    }).reverse().map(n => fixEpisodeText(n, names.get(n))).join('\n\n');
}

// ---- what was checked before
// memory.audit.ok: thing -> [hash of its text, newest message at that time, hash of that message,
// checked thoroughly]. memory.audit.no: finds the user left unticked.

const auditThingId = (x) => String(x?.id || x?.key || x?.name || '');

function auditThingText(x) {
    if (x.cat) return [x.cat, x.key, x.value, x.status, asList(x.knownBy).join(), x.due || '', x.holder || ''].join('|');
    if (x.name !== undefined) return [x.name, x.core, x.speech, asList(x.aliases).join(), ...habits(x).map(g => g.text)].join('|');
    return [x.title || '', x.when || '', x.text || ''].join('|');
}

function auditBook(memory) {
    const a = memory.audit;
    if (!a || typeof a !== 'object' || Array.isArray(a)) memory.audit = { ok: {}, no: [] };
    if (!memory.audit.ok || typeof memory.audit.ok !== 'object') memory.audit.ok = {};
    if (!Array.isArray(memory.audit.no)) memory.audit.no = [];
    if (!memory.audit.src || typeof memory.audit.src !== 'object') memory.audit.src = {};
    return memory.audit;
}

const messageMark = (i) => hashString(`auditmsg|${ctx().chat[i]?.mes || ''}`);

// Things that are not one object with an id of their own.
function auditExtras(memory) {
    const sc = memory.ledger.scene || {};
    return { scene: { id: 'scene', text: Object.keys(SCENE_NAMES).map(k => sc[k] || '').join('|') }, saga: { id: 'saga', text: memory.saga?.text || '' } };
}

// The newest message a thing was checked against, or -1 when it is new, changed or unchecked.
function checkedUpTo(memory, x, deep = true) {
    const rec = auditBook(memory).ok[auditThingId(x)];
    if (!Array.isArray(rec) || rec[0] !== hashString(auditThingText(x)) || (deep && !rec[3])) return -1;
    // The newest reply may have been swiped or edited since.
    return rec[2] === messageMark(rec[1]) ? rec[1] : rec[1] - 1;
}

function markChecked(memory, things, deep) {
    const at = Math.max(ctx().chat.length - 1, 0);
    const ok = auditBook(memory).ok;
    for (const x of things) if (auditThingId(x)) ok[auditThingId(x)] = [hashString(auditThingText(x)), at, messageMark(at), deep ? 1 : 0];
}

// Forgets things that are gone, so the record stays small.
function tidyAuditBook(memory) {
    const book = auditBook(memory);
    const alive = new Set([...memory.timeline, ...memory.ledger.entries, ...openHooks(memory), ...(memory.cast || []), ...(memory.events || [])].map(auditThingId).concat('scene', 'saga'));
    for (const id of Object.keys(book.src)) if (!alive.has(id)) delete book.src[id];
    for (const id of Object.keys(book.ok)) if (!alive.has(id)) delete book.ok[id];
    book.no = book.no.filter(n => n && alive.has(n.t)).slice(-300);
}

// The summary and its events, as they were when they were compared with the messages.
function sourceMark(memory, node) {
    return hashString([auditThingText(node), ...(memory.events || []).filter(e => e.episodeId === node.id).map(e => e.text)].join('|'));
}

// Sentences checked against the messages were added: what was checked before stays checked.
function holdAuditMarks(memory, nodes) {
    const book = auditBook(memory);
    const ok = nodes.filter(n => book.ok[auditThingId(n)]?.[0] === hashString(auditThingText(n)));
    const src = nodes.filter(n => book.src[auditThingId(n)] === sourceMark(memory, n));
    return () => {
        for (const n of ok) book.ok[auditThingId(n)][0] = hashString(auditThingText(n));
        for (const n of src) book.src[auditThingId(n)] = sourceMark(memory, n);
    };
}

// After a deletion the numbers move with the messages and never point past the end.
function moveAuditMarks(memory, map = null) {
    const last = ctx().chat.length - 1;
    for (const rec of Object.values(auditBook(memory).ok)) {
        if (!Array.isArray(rec)) continue;
        const at = Math.min(map ? map.point(rec[1]) : rec[1], last);
        if (at !== rec[1]) { rec[1] = at; rec[2] = messageMark(at); }
    }
    for (const n of memory.audit.no) if (Number.isInteger(n?.at)) n.at = Math.min(map ? map.point(n.at) : n.at, last);
}

function fixThing(memory, fix) {
    if (fix.kind === 'scene') return auditExtras(memory).scene;
    if (fix.kind === 'saga') return auditExtras(memory).saga;
    return fix.owner || fix.target || null;
}

// The user saw this very place and left it as it is. newest: the newest message the find rests on;
// something that happened after that answer may be asked about.
function wasDeclined(memory, fix, newest = -1) {
    const thing = fixThing(memory, fix);
    if (!thing) return false;
    const id = auditThingId(thing);
    const hash = hashString(auditThingText(thing));
    return auditBook(memory).no.some(n => {
        if (n.t !== id || newest > (n.at ?? Infinity)) return false;
        if (!n.s || !fix.find) return n.h === hash;
        // In a long text only the same words count, also after another part of it was fixed.
        return String(fix.before || '').includes(n.s) && (n.s.includes(fix.find) || fix.find.includes(n.s));
    });
}

function rememberDeclined(memory, items) {
    const at = Math.max(ctx().chat.length - 1, 0);
    for (const { fix } of items) {
        const thing = fixThing(memory, fix);
        if (thing) auditBook(memory).no.push({ at, t: auditThingId(thing), h: hashString(auditThingText(thing)), s: fix.find || '' });
    }
}

// Splits a list so no piece is long; a middle part of a long list is what a model overlooks.
function splitByChars(list, textOf, limit) {
    const out = [];
    let size = 0;
    for (const x of list) {
        const n = textOf(x).length;
        if (!out.length || (size && size + n > limit)) { out.push([]); size = 0; }
        out[out.length - 1].push(x);
        size += n;
    }
    return out;
}

// The pieces to check, each with only its own topic and the evidence for it.
// ids: what the model must give a verdict on. text(turned): the second look lists them backwards.
// v2.8.24: only what is new, changed, or older than the newest messages. all: everything.
function auditParts(memory, { withTimeline = false, deep = true, all = false } = {}) {
    const last = ctx().chat.length - 1;
    const extras = auditExtras(memory);
    const upTo = (x) => (all ? -1 : checkedUpTo(memory, x, deep));
    const due = (x) => upTo(x) < last;
    const seen = (x) => (upTo(x) >= 0 ? ` (checked: right up to #${upTo(x)})` : '');
    const ids = fixRefs(memory);
    const names = refIds(ids);
    const recent = `<latest_messages>\n${auditRecentText() || '(none)'}\n</latest_messages>`;
    const parts = [];
    const add = (kind, label, list, lineOf, before, after = '', things = list) => {
        const text = (turned) => {
            const lines = list.map(lineOf);
            if (turned) lines.reverse();
            return [before, `<to_check>\n${lines.join(kind === 'timeline' ? '\n\n' : '\n') || '(empty)'}\n</to_check>`, after].filter(Boolean).join('\n\n');
        };
        parts.push({ kind, label, things, ids: list.map(x => names.get(x)).filter(Boolean), text: text(false), turned: () => text(true) });
    };

    const entries = memory.ledger.entries.filter(e => e.status !== 'closed' && !(e.cat === 'item' && e.gone));
    const open = [...entries, ...openHooks(memory)].filter(due);
    const withScene = due(extras.scene);
    const lineOf = (x) => (x.cat ? fixEntryLine(x, names.get(x)) : `[${names.get(x)}] foreshadowing: ${x.text}${x.from >= 0 ? ` (set up at #${x.from})` : ''}`) + seen(x);
    const chunks = splitByChars(open, lineOf, AUDIT_ENTRIES_CHARS);
    (chunks.length ? chunks : withScene ? [[]] : []).forEach((list, i) => {
        const inPart = new Set(list);
        const others = entries.filter(e => !inPart.has(e)).map(e => `[${names.get(e)}] ${e.key}: ${String(e.value).slice(0, 70)}`).join('\n').slice(0, 5000);
        const later = laterNotes(memory, ids, list);
        add('state', chunks.length > 1 ? `기록부·장면 ${i + 1}/${chunks.length}` : '기록부·장면', list, lineOf,
            i === 0 && withScene ? fixSceneText(memory) : '',
            [others && `<other_entries only_to_spot_duplicates="true">\n${others}\n</other_entries>`, later && `<later_summaries>\n${later}\n</later_summaries>`, recent].filter(Boolean).join('\n\n'),
            i === 0 && withScene ? [...list, extras.scene] : list);
    });

    const people = (memory.cast || []).filter(due);
    if (people.length) {
        let cards = [];
        try { cards = cardCharacters(); } catch { cards = []; }
        // The settings of the card, not its greeting. Long cards were cut at 6,000 characters.
        const each = Math.floor(30000 / Math.max(1, cards.length));
        const card = cards.map(c => `<character_card name="${esc(c.name)}">\n${([c.fields?.Description, c.fields?.Personality, c.fields?.Scenario].filter(Boolean).join('\n') || String(c.text || '')).slice(0, each)}\n</character_card>`).join('\n');
        const castLine = (m) => fixCastLine(m) + seen(m);
        const groups = splitByChars(people, castLine, 12000);
        const relations = entries.filter(e => e.cat === 'relation' || e.cat === 'character').map(e => fixEntryLine(e, names.get(e))).join('\n').slice(0, 6000);
        // What the story shows about the changes noted for these people.
        const past = (list) => {
            const found = new Set(list.flatMap(m => habits(m).flatMap(g => findAbout(timelineDocs(memory, ids), `${m.name} ${g.text}`, 3))));
            return clipAtBreak(memory.timeline.filter(n => found.has(n)).map(n => fixEpisodeText(n, names.get(n))).join('\n\n'), 14000);
        };
        groups.forEach((list, i) => add('cast', groups.length > 1 ? `캐릭터 ${i + 1}/${groups.length}` : '캐릭터', list, castLine, card,
            [relations && `<recorded_relations>\n${relations}\n</recorded_relations>`, past(list) && `<past_summaries>\n${past(list)}\n</past_summaries>`, recent].filter(Boolean).join('\n\n')));
    }

    if (memory.saga?.text && due(extras.saga)) {
        parts.push({
            kind: 'saga', label: '지금까지의 이야기', ids: [], things: [extras.saga],
            text: [`<story_so_far${upTo(extras.saga) >= 0 ? ` checked="right up to #${upTo(extras.saga)}"` : ''}>\n${memory.saga.text}\n</story_so_far>`,
                `<ledger>\n${entries.map(e => fixEntryLine(e, names.get(e))).join('\n').slice(0, 10000) || '(empty)'}\n</ledger>`, recent].join('\n\n'),
        });
    }

    // A summary of a past scene does not go out of date: once checked, only a change counts.
    const notes = withTimeline ? memory.timeline.filter(n => upTo(n) < 0) : [];
    if (notes.length) {
        const known = (memory.cast || []).map(m => m.name).join(', ');
        const textOf = (n) => fixEpisodeText(n, names.get(n));
        for (const list of splitByChars(notes, textOf, AUDIT_TIMELINE_CHARS)) {
            add('timeline', `타임라인 ${names.get(list[0])}~${names.get(list[list.length - 1])}`, list, textOf, known && `<names_in_use>${known}</names_in_use>`);
        }
    }
    return parts;
}

// Each summary next to what it was made from: the original messages, or for a chapter the
// episode summaries that were merged into it. Long ones are read in pieces.
function sourceParts(memory, { all = false } = {}) {
    const book = auditBook(memory);
    const names = refIds(fixRefs(memory));
    const parts = [];
    for (const node of memory.timeline) {
        if (!all && book.src[auditThingId(node)] === sourceMark(memory, node)) continue;
        const source = verifySource(memory, node) || nodeBatch(node);
        if (!source?.lines.length) continue;
        const id = names.get(node);
        // Events hold more than the episode summaries do, so they are only held against messages.
        const events = source.kind === 'episodes' ? [] : (memory.events || []).filter(e => e.episodeId === node.id && e.text);
        const pieces = sourcePieces(source.lines);
        pieces.forEach((lines, i) => {
            const part = pieces.length > 1 ? ` part="${i + 1} of ${pieces.length}"` : '';
            const hidden = lines.some(l => l.includes(THOUGHT_MARK)) ? `Text in "${THOUGHT_MARK} ...)" is the writer's planning. It counts as proof for feelings, date, time, place and clothing only.` : '';
            parts.push({
                kind: 'source', label: `원래 대화와 맞추기 ${id}${pieces.length > 1 ? ` (${i + 1}/${pieces.length})` : ''}`, things: [node], ids: [id],
                text: [`<source${source.kind === 'episodes' ? ' kind="the episode summaries this chapter was merged from"' : ''}${part}>\n${lines.join('\n\n')}\n</source>`, hidden,
                    `<to_check>\n${[fixEpisodeText(node, id), ...events.map(e => `[${names.get(e)}] event: ${e.when ? `(${e.when}) ` : ''}${e.text}`)].join('\n\n')}\n</to_check>`].filter(Boolean).join('\n\n'),
            });
        });
    }
    return parts;
}

const AUDIT_LOOK = {
    source: `<to_check> holds the summary of one scene and the events taken from it. <source> is what they were made from. Take the notes apart into single statements (who, did or said what, to whom, where, when, how many, why, how it ended) and hold each one against <source>. Look for:
- a statement <source> shows differently: the wrong person acting or speaking, a wrong name, number, time or place, cause and effect turned round;
- something the notes tell that did not happen, or a plan, lie, joke or guess written down as a fact;
- a feeling, promise or agreement that goes further than what was said;
- a story-defining moment that is left out: a confession, vow, betrayal, death, injury, big decision or secret coming out. Small things may be left out. Add it as "missing": "find" is the sentence it comes after, "replace" is that sentence followed by one new sentence.
When <source> is one part of several, say nothing about statements this part does not touch, and report as missing only what belongs to this part and is nowhere in the notes.`,
    state: `The entries in <to_check> are the story's fact sheet. Compare each one with <later_summaries> and <latest_messages>, which are newer. "as of #N" says when it was written. Look for:
- a thread, promise, plan or foreshadowing that has since been kept, answered, dropped or made impossible, even when no one says so outright (a promised meeting that took place, a wound that has healed, a deadline that has passed): close it;
- an entry a later event silently made untrue: the owner or place of a thing, someone's job, home, health, feelings, nickname or relation, who knows a secret. Ask of every entry: given what happened later, is this still so?
- entries that depend on a fact that changed and were left behind;
- <current_scene>: time, place, who is present, mood, against the newest messages;
- two entries that contradict each other, or the same fact under two keys (delete the weaker one);
- "tomorrow", "in three days" with nothing saying from when;
- a sentence cut off in the middle, or status-bar text.`,
    cast: `The lines in <to_check> are notes on the characters. Compare every single statement in them with <character_card>, <recorded_relations> and <latest_messages>. Look for:
- a hard fact that contradicts the card (family, age, job, body, past, abilities, likes and dislikes): the card wins, unless the story itself clearly changed it later;
- something said once as a joke, lie or act that is written down as a trait;
- a trait or way of speaking that belongs to another character;
- the same person listed twice under two names;
- a relation or title that is no longer so;
- under "changes noted in the story": something the character did at one or two special moments, written down as how they always are now ("now always", "no longer", "every time"). Hold each of these against <past_summaries> and the card. Many messages of one scene, or of the newest scene only, are one moment. Rewrite it so that it says when and toward whom it happened, or, when the summaries already tell that scene, replace the whole text with "";
- a sentence cut off in the middle, or status-bar text.`,
    saga: `<story_so_far> is the summary of the whole story. Read it sentence by sentence. Look for:
- a sentence that contradicts another sentence in it, or the newer <ledger>;
- something told as still going on or still planned that is finished by now;
- a wrong name, or who did what to whom mixed up, where the ledger shows which is right;
- the same event told twice;
- "now", "tomorrow", "recently" with nothing saying when;
- a sentence cut off in the middle, or status-bar text.`,
    timeline: `The notes in <to_check> are summaries of past scenes. A note may well describe something that changed later: that is not a mistake. Look for:
- a sentence cut off in the middle, or a note that ends mid-word;
- raw status-bar or interface text copied into a note (field labels, ◆ separators, numbers of a game panel);
- a person written with a different name from <names_in_use> (another script or spelling of the same person);
- text in a different language from the rest of the notes;
- two notes that contradict each other on something that cannot have changed (who did it, where it happened, how people are related), where the notes themselves show which one is wrong.`,
};

const FIX_OPS = {
    scene: '{"op":"scene","time":"...","place":"...","present":"...","mood":"..."} (only the fields that change)',
    set: '{"op":"set","id":"L3","value":"<complete corrected fact>"}',
    close: '{"op":"close","id":"L3"} (a thread that is finished)',
    delete: '{"op":"delete","id":"L3"}',
    hook: '{"op":"hook","id":"H2","how":"<how it was answered>"} (foreshadowing that has been paid off)',
    cast: '{"op":"cast","name":"...","find":"<exact words from the description>","replace":"<corrected words>"} (for the way of speaking add "field":"speech", for one of the changes noted in the story "field":"growth"; there an empty "replace" for the whole text removes it)',
    saga: '{"op":"saga","find":"<exact words from story_so_far>","replace":"<corrected words>"}',
    episode: '{"op":"episode","id":"E3","find":"<exact words from the note>","replace":"<corrected words>"}',
    event: '{"op":"event","id":"V7","find":"<exact words>","replace":"<corrected words>"}',
};
const AUDIT_OPS = { source: ['episode', 'event'], state: ['scene', 'set', 'close', 'delete', 'hook'], cast: ['cast', 'set', 'delete'], saga: ['saga'], timeline: ['episode'] };
const FIND_RULES = `- "find" is copied letter for letter from the memory and long enough to occur only once. Change as few words as possible; "replace" may be empty to remove the words. For a cut-off sentence, end it with what is there; do not invent the rest.`;

function auditSystemPrompt(kind) {
    const numbered = kind === 'state' || kind === 'timeline' || kind === 'source';
    const ofSource = kind === 'source' ? `- "source": the messages in <source> show it differently, or do not show it at all. You can point at the message.\n- "missing": a story-defining moment in <source> that the notes leave out.\n` : '';
    return `You check one part of a story's memory notes for mistakes and suggest small fixes. Go through ${kind === 'saga' ? 'every sentence' : 'every entry'} from first to last, not only the ones that stand out; most checks like this miss problems in the middle of the list.
${AUDIT_LOOK[kind]}

A mistake is one of these and nothing else. Give its name as "type":
${ofSource}- "done": a promise, plan, thread or foreshadowing that the story has finished, answered or made impossible. You can point at where.
- "changed": it was true once, and something later made it untrue. You can point at the later place.
- "card": it says the opposite of the character card, and the story never changed that.
- "clash": two places in the memory cannot both be true, and you can point at what shows which one is wrong.
- "dup": the same fact is written twice.
- "who": it is told about the wrong person.
- "name": the same person or place under another name or script.
- "when": "tomorrow", "in three days" and the like with nothing saying from when.
- "broken": a sentence cut off in the middle, or status-bar text.${kind === 'cast' ? '\n- "habit": something done at one or two special moments is noted as how the character always is now.' : ''}
Not a mistake: something that could be more detailed or better worded; something the new messages simply do not mention; a feeling or plan that still can be so; a small difference where both can be true; an old event that is told as an old event. Leave those alone. When you would have to guess, it is not a mistake. Finding nothing is a normal result.
An item marked "checked: right up to #N" was compared with everything up to message N. Report it only when a message or summary after #N changed it.
Entries "kept by the user" were written by hand: report them only when they are plainly out of date.
Reply with:
${numbered ? `<checked>
one short line per id in <to_check>, in order, none left out: "L1 ok" or "L2 fix"
</checked>
` : ''}<changes>
[JSON array, at most ${AUDIT_MAX_OPS} items]
</changes>
<note>one short sentence to the user, in Korean: what you found, or that nothing needs fixing</note>

Every item also has:
"type": one of the names above;
"src": where the proof is: a message "#812", a summary "E12", an entry "L4", or "card" (leave out for "broken" and "when");
"quote": the words there that prove it, copied exactly, one sentence at most;
"why": one short Korean sentence saying what was wrong (for example "#812에서 약속을 지켰음").
Operations:
${AUDIT_OPS[kind].map(k => FIX_OPS[k]).join('\n')}

Rules:
- Use ids and names exactly as they appear.
${FIND_RULES}
- A replacement keeps the language and style of the existing notes and every detail that was right.
- If nothing needs fixing, return [].`;
}

function fixSystemPrompt() {
    return `You correct a story's memory notes on the user's request. The user knows the story: what they say is true. Change what the request makes wrong, everywhere it appears, and nothing else.
Work in this order:
1. Say to yourself what is true according to the request, and what it replaces.
2. Go through the scene, the fact sheet, the characters, story so far, the summaries and the events one by one, and find every place that says the old thing or follows from it. The same fact is often written in several places and in other words.
3. Write one edit per place.
Decide which kind of request it is: a correction ("it was never so") also changes records of the past. A change ("from now on", "by now") changes only what describes the present; summaries and events of the time before stay as they were.
Reply with:
<changes>
[JSON array]
</changes>
<note>one short sentence to the user, in Korean: what you changed, or why nothing was changed</note>
<ask>only when the request can mean two different things and the answer changes the edits: one short question to the user, in Korean. Then return [] in changes. Otherwise leave this tag out.</ask>
<look>only when something you need is not shown: ids of notes marked "(shortened)" that may say the old thing, and two to five words to search the story for, in the language of the notes and of the messages, separated by commas. You get them and are asked again. Otherwise leave this tag out.</look>

Every item has "why": a few Korean words on why this place changes.
Operations:
${Object.values(FIX_OPS).join('\n')}
{"op":"set","cat":"character|relation|thread|item|fact|note","key":"<new key>","value":"...","knownBy":["names, for secrets"]} (a new entry, when the request adds something no entry covers; relation keys are "A -> B")
{"op":"set","id":"L3","knownBy":["..."]} (who knows it; [] means everyone)
Setting an entry marked "resolved" opens it again.

Rules:
- Use ids and names exactly as they appear in the memory.
${FIND_RULES}
- When text is replaced, keep the language and style of the existing notes and every detail the request does not mention.
- <found_in_story> holds original messages found by a search. Use them for what really happened when the request points at a scene ("as it was in the story"). Where they differ from the request, the request wins.
- Never guess. If the memory does not hold what the request is about and it adds nothing new, return [] and say so in <note>.`;
}

// Everything the request could touch. A long timeline goes in as the notes about the request in
// full and the rest as one line each.
function fixMemoryContext(memory, focus = '', wanted = [], near = []) {
    const ids = fixRefs(memory);
    const names = refIds(ids);
    const total = memory.timeline.reduce((n, x) => n + x.text.length, 0);
    let full = null;
    if (total > FIX_TIMELINE_CHARS) {
        full = new Set();
        let used = 0;
        const first = [...[...wanted.map(id => ids.get(id)), ...near].filter(x => memory.timeline.includes(x)), ...findAbout(timelineDocs(memory, ids), focus, 40), ...memory.timeline.slice(-3)];
        for (const n of first) {
            if (full.has(n) || used + n.text.length > FIX_TIMELINE_CHARS) continue;
            full.add(n);
            used += n.text.length;
        }
    }
    const tl = memory.timeline.map(n => (!full || full.has(n) ? fixEpisodeText(n, names.get(n)) : `[${names.get(n)}] ${n.title} (shortened) ${n.text.replace(/\s+/g, ' ').slice(0, 90)}…`));
    const docs = (memory.events || []).filter(e => e?.text).map(e => ({ hash: hashString(`fixev|${e.text}`), text: `${e.text} ${asList(e.keywords).join(' ')} ${asList(e.characters).join(' ')}`, ref: e }));
    const about = [...wanted.map(id => ids.get(id)), ...near].filter(x => (memory.events || []).includes(x));
    const events = [...new Set([...about, ...findAbout(docs, focus, 30)])].slice(0, 40).map(e => `[${names.get(e)}] ${e.when ? `(${e.when}) ` : ''}${e.text}`);
    const text = [
        memory.saga?.text && `<story_so_far>\n${memory.saga.text}\n</story_so_far>`,
        tl.length && `<timeline>\n${tl.join('\n\n')}\n</timeline>`,
        events.length && `<events>\n${events.join('\n')}\n</events>`,
        (memory.cast || []).length && `<cast>\n${memory.cast.map(fixCastLine).join('\n')}\n</cast>`,
        fixSceneText(memory),
        `<ledger>\n${memory.ledger.entries.map(e => fixEntryLine(e, names.get(e))).join('\n') || '(empty)'}\n</ledger>`,
        openHooks(memory).length && `<foreshadowing>\n${openHooks(memory).map(x => `[${names.get(x)}] ${x.text}`).join('\n')}\n</foreshadowing>`,
        `<latest_messages>\n${auditRecentText(7000) || '(none)'}\n</latest_messages>`,
    ].filter(Boolean).join('\n\n');
    return { text, ids };
}

// ---- from the model's answer to an edit of a real place

// null: the answer holds no readable list at all, which is not the same as "nothing to fix".
function parseFixOps(out, allowed = FIX_KINDS) {
    const body = extractTag(String(out || ''), 'changes');
    const list = body === null ? null : parseJsonLenient(body);
    if (!list) return body !== null && !body.trim() ? [] : null;
    return list
        .filter(o => o && typeof o === 'object' && !Array.isArray(o))
        .map(o => {
            const raw = String(o.op || '').toLowerCase().trim();
            return { ...o, op: FIX_KINDS.includes(raw) ? raw : ledgerOpKind(o) };
        })
        .filter(o => allowed.includes(o.op));
}

// Where the words are in the text: exactly, or apart from spacing and the kind of quotes.
function locateWords(text, find) {
    text = String(text || '');
    find = String(find || '').trim();
    if (!find) return { error: '바꿀 문장이 비어 있어요' };
    let at = text.indexOf(find);
    let len = find.length;
    let many = at >= 0 && text.indexOf(find, at + 1) >= 0;
    if (at < 0) {
        const loose = find.split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/["“”]/g, '["“”]').replace(/['‘’]/g, '[\'‘’]')).join('\\s+');
        const hits = [...text.matchAll(new RegExp(loose, 'g'))];
        if (!hits.length) return { error: 'the words in "find" are not in the text; copy them exactly' };
        at = hits[0].index;
        len = hits[0][0].length;
        many = hits.length > 1;
    }
    if (many) return { error: 'the words in "find" occur more than once; use a longer piece' };
    return { at, len };
}

function fixEntry(memory, op, ids) {
    const byId = /^L\d+$/i.test(String(op.id || '').trim()) ? ids.get(String(op.id).trim().toUpperCase()) : null;
    if (byId) return byId;
    const key = String(op.key || '').trim();
    if (!key) return null;
    const entries = memory.ledger.entries;
    const wanted = ledgerKey(op.cat ?? op.category, key);
    const exact = entries.find(e => ledgerKey(e.cat, e.key) === wanted);
    if (exact) return exact;
    const plain = (t) => String(t || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const near = entries.filter(e => plain(e.key) && plain(e.key) === plain(key));
    return near.length === 1 ? near[0] : null;
}

// Turns one answer item into { op, target, field, … } on a real object, or { error }.
function resolveFix(memory, op, ids, { allowNew = true } = {}) {
    const str = (v) => (Array.isArray(v) ? v.map(String).join(', ') : typeof v === 'string' ? v : '').trim();
    const words = (target, field, text, whole) => {
        if (op.find != null && String(op.find).trim()) {
            const hit = locateWords(text, op.find);
            if (hit.error) return hit;
            const find = String(text).slice(hit.at, hit.at + hit.len);
            const replace = String(op.replace ?? '');
            return find === replace ? { same: true } : { target, field, find, replace, before: text, after: text.slice(0, hit.at) + replace + text.slice(hit.at + hit.len) };
        }
        const next = str(whole);
        if (!next) return { error: 'nothing to write' };
        return next === text ? { same: true } : { target, field, value: next, before: text, after: next };
    };
    const kind = op.op;
    if (kind === 'scene') {
        const sc = memory.ledger.scene || {};
        const set = {};
        for (const k of Object.keys(SCENE_NAMES)) if (str(op[k]) && str(op[k]) !== sc[k]) set[k] = str(op[k]);
        return Object.keys(set).length ? { kind, target: memory.ledger, field: 'scene', set } : { same: true };
    }
    if (kind === 'set') {
        const e = fixEntry(memory, op, ids);
        const knownBy = Array.isArray(op.knownBy) ? toList(op.knownBy) : null;
        const value = str(op.value);
        if (!e) {
            const cat = ledgerCat(op.cat ?? op.category);
            const key = cat === 'relation' ? relationKey(op.key) : str(op.key);
            if (!allowNew || op.id) return { error: 'no such entry' };
            return CATEGORIES[cat] && key && value ? { kind, target: null, isNew: true, cat, key, value, knownBy, op } : { error: 'a new entry needs cat, key and value' };
        }
        const known = knownBy && knownBy.join() !== (e.knownBy || []).join() ? knownBy : null;
        const reopen = e.status === 'closed';
        if ((!value || value === e.value) && !known && !reopen) return { same: true };
        return { kind, target: e, field: 'value', value: value || e.value, knownBy: known, reopen, before: e.value, after: value || e.value, op };
    }
    if (kind === 'close' || kind === 'delete') {
        const e = fixEntry(memory, op, ids);
        if (!e) return { error: 'no such entry' };
        return kind === 'close' && e.status === 'closed' ? { same: true } : { kind, target: e, field: 'value', before: e.value };
    }
    if (kind === 'hook') {
        const x = ids.get(str(op.id).toUpperCase());
        return x && /^H/i.test(str(op.id)) ? { kind, target: x, field: 'text', before: x.text, how: str(op.how).slice(0, 300) } : { error: 'no such id' };
    }
    if (kind === 'episode' || kind === 'event') {
        const id = str(op.id).toUpperCase();
        const x = ids.get(id);
        if (!x || id[0] !== (kind === 'episode' ? 'E' : 'V')) return { error: 'no such id' };
        const meta = {};
        if (kind === 'episode') for (const [k, max] of [['title', 200], ['when', 120]]) if (str(op[k]) && str(op[k]) !== x[k]) meta[k] = str(op[k]).slice(0, max);
        const hasText = str(op.find) || str(op.text).length > 10;
        const text = hasText ? words(x, 'text', x.text, op.text) : { same: true };
        if (text.error || (text.same && !Object.keys(meta).length)) return text;
        return { kind, id, meta, ...(text.same ? { target: x, field: 'text' } : text) };
    }
    if (kind === 'saga') {
        if (!str(op.find)) return { error: 'saga needs "find"' };
        const parts = memory.saga?.parts || [];
        if (!parts.length) return { kind, ...words(memory.saga || {}, 'text', memory.saga?.text || '') };
        const hits = parts.map(p => ({ p, r: words(p, 'text', String(p.text || '')) }));
        const good = hits.filter(x => !x.r.error);
        if (good.length > 1) return { error: 'the words in "find" occur more than once; use a longer piece' };
        return { kind, ...(good[0] || hits.find(x => /more than once/.test(x.r.error)) || hits[0]).r };
    }
    if (kind === 'cast') {
        const n = normName(op.name);
        const m = (memory.cast || []).find(c => memberNames(c).some(x => normName(x) === n)) || castFindByWord(memory.cast, op.name);
        if (!m) return { error: 'no such character' };
        if (op.field === 'growth') {
            if (!str(op.find)) return { error: 'a change noted in the story needs "find"' };
            const hits = habits(m).map(g => ({ g, r: words(g, 'text', g.text) }));
            const good = hits.filter(x => !x.r.error);
            if (good.length > 1) return { error: 'the words in "find" occur more than once; use a longer piece' };
            return good.length ? { kind, owner: m, ...good[0].r } : { error: 'the words in "find" are not in the text; copy them exactly' };
        }
        const field = op.field === 'speech' || (!op.find && !op.core && op.speech) ? 'speech' : 'core';
        return { kind, ...words(m, field, m[field] || '', field === 'speech' ? op.speech : op.core) };
    }
    return { error: 'unknown operation' };
}

// Two answers about the same place are one fix.
function fixSignature(fix) {
    if (fix.isNew) return `new|${ledgerKey(fix.cat, fix.key)}`;
    if (!fix.target.fixId) Object.defineProperty(fix.target, 'fixId', { value: newId(), enumerable: false, configurable: true });
    // A second answer may add the place to a scene whose time was already found.
    return `${fix.target.fixId}|${fix.field}|${fix.set ? Object.keys(fix.set).join() : fix.find ?? ''}`;
}

// Old and new side by side, with only the words around the change.
function fixDiffHtml(before, after, room = 46) {
    before = String(before ?? '');
    after = String(after ?? '');
    let a = 0;
    while (a < before.length && a < after.length && before[a] === after[a]) a++;
    let z = 0;
    while (z < before.length - a && z < after.length - a && before[before.length - 1 - z] === after[after.length - 1 - z]) z++;
    // Whole words around the change, so nothing looks cut off in the middle of one.
    let from = Math.max(0, a - room);
    if (from) from = Math.min(a, (before.slice(from, a).search(/\s/) + 1 || 0) + from);
    let to = Math.min(before.length, before.length - z + room);
    if (to < before.length) to = Math.max(before.length - z, before.lastIndexOf(' ', to));
    const head = before.slice(from, a);
    const tail = before.slice(before.length - z, to);
    const gone = before.slice(a, before.length - z);
    const come = after.slice(a, after.length - z);
    return `${from ? '…' : ''}${esc(head)}${gone ? `<del>${esc(gone)}</del>` : ''}${gone && come ? ' ' : ''}${come ? `<ins>${esc(come)}</ins>` : ''}${esc(tail)}${to < before.length ? '…' : ''}`;
}

function describeFix(fix, memory) {
    const known = (list) => (list.length ? `아는 사람: ${esc(list.join(', '))}` : '모두 아는 일로');
    switch (fix.kind) {
        case 'scene': return Object.entries(fix.set).map(([k, v]) => `<b>장면 · ${SCENE_NAMES[k]}</b> ${fixDiffHtml(memory.ledger.scene?.[k] || '', v)}`).join('<br>');
        case 'set': {
            if (fix.isNew) return `<b>기록부 · ${esc(fix.key)}</b> (새 항목) <ins>${esc(fix.value)}</ins>${fix.knownBy?.length ? ` · ${known(fix.knownBy)}` : ''}`;
            return `<b>기록부 · ${esc(fix.target.key)}</b> ${fix.after !== fix.before ? fixDiffHtml(fix.before, fix.after) : ''}${fix.knownBy ? ` · ${known(fix.knownBy)}` : ''}${fix.reopen ? ' · 다시 진행 중으로' : ''}`;
        }
        case 'close': return `<b>기록부 · ${esc(fix.target.key)}</b> 해결됨으로 표시`;
        case 'delete': return `<b>기록부 · ${esc(fix.target.key)}</b> 지우기 <del>${esc(fix.before)}</del>`;
        case 'hook': return `<b>복선</b> 풀린 것으로 표시: ${esc(fix.before)}`;
        case 'episode': return [
            `<b>타임라인 ${esc(fix.id)} '${esc(fix.target.title || '')}'</b>`,
            fix.meta.title && `제목 → ${esc(fix.meta.title)}`,
            fix.meta.when && `작중 시간 ${esc(fix.target.when || '(없음)')} → ${esc(fix.meta.when)}`,
            fix.after !== undefined && fixDiffHtml(fix.before, fix.after),
        ].filter(Boolean).join(' · ');
        case 'event': return `<b>사건 #${fix.target.from}</b> ${fixDiffHtml(fix.before, fix.after)}`;
        case 'saga': return `<b>지금까지의 이야기</b> ${fixDiffHtml(fix.before, fix.after)}`;
        case 'cast': return `<b>캐릭터 · ${esc((fix.owner || fix.target).name)}${fix.owner ? ' 이야기 속 변화' : fix.field === 'speech' ? ' 말투' : ''}</b> ${fixDiffHtml(fix.before, fix.after)}`;
        default: return '';
    }
}

// What a fix does, in words for the model.
function fixAsText(fix) {
    const one = (t) => String(t ?? '').replace(/\s+/g, ' ').slice(0, 400);
    if (fix.kind === 'scene') return `current scene: ${Object.entries(fix.set).map(([k, v]) => `${k} = ${v}`).join('; ')}`;
    if (fix.isNew) return `new ${fix.cat} entry "${fix.key}": ${one(fix.value)}`;
    const where = fix.target.cat ? `${fix.target.cat} "${fix.target.key}"` : fix.kind === 'cast' ? (fix.owner ? `character ${fix.owner.name}, change noted in the story` : `character ${fix.target.name}`) : fix.kind === 'saga' ? 'story so far' : fix.kind === 'hook' ? 'foreshadowing' : fix.id;
    if (fix.kind === 'close' || fix.kind === 'hook') return `${where}: mark as finished. It says: ${one(fix.before)}`;
    if (fix.kind === 'delete') return `${where}: delete. It says: ${one(fix.before)}`;
    if (fix.find) return `${where}: "${one(fix.find)}" -> "${one(fix.replace)}"`;
    const bits = [...Object.entries(fix.meta || {}).map(([k, v]) => `${k} = ${v}`), fix.after !== undefined && fix.after !== fix.before && `"${one(fix.before)}" -> "${one(fix.after)}"`, fix.knownBy && `known by ${fix.knownBy.join(', ') || 'everyone'}`, fix.reopen && 'open again'];
    return `${where}: ${bits.filter(Boolean).join('; ')}`;
}

// Collects fixes from several answers: drops doubles, notes what could not be placed.
function collectFixes(memory, ops, ids, items, { allowNew = true } = {}) {
    const seen = new Map(items.map(x => [fixSignature(x.fix), x]));
    const failed = [];
    let added = 0;
    for (const op of ops) {
        const fix = resolveFix(memory, op, ids, { allowNew });
        if (fix.same) continue;
        if (fix.error) { failed.push(`${JSON.stringify(op).slice(0, 300)}: ${fix.error}`); continue; }
        const sig = fixSignature(fix);
        if (seen.has(sig)) continue;
        const item = { fix, op, line: describeFix(fix, memory), why: clipAtBreak(op.why, 500), type: AUDIT_TYPES[op.type] ? op.type : '', src: String(op.src || '').trim().slice(0, 40), quote: String(op.quote || '').trim().slice(0, 400), on: true, warn: '' };
        // Handwritten notes and a text that would lose most of itself need the user's own yes.
        if (!allowNew && fix.target && (fix.target.pinned || fix.target.manual || fix.target.cat === 'note' || (fix.kind === 'cast' && fix.field === 'core' && fix.target.lockCore))) Object.assign(item, { on: false, warn: '직접 적거나 고정한 내용이에요. 고칠지 직접 골라 주세요.' });
        else if (fix.value && fix.before?.length > 200 && fix.after.length < fix.before.length * 0.6) Object.assign(item, { on: false, warn: '내용이 많이 줄어요. 확인하고 골라 주세요.' });
        seen.set(sig, item);
        items.push(item);
        added++;
    }
    return { added, failed };
}

// Changes the memory. Returns how many were made; a place that changed since it was read is left.
function applyFixes(memory, fixes) {
    const at = Math.max(memory.cursor, ctx().chat.length - 1, 0);
    // v2.8.21: a fix describes the story as it is now, so it is stamped with the newest message.
    let n = 0;
    const whole = fixes.filter(f => !f.find);
    for (const f of [...whole, ...fixes.filter(x => x.find)]) {
        const t = f.target;
        if (f.kind === 'scene') {
            const before = ledgerSnapshot(memory, []);
            const done = applyLedgerOps(memory, [{ op: 'scene', ...f.set }], at) || 0;
            if (done) recordSceneFix(memory, at, before);
            n += done;
        } else if (f.isNew) {
            if (f.cat === 'note') memory.ledger.entries.push({ id: newId(), cat: 'note', key: f.key.slice(0, 80), value: f.value, importance: 5, pinned: true, status: 'open', updatedAt: at, knownBy: f.knownBy || [], due: '' });
            else applyLedgerOps(memory, [{ ...f.op, op: 'set', cat: f.cat, key: f.key, value: f.value }], at);
            n++;
        } else if (f.kind === 'set' || f.kind === 'close' || f.kind === 'delete') {
            const entries = memory.ledger.entries;
            if (!entries.includes(t) || t.value !== f.before) continue;
            // Written straight to the entry: the summary's own path leaves pinned ones and notes
            // alone, and the user has just said yes to this change.
            if (f.kind === 'delete') {
                archiveNode(memory, { id: t.id, title: `${CATEGORY_EN[t.cat] || t.cat}: ${t.key}`, text: t.value, keywords: [t.key], importance: t.importance, from: t.updatedAt, to: t.updatedAt }, 'ledger');
                entries.splice(entries.indexOf(t), 1);
            } else if (f.kind === 'close') {
                t.status = 'closed';
            } else {
                t.value = cleanLedgerValue(t.cat, t.key, f.value);
                t.status = 'open';
                if (f.knownBy) t.knownBy = f.knownBy;
                const rel = relationTag(t.cat, f.op);
                if (rel.label) t.label = rel.label;
                if (rel.tone) t.tone = rel.tone;
                if (typeof f.op.due === 'string') t.due = f.op.due.trim().slice(0, 80);
                if (t.cat === 'item') applyItemFields(t, f.op, at);
            }
            t.updatedAt = at;
            n++;
        } else if (f.kind === 'hook') {
            if (t.status === 'resolved') continue;
            Object.assign(t, { status: 'resolved', how: f.how, resolvedAt: at });
            n++;
        } else {
            let done = false;
            if (f.find) {
                const hit = locateWords(t[f.field], f.find);
                if (!hit.error) {
                    t[f.field] = t[f.field].slice(0, hit.at) + f.replace + t[f.field].slice(hit.at + hit.len);
                    done = true;
                }
            } else if (f.value !== undefined && String(t[f.field] || '') === f.before) {
                t[f.field] = f.value;
                done = true;
            }
            for (const [k, v] of Object.entries(f.meta || {})) { t[k] = v; done = true; }
            if (!done) continue;
            if (f.kind === 'cast' && f.field === 'core') t.lockCore = true;
            if (f.owner && !t.text.trim()) f.owner.growth = f.owner.growth.filter(g => g !== t);
            if (f.kind === 'saga' && t !== memory.saga) {
                t.edited = true;
                setSagaParts(memory, memory.saga.parts);
            }
            n++;
        }
    }
    return n;
}

// Shows the fixes with a box each and returns the ones left ticked, or null.
async function pickFixes(items, notes, title) {
    const picked = new Set(items.filter(x => x.on));
    const onChange = (event) => {
        const box = event.target?.closest?.('[data-audit-i]');
        if (!box) return;
        const item = items[Number(box.dataset.auditI)];
        if (box.checked) picked.add(item); else picked.delete(item);
    };
    document.addEventListener('change', onChange, true);
    try {
        const row = (x) => `<label class="lm-audit-row"><input type="checkbox" data-audit-i="${items.indexOf(x)}"${x.on ? ' checked' : ''}><span>${x.type ? `<em class="lm-fix-type">${AUDIT_TYPES[x.type]}</em> ` : ''}${x.line}${x.why ? `<small class="lm-hint">${esc(x.why)}</small>` : ''}${x.proof ? `<small class="lm-fix-proof">${esc(x.proof.where)} “${esc(x.proof.text)}”</small>` : ''}${x.warn ? `<small class="lm-fix-warn">${esc(x.warn)}</small>` : ''}</span></label>`;
        const list = (rows) => `<div class="lm-fix-list lm-audit-list">${rows.map(row).join('')}</div>`;
        const held = items.filter(x => x.held);
        const sure = items.filter(x => x.on);
        const own = items.filter(x => !x.on && !x.held);
        const body = `<div class="lm-fix-box">${notes.length ? `<p>${notes.map(esc).join('<br>')}</p>` : ''}${sure.length ? list(sure) : ''}${own.length ? `<p class="lm-fix-sub"><b>직접 골라 주세요 ${own.length}개</b></p>${list(own)}` : ''}${held.length ? `<details class="lm-fix-more"><summary>근거를 못 찾아서 그대로 둔 것 ${held.length}개</summary><p class="lm-hint">원래 대화를 두 번 찾아봐도 틀렸다는 근거가 없었어요. 안 봐도 괜찮아요.</p>${list(held)}</details>` : ''}<p class="lm-hint">체크한 것만 고쳐요. 고친 뒤에도 되돌리기로 돌아갈 수 있어요.</p></div>`;
        const ok = await lmConfirm(title, body, { okButton: '체크한 것 고치기', cancelButton: '그만두기', wide: true });
        return ok ? items.filter(x => picked.has(x)) : null;
    } finally {
        document.removeEventListener('change', onChange, true);
    }
}

// v2.8.35: closing the list threw away what the model calls had found. The list is kept until the
// page is reloaded, and offered again before anything new is asked. Text that changed meanwhile
// is left alone when saving, as always.
const keptFinds = new Map();

async function pickOrKeep(kind, memory, items, notes, title, finish) {
    keptFinds.delete(kind);
    const chosen = await pickFixes(items, notes, title);
    if (!chosen) keptFinds.set(kind, { memory, items, notes, title, finish });
    return finish(chosen, items);
}

// undefined: nothing is waiting, or the user wants a new search.
async function reopenFinds(kind, memory) {
    const kept = keptFinds.get(kind);
    if (!kept) return undefined;
    keptFinds.delete(kind);
    if (kept.memory !== memory) return undefined;
    const here = new Set([...memory.timeline, ...memory.events, ...memory.ledger.entries, ...(memory.cast || []), ...(memory.hooks || [])]);
    const items = kept.items.filter(x => (!x.fix.target || here.has(x.fix.owner || x.fix.target)) && (!x.node || here.has(x.node)));
    if (!items.some(x => !x.held)) return undefined;
    const again = await lmConfirm('지난번에 찾은 것이 남아 있어요', `<p>아직 고르지 않은 곳이 <b>${items.filter(x => !x.held).length}개</b> 있어요. 다시 여는 데는 토큰이 들지 않아요.</p>`, { okButton: '다시 열기', cancelButton: '새로 찾기' });
    return again ? pickOrKeep(kind, memory, items, kept.notes, kept.title, kept.finish) : undefined;
}

// Runs model work with the busy flag, the stop button and the progress line.
async function runFixJob(title, work) {
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    try {
        return await work();
    } catch (err) {
        if (String(err?.message) === 'aborted' || abortController?.signal.aborted) toastr.info('중지했어요. 기억은 바뀌지 않았어요.');
        else reportError(`${title} 실패`, err);
        return null;
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
    }
}

// Saves the ticked fixes as one undo step.
async function saveFixes(memory, chosen, label, before = null, after = null) {
    if (getMemory(false) !== memory) { toastr.warning('그 사이 채팅이 바뀌어서 고치지 않았어요.'); return 0; }
    if (busy) { toastr.warning('다른 작업이 시작돼서 고치지 않았어요. 끝난 뒤에 다시 해 주세요.'); return 0; }
    pushHistory(memory, label);
    before?.();
    const n = applyFixes(memory, chosen.map(x => x.fix));
    after?.();
    if (!n && !before) {
        // Nothing could be changed, so there is nothing to undo either.
        if (getSettings().maxUndo > 0) memory.history.pop();
        await persistChat();
        toastr.info('그 사이 내용이 바뀌어서 고칠 곳이 남아 있지 않았어요.', label);
        return 0;
    }
    memory.rev = (memory.rev || 0) + 1;
    await persistChat();
    refreshInjection();
    updateStatus();
    syncAfter();
    const left = chosen.length - n;
    toastr.success(`${n}곳을 고쳤어요.${left > 0 ? ` ${left}곳은 그 사이 내용이 바뀌었거나 겹쳐서 건너뛰었어요.` : ''}`, label);
    return n;
}

function fixTarget() {
    if (!hasChat()) { toastr.info('채팅을 먼저 열어 주세요.'); return null; }
    const memory = getMemory(false);
    if (!memory || (memory.cursor < 0 && !memory.ledger.entries.length)) { toastr.info('아직 고칠 기억이 없어요. 먼저 압축해 주세요.'); return null; }
    if (busy) { toastr.info('다른 작업이 끝난 뒤에 다시 해 주세요.'); return null; }
    return memory;
}

// ---------------------------------------------------------------- 말로 기억 고치기

async function askFixRequest(question = '', before = '', draft = '') {
    const body = question
        ? `<p>${esc(question)}</p><p class="lm-hint">처음 적은 말: ${esc(before)}</p>`
        : '<p>무엇을 어떻게 고칠지 말로 적어 주세요. 여러 개를 한 번에 적어도 돼요.</p><p class="lm-hint">예: 지금은 11월이 아니라 3월이야 · 린은 아직 깡을 믿지 않아 · 반지는 처음부터 미루가 갖고 있었어</p>';
    return String(await lmInput('말로 기억 고치기', body, draft, { rows: draft ? 5 : 3 }) || '').trim();
}

// One request: find the places, then look once more for the ones that were missed.
async function findWordFixes(memory, request) {
    const items = [];
    let note = '';
    let focus = request;
    let failed = [];
    let wanted = [];
    let words = [];
    // A third look only when the model says that something it needs was not shown.
    for (let look = 0; look < 3; look++) {
        setProgress(look ? '빠뜨린 곳이 있는지 다시 보는 중…' : '고칠 곳을 찾는 중…');
        const far = indexReady() ? await storySearch(memory, [request, words.join(' '), look ? focus : ''], { topK: 10, budget: 2500 }) : [];
        const { text, ids } = fixMemoryContext(memory, focus, wanted, searchedThings(memory, far));
        const story = evidenceFinder(memory, ids).about([request, ...words], far);
        const card = look ? '' : cardReferenceText(request);
        const again = look ? `\n\n<already_found>\n${items.map(x => `- ${fixAsText(x.fix)}`).join('\n') || '(none)'}\n</already_found>${failed.length ? `\n\n<could_not_be_applied>\n${failed.join('\n')}\n</could_not_be_applied>` : ''}\n\nThe edits in <already_found> will be made; do not repeat them. Go through the whole memory once more and return only the places that still say the old thing or follow from it, and corrected versions of what could not be applied. If there are none, return [].` : '';
        const out = await callModel(fixSystemPrompt(), `${card ? `<character_card>\n${card}\n</character_card>\n\n` : ''}${text}${story ? `\n\n<found_in_story>\n${story}\n</found_in_story>` : ''}\n\n<request>\n${request}\n</request>${again}`, { task: 'tidy', retries: 1 });
        const ops = parseFixOps(out);
        const ask = cleanOutput(extractTag(out, 'ask') || '').trim();
        const need = String(extractTag(out, 'look') || '').split(/[,，、\n]+/).map(x => x.trim()).filter(x => x && x.length <= 60).slice(0, 12);
        const found = cleanOutput(extractTag(out, 'note') || '').trim();
        if (found && (!look || !items.length)) note = found;
        if (!look && !ops?.length && ask) return { ask, items, note };
        if (!ops && !look && !need.length) throw new Error('모델 답을 읽지 못했어요. 한 번 더 눌러 주세요.');
        // An answer that cannot be read must not hide what could not be placed before it.
        if (ops) failed = collectFixes(memory, ops, ids, items).failed;
        const isId = (x) => /^[EVLH]\d+$/i.test(x);
        const news = need.filter(x => (isId(x) ? !wanted.includes(x.toUpperCase()) : !words.includes(x)));
        if (look ? !news.length : !items.length && !failed.length && !news.length) break;
        // The old wording leads to the other places that use it.
        words = [...words, ...need.filter(x => !isId(x))].slice(0, 12);
        focus = [request, ...words, ...items.map(x => [x.fix.target?.key, x.fix.find || x.fix.before, x.fix.replace || x.fix.after].filter(Boolean).join(' ').slice(0, 300))].join('\n');
        wanted = [...new Set([...need.filter(isId), ...wanted, ...(ops || []).map(o => String(o.id || ''))].map(x => x.toUpperCase()).filter(Boolean))];
    }
    return { items, note, failed: failed.length };
}

async function fixMemoryByWords(request, { draft = '' } = {}) {
    request = String(request || '').trim();
    const memory = fixTarget();
    if (!memory) return false;
    if (!request && !draft) {
        const old = await reopenFinds('words', memory);
        if (old !== undefined) return old;
    }
    if (!request) request = await askFixRequest('', '', draft);
    if (!request) return false;
    let found = null;
    for (let turn = 0; turn < 3; turn++) {
        if (!fixTarget()) return false;
        found = await runFixJob('기억 고치기', () => findWordFixes(memory, request));
        if (!found) return false;
        if (!found.ask) break;
        const more = turn < 2 ? await askFixRequest(found.ask, request) : '';
        if (!more) return false;
        request = `${request}\n(${found.ask} → ${more})`;
    }
    const { items, note } = found;
    if (!items.length) {
        toastr.info(esc(note || '바꿀 곳을 찾지 못했어요. 이름이나 장면을 더 분명하게 적어 보세요.'), '기억 고치기', { timeOut: 10000 });
        return false;
    }
    // The request may name only the time while the rest of the scene is many messages old. The
    // fixed scene is shown to the AI as the current one, so the old rest must not come along.
    const stale = staleness(memory).stale;
    if (stale) for (const x of items) if (x.fix.kind === 'scene') x.line += '<br>장면의 오래된 나머지 칸은 비워요 (다음 자동 메모 때 다시 채워요)';
    const notes = [note, found.failed ? `${found.failed}곳은 위치를 정확히 찾지 못해서 뺐어요.` : ''].filter(Boolean);
    return pickOrKeep('words', memory, items, notes, `이렇게 고칠까요? (${items.length}곳)`, async (chosen) => {
        if (!chosen?.length) return false;
        const clear = stale && chosen.some(x => x.fix.kind === 'scene');
        const n = await saveFixes(memory, chosen, '말로 기억 고치기', clear ? () => { memory.ledger.scene = emptyMemory().ledger.scene; } : null);
        if (n) logActivity('edit', `말로 고치기: ${request.slice(0, 60)} · ${n}곳`);
        return n > 0;
    });
}

// ---------------------------------------------------------------- 기억 점검해서 고치기

// How often a part is read at most. The original messages are long, so those are read twice.
const looksAt = (part, deep) => (!deep ? 1 : part.kind === 'source' ? 2 : AUDIT_MAX_LOOKS);

// Reads one part until a look finds nothing new. Returns what could not be read.
// Finds that need no judging are marked with drop: the user said no before, or the thing was
// checked and nothing newer speaks against it.
async function auditPart(memory, part, ids, items, { deep, all, finder, onLook }) {
    const ofSource = part.kind === 'source';
    const own = [];
    let answered = false;
    let failed = [];
    let unread = part.ids;
    for (let look = 0; look < looksAt(part, deep); look++) {
        onLook(look);
        const extra = look ? `\n\n<already_found>\n${own.map(x => `- ${fixAsText(x.fix)}`).join('\n') || '(none)'}\n</already_found>${unread.length ? `\n\n<not_checked_yet>${unread.join(', ')}</not_checked_yet>` : ''}${failed.length ? `\n\n<could_not_be_applied>\n${failed.join('\n')}\n</could_not_be_applied>` : ''}\n\nThis part was read before. The fixes in <already_found> are taken care of; do not repeat them. Read it again with fresh eyes, starting with the ids not checked yet, and return only what was missed and corrected versions of what could not be applied. If nothing was missed, return [].` : '';
        const out = await callModel(auditSystemPrompt(part.kind), (look % 2 && part.turned ? part.turned() : part.text) + extra, { task: 'tidy', retries: 1 });
        const ops = parseFixOps(out, AUDIT_OPS[part.kind]);
        if (!ops) return { unread: !look, skipped: answered ? unread : [] };
        const before = items.length;
        const got = collectFixes(memory, ops, ids, items, { allowNew: false });
        for (const x of items.slice(before)) {
            own.push(x);
            x.proof = finder.prove(x);
            const upTo = all ? -1 : checkedUpTo(memory, fixThing(memory, x.fix) || {}, deep);
            if (ofSource) x.node = part.things[0];
            // A summary is held against its own old messages, whatever was checked since.
            if (wasDeclined(memory, x.fix, finder.newestOf(x)) || (!ofSource && upTo >= 0 && finder.newestOf(x) <= upTo)) x.drop = true;
        }
        failed = got.failed;
        // A list cut off by the output limit, or ids without a verdict, are worth another look
        // even when this one found nothing.
        const verdicts = new Set((extractTag(out, 'checked') || '').toUpperCase().match(/\b[LHEV]\d+\b/g) || []);
        for (const o of ops) if (o.id) verdicts.add(String(o.id).toUpperCase());
        if (verdicts.size) answered = true;
        unread = unread.filter(id => !verdicts.has(id));
        const cutOff = /<changes/i.test(out) && !/<\/changes>/i.test(out);
        if (look && !got.added && !cutOff && !failed.length) break;
    }
    // Ids the model never gave a verdict on are looked at again next time.
    return { unread: false, skipped: answered ? unread : [] };
}

const plainText = (t) => String(t || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// Looks things up in the original story for one run. Messages are cut into passages, because in a
// long reply the sentence that matters is often far from its start.
function evidenceFinder(memory, ids) {
    const { chat, name1 } = ctx();
    const names = refIds(ids);
    const who = (i) => (chat[i].is_user ? name1 : chat[i].name) || '';
    const passages = [];
    const byMessage = new Map();
    chat.forEach((m, i) => {
        if (!isStoryMessage(m)) return;
        const text = stripMessage(m.mes).replace(/\s+/g, ' ').trim();
        const own = (text.match(/.{1,600}(?:[.!?。！？…"”」](?=\s|$)|\s|$)|.{1,600}/g) || [])
            .map(t => ({ hash: hashString(`fixmsg|${t}`), text: t.trim(), ref: i })).filter(p => p.text);
        if (own.length) byMessage.set(i, own);
        passages.push(...own);
    });
    const notes = memory.timeline.map(n => ({ hash: hashString(`fixtl|${n.title}|${n.text}`), text: `${n.title} ${n.text}`, ref: n }));
    let plain = null;
    let card = null;
    const search = (list, query, n) => bm25Search(list, query, n);
    const cited = (x) => `${x.src} ${x.why}`;
    const citedMessages = (x) => [...cited(x).matchAll(/#(\d+)/g)].map(m => Number(m[1])).filter(i => byMessage.has(i));
    const citedThings = (x) => [...new Set([...cited(x).toUpperCase().matchAll(/(?<![A-Z0-9])[ELHV]\d+(?!\d)/g)].map(m => m[0]))].map(id => ids.get(id)).filter(Boolean);
    const query = (x) => {
        const f = x.fix;
        return [f.target?.key, f.owner?.name || f.target?.name, f.find || f.before, f.replace || f.after, f.set && Object.values(f.set).join(' '), x.why, x.quote].filter(Boolean).join(' ').slice(0, 700);
    };

    return {
        // What the index finds by meaning. Asked for before of(), which cannot wait.
        async reach(list) {
            if (!indexReady()) return;
            for (let i = 0; i < list.length; i += 4) {
                await Promise.all(list.slice(i, i + 4).map(async x => {
                    const t = x.fix.target;
                    const found = await storySearch(memory, [query(x), asList(x.look).join(' ')], { topK: 5 });
                    x.far = found.filter(y => !(y.kind === 'node' && y.nodeId === t?.id) && !(y.kind === 'event' && t?.text && y.display.includes(t.text)));
                }));
            }
        },
        // Original messages about a request, oldest first.
        about(words, far = []) {
            const hits = new Set([...words.flatMap(w => search(passages, w, 5))]);
            const lines = [...hits].map(p => ({ from: p.ref, text: `- [#${p.ref}] ${who(p.ref)}: ${p.text}` }))
                .concat(far.filter(y => y.kind === 'raw' && ![...hits].some(p => p.ref >= y.from && p.ref <= y.to)).map(y => ({ from: y.from, text: storyLine(y) })));
            let used = 0;
            return lines.filter(l => (used += l.text.length) <= 6000).sort((a, b) => a.from - b.from).map(l => l.text).join('\n');
        },
        // Where the quoted words really are. null when they are nowhere: the model made them up.
        prove(x) {
            const q = plainText(x.quote);
            if (q.length < 6) return null;
            plain ||= new Map([...byMessage].map(([i, own]) => [i, plainText(own.map(p => p.text).join(' '))]));
            const near = citedMessages(x);
            const hits = [...near, ...[...plain.keys()].reverse()];
            for (const i of hits) if (plain.get(i).includes(q)) return { at: i, where: `#${i} ${who(i)}`.trim(), text: x.quote };
            const n = [...memory.timeline].reverse().find(y => plainText(y.text).includes(q));
            if (n) return { at: n.to, where: `요약 '${n.title || rangeLabel(n.from, n.to)}'`, text: x.quote };
            card ??= plainText(cardReferenceAll());
            return card.includes(q) ? { at: -1, where: '캐릭터 카드', text: x.quote } : null;
        },
        // The newest message a find rests on.
        newestOf(x) {
            return Math.max(-1, x.proof?.at ?? -1, ...(x.proof ? [] : [...cited(x).matchAll(/#(\d+)/g)].map(m => Number(m[1])).filter(i => i < chat.length)), ...(x.proof ? [] : citedThings(x).filter(y => memory.timeline.includes(y)).map(y => y.to)));
        },
        // wide: the second search, with the words the judge asked for.
        of(x, wide = false) {
            const f = x.fix;
            const q = query(x);
            const picked = new Map();
            let used = 0;
            const limit = wide ? 9000 : 4500;
            const take = (p) => {
                if (!p || used + p.text.length > limit || picked.get(p.ref)?.has(p)) return;
                if (!picked.has(p.ref)) picked.set(p.ref, new Set());
                picked.get(p.ref).add(p);
                used += p.text.length;
            };
            const best = (i, n) => {
                const own = byMessage.get(i) || [];
                const hits = search(own, `${x.quote} ${q}`, n).map(h => own.find(p => p.text === h.text));
                (hits.length ? hits : own.slice(0, 1)).forEach(take);
            };
            for (const i of new Set([x.proof?.at ?? -1, ...citedMessages(x)])) if (byMessage.has(i)) best(i, 3);
            const inside = f.kind === 'episode' || (f.kind === 'event' && f.target.from >= 0) ? passages.filter(p => p.ref >= f.target.from && p.ref <= (f.target.to ?? f.target.from)) : [];
            if (wide && x.look?.length) for (const w of [x.look.join(' '), ...x.look]) search(passages, w, 4).forEach(take);
            if (inside.length) search(inside, q, wide ? 10 : 5).forEach(take);
            // What came after the note was written says whether it still holds.
            const since = f.target?.updatedAt;
            if (Number.isInteger(since)) search(passages.filter(p => p.ref > since), q, wide ? 8 : 3).forEach(take);
            search(passages, q, wide ? 10 : 4).forEach(take);
            for (const i of citedMessages(x)) for (const j of [i - 1, i + 1]) if (byMessage.has(j)) best(j, 1);

            const things = citedThings(x).filter(y => y !== f.target);
            const summaries = new Set(things.filter(y => memory.timeline.includes(y)));
            if (f.kind !== 'episode') for (const h of search(notes, wide && x.look?.length ? `${x.look.join(' ')} ${q}` : q, wide ? 5 : 2)) summaries.add(h.ref);
            const lines = [...picked].sort((a, b) => a[0] - b[0]).map(([i, set]) => `#${i}${Number.isInteger(since) && since >= 0 && i > since ? ' (after the note was written)' : ''} ${who(i)}: ${byMessage.get(i).filter(p => set.has(p)).map(p => p.text).join(' … ')}`);
            const other = things.filter(y => !memory.timeline.includes(y)).map(y => (y.cat ? fixEntryLine(y, names.get(y)) : `[${names.get(y)}] ${y.text}`));
            return [
                other.length && `other notes:\n${other.join('\n')}`,
                summaries.size && `summaries:\n${memory.timeline.filter(n => summaries.has(n)).map(n => fixEpisodeText(n, names.get(n))).join('\n')}`,
                x.far?.length && `found by meaning:\n${x.far.map(y => storyLine(y, 500)).join('\n')}`,
                `messages:\n${lines.join('\n') || '(none found)'}`,
            ].filter(Boolean).join('\n');
        },
    };
}

function cardReferenceAll() {
    try { return cardCharacters().map(c => [c.fields?.Description, c.fields?.Personality, c.fields?.Scenario].filter(Boolean).join('\n')).join('\n'); } catch { return ''; }
}

const VERIFY_PROMPT = `You are the judge of suggested corrections to a story's memory notes. For each candidate you get the note, the change, and evidence from the story: messages oldest first, summaries, other notes. Later messages win over earlier ones. <latest_messages> shows the story as it is now.
Answer these questions one by one, each from the evidence and not from the reason given:
1. "wrong": is the note, as it stands, a mistake?
   "yes": the evidence shows that it is finished, no longer so, the opposite of the card, told about the wrong person, or written twice; or it is visibly cut off, status-bar text, or a "tomorrow" without a date (those need no evidence).
   "no": the evidence shows that it is still right, or the note and the evidence can both be true. Something that is only not mentioned any more is still right. A note that is merely short, vague or old is not a mistake.
   A summary or event of a past scene is judged by the messages of that scene, not by what happened later. Kind of mistake "source": "yes" when those messages show it differently. Kind of mistake "missing": "yes" when they show the moment, it matters for the story, and the note leaves it out. Kind of mistake "habit": "yes" when the evidence shows it at one or two special moments only, "no" when the character does it unprompted at several separate moments; the messages of one scene, also of the newest one, are one moment.
   "unknown": only when the evidence does not talk about this matter at all. Do not use it to be careful: when the evidence talks about the matter, decide.
2. "fix": is what the change would write true according to the evidence? "yes" or "no". For closing or deleting: is that the right thing to do?
3. "loses": would the change remove something that is still true and written nowhere else? "yes" or "no".
When "wrong" is "yes" and "fix" is "no", or it loses something, give "right": the complete text that should stand in place of the new text, in the language of the note.
When "wrong" is "unknown", give "look": two to five words or names to search the story for, in the language the messages are written in.
Reply with one item per candidate:
<verdicts>
[{"n":1,"wrong":"yes","fix":"yes","loses":"no","src":"#812","quote":"<the words that prove it, copied exactly>"},{"n":2,"wrong":"no","why":"<short Korean sentence>"},{"n":3,"wrong":"unknown","look":["<word>","<word>"]}]
</verdicts>`;

// The model answers the questions; what follows from the answers is decided here.
function judgeVerdict(v) {
    const say = (x) => { const t = String(x ?? '').toLowerCase().trim(); return /^(yes|true|y|예|네)$/.test(t) ? 'yes' : /^(no|false|n|아니요|아니오)$/.test(t) ? 'no' : ''; };
    // The short form of v2.8.22, from a model that keeps to it.
    if (v.wrong === undefined) return say(v.ok) === 'yes' ? 'sure' : 'unsure';
    if (say(v.wrong) === 'no') return 'refuted';
    if (say(v.wrong) !== 'yes') return 'unsure';
    return say(v.fix) === 'no' || say(v.loses) === 'yes' ? 'repair' : 'sure';
}

// Puts the judge's own wording in place of a correction that was not right.
function repairFix(memory, x, right, ids) {
    const text = String(right || '').trim();
    if (!text || !['set', 'cast', 'saga', 'episode', 'event', 'close', 'delete'].includes(x.fix.kind)) return false;
    const op = x.fix.kind === 'close' || x.fix.kind === 'delete' ? { op: 'set', id: x.op.id, cat: x.fix.target.cat, key: x.fix.target.key, value: text }
        : x.fix.find ? { ...x.op, replace: text } : { ...x.op, value: text, core: text, text };
    const fix = resolveFix(memory, op, ids, { allowNew: false });
    if (fix.same || fix.error) return false;
    Object.assign(x, { fix, op, line: describeFix(fix, memory) });
    return true;
}

// Judges finds in two rounds: what the first evidence did not settle is searched for once more.
// Sets on each: drop (it was right after all) or held (nothing shows it is wrong).
async function verifyFixes(memory, items, ids, finder, onStep) {
    const recent = auditRecentText(6000);
    let open = items;
    let missed = 0;
    let refuted = 0;
    for (let round = 0; round < 2 && open.length; round++) {
        const again = [];
        const groups = [];
        for (let i = 0; i < open.length; i += AUDIT_VERIFY_EACH) groups.push(open.slice(i, i + AUDIT_VERIFY_EACH));
        for (const [g, group] of groups.entries()) {
            onStep(g + 1, groups.length, round);
            await finder.reach(group);
            const about = (x) => (x.type === 'card' || x.fix.kind === 'cast' ? `${x.fix.before || ''} ${x.fix.after || ''}` : '');
            const list = group.map((x, k) => `<candidate n="${k + 1}">\nchange: ${fixAsText(x.fix)}\n${x.type ? `kind of mistake: ${x.type}\n` : ''}reason given: ${x.why || '-'}\nevidence:\n${finder.of(x, round > 0)}\n</candidate>`).join('\n\n');
            const focus = group.map(about).join(' ').trim();
            const card = focus ? cardReferenceText(focus) : '';
            let verdicts = [];
            try {
                const out = await callModel(VERIFY_PROMPT, `${card ? `<character_card>\n${card}\n</character_card>\n\n` : ''}<candidates>\n${list}\n</candidates>\n\n<latest_messages>\n${recent}\n</latest_messages>`, { task: 'tidy', retries: 1 });
                verdicts = parseJsonLenient(extractTag(out, 'verdicts') || '') || [];
                if (!Array.isArray(verdicts)) verdicts = [verdicts];
            } catch (err) {
                if (String(err?.message) === 'aborted' || abortController?.signal.aborted) throw err;
            }
            group.forEach((x, k) => {
                const v = verdicts.find(o => Number(o?.n) === k + 1);
                if (!v) {
                    if (round) missed++; else again.push(x);
                    return;
                }
                const what = judgeVerdict(v);
                if (what === 'refuted') { x.drop = true; refuted++; return; }
                if (what === 'sure' || (what === 'repair' && repairFix(memory, x, v.right, ids))) {
                    if (v.quote) x.proof = finder.prove({ ...x, quote: String(v.quote).slice(0, 400), src: String(v.src || '') }) || x.proof;
                    return;
                }
                x.look = asList(v.look).map(String).filter(Boolean).slice(0, 5);
                if (!round && what === 'unsure') again.push(x);
                else Object.assign(x, { on: false, held: true, warn: clipAtBreak(v.why, 500) });
            });
        }
        open = again;
    }
    return { missed, refuted };
}

// What follows from the confirmed corrections in parts of the memory that were read on their own.
async function followFixes(memory, items, ids) {
    const done = items.filter(x => x.on && !x.drop && !['broken', 'dup', 'when', 'name', 'missing'].includes(x.type) && ['set', 'cast', 'saga', 'episode', 'event'].includes(x.fix.kind));
    if (!done.length) return [];
    const { text, ids: own } = fixMemoryContext(memory, done.map(x => `${x.fix.target?.key || x.fix.target?.name || ''} ${x.fix.find || x.fix.before || ''} ${x.fix.replace || x.fix.after || ''}`.slice(0, 300)).join('\n'));
    const list = items.filter(x => !x.drop).map(x => `- ${fixAsText(x.fix)}`).join('\n');
    const out = await callModel(fixSystemPrompt(), `${text}\n\n<request>\nThe corrections in <already_found> were checked against the story and will be made. Find the other places in the memory that still say the same wrong thing. A record of the past that was true at its time stays as it is. If there is no such place, return [].\n</request>\n\n<already_found>\n${list}\n</already_found>`, { task: 'tidy', retries: 1 });
    const before = items.length;
    collectFixes(memory, parseFixOps(out) || [], own, items, { allowNew: false });
    const added = items.slice(before);
    for (const x of added) if (wasDeclined(memory, x.fix)) x.drop = true;
    return added.filter(x => !x.drop);
}

function auditCostText(parts, deep) {
    if (!parts.length) return '지난 점검 뒤로 새로 생기거나 바뀐 기억이 없어요. <b>지금은 볼 것이 없어요.</b>';
    const tokens = parts.reduce((n, x) => n + (estTokens(x.text) + 1500) * (x.kind === 'source' ? 0.8 : 1), 0);
    const calls = deep ? `${parts.length * 2 + 1}~${parts.reduce((n, x) => n + looksAt(x, true), 0) + 5}번` : `${parts.length + 1}~${parts.length + 3}번`;
    const about = Math.round(tokens * (deep ? 2.6 : 1.5) / 1000) * 1000;
    return `모델 호출 약 <b>${calls}</b> · 약 ${Math.max(1000, about).toLocaleString()} 토큰`;
}

async function auditMemory() {
    const memory = fixTarget();
    if (!memory) return false;
    const old = await reopenFinds('audit', memory);
    if (old !== undefined) return old;
    const made = new Map();
    const once = (key, make) => { if (!made.has(key)) made.set(key, make()); return made.get(key); };
    const srcParts = (o) => once(`source|${o.all}`, () => sourceParts(memory, o));
    const partsFor = ({ withSource, ...o }) => [...once(JSON.stringify(o), () => auditParts(memory, o)), ...(withSource ? srcParts(o) : [])];
    const opt = { withTimeline: false, withSource: false, deep: true, all: false };
    const tlParts = () => partsFor({ ...opt, withTimeline: true }).filter(p => p.kind === 'timeline');
    opt.withTimeline = tlParts().length <= 3;
    opt.withSource = srcParts(opt).length <= AUDIT_SOURCE_AUTO;
    const srcText = () => {
        const p = srcParts(opt);
        const n = new Set(p.map(x => x.things[0])).size;
        return n ? `요약 ${n}개를 원래 대화와 한 줄씩 맞춰 보기 (${p.length}묶음)` : '요약을 원래 대화와 맞춰 보기 (새로 볼 요약 없음)';
    };
    const known = Object.keys(auditBook(memory).ok).length;
    const tlText = () => {
        const p = tlParts();
        const n = p.reduce((sum, x) => sum + x.things.length, 0);
        return n ? `타임라인 요약 ${n}개도 점검 (${p.length}묶음)` : '타임라인 요약도 점검 (새로 볼 요약 없음)';
    };
    const onChange = (event) => {
        const key = { lm_audit_tl: 'withTimeline', lm_audit_src: 'withSource', lm_audit_deep: 'deep', lm_audit_all: 'all' }[event.target?.id];
        if (!key) return;
        opt[key] = event.target.checked;
        const cost = document.getElementById('lm_audit_cost');
        if (cost) cost.innerHTML = auditCostText(partsFor({ ...opt }), opt.deep);
        const tl = document.getElementById('lm_audit_tl_text');
        if (tl) tl.textContent = tlText();
        const src = document.getElementById('lm_audit_src_text');
        if (src) src.textContent = srcText();
    };
    document.addEventListener('change', onChange, true);
    let go;
    try {
        go = await lmConfirm('기억 점검해서 고치기',
            `<div class="lm-fix-box"><p>기억을 나눠서 캐릭터 카드·지난 요약·최근 대화와 맞춰 봐요. 찾은 것은 원래 대화에서 근거를 찾아 확인해요. <b>바로 고치지 않고</b> 먼저 보여줘요.</p>
${known ? '<p>한 번 확인한 기억은 건너뛰고, <b>그 뒤로 새로 생기거나 바뀐 것</b>만 봐요.</p>' : ''}
<details class="lm-fix-more"><summary>이런 것만 틀린 것으로 봐요</summary><ul>${Object.entries({ done: '지킨 약속·풀린 떡밥이 아직 열려 있음', changed: '장소·관계·호칭·물건 주인이 나중에 달라짐', card: '카드에 적힌 설정과 반대', clash: '기억 두 곳이 함께 맞을 수 없음', dup: '똑같은 내용이 두 칸에 있음', who: '다른 사람 일로 적혀 있음', name: '같은 사람을 다른 이름으로 적음', when: '언제부터인지 모르는 "내일"', broken: '중간에 끊긴 문장, 상태창 글자', source: '요약이 원래 대화와 다르게 적음', missing: '고백·약속·배신 같은 큰 장면이 요약에 없음', habit: '한두 번 보인 모습이 "이제 늘 그렇다"로 적혀 있음' }).map(([k, v]) => `<li><b>${AUDIT_TYPES[k]}</b> ${v}</li>`).join('')}</ul><p class="lm-hint">덜 자세하거나 요즘 안 나온 이야기라는 이유로는 고치지 않아요.</p></details>
<label class="checkbox_label"><input type="checkbox" id="lm_audit_deep" checked><span>꼼꼼히: 더 안 나올 때까지 다시 보기 (최대 ${AUDIT_MAX_LOOKS}번)</span></label>
${memory.timeline.length ? `<label class="checkbox_label"><input type="checkbox" id="lm_audit_tl"${opt.withTimeline ? ' checked' : ''}><span><span id="lm_audit_tl_text">${tlText()}</span>${opt.withTimeline ? '' : '<small class="lm-hint">양이 많아서 꺼 뒀어요. 한 번 켜서 봐 두면 다음부터는 새 요약만 봐요.</small>'}</span></label>
<label class="checkbox_label"><input type="checkbox" id="lm_audit_src"${opt.withSource ? ' checked' : ''}><span><span id="lm_audit_src_text">${srcText()}</span><small class="lm-hint">요약할 때부터 틀린 곳과 빠진 중요한 장면을 찾아요.${opt.withSource ? '' : ' 원래 대화를 다시 읽어서 토큰을 많이 써요. 양이 많아서 꺼 뒀어요.'}</small></span></label>` : ''}
${known ? '<label class="checkbox_label"><input type="checkbox" id="lm_audit_all"><span>확인한 것도 처음부터 모두 다시 보기</span></label>' : ''}
<p id="lm_audit_cost">${auditCostText(partsFor({ ...opt }), opt.deep)}</p></div>`,
            { okButton: '점검 시작', cancelButton: '그만두기' });
    } finally {
        document.removeEventListener('change', onChange, true);
    }
    if (!go) return false;
    if (!fixTarget() || getMemory(false) !== memory) return false;
    const { deep, all } = opt;
    const parts = partsFor({ ...opt });
    if (!parts.length) {
        toastr.success('지난 점검 뒤로 새로 생기거나 바뀐 기억이 없어요.', '기억 점검', { timeOut: 8000 });
        return false;
    }
    const ids = fixRefs(memory);
    const items = [];
    const notes = [];
    const read = new Set();
    const compared = new Set();
    const notCompared = new Set();
    const done = await runFixJob('기억 점검', async () => {
        const finder = evidenceFinder(memory, ids);
        const skipped = [];
        const count = () => items.filter(x => !x.drop).length;
        let next = 0;
        let lastError = null;
        const worker = async () => {
            while (next < parts.length) {
                const i = next++;
                try {
                    const r = await auditPart(memory, parts[i], ids, items, { deep, all, finder, onLook: (k) => setProgress(`기억 점검 ${i + 1}/${parts.length} · ${parts[i].label}${k ? ` · ${k + 1}번째 보는 중` : ''} (${count()}곳 찾음)`) });
                    if (parts[i].kind === 'source') {
                        const bad = r.unread || r.skipped.length;
                        (bad ? notCompared : compared).add(parts[i].things[0]);
                        if (r.unread) skipped.push(parts[i].label);
                    } else if (r.unread) skipped.push(parts[i].label);
                    else {
                        const left = new Set(r.skipped.map(id => ids.get(id)));
                        for (const x of parts[i].things) if (!left.has(x)) read.add(x);
                    }
                } catch (err) {
                    if (String(err?.message) === 'aborted' || abortController?.signal.aborted) throw err;
                    lastError = err;
                    if (parts[i].kind === 'source') notCompared.add(parts[i].things[0]);
                    skipped.push(parts[i].label);
                }
            }
        };
        // The same number at once as a full compress, and only where that is safe to do.
        const lanes = taskProfile('tidy') ? clampInt(getSettings().compressParallel, 1, 4, 2) : 1;
        await Promise.all(Array.from({ length: Math.min(lanes, parts.length) }, worker));
        if (lastError && skipped.length === parts.length) throw lastError;
        if (skipped.length) notes.push(`확인하지 못했어요: ${skipped.join(', ')}. 나중에 다시 점검해 주세요.`);
        const judge = async (list) => {
            if (!list.length) return { missed: 0, refuted: 0 };
            return verifyFixes(memory, list, ids, finder, (i, n, round) => setProgress(round ? `근거가 부족한 것을 더 찾아보는 중${n > 1 ? ` ${i}/${n}` : ''}` : `찾은 ${list.length}곳의 근거를 확인하는 중${n > 1 ? ` ${i}/${n}` : ''}`));
        };
        const first = await judge(items.filter(x => !x.drop));
        let second = { missed: 0, refuted: 0 };
        if (deep) {
            setProgress('고칠 내용이 다른 곳에도 남아 있는지 보는 중…');
            try {
                const more = await followFixes(memory, items, ids);
                for (const x of more) x.proof = finder.prove(x);
                second = await judge(more);
            } catch (err) {
                if (String(err?.message) === 'aborted' || abortController?.signal.aborted) throw err;
                console.warn(LOG_PREFIX, 'following the fixes failed', err);
            }
        }
        const missed = first.missed + second.missed;
        if (missed) notes.push(`${missed}곳은 근거를 확인하지 못했어요. 읽어 보고 골라 주세요.`);
        const refuted = first.refuted + second.refuted;
        if (refuted) notes.push(`${refuted}곳은 원래 대화를 보니 맞는 내용이라 뺐어요.`);
        return true;
    });
    if (!done) return false;
    if (getMemory(false) !== memory) { toastr.warning('그 사이 채팅이 바뀌어서 고치지 않았어요.'); return false; }
    // Written down so the next check starts where this one ended. Things that still have a find
    // the user has not answered are left out.
    const settle = (except = []) => {
        const open = new Set(except.map(x => auditThingId(fixThing(memory, x.fix) || {})));
        const extras = auditExtras(memory);
        markChecked(memory, [...read].map(x => (x.id === 'scene' ? extras.scene : x.id === 'saga' ? extras.saga : x)).filter(x => !open.has(auditThingId(x))), deep);
        const waiting = new Set(except.map(x => x.node));
        for (const n of compared) if (!notCompared.has(n) && !waiting.has(n) && memory.timeline.includes(n)) auditBook(memory).src[auditThingId(n)] = sourceMark(memory, n);
        tidyAuditBook(memory);
    };
    const left = items.filter(x => !x.drop);
    if (!left.some(x => !x.held)) {
        settle();
        await persistChat();
        const calm = left.length ? ` 헷갈린 ${left.length}곳은 틀렸다는 근거가 없어서 그대로 뒀어요.` : '';
        if (notes.some(x => x.startsWith('확인하지'))) toastr.warning(esc(notes.join(' ')), '기억 점검', { timeOut: 12000 });
        else toastr.success(`고칠 곳을 찾지 못했어요.${calm}`, '기억 점검', { timeOut: 10000 });
        logActivity('edit', `기억 점검: 고칠 곳 없음 (${parts.length}묶음)`);
        return false;
    }
    return pickOrKeep('audit', memory, left, notes, `고칠 곳 ${left.filter(x => !x.held).length}개를 찾았어요`, async (chosen, list) => {
        const asked = list.filter(x => !x.held);
        if (getMemory(false) !== memory) return false;
        if (!chosen) {
            // Closed without an answer: these are offered again, the rest stays checked.
            settle(asked);
            await persistChat();
            return false;
        }
        const finish = () => {
            rememberDeclined(memory, asked.filter(x => !chosen.includes(x)));
            settle();
        };
        if (!chosen.length) {
            finish();
            await persistChat();
            toastr.info('고치지 않고 그대로 뒀어요. 같은 곳은 다시 묻지 않아요.', '기억 점검');
            return false;
        }
        const n = await saveFixes(memory, chosen, '기억 점검해서 고치기', null, finish);
        if (n) logActivity('edit', `기억 점검: ${asked.length}곳 찾음 · ${n}곳 고침 (${parts.length}묶음)`);
        return n > 0;
    });
}
