// ---------------------------------------------------------------- prompt rendering

function frameText(frame) {
    const f = { ...emptyFrame(), ...frame };
    const work = f.work.trim() || 'the original work';
    const parts = [];
    switch (f.mode) {
        case 'canon':
            parts.push(`This is fanfiction based on "${work}". Stay faithful to the original work: canon personalities, speech styles, relationships, world rules and backstory remain valid unless this story has explicitly changed them (see canon divergences).`);
            break;
        case 'au':
            parts.push(`This is an alternate-universe (AU) fanfiction based on "${work}". Characters keep their canon core personalities, speech styles and essential relationships, but the setting is replaced by the AU described below. Canon events and world details that conflict with the AU do not apply.`);
            if (f.au.trim()) parts.push(`AU setting:\n${f.au.trim()}`);
            break;
        case 'free':
            parts.push(`This is a free-form derivative work inspired by "${work}". Canon is only loose inspiration: anything established in this story overrides canon. Do not pull in canon events, characters or facts unless this story has introduced them.`);
            if (f.au.trim()) parts.push(`Setting:\n${f.au.trim()}`);
            break;
        default:
            if (f.au.trim()) parts.push(`Setting:\n${f.au.trim()}`);
            break;
    }
    const world = worldText(f);
    if (world) parts.push(world);
    const medium = MEDIUM_EN[storyMedium(f)];
    if (medium) parts.push(medium);
    if (f.characters.trim()) parts.push(`Character notes (written by the user):\n${f.characters.trim()}`);
    if (f.notes.trim()) parts.push(`Additional notes (written by the user):\n${f.notes.trim()}`);
    // Every task (summaries, checks, wiki, answers, the chat itself) should know this.
    const memory = getMemory(false);
    const narrator = memory ? ensembleCardName({ ...memory, frame: f }) : '';
    if (narrator) parts.push(`"${narrator}" is not a character: it is the narrator / game master that voices several characters. The people of the story are the characters named in the text.`);
    return parts.join('\n\n');
}

// ---------------------------------------------------------------- lorebook reference
// Reads the character, chat and chosen lorebooks so summaries, checks, the wiki and
// answers use the right names and world facts. Only entries relevant to the text are sent.

const loreCache = { at: 0, key: '', entries: [] };

function loreBookNames() {
    const s = getSettings();
    const c = ctx();
    const names = new Set((s.loreBooks || []).filter(Boolean));
    if (s.loreUseCharacter && c.characterId !== undefined && c.characterId !== null) {
        const world = c.characters?.[c.characterId]?.data?.extensions?.world;
        if (world) names.add(world);
    }
    if (s.loreUseChat && c.chatMetadata?.world_info) names.add(c.chatMetadata.world_info);
    return [...names];
}

async function loreEntries() {
    const s = getSettings();
    if (!s.loreEnabled || typeof ctx().loadWorldInfo !== 'function') return [];
    const names = loreBookNames();
    const key = names.slice().sort().join('|');
    if (key === loreCache.key && Date.now() - loreCache.at < 60000) return loreCache.entries;
    const entries = [];
    for (const name of names) {
        try {
            const data = await ctx().loadWorldInfo(name);
            for (const e of Object.values(data?.entries || {})) {
                const content = String(e?.content || '').trim();
                if (!content || e.disable) continue;
                entries.push({
                    book: name,
                    title: String(e.comment || '').trim(),
                    keys: [...(e.key || []), ...(e.keysecondary || [])].map(k => String(k).trim()).filter(Boolean),
                    content,
                    constant: !!e.constant,
                });
            }
        } catch (err) {
            console.warn(LOG_PREFIX, `lorebook "${name}" could not be read`, err);
        }
    }
    Object.assign(loreCache, { at: Date.now(), key, entries });
    return entries;
}

const KEY_REGEX_CACHE = new Map();

function keyRegex(key) {
    if (KEY_REGEX_CACHE.has(key)) return KEY_REGEX_CACHE.get(key);
    let re = null;
    const m = key.length <= 300 ? key.match(/^\/(.+)\/([a-z]*)$/) : null;
    if (m) {
        try { re = new RegExp(m[1], m[2].replace(/[gy]/g, '')); } catch { re = false; }
    }
    if (KEY_REGEX_CACHE.size > 5000) KEY_REGEX_CACHE.clear();
    KEY_REGEX_CACHE.set(key, re);
    return re;
}

function keyMatches(key, low, raw) {
    const re = keyRegex(key);
    if (re) return re.test(raw);
    if (re === false) return false;
    if (key.length >= 2) return low.includes(key.toLowerCase());
    // v2.8.30: a one-letter key (검, 龙) counts too, but a syllable only as a word of its own.
    return /[가-힣]/.test(key) ? loneSyllable(raw, key) : /[\u4E00-\u9FFF]/.test(key) && low.includes(key);
}

async function loreFor(text, budget = getSettings().loreTokenBudget) {
    const entries = await loreEntries();
    if (!entries.length || budget <= 0) return '';
    const raw = String(text || '');
    const low = raw.toLowerCase();
    const scored = [];
    let n = 0;
    for (const e of entries) {
        // Big simulation lorebooks have thousands of entries: let the page breathe.
        if (++n % 250 === 0) await sleep(0);
        const hits = e.keys.filter(k => keyMatches(k, low, raw)).length;
        if (!hits && !e.constant) continue;
        scored.push({ e, score: hits + (e.constant ? 0.5 : 0) });
    }
    scored.sort((a, b) => b.score - a.score);
    const out = [];
    let used = 0;
    for (const { e } of scored) {
        const line = `- ${e.title || e.keys[0] || 'entry'}: ${e.content.replace(/\s+/g, ' ')}`;
        const cost = estTokens(line);
        if (used + cost > budget) continue;
        out.push(line);
        used += cost;
    }
    return out.join('\n');
}

// ---------------------------------------------------------------- cast: characterization that must not drift
// Summaries are written in a neutral narrator voice, and once the original messages are
// hidden the model no longer sees how each character actually talks. The cast keeps, per
// character: a core personality sheet that summaries never rewrite, a speech description,
// story-driven growth with its cause, and verbatim sample lines checked against the source.

function emptyCastMember(name) {
    return { id: newId(), name: String(name || '').trim(), core: '', speech: '', growth: [], quotes: [], lockSpeech: false };
}

// v2.8.37: what a character did at one special moment used to be written down as how they are
// from now on. A change seen at one moment only is kept with once: true and is not sent to the
// AI; it becomes a change when a later part of the story shows it again.
const habits = (m) => (m?.growth || []).filter(g => g && !g.once);
const GROWTH_APART = 6; // messages between two moments that are not the same scene
const ONCE_MARK = '(한 번) ';

function trimGrowth(member) {
    const keep = new Set([...lastN(habits(member), 8), ...lastN(member.growth.filter(g => g.once), 6)]);
    member.growth = member.growth.filter(g => keep.has(g));
}

// The messages a model names as proof, kept only when they are in this part and not someone else's.
function growthSeen(member, seen, batch) {
    const named = new Set((JSON.stringify(seen ?? '').match(/\d+/g) || []).map(Number));
    const mine = new Set(memberNames(member).map(normName));
    const own = batch.lines.some(l => mine.has(normName(lineSpeaker(l))));
    const me = normName(ctx().name1 || '');
    return batch.lines.filter(l => {
        const who = normName(lineSpeaker(l));
        return named.has(Number((String(l).match(/^\[#(\d+)/) || [])[1] ?? -1)) && (own ? mine.has(who) : who !== me);
    }).map(l => Number(l.match(/^\[#(\d+)/)[1]));
}

function addGrowth(member, raw, batch) {
    let added = 0;
    for (const x of (Array.isArray(raw) ? raw : [raw]).slice(0, 3)) {
        const one = x && typeof x === 'object' ? x : { text: x };
        const text = clipAtBreak(typeof one.text === 'string' ? one.text.trim() : '', 300);
        const norm = normQuote(text);
        if (text.length < 6 || habits(member).some(g => normQuote(g.text) === norm)) continue;
        const at = growthSeen(member, one.seen, batch);
        const again = normQuote(typeof one.again === 'string' ? one.again : '');
        const before = member.growth.find(g => g.once && [norm, again].includes(normQuote(g.text)));
        // Summarizing the same part again is not seeing it again.
        const later = !!before && (before.at ?? -1) < batch.from;
        if (before && !later) continue;
        const lasting = later || (at.length > 1 && Math.max(...at) - Math.min(...at) >= GROWTH_APART);
        if (before) member.growth.splice(member.growth.indexOf(before), 1);
        member.growth.push({ text, at: batch.to, ...(lasting ? {} : { once: true }) });
        added++;
    }
    if (added) trimGrowth(member);
    return added;
}

const growthToText = (list) => (list || []).map(g => `${g.once ? ONCE_MARK : ''}${g.text}`).join('\n');

function textToGrowth(text, old, at) {
    const known = new Map((old || []).map(g => [g.text, g]));
    return String(text || '').split('\n').map(t => t.trim()).filter(Boolean).map(line => {
        const once = /^\(한 번\)/.test(line);
        const t = line.replace(/^\(한 번\)\s*/, '');
        const was = known.get(t);
        if (was && !!was.once === once) return was;
        const { once: _, ...rest } = was || { text: t, at };
        return { ...rest, ...(once ? { once: true } : {}), manual: true };
    }).filter(g => g.text);
}

// ｱﾘｱ = アリア, Ｅｌｅｎａ = Elena, 陳遠 = 陈远: width and script variants are one name.
function normName(name) {
    return toSimplified(String(name || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ''));
}

// Summaries written in English often romanize Korean names ("깡" -> "Kkang"), which used to
// create a second cast entry for the same character. Names in different scripts are treated as
// the same character when their romanized forms match loosely.
const RR_INITIAL = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const RR_VOWEL = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
const RR_FINAL = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'l', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];

function romanizeHangul(text) {
    let out = '';
    for (const ch of String(text)) {
        const c = ch.codePointAt(0) - 0xac00;
        if (c < 0 || c > 11171) { out += ch; continue; }
        out += RR_INITIAL[Math.floor(c / 588)] + RR_VOWEL[Math.floor((c % 588) / 28)] + RR_FINAL[c % 28];
    }
    return out;
}

const hasHangul = (t) => /[\uac00-\ud7a3]/.test(t);
const isLatinName = (t) => /[a-z]/i.test(t) && !/[^\x00-\x7f\u00c0-\u024f]/.test(t);

// Spelling-tolerant key. Romanizations of the same Korean name differ mostly in vowels
// (정우: Jeongu / Jungwoo, 서연: Seoyeon / Suhyun) and in g/k, d/t, b/p, j/ch, r/l and doubled
// letters, so the key is the consonant skeleton plus the number of vowel groups.
function looseNameKey(name) {
    const t = romanizeHangul(String(name || '').toLowerCase())
        .replace(/[^a-z]/g, '')
        .replace(/ng/g, 'N').replace(/ch/g, 'j').replace(/sh/g, 's')
        .replace(/[wy]/g, '').replace(/[gk]/g, 'k').replace(/[dt]/g, 't').replace(/[bp]/g, 'p').replace(/r/g, 'l')
        .replace(/(.)\1+/g, '$1');
    const vowels = (t.match(/[aeiou]+/g) || []).length;
    const skeleton = t.replace(/[aeiou]+/g, '');
    return skeleton ? `${skeleton}:${vowels}` : '';
}

// "Kkang (깡)" and "깡/Kkang" carry both spellings.
function nameParts(name) {
    const raw = String(name || '').trim();
    return [raw, ...raw.split(/[()（）/|,]/)].map(x => x.trim()).filter(Boolean);
}

function sameCharacterName(a, b) {
    for (const x of nameParts(a)) {
        for (const y of nameParts(b)) {
            if (normName(x) && normName(x) === normName(y)) return true;
            if (sameJapaneseName(x, y)) return true;
            const cross = (hasHangul(x) && isLatinName(y)) || (hasHangul(y) && isLatinName(x));
            if (!cross) continue;
            const kx = looseNameKey(x);
            if (kx && kx === looseNameKey(y)) return true;
        }
    }
    return false;
}

function memberNames(m) {
    return [m.name, ...(Array.isArray(m.aliases) ? m.aliases : [])];
}

function castFind(memory, name) {
    const n = normName(name);
    if (!n) return null;
    const exact = memory.cast.find(m => memberNames(m).some(x => normName(x) === n));
    if (exact) return exact;
    const loose = memory.cast.find(m => memberNames(m).some(x => sameCharacterName(x, name)));
    if (loose) {
        loose.aliases = [...new Set([...(loose.aliases || []), String(name).trim()])].slice(0, 8);
    }
    if (loose) return loose;
    const short = castFindByWord(memory.cast, name);
    if (short) short.aliases = [...new Set([...(short.aliases || []), String(name).trim()])].slice(0, 8);
    return short || castFindByHonorific(memory, name) || null;
}

// "Ben" is "Benedict \"Ben\" Harlow" and "Linden" is "Oskar Emil Linden": a one-word Latin
// name that is a word of exactly one cast member's longer name is that member. Summaries use the
// short name, so the card's full-name entry and a second one-word entry used to sit side by side.
function nameWords(name) {
    const t = String(name || '').trim();
    if (!isLatinName(t)) return [];
    return t.toLowerCase().split(/[\s"“”]+/).map(w => w.replace(/^['‘’]+|['‘’,.]+$/g, '')).filter(Boolean);
}

function castFindByWord(cast, name, skip = null) {
    const words = nameWords(name);
    if (words.length !== 1 || words[0].length < 3) return null;
    const hits = (cast || []).filter(m => m !== skip && memberNames(m).some(x => {
        const w = nameWords(x);
        return w.length > 1 && w.includes(words[0]);
    }));
    return hits.length === 1 ? hits[0] : null;
}

function castGet(memory, name) {
    let member = castFind(memory, name);
    if (!member) {
        member = emptyCastMember(name);
        memory.cast.push(member);
    }
    return member;
}

// Which spelling to show: the one the chat itself uses most (speaker names and recent text).
function preferredName(names) {
    const { chat, name2 } = ctx();
    const recent = (chat || []).slice(-150);
    const score = (n) => {
        const k = normName(n);
        let sc = normName(name2) === k ? 1000 : 0;
        for (const m of recent) {
            if (normName(m?.name) === k) sc += 5;
            else if (String(m?.mes || '').includes(n)) sc += 1;
        }
        return sc + (hasHangul(n) ? 0.5 : 0);
    };
    return [...names].sort((a, b) => score(b) - score(a))[0];
}

function mergeCastMembers(a, b) {
    const names = [...new Set([...memberNames(a), ...memberNames(b)].map(x => String(x).trim()).filter(Boolean))];
    a.name = preferredName(names);
    a.aliases = names.filter(x => x !== a.name).slice(0, 8);
    if ((b.core || '').length > (a.core || '').length && !a.lockCore) a.core = b.core;
    if (!a.lockSpeech && (b.lockSpeech || (b.speech || '').length > (a.speech || '').length)) a.speech = b.speech;
    a.lockSpeech = !!(a.lockSpeech || b.lockSpeech);
    const seen = new Set(a.quotes.map(q => normQuote(q.text)));
    for (const q of b.quotes || []) if (!seen.has(normQuote(q.text))) { a.quotes.push(q); seen.add(normQuote(q.text)); }
    const pinned = a.quotes.filter(q => q.pinned);
    const rest = a.quotes.filter(q => !q.pinned).sort((x, y) => (x.at ?? -1) - (y.at ?? -1));
    a.quotes = [...pinned, ...rest];
    trimQuotes(a);
    a.growth = [...(a.growth || []), ...(b.growth || [])].sort((x, y) => (x.at ?? -1) - (y.at ?? -1));
    trimGrowth(a);
    if (!a.self && b.self) a.self = b.self;
    const calls = [...(a.calls || [])];
    for (const c of b.calls || []) if (!calls.some(x => normName(x.to) === normName(c.to) && normName(x.term) === normName(c.term))) calls.push(c);
    if (calls.length) a.calls = calls;
    if (b.endings?.length) addEndings(a, b.endings.map(x => ({ end: x.end, n: x.n })));
    for (const lv of b.levels || []) if (!(a.levels || []).some(x => normName(x.to) === normName(lv.to))) (a.levels = a.levels || []).push(lv);
}

// Folds existing duplicates (same character under a Korean and a romanized name) into one.
function dedupeCast(memory) {
    let merged = 0;
    for (let i = 0; i < memory.cast.length; i++) {
        for (let j = memory.cast.length - 1; j > i; j--) {
            const a = memory.cast[i];
            const b = memory.cast[j];
            if (memberNames(a).some(x => memberNames(b).some(y => sameCharacterName(x, y)))) {
                mergeCastMembers(a, b);
                memory.cast.splice(j, 1);
                merged++;
            }
        }
    }
    for (let j = memory.cast.length - 1; j >= 0; j--) {
        const b = memory.cast[j];
        if (memberNames(b).some(n => nameWords(n).length > 1)) continue;
        const a = castFindByWord(memory.cast, b.name, b);
        if (!a) continue;
        mergeCastMembers(a, b);
        memory.cast.splice(j, 1);
        merged++;
    }
    return merged;
}

// ---- v2.8.26: one person under two scripts ("Su Qing" on the card, 소청 in the story)
// Spelling cannot tell that they are the same, so the model is asked, and only when somebody in
// the scene has no notes while a cast member written in another script is not in the scene.
const nameScript = (n) => (hasHangul(n) ? 'ko' : /[\u3040-\u30ff]/.test(n) ? 'ja' : /[\u3400-\u9fff]/.test(n) ? 'han' : isLatinName(n) ? 'latin' : '');

function unlinkedNames(memory) {
    const none = { names: [], cast: [] };
    if (!memory?.cast?.length) return none;
    const here = new Set(sceneNames(memory));
    const me = normName(ctx().name1 || '');
    const known = memory.cast.filter(m => m.core || m.speech);
    const names = String(memory.ledger.scene?.present || '').replace(/[(（][^()（）]*[)）]/g, ' ').split(/[,，、;；/&\n]/).map(x => x.trim())
        .filter(x => x && x.length <= 30 && nameScript(x) && normName(x) !== me && !known.some(m => memberNames(m).some(n => normName(n) === normName(x) || sameCharacterName(n, x))));
    if (!names.length) return none;
    const cast = known.filter(m => !memberNames(m).some(n => here.has(normName(n)) || normName(n) === me)
        && names.some(x => memberNames(m).every(n => nameScript(n) !== nameScript(x)))).map(m => m.name).slice(0, 30);
    return cast.length ? { names: names.slice(0, 6), cast } : none;
}

function unlinkedNote(memory, how) {
    const { names, cast } = unlinkedNames(memory);
    if (!names.length) return '';
    return `The scene names ${names.join(', ')} have no character notes, while the notes list these people in another script: ${cast.join(', ')}. When one of them is certainly the same person (the same name read in another language), ${how} Leave it out when you are not sure.`;
}

// Only a pair that unlinkedNames offered is joined, so a wrong answer cannot mix up two people
// who are both known.
function linkSpelling(memory, castName, other) {
    const { names, cast } = unlinkedNames(memory);
    const alias = names.find(x => normName(x) === normName(other));
    const name = cast.find(x => normName(x) === normName(castName));
    const member = name && memory.cast.find(m => m.name === name);
    if (!alias || !member || memberNames(member).some(n => nameScript(n) === nameScript(alias))) return false;
    member.aliases = [...new Set([...(member.aliases || []), alias])].slice(0, 10);
    dedupeCast(memory);
    return true;
}

function normQuote(text) {
    return String(text || '').toLowerCase().replace(/[\s"'`“”‘’「」『』《》〈〉()[\]{}…·.,!?~\-—–:;。、！？，＊*_]/g, '');
}

// v2.8.21: a voice sample taken from a reply that was then swiped away, edited or deleted stayed
// and was imitated as something the character said. A sample from the part not summarized yet is
// used only while its line is still in the chat; it is hidden, not removed, so swiping back brings
// it back. Its number can be a little off (the end of a summarized part, older deletions), so
// the messages around it are looked at too.
const quoteSource = new WeakMap(); // message -> its text ready for comparing

function messageHasQuote(m, norm) {
    if (!m?.mes) return false;
    let known = quoteSource.get(m);
    if (known?.mes !== m.mes) quoteSource.set(m, known = { mes: m.mes, norm: `${normQuote(m.mes)}\n${normQuote(stripMessage(m.mes))}` });
    return known.norm.includes(norm);
}

function quoteInChat(memory, q) {
    if (q.pinned || !(q.at > (memory.cursor ?? -1))) return true;
    const { chat } = ctx();
    const norm = normQuote(q.text);
    if (messageHasQuote(chat[q.at], norm)) return true;
    for (let i = Math.min(chat.length - 1, q.at + 20); i >= Math.max(0, q.at - 100); i--) if (messageHasQuote(chat[i], norm)) return true;
    return false;
}

function usableQuotes(memory, member) {
    return (member.quotes || []).filter(q => !hasBanned(q.text) && quoteInChat(memory, q));
}

// The lines to show: pinned ones first, then the newest. When only the newest are shown, a
// character who has slowly drifted is imitated in the drifted voice, so early ones can be mixed in.
function pickQuotes(list, n) {
    const free = list.filter(q => !q.pinned);
    if (getSettings().voiceEarly) {
        free.sort((a, b) => (a.at ?? -1) - (b.at ?? -1));
        const mixed = [];
        while (free.length) mixed.push(mixed.length % 2 ? free.pop() : free.shift());
        free.push(...mixed);
    } else free.reverse();
    return [...list.filter(q => q.pinned), ...free].slice(0, n);
}

// Too many lines: the oldest go, or with early lines on, the ones between the first and the newest.
function trimQuotes(member) {
    const { voiceKeep: keep, voiceEarly } = getSettings();
    while (member.quotes.length > keep) {
        const free = member.quotes.filter(q => !q.pinned);
        if (!free.length) break;
        if (voiceEarly) free.sort((a, b) => (a.at ?? -1) - (b.at ?? -1));
        const drop = free[voiceEarly ? Math.min(Math.floor(keep / 3), free.length - 1) : 0];
        member.quotes.splice(member.quotes.indexOf(drop), 1);
    }
}

// Once a stretch is summarized its replies are settled: samples no longer in it go for good.
function dropLostQuotes(memory, upTo) {
    for (const m of memory.cast || []) m.quotes = (m.quotes || []).filter(q => q.at > upTo || quoteInChat(memory, q));
}

// Keeps only quotes that really appear in the source text, so the model never imitates
// a line the character did not say.
function addQuotes(member, quotes, sourceText, at) {
    const source = normQuote(sourceText);
    let added = 0;
    for (const raw of (Array.isArray(quotes) ? quotes : []).slice(0, 4)) {
        const text = String(raw || '').trim().replace(/^["“「『]+|["”」』]+$/g, '').trim();
        const norm = normQuote(text);
        if (norm.length < 4 || text.length > 240 || !source.includes(norm)) continue;
        if (member.quotes.some(q => normQuote(q.text) === norm)) continue;
        member.quotes.push({ text, at, pinned: false });
        added++;
    }
    trimQuotes(member);
    return added;
}

function linesBy(lines, name) {
    const n = normName(name);
    const own = lines.filter(line => {
        const m = line.match(/^\[#\d+[^\]]*\]\s*([^:]+):/);
        return m && normName(m[1].replace(/\s*\((?:messenger|in-person scene)\)$/, '')) === n;
    });
    return own.length ? own : lines;
}

