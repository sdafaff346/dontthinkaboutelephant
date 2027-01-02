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
    const a = String(text || '').normalize('NFKC').toLowerCase();
    const b = String(term || '').normalize('NFKC').toLowerCase();
    if (!b) return false;
    // Latin words must be whole words: "kid" is not in "kidding", "sir" is not in "desire".
    if (/^[a-z][a-z' .-]*$/.test(b)) {
        const ew = b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
        return new RegExp(`(?<![a-z])${ew}(?![a-z])`).test(a);
    }
    return a.includes(b) || a.replace(/\s+/g, '').includes(b.replace(/\s+/g, ''));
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
        const note = clipAtBreak(cleanTerm(c.note), 90);
        const forTarget = member.calls.filter(x => normName(x.to) === normName(to));
        const same = forTarget.find(x => normName(x.term) === normName(term));
        if (same) {
            same.last = at;
            same.n = (same.n || 1) + 1;
            // Up to v2.8.24 notes were cut at 40 characters, often inside a word.
            if (note && (!same.note || (same.note.length >= 38 && note.length > same.note.length && note.startsWith(same.note)))) same.note = note;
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
// Speech verbs, Korean / Japanese / Chinese / English. In novels most quotes are tagged by a
// speaker name next to one of these (the first sieve of quote attribution research).
const SPEECH_VERB_RE = new RegExp([
    '말했|말하|외쳤|외치|소리쳤|중얼|물었|묻|대답|속삭|웃었|웃으|덧붙|투덜|쏘아|내뱉|대꾸|되물|재촉|다그|타일|빈정|불렀|부르',
    '言っ|言う|言い|答え|叫ん|叫ぶ|呟い|呟く|つぶや|笑っ|笑う|尋ね|訊ね|聞い|囁い|ささや|怒鳴|告げ|続け|返し|返す|促し|口を開',
    '说|說|道|问|問|喊|叫|答|笑|嘟囔|喃喃|低声|低聲|开口|開口|吼|骂|罵|叹|嘆|插嘴|追问|追問',
    '\\b(?:said|says|say|asked|asks|ask|shouted|whispered|replied|replies|muttered|murmured|yelled|cried|called|answered|added|snapped|sighed|laughed|growled|hissed|told|continued|began|exclaimed)\\b',
].join('|'), 'i');
// 「…」 『…』 "…" “…” ‘…’ and 'single quotes' that open after a space and close before
// punctuation (so don't / the boys' bags are not quotes).
const QUOTE_RE = /「([^」]{1,400})」|『([^』]{1,400})』|"([^"\n]{1,400})"|“([^”]{1,400})”|‘([^’\n]{1,400})’|(?<=^|[\s(—])'([^'\n]{2,400}?)'(?=[\s,.!?;:)—]|$)/g;
// After a name: it is the subject (깡이 말했다 / 健が言った / 林说) or someone else (린에게 / 美奈に / 对林说).
const SUBJECT_AFTER_RE = /^(?:은|는|이|가|께서|は|が|も|\s*[，,]?\s*(?:说|說|道|问|問|笑|喊|低声|低聲))/;
const OTHER_AFTER_RE = /^(?:을|를|에게|한테|께|와|과|랑|하고|의|を|に|へ|と|の)/;
const OTHER_BEFORE_RE = /(?:对|對|向|跟|朝|冲|衝|和|给|給|to|at|toward|towards)\s*$/i;

function lineBody(line) {
    return String(line || '').replace(/^\[#\d+[^\]]*\]\s*[^:]{1,60}:\s*/, '');
}

function lineSpeaker(line) {
    const m = String(line || '').match(/^\[#\d+[^\]]*\]\s*([^:]{1,60}):/);
    return m ? m[1].replace(/\s*\((?:messenger|in-person scene)\)$/, '').trim() : '';
}

// The person a quote is said to (named at its start or end: "린아, …" / "…, Rin." / 「美奈、…」)
// is not its speaker.
const VOCATIVE_CACHE = new Map();
function vocativeIn(text, n) {
    const t = String(text || '').trim();
    let res = VOCATIVE_CACHE.get(n);
    if (!res) {
        const e = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const tail = '(?:\\s?(?:아|야|씨|님|군|양|선배님?|ちゃん|さん|くん|君|様|さま|先輩|啊|呀))?';
        res = [new RegExp(`^${e}${tail}\\s*[,，、!！~…]`, 'i'), new RegExp(`[,，、]\\s*${e}${tail}\\s*[.。!！?？~…]*$`, 'i')];
        if (VOCATIVE_CACHE.size > 2000) VOCATIVE_CACHE.clear();
        VOCATIVE_CACHE.set(n, res);
    }
    return res[0].test(t) || res[1].test(t);
}

// Picks the speaker of one quote from the names around it. Lower score wins: the distance to
// the quote, less for a name marked as the subject, more for one marked as the person spoken to.
function quoteSpeaker(text, before, after, names) {
    let best = null;
    let score = Infinity;
    const tagged = /^\s*(?:라고|하고|며|면서|と|って|[,，]?\s*(?:他|她)?\s*(?:说|說|道))/.test(after);
    for (const n of names) {
        if (vocativeIn(text, n)) continue;
        const ib = before.lastIndexOf(n);
        if (ib >= 0) {
            const rest = before.slice(ib + n.length);
            let s = rest.length;
            if (OTHER_AFTER_RE.test(rest) || OTHER_BEFORE_RE.test(before.slice(0, ib))) s += 60;
            else if (SUBJECT_AFTER_RE.test(rest)) s -= 30;
            if (s < score) { score = s; best = n; }
        }
        // A name after the quote is the speaker in "…"라고 깡이 말했다 / 「…」と健が言った /
        // "…," Kang said / "…," said Kang.
        const ia = after.indexOf(n);
        if (ia >= 0) {
            const gap = after.slice(0, ia);
            // 苏晴低声道：“…” / 健は言った「…」: a verb that opens the next quote is not this one's tag.
            const tail = after.slice(ia + n.length, ia + n.length + 16);
            // "…" 미루가 말했다. "…": the verb leads into 미루's next line. Only a quote ending in a
            // comma ("Hi," Kang said. "Bye.") keeps a tag that is followed by another quote.
            const opensNext = /[:：]\s*$|[:：]\s*[「『"“‘]|^[^。.!?！？]*[「『"“‘]/.test(tail)
                || (!/[,，、]\s*$/.test(text) && /[.。!?！？]\s*[「『"“‘]/.test(after.slice(ia + n.length, ia + n.length + 24)));
            const verbAfter = SPEECH_VERB_RE.test(tail) && !opensNext;
            // "…," said Kang: only a verb between the quote and the name, not another quote or
            // sentence (「…」と健が言った。桜が来た has 桜 after 言った, but 健 said it).
            const verbBefore = ia <= 20 && SPEECH_VERB_RE.test(gap) && !/[「」『』"“”‘’。.!?！？]/.test(gap.replace(/^[\s,，、]+/, '')) && !names.some(o => o !== n && gap.includes(o));
            if ((tagged || verbAfter || verbBefore) && !OTHER_AFTER_RE.test(after.slice(ia + n.length))) {
                // A tag (라고 / と / said Kang) is sure; "…" 린이 웃었다 may be a new sentence.
                const s = ia - (tagged || verbBefore ? 40 : 10);
                if (s < score) { score = s; best = n; }
            }
        }
    }
    return best;
}

// Simulation and RPG replies carry status windows: "깡: HP 80/100 | 호감도 45 (+5)",
// "【ステータス】美奈: Lv.12", fenced ``` panels and tables. A "name: value" line there is a
// record about the person, not something they said.
const STAT_VALUE_RE = /\d+\s*[\/／]\s*\d+|\d+\s*%|[+＋-]\s*\d+\s*\)|\b(?:HP|MP|SP|EXP|XP|Lv|LV|ATK|DEF|STR|DEX|INT|AGI|LUK)\b|레벨|체력|마나|호감도|好感|好感度|ステータス|状态|狀態|[|│┃┆]/;
function isStatusValue(v) {
    const t = String(v || '').trim();
    return !t || STAT_VALUE_RE.test(t) || /^[\d\s.,:/+\-%()]+$/.test(t);
}

// The text a character could have said in: without fenced panels and HTML-ish tables.
function speechBody(body) {
    return String(body || '').replace(/```[\s\S]*?```/g, '\n').replace(/^\s*[|│┃].*$/gm, '');
}

// Who said each line in a stretch, worked out once and shared by every character looked up in
// it (an RPG with a hundred NPCs used to repeat this a hundred times).
const ATTRIBUTION_CACHE = new WeakMap();
function quoteAttribution(lines, allNames) {
    const names = [...new Set(allNames.map(n => String(n || '').trim()).filter(n => n.length >= 1))].sort((a, b) => b.length - a.length);
    const sig = names.join('\u0001');
    let per = ATTRIBUTION_CACHE.get(lines);
    if (!per) { per = new Map(); ATTRIBUTION_CACHE.set(lines, per); }
    if (per.has(sig)) return per.get(sig);
    const out = [];
    for (const line of lines) {
        const body = speechBody(lineBody(line));
        const at = Number((String(line).match(/^\[#(\d+)/) || [])[1] ?? -1);
        const items = [];
        for (const seg of body.split(/\n| \/ /)) {
            const m = seg.match(/^\s*\**\[?([^:：*\[\]\n]{1,24})\]?\**\s*[:：]\s*(.+)$/);
            if (m && !isStatusValue(m[2])) items.push({ who: m[1].trim(), text: m[2] });
        }
        QUOTE_RE.lastIndex = 0;
        let q;
        while ((q = QUOTE_RE.exec(body))) {
            const text = q[1] || q[2] || q[3] || q[4] || q[5] || q[6];
            const before = body.slice(Math.max(0, q.index - 60), q.index);
            const after = body.slice(q.index + q[0].length, q.index + q[0].length + 40);
            items.push({ who: quoteSpeaker(text, before, after, names) || '', text });
        }
        out.push({ at, items });
    }
    per.set(sig, out);
    return out;
}

function attributedSpeech(lines, name, allNames) {
    const target = normName(name);
    return quoteAttribution(lines, allNames).flatMap(l => l.items.filter(x => x.who && normName(x.who) === target).map(x => x.text)).join('\n');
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
// Words differ by language, and some kanji mean something else in Chinese (私 "private", 卿 a
// title in Japanese), so the Japanese list is used on text with kana and the Chinese list on
// Han text without kana. Plain 我 / 你 / I / you say nothing about a character and are not kept;
// marked forms are (role language: 拙者 a samurai, 儂 an old man, 本座 a sect master, 哀家 a
// dowager, 오레 / 보쿠 written in Hangul).
const JA_SELF = ['わたくし', 'ワタクシ', '俺様', 'オレ様', 'おれ様', '俺', 'オレ', 'おれ', '僕', 'ボク', 'ぼく', 'わたし', 'ワタシ', '私', 'あたし', 'アタシ', 'あたい', 'アタイ',
    '儂', 'わし', 'ワシ', '拙者', '拙僧', '小生', 'それがし', '吾輩', '我輩', 'わらわ', '妾', 'おいら', 'オイラ', 'わて', 'ワテ', 'オラ', '朕'];
const JA_YOU = ['お前', 'おまえ', 'オマエ', 'おめえ', 'オメエ', 'おめー', '貴様', 'きさま', 'キサマ', 'てめえ', 'てめぇ', 'てめー', 'テメエ', 'テメェ', 'テメー',
    'あなた', 'アナタ', '貴方', '貴女', 'あんた', 'アンタ', 'あんさん', '君', 'きみ', 'キミ', 'お主', 'おぬし', 'そなた', '其方', 'そち', '汝', 'なんじ'];
const ZH_SELF = ['本座', '本尊', '在下', '老夫', '老子', '朕', '寡人', '本宫', '本宮', '哀家', '本王', '本官', '本公子', '本小姐', '本姑娘', '小的', '奴婢', '奴家', '妾身',
    '贫道', '貧道', '贫僧', '貧僧', '老衲', '晚辈', '晚輩', '小弟', '小女子', '鄙人', '洒家', '微臣', '末将', '末將', '属下', '屬下', '俺', '吾'];
const ZH_YOU = ['您', '阁下', '閣下', '足下', '尊驾', '尊駕', '汝', '卿', '爱卿', '愛卿', '施主', '道友', '丫头', '丫頭'];
const KO_SELF = ['와타쿠시', '와타시', '오레사마', '오레', '보쿠', '아타시', '아타이', '와시', '셋샤', '와가하이', '와라와', '오이라',
    '소인', '본좌', '이몸', '본왕', '본궁', '과인', '소신', '신첩', '노부', '소생', '본녀'];
const KO_YOU = ['오마에', '키사마', '테메에', '테메', '아나타', '키미', '오누시', '당신', '자네', '그대', '귀하', '네놈', '너'];

function addressWords(text, kind) {
    const t = String(text || '');
    const kana = /[\u3040-\u30FF]/.test(t);
    const han = /[\u4E00-\u9FFF]/.test(t);
    const ko = kind === 'self' ? KO_SELF : KO_YOU;
    if (kana) return [...(kind === 'self' ? JA_SELF : JA_YOU), ...ko];
    if (han) return [...(kind === 'self' ? ZH_SELF : ZH_YOU), ...ko];
    return ko;
}
const KO_TAIL = '(?=$|[\\s,.!?…~"\'」』”)\\]]|은|는|이|가|을|를|도|의|에게|한테|랑|하고|과|와|만|께|야|아|여|이여|라고|말이야|따위|같은|씨)';

const JA_PARTICLE_RE = /[はがをにともでへやよねさ]/;

function countWord(text, w) {
    if (!text) return 0;
    const hangul = /[\uAC00-\uD7AF]/.test(w);
    const ew = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = hangul ? new RegExp(`(?<![\\uAC00-\\uD7AFA-Za-z])${ew}${KO_TAIL}`, 'g') : new RegExp(ew, 'g');
    let n = 0;
    const hira = /^[\u3040-\u309F]+$/.test(w);
    for (const m of text.matchAll(re)) {
        const prev = text[m.index - 1] || '';
        // 君 after a name is "-kun", a name form, not "you" (but 「それは君の」 is "you").
        if (w === '君' && /[\u3040-\u30FF\u4E00-\u9FFF]/.test(prev) && !JA_PARTICLE_RE.test(prev)) continue;
        // A hiragana word inside a longer one is not that word: くわしい is not わし.
        if (hira && /[\u3040-\u309F]/.test(prev) && !JA_PARTICLE_RE.test(prev)) continue;
        n++;
    }
    return n;
}

function topWord(text, words, min = 2) {
    const counts = new Map(words.map(w => [w, countWord(text, w)]));
    // 俺 inside 俺様, 오레 inside 오레사마: count each use once, as the longer word.
    for (const [w, n] of counts) {
        if (!n) continue;
        let inLonger = 0;
        for (const [l, m] of counts) if (l !== w && m && l.includes(w)) inLonger += m;
        counts.set(w, Math.max(0, n - inLonger));
    }
    // 您 only when it is used as much as plain 你: a few polite turns do not make a habit.
    if (counts.get('您')) {
        const plain = (String(text).match(/你/g) || []).length;
        if (counts.get('您') * 2 < plain) counts.set('您', 0);
    }
    let best = '';
    let max = 0;
    for (const [w, n] of counts) if (n > max) { max = n; best = w; }
    return max >= min ? best : '';
}

// Fills in what the model left out, from counting. "toUser": a one-on-one scene where the
// character's "you" can only mean the user's character.
function localAddress(memory, member, text, at, { toUser = false } = {}) {
    if (!member || member.lockSpeech || !text) return { added: [], replaced: [] };
    const v = {};
    if (!member.self) v.self = topWord(text, addressWords(text, 'self'));
    if (toUser) {
        const you = topWord(text, addressWords(text, 'you'));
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
        // Words kept for one situation (anger, a joke) are not what they usually say.
        if (!plain.length) {
            parts.push(`calls ${to}, only in these situations: ${noted.slice(0, 3).map(x => `${x.note}: "${x.term}"`).join('; ')}`);
            continue;
        }
        const main = plain[0];
        const extra = [
            ...plain.slice(1, 2).map(x => ((main.last ?? 0) - (x.last ?? 0) > 60 ? `earlier "${x.term}"` : `also "${x.term}"`)),
            ...noted.slice(0, 2).map(x => `${x.note}: "${x.term}"`),
        ];
        parts.push(`calls ${to} "${main.term}"${extra.length ? ` (${extra.join('; ')})` : ''}`);
    }
    const style = speechStyleLine(member, { names });
    if (style) parts.push(style);
    return parts.join('; ');
}

// For the note next to the newest messages: the people in the scene, and only the terms they
// use for each other and for the user.
function addressNowText(memory) {
    if (!getSettings().addressEnabled || !getSettings().voiceEnabled) return '';
    const present = new Set(sceneNames(memory));
    const { name1 } = ctx();
    let members = (memory.cast || []).filter(m => m.self || m.calls?.length || endingsShown(m).length || m.levels?.length);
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
    return `Forms of address and speech (their usual words, spelled exactly like this, in this script; keep each speech level. When a relationship note or the newest messages show another word for this situation, such as in private or in public, use that one. They say which word it is when someone is called, not that someone has to be: most lines need none, and the same one does not come up in every reply): ${lines.join(' | ')}`;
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
        // The model says this speaker is in the notes under another script.
        if (typeof v.also === 'string' && v.also.trim() && !linkSpelling(memory, v.also, name)) linkSpelling(memory, name, v.also);
        const exists = castFind(memory, name);
        const quotes = Array.isArray(v.quotes) ? v.quotes : [];
        const speech = typeof v.speech === 'string' ? v.speech.trim() : '';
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
            member.speech = clipAtBreak(speech, 500);
            changed++;
        }
        if (v.growth) changed += addGrowth(member, v.growth, batch);
    }
    changed += learnReadings(memory, batch.lines.join('\n'));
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
        const styled = speechStylePass(memory, member, speechUnitsOf(memory, batch.lines, member, { ensemble, toUser: oneOnOne }), batch, episodeId);
        changed += styled;
        if (styled && !res.added.length && !memory.cast.includes(member)) memory.cast.push(member);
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
    // "Kang (baking bread, humming)": a remark in brackets is not part of
    // the name, and names somebody only when it is a cast name by itself.
    const inner = [];
    const names = String(memory.ledger.scene?.present || '').replace(/[(（]([^()（）]*)[)）]/g, (_, x) => { inner.push(normName(x)); return ' '; });
    const cast = new Set((memory.cast || []).flatMap(memberNames).map(normName));
    return [...new Set([...names.split(/[,，、;；/&\n]| and | 와 | 과 /).map(normName), ...inner.filter(x => cast.has(x))].filter(Boolean))];
}

// Whose voice and feelings the next reply needs. The card's one character writes it, also when
// the scene note leaves them out.
function sceneNames(memory) {
    const names = presentNames(memory);
    // v2.8.26: "소청" in the scene note is Su Qing in the cast: every spelling of a person who is
    // here counts, or their voice was left out.
    for (const m of memory.cast || []) {
        const own = memberNames(m);
        if (names.some(p => own.some(n => normName(n) === p || sameCharacterName(p, n)))) names.push(...own.map(normName).filter(n => n && !names.includes(n)));
    }
    const { name2, groupId } = ctx();
    const card = normName(name2);
    if (names.length && card && !groupId && !names.includes(card) && !ensembleCardName(memory)) names.push(card);
    return names;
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

// v2.8.34: speech notes quote a few phrases as examples, and models then used exactly those in
// every reply. And "Rin speaks: Rin speaks in a low voice" says the name twice.
function speechWithHint(text) {
    return /["“「『‘][^"”」』’\n]{3,}["”」』’]|(?:^|[\s(])'[^'\n]{3,}'(?=[\s,.;:)!?]|$)/.test(text) ? `${text} (Quoted phrases only show the manner: vary them. Names and forms of address stay as they are.)` : text;
}

function speaksLine(m) {
    let speech = String(m.speech || '').trim();
    const name = memberNames(m).find(n => n && speech.toLowerCase().startsWith(`${n.toLowerCase()} `));
    if (name) speech = speech.slice(name.length).trim().replace(/^(?:speaks|talks)\s+(?:in\s+(?:an?\s+)?|with\s+(?:an?\s+)?)?/i, '');
    return `${m.name} speaks: ${speechWithHint(clipAtBreak(speech, 240))}`;
}

// once: for a summary, also what was seen at one moment only, so that it can be confirmed.
function castText(memory, { quotes = true, stable = false, once = false } = {}) {
    const s = getSettings();
    const members = (memory.cast || []).filter(m => m.name && (m.core || m.speech || m.quotes.length || (once ? m.growth : habits(m)).length || m.self || m.calls?.length));
    if (!members.length) return '';
    // The stable block must not change when someone walks into the scene, so it keeps the
    // cast in its own order and treats nobody as "present" (present people get the full
    // notes in the reminder near the newest message instead).
    const present = new Set(stable ? [] : sceneNames(memory));
    const isPresent = (m) => !stable && memberNames(m).some(n => present.has(normName(n)) || [...present].some(p => p.includes(normName(n)) || sameCharacterName(p, n)));
    const ordered = stable ? members : [...members.filter(isPresent), ...members.filter(m => !isPresent(m))];
    return ordered.map(m => {
        const lines = [`${m.name}`];
        const level = Number(memory.castCompact) || 0;
        const brief = level >= 1 && !isPresent(m) && members.length > 2;
        const tight = level >= 2;
        const cut = (t, n) => (brief && t.length > n ? `${t.slice(0, n).trim()}…` : t);
        if (m.core) lines.push(`- Core personality (constant; the story does not change it): ${cut(m.core.replace(/\n+/g, ' / '), 220)}`);
        if (m.speech) lines.push(`- Speech: ${speechWithHint(cut(m.speech.replace(/\n+/g, ' / '), 140))}`);
        if (s.addressEnabled && (m.self || m.calls?.length)) {
            const addr = addressLine(m);
            if (addr) lines.push(`- Forms of address (exact words, keep the script): ${addr}`);
        }
        const grown = habits(m);
        if (grown.length) lines.push(`- Development in this story (gradual, keeps the core; a change toward one person or at one kind of moment holds only there, and the character stays as reserved or as lively as before everywhere else): ${grown.slice(brief ? -1 : tight ? -2 : -4).map(g => g.text).join('; ')}`);
        if (once) for (const g of m.growth) if (g.once) lines.push(`- Seen at one moment so far, not a change yet: "${g.text}"`);
        if (quotes && s.voiceQuotes > 0 && m.quotes.length) {
            const n = isPresent(m) || members.length <= 2 ? (tight ? Math.min(2, s.voiceQuotes) : s.voiceQuotes) : 1;
            const usable = usableQuotes(memory, m);
            const picked = pickQuotes(usable, n);
            if (picked.length) lines.push(`- Voice samples (their real earlier lines; match this voice, never repeat them): ${picked.map(q => `"${q.text}"`).join(' / ')}`);
        }
        return lines.length > 1 ? lines.join('\n') : '';
    }).filter(Boolean).join('\n\n');
}

// The mood stands right above the newest messages and was played as the character's manner.
const moodLine = (mood) => `Mood: ${mood} (this scene only; the characters keep their own temperament and manner in it)`;

function ledgerText(ledger, { forReply = false, includeClosed = false, sceneLabel = '[Current situation]', hangulLabels = true, nicknames = null } = {}) {
    const lines = [];
    const sc = ledger.scene || {};
    const sceneBits = [
        sc.time && `Time: ${sc.time}`,
        sc.place && `Place: ${sc.place}`,
        sc.present && `Present: ${sc.present}`,
        sc.mood && (forReply ? moodLine(sc.mood) : `Mood: ${sc.mood}`),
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
            // An older value can already end with the same note; say it once.
            if (e.knownBy?.length && !/known only by/i.test(e.value)) extra.push(`known only by: ${e.knownBy.join(', ')}`);
            if (e.due) extra.push(`due: ${e.due}`);
            if (e.status === 'closed') extra.push('resolved');
            if (e.cat === 'item' && e.gone) extra.push(`gone${e.trail?.length && e.trail[e.trail.length - 1].how ? `: ${e.trail[e.trail.length - 1].how}` : ''}`);
            else if (e.cat === 'item' && e.holder) extra.push(`held by ${e.holder}`);
            // Labels kept in Korean for the chart (relLabelKorean) stay out of a memory in another language.
            const tag = e.cat === 'relation' && e.label && (hangulLabels || !hasHangul(e.label)) ? ` [${e.label}]` : '';
            // v2.8.17: in the reply prompt, nicknames go most used first with their counts.
            const value = nicknames && e.cat === 'relation' ? nicknameOrderedValue({ ...e, value: cleanLedgerValue(e.cat, relationKey(e.key), e.value) }, nicknames) : cleanLedgerValue(e.cat, e.cat === 'relation' ? relationKey(e.key) : e.key, e.value);
            return `- ${e.cat === 'relation' ? relationKey(e.key) : e.key}${tag}: ${value}${extra.length ? ` (${extra.join('; ')})` : ''}`;
        }).join('\n')}`);
    }
    return lines.join('\n\n');
}

// Relation labels in Hangul go into the prompt only when the memory itself is in Korean (or its
// language is unclear).
function promptHangulLabels(memory) {
    const lang = memoryLanguage(memory);
    return !lang || lang === 'Korean';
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

// ---------------------------------------------------------------- layers (v2.1.0)
// The always-on block used to carry every summary in the timeline, oldest to newest, whether or
// not the scene had anything to do with them. Research on long contexts (Lost in the Middle,
// Context Rot) and on agent memory (MemGPT, Generative Agents) points the same way: keep a small
// core in view at all times and bring older material in only when it is relevant. So the core
// keeps the newest summaries (and pinned or starred ones) in full; the older ones are listed by
// title, and their full text is a recall candidate scored by relevance, importance and recency.
function coreNodeIds(memory) {
    const s = getSettings();
    if (!s.layeredMemory) return null;
    const keep = clampInt(s.coreRecentNodes, 1, 200, 6);
    const all = memory.timeline || [];
    return new Set(all.filter((n, i) => n.pinned || n.starred || i >= all.length - keep).map(n => n.id));
}

function layeredView(memory) {
    if (!memory || Array.isArray(memory.earlier)) return memory;
    const ids = coreNodeIds(memory);
    if (!ids) return { ...memory, earlier: [] };
    return { ...memory, timeline: memory.timeline.filter(n => ids.has(n.id)), earlier: memory.timeline.filter(n => !ids.has(n.id)) };
}

function earlierIndexText(view) {
    const list = view?.earlier || [];
    if (!list.length) return '';
    return `[Earlier chapters and episodes, titles only]\nTheir full summaries are not repeated here. When one of them matters to the current scene, its details are given in <recalled_memories> near the latest messages.\n${list
        .map(n => `- ${n.tier === 'chapter' ? 'Chapter' : 'Episode'}: ${n.title} (${rangeLabel(n.from, n.to)}${n.when ? `; in-story: ${n.when}` : ''})`).join('\n')}`;
}

function sagaSection(memory) {
    const text = sagaPartsText(memory, { labels: true });
    if (!text) return '';
    return (memory.saga.parts || []).length > 1
        ? `[The story so far, in parts, oldest first]\n${text}`
        : `[The story so far]\n${text}`;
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
    const budget = memoryBudgetNow();
    const view = layeredView(memory);
    const full = buildMemoryTextRaw(view);
    if (estTokens(full) <= budget * 1.1) return full;
    return buildMemoryTextRaw(fitMemoryView(view, budget));
}

function buildMemoryTextRaw(memory) {
    if (!memory) return '';
    memory = layeredView(memory);
    const sections = [];
    const frame = frameText(memory.frame);
    if (frame) sections.push(`[Story frame]\n${frame}`);
    const cast = getSettings().voiceEnabled ? castText(memory) : '';
    if (cast) sections.push(`[Characters: personality and voice]\n${cast}`);
    const saga = sagaSection(memory);
    if (saga) sections.push(saga);
    const earlier = earlierIndexText(memory);
    if (earlier) sections.push(earlier);
    if (memory.timeline.length) sections.push(`[${memory.earlier?.length ? 'Recent timeline, in full' : 'Timeline'}, oldest to newest]\n${timelineText(memory)}`);
    const ledger = ledgerText(memory.ledger, { forReply: true, sceneLabel: situationLabel(memory), hangulLabels: promptHangulLabels(memory), nicknames: memory });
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
        '',
        sections.join('\n\n'),
        '</story_memory>',
    ].join('\n');
}

