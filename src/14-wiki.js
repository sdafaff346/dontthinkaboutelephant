// ---------------------------------------------------------------- wiki

// 2.5.1: one person used to become two or three pages when the notes named them in different
// scripts (하나 / Hana / ハナ), because pages were keyed by the exact lower-cased name. Names are
// now gathered the way the cast is (same cast member, or the same name across scripts), the
// remaining people are checked once by the model, and saved pages are matched by every name.

// The cast member a name belongs to, without changing the cast (castFind adds aliases).
function wikiCastMember(memory, name) {
    const n = normName(name);
    if (!n) return null;
    const cast = memory.cast || [];
    return cast.find(m => memberNames(m).some(x => normName(x) === n))
        || cast.find(m => memberNames(m).some(x => sameCharacterName(x, name)))
        || castFindByHonorific(memory, name)
        || null;
}

// 린, 진, 花: one-syllable names are common in Korean, Japanese and Chinese.
const WIKI_ONE_CHAR_NAME = /^[぀-ヿ㐀-鿿가-힣]$/;

function wikiEntityName(memory, ent) {
    const member = ent.castId ? (memory.cast || []).find(m => m.id === ent.castId) : null;
    return member?.name || preferredName(ent.names);
}

function wikiFinishEntity(memory, ent) {
    ent.name = wikiEntityName(memory, ent);
    ent.aliases = ent.names.filter(x => normName(x) !== normName(ent.name));
    return ent;
}

function collectEntities(memory) {
    const list = [];
    const add = (name, type, weight) => {
        const clean = String(name || '').trim();
        const person = type === 'character';
        if (clean.length > 40 || !clean) return;
        if (clean.length < 2 && !(person && WIKI_ONE_CHAR_NAME.test(clean))) return;
        const n = normName(clean);
        let ent = list.find(e => e.names.some(x => normName(x) === n));
        const member = person ? wikiCastMember(memory, clean) : null;
        if (!ent && member) ent = list.find(e => e.castId === member.id);
        if (!ent && person) ent = list.find(e => (e.type === 'character' || e.type === 'term') && !e.castId && e.names.some(x => sameCharacterName(x, clean)));
        if (!ent) {
            ent = { name: clean, type, score: 0, names: [], castId: member?.id || '' };
            if (member) ent.names.push(...memberNames(member).map(x => String(x || '').trim()).filter(Boolean));
            list.push(ent);
        }
        if (member && !ent.castId) ent.castId = member.id;
        if (!ent.names.some(x => normName(x) === n)) ent.names.push(clean);
        ent.score += weight;
        if (ent.type === 'term' && type !== 'term') ent.type = type;
    };
    for (const e of memory.ledger.entries) {
        if (e.cat === 'character') add(e.key, 'character', 6);
        else if (e.cat === 'item') add(e.key, 'item', 4);
        else if (e.cat === 'relation') e.key.split(/\s*(?:->|→|➡|<->|↔|\/|,)\s*/).forEach(n => add(n, 'character', 2));
        else if (e.cat === 'fact' && e.key.length <= 24) add(e.key, 'term', 1);
    }
    for (const ev of memory.events) {
        (ev.characters || []).forEach(n => add(n, 'character', 1));
        if (ev.place) add(ev.place, 'place', 1);
        (ev.items || []).forEach(n => add(n, 'item', 1));
    }
    if (memory.ledger.scene.place) add(memory.ledger.scene.place, 'place', 2);
    // A named fact (a treaty, a rule of magic) counted once was never enough for a page of its own:
    // it gets one when the story itself uses the word.
    for (const e of list) {
        if (e.type !== 'term' || e.score >= 2) continue;
        const has = wikiNameMatcher(e.names, false);
        if (memory.events.some(ev => has(ev.text)) || memory.timeline.some(n => has(n.text))) e.score++;
    }
    return list.filter(e => e.score >= 2).sort((a, b) => b.score - a.score).slice(0, getSettings().wikiMaxPages)
        .map(e => wikiFinishEntity(memory, e));
}

// ---------------------------------------------------------------- notes for one page

// Whether a text names someone. "Rin" is not in "during" or "spring", and 하나 is not in 하나도
// ("not even one"): names need a word edge in scripts that have one.
const WIKI_AFTER_NAME = '은는이가을를의에와과도만께한야아랑씨님군양보처까부로으라였';
function wikiNameMatcher(names, person) {
    const parts = [];
    for (const raw of names || []) {
        const n = String(raw || '').trim();
        if (n.length < 2) continue;
        const x = escRe(n);
        if (!/[^\p{Script=Latin}\p{N}\p{P}\s]/u.test(n)) parts.push(`(?<![\\p{Script=Latin}\\p{N}])${x}(?![\\p{Script=Latin}\\p{N}])`);
        else if (person && /^[가-힣\s]+$/.test(n)) parts.push(n === '하나' ? `(?<![가-힣])${x}(?!도)(?=[${WIKI_AFTER_NAME}]|[^가-힣]|$)` : n.length === 2 ? `(?<![가-힣])${x}(?=[${WIKI_AFTER_NAME}]|[^가-힣]|$)` : `(?<![가-힣])${x}`);
        else parts.push(x);
    }
    if (!parts.length) return () => false;
    const re = new RegExp(parts.join('|'), 'iu');
    return (text) => re.test(String(text || ''));
}

const WIKI_NOTE_CHARS = 9000; // notes for one page
const WIKI_REF_RE = /\s*\[\s*n\d+(?:\s*[,，、]\s*n\d+)*\s*\]/gi;
const WIKI_TOKEN_RE = /\s*⟦([^⟧]*)⟧/g;

// The first, the latest and the weightiest, back in story order: a page needs how it began,
// what mattered and how things stand now. (It used to be only the weightiest events and the
// oldest four summaries, so "current status" was about the start of the story.)
function wikiPick(list, max, latest, weight = () => 0) {
    if (list.length <= max) return list;
    const keep = new Set([list[0], ...list.slice(-latest)]);
    for (const x of [...list].sort((a, b) => weight(b) - weight(a))) {
        if (keep.size >= max) break;
        keep.add(x);
    }
    return list.filter(x => keep.has(x));
}

// The sentences of a long text that name the entry, each with the one after it.
function wikiPassages(text, has, max) {
    const all = splitSentences(text);
    const want = new Set();
    all.forEach((s, i) => { if (has(s)) { want.add(i); want.add(i + 1); } });
    const picked = all.filter((_, i) => want.has(i)).join(' ');
    return clipAtBreak(picked || String(text || ''), max);
}

// Everything the memory knows about one entry. Each dated note gets a number (n1, n2, …) the page
// can point at; refs maps it to the note's own id, so a page still points at the right messages
// after messages before them are deleted.
function wikiNotes(memory, ent) {
    const names = (ent.names?.length ? ent.names : [ent.name]).map(x => String(x || '').trim()).filter(Boolean);
    const person = ent.type === 'character';
    const named = wikiNameMatcher(names, person);
    const norm = new Set(names.map(normName));
    const isName = (x) => norm.has(normName(x)) || (person && names.some(n => sameCharacterName(n, x)));
    const keyed = (e) => String(e.key || '').split(/\s*(?:->|→|➡|<->|↔|\/|,)\s*/).some(isName);
    const refs = {};
    let n = 0;
    const ref = (id) => { refs[`n${++n}`] = id; return `[n${n}]`; };
    const when = (x) => `${rangeLabel(x.from ?? -2, x.to ?? -2)}${x.when ? `; in-story ${x.when}` : ''}`;
    const out = [];
    let used = 0;
    const block = (title, lines) => {
        const kept = [];
        for (const line of lines) {
            if (used + line.length > WIKI_NOTE_CHARS) break;
            used += line.length;
            kept.push(line);
        }
        if (kept.length) out.push(`${title}:\n${kept.join('\n')}`);
    };

    if (person) {
        const member = (ent.castId && (memory.cast || []).find(m => m.id === ent.castId)) || wikiCastMember(memory, ent.name);
        if (member) block('Character sheet', [
            member.core && `- Personality and background (constant): ${clipAtBreak(member.core.replace(/\n+/g, ' / '), 1500)}`,
            member.speech && `- Speech: ${clipAtBreak(member.speech.replace(/\n+/g, ' / '), 300)}`,
            ...(member.growth || []).slice(-6).map(g => `- Development: ${g.text}`),
        ].filter(Boolean));
    }

    const facts = memory.ledger.entries.map((e, i) => ({ e, own: keyed(e) || named(e.key), at: e.updatedAt ?? i })).filter(x => x.own || named(x.e.value));
    facts.sort((a, b) => (b.own - a.own) || ((a.e.status === 'closed') - (b.e.status === 'closed')) || (b.at - a.at));
    block('Ledger (current facts)', facts.slice(0, 24).map(({ e }) => `- [${CATEGORY_EN[e.cat] || e.cat}${e.status === 'closed' ? ', over' : ''}] ${e.key}: ${e.value}${e.knownBy?.length ? ` (known only by ${e.knownBy.join(', ')})` : ''}`));

    const events = memory.events.filter(e => {
        const people = e.characters || [];
        if (person && people.length) return people.some(isName);
        return (e.items || []).some(isName) || isName(e.place) || named([e.text, ...people, e.place, ...(e.items || [])].join(' '));
    });
    const place = (x) => (Number.isInteger(x.from) ? x.from : -2);
    events.sort((a, b) => place(a) - place(b));
    const eventLines = wikiPick(events, 30, 8, e => e.importance || 0).map(e => `- ${ref(e.id)} (${when(e)}) ${e.text}`);

    const changes = person ? (memory.shifts || []).filter(x => isName(x.who) || isName(x.toward)).slice(-8)
        .map(x => `- ${x.who}${x.toward ? ` → ${x.toward}` : ''}: ${x.before || '?'} → ${x.after || '?'}${x.why ? ` (${x.why})` : ''} (${rangeLabel(x.start ?? -2, x.end ?? -2)})`) : [];
    block('Changes (oldest first)', changes);
    block('Open threads', (memory.hooks || []).filter(h => h.status !== 'resolved' && named(h.text)).slice(-5).map(h => `- ${h.text}`));
    // The newest events must not be the ones a full page of notes cuts off.
    const room = Math.max(1500, WIKI_NOTE_CHARS - used - 2400);
    let size = 0;
    const fits = new Set([...eventLines].reverse().filter(l => (size += l.length) <= room));
    block('Events (oldest first)', eventLines.filter(l => fits.has(l)));

    const nodes = memory.timeline.filter(x => named(x.title) || named(x.text));
    block('Story summaries that mention it (oldest first)', wikiPick(nodes, 8, 4, x => x.importance || 0)
        .map(x => `- ${ref(x.id)} (${when(x)}) ${x.title}: ${wikiPassages(x.text, named, 380)}`));
    if (memory.saga?.text && named(memory.saga.text)) block('Story so far', [wikiPassages(memory.saga.text, named, 700)]);

    const first = [...events, ...nodes].filter(x => Number.isInteger(x.from)).sort((a, b) => a.from - b.from)[0];
    const text = out.join('\n');
    return { text, refs, first: first?.id || '', sig: hashString(`w2|${ent.type}|${names.map(normName).sort().join('|')}|${text}`) };
}

function entityContext(memory, ent) {
    return wikiNotes(memory, ent).text;
}

// A one-line clue per person so the model judges identity from what they did, not the
// spelling alone (names in different scripts are otherwise judged "different people").
function wikiPersonClue(memory, ent) {
    const isName = (x) => ent.names.some(n => normName(n) === normName(x) || sameCharacterName(n, x));
    const led = memory.ledger.entries.find(e => (e.cat === 'character' || e.cat === 'relation') && String(e.key || '').split(/\s*(?:->|→|➡|<->|↔|\/|,)\s*/).some(isName));
    const ev = [...memory.events].filter(e => (e.characters || []).some(isName)).sort((a, b) => (b.importance || 0) - (a.importance || 0))[0];
    return [led && `${led.key}: ${led.value}`, ev?.text].filter(Boolean).map(t => String(t).slice(0, 140)).join(' / ') || '(no notes)';
}

const WIKI_GROUP_MAX = 60;

// Asks once which of the listed people are the same person: a translated name (Snow / 유키),
// a nickname or a title that no spelling rule can join. Only joins names copied from the list.
async function groupWikiPeople(memory, entities) {
    const people = entities.filter(e => e.type === 'character').slice(0, WIKI_GROUP_MAX);
    if (people.length < 2) return 0;
    const system = `You find which names in a list refer to the same person in one story. One person can appear under names in different scripts or languages (Korean, Japanese, English, Chinese), a translated name, a nickname or a title. Group names only when the notes clearly show they are the same person; people who only have similar names are different people. Reply with only a JSON array of groups, each group an array of two or more names copied exactly from the list, for example [["하나","Hana"]]. Reply [] when nobody is listed twice.`;
    const user = `People:\n${people.map(e => `- ${e.name}${e.aliases.length ? ` (also written: ${e.aliases.join(', ')})` : ''}: ${wikiPersonClue(memory, e)}`).join('\n')}`;
    const out = await callModel(system, user, { task: 'character' });
    const groups = parseJsonLenient(out);
    if (!Array.isArray(groups)) return 0;
    let merged = 0;
    for (const g of groups) {
        if (!Array.isArray(g)) continue;
        const found = [];
        for (const raw of g) {
            const n = normName(raw);
            const e = n && entities.find(x => x.type === 'character' && x.names.some(y => normName(y) === n));
            if (e && !found.includes(e)) found.push(e);
        }
        if (found.length < 2) continue;
        found.sort((a, b) => (b.castId ? 1 : 0) - (a.castId ? 1 : 0) || b.score - a.score);
        const [base, ...rest] = found;
        for (const o of rest) {
            for (const x of o.names) if (!base.names.some(y => normName(y) === normName(x))) base.names.push(x);
            base.score += o.score;
            entities.splice(entities.indexOf(o), 1);
            merged++;
        }
        wikiFinishEntity(memory, base);
    }
    return merged;
}

// ---------------------------------------------------------------- pages and names

function wikiPageNames(p) {
    return [p.title, ...(Array.isArray(p.aliases) ? p.aliases : [])].map(x => String(x || '').trim()).filter(Boolean);
}

// Two pages are about the same thing when one's title is a name of the other. A shared alias is
// not enough: a model gives 선생님 or "the princess" to several people, and three people were
// folded into one page that way, two of them lost.
function wikiSamePage(memory, a, b) {
    const at = normName(a.title);
    const bt = normName(b.title);
    if (at && at === bt) return true;
    if ((a.type === 'character') !== (b.type === 'character')) return false;
    if (wikiPageNames(a).some(x => normName(x) === bt) || wikiPageNames(b).some(x => normName(x) === at)) return true;
    if (a.type !== 'character') return false;
    if (sameCharacterName(a.title, b.title)) return true;
    const member = wikiCastMember(memory, a.title);
    return !!member && wikiCastMember(memory, b.title) === member;
}

function wikiTitleFor(memory, names, fallback) {
    const member = names.map(x => wikiCastMember(memory, x)).find(Boolean);
    return member?.name || preferredName(names) || fallback;
}

// Folds pages already saved twice (하나 and Hana) into one, keeping the newer text.
function dedupeWiki(memory) {
    const pages = memory.wiki?.pages;
    if (!Array.isArray(pages) || pages.length < 2) return 0;
    let merged = 0;
    for (let i = 0; i < pages.length; i++) {
        for (let j = pages.length - 1; j > i; j--) {
            const a = pages[i];
            const b = pages[j];
            if (!a || !b || !wikiSamePage(memory, a, b)) continue;
            const newer = (b.updatedAt || 0) > (a.updatedAt || 0) || ((b.updatedAt || 0) === (a.updatedAt || 0) && `${b.summary}${b.details}`.length > `${a.summary}${a.details}`.length);
            const keep = newer ? b : a;
            const drop = newer ? a : b;
            const names = [...new Set([...wikiPageNames(a), ...wikiPageNames(b)])];
            const title = wikiTitleFor(memory, names, keep.title);
            const merged1 = {
                ...keep,
                id: a.id,
                title,
                aliases: names.filter(x => normName(x) !== normName(title)),
                relations: [...new Set([...(keep.relations || []), ...(drop.relations || [])])],
                details: keep.details || drop.details || '',
                status: keep.status || drop.status || '',
                firstSeen: a.firstSeen || b.firstSeen || '',
            };
            pages[i] = merged1;
            pages.splice(j, 1);
            merged++;
        }
    }
    return merged;
}

// ---------------------------------------------------------------- reading the model's answer

// Text from whatever shape the model gave a field: a list, or {"profile": …, "history": …}.
function wikiText(v, sep = '\n') {
    if (v == null) return '';
    if (Array.isArray(v)) return v.map(x => wikiText(x, ' ')).filter(Boolean).map(x => (sep === '\n' && !/^[-•*]/.test(x) ? `- ${x}` : x)).join(sep);
    if (typeof v === 'object') return Object.entries(v).map(([k, x]) => { const t = wikiText(x, ' '); return t && `${k}: ${t}`; }).filter(Boolean).join(sep);
    return cleanOutput(String(v)).trim();
}

function wikiRelations(v) {
    const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\n|[,，、;](?=[^,，、;:：]{1,30}[:：])/) : v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${wikiText(x, ' ')}`) : [];
    return [...new Set(list.map(r => {
        if (!r || typeof r !== 'object') return String(r ?? '').replace(/^[-•*]\s*/, '').replace(WIKI_REF_RE, '').trim();
        const who = r.name ?? r.to ?? r.target ?? r.with ?? r.character;
        const what = r.relation ?? r.relationship ?? r.description ?? r.type;
        return who && what ? `${wikiText(who, ' ')}: ${wikiText(what, ' ')}` : wikiText(r, ' / ');
    }).filter(Boolean))].slice(0, 20);
}

// The entries in an answer: a list, {"entries": [...]}, or {"린": {...}, "미루": {...}}.
function wikiRows(out) {
    const parsed = parseJsonLenient(out);
    if (!parsed) return null;
    const isRow = (p) => p && typeof p === 'object' && !Array.isArray(p) && ['title', 'name', 'id', 'summary', 'details', 'find', 'add'].some(k => Object.hasOwn(p, k));
    const rows = [];
    for (const p of parsed) {
        if (isRow(p)) { rows.push(p); continue; }
        if (!p || typeof p !== 'object') continue;
        for (const [k, v] of Object.entries(p)) {
            if (Array.isArray(v)) rows.push(...v.filter(isRow));
            else if (isRow(v)) rows.push({ title: k, ...v });
        }
    }
    return rows;
}

// [n3] in a line becomes a pointer to that note; numbers that are not in the notes are dropped.
function wikiPinSources(text, refs) {
    return String(text || '').replace(WIKI_REF_RE, (m) => {
        const ids = [...new Set((m.match(/n\d+/gi) || []).map(x => refs[x.toLowerCase()]).filter(Boolean))].slice(0, 3);
        return ids.length ? ` ⟦${ids.join(',')}⟧` : '';
    });
}

const wikiPlain = (text) => String(text || '').replace(WIKI_REF_RE, '').replace(WIKI_TOKEN_RE, '').trim();

// Id of a note → where it is in the chat now.
function wikiSources(memory) {
    const map = new Map();
    for (const x of [...(memory.events || []), ...(memory.timeline || [])]) {
        if (Number.isInteger(x.from) && x.from >= 0) map.set(x.id, x.to > x.from ? `#${x.from}~${x.to}` : `#${x.from}`);
        else if (x.from === -1) map.set(x.id, '이전 채팅');
    }
    return map;
}

function wikiShowSources(text, src, show = (t) => ` (${t})`) {
    return String(text || '').replace(WIKI_TOKEN_RE, (_, ids) => {
        const at = [...new Set(ids.split(',').map(id => src.get(id)).filter(Boolean))];
        return at.length ? show(at.join(', ')) : '';
    });
}

function wikiFirstSeen(memory, p) {
    return (p.firstId && wikiSources(memory).get(p.firstId)) || p.firstSeen || '';
}

// Names on the page that have a page of their own become links (the first time each appears).
function wikiLinker(memory, make) {
    const byName = new Map();
    for (const p of memory.wiki?.pages || []) for (const n of wikiPageNames(p)) {
        if (n.length < 2) continue;
        const k = esc(n).toLowerCase();
        // An alias two pages share points at neither.
        byName.set(k, byName.has(k) && byName.get(k) !== p.id ? '' : p.id);
    }
    for (const p of memory.wiki?.pages || []) if (p.title.length >= 2) byName.set(esc(p.title).toLowerCase(), p.id);
    const names = [...byName].filter(([, id]) => id).map(([k]) => k).sort((a, b) => b.length - a.length);
    const re = names.length ? new RegExp(`(?<![\\p{L}\\p{N}&#])(?:${names.map(escRe).join('|')})(?![\\p{Script=Latin}\\p{N}])`, 'giu') : null;
    return (selfId) => {
        const seen = new Set([selfId]);
        return (text) => {
            const safe = esc(text || '');
            return re ? safe.replace(re, (name) => {
                const id = byName.get(name.toLowerCase());
                if (!id || seen.has(id)) return name;
                seen.add(id);
                return make(id, name);
            }) : safe;
        };
    };
}

// ---------------------------------------------------------------- building

const WIKI_KINDS = ['character', 'place', 'item', 'group', 'term'];
const WIKI_BATCH_CHARS = 24000;

function wikiSystemPrompt() {
    return `${getPrompt('wiki')}
Reply with only a JSON array, one object per requested entry:
{"id":"<the entry's id>","title":"<name>","type":"character|place|item|group|term","aliases":["..."],"summary":"<1-2 sentences: who or what this is in the story>","details":"<lines starting with '- '>","relations":["<other name>: <relation as it is now>"],"status":"<how things stand at the latest point of the notes, one line>"}
Each entry is one person or thing even when the notes write its name in several scripts or languages (listed in "aliases"). Use the entry's name exactly as given for "title".
details, in this order, leaving out what the notes do not say:
- a person: background and personality; how they speak; what they want and why; what happened with them in story order, with causes; how their relationships changed; secrets and who knows them.
- a place, thing, group or term: what it is; how it looks or works; who owns or uses it; what happened with it in story order.
Rules:
- Write only what the notes of that same entry say. Do not carry facts from one entry to another, and do not fill gaps with guesses.
- Later notes win over earlier ones. Say what changed ("at first …, later …") instead of stating both as true. Ledger lines marked "over" are finished.
- Say who other people or things are when you first mention them, and give the reason for an event when the notes give it.
- Dated notes start with a number like [n3]. End each line of details with the numbers of the notes it comes from, for example "- Left the harbor to find her brother. [n3]". Use only numbers of that entry; never write message numbers yourself.
- "aliases": only other names of this very person or thing found in the notes. Not a title or job other people could also have, not someone else's name.
- An entry whose notes say nothing worth a page: {"id":"<id>","skip":true}. Return every requested id exactly once.`;
}

function wikiEntryBlock(job, id) {
    const q = (t) => String(t).replace(/"/g, "'");
    const e = job.ent;
    return `<entry name="${q(e.name)}" type="${e.type}"${e.aliases?.length ? ` aliases="${q(e.aliases.join(', '))}"` : ''} id="${id}">\n${job.notes.text || '(no notes)'}\n</entry>`;
}

function wikiJobFor(jobs, row) {
    const said = normName(row.title || row.name || '');
    const byName = said && (jobs.find(j => j.ent.names.some(x => normName(x) === said))
        || jobs.find(j => j.ent.type === 'character' && j.ent.names.some(x => sameCharacterName(x, String(row.title || row.name)))));
    return byName || (String(row.id ?? '').trim() && jobs[Number(String(row.id).replace(/\D/g, '')) - 1]) || null;
}

// One page from one row, kept to what belongs to the entry it was asked for.
function wikiPageFrom(row, job, taken) {
    const { ent, notes } = job;
    const own = new Set(ent.names.map(normName));
    const known = normName(notes.text);
    const title = ent.name;
    const extra = [row.title, ...toList(row.aliases)].map(x => String(x || '').trim().slice(0, 80))
        .filter(x => x && !own.has(normName(x)) && known.includes(normName(x)) && !taken.has(normName(x)));
    const names = [...new Set([...ent.names, ...extra])];
    const page = {
        title,
        type: ent.type === 'character' ? 'character' : WIKI_KINDS.includes(row.type) && row.type !== 'character' ? row.type : ent.type,
        aliases: names.filter(x => normName(x) !== normName(title)),
        summary: wikiPlain(wikiText(row.summary, ' ')),
        details: wikiPinSources(wikiText(row.details), notes.refs).trim(),
        relations: wikiRelations(row.relations),
        firstId: notes.first,
        firstSeen: String(row.firstSeen || '').trim().slice(0, 80),
        status: wikiPlain(wikiText(row.status, ' ')).slice(0, 300),
        same: ent.names.slice(0, 20),
        sig: notes.sig,
        updatedAt: Date.now(),
    };
    return page.summary || page.details ? page : null;
}

async function writeWikiPages(memory, jobs) {
    const lore = await loreFor(jobs.flatMap(j => j.ent.names).join('\n'), 1200);
    const user = [
        frameText(memory.frame) && `<story_frame>\n${frameText(memory.frame)}\n</story_frame>`,
        lore && `<lorebook_reference>\n${lore}\n</lorebook_reference>`,
        ...jobs.map((j, i) => wikiEntryBlock(j, i + 1)),
        `Write the wiki entries for: ${jobs.map(j => j.ent.name).join(', ')}.`,
    ].filter(Boolean).join('\n\n');
    return wikiRows(await callModel(wikiSystemPrompt(), user, { task: 'character', writesMemory: true }));
}

// Reads the new pages against their notes with fresh eyes: wrong lines are corrected or cut, and
// something important that was left out is added, only with the note it comes from.
async function checkWikiPages(memory, done) {
    const system = `You check wiki pages against the notes they were written from. Look at each page line by line: is it said in that entry's notes, about that person or thing, and still true at the latest note? Then read the notes once more for something important the page leaves out: how things stand now, a turning point, the reason for one.
Reply with only a JSON array. To correct: {"id":"<entry id>","find":"<words copied exactly from the page>","replace":"<corrected words, or empty to remove them>"}. To add one line: {"id":"<entry id>","add":"- <line> [n3]"} with the number of the note it comes from. At most 4 additions per entry. Do not reword what is already right. Write corrections in the language of the page. Reply [] when nothing is wrong.`;
    const user = done.map((d, i) => `${wikiEntryBlock(d.job, i + 1)}\n<page id="${i + 1}">\n${[d.page.summary, d.page.status && `Now: ${d.page.status}`, wikiPlain(d.page.details), ...d.page.relations].filter(Boolean).join('\n')}\n</page>`).join('\n\n');
    const rows = wikiRows(await callModel(system, user, { task: 'character' }));
    if (!rows) return 0;
    let n = 0;
    for (const r of rows) {
        const d = done[Number(String(r.id ?? '').replace(/\D/g, '')) - 1];
        if (d && fixWikiPage(d.page, r, d.job.notes.refs)) n++;
    }
    return n;
}

function fixWikiPage(page, row, refs) {
    if (row.add) {
        const line = wikiPinSources(wikiText(row.add, ' '), refs).trim();
        page.added = page.added || 0;
        if (!/⟦/.test(line) || page.added >= 4 || page.details.includes(wikiPlain(line))) return false;
        page.added++;
        page.details = `${page.details}\n${/^[-•*]/.test(line) ? line : `- ${line}`}`.trim();
        return true;
    }
    const find = wikiPlain(row.find).replace(/^Now: /, '');
    if (find.length < 2 || typeof row.replace !== 'string') return false;
    const put = wikiPlain(row.replace).replace(/^Now: /, '');
    for (const key of ['details', 'status', 'summary']) {
        if (!page[key].includes(find)) continue;
        const next = page[key].replace(find, () => put).split('\n').filter(l => wikiPlain(l).replace(/^[-•*\s.]+/, '')).join('\n').trim();
        if (!next && !put && key === 'summary') return false;
        page[key] = next;
        return true;
    }
    const at = page.relations.findIndex(x => x.includes(find));
    if (at < 0) return false;
    const next = page.relations[at].replace(find, () => put).trim();
    if (next && next.length > 1 && !/[:：]$/.test(next)) page.relations[at] = next; else page.relations.splice(at, 1);
    return true;
}

function putWikiPage(memory, page, taken) {
    delete page.added;
    const pages = memory.wiki.pages;
    const idx = pages.indexOf(findWikiPage(memory, page, taken));
    if (idx < 0) { pages.push({ id: newId(), ...page }); return true; }
    const old = pages[idx];
    const all = [...page.aliases, ...wikiPageNames(old).filter(x => !taken.has(normName(x)))];
    pages[idx] = { ...page, id: old.id, aliases: [...new Set(all)].filter(x => normName(x) !== normName(page.title)) };
    return false;
}

// The saved page of an entry. A page titled with someone else's name is theirs, even if an older
// mix-up left this name among its aliases.
function findWikiPage(memory, as, taken) {
    const pages = memory.wiki?.pages || [];
    return pages.find(p => normName(p.title) === normName(as.title))
        || pages.find(p => !taken.has(normName(p.title)) && wikiSamePage(memory, p, as)) || null;
}

// Undoes older mix-ups in the saved pages: another entry's name is no alias.
function cleanWikiAliases(memory, entities) {
    for (const p of memory.wiki?.pages || []) {
        const own = entities.find(e => e.names.some(x => normName(x) === normName(p.title)));
        if (own && p.aliases?.length) { const taken = wikiTaken(entities, own); p.aliases = p.aliases.filter(x => !taken.has(normName(x))); }
    }
}

// Names that belong to someone else on the list: never an alias of this one.
function wikiTaken(entities, ent) {
    const own = new Set(ent.names.map(normName));
    return new Set(entities.filter(e => e !== ent).flatMap(e => e.names.map(normName)).filter(n => !own.has(n)));
}

// People the model already said are one person are joined again without asking.
function joinKnownPeople(memory, entities) {
    for (const p of memory.wiki?.pages || []) {
        if (p.type !== 'character' || !Array.isArray(p.same)) continue;
        const names = new Set(p.same.map(normName));
        const found = entities.filter(e => e.type === 'character' && e.names.some(x => names.has(normName(x))));
        const base = found.find(e => e.castId) || found[0];
        for (const o of found) {
            if (o === base) continue;
            for (const x of o.names) if (!base.names.some(y => normName(y) === normName(x))) base.names.push(x);
            base.score += o.score;
            entities.splice(entities.indexOf(o), 1);
        }
        if (found.length > 1) wikiFinishEntity(memory, base);
    }
}

// What there is to do: new entries, pages whose notes changed, pages that can stay as they are.
function planWiki(memory) {
    const wiki = memory.wiki || { pages: [] };
    const entities = collectEntities(memory);
    joinKnownPeople(memory, entities);
    const plan = { entities, fresh: [], changed: [], same: [], locked: [], gone: [] };
    const used = new Set();
    for (const ent of entities) {
        const job = { ent, notes: wikiNotes(memory, ent) };
        job.page = findWikiPage(memory, { title: ent.name, type: ent.type, aliases: ent.aliases }, wikiTaken(entities, ent));
        if (job.page) used.add(job.page.id);
        if (job.page?.locked) plan.locked.push(job);
        else if (!job.page) (wiki.skipped?.[normName(ent.name)] === job.notes.sig ? plan.same : plan.fresh).push(job);
        else (job.page.sig === job.notes.sig ? plan.same : plan.changed).push(job);
    }
    // A page is gone only when nothing in the memory names it any more, not when the page limit left it out.
    plan.gone = wiki.pages.filter(p => !p.locked && !used.has(p.id) && !wikiNotes(memory, { name: p.title, names: wikiPageNames(p), type: p.type }).text);
    return plan;
}

function wikiBatches(jobs, size) {
    const out = [];
    let cur = [];
    let chars = 0;
    for (const j of jobs) {
        if (cur.length && (cur.length >= size || chars + j.notes.text.length > WIKI_BATCH_CHARS)) { out.push(cur); cur = []; chars = 0; }
        cur.push(j);
        chars += j.notes.text.length;
    }
    if (cur.length) out.push(cur);
    return out;
}

async function askWikiOptions(plan, only) {
    const size = Math.max(1, getSettings().wikiBatch);
    const people = plan.entities.filter(e => e.type === 'character').length;
    const todo = [...plan.fresh, ...plan.changed];
    const opt = { changedOnly: plan.same.length > 0 && todo.length > 0, careful: true, dropGone: false };
    const jobsOf = () => (only || (opt.changedOnly ? todo : [...todo, ...plan.same]));
    const grouping = () => !only && people >= 2 && (!opt.changedOnly || plan.fresh.some(j => j.ent.type === 'character'));
    const cost = () => {
        const jobs = jobsOf();
        const batches = wikiBatches(jobs, size);
        const calls = batches.length * (opt.careful ? 2 : 1) + (grouping() ? 1 : 0);
        const tokens = batches.reduce((n, b) => n + b.reduce((k, j) => k + estTokens(j.notes.text), 0) + 2200, 0) * (opt.careful ? 2 : 1);
        return `문서 <b>${jobs.length}개</b> · 모델 호출 약 <b>${calls}번</b> · 약 ${Math.max(1000, Math.round(tokens / 1000) * 1000).toLocaleString()} 토큰`;
    };
    const onChange = (event) => {
        const key = { lm_wiki_opt_changed: 'changedOnly', lm_wiki_opt_careful: 'careful', lm_wiki_opt_gone: 'dropGone' }[event.target?.id];
        if (!key) return;
        opt[key] = event.target.checked;
        const el = document.getElementById('lm_wiki_cost');
        if (el) el.innerHTML = cost();
    };
    const box = (id, on, text) => `<label class="checkbox_label"><input type="checkbox" id="${id}"${on ? ' checked' : ''}> ${text}</label>`;
    const names = (list) => esc(list.slice(0, 6).join(', ')) + (list.length > 6 ? ` 외 ${list.length - 6}개` : '');
    document.addEventListener('change', onChange, true);
    try {
        const ok = await lmConfirm(only ? `"${esc(only[0].ent.name)}" 다시 쓰기` : '위키 만들기', [
            only ? '<p>이 문서 하나만 지금 기억으로 다시 써요.</p>' : `<p>기록부·사건·캐릭터·타임라인을 모아 인물·장소·물건 문서를 써요.</p>`,
            !only && plan.same.length && todo.length ? box('lm_wiki_opt_changed', true, `새로 생기거나 바뀐 문서만 (${todo.length}개, 나머지 ${plan.same.length}개는 그대로)`) : '',
            !only && plan.same.length && !todo.length ? '<p class="lm-hint">지난번 뒤로 바뀐 내용이 없어요. 계속하면 전부 다시 써요.</p>' : '',
            box('lm_wiki_opt_careful', true, '꼼꼼히: 다 쓴 뒤 기억과 다시 맞춰 봐요'),
            !only && plan.gone.length ? box('lm_wiki_opt_gone', false, `이제 기억에 없는 문서 지우기: ${names(plan.gone.map(p => p.title))}`) : '',
            !only && plan.locked.length ? `<p class="lm-hint">직접 고친 문서 ${plan.locked.length}개는 건드리지 않아요: ${names(plan.locked.map(j => j.page.title))}</p>` : '',
            `<p id="lm_wiki_cost">${cost()}</p>`,
        ].filter(Boolean).join('\n'), { okButton: only ? '다시 쓰기' : '만들기', cancelButton: '그만두기' });
        return ok ? { ...opt, jobs: jobsOf(), group: grouping() } : null;
    } finally {
        document.removeEventListener('change', onChange, true);
    }
}

async function buildWiki({ pageId = '' } = {}) {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    const memory = getMemory(false);
    if (!hasContent(memory)) return toastr.info('위키로 정리할 기억이 아직 없어요.');
    const chatId = ctx().getCurrentChatId();
    const plan = planWiki(memory);
    let only = null;
    if (pageId) {
        only = [...plan.fresh, ...plan.changed, ...plan.same, ...plan.locked].filter(j => j.page?.id === pageId);
        const page = memory.wiki?.pages.find(p => p.id === pageId);
        if (!only.length && page) {
            const ent = wikiFinishEntity(memory, { name: page.title, names: wikiPageNames(page), type: page.type, score: 0, castId: '' });
            const notes = wikiNotes(memory, ent);
            if (notes.text) only = [{ ent, notes, page }];
        }
        if (!only.length) return toastr.info('이 문서에 대한 내용이 지금 기억에 없어요.');
    } else if (!plan.entities.length) return toastr.info('정리할 인물이나 장소를 찾지 못했어요.');
    const go = await askWikiOptions(plan, only);
    if (!go) return;
    if (busy) return toastr.warning('이미 작업 중입니다.');
    if (!stillSameChat(chatId) || getMemory(false) !== memory) return toastr.warning('그 사이 채팅이 바뀌어서 만들지 않았어요.');
    busy = true;
    abortController = new AbortController();
    const signal = abortController.signal;
    setBusyUI(true);
    const count = { fresh: 0, updated: 0, fixed: 0 };
    const missing = [];
    let failure = null;
    let saved = false;
    // One press = one undo, taken only when there is something to undo.
    const beforeSave = () => {
        if (saved) return;
        saved = true;
        pushHistory(memory, '위키 정리');
        if (!memory.wiki) memory.wiki = { updatedAt: 0, pages: [] };
        cleanWikiAliases(memory, plan.entities);
    };
    const stopped = () => signal.aborted || !stillSameChat(chatId);
    try {
        let jobs = go.jobs;
        if (go.group) {
            setProgress('위키: 같은 인물 찾는 중');
            try {
                if (await groupWikiPeople(memory, plan.entities)) {
                    // Joined people have the notes of both names now.
                    const chosen = new Set(jobs.map(j => j.ent));
                    const left = new Set(plan.entities);
                    jobs = [...plan.fresh, ...plan.changed, ...plan.same].filter(j => left.has(j.ent)).map(j => {
                        const notes = wikiNotes(memory, j.ent);
                        return chosen.has(j.ent) || notes.sig !== j.notes.sig ? { ...j, notes } : null;
                    }).filter(Boolean);
                }
            } catch (err) {
                if (String(err?.message) === 'aborted') throw err;
                console.warn(LOG_PREFIX, 'wiki grouping failed', err);
            }
        }
        const size = Math.max(1, getSettings().wikiBatch);
        const queue = wikiBatches(jobs, size).map(b => ({ jobs: b, again: false }));
        const total = jobs.length;
        let finished = 0;
        let failedInRow = 0;
        const label = () => setProgress(`위키 정리 중 ${Math.min(finished, total)}/${total}`);
        const step = async ({ jobs: batch, again }) => {
            let rows = null;
            try {
                rows = await writeWikiPages(memory, batch);
                failedInRow = 0;
            } catch (err) {
                if (String(err?.message) === 'aborted' || signal.aborted) throw err;
                failure = err;
                failedInRow++;
            }
            if (stopped()) return;
            const done = [];
            const skipped = new Set();
            for (const row of rows || []) {
                const job = wikiJobFor(batch, row);
                if (!job || done.some(d => d.job === job)) continue; // a page nobody asked for is made up
                if (row.skip === true) { skipped.add(job); continue; }
                const taken = wikiTaken(plan.entities, job.ent);
                const page = wikiPageFrom(row, job, taken);
                if (page) done.push({ job, page, taken });
            }
            // Entries the answer left out, often because it hit the output limit: once more, fewer at a time.
            const left = batch.filter(j => !skipped.has(j) && !done.some(d => d.job === j));
            if (left.length && !again && failedInRow < 2) queue.push(...wikiBatches(left, Math.max(1, Math.ceil(size / 2))).map(b => ({ jobs: b, again: true })));
            else missing.push(...left.map(j => j.ent.name));
            if (go.careful && done.length) {
                try { count.fixed += await checkWikiPages(memory, done); } catch (err) {
                    if (String(err?.message) === 'aborted' || signal.aborted) throw err;
                    console.warn(LOG_PREFIX, 'wiki check failed', err);
                    count.unchecked = true;
                }
                if (stopped()) return;
            }
            if (!done.length && !skipped.size) return;
            beforeSave();
            for (const { page, taken } of done) {
                if (putWikiPage(memory, page, taken)) count.fresh++; else count.updated++;
            }
            memory.wiki.skipped = memory.wiki.skipped || {};
            for (const j of skipped) memory.wiki.skipped[normName(j.ent.name)] = j.notes.sig;
            for (const d of done) delete memory.wiki.skipped[normName(d.job.ent.name)];
            finished += done.length + skipped.size;
            memory.wiki.updatedAt = Date.now();
            await ctx().saveMetadata();
            label();
        };
        label();
        const lanes = taskProfile('character') ? clampInt(getSettings().compressParallel, 1, 4, 2) : 1;
        const worker = async () => {
            while (queue.length && !stopped() && failedInRow < 2) await step(queue.shift());
        };
        // A lane that ran dry comes back for entries another lane put back in the queue.
        while (queue.length && !stopped() && failedInRow < 2) await Promise.all(Array.from({ length: lanes }, worker));
        if (signal.aborted) throw new Error('aborted');
        if (!stillSameChat(chatId)) return;
        missing.push(...queue.flatMap(q => q.jobs.map(j => j.ent.name)));
        if (go.dropGone && plan.gone.length) {
            beforeSave();
            const ids = new Set(plan.gone.map(p => p.id));
            memory.wiki.pages = memory.wiki.pages.filter(p => !ids.has(p.id));
        }
        if (saved) {
            dedupeWiki(memory);
            memory.wikiDedupeAt = memory.wiki.pages.length;
            await persistChat();
        }
        const made = count.fresh + count.updated;
        if (!made && failure) return reportError('위키 만들기 실패', failure);
        const lost = [...new Set(missing)];
        if (made) toastr.success(`위키 문서 ${made}개를 정리했어요. (새 문서 ${count.fresh} · 고친 문서 ${count.updated}${count.fixed ? ` · 다시 맞춰 보며 바로잡은 곳 ${count.fixed}` : ''})`, APP_NAME);
        if (lost.length) toastr.warning(`${lost.length}개는 쓰지 못했어요: ${esc(lost.slice(0, 8).join(', '))}${lost.length > 8 ? '…' : ''}. 다시 누르면 못 쓴 것만 이어서 해요.`, APP_NAME, { timeOut: 10000 });
        else if (!made) toastr.info('문서로 쓸 만한 내용이 없었어요.', APP_NAME);
        if (count.unchecked) toastr.info('일부 문서는 쓰기만 하고 다시 맞춰 보지는 못했어요.', APP_NAME);
    } catch (err) {
        if (String(err?.message) === 'aborted' || signal.aborted) toastr.info(`중지했어요. (${count.fresh + count.updated}개 정리됨)`);
        else reportError('위키 만들기 실패', err);
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        updateStatus();
    }
}

// ---------------------------------------------------------------- editing by hand

function applyWikiEdit(memory, page, v) {
    const title = String(v.title || '').trim().slice(0, 80) || page.title;
    if (memory.wiki.pages.some(p => p !== page && normName(p.title) === normName(title))) return '같은 이름의 문서가 이미 있어요.';
    pushHistory(memory, '위키 고치기');
    // A line that was not touched keeps its source.
    const old = new Map(String(page.details || '').split('\n').map(l => [wikiPlain(l), l]));
    const lines = (t) => String(t || '').split('\n').map(x => x.trim()).filter(Boolean);
    Object.assign(page, {
        title,
        aliases: [...new Set([...toList(v.aliases), ...(title !== page.title ? [page.title] : [])])].filter(x => normName(x) !== normName(title)),
        summary: String(v.summary || '').trim(),
        status: String(v.status || '').trim(),
        details: String(v.details || '').split('\n').map(l => old.get(l.trim()) ?? l).join('\n').trim(),
        relations: lines(v.relations).map(x => x.replace(/^[-•*]\s*/, '')),
        locked: !!v.locked,
        updatedAt: Date.now(),
    });
    return '';
}

async function editWikiPage(id) {
    const memory = getMemory(false);
    const page = memory?.wiki?.pages.find(p => p.id === id);
    if (!page) return;
    if (busy) return toastr.warning('다른 작업이 끝난 뒤에 다시 해 주세요.');
    const c = ctx();
    const wrap = document.createElement('div');
    const field = (key, label, value, rows = 0) => `<label class="lm-wiki-field"><span>${label}</span>${rows ? `<textarea class="text_pole" data-k="${key}" rows="${rows}">${esc(value)}</textarea>` : `<input class="text_pole" data-k="${key}" value="${esc(value)}">`}</label>`;
    wrap.innerHTML = `<div class="lm-root lm-wiki-edit"><h3>위키 문서 고치기</h3>
${field('title', '이름', page.title)}${field('aliases', '다른 이름 (쉼표로)', (page.aliases || []).join(', '))}
${field('summary', '한 줄 소개', page.summary, 2)}${field('status', '현재', page.status, 2)}
${field('details', '자세히', wikiPlain(page.details), 8)}${field('relations', '관계 (한 줄에 하나)', (page.relations || []).join('\n'), 3)}
<label class="checkbox_label"><input type="checkbox" data-k="locked" checked> 위키를 다시 정리해도 이 문서는 그대로 두기</label>
<p class="lm-hint">위키만 바뀌어요. AI가 기억하는 내용을 고치려면 "말로 기억 고치기"를 쓰세요.</p></div>`;
    applyThemeMode(wrap.firstElementChild);
    const ok = await new c.Popup(wrap, c.POPUP_TYPE.CONFIRM, '', { okButton: '저장', cancelButton: '취소', allowVerticalScrolling: true, leftAlign: true }).show();
    if (!ok) return;
    if (getMemory(false) !== memory || busy) return toastr.warning('그 사이 채팅이 바뀌었거나 다른 작업이 시작돼서 저장하지 않았어요.');
    const v = {};
    wrap.querySelectorAll('[data-k]').forEach(el => { v[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value; });
    const problem = applyWikiEdit(memory, page, v);
    if (problem) return toastr.warning(problem);
    await persistChat();
    toastr.success('위키 문서를 고쳤어요.', APP_NAME);
}

// ---------------------------------------------------------------- showing and exporting

const WIKI_TYPES = { character: '인물', place: '장소', item: '물건', group: '집단', term: '용어' };

function wikiPagesHtml(memory, pages) {
    const link = wikiLinker(memory, (id, name) => `<button type="button" class="lm-wiki-link" data-wiki-go="${esc(id)}">${name}</button>`);
    const src = wikiSources(memory);
    return pages.map(p => wikiPageHtml(p, link(p.id), src, link(p.id))).join('');
}

function wikiPageHtml(p, l = esc, src = new Map(), relLink = l) {
    const first = (p.firstId && src.get(p.firstId)) || p.firstSeen;
    return `
<div class="lm-wiki-page lm-item" data-wiki-id="${esc(p.id)}">
  <div class="lm-wiki-head">
    <input type="checkbox" class="lm-sel" aria-label="선택">
    <span class="lm-chip lm-chip-wiki-${esc(p.type)}">${esc(WIKI_TYPES[p.type] || p.type)}</span>
    <span class="lm-wiki-title">${esc(p.title)}</span>
    ${p.locked ? '<span class="lm-chip" title="위키를 다시 정리해도 바뀌지 않아요">직접 고침</span>' : ''}
    <span class="lm-spacer"></span>
    <button type="button" class="lm-icon-btn" data-wiki-edit="${esc(p.id)}" title="이 문서 고치기" aria-label="이 문서 고치기">${icon('userpen')}</button>
    <button type="button" class="lm-icon-btn" data-wiki-redo="${esc(p.id)}" title="이 문서만 다시 쓰기" aria-label="이 문서만 다시 쓰기">${icon('rotate')}</button>
    ${deleteButton()}
  </div>
  <p class="lm-wiki-sum">${l(p.summary)}</p>
  <details class="lm-wiki-more">
    <summary>자세히</summary>
    <div class="lm-wiki-body">
      ${p.aliases?.length ? `<p class="lm-hint">다른 이름: ${esc(p.aliases.join(', '))}</p>` : ''}
      ${p.status ? `<p><b>현재</b> ${l(p.status)}</p>` : ''}
      ${p.details ? `<p class="lm-wiki-details">${wikiShowSources(l(p.details), src, t => ` <span class="lm-wiki-src">${t}</span>`)}</p>` : ''}
      ${p.relations?.length ? `<ul class="lm-wiki-rel">${p.relations.map(r => `<li>${relLink(r)}</li>`).join('')}</ul>` : ''}
      ${first ? `<p class="lm-hint">처음 등장: ${esc(first)}</p>` : ''}
    </div>
  </details>
</div>`;
}

function wikiMarkdown(memory) {
    const out = ['# 코끼리 위키', ''];
    const src = wikiSources(memory);
    for (const [type, label] of Object.entries(WIKI_TYPES)) {
        const pages = (memory.wiki?.pages || []).filter(p => p.type === type);
        if (!pages.length) continue;
        out.push(`## ${label}`, '');
        for (const p of pages) {
            out.push(`### ${p.title}`, '');
            if (p.aliases?.length) out.push(`다른 이름: ${p.aliases.join(', ')}`, '');
            out.push(p.summary, '');
            if (p.status) out.push(`**현재**: ${p.status}`, '');
            if (p.details) out.push(wikiShowSources(p.details, src), '');
            if (p.relations?.length) out.push(...p.relations.map(r => `- ${r}`), '');
            const first = wikiFirstSeen(memory, p);
            if (first) out.push(`처음 등장: ${first}`, '');
        }
    }
    return out.join('\n');
}

function wikiHtml(memory) {
    const pages = Object.keys(WIKI_TYPES).flatMap(t => (memory.wiki?.pages || []).filter(p => p.type === t));
    const link = wikiLinker(memory, (id, name) => `<a href="#p-${esc(id)}">${name}</a>`);
    const src = wikiSources(memory);
    const toc = Object.entries(WIKI_TYPES).map(([type, label]) => {
        const list = pages.filter(p => p.type === type);
        return list.length ? `<h3>${label}</h3><ul>${list.map(p => `<li><a href="#p-${esc(p.id)}">${esc(p.title)}</a></li>`).join('')}</ul>` : '';
    }).join('');
    const body = pages.map(p => { const l = link(p.id); const relLink = link(p.id); return `
<section id="p-${esc(p.id)}"><h2>${esc(p.title)} <small>${WIKI_TYPES[p.type] || ''}</small></h2>
${p.aliases?.length ? `<p class="m">다른 이름: ${esc(p.aliases.join(', '))}</p>` : ''}
<p class="s">${l(p.summary)}</p>
${p.status ? `<p><b>현재</b> ${l(p.status)}</p>` : ''}
${p.details ? `<p class="d">${wikiShowSources(l(p.details), src, t => ` <small class="m">${t}</small>`)}</p>` : ''}
${p.relations?.length ? `<ul>${p.relations.map(r => `<li>${relLink(r)}</li>`).join('')}</ul>` : ''}
${p.firstSeen ? `<p class="m">처음 등장: ${esc(wikiFirstSeen(memory, p))}</p>` : ''}</section>`; }).join('');
    return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>코끼리 위키</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<style>:root{--bg:#FAF8F4;--card:#fff;--ink:#22212A;--mute:#6E6A77;--line:#E7E1D6;--acc:#B9853A}@media(prefers-color-scheme:dark){:root{--bg:#18171C;--card:#211F27;--ink:#EDE9E2;--mute:#A39DAD;--line:#34313C;--acc:#D8A85A}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.7 'Pretendard Variable',Pretendard,system-ui,sans-serif;letter-spacing:-.01em}
.wrap{display:grid;grid-template-columns:240px 1fr;gap:32px;max-width:1080px;margin:0 auto;padding:40px 20px}nav{position:sticky;top:20px;align-self:start;font-size:14px}nav h3{font-size:12px;color:var(--mute);margin:18px 0 6px;font-weight:600}nav ul{list-style:none;margin:0;padding:0}nav a{color:var(--ink);text-decoration:none;display:block;padding:3px 0}nav a:hover{color:var(--acc)}section a{color:var(--acc);text-decoration:none}section{scroll-margin-top:12px;overflow-wrap:anywhere}
h1{font-size:28px;margin:0 0 24px;font-weight:700}section{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px 24px;margin-bottom:14px}section h2{margin:0 0 8px;font-size:20px}section h2 small{font-size:12px;color:var(--acc);font-weight:600;margin-left:6px}
.s{font-weight:500}.d{white-space:pre-wrap}.m{color:var(--mute);font-size:14px}@media(max-width:760px){.wrap{grid-template-columns:1fr}nav{position:static}}</style></head>
<body><div class="wrap"><nav><h1>코끼리 위키</h1>${toc}</nav><main>${body || '<p>비어 있어요.</p>'}</main></div></body></html>`;
}

