'use strict';
// v2.8.28: a summary that is gone while its messages still carry its mark is shown as a gap.
const assert = require('assert');
const { load, makeChat } = require('./harness');
const j = (x) => JSON.stringify(x);
const ep = (id, from, to) => ({ id, tier: 'episode', from, to, title: id, when: '', text: `text of ${id}`, importance: 3, keywords: [], pinned: false, condensed: 0, msgCount: to - from + 1 });

function setup(owners) {
    const h = load({ chat: makeChat(60), globals: { performance } });
    const T = h.get('({ getMemory, getSettings, tagMessages, rangeIndices, summaryGaps, runFillGaps, runUndo, SAGA_OWNER })');
    const m = T.getMemory(true);
    for (const [id, a, b, live] of owners) {
        T.tagMessages(T.rangeIndices(a, b), id === 'saga' ? T.SAGA_OWNER : id);
        if (live) m.timeline.push(ep(id, a, b));
        for (let i = a; i <= b; i++) { h.context.chat[i].is_system = true; h.context.chat[i].extra.lm_hidden = true; }
    }
    m.cursor = 29;
    m.hiddenRanges = [[0, 29]];
    return { h, T, m, chat: h.context.chat };
}

(async () => {
    // In the middle and at the end.
    let x = setup([['a', 0, 9, true], ['lost', 10, 19, false], ['c', 20, 29, true]]);
    assert.strictEqual(j(x.T.summaryGaps(x.m)), '[{"from":10,"to":19,"count":10}]');
    let y = setup([['a', 0, 9, true], ['b', 10, 19, true], ['lost', 20, 29, false]]);
    assert.strictEqual(j(y.T.summaryGaps(y.m)), '[{"from":20,"to":29,"count":10}]');

    // Filling it summarizes the hidden originals of that part only.
    x.h.state.reply = '<episode><title>T</title><summary>The baker sold every loaf before noon.</summary></episode>';
    await x.T.runFillGaps({ asked: true });
    assert.strictEqual(j(x.m.timeline.map(n => [n.from, n.to])), '[[0,9],[10,19],[20,29]]');
    assert.ok(j(x.h.state.calls).includes('Line 15'), 'the hidden originals were read');
    assert.strictEqual(x.T.summaryGaps(x.m).length, 0);
    assert.ok(x.chat.slice(10, 20).every(q => q.is_system && q.extra.lm_owner === x.m.timeline[1].id));
    assert.strictEqual(x.m.timeline[0].text, 'text of a');

    // Undo brings the gap back.
    await x.T.runUndo();
    assert.strictEqual(j(x.T.summaryGaps(x.m).map(g => [g.from, g.to])), '[[10,19]]');

    // A wrong mark inside a part that has a summary is not a gap, nor is a story-so-far the user emptied.
    y = setup([['a', 0, 9, true], ['b', 10, 19, true], ['c', 20, 29, true]]);
    y.T.tagMessages([12, 13], 'lost');
    assert.strictEqual(y.T.summaryGaps(y.m).length, 0);
    y = setup([['saga', 0, 9, false], ['b', 10, 29, true]]);
    assert.strictEqual(y.T.summaryGaps(y.m).length, 0);
    console.log('v2828 ok');
    process.exit(0);
})().catch(err => { console.log(err.message); process.exit(1); });
