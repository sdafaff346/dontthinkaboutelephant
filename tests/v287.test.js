// v2.8.7: 다시 요약 of an old episode leaves the current scene and fact sheet alone; fact sheet
// entries the model was not shown are merged, not replaced; the memory test leaves out questions
// it could not answer or grade because of an error; small fixes (memo op names, hand-made items,
// stop during the language retry).
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

const episode = (title, text, ledger = '[]') => `<episode>\ntitle: ${title}\nwhen:\nimportance: 3\nkeywords: 항구\nsummary:\n${text}\n</episode>\n<ledger>\n${ledger}\n</ledger>\n<events>[]</events><changes>[]</changes><voices>[]</voices>`;
const quiet = { verifySummaries: 'off', retries: 0, loreEnabled: false, hooksEnabled: false, autoCompact: false, vectorEnabled: false, canonEnabled: false };

const failed = [];
const part = async (name, fn) => { try { await fn(); } catch (e) { failed.push(name); console.error(`FAIL ${name}: ${e.message.split('\n')[0]}`); } };

(async () => {
    // ---- 1. 다시 요약 of an old episode: the summary changes, the present does not
    await part('1 다시 요약', async () => {
        const chat = makeChat(120, (i) => `Line ${i}: 린과 깡이 항구에서 이야기한다.`);
        for (let i = 0; i <= 19; i++) chat[i].extra.lm_owner = 'old1';
        for (let i = 20; i <= 95; i++) chat[i].extra.lm_owner = 'new1';
        const h = load({ chat });
        const T = h.get('({ getSettings, getMemory, resummarizeNode })');
        Object.assign(T.getSettings(), quiet);
        const m = T.getMemory(true);
        m.cursor = 95;
        m.timeline = [
            { id: 'old1', tier: 'episode', from: 0, to: 19, title: '첫 만남', text: '깡과 린이 처음 만났다.', importance: 3, keywords: [] },
            { id: 'new1', tier: 'episode', from: 20, to: 95, title: '결혼', text: '깡과 린이 결혼했다.', importance: 5, keywords: [] },
        ];
        m.ledger.scene = { time: '30일째 밤', place: '성', present: '깡, 린', mood: '행복', at: 95 };
        m.ledger.entries = [{ id: 'r1', cat: 'relation', key: '깡 -> 린', value: '깡은 린의 남편이다.', importance: 5, status: 'open', updatedAt: 95, knownBy: [], due: '' }];
        h.state.reply = episode('첫 만남', '깡과 린이 항구에서 처음 만나 서로를 경계했다.',
            '[{"op":"scene","time":"1일째 낮","place":"항구","present":"깡, 린","mood":"경계"},{"op":"set","cat":"relation","key":"깡 -> 린","value":"깡은 린을 처음 봤고 경계한다.","importance":3},{"op":"set","cat":"fact","key":"항구 창고","value":"낡았다.","importance":2}]');
        await T.resummarizeNode('old1');
        assert.ok(/경계했다/.test(m.timeline[0].text), 'the old summary is rewritten');
        assert.strictEqual(m.ledger.scene.place, '성', 'the current scene stays');
        assert.strictEqual(m.ledger.scene.time, '30일째 밤');
        assert.strictEqual(m.ledger.entries.find(e => e.id === 'r1').value, '깡은 린의 남편이다.', 'the current relation stays');
        assert.strictEqual(m.ledger.entries.length, 1, 'no fact sheet change from an old stretch');

        // the newest episode still updates the fact sheet; a scene newer than it stays
        m.ledger.scene.at = 100;
        h.state.reply = episode('결혼', '깡과 린이 성에서 결혼했다.',
            '[{"op":"scene","time":"29일째","place":"예배당","present":"깡, 린","mood":"긴장"},{"op":"set","cat":"thread","key":"신혼여행","value":"바다로 가기로 했다.","importance":3}]');
        await T.resummarizeNode('new1');
        assert.ok(m.ledger.entries.some(e => e.key === '신혼여행'), 'the newest episode still writes the fact sheet');
        assert.strictEqual(m.ledger.scene.place, '성', 'a scene noted after the episode is newer and stays');
    });

    // ---- 2. a big fact sheet: an entry the prompt did not show is merged, not replaced
    await part('2 못 본 항목', async () => {
        const chat = makeChat(80, (i) => `Line ${i}: 린이 웃었다. 깡은 칼을 닦았다.`);
        const h = load({ chat });
        const T = h.get('({ getSettings, getMemory, runCompress })');
        Object.assign(T.getSettings(), quiet, { liveStateUpdate: false });
        const m = T.getMemory(true);
        for (let k = 0; k < 45; k++) m.ledger.entries.push({ id: 'f' + k, cat: 'fact', key: `잡다한 사실 ${k}`, value: `값 ${k}`, importance: 2, status: 'open', updatedAt: -1, knownBy: [], due: '' });
        m.ledger.entries.push({ id: 'rin', cat: 'character', key: '린 하트', value: '린 하트는 왕녀다. 왼손에 화상 흉터가 있다.', importance: 4, status: 'open', updatedAt: -1, knownBy: [], due: '' });
        let sawOld = null;
        h.state.reply = (args) => {
            sawOld = JSON.stringify(args).includes('화상 흉터');
            return episode('웃음', '린이 웃고 깡은 칼을 닦았다.', '[{"op":"set","cat":"character","key":"린 하트","value":"린 하트는 잘 웃는다.","importance":3},{"op":"delete","cat":"fact","key":"잡다한 사실 3"}]');
        };
        await T.runCompress({});
        assert.strictEqual(sawOld, false, 'the entry was not in the prompt (test set-up)');
        const rin = m.ledger.entries.find(e => e.id === 'rin').value;
        assert.ok(/왕녀/.test(rin) && /흉터/.test(rin), `old facts kept: ${rin}`);
        assert.ok(/잘 웃는다/.test(rin), 'the new fact is added');
        assert.ok(m.ledger.entries.some(e => e.key === '잡다한 사실 3'), 'an entry the model did not see is not deleted');
    });

    // ---- 2b. the light scene memo: the same for entries it was not shown
    await part('2b·10 자동 메모', async () => {
        const chat = makeChat(80, (i) => `Line ${i}: 린이 웃었다.`);
        const h = load({ chat });
        const T = h.get('({ getSettings, getMemory, afterTurn })');
        Object.assign(T.getSettings(), quiet, { checkDoubleCheck: false, voiceEnabled: false, checkContradictions: false, liveStateUpdate: true, liveEvery: 1 });
        const m = T.getMemory(true);
        m.cursor = 30;
        for (let k = 0; k < 45; k++) m.ledger.entries.push({ id: 'f' + k, cat: 'fact', key: `잡다한 사실 ${k}`, value: `값 ${k}`, importance: 2, status: 'open', updatedAt: -1, knownBy: [], due: '' });
        m.ledger.entries.push({ id: 'rin', cat: 'character', key: '린 하트', value: '린 하트는 왕녀다.', importance: 4, status: 'open', updatedAt: -1, knownBy: [], due: '' });
        // 10. "update" and "characters" are read like the summary reads them
        h.state.reply = '<ledger>[{"op":"update","cat":"character","key":"린 하트","value":"린 하트는 잘 웃는다.","importance":3},{"op":"set","cat":"characters","key":"깡","value":"깡은 칼을 닦는다.","importance":3}]</ledger>';
        await T.afterTurn(79);
        const rin = m.ledger.entries.find(e => e.id === 'rin').value;
        assert.ok(/왕녀/.test(rin) && /잘 웃는다/.test(rin), `memo merged into an unseen entry: ${rin}`);
        assert.ok(m.ledger.entries.some(e => e.cat === 'character' && e.key === '깡'), '"characters" is read as character');
    });

    // ---- 4·5·6. the memory test leaves out what it could not answer or grade
    await part('4·5·6 기억력 시험', async () => {
        const h = load({ chat: makeChat(60) });
        const T = h.get('({ getSettings, getMemory, runEvalTest, evalScore, memTestHtml, evalReport })');
        Object.assign(T.getSettings(), quiet);
        const m = T.getMemory(true);
        m.cursor = 49;
        m.timeline = [{ id: 'n1', tier: 'episode', from: 0, to: 49, title: 'x', text: '린은 반지를 받았다.', importance: 3, keywords: [] }];
        const q = (id, age) => ({ id, q: `${id} 질문?`, a: '답', from: 0, to: 5, age, type: 'fact' });
        m.evalSet = { createdAt: 1, cursor: 49, runs: [], questions: [q('q1', 'early'), q('q2', 'mid'), q('q3', 'late')] };
        h.state.reply = (args) => {
            const text = JSON.stringify(args);
            if (text.includes('<answers>')) return '<answers>[{"id":"Q1","a":"반지를 받았어요."},{"id":"Q3","a":"모르는 사람이에요."}]</answers>';
            if (text.includes('Answer the question using only')) throw new Error('fetch failed (network)');
            // the grader skips Q2 (the second item it gets)
            if (text.includes('grade a memory quiz')) return '<grades>[{"id":"Q1","verdict":"right","why":"맞음"}]</grades>';
            return '';
        };
        const run = await T.runEvalTest(m);
        const v = Object.fromEntries(run.results.map(r => [r.qid, r.verdict]));
        assert.strictEqual(v.q1, 'right');
        assert.strictEqual(v.q2, 'skipped', 'an answer lost to an error is not "기억에 없음"');
        assert.strictEqual(v.q3, 'skipped', 'an item the grader left out is not "틀림"');
        assert.strictEqual(run.score, 100, 'left-out questions do not count');
        assert.ok(T.memTestHtml(m).includes('채점 못 함 2'), 'the panel says how many were left out');
        assert.ok(T.evalReport(m).includes('채점 못 함'));

        // one grading call fails: the other group still counts
        const many = Array.from({ length: 11 }, (_, i) => q('m' + i, 'mid'));
        m.evalSet = { createdAt: 1, cursor: 49, runs: [], questions: many };
        h.state.reply = (args) => {
            const text = JSON.stringify(args);
            if (text.includes('<answers>')) return `<answers>${JSON.stringify(many.map((x, i) => ({ id: `Q${i + 1}`, a: '반지예요.' })))}</answers>`;
            if (text.includes('grade a memory quiz')) {
                if (!text.includes('Q2')) throw new Error('503 overloaded');
                return `<grades>${JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ id: `Q${i + 1}`, verdict: 'right', why: '' })))}</grades>`;
            }
            return '';
        };
        const run2 = await T.runEvalTest(m);
        assert.strictEqual(run2.results.filter(r => r.verdict === 'right').length, 10, 'the group that was graded counts');
        assert.strictEqual(run2.results.filter(r => r.verdict === 'skipped').length, 1);

        // nothing graded at all: no run is recorded, the test says so
        h.state.reply = (args) => {
            const text = JSON.stringify(args);
            if (text.includes('<answers>')) return '<answers>[{"id":"Q1","a":"반지예요."}]</answers>';
            if (text.includes('grade a memory quiz')) throw new Error('503 overloaded');
            if (text.includes('Answer the question using only')) throw new Error('503 overloaded');
            return '';
        };
        const before = m.evalSet.runs.length;
        await assert.rejects(T.runEvalTest(m), /채점/);
        assert.strictEqual(m.evalSet.runs.length, before, 'no empty run saved');
    });

    // ---- 11. shortening the fact sheet leaves hand-made items alone
    await part('11 직접 넣은 물건', async () => {
        const h = load({ chat: makeChat(20) });
        const T = h.get('({ getSettings, getMemory, condenseLedger })');
        Object.assign(T.getSettings(), quiet);
        const m = T.getMemory(true);
        const long = '아주 긴 설명이에요. '.repeat(40);
        m.ledger.entries = [
            { id: 'hand', cat: 'item', key: '은반지', value: long, importance: 4, status: 'open', updatedAt: 1, knownBy: [], due: '', manual: true },
            { id: 'auto', cat: 'fact', key: '날씨', value: long, importance: 2, status: 'open', updatedAt: 1, knownBy: [], due: '' },
        ];
        let sent = '';
        h.state.reply = (args) => { sent = JSON.stringify(args); return '<entry id="hand">짧게</entry><entry id="auto">짧게</entry>'; };
        await T.condenseLedger(m, 10);
        assert.ok(!sent.includes('은반지'), 'the hand-made item is not sent to be shortened');
        assert.strictEqual(m.ledger.entries[0].value, long, 'the hand-made item keeps its words');
        assert.strictEqual(m.ledger.entries[1].value, '짧게');
    });

    // ---- 12. 중지 during the language retry saves nothing from that stretch
    await part('12 언어 재요청 중지', async () => {
        const chat = makeChat(60, (i) => `Line ${i}: 린이 항구에서 깡을 기다리며 바다를 오래 바라보았다. 깡은 늦게 왔다.`);
        const h = load({ chat });
        const T = h.get('({ getSettings, getMemory, runCompress })');
        Object.assign(T.getSettings(), quiet, { liveStateUpdate: false });
        let n = 0;
        h.state.reply = () => {
            n++;
            if (n === 1) return episode('Waiting', 'Rin waited at the harbor for Kang for a long time while looking at the sea. Kang came late, apologized, and promised to bring her the key before the next full moon. Rin did not answer and walked away.');
            h.get('abortController').abort();
            throw new Error('aborted');
        };
        await T.runCompress({});
        assert.strictEqual(n, 2, 'the language retry was asked');
        assert.strictEqual((T.getMemory(false)?.timeline || []).length, 0, 'stopped: the wrong-language summary is not saved');
    });

    if (failed.length) { console.error(`failed: ${failed.join(', ')}`); process.exit(1); }
    console.log('v287 ok');
    process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
