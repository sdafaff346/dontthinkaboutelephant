// ---------------------------------------------------------------- nicknames, most used first (v2.8.17)
// A relationship note can grow a long list of what one person calls the other ('A', 'B', 'C', ...)
// in the order the summaries happened to add them. The list is sorted by how often each name
// was really used in the chat, with the count, so the reply leans on the names actually in use.
// Only messages already summarized are counted: the count then changes only when the memory does,
// and the memory near the top of the prompt stays the same between replies (prompt cache).

const NICK_MIN_ITEMS = 3;
const NICK_QUOTE = String.raw`(?<![\p{L}\p{N}])(['‘"“「『])([^'’"”」』\n]{1,48}?)(['’"”」』])(?![\p{L}\p{N}])(\s*\([^()\n]{1,40}\))?`;
const NICK_SEP = String.raw`\s*(?:,|，|、|;)\s*(?:(?:and|or|그리고|및|和|与|や|と)\s+)?`;
const NICK_RUN_RE = new RegExp(`${NICK_QUOTE}(?:${NICK_SEP}${NICK_QUOTE})+`, 'gu');
const NICK_ITEM_RE = new RegExp(NICK_QUOTE, 'gu');

// The longest run of quoted names in a value: { start, end, items: [{ text, term }] } or null.
function nicknameRun(value) {
    const text = String(value || '');
    let best = null;
    for (const m of text.matchAll(NICK_RUN_RE)) {
        const items = [...m[0].matchAll(NICK_ITEM_RE)].map(x => ({ text: x[0].trim(), term: x[2].trim() })).filter(x => x.term);
        if (items.length < NICK_MIN_ITEMS) continue;
        if (!best || items.length > best.items.length) best = { start: m.index, end: m.index + m[0].length, items };
    }
    return best;
}

// The person who does the calling, from a relationship key "A -> B".
function nicknameSpeaker(key) {
    const parts = String(key || '').split(/\s*(?:->|→|⇒|=>)\s*/);
    return parts.length >= 2 ? parts[0].trim() : '';
}

const nickTextCache = { key: '', texts: new Map() };

// Lower-cased text of the summarized messages said by one person. In a chat with one character
// the user's lines are theirs and every other line is the character's; when the speaker is
// someone the messages are not named after (several people in one card), the character side
// is counted as a whole.
function nicknameTexts(speaker, upTo) {
    const c = ctx();
    const chat = c.chat || [];
    const end = Math.min(upTo, chat.length - 1);
    const key = `${c.getCurrentChatId?.() || ''}|${end}|${chat.length}`;
    if (nickTextCache.key !== key) { nickTextCache.key = key; nickTextCache.texts = new Map(); }
    const who = normName(speaker);
    if (nickTextCache.texts.has(who)) return nickTextCache.texts.get(who);
    const isUser = !!c.name1 && sameCharacterName(speaker, c.name1);
    const named = (m) => m?.name && (normName(m.name) === who || sameCharacterName(m.name, speaker));
    const pick = (test) => {
        const out = [];
        for (let i = 0; i <= end; i++) {
            const m = chat[i];
            if (!m || isQrMessage(m) || m.extra?.isSmallSys || typeof m.mes !== 'string') continue;
            if (test(m)) out.push(stripMessage(m.mes).normalize('NFKC').toLowerCase());
        }
        return out;
    };
    let texts = isUser ? pick(m => m.is_user) : pick(m => !m.is_user && named(m));
    if (!isUser && !texts.length) texts = pick(m => !m.is_user);
    nickTextCache.texts.set(who, texts);
    return texts;
}

function countTerm(texts, term) {
    const t = term.normalize('NFKC').toLowerCase();
    if (!t) return 0;
    // Latin words count only as whole words ("bro" is not in "brother").
    const latin = /^[\p{Script=Latin}\d]/u.test(t) || /[\p{Script=Latin}\d]$/u.test(t);
    const re = latin ? new RegExp(`(?<![\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu') : null;
    let n = 0;
    for (const s of texts) {
        if (!s.includes(t)) continue;
        if (re) { re.lastIndex = 0; n += (s.match(re) || []).length; } else { let i = -1; while ((i = s.indexOf(t, i + 1)) !== -1) n++; }
    }
    return n;
}

const nickCountCache = new Map();

// The names in a relationship note with their counts, most used first (ties keep their order).
function nicknameCounts(entry, memory) {
    if (entry?.cat !== 'relation' || !memory || !hasChat()) return null;
    const run = nicknameRun(entry.value);
    if (!run) return null;
    const speaker = nicknameSpeaker(entry.key);
    if (!speaker) return null;
    const upTo = Number.isInteger(memory.cursor) ? memory.cursor : -1;
    if (upTo < 0) return null;
    const key = `${ctx().getCurrentChatId?.() || ''}|${upTo}|${(ctx().chat || []).length}|${speaker}|${hashString(entry.value)}`;
    if (nickCountCache.has(key)) return nickCountCache.get(key);
    const texts = nicknameTexts(speaker, upTo);
    const items = run.items.map((x, i) => ({ ...x, i, n: countTerm(texts, x.term) }));
    const sorted = items.slice().sort((a, b) => (b.n - a.n) || (a.i - b.i));
    const out = { run, items: sorted, used: sorted.filter(x => x.n > 0).length };
    if (nickCountCache.size > 300) nickCountCache.clear();
    nickCountCache.set(key, out);
    return out;
}

// The note for the prompt: the list in order of use, each used name with "×count".
function nicknameOrderedValue(entry, memory) {
    const info = nicknameCounts(entry, memory);
    if (!info || !info.used) return entry.value;
    const { run, items } = info;
    const list = items.map(x => (x.n ? `${x.text} ×${x.n}` : x.text)).join(', ');
    const note = `(most used first; ×N = times used in the story${info.used < items.length ? ', the rest are rare' : ''}) `;
    return `${entry.value.slice(0, run.start)}${note}${list}${entry.value.slice(run.end)}`;
}

// One line for the memory book under a relationship note.
function nicknameLineHtml(entry, memory) {
    const info = nicknameCounts(entry, memory);
    if (!info) return '';
    const used = info.items.filter(x => x.n > 0);
    const rare = info.items.length - used.length;
    const chips = used.map(x => `<span class="lm-nick"><span class="lm-nick-t">${esc(x.term)}</span><span class="lm-nick-n">${x.n}번</span></span>`).join('');
    return `<div class="lm-nick-line" role="note"><span class="lm-nick-cap">자주 부른 순</span>${chips || '<span class="lm-hint">요약된 대화에서 그대로 부른 적이 없어요</span>'}${rare && used.length ? `<span class="lm-hint">그대로 부른 적 없는 말 ${rare}개</span>` : ''}</div>`;
}
