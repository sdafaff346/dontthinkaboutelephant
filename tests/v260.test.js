// v2.6.0: a little more recall when the user asks about the past, a sure place for someone named
// after a long absence, the memory kept to a quarter of a small model's context, the "지난 이야기"
// popup after a day away, and a diagnostics text with no story, names or keys.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

const blank = (x) => ({ core: '', speech: '', quotes: [], growth: [], calls: [], endings: [], levels: [], aliases: [], ...x });

function story(h, T) {
    const s = T.getSettings();
    Object.assign(s, { vectorEnabled: false, queryExpansion: false, indexRawMessages: false, indexAllMessages: false, recallTopK: 2, recallTokenBudget: 4000 });
    const m = T.getMemory(true);
    m.cursor = 400;
    m.cast = [blank({ name: 'Me' }), blank({ name: 'Rin' }), blank({ name: '하나', aliases: ['Hana'] })];
    m.events = [];
    for (let i = 0; i < 10; i++) m.events.push({ id: `e${i}`, from: i * 10, to: i * 10 + 5, text: `Rin and Me walked on day ${i} and talked about ${i < 5 ? 'the storm' : `bread${i}`}.`, importance: 4, characters: ['Rin'] });
    m.events.push({ id: 'hana', from: 150, to: 155, text: '하나 left the village after the flood, promising to write.', importance: 3, characters: ['하나'] });
    h.context.chat.length = 0;
    for (let i = 0; i < 300; i++) h.context.chat.push({ name: 'x', is_user: false, is_system: true, mes: 'old', extra: {} });
    for (let i = 0; i < 6; i++) h.context.chat.push({ name: i % 2 ? 'Rin' : 'Me', is_user: !(i % 2), is_system: false, mes: 'We sit by the fire.', extra: {} });
    return m;
}

const say = (h, T, text) => {
    h.context.chat.push({ name: 'Me', is_user: true, is_system: false, mes: text, extra: {} });
    return { forTurn: true, focus: T.turnFocus(h.context.chat), recentChat: h.context.chat };
};

(async () => {
    // ---------------------------------------------------------------- reminiscing
    {
        const h = load();
        const T = h.get('({ getMemory, getSettings, hybridRecall, turnFocus, reminisceCue })');
        for (const t of ['그때 기억나?', '처음 만났을 때 말이야', 'Do you remember the lighthouse?', '那天的事你还记得吗', 'あの日のこと覚えてる?']) assert.ok(T.reminisceCue(t), `cue: ${t}`);
        for (const t of ['배고파', 'What are you doing tomorrow?', '기억력이 좋네', '']) assert.strictEqual(T.reminisceCue(t), '', `no cue: ${t}`);
        const m = story(h, T);
        let r = await T.hybridRecall(m, ['the storm'], say(h, T, 'The storm.'));
        const plain = r.results.length;
        assert.strictEqual(plain, 2, 'usual topK');
        assert.strictEqual(r.reminisce, '');
        h.context.chat.pop();
        r = await T.hybridRecall(m, ['the storm'], say(h, T, 'Do you remember the storm?'));
        assert.strictEqual(r.reminisce.toLowerCase(), 'remember');
        assert.strictEqual(r.results.length, 3, 'one more on a reminiscing turn');
        // the AI's own "그때" does not count: only the user's latest message
        h.context.chat.push({ name: 'Rin', is_user: false, is_system: false, mes: 'Do you remember the storm? 그때 말이야.', extra: {} });
        r = await T.hybridRecall(m, ['the storm'], { forTurn: true, focus: T.turnFocus(h.context.chat), recentChat: h.context.chat });
        assert.strictEqual(r.reminisce, '', 'no cue from the AI');
        // not a per-turn recall (questions, tools): unchanged
        r = await T.hybridRecall(m, ['Do you remember the storm?']);
        assert.strictEqual(r.reminisce, '');
    }

    // ---------------------------------------------------------------- someone named after a long absence
    {
        const h = load();
        const T = h.get('({ getMemory, getSettings, hybridRecall, turnFocus, recallText })');
        const m = story(h, T);
        // "하나는 요즘 뭐 해?" shares no word with the note about 하나: it still comes back
        let r = await T.hybridRecall(m, ['하나는 요즘 뭐 해?'], say(h, T, '하나는 요즘 뭐 해?'));
        assert.ok(r.results.some(x => x.item.display.includes('left the village')), 'her memory is sure to come back');
        assert.ok(r.results.some(x => x.why === '이름: 하나'), 'records why');
        assert.strictEqual(r.named.join(), '하나');
        // in the recent chat already: no sure place (the usual gate decides)
        h.context.chat.splice(h.context.chat.length - 2, 0, { name: 'Rin', is_user: false, is_system: false, mes: '하나가 편지를 보냈어.', extra: {} });
        r = await T.hybridRecall(m, ['하나는 요즘 뭐 해?'], { forTurn: true, focus: T.turnFocus(h.context.chat), recentChat: h.context.chat });
        assert.strictEqual(r.named.length, 0, 'already in the scene');
        // a word that only contains the name is not the name (하나도 → still the name with a particle;
        // 하나님 is a different word and 기린 does not contain 린)
        h.context.chat.length -= 2;
        r = await T.hybridRecall(m, ['기린 봤어'], say(h, T, '동물원에서 기린 봤어'));
        assert.strictEqual(r.named.length, 0, 'no name inside another word');
        // the main characters (user and card) never take the sure place
        h.context.chat.pop();
        r = await T.hybridRecall(m, ['Rin'], say(h, T, 'Rin, look.'));
        assert.strictEqual(r.named.length, 0, 'main cast is not "coming back"');
        // a side character in most notes is main cast too
        m.cast.push(blank({ name: 'Kai' }));
        for (const e of m.events) e.text += ' Kai was there.';
        h.context.chat.pop();
        r = await T.hybridRecall(m, ['Kai'], say(h, T, 'Where is Kai?'));
        assert.strictEqual(r.named.length, 0, 'someone in most notes is always around');
        assert.ok(/earlier|event/.test(T.recallText(r.results) || 'event'));
    }

    // ---------------------------------------------------------------- small context
    {
        const h = load();
        const T = h.get('({ getSettings, memoryBudgetNow, contextMemoryCap })');
        const s = T.getSettings();
        s.memoryBudget = 8000;
        assert.strictEqual(T.memoryBudgetNow(), 8000, 'unknown context: the setting');
        h.context.maxContext = 128000;
        assert.strictEqual(T.memoryBudgetNow(), 8000, 'big model: the setting');
        h.context.maxContext = 32768;
        assert.strictEqual(T.memoryBudgetNow(), 8000, '32k: a quarter is 8192, the setting is smaller');
        h.context.maxContext = 16384;
        assert.strictEqual(T.memoryBudgetNow(), 4096);
        h.context.maxContext = 4096;
        assert.strictEqual(T.memoryBudgetNow(), 1500, 'never below 1,500');
        h.context.maxContext = 'abc';
        assert.strictEqual(T.contextMemoryCap(), Infinity, 'bad value: no cap');
        assert.strictEqual(s.memoryBudget, 8000, 'the setting itself is untouched');
    }
    {
        // the block sent to the model is fitted to the smaller limit
        const h = load();
        const T = h.get('({ getSettings, getMemory, buildMemoryText, estTokens })');
        T.getSettings().memoryBudget = 8000;
        const m = T.getMemory(true);
        m.cursor = 100;
        m.timeline = [];
        for (let i = 0; i < 12; i++) m.timeline.push({ id: `n${i}`, tier: 'episode', from: i * 8, to: i * 8 + 7, title: `T${i}`, text: `Episode ${i}. `.repeat(220), importance: 3, keywords: [] });
        const big = T.estTokens(T.buildMemoryText(m));
        h.context.maxContext = 8192;
        const small = T.estTokens(T.buildMemoryText(m));
        delete h.context.maxContext;
        T.getSettings().memoryBudget = 2048;
        const same = T.estTokens(T.buildMemoryText(m));
        assert.ok(big > small, `cut down (${big} -> ${small})`);
        assert.strictEqual(small, same, 'same as a 2,048 limit in the settings');
    }

    // ---------------------------------------------------------------- away recap
    {
        const h = load();
        const T = h.get('({ getMemory, getSettings, awayRecapData, awayRecapHtml, messageTime, maybeAwayRecap })');
        assert.strictEqual(T.getSettings().awayRecap, true, 'on by default');
        const day = 86400000;
        const now = Date.parse('2026-12-07T10:00:00Z');
        assert.strictEqual(T.messageTime({ send_date: '2026-12-05T10:00:00.000Z' }), Date.parse('2026-12-05T10:00:00Z'));
        assert.ok(Number.isFinite(T.messageTime({ send_date: 'December 5, 2026 10:00am' })), 'old ST format');
        assert.strictEqual(T.messageTime({ send_date: 1764928800 }), 1764928800000, 'unix seconds');
        assert.ok(Number.isNaN(T.messageTime({})), 'no date');
        const m = T.getMemory(true);
        h.context.chat.forEach(x => { x.send_date = new Date(now - 3 * day).toISOString(); });
        assert.strictEqual(T.awayRecapData(m, { now }), null, 'nothing remembered yet: no popup');
        m.saga.parts = [{ id: 'a', from: 0, to: 10, text: 'Rin & Me <b>met</b>.' }];
        m.saga.text = 'Rin & Me <b>met</b>.';
        m.timeline = [{ id: 'n1', tier: 'episode', from: 11, to: 20, title: 'Storm', text: 'They waited out the storm.', importance: 3 }];
        m.hooks = [{ id: 'h1', text: 'The locked box', status: 'open', importance: 4 }, { id: 'h2', text: 'Done thing', status: 'resolved' }];
        const d = T.awayRecapData(m, { now });
        assert.ok(d && d.days === 3, 'three days away');
        const html = T.awayRecapHtml(d);
        assert.ok(html.includes('&lt;b&gt;met&lt;/b&gt;') && !html.includes('<b>met</b>'), 'escaped');
        assert.ok(html.includes('Storm') && html.includes('The locked box') && !html.includes('Done thing'));
        h.context.chat.forEach(x => { x.send_date = new Date(now - 2 * 3600000).toISOString(); });
        assert.strictEqual(T.awayRecapData(m, { now }), null, 'two hours: no popup');
        assert.ok(T.awayRecapData(m, { now, force: true }), '/lm-recap shows it any time');
        // shown once per chat, and only when the setting is on
        let shown = 0;
        h.context.callGenericPopup = async () => { shown++; };
        h.context.POPUP_TYPE = { TEXT: 1 };
        h.context.chat.forEach(x => { x.send_date = new Date(Date.now() - 2 * day).toISOString(); });
        T.getSettings().awayRecap = false;
        assert.strictEqual(await T.maybeAwayRecap(), false);
        T.getSettings().awayRecap = true;
        assert.strictEqual(await T.maybeAwayRecap(), true);
        assert.strictEqual(await T.maybeAwayRecap(), false, 'once per chat');
        assert.strictEqual(shown, 1);
    }

    // ---------------------------------------------------------------- diagnostics
    {
        const h = load();
        const T = h.get('({ getMemory, getSettings, diagnosticText, logActivity, diagValue })');
        const s = T.getSettings();
        s.voyageApiKey = 'pa-SECRETSECRETSECRET';
        s.bannedWords = '하나, 비밀단어';
        const m = T.getMemory(true);
        m.cast = [blank({ name: '하나' })];
        T.logActivity('compress', '하나의 장면을 요약하다 실패했어요 https://example.com/v1?key=abc', 'warn');
        const text = T.diagnosticText();
        assert.ok(/코끼리 \d+\.\d+\.\d+/.test(text), 'version');
        assert.ok(!text.includes('SECRET'), 'no key');
        assert.ok(!text.includes('비밀단어'), 'no user words');
        assert.ok(!text.includes('하나'), 'no names');
        assert.ok(!text.includes('example.com'), 'no addresses');
        assert.ok(text.includes('○○의 장면을 요약하다 실패'), 'warning kept with the name masked');
        assert.ok(/voyageApiKey=\(설정됨\)/.test(text));
        assert.ok(/memoryBudget=8000/.test(text), 'plain numbers stay');
        assert.strictEqual(T.diagValue('summaryUrl', 'http://x'), '(설정됨)');
        assert.strictEqual(T.diagValue('recallTokenBudget', 1200), '1200');
    }
    console.log('v260 ok');
})().catch((err) => { console.error(err); process.exit(1); });
