// v2.5.3: running the check again does not clear findings (the summary text is unchanged), and
// nothing said so. The toast now says what to do, the "확인할 요약" count opens the first flagged
// summary, and re-checking only the flagged ones warns first.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

function chatOf(lines) {
    return lines.map(([name, mes]) => ({ is_user: name === 'Me', name, mes, is_system: false, extra: {} }));
}

(async () => {
    const h = load({ chat: chatOf([['Me', '북문에서 보자.'], ['Rin', '은화 30개 챙길게.'], ['Me', '좋아.'], ['Rin', '가자.']]), profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
    const T = h.get('({ getSettings, getMemory, runCompress, runVerify, verifyCounts, verifyStatusLine })');
    Object.assign(T.getSettings(), { profileId: 'p1', vectorEnabled: false, retries: 0, voiceEnabled: false, hooksEnabled: false, keepRecent: 0, canonEnabled: false, autoCompact: false, changesEnabled: false, lockerEnabled: false, verifySummaries: 'local', compressParallel: 1 });
    h.state.reply = '<episode>\ntitle: 약속\nimportance: 3\nkeywords: 북문\nsummary: 둘은 북문에서 만나 은화 50개를 챙겼다.\n</episode>\n<events>[]</events>\n<ledger>[]</ledger>';
    await T.runCompress({ all: true });
    let calls = 0;
    h.state.reply = () => { calls++; return '<issues>[{"target":"S","type":"wrong_detail","quote":"은화 50개","evidence":"은화 30개 챙길게","msg":1,"problem":"은화 개수가 틀렸어요","fix":"30개","replace":"은화 30개"}]</issues>'; };

    // The same finding comes back on every run: that is expected, the summary was not changed.
    for (let i = 0; i < 3; i++) await T.runVerify({ scope: 'all' });
    const m = T.getMemory(false);
    assert.strictEqual(calls, 3);
    assert.strictEqual(T.verifyCounts(m).review, 1, 'still flagged after three runs');

    // 1. the toast says what to do next, with the same words as the screen
    const last = h.toasts.filter(t => t.includes('검수했어요')).pop() || '';
    assert.ok(last.includes('확인할 곳'), `toast uses "확인할 곳": ${last}`);
    assert.ok(!last.includes('검토할 곳'), 'no older wording');
    assert.ok(last.includes('괜찮아요') && last.includes('⚠ 확인할 곳'), `toast says where to go: ${last}`);

    // 2. the count in the status line opens the flagged summary's review
    const line = T.verifyStatusLine(m);
    const node = m.timeline[0];
    assert.ok(new RegExp(`<button[^>]*data-review="${node.id}"[^>]*>[^<]*확인할 요약 1`).test(line), `count is a button that opens the review: ${line}`);

    // 3. the picker warns before checking the flagged ones again
    const src = h.get('openVerifyPicker.toString()');
    assert.ok(src.includes('같은 지적이 다시 나와요'), 'picker warns that the same findings come back');
    console.log('v253 ok');
})().catch(e => { console.error(e); process.exit(1); });
