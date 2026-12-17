// 1.9.84: 기억력 시험 — questions from original messages, answers from memory only, graded.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { load, makeChat } = require('./harness');
(async () => {
    const h = load({ chat: makeChat(60, (i) => `Line ${i}: 깡 did thing number ${i} at the harbor.`) });
    const T = h.get('({ getSettings, getMemory, evalExcerpts, makeEvalQuestions, answerFromMemory, runEvalTest, evalScore, memTestHtml, EXT_VERSION })');
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    assert.strictEqual(T.EXT_VERSION, manifest.version, 'version shown in results matches the manifest');
    Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0 });
    const m = T.getMemory(true);
    m.cursor = 49;
    m.timeline = [{ id: 'e1', tier: 'episode', from: 0, to: 49, title: 'Harbor', text: '깡 met 린 at the harbor and promised to bring the key.', importance: 3, keywords: [] }];
    const ex = T.evalExcerpts(m, 10);
    assert.strictEqual(ex.length, 10);
    assert.ok(ex.every(x => x.to <= 49), 'only summarized messages');
    assert.strictEqual(ex[0].age, 'early');
    assert.strictEqual(ex[9].age, 'late');
    let seen = [];
    h.state.reply = (args) => {
        const text = JSON.stringify(args);
        seen.push(text);
        if (text.includes('memory quiz for a long role-play')) return '<questions>[{"excerpt":"E1","q":"깡은 무엇을 약속했나?","a":"열쇠를 가져오기로 했다."},{"excerpt":"E2","q":"Q2?","a":"A2"},{"excerpt":"E3","q":"Q3?","a":"A3"},{"excerpt":"E4","q":"Q4?","a":"A4"},{"excerpt":"E5","q":"Q5?","a":"A5"}]</questions>';
        if (text.includes('using only the memory notes')) {
            assert.ok(!text.includes('[#3]') && !text.includes('Line 3:'), 'answers never see original messages');
            return text.includes('약속') ? '열쇠를 가져오기로 약속했어요.' : text.includes('Q2') ? '기억에 없음' : '다른 이야기';
        }
        if (text.includes('You grade a memory quiz')) return '<grades>[{"id":"Q1","verdict":"right","why":"같음"},{"id":"Q2","verdict":"partial","why":"일부"}]</grades>';
        return '';
    };
    const qs = await T.makeEvalQuestions(m, 5);
    assert.strictEqual(qs.length, 5);
    m.evalSet = { createdAt: 1, cursor: 49, questions: qs, runs: [] };
    const run = await T.runEvalTest(m);
    const v = Object.fromEntries(run.results.map((r, i) => [i, r.verdict]));
    assert.strictEqual(v[0], 'right');
    assert.strictEqual(v[1], 'missing', '"기억에 없음" graded without a model call');
    assert.strictEqual(v[2], 'partial');
    // v2.8.7: the two items the grader left out are not graded, so they are left out of the score.
    assert.strictEqual(v[3], 'skipped');
    assert.strictEqual(v[4], 'skipped');
    assert.strictEqual(run.score, Math.round((1 + 0.5) / 3 * 100));
    assert.strictEqual(T.evalScore([{ verdict: 'right' }, { verdict: 'wrong' }]), 50);
    const T2 = h.get('({ runEvalTest, compareRuns, compareHtml, evalFileData, evalReport, importEvalFile })');
    const html = T.memTestHtml(m);
    assert.ok(html.includes(`${run.score}</b>`) && html.includes('지난 시험') && html.includes('기억에 없음'));
    // --- second run, comparing, and moving results through a file
    h.state.reply = (args) => {
        const text = JSON.stringify(args);
        if (text.includes('using only the memory notes')) return text.includes('약속') ? '기억에 없음' : '정답과 같은 내용이에요.';
        if (text.includes('You grade a memory quiz')) return '<grades>' + JSON.stringify(Array.from({ length: 10 }, (_, k) => ({ id: `Q${k + 1}`, verdict: 'right', why: '' }))) + '</grades>';
        return '';
    };
    const run2 = await T2.runEvalTest(m);
    const cmp = T2.compareRuns(m.evalSet, run, run2);
    assert.strictEqual(cmp.worse, 1, 'Q1: right -> missing');
    // Q2 missing -> right, Q3 partial -> right; Q4 and Q5 were not graded the first time (v2.8.7), so they are not compared.
    assert.strictEqual(cmp.better, 2, 'others got better');
    assert.strictEqual(cmp.scoreDelta, run2.score - run.score);
    assert.ok(T2.compareHtml(m.evalSet, run, run2).includes('나빠진 문제'));
    const file = JSON.parse(JSON.stringify(T2.evalFileData(m)));
    assert.strictEqual(file.type, 'elephant-memory-test');
    assert.ok(T2.evalReport(m).includes('| 날짜 | 버전 |') && T2.evalReport(m).includes('정답:'));
    // Same questions: the file's runs join the list (once).
    file.set.runs = file.set.runs.map(r => ({ ...r, id: r.id + 'x' }));
    let res = await T2.importEvalFile(m, file, 'other-pc.json');
    assert.strictEqual(res.mode, 'merged');
    assert.strictEqual(res.added, 2);
    assert.ok(m.evalSet.runs.some(r => r.source === 'other-pc'), 'marked as loaded from a file');
    res = await T2.importEvalFile(m, file, 'other-pc.json');
    assert.strictEqual(res.added, 0, 'not added twice');
    // Different questions: replaces after confirming.
    const other = JSON.parse(JSON.stringify(file));
    other.set.questions = other.set.questions.map(q => ({ ...q, id: q.id + 'y' }));
    res = await T2.importEvalFile(m, other, 'b.json');
    assert.strictEqual(res.mode, 'replaced');
    assert.ok(m.evalSet.questions[0].id.endsWith('y'));
    await assert.rejects(() => T2.importEvalFile(m, { type: 'x' }, 'z.json'), /결과 파일이 아니에요/);
    const clean = h.get('cleanOutput');
    assert.strictEqual(clean('চিত্তমেলিয়া'), 'চিত্তমেলিয়া', 'real Bengali text is left alone');
    assert.strictEqual(clean('চিত্ত멜리아는 반지를 골랐다.'), '멜리아는 반지를 골랐다.', 'stray letters before Korean removed');
    console.log('memtest ok');
})().catch(e => { console.error(e); process.exit(1); });
