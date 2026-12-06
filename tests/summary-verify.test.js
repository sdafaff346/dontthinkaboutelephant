// v2.5.0: the summary check looks at the summary, its events and its ledger entries, looks every
// quote up in the source, and fixes only the wrong words.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

const LINES = [
    ['Me', '린, 내일 아침에 북문에서 만나자. 지도는 내가 챙길게.'],
    ['Rin', '좋아. 그럼 나는 은화 30개를 챙겨 갈게. 여관비가 모자라면 안 되니까.'],
    ['Me', '고마워. 그런데 그 상인 말이야, 아직도 우리를 쫓고 있을까?'],
    ['Rin', '모르겠어. 하지만 어젯밤 창밖에서 본 그림자는 분명 그 사람이었어.'],
];
function storyChat(extra = 0) {
    const chat = [];
    for (let r = 0; r <= extra; r++) {
        for (const [name, mes] of LINES) chat.push({ is_user: name === 'Me', name, mes: r ? `${mes} (${r})` : mes, is_system: false, extra: {} });
    }
    return chat;
}

const SUMMARY = `<episode>
title: 북문 약속
importance: 3
keywords: 북문, 은화
summary: 깡과 린은 다음 날 아침 남문에서 만나기로 했다. 린은 은화 50개를 챙기기로 했고, 미루가 창밖에서 둘을 지켜봤다.
</episode>
<events>[{"text":"린이 상인의 그림자를 봤다고 말했다","characters":["린"],"importance":3},{"text":"미루가 은화를 훔쳤다","characters":["미루"],"importance":3}]</events>
<ledger>[{"op":"set","cat":"relation","key":"린 -> Me","value":"함께 남문으로 떠날 동료","importance":3}]</ledger>`;

const ISSUES = `<issues>[
{"target":"S","type":"wrong_detail","quote":"남문에서","evidence":"북문에서 만나자","msg":0,"problem":"만나는 곳이 틀렸어요","fix":"북문에서 만나기로 했어요","replace":"북문에서"},
{"target":"S","type":"wrong_detail","quote":"은화 50개","evidence":"은화 30개를 챙겨 갈게","msg":1,"problem":"은화 개수가 틀렸어요","fix":"30개","replace":"은화 30개"},
{"target":"E2","type":"invented","quote":"미루가 은화를 훔쳤다","evidence":"나는 은화 30개를 챙겨 갈게","msg":1,"problem":"원본에 없는 일이에요","fix":"린이 은화를 챙기기로 했어요","replace":"린이 은화를 챙기기로 했다"},
{"target":"L1","type":"wrong_detail","quote":"남문으로","evidence":"북문에서 만나자","msg":0,"problem":"관계 설명에 장소가 틀렸어요","fix":"북문","replace":"북문으로"},
{"target":"S","type":"invented","quote":"미루가 창밖에서 둘을 지켜봤다","evidence":"미루는 지붕 위에 숨어 있었다","msg":3,"problem":"창밖의 그림자는 상인이에요","fix":"상인","replace":"상인의 그림자가 창밖에 보였다"},
{"target":"S","type":"missing","quote":"","evidence":"지도는 내가 챙길게","msg":0,"problem":"깡이 지도를 챙기기로 한 게 빠졌어요","fix":"","replace":"깡은 지도를 챙기기로 했다."}
]</issues>`;

function setup(mode, extra = {}) {
    const h = load({ chat: storyChat(), profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
    const T = h.get(`({ getSettings, getMemory, runCompress, runVerify, localSummaryCheck, verifyTargets, groundIssues, replaceLoose,
        applyReviewPicks, pruneReview, reviewItemHtml, verifyCounts, verifyPick, chapterSource, verifyStatusLine, managerHtml, issueKey })`);
    Object.assign(T.getSettings(), {
        profileId: 'p1', vectorEnabled: false, retries: 0, voiceEnabled: false, hooksEnabled: false, keepRecent: 0, batchMessages: 30,
        canonEnabled: false, autoCompact: false, previewBeforeSave: false, changesEnabled: false, eventsEnabled: true, lockerEnabled: false,
        verifySummaries: mode, compressParallel: 1, ...extra,
    });
    let checks = 0;
    let sums = 0;
    h.state.reply = ({ messages }) => {
        const sys = String(messages?.[0]?.content || '');
        if (sys.includes('<issues>')) { checks++; return h.state.issues ?? ISSUES; }
        sums++;
        return SUMMARY;
    };
    return { h, T, calls: () => ({ checks, sums }) };
}

(async () => {
    // --- quick check without the API
    {
        const { T, calls } = setup('local');
        await T.runCompress({ all: true });
        const m = T.getMemory(false);
        const node = m.timeline[0];
        assert.strictEqual(calls().checks, 0, 'local mode never calls the model');
        assert.strictEqual(node.verified, 'local');
        const quotes = (node.review || []).map(x => `${x.type}:${x.quote}`).sort();
        assert.ok(quotes.includes('local_name:미루'), `unknown name flagged: ${quotes}`);
        assert.ok(quotes.includes('local_number:50'), `number not in the source flagged: ${quotes}`);
        assert.ok(!quotes.some(q => q.endsWith(':30') || q.endsWith(':린') || q.endsWith(':Me')), `known names and numbers pass: ${quotes}`);
        assert.ok(T.verifyStatusLine(m).includes('빠른 점검만') || T.verifyStatusLine(m).includes('확인할 요약'), 'status line shows the state');
    }

    // --- names: other script skipped, cast spelling accepted
    {
        const { T } = setup('local');
        const memory = T.getMemory(true);
        memory.cast.push({ id: 'c1', name: '켄', aliases: ['健'] });
        const src = { from: 0, to: 1, lines: ['[#0] 健: 行こう。', '[#1] Rin: 좋아, 30분 뒤에.'] };
        const targets = [
            { ref: 'S', kind: 'summary', text: '켄과 린이 30분 뒤 떠났다.' },
            { ref: 'E1', kind: 'event', text: '켄이 길을 나섰다', characters: ['켄', 'Kenji', '소라'] },
        ];
        const found = T.localSummaryCheck(memory, src, targets).map(x => x.quote);
        assert.ok(!found.includes('켄'), 'a name the cast spells 健 is in the source');
        assert.ok(!found.includes('30'), 'number found');
        assert.ok(found.includes('소라'), 'unknown Korean name flagged when the source has Korean');
        assert.ok(found.includes('Kenji') === false || /[A-Za-z]/.test(src.lines.join('')), 'latin name only checked when the source has latin letters');
    }

    // --- flag: findings are grounded, nothing is changed
    {
        const { T, calls } = setup('flag');
        await T.runCompress({ all: true });
        const m = T.getMemory(false);
        const node = m.timeline[0];
        assert.strictEqual(calls().checks, 1, 'one check per stretch');
        assert.strictEqual(node.verified, true);
        assert.strictEqual(node.review.length, 6);
        const byQuote = Object.fromEntries(node.review.map(x => [x.quote || x.type, x]));
        assert.strictEqual(byQuote['남문에서'].unsure, '', 'quote and evidence found');
        assert.ok(byQuote['남문에서'].fixable);
        assert.strictEqual(byQuote['미루가 은화를 훔쳤다'].target, 'event');
        assert.strictEqual(byQuote['남문으로'].target, 'ledger');
        assert.strictEqual(byQuote['남문으로'].key, '린 -> Me');
        assert.strictEqual(byQuote['미루가 창밖에서 둘을 지켜봤다'].unsure, 'evidence', 'evidence that is not in the source is marked');
        assert.strictEqual(byQuote.missing.fixable, true, 'a missing scene can be added to the summary');
        assert.ok(node.text.includes('남문'), 'flag mode changes nothing');
        assert.ok(m.events.some(e => e.text === '미루가 은화를 훔쳤다'));
        // check prompt carries events, ledger and the quick-check hints
        const html = T.reviewItemHtml(node.review[0], 0);
        assert.ok(html.includes('적힌 말') && html.includes('원본:') && html.includes('고칠 말') && html.includes('data-pick="fix"'));

        // --- fixing picked findings in place
        const picks = { fix: new Set(node.review.filter(x => x.fixable && !x.unsure)), drop: new Set([byQuote['미루가 창밖에서 둘을 지켜봤다']]) };
        const hist = m.history.length;
        const msg = await T.applyReviewPicks(node.id, picks);
        const m2 = T.getMemory(false);
        const n2 = m2.timeline[0];
        assert.ok(msg.includes('5곳을 고쳤어요'), msg);
        assert.ok(n2.text.includes('북문에서 만나기로') && n2.text.includes('은화 30개') && n2.text.includes('지도를 챙기기로'), n2.text);
        assert.ok(m2.events.some(e => e.text === '린이 은화를 챙기기로 했다') && !m2.events.some(e => e.text.includes('훔쳤다')), 'event fixed');
        assert.strictEqual(m2.ledger.entries.find(e => e.key === '린 -> Me').value, '함께 북문으로 떠날 동료', 'ledger fixed');
        assert.strictEqual(n2.review, null, 'all findings handled');
        assert.strictEqual(m2.events.find(e => e.text === '린이 은화를 챙기기로 했다').characters.length, 0, 'name that came only with the wrong words leaves the event');
        assert.strictEqual(n2.fixedCount, 5);
        assert.strictEqual(m2.history.length, hist + 1, 'one undo step');
        assert.strictEqual(n2.waved.length, 1, 'waved-off finding remembered');

        // --- checking again: a waved-off finding is not raised again, fixed words are gone
        await T.runVerify({ scope: 'all' });
        const n3 = T.getMemory(false).timeline[0];
        const again = (n3.review || []).map(x => x.quote);
        assert.ok(!again.includes('미루가 창밖에서 둘을 지켜봤다'), 'waved finding stays quiet');
        assert.ok(n3.review.filter(x => x.quote === '남문에서').every(x => x.unsure === 'quote' && !x.fixable), 'a finding whose words are gone cannot be fixed again');
    }

    // --- a quick check keeps the model's findings
    {
        const { T } = setup('off');
        await T.runCompress({ all: true });
        const node = T.getMemory(false).timeline[0];
        node.review = [{ type: 'invented', target: 'summary', quote: 'x', problem: 'model finding' }];
        await T.runVerify({ scope: 'all', localOnly: true });
        const r = T.getMemory(false).timeline[0].review;
        assert.ok(r.some(x => x.problem === 'model finding') && r.some(x => x.local), 'model finding kept, quick findings added');
    }

    // --- patch: grounded findings fixed before filing, unsure ones left for the user
    {
        const { T } = setup('patch');
        await T.runCompress({ all: true });
        const m = T.getMemory(false);
        const node = m.timeline[0];
        assert.ok(node.text.includes('북문에서') && node.text.includes('은화 30개'), node.text);
        assert.ok(m.events.some(e => e.text === '린이 은화를 챙기기로 했다'), 'event fixed before it was filed');
        assert.strictEqual(m.ledger.entries.find(e => e.key === '린 -> Me').value, '함께 북문으로 떠날 동료');
        assert.strictEqual(node.fixedCount, 5);
        assert.strictEqual(node.review.length, 1, 'only the unsure one is left');
        assert.strictEqual(node.review[0].unsure, 'evidence');
        assert.ok(node.text.includes('미루가 창밖에서'), 'unsure finding not applied');
        assert.ok(T.managerHtml(m).includes('5곳 고침') || T.managerHtml(m).includes('확인할 곳 1'), 'card shows the result');
    }

    // --- fix: written again with the findings as notes, then checked again
    {
        const { T, calls } = setup('fix');
        await T.runCompress({ all: true });
        assert.deepStrictEqual(JSON.stringify(calls()), JSON.stringify({ checks: 2, sums: 2 }));
        assert.strictEqual(T.getMemory(false).timeline[0].verified, true);
    }

    // --- a broken or empty answer never fails the compress
    {
        const { h, T } = setup('flag');
        h.state.issues = 'nonsense';
        await T.runCompress({ all: true });
        const node = T.getMemory(false).timeline[0];
        assert.ok(node, 'summary kept');
        assert.strictEqual(node.review, null);
    }

    // --- chapters are checked against the episodes they were made from
    {
        const { T } = setup('off');
        const memory = T.getMemory(true);
        memory.timeline.push({ id: 'ch1', tier: 'chapter', from: 0, to: 40, title: 'C', text: '깡과 린이 북문에서 만났다.', importance: 3, keywords: [] });
        memory.archive.push({ id: 'e1', ownerId: 'ch1', kind: 'timeline', tier: 'episode', title: 'A', text: '깡과 린이 북문에서 만나기로 했다.', from: 0, to: 20 });
        memory.archive.push({ id: 'e2', ownerId: 'ch1', kind: 'timeline', tier: 'episode', title: 'B', text: '둘은 아침에 길을 떠났다.', from: 21, to: 40 });
        const src = T.chapterSource(memory, memory.timeline[0]);
        assert.strictEqual(src.lines.length, 2);
        assert.strictEqual(src.kind, 'episodes');
        assert.strictEqual(T.verifyPick(memory, 'chapters').length, 1);
        assert.strictEqual(T.verifyCounts(memory).chapters, 1);
    }

    // --- loose replacing and hand edits
    {
        const { T } = setup('off');
        assert.strictEqual(T.replaceLoose('린은 “은화  50개”를 챙겼다', '은화 50개', '은화 30개'), '린은 “은화 30개”를 챙겼다');
        assert.strictEqual(T.replaceLoose('abc', '없는 말', 'x'), null);
        const review = [{ target: 'summary', type: 'wrong_detail', quote: '남문에서' }, { target: 'event', type: 'invented', quote: '훔쳤다' }, { problem: '옛 형식' }];
        const left = T.pruneReview(review, '북문에서 만났다');
        assert.strictEqual(left.length, 2, 'a summary finding whose words were edited away is dropped');
        assert.ok(T.reviewItemHtml({ problem: '옛 형식', fix: '원본 내용', msg: 3 }, 0).includes('원본: 원본 내용'), 'old findings still show');
    }

    console.log('summary verify ok');
})().catch(e => { console.error(e); process.exit(1); });
