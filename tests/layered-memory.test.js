// v2.1.0: the story so far grows by parts instead of being rewritten, the always-on block keeps
// only the newest summaries in full, older ones come back through recall when relevant, rare
// names and search expansions count for the per-turn check, macros, and the record of what went in.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

const node = (i, extra = {}) => ({
    id: `n${i}`, tier: i < 4 ? 'chapter' : 'episode', from: i * 10, to: i * 10 + 9, title: `Title ${i}`,
    text: `Summary ${i}. Kang and Rin walk on. `.repeat(6), importance: 3, keywords: [], ...extra,
});

(async () => {
    // ---------------------------------------------------------------- old chats keep their story so far
    {
        const h = load();
        const T = h.get('({ getMemory, getSettings, syncSagaParts, setSagaParts })');
        h.context.chatMetadata.long_memory = { saga: { text: 'Old story so far.', coversTo: 50 }, timeline: [], ledger: { entries: [] } };
        const m = T.getMemory(false);
        assert.strictEqual(m.saga.parts.length, 1, 'old text becomes one part');
        assert.ok(m.saga.parts[0].legacy, 'marked as from the old way');
        assert.strictEqual(m.saga.parts[0].to, 50);
        assert.strictEqual(m.saga.text, 'Old story so far.', 'text untouched');
        // An older code path (import, /lm-fix) writes saga.text directly: it becomes one part the user owns.
        T.setSagaParts(m, [...m.saga.parts, { id: 'p2', from: 51, to: 90, text: 'Second part.' }], 90);
        assert.strictEqual(m.saga.text, 'Old story so far.\n\nSecond part.');
        T.getMemory(false);
        assert.strictEqual(m.saga.parts.length, 2, 'parts kept while the text matches');
        m.saga.text = 'Rewritten by hand.';
        T.getMemory(false);
        assert.strictEqual(m.saga.parts.length, 1);
        assert.ok(m.saga.parts[0].edited, 'direct write kept as an edited part');
        // A stored copy of the old built-in saga prompt moves to the new wording.
        const P = h.get('({ promptTemplate, PROMPT_DEFS, OLD_SAGA_PROMPTS })');
        const oldText = [...P.OLD_SAGA_PROMPTS.keys()][0];
        T.getSettings().prompts = { saga: oldText };
        assert.ok(/write the next part/.test(P.promptTemplate('saga')), 'old stored prompt mapped');
        T.getSettings().prompts = {};
    }

    // ---------------------------------------------------------------- merging the oldest parts
    {
        const h = load();
        const T = h.get('({ getMemory, getSettings, setSagaParts, condenseSaga, SAGA_OWNER })');
        Object.assign(T.getSettings(), { retries: 0 });
        const m = T.getMemory(true);
        const long = (k) => `Part ${k} text. `.repeat(80).trim();
        T.setSagaParts(m, [
            { id: 'a', from: 0, to: 9, text: long('A') },
            { id: 'b', from: 10, to: 19, text: long('B') },
            { id: 'c', from: 20, to: 29, text: long('C'), edited: true },
            { id: 'd', from: 30, to: 39, text: long('D') },
        ], 39);
        let asked = '';
        h.state.reply = (args) => { asked = JSON.stringify(args); return '<part>\nA and B, shorter.\n</part>'; };
        assert.ok(await T.condenseSaga(m, 300));
        assert.ok(asked.includes('Part A') && asked.includes('Part B') && !asked.includes('Part C') && !asked.includes('Part D'), 'only the oldest parts are sent');
        assert.strictEqual(m.saga.parts[0].text, 'A and B, shorter.');
        assert.strictEqual(m.saga.parts[0].from, 0);
        assert.strictEqual(m.saga.parts[0].to, 19);
        assert.strictEqual(m.saga.parts[1].id, 'c', 'the edited part is never merged');
        assert.strictEqual(m.saga.parts[1].text, long('C'));
        assert.strictEqual(m.saga.parts[2].text, long('D'), 'newer part untouched');
        assert.ok(m.archive.some(x => x.id === 'a' && x.ownerId === T.SAGA_OWNER), 'merged parts stay findable');
    }

    // ---------------------------------------------------------------- layered block
    {
        const h = load();
        const T = h.get('({ getMemory, getSettings, buildMemoryText, buildStableMemoryText, layeredView, memoryBreakdown })');
        const s = T.getSettings();
        Object.assign(s, { coreRecentNodes: 3, voiceEnabled: false, hooksEnabled: false, canonEnabled: false });
        const m = T.getMemory(true);
        m.cursor = 99;
        m.timeline = Array.from({ length: 10 }, (_, i) => node(i, i === 1 ? { starred: true } : {}));
        const text = T.buildStableMemoryText(m);
        for (const i of [7, 8, 9, 1]) assert.ok(text.includes(`Summary ${i}.`), `node ${i} in full`);
        for (const i of [0, 2, 5, 6]) {
            assert.ok(!text.includes(`Summary ${i}.`), `node ${i} not in full`);
            assert.ok(text.includes(`Title ${i} (`), `node ${i} listed by title`);
        }
        assert.ok(/titles only/.test(text) && /<recalled_memories>/.test(text), 'says where the details come from');
        const v = T.layeredView(m);
        assert.strictEqual(v.timeline.length, 4);
        assert.strictEqual(v.earlier.length, 6);
        assert.strictEqual(m.timeline.length, 10, 'stored memory unchanged');
        s.layeredMemory = false;
        const all = T.buildMemoryText(m);
        for (let i = 0; i < 10; i++) assert.ok(all.includes(`Summary ${i}.`), 'off: every summary in full');
        assert.ok(T.memoryBreakdown(m).timeline > 0);
    }

    // ---------------------------------------------------------------- older summaries come back through recall
    {
        const h = load();
        const T = h.get('({ getMemory, getSettings, hybridRecall, recallText, turnFocus })');
        const s = T.getSettings();
        Object.assign(s, { coreRecentNodes: 2, vectorEnabled: false, queryExpansion: false, indexRawMessages: false, indexAllMessages: false, relevantNodes: 1 });
        const m = T.getMemory(true);
        m.cursor = 400;
        m.timeline = [
            node(0, { text: 'Kang and Rin first met at the lighthouse cafe. Rin spilled coffee on Kang.' }),
            node(1, { text: 'Kang and Rin trained with swords in the yard.' }),
            node(2, { text: 'Kang and Rin argued about money at the market.' }),
            node(3, { text: 'Kang and Rin cooked dinner. The lighthouse was mentioned again.' }),
            node(4, { text: 'Kang and Rin rested.' }),
        ];
        h.context.chat.length = 0;
        for (let i = 0; i < 500; i++) h.context.chat.push({ name: 'x', is_user: false, is_system: true, mes: 'old', extra: {} });
        h.context.chat.push({ name: 'Me', is_user: true, is_system: false, mes: 'Do you remember the lighthouse cafe, Rin?', extra: {} });
        const turn = { forTurn: true, focus: T.turnFocus(h.context.chat), recentChat: h.context.chat };
        const r = await T.hybridRecall(m, ['Do you remember the lighthouse cafe, Rin?'], turn);
        const nodes = r.results.filter(x => x.item.kind === 'node');
        assert.strictEqual(nodes.length, 1, 'one older summary (quota)');
        assert.ok(nodes[0].item.display.includes('first met'), 'the relevant older summary');
        assert.ok(nodes[0].why, 'records the shared word');
        assert.ok(!r.results.some(x => x.item.nodeId === 'n3' || x.item.nodeId === 'n4'), 'summaries in the block are not repeated');
        assert.ok(/earlier summary/.test(T.recallText(r.results)));
        // nothing in common: nothing comes back
        h.context.chat[h.context.chat.length - 1].mes = 'What are you doing tomorrow?';
        const r2 = await T.hybridRecall(m, ['What are you doing tomorrow?'], { ...turn, focus: T.turnFocus(h.context.chat) });
        assert.strictEqual(r2.results.filter(x => x.item.kind === 'node').length, 0, 'unrelated turn: no older summary');
        // layering off: summaries are all in the block, so recall never adds them
        s.layeredMemory = false;
        h.context.chat[h.context.chat.length - 1].mes = 'Do you remember the lighthouse cafe, Rin?';
        const r3 = await T.hybridRecall(m, ['lighthouse cafe'], { ...turn, focus: T.turnFocus(h.context.chat) });
        assert.strictEqual(r3.results.filter(x => x.item.kind === 'node').length, 0);
    }

    // ---------------------------------------------------------------- rare names and search expansions
    {
        const h = load();
        const T = h.get('({ getMemory, getSettings, hybridRecall, turnFocus })');
        const s = T.getSettings();
        Object.assign(s, { vectorEnabled: false, queryExpansion: false, indexRawMessages: false, indexAllMessages: false, recallTopK: 5 });
        const m = T.getMemory(true);
        m.cursor = 400;
        m.cast = [{ name: 'Kang', aliases: [] }, { name: 'Rin', aliases: [] }, { name: 'Miru', aliases: [] }].map(x => ({ core: '', speech: '', quotes: [], growth: [], calls: [], endings: [], levels: [], ...x }));
        m.events = [];
        for (let i = 0; i < 12; i++) m.events.push({ id: `e${i}`, from: i * 10, to: i * 10 + 5, text: `Kang and Rin spent day ${i} at home doing chores number${i}.`, importance: 4, characters: ['Kang', 'Rin'] });
        m.events.push({ id: 'miru', from: 200, to: 205, text: 'Miru, Rin\'s rival, challenged Kang to a duel at dawn.', importance: 3, characters: ['Miru', 'Kang'] });
        m.events.push({ id: 'gift', from: 210, to: 215, text: 'Kang gave Rin a silver hairpin.', importance: 3, characters: ['Kang', 'Rin'], tags: ['gift', 'present'] });
        h.context.chat.length = 0;
        for (let i = 0; i < 300; i++) h.context.chat.push({ name: 'x', is_user: false, is_system: true, mes: 'old', extra: {} });
        const say = (text) => { h.context.chat.push({ name: 'Me', is_user: true, is_system: false, mes: text, extra: {} }); return { forTurn: true, focus: T.turnFocus(h.context.chat), recentChat: h.context.chat }; };
        let r = await T.hybridRecall(m, ['Kang and Rin'], say('Kang and Rin.'));
        assert.strictEqual(r.results.length, 0, 'main names alone recall nothing (as in v2.0.6)');
        r = await T.hybridRecall(m, ['Miru'], say('Miru is here.'));
        assert.ok(r.results.some(x => x.item.display.includes('duel')), 'a rare side character name is a topic');
        // the expansion's words count: "present" only appears in the expansion query
        r = await T.hybridRecall(m, ['What did I get you?', 'present gift'], say('What did I get you?'));
        assert.ok(r.results.some(x => x.item.display.includes('hairpin')), 'expansion words pass the check');
        r = await T.hybridRecall(m, ['What did I get you?'], say('What did I get you?'));
        assert.ok(!r.results.some(x => x.item.display.includes('hairpin')), 'without expansion it does not');
    }

    // ---------------------------------------------------------------- event tags are kept
    {
        const h = load();
        const T = h.get('({ getSettings, parseEvents, summarySystemPrompt })');
        T.getSettings().eventsEnabled = true;
        const ev = T.parseEvents('[{"text":"Kang met Rin.","tags":["first meeting","cafe"],"importance":4}]');
        assert.strictEqual(JSON.stringify(ev[0].tags), '["first meeting","cafe"]');
        assert.ok(/theme words/.test(T.summarySystemPrompt()), 'asks for theme words');
    }

    // ---------------------------------------------------------------- macros and the record of what went in
    {
        const h = load();
        const T = h.get('({ getMemory, getSettings, refreshInjection, macroValue, macroTexts, PROMPT_KEY_MAIN, PROMPT_KEY_ANCHOR, PROMPT_KEY_RECALL })');
        const s = T.getSettings();
        Object.assign(s, { vectorEnabled: false, queryExpansion: false, indexRawMessages: false, indexAllMessages: false });
        const m = T.getMemory(true);
        m.cursor = 9;
        m.timeline = [node(5, { text: 'Kang found a key.' })];
        T.refreshInjection();
        assert.ok(h.prompts[T.PROMPT_KEY_MAIN].includes('Kang found a key.'), 'auto: placed');
        assert.strictEqual(T.macroValue('main'), '', 'auto: the macro stays empty (no double)');
        s.injectMode = 'macro';
        T.refreshInjection();
        assert.strictEqual(h.prompts[T.PROMPT_KEY_MAIN], '', 'macro: not placed');
        assert.strictEqual(h.prompts[T.PROMPT_KEY_ANCHOR], '');
        assert.strictEqual(h.prompts[T.PROMPT_KEY_RECALL], '');
        assert.ok(T.macroValue('main').includes('Kang found a key.'), 'macro: the text is in the macro');
        assert.ok(T.macroValue('all').includes('Kang found a key.'));

        // the interceptor keeps a record of the layers and the recalled items
        h.context.chat.push({ name: 'Me', is_user: true, is_system: false, mes: 'Where is the key?', extra: {} });
        await h.get('globalThis.longMemoryInterceptor')(h.context.chat, 8000, null, 'normal');
        const li = h.get('lastInjection');
        assert.ok(li && li.main.tokens > 0, 'record kept');
        assert.ok(li.main.sections.some(x => x.label === '최근 요약'), 'sections named in Korean');
        assert.strictEqual(li.mode, 'macro');
        assert.ok(Array.isArray(li.recall.items));
    }
    console.log('ok');
})().catch(e => { console.error(e); process.exit(1); });
