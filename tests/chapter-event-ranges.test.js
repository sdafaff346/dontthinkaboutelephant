// 2.0.2 (bug report): after episodes are merged into a chapter, deleting a message stretched every
// event of those episodes to the whole chapter range. Events must keep their own range and move
// only when their own messages move. Also repairs memories already stretched by older versions.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

const SET = { vectorEnabled: false, retries: 0, voiceEnabled: false, hooksEnabled: false, keepRecent: 6, batchMessages: 10, hideSummarized: true, canonEnabled: false, autoCompact: false, previewBeforeSave: false, verifySummaries: false, protectRecent: 0, chapterSize: 3, eventsEnabled: true, autoForgetDeleted: false, compressParallel: 1 };

async function setup() {
    const h = load({ chat: makeChat(60) });
    const T = h.get('({ getSettings, getMemory, runCompress, stepChapter, reconcileAfterDeletion, repairStretchedEvents, cutMemoryAt, positionMap })');
    Object.assign(T.getSettings(), SET);
    let k = 0;
    h.state.reply = (sys) => /chapter/i.test(String(sys || '')) && /<chapter>/.test(String(sys || ''))
        ? '<chapter>\ntitle: Ch\nkeywords: a\nsummary:\nMerged.\n</chapter>'
        : `<episode>\ntitle: E${++k}\nimportance: 3\nkeywords: a\nsummary: Part ${k}.\n</episode>\n<events>[{"text":"event of E${k}","importance":3}]</events>\n<ledger>[]</ledger>`;
    await T.runCompress({ all: true });
    const m = T.getMemory(false);
    return { h, T, m, chat: h.context.chat };
}

(async () => {
    // --- 1. merge, then delete the newest (unrelated) message: nothing moves
    {
        const { h, T, m, chat } = await setup();
        assert.ok(m.events.length >= 3, 'events made: ' + m.events.length);
        const own = new Map(m.events.map(e => [e.id, [e.from, e.to]]));
        h.state.reply = '<chapter>\ntitle: Ch\nkeywords: a\nsummary:\nMerged.\n</chapter>';
        assert.ok(await T.stepChapter(m, true), 'chapter made');
        const ch = m.timeline.find(n => n.tier === 'chapter');
        assert.ok(ch && m.events.some(e => e.episodeId === ch.id), 'events now belong to the chapter');
        chat.splice(chat.length - 1, 1);
        await T.reconcileAfterDeletion();
        for (const e of m.events) assert.deepStrictEqual([e.from, e.to], own.get(e.id), `event ${e.text} kept its own range, not #${ch.from}~#${ch.to}`);
        assert.ok(m.events.filter(e => e.episodeId === ch.id).some(e => e.to < ch.to), 'not stretched');

        // --- 2. delete a message inside the first merged episode: later events move back by one
        const first = [...m.events].sort((a, b) => a.from - b.from)[0];
        const later = m.events.filter(e => e.from > first.to).map(e => [e.id, e.from, e.to]);
        const archived = m.archive.filter(a => a.ownerId === ch.id).map(a => [a.id, a.from, a.to]);
        chat.splice(first.from + 1, 1);
        await T.reconcileAfterDeletion();
        assert.deepStrictEqual([first.from, first.to], [own.get(first.id)[0], own.get(first.id)[1] - 1], 'its own range shrinks by one');
        for (const [id, f, t] of later) {
            const e = m.events.find(x => x.id === id);
            assert.deepStrictEqual([e.from, e.to], [f - 1, t - 1], 'later events move by one');
        }
        for (const [id, f, t] of archived) {
            const a = m.archive.find(x => x.id === id);
            if (f > first.to) assert.deepStrictEqual([a.from, a.to], [f - 1, t - 1], 'archived episodes move too');
        }

        // --- 3. cutting memory after the second episode keeps the first two episodes' events
        const second = [...m.events].sort((a, b) => a.from - b.from)[1];
        const keepIds = m.events.filter(e => e.to <= second.to).map(e => e.id);
        assert.ok(keepIds.length >= 2);
        T.cutMemoryAt(m, second.to + 1);
        for (const id of keepIds) assert.ok(m.events.some(e => e.id === id), 'events before the cut survive the cut');
    }

    // --- 4. memories tagged by older versions (no stored positions): shift by the owner's move
    {
        const { h, T, m, chat } = await setup();
        h.state.reply = '<chapter>\ntitle: Ch\nkeywords: a\nsummary:\nMerged.\n</chapter>';
        await T.stepChapter(m, true);
        const own = new Map(m.events.map(e => [e.id, [e.from, e.to]]));
        for (const msg of chat) if (msg?.extra) delete msg.extra.lm_at;
        chat.splice(chat.length - 1, 1);
        await T.reconcileAfterDeletion();
        for (const e of m.events) assert.deepStrictEqual([e.from, e.to], own.get(e.id), 'legacy: unrelated deletion moves nothing');
        assert.ok(chat.filter(x => x?.extra?.lm_owner).every((x, _, arr) => Number.isInteger(x.extra.lm_at)), 'positions stamped for next time');
    }

    // --- 5. repair of events stretched by older versions
    {
        const { h, T, m } = await setup();
        h.state.reply = '<chapter>\ntitle: Ch\nkeywords: a\nsummary:\nMerged.\n</chapter>';
        await T.stepChapter(m, true);
        const ch = m.timeline.find(n => n.tier === 'chapter');
        const own = new Map(m.events.map(e => [e.id, [e.from, e.to]]));
        // ids made the way the extension makes them: episode first, its event right after
        const eps = m.archive.filter(a => a.ownerId === ch.id).sort((a, b) => a.from - b.from);
        let t = Date.parse('2026-05-01T10:00:00Z');
        for (const a of eps) {
            const epId = t.toString(36) + 'aaaaa';
            for (const e of m.events) if (own.get(e.id)[0] === a.from) { e.id = (t + 40).toString(36) + 'bbbbb'; own.set(e.id, [a.from, a.to]); }
            a.id = epId;
            t += 5 * 60 * 1000;
        }
        for (const e of m.events) if (e.episodeId === ch.id) { e.from = ch.from; e.to = ch.to; }
        const fixed = T.repairStretchedEvents(m);
        assert.ok(fixed >= 3, 'fixed ' + fixed);
        for (const e of m.events) if (e.episodeId === ch.id) assert.deepStrictEqual([e.from, e.to], own.get(e.id), 'range given back');
        assert.strictEqual(T.repairStretchedEvents(m), 0, 'nothing left to fix');
    }
    console.log('ok chapter-event-ranges');
})().catch(e => { console.error(e); process.exit(1); });
