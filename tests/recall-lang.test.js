// 1.9.98: keyword recall across scripts and word forms.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
(async () => {
    const h = load({ chat: makeChat(4) });
    const T = h.get('({ bm25Search, tokenize, enStem, toSimplified, normName })');
    const corpus = [
        'Elena broke her teacup in the kitchen.',
        'Kang studies the old maps every night.',
        '結衣は時計を引き出しに隠した。',
        '陳遠記得那把劍。',
        '蓮は庭で待っていた。',
        'アリアは港へ向かった。',
        '깡은 항구에서 반지를 받았다.',
        'The weather was calm and nothing happened.',
    ].map((text, i) => ({ hash: `h${i}`, text }));
    const first = (q) => T.bm25Search(corpus, q, 3)[0]?.text || '';
    assert.ok(first('What did Elena break?').startsWith('Elena'), 'broke = break');
    assert.ok(first('Kang studying the map').startsWith('Kang'), 'studying / maps');
    assert.ok(first('時計はどこに隠す').startsWith('結衣'), '隠した = 隠す');
    assert.ok(first('陈远记得什么').startsWith('陳遠'), 'simplified question, traditional memory');
    assert.ok(first('蓮はどこ').startsWith('蓮'), 'one-kanji name');
    assert.ok(first('ｱﾘｱはどこ').startsWith('アリア'), 'half-width kana');
    assert.ok(first('깡이 받은 반지').startsWith('깡'), 'Korean unchanged');
    assert.strictEqual(T.enStem('stopped'), T.enStem('stop'));
    assert.strictEqual(T.enStem('making'), T.enStem('make'));
    assert.strictEqual(T.enStem('hid'), T.enStem('hide'));
    assert.strictEqual(T.enStem('kiss'), 'kiss');
    assert.strictEqual(T.normName('Ｅｌｅｎａ'), T.normName('elena'));
    assert.strictEqual(T.normName('陳遠'), T.normName('陈远'));
    assert.strictEqual(T.toSimplified('結衣'), T.toSimplified('結衣'));
    console.log('ok recall-lang');
})().catch(e => { console.error(e); process.exit(1); });
