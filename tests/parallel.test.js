// 1.9.95: a long compress run sends a few stretches at a time and files them in story order;
// a request that never answers is given up on.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
(async () => {
    const chat = makeChat(130);
    const h = load({ chat, profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
    const T = h.get('({ getSettings, getMemory, runCompress })');
    const s = T.getSettings();
    Object.assign(s, { profileId: 'p1', vectorEnabled: false, retries: 0, voiceEnabled: false, hooksEnabled: false, keepRecent: 10, batchMessages: 30, canonEnabled: false, autoCompact: false, verifySummaries: 'off', compressParallel: 2, eventsEnabled: false, changesEnabled: false });
    let running = 0, peak = 0, k = 0;
    const base = h.ctx ? null : null;
    const orig = h.get('ctx().ConnectionManagerRequestService');
    const send = orig.sendRequest;
    orig.sendRequest = async (id, messages, ...rest) => {
        running++; peak = Math.max(peak, running);
        const text = JSON.stringify(messages);
        const m = text.match(/#(\d+)-#?(\d+)|messages #(\d+)/);
        const n = ++k;
        await new Promise(r => setTimeout(r, n % 2 ? 40 : 5)); // the later one of a pair answers first
        running--;
        if (h.state.failOn && text.includes(h.state.failOn)) throw new Error('500 boom');
        const first = (text.match(/\[#(\d+)\]/) || [])[1] || String(n);
        return { content: `<episode>\ntitle: from ${first}\nimportance: 3\nkeywords: a\nsummary: Part starting at ${first}.\n</episode>\n<ledger>[]</ledger>` };
    };
    await T.runCompress({ all: true });
    const m = T.getMemory(false);
    assert.strictEqual(m.timeline.length, 4, '4 stretches');
    assert.strictEqual(peak, 2, 'two requests at a time');
    for (let i = 1; i < m.timeline.length; i++) assert.ok(m.timeline[i].from === m.timeline[i - 1].to + 1, 'in story order, no holes');
    assert.strictEqual(m.cursor, 119);
    const firsts = m.timeline.map(n => Number(n.title.replace('from ', '')));
    assert.ok(firsts.every((v, i) => i === 0 || v > firsts[i - 1]), `each answer filed on its own stretch: ${firsts}`);

    // --- the second of a pair fails: the first is kept, the run stops there
    const chat2 = makeChat(130);
    const h2 = load({ chat: chat2, profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
    const T2 = h2.get('({ getSettings, getMemory, runCompress })');
    Object.assign(T2.getSettings(), { ...s, bundles: undefined });
    let c2 = 0;
    h2.get('ctx().ConnectionManagerRequestService').sendRequest = async (id, messages) => {
        const n = ++c2;
        await new Promise(r => setTimeout(r, 5));
        if (n === 2) throw new Error('500 boom');
        return { content: `<episode>\ntitle: ok ${n}\nimportance: 3\nkeywords: a\nsummary: Part ${n}.\n</episode>\n<ledger>[]</ledger>` };
    };
    await T2.runCompress({ all: true });
    const m2 = T2.getMemory(false);
    assert.strictEqual(m2.timeline.length, 1, 'only the stretch before the failure is kept');
    assert.strictEqual(m2.cursor, m2.timeline[0].to);
    assert.strictEqual(c2, 2, 'no further requests after the failure');

    // --- rate limit while sending two at once: the rest go one at a time, nothing is lost or doubled
    const h4 = load({ chat: makeChat(130), profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
    const T4 = h4.get('({ getSettings, getMemory, runCompress })');
    Object.assign(T4.getSettings(), { ...s, bundles: undefined });
    h4.sandbox.setTimeout = (fn, ms) => setTimeout(fn, Math.min(ms, 20));
    let c4 = 0, run4 = 0, peakAfter = 0, limited = false;
    h4.get('ctx().ConnectionManagerRequestService').sendRequest = async () => {
        const n = ++c4;
        run4++; if (limited) peakAfter = Math.max(peakAfter, run4);
        await new Promise(r => setTimeout(r, 5));
        run4--;
        if (n === 2) { limited = true; throw new Error('429 Too Many Requests'); }
        return { content: `<episode>\ntitle: ok ${n}\nimportance: 3\nkeywords: a\nsummary: Part ${n}.\n</episode>\n<ledger>[]</ledger>` };
    };
    await T4.runCompress({ all: true });
    const m4 = T4.getMemory(false);
    assert.strictEqual(m4.timeline.length, 4, 'all four stretches summarized');
    for (let i = 1; i < 4; i++) assert.strictEqual(m4.timeline[i].from, m4.timeline[i - 1].to + 1, 'no stretch twice, none skipped');
    assert.ok(peakAfter <= 1, 'one at a time after the limit');

    // --- a request that never answers is cut off and counted as a failed try
    const h3 = load({ chat: makeChat(20), profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
    const T3 = h3.get('({ getSettings, callModel })');
    Object.assign(T3.getSettings(), { profileId: 'p1', retries: 1, callTimeoutSec: 0.05 });
    let tries = 0;
    h3.get('ctx().ConnectionManagerRequestService').sendRequest = (id, messages, max, custom) => new Promise((res, rej) => {
        tries++;
        if (tries === 2) return res({ content: 'second try answered' });
        custom.signal.addEventListener('abort', () => rej(new Error('aborted by signal')));
    });
    const out = await T3.callModel('sys', 'user', { task: 'tidy' });
    assert.strictEqual(out, 'second try answered');
    assert.strictEqual(tries, 2);
    console.log('parallel ok');
})().catch(e => { console.error(e); process.exit(1); });
