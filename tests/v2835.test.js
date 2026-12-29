'use strict';
// v2.8.35: the index is used by every tool that looks something up, long messages are indexed to
// their end, warnings can be accepted or turned into a fix, and corrections are followed further.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const NAMES = `({ getSettings, getMemory, buildCorpus, hybridRecall, storySearch, searchedThings, warningEvidence, acceptIssue, isAccepted, acceptedText, checkIssuesHtml, afterTurn, showCheckIssues,
    findWordFixes, fixMemoryByWords, saveFixes, evidenceFinder, fixRefs, verifyFixes, followFixes, collectFixes, funAnchor, dropSameFun, funElsewhere, flatness, hashString, eventEmbedText })`;
const user = (a) => String(a.prompt ?? '');

// index: a fake vector store. rank(query, items) gives the hashes it finds.
function setup({ n = 40, chat = makeChat(n, i => `Bakery line number ${i}.`), rank = null, settings = {} } = {}) {
    const searches = [];
    const h = load({ chat, globals: { performance }, fetchImpl: async (url, o) => {
        if (!/api\/vector\/query/.test(String(url))) return { ok: true, status: 200, json: async () => [] };
        const q = JSON.parse(o.body).searchText;
        searches.push(q);
        return { ok: true, status: 200, json: async () => ({ metadata: rank(q).map(hash => ({ hash })), hashes: [] }) };
    } });
    const T = h.get(NAMES);
    Object.assign(T.getSettings(), { vectorEnabled: !!rank, embedSource: 'openai', retries: 0, checkContradictions: true, checkDoubleCheck: true, liveStateUpdate: false, voiceEnabled: false, autoCompress: false, autoCompact: false, autoIndex: false, canonEnabled: false }, settings);
    const m = T.getMemory(true);
    Object.assign(m, { tagVersion: 1, eventRangesFixed: 1, cursor: 19 });
    return { h, T, m, chat, searches };
}
const node = (id, from, to, text, more = {}) => ({ id, tier: 'episode', title: id, text, from, to, msgCount: to - from + 1, importance: 3, keywords: [], ...more });
const entry = (cat, key, value, more = {}) => ({ id: `${cat}-${key}`, cat, key, value, importance: 3, status: 'open', pinned: false, knownBy: [], due: '', updatedAt: 5, ...more });
const changes = (ops, rest = '') => `<changes>${JSON.stringify(ops)}</changes><note>확인했어요.</note>${rest}`;
const sent = (o, i) => user(o.h.state.calls[i].args);
const warning = (o = {}) => ({ quote: 'the oven has always been blue', evidence: 'The bakery oven is painted green', source: 'memory', problem: '오븐 색이 달라요', ...o });

const tests = {
    'the end of a long message can be found': async () => {
        const chat = makeChat(100, i => `Bakery line number ${i}.`);
        chat[6].mes = `${'Haru sweeps the floor and hums a tune. '.repeat(60)}Then Haru buried the trophy beneath the old pear tree.`;
        const o = setup({ chat, settings: { indexRawMessages: true } });
        const raw = o.T.buildCorpus(o.m).filter(x => x.kind === 'raw');
        const tail = raw.filter(x => x.text.includes('pear tree'));
        assert.strictEqual(tail.length, 1);
        assert.ok(/^\[#6/.test(tail[0].text) && tail[0].from === 6, tail[0].text.slice(0, 60));
        assert.ok(raw.every(x => x.text.length <= o.T.getSettings().rawChunkChars + 5));
        assert.strictEqual(new Set(raw.map(x => x.hash)).size, raw.length, 'no doubles');
        const { results } = await o.T.hybridRecall(o.m, ['trophy pear tree'], { topK: 3 });
        assert.ok(results.some(r => r.item.text.includes('pear tree')));
    },
    'short messages are indexed as before': () => {
        const o = setup({ settings: { indexRawMessages: true } });
        const raw = o.T.buildCorpus(o.m).filter(x => x.kind === 'raw');
        assert.strictEqual(raw.length, 8);
        assert.strictEqual(raw[0].hash, o.T.hashString(`raw|0|${raw[0].text}`), 'the same hash, so nothing is indexed again');
    },
    'evidence for a warning is not taken from a chat seen before': async () => {
        const o = setup();
        o.chat[22].mes = 'Haru sold the red umbrella at the market.';
        const at = { messageId: 39, gapStart: 20, firstShown: 30 };
        assert.ok(!(await o.T.warningEvidence(o.m, warning(), at)).includes('painted'));
        o.chat[22].mes = 'Haru painted the bakery oven blue at the weekend.';
        assert.ok((await o.T.warningEvidence(o.m, warning(), at)).includes('painted the bakery oven blue'), 'the edited message is read anew');
    },
    'what is newer than the evidence is marked': async () => {
        const o = setup();
        o.m.timeline.push(node('a', 0, 9, 'The bakery oven is painted green and works well.'));
        o.chat[22].mes = 'Haru painted the bakery oven blue at the weekend.';
        const text = await o.T.warningEvidence(o.m, warning(), { messageId: 39, gapStart: 20, firstShown: 30 });
        assert.ok(/#22[^\]]*LATER/.test(text), text);
        assert.ok(!/#0[^\]]*LATER/.test(text));
    },
    'an accepted warning stays away, another clash with the same fact does not': async () => {
        const o = setup();
        o.m.timeline.push(node('a', 0, 9, 'The bakery oven is painted green.'));
        o.T.acceptIssue(o.m, warning());
        assert.ok(o.T.isAccepted(o.m, warning({ problem: '색이 안 맞아요' })));
        assert.ok(!o.T.isAccepted(o.m, warning({ quote: 'nobody ever owned an oven here', problem: '오븐이 없다고 했어요' })));
        assert.ok(!o.T.isAccepted(o.m, warning({ evidence: 'Mina hates raisins' })));
        o.chat[39].mes = 'Rin says the oven has always been blue.';
        o.h.state.reply = `<issues>${JSON.stringify([warning()])}</issues>`;
        await o.T.afterTurn(39);
        assert.strictEqual(o.chat[39].extra.lm_check.issues.length + (o.chat[39].extra.lm_check.filtered?.length || 0), 0);
        assert.ok(sent(o, 0).includes('<accepted_by_user>'));
    },
    'only warnings that are still open have the two buttons': () => {
        const o = setup();
        const html = o.T.checkIssuesHtml({ issues: [warning()], filtered: [warning({ verdict: 'unsure' }), warning({ verdict: 'false' })] });
        assert.strictEqual((html.match(/data-check-ok/g) || []).length, 2);
        assert.ok(html.includes('data-check-fix="0"') && html.includes('data-check-fix="1"') && !html.includes('"2"'));
    },
    'a request in another language than the notes finds its place through the index': async () => {
        const o = setup({ n: 420, rank: () => [] });
        o.m.cursor = 399;
        for (let i = 0; i < 40; i++) o.m.timeline.push(node(`n${i}`, i * 10, i * 10 + 9, `${i === 7 ? 'Hana wins the chess final with a bishop. ' : ''}${`Ordinary day ${i} at the club. `.repeat(50)}${i === 7 ? 'The prize was a silver clock.' : ''}`));
        const corpus = o.T.buildCorpus(o.m);
        const hit = corpus.find(x => x.nodeId === 'n7').hash;
        o.h.sandbox.fetch = async (url) => ({ ok: true, status: 200, json: async () => (/query/.test(url) ? { metadata: [{ hash: hit }] } : []) });
        o.h.state.reply = (a) => changes(/The prize was a silver clock/.test(user(a)) && !/already_found/.test(user(a)) ? [{ op: 'episode', id: 'E8', find: 'a silver clock', replace: 'a golden clock', why: '상품' }] : []);
        const found = await o.T.findWordFixes(o.m, '체스 결승 상품은 금시계였어');
        assert.strictEqual(found.items.length, 1);
    },
    'the model can ask for notes it was not shown': async () => {
        const o = setup({ n: 420 });
        o.m.cursor = 399;
        for (let i = 0; i < 40; i++) o.m.timeline.push(node(`n${i}`, i * 10, i * 10 + 9, `${`Ordinary day ${i} at the club. `.repeat(50)}${i === 7 ? 'The prize was a silver clock.' : ''}`));
        o.h.state.reply = (a) => (/The prize was a silver clock/.test(user(a)) ? changes(/a golden/.test(user(a)) ? [] : [{ op: 'episode', id: 'E8', find: 'a silver clock', replace: 'a golden clock' }]) : changes([], '<look>E8</look>'));
        const found = await o.T.findWordFixes(o.m, '체스 결승 상품은 금시계였어');
        assert.strictEqual(found.items.length, 1);
        assert.ok(o.h.state.calls.length <= 3);
    },
    'asking for the same thing again ends the search': async () => {
        const o = setup();
        o.m.timeline.push(node('a', 0, 9, 'The oven is green.'));
        o.h.state.reply = changes([], '<look>trophy</look>');
        await o.T.findWordFixes(o.m, '트로피는 은색이야');
        assert.strictEqual(o.h.state.calls.length, 2);
    },
    '말로 고치기 is shown the original messages of the scene': async () => {
        const o = setup();
        o.chat[4].mes = '하나는 은색 나팔을 다락방 상자에 넣고 자물쇠를 채웠다.';
        o.m.timeline.push(node('a', 0, 9, '하나가 나팔을 잃어버렸다.'));
        o.h.state.reply = changes([]);
        await o.T.findWordFixes(o.m, '나팔은 잃어버린 게 아니야. 원래 대화대로 고쳐');
        assert.ok(/<found_in_story>[\s\S]*#4\][\s\S]*자물쇠를 채웠다/.test(sent(o, 0)));
    },
    'nothing changed leaves no empty undo step': async () => {
        const o = setup();
        o.m.ledger.entries.push(entry('fact', 'Oven', 'green'));
        const items = [];
        o.T.collectFixes(o.m, [{ op: 'set', id: 'L1', value: 'blue' }], o.T.fixRefs(o.m), items);
        o.m.ledger.entries[0].value = 'red';
        assert.strictEqual(await o.T.saveFixes(o.m, items, '말로 기억 고치기'), 0);
        assert.strictEqual(o.m.history.length, 0);
        assert.strictEqual(o.m.ledger.entries[0].value, 'red');
    },
    'the judge sees what the index finds and what came after the note': async () => {
        const o = setup({ rank: () => [] });
        o.m.ledger.entries.push(entry('item', '트로피', '하나가 갖고 있음'));
        o.m.events.push({ id: 'v1', episodeId: 'a', from: 12, to: 12, text: 'Hana gave the cup to Miru for good.', characters: [], items: [], tags: [], keywords: [], importance: 3 });
        o.chat[30].mes = '미루는 하나에게 받은 트로피를 닦았다.';
        const hash = o.T.buildCorpus(o.m).find(x => x.kind === 'event').hash;
        o.h.sandbox.fetch = async (url) => ({ ok: true, status: 200, json: async () => (/query/.test(url) ? { metadata: [{ hash }] } : []) });
        const ids = o.T.fixRefs(o.m);
        const items = [];
        o.T.collectFixes(o.m, [{ op: 'set', id: 'L1', value: '미루가 갖고 있음', type: 'changed' }], ids, items, { allowNew: false });
        o.h.state.reply = '<verdicts>[{"n":1,"wrong":"yes","fix":"yes","loses":"no"}]</verdicts>';
        await o.T.verifyFixes(o.m, items, ids, o.T.evidenceFinder(o.m, ids), () => {});
        assert.ok(sent(o, 0).includes('found by meaning') && sent(o, 0).includes('gave the cup to Miru'));
        assert.ok(sent(o, 0).includes('#30 (after the note was written)'));
    },
    'a corrected summary is followed into the rest of the memory': async () => {
        const o = setup();
        o.m.timeline.push(node('a', 0, 9, 'Hana lost the chess final.'));
        o.m.saga = { text: 'Hana lost the chess final and went home.', coversTo: 9 };
        const ids = o.T.fixRefs(o.m);
        const items = [];
        o.T.collectFixes(o.m, [{ op: 'episode', id: 'E1', find: 'Hana lost', replace: 'Hana won', type: 'source' }], ids, items, { allowNew: false });
        o.h.state.reply = changes([{ op: 'saga', find: 'Hana lost', replace: 'Hana won' }]);
        assert.strictEqual((await o.T.followFixes(o.m, items, ids)).length, 1);
        items[0].type = 'missing';
        o.h.state.calls.length = 0;
        await o.T.followFixes(o.m, [items[0]], ids);
        assert.strictEqual(o.h.state.calls.length, 0, 'an added scene says nothing false elsewhere');
    },
    'a nearly right place for a fun sentence is found, a made-up one is not': () => {
        const { T } = setup();
        const note = '하나가 반죽을 바닥에 떨어뜨렸다. 미루는 빗자루를 가져왔다.';
        assert.strictEqual(T.funAnchor(note, '하나가 반죽을 바닥에 떨어뜨림'), '하나가 반죽을 바닥에 떨어뜨렸다.');
        assert.strictEqual(T.funAnchor(note, '없는 문장이다.'), '없는 문장이다.');
    },
    'the same moment is offered once': () => {
        const { T } = setup();
        const n = {};
        const x = (add, text) => ({ node: n, add, proof: { text } });
        assert.strictEqual(T.dropSameFun([x('미루가 빵을 모자처럼 썼다.', 'a'), x('미루가 빵을 모자처럼 머리에 썼다.', 'b'), x('하나가 저울과 말다툼을 했다.', 'c')]).length, 2);
    },
    'summaries are found without layered memory too': async () => {
        const o = setup({ settings: { layeredMemory: false } });
        o.m.timeline.push(node('a', 0, 9, 'Hana hid the brass key under the stove.'));
        const found = await o.T.storySearch(o.m, 'brass key stove');
        assert.ok(found.some(x => x.nodeId === 'a'));
        const usual = await o.T.hybridRecall(o.m, 'brass key stove');
        assert.ok(!usual.results.some(r => r.item.kind === 'node'), 'the prompt does not get a summary twice');
    },
    'a closed list is offered again without asking the model': async () => {
        const o = setup();
        o.m.ledger.entries.push(entry('fact', 'Oven', 'green'));
        o.h.state.reply = (a) => changes(/already_found/.test(user(a)) ? [] : [{ op: 'set', id: 'L1', value: 'blue' }]);
        let answers = [false];
        o.h.context.Popup.show.confirm = async () => answers.shift();
        assert.strictEqual(await o.T.fixMemoryByWords('오븐은 파란색이야'), false);
        const calls = o.h.state.calls.length;
        answers = [true, true];
        assert.strictEqual(await o.T.fixMemoryByWords(), true);
        assert.strictEqual(o.h.state.calls.length, calls);
        assert.strictEqual(o.m.ledger.entries[0].value, 'blue');
        // Used up: the next time a new request is asked for.
        o.h.context.Popup.show.input = async () => '';
        answers = [];
        assert.strictEqual(await o.T.fixMemoryByWords(), false);
    },
    'a kept list forgets what was deleted since': async () => {
        const o = setup();
        o.m.ledger.entries.push(entry('fact', 'Oven', 'green'));
        o.h.state.reply = (a) => changes(/already_found/.test(user(a)) ? [] : [{ op: 'set', id: 'L1', value: 'blue' }]);
        const heads = [];
        o.h.context.Popup.show.confirm = async (head) => { heads.push(head); return false; };
        o.h.context.Popup.show.input = async () => '';
        await o.T.fixMemoryByWords('오븐은 파란색이야');
        o.m.ledger.entries.length = 0;
        o.m.ledger.entries.push(entry('fact', 'Door', 'red'));
        await o.T.fixMemoryByWords();
        assert.strictEqual(heads.length, 1);
    },
    'fun sentences the user left out are not offered again': async () => {
        const o = setup({ n: 60 });
        const T = o.h.get('({ addFunToSummaries, tagMessages, rangeIndices })');
        o.chat[3].mes = '하나가 거꾸로 쓴 모자를 가리켰다. "이건 모자가 아니라 우산이야."';
        o.m.timeline.push(node('a', 0, 9, '하나가 모자를 썼다. 미루와 함께 시장에 갔다.'));
        T.tagMessages(T.rangeIndices(0, 9), 'a');
        const good = { kind: 'joke', after: '하나가 모자를 썼다.', add: '하나는 "이건 모자가 아니라 우산이야"라고 우겼다.', src: '#3', quote: '이건 모자가 아니라 우산이야', why: '농담' };
        o.h.state.reply = (a) => (/<candidate n=/.test(user(a)) ? '<verdicts>[{"n":1,"true":"yes","known":"no"}]</verdicts>' : `<changes>${JSON.stringify([good])}</changes>`);
        const listeners = [];
        o.h.sandbox.document.addEventListener = (t, f) => listeners.push(f);
        const heads = [];
        o.h.context.Popup.show.confirm = async (head, body) => {
            heads.push(head);
            if (/data-audit-i/.test(body)) for (const f of listeners) f({ target: { closest: () => ({ dataset: { auditI: '0' }, checked: false }) } });
            return true;
        };
        await T.addFunToSummaries();
        assert.strictEqual(heads.length, 2, heads.join());
        assert.strictEqual(o.m.timeline[0].funNo.length, 1);
        delete o.m.timeline[0].fun;
        heads.length = 0;
        await T.addFunToSummaries();
        assert.strictEqual(heads.length, 1, 'found again by the model, not shown again');
    },
    'a closed memory check is reopened for free': async () => {
        const o = setup();
        const T = o.h.get('({ auditMemory })');
        o.m.ledger.entries.push(entry('thread', '화분 물주기', '하나가 화분에 물을 주기로 함'));
        o.h.state.reply = (a) => (/<candidate n=/.test(user(a)) ? '<verdicts>[{"n":1,"wrong":"yes","fix":"yes","loses":"no"}]</verdicts>' : changes(/already_found/.test(user(a)) ? [] : [{ op: 'close', id: 'L1', type: 'done', why: '끝남' }]));
        let answers = [true, false];
        o.h.context.Popup.show.confirm = async () => answers.shift();
        assert.strictEqual(await T.auditMemory(), false);
        const calls = o.h.state.calls.length;
        assert.ok(calls > 0);
        answers = [true, true];
        assert.strictEqual(await T.auditMemory(), true);
        assert.strictEqual(o.h.state.calls.length, calls);
        assert.strictEqual(o.m.ledger.entries[0].status, 'closed');
    },
    'a joke that keeps coming back is judged with its other times': async () => {
        const o = setup();
        o.m.timeline.push(node('a', 0, 9, 'Miru salutes the broken toaster as captain.'), node('b', 10, 19, 'Another day.'));
        const x = { funKind: 'running', add: 'Miru salutes the broken toaster again.', proof: { at: 12, text: 'Aye, captain toaster' }, node: o.m.timeline[1] };
        await o.T.funElsewhere(o.m, [x]);
        assert.ok(x.elsewhere.includes('toaster as captain'));
    },
    'a flat summary of a lively scene comes first': () => {
        const { T } = setup();
        const lively = { node: { text: '둘이 이야기했다.' }, lines: ['"그게 뭐야ㅋㅋㅋ!"', '깜짝 놀라 웃었다!'] };
        const calm = { node: { text: '둘이 이야기했다.' }, lines: ['비가 온다.', '차를 마신다.'] };
        assert.ok(T.flatness(lively) > T.flatness(calm));
    },
};

(async () => {
    let bad = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (e) { bad++; console.error('FAIL', name, '\n', String(e.stack || e).slice(0, 600)); }
    }
    console.log(bad ? `${bad} failed` : 'v2835 ok');
    process.exit(bad ? 1 : 0);
})();
