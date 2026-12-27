'use strict';
// v2.8.29: summaries keep what made a scene fun, old ones can get it back, and the memory check
// holds summaries against the messages they were made from.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const NOTE = '깡이 빵을 태웠다. 린과 함께 가게 문을 닫았다.';
const episode = (id, from, to, text) => ({ id, tier: 'episode', from, to, title: id, text, when: '', importance: 3, keywords: [] });
const changes = (ops) => `<changes>${JSON.stringify(ops)}</changes>`;
const verdicts = (list) => `<verdicts>${JSON.stringify(list)}</verdicts>`;
const user = (c) => String(c.args.prompt ?? '');

function setup() {
    const chat = makeChat(60);
    chat[3].mes = '린이 까만 빵을 들고 말했다. "이건 빵이 아니라 벽돌이야."';
    chat[4].mes = '깡은 그 빵으로 문을 받쳐 두었다.';
    const h = load({ chat, globals: { performance } });
    const T = h.get('({ getSettings, getMemory, auditMemory, addFunToSummaries, tagMessages, rangeIndices, summarySystemPrompt, buildStableMemoryText, runUndo, funInsert, resummarizeNode, sourceParts })');
    Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, checkContradictions: false, autoIndex: false, verifySummaries: 'off' });
    const m = T.getMemory(true);
    m.timeline.push(episode('n1', 0, 9, NOTE), episode('n2', 10, 19, '둘은 장을 보았다.'));
    T.tagMessages(T.rangeIndices(0, 9), 'n1');
    T.tagMessages(T.rangeIndices(10, 19), 'n2');
    m.cursor = 19;
    const shown = [];
    h.context.Popup.show.confirm = async (head, body) => { shown.push(`${head}\n${body}`); return true; };
    const since = async (fn) => { const n = h.state.calls.length; shown.length = 0; await fn(); return h.state.calls.slice(n); };
    return { h, T, m, shown, since };
}
const ADD = '린은 까만 빵을 들고 "이건 빵이 아니라 벽돌이야"라고 놀렸다.';
const joke = { kind: 'joke', after: '깡이 빵을 태웠다.', add: ADD, src: '#3', quote: '이건 빵이 아니라 벽돌이야', why: '벽돌 농담' };
// The fake model gets one object; tests read the system and the user text.
const model = (fn) => (a) => fn(String(a.systemPrompt ?? ''), String(a.prompt ?? ''));
const answer = (items, verdict = { true: 'yes', known: 'no' }) => model((sys, u) => {
    const text = u;
    if (/<candidate n=/.test(text)) return verdicts(items.map((_, i) => ({ n: i + 1, ...verdict })));
    return changes(/깡이 빵을 태웠다/.test(text) ? items : []);
});

const tests = {
    'the setting puts the rule into summaries and the note into the memory': async () => {
        const { T, m } = setup();
        assert.ok(T.summarySystemPrompt().includes('Keep what made the scene fun'));
        assert.ok(T.buildStableMemoryText(m).includes('Running jokes'));
        T.getSettings().keepFun = false;
        assert.ok(!T.summarySystemPrompt().includes('Keep what made the scene fun'));
        assert.ok(!T.buildStableMemoryText(m).includes('Running jokes'));
    },
    'a lost joke goes in behind its sentence and nothing else changes': async () => {
        const { h, T, m, shown, since } = setup();
        h.state.reply = answer([joke]);
        await since(() => T.addFunToSummaries());
        assert.strictEqual(m.timeline[0].text, `깡이 빵을 태웠다. ${ADD} 린과 함께 가게 문을 닫았다.`);
        assert.strictEqual(m.timeline[1].text, '둘은 장을 보았다.');
        assert.ok(shown[1].includes('벽돌') && shown[1].includes('재미'));
        assert.strictEqual((await since(() => T.addFunToSummaries())).length, 0, 'done summaries are not read again');
        await T.runUndo();
        assert.strictEqual(T.getMemory(false).timeline[0].text, NOTE);
    },
    'what the messages do not show is dropped': async () => {
        for (const bad of [{ ...joke, quote: '없는 말이에요 정말로' }, { ...joke, add: '린은 "나는 이 빵이 최고로 좋아"라고 외쳤다.' }, { ...joke, after: '없는 문장이다.' }]) {
            const { h, T, m, since } = setup();
            h.state.reply = answer([bad]);
            await since(() => T.addFunToSummaries());
            assert.strictEqual(m.timeline[0].text, NOTE);
        }
        for (const v of [{ true: 'no', known: 'no' }, { true: 'yes', known: 'yes' }]) {
            const { h, T, m, since } = setup();
            h.state.reply = answer([joke], v);
            await since(() => T.addFunToSummaries());
            assert.strictEqual(m.timeline[0].text, NOTE);
        }
    },
    'without a verdict the sentence is offered unticked': async () => {
        const { h, T, m, shown, since } = setup();
        const good = answer([joke]);
        h.state.reply = (a) => (/<candidate n=/.test(user({ args: a })) ? 'hm' : good(a));
        await since(() => T.addFunToSummaries());
        assert.strictEqual(m.timeline[0].text, NOTE);
        assert.ok(shown[1].includes('확인하지 못했어요'));
    },
    'a sentence is never cut in two': async () => {
        const { T } = setup();
        assert.strictEqual(T.funInsert('He ran home. She stayed.', 'He ran', 'X.').replace, 'He ran home. X.');
        assert.strictEqual(T.funInsert('끝이 없는 글', '끝이', 'X.').replace, '끝이 없는 글 X.');
        assert.strictEqual(T.funInsert('같은 말. 같은 말.', '같은 말', 'X.'), null);
    },
    'the check finds a summary that was wrong from the start': async () => {
        const { h, T, m, since } = setup();
        m.timeline[0].text = '린이 빵을 태웠다. 둘은 가게 문을 닫았다.';
        h.state.reply = model((s, u) => {
            const text = u;
            if (/<candidates>/.test(text)) return verdicts([{ n: 1, wrong: 'yes', fix: 'yes', loses: 'no', src: '#4', quote: '깡은 그 빵으로 문을 받쳐 두었다' }]);
            if (/<source/.test(u) && /린이 빵을 태웠다/.test(u) && !/<already_found>/.test(u)) return changes([{ op: 'episode', id: 'E1', find: '린이 빵을', replace: '깡이 빵을', type: 'source', src: '#4', quote: '깡은 그 빵으로 문을 받쳐 두었다', why: '태운 사람은 깡' }]);
            return changes([]);
        });
        const calls = await since(() => T.auditMemory());
        assert.ok(calls.some(c => /<source>/.test(user(c)) && user(c).includes('벽돌이야')), 'the original messages are sent');
        assert.strictEqual(m.timeline[0].text, '깡이 빵을 태웠다. 둘은 가게 문을 닫았다.');
        assert.ok(!(await since(() => T.auditMemory())).some(c => /<source/.test(user(c))), 'read once');
        m.timeline[1].text = '둘은 장을 보고 왔다.';
        assert.strictEqual(T.sourceParts(m).map(p => p.things[0].id).join(), 'n2', 'a changed one again');
    },
    'a part that could not be read is read again next time': async () => {
        const { h, T, m, since } = setup();
        h.state.reply = model((s, u) => (/<source/.test(u) && u.includes('벽돌이야') ? 'broken' : changes([])));
        await since(() => T.auditMemory());
        assert.strictEqual(T.sourceParts(m).map(p => p.things[0].id).join(), 'n1');
    },
    'added sentences do not undo what was checked': async () => {
        const { h, T, m, since } = setup();
        h.state.reply = changes([]);
        await since(() => T.auditMemory());
        h.state.reply = answer([joke]);
        await since(() => T.addFunToSummaries());
        assert.ok(m.timeline[0].text.includes('벽돌'));
        assert.strictEqual((await since(() => T.auditMemory())).length, 0);
    },
};

(async () => {
    let bad = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (err) { bad++; console.log(`FAIL ${name}: ${err.message.slice(0, 600)}`); }
    }
    console.log(`${Object.keys(tests).length - bad}/${Object.keys(tests).length}`);
    process.exit(bad ? 1 : 0);
})();
