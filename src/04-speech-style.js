// ---------------------------------------------------------------- names, endings and speech levels across languages
// Three things a Korean user writing about Japanese or Chinese characters runs into:
// 1. One person written three ways: さくら in the card, 사쿠라 in the chat, Sakura in an English
//    summary. And Japanese honorifics written in Hangul (린쨩, 미나상, 깡 군) are a name form,
//    not a new person.
// 2. A character's habitual sentence endings (~だぜ, ~でござる, ~냥, ~하오, ~吧) carry the voice
//    as much as the first-person word, and drift away in long chats.
// 3. Polite or casual speech toward each person (요 / 습니다 vs 반말, です・ます vs タメ口,
//    您 vs 你) and the moment it changes (말을 놓다) are story events.
// All of it is counted from the characters' own lines; nothing here calls the model.

// ---- 1. names across scripts
const KANA_TABLE = 'あa いi うu えe おo かka きki くku けke こko がga ぎgi ぐgu げge ごgo さsa しshi すsu せse そso ざza じji ずzu ぜze ぞzo たta ちchi つtsu てte とto だda ぢji づzu でde どdo なna にni ぬnu ねne のno はha ひhi ふfu へhe ほho ばba びbi ぶbu べbe ぼbo ぱpa ぴpi ぷpu ぺpe ぽpo まma みmi むmu めme もmo やya ゆyu よyo らra りri るru れre ろro わwa ゐi ゑe をo んn ゔvu';
let kanaMap = null;
const hasKana = (t) => /[ぁ-ヺ]/.test(t);

function kanaToRomaji(text) {
    if (!kanaMap) {
        kanaMap = new Map();
        for (const pair of KANA_TABLE.split(' ')) kanaMap.set(pair[0], pair.slice(1));
    }
    let out = '';
    let double = false;
    for (const raw of String(text || '')) {
        const code = raw.codePointAt(0);
        const ch = code >= 0x30A1 && code <= 0x30F6 ? String.fromCodePoint(code - 0x60) : raw;
        if (ch === 'っ') { double = true; continue; }
        if (ch === 'ー') { const v = out.match(/[aeiou]$/); if (v) out += v[0]; continue; }
        const small = { 'ゃ': 'a', 'ゅ': 'u', 'ょ': 'o' }[ch];
        if (small && /i$/.test(out)) {
            out = /(sh|ch|j)i$/.test(out) ? out.slice(0, -1) + small : out.slice(0, -1) + 'y' + small;
            continue;
        }
        const smallVowel = { 'ぁ': 'a', 'ぃ': 'i', 'ぅ': 'u', 'ぇ': 'e', 'ぉ': 'o' }[ch];
        if (smallVowel && /[aeiou]$/.test(out)) { out = out.slice(0, -1) + smallVowel; continue; }
        const r = kanaMap.get(ch);
        if (r === undefined) { out += raw; double = false; continue; }
        out += double && /^[a-z]/.test(r) && !/^[aeiou]/.test(r) ? r[0] + r : r;
        double = false;
    }
    return out;
}

// Hangul spellings of Japanese sounds that the Korean romanization writes differently.
const HANGUL_JA = { '츠': 'tsu', '쓰': 'tsu', '쯔': 'tsu', '즈': 'zu', '시': 'shi', '치': 'chi', '지': 'ji', '후': 'fu', '샤': 'sha', '슈': 'shu', '쇼': 'sho', '챠': 'cha', '츄': 'chu', '쵸': 'cho', '쟈': 'ja', '쥬': 'ju', '죠': 'jo' };

// A key for comparing a Japanese name in kana, Hangul and romaji: さくら = 사쿠라 = Sakura,
// つばさ = 츠바사 = Tsubasa, りょう = 료 = Ryou. Voiced and unvoiced stops are merged (Korean
// writes か as 가 or 카) and long vowels are shortened.
function jaNameKey(name) {
    let t = String(name || '').normalize('NFKC').toLowerCase();
    t = [...t].map(ch => HANGUL_JA[ch] || ch).join('');
    t = romanizeHangul(kanaToRomaji(t)).replace(/[^a-z]/g, '');
    t = t.replace(/eu/g, 'u').replace(/eo/g, 'o').replace(/ae/g, 'e').replace(/wo/g, 'o')
        .replace(/shi/g, 'si').replace(/chi/g, 'ti').replace(/tsu/g, 'tu').replace(/fu/g, 'hu')
        .replace(/sh/g, 's').replace(/ch/g, 't').replace(/ts/g, 't').replace(/j/g, 'z').replace(/v/g, 'b')
        .replace(/[gk]/g, 'k').replace(/[dt]/g, 't').replace(/[bp]/g, 'p').replace(/l/g, 'r')
        .replace(/ng/g, 'n').replace(/m(?=[pb])/g, 'n')
        .replace(/ou/g, 'o').replace(/ei/g, 'e').replace(/([aeiou])\1+/g, '$1')
        .replace(/([^aeiou])\1+/g, '$1');
    return t.length >= 3 ? t : '';
}

function sameJapaneseName(a, b) {
    const x = String(a || '');
    const y = String(b || '');
    if (!(hasKana(x) || hasKana(y) || (hasHangul(x) && isLatinName(y)) || (hasHangul(y) && isLatinName(x)))) return false;
    if (/[一-鿿]/.test(x + y)) return false;
    const kx = jaNameKey(x);
    return !!kx && kx === jaNameKey(y);
}

// Japanese honorifics written in Hangul, and Korean ones: 린쨩, 미나상, 깡 군, 사쿠라 센빠이, 린 씨.
// Only taken off when what is left is someone already known.
const HANGUL_HONORIFIC_RE = /\s*(?:쨩|짱|찡|상|사마|군|쿤|센빠이|센파이|센세|선배님?|선생님?|씨|님|양|공|경|오빠|언니|누나|형)$/;

function castFindByHonorific(memory, name) {
    const raw = String(name || '').trim();
    if (!hasHangul(raw)) return null;
    const bare = raw.replace(HANGUL_HONORIFIC_RE, '').trim();
    if (!bare || bare === raw) return null;
    const n = normName(bare);
    return (memory.cast || []).find(m => memberNames(m).some(x => normName(x) === n || sameJapaneseName(x, bare))) || null;
}

// ---- 2 and 3. what a character says, one quote at a time, with who it is said to
function speechLang(text) {
    if (/[가-힯]/.test(text)) return 'ko';
    if (/[ぁ-ヺ]/.test(text)) return 'ja';
    if (/[一-鿿]/.test(text)) return 'zh';
    return '';
}

function quoteUnits(body) {
    const out = [];
    QUOTE_RE.lastIndex = 0;
    let q;
    while ((q = QUOTE_RE.exec(body))) out.push({ text: q[1] || q[2] || q[3] || q[4] || q[5] || q[6], index: q.index, end: q.index + q[0].length });
    return out;
}

// [{ text, to }] for one character in this stretch. "to" is the person named as the one spoken
// to in the quote, or the user's character in a one-on-one chat, or '' when unknown.
function speechUnitsOf(memory, lines, member, { ensemble = false, toUser = false } = {}) {
    const { name1 } = ctx();
    const names = [...new Set([name1, ...(memory.cast || []).flatMap(memberNames)].filter(Boolean))].sort((a, b) => b.length - a.length);
    const mine = new Set(memberNames(member).map(normName));
    const listener = (text) => names.find(n => !mine.has(normName(n)) && vocativeIn(text, n)) || (toUser ? name1 : '');
    const units = [];
    for (const line of lines) {
        if (ensemble || !mine.has(normName(lineSpeaker(line)))) continue;
        const body = speechBody(lineBody(line));
        const at = Number((String(line).match(/^\[#(\d+)/) || [])[1] ?? -1);
        const qs = quoteUnits(body);
        // No quotes: a chat-style reply is all speech, minus its status lines.
        const plain = body.split('\n').filter(l => !(/[:：]/.test(l) && isStatusValue(l.split(/[:：]/).slice(1).join(':'))) && !/^\s*[\[【〔].*[\]】〕]\s*$/.test(l)).join('\n');
        for (const t of qs.length ? qs.map(x => x.text) : [plain]) units.push({ text: t, to: listener(t), at });
    }
    if (ensemble) {
        for (const l of quoteAttribution(lines, names)) {
            for (const x of l.items) if (x.who && mine.has(normName(x.who))) units.push({ text: x.text, to: listener(x.text), at: l.at });
        }
    }
    return units;
}

// ---- 2. sentence endings
// Endings nearly everyone uses say nothing about a character; what is left is the voice:
// ~냥, ~하오, ~구먼, ~노라, ~당께 / ~だぜ, ~でござる, ~ですわ, ~のじゃ, ~っす / ~喵, ~嘛, ~哒, ~罢了.
const COMMON_ENDINGS = {
    ko: new Set(['다', '요', '어', '아', '야', '지', '네', '니', '까', '고', '게', '해', '냐', '죠', '걸', '데', '래', '자', '라', '나', '가', '서', '면', '는데', '어요', '아요', '해요', '했어', '했다', '니다', '습니다', '세요', '거야', '이야', '잖아', '할게', '없어', '있어', '했지', '이다', '한다', '는다', '줘', '돼', '거든', '구나', '군', '네요', '죠', '래요', '나요', '가요', '까요', '이에요', '예요', '에요', '거예요', '어서', '는', '을', '를', '이', '은', '도', '만', '에', '로', '와', '과', '의']),
    ja: new Set(['た', 'だ', 'る', 'い', 'ね', 'よ', 'か', 'の', 'す', 'う', 'て', 'で', 'な', 'に', 'は', 'を', 'が', 'も', 'と', 'ます', 'です', 'よね', 'だよ', 'かな', 'ない', 'った', 'てる', 'だね', 'のよ', 'した', 'ました', 'ません', 'でした', 'ですか', 'ますか', 'たい', 'から', 'けど', 'って', 'ている', 'てた', 'んだ', 'のか', 'かい', 'しい', 'さい', 'ださい', 'ください', 'よう', 'ろう', 'だろう', 'でしょう', 'ましょう', 'ている', 'ちゃう', 'だった', 'じゃない', 'ないか', 'なの', 'なんだ', 'るの', 'いる', 'ある', 'する', 'なる', 'くる', 'れる', 'せる']),
    zh: new Set(['了', '的', '吗', '嗎', '呢', '啊', '吧', '是', '我', '你', '他', '她', '么', '麼', '好', '人', '去', '来', '來', '说', '說', '在', '有', '不', '看', '个', '個', '要', '会', '會', '对', '對']),
};

function sentenceEndings(text, lang) {
    const out = [];
    const sentences = String(text || '').split(/[.!?。！？…~～♡♥☆★\n"“”「」『』()（）]+/).map(s => s.trim()).filter(Boolean);
    for (const s of sentences) {
        const tail = s.replace(/[\s,，、ㅋㅎㅠㅜ^;:\-—*]+$/u, '');
        let word = '';
        if (lang === 'ko') word = (tail.match(/[가-힯]+$/) || [''])[0];
        else if (lang === 'ja') word = (tail.match(/[ぁ-ヺー]+$/) || [''])[0];
        else if (lang === 'zh') word = (tail.match(/[一-鿿]+$/) || [''])[0];
        if (!word) continue;
        const max = lang === 'ja' ? 4 : lang === 'zh' ? 2 : 3;
        // Every suffix length, with what comes before it: an ending is a suffix that follows
        // different words (가자냥, 먹었다냥), a word is one that does not.
        // Korean words end in their stem, so the whole word is never an ending; a Japanese or
        // Chinese tail can be one on its own (、だぜ).
        const limit = Math.max(1, Math.min(max, lang === 'ko' ? word.length - 1 : word.length));
        for (let n = 1; n <= limit; n++) {
            out.push({ end: word.slice(-n), before: word.slice(Math.max(0, word.length - n - 2), word.length - n) });
        }
    }
    return out;
}

function endingsFromUnits(units) {
    const byLang = new Map();
    for (const u of units) {
        const lang = speechLang(u.text);
        if (!lang) continue;
        for (const e of sentenceEndings(u.text, lang)) {
            const k = `${lang}\u0000${e.end}`;
            if (!byLang.has(k)) byLang.set(k, { lang, end: e.end, n: 0, before: new Set() });
            const x = byLang.get(k);
            x.n++;
            x.before.add(e.before);
        }
    }
    const found = [...byLang.values()].filter(x => x.n >= 2 && x.before.size >= 2 && !COMMON_ENDINGS[x.lang].has(x.end));
    // A longer ending that covers almost every use of a shorter one replaces it (だぜ over ぜ).
    return found.filter(x => !found.some(y => y !== x && y.lang === x.lang && y.end.length > x.end.length && y.end.endsWith(x.end) && y.n >= x.n * 0.7))
        .map(x => ({ end: x.end, n: x.n }));
}

function addEndings(member, found) {
    if (!found.length || member.lockSpeech) return 0;
    const list = Array.isArray(member.endings) ? member.endings : [];
    let added = 0;
    for (const f of found) {
        const same = list.find(x => x.end === f.end);
        if (same) same.n += f.n;
        else { list.push({ end: f.end, n: f.n }); added++; }
    }
    // Old habits fade: halve the counts when they grow large, drop what falls to nothing.
    const total = list.reduce((s, x) => s + x.n, 0);
    if (total > 200) for (const x of list) x.n = Math.floor(x.n / 2);
    member.endings = list.filter(x => x.n > 0 || x.manual).sort((a, b) => (Number(!!b.manual) - Number(!!a.manual)) || b.n - a.n).slice(0, 8);
    return added;
}

function endingsShown(member) {
    return (member.endings || []).filter(x => x.manual || x.n >= 3).slice(0, 4).map(x => x.end);
}

// ---- 3. polite or casual speech toward each person
const KO_POLITE_RE = /(?:요|니다|니까|세요|죠|시오|소서|옵니다|십시오|습죠)$/;
const KO_CASUAL_RE = /(?:다|어|아|야|지|냐|니|자|라|래|게|네|걸|까|군|구나|거든|잖아|해|돼|줘|마|봐|와|가|냥)$/;
const JA_POLITE_RE = /(?:です|ます|でした|ました|ません|ください|ましょう|でしょう|ございます|ござる|ませ|でございます)(?:か|ね|よ|わ|の)?$/;
const JA_CASUAL_RE = /(?:だ|よ|ね|ぞ|ぜ|さ|な|か|の|る|た|い|う|ろ|れ|じゃん|じゃ|って|わ|もん)$/;

// 고마워, 해, 줘, 봐, 가: a verb ending in a bare -아/-어 vowel with no final consonant.
function koContracted(t) {
    const word = (t.match(/[\uAC00-\uD7AF]+$/) || [''])[0];
    if (word.length < 2) return false;
    const c = word.codePointAt(word.length - 1) - 0xAC00;
    return c % 28 === 0 && [0, 1, 4, 6, 9, 10, 14].includes(Math.floor((c % 588) / 28));
}

function speechLevel(text) {
    const lang = speechLang(text);
    let p = 0;
    let c = 0;
    if (lang === 'zh') {
        p = (text.match(/您/g) || []).length;
        c = (text.match(/你/g) || []).length;
    } else if (lang === 'ko' || lang === 'ja') {
        for (const s of String(text).split(/[.!?。！？…~～\n]+/)) {
            const t = s.replace(/[\s,，、ㅋㅎㅠㅜ♡♥^]+$/u, '');
            if (!t) continue;
            if (lang === 'ko' ? KO_POLITE_RE.test(t) : JA_POLITE_RE.test(t)) p++;
            else if (lang === 'ko' ? KO_CASUAL_RE.test(t) || koContracted(t) : JA_CASUAL_RE.test(t)) c++;
        }
    }
    if (p > c) return 'polite';
    if (c > p) return 'casual';
    return '';
}

const LEVEL_KO = { polite: '존댓말', casual: '반말' };

const levelOf = (p, c) => (p >= c * 2 && p > 0 ? 'polite' : c >= p * 2 && c > 0 ? 'casual' : '');

// One summarized stretch can hold the moment someone drops formality (a status window in every
// reply makes stretches long), so the lines toward each person are read in order and split
// where the level changes: polite before, casual after, each side clear on its own.
function levelRun(seq) {
    const total = { polite: 0, casual: 0 };
    for (const x of seq) total[x.lv]++;
    let best = null;
    const left = { polite: 0, casual: 0 };
    for (let i = 0; i < seq.length - 1; i++) {
        left[seq[i].lv]++;
        if (seq[i].at === seq[i + 1].at) continue;
        const a = levelOf(left.polite, left.casual);
        const b = levelOf(total.polite - left.polite, total.casual - left.casual);
        const n = i + 1;
        if (a && b && a !== b && n >= 2 && seq.length - n >= 2) {
            const clean = (a === 'polite' ? left.polite : left.casual) + (b === 'polite' ? total.polite - left.polite : total.casual - left.casual);
            if (!best || clean > best.clean) best = { from: a, to: b, at: seq[i + 1].at, clean };
        }
    }
    return { all: levelOf(total.polite, total.casual), split: best, n: seq.length };
}

function updateLevels(memory, member, units, batch, episodeId) {
    if (member.lockSpeech) return 0;
    const byTo = new Map();
    for (const u of units) {
        if (!u.to) continue;
        const lv = speechLevel(u.text);
        if (!lv) continue;
        const k = normName(u.to);
        if (!byTo.has(k)) byTo.set(k, { to: u.to, seq: [] });
        byTo.get(k).seq.push({ lv, at: u.at ?? -1 });
    }
    let changed = 0;
    member.levels = Array.isArray(member.levels) ? member.levels : [];
    const shift = (rec, now, at) => {
        memory.shifts = memory.shifts || [];
        memory.shifts.push({ id: newId(), kind: 'change', who: member.name, toward: rec.to, before: LEVEL_KO[rec.level], after: LEVEL_KO[now], why: '말씨', start: at >= 0 ? at : batch.from, end: batch.to, episodeId });
        rec.level = now;
        rec.since = at >= 0 ? at : batch.from;
        changed++;
    };
    for (const [k, t] of byTo) {
        if (t.seq.length < 2) continue;
        t.seq.sort((x, y) => x.at - y.at);
        const run = levelRun(t.seq);
        const first = run.split ? run.split.from : run.all;
        const last = run.split ? run.split.to : run.all;
        if (!last) continue;
        let rec = member.levels.find(x => normName(x.to) === k);
        if (!rec) {
            rec = { to: t.to, level: first || last, since: batch.from, n: run.n };
            member.levels.push(rec);
            changed++;
        } else {
            rec.n = (rec.n || 0) + run.n;
        }
        if (rec.manual) continue;
        if (run.split && rec.level === run.split.from) shift(rec, run.split.to, run.split.at);
        else if (rec.level !== last) shift(rec, last, run.split ? run.split.at : batch.from);
    }
    return changed;
}

function speechStylePass(memory, member, units, batch, episodeId = '') {
    if (!units.length || member.lockSpeech) return 0;
    return addEndings(member, endingsFromUnits(units)) + updateLevels(memory, member, units, batch, episodeId);
}

// For the note to the model: "usual sentence endings ~だぜ, ~じゃねえ" and the level per person.
function speechStyleLine(member, { names = null } = {}) {
    const parts = [];
    const ends = endingsShown(member);
    if (ends.length) parts.push(`usual sentence endings ${ends.map(e => `"~${e}"`).join(', ')}`);
    const lv = (member.levels || []).filter(x => !names || names.has(normName(x.to)));
    if (lv.length) parts.push(lv.slice(0, 4).map(x => `${x.level === 'polite' ? 'polite' : 'casual'} speech to ${x.to}`).join(', '));
    return parts.join('; ');
}

function endingsToText(member) {
    return (member.endings || []).filter(x => x.manual || x.n >= 3).map(x => x.end).join(', ');
}

function textToEndings(text, old = []) {
    const words = String(text || '').split(/[,，、\n]/).map(x => x.replace(/^[\s~～]+|\s+$/g, '')).filter(x => x && x.length <= 8).slice(0, 6);
    return words.map(end => ({ end, n: (old.find(x => x.end === end)?.n) || 3, manual: true }));
}

function levelsToText(member) {
    return (member.levels || []).map(x => `${x.to}: ${LEVEL_KO[x.level]}`).join('\n');
}

function textToLevels(text, old = []) {
    const out = [];
    for (const line of String(text || '').split('\n')) {
        const m = line.match(/^\s*(.+?)\s*[:：]\s*(존댓말|반말|polite|casual)\s*$/i);
        if (!m) continue;
        const level = /존댓말|polite/i.test(m[2]) ? 'polite' : 'casual';
        const prev = old.find(x => normName(x.to) === normName(m[1]));
        out.push({ ...(prev || {}), to: m[1], level, manual: !prev || prev.level !== level || !!prev.manual });
    }
    return out;
}

// ---- kanji names and their readings
// 桜 is read さくら, but nothing in the characters says so, and a full kanji dictionary is
// several megabytes. Japanese text often shows the reading itself (furigana): 桜(さくら),
// 桜《さくら》, |桜《さくら》, <ruby>桜<rt>さくら</rt></ruby>. Those pairs are collected from the
// chat and the character card, and a person's kanji name gets its reading as another spelling,
// so 사쿠라 and Sakura find 桜.
const RUBY_RES = [
    /\|?([\u4E00-\u9FFF々〆ヶ]{1,6})[（(《]([\u3041-\u3096\u30A1-\u30FAー・ ]{1,16})[）)》]/g,
    /<ruby>\s*([\u4E00-\u9FFF々〆ヶ]{1,6})\s*(?:<rp>[^<]*<\/rp>)?\s*<rt>([\u3041-\u3096\u30A1-\u30FAー・ ]{1,16})<\/rt>/g,
];

function harvestReadings(text) {
    const out = [];
    for (const re of RUBY_RES) {
        re.lastIndex = 0;
        for (const m of String(text || '').matchAll(re)) out.push([m[1], m[2].replace(/[・ ]/g, '')]);
    }
    return out;
}

function cardReadingText() {
    const c = ctx();
    const ch = c.characters?.[c.characterId];
    return ch ? [ch.name, ch.description, ch.personality, ch.scenario, ch.first_mes].filter(Boolean).join('\n') : '';
}

function learnReadings(memory, text) {
    const pairs = harvestReadings(`${text || ''}\n${cardReadingText()}`);
    if (!pairs.length) return 0;
    memory.readings = memory.readings && typeof memory.readings === 'object' ? memory.readings : {};
    let changed = 0;
    for (const [kanji, kana] of pairs) {
        if (memory.readings[kanji] === kana) continue;
        memory.readings[kanji] = kana;
        changed++;
    }
    const keys = Object.keys(memory.readings);
    if (keys.length > 300) for (const k of keys.slice(0, keys.length - 300)) delete memory.readings[k];
    return changed + applyReadings(memory);
}

// "佐藤 健" is read from its parts when only the parts were shown: 佐藤(さとう) 健(けん).
function nameReading(memory, name) {
    const r = memory.readings || {};
    if (r[name]) return r[name];
    const parts = String(name).split(/[\s・]+/).filter(Boolean);
    if (parts.length > 1 && parts.every(p => r[p])) return parts.map(p => r[p]).join(' ');
    return '';
}

function applyReadings(memory) {
    let changed = 0;
    for (const m of memory.cast || []) {
        for (const n of memberNames(m)) {
            if (!/[\u4E00-\u9FFF]/.test(n || '')) continue;
            const reading = nameReading(memory, n);
            if (!reading || memberNames(m).some(x => normName(x) === normName(reading))) continue;
            m.aliases = [...new Set([...(m.aliases || []), reading])].slice(0, 10);
            changed++;
        }
    }
    return changed;
}
