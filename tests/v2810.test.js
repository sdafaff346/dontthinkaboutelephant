// v2.8.10: opening and closing the edit box on a summarized message without changing it no
// longer marks its memory for re-summary.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

const failed = [];
function part(name, fn) {
    try { fn(); } catch (err) { failed.push(name); console.log(`FAIL ${name}: ${err.message}`); }
}

function setup({ sig = true } = {}) {
    const chat = [];
    for (let i = 0; i < 10; i++) chat.push({ is_user: i % 2 === 0, name: i % 2 ? 'Rin' : 'Me', mes: `대사 ${i}. 평범한 이야기.`, is_system: false, extra: {} });
    const h = load({ chat });
    const T = h.get('({ getMemory, onMessageEdited, onMessageSwiped, hashString })');
    const m = T.getMemory(true);
    m.timeline.push({ id: 'n1', from: 0, to: 5, title: '첫 장면', text: '요약', msgCount: 6 });
    for (let i = 0; i <= 5; i++) {
        chat[i].extra.lm_owner = 'n1';
        if (sig) chat[i].extra.lm_sig = T.hashString(chat[i].mes);
    }
    m.cursor = 5;
    return { T, m, chat };
}

part('바꾸지 않은 편집은 표시 안 함', () => {
    const { T, m } = setup();
    T.onMessageEdited(3);
    assert.strictEqual(!!m.timeline[0].stale, false);
});

part('실제로 바꾼 편집은 표시함', () => {
    const { T, m, chat } = setup();
    chat[3].mes = '대사 3. 고친 이야기.';
    T.onMessageEdited(3);
    assert.strictEqual(m.timeline[0].stale, true);
    assert.strictEqual(chat[3].extra.lm_sig, T.hashString(chat[3].mes));
});

part('스와이프로 바뀌면 표시함', () => {
    const { T, m, chat } = setup();
    chat[5].mes = '다른 스와이프 답변.';
    T.onMessageSwiped(5);
    assert.strictEqual(m.timeline[0].stale, true);
});

part('지문이 없던 옛 메시지는 예전처럼 표시함', () => {
    const { T, m, chat } = setup({ sig: false });
    T.onMessageEdited(3);
    assert.strictEqual(m.timeline[0].stale, true);
    assert.strictEqual(chat[3].extra.lm_sig, T.hashString(chat[3].mes));
});

if (failed.length) { console.log(`v2810 failed: ${failed.join(', ')}`); process.exit(1); }
console.log('v2810 ok');
