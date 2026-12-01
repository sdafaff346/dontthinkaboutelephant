// Continuing with no new user message (empty send, continue, or the AI writing both sides):
// recall follows the latest message, stays small, skips original dialogue and tells the model
// to keep the current scene. Scenes still visible in the recent chat are never re-sent.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    const chat = [];
    for (let i = 0; i < 70; i++) chat.push({ name: i % 2 ? 'Rin' : 'Me', is_user: false, mes: `filler line ${i}`, is_system: i < 40, extra: {} });
    // a heated scene a few turns ago, still visible
    chat[60].mes = 'Rin kissed Me on the sofa, the night grew heated.';
    chat[66].mes = 'Morning came. Rin made coffee.';
    chat[69].mes = 'Rin: So what do you want to do tomorrow? Maybe the park?';
    const h = load({ chat });
    const T = h.get('({ getSettings, getMemory, hybridRecall, recallQuery, recallText, isNoInputTurn, refreshRecall })');
    const s = T.getSettings();
    Object.assign(s, { vectorEnabled: false, queryExpansion: false, recallTopK: 6, indexRawMessages: true, indexAllMessages: true, keepRecent: 2, recallScan: 6 });
    const m = T.getMemory(true);
    m.cursor = 39;
    m.events = [
        { id: 'old', from: 5, to: 6, text: 'Rin and Me went to the park last spring.', keywords: ['park'], importance: 3 },
        { id: 'recent', from: 60, to: 60, text: 'Rin kissed Me on the sofa; the night grew heated.', keywords: ['sofa', 'kissed'], importance: 5 },
    ];

    // detection
    assert.strictEqual(T.isNoInputTurn(chat, 'normal'), true, 'latest message is the AI\'s');
    assert.strictEqual(T.isNoInputTurn([...chat, { is_user: true, mes: 'hi' }], 'normal'), false);
    assert.strictEqual(T.isNoInputTurn([...chat, { is_user: true, mes: 'hi' }], 'continue'), true);

    // the query leans on the latest message only
    const q = T.recallQuery(chat, { noInput: true });
    assert.ok(!q.includes('heated') && (q.match(/tomorrow/g) || []).length === 3, 'latest message weighs most, older scene left out');

    // things still visible in the recent chat are not recalled as "earlier moments"
    const r = await T.hybridRecall(m, ['Rin kissed Me on the sofa park'], { forTurn: true });
    assert.ok(r.results.every(x => !(x.item.from >= 40)), 'nothing from the visible recent chat');
    assert.ok(r.results.some(x => x.item.display.includes('park')), 'older hidden memory still found');

    // the recall block gets the continue-the-scene line
    const text = await T.refreshRecall(chat, { noInput: true });
    assert.ok(/no new message from the user/.test(text), 'guard line present');
    assert.ok(!/original dialogue/.test(text), 'no raw dialogue on a no-input turn');
    assert.ok(!/no new message/.test(T.recallText(r.results)), 'normal turns unchanged');
    console.log('no-input recall ok');
})().catch(e => { console.error(e); process.exit(1); });
