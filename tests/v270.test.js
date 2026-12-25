// v2.7.0: "여기까지 요약" (summarize up to a chosen message as one episode) and
// "다음 답변에 회상 넣기" (memories picked by hand go into the next reply first).
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

const SETTINGS = { profileId: 'p1', vectorEnabled: false, retries: 0, voiceEnabled: false, hooksEnabled: false, keepRecent: 24, batchMessages: 40, canonEnabled: false, autoCompact: false, verifySummaries: 'off', eventsEnabled: false, changesEnabled: false, hideSummarized: true };
const EPISODE = (n) => `<episode>\ntitle: part ${n}\nimportance: 3\nkeywords: a\nsummary: Part ${n}.\n</episode>\n<ledger>[]</ledger>`;

function setup(n = 120) {
    const h = load({ chat: makeChat(n), profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
    Object.assign(h.get('getSettings()'), SETTINGS);
    let k = 0;
    h.state.reply = () => EPISODE(++k);
    const confirms = [];
    h.context.Popup.show.confirm = async (head, text) => { confirms.push({ head, text }); return h.state.confirm ?? true; };
    return { h, confirms, T: h.get('({ getSettings, getMemory, runCompress, runCompressUpTo, planBatches })') };
}

(async () => {
    // ---------------------------------------------------------------- summarize up to #N
    {
        // 120 messages, keep 24 recent, at most 40 a stretch: #0~#110 still becomes one episode.
        const { h, T, confirms } = setup(120);
        await T.runCompressUpTo(110);
        const m = T.getMemory(false);
        assert.strictEqual(m.timeline.length, 1, 'one episode');
        assert.strictEqual(m.timeline[0].from, 0);
        assert.strictEqual(m.timeline[0].to, 110);
        assert.strictEqual(m.cursor, 110);
        assert.strictEqual(confirms.length, 1, 'asked once');
        assert.ok(/#0~#110 \(111개\)/.test(confirms[0].text), confirms[0].text);
        assert.strictEqual(T.getSettings().keepRecent, 24, 'settings untouched');
        assert.strictEqual(T.getSettings().batchMessages, 40, 'settings untouched');
        assert.ok(h.context.chat[110].is_system && !h.context.chat[111].is_system, 'hidden up to #110 only');
        // Next pick starts after the cursor.
        await T.runCompressUpTo(115);
        assert.strictEqual(T.getMemory(false).timeline[1].from, 111);
        assert.strictEqual(T.getMemory(false).timeline[1].to, 115);
        // Already summarized: nothing happens, a note says so.
        h.toasts.length = 0;
        await T.runCompressUpTo(100);
        assert.strictEqual(T.getMemory(false).timeline.length, 2);
        assert.ok(h.toasts.some(t => /이미 요약/.test(t)), h.toasts.join('|'));
        // Bad numbers.
        h.toasts.length = 0;
        await T.runCompressUpTo(500);
        await T.runCompressUpTo(-1);
        await T.runCompressUpTo(NaN);
        assert.strictEqual(T.getMemory(false).timeline.length, 2);
        assert.strictEqual(h.toasts.filter(t => /번호를 다시/.test(t)).length, 3);
        // The last message itself can be the end.
        await T.runCompressUpTo(119);
        assert.strictEqual(T.getMemory(false).cursor, 119);
    }
    {
        // Cancel in the confirm: nothing is summarized.
        const { h, T } = setup(60);
        h.state.confirm = false;
        await T.runCompressUpTo(30);
        assert.strictEqual(T.getMemory(false)?.timeline?.length || 0, 0);
        assert.strictEqual(h.state.calls.length, 0, 'no model call');
    }
    {
        // Over the token limit: split, and the confirm says so.
        const { T, confirms } = setup(80);
        T.getSettings().batchTokens = 200;
        const batches = T.planBatches(0, 79, { noMessageCap: true });
        assert.ok(batches.length > 1);
        await T.runCompressUpTo(79);
        const m = T.getMemory(false);
        assert.strictEqual(m.timeline.length, batches.length, 'all parts summarized in one run');
        assert.strictEqual(m.cursor, 79);
        for (let i = 1; i < m.timeline.length; i++) assert.strictEqual(m.timeline[i].from, m.timeline[i - 1].to + 1, 'no holes');
        assert.ok(/에피소드로 나눠요/.test(confirms[0].text));
    }
    {
        // The usual compress still keeps the recent messages and the batch size.
        const { T } = setup(120);
        await T.runCompress({ all: false });
        const m = T.getMemory(false);
        assert.strictEqual(m.timeline.length, 1);
        assert.strictEqual(m.timeline[0].to, 39, 'batchMessages still applies');
        // and auto compress ignores an upTo it is given
        await T.runCompress({ auto: true, upTo: 100 });
        assert.ok(T.getMemory(false).cursor < 120 - 24, 'auto keeps recent messages');
    }

    // ---------------------------------------------------------------- recall picks
    const item = (n, extra = {}) => ({ kind: 'event', from: n, to: n + 1, when: '', display: `Kang promised Rin a ring at the river (${n}).`, ...extra });
    {
        const h = load({ chat: makeChat(40) });
        Object.assign(h.get('getSettings()'), { vectorEnabled: false, queryExpansion: false });
        const T = h.get('({ togglePick, recallPicks, picksForTurn, notePicksUsed, pendingPicks, clearPicks, picksText, withoutPicked, fitPicks, picksWaiting, refreshRecall, PICKS_MAX })');
        assert.strictEqual(T.picksWaiting(), 0);
        assert.strictEqual(T.togglePick(item(3)), 'added');
        assert.strictEqual(T.togglePick(item(5)), 'added');
        assert.strictEqual(T.picksWaiting(), 2);
        assert.strictEqual(T.togglePick(item(5)), 'removed', 'second press takes it back');
        assert.strictEqual(T.picksWaiting(), 1);
        for (let i = 10; i < 20; i++) T.togglePick(item(i));
        assert.strictEqual(T.picksWaiting(), T.PICKS_MAX, 'capped');
        assert.strictEqual(T.togglePick(item(99)), 'full');
        T.clearPicks({ quiet: true });
        assert.strictEqual(T.picksWaiting(), 0);
        assert.strictEqual(h.context.chatMetadata.lm_recall_picks, undefined, 'cleared from the chat file');
        // Empty text is never picked.
        assert.strictEqual(T.togglePick({ kind: 'event', from: 1, to: 1, display: '  ' }), '');

        // Goes into the reply, ahead of the automatic recall, and the reply marks it used.
        T.togglePick(item(3));
        await T.refreshRecall(h.context.chat, { type: 'normal' });
        const text = h.prompts.lm_recall || Object.values(h.prompts).find(v => /chosen_memories/.test(v || '')) || '';
        assert.ok(/<chosen_memories>[\s\S]*ring at the river \(3\)[\s\S]*<\/chosen_memories>/.test(text), text);
        h.context.chat.push({ is_user: false, name: 'Rin', mes: 'A reply.', extra: {} });
        T.notePicksUsed(h.context.chat.length - 1, 'normal');
        assert.strictEqual(T.recallPicks().usedAt, h.context.chat.length - 1, 'marked used');
        assert.strictEqual(T.picksWaiting(), 0, 'no badge once used');
        assert.strictEqual(T.pendingPicks().length, 0, 'preview: a new reply will not get them');
        // Swipe / regenerate / continue of that reply: still sent.
        for (const type of ['swipe', 'regenerate', 'continue']) assert.strictEqual(T.picksForTurn(type).length, 1, type);
        // Next new reply: released.
        assert.strictEqual(T.picksForTurn('normal').length, 0);
        assert.strictEqual(T.recallPicks().items.length, 0, 'released');
        assert.strictEqual(T.picksForTurn(undefined).length, 0);
    }
    {
        // A failed reply (no text) does not use the picks; a background partial reply does not either.
        const h = load({ chat: makeChat(10) });
        const T = h.get('({ togglePick, recallPicks, picksForTurn, notePicksUsed })');
        T.togglePick(item(1));
        T.picksForTurn('normal');
        h.context.chat.push({ is_user: false, name: 'Rin', mes: '', extra: {} });
        T.notePicksUsed(h.context.chat.length - 1, 'normal');
        assert.strictEqual(T.recallPicks().usedAt, null, 'empty reply: still waiting');
        // A user message, quiet or impersonate never counts.
        h.context.chat.push({ is_user: true, name: 'Me', mes: 'hi', extra: {} });
        T.notePicksUsed(h.context.chat.length - 1, 'normal');
        T.notePicksUsed(h.context.chat.length - 1, 'quiet');
        assert.strictEqual(T.recallPicks().usedAt, null);
        // A reply whose generation was not sent the picks is not counted: every generation starts over.
        h.context.chat.push({ is_user: false, name: 'Rin', mes: 'later', extra: {} });
        h.get('picksSentFor = null');
        T.notePicksUsed(h.context.chat.length - 1, 'normal');
        assert.strictEqual(T.recallPicks().usedAt, null, 'not sent: not used');
        // Impersonate gets them but does not use them up.
        T.picksForTurn('impersonate');
        T.notePicksUsed(h.context.chat.length - 1, 'normal');
        assert.strictEqual(T.recallPicks().usedAt, null);
        // Another chat: not counted, and that chat has no picks.
        T.picksForTurn('normal');
        h.state.chatId = 'other';
        T.notePicksUsed(h.context.chat.length - 1, 'normal');
        h.state.chatId = 'c';
        assert.strictEqual(T.recallPicks().usedAt, null);
    }
    {
        // Picking again after a used set starts a new set.
        const h = load({ chat: makeChat(10) });
        const T = h.get('({ togglePick, recallPicks, picksForTurn, notePicksUsed })');
        T.togglePick(item(1)); T.togglePick(item(2));
        T.picksForTurn('normal');
        h.context.chat.push({ is_user: false, name: 'Rin', mes: 'ok', extra: {} });
        T.notePicksUsed(h.context.chat.length - 1, 'normal');
        T.togglePick(item(7));
        const p = T.recallPicks();
        assert.strictEqual(p.usedAt, null);
        assert.strictEqual(p.items.length, 1);
        assert.strictEqual(p.items[0].from, 7);
    }
    {
        // Broken stored data does not throw.
        const h = load({ chat: makeChat(10) });
        const T = h.get('({ recallPicks, picksForTurn, picksWaiting })');
        for (const bad of [null, 'x', { items: 'no' }, { items: [null, { display: 5 }, { kind: 'event', display: 'ok', from: 1, to: 1 }], usedAt: 'q' }]) {
            h.context.chatMetadata.lm_recall_picks = bad;
            assert.doesNotThrow(() => { T.recallPicks(); T.picksWaiting(); T.picksForTurn('normal'); });
        }
    }
    {
        // Duplicates of a pick are dropped from the automatic list; the budget shortens long picks.
        const h = load({ chat: makeChat(10) });
        const T = h.get('({ withoutPicked, fitPicks, pickKey, PICKS_BUDGET, estTokens })');
        const picked = [{ ...item(3), key: T.pickKey(item(3)) }];
        const out = T.withoutPicked([{ item: item(3) }, { item: item(8) }], picked);
        assert.strictEqual(out.length, 1);
        assert.strictEqual(out[0].item.from, 8);
        const long = Array.from({ length: 5 }, (_, i) => ({ ...item(i), display: `Sentence ${i}. `.repeat(400) }));
        const fit = T.fitPicks(long);
        const total = fit.reduce((n, x) => n + T.estTokens(x.display), 0);
        assert.ok(total <= T.PICKS_BUDGET * 1.05, `fits the budget: ${total}`);
        assert.strictEqual(fit.length, 5, 'every pick still goes in');
        assert.ok(long[0].display.length > fit[0].display.length, 'original untouched, copy cut');
    }
    {
        // Automatic recall turned off: picks still go in. Extension turned off: nothing goes in.
        const h = load({ chat: makeChat(10) });
        const s = h.get('getSettings()');
        const T = h.get('({ togglePick, refreshRecall, recallPicks })');
        T.togglePick(item(2));
        s.recallEnabled = false;
        const text = await T.refreshRecall(h.context.chat, { type: 'normal' });
        assert.ok(/chosen_memories/.test(text), 'recall off: picks still sent');
        assert.ok(!/recalled_memories/.test(text));
        s.enabled = false;
        const off = await T.refreshRecall(h.context.chat, { type: 'normal' });
        assert.strictEqual(off, '', 'extension off: nothing');
        assert.strictEqual(T.recallPicks().items.length, 1, 'kept for when it is on again');
    }
    console.log('v270 ok');
})().catch(e => { console.error(e); process.exit(1); });
