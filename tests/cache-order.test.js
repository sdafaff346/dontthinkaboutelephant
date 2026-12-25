// v2.3.1: the cache check reads the prompt after every other extension has edited it.
// Other extensions change the prompt inside CHAT_COMPLETION_PROMPT_READY (move lines that change
// every turn below the chat, splice in their own block). SillyTavern sends what the last listener
// leaves, so the check has to run last, even when those extensions registered after it.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

// The parts of SillyTavern's EventEmitter that matter here (public/lib/eventemitter.js).
function emitter() {
    const events = {};
    return {
        events,
        on(e, f) { (events[e] = events[e] || []).push(f); },
        makeLast(e, f) { const l = events[e] = events[e] || []; const i = l.indexOf(f); if (i > -1) l.splice(i, 1); l.push(f); },
        removeListener(e, f) { const l = events[e] || []; const i = l.indexOf(f); if (i > -1) l.splice(i, 1); },
        async emit(e, ...args) { for (const f of (events[e] || []).slice()) { try { await f(...args); } catch { /* like ST */ } } },
    };
}

(async () => {
    const h = load({ chat: makeChat(30) });
    const c = h.context;
    c.mainApi = 'openai';
    c.chatCompletionSettings = { chat_completion_source: 'custom' };
    c.getChatCompletionModel = () => 'mock';
    const ev = emitter();
    const READY = 'chat_completion_prompt_ready';
    c.eventSource = ev;
    c.event_types = { CHAT_COMPLETION_PROMPT_READY: READY };
    const T = h.get('({ noteCacheGeneration, onCachePromptReady, getSettings, setListener(f) { cachePromptListener = f; }, get cacheCheck() { return cacheCheck; } })');
    T.getSettings().enabled = true;

    // Elephant registers at load time, like init does.
    const mine = (data) => T.onCachePromptReady(data);
    T.setListener(mine);
    ev.on(READY, mine);
    // Another extension registers later (APP_READY or loading_order 9999) and moves the line that
    // changes every turn from the top of the prompt to below the chat.
    let tidy = true;
    ev.on(READY, (data) => {
        if (!tidy) return;
        const i = data.chat.findIndex(m => /^Roll:/.test(m.content));
        if (i < 0) return;
        const [moved] = data.chat.splice(i, 1);
        data.chat.push(moved);
    });
    // A read-only listener that also asked to be last at start-up.
    let sawLast = 0;
    const counter = () => { sawLast++; };
    ev.makeLast(READY, counter);

    const pad = (t) => `${t} `.repeat(3000);
    const history = (n) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `msg ${i} ${pad('w')}` }));
    const build = (roll, n) => [{ role: 'system', content: pad('preset') }, { role: 'system', content: `Roll: ${roll}` }, ...history(n)];
    const turn = async (roll, n) => { T.noteCacheGeneration('normal'); await ev.emit(READY, { chat: build(roll, n), dryRun: false }); return T.cacheCheck.result; };

    let r = await turn(1, 10);
    assert.strictEqual(r.kind, 'first');
    r = await turn(2, 12);
    // What is sent: preset, then the same chat; the roll line now sits at the very end.
    assert.strictEqual(r.kind, 'compare');
    assert.ok(r.pct >= 80, `the check saw the prompt before the other extension moved the line: ${JSON.stringify(r)}`);
    assert.notStrictEqual(r.where, 'system', `blamed the system prompt for a line that is not sent there: ${JSON.stringify(r)}`);
    assert.strictEqual(ev.events[READY][ev.events[READY].length - 1], mine, 'elephant listener is not last');
    assert.strictEqual(sawLast, 2);

    // Without the other extension the roll line really does break the top: still reported.
    tidy = false;
    r = await turn(3, 14);
    r = await turn(4, 16);
    assert.strictEqual(r.where, 'system');
    assert.ok(r.pct < 50);

    // A listener that is gone (no makeLast in an old SillyTavern) does not throw.
    delete ev.makeLast;
    T.noteCacheGeneration('normal');
    assert.ok(T.cacheCheck.pending);

    console.log('cache-order ok');
})().catch((err) => { console.error(err); process.exit(1); });
