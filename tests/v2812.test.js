// v2.8.12: a card that writes its people in English ("Su Qing") while the story writes them in
// Korean ("소청", the Korean reading of 苏晴) used to get two cast entries per person, because
// the spellings share no sound. The card-reading step now also collects the other spellings.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

const failed = [];
async function part(name, fn) {
    try { await fn(); } catch (err) { failed.push(name); console.log(`FAIL ${name}: ${err.message}`); }
}

const CARD = { name: '山茶花開', avatar: 'card.png', description: '# SU QING (苏晴)\nCalm tea seller.\n# LIN YUAN (林远)\nProud sailor.' };
const REPLY = '<cast>[{"name":"Su Qing","aliases":["苏晴","소청"],"core":"Calm tea seller.","speech":"Short sentences.","quotes":[]},'
    + '{"name":"Lin Yuan","aliases":"林远, 임원","core":"Proud sailor.","speech":"","quotes":[]}]</cast>';

function setup() {
    const chat = [
        { is_user: false, name: '山茶花開', mes: '소청이 웃었다. "오늘은 바람이 차구나."', is_system: false, extra: {} },
        { is_user: true, name: 'Me', mes: '임원은 어디 갔어요?', is_system: false, extra: {} },
    ];
    const h = load({ chat });
    h.context.characters = [CARD];
    h.context.characterId = 0;
    h.context.name2 = '山茶花開';
    const T = h.get('({ getSettings, getMemory, extractCast, mergeCast, castFind, emptyCastMember, castText })');
    Object.assign(T.getSettings(), { retries: 0, voiceEnabled: true });
    h.state.reply = REPLY;
    return { h, T };
}
const sent = (h) => h.state.calls.map(c => JSON.stringify(c.args ?? c.messages)).join('\n');

(async () => {
    await part('캐해 정리가 다른 표기를 받아 옴', async () => {
        const { h, T } = setup();
        const list = await T.extractCast(T.getMemory(true));
        assert.strictEqual(JSON.stringify(list[0].aliases), JSON.stringify(['苏晴', '소청']));
        assert.strictEqual(JSON.stringify(list[1].aliases), JSON.stringify(['林远', '임원']), 'comma string accepted');
        const text = sent(h);
        assert.ok(text.includes('aliases'), 'asks for aliases');
        assert.ok(text.includes('story_sample') && text.includes('소청이 웃었다'), 'story sample sent');
    });

    await part('이야기에서 먼저 생긴 한글 칸과 하나로 합침', async () => {
        const { T } = setup();
        const memory = T.getMemory(true);
        const su = T.emptyCastMember('소청');
        su.speech = '하오체를 쓴다.';
        su.quotes.push({ text: '물은 내가 길어 주겠소', at: 0, pinned: false });
        memory.cast.push(su);
        const list = await T.extractCast(memory);
        T.mergeCast(memory, list);
        const names = memory.cast.map(m => m.name);
        assert.strictEqual(names.length, 2, `two people, got ${names.join(',')}`);
        const cao = T.castFind(memory, 'Su Qing');
        assert.ok(cao && cao === T.castFind(memory, '소청') && cao === T.castFind(memory, '苏晴'), 'one entry for all spellings');
        assert.strictEqual(cao.core, 'Calm tea seller.');
        assert.strictEqual(cao.speech, '하오체를 쓴다.', 'story speech kept');
        assert.strictEqual(cao.quotes.length, 1, 'quote kept');
        const block = T.castText(memory, { stable: true });
        assert.strictEqual((block.match(/Core personality/g) || []).length, 2, 'no duplicate entries in the prompt');
    });

    await part('이미 갈라진 두 칸도 캐해 정리를 다시 하면 합쳐짐', async () => {
        const { T } = setup();
        const memory = T.getMemory(true);
        const a = T.emptyCastMember('Su Qing'); a.core = 'Calm tea seller.';
        const b = T.emptyCastMember('소청'); b.speech = '하오체.';
        memory.cast.push(a, b);
        T.mergeCast(memory, await T.extractCast(memory));
        const cao = memory.cast.filter(m => T.castFind(memory, '소청') === m);
        assert.strictEqual(cao.length, 1);
        assert.strictEqual(memory.cast.filter(m => m.core === 'Calm tea seller.').length, 1);
        assert.ok(T.castFind(memory, '소청').speech, 'speech kept (the longer one wins, as before)');
    });

    await part('직함·긴 문구·자기 이름은 별명으로 안 받음', async () => {
        const { h, T } = setup();
        h.state.reply = '<cast>[{"name":"Su Qing","aliases":["Su Qing","Keeper of the Harbor Teahouse and head of the eastern merchants","소청"],"core":"x"}]</cast>';
        const list = await T.extractCast(T.getMemory(true));
        assert.strictEqual(JSON.stringify(list[0].aliases), JSON.stringify(['소청']));
    });

    await part('별명이 없어도 예전처럼 동작', async () => {
        const { h, T } = setup();
        h.state.reply = '<cast>[{"name":"Su Qing","core":"x","speech":"y","quotes":[]}]</cast>';
        const memory = T.getMemory(true);
        T.mergeCast(memory, await T.extractCast(memory));
        assert.strictEqual(memory.cast.length, 1);
        assert.strictEqual(memory.cast[0].name, 'Su Qing');
    });

    if (failed.length) { console.log(`v2812: ${failed.length} failed`); process.exit(1); }
    console.log('v2812: ok');
})();
