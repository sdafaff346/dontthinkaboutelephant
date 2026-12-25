// v2.3.0: cache check — how much of the previous prompt's start the next one reuses, and where it broke.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

const sys = (t) => ({ role: 'system', content: t });
const u = (t) => ({ role: 'user', content: t });
const a = (t) => ({ role: 'assistant', content: t });
const big = (tag) => `${tag} `.repeat(4000);

(async () => {
    const h = load({ chat: makeChat(30) });
    const c = h.context;
    c.mainApi = 'openai';
    c.chatCompletionSettings = { chat_completion_source: 'makersuite' };
    let model = 'gemini-4-neon';
    c.getChatCompletionModel = () => model;
    const T = h.get('({ comparePrompts, noteCacheGeneration, onCachePromptReady, cacheCheckHtml, getSettings, macroTexts, logActivity, activity, get cacheCheck() { return cacheCheck; }, setOwn(n) { ownRawCalls = n; } })');
    T.getSettings().enabled = true;
    const turn = (chat, { type = 'normal', dryRun = false } = {}) => { T.noteCacheGeneration(type); T.onCachePromptReady({ chat, dryRun }); return T.cacheCheck.result; };
    const history = (n) => Array.from({ length: n }, (_, i) => (i % 2 ? a : u)(`msg ${i} ${big('w')}`));
    const base = [sys(big('preset')), ...history(10)];

    // --- empty: nothing to compare yet
    assert.ok(/아직 비교할 지난 요청이 없어요/.test(T.cacheCheckHtml()));
    let r = turn(base);
    assert.strictEqual(r.kind, 'first');
    assert.ok(/아직 비교할 지난 요청이 없어요/.test(T.cacheCheckHtml()));

    // --- append-only next turn: tail change only, high reuse
    const next = [...base.slice(0, -1), u('msg 9 changed tail'), a('reply'), u('new')];
    r = turn(next);
    assert.strictEqual(r.kind, 'compare');
    assert.strictEqual(r.where, 'tail');
    assert.ok(r.pct >= 85, `pct ${r.pct}`);
    assert.ok(/정상이에요/.test(T.cacheCheckHtml()));
    assert.ok(!/lm-cache-low/.test(T.cacheCheckHtml()));

    // --- identical prompt: all reused
    r = turn(next);
    assert.strictEqual(r.where, null);
    assert.ok(/모두 그대로/.test(T.cacheCheckHtml()));

    // --- ST trimming the oldest message: "shifted" and low
    const trimmed = [next[0], ...next.slice(2)];
    r = turn(trimmed);
    assert.strictEqual(r.where, 'shifted');
    assert.ok(r.pct < 50, `pct ${r.pct}`);
    const html = T.cacheCheckHtml();
    assert.ok(/lm-cache-low/.test(html) && /컨텍스트 크기를 늘리거나/.test(html) && /%만 그대로/.test(html));

    // --- preset/lorebook change at the top: "system"
    r = turn([sys(big('preset2')), ...trimmed.slice(1)]);
    assert.strictEqual(r.where, 'system');
    assert.strictEqual(r.pct, 0);

    // --- three lows in a row warn once in the activity log
    const warns = () => T.activity.log.filter(x => /캐시 진단/.test(x.text)).length;
    assert.strictEqual(warns(), 0, 'two lows so far');
    turn([sys(big('preset3')), ...trimmed.slice(1)]);
    assert.strictEqual(warns(), 1, 'third low warns');
    turn([sys(big('preset4')), ...trimmed.slice(1)]);
    assert.strictEqual(warns(), 1, 'only once per chat');

    // --- elephant main block changed above the history
    T.macroTexts.main = 'MEMORY v1 ' + big('m');
    const withMain = (main) => [sys(big('preset4')), sys(main), ...trimmed.slice(1)];
    turn(withMain(T.macroTexts.main));
    T.macroTexts.main = 'MEMORY v2 ' + big('m');
    r = turn(withMain(T.macroTexts.main));
    assert.strictEqual(r.where, 'elephant');
    assert.ok(/코끼리 기억 블록/.test(T.cacheCheckHtml()));

    // --- middle edit (old message rewritten)
    const mid = withMain(T.macroTexts.main);
    turn(mid);
    const edited = mid.map((m, i) => (i === 4 ? u('edited old message') : m));
    r = turn(edited);
    assert.strictEqual(r.where, 'middle');

    // --- skipped: dry runs, quiet/impersonate, the elephant's own raw calls, stale/no pending
    const before = T.cacheCheck.result;
    turn([u('x')], { dryRun: true });
    assert.strictEqual(T.cacheCheck.result, before, 'dryRun skipped');
    turn([u('x')], { type: 'impersonate' });
    assert.strictEqual(T.cacheCheck.result, before, 'impersonate skipped');
    T.onCachePromptReady({ chat: [u('x')], dryRun: false });
    assert.strictEqual(T.cacheCheck.result, before, 'no generation pending (generateRaw from elsewhere)');
    T.setOwn(1);
    turn([u('x')]);
    assert.strictEqual(T.cacheCheck.result, before, 'own raw call skipped');
    T.setOwn(0);

    // --- swipe reuses nearly everything
    turn(edited);
    r = turn(edited.slice(0, -1).concat([u('new')]), { type: 'swipe' });
    assert.ok(r.pct >= 85);

    // --- model change
    model = 'gemini-4-hydrogen';
    r = turn(edited);
    assert.strictEqual(r.kind, 'model');
    assert.ok(/모델이 바뀌어서/.test(T.cacheCheckHtml()));

    // --- short prompt is not called low
    turn([sys('short'), u('a')]);
    r = turn([sys('short2'), u('a')]);
    assert.ok(r.short && r.pct === 0);
    const sh = T.cacheCheckHtml();
    assert.ok(/4,096/.test(sh) && !/lm-cache-low/.test(sh));

    // --- chat switch resets the baseline
    h.state.chatId = 'other';
    assert.ok(/아직 비교할 지난 요청이 없어요/.test(T.cacheCheckHtml()));
    r = turn(edited);
    assert.strictEqual(r.kind, 'first');

    // --- a big cut (context size lowered): many old messages gone at once is still "shifted"
    turn(next);
    r = turn([next[0], ...next.slice(9)]);
    assert.strictEqual(r.where, 'shifted');

    // --- text completion
    c.mainApi = 'textgenerationwebui';
    T.noteCacheGeneration('normal');
    assert.ok(/Text Completion 연결에서는/.test(T.cacheCheckHtml()));
    c.mainApi = 'openai';

    // --- disabled extension: nothing recorded
    T.getSettings().enabled = false;
    T.noteCacheGeneration('normal');
    assert.strictEqual(T.cacheCheck.pending, null);
    T.getSettings().enabled = true;

    // --- only hashes and lengths are kept, never prompt text
    assert.ok(T.cacheCheck.msgs.every(m => Object.keys(m).sort().join() === 'h,len,role'));

    // --- content arrays (images) and odd input do not throw
    T.noteCacheGeneration('normal');
    T.onCachePromptReady({ chat: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }, null], dryRun: false });
    T.onCachePromptReady(null);

    // --- speed: 400 messages of ~1k chars
    const huge = Array.from({ length: 400 }, (_, i) => (i % 2 ? a : u)(`${i} ${'가나다 abc '.repeat(120)}`));
    turn(huge);
    const t0 = Date.now();
    turn([...huge, u('next')]);
    const ms = Date.now() - t0;
    assert.ok(ms < 200, `took ${ms}ms`);
    console.log(`400 messages compared in ${ms}ms`);
    console.log('cache-check ok');
})().catch(err => { console.error(err); process.exit(1); });
