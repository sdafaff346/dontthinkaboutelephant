// ---------------------------------------------------------------- forms of address
// What a character calls themself (俺 / 오레, 僕 / 보쿠, 私 / 와타시, 저, 소인 ...) and what they call
// each other person (お前 / 오마에, 貴様 / 키사마, 君 / 키미, 너, 당신, "깡 군", "선배", a pet name).
// A long chat loses these first: the personality stays but 오레 quietly turns into 와타시, or a
// nickname only one person uses spreads to everyone. They are kept per speaker and per person
// addressed, only when the word is really in that character's lines, and a term the user typed
// in is never replaced.
const ADDRESS_MAX_PER_TARGET = 4;

function cleanTerm(t) {
    return String(t ?? '').replace(/^[\s"'“”‘’「」『』]+|[\s"'“”‘’「」『』.,!?~]+$/g, '').trim();
}

function termShown(text, term) {
    const a = String(text || '').toLowerCase();
    const b = String(term || '').toLowerCase();
    return !!b && (a.includes(b) || a.replace(/\s+/g, '').includes(b.replace(/\s+/g, '')));
}

function addressTarget(memory, to) {
    const { name1 } = ctx();
    const raw = cleanTerm(to);
    if (!raw) return '';
    if (/^\{\{user\}\}$/i.test(raw) || normName(raw) === normName(name1) || /^(user|the user|유저|나)$/i.test(raw)) return name1 || raw;
    return castFind(memory, raw)?.name || raw;
}

// Returns what changed: { added: [{to, term}], replaced: [{to, before, after}] }
function applyAddress(memory, member, v, ownText, at) {
    const out = { added: [], replaced: [] };
    if (!member || member.lockSpeech) return out;
    const selfTerms = String(v.self ?? '').split(/[\/,、，]| or /).map(cleanTerm).filter(t => t && t.length <= 16 && termShown(ownText, t));
    if (selfTerms.length) {
        const old = String(member.self || '').split('/').map(cleanTerm).filter(Boolean);
        const merged = [...new Set([...selfTerms, ...old])].slice(0, 3);
        if (merged.join(' / ') !== old.join(' / ')) {
            member.self = merged.join(' / ');
            out.added.push({ to: '', term: selfTerms[0] });
        }
    }
    const calls = Array.isArray(v.calls) ? v.calls : [];
    member.calls = Array.isArray(member.calls) ? member.calls : [];
    for (const c of calls.slice(0, 12)) {
        if (!c || typeof c !== 'object') continue;
        const to = addressTarget(memory, c.to);
        const term = cleanTerm(c.term);
        if (!to || !term || term.length > 24 || normName(to) === normName(member.name)) continue;
        // Only words that are really in this character's lines: no guessed honorifics.
        if (!termShown(ownText, term)) continue;
        const note = cleanTerm(c.note).slice(0, 40);
        const forTarget = member.calls.filter(x => normName(x.to) === normName(to));
        const same = forTarget.find(x => normName(x.term) === normName(term));
        if (same) {
            same.last = at;
            same.n = (same.n || 1) + 1;
            if (note && !same.note) same.note = note;
            continue;
        }
        const before = forTarget.filter(x => !x.note).sort((a, b) => (b.last ?? -1) - (a.last ?? -1))[0];
        member.calls.push({ to, term, note, first: at, last: at, n: 1 });
        out.added.push({ to, term });
        if (before && !note) out.replaced.push({ to, before: before.term, after: term });
        // Keep the newest few per person; what the user typed in stays.
        const list = member.calls.filter(x => normName(x.to) === normName(to));
        if (list.length > ADDRESS_MAX_PER_TARGET) {
            const drop = list.filter(x => !x.manual).sort((a, b) => (Number(!!a.note) - Number(!!b.note)) || ((a.last ?? -1) - (b.last ?? -1)))[0];
            if (drop) member.calls.splice(member.calls.indexOf(drop), 1);
        }
    }
    return out;
}

// ---- what a character actually said, for checking address words
// A card that plays several people sends all their lines under the card's name, so "the lines
// of 깡" are the quotes next to 깡's name: 깡이 말했다 "…", "…" 깡이 웃었다, 깡: …, 깡「…」.
const SPEECH_VERB_RE = /말했|말하|외쳤|외치|소리쳤|중얼|물었|묻|대답|속삭|웃었|웃으|덧붙|투덜|쏘아|내뱉|言っ|言う|答え|叫ん|呟い|笑っ|said|asked|shouted|whispered/;
const QUOTE_RE = /「([^」]{1,400})」|『([^』]{1,400})』|"([^"\n]{1,400})"|“([^”]{1,400})”/g;

function lineBody(line) {
    return String(line || '').replace(/^\[#\d+[^\]]*\]\s*[^:]{1,60}:\s*/, '');
}

function lineSpeaker(line) {
    const m = String(line || '').match(/^\[#\d+[^\]]*\]\s*([^:]{1,60}):/);
    return m ? m[1].replace(/\s*\((?:messenger|in-person scene)\)$/, '').trim() : '';
}

function attributedSpeech(lines, name, allNames) {
    const target = normName(name);
    const names = [...new Set(allNames.map(n => String(n || '').trim()).filter(n => n.length >= 1))].sort((a, b) => b.length - a.length);
    const out = [];
    for (const line of lines) {
        const body = lineBody(line);
        for (const seg of body.split(/\n| \/ /)) {
            const m = seg.match(/^\s*\**\[?([^:：*\[\]\n]{1,24})\]?\**\s*[:：]\s*(.+)$/);
            if (m && normName(m[1]) === target) out.push(m[2]);
        }
        QUOTE_RE.lastIndex = 0;
        let q;
        while ((q = QUOTE_RE.exec(body))) {
            const text = q[1] || q[2] || q[3] || q[4];
            const before = body.slice(Math.max(0, q.index - 50), q.index);
            const after = body.slice(q.index + q[0].length, q.index + q[0].length + 40);
            let best = null;
            let dist = Infinity;
            for (const n of names) {
                const ib = before.lastIndexOf(n);
                if (ib >= 0 && before.length - ib - n.length < dist) { dist = before.length - ib - n.length; best = n; }
                // A name after the quote is the speaker only in "…"라고 깡이 말했다 / 「…」と깡が言った.
                const ia = after.indexOf(n);
                if (ia >= 0 && ia < dist && (/^\s*(라고|하고|며|면서|と|って)/.test(after) || SPEECH_VERB_RE.test(after.slice(ia + n.length, ia + n.length + 16)))) { dist = ia; best = n; }
            }
            if (best && normName(best) === target) out.push(text);
        }
    }
    return out.join('\n');
}

// The text an address word for `name` has to appear in: their own messages, the quotes next to
// their name on a card that plays several people, or, failing both, the stretches around their
// name.
function speechOf(memory, lines, name) {
    const target = normName(name);
    const own = lines.filter(l => normName(lineSpeaker(l)) === target);
    if (own.length) return own.map(lineBody).join('\n');
    const member = castFind(memory, name);
    const names = [ctx().name1, ...(memory.cast || []).flatMap(memberNames)];
    const said = attributedSpeech(lines, name, member ? [...names, ...memberNames(member)] : [...names, name]);
    if (said) return said;
    const keys = member ? memberNames(member) : [name];
    const near = [];
    for (const line of lines) {
        const body = lineBody(line);
        for (const k of keys) {
            let i = body.indexOf(k);
            while (i >= 0 && near.length < 40) {
                near.push(body.slice(Math.max(0, i - 120), i + k.length + 120));
                i = body.indexOf(k, i + k.length);
            }
        }
    }
    return near.join('\n');
}

// ---- address words found without the model
// The model sometimes leaves "self" and "calls" out. Common first- and second-person words are
// easy to count in a character's own lines, so a word used again and again is kept even then.
const SELF_WORDS = ['わたくし', 'ワタクシ', '俺', 'オレ', 'おれ', '僕', 'ボク', 'ぼく', 'わたし', 'ワタシ', '私', 'あたし', 'アタシ', '儂', 'わし', 'ワシ', '拙者', '吾輩', '我輩', 'わらわ', '妾',
    '와타쿠시', '와타시', '오레', '보쿠', '아타시', '와시', '셋샤', '와가하이', '와라와', '소인', '본좌', '이몸', '본왕', '소생', '본녀'];
const YOU_WORDS = ['お前', 'おまえ', 'オマエ', '貴様', 'きさま', 'キサマ', 'てめえ', 'てめぇ', 'テメエ', 'テメェ', 'あなた', 'アナタ', '貴方', '貴女', 'あんた', 'アンタ', 'きみ', 'キミ', 'お主', 'おぬし', 'そなた', '汝',
    '오마에', '키사마', '테메에', '테메', '아나타', '키미', '오누시', '당신', '자네', '그대', '네놈', '너'];
const KO_TAIL = '(?=$|[\\s,.!?…~"\'」』”)\\]]|은|는|이|가|을|를|도|의|에게|한테|랑|하고|과|와|만|께|야|아|여|이여|라고|말이야|따위|같은|씨)';

function countWord(text, w) {
    if (!text) return 0;
    const hangul = /[\uAC00-\uD7AF]/.test(w);
    const ew = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = hangul ? new RegExp(`(?<![\\uAC00-\\uD7AFA-Za-z])${ew}${KO_TAIL}`, 'g') : new RegExp(ew, 'g');
    let n = 0;
    for (const m of text.matchAll(re)) {
        // 君 after a name is "-kun", a name form, not "you".
        if (w === '君' && /[\u3040-\u30FF\u4E00-\u9FFF]/.test(text[m.index - 1] || '')) continue;
        n++;
    }
    return n;
}

function topWord(text, words, min = 2) {
    let best = '';
    let max = 0;
    for (const w of words) {
        const n = countWord(text, w);
        if (n > max) { max = n; best = w; }
    }
    return max >= min ? best : '';
}

// Fills in what the model left out, from counting. "toUser": a one-on-one scene where the
// character's "you" can only mean the user's character.
function localAddress(memory, member, text, at, { toUser = false } = {}) {
    if (!member || member.lockSpeech || !text) return { added: [], replaced: [] };
    const v = {};
    if (!member.self) v.self = topWord(text, SELF_WORDS);
    if (toUser) {
        const you = topWord(text, YOU_WORDS);
        const name1 = ctx().name1;
        if (you && !(member.calls || []).some(c => normName(c.to) === normName(name1))) v.calls = [{ to: name1, term: you }];
    }
    if (!v.self && !v.calls) return { added: [], replaced: [] };
    return applyAddress(memory, member, v, text, at);
}

// "self 보쿠; 깡 → 깡 군 (when angry: 키사마); Me → 선배"
function addressLine(member, { names = null } = {}) {
    const parts = [];
    if (member.self) parts.push(`calls themself "${member.self}"`);
    const byTarget = new Map();
    for (const c of member.calls || []) {
        if (names && !names.has(normName(c.to))) continue;
        if (!byTarget.has(c.to)) byTarget.set(c.to, []);
        byTarget.get(c.to).push(c);
    }
    for (const [to, list] of byTarget) {
        const plain = list.filter(x => !x.note).sort((a, b) => (Number(!!b.manual) - Number(!!a.manual)) || ((b.last ?? -1) - (a.last ?? -1)));
        const noted = list.filter(x => x.note);
        const main = plain[0] || noted[0];
        const extra = [
            ...plain.slice(1, 2).map(x => ((main.last ?? 0) - (x.last ?? 0) > 60 ? `earlier "${x.term}"` : `also "${x.term}"`)),
            ...noted.filter(x => x !== main).slice(0, 2).map(x => `${x.note}: "${x.term}"`),
        ];
        parts.push(`calls ${to} "${main.term}"${main.note && main === noted[0] && !plain.length ? ` (${main.note})` : ''}${extra.length ? ` (${extra.join('; ')})` : ''}`);
    }
    return parts.join('; ');
}

// For the note next to the newest messages: the people in the scene, and only the terms they
// use for each other and for the user.
function addressNowText(memory) {
    if (!getSettings().addressEnabled || !getSettings().voiceEnabled) return '';
    const present = new Set(presentNames(memory));
    const { name1 } = ctx();
    let members = (memory.cast || []).filter(m => m.self || m.calls?.length);
    if (!members.length) return '';
    if (present.size) {
        const here = members.filter(m => memberNames(m).some(n => present.has(normName(n))));
        if (here.length) members = here;
    }
    const names = present.size ? new Set([...present, normName(name1)]) : null;
    const lines = members.slice(0, 6).map(m => {
        const line = addressLine(m, { names }) || addressLine(m);
        return line ? `${m.name}: ${line}` : '';
    }).filter(Boolean);
    if (!lines.length) return '';
    return `Forms of address (use exactly these words, in this script; they change only when the story changes them): ${lines.join(' | ')}`;
}

function applyVoices(memory, voices, batch, episodeId = '') {
    if (!Array.isArray(voices)) voices = [];
    const { name1 } = ctx();
    let changed = 0;
    const seen = new Set();
    for (const v of voices) {
        if (!v || typeof v !== 'object') continue;
        const name = String(v.name || '').trim();
        if (!name || normName(name) === normName(name1)) continue;
        const exists = castFind(memory, name);
        const quotes = Array.isArray(v.quotes) ? v.quotes : [];
        const speech = typeof v.speech === 'string' ? v.speech.trim() : '';
        const growth = typeof v.growth === 'string' ? v.growth.trim() : '';
        const hasAddress = getSettings().addressEnabled && (v.self || (Array.isArray(v.calls) && v.calls.length));
        if (!exists && !quotes.length && !speech && !hasAddress) continue;
        const member = castGet(memory, name);
        const ownText = linesBy(batch.lines, name).join('\n');
        if (hasAddress) {
            const res = applyAddress(memory, member, v, speechOf(memory, batch.lines, name), batch.to);
            changed += res.added.length;
            // A changed form of address is a moment in the relationship: note it with the changes.
            for (const r of res.replaced) {
                memory.shifts = memory.shifts || [];
                memory.shifts.push({ id: newId(), kind: 'change', who: member.name, toward: r.to, before: `"${r.before}"`, after: `"${r.after}"`, why: '호칭', start: batch.from, end: batch.to, episodeId });
            }
        }
        changed += addQuotes(member, quotes, ownText, batch.to);
        seen.add(normName(member.name));
        if (speech && !member.lockSpeech && speech.length >= 6) {
            member.speech = speech.slice(0, 500);
            changed++;
        }
        if (growth && growth.length >= 6) {
            member.growth.push({ text: growth.slice(0, 300), at: batch.to });
            if (member.growth.length > 8) member.growth.splice(0, member.growth.length - 8);
            changed++;
        }
    }
    if (getSettings().addressEnabled) changed += localAddressPass(memory, batch, episodeId);
    return changed;
}

// Everyone who spoke in this stretch gets the counting pass, also when the model said nothing
// about them.
function localAddressPass(memory, batch, episodeId = '') {
    const { name1 } = ctx();
    const ensemble = !!ensembleCardName(memory);
    const speakers = [...new Set(batch.lines.map(lineSpeaker).filter(n => n && normName(n) !== normName(name1)))];
    const people = ensemble
        ? (memory.cast || []).filter(m => normName(m.name) !== normName(ctx().name2) && batch.lines.some(l => memberNames(m).some(n => n && lineBody(l).includes(n))))
        : speakers.filter(n => normName(n) !== normName(ctx().name2) || !ctx().groupId).map(n => castFind(memory, n) || emptyCastMember(n));
    // "You" means the user's character only when one character talks with the user.
    const oneOnOne = !ensemble && !ctx().groupId && speakers.length === 1;
    let changed = 0;
    for (const member of people) {
        const text = ensemble ? attributedSpeech(batch.lines, member.name, [name1, ...(memory.cast || []).flatMap(memberNames)]) : speechOf(memory, batch.lines, member.name);
        const res = localAddress(memory, member, text, batch.to, { toUser: oneOnOne });
        changed += res.added.length;
        // A speaker without a card gets one only when something was found.
        if (res.added.length && !memory.cast.includes(member)) memory.cast.push(member);
        for (const r of res.replaced) {
            memory.shifts = memory.shifts || [];
            memory.shifts.push({ id: newId(), kind: 'change', who: member.name, toward: r.to, before: `"${r.before}"`, after: `"${r.after}"`, why: '호칭', start: batch.from, end: batch.to, episodeId });
        }
    }
    return changed;
}

function presentNames(memory) {
    return String(memory.ledger.scene?.present || '').split(/[,，、/&]| and | 와 | 과 /).map(normName).filter(Boolean);
}

// When the memory is over budget, characters who are not in the current scene are
// described briefly (core trimmed, fewer growth notes). Nothing is deleted.
function trimCast(memory, limit = null) {
    const s = getSettings();
    const level = Number(memory.castCompact) || 0;
    if (!s.voiceEnabled || level >= 2) return false;
    if (estTokens(castText(memory)) <= (limit ?? s.memoryBudget * 0.2)) return false;
    // Level 1: absent characters get a short entry. Level 2: present characters keep fewer
    // voice samples and only their latest development.
    memory.castCompact = level + 1;
    return true;
}

function castText(memory, { quotes = true, stable = false } = {}) {
    const s = getSettings();
    const members = (memory.cast || []).filter(m => m.name && (m.core || m.speech || m.quotes.length || m.growth.length || m.self || m.calls?.length));
    if (!members.length) return '';
    // The stable block must not change when someone walks into the scene, so it keeps the
    // cast in its own order and treats nobody as "present" (present people get the full
    // notes in the reminder near the newest message instead).
    const present = new Set(stable ? [] : presentNames(memory));
    const isPresent = (m) => !stable && memberNames(m).some(n => present.has(normName(n)) || [...present].some(p => p.includes(normName(n)) || sameCharacterName(p, n)));
    const ordered = stable ? members : [...members.filter(isPresent), ...members.filter(m => !isPresent(m))];
    return ordered.map(m => {
        const lines = [`${m.name}`];
        const level = Number(memory.castCompact) || 0;
        const brief = level >= 1 && !isPresent(m) && members.length > 2;
        const tight = level >= 2;
        const cut = (t, n) => (brief && t.length > n ? `${t.slice(0, n).trim()}…` : t);
        if (m.core) lines.push(`- Core personality (constant; the story does not change it): ${cut(m.core.replace(/\n+/g, ' / '), 220)}`);
        if (m.speech) lines.push(`- Speech: ${cut(m.speech.replace(/\n+/g, ' / '), 140)}`);
        if (s.addressEnabled && (m.self || m.calls?.length)) {
            const addr = addressLine(m);
            if (addr) lines.push(`- Forms of address (exact words, keep the script): ${addr}`);
        }
        if (m.growth.length) lines.push(`- Development in this story (gradual, keeps the core): ${m.growth.slice(brief ? -1 : tight ? -2 : -4).map(g => g.text).join('; ')}`);
        if (quotes && s.voiceQuotes > 0 && m.quotes.length) {
            const n = isPresent(m) || members.length <= 2 ? (tight ? Math.min(2, s.voiceQuotes) : s.voiceQuotes) : 1;
            const usable = m.quotes.filter(q => !hasBanned(q.text));
            const picked = [...usable.filter(q => q.pinned), ...usable.filter(q => !q.pinned).reverse()].slice(0, n);
            if (picked.length) lines.push(`- Voice samples (their real earlier lines; match this voice, never repeat them): ${picked.map(q => `"${q.text}"`).join(' / ')}`);
        }
        return lines.join('\n');
    }).join('\n\n');
}

function ledgerText(ledger, { includeClosed = false, sceneLabel = '[Current situation]' } = {}) {
    const lines = [];
    const sc = ledger.scene || {};
    const sceneBits = [
        sc.time && `Time: ${sc.time}`,
        sc.place && `Place: ${sc.place}`,
        sc.present && `Present: ${sc.present}`,
        sc.mood && `Mood: ${sc.mood}`,
    ].filter(Boolean);
    if (sceneBits.length && sceneLabel) lines.push(`${sceneLabel}\n${sceneBits.join(' | ')}`);
    const labels = {
        note: 'Must-remember notes (pinned by the user)',
        character: 'Characters',
        relation: 'Relationships',
        thread: 'Open threads, goals & promises',
        fact: 'Established facts, world rules & secrets',
        item: 'Important items',
        divergence: 'Canon divergences (this story overrides canon here)',
    };
    for (const cat of Object.keys(labels)) {
        const entries = ledger.entries
            .filter(e => e.cat === cat && (includeClosed || e.status !== 'closed'))
            .sort((a, b) => (b.pinned - a.pinned) || (b.importance - a.importance));
        if (!entries.length) continue;
        lines.push(`[${labels[cat]}]\n${entries.map(e => {
            const extra = [];
            if (e.knownBy?.length) extra.push(`known only by: ${e.knownBy.join(', ')}`);
            if (e.due) extra.push(`due: ${e.due}`);
            if (e.status === 'closed') extra.push('resolved');
            const tag = e.cat === 'relation' && e.label ? ` [${e.label}]` : '';
            return `- ${e.key}${tag}: ${e.value}${extra.length ? ` (${extra.join('; ')})` : ''}`;
        }).join('\n')}`);
    }
    return lines.join('\n\n');
}

function rangeLabel(from, to) {
    if (from === -1) return 'from an earlier chat';
    if (from < 0) return 'original messages deleted';
    return from === to ? `message #${from}` : `messages #${from}-#${to}`;
}

function timelineText(memory, { lastN = null } = {}) {
    const nodes = lastN ? memory.timeline.slice(-lastN) : memory.timeline;
    return nodes
        .map(n => `### ${n.tier === 'chapter' ? 'Chapter' : 'Episode'}: ${n.title} (${rangeLabel(n.from, n.to)}${n.when ? `; in-story: ${n.when}` : ''})\n${n.text}`)
        .join('\n\n');
}

// The memory block is kept near the size limit by tidying when summaries are made, but a big
// memory (imported, merged, or tidying switched off) used to be sent whole with every reply.
// Over the limit, send a lighter view: details that matter least go first. The memory itself
// is not changed.
function fitMemoryView(memory, budget, build = buildMemoryTextRaw) {
    const cut = (t, n) => { t = String(t || ''); if (t.length <= n) return t; const i = t.slice(0, n).search(/[.!?。…][^.!?。…]*$/); return `${t.slice(0, i > n * 0.5 ? i + 1 : n)}…`; };
    const steps = [
        (v) => ({ ...v, ledger: { ...v.ledger, entries: v.ledger.entries.filter(e => e.pinned || e.importance >= 3 || ['thread', 'relation', 'note'].includes(e.cat)) } }),
        (v) => ({ ...v, timeline: v.timeline.map((n, i, all) => i < all.length - 6 && (n.importance || 3) <= 3 ? { ...n, text: cut(n.text, 240) } : n) }),
        (v) => ({ ...v, timeline: v.timeline.map((n, i, all) => i < all.length - 4 ? { ...n, text: cut(n.text, 200) } : n) }),
        (v) => ({ ...v, ledger: { ...v.ledger, entries: v.ledger.entries.filter(e => e.pinned || e.importance >= 4 || e.cat === 'thread') } }),
        (v) => ({ ...v, timeline: v.timeline.map((n, i, all) => i < all.length - 4 ? { ...n, text: cut(n.text, 100) } : n) }),
        (v) => ({ ...v, ledger: { ...v.ledger, entries: [...v.ledger.entries].sort((x, y) => (y.pinned - x.pinned) || (y.importance - x.importance)).slice(0, 60) } }),
        (v) => ({ ...v, timeline: v.timeline.map((n, i, all) => i < all.length - 8 && (n.importance || 3) < 5 ? { ...n, text: '' } : n) }),
    ];
    let view = memory;
    for (const step of steps) {
        if (estTokens(build(view)) <= budget) break;
        view = step(view);
    }
    return view;
}

function buildMemoryText(memory) {
    if (!memory) return '';
    const budget = Math.max(2000, Number(getSettings().memoryBudget) || 8000);
    const full = buildMemoryTextRaw(memory);
    if (estTokens(full) <= budget * 1.1) return full;
    return buildMemoryTextRaw(fitMemoryView(memory, budget));
}

function buildMemoryTextRaw(memory) {
    if (!memory) return '';
    const sections = [];
    const frame = frameText(memory.frame);
    if (frame) sections.push(`[Story frame]\n${frame}`);
    const cast = getSettings().voiceEnabled ? castText(memory) : '';
    if (cast) sections.push(`[Characters: personality and voice]\n${cast}`);
    if (memory.saga.text.trim()) sections.push(`[The story so far]\n${memory.saga.text.trim()}`);
    if (memory.timeline.length) sections.push(`[Timeline, oldest to newest]\n${timelineText(memory)}`);
    const ledger = ledgerText(memory.ledger, { sceneLabel: situationLabel(memory) });
    if (ledger) sections.push(ledger);
    const hooks = getSettings().hooksEnabled ? hooksMemoryText(memory) : '';
    if (hooks) sections.push(hooks);
    if (!sections.length) return '';
    const covered = memory.cursor >= 0 ? `messages #0-#${memory.cursor}` : 'earlier messages';
    return [
        '<story_memory>',
        cast || promptTemplate('header') !== PROMPT_DEFS.header.text
            ? getPrompt('header', { covered })
            : getPrompt('header', { covered }).replace(' and the [Characters] notes', ''),
        '',
        sections.join('\n\n'),
        '</story_memory>',
    ].join('\n');
}

