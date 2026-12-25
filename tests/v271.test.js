// v2.7.1: "추론 태그 안 내용도 요약에 넣기". Off by default; when on, only summaries get the text
// inside the user's own start/end tags as a separate note. Recall and injection are unchanged.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

const SETTINGS = { profileId: 'p1', vectorEnabled: false, retries: 0, voiceEnabled: false, hooksEnabled: false, keepRecent: 2, batchMessages: 40, canonEnabled: false, autoCompact: false, verifySummaries: 'off', eventsEnabled: false, changesEnabled: false, hideSummarized: true };
const EPISODE = '<episode>\ntitle: t\nimportance: 3\nkeywords: a\nsummary: Something happened here in the story.\n</episode>\n<ledger>[]</ledger>';
const MARK = '(reasoning note, not shown in the story:';

const msg = (mes, extra = {}) => ({ is_user: false, name: 'Rin', mes, is_system: false, extra });

(async () => {
    const h = load({ chat: makeChat(6), profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
    const T = h.get('({ getSettings, messageLine, stripMessage, splitThoughts, thoughtTags, summaryUserPrompt, getMemory, planBatches, runCompress })');
    const s = T.getSettings();
    Object.assign(s, SETTINGS);
    const line = (m, thoughts = true) => T.messageLine(m, 3, { thoughts });

    // ---- defaults: off, <thinking> pair
    assert.strictEqual(s.summaryThoughts, false);
    assert.strictEqual(s.thoughtOpen, '<thinking>');
    assert.strictEqual(s.thoughtClose, '</thinking>');
    assert.strictEqual(T.thoughtTags(), null);

    const plain = '<thinking>날짜: 3월 2일, 옷: 교복, 장소: 옥상. 린은 사실 불안하다.</thinking>\n린이 웃었다.';
    // ---- off: summary line identical to the old line, reasoning dropped
    assert.strictEqual(line(msg(plain)), line(msg(plain), false));
    assert.strictEqual(line(msg(plain)), '[#3] Rin: 린이 웃었다.');

    // ---- on
    s.summaryThoughts = true;
    assert.strictEqual(line(msg(plain)), `[#3] Rin: 린이 웃었다.\n${MARK} 날짜: 3월 2일, 옷: 교복, 장소: 옥상. 린은 사실 불안하다.)`);
    // recall / other paths: unchanged
    assert.strictEqual(line(msg(plain), false), '[#3] Rin: 린이 웃었다.');
    assert.strictEqual(T.stripMessage(plain), '린이 웃었다.');
    // case ignored, several blocks joined
    assert.strictEqual(line(msg('<THINKING>a</THINKING>본문<thinking>b</thinking>')), `[#3] Rin: 본문\n${MARK} a / b)`);
    // unregistered <think> is still dropped
    assert.strictEqual(line(msg('<think>x</think>본문')), '[#3] Rin: 본문');
    // unclosed: same as off (rest dropped as before), no note
    const unclosed = '본문 <thinking>계획이 잘림';
    s.summaryThoughts = false; const offUnclosed = line(msg(unclosed)); s.summaryThoughts = true;
    assert.strictEqual(line(msg(unclosed)), offUnclosed);
    assert.ok(!line(msg(unclosed)).includes(MARK));
    // opening tag in a prefill: text before the first closing tag is the note
    assert.strictEqual(line(msg('계획: 밤, 비\n</thinking>\n린이 우산을 폈다.')), `[#3] Rin: 린이 우산을 폈다.\n${MARK} 계획: 밤, 비)`);
    // only reasoning, no story text
    assert.strictEqual(line(msg('<thinking>속마음</thinking>')), `[#3] Rin: ${MARK} 속마음)`);
    // empty inner block: no note
    assert.strictEqual(line(msg('<thinking>  </thinking>본문')), '[#3] Rin: 본문');
    // long reasoning is capped
    const long = line(msg(`<thinking>${'가나 '.repeat(2000)}</thinking>본문`));
    assert.ok(long.length < 1600 && long.endsWith('…)'), long.length);
    // ★ kept
    assert.ok(line(msg(plain, { lm_star: true })).startsWith('[#3 ★] Rin: '));

    // ---- custom tags with regex characters are plain text
    s.thoughtOpen = '[[생각.*]]'; s.thoughtClose = '[[/생각.*]]';
    assert.strictEqual(line(msg('[[생각.*]](a+b)?[[/생각.*]]본문')), `[#3] Rin: 본문\n${MARK} (a+b)?)`);
    assert.strictEqual(line(msg('[[생각xx]]본문')), '[#3] Rin: [[생각xx]]본문');
    // same start and end marker
    s.thoughtOpen = '###'; s.thoughtClose = '###';
    assert.strictEqual(line(msg('###메모###본문')), `[#3] Rin: 본문\n${MARK} 메모)`);
    // <thought> custom tag: moved out of the story text into the note
    s.thoughtOpen = '<thought>'; s.thoughtClose = '</thought>';
    assert.strictEqual(line(msg('<thought>몰래 기뻐함</thought>린이 고개를 돌렸다.')), `[#3] Rin: 린이 고개를 돌렸다.\n${MARK} 몰래 기뻐함)`);
    // <thinking> is no longer registered: dropped as usual
    assert.strictEqual(line(msg(plain)), '[#3] Rin: 린이 웃었다.');

    // ---- bad input: empty or too long tags act as off
    for (const [o, c] of [['', '</thinking>'], ['<thinking>', ''], ['   ', '  '], ['<' + 'x'.repeat(50) + '>', '</x>'], [null, undefined]]) {
        s.thoughtOpen = o; s.thoughtClose = c;
        assert.strictEqual(T.thoughtTags(), null, `${o}|${c}`);
        assert.strictEqual(line(msg(plain)), '[#3] Rin: 린이 웃었다.');
    }
    s.thoughtOpen = ' <thinking> '; s.thoughtClose = '</thinking>\n';
    assert.ok(line(msg(plain)).includes(MARK), 'spaces around the tags are trimmed');

    // ---- cache follows the setting and the text
    const m1 = msg(plain);
    assert.ok(line(m1).includes(MARK));
    s.summaryThoughts = false;
    assert.ok(!line(m1).includes(MARK));
    s.summaryThoughts = true;
    m1.mes = '<thinking>새 계획</thinking>새 본문';
    assert.strictEqual(line(m1), `[#3] Rin: 새 본문\n${MARK} 새 계획)`);

    // ---- SillyTavern auto-parse: parsed reasoning with the same tags is used, the model's own is not
    h.context.powerUserSettings = { reasoning: { prefix: '<thinking>', suffix: '</thinking>' } };
    assert.strictEqual(line(msg('린이 웃었다.', { reasoning: '자동 분리된 계획', reasoning_type: 'parsed' })), `[#3] Rin: 린이 웃었다.\n${MARK} 자동 분리된 계획)`);
    assert.strictEqual(line(msg('린이 웃었다.', { reasoning: '모델 자체 추론', reasoning_type: 'model' })), '[#3] Rin: 린이 웃었다.');
    h.context.powerUserSettings = { reasoning: { prefix: '<think>', suffix: '</think>' } };
    assert.strictEqual(line(msg('린이 웃었다.', { reasoning: '다른 태그', reasoning_type: 'parsed' })), '[#3] Rin: 린이 웃었다.');
    delete h.context.powerUserSettings;
    assert.strictEqual(line(msg('린이 웃었다.', { reasoning: 'x', reasoning_type: 'parsed' })), '[#3] Rin: 린이 웃었다.');
    s.summaryThoughts = false;
    h.context.powerUserSettings = { reasoning: { prefix: '<thinking>', suffix: '</thinking>' } };
    assert.strictEqual(line(msg('린이 웃었다.', { reasoning: 'x', reasoning_type: 'parsed' })), '[#3] Rin: 린이 웃었다.', 'off ignores parsed reasoning');
    delete h.context.powerUserSettings;

    // ---- summary prompt: the instruction appears only when a note is there
    const memory = T.getMemory(true);
    const base = { from: 0, to: 0, indices: [0] };
    assert.ok(!T.summaryUserPrompt(memory, { ...base, lines: ['[#0] Rin: 본문'] }).includes("writer's hidden planning"));
    assert.ok(T.summaryUserPrompt(memory, { ...base, lines: [`[#0] Rin: 본문\n${MARK} x)`] }).includes("writer's hidden planning"));

    // ---- end to end: compress sends the note, off sends nothing extra
    for (const on of [false, true]) {
        const chat = makeChat(6, i => `<thinking>계획${i}: 교복</thinking>말${i}`);
        const e = load({ chat, profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
        const E = e.get('({ getSettings, runCompress })');
        Object.assign(E.getSettings(), SETTINGS, { summaryThoughts: on });
        e.state.reply = EPISODE;
        await E.runCompress();
        const sent = JSON.stringify(e.state.calls.map(c => c.messages || c.args));
        assert.ok(sent.includes('말0'), 'story text sent');
        assert.strictEqual(sent.includes('계획0: 교복'), on, `note sent only when on (${on})`);
        assert.strictEqual(sent.includes("writer's hidden planning"), on);
        // the chat itself is never changed
        assert.strictEqual(chat[0].mes, '<thinking>계획0: 교복</thinking>말0');
    }
    // ---- summary check: told that the note is source, only when a note is there
    for (const withNote of [false, true]) {
        const v = load({ chat: makeChat(4), profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
        const V = v.get('({ getSettings, getMemory, verifySummary })');
        Object.assign(V.getSettings(), SETTINGS);
        v.state.reply = '<issues>[]</issues>';
        const lines = [`[#0] Rin: 본문${withNote ? `\n${MARK} 교복)` : ''}`];
        await V.verifySummary({ title: 't', text: '린은 교복을 입었다.' }, { from: 0, to: 0, lines }, { memory: V.getMemory(true) });
        assert.strictEqual(JSON.stringify(v.state.calls).includes("writer's hidden planning"), withNote);
    }
    console.log('v271 ok');
})().catch(err => { console.error(err); process.exit(1); });
