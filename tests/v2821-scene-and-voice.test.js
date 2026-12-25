'use strict';
// v2.8.21: the current scene keeps its "as of" mark through a manager save and a fix, an older
// summary cannot replace a newer scene, and lines of a discarded reply are not voice samples.
const assert = require('assert');
const { load, makeChat } = require('./harness');

const names = `({ getMemory, getSettings, collectManager, collectFixes, applyFixes, applyLedgerOps, staleness, buildNowText, castText,
    addQuotesFromSamples, onMessageDeleted, emptyCastMember, remapStoredNumbers, positionMap,
    dropLostQuotes: typeof dropLostQuotes === 'function' ? dropLostQuotes : null })`;
const scene = { time: '화요일 저녁', place: '린의 집', present: '린', mood: '조용함' };
const setup = () => {
    const h = load({ chat: makeChat(27) });
    const T = h.get(names);
    const m = T.getMemory(true);
    m.cursor = 2;
    m.timeline.push({ id: 'n1', tier: 'episode', from: 0, to: 2, title: 'Ep', text: '깡이 린을 만났다.', importance: 3, keywords: [] });
    m.ledger.scene = { ...scene, at: 25 };
    return { h, T, m };
};
const form = (values) => {
    const el = (value = '') => ({ value, defaultValue: value, checked: false, dataset: {}, classList: { contains: () => false } });
    const lazy = { ...el(), dataset: { lmLazy: '1' } };
    const els = Object.fromEntries(Object.keys(scene).map(k => [`#lm_s_${k}`, { ...el(scene[k]), value: values[k] ?? scene[k] }]));
    return {
        querySelector: (s) => (['#lm_timeline', '#lm_entries', '#lm_cast'].includes(s) ? lazy : els[s] || (/^#lm_(f_|s_)/.test(s) || s.startsWith('input') ? el() : null)),
        querySelectorAll: () => [],
    };
};
let failed = 0;
const check = async (name, fn) => {
    try { await fn(); } catch (err) { failed++; console.log(`FAIL ${name}: ${err.message}`); }
};

(async () => {
    await check('manager save keeps the mark', () => {
        const { T, m } = setup();
        const out = T.collectManager(form({}), m);
        assert.strictEqual(out.ledger.scene.at, 25);
        assert.strictEqual(out.ledger.scene.place, '린의 집');
    });
    await check('a scene edited by hand is current', () => {
        const { T, m } = setup();
        m.ledger.scene.at = 4;
        const out = T.collectManager(form({ place: '역 앞' }), m);
        assert.strictEqual(out.ledger.scene.at, 26);
        assert.strictEqual(out.ledger.scene.place, '역 앞');
    });
    await check('a memo that ran while the manager was open is kept', () => {
        const { T, m } = setup();
        m.ledger.scene = { ...scene, place: '시장', at: 26 };
        assert.strictEqual(T.collectManager(form({}), m).ledger.scene.place, '시장');
    });
    await check('a fix is stamped with the newest message', () => {
        const { T, m } = setup();
        delete m.ledger.scene.at;
        const items = [];
        T.collectFixes(m, [{ op: 'scene', place: '시장' }, { op: 'set', cat: 'fact', key: '열쇠', value: '서랍 안' }], new Map(), items);
        T.applyFixes(m, items.map(x => x.fix));
        assert.strictEqual(m.ledger.scene.at, 26);
        assert.strictEqual(m.ledger.entries[0].updatedAt, 26);
        assert.ok(T.buildNowText(m).includes('Place: 시장'), 'the scene reaches the prompt');
    });
    await check('an older summary does not replace a newer scene', () => {
        const { T, m } = setup();
        T.applyLedgerOps(m, [{ op: 'scene', place: '학교' }], 10);
        assert.strictEqual(m.ledger.scene.place, '린의 집');
        T.applyLedgerOps(m, [{ op: 'scene', place: '시장' }], 25);
        assert.strictEqual(m.ledger.scene.place, '시장', 'same message still applies');
    });
    await check('after a deletion the mark cannot block new scenes', async () => {
        const { h, T, m } = setup();
        m.memoAt = 25;
        h.get('ctx')().chat.length = 15;
        await T.onMessageDeleted();
        assert.strictEqual(m.ledger.scene.at, 14);
        assert.strictEqual(m.memoAt, 14);
    });
    await check('voice samples follow the reply on screen', () => {
        const { h, T, m } = setup();
        const chat = h.get('ctx')().chat;
        const said = '"그 찻잔은 내 거야, 손대지 마."';
        const member = T.emptyCastMember('린');
        m.cast.push(member);
        chat[20].mes = `린이 말했다. ${said}`;
        member.quotes.push({ text: '오래전 대사야, 기억해?', at: 1, pinned: false }, { text: '고정한 대사는 남아', at: 20, pinned: true }, { text: '예전 채팅 대사야', at: -2, pinned: false });
        T.addQuotesFromSamples(member, [said], [{ i: 20, text: chat[20].mes }]);
        const both = () => `${T.castText(m)}\n${T.buildNowText(m)}`;
        assert.ok(T.castText(m).includes('찻잔'));
        chat[20].mes = '린은 말없이 웃었다.';
        assert.ok(!both().includes('찻잔'), 'a discarded line is not shown');
        for (const kept of ['오래전 대사', '고정한 대사']) assert.ok(both().includes(kept), `${kept} stays`);
        chat[20].mes = `린이 말했다. ${said}`;
        assert.ok(T.castText(m).includes('찻잔'), 'swiping back brings it back');
        chat[20].mes = '린은 말없이 웃었다.';
        T.dropLostQuotes(m, 22);
        assert.strictEqual(member.quotes.filter(q => q.text.includes('찻잔')).length, 0, 'gone for good once summarized');
        assert.strictEqual(member.quotes.length, 3);
    });
    if (failed) process.exit(1);
    console.log('v2821 scene and voice ok');
})();
