// v2.8.13: the "now" note near the newest messages. (1) a memo that leaves the scene alone no
// longer stamps the old scene as current, (2) feelings toward people who left stay out, (3) the
// speech line, status bar and changed-facts line are cut at a break, not mid-word or mid-quote.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

(async () => {
    // ---------------------------------------------------------------- 1. memo and the scene's age
    {
        const h = load({ chat: makeChat(40) });
        const T = h.get('({ getSettings, getMemory, afterTurn, staleness, memoAt, buildNowText, applyLedgerOps })');
        const s = T.getSettings();
        Object.assign(s, { enabled: true, vectorEnabled: false, checkContradictions: false, liveStateUpdate: true, liveEvery: 1, statusInject: false, changesEnabled: true });
        const m = T.getMemory(true);
        m.cursor = 20;
        m.ledger.scene = { time: 'Summer, midday', place: 'Park bench', present: 'Rin, Me', mood: 'hot', at: 20 };

        m.ledger.entries.push({ id: 't1', cat: 'thread', key: 'Harbor plans', value: 'v', importance: 4, status: 'open' });
        // The memo answers with a fact change but no scene op.
        h.state.reply = '<ledger>[{"op":"set","cat":"fact","key":"Phone call","value":"Rin called at 5:20 AM.","importance":3}]</ledger>';
        await T.afterTurn(39);
        const sys = JSON.stringify(h.state.calls[h.state.calls.length - 1]);
        assert.ok(sys.includes('Always include one scene op'), 'memo is asked for the scene every time');
        assert.strictEqual(m.ledger.scene.at, 20, 'scene keeps its own age when the memo did not touch it');
        assert.strictEqual(T.memoAt(m), 39, 'the memo still marks how far it read');
        assert.ok(T.staleness(m).stale, 'the old scene is now seen as old');
        const now = T.buildNowText(m);
        assert.ok(!now.includes('Place: Park bench'), 'old place is not given as the current one');
        assert.ok(now.includes('up to message #20'), 'and the note says how old it is');

        // A scene op that repeats the same values still dates it, but is not a change.
        const same = T.applyLedgerOps(m, [{ op: 'scene', time: 'Summer, midday', place: 'Park bench' }], 39);
        assert.strictEqual(same, 0, 'unchanged scene is not counted');
        assert.strictEqual(m.ledger.scene.at, 39, 'but it is current again');
        const moved = T.applyLedgerOps(m, [{ op: 'scene', time: '5:20 AM', place: 'Harbor office (phone call)' }], 39);
        assert.strictEqual(moved, 1, 'a real change is counted');
    }

    // ---------------------------------------------------------------- 2. feelings: both people here
    {
        const h = load({ chat: makeChat(12) });
        h.context.name1 = '하나';
        const T = h.get('({ getSettings, getMemory, latestFeelings })');
        Object.assign(T.getSettings(), { changesEnabled: true });
        const m = T.getMemory(true);
        m.ledger.scene = { present: '미루, 소라, 린', at: 11 };
        m.shifts = [
            { id: 'a', kind: 'emotion', who: '하나', toward: '깡', after: 'angry at the rival captain', end: 5 },
            { id: 'b', kind: 'relation', who: '깡', toward: '하나', after: 'watchful rival', end: 6 },
            { id: 'c', kind: 'relation', who: '소라', toward: '하나', after: 'amused guide', end: 9 },
            { id: 'd', kind: 'emotion', who: '미루', toward: '하나', after: 'suspicious', end: 10 },
        ];
        const f = T.latestFeelings(m);
        assert.ok(!f.includes('깡'), 'nobody who left is listed');
        assert.ok(f.includes('소라 → 하나') && f.includes('미루 → 하나'), 'the user counts as present even when not named');
        m.ledger.scene.present = '';
        assert.ok(T.latestFeelings(m).includes('깡'), 'no scene note: no filter, as before');
    }

    // ---------------------------------------------------------------- 3. cuts at a break
    {
        const h = load({ chat: makeChat(6) });
        const T = h.get('({ getSettings, clipAtBreak, joinUpTo, findStatusBars, statusOneLine, changedSentences })');
        Object.assign(T.getSettings(), { statusMode: 'custom', statusPattern: '<state>([\\s\\S]*?)</state>' });
        const speech = "Speaks in long cheerful sentences with soft informal endings (~네, ~라네, ~그렇지이), humming between the words when the kitchen is busy. Addresses 하나 소라 as '하나쌤'. When the kettle boils over, the sentences get shorter and shorter until the tea is poured and every cup is back on its shelf.";
        const cut = T.clipAtBreak(speech, 240);
        assert.ok(cut.includes("'하나쌤'.") && cut.length <= 240, 'keeps the address, ends at a sentence');
        assert.ok(!/ as '$/.test(cut));
        assert.strictEqual(T.clipAtBreak('short', 240), 'short');
        assert.ok(T.clipAtBreak('word '.repeat(80), 50).endsWith('…'), 'no sentence: cut at a word, marked');
        assert.strictEqual(T.joinUpTo(['aaaa', 'bbbb', 'cccc'], ' · ', 12), 'aaaa · bbbb', 'drops whole items');

        const bar = '<state>◆era: 등대력 2년 가을◆phase: 밤◆season: 秋◆role: 견습◆style: 북쪽 항구 등대 창고 앞에서 미루와 마주친 견습 등대지기◆seat: 북쪽 항구 등대 서쪽 창고 앞◆rank: 등대 견습◆renown: 1◆peril: 2◆retinue: ◆holdings: ◆flags: 창문을 고침; 사다리를 옆집에 돌려줌; 빵 반죽을 식히는 중; 비가 와서 지붕을 고치는 일이 당분간 어려워짐; 시장에서 돌아온 미루와 마주침</state>';
        const bars = T.findStatusBars(bar, { raw: bar });
        assert.ok(bars.length, 'the custom shape reads the bar');
        {
            const b = bars[bars.length - 1];
            assert.ok(b.when.includes('등대력 2년 가을') && b.when.includes('밤') && !b.when.includes('style'), `era and phase become the time: ${b.when}`);
            assert.ok(b.place.includes('항구 등대 서쪽 창고'), `seat becomes the place: ${b.place}`);
            const one = T.statusOneLine(b);
            assert.ok(one.length <= 260, 'one line stays short');
            assert.ok(!/미루와 마주친 견습$/.test(one), 'no field cut in half');
        }
        const split = h.get('splitStatusLine')('◆era: 등대력 2년 가을◆phase: 밤◆seat: 항구');
        assert.deepStrictEqual(JSON.parse(JSON.stringify(split)), ['era: 등대력 2년 가을', 'phase: 밤', 'seat: 항구']);

        const before = "하나 wrote a note ('린아 고마워! 다음엔 깡이 창고에서 등불 가져와요!') and kept it.";
        const after = "하나 wrote a note ('린아 고마워! 다음엔 깡이 창고에서 등불 가져와요!') and handed it to 린. She went to the north pier.";
        const diff = T.changedSentences(before, after);
        assert.ok(!diff.startsWith('다음엔'), `no half quote: ${diff}`);
        assert.ok(diff.includes('She went to the north pier.'));
    }
    console.log('v2813 ok');
})().catch(err => { console.error(err); process.exit(1); });
