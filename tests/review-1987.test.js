// 1.9.87: 순화 switch works with edited rules, usage per chat, sort chips data.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
(async () => {
    const h = load({ chat: makeChat(60) });
    const T = h.get('({ getSettings, getMemory, summarySystemPrompt, callModel, usageHtml, openActivityLog, SOFTEN_RULE, FAITHFUL_RULE, PROMPT_DEFS })');
    const s = T.getSettings();
    // The shipped rules have no {{sensitive}} slot: off adds nothing, on adds the softening rule once.
    s.softenSensitive = false;
    const off = T.summarySystemPrompt();
    assert.ok(!off.includes(T.SOFTEN_RULE), 'off: no softening');
    s.softenSensitive = true;
    const on = T.summarySystemPrompt();
    assert.ok(on.includes(T.SOFTEN_RULE), 'on: softening rule present');
    assert.strictEqual(on.split(T.SOFTEN_RULE).length, 2, 'only once');
    // Rules that do have the slot keep working as before (no second copy).
    s.prompts = { ...(s.prompts || {}), rules: 'Rules.\n- {{sensitive}}' };
    const slot = T.summarySystemPrompt();
    assert.strictEqual(slot.split(T.SOFTEN_RULE).length, 2);
    s.softenSensitive = false;
    assert.ok(T.summarySystemPrompt().includes(T.FAITHFUL_RULE));
    delete s.prompts.rules;
    // Usage: every successful call is counted on this chat's memory, by task.
    const m = T.getMemory(true);
    h.state.reply = 'x'.repeat(300);
    await T.callModel('s'.repeat(600), 'u'.repeat(300), { task: 'compress' });
    await T.callModel('s', 'u', { task: 'recall' });
    await T.callModel('s', 'u', {});
    assert.strictEqual(m.usage.calls, 3);
    assert.strictEqual(m.usage.byTask.compress.calls, 1);
    assert.strictEqual(m.usage.byTask.compress.inTok, 300);
    assert.strictEqual(m.usage.byTask.compress.outTok, 100);
    assert.ok(m.usage.byTask.other, 'calls without a task go under 기타');
    const html = T.usageHtml(m);
    assert.ok(html.includes('3번') && html.includes('압축') && html.includes('회상·질문'));
    assert.ok(T.usageHtml({}).includes('아직'), 'empty state');
    console.log('review-1987 ok');
})().catch(e => { console.error(e); process.exit(1); });
