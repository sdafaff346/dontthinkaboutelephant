// 1.9.98: address words and speakers in Japanese, Chinese, English and Korean.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
(async () => {
    const h = load({ chat: makeChat(4) });
    const T = h.get('({ topWord, addressWords, countWord, quoteSpeaker, attributedSpeech, termShown, vocativeIn })');
    const top = (t, k) => T.topWord(t, T.addressWords(t, k));

    // --- Japanese
    assert.strictEqual(top('「君はどうする？」「それは君の問題だ」', 'you'), '君', '君 as "you" counts');
    assert.strictEqual(top('「たけし君、来て」「田中君はどこ」', 'you'), '', '-kun after a name does not');
    assert.strictEqual(top('「オレ様が来た」「オレ様に任せろ」', 'self'), 'オレ様', 'longer word wins over the part inside it');
    assert.strictEqual(top('「くわしい話はくわしい人に」', 'self'), '', 'わし inside くわしい is not わし');
    assert.strictEqual(top('「わしは知らん。わしに聞くな」', 'self'), 'わし');
    // --- Chinese: its own list, and Japanese-only words do not fire
    assert.strictEqual(top('“本座今日不杀你。”“本座说过的话，从不收回。”', 'self'), '本座');
    assert.strictEqual(top('“在下姓林。”“在下告辞。”', 'self'), '在下');
    assert.strictEqual(top('“这是私人的事，私下说。”', 'self'), '', '私 in Chinese is "private"');
    assert.strictEqual(top('“您好。”“您请坐。”', 'you'), '您');
    assert.strictEqual(top('“你来了。你看。你走吧。你呢？你好。您请。您好。”', 'you'), '', 'a few polite turns among plain 你 are not a habit');
    // --- Korean transliteration, unchanged
    assert.strictEqual(top('"오레가 할게." "오레는 안 져."', 'self'), '오레');
    assert.strictEqual(top('"너무 좋아." "너무해."', 'you'), '', '너무 is not 너');
    // --- English terms are whole words
    assert.ok(T.termShown('"Are you kidding me?"', 'kid') === false);
    assert.ok(T.termShown('"Come here, kid."', 'kid'));
    assert.ok(T.termShown('"Yes, My  Lord."', 'my lord'));
    assert.ok(T.termShown('「美奈ちゃん」', '美奈ちゃん'));
    assert.ok(T.termShown('ｱﾘｱ、待って', 'アリア'), 'half-width kana match');

    // --- who said a quote
    const names = ['깡', '린', '健', '美奈', '林远', '苏晴', 'Kang', 'Rin'];
    const who = (body) => {
        const m = body.match(/「([^」]+)」|"([^"]+)"|“([^”]+)”|‘([^’]+)’/);
        const i = m.index;
        return T.quoteSpeaker(m[1] || m[2] || m[3] || m[4], body.slice(Math.max(0, i - 60), i), body.slice(i + m[0].length, i + m[0].length + 40), names);
    };
    assert.strictEqual(who('깡은 린에게 다가가 말했다. "가자."'), '깡', 'subject over the person spoken to');
    assert.strictEqual(who('"가자." 깡이 웃었다.'), '깡');
    assert.strictEqual(who('"린아, 가자."라고 깡이 말했다.'), '깡', 'vocative 린아 is the listener');
    assert.strictEqual(who('健は美奈に言った。「行こう」'), '健');
    assert.strictEqual(who('「美奈、行くぞ」と健が言った。'), '健');
    assert.strictEqual(who('林远对苏晴说：“走吧。”'), '林远', '对 marks the listener');
    assert.strictEqual(who('“走吧，苏晴。”林远道。'), '林远');
    assert.strictEqual(who('Rin looked up. "Fine," said Kang.'), 'Kang', 'said Kang');
    assert.strictEqual(who('Rin turned. ‘Let us go,’ Kang said.'), 'Kang', 'curly single quotes');
    const lines = ["[#3] Narrator: Kang grinned. 'Come here, kid,' Kang said. The boys' bags fell; don't ask."];
    assert.ok(T.attributedSpeech(lines, 'Kang', names).includes('Come here, kid'), 'straight single quotes');
    assert.ok(!T.attributedSpeech(lines, 'Kang', names).includes('bags'), 'apostrophes are not quotes');
    // a speech verb that belongs to the next quote does not make the following name the speaker
    const L2 = ['[#1] N: 健は美奈に言った。「オレ様に任せろだぜ」「美奈、行くんだぜ」と健が言った。桜(さくら)が来た。'];
    assert.ok(T.attributedSpeech(L2, '健', ['健', '美奈', '桜']).includes('オレ様'));
    assert.strictEqual(T.attributedSpeech(L2, '桜', ['健', '美奈', '桜']), '');
    const L3 = ['[#1] N: 林远对苏晴说：“本座今日不走。”苏晴低声道：“您请留步。”林远道：“本座说过的话，从不收回。”'];
    assert.strictEqual(T.attributedSpeech(L3, '苏晴', ['林远', '苏晴']), '您请留步。', 'a verb opening the next quote is not a tag');
    assert.ok(T.attributedSpeech(L3, '林远', ['林远', '苏晴']).includes('本座今日不走'));
    console.log('ok address-lang');
})().catch(e => { console.error(e); process.exit(1); });
