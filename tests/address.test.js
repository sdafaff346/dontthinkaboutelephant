// 1.9.95: forms of address: what a character calls themself and each other person.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
(async () => {
    const chat = makeChat(60);
    chat[21].mes = '「オレは行く。お前はここにいろ、린쨩」 깡이 말했다. "보쿠가 아니라 오레다."';
    chat[21].name = '깡';
    chat[23].mes = '"키사마, 다시 말해 봐." 깡이 이를 갈았다.';
    chat[23].name = '깡';
    const h = load({ chat });
    const T = h.get('({ getSettings, getMemory, runCompress, summarySystemPrompt, applyAddress, addressLine, addressNowText, castText, buildNowText, callsToText, textToCalls, addressTableHtml, emptyCastMember, castGet })');
    const s = T.getSettings();
    Object.assign(s, { vectorEnabled: false, retries: 0, voiceEnabled: true, addressEnabled: true, hooksEnabled: false, keepRecent: 10, batchMessages: 60, canonEnabled: false, autoCompact: false, verifySummaries: 'off', eventsEnabled: false });
    const sys = T.summarySystemPrompt();
    assert.ok(sys.includes('"self"') && sys.includes('"calls"') && /오마에|お前/.test(sys), 'format asks for address terms');
    assert.ok(sys.includes('[CRITICAL SYSTEM DIRECTIVE'), "user's rules untouched");
    s.addressEnabled = false;
    assert.ok(!T.summarySystemPrompt().includes('"calls"'), 'off: not asked');
    s.addressEnabled = true;

    h.state.reply = `<episode>\ntitle: T\nimportance: 3\nkeywords: a\nsummary: Text.\n</episode>\n<ledger>[{"op":"scene","present":"깡, 린"}]</ledger>
<voices>[{"name":"깡","quotes":[],"self":"オレ / 오레","calls":[{"to":"린","term":"린쨩"},{"to":"린","term":"키사마","note":"화났을 때"},{"to":"린","term":"허니"},{"to":"{{user}}","term":"お前"}]}]</voices>`;
    await T.runCompress({ all: true });
    const m = T.getMemory(false);
    const kang = m.cast.find(x => x.name === '깡');
    assert.ok(kang, 'cast member made');
    assert.strictEqual(kang.self, 'オレ / 오레', 'both scripts kept, as written');
    const terms = kang.calls.map(c => `${c.to}:${c.term}`);
    assert.ok(terms.includes('린:린쨩') && terms.includes('린:키사마'), terms.join());
    assert.ok(!terms.includes('린:허니'), 'a term that is not in the lines is refused');
    assert.ok(kang.calls.some(c => c.to === 'Me' && c.term === 'お前'), '{{user}} becomes the persona name');
    assert.strictEqual(kang.calls.find(c => c.term === '키사마').note, '화났을 때');

    // --- how it is told to the model
    const line = T.addressLine(kang);
    assert.ok(line.includes('calls themself "オレ / 오레"') && line.includes('calls 린 "린쨩"') && line.includes('화났을 때: "키사마"'), line);
    assert.ok(T.castText(m).includes('Forms of address'), 'in the cast notes');
    const now = T.buildNowText(m);
    assert.ok(now.includes('Forms of address') && now.includes('린쨩'), 'next to the newest messages for people in the scene');

    // --- a changed term is noted as a change, the user's own lines stay
    const res = T.applyAddress(m, kang, { calls: [{ to: '린', term: '린' }] }, '"린, 가자."', 200);
    assert.strictEqual(res.replaced.length, 1);
    assert.strictEqual(res.replaced[0].before, '린쨩');
    const edited = T.textToCalls('린: 마이 레이디\n린: 키사마 (화났을 때)\n잘못된 줄', kang.calls);
    assert.strictEqual(edited.length, 2);
    assert.ok(edited[0].manual && !edited[1].manual, 'typed line marked as the user\'s');
    kang.calls = edited;
    for (let i = 0; i < 6; i++) T.applyAddress(m, kang, { calls: [{ to: '린', term: `별명${i}` }] }, `별명${i}`, 300 + i);
    assert.ok(kang.calls.some(c => c.term === '마이 레이디'), 'the user\'s term is never pushed out');
    assert.ok(kang.calls.filter(c => c.to === '린').length <= 4, 'a few per person');
    assert.ok(T.addressLine(kang).includes('calls 린 "마이 레이디"'), 'and it comes first');
    kang.lockSpeech = true;
    assert.strictEqual(T.applyAddress(m, kang, { self: '보쿠' }, '보쿠', 400).added.length, 0, 'locked');

    // --- table and text form
    assert.ok(T.callsToText(kang.calls).includes('린: 키사마 (화났을 때)'));
    const html = T.addressTableHtml(m);
    assert.ok(html.includes('lm-addr-table') && html.includes('마이 레이디') && html.includes('オレ'));
    console.log('address ok');
})().catch(e => { console.error(e); process.exit(1); });

// 1.9.96: address words without the model, and the right speaker on a card that plays several people.
(async () => {
    // --- one-on-one: the model said nothing, counting still finds 俺 and お前
    const chat = makeChat(40);
    for (const i of [21, 23, 25]) { chat[i].name = 'Rin'; chat[i].mes = '「俺はもう行く。お前も来い」 린이 말했다. 너무 늦었다.'; }
    const h = load({ chat });
    const T = h.get('({ getSettings, getMemory, runCompress, countWord, attributedSpeech, speechOf })');
    Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, voiceEnabled: true, addressEnabled: true, hooksEnabled: false, keepRecent: 5, batchMessages: 60, canonEnabled: false, autoCompact: false, verifySummaries: 'off', eventsEnabled: false });
    h.state.reply = '<episode>\ntitle: T\nimportance: 3\nkeywords: a\nsummary: Text.\n</episode>\n<ledger>[]</ledger>\n<voices>[]</voices>';
    await T.runCompress({ all: true });
    const rin = T.getMemory(false).cast.find(m => m.name === 'Rin');
    assert.ok(rin, 'speaker gets a card');
    assert.strictEqual(rin.self, '俺', 'first person counted');
    assert.ok(rin.calls.some(c => c.to === 'Me' && c.term === 'お前'), 'you = the user in a one-on-one');
    assert.strictEqual(T.countWord('너무 늦었어. 너는 몰라. 너, 이리 와.', '너'), 2, '너무 is not 너');
    assert.strictEqual(T.countWord('田中君はどこ? 君が好き', '君'), 1, '-kun after a name is not you');
    assert.strictEqual(T.countWord('오레오 먹을래. 오레는 간다', '오레'), 1, 'not inside other words');

    // --- a card that plays several people: lines go to whoever is next to them
    const lines = [
        '[#10] GM: 깡이 칼을 뽑았다. "오마에, 거기 서!" 린은 고개를 저었다. "보쿠는 안 가."\n미루: 키사마들 그만해.',
    ];
    const names = ['Me', '깡', '린', '미루'];
    assert.ok(T.attributedSpeech(lines, '깡', names).includes('오마에') && !T.attributedSpeech(lines, '깡', names).includes('보쿠'), '깡 gets his own line');
    assert.ok(T.attributedSpeech(lines, '린', names).includes('보쿠는 안 가'), '린 too');
    assert.ok(T.attributedSpeech(lines, '미루', names).includes('키사마들'), 'script-style line');

    const chat2 = makeChat(40);
    chat2.forEach((m, i) => { if (!m.is_user) m.name = 'GM'; });
    chat2[21].mes = '깡이 웃었다. "오마에는 몰라도 돼." 린은 "보쿠가 할게"라고 했다.';
    const h2 = load({ chat: chat2 });
    h2.context.name2 = 'GM';
    const T2 = h2.get('({ getSettings, getMemory, runCompress })');
    Object.assign(T2.getSettings(), { vectorEnabled: false, retries: 0, voiceEnabled: true, addressEnabled: true, hooksEnabled: false, keepRecent: 5, batchMessages: 60, canonEnabled: false, autoCompact: false, verifySummaries: 'off', eventsEnabled: false });
    const m2 = T2.getMemory(true);
    m2.frame.cardKind = 'ensemble';
    m2.cast = [{ id: 'a', name: '깡', core: 'x', speech: '', growth: [], quotes: [], lockSpeech: false }, { id: 'b', name: '린', core: 'y', speech: '', growth: [], quotes: [], lockSpeech: false }];
    // The model mixes them up: says 깡 calls himself 보쿠 (that is 린's line).
    h2.state.reply = '<episode>\ntitle: T\nimportance: 3\nkeywords: a\nsummary: Text.\n</episode>\n<ledger>[]</ledger>\n<voices>[{"name":"깡","quotes":[],"self":"보쿠"},{"name":"린","quotes":[],"self":"보쿠"}]</voices>';
    await T2.runCompress({ all: true });
    const after = T2.getMemory(false);
    assert.ok(!after.cast.find(m => m.name === '깡').self, "깡 does not get 린's word");
    assert.strictEqual(after.cast.find(m => m.name === '린').self, '보쿠');
    console.log('address local ok');
})().catch(e => { console.error(e); process.exit(1); });
