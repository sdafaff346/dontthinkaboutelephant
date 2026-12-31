'use strict';
// v2.8.36: what changes in a chat while a background compress runs is kept, merging and hand-off
// put things where they belong, two backups at once both stay, and scripts hear about the right chat.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const NAMES = `({ getSettings, defaultSettings, getMemory, emptyMemory, emptyCastMember, mergeMemory, normalizeMemory, hasContent, carryOver, saveBackup, setBackupKeep, backupKey, followChatName, handoffKey,
    loadHandoff, offerHandoff, saveHandoff, applyBackgroundResult, writeResultToChat, bgSave, messageHashes, memoryFingerprint, applyPreset, persistChat, saveMustRemember, pushHistory, runUndo, runMerge,
    bgBaseline: typeof bgBaseline === 'function' ? bgBaseline : () => undefined, messageMarks: typeof messageMarks === 'function' ? messageMarks : () => undefined,
    acceptIssue, isAccepted, lmConfirm })`;
const plain = (x) => JSON.parse(JSON.stringify(x));
const later = (ms = 0) => new Promise(r => setTimeout(r, ms));

function setup({ n = 50, chatId = 'c', db = new Map(), slow = false } = {}) {
    const chat = makeChat(n, i => `Bakery line number ${i}.`);
    const h = load({ chat, chatId, globals: { performance } });
    const wait = () => (slow ? later(5) : null);
    h.sandbox.SillyTavern.libs.localforage = {
        getItem: async k => { await wait(); return db.has(k) ? structuredClone(db.get(k)) : null; },
        setItem: async (k, v) => { await wait(); db.set(k, structuredClone(plain(v))); },
        removeItem: async k => { db.delete(k); },
    };
    const T = h.get(NAMES);
    Object.assign(T.getSettings(), { vectorEnabled: false, maxUndo: 10, canonEnabled: false, autoCompress: false });
    const events = [];
    h.context.eventSource.emit = async (name, d) => { events.push([name, d.chatId]); };
    const asked = [];
    h.context.Popup.show.confirm = async (title, text) => { asked.push(text); return h.answer ?? true; };
    const m = T.getMemory(true);
    Object.assign(m, { tagVersion: 1, eventRangesFixed: 1 });
    return { h, T, m, chat, db, events, asked };
}
const node = (id, from, to, more = {}) => ({ id, tier: 'episode', title: id, text: `Text of ${id}.`, from, to, msgCount: to - from + 1, importance: 3, keywords: [], ...more });
const entry = (key, value, more = {}) => ({ id: `e-${key}`, cat: 'fact', key, value, importance: 3, status: 'open', pinned: false, knownBy: [], due: '', updatedAt: 5, ...more });

// A chat with a memory up to #9 and a finished job up to #29. change() edits the chat meanwhile.
function job({ start = () => {}, work = () => {} } = {}) {
    const o = setup();
    Object.assign(o.m, { cursor: 9, hiddenRanges: [[0, 9]], timeline: [node('a', 0, 9)], events: [{ id: 'v1', from: 1, to: 1, text: 'Rin bakes bread.', importance: 3 }] });
    o.m.ledger.entries = [entry('recipe', 'It is a secret.', { cat: 'secret', knownBy: ['Rin'] }), entry('oven', 'The oven is green.')];
    o.m.ledger.scene = { time: 'noon', place: 'bakery', present: 'Rin', mood: '', at: 9 };
    o.m.cast = [{ ...o.T.emptyCastMember('Rin'), id: 'rin', core: 'calm' }];
    start(o.m);
    const data = plain(o.m);
    delete data.history;
    data.cursor = 29;
    data.timeline.push(node('b', 10, 29));
    data.hiddenRanges = [[0, 29]];
    data.ledger.entries.push(entry('ribbon', 'Haru lost a ribbon.', { updatedAt: 20 }));
    data.cast[0].growth = [{ text: 'laughs more', at: 25 }];
    work(data);
    const result = { chatId: 'c', label: 'Rin', at: 1, baseCursor: 9, baseFp: o.T.memoryFingerprint(o.m), base: o.T.bgBaseline(o.m), hashes: o.T.messageHashes(o.chat, 29), marks: o.T.messageMarks(o.chat, 29), memory: data };
    const run = async (open) => {
        if (open) { await o.T.bgSave(result); const done = await o.T.applyBackgroundResult(); return { done, after: o.T.getMemory(false) }; }
        let after = null;
        const file = [{ chat_metadata: { long_memory: plain(o.m) } }, ...plain(o.chat)];
        o.h.sandbox.fetch = async (url, x) => { if (/save$/.test(url)) after = JSON.parse(x.body).chat[0].chat_metadata.long_memory; return { ok: true, json: async () => structuredClone(file) }; };
        const done = await o.T.writeResultToChat({ ...result, chatId: 'x', ref: { chatId: 'x', avatar: 'r.png', chName: 'Rin' } });
        return { done, after };
    };
    return { o, run, result };
}

const tests = {
    'everything changed while a background compress ran is kept, open or closed': async () => {
        for (const open of [true, false]) {
            const { o, run } = job();
            const m = o.m;
            Object.assign(m.ledger.entries[0], { knownBy: ['Haru'], pinned: true, importance: 5, due: 'Friday' });
            m.ledger.entries[1].value = 'The oven is red.';
            m.ledger.entries.push(entry('promise', 'Never sell the shop.', { cat: 'note', pinned: true, updatedAt: 45 }));
            m.ledger.scene.place = 'station';
            m.canon.facts.push({ text: 'Rin owns the bakery.', cites: ['a'] });
            Object.assign(m.timeline[0], { pinned: true, importance: 5, funNo: ['x'], text: 'Rewritten by hand.' });
            m.events[0].text = 'Rin bakes rye bread.';
            m.hooks.push({ id: 'h1', text: 'Who left the key?', status: 'open', kind: 'hint', from: 3, importance: 3 });
            m.cast[0].quotes = [{ text: 'Mind the oven.', at: 40, pinned: true }];
            m.cast[0].growth = [{ text: 'trusts Haru', at: 40 }];
            o.T.acceptIssue(m, { quote: 'q', evidence: 'e', problem: 'p' });
            const { done, after } = await run(open);
            assert.strictEqual(done, open ? true : 'ok');
            assert.strictEqual(o.asked.length, 0, 'nothing clashes, so nothing is asked');
            const e = (k) => after.ledger.entries.find(x => x.key === k);
            assert.deepStrictEqual([plain(e('recipe').knownBy), e('recipe').pinned, e('recipe').importance, e('recipe').due], [['Haru'], true, 5, 'Friday']);
            assert.strictEqual(e('oven').value, 'The oven is red.');
            assert.strictEqual(e('promise').pinned, true);
            assert.ok(e('ribbon'), 'and what the job found is there');
            assert.strictEqual(after.ledger.scene.place, 'station');
            assert.strictEqual(after.canon.facts.length, 1);
            assert.deepStrictEqual([...after.timeline.map(x => x.id)], ['a', 'b']);
            assert.deepStrictEqual([after.timeline[0].text, after.timeline[0].pinned, after.timeline[0].funNo.length], ['Rewritten by hand.', true, 1]);
            assert.strictEqual(after.events[0].text, 'Rin bakes rye bread.');
            assert.strictEqual(after.hooks.length, 1);
            assert.strictEqual(after.cast[0].quotes.length, 1);
            assert.deepStrictEqual([...after.cast[0].growth.map(g => g.text)].sort(), ['laughs more', 'trusts Haru']);
            assert.strictEqual(after.checkOk.length, 1);
            assert.strictEqual(after.cursor, 29);
        }
    },
    'what the user deleted meanwhile stays deleted': async () => {
        const { o, run } = job();
        o.m.ledger.entries.splice(1, 1);
        o.m.events = [];
        const { after } = await run(true);
        assert.deepStrictEqual([...after.ledger.entries.map(x => x.key)], ['recipe', 'ribbon']);
        assert.strictEqual(after.events.length, 0);
    },
    'nothing changed: the result goes in as it is': async () => {
        const { o, run, result } = job();
        const { after } = await run(true);
        assert.strictEqual(o.asked.length, 0);
        for (const k of ['timeline', 'events', 'cast', 'hooks']) assert.deepStrictEqual(plain(after[k]), plain(result.memory[k]), k);
        assert.deepStrictEqual(plain(after.ledger.entries), plain(result.memory.ledger.entries));
    },
    'a note both sides wrote is there once, the newer state': async () => {
        const { o, run } = job();
        o.m.ledger.entries.push(entry('ribbon', 'Rin found the ribbon.', { id: 'other', updatedAt: 44 }));
        const { after } = await run(true);
        const list = after.ledger.entries.filter(x => x.key === 'ribbon');
        assert.deepStrictEqual([...list.map(x => x.value)], ['Rin found the ribbon.']);
    },
    'a memo that read further is not closed by the older stretch': async () => {
        const { o, run } = job({ work: d => Object.assign(d.ledger.entries[1], { status: 'closed', updatedAt: 22 }) });
        Object.assign(o.m.ledger.entries[1], { value: 'The oven broke again.', updatedAt: 44 });
        const { after } = await run(true);
        const e = after.ledger.entries.find(x => x.key === 'oven');
        assert.deepStrictEqual([e.value, e.status], ['The oven broke again.', 'open']);
    },
    'an edited note the job tidied away comes back': async () => {
        const { o, run } = job({ work: d => { d.archive.push({ id: 'e-oven', kind: 'ledger', text: 'old' }); d.ledger.entries = d.ledger.entries.filter(x => x.key !== 'oven'); } });
        o.m.ledger.entries[1].value = 'The oven is red.';
        const { after } = await run(true);
        assert.strictEqual(after.ledger.entries.find(x => x.key === 'oven').value, 'The oven is red.');
        assert.ok(!after.archive.some(a => a.id === 'e-oven'));
    },
    'an edited summary that was folded into a chapter is asked about': async () => {
        const fold = { work: d => { d.timeline = [node('ch', 0, 29, { tier: 'chapter' })]; } };
        const closed = job(fold);
        closed.o.m.timeline[0].text = 'Rewritten by hand.';
        assert.strictEqual((await closed.run(false)).done, 'edited', 'a closed chat waits until it is opened');
        const open = job(fold);
        open.o.m.timeline[0].text = 'Rewritten by hand.';
        open.o.m.ledger.entries[1].value = 'The oven is red.';
        const { after } = await open.run(true);
        assert.strictEqual(open.o.asked.length, 1);
        assert.strictEqual(after.ledger.entries.find(x => x.key === 'oven').value, 'The oven is red.', 'the other edits stay');
    },
    'a rewound memory is asked about': async () => {
        const { o, run } = job();
        Object.assign(o.m, { cursor: -1, timeline: [], hiddenRanges: [] });
        await run(true);
        assert.strictEqual(o.asked.length, 1);
    },
    'the story so far: an edit and a new part both stay, in order': async () => {
        const part = (id, from, to, text) => ({ id, from, to, text });
        const { o, run } = job({
            start: m => { m.saga = { text: 'Old start.', coversTo: 4, parts: [part('p1', 0, 4, 'Old start.')] }; },
            work: d => { d.saga = { text: 'Old start.\n\nThen the fair.', coversTo: 9, parts: [part('p1', 0, 4, 'Old start.'), part('p2', 5, 9, 'Then the fair.')] }; },
        });
        o.m.saga.text = 'New start.';
        const { after } = await run(true);
        assert.strictEqual(after.saga.text, 'New start.\n\nThen the fair.');
    },
    'a speaker or a hand-hidden message that changed is asked about, our own hiding is not': async () => {
        for (const [change, times] of [[x => { x.is_user = !x.is_user; }, 1], [x => { x.name = 'Miru'; }, 1], [x => { x.is_system = true; }, 1], [x => { x.is_system = true; x.extra = { lm_hidden: true }; }, 0]]) {
            const { o, run } = job();
            change(o.chat[15]);
            await run(true);
            assert.strictEqual(o.asked.length, times);
        }
        const early = job();
        early.o.chat[3].name = 'Miru';
        await early.run(true);
        assert.strictEqual(early.o.asked.length, 0, 'not part of what this job read');
    },
    'a message edited while the question is open stops the result': async () => {
        const { o, run } = job();
        o.chat[15].name = 'Miru';
        o.h.context.Popup.show.confirm = async () => { o.chat[12].mes = 'Something else.'; return true; };
        const { done, after } = await run(true);
        assert.strictEqual(done, false);
        assert.strictEqual(after.cursor, 9);
    },
    'accepted warnings survive an undo': async () => {
        const o = setup();
        const [a, b] = [{ quote: 'q1', evidence: 'e1', problem: 'p1' }, { quote: 'q2', evidence: 'e2', problem: 'p2' }];
        o.T.acceptIssue(o.m, a);
        o.T.pushHistory(o.m, 'step');
        o.T.acceptIssue(o.m, b);
        await o.T.runUndo();
        assert.strictEqual(o.T.getMemory(false).checkOk.length, 2);
    },
    'events, hooks or learned people alone are a memory, card notes are not': () => {
        const { T } = setup();
        const with_ = (x) => T.hasContent({ ...T.emptyMemory(), ...x });
        assert.ok(with_({ events: [{ id: 'v', text: 'x' }] }));
        assert.ok(with_({ hooks: [{ id: 'h', text: 'x' }] }));
        assert.ok(with_({ cast: [{ name: 'Rin', quotes: [], growth: [{ text: 'braver', at: 3 }] }] }));
        assert.ok(with_({ cast: [{ name: 'Rin', quotes: [{ text: 'Hello there.', at: 3 }], growth: [] }] }));
        assert.ok(!with_({ cast: [{ name: 'Rin', core: 'calm', speech: 'short', quotes: [{ text: 'From the card.', at: -1 }], growth: [] }] }));
        assert.ok(!with_({}));
        assert.ok(!T.hasContent(null));
    },
    'a hand-off goes only into the chat it was asked for in': async () => {
        const o = setup({ n: 2, slow: true });
        o.h.context.characters = [{ avatar: 'A' }, { avatar: 'B' }];
        o.h.context.characterId = 0;
        o.db.set(o.T.handoffKey(), { at: 1, chatId: 'before', name: 'Rin', memory: { ...plain(o.T.emptyMemory()), saga: { text: 'Story of A.' } }, offered: [] });
        for (const go of ['loadHandoff', 'offerHandoff']) {
            o.h.state.chatId = 'c'; o.h.context.characterId = 0;
            const p = o.T[go]();
            o.h.state.chatId = 'B'; o.h.context.characterId = 1; o.h.context.chatMetadata = {};
            await p;
            assert.strictEqual(o.T.getMemory(true).saga.text, '', go);
        }
        o.h.state.chatId = 'c'; o.h.context.characterId = 0; o.h.context.chatMetadata = {};
        assert.deepStrictEqual(o.db.get(o.T.handoffKey()).offered, [], 'a question that was not shown is asked again');
        await Promise.all([o.T.offerHandoff(), o.T.offerHandoff()]);
        assert.strictEqual(o.asked.length, 1, 'once');
        assert.strictEqual(o.T.getMemory(true).saga.text, 'Story of A.');
        assert.deepStrictEqual(o.db.get(o.T.handoffKey()).offered, ['c']);
    },
    'two backups at once both stay, and so does a keep mark': async () => {
        const o = setup({ slow: true });
        assert.deepStrictEqual(await Promise.all([o.T.saveBackup('one'), o.T.saveBackup('two', { keep: true })]), [true, 'kept']);
        const list = () => o.db.get(o.T.backupKey('c'));
        assert.deepStrictEqual(list().map(x => x.label), ['one', 'two']);
        await Promise.all([o.T.setBackupKeep(list()[0].at, true, 'c'), o.T.saveBackup('three')]);
        assert.deepStrictEqual(list().map(x => [x.label, !!x.keep]), [['one', true], ['two', true], ['three', false]]);
    },
    'a failed save does not block the next backup': async () => {
        const o = setup();
        const lf = o.h.sandbox.SillyTavern.libs.localforage;
        const set = lf.setItem;
        lf.setItem = async () => { throw new Error('full'); };
        await assert.rejects(o.T.saveBackup('one'));
        lf.setItem = set;
        assert.strictEqual(await o.T.saveBackup('two'), true);
    },
    'a branch gets no backup that knows what happens later': async () => {
        const o = setup({ n: 4, chatId: 'branch' });
        o.h.context.chatMetadata.lm_home = 'parent';
        const mem = (x) => ({ ...plain(o.T.emptyMemory()), cursor: 1, ...x });
        o.db.set(o.T.backupKey('parent'), [
            { at: 1, label: 'fits', data: mem({ memoAt: 3, events: [{ from: 2, to: 2, text: 'x' }] }) },
            { at: 2, label: 'memo', data: mem({ memoAt: 10 }) },
            { at: 3, label: 'event', data: mem({ events: [{ from: 10, to: 10, text: 'x' }] }) },
            { at: 4, label: 'note', data: mem({ ledger: { scene: {}, entries: [entry('oven', 'x', { updatedAt: 9 })] } }) },
            { at: 5, label: 'person', data: mem({ cast: [{ name: 'Rin', quotes: [], growth: [{ text: 'x', at: 9 }] }] }) },
        ]);
        await o.T.followChatName();
        assert.deepStrictEqual(o.db.get(o.T.backupKey('branch')).map(b => b.label), ['fits']);
    },
    'merging: only what was picked comes along': () => {
        const { T } = setup();
        const src = { ...plain(T.emptyMemory()), hooks: [{ id: 'h', text: 'Who left the key?' }] };
        src.frame.work = 'Another work';
        const a = plain(T.emptyMemory());
        T.mergeMemory(a, src, { parts: ['hooks'] });
        assert.strictEqual(a.frame.work, '');
        assert.strictEqual(a.hooks.length, 1);
        T.mergeMemory(a, src, { parts: ['story'] });
        assert.strictEqual(a.frame.work, 'Another work');
    },
    'merging the same story twice adds it once, a longer one replaces it': () => {
        const { T } = setup();
        const src = plain(T.emptyMemory());
        const a = plain(T.emptyMemory());
        src.saga.text = 'Rin opens a bakery.';
        T.mergeMemory(a, src, { label: 'x' });
        assert.strictEqual(T.mergeMemory(a, src, { label: 'x' }).nodes, 0);
        src.saga.text += ' Haru joins the chess club.';
        assert.strictEqual(T.mergeMemory(a, src, { label: 'x' }).nodes, 1);
        assert.deepStrictEqual([...a.timeline.map(n => n.text)], [src.saga.text]);
        a.timeline[0].text = 'My own words.';
        src.saga.text += ' It rains.';
        T.mergeMemory(a, src, { label: 'x' });
        assert.strictEqual(a.timeline.length, 2, 'what the user rewrote is left alone');
    },
    'merging: doubles inside one file, and two items under one id': () => {
        const { T } = setup();
        const src = plain(T.emptyMemory());
        src.timeline = [node('X', 0, 1), node('X', 0, 1), node('X', 2, 3, { text: 'Another scene.' })];
        src.events = [{ id: 'V', from: 1, to: 1, text: 'one' }, { id: 'V', from: 1, to: 1, text: 'one' }];
        const a = plain(T.emptyMemory());
        T.mergeMemory(a, src);
        assert.deepStrictEqual([...a.timeline.map(n => n.text)], ['Text of X.', 'Another scene.']);
        assert.strictEqual(new Set(a.timeline.map(n => n.id)).size, 2);
        assert.strictEqual(a.events.length, 1);
    },
    'merging a damaged file does not stop': () => {
        const { T } = setup();
        const bad = { timeline: [null, 'x', node('a', 0, 1)], events: [null], hooks: [null], archive: [null], shifts: [null], ledger: { entries: [null, entry('oven', 'green', { trail: [null] })] },
            cast: [null, { name: 'Rin', quotes: [null, 'x'], growth: [null], calls: [null] }], wiki: { pages: [null] }, saga: { text: null, parts: [null] } };
        const a = plain(T.emptyMemory());
        T.mergeMemory(a, bad);
        assert.deepStrictEqual([a.timeline.length, a.ledger.entries.length, a.cast.length], [1, 1, 1]);
        T.mergeMemory(a, bad);
        T.carryOver(T.normalizeMemory(bad));
    },
    'merging a person: order, forms of address, other names, honest count': () => {
        const { T } = setup();
        const person = (x) => ({ ...plain(T.emptyCastMember('Rin')), ...x });
        const a = plain(T.emptyMemory());
        const b = plain(T.emptyMemory());
        a.cast = [person({ growth: [{ text: 'third', at: 5 }], quotes: [{ text: 'New line here.', at: 5 }], calls: [{ to: 'Haru', term: 'chief', last: 5 }] })];
        b.cast = [person({ growth: [{ text: 'first' }, { text: 'second' }], quotes: [{ text: 'Old line here.', at: 3 }], calls: [{ to: 'Haru', term: 'chief', last: 1 }, { to: 'Miru', term: 'kid', last: 2 }], aliases: ['Rinny'] })];
        assert.strictEqual(T.mergeMemory(a, b).cast, 1);
        const rin = a.cast[0];
        assert.deepStrictEqual([...rin.growth.map(g => g.text)], ['first', 'second', 'third']);
        assert.deepStrictEqual([...rin.quotes.map(q => q.text)], ['Old line here.', 'New line here.']);
        assert.deepStrictEqual([...rin.calls.map(c => c.term)].sort(), ['chief', 'kid']);
        assert.deepStrictEqual([...rin.aliases], ['Rinny']);
        assert.strictEqual(T.mergeMemory(a, b).cast, 0, 'nothing new the second time');
    },
    'a preset leaves nothing of the one before, and keeps what the user set': () => {
        const { T } = setup();
        const s = T.getSettings();
        for (const x of ['user', 'light', 'stable']) T.applyPreset(x);
        assert.deepStrictEqual([s.systemAsUser, s.recallTopK, s.recallTokenBudget], [false, T.defaultSettings.recallTopK, T.defaultSettings.recallTokenBudget]);
        s.recallTokenBudget = 3000;
        T.applyPreset('light');
        assert.strictEqual(s.recallTokenBudget, 800);
        T.applyPreset('light');
        T.applyPreset('recent');
        assert.strictEqual(s.recallTokenBudget, 3000, 'the user\'s own value comes back');
        T.applyPreset('light');
        s.recallTokenBudget = 1000;
        T.applyPreset('stable');
        assert.strictEqual(s.recallTokenBudget, 1000, 'changed after the preset: left alone');
    },
    'scripts hear of a change with the chat it was saved in, and only if it was saved': async () => {
        const o = setup();
        const changed = () => o.events.filter(x => x[0] === 'elephant:memoryChanged').map(x => x[1]);
        await o.T.persistChat();
        o.h.state.chatId = 'next';
        await later(450);
        assert.deepStrictEqual(changed(), ['c']);
        await o.T.persistChat();
        o.h.state.chatId = 'c';
        await o.T.persistChat();
        await later(450);
        assert.deepStrictEqual(changed(), ['c', 'next', 'c'], 'two chats in a row: both are told');
        o.h.context.saveMetadata = async () => { throw new Error('no'); };
        await assert.rejects(o.T.persistChat());
        await later(450);
        assert.strictEqual(changed().length, 3);
    },
    'a must-remember note and a merge are told too': async () => {
        const o = setup();
        await o.T.saveMustRemember('Never sell the shop.');
        await later(450);
        assert.strictEqual(o.events.length, 1);
        await o.T.runMerge({ ...plain(o.T.emptyMemory()), hooks: [{ id: 'h', text: 'Who left the key?' }] }, 'x', ['hooks']);
        await later(450);
        assert.strictEqual(o.events.length, 2);
    },
};

(async () => {
    let failed = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (err) { failed++; console.log(`FAIL ${name}\n  ${err.stack.split('\n').slice(0, 9).join('\n  ')}`); }
    }
    if (failed) { console.log(`${failed} failed`); process.exit(1); }
    console.log('v2836 ok');
})();
