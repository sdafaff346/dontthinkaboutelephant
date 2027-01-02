'use strict';
// v2.8.33: marked summaries all at once, off for one chat, a memory that shrank, the summary model test, events beyond the newest 300.
const assert = require('assert');
const { load, makeChat, until } = require('./harness');

const NAMES = `({ getSettings, getMemory, stampPositions, onMessageDeleted, onChatChanged, resummarizeAllStale, staleTargets, runUndo, memoryOn, chatOff, setChatOff, refreshInjection, refreshRecall,
    afterTurn, maybeAutoCompress, macroValue, checkMemoryLoss, noteMemorySize, memorySize, memoryShrank, updateStatus, saveBackup, restoreMemory, judgeSummaryForm, formTestPrompt, runFormTest, eventMatches, applyLedgerOps })`;
const EPISODE = (text = 'Rin kneads the dough while the oven warms up.', ledger = '[]') => `<episode>\ntitle: Dough\nwhen: Monday\nimportance: 3\nkeywords: dough, oven\nsummary: ${text}\n</episode>\n<ledger>${ledger}</ledger>\n<events>[]</events>\n<changes>[]</changes>\n<voices>[]</voices>\n<hooks>[]</hooks>`;

function setup({ n = 50, settings = {} } = {}) {
    const chat = makeChat(n, i => `Bakery line number ${i}.`);
    const h = load({ chat, globals: { performance } });
    const db = new Map();
    const lf = { getItem: async k => structuredClone(db.get(k) ?? null), setItem: async (k, v) => { db.set(k, structuredClone(v)); }, removeItem: async k => { db.delete(k); } };
    h.sandbox.SillyTavern.libs.localforage = lf;
    const asked = [];
    h.context.Popup.show.confirm = async (title, text) => { asked.push(`${title}|${text}`); return h.state.answer ?? true; };
    const T = h.get(NAMES);
    Object.assign(T.getSettings(), { vectorEnabled: false, verifyMode: 'off', autoBackupEvery: 0, autoCompact: false, canonEnabled: false, checkContradictions: false, liveStateUpdate: false });
    Object.assign(T.getSettings(), settings);
    const m = T.getMemory(true);
    Object.assign(m, { tagVersion: 1, eventRangesFixed: 1 });
    return { chat, h, T, m, db, asked };
}
const node = (id, from, to, extra = {}) => ({ id, tier: 'episode', title: id, text: `Text of ${id}. `.repeat(3).trim(), from, to, msgCount: to - from + 1, importance: 3, keywords: [], ...extra });
function own(o, nodes) {
    for (const x of nodes) {
        o.m.timeline.push(x);
        for (let i = x.from; i <= x.to; i++) { Object.assign(o.chat[i].extra, { lm_owner: x.id, lm_hidden: true }); o.chat[i].is_system = true; }
        o.m.cursor = Math.max(o.m.cursor, x.to);
    }
    o.m.hiddenRanges = [[0, o.m.cursor]];
    o.T.stampPositions(o.chat);
}
const three = (o) => own(o, [node('a', 0, 9, { stale: true }), node('b', 10, 19), node('c', 20, 29, { stale: true })]);
const textOf = (o, id) => o.m.timeline.find(n => n.id === id).text;
const calls = (o) => o.h.state.calls.length;

const tests = {
    'every marked summary is written again, and one undo takes it all back': async () => {
        const o = setup();
        three(o);
        let k = 0;
        o.h.state.reply = () => EPISODE(`New words number ${++k} about the bakery.`);
        assert.strictEqual(await o.T.resummarizeAllStale(), 2);
        assert.strictEqual(calls(o), 2);
        assert.ok(textOf(o, 'a').includes('number 1') && textOf(o, 'c').includes('number 2'), 'oldest first');
        assert.ok(textOf(o, 'b').includes('Text of b'));
        assert.ok(o.m.timeline.every(n => !n.stale));
        assert.ok(o.asked[0].includes('2개'));
        assert.strictEqual(o.m.history.length, 1);
        await o.T.runUndo();
        assert.ok(textOf(o, 'a').includes('Text of a') && textOf(o, 'c').includes('Text of c'));
    },
    'only the newest summary may change the fact sheet': async () => {
        const o = setup();
        three(o);
        let k = 0;
        o.h.state.reply = () => EPISODE('The bakery.', JSON.stringify([{ op: 'set', cat: 'thread', key: `from call ${++k}`, value: 'x' }]));
        await o.T.resummarizeAllStale();
        assert.deepStrictEqual([...o.m.ledger.entries.map(e => e.key)], ['from call 2']);
    },
    'nothing is asked of the model when declined, and too long or gone ones are left out': async () => {
        const o = setup();
        three(o);
        o.h.state.answer = false;
        assert.strictEqual(await o.T.resummarizeAllStale(), 0);
        assert.strictEqual(calls(o), 0);
        o.h.state.answer = true;
        o.m.timeline.push(node('gone', -2, -2, { stale: true }));
        o.T.getSettings().batchTokens = 5;
        const t = o.T.staleTargets(o.m);
        assert.deepStrictEqual([t.ready.length, t.long, t.gone], [0, 2, 1]);
        assert.strictEqual(await o.T.resummarizeAllStale(), 0);
        assert.strictEqual(calls(o), 0);
    },
    'one failure does not stop the rest, and its mark stays': async () => {
        const o = setup({ settings: { retries: 0 } });
        three(o);
        let k = 0;
        o.h.state.fail = () => (++k === 1 ? new Error('server is down') : null);
        o.h.state.reply = EPISODE();
        assert.strictEqual(await o.T.resummarizeAllStale(), 1);
        assert.strictEqual(o.m.timeline[0].stale, true);
        assert.ok(textOf(o, 'a').includes('Text of a'));
        assert.ok(!o.m.timeline[2].stale);
    },
    'a chat switched or a message deleted on the way changes nothing it should not': async () => {
        const o = setup();
        three(o);
        o.h.state.reply = EPISODE();
        o.h.state.delay = 50;
        const run = o.T.resummarizeAllStale();
        await until(() => calls(o));
        o.h.state.chatId = 'other';
        await run;
        assert.ok(textOf(o, 'a').includes('Text of a'));
        assert.strictEqual(calls(o), 1);

        const p = setup();
        three(p);
        p.h.state.reply = EPISODE();
        p.h.state.delay = 50;
        const run2 = p.T.resummarizeAllStale();
        await until(() => calls(p));
        p.chat.splice(2, 1);
        await p.T.onMessageDeleted();
        await run2;
        assert.strictEqual(p.m.timeline[0].stale, true, 'read before the deletion: left for the next time');
        assert.deepStrictEqual([p.m.timeline[2].from, p.m.timeline[2].to, !!p.m.timeline[2].stale], [19, 28, false]);
        assert.ok(p.chat.every((x, i) => (i <= 28) === !!x.extra.lm_owner));
    },
    'off for this chat: nothing is sent and nothing runs on its own, other chats go on': async () => {
        const o = setup({ settings: { liveStateUpdate: true, liveEvery: 1, autoCompress: true, autoCompressAt: 1, keepRecent: 5, injectMode: 'auto' } });
        three(o);
        o.T.refreshInjection();
        const sent = () => Object.values(o.h.prompts).join('');
        assert.ok(sent().includes('Text of a'));
        assert.strictEqual(await o.T.setChatOff(true), true);
        assert.ok(o.asked[0].includes('30개'), 'told about the hidden originals');
        assert.strictEqual(sent(), '');
        assert.strictEqual(await o.T.refreshRecall([{ is_user: true, name: 'Me', mes: 'Do you remember the bakery?', extra: {} }]), '');
        o.h.state.reply = '<ledger>[]</ledger>';
        await o.T.afterTurn(49);
        o.T.maybeAutoCompress();
        await new Promise(r => setTimeout(r, 30));
        assert.strictEqual(calls(o), 0);
        assert.strictEqual(o.m.timeline.length, 3, 'the memory itself is kept');
        // Another chat has its own metadata.
        const meta = o.h.context.chatMetadata;
        o.h.context.chatMetadata = {};
        assert.strictEqual(o.T.memoryOn(), true);
        o.h.context.chatMetadata = meta;
        assert.strictEqual(o.T.memoryOn(), false);
        await o.T.setChatOff(false);
        assert.ok(!('lm_off' in meta) && sent().includes('Text of a'));
    },
    'declining the question leaves the chat on': async () => {
        const o = setup();
        three(o);
        o.h.state.answer = false;
        assert.strictEqual(await o.T.setChatOff(true), false);
        assert.strictEqual(o.T.memoryOn(), true);
    },
    'a memory that was gone on opening is noticed once, with the way to the backups': async () => {
        const o = setup();
        three(o);
        assert.strictEqual(await o.T.checkMemoryLoss(), false, 'first look');
        await until(() => o.db.get('lm_sizes'));
        await o.T.saveBackup('before');
        o.h.state.answer = false;
        o.h.context.chatMetadata = {}; // an older copy of the file
        const looks = await Promise.all([o.T.checkMemoryLoss(), o.T.checkMemoryLoss()]);
        assert.deepStrictEqual(looks, [false, true], 'start-up looks twice, asks once');
        const told = () => o.h.toasts.filter(t => t.startsWith('warn:') && t.includes('요약 3개 → 0개'));
        assert.ok(told()[0].includes('백업 1개'));
        await until(() => Object.values(o.db.get('lm_sizes') || { x: {} })[0].nodes === 0);
        assert.strictEqual(await o.T.checkMemoryLoss(), false, 'not asked again');
        assert.deepStrictEqual([told().length, o.asked.length], [1, 0]);
    },
    'without a backup it only says so': async () => {
        const o = setup();
        three(o);
        await o.T.checkMemoryLoss();
        await until(() => o.db.get('lm_sizes'));
        o.h.context.chatMetadata = {};
        assert.strictEqual(await o.T.checkMemoryLoss(), true);
        assert.strictEqual(o.asked.length, 0);
        assert.ok(o.h.toasts.some(t => t.startsWith('warn:') && t.includes('백업이 없어요')));
    },
    'what the user deletes here, a clean-up, growth and other chats raise nothing': async () => {
        const o = setup();
        three(o);
        await o.T.checkMemoryLoss();
        o.m.timeline.length = 0;
        o.T.updateStatus();
        await until(() => Object.values(o.db.get('lm_sizes') || { x: {} })[0].nodes === 0);
        assert.strictEqual(await o.T.checkMemoryLoss(), false);
        const big = 'word '.repeat(1000);
        const was = o.T.memorySize({ timeline: [{ text: big }], archive: [] });
        assert.ok(!o.T.memoryShrank(was, o.T.memorySize({ timeline: [{ text: 'short' }], archive: [{ text: big }] })), 'moved to the archive');
        assert.ok(o.T.memoryShrank(was, o.T.memorySize({ timeline: [{ text: 'short' }], archive: [] })));
        assert.ok(!o.T.memoryShrank(undefined, was));
        assert.ok(!o.T.memoryShrank({ chars: 100, nodes: 1 }, { chars: 40, nodes: 1 }), 'small ones vary');
        o.h.state.chatId = 'other';
        o.h.context.chatMetadata = {};
        o.T.updateStatus();
        await new Promise(r => setTimeout(r, 20));
        assert.strictEqual(Object.keys(o.db.get('lm_sizes')).length, 1, 'nothing written before the look');
        assert.strictEqual(await o.T.checkMemoryLoss(), false);
        assert.strictEqual(o.asked.length, 0);
    },
    'the summary test tells good, half and broken answers apart': async () => {
        const o = setup();
        const J = (out, lang = 'Korean', ms = 1000) => o.T.judgeSummaryForm(out, lang, ms);
        const ko = '깡은 토요일 아침에 공구를 들고 와서 고장 난 오븐을 고치기로 약속했다. 린은 빵집 뒷문의 구리 열쇠를 깡에게 맡겼다.';
        const good = EPISODE(ko, '[{"op":"set","cat":"item","key":"구리 열쇠","value":"깡이 지갑에 보관"}]');
        assert.strictEqual(J(good).level, 'ok');
        assert.strictEqual(J(good, 'Korean', 100000).level, 'warn');
        assert.strictEqual(J('Sure! They talked about bread.').level, 'bad');
        assert.strictEqual(J('').level, 'bad');
        assert.strictEqual(J('<episode>\ntitle: 열쇠\nsummary: 깡은 토요일 아침에 와서 오븐을 고치').level, 'bad');
        assert.strictEqual(J(EPISODE(ko, 'not json')).level, 'bad');
        assert.strictEqual(J(EPISODE(ko)).level, 'warn');
        assert.strictEqual(J(EPISODE('Kang promised to come on Saturday with his tools and fix the broken oven, and Rin gave him the small copper key to the back door of the bakery.', '[{"op":"set","cat":"item","key":"key","value":"x"}]')).level, 'bad');
    },
    'the summary test sends nothing of the open chat and changes nothing': async () => {
        const o = setup();
        three(o);
        const before = JSON.stringify(o.m.timeline) + JSON.stringify(o.m.ledger);
        o.h.context.POPUP_TYPE = { TEXT: 1 };
        let shown = 0;
        o.h.context.Popup = class { async show() { shown++; } };
        o.h.sandbox.document.createElement = () => ({ innerHTML: '', firstElementChild: { classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} }, dataset: {}, setAttribute() {} } });
        o.h.state.reply = EPISODE();
        assert.ok(await o.T.runFormTest());
        assert.strictEqual(calls(o), 1);
        assert.ok(!/Bakery line|Text of/.test(JSON.stringify(o.h.state.calls)));
        assert.strictEqual(shown, 1);
        assert.strictEqual(JSON.stringify(o.m.timeline) + JSON.stringify(o.m.ledger), before);
        o.h.state.fail = new Error('no route');
        assert.strictEqual(await o.T.runFormTest(), null);
        assert.ok(o.h.toasts.some(t => t.startsWith('err:')));
    },
    'events are searched by text, people, place, things and number': async () => {
        const { eventMatches } = setup().T;
        const e = { text: 'Rin hid the whisk.', characters: ['Rin', 'Sora'], place: 'Bakery', items: ['silver whisk'], tags: ['secret'], from: 12, to: 14 };
        for (const q of ['whisk', 'sora', 'bakery', 'silver', 'secret', '#12']) assert.ok(eventMatches(e, q), q);
        assert.ok(!eventMatches(e, 'harbour') && eventMatches({ text: 'x', from: 1, to: 1 }, 'x'));
    },
};

(async () => {
    let bad = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (err) { bad++; console.error(`FAIL ${name}: ${String(err?.stack || err).split('\n').slice(0, 7).join(' ')}`); }
    }
    if (bad) { console.error(`${bad} failed`); process.exit(1); }
    console.log('v2833 ok');
    process.exit(0);
})();
