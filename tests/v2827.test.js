'use strict';
// v2.8.27: undo after a rewind or a deletion, numbers that did not move with their messages,
// jobs that started while a question window was open, and the manager saving over newer memory.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const names = `({ getMemory, getSettings, runUndo, pushHistory, setHidden, tagMessages, rangeIndices, retagMessages, stampPositions,
    positionMap, onMessageDeleted, onMessageSwiped, carryOver, undoRemovedLiveTurns, recordLiveTurn, ledgerSnapshot, applyLedgerOps, compactInternal,
    runCompress, runFillGaps, summaryGaps, latestStatus, messageStatusBars, archivedAsNode, resummarizeNode, SAGA_OWNER,
    saveManagerEditsImpl, runCanonPick, applyHandoff, importOldSummary, runCompact, retagFromRanges })`;
const ep = (id, from, to, x = {}) => ({ id, tier: 'episode', from, to, title: id, when: '', text: `text of ${id}`, importance: 3, keywords: [], pinned: false, condensed: 0, msgCount: to - from + 1, ...x });
const j = (x) => JSON.stringify(x);
const EPISODE = '<episode><title>T</title><summary>The baker sold every loaf before noon.</summary></episode>';

function setup(n = 40, extra = {}) {
    const h = load({ chat: makeChat(n), globals: { performance }, ...extra });
    const T = h.get(names);
    return { h, T, m: T.getMemory(true), s: T.getSettings(), chat: h.context.chat };
}
function twoEpisodes(n = 40) {
    const x = setup(n);
    x.m.timeline.push(ep('a', 0, 9), ep('b', 10, 19));
    x.m.cursor = 19;
    x.T.tagMessages(x.T.rangeIndices(0, 9), 'a');
    x.T.tagMessages(x.T.rangeIndices(10, 19), 'b');
    return x;
}

const cases = {
    async 'undoing a rewind hides the originals again'() {
        const { T, m, chat } = twoEpisodes();
        for (let i = 0; i < 20; i++) { chat[i].is_system = true; chat[i].extra.lm_hidden = true; }
        m.hiddenRanges = [[0, 19]];
        T.pushHistory(m, 'rewind');
        m.timeline.pop();
        m.cursor = 9;
        m.hiddenRanges = [[0, 9]];
        for (let i = 10; i < 20; i++) { chat[i].is_system = false; delete chat[i].extra.lm_hidden; delete chat[i].extra.lm_owner; }
        await T.runUndo();
        assert.strictEqual(m.timeline.length, 2);
        assert.ok(chat.slice(10, 20).every(x => x.is_system), 'originals are hidden again');
    },
    async 'undo after a deletion uses the new numbers'() {
        const { T, m, chat } = twoEpisodes();
        T.pushHistory(m, 'edit');
        chat.splice(2, 3);
        await T.onMessageDeleted();
        await T.runUndo();
        assert.strictEqual(j(m.timeline.map(n => [n.from, n.to])), '[[0,6],[7,16]]');
        assert.ok(chat.slice(17, 20).every(x => !x.extra.lm_owner), 'messages after the summary belong to none');
    },
    async 'undo of a step older than a deletion at the end stays inside the chat'() {
        const { T, m, chat } = twoEpisodes(20);
        T.pushHistory(m, 'edit');
        chat.splice(15);
        await T.runUndo();
        assert.ok(m.timeline.every(n => n.to < 15) && m.cursor < 15, j([m.timeline, m.cursor]));
    },
    async 'undoing a merge takes its episodes out of the archive'() {
        const { T, m } = twoEpisodes();
        T.pushHistory(m, 'merge');
        m.archive.push({ id: 'a', kind: 'timeline', ownerId: 'ch', from: 0, to: 9, text: 'x' }, { id: 'old', kind: 'timeline', ownerId: 'ch', from: 11, to: 12, text: 'y' });
        m.timeline = [ep('ch', 0, 19, { tier: 'chapter' })];
        await T.runUndo();
        assert.strictEqual(j(m.archive.map(a => [a.id, a.ownerId])), '[["old","b"]]');
    },
    async 'tags put on by a background job know their position'() {
        const { T } = setup();
        const c = makeChat(10);
        T.retagMessages(c, {}, { timeline: [ep('a', 0, 5)], hiddenRanges: [] });
        assert.strictEqual(c[3].extra.lm_at, 3);
    },
    async 'a message without an owner is not moved twice'() {
        const { T, chat } = setup(30);
        T.tagMessages(T.rangeIndices(0, 19), 'a');
        for (let i = 10; i < 20; i++) delete chat[i].extra.lm_owner;
        chat.splice(0, 2);
        T.stampPositions(chat);
        chat.splice(0, 2);
        assert.strictEqual(T.positionMap(chat).point(14), 12);
    },
    async 'every stored number moves with its message'() {
        const { T, m, chat } = setup();
        m.timeline.push(ep('b', 10, 19));
        m.saga = { text: 's\n\nt', coversTo: 9, parts: [{ id: 'p', from: 0, to: 4, text: 's' }, { id: 'q', from: 5, to: 9, text: 't' }] };
        m.cursor = 19;
        T.tagMessages(T.rangeIndices(0, 9), T.SAGA_OWNER);
        T.tagMessages(T.rangeIndices(10, 19), 'b');
        m.hooks = [{ id: 'h', text: 't', from: 3, status: 'resolved', resolvedAt: 15 }];
        m.ledger.entries.push({ id: 'e', cat: 'item', key: 'rolling pin', value: 'v', updatedAt: 15, firstAt: 12, trail: [{ at: 13 }] });
        m.ledger.scene.at = 25;
        m.memoAt = 25;
        m.cast = [{ name: '하나', quotes: [], growth: [{ text: 'g', at: 15 }], calls: [{ first: 11, last: 15 }] }];
        chat.splice(0, 3);
        await T.onMessageDeleted();
        const e = m.ledger.entries[0];
        assert.strictEqual(j([m.saga.parts.map(p => [p.from, p.to]), m.hooks[0].resolvedAt, e.updatedAt, e.firstAt, e.trail[0].at, m.ledger.scene.at, m.memoAt, m.cast[0].growth[0].at, m.cast[0].calls[0].first, m.cast[0].calls[0].last]),
            '[[[0,1],[2,6]],12,12,9,10,22,22,12,8,12]');
    },
    async 'carried memory has no numbers of the old chat'() {
        const { T, m } = setup();
        m.saga = { text: 's', coversTo: 9, parts: [{ id: 'p', from: 0, to: 9, text: 's' }] };
        m.liveTurns = [{ id: 1 }];
        m.checkpoint = { key: 1 };
        m.audit = { ok: { a: ['x', 5] }, no: [] };
        m.ledger.entries.push({ id: 'e', cat: 'item', key: 'k', value: 'v', updatedAt: 3, firstAt: 2, trail: [{ at: 3 }] });
        const o = T.carryOver(m);
        assert.strictEqual(j([o.saga.parts[0].from, o.saga.parts[0].to, o.liveTurns.length, o.checkpoint, o.audit, o.ledger.entries[0].firstAt ?? null, o.ledger.entries[0].trail[0].at]), '[-1,-1,0,null,null,null,-1]');
    },
    async 'auto compress during the question does not double a stretch'() {
        const { h, T, m, s } = setup(200, { reply: EPISODE });
        s.batchMessages = 40;
        let first = true;
        h.context.Popup.show.confirm = async () => { if (first) { first = false; await T.runCompress({ auto: true }); } return true; };
        await T.runCompress({ all: true });
        const ranges = m.timeline.map(n => [n.from, n.to]);
        assert.strictEqual(new Set(ranges.map(j)).size, ranges.length, j(ranges));
        assert.ok(ranges.length > 0);
    },
    async 'compacting tries once more after one bad answer'() {
        const { h, T, m, s } = setup(200);
        for (let i = 0; i < s.maxEpisodes + 3; i++) m.timeline.push(ep(`e${i}`, i * 4, i * 4 + 3));
        m.cursor = m.timeline.at(-1).to;
        let n = 0;
        h.state.reply = () => (++n <= 1 ? 'I cannot help with that.' : '<chapter><title>T</title><summary>merged text here</summary></chapter>');
        const did = await T.compactInternal('c', { force: false });
        assert.ok(did && h.state.calls.length >= 2 && m.timeline.some(x => x.tier === 'chapter'));
    },
    async 'taking a memo back makes the replies before it unread'() {
        const { T, m, chat } = setup(20);
        const op = [{ op: 'set', cat: 'fact', key: 'oven', value: 'broken' }];
        m.memoAt = 9;
        const before = T.ledgerSnapshot(m, op);
        T.applyLedgerOps(m, op, 19);
        T.recordLiveTurn(m, chat[19], 19, op, before, null, 9);
        m.memoAt = 19;
        delete chat[19].extra.lm_turn;
        T.undoRemovedLiveTurns();
        assert.strictEqual(j([m.ledger.entries.length, m.memoAt]), '[0,9]');
    },
    async 'a swiped reply that changed nothing is read again'() {
        const { T, m } = setup(20);
        m.memoAt = 19;
        m.ledger.scene.at = 19;
        T.onMessageSwiped(19);
        assert.strictEqual(j([m.memoAt, m.ledger.scene.at]), '[18,18]');
    },
    async 'a change made under another name of the item is taken back too'() {
        const { T, m, chat } = setup(20);
        m.ledger.entries.push({ id: 'e', cat: 'item', key: 'Bread Knife', value: 'old', updatedAt: 3, aliases: ['빵칼'], trail: [] });
        const op = [{ op: 'set', cat: 'item', key: '빵칼', value: 'new' }];
        const before = T.ledgerSnapshot(m, op);
        T.applyLedgerOps(m, op, 19);
        T.recordLiveTurn(m, chat[19], 19, op, before);
        delete chat[19].extra.lm_turn;
        T.undoRemovedLiveTurns();
        assert.strictEqual(j(m.ledger.entries.map(e => e.value)), '["old"]');
    },
    async 'a pinned thread is not closed by the model'() {
        const { T, m } = setup();
        m.ledger.entries.push({ id: 'e', cat: 'thread', key: 'k', value: 'v', pinned: true, status: 'open' }, { id: 'f', cat: 'thread', key: 'q', value: 'v', status: 'open' });
        T.applyLedgerOps(m, [{ op: 'close', cat: 'thread', key: 'k' }, { op: 'close', cat: 'thread', key: 'q' }], 5);
        assert.strictEqual(j(m.ledger.entries.map(e => e.status)), '["open","closed"]');
    },
    async 'gaps filled before a stop are saved'() {
        const { h, T, m, s } = setup(60);
        s.batchMessages = 10;
        s.changesEnabled = true;
        m.timeline.push(ep('z', 30, 39));
        m.cursor = 39;
        T.tagMessages(T.rangeIndices(30, 39), 'z');
        assert.ok(T.summaryGaps(m).length, 'there is a gap');
        let n = 0;
        h.state.reply = () => EPISODE;
        h.state.fail = () => (++n > 1 ? Object.assign(new Error('HTTP 401 unauthorized'), { status: 401 }) : null);
        let saves = 0;
        h.context.saveMetadata = async () => { saves++; };
        await T.runFillGaps({ asked: true });
        assert.ok(m.timeline.length > 1, 'one gap was filled');
        assert.ok(saves > 0, 'and kept');
    },
    async 'a status bar from a deleted message is forgotten'() {
        const { T, m } = setup(20);
        m.statusBar = { at: 25, raw: '[ 08:00 | bakery ]', when: '08:00' };
        assert.strictEqual(T.latestStatus(m), null);
    },
    async 'a custom status pattern with tags finds the bar'() {
        const { T, s, chat } = setup(4);
        s.statusMode = 'custom';
        s.statusPattern = '<info>([\\s\\S]*?)</info>';
        chat[3].mes = 'The oven is warm.\n<info>08:00 | Bakery</info>';
        assert.ok(T.messageStatusBars(chat[3]).length === 1, j(T.messageStatusBars(chat[3])));
    },
    async 'a failed pick leaves no empty undo step'() {
        const { h, T, m } = twoEpisodes();
        h.state.fail = () => Object.assign(new Error('HTTP 401 unauthorized'), { status: 401 });
        await T.runCanonPick();
        assert.strictEqual(m.history.length, 0);
    },
    async 'saving the manager keeps what a job added meanwhile'() {
        const { h, T, m } = twoEpisodes();
        m.ledger.entries.push({ id: 'l1', cat: 'fact', key: 'oven', value: 'broken', importance: 3, status: 'open' });
        const get = h.get('(() => ({ snap: typeof managerSnapshot === "function" ? managerSnapshot(getMemory(true)) : null, set: (f) => { collectManager = f; } }))()');
        // The window: episode a reworded, episode b deleted, everything else as it was.
        const drawn = JSON.parse(j(m));
        drawn.timeline = [{ ...drawn.timeline[0], text: 'reworded' }];
        get.set(() => drawn);
        // Meanwhile a new episode, an entry changed and an entry added.
        m.timeline.push(ep('new', 20, 29));
        m.cursor = 29;
        T.tagMessages(T.rangeIndices(20, 29), 'new');
        m.ledger.entries[0].value = 'repaired';
        m.ledger.entries.push({ id: 'l2', cat: 'fact', key: 'flour', value: 'two sacks', importance: 3, status: 'open' });
        await T.saveManagerEditsImpl({ root: { querySelector: () => null, querySelectorAll: () => [] }, memory: m, chatId: 'c', opened: get.snap });
        assert.strictEqual(j(m.timeline.map(n => [n.id, n.text])), '[["a","reworded"],["new","text of new"]]');
        assert.strictEqual(j(m.ledger.entries.map(e => e.value)), '["repaired","two sacks"]');
    },
    async 'the manager waits for a running job and never saves into another chat'() {
        const { h, T, m } = twoEpisodes();
        const b = h.get('({ busy: (v) => { busy = v; } })');
        b.busy(true);
        let done = false;
        const saving = T.saveManagerEditsImpl({ root: null, memory: m, chatId: 'c' }).then(r => { done = true; return r; }, () => { done = true; });
        await new Promise(r => setTimeout(r, 300));
        assert.strictEqual(done, false, 'waits');
        h.state.chatId = 'other';
        assert.strictEqual(await saving, false, 'and says it did not save');
        b.busy(false);
    },
    async 'the status button in the manager is wired'() {
        const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'index.js'), 'utf8');
        const list = src.match(/closest\('#lm_export, ([^']*)'\)/)[1];
        for (const id of [...src.matchAll(/case '(lm_\w+)':/g)].map(x => x[1])) {
            if (new RegExp(`tool\\('${id}'`).test(src)) assert.ok(`#lm_export, ${list}`.includes(`#${id}`), id);
        }
    },
    async 'memory made while the import window was open is not replaced'() {
        const { h, T, m } = setup();
        let started = false;
        h.context.Popup.show.input = async () => { started = true; m.timeline.push(ep('a', 0, 9)); m.cursor = 9; return '5'; };
        await T.importOldSummary({ text: 'An old summary.', upTo: null });
        if (started) assert.strictEqual(m.saga.text, '');
        assert.ok(started, 'the window was shown');
    },
};

(async () => {
    const failed = [];
    for (const [name, run] of Object.entries(cases)) {
        try { await run(); } catch (err) { failed.push(`${name}: ${String(err.message).split('\n').slice(0, 6).join(' / ')}`); }
    }
    if (failed.length) { console.log(`${failed.length}/${Object.keys(cases).length} failed\n- ${failed.join('\n- ')}`); process.exit(1); }
    console.log(`v2827 ok (${Object.keys(cases).length})`);
    process.exit(0);
})();
