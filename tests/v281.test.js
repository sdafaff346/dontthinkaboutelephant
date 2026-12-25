// v2.8.1: 장면이 바뀌는 곳에서 끊기, 회상 시험기.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    // ---------------------------------------------------------------- scene break detection
    {
        const h = load();
        const T = h.get('({ isSceneBreak, getSettings })');
        assert.strictEqual(T.getSettings().sceneBreakCut, false, 'off by default');
        const yes = ['다음 날 아침, 린은 일어났다.', '***', '<p>---</p>그리고', '몇 시간 뒤, 항구.', '며칠 후', '[장면 전환] 등대', 'The next morning she left.', 'Hours later.', '翌日、雨。', '第二天早上', '다음날'];
        const no = ['그 다음 날도 비가 왔다.', '그는 다음 날 오기로 했다.', '---- 메모가 이어진다', '"다음 날 보자." 깡이 말했다.', '', '린이 웃었다.'];
        for (const t of yes) assert.ok(T.isSceneBreak({ mes: t }), t);
        for (const t of no) assert.ok(!T.isSceneBreak({ mes: t }), t);
    }

    // ---------------------------------------------------------------- planBatches cuts at a scene break only when mostly full
    {
        const chat = [];
        for (let i = 0; i < 30; i++) chat.push({ name: i % 2 ? '린' : '깡', is_user: !(i % 2), is_system: false, mes: `대사 ${i}`, extra: {} });
        chat[3].mes = '다음 날, 깡은 항구로 갔다.';   // too early: ignored
        chat[7].mes = '***\n밤이 깊었다.';            // 7 of 10 = 70%: cut here
        chat[15].mes = '몇 시간 뒤, 등대.';           // 15-7 = 8 of 10: cut
        const h = load({ chat });
        const T = h.get('({ getSettings, planBatches })');
        const s = T.getSettings();
        s.batchMessages = 10;
        s.batchTokens = 100000;
        const off = T.planBatches(0, 29).map(b => [b.from, b.to]);
        assert.strictEqual(JSON.stringify(off), JSON.stringify([[0, 9], [10, 19], [20, 29]]), 'off: same as before');
        s.sceneBreakCut = true;
        const on = T.planBatches(0, 29).map(b => [b.from, b.to]);
        assert.strictEqual(JSON.stringify(on), JSON.stringify([[0, 6], [7, 14], [15, 24], [25, 29]]));
        // every message is still covered exactly once
        const covered = T.planBatches(0, 29).flatMap(b => b.indices);
        assert.strictEqual(JSON.stringify(covered), JSON.stringify([...Array(30).keys()]));
        // the user's own scene end (✂️) is not cut again
        const picked = T.planBatches(0, 29, { noMessageCap: true });
        assert.strictEqual(picked.length, 1);
        // never longer than the cap
        for (const b of T.planBatches(0, 29)) assert.ok(b.indices.length <= 10);
    }

    // ---------------------------------------------------------------- recall tester
    {
        const chat = [];
        const add = (name, is_user, mes, is_system = false) => chat.push({ name, is_user, mes, is_system, extra: {} });
        for (let i = 0; i < 6; i++) add(i % 2 ? '린' : '깡', !(i % 2), `오래전 이야기 ${i}.`, true);
        add('깡', true, '오늘은 날씨가 좋다.');
        add('린', false, '린이 기지개를 켰다.');
        const h = load({ chat });
        const T = h.get('({ getSettings, getMemory, recallTest, hybridRecall, recallQuery })');
        const s = T.getSettings();
        Object.assign(s, { enabled: true, recallEnabled: true, vectorEnabled: false, queryExpansion: false, recallRawDialogue: false, recallTopK: 1 });
        const m = T.getMemory(true);
        m.cursor = 5;
        m.hiddenRanges = [[0, 5]];
        m.events = [
            { id: 'ring', from: 0, to: 0, text: '깡이 린에게 은반지를 줬다.', keywords: ['반지'], importance: 4 },
            { id: 'ring2', from: 1, to: 1, text: '린이 은반지를 잃어버릴 뻔했다.', keywords: ['반지'], importance: 3 },
            { id: 'ring3', from: 2, to: 2, text: '반지 가게 주인이 둘을 기억했다.', keywords: ['반지'], importance: 2 },
            { id: 'sea', from: 3, to: 3, text: '깡과 린이 바다에 갔다.', keywords: ['바다'], importance: 3 },
        ];
        const calls = h.state.calls.length;
        const out = await T.recallTest('받은 반지 아직 있어?');
        assert.strictEqual(h.state.calls.length, calls, 'no model call');
        assert.ok(out.results.length >= 1 && out.results.length <= 1, JSON.stringify(out.explain));
        assert.ok(out.results.every(r => /반지/.test(r.item.display)));
        assert.ok(out.explain, 'explain is there');
        assert.ok(out.explain.dropped.some(d => /반지/.test(d.item.display) && /한도|예산|낮음/.test(d.reason)), JSON.stringify(out.explain.dropped));
        assert.strictEqual(out.explain.maxItems, 1);
        // the real recall path is unchanged: no explain field
        const plain = await T.hybridRecall(T.getMemory(false), ['반지'], {});
        assert.strictEqual(plain.explain, undefined);
        // a mute word is reported
        m.recallMute = '바다';
        const out2 = await T.recallTest('바다 생각나?');
        assert.ok(out2.explain.left.muted >= 1);
        assert.ok(!out2.results.some(r => /바다/.test(r.item.display)));
        // no memory: null
        h.context.chatMetadata.long_memory = undefined;
        assert.strictEqual(await T.recallTest('반지'), null);
    }
    console.log('v281 ok');
})().catch(err => { console.error(err); process.exit(1); });
