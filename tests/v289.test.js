// v2.8.9: "다음 답변에 회상 넣기" - find an original message by its number, and a long picked
// message goes in whole.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

const failed = [];
async function part(name, fn) {
    try { await fn(); } catch (err) { failed.push(name); console.log(`FAIL ${name}: ${err.message}`); }
}

const long = (tag, n) => `${tag} 시작. ` + '린은 창가에 서서 오래 생각했다. 깡이 남긴 편지를 다시 펼쳤다. '.repeat(n) + `${tag} 끝.`;
function setup() {
    const chat = [];
    for (let i = 0; i < 40; i++) {
        const mes = i === 11 ? long('열한번째', 90) : i === 12 ? long('열두번째', 90) : i === 13 ? long('열세번째', 90) : i === 10 ? '짧은 말이야. 반지 얘기 좀 하자.' : `대사 ${i}. 평범한 이야기.`;
        chat.push({ is_user: i % 2 === 0, name: i % 2 ? 'Rin' : 'Me', mes, is_system: false, extra: {} });
    }
    chat[20].is_system = true; // hidden by /hide
    const h = load({ chat });
    const T = h.get('({ getMemory, getSettings, buildCorpus, togglePick, picksForTurn, pendingPicks, picksText, numberedPicks })');
    Object.assign(T.getSettings(), { indexRawMessages: true, vectorEnabled: false });
    const m = T.getMemory(true);
    m.cursor = 30;
    return { h, T, m, chat };
}

(async () => {
    await part('#번호로 찾기', async () => {
        const { T } = setup();
        const one = T.numberedPicks('#11');
        assert.ok(one, '"#11" is a number search');
        assert.strictEqual(one.length, 1);
        assert.strictEqual(one[0].item.from, 11);
        assert.strictEqual(one[0].item.kind, 'raw');
        assert.ok(one[0].item.display.includes('열한번째 끝'), 'the whole message');
        assert.strictEqual(T.numberedPicks('#10~#12').map(r => r.item.from).join(','), '10,11,12');
        assert.strictEqual(T.numberedPicks('#12-13').map(r => r.item.from).join(','), '12,13');
        assert.strictEqual(T.numberedPicks('#20').length, 1, 'a hidden message can be picked too');
        assert.strictEqual(T.numberedPicks('#35').length, 1, 'a recent, not yet summarized message too');
        assert.strictEqual(T.numberedPicks('#999').length, 0, 'no such message');
        assert.strictEqual(T.numberedPicks('반지 #11'), null, 'words: the usual search');
        assert.strictEqual(T.numberedPicks('반지'), null);
    });

    await part('고른 원본은 전체가 들어감', async () => {
        const { T, m } = setup();
        const chunk = T.buildCorpus(m).find(x => x.kind === 'raw' && x.from <= 11 && x.to >= 11);
        assert.ok(!chunk.display.includes('열한번째 끝'), 'the search piece is cut (1,500 characters)');
        assert.strictEqual(T.togglePick(chunk), 'added');
        const sent = T.picksText(T.picksForTurn('normal'));
        assert.ok(sent.includes('열한번째 끝'), 'the whole message went in');
    });

    await part('한도를 넘으면 줄였다고 표시', async () => {
        const { T } = setup();
        for (const n of ['#11', '#12', '#13']) T.togglePick(T.numberedPicks(n)[0].item);
        const fitted = T.pendingPicks();
        assert.strictEqual(fitted.length, 3);
        assert.ok(fitted.some(x => x.cut), 'shortened ones are marked');
        assert.ok(fitted.every(x => x.display.length > 200), 'every pick still goes in');
    });

    if (failed.length) { console.log(`failed: ${failed.join(', ')}`); process.exit(1); }
    console.log('v289 ok');
})();
