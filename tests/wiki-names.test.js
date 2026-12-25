// 2.5.1: the wiki used to write one person as two or three pages when the notes named them in
// different scripts (하나 / Hana / ハナ). It now gathers names the way the cast does, asks once
// which of the remaining names are one person, and matches saved pages by every name.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
(async () => {
    const h = load({ chat: makeChat(6, (i) => (i % 2 ? '하나는 웃었다.' : '린, 어디 가?')) });
    const T = h.get('({ getMemory, collectEntities, entityContext, buildWiki, dedupeWiki, emptyCastMember, exampleLanguageNote, getSettings })');
    const mem = T.getMemory(true);
    mem.ledger.entries.push(
        { id: 'l1', cat: 'character', key: '하나', value: '린의 소꿉친구.' },
        { id: 'l2', cat: 'relation', key: 'Hana -> Rin', value: 'childhood friends' },
        { id: 'l3', cat: 'character', key: '린', value: '항구 마을의 뱃사공.' },
        { id: 'l4', cat: 'character', key: 'Snow', value: 'A princess who left the castle.' },
        { id: 'l5', cat: 'character', key: '유키', value: '성을 떠난 공주.' },
    );
    mem.events.push(
        { id: 'e1', text: 'Hana gave Rin a ring at the harbor.', characters: ['Hana', 'Rin'], place: 'harbor', items: [], importance: 4 },
        { id: 'e2', text: 'ハナは港で泣いた。', characters: ['ハナ'], place: '港', items: [], importance: 3 },
        { id: 'e3', text: '린은 하나도 남기지 않고 다 먹었다.', characters: ['린'], place: '', items: [], importance: 2 },
        { id: 'e4', text: 'Snow left the castle.', characters: ['Snow'], place: '', items: [], importance: 3 },
        { id: 'e5', text: '유키는 성을 떠났다.', characters: ['유키'], place: '', items: [], importance: 3 },
    );

    // 1. one entry per person, across Hangul, romaji and kana; one-syllable names are kept
    const ents = T.collectEntities(mem);
    const people = ents.filter(e => e.type === 'character');
    const hana = people.filter(e => ['하나', 'Hana', 'ハナ'].includes(e.name));
    assert.strictEqual(hana.length, 1, `하나 / Hana / ハナ is one entry: ${people.map(e => e.name).join(', ')}`);
    assert.strictEqual(hana[0].name, '하나', 'the spelling the chat uses is the title');
    assert.ok(['Hana', 'ハナ'].every(n => hana[0].aliases.includes(n)), 'other spellings kept as aliases');
    const rin = people.filter(e => ['린', 'Rin'].includes(e.name));
    assert.strictEqual(rin.length, 1, `린 / Rin is one entry: ${people.map(e => e.name).join(', ')}`);
    assert.strictEqual(rin[0].name, 'Rin', 'the character card name wins, as in the cast');
    assert.ok(rin[0].aliases.includes('린'), 'one-syllable Hangul name is not dropped');

    // 2. the notes for a page come from every spelling, and "하나도" in someone else's event is not hers
    const notes = T.entityContext(mem, hana[0]);
    assert.ok(notes.includes('Hana gave Rin a ring') && notes.includes('ハナは港で泣いた'), 'notes from all spellings');
    assert.ok(!notes.includes('하나도 남기지'), 'the word 하나도 in an event about 린 is not about 하나');

    // 3. building the wiki: one grouping call joins names no spelling rule can (Snow = 유키),
    // and a page the model titles "Hana" updates the 하나 page instead of making a second one
    mem.wiki.pages.push({ id: 'old', type: 'character', title: 'Hana', aliases: [], summary: 'old', details: '', relations: [], firstSeen: '', status: '' });
    let groupCalls = 0;
    h.state.reply = (args) => {
        const all = JSON.stringify(args);
        if (all.includes('same person')) {
            groupCalls++;
            return '[["유키","Snow"]]';
        }
        const names = [...all.matchAll(/<entry name=\\"([^\\"]+)\\"/g)].map(m => m[1]);
        return JSON.stringify(names.map(n => ({ title: n === '하나' ? 'Hana' : n, type: 'character', aliases: [], summary: `${n} page`, details: '', relations: [] })));
    };
    await T.buildWiki();
    assert.strictEqual(groupCalls, 1, 'one grouping call');
    const titles = mem.wiki.pages.map(p => p.title);
    assert.strictEqual(titles.filter(t => ['하나', 'Hana', 'ハナ'].includes(t)).length, 1, `one 하나 page: ${titles.join(', ')}`);
    const hanaPage = mem.wiki.pages.find(p => p.title === '하나');
    assert.ok(hanaPage, '하나 page is titled in the chat spelling');
    assert.strictEqual(hanaPage.id, 'old', 'the existing page was updated, not duplicated');
    assert.ok(hanaPage.aliases.includes('Hana') && hanaPage.aliases.includes('ハナ'), 'aliases saved');
    assert.strictEqual(titles.filter(t => ['유키', 'Snow'].includes(t)).length, 1, `Snow / 유키 grouped: ${titles.join(', ')}`);

    // 4. pages already saved twice are folded together
    mem.wiki.pages.push({ id: 'dup', type: 'character', title: 'ハナ', aliases: [], summary: 'kana page', details: 'longer details here', relations: ['Rin: friend'], firstSeen: '', status: '' });
    const n = T.dedupeWiki(mem);
    assert.strictEqual(n, 1);
    assert.strictEqual(mem.wiki.pages.filter(p => ['하나', 'Hana', 'ハナ'].includes(p.title)).length, 1);
    const kept = mem.wiki.pages.find(p => p.title === '하나');
    assert.ok(kept && kept.relations.includes('Rin: friend') && kept.aliases.includes('ハナ'), 'merged page keeps both');
    // different people with different names stay apart
    assert.ok(mem.wiki.pages.some(p => p.title === 'Rin'));

    // 5. the summary request tells the model not to romanize names
    assert.ok(/never romanize/i.test(T.exampleLanguageNote()), 'name note under the example');

    console.log('wiki-names ok');
})().catch(err => { console.error(err); process.exit(1); });
