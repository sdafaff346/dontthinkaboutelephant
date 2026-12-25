'use strict';
// v2.8.18: deleting recent replies without reaching the summarized part left a few (or one)
// original lines after the summary. When fewer than 6 stay, the last summary is rewound and its
// originals come back, as already happened when the deletion reached into the summary.
const assert = require('assert');
const { load, makeChat } = require('./harness');

async function setup(keepRecent = 10) {
    const h = load({ chat: makeChat(80) });
    const T = h.get('({ getSettings, getMemory, runCompress, onMessageDeleted })');
    Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, keepRecent, batchMessages: 20, hideSummarized: true, autoCompact: false, previewBeforeSave: false, verifySummaries: false });
    let k = 0;
    h.state.reply = () => `<episode>\ntitle: E${++k}\nimportance: 3\nkeywords: a\nsummary: Part ${k}.\n</episode><ledger>[]</ledger>`;
    await T.runCompress({ all: true });
    return { h, T, chat: h.context.chat };
}
const visible = (chat) => chat.filter(x => !x.is_system).length;

(async () => {
    // 10 originals after the summary; delete 6 -> 4 left: the last summary comes back.
    {
        const { h, T, chat } = await setup();
        assert.strictEqual(visible(chat), 10);
        const last = T.getMemory(false).timeline.at(-1);
        chat.splice(chat.length - 6);
        await T.onMessageDeleted();
        const m = T.getMemory(false);
        assert.ok(!m.timeline.some(n => n.id === last.id), 'last summary rewound');
        assert.ok(m.archive.some(a => a.id === last.id && a.rewound), 'kept in the archive');
        assert.strictEqual(visible(chat), 4 + (last.to - last.from + 1), 'its originals are shown again');
        assert.strictEqual(m.cursor, last.from - 1, 'compress resumes from there');
        assert.ok(h.toasts.some(t => /요약 뒤에 남은 원본이 4개뿐/.test(t)), 'says why');
    }
    // Delete 2 -> 8 left: nothing changes.
    {
        const { T, chat } = await setup();
        const n = T.getMemory(false).timeline.length;
        chat.splice(chat.length - 2);
        await T.onMessageDeleted();
        assert.strictEqual(T.getMemory(false).timeline.length, n, 'no rewind with enough originals');
        assert.strictEqual(visible(chat), 8);
    }
    // 'Keep recent' set to 5: 5 left is enough (the floor is the smaller of 6 and the setting).
    {
        const { T, chat } = await setup(5);
        const n = T.getMemory(false).timeline.length;
        assert.strictEqual(visible(chat), 5);
        await T.onMessageDeleted();
        assert.strictEqual(T.getMemory(false).timeline.length, n, 'the smaller keep-recent setting is the floor');
    }
    console.log('v2818-delete ok');
})().catch(e => { console.error(e); process.exit(1); });
