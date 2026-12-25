// v2.0.6. Full impersonation + empty send / continue: the per-turn recall must follow the latest turn.
// A casual "what are you doing tomorrow" turn must not pull an unrelated old (explicit) scene
// or a raw dialogue chunk from a few turns ago right next to the newest message.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    const chat = [];
    const add = (name, is_user, mes) => chat.push({ name, is_user, mes, is_system: false, extra: {} });
    // 0..5: an explicit scene, later summarized and hidden
    add('깡', true, '깡은 린을 침대로 밀어 눕히고 셔츠 단추를 하나씩 풀었다. 린의 숨이 거칠어졌다.');
    add('린', false, '린은 깡의 목을 끌어안고 입을 맞췄다. "더… 천천히 해 줘." 둘의 몸이 겹쳐졌다.');
    add('깡', true, '깡은 린의 허리를 감싸 안고 귓가에 속삭였다. 침대 시트가 구겨졌다.');
    add('린', false, '린은 깡의 등을 손톱으로 긁으며 신음을 삼켰다. 밤이 깊어 갔다.');
    add('깡', true, '깡과 린은 땀에 젖은 채로 서로를 끌어안고 누워 있었다.');
    add('린', false, '린은 깡의 가슴에 얼굴을 묻고 잠이 들었다.');
    // 6..: casual talk, visible
    add('깡', true, '아침이 밝았다. 깡은 부엌에서 커피를 내리며 린에게 물었다. "오늘 저녁엔 뭐 먹을래?"');
    add('린', false, '린은 하품을 하며 식탁에 앉았다. "음, 파스타? 어제 마트에서 면 사 왔잖아." 깡은 고개를 끄덕였다.');
    add('깡', true, '깡은 커피잔을 린 앞에 내려놓으며 말했다. "그럼 내일은 뭐 할 거야? 쉬는 날이잖아."');
    add('린', false, '린은 커피를 한 모금 마시고 창밖을 봤다. "내일? 글쎄, 날씨 좋으면 공원 산책이나 갈까. 깡은?"');
    const h = load({ chat });
    const T = h.get('({ getSettings, getMemory, refreshRecall })');
    const s = T.getSettings();
    Object.assign(s, { enabled: true, recallEnabled: true, vectorEnabled: false, queryExpansion: false, recallRawDialogue: true, indexRawMessages: true, indexAllMessages: false, recallTopK: 6 });
    const m = T.getMemory(true);
    m.cursor = 5;
    m.hiddenRanges = [[0, 5]];
    m.events = [
        { id: 'night', from: 0, to: 5, text: '깡과 린이 침대에서 처음으로 밤을 함께 보냈다. 린이 깡의 목을 끌어안았다.', keywords: ['침대', '첫날밤'], importance: 5 },
        { id: 'cafe', from: 0, to: 0, text: '깡과 린이 처음 만난 곳은 역 앞 카페였다.', keywords: ['카페'], importance: 3 },
    ];
    for (const i of [0, 1, 2, 3, 4, 5]) chat[i].is_system = true; // hidden after summary
    // what the interceptor sees: ST passes the chat without hidden messages
    const core = chat.filter(x => !x.is_system);
    // empty send (normal) and continue both: the latest turn is casual talk about tomorrow
    for (const noInput of [true, false]) {
    const text = await T.refreshRecall(core, { noInput });
    assert.ok(!/침대|끌어안|신음|밤을 함께/.test(text), `casual turn must not recall the explicit scene:\n${text}`);
    assert.ok(!/original dialogue/.test(text), 'no raw chunk from a few turns ago');
    }

    // continue: the last reply is being extended, same rule
    const cont = core.concat();
    cont[cont.length - 1] = { ...cont[cont.length - 1], mes: cont[cont.length - 1].mes + ' 린은 기지개를 켰다.' };
    const ct = await T.refreshRecall(cont, { noInput: true }); assert.ok(!/침대|끌어안|신음/.test(ct), 'continue: no explicit scene\n' + ct);

    // a turn that is really about an old moment still gets it
    const about = core.concat([{ name: '깡', is_user: true, is_system: false, extra: {}, mes: '"우리 처음 만난 역 앞 카페 기억나? 내일 거기 갈까?"' }]);
    assert.ok(/역 앞 카페/.test(await T.refreshRecall(about)), 'cafe talk recalls the cafe');
    const bed = core.concat([{ name: '깡', is_user: true, is_system: false, extra: {}, mes: '깡은 린을 안아 들고 침대로 향했다. "그날 밤처럼."' }]);
    assert.ok(/침대/.test(await T.refreshRecall(bed)), 'a bedroom turn may recall the bedroom scene');

    // names alone (cast with honorifics) are not a topic
    m.cast = [{ name: '깡', aliases: [] }, { name: '린', aliases: ['린쨩'] }];
    const names = core.concat([{ name: '깡', is_user: true, is_system: false, extra: {}, mes: '"린쨩?" 깡이 린을 불렀다.' }]);
    assert.strictEqual(await T.refreshRecall(names), '', 'only names: nothing recalled');
    console.log('ok continue-recall');
})().catch(e => { console.error(e); process.exit(1); });
