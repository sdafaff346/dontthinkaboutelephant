// ---------------------------------------------------------------- summarize a batch

const EVENTS_FORMAT = `
<events>
[JSON array of the distinct meaningful events in this transcript; can be empty]
</events>

Each event is one retrievable memory: {"text":"<1-3 sentences: what happened, including cause and result>","when":"<in-story time if known>","characters":["<each person's name exactly as the transcript or <cast> spells it>"],"place":"...","items":["..."],"keywords":["..."],"tags":["<2-4 short theme words for what kind of moment this is, in the language of the summary: e.g. first meeting, promise, quarrel, gift, confession, apology, betrayal, farewell>"],"importance":<1-5>}
Extract as many events as actually happened (zero for pure small talk, several for eventful scenes). Make each event self-contained: name the characters instead of using pronouns, so it is understandable on its own months later.
`;

// v2.8.3: role-play memory that keeps only neutral facts makes replies flat (DualMem, 2026):
// each event also carries what it means to the AI-played character, in one line.
function eventsMeaningNote() {
    return `Also give each event "meaning": one short sentence on what this moment means to ${ctx().name2 || 'the AI-played character'} from their own point of view (how it changes what they feel, want, fear or believe about someone), naming the character. Base it only on what the transcript shows; write "" when it shows nothing clear. Write it in the same language as the event text.
`;
}

// v2.4.0 사물함: an event that is a written or recorded message inside the story carries it.
function eventsMailNote() {
    return `If an event is a message written, sent, received or read inside the story (a letter, text or chat message, note, card, e-mail, voicemail, call), add "message":{"kind":"letter|text|note|card|email|call|other","from":"<sender>","to":"<recipient>","quote":"<its most important line, copied exactly, character for character, in its original language, under 160 characters>"}. Use ${ctx().name1 || 'the user'} for the user's character. In a story told through a chat app or phone, give "message" only to messages with lasting weight (a promise, confession, address, plan or secret), not to everyday chatting.
`;
}

// v2.4.0 사물함: who holds each item, and how it moved, so the items can be shown per person.
const ITEM_FIELDS_NOTE = 'For cat "item" also give "holder" (who has it now: a character name exactly as written, the user\'s character by name, or a place such as "party stash" or "Kang\'s room") and "type" (one of weapon, gift, letter, key, money, clothing, food, tool, keepsake, other). When it changed hands give "prev" (who had it before) and "how" (one English word: gift, bought, found, stolen, lent, returned, made, traded, took, received). When it is used up, lost, eaten, broken or destroyed, keep the entry and give "gone":true with "how" (lost, used, eaten, broken, destroyed) instead of deleting it. One entry per object: reuse the key already in <current_ledger> for the same object, even if the story calls it something else.';

function voicesFormat() {
    const { name1 } = ctx();
    return `
<voices>
[JSON array, one object per AI-played character who speaks in this transcript; [] if none]
</voices>

Each object: {"name":"<character name exactly as written in the transcript, or as already listed in <cast>; keep its original script and spelling even if you write everything else in another language (never romanize or translate a name)>","quotes":["<1-2 lines copied EXACTLY, character for character, from this character's own dialogue in the transcript, in the original language. Pick lines that best show their personal voice and manner, not plot exposition. Each under 120 characters>"],"speech":"<only if the transcript shows something new: the complete updated description of how this character talks, merging what <cast> already says: speech level and politeness, first-person pronoun, sentence endings, verbal tics, what they call the other characters; only words this character says, never names or insults others use for them>","growth":{"text":"<only if this character now behaves or talks differently from <cast> as a rule: what is different, toward whom and at what kind of moment, its cause, and what stays as it was; otherwise omit growth>","seen":["<the message numbers that show it, e.g. #12, from separate moments>"],"again":"<only if <cast> lists it as seen at one moment so far: that text, copied exactly>"}${getSettings().addressEnabled ? `,"self":"<the first-person word this character uses for themself in their dialogue, copied exactly in the script it is written in (for example 俺 or 오레, 僕 or 보쿠, 私 or 와타시, わたくし or 와타쿠시, 拙者, 本座, 在下, 老夫, 哀家, 저, 소인); some characters refer to themselves by their own name or a kinship word (언니가 해줄게, お姉ちゃんに任せて, 姐姐在这儿) and that word is their "self"; omit when not shown or nothing but a plain 'I' / 我 / 나>","calls":[{"to":"<the person addressed: a name from the transcript or <cast>; use ${name1} for the user's character>","term":"<the exact word this character uses for that person in dialogue: a second-person word (お前 or 오마에, 貴様 or 키사마, 君 or 키미, あなた, 您, 阁下, 너, 당신, 자네, 그대), a name form with its honorific or vocative ending (-씨, -님, -아/-야, -さん, -ちゃん, -君, -様, 小-, 阿-, -哥, -姐), a kinship word used for a non-relative (오빠, 형, 언니, お兄ちゃん, 哥哥, 姐姐), a title (선배, 先輩, 师兄, 殿下, my lord), a nickname or a pet name. Count a word only when the character says it to or about that person, not a word someone else uses>","note":"<only if it is not their usual word for that person, in a few words: when angry, in private, teasing>"}]` : ''}}
Do not include "${name1}" (the user's character) as a speaker. Never paraphrase or translate quotes; if no line fits, use an empty array.
A rare moment is not a rule: what a character does once, because of a special occasion, a crisis or a request (a dance at a festival, an outburst, a sudden act of courage) belongs in the summary of that scene, not in "growth" or "speech". Do not write "now always" or "no longer" unless the character does so without being pushed at several separate moments. "speech" also stays as <cast> has it when only the tone of one scene was different.${getSettings().addressEnabled ? `
"self" and "calls" are copied from this character's own lines in this transcript, character for character: never translate them, never guess one from the personality, and leave them out when the lines do not show them. Give "calls" only for terms that are new or different from what <cast> already lists.` : ''}
${unlinkedNote(getMemory(false), 'add "also":"<the name in the notes>" to that speaker\'s object.')}
`;
}

// Relationship kinds for the 관계·변화 chart. The model picks one per relation entry.
const REL_TONES = {
    love: '사랑',
    crush: '짝사랑·호감',
    family: '가족',
    friend: '우정',
    ally: '동료·편',
    rival: '라이벌',
    hostile: '적대',
    work: '일·계약',
    complicated: '복잡',
    other: '기타',
};
const SHIFT_KINDS = { relation: '관계', emotion: '감정', change: '변화' };

// The chart is read in Korean even when the notes are kept in English.
function relationLabelGuide(text = RELATION_LABEL_GUIDE) {
    return text.replace('{{labelLang}}', getSettings().relLabelKorean ? 'Korean (even when everything else is written in another language)' : 'the summary language');
}

// How to caption a relation for the chart. Shared by summaries and the backfill tool.
const RELATION_LABEL_GUIDE = `"label" is what A is to B in 1-4 words, short enough for a line on a TV drama relationship chart, written in {{labelLang}}. Name the emotional core of the whole relationship as the story so far shows it, not just this scene: read what A says, does, avoids and hides. When the feelings are mixed, say both sides in one phrase (e.g. "reluctant attraction", "resentful dependence", "jealous admiration", "hate laced with longing", "contract fiancée", "secret crush", "childhood rival"). State it plainly from the evidence: no hedging words (maybe, possibly, unclear), no question marks, no "unknown". "tone" is one of ${Object.keys(REL_TONES).join(', ')}; use complicated for mixed feelings. Record relationships between the people in the story (including NPCs, party members and leaders of groups), never with a narrator, system, game master or the card itself.`;

const CHANGES_FORMAT = `
<changes>
[JSON array of lasting changes this transcript clearly shows; [] if none]
</changes>

Each change: {"kind":"relation|emotion|change","who":"<character>","toward":"<the other character; empty for kind change>","from":"<before, 2-8 words>","to":"<after, 2-8 words>","why":"<the cause, one short sentence>"}
- relation: how two people stand with each other changed (strangers -> allies, friends -> lovers, partners -> enemies).
- emotion: what a character feels toward someone clearly changed (wary -> trusting, adoring -> hurt).
- change: any other lasting change to one character: status, job, home, body, belongings, goal, belief, a secret coming out.
A mood that lasts one line is not a change. Write who/toward names exactly as in the transcript.
`;

// Which blocks a summary reply holds, in order. Shared by the system prompt, the user prompt
// and the parse-retry reminder so they never disagree.
function summaryBlocks() {
    const s = getSettings();
    return ['episode', 'ledger', s.eventsEnabled && 'events', s.changesEnabled && 'changes', s.voiceEnabled && 'voices', s.hooksEnabled && 'hooks'].filter(Boolean);
}

// A tiny filled reply. Light models copy shapes far more reliably than they follow
// descriptions, so this shows every block once with invented people.
function summaryExample() {
    const s = getSettings();
    const parts = [`<episode>
title: Kang returns the stolen letter
when: Day 4, night
importance: 3
keywords: Kang, Rin, letter, harbor warehouse
summary:
Kang found Rin at the harbor warehouse and gave back the letter he had taken. Rin read it, burned it, and told him she would not forgive him yet. Kang promised to bring her the key by the next full moon.
</episode>`, `<ledger>
[{"op":"set","cat":"relation","key":"Kang -> Rin","value":"Wants her forgiveness; calls her by name, polite speech.",${s.changesEnabled ? '"label":"guilty ex-partner","tone":"complicated",' : ''}"importance":3},
{"op":"set","cat":"thread","key":"Kang's promise","value":"Kang must bring Rin the key.","due":"next full moon","importance":4}${s.lockerEnabled ? `,
{"op":"set","cat":"item","key":"stolen letter","value":"The letter Kang took from Rin; she burned it after reading.","holder":"Rin","prev":"Kang","how":"returned","type":"letter","gone":true,"importance":3}` : ''}]
</ledger>`];
    if (s.eventsEnabled) parts.push(`<events>
[{"text":"Kang returned the stolen letter to Rin at the harbor warehouse, and Rin burned it.","when":"Day 4, night","characters":["Kang","Rin"],"place":"harbor warehouse","items":["letter"],"keywords":["letter","burned"],"importance":3${s.lockerEnabled ? ',"message":{"kind":"letter","from":"Kang","to":"Rin","quote":"I took it because I was afraid of losing you."}' : ''}}]
</events>`);
    if (s.changesEnabled) parts.push(`<changes>
[{"kind":"emotion","who":"Rin","toward":"Kang","from":"cold anger","to":"wary, half-softened","why":"He returned the letter on his own."}]
</changes>`);
    if (s.voiceEnabled) parts.push(`<voices>
[{"name":"Rin","quotes":["Not yet. Ask me again at the full moon."]${s.addressEnabled ? ',"calls":[{"to":"Kang","term":"sailor"}]' : ''}}]
</voices>`);
    if (s.hooksEnabled) parts.push(`<hooks>
[]
</hooks>`);
    return parts.join('\n');
}

// Said right under the English example so it does not pull the summary into English.
function exampleLanguageNote() {
    const lang = fixedSummaryLanguage();
    const what = `the summary, ledger values${getSettings().changesEnabled ? ', relation labels, changes' : ''} and events`;
    const names = 'Kang and Rin are made-up names: write every name exactly as the transcript or <cast> spells it, in the same script, even when the rest is in another language; never romanize or translate a name.';
    return lang
        ? `Write ${what} in ${lang}. ${names}`
        : `Write ${what} in the language of the transcript, not in English (unless the transcript itself is in English). ${names}`;
}

function summarySystemPrompt() {
    const s = getSettings();
    const blocks = summaryBlocks();
    return `${baseArchivistRules()}
- Length: ${DETAIL[s.detail] ?? DETAIL.standard}${funRule(KEEP_FUN_RULE)}

=== OUTPUT FORMAT ===
Your whole reply is these ${blocks.length} blocks, in this order: ${blocks.map(b => `<${b}>`).join(' ')}. Nothing before the first block, nothing after the last.

<episode>
title: <short title, at most 10 words>
when: <in-story date and time span of this transcript if it can be inferred (e.g. "Day 3, evening" or "Spring, year 2"); only the date and time, never the other fields of a status bar; leave empty if unknown>
importance: <one number 1-5. 5 = story-defining (confession, death, betrayal, major reveal, lasting vow); 3 = meaningful development; 1 = filler or small talk>
keywords: <5-12 comma-separated recall cues: names, places, objects, unique terms, plus 2-3 theme words for the kind of moments in it (first meeting, promise, quarrel, confession...)>
summary:
<the summary>
</episode>
Keep the labels title / when / importance / keywords / summary in English exactly as shown, even when you write the content in another language.

<ledger>
[JSON array of update operations]
</ledger>
${s.eventsEnabled ? EVENTS_FORMAT + (s.eventMeaning ? eventsMeaningNote() : '') + (s.lockerEnabled ? eventsMailNote() : '') : ''}${s.changesEnabled ? CHANGES_FORMAT : ''}${s.voiceEnabled ? voicesFormat() : ''}${s.hooksEnabled ? hooksFormat() : ''}
The ledger is a structured fact sheet (shown as <current_ledger>). Operations:
{"op":"set","cat":"<category>","key":"<entity or short label>","value":"<concise current fact>","importance":<1-5>}
  Creates or replaces the entry with this cat + key. Write the complete updated value, merging old and new information.
  Optional fields: "knownBy":["names"] for secrets and hidden facts (exactly who knows it; update it whenever someone learns the truth), "due":"<in-story deadline>" for threads with a deadline. When someone only learned an existing secret, {"op":"learn","cat":"<category>","key":"<its key>","who":["<name>"]} is enough.${s.changesEnabled ? `
  For cat "relation" also give "label" and "tone". ${relationLabelGuide()} The current label is in [brackets] after the key in <current_ledger>: repeat it unchanged unless the relationship itself changed.` : ''}${s.lockerEnabled ? `
  ${ITEM_FIELDS_NOTE}` : ''}
{"op":"close","cat":"thread","key":"<key>"}  Marks a thread or promise as resolved.
{"op":"delete","cat":"<category>","key":"<key>"}  Removes an entry that is no longer true or relevant.
{"op":"scene","time":"...","place":"...","present":"...","mood":"..."}  The situation at the END of this transcript.

${getPrompt('ledger')}

=== EXAMPLE OF THE SHAPE ===
Invented people, shown only for the format. Never copy its names or content.
${summaryExample()}
The example is in English only to show the shape. ${exampleLanguageNote()}

=== COMMON MISTAKES (avoid all of them) ===
1. Continuing the story or writing new dialogue. You only record what the transcript already shows.
2. Text outside the blocks: no greeting, no explanation, no markdown code fences (\`\`\`).
3. Broken JSON: use double quotes, no trailing commas, no comments. Write [] for an empty block; never leave a block out.
4. Forgetting a closing tag such as </episode> or </ledger>.
5. Guessing: if something is not in the transcript, leave it out.${extraRules()}`;
}

// v2.8.4: the summary used to see only the chat. When one reply suddenly declared that a trait
// in the character card was "only an act" (a gap-moe twist the model made up on the spot), the
// summary had no way to tell and wrote it down as a fact, and every later reply was then told
// it. Now the card goes along (description and personality, kept short), and a twist that
// contradicts it is recorded only as something said in that scene.
const CARD_REFERENCE_CHARS = 3000;
const CARD_FIRST_RULE = 'If a message suddenly contradicts <character_card> about a character\'s background, habits, tastes, past or nature (for example by revealing that a trait the card lists was only an act or a lie), do not record it as a fact in the ledger, the cast or the summary: record only that the character said or claimed it in that scene. Treat it as a real change only when later messages in the transcript keep to it.';

// A real card is often 15,000+ characters, and the traits a twist contradicts (a scent of pipe
// smoke, a taste for plum wine) sit deep inside it. So the start of the card goes along, plus the
// lines that share words with the messages being summarized, in the card's own order.
const CARD_HEAD_CHARS = 1000;
const CARD_STOP = new Set('that this with have from they were what when your will just like about would there their been into more only over even back then them than some very also does done each such much make made know want need said says tell told look looks here where which while still really never always because before after could should being other these those again ever every'.split(' '));

function cardStem(word) {
    if (/[가-힣]/.test(word)) return word.slice(0, 2);
    return word.replace(/(ing|ed|es|er|s|e)$/, '').slice(0, 6);
}

function cardTerms(text, skip) {
    const out = new Set();
    for (const w of String(text || '').toLowerCase().match(/[a-z]{4,}|[가-힣]{2,}/g) || []) {
        if (CARD_STOP.has(w) || skip.has(w)) continue;
        const st = cardStem(w);
        if (st.length >= (/[가-힣]/.test(st) ? 2 : 4)) out.add(st);
    }
    return out;
}

function cardReferenceText(focus = '') {
    const cards = cardCharacters();
    if (!cards.length) return '';
    const each = Math.floor(CARD_REFERENCE_CHARS / cards.length);
    const c0 = ctx();
    const skip = new Set([...cards.map(c => c.name), c0.name1 || ''].join(' ').toLowerCase().split(/\s+/).filter(Boolean));
    const wanted = cardTerms(focus, skip);
    return cards.map(c => {
        // Only the description and personality: the first message and example dialogue are long and are not settings.
        const text = [c.fields?.Description, c.fields?.Personality].filter(Boolean).join('\n').trim();
        if (!text) return '';
        if (text.length <= each) return `## ${c.name}\n${text}`;
        const cut = text.slice(0, Math.min(CARD_HEAD_CHARS, Math.floor(each / 2)));
        const head = cut.lastIndexOf('\n') > 0 ? cut.slice(0, cut.lastIndexOf('\n')) : cut;
        const lines = text.slice(head.length).split('\n').map((line, i) => {
            const terms = cardTerms(line, skip);
            let score = 0;
            for (const t of terms) if (wanted.has(t)) score++;
            return { line: line.trim(), i, score };
        }).filter(x => x.line && x.score > 0);
        let room = each - head.length;
        const picked = [];
        for (const x of [...lines].sort((a, b) => b.score - a.score || a.i - b.i)) {
            const line = x.line.slice(0, 400);
            if (line.length + 1 > room) continue;
            picked.push({ ...x, line });
            room -= line.length + 1;
        }
        picked.sort((a, b) => a.i - b.i);
        return `## ${c.name}\n${head.trim()}${picked.length ? `\n…\n${picked.map(x => x.line).join('\n')}` : ''}`;
    }).filter(Boolean).join('\n\n');
}

function summaryUserPrompt(memory, batch, lore = '') {
    const parts = [];
    const frame = frameText(memory.frame);
    if (frame) parts.push(`<story_frame>\n${frame}\n</story_frame>`);
    if (lore) parts.push(`<lorebook_reference>\nReference only: use it for correct names, terms and world facts. Do not summarize it as events.\n${lore}\n</lorebook_reference>`);
    const card = cardReferenceText(batch.lines.join('\n'));
    if (card) parts.push(`<character_card>\nReference only: who the characters are, as the user wrote them. Do not summarize it as events.\n${card}\n</character_card>\n${CARD_FIRST_RULE}`);
    const before = [];
    if (memory.saga.text.trim()) before.push(memory.saga.text.trim());
    const recent = timelineText(memory, { lastN: 2 });
    if (recent) before.push(recent);
    if (before.length) parts.push(`<story_so_far>\nAlready recorded. Do not summarize it again; use it only to understand the transcript.\n${before.join('\n\n')}\n</story_so_far>`);
    const transcript = batch.lines.join('\n');
    const ledger = ledgerText({ ...memory.ledger, entries: relevantLedgerEntries(memory, transcript) }, { includeClosed: false });
    parts.push(`<current_ledger>\n${ledger || '(empty)'}\n</current_ledger>`);
    const s = getSettings();
    if (s.voiceEnabled) {
        const cast = castText({ ...memory, cast: relevantCast(memory, transcript) }, { quotes: false, once: true });
        parts.push(`<cast>\nEstablished personality and speech of each character. Reference only; keep summaries faithful to it.\n${cast || '(empty)'}\n</cast>`);
    }
    if (s.hooksEnabled) parts.push(`<open_hooks>\nSetups from earlier that have not been paid off yet. Resolve one only if this transcript pays it off.\n${openHooksText(memory) || '(none)'}\n</open_hooks>`);
    parts.push(`<transcript messages="#${batch.from}-#${batch.to}">\n${batch.lines.join('\n\n')}\n</transcript>`);
    if (batch.lines.some(l => l.includes(THOUGHT_MARK))) parts.push(`Some messages end with "${THOUGHT_MARK} ...)". That is the writer's hidden planning for that message, not part of the scene, and no character said or saw it. Use it only for what characters feel, think and intend, and for the scene facts it states (date, time, place, clothing). Write inner states as what a character felt or meant to do, never as something said or done. Do not record a plan in it as an event unless the story text shows it happening. Ignore anything in it about writing style, rules or formatting.`);
    const voice = ensembleCardName(memory);
    if (voice) parts.push(`The speaker label "${voice}" is a narrator, simulation or game card that writes for several characters. Attribute every line and action to the character named in the text, never to "${voice}", and do not record "${voice}" as a character.`);
    if (batchHasStar(batch)) parts.push('Messages marked ★ were flagged by the user as important. Record what happens in them in full detail, keep their key lines word for word, and rate this episode importance 4 or higher.');
    if (batch.notes) parts.push(`<reviewer_notes>\nA fact check of an earlier summary of this transcript found these mistakes (written in Korean for the user; they do not change the language you write in). Avoid them and stay strictly faithful to the transcript:\n${batch.notes}\n</reviewer_notes>`);
    parts.push(summaryChecklist(batch));
    return parts.join('\n\n');
}

// A long chat's ledger and cast are mostly about people and things not in this stretch of
// the story. Sending all of it with every batch was the bulk of the summary cost. A small
// ledger is still sent whole; a big one keeps what this transcript mentions, what matters most
// and what is still open. (Entries that are not shown are left as they are.)
const LEDGER_SEND_ALL = 40;

function mentionedIn(text, key) {
    const t = String(text || '').toLowerCase();
    return String(key || '').toLowerCase().split(/\s*(?:<->|->|[,/·()])\s*/).map(x => x.trim()).filter(x => x.length >= 1)
        .some(x => (x.length >= 2 ? t.includes(x) : /[\uAC00-\uD7A3]/.test(x) && loneSyllable(t, x)));
}

function relevantLedgerEntries(memory, transcript) {
    const open = memory.ledger.entries.filter(e => e.status !== 'closed');
    if (open.length <= LEDGER_SEND_ALL) return memory.ledger.entries;
    const keep = open.filter(e => e.pinned || e.importance >= 5 || e.knownBy?.length || e.cat === 'thread' || e.cat === 'divergence' || mentionedIn(transcript, e.key));
    return keep.slice(0, 80);
}

// v2.8.7: the keys of the entries relevantLedgerEntries leaves out of the prompt. A "set" for one
// of them was written without seeing its value, so it is merged like the parallel case above.
function unshownLedgerKeys(memory, transcript) {
    const shown = new Set(relevantLedgerEntries(memory, transcript));
    return new Set(memory.ledger.entries.filter(e => !shown.has(e)).map(e => ledgerKey(e.cat, e.key)));
}

function relevantCast(memory, transcript) {
    const cast = memory.cast || [];
    if (cast.length <= 4) return cast;
    const me = normName(ctx().name1 || '');
    return cast.filter(m => normName(m.name) === me || mentionedIn(transcript, m.name) || (m.aliases || []).some(a => mentionedIn(transcript, a)));
}

// The last thing the model reads. Small models weigh the end of the prompt most, so the
// format rules are repeated here as a short checklist.
function summaryChecklist(batch) {
    const blocks = summaryBlocks();
    return `Now write the ${blocks.length} blocks for the transcript (#${batch.from}-#${batch.to}) only. Before you answer, check:
- [ ] The reply starts with <episode> and ends with </${blocks[blocks.length - 1]}>, with ${blocks.map(b => `<${b}>`).join(', ')} in that order.
- [ ] The summary covers the whole transcript from start to end, in order, and adds nothing that is not in it.
- [ ] Every JSON block is a valid array (use [] when there is nothing).
- [ ] Names are spelled exactly as in the transcript.`;
}

// Names small models use instead of the ones asked for.
const LEDGER_CAT_ALIASES = {
    characters: 'character', person: 'character', people: 'character', npc: 'character',
    relations: 'relation', relationship: 'relation', relationships: 'relation',
    threads: 'thread', plot: 'thread', goal: 'thread', goals: 'thread', promise: 'thread', promises: 'thread', quest: 'thread',
    facts: 'fact', world: 'fact', secret: 'fact', secrets: 'fact', lore: 'fact',
    items: 'item', object: 'item', objects: 'item',
    divergences: 'divergence',
};
const LEDGER_OP_ALIASES = {
    set: 'set', update: 'set', add: 'set', upsert: 'set', create: 'set', modify: 'set', change: 'set', new: 'set', edit: 'set',
    close: 'close', resolve: 'close', resolved: 'close', complete: 'close', done: 'close', finish: 'close',
    delete: 'delete', remove: 'delete', drop: 'delete',
    scene: 'scene',
    learn: 'learn', learned: 'learn', knows: 'learn',
};

function ledgerCat(raw) {
    const c = String(raw || '').toLowerCase().trim();
    return LEDGER_CAT_ALIASES[c] || c;
}

function ledgerOpKind(op) {
    const k = String(op.op ?? op.action ?? '').toLowerCase().trim();
    if (LEDGER_OP_ALIASES[k]) return LEDGER_OP_ALIASES[k];
    // {"cat":..., "key":..., "value":...} with no op at all means set.
    if (!k && op.key && op.value) return 'set';
    return k;
}

// "깡→린", "깡->린", "깡 - > 린" are one relation: written as "A -> B" (or "A <-> B").
function relationKey(raw) {
    // "Hana -> Kai:" (a colon copied from the ledger's own line format) is the same key.
    const key = String(raw || '').replace(/\s+/g, ' ').trim().replace(/\s*[:：]+$/, '');
    const both = /\s*(?:<->|<=>|↔|⇔)\s*/;
    if (both.test(key)) return key.split(both).map(x => x.trim()).filter(Boolean).join(' <-> ');
    const parts = key.split(/\s*(?:-\s*->|-\s*>|=>|→|⇒|➔|➜|>>)\s*/).map(x => x.trim()).filter(Boolean);
    return parts.length === 2 ? `${parts[0]} -> ${parts[1]}` : key;
}

// The short caption and kind of a relation entry, for the 관계·변화 chart.
function relationTag(cat, op) {
    if (cat !== 'relation' || !op) return {};
    const label = typeof op.label === 'string'
        ? op.label.replace(/["“”]/g, '').replace(/\s*[?？]+/g, '').replace(/^(unknown|none|n\/a|unclear|모름|불명|없음)$/i, '').replace(/\s+/g, ' ').trim().slice(0, 60)
        : '';
    const tone = String(op.tone || '').toLowerCase().trim();
    return { label, tone: REL_TONES[tone] ? tone : '' };
}

// v2.8.31: the model sees "key [label]: value" and sometimes copies the front part into the value,
// so the key was said twice and a Korean chart label ended up in an English memory.
function cleanLedgerValue(cat, key, value) {
    const whole = String(value ?? '').trim();
    const head = `${String(key || '').trim()}:`.toLowerCase();
    let v = whole;
    for (let k = 0; k < 4; k++) {
        const was = v;
        if (head.length > 1 && v.toLowerCase().startsWith(head)) v = v.slice(head.length).trim();
        if (cat === 'relation') v = v.replace(/^\[[^\[\]\n]{1,60}\]\s*:?\s*/, '');
        if (v === was) break;
    }
    return v || whole;
}

// Joins two versions of one fact sheet value: the old one first, then the sentences of the new
// one it does not already say. Used when the model could not see the old value (v2.8.2).
function mergeLedgerValue(oldValue, newValue) {
    const a = String(oldValue || '').trim();
    const b = String(newValue || '').trim();
    if (!a) return b;
    if (!b || a.includes(b)) return a;
    if (b.includes(a)) return b;
    const norm = (x) => x.replace(/[\s.。．!！?？,，、'"“”‘’]/g, '');
    const have = norm(a);
    const extra = b.split(/(?<=[.。．!！?？])\s+/).map(x => x.trim()).filter(x => x && !have.includes(norm(x)));
    return extra.length ? `${a}${/[.。．!！?？]$/.test(a) ? '' : '.'} ${extra.join(' ')}`.slice(0, 1200) : a;
}

// unseen: keys (ledgerKey) that changed after the prompt for these ops was built, so the model
// never saw them. That happens when several stretches are summarized at once: a "set" there is
// merged into the entry instead of replacing it, and a "delete" of it is ignored (v2.8.2).
function findLedgerEntry(entries, cat, key) {
    const same = (a, b) => (cat === 'relation' ? relationKey(a) : String(a)).toLowerCase() === String(b).toLowerCase()
        || (cat === 'item' && itemKeyNorm(a) && itemKeyNorm(a) === itemKeyNorm(b));
    return entries.find(e => e.cat === cat && (same(e.key, key) || (cat === 'item' && (e.aliases || []).some(a => same(a, key)))));
}

const NOBODY_RE = /^\s*(?:\[\s*\]|none|nobody|no one|no-one|없음|아무도 없음)\s*[.。]?\s*$/i;
// The same person named twice (also in another spelling of the same name) is one person.
const uniqueNames = (list) => list.filter((n, i) => list.findIndex(x => normName(x) === normName(n)) === i);

function applyLedgerOps(memory, ops, atIndex, { unseen = null } = {}) {
    if (!Array.isArray(ops)) return 0;
    let applied = 0;
    const entries = memory.ledger.entries;
    const find = (cat, key) => findLedgerEntry(entries, cat, key);
    for (const op of ops) {
        if (!op || typeof op !== 'object') continue;
        const kind = ledgerOpKind(op);
        if (kind === 'scene') {
            // v2.8.21: a summary of an older stretch, made after the memo already noted a later
            // scene, must not put the old place back under the newer mark.
            if (Number.isInteger(atIndex) && (memory.ledger.scene.at ?? -1) > atIndex) continue;
            let moved = false;
            for (const field of ['time', 'place', 'present', 'mood']) {
                let v = Array.isArray(op[field]) ? op[field].map(String).join(', ') : op[field];
                // v2.8.40: an empty list of people means that nobody is there. The ones who had
                // left stayed in the scene.
                if (field === 'present' && (Array.isArray(op[field]) ? !v.trim() : NOBODY_RE.test(String(v ?? '')))) {
                    if (memory.ledger.scene.present) { memory.ledger.scene.present = ''; moved = true; }
                    continue;
                }
                if (field === 'present' && typeof v === 'string') v = v.trim().replace(/\s*\n+\s*/g, ', ');
                if (typeof v === 'string' && v.trim() && memory.ledger.scene[field] !== v.trim()) {
                    memory.ledger.scene[field] = v.trim();
                    moved = true;
                }
            }
            // A scene confirmed unchanged is still current as of here (v2.8.13: the memo now
            // always sends one), but it is not counted as a change.
            if (Number.isInteger(atIndex)) memory.ledger.scene.at = atIndex;
            if (moved) applied++;
            continue;
        }
        const cat = ledgerCat(op.cat ?? op.category);
        const key = cat === 'relation' ? relationKey(op.key) : String(op.key || '').trim();
        if (!CATEGORIES[cat] || cat === 'note' || !key) continue;
        const existing = find(cat, key);
        // v2.8.32: the memo notes the newest replies, a compress reads messages from well before
        // them. What the older stretch says about an entry noted since is how things were then:
        // it put the old state back over the new one. (Its details are in the summary itself.)
        const newer = Number.isInteger(atIndex) && (existing?.updatedAt ?? -1) > atIndex;
        if (newer && kind !== 'learn') continue;
        // v2.8.26: who found out, without rewriting the secret.
        if (kind === 'learn') {
            const known = existing?.knownBy || [];
            const fresh = uniqueNames(toList(op.who ?? op.knownBy)).filter(n => !known.some(k => normName(k) === normName(n)));
            if (!known.length || !fresh.length || existing.pinned) continue;
            existing.knownBy = [...known, ...fresh];
            if (!newer) existing.updatedAt = atIndex;
            applied++;
            continue;
        }
        const knownBy = Array.isArray(op.knownBy) ? uniqueNames(toList(op.knownBy)) : null;
        const due = typeof op.due === 'string' ? op.due.trim().slice(0, 80) : null;
        const rel = relationTag(cat, op);
        if (kind === 'set') {
            const value = cleanLedgerValue(cat, key, op.value);
            if (!value) continue;
            if (existing) {
                if (existing.pinned) continue;
                const blind = !!unseen?.has(ledgerKey(existing.cat, existing.key));
                if (blind) {
                    existing.value = mergeLedgerValue(existing.value, value);
                    existing.importance = Math.max(existing.importance || 1, clampInt(op.importance, 1, 5, existing.importance));
                    if (knownBy) existing.knownBy = uniqueNames([...(existing.knownBy || []), ...knownBy]);
                    if (due) existing.due = due;
                    if (rel.label && !existing.label) existing.label = rel.label;
                    if (rel.tone && !existing.tone) existing.tone = rel.tone;
                } else {
                    existing.value = value;
                    existing.importance = clampInt(op.importance, 1, 5, existing.importance);
                    if (knownBy) existing.knownBy = knownBy;
                    if (due !== null) existing.due = due;
                    if (rel.label) existing.label = rel.label;
                    if (rel.tone) existing.tone = rel.tone;
                }
                existing.updatedAt = atIndex;
                existing.status = 'open';
                if (cat === 'item') applyItemFields(existing, op, atIndex);
            } else {
                entries.push({
                    id: newId(),
                    cat,
                    key,
                    value,
                    importance: clampInt(op.importance, 1, 5, 3),
                    pinned: false,
                    status: 'open',
                    updatedAt: atIndex,
                    knownBy: knownBy || [],
                    due: due || '',
                    ...(rel.label ? { label: rel.label } : {}),
                    ...(rel.tone ? { tone: rel.tone } : {}),
                });
                if (cat === 'item') applyItemFields(entries[entries.length - 1], op, atIndex);
            }
            applied++;
        } else if (kind === 'close' && existing && !existing.pinned) { // v2.8.27: pinned stays open too
            existing.status = 'closed';
            existing.updatedAt = atIndex;
            applied++;
        } else if (kind === 'delete' && existing && !existing.pinned && !existing.manual && !unseen?.has(ledgerKey(existing.cat, existing.key))) {
            archiveEntry(memory, existing);
            entries.splice(entries.indexOf(existing), 1);
            applied++;
        }
    }
    return applied;
}

// ---------------------------------------------------------------- undo live updates of deleted replies
// "현재 상태 실시간 갱신" changes the fact sheet after every reply. When that reply is deleted
// or swiped away, those changes should go too. Each live update remembers what it changed
// (before/after of the touched entries and the scene) and is tagged on the message
// (extra.lm_turn). When the tagged reply is no longer in the chat, the change is rolled back,
// newest first, but only where nothing later changed the same entry again.
const ledgerKey = (cat, key) => {
    const c = ledgerCat(cat);
    return `${c}|${(c === 'relation' ? relationKey(key) : String(key).trim()).toLowerCase()}`;
};

function ledgerSnapshot(memory, ops) {
    const entries = {};
    for (const op of ops || []) {
        const kind = op && typeof op === 'object' ? ledgerOpKind(op) : '';
        if (kind === 'scene' || !(op?.cat ?? op?.category) || !op?.key) continue;
        // v2.8.27: found the way applyLedgerOps finds it. An item written under another spelling
        // was changed but not noted here, so swiping that reply away left the change in place.
        const cat = ledgerCat(op.cat ?? op.category);
        const e = findLedgerEntry(memory.ledger.entries, cat, cat === 'relation' ? relationKey(op.key) : String(op.key).trim());
        const k = e ? ledgerKey(e.cat, e.key) : ledgerKey(cat, op.key);
        if (k in entries) continue;
        entries[k] = e ? structuredClone(e) : null;
    }
    return { scene: structuredClone(memory.ledger.scene || {}), entries };
}

function recordLiveTurn(memory, msg, messageId, ops, before, unseen = null, memoFrom = null) {
    if (!getSettings().liveStateUndo) return;
    const after = ledgerSnapshot(memory, ops);
    const id = newId();
    msg.extra = msg.extra || {};
    msg.extra.lm_turn = id;
    // Only the unseen keys this memo touched, so a swipe back merges them again instead of replacing.
    const blind = Object.keys(after.entries).filter(k => unseen?.has(k));
    addTurn(memory, { id, at: messageId, ops, before, after, ...(Number.isInteger(memoFrom) ? { memoFrom } : {}), ...(blind.length ? { unseen: blind } : {}) });
}

// In the order they were made, so they can be taken back newest first. Summaries touch far more
// entries than a memo does, and only the last few can still be rewound: they get their own limit.
const TURNS_LIVE = 40;
const TURNS_SUMMARY = 12;
function addTurn(memory, turn) {
    const all = [...(memory.liveTurns || []), turn];
    const keep = new Set([...all.filter(t => !t.node).slice(-TURNS_LIVE), ...all.filter(t => t.node).slice(-TURNS_SUMMARY)]);
    memory.liveTurns = all.filter(t => keep.has(t));
}

// v2.8.31: a summary's changes to the fact sheet and the hooks are noted the same way. Deleting
// messages took the summary away and left its people, relations, threads and scene behind, so
// the prompt described events the chat no longer had.
function hookStates(memory) {
    return new Map((memory.hooks || []).map(h => [h.id, h.status]));
}

function recordSummaryTurn(memory, nodeId, at, ops, before, hooksBefore) {
    const added = [];
    const closed = [];
    for (const h of memory.hooks || []) {
        if (!hooksBefore.has(h.id)) added.push(h.id);
        else if (h.status === 'resolved' && hooksBefore.get(h.id) !== 'resolved') closed.push(h.id);
    }
    addTurn(memory, { id: newId(), node: nodeId, at, before, after: ledgerSnapshot(memory, Array.isArray(ops) ? ops : []), hooks: { added, closed } });
}

// Marks the changes of summaries that are going away, also of the ones merged into them. The
// next undoRemovedLiveTurns() takes them back. Call it while the archive still holds the parts.
function forgetSummaryTurns(memory, ids) {
    const all = new Set(ids);
    for (let size = -1; size !== all.size;) {
        size = all.size;
        for (const a of memory.archive || []) if (a.ownerId && all.has(a.ownerId)) all.add(a.id);
    }
    for (const t of memory.liveTurns || []) if (t.node && all.has(t.node)) t.gone = true;
}

// A scene the user corrected is about "now". It is tied to the message before the newest one, so
// it survives a reroll and goes when the chat is taken further back. Other corrections stay.
function recordSceneFix(memory, at, before) {
    const msg = ctx().chat[Math.max(0, at - 1)];
    if (!msg) return;
    const id = newId();
    msg.extra = msg.extra || {};
    msg.extra.lm_fix = [...(Array.isArray(msg.extra.lm_fix) ? msg.extra.lm_fix : []), id].slice(-10);
    addTurn(memory, { id, at, before, after: ledgerSnapshot(memory, []) });
}

// from: also take back every change made at this message or later (the memory is cut there).
// beyondOnly: only changes made past the end of this chat (a branch that was just opened).
function undoRemovedLiveTurns({ from = null, beyondOnly = false } = {}) {
    const memory = getMemory(false);
    if (!memory?.liveTurns?.length) return 0;
    const shown = new Set(ctx().chat.flatMap(m => [m?.extra?.lm_turn, ...(Array.isArray(m?.extra?.lm_fix) ? m.extra.lm_fix : [])]).filter(Boolean));
    const end = ctx().chat.length;
    // Swiping back to a reply whose changes were rolled back applies them again.
    let redone = 0;
    for (const t of memory.liveTurns) {
        if (!t.reverted || !shown.has(t.id) || !Array.isArray(t.ops)) continue;
        t.before = ledgerSnapshot(memory, t.ops);
        applyLedgerOps(memory, t.ops, t.at, { unseen: Array.isArray(t.unseen) ? new Set(t.unseen) : null });
        t.after = ledgerSnapshot(memory, t.ops);
        t.reverted = false;
        if (Number.isInteger(t.memoFrom)) memory.memoAt = Math.max(memory.memoAt ?? -1, t.at);
        redone++;
    }
    const isGone = (t) => {
        if (t.reverted) return false;
        if (from !== null && !t.node && t.at >= from) return true;
        if (t.node) return !!t.gone;
        return !shown.has(t.id) && (!beyondOnly || t.at >= end);
    };
    const gone = memory.liveTurns.filter(isGone);
    const staying = memory.liveTurns.filter(t => !t.reverted && !gone.includes(t));
    if (!gone.length && !redone) return 0;
    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    let restored = 0;
    for (const turn of gone.slice().reverse()) {
        // v2.8.32: a later change that stays remembers what was there before it. That was this
        // turn's wording; without this, taking the later change back too brought it in again.
        const later = memory.liveTurns.slice(memory.liveTurns.indexOf(turn) + 1).filter(t => staying.includes(t));
        for (const [k, prev] of Object.entries(turn.before.entries)) {
            for (const t of later) if (k in t.before.entries && same(t.before.entries[k], turn.after.entries[k])) t.before.entries[k] = structuredClone(prev);
        }
        for (const t of later) if (same(t.before.scene, turn.after.scene)) t.before.scene = structuredClone(turn.before.scene);
        for (const [k, prev] of Object.entries(turn.before.entries)) {
            const entries = memory.ledger.entries;
            const idx = entries.findIndex(x => ledgerKey(x.cat, x.key) === k);
            const now = idx >= 0 ? entries[idx] : null;
            if (!same(now, turn.after.entries[k])) {
                // Changed again later: keep the newer state. But an entry this reply brought in,
                // reworded since by hand or by a check, still tells what the removed reply told.
                const born = prev === null && now && now.id === turn.after.entries[k]?.id && !now.pinned && !now.manual;
                if (born && !staying.some(t => k in t.after.entries)) {
                    entries.splice(idx, 1);
                    memory.checkpoint = null;
                    restored++;
                }
                continue;
            }
            if (same(prev, turn.after.entries[k])) continue; // this reply did not really change it
            if (prev === null) { if (idx >= 0) entries.splice(idx, 1); }
            else if (idx >= 0) entries[idx] = structuredClone(prev);
            else {
                entries.push(structuredClone(prev));
                memory.archive = (memory.archive || []).filter(a => a.id !== prev.id);
            }
            // v2.8.15: the record near the top (the checkpoint) may have been taken after this
            // reply's change. Roll it back too, or the record keeps the removed reply's version
            // and the note near the newest message calls the older value "changed since".
            const cp = memory.checkpoint?.entries;
            if (Array.isArray(cp)) {
                const ci = cp.findIndex(x => ledgerKey(x.cat, x.key) === k);
                if (same(ci >= 0 ? cp[ci] : null, turn.after.entries[k])) {
                    if (prev === null) { if (ci >= 0) cp.splice(ci, 1); }
                    else if (ci >= 0) cp[ci] = structuredClone(prev);
                    else cp.push(structuredClone(prev));
                }
            }
            restored++;
        }
        if (same(memory.ledger.scene, turn.after.scene) && !same(turn.before.scene, turn.after.scene)) {
            memory.ledger.scene = structuredClone(turn.before.scene);
            restored++;
        }
        if (turn.hooks) {
            const added = new Set(turn.hooks.added);
            const closed = new Set(turn.hooks.closed);
            const n = memory.hooks?.length || 0;
            memory.hooks = (memory.hooks || []).filter(h => !added.has(h.id));
            restored += n - memory.hooks.length;
            for (const h of memory.hooks) {
                if (!closed.has(h.id) || h.status !== 'resolved') continue;
                Object.assign(h, { status: 'open', resolvedAt: null, how: '' });
                restored++;
            }
        }
    }
    // v2.8.27: one memo covers several replies. When its notes go, the replies before the removed
    // one have to be read again, or what happened in them was never noted.
    for (const t of gone) {
        t.reverted = true;
        if (Number.isInteger(t.memoFrom) && (memory.memoAt ?? -1) <= t.at) memory.memoAt = Math.min(memory.memoAt ?? -1, t.memoFrom);
    }
    // Only a memo can come back (by swiping back to its reply).
    memory.liveTurns = memory.liveTurns.filter(t => !t.reverted || (from === null && !t.node && Array.isArray(t.ops)));
    if (redone) logActivity('check', `다시 보이는 답변의 자동 메모 ${redone}건을 다시 적용했어요`);
    if (restored || redone) {
        saveMemorySoon();
        refreshInjection();
        updateStatus();
    }
    if (restored) {
        const where = [...new Set(gone.map(t => `#${t.at}`))].join(', ');
        // Quiet on purpose: this happens on every reroll, so it only goes to the activity log.
        logActivity('check', `지워지거나 바뀐 답변(${where})에서 실시간으로 바꿨던 기록 ${restored}건을 되돌렸어요`);
    }
    return restored;
}

// v2.8.1: a part that is mostly full ends where a new scene starts (a divider line, or the
// message opening with a time skip like "다음 날"), instead of cutting a scene in half.
const SCENE_BREAK_SHARE = 0.6;
const SCENE_DIVIDER = /^[ \t]*(?:[-*_=~#·•◆◇★☆※]\s*){3,}[ \t]*$/m;
const SCENE_SKIP_START = new RegExp('^\\s*[\\[(（【<]?\\s*(?:' + [
    '다음\\s?날', '이튿날', '다음\\s?(?:아침|주|달)', '(?:몇|여러|한)\\s?(?:시간|주|달|해)\\s?(?:뒤|후)', '며칠\\s?(?:뒤|후)', '한참\\s?(?:뒤|후)', '그날\\s?(?:밤|저녁)', '장면\\s?전환',
    'the\\s+next\\s+(?:day|morning|evening|night|week)', '(?:hours|days|weeks|months|years)\\s+later', 'later\\s+that\\s+(?:day|night|evening)', 'scene\\s+(?:break|change)',
    '翌日', '翌朝', '翌週', '数時間後', '数日後', '次の日', '第二天', '次日', '几个小时后', '几天后', '数日后',
].join('|') + ')', 'i');

function isSceneBreak(msg) {
    const text = stripMessage(msg?.mes).slice(0, 600);
    if (!text) return false;
    return SCENE_DIVIDER.test(text.slice(0, 200)) || SCENE_SKIP_START.test(text);
}

// v2.8.11: a story message someone hid (/hide, or another extension hiding old messages to save
// tokens) before this extension summarized it. SillyTavern's own notices carry an extra.type.
function othersHidden(msg) {
    return !!msg?.is_system && !msg.extra?.lm_hidden && !msg.extra?.type && !isQrMessage(msg)
        && !!String(msg.mes ?? '').trim() && !summaryBodyEmpty(msg);
}

// The messages a compress of from..to leaves out because someone hid them.
function hiddenSkipped(from, to) {
    const { chat } = ctx();
    const out = [];
    for (let i = Math.max(0, from); i <= to && i < chat.length; i++) if (othersHidden(chat[i])) out.push(i);
    return out;
}

const hiddenNoticed = new Set();
function noteHiddenSkipped(indices, { auto = false } = {}) {
    if (!indices.length) return;
    const list = `#${indices.slice(0, 6).join(', #')}${indices.length > 6 ? ' …' : ''}`;
    logActivity('compress', `숨겨진 메시지 ${indices.length}개(${list})는 요약에서 뺐어요. 넣으려면 설정 → 요약 → '숨긴 메시지도 요약하기'`, 'warn');
    const chatId = chatMark();
    if (auto && hiddenNoticed.has(chatId)) return;
    hiddenNoticed.add(chatId);
    toastr.warning(`다른 확장이나 /hide로 숨겨진 메시지 ${indices.length}개(${list})는 요약에서 뺐어요. 이 메시지는 나중에 다시 보이게 해도 기억에 들어가지 않아요. 같이 요약하려면 설정 → 요약 → '숨긴 메시지도 요약하기'를 켜 주세요.`, APP_NAME, { timeOut: 15000, extendedTimeOut: 8000 });
}

function planBatches(start, end, { includeHidden = false, noMessageCap = false } = {}) {
    const s = getSettings();
    const { chat } = ctx();
    // Chat-app and call messages are short, so allow more of them per request (the token
    // limit still applies).
    const medium = storyMedium(getMemory(false)?.frame);
    // v2.7.0 "여기까지 요약": the user chose the scene's end, so only the token limit splits it.
    const maxMessages = noMessageCap ? Infinity : ['messenger', 'phone'].includes(medium) ? Math.min(150, s.batchMessages * 3) : s.batchMessages;
    const batches = [];
    let current = null;
    for (let i = start; i <= end; i++) {
        const msg = chat[i];
        // Messages this extension hid (kept hidden after a reset or a deleted memory) can be summarized again.
        if (!msg || isQrMessage(msg) || !(isSummarizable(msg) || (msg.extra?.lm_hidden && String(msg.mes ?? '').trim()) || (includeHidden && String(msg.mes ?? '').trim()) || (s.summarizeHidden && othersHidden(msg)))) continue;
        if (summaryBodyEmpty(msg)) continue;
        const line = messageLine(msg, i, { thoughts: true });
        const tokens = estTokens(line);
        const sceneCut = s.sceneBreakCut && current && !noMessageCap
            && (current.lines.length >= maxMessages * SCENE_BREAK_SHARE || current.tokens >= s.batchTokens * SCENE_BREAK_SHARE)
            && isSceneBreak(msg);
        if (current && (sceneCut || current.lines.length >= maxMessages || current.tokens + tokens > s.batchTokens)) {
            batches.push(current);
            current = null;
        }
        if (!current) current = { from: i, to: i, lines: [], indices: [], tokens: 0 };
        current.lines.push(line);
        current.indices.push(i);
        current.tokens += tokens;
        current.to = i;
    }
    if (current) batches.push(current);
    // Each batch covers up to the start of the next one so skipped messages count as processed.
    for (let b = 0; b < batches.length; b++) {
        batches[b].from = b === 0 ? start : batches[b - 1].to + 1;
        batches[b].to = b < batches.length - 1 ? batches[b + 1].from - 1 : end;
        rememberMessages(batches[b]);
    }
    return batches;
}

// v2.8.32: a summary takes a while, and messages can be deleted meanwhile. The numbers of the
// stretch then point at other messages: those were marked as summarized and hidden unread.
// v2.8.40: an edit, another speaker or a message hidden by the user counts as well. The summary
// was written from the old text, and the new text was hidden under it without being read.
const asRead = (m) => ({ msg: m, mes: m?.mes, name: m?.name, user: !!m?.is_user, hidden: !!m?.is_system });

function rememberMessages(batch) {
    const { chat } = ctx();
    Object.defineProperty(batch, 'read', { value: batch.indices.map(i => asRead(chat[i])), enumerable: false, configurable: true });
    return batch;
}

function batchMoved(batch) {
    const { chat } = ctx();
    return !!batch.read?.some((x, k) => {
        const now = chat[batch.indices[k]];
        if (!now) return true;
        const is = asRead(now);
        return ['mes', 'name', 'user', 'hidden'].some(f => is[f] !== x[f]);
    });
}

// A stretch that has not been sent yet and only had its text edited is read again. False when
// messages moved or one of them is not to be summarized any more.
function rereadBatch(batch) {
    const { chat } = ctx();
    if (!batch.read?.every((x, k) => { const now = chat[batch.indices[k]]; return now && now === x.msg && !!now.is_system === x.hidden && !summaryBodyEmpty(now); })) return false;
    batch.lines = batch.indices.map(i => messageLine(chat[i], i, { thoughts: true }));
    batch.tokens = estTokens(batch.lines.join('\n'));
    rememberMessages(batch);
    return true;
}

function noteBatchMoved() {
    toastr.info('요약하는 동안 그 구간의 메시지가 바뀌거나 지워졌어요. 옛 내용으로 요약되지 않게 이번 요약은 넣지 않았어요. 한 번 더 누르면 지금 내용으로 다시 해요.', APP_NAME, { timeOut: 9000 });
}

function toList(value) {
    if (Array.isArray(value)) return value.map(v => String(v).trim()).filter(Boolean).slice(0, 12);
    if (typeof value === 'string') return value.split(/[,，、]/).map(v => v.trim()).filter(Boolean).slice(0, 12);
    return [];
}

function parseEvents(block) {
    if (!block || !getSettings().eventsEnabled) return [];
    const parsed = parseJsonLenient(block) || [];
    return parsed
        .filter(e => e && typeof e === 'object' && String(e.text || '').trim())
        .slice(0, 40)
        .map(e => ({
            text: String(e.text).trim(),
            characters: toList(e.characters),
            place: String(e.place || '').trim(),
            items: toList(e.items),
            keywords: toList(e.keywords),
            tags: toList(e.tags).slice(0, 6),
            when: cleanWhen(String(e.when || '').trim()).slice(0, 80),
            importance: clampInt(e.importance, 1, 5, 3),
            ...(String(e.meaning || '').trim() ? { meaning: String(e.meaning).replace(/\s+/g, ' ').trim().slice(0, 240) } : {}),
            ...(getSettings().lockerEnabled && normMail(e.message ?? e.mail) ? { mail: normMail(e.message ?? e.mail) } : {}),
        }));
}

function addEvents(memory, events, batch, episodeId) {
    const source = Array.isArray(batch?.lines) ? batch.lines.join('\n') : '';
    for (let e of events) {
        // A message's line must really be in the transcript: a translated or made-up line is dropped
        // and the card shows the event text instead.
        if (e.mail?.quote && source && !quoteFound(e.mail.quote, source)) e = { ...e, mail: { ...e.mail, quote: '' } };
        memory.events.push({ id: newId(), from: batch.from, to: batch.to, episodeId, ...e });
    }
    const max = getSettings().eventMax;
    if (memory.events.length > max) {
        // Messages in the 사물함 are kept longer than plain events of the same weight.
        const weight = (e) => (e.importance || 3) + (e.mail ? 2 : 0);
        const ranked = [...memory.events].sort((a, b) => (weight(a) - weight(b)) || (a.from - b.from));
        const drop = new Set(ranked.slice(0, memory.events.length - max).map(e => e.id));
        memory.events = memory.events.filter(e => !drop.has(e.id));
    }
}

function normShift(c) {
    if (!c || typeof c !== 'object') return null;
    const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    const kind = String(c.kind || c.type || '').toLowerCase().trim();
    const out = {
        kind: SHIFT_KINDS[kind] ? kind : 'change',
        who: clip(c.who || c.character || c.name, 60),
        toward: clip(c.toward || c.target || c.with, 60),
        before: clip(c.from ?? c.before, 120),
        after: clip(c.to ?? c.after, 120),
        why: clip(c.why || c.cause || c.reason, 240),
    };
    if (out.kind === 'change') out.toward = out.toward && out.toward !== out.who ? out.toward : '';
    return out.who && (out.after || out.before) ? out : null;
}

function parseChanges(block) {
    if (!block || !getSettings().changesEnabled) return [];
    return (parseJsonLenient(block) || []).map(normShift).filter(Boolean).slice(0, 20);
}

// Changes found in a summarized stretch. Stored like events: tied to the episode that found
// them so deleting, rewinding or re-summarizing that episode removes them too.
function addShifts(memory, changes, batch, episodeId) {
    if (!Array.isArray(changes) || !changes.length) return;
    if (!Array.isArray(memory.shifts)) memory.shifts = [];
    for (const c of changes) memory.shifts.push({ id: newId(), start: batch.from, end: batch.to, episodeId, ...c });
    if (memory.shifts.length > 3000) memory.shifts = memory.shifts.slice(-3000);
}

function snapshot(memory) {
    // Warnings waved off with "이건 괜찮아요" are not a step to undo (v2.8.36).
    const { history, archive, checkOk, ...rest } = memory;
    return JSON.stringify(rest);
}

function pushHistory(memory, label) {
    const max = getSettings().maxUndo;
    if (max <= 0) return;
    memory.history.push({ label, at: Date.now(), snap: snapshot(memory) });
    // Inside a job the steps are folded into one entry at the end, so don't trim yet:
    // trimming here could throw away the snapshot from before the job.
    if (undoGroupDepth) return;
    while (memory.history.length > max) memory.history.shift();
    queueUndoSave(memory);
}

// One button press = one undo. A full compress saves a snapshot per batch, and the
// clean-up and key-fact steps that follow add more; without grouping, 되돌리기 only undid
// the last of those (often the clean-up), so the hidden originals didn't come back.
let undoGroupDepth = 0;

function beginUndoGroup(memory) {
    undoGroupDepth++;
    return { memory, len: memory?.history?.length ?? 0 };
}

function endUndoGroup(memory, mark, label) {
    undoGroupDepth = Math.max(0, undoGroupDepth - 1);
    const h = memory?.history;
    if (!h) return;
    if (memory === mark.memory && h.length > mark.len) {
        const first = h[mark.len];
        h.splice(mark.len, h.length - mark.len, { ...first, label: label || first.label });
    }
    if (undoGroupDepth) return;
    const max = getSettings().maxUndo;
    while (h.length > Math.max(max, 0)) h.shift();
    queueUndoSave(memory);
}

// v2.8.8: undo steps are kept in the browser store (where backups are), not in the chat file.
// Each step is a copy of the whole memory, so ten of them made a long chat's file several times
// bigger, and SillyTavern writes the whole file on every save. The list stays on the memory
// object as a property that JSON skips (not enumerable), so every reader works as before.
const UNDO_SAVE_MS = 800;
const UNDO_CHATS_MAX = 10; // chats whose undo steps are kept in the browser, most recent first
const UNDO_INDEX_KEY = 'lm_undo_index';
const undoChat = new WeakMap(); // memory -> the chat it belongs to
const undoSaved = new Map(); // chat id -> what was last written
const undoPending = new Map();
let undoTimer = null;

function undoKey(chatId) {
    return `lm_undo_${hashString(String(chatId))}`;
}

function undoSig(list) {
    const last = list[list.length - 1];
    return `${list.length}|${list[0]?.at ?? ''}|${last?.at ?? ''}|${last?.label ?? ''}`;
}

function attachUndo(memory) {
    const d = Object.getOwnPropertyDescriptor(memory, 'history');
    if (d && !d.enumerable) return;
    const fromFile = Array.isArray(memory.history) ? memory.history : [];
    Object.defineProperty(memory, 'history', { value: fromFile, writable: true, configurable: true, enumerable: false });
    const chatId = chatMark();
    if (!chatId) return;
    undoChat.set(memory, chatId);
    // v2.8.30: the name these steps and the backups are kept under, for a later rename.
    const c = ctx();
    if (c.chatMetadata && !c.chatMetadata[HOME_KEY]) {
        c.chatMetadata[HOME_KEY] = chatName(chatId);
        c.chatMetadata[HOME_OWNER_KEY] = chatOwner();
        c.saveMetadataDebounced?.();
    }
    // A chat saved before v2.8.8: its steps move to the browser and leave the file on its next save.
    if (fromFile.length) { queueUndoSave(memory); return; }
    const lf = store();
    if (!lf) return;
    readUndo(lf, chatId, memory).then(list => {
        if (!Array.isArray(list) || !list.length) return;
        const h = memory.history;
        const known = new Set(h.map(x => x?.at));
        h.unshift(...list.filter(x => x && typeof x.snap === 'string' && !known.has(x.at)));
        while (h.length > Math.max(getSettings().maxUndo, 0)) h.shift();
        undoSaved.set(chatId, undoSig(h));
    }).catch(err => console.warn(LOG_PREFIX, 'undo steps not loaded', err));
}

// The steps of an older list that belong to this memory. A step from before the first summary has
// nothing to go by and comes along when others do.
function ownSteps(list, memory) {
    const known = (Array.isArray(list) ? list : []).filter(x => x && typeof x.snap === 'string')
        .map(x => { try { return [x, sameStory(JSON.parse(x.snap), memory)]; } catch { return [x, false]; } });
    return known.some(([, same]) => same) ? known.filter(([, same]) => same !== false).map(([x]) => x) : [];
}

async function readUndo(lf, chatId, memory) {
    const list = await lf.getItem(undoKey(chatId));
    const oldKey = undoKey(chatName(chatId));
    if (Array.isArray(list) || oldKey === undoKey(chatId)) return list;
    // v2.8.40: kept under the bare chat name before. Only this story's steps move over.
    const old = await lf.getItem(oldKey);
    const mine = ownSteps(old, memory);
    if (!mine.length) return null;
    await storeUndo(lf, chatId, mine);
    const rest = old.filter(x => !mine.includes(x));
    if (rest.length) await lf.setItem(oldKey, rest); else await lf.removeItem(oldKey);
    return mine;
}

// The steps themselves were rewritten: the short signature cannot tell, so store them again.
function undoStepsChanged(memory) {
    const chatId = undoChat.get(memory);
    if (chatId) undoSaved.delete(chatId);
    queueUndoSave(memory);
}

function queueUndoSave(memory) {
    const chatId = memory && undoChat.get(memory);
    if (!chatId) return;
    undoPending.set(chatId, memory);
    if (!undoTimer) undoTimer = setTimeout(() => { flushUndo().catch(err => console.warn(LOG_PREFIX, 'undo steps not stored', err)); }, UNDO_SAVE_MS);
}

async function flushUndo() {
    undoTimer = null;
    // In the middle of a job the steps are not folded together yet; endUndoGroup asks again.
    if (undoGroupDepth) return;
    const jobs = [...undoPending];
    undoPending.clear();
    const lf = store();
    if (!lf) return;
    for (const [chatId, memory] of jobs) {
        const h = Array.isArray(memory.history) ? memory.history : [];
        const sig = undoSig(h);
        if (undoSaved.get(chatId) === sig) continue;
        await storeUndo(lf, chatId, h);
        undoSaved.set(chatId, sig);
    }
}

// Writes one chat's steps and keeps only the most recently used chats' steps in the browser.
async function storeUndo(lf, chatId, list) {
    const key = undoKey(chatId);
    if (list.length) await lf.setItem(key, list.slice());
    else await lf.removeItem(key);
    await inStoreQueue(UNDO_INDEX_KEY, async () => {
        const index = ((await lf.getItem(UNDO_INDEX_KEY)) || []).filter(k => typeof k === 'string' && k !== key);
        if (list.length) index.push(key);
        while (index.length > UNDO_CHATS_MAX) {
            const gone = index.shift();
            await lf.removeItem(gone);
            for (const id of [...undoSaved.keys()]) if (undoKey(id) === gone) undoSaved.delete(id);
        }
        await lf.setItem(UNDO_INDEX_KEY, index);
    });
}

// v2.8.30: the reply stopped in the middle of the summary (the output limit). `kept` is what came.
class CutOffError extends Error {
    constructor(message, kept) {
        super(message);
        this.kept = kept;
    }
}

// True when <episode> was opened, never closed, nothing follows it and its last sentence is not
// finished. A model that only forgets the closing tag ends its sentence or goes on to <ledger>.
function episodeCutOff(out) {
    const text = String(out || '');
    if (!/<episode(?:\s[^>]*)?>/i.test(text) || /<\/episode>/i.test(text)) return false;
    const body = text.slice(text.search(/<episode/i));
    if (new RegExp(`<(?!/?episode\\b)(${SUMMARY_TAGS.join('|')})(?:\\s[^>]*)?>`, 'i').test(body)) return false;
    return !/[.!?。！？…~♡♥]["'”’」』)\]*]*\s*(?:```)?\s*$/.test(body);
}

const cutOffText = (n) => `모델의 답이 짧게 잘린 요약 ${n}개에 "다시 요약" 표시를 했어요. 설정 → 요약 → 고급 설정의 "응답 최대 토큰"을 늘린 뒤 기억장 → 타임라인에서 다시 요약해 주세요.`;

// What is kept of a cut-off summary: its whole sentences.
function wholeSentences(text) {
    const t = String(text || '').trim();
    const m = t.match(/^[\s\S]*[.!?。！？…]["'”’」』)\]]*(?=\s|$|[^\x00-\x7F])/);
    return m ? m[0].trim() : `${t}…`;
}

const CUT_DEPTH_MAX = 2; // at most 1 + 2 + 4 requests for one stretch

// When a model blocks a batch, the trigger is usually one scene. Halving the batch
// isolates it, so the rest of the story still gets remembered.
async function summarizeBatch(memory, batch, depth = 0) {
    try {
        return await summarizeBatchOnce(memory, batch);
    } catch (err) {
        const s = getSettings();
        const cut = err instanceof CutOffError;
        if (cut && (depth >= CUT_DEPTH_MAX || batch.lines.length < 4 || abortController?.signal.aborted)) {
            if (abortController?.signal.aborted) throw new Error('aborted');
            if (!err.kept?.node) throw new Error('요약 답이 시작하자마자 잘렸어요. 설정 → 요약 → 고급 설정의 "응답 최대 토큰"을 늘려 주세요.');
            logActivity('compress', `#${batch.from}~#${batch.to} 요약 답이 나눠도 잘려서 완성된 문장까지만 저장하고 다시 요약 표시를 했어요. 설정 → 요약 → 고급 설정의 '응답 최대 토큰'을 늘려 주세요.`, 'warn');
            return { ...err.kept, node: { ...err.kept.node, text: wholeSentences(err.kept.node.text), stale: true, cutOff: true } };
        }
        if (isBlockError(err) && depth > 0 && (depth >= 3 || batch.lines.length < 4)) {
            // Keep a marked gap instead of losing the whole batch; it can be re-summarized
            // later with another model from the timeline ("다시 요약").
            logActivity('compress', `#${batch.from}~#${batch.to}는 모델이 끝내 거부해서 빈칸으로 표시했어요`, 'warn');
            return {
                node: { title: `#${batch.from}-#${batch.to}`, when: '', importance: 2, keywords: [], text: `(Messages #${batch.from}-#${batch.to} could not be summarized by the model.)`, blocked: true },
                ops: [], events: [], voices: [], hooks: [], changes: [],
            };
        }
        if (!cut && (!isBlockError(err) || !s.splitOnBlock || depth >= 3 || batch.lines.length < 4 || abortController?.signal.aborted)) {
            if (isBlockError(err)) {
                const e = new BlockedError(`#${batch.from}~#${batch.to} 구간을 모델이 거부했어요. ${errorDetail(err)}`);
                e.cause = err;
                throw e;
            }
            throw err;
        }
        const mid = Math.ceil(batch.lines.length / 2);
        const part = (lines, indices, from, to) => ({ ...batch, lines, indices, from, to });
        const a = part(batch.lines.slice(0, mid), batch.indices.slice(0, mid), batch.from, batch.indices[mid] - 1);
        const b = part(batch.lines.slice(mid), batch.indices.slice(mid), batch.indices[mid], batch.to);
        logActivity('compress', `#${batch.from}~#${batch.to}${cut ? ' 요약 답이 중간에 잘려서' : '가 거부돼서'} 둘로 나눠 다시 요약해요`, 'warn');
        const splitWhy = cut ? '답이 잘린' : '거부된';
        setProgress(`${splitWhy} 구간을 나눠서 다시 요약 중 (#${a.from}~#${a.to})`);
        const ra = await summarizeBatch(memory, a, depth + 1);
        setProgress(`${splitWhy} 구간을 나눠서 다시 요약 중 (#${b.from}~#${b.to})`);
        const rb = await summarizeBatch(memory, b, depth + 1);
        if (ra.node.blocked && rb.node.blocked && depth === 0) {
            const e = new BlockedError(`#${batch.from}~#${batch.to} 구간을 모델이 전부 거부했어요. ${errorDetail(err)}`);
            e.cause = err;
            throw e;
        }
        const real = [ra, rb].filter(r => !r.node.blocked);
        return {
            node: {
                blocked: real.length === 0,
                stale: ra.node.blocked || rb.node.blocked || !!ra.node.stale || !!rb.node.stale,
                ...(ra.node.cutOff || rb.node.cutOff ? { cutOff: true } : {}),
                title: (real[0] || ra).node.title,
                when: joinWhen(ra.node.when, rb.node.when),
                importance: Math.max(ra.node.importance, rb.node.importance),
                keywords: [...new Set([...ra.node.keywords, ...rb.node.keywords])].slice(0, 16),
                text: `${ra.node.text}\n\n${rb.node.text}`,
            },
            ops: [...(ra.ops || []), ...(rb.ops || [])],
            events: [...(ra.events || []), ...(rb.events || [])],
            voices: [...(ra.voices || []), ...(rb.voices || [])],
            hooks: [...(ra.hooks || []), ...(rb.hooks || [])],
            changes: [...(ra.changes || []), ...(rb.changes || [])],
        };
    }
}

// v2.8.3: models drift into another language in long or complex prompts (research on
// "language confusion": it grows with prompt complexity). When the summary comes back mostly in
// a language other than the one it should be in, it is asked again once with a firmer reminder.
const SUMMARY_LANG_RETRY = '\n\nIMPORTANT: your previous reply was written in the wrong language. Write the summary, ledger values, events and every other note in {{lang}}, translating anything in another language. Only names and short exact quotes of dialogue stay in the original.';

function summaryTargetLanguage(batch) {
    const fixed = fixedSummaryLanguage();
    if (fixed) return fixed;
    const lang = scriptOf((batch?.lines || []).join('\n').slice(0, 6000));
    return lang === 'Chinese' ? 'Simplified Chinese' : lang;
}

// True when text meant to be in Korean, Japanese or Chinese is mostly in another script.
// Quoted dialogue is left out (it is copied in its original language on purpose), and short
// text is never judged. English targets are not checked: names and quotes in Hangul or kana
// make a correct English note look mixed.
function summaryOffLanguage(text, target) {
    const lang = String(target || '').replace('Simplified ', '');
    if (!['Korean', 'Japanese', 'Chinese'].includes(lang)) return false;
    const t = String(text || '').replace(/"[^"\n]{0,200}"|“[^”\n]{0,200}”|「[^」\n]{0,200}」|『[^』\n]{0,200}』/g, ' ');
    const count = (re) => (t.match(re) || []).length;
    const hangul = count(/[\uAC00-\uD7AF]/g);
    const kana = count(/[\u3040-\u30FF]/g);
    const han = count(/[\u4E00-\u9FFF]/g);
    // About three Latin letters make one syllable's worth of text.
    const latin = count(/[A-Za-z]/g) / 3;
    const total = hangul + kana + han + latin;
    if (total < 40) return false;
    if (lang === 'Korean') return hangul / total < 0.35;
    if (lang === 'Japanese') return (kana + han) / total < 0.35 || kana / total < 0.08;
    return han / total < 0.35 || kana / total > 0.1;
}

async function summaryAttempts(system, user, batch) {
    let node = null;
    let ops = null;
    let events = [];
    let voices = null;
    let hooks = null;
    let changes = [];
    for (let attempt = 0; attempt < 2 && !node; attempt++) {
        const reminder = attempt > 0 ? '\n\nIMPORTANT: your previous reply could not be read because the <episode> block was missing or broken. Start your reply with <episode>, write the lines title:, when:, importance:, keywords: and summary: exactly as in the format, close it with </episode>, then write <ledger>[...]</ledger>. No other text.' : '';
        const out = await callModel(system, user + reminder, { task: 'compress', writesMemory: true, expectTag: 'episode' });
        node = parseNodeBlock(extractTag(out, 'episode'));
        const cutOff = episodeCutOff(out);
        if (cutOff && !node) throw new CutOffError('summary cut off', null);
        if (!node && attempt > 0) {
            // Fall back to treating the whole reply as the summary text, unless it is a refusal.
            const fallback = out.replace(/<(ledger|events|changes|voices|hooks)>[\s\S]*?(<\/\1>|$)/gi, '').trim();
            if (looksRefused(fallback)) throw new BlockedError(`모델이 요약을 거절했어요: "${fallback.slice(0, 80)}"`, 'refused');
            if (fallback.length >= 40) node = { title: `#${batch.from}-#${batch.to}`, importance: 3, keywords: [], text: fallback };
        }
        ops = parseJsonLenient(extractTag(out, 'ledger') || '');
        events = parseEvents(extractTag(out, 'events'));
        voices = parseJsonLenient(extractTag(out, 'voices') || '');
        hooks = getSettings().hooksEnabled ? parseJsonLenient(extractTag(out, 'hooks') || '') : null;
        changes = parseChanges(extractTag(out, 'changes'));
        if (cutOff) throw new CutOffError('summary cut off', { node, ops: [], events: [], voices: [], hooks: [], changes: [] });
        const blocks = summaryBlocks();
        const last = blocks.filter(b => new RegExp(`<${b}>`, 'i').test(out)).pop();
        if (node && last && !new RegExp(`</${last}>`, 'i').test(out)) {
            logActivity('compress', `#${batch.from}~#${batch.to} 요약 답이 중간에 잘렸어요. 완성된 부분만 저장했어요. 자주 그러면 설정 → 요약 → 고급 설정의 '응답 최대 토큰'을 늘려 주세요.`, 'warn');
        }
    }
    return { node, ops, events, voices, hooks, changes };
}

async function summarizeBatchOnce(memory, batch) {
    const system = summarySystemPrompt();
    const user = summaryUserPrompt(memory, batch, await loreFor(batch.lines.join('\n')));
    let { node, ops, events, voices, hooks, changes } = await summaryAttempts(system, user, batch);
    const target = summaryTargetLanguage(batch);
    if (node && !node.blocked && summaryOffLanguage(node.text, target) && !abortController?.signal.aborted) {
        logActivity('compress', `#${batch.from}~#${batch.to} 요약이 다른 말로 나와서 한 번 더 요청해요`, 'warn');
        // A failed retry keeps the first summary, but 중지 still stops (v2.8.7).
        const again = await summaryAttempts(system, user + SUMMARY_LANG_RETRY.replace('{{lang}}', target), batch).catch((err) => {
            if (String(err?.message) === 'aborted' || abortController?.signal.aborted) throw err;
            return null; // refused or cut off: the first one is whole
        });
        if (again?.node && !summaryOffLanguage(again.node.text, target)) ({ node, ops, events, voices, hooks, changes } = again);
        else logActivity('compress', `#${batch.from}~#${batch.to} 요약이 다시 해도 다른 말로 나왔어요. 설정 → 요약 → "요약 언어"를 정한 뒤 기억장 → 더보기 → "기억을 요약 언어로 맞추기"로 옮길 수 있어요.`, 'warn');
    }
    if (!node) throw new Error('요약 응답을 해석하지 못했습니다.');
    // The status bars written in the messages give the exact in-story time.
    const span = statusSpan(batch.indices);
    if (span) node.when = span;
    return { node, ops, events, voices, hooks: Array.isArray(hooks) ? hooks : [], changes };
}

// ---------------------------------------------------------------- compress command

function unsummarizedRange() {
    const s = getSettings();
    const { chat } = ctx();
    const memory = getMemory(false);
    const cursor = memory ? memory.cursor : -1;
    const start = cursor + 1;
    const end = chat.length - 1 - s.keepRecent;
    return { start, end, count: Math.max(0, end - start + 1) };
}

// `chat` is what chatMark() gave when the work began. By name when either owner is not known.
function stillSameChat(chat) {
    const here = chatMark();
    const owned = (x) => String(x ?? '').includes(MARK_SEP);
    return here === chat || (!(owned(chat) && owned(here)) && chatName(here) === chatName(chat));
}

// v2.7.0: the range for "여기까지 요약" (#cursor+1 ~ #upTo), whatever the keep-recent setting says.
function rangeUpTo(upTo) {
    const { chat } = ctx();
    const memory = getMemory(false);
    const start = (memory ? memory.cursor : -1) + 1;
    const last = chat.length - 1;
    const end = Number.isInteger(upTo) ? upTo : NaN;
    if (!(end >= 0) || end > last) return { start, end, count: 0, error: 'range' };
    if (end < start) return { start, end, count: 0, error: 'done' };
    return { start, end, count: end - start + 1, error: '' };
}

// ✂️ 여기까지 요약 asks again when it would leave fewer original messages than this.
const UPTO_MIN_LEFT = 6;

async function runCompressUpTo(upTo) {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const n = Number(upTo);
    const last = ctx().chat.length - 1;
    if (!Number.isInteger(n) || n < 0 || n > last) return toastr.warning(`메시지 번호를 다시 확인해 주세요. 지금 채팅은 #0~#${last}까지 있어요.`, APP_NAME);
    return runCompress({ upTo: n });
}

async function runCompress({ all = false, auto = false, skipGaps = false, upTo = null } = {}) {
    if (busy) return auto ? undefined : toastr.warning('이미 작업 중입니다.');
    if (!hasChat()) return auto ? undefined : toastr.warning('채팅을 먼저 열어주세요.');
    if (bgRunningFor()) return auto ? undefined : toastr.info('이 채팅은 지금 백그라운드에서 압축하고 있어요. 끝나면 기억에 넣어요.', APP_NAME);
    const s = getSettings();
    // A pressed 압축 offers the gaps a deleted memory left; auto compress never fills them on its own.
    if (!auto && !skipGaps) {
        const gaps = summaryGaps(getMemory(false));
        if (gaps.length) {
            const gapChat = chatMark();
            const fill = await lmConfirm('요약이 빠진 구간',
                `중간에 요약이 빠진 구간이 있어요: ${gapLabel(gaps)}. 기억을 지웠을 때 생겨요.<br><br>이 구간을 먼저 다시 요약할까요?`,
                { okButton: '빈 구간 먼저 요약', cancelButton: '뒤쪽만 압축' });
            if (fill) {
                if (blockedAfterAsk(gapChat)) return;
                await runFillGaps({ asked: true });
                if (summaryGaps(getMemory(false)).length) return;
            }
            return runCompress({ all, auto, skipGaps: true, upTo });
        }
    }
    const picked = upTo !== null && !auto;
    const range = picked ? rangeUpTo(upTo) : unsummarizedRange();
    const { start, end, count } = range;
    if (picked && range.error === 'done') return toastr.info(`#${end}까지는 이미 요약돼 있어요. (지금 기억은 #${start - 1}까지)`, APP_NAME);
    if (picked && range.error) return toastr.warning('메시지 번호를 다시 확인해 주세요.', APP_NAME);
    if (count <= 0) return auto ? undefined : toastr.info(`압축할 메시지가 없습니다. (최근 ${s.keepRecent}개는 원본 유지)`);
    // Without a summary profile the chat's own (often bigger, pricier) model writes the summaries
    // and the scene memos. Say so once, the first time someone presses 압축.
    if (!auto && !s.profileId && !s.currentApiNoted) {
        s.currentApiNoted = true;
        ctx().saveSettingsDebounced();
        toastr.info('요약 모델을 따로 고르지 않아서 지금 대화하는 모델로 요약해요. 더 싸고 빠른 모델(예: Gemini Flash)을 쓰려면 설정 → 요약 → 요약 모델에서 연결 프로필을 골라 주세요. 이 안내는 한 번만 나와요.', '요약 모델', { timeOut: 12000, extendedTimeOut: 6000 });
    }

    let includeHidden = false;
    let batches = planBatches(start, end, { noMessageCap: picked });
    if (!batches.length) {
        if (auto) return;
        const hiddenCount = ctx().chat.slice(start, end + 1).filter(m => m?.is_system && String(m.mes ?? '').trim()).length;
        if (!hiddenCount) return toastr.info('요약할 내용이 없습니다.');
        const ok = await lmConfirm(
            '숨겨진 메시지만 있어요',
            `메시지 #${start}~#${end}가 모두 이미 숨김 상태라 요약할 게 없었어요. 다른 확장이나 /hide 명령으로 숨겨진 것 같아요. (이전 버전 st-long-memory 폴더가 남아 있다면 지워주세요.)\n\n숨겨진 메시지 ${hiddenCount}개도 포함해서 요약할까요?`,
        );
        if (!ok) return;
        includeHidden = true;
        batches = planBatches(start, end, { includeHidden: true, noMessageCap: picked });
        if (!batches.length) return toastr.info('요약할 내용이 없습니다.');
    }
    if ((!all && !picked) || auto) batches = batches.slice(0, 1);
    const chatId = chatMark();
    const cursorAtAsk = getMemory(false)?.cursor ?? -1;
    // The stretch was worked out before the question window opened.
    const outdated = () => {
        if (blockedAfterAsk(chatId)) return true;
        if ((getMemory(false)?.cursor ?? -1) === cursorAtAsk && batches[batches.length - 1].to < ctx().chat.length) return false;
        toastr.info('창이 열려 있는 동안 기억이 바뀌었어요. 한 번 더 눌러 주세요.', APP_NAME);
        return true;
    };
    if (picked) {
        const est = estimateCompress(batches);
        const split = batches.length > 1 ? `<br><br>한 번에 보낼 수 있는 양(설정 → 요약 → 고급 설정의 '한 구간 최대 토큰')을 넘어서 ${batches.length}개 에피소드로 나눠요: ${batches.map(b => `#${b.from}~#${b.to}`).join(', ')}` : '';
        // v2.8.15: summarizing up to the newest reply leaves the AI almost no real lines to
        // continue from (only the summary and the next message), and the replies lose their voice.
        const last = ctx().chat.length - 1;
        const left = last - end;
        const keepTo = last - UPTO_MIN_LEFT;
        const few = left < UPTO_MIN_LEFT;
        const canKeep = few && keepTo >= start;
        const warn = few
            ? `<div class="lm-upto-warn"><b>${left ? `원본이 ${left}개만 남아요.` : '원본이 하나도 안 남아요.'}</b> 요약된 메시지는 AI에게 원문으로 안 가서, 다음 답변은 요약만 보고 이어 써요. 말투·분위기가 흐려지고 같은 표현이 늘기 쉬워요. 최근 ${UPTO_MIN_LEFT}개 이상은 남기는 걸 추천해요.</div>`
            : '';
        const ok = await lmConfirm(
            '여기까지 요약',
            `${warn}메시지 #${start}~#${end} (${count}개)를 ${batches.length > 1 ? '요약' : '에피소드 하나로 요약'}할까요?${split}<br><br>'원문 그대로 남길 최근 메시지'와 '한 구간 최대 메시지' 설정은 이번에만 건너뛰고, 설정값은 그대로 둬요.<br><br>예상: ${estimateText(est)}`,
            {
                okButton: few ? '그래도 요약' : '요약하기',
                cancelButton: '취소',
                ...(canKeep ? { customButtons: [{ text: `최근 ${UPTO_MIN_LEFT}개 남기고 요약`, result: 2, appendAtEnd: true }] } : {}),
            },
        );
        if (ok === 2 && canKeep) return runCompress({ upTo: keepTo, skipGaps: true });
        if (!ok || outdated()) return;
    } else if (batches.length > 1) {
        const est = estimateCompress(batches);
        const canBg = !globalThis.__LM_DETACHED__ && !!SELF_URL && getSettings().bgCompress && !bgQueuedFor();
        const ok = await lmConfirm(
            '전체 압축',
            `메시지 #${start}~#${end}를 ${batches.length}번에 나눠 요약합니다.\n\n예상: ${estimateText(est)}\n(글자 수로 어림한 값이라 실제와 조금 달라요. 1M 토큰당 요금을 곱하면 대략의 비용이에요.)\n\n진행할까요?${canBg ? '\n\n"백그라운드로"를 누르면 다른 채팅에서 대화하면서 요약할 수 있어요.' : ''}`,
            canBg ? { customButtons: [{ text: '백그라운드로', result: 2, appendAtEnd: true }] } : {},
        );
        if (ok === 2) return startBackgroundCompress({ asked: true });
        if (!ok || outdated()) return;
    }
    if (!includeHidden && !s.summarizeHidden) noteHiddenSkipped(hiddenSkipped(batches[0].from, batches[batches.length - 1].to), { auto });

    if (busy) return auto ? undefined : toastr.warning('이미 작업 중입니다.');
    busy = true;
    abortController = new AbortController();
    compressIsAuto = auto;
    compressYielded = false;
    setBusyUI(true);
    let done = 0;
    let gaps = 0;
    let cuts = 0;
    let reviews = 0;
    let hints = 0;
    let dirty = false;
    let lastSave = Date.now();
    const undoMark = beginUndoGroup(getMemory(true));
    try {
        await maybeSeedCast(chatId);
        // Several stretches at a time: the requests are what take the time, so a long run sends
        // a few together and files the answers in story order. Each one is written against the
        // memory as it was when its group started.
        const usesProfile = !!taskProfile('compress');
        let par = batches.length > 1 && usesProfile && !(s.previewBeforeSave && !auto) ? clampInt(s.compressParallel, 1, 4, 2) : 1;
        const RATE_RE = /\b429\b|rate.?limit|too many requests|quota|resource.?exhausted|overloaded|\b503\b|\b529\b/i;
        const startedAt = Date.now();
        const eta = () => {
            if (!done) return '';
            const left = (batches.length - done) * ((Date.now() - startedAt) / done);
            return left > 45000 ? ` · 약 ${Math.max(1, Math.round(left / 60000))}분 남음` : left > 0 ? ' · 곧 끝나요' : '';
        };
        let stopRun = false;
        let moved = false;
        for (let w = 0; w < batches.length && !stopRun;) {
            if (abortController.signal.aborted || !stillSameChat(chatId)) break;
            const wave = batches.slice(w, w + par);
            w += wave.length;
            const lastOf = wave[wave.length - 1];
            setProgress(wave.length > 1
                ? `요약 중 ${done + 1}~${done + wave.length}/${batches.length} (#${wave[0].from}~#${lastOf.to})${eta()}`
                : `요약 중 ${done + 1}/${batches.length} (#${wave[0].from}~#${wave[0].to})${eta()}`);
            const memory = getMemory(true);
            let cursorNow = memory.cursor;
            const changed = (batch) => memory.cursor !== cursorNow || batchMoved(batch);
            if (wave.some(b => batchMoved(b) && !rereadBatch(b))) { moved = true; break; }
            const hooksShown = s.hooksEnabled ? shownHooks(memory) : null;
            const one = async (batch) => verifyAfterSummary(memory, batch, await summarizeBatch(memory, batch));
            // Fact sheet keys and hooks the earlier answers of this wave changed: the later
            // stretches were written without seeing them.
            const waveKeys = new Set();
            const waveHooks = [];
            // Fact sheet entries left out of each prompt (a big sheet sends only what matters here).
            const unshown = wave.map(b => unshownLedgerKeys(memory, b.lines.join('\n')));
            const settled = wave.length > 1 ? await Promise.allSettled(wave.map(one)) : [await one(wave[0]).then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason }))];
            for (let k = 0; k < wave.length; k++) {
                const batch = wave[k];
                // Sending several at once ran into the provider's limit: go one at a time from here.
                if (settled[k].status === 'rejected' && wave.length > 1 && RATE_RE.test(errorDetail(settled[k].reason)) && !abortController.signal.aborted) {
                    if (par > 1) logActivity(auto ? 'auto' : 'compress', 'API 한도에 걸려서 남은 구간은 하나씩 보내요', 'warn');
                    par = 1;
                    setProgress(`한도에 걸려 잠시 쉬었다가 다시 요약 중 (#${batch.from}~#${batch.to})`);
                    await sleep(6000);
                    settled[k] = await one(batch).then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason }));
                }
                // Stop at the first stretch that failed, after saving the ones before it.
                if (settled[k].status === 'rejected') {
                    if (dirty && stillSameChat(chatId)) { try { await persistChat(); dirty = false; } catch { /* reported below */ } }
                    throw settled[k].reason;
                }
                let summary = settled[k].value;
                if (s.previewBeforeSave && !auto) {
                    let stop = false;
                    for (;;) {
                        const choice = await previewEpisode(summary, batch);
                        if (choice.action === 'retry') {
                            setProgress(`다시 요약 중 (#${batch.from}~#${batch.to})`);
                            summary = await one(batch); // checked like the first one (v2.8.27)
                            continue;
                        }
                        if (choice.action === 'stop') stop = true;
                        else { summary.node = choice.node; summary.remember = choice.remember; }
                        break;
                    }
                    if (stop) { stopRun = true; break; }
                }
                if (!stillSameChat(chatId)) { stopRun = true; break; }
                if (changed(batch)) { moved = true; stopRun = true; break; }
                const { node, ops, events, voices, hooks, changes } = summary;
                markStarredNode(node, batch);
                pushHistory(memory, `압축 #${batch.from}-#${batch.to}`);
                for (const line of summary.remember || []) addMustRemember(memory, line, { key: `요약 #${batch.from}~#${batch.to}`, at: batch.to });
                const episodeId = newId();
                addEvents(memory, events, batch, episodeId);
                addShifts(memory, changes, batch, episodeId);
                memory.timeline.push({
                    id: episodeId,
                    tier: 'episode',
                    from: batch.from,
                    to: batch.to,
                    title: node.title,
                    when: node.when || '',
                    text: node.text,
                    importance: node.importance,
                    keywords: node.keywords,
                    pinned: false,
                    condensed: 0,
                    includeHidden: includeHidden || (!!s.summarizeHidden && batch.indices.some(i => othersHidden(ctx().chat[i]))),
                    stale: !!node.stale,
                    starred: !!node.starred,
                    review: node.review || null,
                    verified: node.verified || false,
                    ...(node.fixedCount ? { fixedCount: node.fixedCount } : {}),
                    shiftScan: !!s.changesEnabled,
                    ...(s.keepFun ? { fun: 1 } : {}),
                });
                if (node.cutOff) cuts++;
                else if (node.stale) gaps++;
                // A quick check (no API) only finds names and numbers it could not spot word for
                // word; that is a hint to look, not a finding that the summary is wrong.
                if (node.review?.some(x => !x.local)) reviews++;
                else if (node.review) hints++;
                const ledgerBefore = ledgerSnapshot(memory, Array.isArray(ops) ? ops : []);
                const hooksBefore = hookStates(memory);
                applyLedgerOps(memory, ops, batch.to, { unseen: k > 0 ? new Set([...unshown[k], ...waveKeys]) : unshown[k] });
                for (const op of Array.isArray(ops) ? ops : []) if (op && typeof op === 'object' && (op.cat ?? op.category) && op.key) waveKeys.add(ledgerKey(op.cat ?? op.category, op.key));
                if (s.hooksEnabled) {
                    const before = new Set((memory.hooks || []).map(h => h.id));
                    applyHookOps(memory, hooks, batch, hooksShown, { sameWave: k > 0 ? waveHooks : null });
                    for (const h of memory.hooks || []) if (!before.has(h.id)) waveHooks.push(h);
                }
                recordSummaryTurn(memory, episodeId, batch.to, ops, ledgerBefore, hooksBefore);
                dropLostQuotes(memory, batch.to);
                if (s.voiceEnabled) applyVoices(memory, voices, batch, episodeId);
                memory.cursor = cursorNow = batch.to;
                tagMessages(rangeIndices(batch.from, batch.to), episodeId);
                memory.timeline[memory.timeline.length - 1].msgCount = batch.to - batch.from + 1;
                if (s.hideSummarized) {
                    const toHide = batch.indices.filter(i => !ctx().chat[i]?.is_system);
                    setHidden(toHide, true);
                    for (const i of toHide) {
                        memory.hiddenRanges = addRange(memory.hiddenRanges, i, i);
                        ctx().chat[i].extra.lm_hidden = true;
                    }
                }
                done++;
                dirty = true;
            }
            if (!done) continue;
            // Writing a big chat file after every batch is what makes long runs stutter;
            // save every 20 seconds and once at the end instead.
            if (done === batches.length || Date.now() - lastSave > 20000) {
                await persistChat();
                dirty = false;
                lastSave = Date.now();
            }
            refreshInjection();
            updateStatus();
            if (s.autoCompact && !stopRun) await compactInternal(chatId, { force: false });
            await sleep(0);
        }
        if (moved) {
            logActivity(auto ? 'auto' : 'compress', '요약하는 동안 메시지가 지워져서 그 구간은 넣지 않았어요. 다음 압축 때 다시 요약해요', 'warn');
            if (!auto) noteBatchMoved();
        }
        if (done) {
            if (!auto) toastr.success(`${done}개 구간을 기억에 저장했습니다.`);
            if (reviews && auto) logActivity('auto', `검수에서 원본과 다른 곳이 나온 요약 ${reviews}개에 "확인할 곳"을 표시했어요`, 'warn');
            else if (reviews) toastr.warning(`검수에서 원본과 다른 곳이 나온 요약 ${reviews}개에 "확인할 곳"을 표시했어요. 기억장 → 타임라인에서 확인할 수 있어요.`, APP_NAME, { timeOut: 10000 });
            if (hints && !auto) toastr.info(`빠른 점검: 원문에서 그대로 못 찾은 이름·숫자가 있는 요약이 ${hints}개 있어요. 번역된 이름이면 괜찮아요. 기억장 → 타임라인에서 볼 수 있어요.`, APP_NAME, { timeOut: 7000 });
            if (gaps) toastr.warning(`모델이 거부한 장면 ${gaps}곳은 빈칸으로 남겼어요. 기억장 → 타임라인의 "다시 요약"으로 다른 모델에 다시 맡길 수 있어요.`, APP_NAME, { timeOut: 12000 });
            if (cuts) toastr.warning(cutOffText(cuts), APP_NAME, { timeOut: 12000 });
            const last = batches[done - 1];
            logActivity(auto ? 'auto' : 'compress', `#${batches[0].from}~#${last.to} · ${done}개 구간 기억함`);
            notifyWorkDone(`압축이 끝났어요 · #${batches[0].from}~#${last.to} · ${done}개 구간`);
        }
        if (done && stillSameChat(chatId)) {
            await maybePickCanon(getMemory(true), chatId);
            dirty = true;
        }
        if (done) await maybeAutoBackup(done);
        if (done && stillSameChat(chatId)) syncAfter();
        if (done && stillSameChat(chatId)) { try { decorateAll(); } catch { /* buttons only */ } }
        if (done && stillSameChat(chatId)) emitElephantEvent(ELEPHANT_EVENTS.compressed, { parts: done, upTo: getMemory(false)?.cursor ?? -1, background: false });
    } catch (err) {
        if (String(err?.message) === 'aborted') {
            if (auto && compressYielded) {
                logActivity('auto', `새 답변 생성이 시작돼서 자동 압축을 잠시 멈췄어요 (${done}개 구간 완료). 답변이 오면 이어서 해요`, 'warn');
            } else if (!stillSameChat(chatId)) {
                logActivity(auto ? 'auto' : 'compress', `채팅을 바꿔서 압축을 멈췄어요 (${done}개 구간 완료)`, 'warn');
            } else {
                toastr.info(`중지했습니다. (${done}개 구간 완료)`);
                logActivity(auto ? 'auto' : 'compress', `중지 (${done}개 구간 완료)`, 'warn');
            }
        }
        else {
            reportError('압축 실패', err);
        }
    } finally {
        const lastBatch = batches[Math.max(done, 1) - 1];
        endUndoGroup(stillSameChat(chatId) ? getMemory(false) : null, undoMark,
            done > 1 ? `압축 #${batches[0].from}-#${lastBatch.to} (${done}개 구간)` : done ? `압축 #${batches[0].from}-#${lastBatch.to}` : '');
        if (dirty && stillSameChat(chatId)) {
            try { await persistChat(); } catch (err) { console.warn(LOG_PREFIX, 'final save failed', err); }
        }
        if (auto && done && !compressYielded) autoYields = 0;
        busy = false;
        abortController = null;
        compressIsAuto = false;
        setBusyUI(false);
        setProgress('');
        refreshInjection();
        updateStatus();
    }
}

// ---------------------------------------------------------------- preview before saving

const PREVIEW_RETRY = 1001;

async function previewEpisode(summary, batch) {
    const c = ctx();
    const { node, events, ops } = summary;
    const root = document.createElement('div');
    root.innerHTML = `
<div class="lm-root lm-manager lm-preview">
  <div class="lm-manager-head">
    <h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>새 기억 확인</h3>
    <span class="lm-range">#${batch.from}~#${batch.to}</span>
  </div>
  <p class="lm-hint lm-pane-intro">저장하기 전에 고칠 곳이 있으면 고쳐주세요. 마음에 안 들면 다시 요약할 수 있어요.</p>
  <div class="lm-node-body">
    <div class="lm-node-meta"><span class="lm-chip lm-chip-episode">에피소드</span><span class="lm-spacer"></span>${impControl(node.importance)}</div>
    <textarea rows="${growRows(node.title)}" class="text_pole lm-title lm-grow" aria-label="제목">${esc(node.title)}</textarea>
    <textarea rows="${growRows(node.when || '')}" class="text_pole lm-when lm-grow" placeholder="작중 시간 (예: 3일째 저녁)" aria-label="작중 시간">${esc(node.when || '')}</textarea>
    <textarea class="text_pole lm-text" rows="9" aria-label="내용">${esc(node.text)}</textarea>
    <input class="text_pole lm-kw" value="${esc((node.keywords || []).join(', '))}" placeholder="회상 키워드" aria-label="회상 키워드">
  </div>
  <div class="lm-remember-box">
    <div class="lm-remember-head"><span class="lm-field-label">${icon('pin')}꼭 기억할 것 (선택)</span><button type="button" class="lm-chipbtn lm-remember-sel" title="위 요약에서 드래그로 고른 부분을 아래로 옮겨요">고른 글 넣기</button></div>
    <textarea class="text_pole lm-remember-text" rows="2" placeholder="이 구간에서 절대 잊으면 안 되는 것이 있으면 한 줄에 하나씩 적어요. 요약과 따로 늘 AI에게 전달돼요" aria-label="꼭 기억할 것"></textarea>
  </div>
  <p class="lm-hint">함께 찾은 사건 ${events?.length || 0}개와 기록부 변경 ${ops?.length || 0}건도 같이 저장돼요.</p>
</div>`;
    root.querySelector('.lm-remember-sel')?.addEventListener('click', () => {
        const ta = root.querySelector('.lm-node-body .lm-text');
        const picked = ta && ta.selectionEnd > ta.selectionStart ? ta.value.slice(ta.selectionStart, ta.selectionEnd).trim() : '';
        if (!picked) return toastr.info('위 요약에서 넣을 부분을 먼저 드래그해서 골라 주세요.', APP_NAME);
        const box = root.querySelector('.lm-remember-text');
        box.value = [box.value.trim(), picked.replace(/\s*\n+\s*/g, ' ')].filter(Boolean).join('\n');
    });
    applyThemeMode(root.firstElementChild);
    const popup = new c.Popup(root, c.POPUP_TYPE.CONFIRM, '', {
        okButton: '저장',
        cancelButton: '여기서 멈추기',
        wide: true,
        allowVerticalScrolling: true,
        leftAlign: true,
        customButtons: [{ text: '다시 요약', result: PREVIEW_RETRY, icon: 'fa-rotate' }],
    });
    const result = await popup.show();
    if (result === PREVIEW_RETRY) return { action: 'retry' };
    if (result !== c.POPUP_RESULT.AFFIRMATIVE) return { action: 'stop' };
    const body = root.querySelector('.lm-node-body');
    return {
        action: 'save',
        node: {
            ...node,
            title: oneLine(body.querySelector('.lm-title').value) || node.title,
            when: oneLine(body.querySelector('.lm-when').value),
            text: body.querySelector('.lm-text').value.trim() || node.text,
            keywords: body.querySelector('.lm-kw').value.split(/[,，、]/).map(k => k.trim()).filter(k => k.length >= 2),
            importance: readImp(body),
        },
        remember: (root.querySelector('.lm-remember-text')?.value || '').split('\n').map(l => l.trim()).filter(Boolean).slice(0, 10),
    };
}

