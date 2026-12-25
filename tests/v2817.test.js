'use strict';
// v2.8.17: nicknames in a relationship note go most used first with their counts (prompt and
// memory book), near-copies of the same moment are recalled once, and word variants meet in
// keyword search (hiragana verb endings, British / American spelling).
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    // ---------------------------------------------------------------- nicknames
    {
        const h = load();
        const T = h.get('({ getSettings, getMemory, nicknameRun, nicknameOrderedValue, nicknameLineHtml, ledgerText, tokenize, hybridRecall })');
        h.context.name1 = 'Miru';
        h.context.name2 = 'Kang';
        const chat = h.context.chat;
        chat.length = 0;
        const add = (u, mes) => chat.push({ name: u ? 'Miru' : 'Kang', is_user: u, is_system: false, mes, extra: {} });
        for (let i = 0; i < 6; i++) add(true, 'Hey babe, come here. babe!');
        add(true, 'Okay, Captain.');
        for (let i = 0; i < 3; i++) add(true, 'Captain, look.');
        add(false, 'sunshine sunshine sunshine babe'); // the other side: not counted for Miru
        add(true, "That's my brother's cat."); // "bro" is not in "brother"
        add(true, 'newest line: sunshine sunshine sunshine sunshine'); // after the cursor: not counted
        const m = T.getMemory(true);
        m.cursor = chat.length - 2;
        const entry = { id: 'r', cat: 'relation', key: 'Miru -> Kang', value: "Close partner. Calls him 'sunshine', 'bro', 'Captain', 'babe', and 'my rock' (when worried). Started using 'Captain' at the harbor.", importance: 3, status: 'open' };
        m.ledger.entries = [entry];

        const run = T.nicknameRun(entry.value);
        assert.strictEqual(run.items.length, 5, 'finds the list, not the later lone quote');
        const v = T.nicknameOrderedValue(entry, m);
        assert.ok(v.startsWith("Close partner. Calls him (most used first; ×N = times used in the story, the rest are rare) 'babe' ×12, 'Captain' ×4,"), v);
        assert.ok(v.includes("'sunshine', 'bro', 'my rock' (when worried). Started using 'Captain' at the harbor."), 'unused keep their order, the rest of the note stays');
        assert.ok(!/'bro' ×/.test(v), 'bro not counted inside brother');

        const prompt = T.ledgerText(m.ledger, { nicknames: m });
        assert.ok(prompt.includes("'babe' ×12"), 'prompt is ordered');
        assert.ok(!T.ledgerText(m.ledger).includes('×'), 'summary prompts get the note as stored');
        assert.strictEqual(entry.value.includes('×'), false, 'stored note unchanged');

        const html = T.nicknameLineHtml(entry, m);
        assert.ok(html.indexOf('babe') < html.indexOf('Captain') && html.includes('12번'), 'memory book line');
        assert.ok(html.includes('그대로 부른 적 없는 말 3개'));

        // New messages after the summary do not change the prompt (prompt cache).
        add(true, 'Captain Captain Captain Captain Captain Captain Captain Captain Captain');
        assert.strictEqual(T.nicknameOrderedValue(entry, m), v, 'same until the next summary');

        // Lists of two, or a note with no list, stay as they are.
        assert.strictEqual(T.nicknameOrderedValue({ ...entry, value: "Calls him 'babe' and 'Captain'." }, m), "Calls him 'babe' and 'Captain'.");
        assert.strictEqual(T.nicknameOrderedValue({ ...entry, cat: 'fact' }, m), entry.value);

        // Korean and Japanese names are counted inside words too (no spaces around them).
        chat.length = 0;
        for (let i = 0; i < 3; i++) chat.push({ name: 'Kang', is_user: false, is_system: false, mes: '자기야, 밥 먹었어? 꼬맹이는 어디 갔어?', extra: {} });
        chat.push({ name: 'Kang', is_user: false, is_system: false, mes: '아가씨, 그만.', extra: {} });
        m.cursor = chat.length - 1;
        const ko = { ...entry, key: 'Kang -> Miru', value: "부르는 말: '아가씨', '꼬맹이', '자기', '공주님'." };
        const kv = T.nicknameOrderedValue(ko, m);
        assert.ok(kv.includes("'꼬맹이' ×3, '자기' ×3, '아가씨' ×1, '공주님'"), kv);

        // ---------------------------------------------------------------- word variants
        const has = (a, b) => T.tokenize(a).some(t => T.tokenize(b).includes(t));
        assert.ok(has('colour', 'color') && has('realised', 'realize') && has('centre', 'center'), 'British / American');
        assert.ok(!has('your', 'yor'), 'short words untouched');
        assert.ok(has('たべた', 'たべます') && has('たべない', 'たべる'), 'hiragana verb forms meet');
        assert.ok(has('はしった', 'はしって'), 'te / ta forms');

        // ---------------------------------------------------------------- near-copies
        Object.assign(T.getSettings(), { vectorEnabled: false, queryExpansion: false, indexRawMessages: false, indexAllMessages: false, recallTopK: 3, recallTokenBudget: 4000 });
        m.cursor = 400;
        m.events = [
            { id: 'a', from: 100, to: 104, text: 'Miru hid the silver key under the lighthouse stairs before the storm.', importance: 4 },
            { id: 'b', from: 102, to: 103, text: 'Before the storm, Miru hid the silver key under the lighthouse stairs.', importance: 3 },
            { id: 'c', from: 200, to: 204, text: 'Miru hid the silver key under the lighthouse stairs again after the storm.', importance: 3 },
        ];
        m.timeline = [];
        chat.length = 0;
        for (let i = 0; i < 410; i++) chat.push({ name: 'x', is_user: false, is_system: true, mes: 'old', extra: {} });
        const r = await T.hybridRecall(m, ['silver key lighthouse storm']);
        const ids = r.results.map(x => x.item.text);
        assert.strictEqual(r.results.length, 2, 'the copy of the same moment is dropped');
        assert.ok(ids.some(t => t.includes('again after')), 'a different moment in similar words stays');
    }
    console.log('v2817 ok');
})().catch(e => { console.error(e); process.exit(1); });
