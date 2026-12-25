'use strict';
// v2.8.22: 기억 점검해서 고치기 / 말로 기억 고치기 find more in one run and do what they show.
// The fake model below answers from what it is sent, so a fix is only "found" when the evidence
// for it really reached the model.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const names = '({ getSettings, getMemory, auditMemory, fixMemoryByWords })';
const cast = (name, core, more = {}) => ({ id: `c-${name}`, name, core, speech: '반말', quotes: [], growth: [], calls: [], aliases: [], ...more });
const entry = (cat, key, value, more = {}) => ({ id: `${cat}-${key}`, cat, key, value, importance: 3, status: 'open', pinned: false, knownBy: [], due: '', updatedAt: 5, ...more });
const episode = (id, from, to, title, text) => ({ id, tier: 'episode', from, to, title, text, when: '', importance: 3, keywords: [] });

function setup({ chat = makeChat(60) } = {}) {
    const h = load({ chat });
    const T = h.get(names);
    Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, checkContradictions: false, autoIndex: false });
    const m = T.getMemory(true);
    m.cursor = 40;
    const shown = [];
    h.context.Popup.show.confirm = async (head, body) => { shown.push(`${head}\n${body}`); return true; };
    const user = (a) => String(a.prompt ?? '');
    const asked = () => h.state.calls.map(c => user(c.args));
    return { h, T, m, shown, user, asked };
}
const changes = (ops, rest = '') => `<changes>${JSON.stringify(ops)}</changes><note>확인했어요.</note>${rest}`;

const tests = {
    'an answer cut off by the output limit keeps the fixes it did finish': async () => {
        const { h, T, m } = setup();
        m.ledger.entries.push(entry('thread', '우유 약속', '린이 우유를 사 주기로 함'), entry('thread', '편지 배달', '깡이 편지를 전하기로 함'));
        h.state.reply = '<changes>[{"op":"close","cat":"thread","key":"우유 약속","why":"#50"},{"op":"close","cat":"thread","key":"편지 배달","why":"#52"},{"op":"set","cat":"fact","key":"집","value":"항구 옆 골';
        await T.auditMemory();
        assert.ok(m.ledger.entries.every(e => e.status === 'closed'), 'both finished items are applied');
    },
    'a thread that ended long before the latest messages is found in the timeline': async () => {
        const { h, T, m, user } = setup({ chat: makeChat(400, i => `메시지 ${i} ${'가나다라마 '.repeat(30)}`) });
        m.cursor = 380;
        m.ledger.entries.push(entry('thread', '등대 열쇠 찾기', '깡이 등대 열쇠를 찾기로 함', { updatedAt: 10 }));
        for (let i = 0; i < 38; i++) m.timeline.push(episode(`n${i}`, i * 10, i * 10 + 9, `이야기 ${i}`, i === 12 ? '깡이 창고에서 등대 열쇠를 찾아냈다.' : `평범한 하루 ${i}.`));
        h.state.reply = (a) => changes(/찾아냈다/.test(user(a)) && /등대 열쇠 찾기/.test(user(a)) ? [{ op: 'close', cat: 'thread', key: '등대 열쇠 찾기', why: '#120' }] : []);
        await T.auditMemory();
        assert.strictEqual(m.ledger.entries[0].status, 'closed');
    },
    'what the first look missed is asked for again': async () => {
        const { h, T, m, user } = setup();
        m.ledger.entries.push(entry('thread', '우유 약속', '린이 우유를 사 주기로 함'), entry('thread', '편지 배달', '깡이 편지를 전하기로 함'));
        // Like a real model: names one problem per look, and skips the ones it is told were found.
        h.state.reply = (a) => {
            const found = (user(a).match(/<already_found>([\s\S]*?)<\/already_found>/) || ['', ''])[1];
            const next = ['우유 약속', '편지 배달'].find(k => !found.includes(k) && user(a).includes(k));
            return changes(next && !/<candidates>/.test(user(a)) ? [{ op: 'close', cat: 'thread', key: next, why: '#50' }] : []);
        };
        await T.auditMemory();
        assert.deepStrictEqual(m.ledger.entries.map(e => e.status).join(), 'closed,closed');
    },
    'one failed part does not throw away or hide the rest': async () => {
        const { h, T, m, user, shown } = setup();
        m.ledger.entries.push(entry('thread', '우유 약속', '린이 우유를 사 주기로 함'));
        m.cast.push(cast('Rin', '항해사.'));
        m.saga = { text: '깡과 린이 항구에서 만났다.', coversTo: 20 };
        h.state.reply = (a) => /<story_so_far>/.test(user(a)) && !/우유 약속/.test(user(a)) ? '죄송하지만 도와드릴 수 없어요.' : changes(/우유 약속/.test(user(a)) ? [{ op: 'close', cat: 'thread', key: '우유 약속', why: '#50' }] : []);
        await T.auditMemory();
        assert.strictEqual(m.ledger.entries[0].status, 'closed');
        assert.ok(shown.some(x => x.includes('확인하지 못했')), 'the user is told a part was not checked');
    },
    'a doubtful fix is shown but not ticked': async () => {
        const { h, T, m, user, shown } = setup();
        m.ledger.entries.push(entry('thread', '우유 약속', '린이 우유를 사 주기로 함'), entry('fact', '집', '항구 옆'));
        h.state.reply = (a) => /<candidates>/.test(user(a))
            ? `<verdicts>${JSON.stringify(user(a).split('<candidate n=').slice(1).map((c, k) => (c.includes('우유') ? { n: k + 1, ok: true } : { n: k + 1, ok: false, why: '대화에 근거가 없어요' })))}</verdicts>`
            : changes(/<already_found>/.test(user(a)) ? [] : [{ op: 'close', cat: 'thread', key: '우유 약속', why: '#50' }, { op: 'delete', cat: 'fact', key: '집', why: '중복' }]);
        await T.auditMemory();
        assert.strictEqual(m.ledger.entries.find(e => e.key === '우유 약속').status, 'closed');
        assert.ok(m.ledger.entries.some(e => e.key === '집'), 'the doubtful one stays');
        assert.ok(shown.some(x => x.includes('대화에 근거가 없어요')), 'with the reason');
    },
    'the user can fix a pinned fact and a must-remember note in words': async () => {
        const { h, T, m } = setup();
        m.ledger.entries.push(entry('fact', '반지', '깡이 갖고 있음', { pinned: true }), entry('note', '메모 #3', '반지는 깡의 것', { pinned: true }));
        h.state.reply = changes([{ op: 'set', cat: 'fact', key: '반지', value: '미루가 갖고 있음' }, { op: 'set', cat: 'note', key: '메모 #3', value: '반지는 미루의 것' }]);
        await T.fixMemoryByWords('반지는 미루가 갖고 있어');
        assert.strictEqual(m.ledger.entries.map(e => e.value).join('|'), '미루가 갖고 있음|반지는 미루의 것');
        assert.ok(m.ledger.entries.every(e => e.pinned), 'still pinned');
    },
    'a long character note is sent whole and only the named words change': async () => {
        const { h, T, m, user, asked } = setup();
        const core = `항해사. ${'바다를 좋아한다. '.repeat(60)}왼손잡이다.`;
        m.cast.push(cast('Rin', core));
        h.state.reply = (a) => changes(/<already_found>/.test(user(a)) ? [] : [{ op: 'cast', name: 'Rin', find: '왼손잡이', replace: '오른손잡이' }]);
        await T.fixMemoryByWords('린은 오른손잡이야');
        assert.ok(asked()[0].includes('왼손잡이다'), 'the end of the note reaches the model');
        assert.strictEqual(m.cast[0].core, core.replace('왼손잡이', '오른손잡이'));
    },
    'places the first answer missed are fixed in the same run': async () => {
        const { h, T, m, user } = setup();
        m.ledger.entries.push(entry('fact', '반지', '깡이 반지를 갖고 있음'));
        m.events.push({ id: 'ev1', from: 3, to: 4, text: '깡이 반지를 주머니에 넣었다.', characters: ['깡'], keywords: ['반지'], importance: 3 });
        h.state.reply = (a) => {
            const u = user(a);
            if (!/<already_found>/.test(u)) return changes([{ op: 'set', cat: 'fact', key: '반지', value: '미루가 반지를 갖고 있음' }]);
            const id = (u.match(/\[(V\d+)\][^\n]*주머니/) || [])[1];
            return changes(id && !u.includes('미루가 반지를 주머니') ? [{ op: 'event', id, find: '깡이', replace: '미루가' }] : []);
        };
        await T.fixMemoryByWords('반지는 처음부터 미루가 갖고 있었어');
        assert.strictEqual(m.events[0].text, '미루가 반지를 주머니에 넣었다.');
    },
    'an unclear request is asked back instead of given up': async () => {
        const { h, T, m, user } = setup();
        m.ledger.entries.push(entry('item', '검', '깡이 갖고 있음'));
        let question = '';
        h.context.Popup.show.input = async (head, body) => { question = body; return '미루한테 있어'; };
        h.state.reply = (a) => (user(a).includes('미루한테 있어') ? changes(/<already_found>/.test(user(a)) ? [] : [{ op: 'set', cat: 'item', key: '검', value: '미루가 갖고 있음' }]) : '<changes>[]</changes><ask>검은 지금 누구에게 있나요?</ask>');
        await T.fixMemoryByWords('검 주인이 틀렸어');
        assert.ok(question.includes('누구에게'), 'the question is shown');
        assert.strictEqual(m.ledger.entries[0].value, '미루가 갖고 있음');
    },
    'a fix aimed at something that does not exist is not shown as done': async () => {
        const { h, T, m, shown } = setup();
        m.ledger.entries.push(entry('fact', '집', '항구 옆'));
        h.state.reply = changes([{ op: 'delete', cat: 'fact', key: '없는 항목', why: '중복' }]);
        assert.strictEqual(await T.auditMemory(), false);
        assert.ok(!shown.some(x => x.includes('없는 항목')));
    },
};

(async () => {
    let bad = 0;
    for (const [name, run] of Object.entries(tests)) {
        try { await run(); } catch (e) { bad++; console.error(`FAIL ${name}: ${String(e.message).split('\n')[0]}`); }
    }
    if (bad) process.exit(1);
    console.log('v2822 fix memory ok');
})();
