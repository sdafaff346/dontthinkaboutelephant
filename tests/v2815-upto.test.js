'use strict';
// v2.8.15: ✂️ 여기까지 요약 on the newest reply left the AI one original message to go on. The
// confirm now warns when fewer than 6 originals would stay, and offers to keep the newest 6.
const assert = require('assert');
const { load, makeChat } = require('./harness');

(async () => {
    const chat = makeChat(40);
    const h = load({ chat });
    const T = h.get('({ getMemory, runCompressUpTo })');
    T.getMemory(true);
    const seen = [];
    let answer = false;
    h.context.Popup.show.confirm = async (header, text, opts) => { seen.push({ header, text, opts }); const a = answer; answer = false; return a; };

    // Up to the newest reply (#38, one message after it): warned, with the keep-6 button.
    await T.runCompressUpTo(38);
    assert.strictEqual(seen.length, 1);
    assert.ok(seen[0].text.includes('1개만'), 'says how few stay');
    assert.strictEqual(seen[0].opts.okButton, '그래도 요약');
    assert.ok(seen[0].opts.customButtons?.[0]?.text.includes('6개 남기고'), 'offers to keep 6');

    // Choosing it asks again for #0~#33 (6 left), without the warning.
    answer = 2;
    await T.runCompressUpTo(39);
    assert.strictEqual(seen.length, 3);
    assert.ok(seen[1].text.includes('하나도'), 'up to the last message: none left');
    assert.ok(seen[2].text.includes('#0~#33'), 'second confirm is for #0~#33');
    assert.ok(!seen[2].text.includes('lm-upto-warn'), 'no warning when 6 stay');
    assert.strictEqual(seen[2].opts.okButton, '요약하기');

    // Far enough back: no warning.
    await T.runCompressUpTo(20);
    assert.ok(!seen[3].text.includes('lm-upto-warn'));
    console.log('v2815-upto ok');
})().catch(e => { console.error(e); process.exit(1); });
