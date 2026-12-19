// v2.8.12: a card that writes its people in English ("Cao Cao") while the story writes them in
// Korean ("조조", the Korean reading of 曹操) used to get two cast entries per person, because
// the spellings share no sound. The card-reading step now also collects the other spellings.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

const failed = [];
async function part(name, fn) {
    try { await fn(); } catch (err) { failed.push(name); console.log(`FAIL ${name}: ${err.message}`); }
}

const CARD = { name: '三國志', avatar: 'sg.png', description: '# CAO CAO (曹操)\nPragmatic warlord.\n# LÜ BU (呂布)\nProud warrior.' };
const REPLY = '<cast>[{"name":"Cao Cao","aliases":["曹操","조조"],"core":"Pragmatic warlord.","speech":"Short sentences.","quotes":[]},'
    + '{"name":"Lü Bu","aliases":"呂布, 여포","core":"Proud warrior.","speech":"","quotes":[]}]</cast>';

function setup() {
    const chat = [
        { is_user: false, name: '三國志', mes: '조조가 웃었다. "낭자, 물은 내가 길어 주겠소."', is_system: false, extra: {} },
        { is_user: true, name: 'Me', mes: '여포는 어디 갔어요?', is_system: false, extra: {} },
    ];
    const h = load({ chat });
    h.context.characters = [CARD];
    h.context.characterId = 0;
    h.context.name2 = '三國志';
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
        assert.strictEqual(JSON.stringify(list[0].aliases), JSON.stringify(['曹操', '조조']));
        assert.strictEqual(JSON.stringify(list[1].aliases), JSON.stringify(['呂布', '여포']), 'comma string accepted');
        const text = sent(h);
        assert.ok(text.includes('aliases'), 'asks for aliases');
        assert.ok(text.includes('story_sample') && text.includes('조조가 웃었다'), 'story sample sent');
    });

    await part('이야기에서 먼저 생긴 한글 칸과 하나로 합침', async () => {
        const { T } = setup();
        const memory = T.getMemory(true);
        const jojo = T.emptyCastMember('조조');
        jojo.speech = '하오체를 쓴다.';
        jojo.quotes.push({ text: '물은 내가 길어 주겠소', at: 0, pinned: false });
        memory.cast.push(jojo);
        const list = await T.extractCast(memory);
        T.mergeCast(memory, list);
        const names = memory.cast.map(m => m.name);
        assert.strictEqual(names.length, 2, `two people, got ${names.join(',')}`);
        const cao = T.castFind(memory, 'Cao Cao');
        assert.ok(cao && cao === T.castFind(memory, '조조') && cao === T.castFind(memory, '曹操'), 'one entry for all spellings');
        assert.strictEqual(cao.core, 'Pragmatic warlord.');
        assert.strictEqual(cao.speech, '하오체를 쓴다.', 'story speech kept');
        assert.strictEqual(cao.quotes.length, 1, 'quote kept');
        const block = T.castText(memory, { stable: true });
        assert.strictEqual((block.match(/Core personality/g) || []).length, 2, 'no duplicate entries in the prompt');
    });

    await part('이미 갈라진 두 칸도 캐해 정리를 다시 하면 합쳐짐', async () => {
        const { T } = setup();
        const memory = T.getMemory(true);
        const a = T.emptyCastMember('Cao Cao'); a.core = 'Pragmatic warlord.';
        const b = T.emptyCastMember('조조'); b.speech = '하오체.';
        memory.cast.push(a, b);
        T.mergeCast(memory, await T.extractCast(memory));
        const cao = memory.cast.filter(m => T.castFind(memory, '조조') === m);
        assert.strictEqual(cao.length, 1);
        assert.strictEqual(memory.cast.filter(m => m.core === 'Pragmatic warlord.').length, 1);
        assert.ok(T.castFind(memory, '조조').speech, 'speech kept (the longer one wins, as before)');
    });

    await part('직함·긴 문구·자기 이름은 별명으로 안 받음', async () => {
        const { h, T } = setup();
        h.state.reply = '<cast>[{"name":"Cao Cao","aliases":["Cao Cao","Governor of Yan Province and commander of the eastern armies","조조"],"core":"x"}]</cast>';
        const list = await T.extractCast(T.getMemory(true));
        assert.strictEqual(JSON.stringify(list[0].aliases), JSON.stringify(['조조']));
    });

    await part('별명이 없어도 예전처럼 동작', async () => {
        const { h, T } = setup();
        h.state.reply = '<cast>[{"name":"Cao Cao","core":"x","speech":"y","quotes":[]}]</cast>';
        const memory = T.getMemory(true);
        T.mergeCast(memory, await T.extractCast(memory));
        assert.strictEqual(memory.cast.length, 1);
        assert.strictEqual(memory.cast[0].name, 'Cao Cao');
    });

    if (failed.length) { console.log(`v2812: ${failed.length} failed`); process.exit(1); }
    console.log('v2812: ok');
})();
