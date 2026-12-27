// ---------------------------------------------------------------- summary verification ("요약 검수")
// v2.5.0: checks the whole note an episode leaves behind (summary text, its events and the
// ledger entries it wrote), not just the summary text. Each finding has to point at the wrong
// words and at the words in the transcript that show it, and both are looked up word for word,
// so a checker that invents a problem is caught. Findings can be fixed one by one in place
// (only the wrong words change) instead of writing the whole summary again.

const VERIFY_MODES = {
    off: '끄기',
    local: '빠른 점검만 (API 안 씀)',
    flag: '틀린 곳만 표시',
    patch: '틀린 곳만 바로 고치기',
    fix: '틀리면 통째로 다시 요약',
};
// Modes that call the model once more for each stretch.
const VERIFY_MODEL_MODES = new Set(['flag', 'patch', 'fix']);

const VERIFY_TYPES = {
    invented: '지어낸 내용',
    wrong_person: '사람이 바뀜',
    wrong_detail: '세부가 틀림',
    reversed: '원인·결과 뒤바뀜',
    belief_as_fact: '생각·거짓말을 사실로',
    missing: '빠진 중요 장면',
    local_name: '원문에 없는 이름',
    local_number: '원문에 없는 숫자',
    other: '확인 필요',
};
const VERIFY_WHERE = { summary: '요약', event: '사건', ledger: '기록부' };
// Ledger sections a summary writes facts into. Notes are the user's own, scene is overwritten often.
const VERIFY_LEDGER_CATS = new Set(['character', 'relation', 'thread', 'fact', 'item', 'divergence']);
const VERIFY_MAX_EVENTS = 12;
const VERIFY_MAX_LEDGER = 12;

// Rebuilds the transcript lines of a stored memory from the messages it owns.
function nodeBatch(node) {
    if (!node || node.from < 0) return null;
    const { chat } = ctx();
    const indices = [];
    chat.forEach((m, i) => { if (m?.extra?.lm_owner === node.id) indices.push(i); });
    const kept = indices.filter(i => !isQrMessage(chat[i])).filter(i => chat[i]?.extra?.lm_hidden || isSummarizable(chat[i]) || (node.includeHidden && String(chat[i]?.mes ?? '').trim()));
    if (!kept.length) return null;
    return { from: indices[0], to: indices[indices.length - 1], lines: kept.map(i => messageLine(chat[i], i, { thoughts: true })), indices, tokens: 0 };
}

// A chapter is checked against the episode summaries it was made from (kept in the archive):
// merging is where details drift, and the original messages are far too long to send again.
function chapterSource(memory, node) {
    if (!node || node.tier !== 'chapter') return null;
    const parts = (memory.archive || [])
        .filter(a => a.ownerId === node.id && a.text && (a.tier || 'episode') !== 'chapter')
        .sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
    if (!parts.length) return null;
    return {
        from: node.from,
        to: node.to,
        kind: 'episodes',
        lines: parts.map(a => `[episode ${a.from >= 0 ? `#${a.from}-#${a.to}` : ''}] ${a.title || ''}\n${a.text}`),
    };
}

function verifySource(memory, node) {
    if (node?.tier === 'chapter') return chapterSource(memory, node);
    return nodeBatch(node);
}

// The parts of the memory one summary wrote. At compress time they come from the summary
// itself (before they are filed); later they are found by episode id and by the message the
// ledger entry was last updated at.
function verifyTargets(memory, node, extra = null) {
    const targets = [{ ref: 'S', kind: 'summary', text: String(node.text || '') }];
    const events = extra ? (extra.events || []) : (memory?.events || []).filter(e => e.episodeId === node.id);
    events.filter(e => e && String(e.text || '').trim()).slice(0, VERIFY_MAX_EVENTS).forEach((e, i) => {
        targets.push({ ref: `E${i + 1}`, kind: 'event', text: String(e.text), characters: toList(e.characters) });
    });
    let ledger = [];
    if (extra) {
        ledger = (extra.ops || [])
            .filter(op => op && typeof op === 'object' && ledgerOpKind(op) === 'set')
            .map(op => ({ cat: ledgerCat(op.cat ?? op.category), key: String(op.key || '').trim(), value: String(op.value ?? '').trim() }));
    } else if (node.tier === 'episode' && memory?.ledger?.entries) {
        ledger = memory.ledger.entries
            .filter(e => e.updatedAt === node.to && e.status !== 'closed' && !e.pinned)
            .map(e => ({ cat: e.cat, key: e.key, value: e.value }));
    }
    ledger.filter(e => VERIFY_LEDGER_CATS.has(e.cat) && e.key && e.value).slice(0, VERIFY_MAX_LEDGER).forEach((e, i) => {
        targets.push({ ref: `L${i + 1}`, kind: 'ledger', cat: e.cat, key: e.key, text: e.value });
    });
    return targets;
}

function targetsBlock(targets) {
    return targets.map(t => {
        if (t.kind === 'summary') return `[S] summary:\n${t.text}`;
        if (t.kind === 'event') return `[${t.ref}] event: ${t.text}${t.characters?.length ? ` (characters: ${t.characters.join(', ')})` : ''}`;
        return `[${t.ref}] ledger ${CATEGORY_EN[t.cat] || t.cat} "${t.key}": ${t.text}`;
    }).join('\n');
}

// ------------------------------------------------ quick check without the API

const SCRIPT_TESTS = [
    t => /[가-힣]/.test(t),
    t => /[ぁ-ヺ]/.test(t),
    t => /[一-鿿]/.test(t),
    t => /[A-Za-z]/.test(t),
];
function scriptsOf(text) {
    return SCRIPT_TESTS.map(f => f(text));
}

// True when a name (or any spelling the cast knows for that person) shows up in the source.
// A Korean name of one or two syllables ("진", "하나") is also an everyday word part ("진짜",
// "하나도"), so it only counts where it stands as a word: nothing Korean right before it, and
// after it nothing or a particle / title.
const SHORT_NAME_AFTER = '은는이가을를의에와과도만께한야아랑씨님군양';
function shortNameIn(name, srcRaw) {
    return new RegExp(`(?<![가-힣])${escRe(name)}(?![가-힣]|$)|(?<![가-힣])${escRe(name)}(?=[${SHORT_NAME_AFTER}])`).test(srcRaw)
        || new RegExp(`(?<![가-힣])${escRe(name)}$`, 'm').test(srcRaw);
}

function nameInSource(memory, name, srcNorm, srcRaw = '') {
    const variants = new Set([name]);
    const member = memory?.cast?.length ? castFind(memory, name) : null;
    if (member) for (const x of memberNames(member)) variants.add(x);
    for (const v of variants) {
        for (const part of [v, ...nameParts(v)]) {
            const n = normQuote(part);
            if (n.length < 1) continue;
            if (srcRaw && /^[가-힣]{1,2}$/.test(n)) {
                if (shortNameIn(n, srcRaw)) return true;
                continue;
            }
            if (srcNorm.includes(n)) return true;
        }
    }
    return false;
}

function numbersIn(text) {
    const out = [];
    const re = /(?<![#\d])\d{1,3}(?:,\d{3})+(?!\d)|(?<![#\d.])\d{2,}(?:\.\d+)?(?!\d)/g;
    for (const m of String(text || '').normalize('NFKC').matchAll(re)) out.push(m[0]);
    return out;
}

// Looks for names and numbers in the notes that the source never mentions. Cheap and only a
// hint: a name can be written differently in a translated summary, so a name in a script the
// source does not use at all is skipped.
function localSummaryCheck(memory, source, targets) {
    const srcText = source.lines.join('\n');
    const srcNorm = normQuote(srcText);
    const srcScripts = scriptsOf(srcText);
    // Message numbers ("[#125] ...") are not story numbers, and a number only counts when it stands
    // on its own: "25" must not be found inside "#125" or "2025".
    const srcDigits = srcText.replace(/^\[#\d+[^\]\n]*\]/gm, '').normalize('NFKC').replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
    const { name1, name2 } = ctx();
    const skip = new Set([name1, name2, 'User', 'Character'].filter(Boolean).map(normName));
    const found = [];
    const seen = new Set();
    const flag = (item) => {
        const key = `${item.type}|${normQuote(item.quote)}`;
        if (seen.has(key) || found.length >= 8) return;
        seen.add(key);
        found.push(item);
    };
    const checkName = (raw, t) => {
        const name = String(raw || '').replace(/\s*\(.*?\)\s*/g, '').trim();
        if (!name || name.length > 40 || skip.has(normName(name))) return;
        if (!scriptsOf(name).some((on, i) => on && srcScripts[i])) return;
        if (nameInSource(memory, name, srcNorm, srcText.normalize('NFKC'))) return;
        flag({
            type: 'local_name', target: t.kind, ref: t.ref, key: t.key || '', quote: name, evidence: '', msg: null,
            problem: `"${name}"이라는 이름이 원문에 나오지 않아요. 다른 사람과 헷갈렸거나 지어낸 이름일 수 있어요.`,
            fix: '', replace: '', local: true,
        });
    };
    for (const t of targets) {
        if (t.kind === 'event') for (const n of t.characters || []) checkName(n, t);
        if (t.kind === 'ledger' && t.cat === 'relation') for (const n of String(t.key).split(/<->|->|→|↔/)) checkName(n, t);
        if (t.kind === 'ledger' && t.cat === 'character') checkName(t.key, t);
        for (const num of numbersIn(t.text)) {
            const bare = num.replace(/,/g, '');
            if (new RegExp(`(?<![\\d.])${escRe(bare)}(?![\\d]|\\.\\d)`).test(srcDigits)) continue;
            flag({
                type: 'local_number', target: t.kind, ref: t.ref, key: t.key || '', quote: num, evidence: '', msg: null,
                problem: `숫자 "${num}"이 원문에 나오지 않아요. 글자로 적힌 숫자(예: 사흘, 三日)였다면 괜찮아요.`,
                fix: '', replace: '', local: true,
            });
        }
    }
    return found;
}

// ------------------------------------------------ model check

function foundLoose(text, hayNorm) {
    const n = normQuote(text);
    if (n.length < 2) return false;
    if (hayNorm.includes(n)) return true;
    // Quotes shortened with an ellipsis: every longer piece must be there.
    const pieces = String(text).split(/\.{3}|…/).map(normQuote).filter(x => x.length >= 3);
    return pieces.length > 1 && pieces.every(x => hayNorm.includes(x));
}

function normIssueType(v) {
    const t = String(v || '').toLowerCase().replace(/[\s-]+/g, '_');
    return VERIFY_TYPES[t] && !t.startsWith('local') ? t : 'other';
}

async function verifySummary(node, source, { memory = null, extra = null, suspects = [], targets = null } = {}) {
    targets = targets || verifyTargets(memory || getMemory(false), node, extra);
    const chapter = source.kind === 'episodes';
    const system = `${getPrompt('verify')}

The notes written from this ${chapter ? 'material' : 'transcript'} are labelled: [S] is the ${chapter ? 'chapter summary' : 'summary'}${targets.length > 1 ? ', [E1]... are extracted events, [L1]... are memory-ledger entries' : ''}. Check every labelled note.${chapter ? ' The source here is the episode summaries the chapter was merged from; treat them as the truth.' : ''}
For each real error, quote the smallest span of the note that is wrong, copied exactly, and the words of the source that show what really happened, copied exactly. If you cannot point to the source, do not report it.

Reply with exactly this block and nothing else:
<issues>
[JSON array; [] if everything is faithful. Each item: {"target":"S" or "E1" or "L2"..., "type":"invented|wrong_person|wrong_detail|reversed|belief_as_fact|missing", "quote":"<the wrong words, copied exactly from that note; empty for missing>", "evidence":"<words copied exactly from the source>", "msg":<message number or null>, "problem":"<what is wrong, in Korean>", "fix":"<what the source actually shows, in Korean>", "replace":"<the corrected words that should stand in place of quote, in the same language as the note; for missing, one short sentence to add to [S]>"}]
</issues>`;
    const sus = suspects.length
        ? `<auto_check>\nA simple automatic check could not find these in the source. Look at them first and report the ones that are really wrong; ignore the ones that are fine (for example a name written in another script):\n${suspects.map(x => `- [${x.ref}] "${x.quote}"`).join('\n')}\n</auto_check>`
        : '';
    const user = [
        `<source ${chapter ? 'kind="episode summaries"' : `messages="#${source.from}-#${source.to}"`}>\n${source.lines.join('\n\n')}\n</source>`,
        `<notes>\ntitle: ${node.title || ''}\nwhen: ${node.when || ''}\n${targetsBlock(targets)}\n</notes>`,
        sus,
        !chapter && source.lines.some(l => l.includes(THOUGHT_MARK)) ? `Text in "${THOUGHT_MARK} ...)" is the writer's hidden planning for that message and counts as source for feelings, intentions, date, time, place and clothing. Report a note as invented only if it states, as something that happened, an event found only in such a planning note.` : '',
        'Check the notes against the source now.',
    ].filter(Boolean).join('\n\n');
    const out = await callModel(system, user, { task: 'check', usage: 'verify', expectTag: 'issues', retries: 1 });
    const list = parseJsonLenient(extractTag(out, 'issues') || '[]');
    if (!Array.isArray(list)) return [];
    return groundIssues(list, targets, source);
}

// Turns the checker's answer into review items and looks every quote up word for word.
function groundIssues(list, targets, source) {
    const srcNorm = normQuote(source.lines.join('\n'));
    const byRef = new Map(targets.map(t => [t.ref.toUpperCase(), t]));
    const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    const out = [];
    for (const x of list) {
        if (!x || typeof x !== 'object' || !clip(x.problem, 300)) continue;
        const type = normIssueType(x.type);
        const t = byRef.get(String(x.target || 'S').toUpperCase().replace(/[^A-Z0-9]/g, '')) || byRef.get('S');
        const quote = clip(x.quote, 300);
        const evidence = clip(x.evidence, 400);
        const replace = clip(x.replace, 400);
        const quoteOk = !!quote && foundLoose(quote, normQuote(t.text));
        const evidenceOk = !!evidence && foundLoose(evidence, srcNorm);
        let unsure = '';
        if (type !== 'missing' && quote && !quoteOk) unsure = 'quote';
        else if (!evidenceOk) unsure = 'evidence';
        // A missing scene the summary already holds (for example after a fix) is not raised again.
        if (type === 'missing' && replace && normQuote(t.text).includes(normQuote(replace))) continue;
        const fixable = !!replace && (type === 'missing' ? t.kind === 'summary' : quoteOk && normQuote(replace) !== normQuote(quote));
        out.push({
            type,
            target: t.kind,
            ref: t.ref,
            key: t.key || '',
            quote: quoteOk || type !== 'missing' ? quote : '',
            evidence,
            replace,
            problem: clip(x.problem, 300),
            fix: clip(x.fix, 300),
            msg: Number.isInteger(Number(x.msg)) && x.msg !== null && x.msg !== '' ? Number(x.msg) : null,
            unsure,
            fixable,
        });
        if (out.length >= 10) break;
    }
    return out;
}

function reviewerNotes(issues) {
    return issues.filter(x => !x.local).map(x => `- ${x.quote ? `"${x.quote}": ` : ''}${x.problem}${x.fix ? ` -> ${x.fix}` : ''}${x.msg !== null && x.msg !== undefined ? ` (#${x.msg})` : ''}`).join('\n');
}

// ------------------------------------------------ fixing in place

function escRe(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Replaces the first match of quote in text. Spacing and quote marks may differ from what the
// checker copied, so a loose pattern is tried after the exact one. Returns null when not found.
function replaceLoose(text, quote, replacement) {
    const src = String(text ?? '');
    const q = String(quote ?? '').trim();
    if (!q) return null;
    const at = src.indexOf(q);
    if (at >= 0) return src.slice(0, at) + replacement + src.slice(at + q.length);
    const chars = [...q.replace(/[\s"'`“”‘’「」『』]/g, '')];
    if (chars.length < 2) return null;
    const re = new RegExp(chars.map(escRe).join('[\\s"\'`“”‘’「」『』]*'));
    const m = re.exec(src);
    if (!m) return null;
    return src.slice(0, m.index) + replacement + src.slice(m.index + m[0].length);
}

function appendSentence(text, sentence) {
    const t = String(text || '').trimEnd();
    const add = String(sentence || '').trim();
    if (!add) return null;
    if (normQuote(t).includes(normQuote(add))) return t;
    return t ? `${t}${/[.!?。！？]$/.test(t) ? ' ' : '. '}${add}` : add;
}

// Applies one finding to a set of writable notes:
//   { node, events: [objects with .text], ledger: [objects with .value, .key] }.
// Returns true if something changed.
// A quick-check finding names one wrong name or number; the user types the right one.
// Every place that one note uses it changes (an event's character list too).
function applyLocalFix(item, notes) {
    const from = String(item.quote || '').trim();
    const to = String(item.replace || '').trim();
    if (!from || !to || from === to) return false;
    const swap = (t) => String(t ?? '').split(from).join(to);
    if (item.target === 'summary') {
        const next = swap(notes.node.text);
        if (next === notes.node.text) return false;
        notes.node.text = next;
        return true;
    }
    if (item.target === 'event') {
        const shown = (notes.events || []).filter(e => e && String(e.text || '').trim()).slice(0, VERIFY_MAX_EVENTS);
        const at = Number(String(item.ref || '').replace(/\D/g, '')) - 1;
        const pool = at >= 0 && shown[at] ? [shown[at]] : shown;
        let changed = false;
        for (const e of pool) {
            const text = swap(e.text);
            const chars = Array.isArray(e.characters) ? e.characters.map(n => (String(n).trim() === from ? to : n)) : e.characters;
            if (text !== e.text || JSON.stringify(chars) !== JSON.stringify(e.characters)) {
                e.text = text;
                e.characters = chars;
                changed = true;
            }
            if (changed) break;
        }
        return changed;
    }
    let changed = false;
    for (const e of notes.ledger || []) {
        if (item.key && String(e.key).toLowerCase() !== item.key.toLowerCase()) continue;
        const key = swap(e.key);
        const value = swap(e.value);
        if (key !== e.key || value !== e.value) {
            e.key = key;
            e.value = value;
            changed = true;
        }
    }
    return changed;
}

function applyIssueTo(item, notes) {
    if (item?.local) return applyLocalFix(item, notes);
    if (!item?.fixable || !item.replace) return false;
    if (item.target === 'summary') {
        const next = item.type === 'missing' ? appendSentence(notes.node.text, item.replace) : replaceLoose(notes.node.text, item.quote, item.replace);
        if (next === null || next === notes.node.text) return false;
        notes.node.text = next;
        return true;
    }
    const pool = item.target === 'event' ? notes.events || [] : notes.ledger || [];
    const field = item.target === 'event' ? 'text' : 'value';
    let ordered = pool;
    if (item.target === 'ledger' && item.key) {
        ordered = [...pool.filter(e => String(e.key).toLowerCase() === item.key.toLowerCase()), ...pool.filter(e => String(e.key).toLowerCase() !== item.key.toLowerCase())];
    } else if (item.target === 'event') {
        // [E2] is the second event the checker was shown (events with text, in order): try that
        // one first, so the same words in another event of the episode are not changed instead.
        const shown = pool.filter(e => e && String(e.text || '').trim()).slice(0, VERIFY_MAX_EVENTS);
        const at = Number(String(item.ref || '').replace(/\D/g, '')) - 1;
        const named = at >= 0 ? shown[at] : null;
        if (named) ordered = [named, ...pool.filter(e => e !== named)];
    }
    for (const e of ordered) {
        const next = replaceLoose(e[field], item.quote, item.replace);
        if (next !== null && next !== e[field]) {
            e[field] = next;
            // A name that only came with the wrong words leaves the event's character list too.
            if (item.target === 'event' && Array.isArray(e.characters)) {
                e.characters = e.characters.filter(n => !(String(item.quote).includes(n) && !next.includes(n)));
            }
            return true;
        }
    }
    return false;
}

// The stored notes of one timeline node, in the shape applyIssueTo expects.
function storedNotes(memory, node) {
    return {
        node,
        events: (memory.events || []).filter(e => e.episodeId === node.id),
        ledger: (memory.ledger?.entries || []).filter(e => e.cat !== 'note' && !e.pinned && (node.tier !== 'episode' || e.updatedAt === node.to)),
    };
}

// The notes of a summary that is not filed yet.
function draftNotes(summary) {
    return {
        node: summary.node,
        events: summary.events || [],
        ledger: (summary.ops || []).filter(op => op && typeof op === 'object' && ledgerOpKind(op) === 'set' && typeof op.value === 'string'),
    };
}

// Fixes chosen findings of a stored node. Returns the number fixed; the rest stay on the node.
function applyReviewFixes(memory, node, picks) {
    const notes = storedNotes(memory, node);
    let fixed = 0;
    const left = [];
    for (const item of node.review || []) {
        if (picks.fix.has(item) && applyIssueTo(item, notes)) { fixed++; continue; }
        if (picks.drop.has(item)) continue;
        left.push(item);
    }
    node.review = left.length ? left : null;
    if (fixed) node.fixedCount = (node.fixedCount || 0) + fixed;
    return fixed;
}

// ------------------------------------------------ after a summary

function verifyMode(override = null) {
    const mode = override || getSettings().verifySummaries;
    return VERIFY_MODES[mode] ? mode : 'off';
}

// Runs after a batch is summarized. Never fails the compression: a broken check only logs.
async function verifyAfterSummary(memory, batch, summary, { mode: forced = null } = {}) {
    const mode = verifyMode(forced);
    if (mode === 'off' || summary.node.blocked) return summary;
    const range = `#${batch.from}~#${batch.to}`;
    try {
        const source = { from: batch.from, to: batch.to, lines: batch.lines };
        let targets = verifyTargets(memory, summary.node, summary);
        const suspects = localSummaryCheck(memory, source, targets);
        if (mode === 'local') {
            summary.node.review = suspects.length ? suspects : null;
            summary.node.verified = 'local';
            if (suspects.length) logActivity('compress', `${range} 빠른 점검: 원문에서 그대로 못 찾은 이름·숫자 ${suspects.length}개 (번역된 이름이면 괜찮아요)`);
            return summary;
        }
        setProgress(`요약 검수 중 (${range})`);
        let issues = await verifySummary(summary.node, source, { memory, targets, suspects });
        if (issues.length && mode === 'fix') {
            logActivity('compress', `${range} 요약에서 틀린 곳 ${issues.length}개를 찾아 다시 요약하는 중`, 'warn');
            setProgress(`지적받은 곳을 반영해서 다시 요약 중 (${range})`);
            const fixed = await summarizeBatch(memory, { ...batch, notes: reviewerNotes(issues) });
            if (!fixed.node.blocked && !fixed.node.cutOff) {
                summary = fixed;
                setProgress(`고친 요약 검수 중 (${range})`);
                targets = verifyTargets(memory, summary.node, summary);
                issues = await verifySummary(summary.node, source, { memory, targets });
                summary.node.fixed = true;
            }
        } else if (issues.length && mode === 'patch') {
            const notes = draftNotes(summary);
            const left = [];
            let n = 0;
            // Only findings whose wrong words and evidence were both found are fixed without asking.
            for (const item of issues) {
                if (!item.unsure && applyIssueTo(item, notes)) n++;
                else left.push(item);
            }
            if (n) {
                summary.node.fixedCount = n;
                logActivity('compress', `${range} 요약에서 틀린 곳 ${n}개를 바로 고쳤어요`, 'warn');
            }
            issues = left;
        }
        summary.node.review = issues.length ? issues : null;
        summary.node.verified = true;
        if (issues.length) logActivity('compress', `${range} 요약에 확인할 곳 ${issues.length}개`, 'warn');
    } catch (err) {
        if (String(err?.message) === 'aborted') throw err;
        console.warn(LOG_PREFIX, 'verify failed', err);
        logActivity('compress', `요약 검수를 건너뛰었어요 · ${errorDetail(err)}`, 'warn');
    }
    return summary;
}

// ------------------------------------------------ checking stored memories

function verifyPool(memory) {
    return (memory?.timeline || []).filter(n => !n.blocked && (n.tier === 'chapter' ? !!chapterSource(memory, n) : n.from >= 0));
}

function verifyCounts(memory) {
    const pool = verifyPool(memory);
    const c = { total: pool.length, ok: 0, review: 0, local: 0, old: 0, none: 0, chapters: 0, chaptersNone: 0 };
    for (const n of pool) {
        if (n.tier === 'chapter') c.chapters++;
        if (n.review?.length) c.review++;
        else if (n.verified === 'local') c.local++;
        else if (n.verified === 'old') c.old++;
        else if (n.verified) c.ok++;
        else if (n.tier === 'chapter') c.chaptersNone++;
        else c.none++;
    }
    return c;
}

function verifyPick(memory, scope = 'recent', last = 3) {
    const pool = verifyPool(memory);
    switch (scope) {
        case 'unchecked': return pool.filter(n => !n.verified || n.verified === 'local' || n.verified === 'old');
        case 'flagged': return pool.filter(n => n.review?.length);
        case 'chapters': return pool.filter(n => n.tier === 'chapter');
        case 'all': return pool;
        default: return pool.filter(n => n.tier === 'episode').slice(-last);
    }
}

async function runVerify({ nodeIds = null, last = 3, scope = 'recent', localOnly = false } = {}) {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    const memory = getMemory(false);
    const nodes = nodeIds ? verifyPool(memory).filter(n => nodeIds.includes(n.id)) : verifyPick(memory, scope, last);
    const work = nodes.map(n => ({ node: n, source: verifySource(memory, n) })).filter(x => x.source);
    if (!work.length) {
        toastr.info(scope === 'flagged' ? '확인할 곳이 남은 요약이 없어요.' : scope === 'unchecked' ? '아직 검수하지 않은 요약이 없어요.' : '검수할 요약이 없어요. 원본 메시지가 남아 있는 에피소드와, 합친 에피소드가 보관된 챕터만 검수할 수 있어요.');
        return 0;
    }
    const chatId = ctx().getCurrentChatId();
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    let found = 0;
    let done = 0;
    let flagged = 0;
    try {
        for (const { node, source } of work) {
            if (abortController.signal.aborted || !stillSameChat(chatId)) break;
            const label = node.tier === 'chapter' ? `챕터 #${node.from}~#${node.to}` : `#${source.from}~#${source.to}`;
            setProgress(`${localOnly ? '빠른 점검' : '요약 검수'} 중 ${done + 1}/${work.length} (${label})`);
            const targets = verifyTargets(memory, node);
            const suspects = node.tier === 'chapter' ? [] : localSummaryCheck(memory, source, targets);
            // A quick check only replaces earlier quick-check findings, never the model's.
            const issues = localOnly ? [...(node.review || []).filter(x => !x.local), ...suspects] : await verifySummary(node, source, { memory, targets, suspects });
            // Findings the user already waved off for this exact text are not raised again.
            const waved = new Set((node.waved || []).map(String));
            const fresh = issues.filter(x => !waved.has(issueKey(x)));
            node.review = fresh.length ? fresh : null;
            node.verified = localOnly ? (node.verified === true || node.verified === 'old' ? node.verified : node.tier === 'chapter' ? node.verified || false : 'local') : true;
            found += fresh.length;
            if (fresh.length) flagged++;
            done++;
            // Model checks cost API: keep what is done even if the tab is closed half way.
            if (!localOnly && done % 3 === 0 && stillSameChat(chatId)) await ctx().saveMetadata();
            await sleep(0);
        }
        if (done && stillSameChat(chatId)) await ctx().saveMetadata();
        if (done) {
            const what = localOnly ? '빠른 점검을 했어요' : '검수했어요';
            const msg = found ? `요약 ${done}개를 ${what}. ${flagged}개 요약에 확인할 곳이 ${found}개 있어요. 타임라인 카드의 ⚠ 확인할 곳을 눌러 고치거나 '괜찮아요'를 골라 주세요. 그 전에는 다시 검수해도 같은 지적이 남아요.` : `요약 ${done}개를 ${what}. 원본과 어긋난 곳이 없어요.`;
            (found ? toastr.warning : toastr.success)(msg, APP_NAME, { timeOut: found ? 12000 : 5000 });
            logActivity('compress', msg, found ? 'warn' : 'ok');
        }
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info(`중지했습니다. (${done}개 검수함)`);
        else reportError('요약 검수 실패', err);
        if (done && stillSameChat(chatId)) { try { await ctx().saveMetadata(); } catch { /* reported above */ } }
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        updateStatus();
    }
    return found;
}

function issueKey(x) {
    return `${x.target}|${x.type}|${normQuote(x.quote || x.problem).slice(0, 80)}`;
}

// ------------------------------------------------ screens

function verifyCountsHtml(c, openId = '') {
    // Counts are summaries, not findings: "확인할 요약 1" next to a card that says "확인할 곳 6".
    // In the timeline the count opens the first flagged summary's review (same as its card badge).
    return [
        c.ok ? `<span class="lm-verify-n lm-verify-ok">통과 ${c.ok}</span>` : '',
        c.review ? (openId
            ? `<button type="button" class="lm-verify-n lm-verify-bad lm-verify-go" data-review="${esc(openId)}" title="눌러서 고치거나 괜찮아요를 골라요">확인할 요약 ${c.review}${icon('chevron')}</button>`
            : `<span class="lm-verify-n lm-verify-bad">확인할 요약 ${c.review}</span>`) : '',
        c.local ? `<span class="lm-verify-n" title="API 없이 이름·숫자만 봤어요">빠른 점검만 ${c.local}</span>` : '',
        c.old ? `<span class="lm-verify-n" title="v2.5.0 전 검수예요. 요약 글만 봤고 사건·기록부는 안 봤어요">예전 검수 ${c.old}</span>` : '',
        c.none ? `<span class="lm-verify-n">아직 안 함 ${c.none}</span>` : '',
        c.chaptersNone ? `<span class="lm-verify-n lm-verify-dim" title="챕터는 합칠 때 자동으로 검수하지 않아요. 원하면 검수하기 → 챕터만">챕터 ${c.chaptersNone}</span>` : '',
    ].filter(Boolean).join('');
}

function verifyStatusLine(memory) {
    const c = verifyCounts(memory);
    if (!c.total) return '';
    const first = verifyPick(memory, 'flagged')[0];
    return `<div class="lm-verify-bar"><span class="lm-verify-label">${icon('shield')}요약 검수</span><span class="lm-verify-counts">${verifyCountsHtml(c, first?.id || '')}</span><button type="button" class="menu_button lm-btn lm-btn-sm" id="lm_verify_pick">${icon('shield')}<span>검수하기</span></button></div>`;
}

// Asks what to check. Returns { scope, localOnly } or null.
async function openVerifyPicker(memory) {
    const c = ctx();
    const n = verifyCounts(memory);
    if (!n.total) {
        toastr.info('검수할 요약이 없어요. 원본 메시지가 남아 있는 에피소드와, 합친 에피소드가 보관된 챕터만 검수할 수 있어요.');
        return null;
    }
    const count = (scope) => verifyPick(memory, scope, 3).length;
    // Each check sends the whole stretch of the story again, so show roughly how much.
    const sizeOf = new Map();
    const tokensFor = (scope) => verifyPick(memory, scope, 3).reduce((sum, n) => {
        if (!sizeOf.has(n.id)) {
            const src = verifySource(memory, n);
            sizeOf.set(n.id, src ? estTokens(src.lines.join('\n')) + 1500 : 0);
        }
        return sum + sizeOf.get(n.id);
    }, 0);
    const opt = (scope, label, hint, on = false) => {
        const k = count(scope);
        return `<label class="lm-verify-opt${k ? '' : ' lm-dim'}"><input type="radio" name="lm_verify_scope" value="${scope}"${on && k ? ' checked' : ''}${k ? '' : ' disabled'}><span><b>${label}</b> <span class="lm-range">${k}개</span><br><span class="lm-hint">${hint}</span></span></label>`;
    };
    const first = count('unchecked') ? 'unchecked' : count('flagged') ? 'flagged' : 'recent';
    const root = document.createElement('div');
    root.innerHTML = `
<div class="lm-root lm-verify-pop">
  <h3>${icon('shield')}요약 검수</h3>
  <p class="lm-hint">요약·사건·기록부를 원본과 대조해서 지어낸 내용, 사람이 바뀐 곳, 틀린 이름·숫자, 빠진 중요 장면을 찾아요. 찾은 곳은 하나씩 확인하고 그 부분만 고칠 수 있어요.</p>
  <div class="lm-verify-counts">${verifyCountsHtml(n)}</div>
  <div class="lm-verify-opts">
    ${opt('unchecked', '아직 검수 안 한 것', '처음 쓰는 거라면 이걸로 시작해요', first === 'unchecked')}
    ${opt('flagged', '확인할 곳이 있는 것만 다시', '고친 뒤에 다시 확인할 때', first === 'flagged')}
    ${opt('recent', '최근 에피소드 (최대 3개)', '방금 압축한 것만 볼 때', first === 'recent')}
    ${n.chapters ? opt('chapters', '챕터만', '에피소드를 합칠 때 틀어진 곳을 찾아요') : ''}
    ${opt('all', '전부 다시', '기억이 많으면 오래 걸리고 API를 많이 써요')}
  </div>
  <label class="lm-verify-opt"><input type="checkbox" id="lm_verify_local"><span><b>빠른 점검만 (API 안 씀)</b><br><span class="lm-hint">원문에 안 나오는 이름·숫자만 찾아요. 내용이 틀린 건 못 잡아요</span></span></label>
  <p class="lm-hint lm-verify-cost"></p>
  <p class="lm-hint lm-verify-again" hidden>${icon('alert')}검수는 요약을 고치지 않아요. 고치거나 '괜찮아요'를 고르기 전에 다시 검수하면 같은 지적이 다시 나와요. 먼저 타임라인 카드의 ⚠ 확인할 곳을 눌러 주세요.</p>
</div>`;
    applyThemeMode(root.firstElementChild);
    const pop = root.firstElementChild;
    const costEl = pop.querySelector('.lm-verify-cost');
    const againEl = pop.querySelector('.lm-verify-again');
    const update = () => {
        const scope = pop.querySelector('input[name="lm_verify_scope"]:checked')?.value;
        const local = pop.querySelector('#lm_verify_local').checked;
        const k = scope ? count(scope) : 0;
        const where = getSettings().perTaskModels ? '작업별 모델의 "답변 점검" 모델' : '요약 모델';
        costEl.textContent = !k ? '' : local ? `요약 ${k}개 · API를 쓰지 않아요` : `요약 ${k}개 · API ${k}번, 보내는 양 약 ${fmtTok(tokensFor(scope))} 토큰 (${where}로)`;
        // Checking again does not change the summary: without a fix the same findings come back.
        againEl.hidden = scope !== 'flagged';
    };
    pop.addEventListener('change', update);
    update();
    const popup = new c.Popup(root, c.POPUP_TYPE.CONFIRM, '', { okButton: '검수 시작', cancelButton: '취소', wide: false, allowVerticalScrolling: true, leftAlign: true });
    const ok = await popup.show();
    if (ok !== c.POPUP_RESULT?.AFFIRMATIVE && ok !== true && ok !== 1) return null;
    const scope = pop.querySelector('input[name="lm_verify_scope"]:checked')?.value;
    if (!scope) return null;
    return { scope, localOnly: pop.querySelector('#lm_verify_local').checked };
}

function reviewItemHtml(x, i) {
    const type = VERIFY_TYPES[x.type] || (x.type ? VERIFY_TYPES.other : '');
    const where = VERIFY_WHERE[x.target] ? `${VERIFY_WHERE[x.target]}${x.target === 'ledger' && x.key ? ` · ${esc(x.key)}` : ''}` : '';
    const legacy = !x.type;
    return `
<li class="lm-review-item" data-i="${i}">
  <div class="lm-review-tags">${type ? `<span class="lm-chip lm-review-type${x.local ? ' lm-review-local' : ''}">${esc(type)}</span>` : ''}${where ? `<span class="lm-range">${where}</span>` : ''}${x.msg !== null && x.msg !== undefined ? `<span class="lm-range">원본 #${x.msg}</span>` : ''}</div>
  <p>${esc(x.problem)}</p>
  ${x.quote && !x.local ? `<p class="lm-review-quote${x.unsure === 'quote' ? ' lm-review-unsure' : ''}">적힌 말: “${esc(x.quote)}”</p>` : ''}
  ${x.evidence ? `<p class="lm-review-fix">원본: “${esc(x.evidence)}”</p>` : legacy && x.fix ? `<p class="lm-review-fix">원본: ${esc(x.fix)}</p>` : ''}
  ${!legacy && x.fix && !x.evidence ? `<p class="lm-review-fix">${esc(x.fix)}</p>` : ''}
  ${x.fixable ? `<p class="lm-review-new">${x.type === 'missing' ? '덧붙일 말' : '고칠 말'}: “${esc(x.replace)}”</p>` : ''}
  ${x.local && x.quote ? `<label class="lm-review-edit"><span>${x.type === 'local_number' ? '맞는 숫자' : '맞는 이름'}</span><input type="text" class="text_pole lm-review-input" value="${esc(x.replace || '')}" placeholder="“${esc(x.quote)}” 대신 쓸 말" aria-label="고칠 말"></label>` : ''}
  ${x.unsure ? `<p class="lm-hint">${x.unsure === 'quote' ? '요약에서 이 말을 그대로 찾지 못했어요. 이미 고쳤거나 검수 모델이 잘못 옮겼을 수 있어요.' : '근거 문장을 원본에서 그대로 찾지 못했어요. 한 번 더 확인해 주세요.'}</p>` : ''}
  <div class="lm-review-btns">
    ${x.fixable || (x.local && x.quote) ? `<button type="button" class="menu_button lm-btn lm-btn-sm lm-btn-primary" data-pick="fix"${x.local && !x.replace ? ' disabled' : ''}>${icon('check')}<span>${x.local ? '이렇게 고치기' : '이대로 고치기'}</span></button>` : ''}
    <button type="button" class="menu_button lm-btn lm-btn-sm" data-pick="drop">${icon('close')}<span>괜찮아요</span></button>
  </div>
  <p class="lm-review-done" hidden></p>
</li>`;
}

// Shows the findings of one node. Returns { action: 'apply'|'resum'|null, fix:Set, drop:Set }.
async function showReview(node) {
    const c = ctx();
    const root = document.createElement('div');
    const canResum = node.tier === 'episode' && node.from >= 0;
    const items = node.review || [];
    // "Pick all" takes only findings whose wrong words and evidence were both found.
    const sure = items.filter(x => x.fixable && !x.unsure).length;
    root.innerHTML = `
<div class="lm-root lm-review-pop">
  <h3>${icon('alert')}확인할 곳 ${items.length}개</h3>
  <p class="lm-hint">“${esc(node.title)}” ${node.tier === 'chapter' ? '챕터를 합치기 전 에피소드 요약과' : `요약을 원본(#${node.from}~#${node.to})과`} 대조했어요. 하나씩 <b>고치기</b>나 <b>괜찮아요</b>를 고르고 <b>적용</b>을 눌러요. 고른 것만 바뀌고, 되돌리기로 되돌릴 수 있어요.</p>
  ${items.some(x => !x.type) ? '<p class="lm-hint lm-review-legacy">예전 검수에서 나온 지적은 고칠 말이 없어서 그 부분만 고칠 수 없어요. 검수하기로 다시 검수하면 고칠 말까지 나와요.</p>' : ''}
  ${items.some(x => x.local) ? '<p class="lm-hint">“빠른 점검” 지적은 API 없이 글자만 맞춰 본 거예요. 번역된 이름이면 괜찮아요를, 진짜 틀렸으면 맞는 말을 적고 고치기를 눌러요.</p>' : ''}
  ${sure > 1 && items.length > 3 ? `<div class="lm-review-actions lm-review-actions-top"><button type="button" class="menu_button lm-btn" data-act="fixall">${icon('check')}<span>근거가 확인된 것 모두 고르기 (${sure})</span></button></div>` : ''}
  <ol class="lm-review-list">${items.map(reviewItemHtml).join('')}</ol>
  <div class="lm-review-actions">
    ${sure > 1 ? `<button type="button" class="menu_button lm-btn" data-act="fixall">${icon('check')}<span>근거가 확인된 것 모두 고르기 (${sure})</span></button>` : ''}
    ${canResum ? `<button type="button" class="menu_button lm-btn" data-act="resum">${icon('rotate')}<span>지적한 곳 반영해서 통째로 다시 요약</span></button>` : ''}
    <button type="button" class="menu_button lm-btn" data-act="okall">${icon('close')}<span>모두 괜찮아요, 표시 지우기</span></button>
  </div>
</div>`;
    applyThemeMode(root.firstElementChild);
    const fix = new Set();
    const drop = new Set();
    let action = null;
    const mark = (li, pick) => {
        const item = items[Number(li.dataset.i)];
        fix.delete(item);
        drop.delete(item);
        if (pick === 'fix') fix.add(item);
        if (pick === 'drop') drop.add(item);
        li.classList.toggle('lm-picked-fix', pick === 'fix');
        li.classList.toggle('lm-picked-drop', pick === 'drop');
        li.querySelectorAll('[data-pick]').forEach(b => b.classList.toggle('lm-on', b.dataset.pick === pick));
        const done = li.querySelector('.lm-review-done');
        done.hidden = !pick;
        done.textContent = pick === 'fix' ? '고치기로 골랐어요' : pick === 'drop' ? '표시를 지울게요' : '';
    };
    const popup = new c.Popup(root, c.POPUP_TYPE.CONFIRM, '', { okButton: '적용', cancelButton: '닫기', wide: false, allowVerticalScrolling: true, leftAlign: true });
    // Quick-check findings: typing the right name or number picks "fix" with it.
    root.addEventListener('input', (event) => {
        const input = event.target.closest('.lm-review-input');
        if (!input) return;
        const li = input.closest('.lm-review-item');
        const item = items[Number(li.dataset.i)];
        item.replace = input.value.trim();
        const btn = li.querySelector('[data-pick="fix"]');
        if (btn) btn.disabled = !item.replace;
        mark(li, item.replace && item.replace !== item.quote ? 'fix' : (drop.has(item) ? 'drop' : null));
    });
    root.addEventListener('click', (event) => {
        const pick = event.target.closest('[data-pick]');
        if (pick) {
            const li = pick.closest('.lm-review-item');
            const item = items[Number(li.dataset.i)];
            const already = pick.dataset.pick === 'fix' ? fix.has(item) : drop.has(item);
            mark(li, already ? null : pick.dataset.pick);
            return;
        }
        const btn = event.target.closest('[data-act]');
        if (!btn) return;
        if (btn.dataset.act === 'fixall') {
            root.querySelectorAll('.lm-review-item').forEach(li => { const it = items[Number(li.dataset.i)]; if (it.fixable && !it.unsure) mark(li, 'fix'); });
            return;
        }
        if (btn.dataset.act === 'okall') {
            root.querySelectorAll('.lm-review-item').forEach(li => mark(li, 'drop'));
            action = 'apply';
            popup.completeAffirmative();
            return;
        }
        action = btn.dataset.act;
        popup.completeAffirmative();
    });
    const result = await popup.show();
    if (!action && (result === c.POPUP_RESULT?.AFFIRMATIVE || result === true || result === 1)) action = 'apply';
    if (action === 'apply' && !fix.size && !drop.size) action = null;
    return { action, fix, drop };
}

// Applies what was picked in showReview to the stored memory. Returns a short report.
async function applyReviewPicks(nodeId, picks) {
    const memory = getMemory(false);
    const node = memory?.timeline.find(n => n.id === nodeId);
    if (!node?.review?.length) return '';
    if (picks.fix.size) pushHistory(memory, `요약 검수 고치기 #${node.from}-#${node.to}`);
    const before = node.review.length;
    // Remember waved-off findings so a later check does not raise them again.
    const waved = new Set(node.waved || []);
    for (const x of picks.drop) waved.add(issueKey(x));
    node.waved = [...waved].slice(-30);
    const fixed = applyReviewFixes(memory, node, picks);
    const missed = [...picks.fix].filter(x => (node.review || []).includes(x)).length;
    await ctx().saveMetadata();
    refreshInjection();
    const left = node.review?.length || 0;
    const parts = [fixed ? `${fixed}곳을 고쳤어요` : '', before - left - fixed > 0 ? `${before - left - fixed}곳은 표시를 지웠어요` : '', missed ? `${missed}곳은 이미 바뀌어서 고치지 못했어요(그대로 남겨 둠)` : ''].filter(Boolean);
    const msg = parts.join(', ') + '.';
    if (fixed) logActivity('compress', `#${node.from}~#${node.to} 요약 검수: ${msg}`);
    return msg;
}

// A summary edited by hand drops the findings whose wrong words are no longer in it.
function pruneReview(review, text) {
    if (!Array.isArray(review) || !review.length) return review || null;
    const norm = normQuote(text);
    const left = review.filter(x => x.target !== 'summary' || !x.quote || x.type === 'missing' || foundLoose(x.quote, norm));
    return left.length ? left : null;
}
