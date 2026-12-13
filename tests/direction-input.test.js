// 전개지시M puts the user's direction into the prompt after this extension runs, so the chat
// shows only the AI's last message. Its world-info scan copy counts as this turn's input: the
// turn is not "no input", the direction steers the search, and continue stays a continue.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    const chat = [];
    for (let i = 0; i < 70; i++) chat.push({ name: i % 2 ? 'Rin' : 'Me', is_user: false, mes: `filler line ${i}`, is_system: i < 40, extra: {} });
    chat[69].mes = 'Rin: So what do you want to do tomorrow?';
    const h = load({ chat });
    const T = h.get('({ getSettings, getMemory, recallQuery, recallText, turnFocus, isNoInputTurn, refreshRecall })');
    const s = T.getSettings();
    Object.assign(s, { vectorEnabled: false, queryExpansion: false, recallTopK: 6, keepRecent: 2, recallScan: 6 });
    const m = T.getMemory(true);
    m.cursor = 39;
    m.events = [
        { id: 'lake', from: 5, to: 6, text: 'Rin and Me rowed a boat across the frozen lake last winter.', keywords: ['lake', 'boat'], importance: 3 },
    ];

    // without a direction: unchanged behaviour
    assert.strictEqual(T.isNoInputTurn(chat, 'normal'), true);
    assert.ok(!T.recallQuery(chat).includes('lake'));

    // an empty direction (extension turned off) changes nothing
    h.context.extensionPrompts = { 'Direction-Manager-DB-wi-scan': { value: '   ', position: -1 } };
    assert.strictEqual(T.isNoInputTurn(chat, 'normal'), true, 'empty direction is no input');

    h.context.extensionPrompts = { 'Direction-Manager-DB-wi-scan': { value: 'Me: Let us go back to the lake and take the boat out.', position: -1 } };
    assert.strictEqual(T.isNoInputTurn(chat, 'normal'), false, 'direction counts as input');
    assert.strictEqual(T.isNoInputTurn(chat, 'continue'), true, 'continue stays a continue');
    assert.ok(T.recallQuery(chat).includes('lake'), 'direction is in the search');
    assert.ok(T.recallQuery(chat, { noInput: true }).includes('lake'), 'also when continuing');
    assert.ok(T.turnFocus(chat).includes('lake'), 'direction passes the topic gate');

    const text = await T.refreshRecall(chat, { noInput: false });
    assert.ok(/frozen lake/.test(text), 'memory found through the direction');
    assert.ok(!/no new message/.test(text), 'no continue-the-scene line');

    // the continue-the-scene line now yields to other instructions
    const cont = T.recallText([{ item: { kind: 'event', from: 5, to: 6, display: 'x' } }], { noInput: true });
    assert.ok(/If other instructions in this prompt set out what happens next, follow them\./.test(cont));
    console.log('direction input ok');
})().catch(e => { console.error(e); process.exit(1); });
