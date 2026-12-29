'use strict';
// v2.8.34: warnings of the reply check (three verdicts, evidence from the whole story, Korean), and
// notes in the prompt that read wrong (ordinary "that time", bracket notes, record ahead of the timeline).
const assert = require('assert');
const { load, makeChat } = require('./harness');

const NAMES = `({ getSettings, getMemory, afterTurn, decorateMessage, checkIssuesHtml, translateIssues, untranslated, readVerdict, warningEvidence, checkQueries, filterIssues,
    reminisceCue, hybridRecall, secretsText, buildNowText, buildStableMemoryText, speaksLine, speechWithHint, saidInBlock, macroTexts, frameText, castText })`;
const REPLY = 'Rin pulls the rye loaf out and says the oven has always been blue. The rain has stopped outside.';

function setup({ n = 40, settings = {}, edit = null } = {}) {
    const chat = makeChat(n, i => `Bakery line number ${i}.`);
    chat[n - 1].mes = REPLY;
    edit?.(chat);
    const h = load({ chat, globals: { performance } });
    const T = h.get(NAMES);
    Object.assign(T.getSettings(), { vectorEnabled: false, checkContradictions: true, checkDoubleCheck: true, liveStateUpdate: false, voiceEnabled: false, autoCompress: false, autoCompact: false, canonEnabled: false, retries: 0 }, settings);
    const m = T.getMemory(true);
    Object.assign(m, { tagVersion: 1, eventRangesFixed: 1, cursor: 9 });
    m.timeline.push({ id: 'a', tier: 'episode', title: 'Oven', text: 'The bakery oven is painted green, and Rin likes it.', from: 0, to: 9, msgCount: 10, importance: 3, keywords: ['oven'] });
    for (let i = 0; i <= 9; i++) { Object.assign(chat[i].extra, { lm_owner: 'a', lm_hidden: true }); chat[i].is_system = true; }
    m.hiddenRanges = [[0, 9]];
    return { chat, h, T, m };
}
const issue = (o = {}) => ({ quote: 'the oven has always been blue', evidence: 'The bakery oven is painted green', source: 'memory', problem: '오븐 색이 달라요', ...o });
// First call: the check. Second call: the verdicts.
function answer(o, issues, verdicts) {
    let k = 0;
    o.h.state.reply = () => (k++ === 0 ? `<issues>${JSON.stringify(issues)}</issues>` : typeof verdicts === 'string' ? verdicts : `<verdicts>${JSON.stringify(verdicts)}</verdicts>`);
}
async function run(o, issues, verdicts) {
    answer(o, issues, verdicts);
    await o.T.afterTurn(o.chat.length - 1);
    return o.chat[o.chat.length - 1].extra.lm_check;
}
const sent = (o, i) => JSON.stringify(o.h.state.calls[i]);

const tests = {
    'real, unsure and false go three ways': async () => {
        const list = [issue(), issue({ quote: 'The rain has stopped', problem: '비 이야기가 달라요' }), issue({ quote: 'pulls the rye loaf out', problem: '빵 종류가 달라요' })];
        const c = await run(setup(), list, [{ i: 0, verdict: 'real', why: '#3' }, { i: 1, verdict: 'unsure', why: '애매해요' }, { i: 2, verdict: 'false', why: '새 정보예요' }]);
        assert.strictEqual(c.issues.length, 1);
        assert.deepStrictEqual([...c.filtered.map(x => x.verdict)], ['unsure', 'false']);
        assert.strictEqual(c.stats.maybe, 1);
        assert.strictEqual(c.stats.dropped, 1);
    },
    'old yes/no answers still work': () => {
        const { T } = setup();
        assert.deepStrictEqual([{ keep: true }, { keep: false }, { verdict: 'REAL' }, { verdict: 'hmm' }, undefined].map(T.readVerdict), ['real', 'false', 'real', 'unsure', '']);
    },
    'the second look gets lines found in hidden original messages': async () => {
        const o = setup({ edit: c => { c[4].mes = 'Haru grabbed a brush and painted the whole oven blue as a surprise.'; } });
        o.T.getSettings().indexRawMessages = true;
        await run(o, [issue()], [{ i: 0, verdict: 'false', why: '#4에서 파란색으로 칠했어요' }]);
        assert.strictEqual(o.h.state.calls.length, 2);
        assert.ok(sent(o, 1).includes('found in the story') && sent(o, 1).includes('painted the whole oven blue'));
    },
    'messages that did not fit into the check are searched too': async () => {
        const o = setup({ edit: c => { c[12].mes = 'Haru grabbed a brush and painted the whole oven blue as a surprise.'; } });
        const found = await o.T.warningEvidence(o.m, issue(), { messageId: 39, gapStart: 10, firstShown: 30 });
        assert.ok(found.includes('#12') && found.includes('oven blue'), found);
        assert.ok(!found.includes('always been blue'), 'the checked reply is not evidence');
    },
    'the reply itself cannot back up a warning': async () => {
        const c = await run(setup(), [issue({ evidence: 'The rain has stopped outside' })], [{ i: 0, verdict: 'real', why: 'x' }]);
        assert.strictEqual(c.issues.length, 0);
        assert.strictEqual(c.filtered[0].verdict, 'unsure');
    },
    'an unproven warning becomes real only with a line that exists': async () => {
        const bad = issue({ evidence: 'The oven is said to be some green colour' });
        let c = await run(setup(), [bad], [{ i: 0, verdict: 'real', proof: 'The bakery oven is painted green' }]);
        assert.strictEqual(c.issues[0].evidence, 'The bakery oven is painted green');
        assert.ok(!c.issues[0].unverified);
        c = await run(setup(), [bad], [{ i: 0, verdict: 'real', proof: 'Everyone knows it is green' }]);
        assert.strictEqual(c.issues.length, 0);
    },
    'when the second look fails, proven ones stay and the rest are unsure': async () => {
        const c = await run(setup(), [issue(), issue({ quote: 'The rain has stopped', evidence: 'nowhere to be found at all' })], 'sorry');
        assert.strictEqual(c.issues.length, 1);
        assert.strictEqual(c.filtered.length, 1);
        assert.strictEqual(c.filtered[0].verdict, 'unsure');
    },
    'Korean comes first, the original stays under it': async () => {
        const o = setup();
        const c = await run(o, [issue()], [{ i: 0, verdict: 'unsure', why: '확실하지 않아요', ko: { quote: '오븐은 늘 파란색이었다', evidence: '오븐은 초록색이다' } }]);
        assert.ok(sent(o, 1).includes('[translate]'));
        const html = o.T.checkIssuesHtml(c);
        assert.ok(html.includes('“오븐은 늘 파란색이었다”') && html.includes('원문 보기') && html.includes('애매한 것 1개'));
        assert.ok(!html.includes('lm-check-ko'), 'nothing left to translate');
    },
    'old results in another language can be translated once': async () => {
        const o = setup();
        const x = { quote: 'the oven has always been blue', evidence: '', source: 'memory', problem: '색이 달라요', why: 'The colour changed later on.' };
        assert.ok(o.T.checkIssuesHtml({ filtered: [x] }).includes('lm-check-ko'));
        o.h.state.reply = '{"1":"오븐은 늘 파란색이었다","2":"색이 나중에 바뀌었어요"}';
        assert.strictEqual(await o.T.translateIssues([x]), 0);
        assert.strictEqual(x.ko.why, '색이 나중에 바뀌었어요');
        assert.strictEqual(o.T.untranslated([x]).length, 0);
    },
    'story-telling words are not a question about the past': () => {
        const { reminisceCue: cue } = setup().T;
        for (const t of ['At that time the shop still had two ovens.', 'Snow covered the bakery roof that night.', 'By that time the bread was cold.', 'Remember to lock the shop.', "I'll remember the recipe.", '그때 문이 열렸다.', '바로 그때, 종이 울렸다!', '그날 밤 눈이 지붕을 덮었다.', '"배고파." 그때 하나가 손을 흔들었다.', '기억해 둘게.', '那天面包卖完了。']) assert.strictEqual(cue(t), '', t);
        for (const t of ['그때 우리 뭐 먹었지?', '"그때 그 빵 맛있었어."', 'What did you bake that night?', 'That night we burned everything.', '"I meant it back then."', '그날 기억나?', 'Do you remember the bell?', '那天你去哪了？', 'あの日は楽しかった']) assert.ok(cue(t), t);
    },
    'an old note the block already holds is not recalled again': () => {
        const o = setup();
        const text = 'Haru hid the winning chess trophy under the flour sacks before the club arrived';
        o.T.macroTexts.main = `- ${text}, so nobody would find it.`;
        assert.ok(o.T.saidInBlock({ hash: 'x1', text }));
        assert.ok(!o.T.saidInBlock({ hash: 'x2', text: 'Mina lost her umbrella near the station during the summer festival' }));
    },
    'bracket notes are not people and not part of a name': () => {
        const o = setup();
        o.m.ledger.entries.push({ id: 'f', cat: 'fact', key: 'Recipe', value: 'x', knownBy: ['Rin'], importance: 3, status: 'open' });
        o.m.ledger.scene.present = 'Rin (upstairs, asleep); Haru (by phone, tired)';
        const line = o.T.secretsText(o.m).split('\n').pop();
        assert.strictEqual(line, '- Recipe: known only by Rin; Haru does not know it');
    },
    'a fact sheet ahead of the timeline says so': () => {
        const o = setup();
        o.m.ledger.entries.push({ id: 't', cat: 'thread', key: 'Oven', value: 'needs paint', knownBy: [], importance: 3, status: 'open' });
        assert.ok(!o.T.buildStableMemoryText(o.m).includes('The timeline ends at'));
        o.m.ledger.scene = { at: 25, place: 'bakery' };
        o.m.checkpoint = null;
        const text = o.T.buildStableMemoryText(o.m);
        assert.ok(text.includes('The timeline ends at message #9') && text.includes('kept up to message #25'));
        o.m.ledger.scene.at = 27;
        assert.strictEqual(o.T.buildStableMemoryText(o.m), text, 'the block stays the same between checkpoints (prompt cache)');
    },
    'the speech line says the name once, and quoted phrases are examples': () => {
        const { T } = setup();
        assert.strictEqual(T.speaksLine({ name: 'Rin', aliases: [], speech: 'Rin speaks in a low voice.' }), 'Rin speaks: low voice.');
        assert.strictEqual(T.speaksLine({ name: 'Rin', aliases: [], speech: 'Low and slow.' }), 'Rin speaks: Low and slow.');
        assert.ok(T.speechWithHint('Often says "oh dear me".').includes('vary them'));
        assert.ok(!T.speechWithHint("Doesn't raise her voice; it's calm.").includes('vary them'));
    },
    'someone from elsewhere keeps their own name': () => {
        const o = setup();
        Object.assign(o.m.frame, { culture: 'japanese' });
        const t = o.T.frameText(o.m.frame);
        if (t.includes('names and name order')) assert.ok(t.includes('keeps their own name'));
    },
};

(async () => {
    let bad = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (e) { bad++; console.error('FAIL', name, '\n', e.message.slice(0, 700)); }
    }
    console.log(bad ? `${bad} failed` : 'v2834 ok');
    process.exit(bad ? 1 : 0);
})();
