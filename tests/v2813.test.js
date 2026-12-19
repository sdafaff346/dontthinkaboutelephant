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

        m.ledger.entries.push({ id: 't1', cat: 'thread', key: 'College plans', value: 'v', importance: 4, status: 'open' });
        // The memo answers with a fact change but no scene op.
        h.state.reply = '<ledger>[{"op":"set","cat":"fact","key":"Phone call","value":"Rin called at 4:30 AM.","importance":3}]</ledger>';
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
        const moved = T.applyLedgerOps(m, [{ op: 'scene', time: '4:30 AM', place: 'Dorm room (phone call)' }], 39);
        assert.strictEqual(moved, 1, 'a real change is counted');
    }

    // ---------------------------------------------------------------- 2. feelings: both people here
    {
        const h = load({ chat: makeChat(12) });
        h.context.name1 = '한자두';
        const T = h.get('({ getSettings, getMemory, latestFeelings })');
        Object.assign(T.getSettings(), { changesEnabled: true });
        const m = T.getMemory(true);
        m.ledger.scene = { present: '장비, 관우, 유비', at: 11 };
        m.shifts = [
            { id: 'a', kind: 'emotion', who: '한자두', toward: '여포', after: 'Captive refusing her abductor', end: 5 },
            { id: 'b', kind: 'relation', who: '여포', toward: '한자두', after: 'protective captor', end: 6 },
            { id: 'c', kind: 'relation', who: '관우', toward: '한자두', after: 'amused escort', end: 9 },
            { id: 'd', kind: 'emotion', who: '장비', toward: '한자두', after: 'suspicious', end: 10 },
        ];
        const f = T.latestFeelings(m);
        assert.ok(!f.includes('여포'), 'nobody who left is listed');
        assert.ok(f.includes('관우 → 한자두') && f.includes('장비 → 한자두'), 'the user counts as present even when not named');
        m.ledger.scene.present = '';
        assert.ok(T.latestFeelings(m).includes('여포'), 'no scene note: no filter, as before');
    }

    // ---------------------------------------------------------------- 3. cuts at a break
    {
        const h = load({ chat: makeChat(6) });
        const T = h.get('({ getSettings, clipAtBreak, joinUpTo, findStatusBars, statusOneLine, changedSentences })');
        Object.assign(T.getSettings(), { statusMode: 'custom', statusPattern: '<state>([\\s\\S]*?)</state>' });
        const speech = "Speaks in an unyielding casual drawl with informal endings (~구, ~라구, ~잖아아), dragging out vowels with petulant whining. Addresses 치나미 리코 as '리코칭'. When genuinely possessive or provoked by mentions of rivals or boyfriends, his drawl instantly drops into a flat, heavy, and threatening tone.";
        const cut = T.clipAtBreak(speech, 240);
        assert.ok(cut.includes("'리코칭'.") && cut.length <= 240, 'keeps the address, ends at a sentence');
        assert.ok(!/ as '$/.test(cut));
        assert.strictEqual(T.clipAtBreak('short', 240), 'short');
        assert.ok(T.clipAtBreak('word '.repeat(80), 50).endsWith('…'), 'no sentence: cut at a word, marked');
        assert.strictEqual(T.joinUpTo(['aaaa', 'bbbb', 'cccc'], ' · ', 12), 'aaaa · bbbb', 'drops whole items');

        const bar = '<state>◆era: 흥평 2년(195) 가을◆phase: 밤◆season: 秋◆role: 流民◆style: 하비성 관아 행랑방 앞에서 장비와 마주친 연주 사환◆seat: 서주 하비성 관아 서쪽 행랑채 앞◆rank: 관사 잡역◆renown: 1◆peril: 2◆retinue: ◆holdings: ◆flags: 스스로 이름을 한자두라 밝힘; 대한민국 출신이라 주장함; 유비에게 관사 잡역 목패와 친필 쪽지를 맡김; 견성 봉쇄로 옷 보따리 반출이 당분간 불가해짐; 남쪽 둔전에서 돌아온 장비와 마주침</state>';
        const bars = T.findStatusBars(bar, { raw: bar });
        assert.ok(bars.length, 'the custom shape reads the bar');
        {
            const b = bars[bars.length - 1];
            assert.ok(b.when.includes('흥평 2년(195) 가을') && b.when.includes('밤') && !b.when.includes('style'), `era and phase become the time: ${b.when}`);
            assert.ok(b.place.includes('하비성 관아 서쪽 행랑채'), `seat becomes the place: ${b.place}`);
            const one = T.statusOneLine(b);
            assert.ok(one.length <= 260, 'one line stays short');
            assert.ok(!/장비와 마주친 연주$/.test(one), 'no field cut in half');
        }
        const split = h.get('splitStatusLine')('◆era: 흥평 2년(195) 가을◆phase: 밤◆seat: 하비성');
        assert.deepStrictEqual(JSON.parse(JSON.stringify(split)), ['era: 흥평 2년(195) 가을', 'phase: 밤', 'seat: 하비성']);

        const before = "한자두 wrote a note ('욱아 보고싶어. 다음엔 조조가 우물에서 물 퍼와요!') and kept it.";
        const after = "한자두 wrote a note ('욱아 보고싶어. 다음엔 조조가 우물에서 물 퍼와요!') and handed it to 유비. She went to the western room.";
        const diff = T.changedSentences(before, after);
        assert.ok(!diff.startsWith('다음엔'), `no half quote: ${diff}`);
        assert.ok(diff.includes('She went to the western room.'));
    }
    console.log('v2813 ok');
})().catch(err => { console.error(err); process.exit(1); });
