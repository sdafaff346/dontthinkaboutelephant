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
