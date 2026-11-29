// 1.9.99: one name in kana / Hangul / romaji, habitual sentence endings, polite or casual speech.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
(async () => {
    const chat = makeChat(48);
    const lines = [
        '깡이 말했다. "린, 오늘은 내가 간다냥." 깡이 웃었다. "린, 밥 먹었다냥?" 린이 고개를 숙였다. "깡 님, 저도 가겠습니다." "깡 님, 기다려 주세요."',
        '健は笑った。「美奈、行くぞ。待たせたな、だぜ」「美奈、オレが守るんだぜ」美奈は「健さん、ありがとうございます」と答えた。「健さん、参りましょう」と美奈が言った。',
        '깡이 말했다. "린, 이건 내가 했다냥." "린, 같이 먹자냥." 린이 말했다. "깡, 이제 말 놓을게." "깡, 고마워."',
    ];
    // 린 speaks politely to 깡 in the first half and drops it in the second (말을 놓다).
    chat.forEach((m, i) => { if (!m.is_user) m.mes = lines[i < 24 ? Math.floor(i / 2) % 2 : (Math.floor(i / 2) % 2 ? 1 : 2)]; });
    const h = load({ chat });
    const T = h.get('({ getSettings, getMemory, runCompress, kanaToRomaji, jaNameKey, sameCharacterName, castFind, emptyCastMember, sentenceEndings, endingsFromUnits, speechLevel, addressNowText, addressTableHtml, textToEndings, textToLevels, levelsToText })');

    // --- 1. one name, three scripts
    assert.strictEqual(T.kanaToRomaji('きょうこ'), 'kyouko');
    assert.strictEqual(T.kanaToRomaji('サッカー'), 'sakkaa');
    for (const [a, b] of [['さくら', '사쿠라'], ['つばさ', '츠바사'], ['Tsubasa', '츠바사'], ['りょう', '료'], ['アリア', '아리아'], ['しずく', 'Shizuku'], ['ちとせ', '치토세'], ['ゆい', '유이']]) {
        assert.ok(T.sameCharacterName(a, b), `${a} = ${b}`);
    }
    for (const [a, b] of [['さくら', '사토'], ['ゆい', '유나'], ['정우', '성우'], ['ミナ', '미노']]) {
        assert.ok(!T.sameCharacterName(a, b), `${a} != ${b}`);
    }
    const mem = { cast: [T.emptyCastMember('린'), T.emptyCastMember('美奈'), T.emptyCastMember('さくら')] };
    assert.strictEqual(T.castFind(mem, '린쨩')?.name, '린', 'Hangul-written -chan');
    assert.strictEqual(T.castFind(mem, '사쿠라 센빠이')?.name, 'さくら', 'Hangul honorific on a kana name');
    assert.strictEqual(T.castFind(mem, '모르는쨩'), null, 'unknown stays unknown');

    // --- 2. endings
    const ends = T.endingsFromUnits([{ text: '간다냥' }, { text: '먹었다냥?' }, { text: '했다냥.' }, { text: '알았어.' }]);
    assert.ok(ends.some(e => e.end === '다냥'), JSON.stringify(ends));
    assert.ok(!ends.some(e => e.end === '어' || e.end === '다'), 'common endings are not a voice');
    const ja = T.endingsFromUnits([{ text: '行くんだぜ' }, { text: '守るんだぜ' }, { text: '任せろだぜ' }]);
    assert.ok(ja.some(e => e.end.endsWith('だぜ')), JSON.stringify(ja));
    const zh = T.endingsFromUnits([{ text: '走吧喵' }, { text: '好饿喵' }, { text: '睡觉喵' }]);
    assert.ok(zh.some(e => e.end === '喵'), JSON.stringify(zh));
    // --- 3. levels
    assert.strictEqual(T.speechLevel('깡 님, 기다려 주세요.'), 'polite');
    assert.strictEqual(T.speechLevel('깡, 고마워.'), 'casual');
    assert.strictEqual(T.speechLevel('健さん、ありがとうございます'), 'polite');
    assert.strictEqual(T.speechLevel('美奈、行くぞ'), 'casual');
    assert.strictEqual(T.speechLevel('您请坐。'), 'polite');

    // --- the whole pass in a compress, on a card that plays several people
    const s = T.getSettings();
    Object.assign(s, { vectorEnabled: false, retries: 0, voiceEnabled: true, addressEnabled: true, hooksEnabled: false, keepRecent: 4, batchMessages: 20, canonEnabled: false, autoCompact: false, verifySummaries: 'off', eventsEnabled: false, compressParallel: 1 });
    const m = T.getMemory(true);
    m.cast = ['깡', '린', '健', '美奈'].map(T.emptyCastMember);
    h.state.reply = '<episode>\ntitle: T\nimportance: 3\nkeywords: a\nsummary: Text.\n</episode>\n<ledger>[]</ledger>\n<voices>[]</voices>';
    await T.runCompress({ all: true });
    const get = (n) => m.cast.find(x => x.name === n);
    assert.ok((get('깡').endings || []).some(e => e.end === '다냥'), JSON.stringify(get('깡').endings));
    assert.ok((get('健').endings || []).some(e => /だぜ$/.test(e.end)), JSON.stringify(get('健').endings));
    const lv = (n, to) => (get(n).levels || []).find(x => x.to === to)?.level;
    assert.strictEqual(lv('美奈', '健'), 'polite');
    assert.strictEqual(lv('健', '美奈'), 'casual');
    // 린 spoke politely to 깡 in the first stretches and casually in the third: a change is noted.
    assert.ok(['polite', 'casual'].includes(lv('린', '깡')));
    const shift = (m.shifts || []).find(x => x.who === '린' && x.why === '말씨');
    assert.ok(shift && shift.after === '반말' && shift.before === '존댓말', JSON.stringify(m.shifts));
    // told to the model and shown in the table
    m.ledger.scene = { ...(m.ledger.scene || {}), present: '깡, 린, 健, 美奈' };
    const now = T.addressNowText(m);
    assert.ok(now.includes('"~다냥"') && /casual speech to 미奈|casual speech to 美奈/.test(now), now);
    const html = T.addressTableHtml(m);
    assert.ok(html.includes('lm-addr-lv') && html.includes('~다냥'), 'table shows both');
    // editing
    assert.strictEqual(T.textToEndings('~だぜ, 냥').map(x => x.end).join(), 'だぜ,냥');
    const lvs = T.textToLevels('린: 존댓말\n잘못된 줄', []);
    assert.strictEqual(lvs.length, 1);
    assert.ok(lvs[0].manual && lvs[0].level === 'polite');
    assert.ok(T.levelsToText({ levels: lvs }).includes('린: 존댓말'));
    console.log('ok speech-style');
})().catch(e => { console.error(e); process.exit(1); });
