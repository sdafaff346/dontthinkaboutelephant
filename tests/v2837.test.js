'use strict';
// v2.8.37: one unusual moment is not written down as a character's new habit, the audit reads the
// notes on changes too, early lines can be shown next to new ones, and a scene's mood or a form
// of address is not taken for an order.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const NAMES = `({ getSettings, defaultSettings, getMemory, emptyCastMember, applyVoices, castText, buildNowText, buildMemoryText, buildStableMemoryText, buildSummaryPrompt: typeof voicesFormat === 'function' ? voicesFormat : null,
    addQuotes, addQuotesFromSamples, mergeCastMembers, auditMemory, fixMemoryByWords, auditParts, auditThingText, collectManager, castCard, changeLogHtml,
    growthToText: typeof growthToText === 'function' ? growthToText : null, textToGrowth: typeof textToGrowth === 'function' ? textToGrowth : null })`;
const user = (a) => String(a.prompt ?? '');
const changes = (ops) => `<changes>${JSON.stringify(ops)}</changes><note>확인했어요.</note>`;

function setup(settings = {}) {
    const h = load({ chat: makeChat(60, i => `Bakery line number ${i}.`), globals: { performance } });
    const T = h.get(NAMES);
    Object.assign(T.getSettings(), { retries: 0, vectorEnabled: false, autoCompress: false, canonEnabled: false }, settings);
    const m = T.getMemory(true);
    Object.assign(m, { tagVersion: 1, eventRangesFixed: 1, cursor: 19 });
    m.timeline.push({ id: 'a', tier: 'episode', title: 'Flour', text: 'Rin dropped the flour and told Haru she was afraid of failing.', from: 0, to: 19, msgCount: 20, importance: 3, keywords: [] });
    m.ledger.scene = { time: 'noon', place: 'bakery', present: 'Rin, Haru', mood: 'playful', at: 59 };
    const rin = { ...T.emptyCastMember('Rin'), core: 'Proud baker who hides worries behind complaints.', speech: 'short, dry' };
    m.cast = [rin];
    return { h, T, m, rin };
}
const batch = (from, to) => ({ from, to, indices: [], lines: Array.from({ length: to - from + 1 }, (_, k) => `[#${from + k}] ${(from + k) % 2 ? 'Rin' : 'Haru'}: Bakery line number ${from + k}.`) });
const habit = 'With Haru she admits a mistake after some grumbling.';
const grow = (o, growth, b) => o.T.applyVoices(o.m, [{ name: 'Rin', quotes: [], growth }], b);
const sent = (o) => o.T.castText(o.m);

const tests = {
    'a change shown at one moment only is kept aside and not sent': () => {
        const o = setup();
        grow(o, { text: habit, seen: ['#21'] }, batch(20, 39));
        assert.strictEqual(o.rin.growth.length, 1);
        assert.ok(o.rin.growth[0].once);
        assert.ok(!sent(o).includes(habit));
        assert.ok(!o.T.buildStableMemoryText(o.m).includes(habit));
    },
    'two lines of one scene, made-up numbers and the other person\'s lines do not make a habit': () => {
        for (const seen of [['#21', '#23'], ['#21', '#21'], ['#21', '#400'], ['#21', '#30'], [], undefined, 'always', { a: 1 }]) {
            const o = setup();
            grow(o, { text: habit, seen }, batch(20, 39));
            assert.ok(o.rin.growth[0].once, JSON.stringify(seen));
        }
        const o = setup();
        grow(o, habit, batch(20, 39));
        assert.ok(o.rin.growth[0].once, 'a model that answers with plain text');
    },
    'a change shown at separate moments is sent': () => {
        for (const seen of [['#21', '#35'], '#21, #35', [21, 35]]) {
            const o = setup();
            grow(o, { text: habit, seen }, batch(20, 39));
            assert.ok(!o.rin.growth[0].once);
            assert.ok(sent(o).includes(habit));
        }
    },
    'seen again in a later part, it becomes a change': () => {
        const o = setup();
        grow(o, { text: habit, seen: ['#21'] }, batch(20, 39));
        grow(o, { text: 'Admits mistakes to Haru, still grumbling.', seen: ['#45'], again: habit }, batch(40, 59));
        assert.deepStrictEqual([...o.rin.growth.map(g => [g.text, !!g.once, g.at].join())], ['Admits mistakes to Haru, still grumbling.,false,59']);
    },
    'the same part summarized again does not confirm itself': () => {
        const o = setup();
        grow(o, { text: habit, seen: ['#21'] }, batch(20, 39));
        grow(o, { text: habit, seen: ['#21'], again: habit }, batch(20, 39));
        assert.strictEqual(o.rin.growth.length, 1);
        assert.ok(o.rin.growth[0].once);
    },
    'moments kept aside do not push out real changes': () => {
        const o = setup();
        o.rin.growth = Array.from({ length: 8 }, (_, i) => ({ text: `Real change ${i}.`, at: i }));
        for (let i = 0; i < 12; i++) grow(o, { text: `Single moment number ${i}.`, seen: ['#21'] }, batch(20, 39));
        assert.strictEqual(o.rin.growth.filter(g => !g.once).length, 8);
        assert.ok(o.rin.growth.length <= 16);
    },
    'the summary is told what counts, and sees what was noted once': () => {
        const o = setup();
        const p = o.T.buildSummaryPrompt();
        assert.ok(/"seen"/.test(p) && /"again"/.test(p) && /one scene/.test(p));
        o.rin.growth = [{ text: habit, at: 10, once: true }];
        assert.ok(o.T.castText(o.m, { once: true }).includes(habit));
    },
    'the editor marks a single moment and keeps it through a save': () => {
        const o = setup();
        const list = [{ text: habit, at: 10, once: true }, { text: 'Bakes at night now.', at: 12 }];
        const text = o.T.growthToText(list);
        assert.ok(text.startsWith('(한 번) '));
        const plain = (x) => JSON.parse(JSON.stringify(x));
        assert.deepStrictEqual(plain(o.T.textToGrowth(text, list, 19)), list);
        const after = plain(o.T.textToGrowth(`${habit}\nNew line.`, list, 19));
        assert.deepStrictEqual(after, [{ text: habit, at: 10, manual: true }, { text: 'New line.', at: 19, manual: true }]);
        o.rin.growth = list;
        assert.ok(o.T.castCard(o.rin).includes('(한 번)'));
        assert.ok(o.T.changeLogHtml(o.m).includes('한 번'));
    },
    'the audit reads the notes on changes, with the summaries about them': () => {
        const o = setup();
        const was = o.T.auditThingText(o.rin);
        o.rin.growth = [{ text: 'x', at: 1, once: true }];
        assert.strictEqual(o.T.auditThingText(o.rin), was, 'nothing to check again');
        o.rin.growth = [{ text: 'Now always tells Haru openly that she is afraid of failing.', at: 19 }];
        assert.notStrictEqual(o.T.auditThingText(o.rin), was);
        const part = o.T.auditParts(o.m, { all: true }).find(p => p.kind === 'cast');
        assert.ok(part.text.includes('Now always tells Haru openly'));
        assert.ok(part.text.includes('dropped the flour'));
    },
    'the audit rewrites or removes a habit made from one moment': async () => {
        for (const replace of ['Once, after dropping the flour, she told Haru she was afraid.', '']) {
            const o = setup();
            const line = 'Now always tells Haru openly that she is afraid of failing.';
            o.rin.growth = [{ text: line, at: 19 }, { text: 'Bakes at night.', at: 19 }];
            o.h.context.Popup.show.confirm = async () => true;
            o.h.state.reply = (a) => /<candidates>/.test(user(a)) ? '<verdicts>[{"n":1,"wrong":"yes","fix":"yes","loses":"no"}]</verdicts>'
                : changes(user(a).includes(line) && /<character_card|<recorded_relations|changes noted/.test(user(a)) && !/<already_found>/.test(user(a)) ? [{ op: 'cast', name: 'Rin', field: 'growth', find: line, replace, type: 'habit', why: '한 번뿐이었음' }] : []);
            await o.T.auditMemory();
            const now = o.T.getMemory(false).cast[0].growth.map(g => g.text);
            assert.deepStrictEqual([...now], replace ? [replace, 'Bakes at night.'] : ['Bakes at night.']);
        }
    },
    'a change can be corrected in words too': async () => {
        const o = setup();
        o.rin.growth = [{ text: 'Openly laughs at everything.', at: 19 }];
        o.h.context.Popup.show.confirm = async () => true;
        o.h.state.reply = (a) => changes(/<already_found>/.test(user(a)) ? [] : [{ op: 'cast', name: 'Rin', field: 'growth', find: 'at everything', replace: 'only when Haru trips' }]);
        await o.T.fixMemoryByWords('Rin only laughs when Haru trips');
        assert.strictEqual(o.rin.growth[0].text, 'Openly laughs only when Haru trips.');
    },
    'early lines are mixed in only when asked for': () => {
        const o = setup();
        const line = (i) => ({ text: `Spoken line ${i}.`, at: i, pinned: false });
        o.rin.quotes = [3, 9, 15, 19].map(line);
        assert.strictEqual(o.T.defaultSettings.voiceEarly, false);
        const note = () => o.T.buildNowText(o.m).split('\n').find(l => l.startsWith('Voice samples'));
        assert.ok(note().includes('line 19.') && note().includes('line 15.') && !note().includes('line 3.'));
        o.T.getSettings().voiceEarly = true;
        assert.ok(note().includes('line 19.') && note().includes('line 3.') && !note().includes('line 15.'));
        o.rin.quotes[2].pinned = true;
        assert.ok(note().includes('line 15.') && note().includes('line 3.'), 'a pinned line stays first');
    },
    'with early lines on, the store keeps some of the first ones': () => {
        for (const on of [false, true]) {
            const o = setup({ voiceEarly: on, voiceKeep: 6 });
            const say = (i) => `Spoken line number ${'abcdefghijklmnopqrstuvwxyz'[i]}.`;
            for (let i = 0; i < 14; i++) o.T.addQuotes(o.rin, [say(i)], say(i), i);
            assert.strictEqual(o.rin.quotes.length, 6);
            assert.deepStrictEqual([...o.rin.quotes.map(q => q.at)], on ? [0, 1, 10, 11, 12, 13] : [8, 9, 10, 11, 12, 13]);
            // Collected from the originals afterwards: the early one is not thrown out again.
            if (on) { o.T.addQuotesFromSamples(o.rin, ['A very first line.'], [{ i: -0, text: 'A very first line.' }]); assert.ok(o.rin.quotes.some(q => q.text.includes('very first'))); }
        }
    },
    'the mood belongs to the scene and a form of address is not for every line': () => {
        const o = setup();
        o.rin.calls = [{ to: 'Haru', term: 'apprentice', last: 59 }];
        const now = o.T.buildNowText(o.m);
        assert.ok(/Mood: playful \(this scene only[^)]*own temperament/.test(now), now);
        assert.ok(/most lines need none/.test(now));
        assert.ok(/Mood: playful \(this scene only/.test(o.T.buildMemoryText(o.m)));
    },
};

(async () => {
    let bad = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (e) { bad++; console.error('FAIL', name, '\n', String(e.stack || e).slice(0, 600)); }
    }
    console.log(bad ? `${bad} failed` : 'v2837 ok');
    process.exit(bad ? 1 : 0);
})();
