'use strict';
// v2.8.25: what goes in next to the newest messages is really "now", and nothing in it is cut in half.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const LONG = 'He looked at the harbor and said that the lantern was hidden behind the clock tower. '.repeat(40);
const episode = (i) => ({ id: `n${i}`, tier: 'episode', from: i * 7, to: i * 7 + 6, title: `Ep${i}`, text: `Scene number ${i} took place by the old harbor and ended quietly.`, when: '', importance: 3, keywords: [] });

function setup() {
    const chat = makeChat(90);
    const h = load({ chat });
    const T = h.get('({ getSettings, getMemory, buildNowText, freshnessLine, latestFeelings, presentNames, addressLine, addressNowText, castText, applyAddress, emptyCastMember, hybridRecall, refreshInjection })');
    Object.assign(T.getSettings(), { vectorEnabled: false, autoIndex: false });
    const m = T.getMemory(true);
    const user = h.context.name1;
    const card = h.context.name2;
    m.cursor = 53;
    m.cast = [Object.assign(T.emptyCastMember(card), { core: 'Tidy.', speech: 'Counts things aloud and rhymes.' })];
    m.shifts = [{ id: 'a', kind: 'relation', who: card, toward: user, before: 'strangers', after: 'rivals at chess', start: 26, end: 31 }];
    m.ledger.scene = { time: 'morning', place: 'the bakery', present: `${card}, ${user}`, mood: 'cheerful', at: 87 };
    return { h, T, m, chat, user, card };
}

const tests = {
    'a feeling older than the relationship note is not called current'() {
        const { T, m, user, card } = setup();
        m.ledger.entries = [{ id: 'r', cat: 'relation', key: `${card} -> ${user}`, value: '[teammates]: They play chess on one side now.', importance: 5, status: 'open', updatedAt: 87 }];
        assert.ok(!T.buildNowText(m).includes('rivals at chess'), T.buildNowText(m));
        m.ledger.entries[0].updatedAt = 20;
        assert.ok(T.buildNowText(m).includes('rivals at chess'), 'an older relationship note does not hide a newer feeling');
    },
    'an old feeling with nothing newer says how old it is'() {
        const { T, m } = setup();
        assert.ok(/rivals at chess \(as of message #31/.test(T.latestFeelings(m)), T.latestFeelings(m));
        m.shifts[0].end = 86;
        assert.ok(!T.latestFeelings(m).includes('as of message'), 'a recent one is simply current');
    },
    'the main character keeps voice and feelings when the scene note leaves them out'() {
        const { T, m, user, card } = setup();
        m.cast.push(Object.assign(T.emptyCastMember('Haru'), { speech: 'Speaks plainly.' }), Object.assign(T.emptyCastMember('Sora'), { speech: 'Speaks fast.' }));
        m.ledger.scene.present = `${user} (looking for ${card}, near the oven)`;
        const now = T.buildNowText(m);
        assert.ok(now.includes(`${card} speaks: Counts`), now);
        assert.ok(now.includes('rivals at chess'), now);
        assert.ok(!now.includes('Haru speaks'), 'people who are not here stay out');
    },
    'notes in brackets do not hide or add a name'() {
        const { T, m, user, card } = setup();
        const norm = (x) => x.toLowerCase();
        m.ledger.scene.present = `${card} (covered in flour, humming), ${user}`;
        assert.deepStrictEqual([...T.presentNames(m)], [norm(card), norm(user)]);
        m.ledger.scene.present = `Noel (${card})`;
        assert.deepStrictEqual([...T.presentNames(m)], ['noel', norm(card)], 'a cast name in brackets counts');
    },
    'the note says it already covers the newest message'() {
        const { T, m, chat } = setup();
        m.ledger.scene.at = chat.length - 1;
        assert.ok(/already cover the newest message/.test(T.buildNowText(m)), T.buildNowText(m));
        T.getSettings().anchorDepth = 0;
        assert.ok(!/already cover the newest message/.test(T.buildNowText(m)), 'not needed at the very end');
        m.ledger.scene.at = chat.length - 2;
        assert.ok(T.freshnessLine(m).includes('The 1 message after it is newer'));
    },
    async 'an event from an episode shown in full is not recalled again'() {
        const { T, m, chat } = setup();
        const q = 'where is the violet compass';
        chat[88].mes = q;
        m.timeline = Array.from({ length: 7 }, (_, i) => episode(i));
        m.events = [{ id: 'e', text: 'Sora buried a violet compass under the willow', from: 8, to: 9, importance: 4, characters: [], keywords: ['violet compass'], items: [], tags: [] }];
        const recall = async () => (await T.hybridRecall(m, [q], { forTurn: true, focus: q, recentChat: chat.slice(-6) })).results.filter(r => r.item.kind === 'event').length;
        T.refreshInjection();
        assert.strictEqual(await recall(), 0);
        m.events[0].from = m.events[0].to = 2; // episode 0 is listed by title only
        assert.strictEqual(await recall(), 1, 'still found when its episode is not in the block');
    },
    async 'recalled dialogue ends at a sentence, not inside a word'() {
        const { T, m, chat } = setup();
        const q = 'where is the lantern';
        for (let i = 0; i < 88; i++) chat[i].mes = `Nothing much happened on walk ${i}.`;
        chat[3].mes = LONG;
        chat[88].mes = q;
        const res = (await T.hybridRecall(m, [q], { forTurn: true, focus: q, recentChat: chat.slice(-6) })).results.find(r => r.item.kind === 'raw' && r.item.from <= 3 && r.item.to >= 3);
        assert.ok(res, 'found');
        assert.ok(/[.!?]…?$/.test(res.item.display.trim()), res.item.display.slice(-50));
    },
    'the note on a form of address is not cut inside a word'() {
        const { T, m, user } = setup();
        const x = T.emptyCastMember('X');
        const say = (note) => T.applyAddress(m, x, { calls: [{ to: user, term: 'captain', note }] }, '"Your move, captain."', 50);
        say('only on the days when the chess club is meeting upstairs');
        assert.ok(T.addressLine(x).includes('upstairs'), T.addressLine(x));
        x.calls[0].note = 'only on the days when the chess club is m';
        say('only on the days when the chess club is meeting upstairs');
        assert.ok(T.addressLine(x).includes('upstairs'), 'one already saved short is completed when the model gives it again');
        say('some other note');
        assert.ok(T.addressLine(x).includes('upstairs'), 'a whole note stays');
    },
    'a word for one situation only is not given as the usual one'() {
        const { T, m, user } = setup();
        const x = T.emptyCastMember('X');
        T.applyAddress(m, x, { calls: [{ to: user, term: 'captain', note: 'at the chess club' }, { to: user, term: 'professor', note: 'when joking' }] }, '"Your move, captain." "Well, professor."', 50);
        const line = T.addressLine(x);
        assert.ok(line.includes('only in these situations') && line.includes('at the chess club: "captain"') && line.includes('when joking: "professor"'), line);
        T.applyAddress(m, x, { calls: [{ to: user, term: 'neighbor' }] }, '"Come here, neighbor."', 60);
        assert.ok(T.addressLine(x).includes(`calls ${user} "neighbor"`), T.addressLine(x));
    },
    'a character with nothing to say about is not listed as a bare name'() {
        const { T, m } = setup();
        m.cast.push(Object.assign(T.emptyCastMember('Haru'), { quotes: [{ text: 'hello there', at: 3 }] }));
        assert.ok(!T.castText(m, { quotes: false, stable: true }).includes('Haru'));
        assert.ok(T.castText(m).includes('Haru'), 'listed when the line itself is shown');
    },
};

(async () => {
    let bad = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (err) { bad++; console.error(`FAIL ${name}\n  ${String(err.message).slice(0, 400)}`); }
    }
    if (bad) { console.error(`${bad} of ${Object.keys(tests).length} failed`); process.exit(1); }
    console.log('v2825 now note ok');
})();
