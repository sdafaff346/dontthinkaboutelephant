// v2.8.4: a twist made up in one reply ("the pipe and the drinking were only an act") was
// written down as a fact because the summary never saw the character card. Now the card goes
// along as a reference, with a rule to record such a twist only as something said in that scene,
// and the memory block tells the reply model that the card decides who the characters are.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

const chat = makeChat(40, (i) => (i % 2 ? `Leo는 매실주 잔을 들고 웃었다. 번호 ${i}.` : `린은 운전하면 안 된다고 말했다. 번호 ${i}.`));
const reply = '<episode>\ntitle: 밤\nwhen:\nimportance: 3\nkeywords: 매실주\nsummary:\nLeo는 매실주를 마셨고 린은 운전을 말렸다.\n</episode>\n<ledger>[]</ledger>';
const card = (name, description) => ({ name, avatar: `${name}.png`, description, personality: '허세 가득한 선장', first_mes: 'FIRST-MESSAGE-TEXT', mes_example: 'EXAMPLE-TEXT', data: {} });

(async () => {
    // --- the card goes to the summary, without the first message or examples, with the rule
    {
        const h = load({ chat });
        Object.assign(h.context, { characters: [card('Leo', '체취: 희미한 파이프 연기. 비싼 매실주를 좋아함. ' + '가'.repeat(5000))], characterId: 0 });
        const T = h.get('({ getSettings, runCompress })');
        Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, voiceEnabled: false, hooksEnabled: false, keepRecent: 10, batchMessages: 40, autoCompact: false, verifySummaries: 'off', eventsEnabled: false, changesEnabled: false });
        const prompts = [];
        h.state.reply = (args) => { prompts.push(args.prompt); return reply; };
        await T.runCompress({ all: true });
        const p = prompts[0];
        assert.ok(p, 'summary was asked');
        const block = (p.match(/<character_card>([\s\S]*?)<\/character_card>/) || [])[1];
        assert.ok(block && /파이프 연기/.test(block) && /매실주를 좋아함/.test(block), 'card description is in the summary prompt');
        assert.ok(!/FIRST-MESSAGE-TEXT|EXAMPLE-TEXT/.test(p), 'first message and examples stay out');
        assert.ok(block.length < 3200, `card is kept short: ${block.length}`);
        assert.ok(/only an act or a lie/.test(p) && /said or claimed it in that scene/.test(p), 'the twist rule is there');
        // the memory block tells the reply model the card wins
        const main = h.prompts.long_memory_main || Object.values(h.prompts).join('\n');
        assert.ok(/comes from the character card/.test(main), 'card-first note is injected');
    }

    // --- no card: nothing extra
    {
        const h = load({ chat });
        const T = h.get('({ summaryUserPrompt, getMemory })');
        const p = T.summaryUserPrompt(T.getMemory(true), { from: 0, to: 1, lines: ['a', 'b'], indices: [0, 1] });
        assert.ok(!/<character_card>/.test(p) && !/only an act/.test(p), 'no card block without a card');
    }

    // --- a group shares the budget
    {
        const h = load({ chat });
        Object.assign(h.context, { characters: [card('A', 'ㄱ'.repeat(4000)), card('B', 'ㄴ'.repeat(4000))], groupId: 'g', groups: [{ id: 'g', members: ['A.png', 'B.png'] }] });
        const T = h.get('({ cardReferenceText })');
        const t = T.cardReferenceText();
        assert.ok(/## A/.test(t) && /## B/.test(t), 'both members');
        assert.ok(t.length < 3100, `shared budget: ${t.length}`);
    }
    // --- the scene-note update (it writes the ledger) gets the card and the rule too
    {
        const h = load({ chat: makeChat(80) });
        Object.assign(h.context, { characters: [card('Leo', '희미한 파이프 연기. 비싼 매실주를 좋아함.')], characterId: 0 });
        const T = h.get('({ getSettings, getMemory, afterTurn })');
        Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, checkDoubleCheck: false, voiceEnabled: false, checkContradictions: false, liveStateUpdate: true, liveEvery: 1, hooksEnabled: false });
        T.getMemory(true).cursor = 30;
        const prompts = [];
        h.state.reply = (args) => { prompts.push(args.prompt); return '<ledger>[]</ledger>'; };
        await T.afterTurn(79);
        assert.ok(prompts.length, 'scene notes were updated');
        assert.ok(/<character_card>[\s\S]*매실주를 좋아함/.test(prompts[0]) && /do not write it into the ledger as a fact/.test(prompts[0]), 'card and rule in the scene-note update');
    }
    // --- a long card: the lines the messages touch go along, even deep inside the card
    {
        const filler = Array.from({ length: 120 }, (_, i) => `- Trivia ${i}: collects old compasses number ${i} and argues about tides.`).join('\n');
        const desc = `# Leo\n- Age: 41\n${filler}\n- Scent: cedar oil, sea salt, faint pipe smoke, old rope.\n${filler}\n- Likes: chess by the window, overpriced plum wine, wool socks.\n${filler}`;
        const h = load({ chat });
        Object.assign(h.context, { characters: [card('Leo', desc)], characterId: 0 });
        const T = h.get('({ cardReferenceText })');
        const t = T.cardReferenceText('Leo: "Listen, I never actually smoke the pipe, and I barely touch plum wine. It is all for show."');
        assert.ok(desc.length > 15000 && t.length <= 3100, `kept short: ${t.length}`);
        assert.ok(/faint pipe smoke/.test(t), 'the scent line deep in the card is picked');
        assert.ok(/overpriced plum wine/.test(t), 'the wine line is picked');
        assert.ok(/- Age: 41/.test(t), 'the start of the card is kept');
        assert.ok(!/Trivia 119/.test(t), 'unrelated lines stay out');
        const order = t.indexOf('faint pipe') < t.indexOf('overpriced plum wine');
        assert.ok(order, 'card order is kept');
    }
    console.log('v284 ok');
})().catch((e) => { console.error(e); process.exit(1); });
