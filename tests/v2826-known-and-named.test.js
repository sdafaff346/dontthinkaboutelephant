'use strict';
// v2.8.26: the right voice under any spelling, secrets that keep up, address words that fit the
// moment, and no raw status bars in time labels or recalled lines.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const BAR = '◆era: Harbor year 2◆phase: morning◆season: autumn◆role: baker◆style: baker who paints the shop sign◆seat: bakery yard◆flags: owns a ladder; fixed the window';
const NAMES = 'getSettings, getMemory, buildNowText, buildAnchorText, emptyCastMember, secretsText, buildCorpus, addressNowText, applyLedgerOps, relevantLedgerEntries, cleanWhen, unlinkedNames, linkSpelling, afterTurnSystemPrompt, dropFieldBars, applyVoices, afterTurn';

function setup(chat = makeChat(30)) {
    const h = load({ chat });
    const T = h.get(`({ ${NAMES} })`);
    Object.assign(T.getSettings(), { vectorEnabled: false, autoIndex: false });
    const m = T.getMemory(true);
    m.cursor = 20;
    m.cast = ['Su Qing', 'Haru', 'Sora', 'Mina'].map(n => Object.assign(T.emptyCastMember(n), { core: 'Calm.', speech: `${n} talks politely.` }));
    m.ledger.scene = { time: '', place: 'the bakery', present: `소청, Haru, ${h.context.name1}`, mood: '', at: 29 };
    return { h, T, m, chat, me: h.context.name1 };
}
const secret = (over = {}) => ({ id: 's', cat: 'item', key: 'Spare key', value: 'It is under the flour jar.', importance: 3, status: 'open', knownBy: ['Haru'], updatedAt: 9, ...over });

const tests = {
    'a person noted under another spelling keeps their voice'() {
        const { T, m } = setup();
        assert.ok(!T.buildNowText(m).includes('Su Qing speaks: politely'));
        m.cast[0].aliases = ['소청'];
        assert.ok(T.buildNowText(m).includes('Su Qing speaks: politely'), T.buildNowText(m));
        assert.ok(T.buildAnchorText(m).includes('Su Qing speaks: politely'), 'the other layout too');
        assert.ok(!T.buildNowText(m).includes('Mina talks'), 'people who are away stay out');
    },
    'names in two scripts are offered for linking, and only a safe link is made'() {
        const { T, m, me } = setup();
        const u = T.unlinkedNames(m);
        assert.deepStrictEqual([...u.names], ['소청']);
        assert.ok(u.cast.includes('Su Qing') && !u.cast.includes('Haru'), 'someone already in the scene is not a candidate');
        assert.ok(!T.linkSpelling(m, 'Nobody', '소청'), 'not in the cast');
        assert.ok(!T.linkSpelling(m, 'Su Qing', 'Mina'), 'same script');
        assert.ok(!T.linkSpelling(m, 'Su Qing', me), 'never the user');
        assert.ok(T.linkSpelling(m, 'Su Qing', '소청'));
        assert.ok(T.buildNowText(m).includes('speaks: politely'));
        assert.strictEqual(T.unlinkedNames(m).names.length, 0);
    },
    'linking joins an entry already made under the other spelling'() {
        const { T, m } = setup();
        m.cast.push(T.emptyCastMember('소청'));
        assert.ok(T.linkSpelling(m, 'Su Qing', '소청'));
        assert.strictEqual(m.cast.length, 4);
        assert.ok(m.cast.some(x => [x.name, ...x.aliases].includes('소청') && x.speech.includes('politely')));
    },
    'someone who learned a secret is added without rewriting it'() {
        const { T, m } = setup();
        m.ledger.entries = [secret()];
        assert.strictEqual(T.applyLedgerOps(m, [{ op: 'learn', cat: 'item', key: 'Spare key', who: ['Sora', 'Haru'] }], 25), 1);
        assert.deepStrictEqual([...m.ledger.entries[0].knownBy], ['Haru', 'Sora']);
        assert.strictEqual(m.ledger.entries[0].value, 'It is under the flour jar.');
        assert.strictEqual(T.applyLedgerOps(m, [{ op: 'learn', cat: 'item', key: 'Spare key', who: ['Sora'] }], 26), 0, 'nothing new');
        m.ledger.entries = [secret({ knownBy: [] })];
        assert.strictEqual(T.applyLedgerOps(m, [{ op: 'learn', cat: 'item', key: 'Spare key', who: ['Sora'] }], 26), 0, 'an open fact does not become a secret');
        m.ledger.entries = [secret({ pinned: true })];
        assert.strictEqual(T.applyLedgerOps(m, [{ op: 'learn', cat: 'item', key: 'Spare key', who: ['Sora'] }], 26), 0, 'pinned stays as the user left it');
    },
    'the memo sees every secret and is told how to add who learned it'() {
        const { T, m } = setup();
        m.ledger.entries = Array.from({ length: 120 }, (_, i) => ({ id: `f${i}`, cat: 'fact', key: `Shelf ${i}`, value: 'x', importance: 2, status: 'open', updatedAt: 1 }));
        m.ledger.entries.push(secret());
        assert.ok(T.relevantLedgerEntries(m, 'nothing related').some(e => e.key === 'Spare key'));
        assert.ok(T.afterTurnSystemPrompt(false, true).includes('"op":"learn"'));
    },
    'a secret known under another spelling is known, and newer messages win'() {
        const { T, m } = setup();
        m.cast[0].aliases = ['소청'];
        m.ledger.entries = [secret({ knownBy: ['Su Qing'] })];
        const s = T.secretsText(m);
        assert.ok(!/소청[^;\n]*do(es)? not know/.test(s), s);
        assert.ok(s.includes('newest messages'), s);
    },
    'address words leave room for the moment'() {
        const { T, m } = setup();
        m.cast[1].calls = [{ to: 'Sora', term: '회장', note: '', first: 1, last: 5, n: 2 }];
        m.ledger.scene.present = 'Haru, Sora';
        const a = T.addressNowText(m);
        assert.ok(a.includes('회장') && /relationship note/.test(a) && !a.includes('use exactly these words'), a);
    },
    'a status bar copied into a time label is cut down to the time'() {
        const { T } = setup();
        assert.strictEqual(T.cleanWhen(BAR), 'Harbor year 2 morning autumn');
        assert.strictEqual(T.cleanWhen(BAR.slice(0, 80)), 'Harbor year 2 morning autumn');
        assert.strictEqual(T.cleanWhen('◆era: Year 2◆phase: dawn◆seat: yard ~ ◆era: Year 2◆phase: night◆seat: pier'), 'Year 2 dawn ~ Year 2 night');
        for (const w of ['', 'Day 3, evening', '3일째 저녁 ~ 4일째 아침', '오후 8:15 · 12월 9일']) assert.strictEqual(T.cleanWhen(w), w);
    },
    'time labels saved before are cleaned once when the memory is opened'() {
        const { T, m } = setup();
        m.timeline = [{ id: 'n', tier: 'episode', from: 0, to: 5, title: 'Ep', text: 'Quiet day.', when: BAR.slice(0, 80), importance: 3, keywords: [] }];
        m.events = [{ id: 'e', text: 'Bread was sold.', when: BAR.slice(0, 80), from: 1, to: 1 }];
        delete m.whenV2826;
        const again = T.getMemory(true);
        assert.strictEqual(again.timeline[0].when, 'Harbor year 2 morning autumn');
        assert.strictEqual(again.events[0].when, 'Harbor year 2 morning autumn');
    },
    'recalled lines leave the status bar out, and the index stays the same'() {
        const chat = makeChat(30);
        chat[3].mes = `<state>${BAR}</state>\n\nHaru hid the compass under the willow.`;
        chat[5].mes = `<state>${BAR.replace(/◆/g, '\n◆')}</state>\n\nSora laughed.`;
        const { T, m } = setup(chat);
        const raw = T.buildCorpus(m).filter(x => x.kind === 'raw');
        assert.ok(raw.some(x => x.display.includes('under the willow')));
        assert.ok(raw.some(x => x.display.includes('Sora laughed')));
        assert.ok(!raw.some(x => x.display.includes('◆')), raw.map(x => x.display).join('\n'));
        assert.ok(raw.some(x => x.text.includes('◆era')), 'the searched text is unchanged');
        const list = '◆ Bread: two loaves\nShe read the note aloud.';
        assert.strictEqual(T.dropFieldBars(list), list, 'an ordinary list line stays');
    },
    async 'a memo after a reply links the name and records who found out'() {
        const { h, T, m } = setup();
        Object.assign(T.getSettings(), { enabled: true, liveStateUpdate: true, liveEvery: 1, checkContradictions: false });
        m.ledger.entries = [secret()];
        h.state.reply = '<ledger>[{"op":"same","name":"Su Qing","also":"소청"},{"op":"learn","cat":"item","key":"Spare key","who":["Sora"]}]</ledger>';
        await T.afterTurn(29);
        assert.ok(JSON.stringify(h.state.calls).includes('Su Qing'), 'the memo is asked about the name');
        assert.deepStrictEqual([...m.ledger.entries[0].knownBy], ['Haru', 'Sora']);
        assert.ok(T.buildNowText(m).includes('Su Qing speaks: politely'), T.buildNowText(m));
    },
    'a summary can link the name too'() {
        const { T, m } = setup();
        T.applyVoices(m, [{ name: '소청', also: 'Su Qing', quotes: [] }], { from: 1, to: 9, lines: [], indices: [] });
        assert.ok(T.buildNowText(m).includes('Su Qing speaks: politely'));
        assert.strictEqual(m.cast.length, 4);
    },
};

let failed = 0;
(async () => {
for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n    ', String(e.message).slice(0, 400)); }
}
if (failed) process.exit(1);
})();
