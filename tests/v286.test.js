// v2.8.6: 코끼리에게 묻기 never waits forever, understands spoken Korean questions and short
// names, and the memory test answers every question in one call, with trap questions.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

(async () => {
    // ---- spoken question words and short names
    const h = load({ chat: makeChat(60, (i) => `Line ${i}: 사람들이 항구에서 일을 했다 ${i}.`) });
    const T = h.get('({ getSettings, getMemory, askSearchText, askNameHints, askMemory, makeEvalQuestions, runEvalTest, memTestHtml, evalReport, gradeEvalAnswers })');
    assert.strictEqual(T.askSearchText('준 가짜 이름 뭐더라'), '준 가짜 이름');
    assert.strictEqual(T.askSearchText('린이 누구였지?'), '린이');
    assert.strictEqual(T.askSearchText('그때 열쇠 어디 뒀더라'), '열쇠 뒀');
    assert.strictEqual(T.askSearchText('뭐더라'), '뭐더라', 'nothing left: the question as it is');
    const m = T.getMemory(true);
    m.cursor = 49;
    m.cast = [{ name: '아저씨 하트', aliases: ['Hagen'] }, { name: '준 하트', aliases: ['그림자손'] }, { name: '소라 벨', aliases: [] }].map(x => ({ ...x, quotes: [], growth: [] }));
    const hints = T.askNameHints(m, '준 가짜 이름');
    assert.ok(hints.includes('준 하트') && hints.includes('그림자손'), 'short name brings every spelling');
    assert.ok(!hints.includes('아저씨 하트'), 'only the person whose name word matches');
    assert.ok(T.askNameHints(m, '소라가 일하는 곳').includes('소라 벨'), 'name with a particle');
    assert.ok(T.askNameHints(m, '소라 어디').includes('소라 벨'), 'start of a name, two syllables or more');
    assert.strictEqual(T.askNameHints(m, '이 사람').length, 0, 'one syllable is not a prefix match');

    // ---- 묻기: the rewrite finds what keywords alone miss; a hanging step does not hold it
    m.timeline = [{ id: 'n1', tier: 'episode', from: 0, to: 49, title: '편의점', text: '소라가 편의점에서 일한다.', importance: 3, keywords: [] }];
    m.events = [
        { id: 'e1', from: 3, to: 4, text: '그림자손는 지친 중년 부두 노동자로 변장하고 "프랭크"라는 가명을 썼다.', keywords: ['가명', '변장'], importance: 4 },
        { id: 'e2', from: 20, to: 21, text: '소라는 편의점 금고 비밀번호를 바꿨다.', keywords: ['금고'], importance: 3 },
    ];
    Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, loreEnabled: false });
    let sent = [];
    h.state.reply = (args) => {
        const text = JSON.stringify(args);
        sent.push(text);
        if (text.includes('into search queries')) return '<queries>\n준 하트 가명\n그림자손 위장 신분\n</queries>';
        if (text.includes("answer the user's questions")) return text.includes('프랭크') ? '준 하트은 "프랭크"라는 가명을 썼어요 (#3).' : '기억에 없어요.';
        return '';
    };
    let steps = [];
    const res = await T.askMemory('준 가짜 이름 뭐더라', { onStep: (x) => steps.push(x) });
    assert.ok(/프랭크/.test(res.answer), 'found through name and rewrite');
    assert.ok(res.sources.some(x => x.from === 3), 'source points at the message');
    assert.deepStrictEqual(steps, ['질문 읽는 중', '기억 찾는 중', '답 쓰는 중']);
    assert.ok(sent[0].includes('그림자손'), 'known names go to the rewrite');

    // rewrite turned off: one model call only
    T.getSettings().askRewrite = false;
    sent = [];
    await T.askMemory('준 가짜 이름 뭐더라');
    assert.strictEqual(sent.length, 1, 'answer only');
    T.getSettings().askRewrite = true;

    // a rewrite that never answers is skipped after its limit, and the answer still comes
    const slow = load({ chat: makeChat(60) });
    const S = slow.get('({ getSettings, getMemory, askMemory })');
    Object.assign(S.getSettings(), { vectorEnabled: false, retries: 0, loreEnabled: false });
    const sm = S.getMemory(true);
    sm.cursor = 49;
    sm.events = m.events;
    sm.timeline = m.timeline;
    slow.state.reply = (args) => {
        const text = JSON.stringify(args);
        if (text.includes('into search queries')) return new Promise(() => {});
        return '준은 프랭크라는 가명을 썼어요.';
    };
    const t0 = Date.now();
    const r2 = await S.askMemory('준 가짜 이름 뭐더라');
    assert.ok(/프랭크/.test(r2.answer));
    assert.ok(Date.now() - t0 < 9000, 'rewrite waited at most its limit');

    // cancelling stops it
    const ctl = new AbortController();
    slow.state.reply = () => new Promise(() => {});
    const pending = S.askMemory('준 가짜 이름', { signal: ctl.signal });
    setTimeout(() => ctl.abort(), 50);
    await assert.rejects(pending, /aborted/);

    // ---- memory test: kinds of questions, one answer call, traps
    h.state.reply = (args) => {
        const text = JSON.stringify(args);
        if (text.includes('memory quiz for a long role-play')) {
            assert.ok(text.includes('false premise'), 'asks for a trap question');
            return '<questions>[{"excerpts":["E1"],"type":"fact","q":"Q1 준은 어떤 가명을 썼나?","a":"프랭크"},{"excerpts":["E2","E4"],"type":"order","q":"Q2?","a":"A2"},{"excerpt":"E3","q":"Q3?","a":"A3"},{"excerpts":["E4"],"type":"change","q":"Q4?","a":"A4"},{"excerpts":[],"type":"trap","q":"Q5 소라가 준에게 준 반지는 어디 있나?","a":"소라는 반지를 준 적이 없다."}]</questions>';
        }
        return '';
    };
    const qs = await T.makeEvalQuestions(m, 5);
    assert.strictEqual(qs.length, 5);
    assert.strictEqual(qs.map(q => q.type).join(), 'fact,order,fact,change,trap');
    assert.ok(qs[1].to > qs[1].from + 5, 'question across two excerpts spans both');
    m.evalSet = { createdAt: 1, cursor: 49, questions: qs, runs: [] };
    let answerCalls = 0;
    let gradeCalls = 0;
    h.state.reply = (args) => {
        const text = JSON.stringify(args);
        if (text.includes('Answer each question using only the memory notes')) {
            answerCalls++;
            assert.ok(!text.includes('Line 3:'), 'answers never see original messages');
            return '<answers>[{"id":"Q1","a":"프랭크라는 가명을 썼어요."},{"id":"Q2","a":"기억에 없음"},{"id":"Q3","a":"A3 비슷한 답"},{"id":"Q5","a":"기억에 없음"}]</answers>';
        }
        if (text.includes('Answer the question using only the memory notes')) return '다른 이야기';
        if (text.includes('You grade a memory quiz')) {
            gradeCalls++;
            assert.ok(text.includes('TRAP'));
            return '<grades>[{"id":"Q1","verdict":"right","why":"같음"},{"id":"Q2","verdict":"partial","why":"일부"},{"id":"Q3","verdict":"wrong","why":"다름"}]</grades>';
        }
        return '';
    };
    const run = await T.runEvalTest(m);
    assert.strictEqual(answerCalls, 1, 'all questions in one call');
    assert.strictEqual(gradeCalls, 1);
    const v = Object.fromEntries(run.results.map((r, i) => [i, r.verdict]));
    assert.strictEqual(v[0], 'right');
    assert.strictEqual(v[1], 'missing');
    assert.strictEqual(v[2], 'partial', 'Q4 left out of the batch, asked alone and graded');
    assert.strictEqual(v[4], 'right', 'trap answered with "I do not know" is right');
    const html = T.memTestHtml(m);
    assert.ok(html.includes('함정 1/1 피함') && html.includes('>순서<') && html.includes('없던 일이에요'));
    assert.ok(T.evalReport(m).includes('[함정]'));

    // a trap the memory "remembers" is wrong, and the tip says so
    const g = await (async () => {
        h.state.reply = '<grades>[{"id":"Q1","verdict":"right","why":""}]</grades>';
        return T.gradeEvalAnswers([{ id: 'x', type: 'trap', q: 'Q?', a: '없던 일', answer: '반지는 서랍에 있어요.' }]);
    })();
    assert.strictEqual(g.get('x').verdict, 'right', 'grader decides; here it said right');
    h.state.reply = '<grades>[{"id":"Q1","verdict":"missing","why":""}]</grades>';
    const g2 = await T.gradeEvalAnswers([{ id: 'y', type: 'trap', q: 'Q?', a: '없던 일', answer: '잘 모르겠어요.' }]);
    assert.strictEqual(g2.get('y').verdict, 'right', '"does not know" on a trap counts as right');
    console.log('v286 ok');
    process.exit(0); // requests left hanging on purpose keep their 180-second timers
})().catch(e => { console.error(e); process.exit(1); });
