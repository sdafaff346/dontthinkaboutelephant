'use strict';
// v2.8.24: 기억 점검해서 고치기 comes to an end, and says "yes" or "no" by fixed rules.
// The fake judge says yes only when the words that prove a find really are in what it is sent.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const entry = (cat, key, value, more = {}) => ({ id: `${cat}-${key}`, cat, key, value, importance: 3, status: 'open', pinned: false, knownBy: [], due: '', updatedAt: 5, ...more });
const episode = (id, from, to, title, text) => ({ id, tier: 'episode', from, to, title, text, when: '', importance: 3, keywords: [] });

function setup({ chat = makeChat(60) } = {}) {
    const h = load({ chat });
    const T = h.get('({ getSettings, getMemory, auditMemory, reconcileAfterDeletion })');
    Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, checkContradictions: false, autoIndex: false });
    const m = T.getMemory(true);
    m.cursor = 40;
    const shown = [];
    h.context.Popup.show.confirm = async (head, body) => { shown.push(`${head}\n${body}`); return true; };
    const user = (a) => String(a.prompt ?? '');
    const run = async () => { const n = h.state.calls.length; shown.length = 0; await T.auditMemory(); return h.state.calls.slice(n).map(c => user(c.args)); };
    return { h, T, m, shown, user, run };
}
const changes = (ops) => `<changes>${JSON.stringify(ops)}</changes>`;
const verdicts = (list) => `<verdicts>${JSON.stringify(list)}</verdicts>`;
const candidates = (u) => u.split('<candidate n=').slice(1);
const judging = (u) => /<candidates>/.test(u);
const found = (u) => /<already_found>/.test(u);
// Unticks every box by answering through the listener the dialog adds.
function untick(h, shown) {
    const on = [];
    h.sandbox.document.addEventListener = (type, fn) => { if (type === 'change') on.push(fn); };
    h.context.Popup.show.confirm = async (head, body) => {
        shown.push(`${head}\n${body}`);
        for (const x of body.matchAll(/data-audit-i="(\d+)"/g)) for (const fn of on) fn({ target: { checked: false, dataset: { auditI: x[1] }, closest: () => ({ checked: false, dataset: { auditI: x[1] } }) } });
        return true;
    };
}

const tests = {
    'a second check with nothing new does not call the model': async () => {
        const { h, m, run } = setup();
        m.ledger.entries.push(entry('thread', '우유 약속', '린이 우유를 사 주기로 함'), entry('fact', '집', '항구 옆'));
        m.timeline.push(episode('n1', 0, 9, '첫날', '깡과 린이 만났다.'));
        h.state.reply = changes([]);
        assert.ok((await run()).length > 0);
        assert.strictEqual((await run()).length, 0);
    },
    'only the changed summary is read again': async () => {
        const { h, m, run } = setup();
        for (let i = 0; i < 4; i++) m.timeline.push(episode(`n${i}`, i * 10, i * 10 + 9, `이야기 ${i}`, `평범한 하루 ${i}.`));
        h.state.reply = changes([]);
        await run();
        m.timeline[2].text = '새로 적은 하루.';
        const asked = await run();
        assert.ok(asked.some(u => u.includes('새로 적은 하루')));
        assert.ok(!asked.some(u => /<to_check>[\s\S]*평범한 하루 1[\s\S]*<\/to_check>/.test(u)));
    },
    'a find the user left alone is not offered again': async () => {
        const { h, m, shown, run } = setup();
        m.ledger.entries.push(entry('fact', '집', '항구 옆'));
        untick(h, shown);
        h.state.reply = (a) => (judging(a.prompt) ? verdicts([{ n: 1, wrong: 'yes', fix: 'yes', loses: 'no' }]) : changes([{ op: 'set', id: 'L1', value: '산 위', why: '#50' }]));
        await run();
        assert.ok(shown.some(x => x.includes('산 위')), 'offered the first time');
        assert.strictEqual(m.ledger.entries[0].value, '항구 옆');
        h.context.chat.push(...makeChat(4, i => `새 메시지 ${i}`));
        await run();
        assert.ok(!shown.some(x => x.includes('산 위')), 'but not again');
        h.state.reply = (a) => (judging(a.prompt) ? verdicts([{ n: 1, wrong: 'yes', fix: 'yes', loses: 'no' }]) : changes([{ op: 'set', id: 'L1', value: '산 위', why: '#64' }]));
        h.context.chat.push({ is_user: false, name: 'Rin', mes: '산 위로 이사했다.', is_system: false, extra: {} });
        await run();
        assert.ok(shown.some(x => x.includes('산 위')), 'unless something new happened');
    },
    'a checked entry is reported again only for something newer': async () => {
        const { h, m, shown, run } = setup();
        m.ledger.entries.push(entry('thread', '우유 약속', '린이 우유를 사 주기로 함'));
        h.state.reply = changes([]);
        await run();
        h.context.chat.push({ is_user: false, name: 'Rin', mes: '린이 우유를 사 왔다.', is_system: false, extra: {} });
        const say = (why) => (a) => (judging(a.prompt) ? verdicts([{ n: 1, wrong: 'yes', fix: 'yes', loses: 'no' }]) : changes([{ op: 'close', id: 'L1', why }]));
        h.state.reply = say('#20에서 끝남');
        await run();
        assert.strictEqual(m.ledger.entries[0].status, 'open', 'old evidence was already weighed');
        h.context.chat.push({ is_user: false, name: 'Rin', mes: '둘은 우유를 마셨다.', is_system: false, extra: {} });
        h.state.reply = say('#61에서 마심');
        await run();
        assert.strictEqual(m.ledger.entries[0].status, 'closed');
    },
    'the proof in the middle of a long message reaches the judge': async () => {
        const long = `${'바람이 불었다. '.repeat(400)}깡이 등대 열쇠를 린에게 돌려주었다. ${'파도가 쳤다. '.repeat(400)}`;
        const { h, m, run } = setup({ chat: makeChat(60, i => (i === 30 ? long : `메시지 ${i}`)) });
        m.ledger.entries.push(entry('thread', '등대 열쇠', '깡이 열쇠를 돌려주기로 함'));
        h.state.reply = (a) => (judging(a.prompt)
            ? verdicts([/돌려주었다/.test(candidates(a.prompt)[0].split('evidence')[1] || '') ? { n: 1, wrong: 'yes', fix: 'yes', loses: 'no' } : { n: 1, ok: false, wrong: 'unknown' }])
            : changes([{ op: 'close', id: 'L1', why: '#30에서 돌려줌' }]));
        await run();
        assert.strictEqual(m.ledger.entries[0].status, 'closed');
    },
    'the summary a find rests on reaches the judge': async () => {
        const { h, m, run } = setup({ chat: makeChat(400, i => `메시지 ${i}`) });
        m.ledger.entries.push(entry('thread', '등대 열쇠', '깡이 열쇠를 돌려주기로 함'));
        for (let i = 0; i < 20; i++) m.timeline.push(episode(`n${i}`, i * 10, i * 10 + 9, `이야기 ${i}`, i === 7 ? '깡이 등대 열쇠를 린에게 돌려주었다.' : `평범한 하루 ${i}.`));
        h.state.reply = (a) => (judging(a.prompt)
            ? verdicts([/돌려주었다/.test(candidates(a.prompt)[0]) ? { n: 1, wrong: 'yes', fix: 'yes', loses: 'no' } : { n: 1, ok: false, wrong: 'unknown' }])
            : changes([{ op: 'close', id: 'L1', why: 'E8에서 돌려줌' }]));
        await run();
        assert.strictEqual(m.ledger.entries[0].status, 'closed');
    },
    'the other half of a double entry reaches the judge': async () => {
        const { h, m, run } = setup();
        m.ledger.entries.push(entry('fact', '집 주소', '항구 옆 골목'), entry('fact', '사는 곳', '항구 옆 골목길'));
        h.state.reply = (a) => (judging(a.prompt)
            ? verdicts([/항구 옆 골목길/.test(candidates(a.prompt)[0]) ? { n: 1, wrong: 'yes', fix: 'yes', loses: 'no' } : { n: 1, ok: false, wrong: 'unknown' }])
            : changes([{ op: 'delete', id: 'L1', why: 'L2와 같은 내용' }]));
        await run();
        assert.deepStrictEqual(m.ledger.entries.map(e => e.key).join(), '사는 곳');
    },
    'when the judge cannot tell, its search words are looked up before giving up': async () => {
        const { h, m, run } = setup({ chat: makeChat(200, i => (i === 90 ? '하나가 금고를 열고 목걸이를 꺼냈다.' : `메시지 ${i} ${'바람이 불었다. '.repeat(20)}`)) });
        m.ledger.entries.push(entry('item', '보물', '아직 숨겨져 있음'));
        h.state.reply = (a) => (judging(a.prompt)
            ? verdicts([/목걸이를 꺼냈다/.test(a.prompt) ? { n: 1, wrong: 'yes', fix: 'yes', loses: 'no' } : { n: 1, wrong: 'unknown', look: ['금고', '목걸이'] }])
            : changes(found(a.prompt) ? [] : [{ op: 'set', id: 'L1', value: '하나가 가져감', why: '이미 꺼냄' }]));
        await run();
        assert.strictEqual(m.ledger.entries[0].value, '하나가 가져감');
    },
    'what the story shows to be right is not put in front of the user': async () => {
        const { h, m, shown, run } = setup();
        m.ledger.entries.push(entry('fact', '집', '항구 옆'), entry('thread', '우유 약속', '린이 우유를 사 주기로 함'));
        h.state.reply = (a) => (judging(a.prompt)
            ? verdicts([{ n: 1, wrong: 'no', why: '지금도 항구 옆에 살아요' }, { n: 2, wrong: 'yes', fix: 'yes', loses: 'no' }])
            : changes([{ op: 'set', id: 'L1', value: '산 위', why: '#50' }, { op: 'close', id: 'L2', why: '#50' }]));
        await run();
        assert.strictEqual(m.ledger.entries[0].value, '항구 옆');
        assert.strictEqual(m.ledger.entries[1].status, 'closed');
        assert.ok(!shown.some(x => x.includes('산 위')), 'a refuted find is dropped');
    },
    'a right find with a wrong correction is repaired by the judge': async () => {
        const { h, m, run } = setup();
        m.ledger.entries.push(entry('fact', '집', '항구 옆'));
        h.state.reply = (a) => (judging(a.prompt)
            ? verdicts([{ n: 1, wrong: 'yes', fix: 'no', right: '등대 아래', loses: 'no' }])
            : changes([{ op: 'set', id: 'L1', value: '산 위', why: '#50' }]));
        await run();
        assert.strictEqual(m.ledger.entries[0].value, '등대 아래');
    },
    'a corrected fact is followed into the other parts in the same run': async () => {
        const { h, m, run } = setup();
        m.ledger.entries.push(entry('fact', '검 주인', '깡'));
        m.events.push({ id: 'ev', from: 3, to: 4, text: '깡이 검의 주인이라고 밝혀졌다.', characters: ['깡'], keywords: ['검'], importance: 3 });
        h.state.reply = (a) => {
            const u = a.prompt;
            if (judging(u)) return verdicts(candidates(u).map((_, k) => ({ n: k + 1, wrong: 'yes', fix: 'yes', loses: 'no' })));
            const id = /<request>/.test(u) && (u.match(/\[(V\d+)\]/) || [])[1];
            if (id) return changes([{ op: 'event', id, find: '깡이', replace: '미루가' }]);
            return changes(found(u) ? [] : [{ op: 'set', id: 'L1', value: '미루', type: 'clash', why: '#50' }]);
        };
        await run();
        assert.strictEqual(m.ledger.entries[0].value, '미루');
        assert.strictEqual(m.events[0].text, '미루가 검의 주인이라고 밝혀졌다.');
    },
    'reasons and removed text are shown whole': async () => {
        const { h, m, shown, run } = setup();
        const value = `항구 옆 골목에 산다. ${'창문이 파랗다. '.repeat(30)}마당에 우물이 있다.`;
        m.ledger.entries.push(entry('fact', '집', value));
        const why = `${'이사한 뒤로 이 집은 비어 있어요. '.repeat(12)}그래서 끝난 이야기예요.`;
        h.state.reply = (a) => (judging(a.prompt) ? verdicts([{ n: 1, wrong: 'yes', fix: 'yes', loses: 'no' }]) : changes([{ op: 'delete', id: 'L1', why }]));
        await run();
        assert.ok(shown.some(x => x.includes('마당에 우물이 있다')), 'the end of the text');
        assert.ok(shown.some(x => x.includes('그래서 끝난 이야기예요')), 'the end of the reason');
    },
    'checks survive a deletion of newer messages': async () => {
        const { h, T, m, run } = setup();
        m.ledger.entries.push(entry('thread', '우유 약속', '린이 우유를 사 주기로 함'));
        h.state.reply = changes([]);
        await run();
        h.context.chat.length = 50;
        await T.reconcileAfterDeletion();
        h.context.chat.push(...makeChat(5, i => `다시 쓴 ${i}`));
        h.state.reply = (a) => (judging(a.prompt) ? verdicts([{ n: 1, wrong: 'yes', fix: 'yes', loses: 'no' }]) : changes([{ op: 'close', id: 'L1', why: '#52' }]));
        await run();
        assert.strictEqual(m.ledger.entries[0].status, 'closed');
    },
    'long names and dates are in fields that grow, on one line when saved': async () => {
        const { h, m } = setup();
        m.ledger.entries.push(entry('fact', '아주 긴 기록부 항목 이름 <b>', '항구 옆'));
        m.timeline.push(episode('n1', 0, 9, '첫날', '깡과 린이 만났다.'));
        const html = h.get('managerHtml')(m);
        assert.ok(!/<input[^>]*class="text_pole[^"]*(lm-title|lm-when|lm-key|lm-cast-name|lm-hook-how)/.test(html));
        assert.ok(/<textarea[^>]*lm-key[^>]*>아주 긴 기록부 항목 이름 &lt;b&gt;<\/textarea>/.test(html));
        assert.strictEqual(h.get('oneLine')('첫 줄\n둘째 줄 '), '첫 줄 둘째 줄');
    },
};

(async () => {
    let bad = 0;
    for (const [name, run] of Object.entries(tests)) {
        try { await run(); } catch (e) { bad++; console.error(`FAIL ${name}: ${String(e.message).split('\n')[0]}`); }
    }
    if (bad) process.exit(1);
    console.log('v2824 audit settles ok');
})();
