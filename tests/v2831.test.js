'use strict';
// v2.8.31: what deleted messages left in the fact sheet, and four smaller things found in a real prompt.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const NAMES = '({ getSettings, getMemory, applyLedgerOps, ledgerSnapshot, recordLiveTurn, onMessageDeleted, onChatChanged, cutMemoryAt, buildNowText, stampPositions, applyFixes, undoRemovedLiveTurns, reminisceCue, secretsText, sceneNames, ledgerText, runCompress })';
const HARBOUR = { op: 'scene', time: 'Mon night', place: 'harbour', present: 'Rin', mood: 'tense' };
const LATER = [HARBOUR, { op: 'set', cat: 'thread', key: 'lost ring', value: 'The ring fell into the sea' }, { op: 'set', cat: 'thread', key: 'cake order', value: 'The cake was cancelled' }];

function setup(n = 30) {
    const chat = makeChat(n);
    const h = load({ chat, globals: { performance } });
    const T = h.get(NAMES);
    Object.assign(T.getSettings(), { vectorEnabled: false });
    const m = T.getMemory(true);
    Object.assign(m, { tagVersion: 1, eventRangesFixed: 1, cursor: 2 });
    m.timeline.push({ id: 'n1', tier: 'episode', title: 'Opening', text: 'They met at the bakery.', from: 0, to: 2, msgCount: 3, importance: 3, keywords: [] });
    for (let i = 0; i <= 2; i++) { Object.assign(chat[i].extra, { lm_owner: 'n1', lm_hidden: true }); chat[i].is_system = true; }
    m.ledger.scene = { time: 'Mon noon', place: 'bakery', present: 'Rin, Me', mood: 'calm', at: 20 };
    m.ledger.entries.push({ id: 't0', cat: 'thread', key: 'cake order', value: 'The cake is due Friday', importance: 3, status: 'open', updatedAt: 10, knownBy: [], due: '' });
    T.stampPositions(chat);
    const has = (key) => m.ledger.entries.some(e => e.key === key);
    const value = (id) => m.ledger.entries.find(e => e.id === id)?.value;
    return { chat, h, T, m, has, value };
}
// What the light memo does after a reply.
function memo(o, at, ops) {
    const from = o.m.memoAt ?? 2;
    const before = o.T.ledgerSnapshot(o.m, ops);
    const applied = o.T.applyLedgerOps(o.m, ops, at);
    if (applied || o.m.ledger.scene.at !== before.scene.at) o.T.recordLiveTurn(o.m, o.chat[at], at, ops, before, null, from);
    o.m.memoAt = at;
}
const clean = (o) => {
    assert.strictEqual(o.m.ledger.scene.place, 'bakery');
    assert.ok(!o.has('lost ring'), 'the deleted event is gone');
    assert.strictEqual(o.value('t0'), 'The cake is due Friday');
    assert.ok(!/already cover the newest/.test(o.T.buildNowText(o.m)));
};

const tests = {
    'a scene confirmed by a second memo is rolled back too': async () => {
        for (const oneByOne of [false, true]) {
            const o = setup();
            memo(o, 25, LATER);
            memo(o, 29, [HARBOUR]);
            if (oneByOne) while (o.chat.length > 24) { o.chat.pop(); await o.T.onMessageDeleted(); }
            else { o.chat.splice(24); await o.T.onMessageDeleted(); }
            clean(o);
        }
    },
    'the real memo after a reply notes a confirmed scene': async () => {
        const o = setup();
        Object.assign(o.T.getSettings(), { liveStateUpdate: true, liveEvery: 1, checkContradictions: false });
        const { afterTurn } = o.h.get('({ afterTurn })');
        o.h.state.reply = `<ledger>\n${JSON.stringify(LATER)}\n</ledger>`;
        await afterTurn(25);
        o.h.state.reply = `<ledger>\n${JSON.stringify([HARBOUR])}\n</ledger>`;
        await afterTurn(29);
        assert.strictEqual(o.m.ledger.scene.at, 29);
        o.chat.splice(24);
        await o.T.onMessageDeleted();
        clean(o);
    },
    'deleting the first of two memos keeps the scene the second confirmed': async () => {
        const o = setup();
        memo(o, 25, [HARBOUR]);
        memo(o, 29, [HARBOUR]);
        o.chat.splice(25, 1);
        await o.T.onMessageDeleted();
        assert.strictEqual(o.m.ledger.scene.place, 'harbour');
    },
    'a branch does not keep what happened after the branch point': async () => {
        const o = setup();
        memo(o, 25, LATER);
        o.chat.splice(24);
        await o.T.onChatChanged();
        clean(o);
        assert.ok(o.m.memoAt <= 23);
    },
    'opening an ordinary chat changes nothing': async () => {
        const o = setup();
        memo(o, 25, LATER);
        await o.T.onChatChanged();
        assert.strictEqual(o.m.ledger.scene.place, 'harbour');
        assert.ok(o.has('lost ring'));
    },
    'an entry born in a deleted reply goes even after it was reworded, unless pinned': async () => {
        for (const pinned of [false, true]) {
            const o = setup();
            memo(o, 25, LATER);
            const e = o.m.ledger.entries.find(x => x.key === 'lost ring');
            e.value += ' near the pier';
            e.pinned = pinned;
            o.chat.splice(24);
            await o.T.onMessageDeleted();
            assert.strictEqual(o.has('lost ring'), pinned);
        }
    },
    'a later reply that is still there keeps its version': async () => {
        const o = setup();
        memo(o, 25, LATER);
        memo(o, 29, [{ op: 'set', cat: 'thread', key: 'lost ring', value: 'A diver found the ring' }]);
        o.chat.splice(25, 1);
        await o.T.onMessageDeleted();
        assert.strictEqual(o.m.ledger.entries.find(e => e.key === 'lost ring').value, 'A diver found the ring');
    },
    'the user\'s own rewording of an older entry stays': async () => {
        const o = setup();
        memo(o, 25, LATER);
        o.m.ledger.entries.find(x => x.id === 't0').value = 'The cake is due Saturday';
        o.chat.splice(24);
        await o.T.onMessageDeleted();
        assert.strictEqual(o.value('t0'), 'The cake is due Saturday');
    },
    'a rewound summary takes its facts, scene and hooks with it': async () => {
        const o = setup();
        o.h.state.reply = `<episode>\ntitle: Harbour\nwhen: Monday\nimportance: 3\nkeywords: ring\nsummary: They walked to the harbour and the ring fell into the sea.\n</episode>\n<ledger>\n${JSON.stringify(LATER)}\n</ledger>\n<hooks>\n[{"op":"add","kind":"hint","text":"Somebody watched from the lighthouse","importance":3}]\n</hooks>`;
        Object.assign(o.T.getSettings(), { keepRecent: 0, retries: 0, autoIndex: false, canonEnabled: false, autoCompact: false, previewBeforeSave: false, verifySummaries: 'off', hooksEnabled: true });
        await o.T.runCompress({ all: true });
        assert.ok(o.has('lost ring') && o.m.hooks.length === 1 && o.m.ledger.scene.place === 'harbour', `summary applied ${JSON.stringify(o.h.toasts)}`);
        assert.ok(o.m.cursor > 20);
        // A memo after the summary touches the same entry, then both are deleted.
        for (let i = 0; i < 4; i++) o.chat.push({ is_user: i % 2 === 0, name: i % 2 ? 'Rin' : 'Me', mes: `New ${i}`, is_system: false, extra: {} });
        memo(o, 33, [{ op: 'set', cat: 'thread', key: 'cake order', value: 'The cake was eaten' }]);
        o.chat.splice(24);
        await o.T.onMessageDeleted();
        clean(o);
        assert.strictEqual(o.m.hooks.length, 0);
        assert.strictEqual(o.m.cursor, 2);
    },
    'cutting the memory at a point uses the same notes': () => {
        const o = setup();
        memo(o, 25, LATER);
        o.T.cutMemoryAt(o.m, 24);
        clean(o);
        o.T.undoRemovedLiveTurns();
        clean(o);
    },
    'a scene the user corrected survives a reroll, not a longer deletion': async () => {
        const fix = [{ kind: 'scene', set: { place: 'attic' } }];
        let o = setup();
        o.T.applyFixes(o.m, fix);
        o.chat.splice(29);
        await o.T.onMessageDeleted();
        assert.strictEqual(o.m.ledger.scene.place, 'attic');
        o = setup();
        o.T.applyFixes(o.m, fix);
        o.chat.splice(24);
        await o.T.onMessageDeleted();
        assert.strictEqual(o.m.ledger.scene.place, 'bakery');
    },
    'people in the scene can be separated by a semicolon': () => {
        const o = setup();
        o.m.ledger.scene.present = 'Rin (in the kitchen); Me (on the phone)';
        o.m.ledger.entries.push({ id: 'f', cat: 'fact', key: 'Recipe', value: 'x', knownBy: ['Rin', 'Me'], importance: 3, status: 'open' });
        assert.ok(!o.T.secretsText(o.m).includes('not know it'));
        assert.deepStrictEqual([...o.T.sceneNames(o.m)].sort(), ['me', 'rin']);
        o.m.ledger.entries.find(e => e.id === 'f').knownBy = ['Rin'];
        assert.ok(o.T.secretsText(o.m).includes('; Me (on the phone) does not know it'));
    },
    '"for the first time in" is not a question about the past': () => {
        const { reminisceCue: cue } = load().get(NAMES);
        assert.strictEqual(cue('She baked bread for the first time in years.'), '');
        assert.strictEqual(cue('It broke the last time it rained.'), '');
        assert.ok(cue('Tell me about the first time we met.'));
        assert.ok(cue('Do you know the first time I baked?'));
    },
    'the key and the chart label are not repeated inside the value': () => {
        const o = setup();
        const E = o.m.ledger.entries;
        o.T.applyLedgerOps(o.m, [{ op: 'set', cat: 'thread', key: 'Oven repair', value: 'Oven repair: Oven repair: fixed on Friday' },
            { op: 'set', cat: 'relation', key: 'Rin -> Me', value: '[옆집 제빵사] Teases Me about burnt bread.' },
            { op: 'set', cat: 'fact', key: 'Sign', value: '[Closed] hangs on the door' }], 20);
        assert.strictEqual(E.find(e => e.key === 'Oven repair').value, 'fixed on Friday');
        assert.strictEqual(E.find(e => e.cat === 'relation').value, 'Teases Me about burnt bread.');
        assert.strictEqual(E.find(e => e.key === 'Sign').value, '[Closed] hangs on the door');
        // Values saved by an older version are cleaned on the way into the prompt.
        E.find(e => e.key === 'Oven repair').value = 'Oven repair: fixed on Friday';
        E.find(e => e.cat === 'relation').value = '[옆집 제빵사] Teases Me.';
        const text = o.T.ledgerText(o.m.ledger, { hangulLabels: false });
        assert.ok(text.includes('- Oven repair: fixed on Friday') && !text.includes('제빵사'));
    },
};

(async () => {
    let bad = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (err) { bad++; console.error(`FAIL ${name}: ${err.message.split('\n').slice(0, 6).join(' ')}`); }
    }
    if (bad) { console.error(`${bad} failed`); process.exit(1); }
    console.log('v2831 ok');
    process.exit(0);
})();
