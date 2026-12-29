'use strict';
// v2.8.32: messages deleted or chats switched while a job is still running, and what was lost then.
const assert = require('assert');
const { load, makeChat, until } = require('./harness');

const NAMES = `({ getSettings, getMemory, emptyMemory, emptyCastMember, applyLedgerOps, ledgerSnapshot, recordLiveTurn, onMessageDeleted, stampPositions, tagMessages,
    runCompress, runFillGaps, resummarizeNode, stepChapter, stepSaga, condenseSaga, condenseLedger, afterTurn, runFixJob, saveBackup, setBackupKeep, backupKey,
    saveMustRemember, applyBackgroundResult, writeResultToChat, memoryFingerprint, messageHashes, bgSave, castBaseline: typeof castBaseline === 'function' ? castBaseline : null, refreshRecall })`;
const EPISODE = `<episode>\ntitle: Dough\nwhen: Monday\nimportance: 3\nkeywords: dough, oven\nsummary: Rin kneads the dough while the oven warms up.\n</episode>\n<ledger>[]</ledger>\n<hooks>[]</hooks>`;

function setup({ n = 40, settings = {}, chat = makeChat(n, i => `Bakery line number ${i}.`) } = {}) {
    const h = load({ chat, globals: { performance } });
    const db = new Map();
    const lf = { getItem: async k => structuredClone(db.get(k) ?? null), setItem: async (k, v) => { db.set(k, structuredClone(v)); }, removeItem: async k => { db.delete(k); } };
    h.sandbox.SillyTavern.libs.localforage = lf;
    const T = h.get(NAMES);
    Object.assign(T.getSettings(), { vectorEnabled: false, verifyMode: 'off', keepRecent: 10, batchMessages: 10, autoBackupEvery: 0, autoCompact: false, canonEnabled: false, checkContradictions: false, liveStateUpdate: false, ...settings });
    const m = T.getMemory(true);
    Object.assign(m, { tagVersion: 1, eventRangesFixed: 1 });
    return { chat, h, T, m, db, lf };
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
const drop = async (o, at, n) => { o.chat.splice(at, n); await o.T.onMessageDeleted(); };
const entry = (o, key) => o.m.ledger.entries.find(e => e.key === key);
function memo(o, at, ops) {
    const from = o.m.memoAt ?? -1;
    const before = o.T.ledgerSnapshot(o.m, ops);
    o.T.applyLedgerOps(o.m, ops, at);
    o.T.recordLiveTurn(o.m, o.chat[at], at, ops, before, null, from);
    o.m.memoAt = at;
}
const set = (value, key = 'cake order') => ({ op: 'set', cat: 'thread', key, value });

const tests = {
    'what a deleted reply told does not come back with the next deletion': async () => {
        const o = setup({ n: 30 });
        o.T.applyLedgerOps(o.m, [set('Due on Friday')], 5);
        o.m.ledger.scene = { time: 'noon', place: 'bakery', present: 'Rin', mood: '', at: 5 };
        memo(o, 11, [set('Cancelled by phone'), { op: 'scene', place: 'phone booth' }]);
        memo(o, 13, [set('Moved to Sunday'), { op: 'scene', place: 'market' }]);
        const last = o.chat[13];
        await drop(o, 11, 1);
        assert.strictEqual(entry(o, 'cake order').value, 'Moved to Sunday', 'the reply that stays is kept');
        await drop(o, o.chat.indexOf(last), 1);
        assert.strictEqual(entry(o, 'cake order').value, 'Due on Friday');
        assert.strictEqual(o.m.ledger.scene.place, 'bakery');
    },
    'the same for an entry the first deleted reply brought in, through two removed ones': async () => {
        const o = setup({ n: 30 });
        memo(o, 11, [set('One', 'chess club')]);
        memo(o, 13, [set('Two', 'chess club')]);
        memo(o, 15, [set('Three', 'chess club')]);
        const last = o.chat[15];
        const middle = o.chat[13];
        await drop(o, 11, 1);
        await drop(o, o.chat.indexOf(middle), 1);
        assert.strictEqual(entry(o, 'chess club').value, 'Three');
        await drop(o, o.chat.indexOf(last), 1);
        assert.ok(!entry(o, 'chess club'), 'nobody left in the chat ever said it');
    },
    'a message deleted while a compress waits for the model does not shift the summary': async () => {
        const o = setup({ n: 40 });
        o.h.state.reply = EPISODE;
        o.h.state.delay = 60;
        const inside = o.chat[9];
        const after = o.chat[10];
        const run = o.T.runCompress({ auto: true });
        await until(() => o.h.state.calls.length);
        await drop(o, 3, 1);
        await run;
        if (o.m.timeline.length) {
            assert.strictEqual(o.m.timeline[0].to, o.chat.indexOf(inside));
        } else assert.ok(!inside.extra.lm_owner);
        assert.ok(!after.extra.lm_owner && !after.is_system, 'a message the model never saw is not hidden');
        // The next try works as usual.
        o.h.state.delay = 0;
        await o.T.runCompress({ auto: true });
        assert.strictEqual(o.m.timeline.length, 1);
        assert.strictEqual(o.m.cursor, 9);
    },
    'deleting only the newest message lets the compress finish': async () => {
        const o = setup({ n: 40 });
        o.h.state.reply = EPISODE;
        o.h.state.delay = 60;
        const run = o.T.runCompress({ auto: true });
        await until(() => o.h.state.calls.length);
        await drop(o, 39, 1);
        await run;
        assert.strictEqual(o.m.cursor, 9);
    },
    'the same while a gap is filled and while one memory is summarized again': async () => {
        for (const kind of ['gap', 'again']) {
            const o = setup({ n: 50 });
            own(o, kind === 'gap' ? [node('a', 0, 9), node('c', 20, 29)] : [node('a', 0, 9), node('b', 10, 19), node('c', 20, 29)]);
            const first = o.chat[20];
            o.h.state.reply = EPISODE;
            o.h.state.delay = 60;
            const run = kind === 'gap' ? o.T.runFillGaps({ asked: true }) : o.T.resummarizeNode('b');
            await until(() => o.h.state.calls.length);
            await drop(o, 2, 3);
            await run;
            assert.strictEqual(first.extra.lm_owner, 'c', `${kind}: the next memory keeps its messages`);
            const b = o.m.timeline.find(x => x.id === 'b');
            if (b) assert.deepStrictEqual([b.from, b.to], [7, 16], kind);
            assert.ok(o.m.timeline.every(x => x.to < o.chat.length));
        }
    },
    'a chapter is not made of memories whose messages were deleted meanwhile': async () => {
        const o = setup({ n: 60, settings: { chapterSize: 2, protectRecent: 1, maxEpisodes: 1 } });
        own(o, [node('a', 0, 9), node('b', 10, 19), node('c', 20, 29)]);
        o.h.state.reply = '<chapter>\ntitle: Opening days\nkeywords: bakery\nsummary:\nThe bakery opens and the first cakes are sold.\n</chapter>';
        o.h.state.delay = 60;
        const run = o.T.stepChapter(o.m, true).catch(() => false);
        await until(() => o.h.state.calls.length);
        await drop(o, 0, 20);
        await run;
        assert.deepStrictEqual([...o.m.timeline.map(x => x.id)], ['c']);
    },
    'the story so far does not come back after its messages were deleted meanwhile': async () => {
        const o = setup({ n: 60, settings: { sagaMaxWords: 300 } });
        const text = 'The bakery opened and Rin baked every day of that week. '.repeat(200).trim();
        o.m.saga = { text, coversTo: 9, parts: [{ id: 'p', from: -1, to: 9, text }] };
        for (let i = 0; i <= 9; i++) { Object.assign(o.chat[i].extra, { lm_owner: '__saga__', lm_hidden: true }); o.chat[i].is_system = true; }
        const { SAGA_OWNER } = o.h.get('({ SAGA_OWNER })');
        for (let i = 0; i <= 9; i++) o.chat[i].extra.lm_owner = SAGA_OWNER;
        o.m.cursor = 9;
        o.T.stampPositions(o.chat);
        o.h.state.reply = '<part>The bakery opened.</part>';
        o.h.state.delay = 60;
        const run = o.T.condenseSaga(o.m, 400).catch(() => false);
        await until(() => o.h.state.calls.length);
        await drop(o, 0, 10);
        assert.strictEqual(o.m.saga.text, '');
        await run;
        assert.strictEqual(o.m.saga.text, '');
    },
    'stopping while the story so far is shortened is not a failed try': async () => {
        const o = setup();
        const text = 'The bakery opened and Rin baked every day of that week. '.repeat(200).trim();
        o.m.saga = { text, coversTo: 9, parts: [{ id: 'p', from: -1, to: 9, text }] };
        o.h.state.fail = new Error('aborted');
        await assert.rejects(() => o.T.condenseSaga(o.m, 400), /aborted/);
        assert.ok(!o.m.sagaCondenseFailed);
    },
    'a fact noted while long facts are shortened keeps the new wording': async () => {
        const o = setup();
        const long = 'The oven in the back room is old, needs coal twice a day, and only Rin knows how to light it without smoke. '.repeat(4).trim();
        o.T.applyLedgerOps(o.m, [{ op: 'set', cat: 'item', key: 'oven', value: long, importance: 3 }], 5);
        const id = entry(o, 'oven').id;
        o.h.state.reply = `<entry id="${id}">Old coal oven.</entry>`;
        o.h.state.delay = 60;
        const run = o.T.condenseLedger(o.m, 1);
        await until(() => o.h.state.calls.length);
        o.T.applyLedgerOps(o.m, [{ op: 'set', cat: 'item', key: 'oven', value: 'Sold; a new electric oven stands in its place.' }], 20);
        await run;
        assert.strictEqual(entry(o, 'oven').value, 'Sold; a new electric oven stands in its place.');
    },
    'a reply that came during any job is looked at when that job ends': async () => {
        const o = setup({ n: 30, settings: { liveStateUpdate: true, liveEvery: 1 } });
        o.m.cursor = 9;
        o.h.state.reply = `<ledger>${JSON.stringify([set('Ready to pick up')])}</ledger>`;
        await o.T.runFixJob('test', async () => { await o.T.afterTurn(29); return true; });
        await until(() => entry(o, 'cake order'), 1000);
        assert.strictEqual(entry(o, 'cake order')?.value, 'Ready to pick up');
    },
    'a late look at an older reply does not write over newer notes': async () => {
        const o = setup({ n: 30, settings: { liveStateUpdate: true, liveEvery: 1, checkContradictions: true, checkDoubleCheck: false } });
        o.m.cursor = 9;
        memo(o, 29, [set('Eaten at the party')]);
        o.h.state.reply = `<issues>[]</issues>\n<ledger>${JSON.stringify([set('Still in the oven')])}</ledger>`;
        await o.T.afterTurn(25);
        assert.strictEqual(entry(o, 'cake order').value, 'Eaten at the party');
        assert.ok(o.chat[25].extra.lm_check, 'the check itself still ran');
    },
    'a backup is stored under the chat it was made in': async () => {
        const o = setup();
        own(o, [node('a', 0, 9)]);
        const keyA = o.T.backupKey('c');
        const keyB = o.T.backupKey('d');
        o.db.set(keyA, [{ at: 1, label: 'A1', data: {} }]);
        o.db.set(keyB, [{ at: 2, label: 'B1', data: {} }]);
        const get = o.lf.getItem;
        o.lf.getItem = async (k) => { const v = await get(k); o.h.state.chatId = 'd'; return v; };
        await o.T.saveBackup('new');
        assert.deepStrictEqual(o.db.get(keyB).map(b => b.label), ['B1'], 'the other chat keeps its own backups');
        assert.deepStrictEqual(o.db.get(keyA).map(b => b.label), ['A1', 'new']);
        o.h.state.chatId = 'c';
        await o.T.setBackupKeep(1, true);
        assert.deepStrictEqual(o.db.get(keyB).map(b => b.label), ['B1']);
        assert.strictEqual(o.db.get(keyA)[0].keep, true);
    },
    'a memo that is already there does not cost an undo step': async () => {
        const o = setup({ settings: { maxUndo: 3 } });
        for (const x of ['one', 'two', 'three']) await o.T.saveMustRemember(`Remember ${x}`);
        const labels = o.m.history.map(x => x.at + x.label);
        assert.strictEqual(o.m.history.length, 3);
        await o.T.saveMustRemember('Remember two');
        assert.deepStrictEqual(o.m.history.map(x => x.at + x.label), labels);
    },
    'what the user changed while a background compress ran is kept': async () => {
        for (const open of [true, false]) {
            const o = setup({ n: 50 });
            own(o, [node('a', 0, 9)]);
            o.m.frame.notes = 'old note';
            const member = (name, extra) => ({ ...o.T.emptyCastMember(name), id: `id-${name}`, ...extra });
            o.m.cast = [member('Rin', { core: 'calm', speech: 'short' }), member('Sora', { core: 'loud' })];
            o.m.ledger.scene = { time: 'noon', place: 'bakery', present: 'Rin', mood: '', at: 9 };
            const data = JSON.parse(JSON.stringify(o.m));
            data.cursor = 29;
            data.timeline.push(node('b', 10, 29));
            data.hiddenRanges = [[0, 29]];
            data.ledger.scene = { time: 'evening', place: 'market', present: 'Rin', mood: '', at: 29 };
            data.cast[0].growth = [{ text: 'more open', at: 25 }];
            const result = { chatId: 'c', label: 'Rin', at: 1, baseCursor: 9, baseFp: o.T.memoryFingerprint(o.m), baseCast: o.T.castBaseline?.(o.m), hashes: o.T.messageHashes(o.chat, 29), memory: data };
            // meanwhile
            const cur = o.m;
            cur.frame.notes = 'new note';
            cur.wiki = { updatedAt: 5, pages: [{ id: 'w', type: 'place', title: 'Bakery', aliases: [], summary: 'A shop.', details: '', status: '', relations: [] }] };
            cur.qna = [{ q: 'Where?', a: 'There.', at: 1, sources: [] }];
            cur.cast[0].core = 'calm but stubborn';
            cur.cast.splice(1, 1);
            cur.cast.push(member('Miru', { core: 'new here' }));
            cur.ledger.scene = { time: 'midnight', place: 'station', present: 'Rin', mood: '', at: 45 };
            let after;
            if (open) {
                await o.T.bgSave(result);
                assert.strictEqual(await o.T.applyBackgroundResult(), true);
                after = o.T.getMemory(false);
            } else {
                const file = [{ chat_metadata: { long_memory: JSON.parse(JSON.stringify(cur)) } }, ...structuredClone(o.chat)];
                o.h.sandbox.fetch = async (url, opts) => { if (/save$/.test(url)) after = JSON.parse(opts.body).chat[0].chat_metadata.long_memory; return { ok: true, json: async () => structuredClone(file) }; };
                assert.strictEqual(await o.T.writeResultToChat({ ...result, chatId: 'x', ref: { chatId: 'x', avatar: 'r.png', chName: 'Rin' } }), 'ok');
                // The next stretch of the same job: its newer findings and the user's words both stay.
                const file2 = [{ chat_metadata: { long_memory: structuredClone(after) } }, ...structuredClone(o.chat)];
                o.h.sandbox.fetch = async (url, opts) => { if (/save$/.test(url)) after = JSON.parse(opts.body).chat[0].chat_metadata.long_memory; return { ok: true, json: async () => structuredClone(file2) }; };
                const next = structuredClone(data);
                next.cursor = 35;
                next.cast[0].calls = [{ to: 'Me', term: 'boss', first: 31, last: 31 }];
                const r2 = { ...result, chatId: 'x', ref: { chatId: 'x', avatar: 'r.png', chName: 'Rin' }, lastFp: o.T.memoryFingerprint(data), baseCast: o.T.castBaseline(data), hashes: o.T.messageHashes(o.chat, 35), memory: next };
                assert.strictEqual(await o.T.writeResultToChat(r2), 'ok');
                assert.strictEqual(after.cast.find(x => x.name === 'Rin').calls.length, 1);
                after.cursor = 29;
            }
            assert.strictEqual(after.cursor, 29);
            assert.strictEqual(after.timeline.length, 2);
            assert.strictEqual(after.frame.notes, 'new note');
            assert.strictEqual(after.wiki.pages.length, 1);
            assert.strictEqual(after.qna.length, 1);
            assert.strictEqual(after.ledger.scene.place, 'station');
            const rin = after.cast.find(x => x.name === 'Rin');
            assert.strictEqual(rin.core, 'calm but stubborn');
            assert.strictEqual(rin.growth.length, 1, 'what the job learned stays too');
            assert.deepStrictEqual([...after.cast.map(x => x.name)], ['Rin', 'Miru']);
        }
    },
    'an older stretch does not put the old state back over a newer note': async () => {
        const o = setup({ n: 30 });
        memo(o, 25, [set('Picked up')]);
        o.T.applyLedgerOps(o.m, [set('Still in the oven'), { op: 'close', cat: 'thread', key: 'cake order' }, set('Meets on Tuesdays', 'chess club')], 9);
        assert.strictEqual(entry(o, 'cake order').value, 'Picked up');
        assert.strictEqual(entry(o, 'cake order').status, 'open');
        assert.strictEqual(entry(o, 'chess club').value, 'Meets on Tuesdays', 'what only the older stretch tells is added');
        o.T.applyLedgerOps(o.m, [set('Eaten')], 27);
        assert.strictEqual(entry(o, 'cake order').value, 'Eaten');
    },
    'undo after a deletion does not bring back what the deleted reply told': async () => {
        const o = setup({ n: 30 });
        o.T.applyLedgerOps(o.m, [set('Due on Friday')], 5);
        memo(o, 29, [set('Cancelled by phone')]);
        await o.T.saveMustRemember('The shop closes at six');
        await drop(o, 29, 1);
        assert.strictEqual(entry(o, 'cake order').value, 'Due on Friday');
        await o.h.get('({ runUndo })').runUndo();
        o.m = o.T.getMemory(false);
        assert.ok(!o.m.ledger.entries.some(e => e.cat === 'note'), 'the undo itself worked');
        assert.strictEqual(entry(o, 'cake order').value, 'Due on Friday');
        assert.ok(o.m.ledger.entries.every(e => (e.updatedAt ?? -1) < o.chat.length));
    },
    'sorting quick-reply messages marks the messages that were shown': async () => {
        for (const kind of ['deleted', 'switched']) {
            const o = setup({ n: 20 });
            const shown = o.chat[10];
            shown.extra.model = 'slash command';
            const neighbour = o.chat[11];
            const row = { dataset: { i: '10' }, querySelector: () => ({ value: 'aside' }) };
            o.h.sandbox.document.createElement = () => ({ innerHTML: '', firstElementChild: { classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} }, dataset: {}, setAttribute() {} }, querySelectorAll: () => [row] });
            o.h.context.POPUP_TYPE = { CONFIRM: 1 };
            o.h.context.POPUP_RESULT = { AFFIRMATIVE: 1 };
            o.h.context.Popup = class { async show() { if (kind === 'deleted') o.chat.splice(3, 1); else o.h.state.chatId = 'other'; return 1; } };
            await o.h.get('({ openQrSorter })').openQrSorter();
            assert.ok(!neighbour.extra.lm_qr, 'the message that moved into its place is left alone');
            assert.strictEqual(shown.extra.lm_qr, kind === 'deleted' ? 'aside' : undefined);
        }
    },
    'undo does not tie an old summary to messages written after a deletion at the end': async () => {
        for (const all of [false, true]) {
            const o = setup({ n: 30, settings: { liveStateUpdate: false } });
            own(o, all ? [node('b', 0, 19)] : [node('a', 0, 9), node('b', 10, 19)]);
            await o.T.saveMustRemember('The shop closes at six');
            await drop(o, all ? 0 : 14, 30);
            const fresh = [];
            for (let i = 0; i < 12; i++) { const x = { is_user: i % 2 === 0, name: i % 2 ? 'Rin' : 'Me', mes: `Another evening ${i}.`, is_system: false, extra: {} }; fresh.push(x); o.chat.push(x); }
            // One step more when the deletion itself put the last summary away.
            for (let i = 0; i < 3 && o.m.ledger.entries.some(e => e.cat === 'note'); i++) await o.h.get('({ runUndo })').runUndo();
            assert.ok(!o.m.ledger.entries.some(e => e.cat === 'note'), 'undone');
            assert.ok(fresh.every(x => !x.is_system && !x.extra.lm_owner), 'nothing unread is hidden');
            assert.strictEqual(o.m.cursor, all ? -1 : 13);
            if (!all) assert.deepStrictEqual([o.m.timeline.at(-1).to, o.m.timeline.at(-1).stale], [13, true]);
        }
    },
    'recall that ends after the chat was switched is not put into the new chat': async () => {
        const o = setup({ n: 100, settings: { queryExpansion: true, recallMaxWaitMs: 2000, expansionTimeoutMs: 1000 } });
        // Seven episodes: events of the newest four are left out, their summaries say the same.
        own(o, ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) => node(id, i * 10, i * 10 + 9)));
        o.m.events.push({ id: 'ev', from: 4, to: 4, episodeId: 'a', text: 'Rin hid the silver whisk under the counter.', characters: ['Rin'], place: '', items: ['silver whisk'], keywords: ['silver whisk', 'counter'], when: '', importance: 4 });
        const talk = [{ is_user: true, name: 'Me', mes: 'Where is the silver whisk under the counter?', extra: {} }];
        o.h.state.reply = '<queries>silver whisk</queries>';
        assert.ok((await o.T.refreshRecall(talk)).includes('whisk'), 'found as usual');
        const key = Object.keys(o.h.prompts).find(k => /recall/i.test(k));
        o.h.prompts[key] = '';
        o.h.state.delay = 60;
        const run = o.T.refreshRecall([...talk, { is_user: true, name: 'Me', mes: 'The silver whisk?', extra: {} }]);
        await until(() => o.h.state.calls.length > 1);
        o.h.state.chatId = 'other';
        await run;
        assert.strictEqual(o.h.prompts[key], '');
    },
};

(async () => {
    let bad = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (err) { bad++; console.error(`FAIL ${name}: ${String(err?.stack || err).split('\n').slice(0, 7).join(' ')}`); }
    }
    if (bad) { console.error(`${bad} failed`); process.exit(1); }
    console.log('v2832 ok');
    process.exit(0);
})();
