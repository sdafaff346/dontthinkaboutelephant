'use strict';
// v2.8.18: a filler or a laugh skips the meaning search (no API call); the user's newest
// message is also searched sentence by sentence, so a short question is not drowned out.
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    let vectorCalls = 0;
    const h = load({ fetchImpl: async (url) => { if (String(url).includes('/api/vector/query')) vectorCalls++; return { ok: true, json: async () => ({ metadata: [] }) }; } });
    const T = h.get('({ getSettings, getMemory, hybridRecall, turnFocus, recallQuery, isSmallTalk, userSentenceQueries })');

    for (const t of ['ㅋㅋㅋㅋ', '응', '네!', 'ok', 'OK.', 'lol', 'hahaha', 'うん', 'wwww', '嗯嗯', '哈哈哈', '알았어~']) assert.ok(T.isSmallTalk(t), `small talk: ${t}`);
    for (const t of ['열쇠는?', '할아버지 열쇠 어디 있어?', 'where is the key', '鍵は?', '', '...']) assert.ok(!T.isSmallTalk(t), `not small talk: ${t}`);
    assert.strictEqual(JSON.stringify(T.userSentenceQueries('응. 그런데 할아버지 열쇠는 어디 있어? 아까 그 상자도.')), JSON.stringify(['그런데 할아버지 열쇠는 어디 있어?', '아까 그 상자도.']));

    const s = T.getSettings();
    Object.assign(s, { vectorEnabled: true, embedSource: 'transformers', queryExpansion: false, indexRawMessages: false, indexAllMessages: false, recallTopK: 3, recallTokenBudget: 4000 });
    const m = T.getMemory(true);
    m.cursor = 400;
    m.timeline = [];
    m.events = [
        { id: 'k', from: 100, to: 104, text: '린의 할아버지가 남긴 열쇠를 미루가 서랍 깊숙이 숨겼다.', importance: 3 },
        { id: 'p', from: 150, to: 155, text: '깡과 린이 항구 축제에서 불꽃놀이를 보며 오래 이야기했다. 바다 바람, 노점, 풍등, 축제 음악이 이어졌다.', importance: 5 },
    ];
    const chat = h.context.chat;
    chat.length = 0;
    for (let i = 0; i < 400; i++) chat.push({ name: 'x', is_user: false, is_system: true, mes: 'old', extra: {} });
    const turn = (text) => {
        chat.push({ name: '깡', is_user: false, is_system: false, mes: '항구 축제의 불꽃놀이가 끝나고, 바다 바람 속에서 풍등이 하나둘 떠올랐다. 노점의 음악도 잦아들었다. 축제의 밤이 깊어 갔다.', extra: {} });
        chat.push({ name: '미루', is_user: true, is_system: false, mes: text, extra: {} });
        return { forTurn: true, focus: T.turnFocus(chat), recentChat: chat };
    };

    // A laugh: no meaning search.
    const t1 = turn('ㅋㅋㅋㅋ');
    let r = await T.hybridRecall(m, [T.recallQuery(chat)], t1);
    assert.strictEqual(vectorCalls, 0, 'no vector query on small talk');
    assert.strictEqual(r.smallTalk, true);
    assert.strictEqual(r.dense, false);

    // A real line: meaning search runs.
    const t2 = turn('그 노래 좋았지');
    r = await T.hybridRecall(m, [T.recallQuery(chat)], t2);
    assert.strictEqual(vectorCalls, 1, 'vector query on a real line');
    assert.strictEqual(r.smallTalk, false);

    // A short question after a long reply about the festival: its own sentence search lifts the key note.
    s.vectorEnabled = false;
    const t3 = turn('응. 근데 할아버지 열쇠는?');
    r = await T.hybridRecall(m, [T.recallQuery(chat)], t3);
    assert.strictEqual(r.sentences, 1);
    assert.strictEqual(r.results.length ? r.results.map(x => x.item.text).join('|').includes('열쇠') : false, true, 'the key note is recalled');
    console.log('v2818 ok');
})().catch(e => { console.error(e); process.exit(1); });
