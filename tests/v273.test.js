// v2.7.3: fixes from a real prompt (South Park chat, English memory).
// 1. per-turn recall leaves out events and lines of an episode already in the block in full
// 2. a bracketed status bar with a long last field (tip) is still read, so "latest" is the newest
// 3. Korean relation labels stay out of an English memory; "A -> B:" keys lose the colon
// 4. "Stan" / "Cartman" fold into the card's "Stanley \"Stan\" Marsh" / "Eric Theodore Cartman"
// 5. the changes line repeats only the sentences that changed
// 6. "The 1 message after it is newer"
'use strict';
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    const h = load();
    const T = h.get('({ getSettings, getMemory, hybridRecall, statusFromLine, latestStatus, ledgerText, relationKey, promptHangulLabels, castFind, dedupeCast, emptyCastMember, changedSentences, ledgerDiff, freshnessLine })');
    const s = T.getSettings();
    Object.assign(s, { vectorEnabled: false, queryExpansion: false, recallTopK: 5, indexRawMessages: false, indexAllMessages: false, layeredMemory: false });

    // ---- 2. status bar with a long tip
    const short = '[[SP]] 2024.11.12 | Tuesday | snow -5°C | Classroom | blue spiral notebook, snapped pencil | Craig flips off his own grandma at Christmas. [[/SP]]';
    const long = "[[SP]] 2024.11.12 | Tuesday | snow -4°C | Cafeteria | lunch tray, betting sheet | Clyde couldn't keep a secret if the FBI paid him in tacos. [[/SP]]";
    assert.ok(T.statusFromLine(short), 'short tip read');
    assert.ok(T.statusFromLine(long), 'long tip read');
    // a long field in the middle is still prose, not a bar
    assert.strictEqual(T.statusFromLine(`[2024.11.12 | ${'word '.repeat(15)}| snow | Classroom]`), null, 'long middle field is not a bar');
    // unbracketed prose with a long part stays out
    assert.strictEqual(T.statusFromLine(`2024.11.12 · snow · Classroom · ${'and then he walked all the way home again '.repeat(2)}`), null);
    h.context.chat.length = 0;
    h.context.chat.push({ is_user: false, name: 'SP', mes: `${short}\ntext`, extra: {} }, { is_user: true, name: 'Me', mes: 'hi', extra: {} }, { is_user: false, name: 'SP', mes: `${long}\ntext`, extra: {} });
    assert.strictEqual(T.latestStatus(null).at, 2, 'newest bar wins');

    // ---- 1. recall skips what the block already shows in full
    const m = T.getMemory(true);
    m.cursor = 5;
    m.timeline = [{ id: 'n1', tier: 'episode', title: 'Morning', text: 'Melia greeted the boys outside school.', from: 0, to: 5, importance: 3 }];
    m.events = [
        { id: 'e1', from: 0, to: 3, text: 'Melia called Kenny cute and asked about his guinea pig.', keywords: ['cute', 'guinea pig'], importance: 3 },
        { id: 'e2', from: 6, to: 7, text: 'Kenny said the cute guinea pig bit him.', keywords: ['cute'], importance: 3 },
    ];
    h.context.chat.length = 0;
    for (let i = 0; i < 80; i++) h.context.chat.push({ is_user: i % 2 === 0, name: i % 2 ? 'SP' : 'Me', mes: `line ${i}`, extra: {} });
    m.cursor = 7;
    m.timeline.push({ id: 'n2', tier: 'episode', title: 'Class', text: 'Class.', from: 6, to: 7, importance: 3 });
    // e2 sits in the newest node too; make that node a chapter so only e1 is "covered"
    m.timeline[1].tier = 'chapter';
    const ids = async (opts) => (await T.hybridRecall(m, ['cute guinea pig'], opts)).results.map(r => r.item.display);
    const turn = await ids({ forTurn: true, recentChat: h.context.chat });
    assert.ok(!turn.some(t => t.includes('Melia called Kenny')), 'event inside a full episode left out');
    assert.ok(turn.some(t => t.includes('guinea pig')), 'event inside a chapter summary kept');
    const other = await ids({});
    assert.ok(other.some(t => t.includes('Melia called Kenny')), 'searches that are not per-turn unchanged');
    // layered: an episode that is not in the core is only a title, so its events stay
    s.layeredMemory = true; s.coreRecentNodes = 1;
    m.timeline[1].tier = 'episode';
    const layered = await ids({ forTurn: true, recentChat: h.context.chat });
    assert.ok(layered.some(t => t.includes('Melia called Kenny')), 'older episode (titles only) still recalled');
    s.layeredMemory = false;

    // ---- 3. relation labels and keys
    assert.strictEqual(T.relationKey('Melia -> Craig:'), 'Melia -> Craig');
    const ledger = { scene: {}, entries: [
        { id: 'r1', cat: 'relation', key: 'Melia -> Kyle', value: 'Trusts him.', label: '가장 신뢰하는 소꿉친구', importance: 3, status: 'open' },
        { id: 'r2', cat: 'relation', key: 'Melia -> Craig:', value: 'Curious.', label: 'curious crush', importance: 3, status: 'open' },
    ] };
    const en = T.ledgerText(ledger, { hangulLabels: false });
    assert.ok(en.includes('- Melia -> Kyle: Trusts him.'), en);
    assert.ok(en.includes('- Melia -> Craig [curious crush]: Curious.'), en);
    assert.ok(T.ledgerText(ledger).includes('[가장 신뢰하는 소꿉친구]'), 'kept by default (summarizer input, Korean memory)');
    const enMem = { saga: { text: '' }, timeline: [{ text: 'Melia greeted the boys outside school and told them about London.' }], events: [] };
    const koMem = { saga: { text: '' }, timeline: [{ text: '멜리아는 학교 앞에서 아이들에게 인사했다.' }], events: [] };
    assert.strictEqual(T.promptHangulLabels(enMem), false);
    assert.strictEqual(T.promptHangulLabels(koMem), true);

    // ---- 4. short names fold into the card's full name
    const cm = { cast: [Object.assign(T.emptyCastMember('Stanley "Stan" Marsh'), { speech: 'Casual, blunt American elementary-school boy slang. Frequently starts sentences with "Dude,".' }), T.emptyCastMember('Eric Theodore Cartman'), T.emptyCastMember('Liane Cartman')] };
    assert.strictEqual(T.castFind(cm, 'Stan'), cm.cast[0], 'nickname in quotes');
    assert.strictEqual(T.castFind(cm, 'Marsh'), cm.cast[0], 'family name, one match');
    assert.strictEqual(T.castFind(cm, 'Cartman'), null, 'two Cartmans: no guess');
    assert.strictEqual(T.castFind(cm, 'Kyle'), null);
    const dup = { cast: [Object.assign(T.emptyCastMember('Stanley "Stan" Marsh'), { speech: 'Casual, blunt American elementary-school boy slang. Frequently starts sentences with "Dude,".' }), Object.assign(T.emptyCastMember('Stan'), { speech: 'Deadpan and blunt' })] };
    assert.strictEqual(T.dedupeCast(dup), 1);
    assert.strictEqual(dup.cast.length, 1);
    assert.ok(dup.cast[0].speech.startsWith('Casual'), 'the card speech (longer) is kept');
    // a full name is never folded into another full name through a shared word
    const two = { cast: [T.emptyCastMember('Eric Theodore Cartman'), T.emptyCastMember('Liane Cartman')] };
    assert.strictEqual(T.dedupeCast(two), 0);

    // ---- 5. only changed sentences
    const before = 'Fourth grader. Sweet and naive. Swapped quizzes with Butters, then asked to sit at Craig\'s table.';
    const after = 'Fourth grader. Sweet and naive. Swapped quizzes with Butters, then got curious about Craig. At lunch she sat next to Kyle.';
    assert.strictEqual(T.changedSentences(before, after), 'Swapped quizzes with Butters, then got curious about Craig. At lunch she sat next to Kyle.');
    assert.strictEqual(T.changedSentences('', after), after, 'new entry: whole value');
    assert.strictEqual(T.changedSentences(after, 'Fourth grader.'), 'Fourth grader.', 'only removals: whole value');
    const dm = T.getMemory(true);
    dm.ledger.entries = [{ id: 'c1', cat: 'character', key: 'Melia', value: after, importance: 3, status: 'open' }];
    dm.checkpoint = { entries: [{ id: 'c1', cat: 'character', key: 'Melia', value: before, importance: 3, status: 'open' }] };
    assert.strictEqual(JSON.stringify(T.ledgerDiff(dm)), JSON.stringify(['Melia: Swapped quizzes with Butters, then got curious about Craig. At lunch she sat next to Kyle.']));

    // ---- 6. one newer message
    const fm = T.getMemory(true);
    fm.cursor = h.context.chat.length - 2;
    fm.ledger.scene = {};
    assert.ok(T.freshnessLine(fm).includes('The 1 message after it is newer'), T.freshnessLine(fm));
    fm.cursor = h.context.chat.length - 3;
    assert.ok(T.freshnessLine(fm).includes('The 2 messages after it are newer'));

    console.log('v273 ok');
})().catch(err => { console.error(err); process.exit(1); });
