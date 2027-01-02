'use strict';
// v2.8.38 성격 기준: per chat, whose personality the AI plays. As now, as the character
// description says, or as in a part of the chat the user picks.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const has = (n) => `${n}: typeof ${n} === 'function' ? ${n} : null`;
const NAMES = `({ getSettings, getMemory, emptyCastMember, composeInjection, castText, carryOver, remapStoredNumbers, positionMap, normalizeMemory, runUndo, emptyMemory,
    ${['followOf', 'followText', 'readFollowPart', 'chooseFollow', 'followRange', 'followLabel', 'cutFollow', 'applyFollow'].map(has).join(', ')} })`;
const plain = (x) => JSON.parse(JSON.stringify(x));
const DRIFT = 'Hooray, more frosting everywhere!';
const EARLY = 'Two hundred grams. Weigh it again.';

function setup(settings = {}) {
    const chat = makeChat(60, i => (i % 2 ? (i < 20 ? `Rin checks the scale. "${EARLY}" (${i})` : `"${DRIFT}" (${i})`) : `Bakery line ${i}.`));
    chat.forEach((m, i) => { m.name = m.is_user ? m.name : 'Rin'; if (i < 20) { m.is_system = true; m.extra = { lm_hidden: true }; } });
    const h = load({ chat, globals: { performance } });
    Object.assign(h.context, { name2: 'Rin', characterId: 0, characters: [{ name: 'Rin', description: 'Rin is an exact, quiet baker.', personality: 'exact, quiet', data: {} }] });
    const T = h.get(NAMES);
    Object.assign(T.getSettings(), { retries: 0, vectorEnabled: false, autoCompress: false, canonEnabled: false }, settings);
    const m = T.getMemory(true);
    Object.assign(m, { tagVersion: 1, eventRangesFixed: 1, cursor: 19 });
    m.timeline.push({ id: 'a', tier: 'episode', title: 'Scale', text: 'Rin weighed the flour.', from: 0, to: 19, msgCount: 20, importance: 3, keywords: [] });
    m.ledger.scene = { time: 'noon', place: 'bakery', present: 'Rin', mood: '', at: 59 };
    const rin = { ...T.emptyCastMember('Rin'), core: 'Exact and quiet.', speech: 'loud and bubbly now' };
    rin.quotes = [{ text: 'A line from the card.', at: -1 }, { text: DRIFT, at: 41 }];
    rin.growth = [{ text: 'Sells at the market since spring.', at: 10 }, { text: 'Sings all day long.', at: 45 }];
    m.cast = [rin];
    h.asked = [];
    return { h, T, m, rin, chat };
}
const all = (o) => { const x = o.T.composeInjection(o.m); return `${x.main}\n@@\n${x.anchor}`; };
const chatFollow = { mode: 'chat', from: 0, to: 19, notes: [{ name: 'Rin', text: 'Speaks in short orders and checks everything twice.', lines: [EARLY] }] };
const answer = (notes) => `<manners>${JSON.stringify(notes)}</manners>`;

const tests = {
    'nothing changes until it is chosen': () => {
        const o = setup();
        const t = all(o);
        assert.ok(!/Whose personality/.test(t));
        assert.ok(t.includes(DRIFT) && t.includes('Sings all day long') && t.includes('loud and bubbly'));
    },
    'by the description: what drifted is left out, facts stay': () => {
        for (const settings of [{}, { stableBlock: false }, { anchorEnabled: false }]) {
            const o = setup(settings);
            o.m.follow = { mode: 'card' };
            const t = all(o);
            assert.strictEqual(t.split('Whose personality to play').length, 2, JSON.stringify(settings));
            assert.ok(/character description/.test(t) && t.includes('Exact and quiet.'));
            assert.ok(!t.includes(DRIFT) && !t.includes('Sings all day long') && !t.includes('loud and bubbly'));
            assert.ok(t.includes('Rin weighed the flour.'), 'the story stays');
            assert.deepStrictEqual([o.rin.growth.length, o.rin.quotes.length, o.rin.speech], [2, 2, 'loud and bubbly now'], 'nothing is deleted');
        }
    },
    'what the user wrote or pinned is still used': () => {
        const o = setup();
        Object.assign(o.rin, { lockSpeech: true, speech: 'clipped sentences' });
        o.rin.quotes.push({ text: 'Pinned by hand.', at: 50, pinned: true });
        o.rin.growth.push({ text: 'Written by hand.', at: 50, manual: true });
        o.m.follow = { mode: 'card' };
        const t = all(o);
        assert.ok(t.includes('clipped sentences') && t.includes('Pinned by hand.') && t.includes('Written by hand.'));
    },
    'by a part of the chat: its manner and lines, and changes up to there': () => {
        const o = setup();
        o.m.follow = plain(chatFollow);
        const t = all(o);
        assert.ok(t.includes('checks everything twice') && t.includes(EARLY) && /#0-#19/.test(t));
        assert.ok(t.includes('Sells at the market since spring.') && !t.includes('Sings all day long') && !t.includes(DRIFT) && !t.includes('loud and bubbly'));
    },
    'someone without a note stays as they are': () => {
        const o = setup();
        o.m.cast.push({ ...o.T.emptyCastMember('Miru'), speech: 'slow and formal', growth: [{ text: 'Opened a shop.', at: 50 }] });
        o.m.ledger.scene.present = 'Rin, Miru';
        o.m.follow = plain(chatFollow);
        const t = all(o);
        assert.ok(t.includes('slow and formal') && t.includes('Opened a shop.'));
    },
    'summaries still see the real notes': () => {
        const o = setup();
        o.m.follow = { mode: 'card' };
        assert.ok(o.T.castText(o.m, { once: true }).includes('Sings all day long'));
    },
    'the part is read from hidden messages too, and made-up lines are dropped': async () => {
        const o = setup();
        o.h.state.reply = answer([{ name: 'Rin', manner: 'Short orders.', lines: [EARLY, 'Never said this at all.'] }, { name: o.h.context.name1, manner: 'x', lines: [] }, null, { name: 'Haru' }]);
        const notes = plain(await o.T.readFollowPart(o.m, 0, 19));
        assert.deepStrictEqual(notes, [{ name: 'Rin', text: 'Short orders.', lines: [EARLY] }]);
        const sent = o.h.state.calls.at(-1).args.prompt;
        assert.ok(sent.includes(EARLY) && !sent.includes(DRIFT));
    },
    'a very long part is sampled from start to end': () => {
        const o = setup();
        o.chat.forEach(m => { m.mes = `${m.mes} ${'flour and water and salt '.repeat(400)}`; });
        const r = o.T.followRange(0, 59);
        assert.ok(r.sampled && r.lines.length < 60 && r.tokens <= 17000, `${r.lines.length} ${r.tokens}`);
        assert.ok(/^\[#[01]\b/.test(r.lines[0]) && Number(r.lines.at(-1).match(/#(\d+)/)[1]) > 45);
    },
    'numbers move with deleted messages, a cut and a new chat': () => {
        const o = setup();
        const f = () => o.m.follow && [o.m.follow.from, o.m.follow.to];
        o.m.follow = { ...plain(chatFollow), from: 10, to: 30 };
        o.T.cutFollow(o.m, 31);
        assert.deepStrictEqual(f(), [10, 30]);
        // v2.8.40: the notes were read from the whole part, so they do not outlive half of it.
        o.T.cutFollow(o.m, 20);
        assert.ok(!o.m.follow, 'this branch never had all of that part');
        o.m.follow = plain(chatFollow);
        const next = o.T.carryOver(o.m);
        assert.strictEqual(next.follow.notes[0].lines[0], EARLY);
        assert.ok(next.follow.from < 0);
        const t = o.T.composeInjection(next);
        assert.ok(!/#-|#0-#19\)/.test(t.anchor) && !(t.main + t.anchor).includes('Sings all day long') && (t.main + t.anchor).includes('Sells at the market'));
    },
    'a broken value from a file does no harm': () => {
        for (const bad of [null, 'card', 5, [], { mode: 'x' }, { mode: 'chat' }, { mode: 'chat', notes: [null, 3, { name: 5 }] }]) {
            const o = setup();
            o.m.follow = bad;
            assert.strictEqual(o.T.followOf(o.m), null, JSON.stringify(bad));
            assert.ok(!/Whose personality/.test(all(o)));
        }
    },
    'without an empty memory the choice still reaches the AI': () => {
        const o = setup();
        const m = o.T.emptyMemory();
        m.follow = { mode: 'card' };
        const t = o.T.composeInjection(m);
        assert.ok(/Whose personality/.test(t.main + t.anchor));
    },
    'undo takes the choice back, and the checkpoint is kept': async () => {
        const o = setup();
        o.h.context.chatMetadata.long_memory ??= o.m;
        delete o.m.follow; // a memory from before this version
        await o.T.applyFollow(o.m, { mode: 'card' });
        assert.ok(o.T.followOf(o.m));
        all(o);
        const cp = o.m.checkpoint;
        all(o);
        assert.ok(cp && o.m.checkpoint === cp, 'not rebuilt for every reply');
        await o.T.runUndo();
        assert.strictEqual(o.T.followOf(o.m), null);
    },
    'someone the card does not describe keeps their notes': () => {
        const o = setup();
        o.m.cast.push({ ...o.T.emptyCastMember('Miru'), speech: 'slow and formal' });
        o.m.ledger.scene.present = 'Rin, Miru';
        o.m.follow = { mode: 'card' };
        assert.ok(all(o).includes('slow and formal'));
    },
    'the label says what is chosen': () => {
        const o = setup();
        assert.strictEqual(o.T.followLabel(o.m), '지금처럼');
        o.m.follow = { mode: 'card' };
        assert.ok(/카드/.test(o.T.followLabel(o.m)));
        o.m.follow = plain(chatFollow);
        assert.ok(/#0~#19/.test(o.T.followLabel(o.m)));
    },
};

(async () => {
    let bad = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (e) { bad++; console.error('FAIL', name, '\n', String(e.stack || e).slice(0, 600)); }
    }
    console.log(bad ? `${bad} failed` : 'v2838 ok');
    process.exit(bad ? 1 : 0);
})();
