// v2.8.11: messages another extension (or /hide) hid before they were summarized used to be
// skipped without a word, and so never reached the memory. Now the user is told, and can choose
// to summarize them too.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

const failed = [];
async function part(name, fn) {
    try { await fn(); } catch (err) { failed.push(name); console.log(`FAIL ${name}: ${err.message}`); }
}

const REPLY = () => '<episode>\ntitle: E\nimportance: 3\nkeywords: a\nsummary: Part.\n</episode>';
function setup() {
    const chat = makeChat(40, (i) => `Line ${i} 이야기 ${i}번째 장면이 이어진다.`);
    for (const i of [3, 4]) chat[i].is_system = true; // hidden by another extension
    chat[5].is_system = true; chat[5].extra.type = 'help'; // a SillyTavern notice, not story
    const h = load({ chat });
    const T = h.get('({ getSettings, getMemory, runCompress, planBatches, othersHidden, onUserHidMessage })');
    Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, voiceEnabled: false, hooksEnabled: false, keepRecent: 10, batchMessages: 20, hideSummarized: true, canonEnabled: false, autoCompact: false, previewBeforeSave: false, verifySummaries: false, changesEnabled: false });
    h.state.reply = REPLY;
    return { h, T, chat };
}
const sent = (h) => h.state.calls.map(c => JSON.stringify(c.args ?? c.messages)).join('\n');

(async () => {
    await part('어떤 메시지가 남이 숨긴 것인지', async () => {
        const { T, chat } = setup();
        assert.strictEqual(T.othersHidden(chat[3]), true);
        assert.strictEqual(T.othersHidden(chat[5]), false, 'help notice');
        assert.strictEqual(T.othersHidden(chat[6]), false, 'visible');
        chat[7].is_system = true; chat[7].extra.lm_hidden = true;
        assert.strictEqual(T.othersHidden(chat[7]), false, 'hidden by the elephant');
    });

    await part('기본은 빼고 요약하되 알려 줌', async () => {
        const { h, T } = setup();
        await T.runCompress({ all: true });
        const text = sent(h);
        assert.ok(!text.includes('Line 3 '), 'hidden #3 not sent');
        assert.ok(text.includes('Line 6 '), 'visible sent');
        assert.ok(h.toasts.some(t => t.startsWith('warn:') && t.includes('#3') && t.includes('2개')), h.toasts.join(' | '));
        const node = T.getMemory(false).timeline[0];
        assert.ok(!node.includeHidden);
    });

    await part('설정을 켜면 같이 요약', async () => {
        const { h, T, chat } = setup();
        T.getSettings().summarizeHidden = true;
        await T.runCompress({ all: true });
        const text = sent(h);
        assert.ok(text.includes('Line 3 ') && text.includes('Line 4 '), 'hidden sent');
        assert.ok(!text.includes('Line 5 '), 'help notice still left out');
        assert.ok(!h.toasts.some(t => t.startsWith('warn:') && t.includes('#3')), h.toasts.join(' | '));
        assert.strictEqual(T.getMemory(false).timeline[0].includeHidden, true);
        assert.strictEqual(chat[3].is_system, true, 'stays hidden');
    });

    await part('켜 두면 요약 뒤에 숨겨도 다시 요약 표시 안 함', async () => {
        const { T, chat } = setup();
        T.getSettings().summarizeHidden = true;
        T.getSettings().hideSummarized = false;
        await T.runCompress({ all: true });
        const m = T.getMemory(false);
        chat[8].is_system = true;
        T.onUserHidMessage(8);
        assert.ok(!m.timeline[0].stale, 'not stale when hidden messages are summarized anyway');
        T.getSettings().summarizeHidden = false;
        chat[9].is_system = true;
        T.onUserHidMessage(9);
        assert.strictEqual(m.timeline[0].stale, true, 'off: hiding still asks for a re-summary');
    });

    if (failed.length) { console.log(`v2811 failed: ${failed.join(', ')}`); process.exit(1); }
    console.log('v2811 ok');
})();
