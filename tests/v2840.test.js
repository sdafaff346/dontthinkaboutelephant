'use strict';
// v2.8.40: a message edited during a compress, switching off during the search, cutting the
// memory back, secrets and deadlines in the archive, broken files, chats with the same name,
// waiting picks, empty scenes, the recall budget, two tabs, settings files, the quick menu.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { load, makeChat, until } = require('./harness');
const NAMES = `({ getSettings, defaultSettings, getMemory, emptyMemory, emptyCastMember, runCompress, runUndo, pushHistory, setChatOff, planCut, cutMemoryAt, runCutMemory,
    applyLedgerOps, trimLedger, buildCorpus, hybridRecall, recallLine, buildWorldInfo, restoreMemory, hasContent, applyHandoff, saveBackup, backupKey, followChatName, memoryReach,
    togglePick, recallPicks, picksForTurn, notePicksUsed, withoutPicked, pickKey, isPicked, savePicks, recallReuseKey, secretsText, presentNames, parseEvents, parseJsonLenient,
    applyImportedSettings, cleanBundleValues, callModel, gradeEvalAnswers, memorySize, memoryShrank, RESET_PARTS, newId, stillSameChat, INJECT_PRESETS,
    syncVectors, writeResultToChat, messageHashes, applyBackgroundResult, bgSave })`;
const wait = (ms = 20) => new Promise(r => setTimeout(r, ms));
const plain = (x) => JSON.parse(JSON.stringify(x));

function open({ n = 30, db = new Map(), avatar = '', chatId = 'c', chat = makeChat(n, i => `Bakery line ${i}.`), ...rest } = {}) {
    const h = load({ chat, chatId, globals: { performance }, ...rest });
    const lf = { getItem: async k => structuredClone(db.get(k) ?? null), setItem: async (k, v) => { await wait(1); db.set(k, structuredClone(v)); }, removeItem: async k => { db.delete(k); } };
    h.sandbox.SillyTavern.libs.localforage = lf;
    if (avatar) Object.assign(h.context, { characterId: 0, characters: [{ avatar, name: 'Rin' }] });
    const T = h.get(NAMES);
    Object.assign(T.getSettings(), { vectorEnabled: false, verifyMode: 'off', autoBackupEvery: 0, autoCompress: false, canonEnabled: false, liveStateUpdate: false, autoCompact: false, queryExpansion: false });
    const m = T.getMemory(true);
    Object.assign(m, { tagVersion: 1, eventRangesFixed: 1, castSeeded: true });
    return { h, T, m, db, lf, c: h.context, s: T.getSettings() };
}
const entry = (o) => ({ id: `e${Math.random()}`, cat: 'fact', importance: 3, status: 'open', updatedAt: 1, pinned: false, knownBy: [], ...o });
const node = (id, from, to, text = `Rin baked bread ${from}.`) => ({ id, tier: 'episode', title: `E${id}`, text, from, to, msgCount: to - from + 1, importance: 3, keywords: [], when: '' });
const SUMMARY = '<episode>\nTitle: Bread\nRin baked a loaf for the fair.\n</episode>\n<ledger>[]</ledger>';

const tests = {
    // 1
    'a message edited, renamed or hidden during a compress is not summarized with its old text': async () => {
        const changes = { text: m => { m.mes = 'The oven is blue now.'; }, speaker: m => { m.name = 'Haru'; }, hidden: m => { m.is_system = true; } };
        for (const [what, change] of Object.entries(changes)) {
            const o = open({ n: 20 });
            Object.assign(o.s, { keepRecent: 10, batchMessages: 50 });
            let done = false;
            o.h.state.reply = () => { if (!done) { done = true; change(o.c.chat[3]); } return SUMMARY; };
            await o.T.runCompress({ auto: false }).catch(() => {});
            assert.ok(done, `${what}: asked`);
            assert.strictEqual(o.m.timeline.length, 0, what);
            assert.strictEqual(o.m.cursor, -1, what);
            assert.ok(!o.c.chat[3].extra.lm_hidden, what);
            if (what === 'text') {
                await o.T.runCompress({ auto: false });
                assert.ok(JSON.stringify(o.h.state.calls.at(-1)).includes('The oven is blue now.'));
                assert.strictEqual(o.m.timeline.length, 1);
            }
        }
    },
    'a later stretch edited before its turn is read again, not given up': async () => {
        const o = open({ n: 30 });
        Object.assign(o.s, { keepRecent: 10, batchMessages: 10, compressParallel: 1, sceneBreakCut: false });
        let k = 0;
        o.h.state.reply = () => { if (k++ === 0) o.c.chat[15].mes = 'The fair moved to Sunday.'; return SUMMARY; };
        await o.T.runCompress({ auto: false, all: true });
        assert.strictEqual(o.m.timeline.length, 2);
        assert.ok(JSON.stringify(o.h.state.calls.at(-1)).includes('moved to Sunday'));
    },
    // 2
    'switched off during the recall search: nothing goes in and a pick is not used up': async () => {
        for (const how of ['chat', 'all']) {
            const o = open();
            Object.assign(o.s, { queryExpansion: true, recallEnabled: true });
            o.m.events = [{ id: 'v1', text: 'Rin hid the recipe in the oven drawer.', from: 2, to: 2, importance: 4, characters: [], items: ['recipe'], keywords: ['recipe'] }];
            o.m.cursor = 9;
            o.T.togglePick({ kind: 'event', from: 2, to: 2, display: 'Rin hid the recipe in the oven drawer.', id: 'v1' });
            o.c.chat[28].mes = 'Where is the recipe?';
            o.h.state.delay = 60;
            o.h.state.reply = '["recipe"]';
            const turn = o.h.sandbox.longMemoryInterceptor(structuredClone(o.c.chat.slice(0, 29)), 0, null, 'normal');
            await wait(10);
            if (how === 'chat') await o.T.setChatOff(true); else o.s.enabled = false;
            await turn;
            assert.strictEqual(o.h.prompts.long_memory_recall || '', '', how);
            o.T.notePicksUsed(29, 'normal');
            assert.strictEqual(o.T.recallPicks().usedAt, null, how);
        }
    },
    // 3
    'cutting the memory takes the later scene, forms of address, personality part and picks along': async () => {
        const o = open({ n: 20 });
        o.m.timeline = [node('a', 0, 4), node('b', 5, 9)];
        o.m.cursor = 9;
        o.m.ledger.scene = { time: '', place: 'harbor', present: 'Rin', mood: '', at: 11 };
        o.T.pushHistory(o.m, 'later');
        o.m.ledger.scene = { time: '', place: 'market', present: 'Rin', mood: '', at: 12 };
        const rin = { ...o.T.emptyCastMember('Rin'), calls: [{ to: 'Me', term: 'chef', first: 1, last: 12, n: 3 }, { to: 'Me', term: 'captain', first: 8, last: 12, n: 1 }, { to: 'Me', term: 'boss', manual: true, first: -1, last: 0 }] };
        o.m.cast = [rin];
        o.m.follow = { mode: 'chat', from: 2, to: 8, notes: [{ name: 'Rin', text: 'Brisk and loud.', lines: [] }] };
        o.T.togglePick({ kind: 'raw', from: 2, to: 2, display: 'x' });
        o.T.togglePick({ kind: 'raw', from: 8, to: 8, display: 'y' });
        o.T.cutMemoryAt(o.m, 5);
        assert.notStrictEqual(o.m.ledger.scene.place, 'harbor');
        assert.notStrictEqual(o.m.ledger.scene.place, 'market');
        assert.deepStrictEqual(plain(o.m.cast[0].calls.map(c => c.term)), ['chef', 'boss']);
        assert.strictEqual(o.m.cast[0].calls[0].last, 4);
        assert.strictEqual(o.m.follow, null, 'the notes were read from messages that are cut');
        assert.deepStrictEqual(plain(o.T.recallPicks().items.map(x => x.from)), [2]);
    },
    'the newest state from before the cut is taken, whichever step holds it': async () => {
        const o = open({ n: 20 });
        o.m.timeline = [node('a', 0, 4), node('b', 5, 9)];
        o.m.cursor = 9;
        o.m.ledger.scene = { time: '', place: 'bakery', present: 'Rin', mood: '', at: 3 };
        o.T.pushHistory(o.m, 'one');
        o.m.ledger.scene = { time: '', place: 'harbor', present: 'Rin', mood: '', at: 11 };
        o.T.pushHistory(o.m, 'two');
        o.T.cutMemoryAt(o.m, 5);
        assert.strictEqual(o.m.ledger.scene.place, 'bakery');
    },
    'notes past the last summary can be cut, and the summaries stay': async () => {
        const o = open({ n: 30 });
        o.m.timeline = [node('a', 0, 4)];
        o.m.cursor = 4;
        for (let i = 0; i < 5; i++) Object.assign(o.c.chat[i], { is_system: true, extra: { lm_owner: 'a', lm_hidden: true } });
        o.m.hiddenRanges = [[0, 4]];
        o.m.events = [{ id: 'v1', text: 'Early.', from: 8, to: 8 }, { id: 'v2', text: 'Late.', from: 20, to: 20 }];
        o.m.ledger.entries = [entry({ key: 'old', value: 'x', updatedAt: 3 }), entry({ key: 'new', value: 'y', updatedAt: 21 })];
        await o.T.runCutMemory({ cut: 12, asked: true });
        assert.deepStrictEqual(plain(o.m.events.map(e => e.id)), ['v1']);
        assert.deepStrictEqual(plain(o.m.ledger.entries.map(e => e.key)), ['old']);
        assert.strictEqual(o.m.timeline.length, 1);
        assert.strictEqual(o.m.cursor, 4);
        assert.ok(o.c.chat[2].is_system);
    },
    'a backup that knows more than the branch is not copied over': async () => {
        const o = open({ n: 10 });
        assert.ok(o.T.memoryReach({ ...o.T.emptyMemory(), follow: { mode: 'chat', from: 2, to: 25, notes: [] } }) >= 25);
        assert.ok(o.T.memoryReach({ ...o.T.emptyMemory(), cast: [{ name: 'Rin', calls: [{ first: 22, last: 24 }] }] }) >= 24);
    },
    // 4
    'an archived secret keeps who knows it and an archived promise its deadline': async () => {
        const o = open({ n: 200 });
        o.m.cursor = 190;
        o.s.memoryBudget = 1000;
        o.m.ledger.entries = [entry({ id: 's', key: 'hidden recipe', value: 'The recipe is a copy. '.repeat(40), knownBy: ['Rin'], updatedAt: 2 }),
            entry({ id: 'p', cat: 'thread', key: 'fair order', value: 'Forty loaves for the fair. '.repeat(40), due: 'Sunday noon', updatedAt: 2 })];
        o.T.trimLedger(o.m, 0.4, { limit: 1 });
        assert.strictEqual(o.m.archive.length, 2);
        const shown = o.T.buildCorpus(o.m).filter(x => x.kind === 'archive').map(x => x.display).join('\n');
        assert.match(shown, /known only by: Rin/);
        assert.match(shown, /due: Sunday noon/);
        o.T.applyLedgerOps(o.m, [{ op: 'set', cat: 'fact', key: 'cellar', value: 'A key lies there.', knownBy: ['Haru'] }, { op: 'delete', cat: 'fact', key: 'cellar' }], 191);
        assert.ok(o.T.buildCorpus(o.m).some(x => /cellar/.test(x.display) && /known only by: Haru/.test(x.display)), 'also when it was deleted');
    },
    'the lorebook file says the deadline': async () => {
        const o = open();
        o.m.ledger.entries = [entry({ cat: 'thread', key: 'fair order', value: 'Forty loaves.', due: 'Sunday noon' })];
        assert.match(JSON.stringify(o.T.buildWorldInfo(o.m)), /due: Sunday noon/);
    },
    // 5
    'a broken memory file changes nothing': async () => {
        const broken = [{ timeline: [null] }, { timeline: [{ id: 'x' }], events: 'none' }, { ledger: { entries: [null] } }, { ledger: 5 }, { cast: [7] }, { saga: 'x' }, { hiddenRanges: [null] }, { hooks: {} }];
        for (const part of broken) {
            const o = open();
            o.m.timeline = [node('a', 0, 4)];
            o.m.cursor = 4;
            const before = JSON.stringify(o.m);
            await assert.rejects(o.T.restoreMemory({ ...o.T.emptyMemory(), ...part }, 'x'), undefined, JSON.stringify(part));
            assert.strictEqual(JSON.stringify(o.T.getMemory(false)), before, JSON.stringify(part));
            assert.strictEqual(o.m.history.length, 0);
        }
    },
    'a save that fails while restoring puts the memory back': async () => {
        const o = open();
        o.m.timeline = [node('a', 0, 4)];
        o.c.saveMetadata = async () => { throw new Error('offline'); };
        await assert.rejects(o.T.restoreMemory({ ...o.T.emptyMemory(), timeline: [node('z', 0, 3)], hiddenRanges: [[0, 3]] }, 'x'));
        assert.deepStrictEqual(plain(o.T.getMemory(false).timeline.map(n => n.id)), ['a']);
        assert.ok(!o.c.chat[1].is_system);
    },
    'a file from an older version still comes in': async () => {
        const o = open();
        await o.T.restoreMemory({ timeline: [node('z', 0, 3)], ledger: { entries: [] }, cursor: 3 }, 'x');
        assert.strictEqual(o.T.getMemory(false).timeline[0].id, 'z');
    },
    // 6
    'two characters with a chat of the same name keep their own backups': async () => {
        const db = new Map();
        const a = open({ db, avatar: 'rin.png' });
        a.m.timeline = [node('a', 0, 4)];
        await a.T.saveBackup('from a');
        const b = open({ db, avatar: 'haru.png' });
        b.m.timeline = [node('b', 0, 4)];
        await b.T.saveBackup('from b');
        assert.notStrictEqual(a.T.backupKey(), b.T.backupKey());
        assert.deepStrictEqual(db.get(a.T.backupKey()).map(x => x.label), ['from a']);
        assert.deepStrictEqual(db.get(b.T.backupKey()).map(x => x.label), ['from b']);
    },
    'backups from before the update go to the chat whose story they hold': async () => {
        const db = new Map();
        const plainName = open({ db });
        db.set(plainName.T.backupKey('c'), [{ at: 1, label: 'mine', data: { ...plainName.T.emptyMemory(), timeline: [node('a', 0, 4)] } }, { at: 2, label: 'other', data: { ...plainName.T.emptyMemory(), timeline: [node('q', 0, 4)] } }]);
        const a = open({ db, avatar: 'rin.png' });
        a.m.timeline = [node('a', 0, 4)];
        await a.T.followChatName();
        assert.deepStrictEqual(db.get(a.T.backupKey()).map(x => x.label), ['mine']);
        assert.deepStrictEqual(db.get(plainName.T.backupKey('c')).map(x => x.label), ['other'], 'left for the chat it belongs to');
    },
    'a job started in one chat does not go on in another of the same name': async () => {
        const o = open({ avatar: 'rin.png' });
        o.c.characters.push({ avatar: 'haru.png', name: 'Haru' });
        let asked = 0;
        o.c.Popup.show.confirm = async () => { asked++; return true; };
        o.h.state.delay = 40;
        o.h.state.reply = SUMMARY;
        Object.assign(o.s, { keepRecent: 10, batchMessages: 50 });
        const run = o.T.runCompress({ auto: false }).catch(() => {});
        await wait(10);
        const other = makeChat(30, i => `Chess line ${i}.`);
        Object.assign(o.c, { characterId: 1, chat: other, chatMetadata: {} });
        await run;
        assert.ok(!other.some(m => m.is_system || m.extra.lm_owner));
        assert.ok(!(o.T.getMemory(false)?.timeline.length));
    },
    'an index made before the update is kept; a chat that shares it gets its own': async () => {
        const seen = [];
        let listed = [];
        const fetchImpl = async (url, { body } = {}) => { const b = JSON.parse(body || '{}'); if (/vector/.test(url)) seen.push([url.split('/').pop(), b.collectionId]); return { ok: true, status: 200, json: async () => (/list/.test(url) ? listed : {}), text: async () => '' }; };
        const o = open({ avatar: 'rin.png', fetchImpl });
        o.s.vectorEnabled = true;
        o.s.embedSource = 'openai';
        o.m.events = [{ id: 'v1', text: 'Rin baked bread.', from: 1, to: 1 }];
        listed = o.T.buildCorpus(o.m).map(x => x.hash);
        await o.T.syncVectors({ notify: true });
        const first = seen[0]?.[1];
        assert.ok(first);
        seen.length = 0;
        await o.T.syncVectors({ notify: true });
        assert.strictEqual(seen[0][1], first);
        listed = [12345];
        seen.length = 0;
        await o.T.syncVectors({ notify: true });
        assert.ok(seen.some(x => x[0] === 'insert' && x[1] !== first), 'own collection');
        assert.ok(!seen.some(x => x[0] === 'delete' && x[1] === first), 'the other chat keeps its index');
    },
    // 7
    'a chat with only a wiki, key facts or a chosen personality is asked before it is replaced': async () => {
        for (const part of [{ wiki: { updatedAt: 1, pages: [{ id: 'w', title: 'Bakery', text: 'x' }] } }, { follow: { mode: 'card' } }, { canon: { facts: [{ text: 'x' }] } }, { qna: [{ q: 'x', a: 'y' }] }]) {
            const o = open();
            Object.assign(o.m, part);
            let asked = 0;
            o.c.Popup.show.confirm = async () => { asked++; return false; };
            await o.T.applyHandoff({ memory: o.T.emptyMemory() }, 'c');
            assert.strictEqual(asked, 1, JSON.stringify(part));
        }
    },
    // 8
    'a waiting pick follows an edited message and goes with a deleted one': async () => {
        const o = open();
        o.T.togglePick({ kind: 'raw', from: 4, to: 4, display: 'x' });
        o.T.togglePick({ kind: 'event', from: 2, to: 2, display: 'Old words.', id: 'v1' });
        o.T.togglePick({ kind: 'event', from: 3, to: 3, display: 'Gone.', id: 'v2' });
        o.m.events = [{ id: 'v1', text: 'New words.', from: 2, to: 2 }];
        o.c.chat[4].mes = 'The loaf is rye.';
        const sent = o.T.picksForTurn('normal').map(x => x.display).join('|');
        assert.match(sent, /rye/);
        assert.match(sent, /New words/);
        assert.doesNotMatch(sent, /Old words|Gone|Bakery line 4/);
    },
    'a pick added while the reply is written waits for the next one': async () => {
        const o = open();
        o.T.togglePick({ kind: 'raw', from: 4, to: 4, display: 'x' });
        o.T.picksForTurn('normal');
        o.T.togglePick({ kind: 'raw', from: 6, to: 6, display: 'y' });
        o.T.notePicksUsed(29, 'normal');
        assert.deepStrictEqual(plain(o.T.picksForTurn('normal').map(x => x.from)), [6]);
    },
    'two pieces of one message are one pick': async () => {
        const o = open();
        const a = { kind: 'raw', from: 4, to: 4, display: 'first piece' };
        const b = { kind: 'raw', from: 4, to: 4, display: 'second piece' };
        o.T.togglePick(a);
        assert.ok(o.T.isPicked(b));
        assert.strictEqual(o.T.withoutPicked([{ item: b }], o.T.recallPicks().items).length, 0);
    },
    'picking one memory of an earlier chat does not keep the others out': async () => {
        const o = open();
        const a = { kind: 'event', from: -1, to: -1, display: 'Rin won the chess final.', id: 'v1' };
        const b = { kind: 'event', from: -1, to: -1, display: 'Haru lost a button.', id: 'v2' };
        o.T.togglePick(a);
        assert.strictEqual(o.T.withoutPicked([{ item: a }, { item: b }], o.T.recallPicks().items).length, 1);
    },
    'a swipe searches again when the budget changed': async () => {
        const o = open();
        const key = () => o.T.recallReuseKey(o.m, 'x', false);
        const first = key();
        o.s.recallTokenBudget = 321;
        assert.notStrictEqual(key(), first);
        const second = key();
        o.m.archive.push({ id: 'z', kind: 'ledger', title: 'a', text: 'b' });
        assert.notStrictEqual(key(), second);
    },
    // 9
    'an empty scene, people on separate lines and a wrapped list are read right': async () => {
        const o = open();
        o.m.ledger.scene = { time: '', place: 'bakery', present: 'Rin, Haru', mood: '', at: 1 };
        for (const present of [[], 'none', '없음', '[]']) {
            o.m.ledger.scene.present = 'Rin, Haru';
            o.T.applyLedgerOps(o.m, [{ op: 'scene', place: 'bakery', present }], 2);
            assert.strictEqual(o.m.ledger.scene.present, '', JSON.stringify(present));
        }
        o.m.ledger.scene.present = 'Rin\nHaru';
        assert.deepStrictEqual(plain(o.T.presentNames(o.m)), ['rin', 'haru']);
        o.m.ledger.entries = [entry({ key: 'recipe', value: 'a copy', knownBy: ['Rin'] })];
        assert.match(o.T.secretsText(o.m), /; Haru does not know it/);
        o.T.applyLedgerOps(o.m, [{ op: 'learn', cat: 'fact', key: 'recipe', who: ['Haru', 'haru', 'Haru'] }], 3);
        assert.deepStrictEqual(plain(o.m.ledger.entries[0].knownBy), ['Rin', 'Haru']);
        o.T.applyLedgerOps(o.m, [{ op: 'set', cat: 'fact', key: 'oven', value: 'broken', knownBy: ['Rin', 'Rin'] }], 3);
        assert.deepStrictEqual(plain(o.m.ledger.entries[1].knownBy), ['Rin']);
        assert.strictEqual(o.T.parseEvents('{"events":[{"text":"Rin baked."},{"text":"Haru ate."}]}').length, 2);
        assert.strictEqual(o.T.parseJsonLenient('{"ledger":[{"op":"set"}]}')[0].op, 'set');
        assert.strictEqual(o.T.parseJsonLenient('{"op":"learn","who":["Rin"]}')[0].op, 'learn', 'one record stays one record');
        assert.strictEqual(o.T.parseJsonLenient('{"text":"x","mail":[{"a":1}]}')[0].text, 'x');
    },
    // 10
    'the first recalled memory keeps to the budget as well': async () => {
        const o = open();
        o.s.recallTokenBudget = 100;
        o.m.cursor = 9;
        o.m.events = [{ id: 'v1', text: 'The recipe was copied by hand. '.repeat(80), from: 2, to: 2, importance: 5, characters: [], items: ['recipe'], keywords: ['recipe'] }];
        const out = await o.T.hybridRecall(o.m, 'recipe copied', { useDense: false });
        assert.strictEqual(out.results.length, 1);
        assert.ok(out.results[0].item.display.length < 500, String(out.results[0].item.display.length));
        assert.match(out.results[0].item.display, /hand\.…$/);
    },
    // 11
    'two tabs that save at once both keep their backup': async () => {
        const db = new Map();
        const tails = new Map();
        const locks = { request: (name, fn) => { const run = (tails.get(name) || Promise.resolve()).then(fn); tails.set(name, run.catch(() => {})); return run; } };
        for (const navigator of [{ locks }, {}]) {
            db.clear();
            const tabs = [0, 1].map(() => open({ db, globals: { performance, navigator } }));
            for (const t of tabs) t.m.timeline = [node('a', 0, 4)];
            await Promise.all(tabs.map((t, i) => t.T.saveBackup(`tab ${i}`)));
            assert.deepStrictEqual(db.get(tabs[0].T.backupKey()).map(x => x.label).sort(), ['tab 0', 'tab 1'], navigator.locks ? 'locks' : 'no locks');
        }
    },
    // 12
    'a settings file with wrong values cannot break settings': async () => {
        const o = open();
        const keep = o.s.recallTopK;
        o.T.applyImportedSettings({ settings: { enabled: 'false', keepRecent: -5, recallTopK: 'many', rawChunkChars: 0, memoryBudget: null, bundles: [], language: 'ko' } });
        assert.strictEqual(o.s.enabled, true);
        assert.ok(o.s.keepRecent >= 0 && o.s.rawChunkChars > 0);
        assert.strictEqual(o.s.recallTopK, keep);
        assert.ok(Number.isFinite(o.s.memoryBudget));
        assert.ok(!Array.isArray(o.s.bundles));
        assert.strictEqual(o.s.language, 'ko');
        const b = o.T.cleanBundleValues({ keepRecent: -5, rawChunkChars: 0, recallTokenBudget: NaN });
        assert.ok(b.keepRecent >= 0 && b.rawChunkChars > 0 && !Number.isNaN(b.recallTokenBudget));
        assert.throws(() => o.T.applyImportedSettings({ settings: null }));
        for (const p of Object.values(o.T.INJECT_PRESETS)) for (const [k, v] of Object.entries(o.T.cleanBundleValues(p.values))) assert.strictEqual(v, p.values[k], `preset ${k}`);
        const d = plain(o.T.defaultSettings);
        for (const [k, v] of Object.entries(o.T.cleanBundleValues(d))) assert.deepStrictEqual(plain(v), d[k], `default ${k}`);
    },
    'a call is counted in the chat that asked, also when the spare model answered': async () => {
        const o = open({ profiles: [{ id: 'p1', name: 'a' }, { id: 'p2', name: 'b' }] });
        o.h.state.delay = 30;
        o.h.state.reply = 'fine';
        const run = o.T.callModel('s', 'u', { task: 'check' });
        await wait(5);
        o.c.chatMetadata = { long_memory: { ...o.T.emptyMemory() } };
        await run;
        assert.strictEqual(o.m.usage?.calls, 1);
        assert.ok(!o.c.chatMetadata.long_memory.usage);
        const p = open({ profiles: [{ id: 'p1', name: 'a' }, { id: 'p2', name: 'b' }] });
        Object.assign(p.s, { profileId: 'p1', fallbackProfileId: 'p2' });
        p.h.state.fail = ({ profileId }) => (profileId === 'p1' ? new Error('prompt was blocked') : null);
        p.h.state.reply = 'fine';
        await p.T.callModel('s', 'u', { task: 'check', retries: 0 });
        assert.strictEqual(p.m.usage?.calls, 1);
    },
    '"not in the memory, but..." is graded, a bare "not in the memory" is not': async () => {
        const o = open();
        o.h.state.reply = '<grades>[{"id":"Q1","verdict":"wrong","why":"지어냄"}]</grades>';
        const g = await o.T.gradeEvalAnswers([{ id: 'a', type: 'trap', q: 'q', a: 'never', answer: '기억에 없음. 하지만 린은 그날 배를 샀다.' }, { id: 'b', type: 'trap', q: 'q', a: 'never', answer: '기억에 없음.' }]);
        assert.strictEqual(g.get('a').verdict, 'wrong');
        assert.strictEqual(g.get('b').verdict, 'right');
    },
    'losing every event, character note or wiki page is noticed': async () => {
        const o = open();
        const full = { ...o.T.emptyMemory(), timeline: [node('a', 0, 4, 'x'.repeat(9000))], events: Array.from({ length: 30 }, (_, i) => ({ id: `v${i}`, text: 'Bread.' })), wiki: { pages: Array.from({ length: 4 }, (_, i) => ({ id: `w${i}`, title: 'a', text: 'b' })) } };
        const was = o.T.memorySize(full);
        assert.ok(o.T.memoryShrank(was, o.T.memorySize({ ...full, events: [] })));
        assert.ok(o.T.memoryShrank(was, o.T.memorySize({ ...full, wiki: { pages: [] } })));
        assert.ok(!o.T.memoryShrank(was, o.T.memorySize(full)));
        assert.ok(!o.T.memoryShrank({ cursor: 1, nodes: 1, entries: 0, chars: 9000 }, o.T.memorySize({ ...full, events: [] })), 'a size noted before the update');
    },
    'undoing takes away what the step did not have, and the chosen personality can be reset': async () => {
        const o = open();
        o.m.timeline = [node('a', 0, 4)];
        o.T.pushHistory(o.m, 'x');
        o.m.recallMute = 'chess';
        o.m.usage = { calls: 4 };
        await o.T.runUndo();
        assert.ok(!o.T.getMemory(false).recallMute);
        assert.strictEqual(o.T.getMemory(false).usage?.calls, 4, 'the call count is not a step');
        const part = o.T.RESET_PARTS.find(p => p.id === 'cast');
        assert.strictEqual(part.count({ cast: [], follow: { mode: 'card' } }), 1);
    },
    // 13
    'the quick menu fits a low screen': async () => {
        const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
        assert.match(css.match(/^\.lm-quick-menu \{[^}]*\}/m)[0], /overflow-y: auto/);
    },
};

(async () => {
    let failed = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (err) { failed++; console.error(`FAIL ${name}\n  ${String(err.stack).split('\n').slice(0, 4).join('\n  ')}`); }
    }
    console.log(`v2840: ${Object.keys(tests).length - failed}/${Object.keys(tests).length}`);
    if (failed) process.exit(1);
})();
