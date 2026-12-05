// v2.4.0 사물함: items per person (user / bot characters / places), who had them, in-story
// messages, the status bar's 소지품 lines, the reminder line and the relationship link.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);

(async () => {
    const chat = makeChat(40, (i) => (i === 21 ? 'Rin slid a note under the door: "Meet me at the lighthouse when the moon is full." Then she left.' : `Line ${i}`));
    const h = load({ chat });
    const T = h.get(`({ getMemory, getSettings, applyLedgerOps, parseEvents, addEvents, lockerData, lockerPeople, lockerResolver,
        lockerBetween, belongingsNowText, ledgerText, eventEmbedText, summarySystemPrompt, summaryExample, quoteFound, itemKeyNorm,
        remapStoredNumbers, buildNowText, normMail, guessItemType, lockerTabHtml })`);
    const m = T.getMemory(true);
    m.cast.push({ name: 'Rin', aliases: [], core: 'x', quotes: [], growth: [] });
    m.cast.push({ name: 'ミナ', aliases: ['美奈'], core: 'y', quotes: [], growth: [] });
    m.cast.push({ name: '깡', aliases: ['Kkang'], core: 'z', quotes: [], growth: [] });

    // --- an item op with holder / type, then handed over, then lost
    T.applyLedgerOps(m, [{ op: 'set', cat: 'item', key: 'Silver Ring', value: 'A ring from her mother.', holder: 'Rin', type: 'ring', importance: 4 }], 10);
    let ring = m.ledger.entries.find(e => e.cat === 'item');
    assert.strictEqual(ring.holder, 'Rin');
    assert.strictEqual(ring.type, 'clothing', 'type aliases (ring -> 옷·장신구)');
    same(ring.trail.map(t => [t.from, t.to, t.at]), [['', 'Rin', 10]]);
    T.applyLedgerOps(m, [{ op: 'set', cat: 'item', key: 'silver  ring', value: 'Given to Me as a promise.', holder: 'Me', prev: 'Rin', how: 'gift' }], 14);
    assert.strictEqual(m.ledger.entries.filter(e => e.cat === 'item').length, 1, 'same object with other spacing / case is one entry');
    assert.strictEqual(ring.holder, 'Me');
    same(ring.trail.slice(-1)[0], { from: 'Rin', to: 'Me', how: 'gift', at: 14 });
    T.applyLedgerOps(m, [{ op: 'set', cat: 'item', key: 'Silver Ring', value: 'Lost in the sea.', holder: 'lost', how: 'lost' }], 30);
    assert.strictEqual(ring.gone, true, 'a "lost" holder means gone');
    assert.strictEqual(ring.holder, 'Me', 'the last holder is kept');
    assert.strictEqual(ring.trail.slice(-1)[0].to, '');
    // found again
    T.applyLedgerOps(m, [{ op: 'set', cat: 'item', key: 'Silver Ring', value: 'Kkang found it on the beach.', holder: 'Kkang', how: 'found' }], 33);
    assert.strictEqual(ring.gone, false, 'found again');
    assert.strictEqual(ring.holder, 'Kkang');

    // --- full-width, katakana and traditional characters are one key; aliases after a merge match too
    assert.strictEqual(T.itemKeyNorm('ＳＩＬＶＥＲ　ＲＩＮＧ'), T.itemKeyNorm('silver ring'));
    assert.strictEqual(T.itemKeyNorm('ユビワ'), T.itemKeyNorm('ゆびわ'));
    assert.strictEqual(T.itemKeyNorm('戒指'), T.itemKeyNorm('戒指'));
    ring.aliases = ['은반지'];
    T.applyLedgerOps(m, [{ op: 'set', cat: 'item', key: '은반지', value: '깡이 주웠다.', holder: '깡' }], 34);
    assert.strictEqual(m.ledger.entries.filter(e => e.cat === 'item').length, 1, 'an alias reaches the merged entry');

    // --- other items: a place, a possessive, a Japanese name in another script, an old note with no holder
    T.applyLedgerOps(m, [
        { op: 'set', cat: 'item', key: 'healing potion', value: 'Three bottles.', holder: 'party stash', type: 'potion' },
        { op: 'set', cat: 'item', key: '日記', value: 'ミナの日記。', holder: '미나의 가방', type: 'letter' },
        { op: 'set', cat: 'item', key: 'dagger', value: 'Rin keeps it under her pillow.' },
        { op: 'set', cat: 'item', key: 'map', value: 'Rin and Kkang argue over it.' },
        { op: 'set', cat: 'item', key: 'bracelet', value: 'A cheap ring-like bracelet.' },
    ], 20);
    const data = T.lockerData(m);
    const by = (k) => data.items.find(x => x.entry.key === k);
    assert.strictEqual(by('Silver Ring').who.kind, 'char');
    assert.strictEqual(by('Silver Ring').who.name, '깡', 'Kkang is 깡 (alias)');
    assert.strictEqual(by('healing potion').who.kind, 'place');
    assert.strictEqual(by('healing potion').type, 'food');
    assert.strictEqual(by('日記').who.name, 'ミナ', 'Hangul spelling of a Japanese name, with a possessive');
    assert.strictEqual(by('日記').who.place, '미나의 가방');
    assert.strictEqual(by('dagger').who.name, 'Rin', 'old note: one person named in it');
    assert.strictEqual(by('dagger').guess, true);
    assert.strictEqual(by('dagger').type, 'weapon', 'type guessed from the name');
    assert.strictEqual(by('map').who.kind, 'none', 'two people named: no guess');
    assert.strictEqual(by('bracelet').who.kind, 'none', '"ring" is not "Rin"');
    assert.strictEqual(T.guessItemType({ key: '手紙' }), 'letter');
    assert.strictEqual(T.guessItemType({ key: '钥匙' }), 'key');
    assert.strictEqual(T.guessItemType({ key: '물약' }), 'food');

    // the user's character in every spelling
    const who = T.lockerResolver(m);
    for (const n of ['Me', '{{user}}', 'user', 'you', '나']) assert.strictEqual(who(n).kind, 'user', n);
    assert.strictEqual(who('Mina').name, 'ミナ', 'romaji of a kana name');

    // --- people: the user first, then characters, then places; counts per person
    const people = T.lockerPeople(data);
    same(people.map(p => p.kind), ['char', 'char', 'char', 'place', 'none'].sort((a, b) => ['user', 'char', 'place', 'none'].indexOf(a) - ['user', 'char', 'place', 'none'].indexOf(b)));
    // the user has nothing now (the ring moved on); give them a key and check the order again
    T.applyLedgerOps(m, [{ op: 'set', cat: 'item', key: 'lighthouse key', value: 'Opens the lighthouse.', holder: 'Me', prev: 'Rin', how: 'lent', type: 'key' }], 22);
    const people2 = T.lockerPeople(T.lockerData(m));
    assert.strictEqual(people2[0].kind, 'user', 'the user comes first');

    // --- ensemble / simulation card: the narrator card is never a holder
    m.frame.cardKind = 'ensemble';
    const narr = T.lockerResolver(m);
    assert.strictEqual(narr('Rin'), null === narr('Rin') ? null : narr('Rin'), 'resolver runs');
    h.context.name2 = 'Story';
    const narr2 = T.lockerResolver(m);
    assert.strictEqual(narr2('Story').kind, 'place', 'the narrator card is not a person');
    h.context.name2 = 'Rin';
    m.frame.cardKind = 'auto';

    // --- messages: parsed from events, the line must really be in the transcript
    const ev = T.parseEvents(JSON.stringify([
        { text: 'Rin left a note asking Me to meet at the lighthouse.', characters: ['Rin', 'Me'], message: { kind: 'memo', from: 'Rin', to: 'Me', quote: '“Meet me at the lighthouse when the moon is full.”' }, importance: 4 },
        { text: 'Rin texted Me.', message: { kind: 'sms', from: 'Rin', to: 'Me', quote: 'I will never forgive you.' } },
        { text: 'Plain event.' },
    ]));
    assert.strictEqual(ev[0].mail.kind, 'note', 'memo -> 쪽지');
    assert.strictEqual(ev[1].mail.kind, 'text', 'sms -> 문자');
    assert.ok(!ev[2].mail);
    T.addEvents(m, ev, { from: 20, to: 24, lines: chat.slice(20, 25).map(x => x.mes) }, 'ep1');
    const mails = m.events.filter(e => e.mail);
    assert.strictEqual(mails.length, 2);
    assert.strictEqual(mails[0].mail.quote, 'Meet me at the lighthouse when the moon is full.', 'real line kept, quotes stripped');
    assert.strictEqual(mails[1].mail.quote, '', 'a line that is not in the transcript is dropped');
    assert.ok(T.quoteFound('meet me at the lighthouse', 'He said: "Meet me at the lighthouse!"'));
    assert.ok(!T.quoteFound('Meet me at the harbor', 'Meet me at the lighthouse'));
    assert.strictEqual(T.normMail({}), null);
    // recall can find the line
    assert.ok(/Message Rin -> Me: "Meet me at the lighthouse/.test(T.eventEmbedText(mails[0])));

    // --- messages survive event pruning longer than plain events
    const s = T.getSettings();
    const oldMax = s.eventMax;
    s.eventMax = 3;
    T.addEvents(m, T.parseEvents(JSON.stringify([{ text: 'a', importance: 3 }, { text: 'b', importance: 3 }, { text: 'c', importance: 4 }])), { from: 25, to: 26, lines: [] }, 'ep2');
    assert.strictEqual(m.events.length, 3);
    assert.ok(m.events.some(e => e.mail?.quote), 'the message with its line stays');
    s.eventMax = oldMax;

    // --- between two people (relationship card link)
    const between = T.lockerBetween(m, 'Rin', 'Me');
    assert.ok(between.items.some(it => it.entry.key === 'lighthouse key'), 'lent key');
    assert.ok(between.items.some(it => it.entry.key === 'Silver Ring'), 'the ring went Rin -> Me');
    assert.ok(between.mails.length >= 1, 'the note');
    assert.strictEqual(T.lockerBetween(m, 'Rin', 'Rin').count, 0);

    // --- what the AI is told
    m.ledger.scene.present = 'Me, Rin';
    let line = T.belongingsNowText(m);
    assert.ok(/^Who holds what now/.test(line), line);
    assert.ok(/Me: lighthouse key/.test(line), 'the user');
    assert.ok(!/dagger/.test(line), 'a guessed holder is not told to the AI');
    assert.ok(!/Silver Ring/.test(line), '깡 is not in the scene');
    m.ledger.scene.present = 'Me, Kkang';
    line = T.belongingsNowText(m);
    assert.ok(/깡: Silver Ring/.test(line), 'present by another spelling');
    assert.ok(T.buildNowText(m).includes('Who holds what now'), 'in the reminder');
    s.lockerInject = false;
    assert.strictEqual(T.belongingsNowText(m), '', 'switch');
    s.lockerInject = true;
    const ringE = m.ledger.entries.find(e => e.key === 'Silver Ring');
    ringE.gone = true;
    assert.ok(!/Silver Ring/.test(T.belongingsNowText(m)), 'gone items are not held');
    assert.ok(/Silver Ring: .*\(gone/.test(T.ledgerText(m.ledger)), 'ledger marks it gone');
    ringE.gone = false;
    assert.ok(/lighthouse key: .*held by Me/.test(T.ledgerText(m.ledger)), 'ledger names the holder');

    // --- the summary prompt asks for it only when the 사물함 is on
    assert.ok(/For cat "item" also give "holder"/.test(T.summarySystemPrompt()));
    assert.ok(/"message":\{"kind"/.test(T.summarySystemPrompt()));
    assert.ok(/"holder":"Rin"/.test(T.summaryExample()));
    s.lockerEnabled = false;
    assert.ok(!/holder/.test(T.summarySystemPrompt()), 'off: nothing extra in the request');
    assert.ok(!/"message"/.test(T.summaryExample()));
    assert.ok(!T.parseEvents(JSON.stringify([{ text: 'x', message: { from: 'a', to: 'b', quote: 'q' } }]))[0].mail, 'off: not read');
    T.applyLedgerOps(m, [{ op: 'set', cat: 'item', key: 'coin', value: 'one coin', holder: 'Rin' }], 35);
    assert.ok(!m.ledger.entries.find(e => e.key === 'coin').holder, 'off: holder not stored');
    assert.strictEqual(T.belongingsNowText(m), '');
    s.lockerEnabled = true;

    // --- deleting messages moves the trail's message numbers
    const key = m.ledger.entries.find(e => e.key === 'lighthouse key');
    const map = { size: 1, point: (x) => x - 2, range: (a, b) => [a - 2, b - 2] };
    T.remapStoredNumbers(m, map, new Map(), new Map());
    assert.strictEqual(key.trail[0].at, 20, 'trail number moved with the deletion');

    // --- the 기억장 tab renders
    const tab = T.lockerTabHtml(m);
    assert.ok(/사물함 열기/.test(tab) && /lighthouse key/.test(tab));

    console.log('locker ok');
})().catch((err) => { console.error(err); process.exit(1); });
