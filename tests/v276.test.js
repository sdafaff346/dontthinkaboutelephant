// v2.7.6: a typed message number must be a plain number before memory is cut, the archive shows
// "원본 삭제됨" for a summary whose messages were deleted, and the background-compress hint no
// longer names the wand menu.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    const h = load();
    const T = h.get('({ getMemory, runCutMemory, managerHtml, settingsHtml })');
    const seed = () => {
        delete h.context.chatMetadata.long_memory;
        const m = T.getMemory(true);
        m.cursor = 39;
        m.timeline.push({ id: 'e1', tier: 'episode', from: 0, to: 19, title: 'A', text: 'a', importance: 3, keywords: [], msgCount: 20 },
            { id: 'e2', tier: 'episode', from: 20, to: 39, title: 'B', text: 'b', importance: 3, keywords: [], msgCount: 20 });
        return m;
    };
    h.context.chat.length = 0;
    for (let i = 0; i < 50; i++) h.context.chat.push({ is_user: i % 2 === 0, name: i % 2 ? 'Bot' : 'Me', mes: `line ${i}`, extra: {} });

    // ---- typed answers that are not a single number cut nothing
    for (const typed of ['abc', '120-149', '#', '마지막']) {
        const m = seed();
        h.context.Popup.show.input = async () => typed;
        h.toasts.length = 0;
        await T.runCutMemory();
        assert.strictEqual(m.timeline.length, 2, `"${typed}" kept every memory`);
        assert.ok(h.toasts.some(t => t.startsWith('warn:')), `"${typed}" warned: ${h.toasts.join(' | ')}`);
    }
    // a plain number (with or without #) still works
    {
        const m = seed();
        h.context.Popup.show.input = async () => '#19';
        await T.runCutMemory();
        assert.strictEqual(T.getMemory(false).timeline.length, 1, 'cut after #19');
        assert.ok(m);
    }

    // ---- archive range of a summary whose messages were deleted
    {
        const m = seed();
        m.archive.push({ id: 'a1', ownerId: null, kind: 'timeline', title: '지운 장면', text: 'x', keywords: [], importance: 2, from: -2, to: -2 });
        const html = T.managerHtml(m);
        assert.ok(!html.includes('#-2~#-2'), 'no negative range');
        assert.ok(html.includes('원본 삭제됨'), 'says the source was deleted');
    }

    // ---- background compress hint
    const sh = T.settingsHtml();
    const bg = sh.slice(sh.indexOf('백그라운드 압축'), sh.indexOf('백그라운드 압축') + 200);
    assert.ok(!bg.includes('마법봉'), bg);
    console.log('v276 ok');
})().catch((e) => { console.error(e); process.exit(1); });
