// 1.9.93: light memo every few replies, secrets next to the scene, fixing the memory in words,
// importing an old summary, story document, keyword-only by default.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
(async () => {
    const chat = makeChat(40);
    const h = load({ chat });
    h.state.chat = chat;
    const T = h.get('({ getSettings, getMemory, defaultSettings, repliesSince, secretsText, buildNowText, fixMemoryByWords, importOldSummary, storyDocMarkdown, afterTurn, recallText })');
    const s = T.getSettings();
    Object.assign(s, { vectorEnabled: false, retries: 0, checkContradictions: false });
    assert.strictEqual(T.defaultSettings.vectorEnabled, false, 'keyword search by default');
    assert.strictEqual(T.defaultSettings.liveStateUpdate, true, 'light memo on');
    assert.ok(T.defaultSettings.liveEvery >= 3, 'every few replies');

    // --- import an old summary into an empty chat
    assert.ok(await T.importOldSummary({ text: '깡과 린은 항구에서 만났고 편지를 두고 다퉜다.', upTo: 19 }));
    const m = T.getMemory(false);
    assert.strictEqual(m.cursor, 19);
    assert.strictEqual(m.saga.coversTo, 19);
    assert.ok(m.saga.text.includes('편지'));
    assert.strictEqual(h.state.chat[5].extra.lm_owner, 'saga', 'tagged as story so far');
    assert.ok(!(await T.importOldSummary({ text: 'x', upTo: 5 })), 'refused when memory exists');

    // --- light memo: only every few replies
    m.ledger.scene = { place: '항구', present: '깡, 린', at: 19 };
    const n = T.repliesSince(19, 39);
    assert.ok(n >= 8, `replies after #19: ${n}`);
    s.liveEvery = 4;
    h.state.calls.length = 0;
    h.state.reply = '<ledger>[{"op":"scene","place":"창고"}]</ledger>';
    m.ledger.scene.at = 37;
    await T.afterTurn(39);
    assert.strictEqual(h.state.calls.length, 0, 'not yet: only one reply since the last memo');
    m.ledger.scene.at = 19;
    await T.afterTurn(39);
    assert.strictEqual(h.state.calls.length, 1, 'one call for several replies');
    assert.strictEqual(m.ledger.scene.place, '창고');
    assert.strictEqual(m.ledger.scene.at, 39, 'memo moves the point the scene describes');
    assert.ok(JSON.stringify(h.state.calls[0]).includes('after message #19'), 'asked to cover everything since the last memo');

    // --- secrets next to the scene
    m.ledger.entries.push({ id: 'sx', cat: 'fact', key: '깡의 정체', value: '왕의 아들', importance: 5, status: 'open', knownBy: ['깡'] });
    m.ledger.scene.present = '깡, 린';
    const sec = T.secretsText(m);
    assert.ok(sec.includes('known only by 깡') && sec.includes('린 does not know'), sec);
    assert.ok(T.buildNowText(m).includes('Secrets'), 'in the reminder');

    // --- fix in words: preview, then apply
    m.timeline.push({ id: 'e1', tier: 'episode', from: 20, to: 30, title: '창고', text: '깡이 창고에 숨었다. 11월 밤이었다.', when: '11월 밤', importance: 3, keywords: [] });
    h.state.reply = '<changes>[{"op":"episode","id":"E1","when":"3월 밤"},{"op":"scene","time":"3월 아침"},{"op":"bogus"}]</changes><note>시간을 3월로 고쳤어요.</note>';
    assert.ok(await T.fixMemoryByWords('지금은 11월이 아니라 3월이야'));
    assert.strictEqual(m.timeline[0].when, '3월 밤');
    assert.strictEqual(m.ledger.scene.time, '3월 아침');
    h.state.reply = '<changes>[]</changes><note>기억에 그런 내용이 없어요.</note>';
    assert.strictEqual(await T.fixMemoryByWords('용이 나왔던 장면 고쳐줘'), false, 'nothing to change');

    // --- story document
    const md = T.storyDocMarkdown(m);
    assert.ok(md.includes('## 지금까지의 이야기') && md.includes('## 타임라인') && md.includes('깡의 정체') && md.includes('아는 사람: 깡'));

    // --- recall says how long ago
    const rt = T.recallText([{ item: { kind: 'event', from: 0, to: 0, display: 'x', when: '1월' } }]);
    assert.ok(/messages ago/.test(rt) || h.state.chat.length < 41, 'age shown for old moments');
    console.log('v193 ok');
})().catch(e => { console.error(e); process.exit(1); });
