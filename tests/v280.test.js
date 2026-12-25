// v2.8.0: 다른 앱에 있을 때 작업 끝 알림, 안전 모드(?lm_safe=1), 스와이프·재생성 때 지난 회상 다시 쓰기.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

function recallChat() {
    const chat = [];
    const add = (name, is_user, mes) => chat.push({ name, is_user, mes, is_system: false, extra: {} });
    for (let i = 0; i < 6; i++) add(i % 2 ? '린' : '깡', !(i % 2), `오래전 이야기 ${i}. 둘은 처음 만났다.`);
    add('깡', true, '깡은 린을 데리고 역 앞 카페에 갔다.');
    add('린', false, '린은 카페 창가 자리에 앉았다.');
    add('깡', true, '깡이 물었다. "우리 처음 만난 카페 기억나?"');
    add('린', false, '린이 웃었다. "그럼, 역 앞 카페였잖아."');
    add('깡', true, '"그 카페 다시 가 볼까?" 깡이 말했다.');
    for (let i = 0; i < 6; i++) chat[i].is_system = true; // summarized and hidden
    return chat;
}

function setupRecall(h) {
    const T = h.get('({ getSettings, getMemory, refreshRecall, activity, interceptor: globalThis.longMemoryInterceptor })');
    const s = T.getSettings();
    Object.assign(s, { enabled: true, recallEnabled: true, vectorEnabled: false, queryExpansion: false, recallRawDialogue: false, recallTopK: 6 });
    const m = T.getMemory(true);
    m.cursor = 5;
    m.hiddenRanges = [[0, 5]];
    m.events = [
        { id: 'cafe', from: 0, to: 0, text: '깡과 린이 처음 만난 곳은 역 앞 카페였다.', keywords: ['카페'], importance: 3 },
        { id: 'rain', from: 0, to: 0, text: '비 오는 날 깡이 린에게 우산을 씌워 줬다.', keywords: ['우산'], importance: 2 },
    ];
    return T;
}

const reusedLogs = (T) => T.activity.log.filter(e => /그대로 썼어요/.test(e.text)).length;

(async () => {
    // ---------------------------------------------------------------- defaults: nothing changes
    {
        const h = load();
        const T = h.get('({ getSettings, SAFE_MODE })');
        const s = T.getSettings();
        assert.strictEqual(s.doneNotify, false);
        assert.strictEqual(s.recallReuseOnSwipe, false);
        assert.strictEqual(T.SAFE_MODE, false);
    }

    // ---------------------------------------------------------------- recall reuse: off = searches again
    {
        const chat = recallChat();
        const h = load({ chat });
        const T = setupRecall(h);
        const first = await T.refreshRecall(chat, { type: 'normal' });
        assert.ok(/카페/.test(first), first);
        await T.refreshRecall(chat, { type: 'swipe' });
        assert.strictEqual(reusedLogs(T), 0, 'setting off: never reused');
    }

    // ---------------------------------------------------------------- recall reuse: on
    {
        const chat = recallChat();
        const h = load({ chat });
        const T = setupRecall(h);
        const s = T.getSettings();
        s.recallReuseOnSwipe = true;
        const first = await T.refreshRecall(chat, { type: 'normal' });
        const swiped = await T.refreshRecall(chat, { type: 'swipe' });
        assert.strictEqual(swiped, first, 'swipe gets the same recall block');
        assert.strictEqual(reusedLogs(T), 1);
        const again = await T.refreshRecall(chat, { type: 'regenerate' });
        assert.strictEqual(again, first);
        assert.strictEqual(reusedLogs(T), 2);
        // a normal turn always searches again
        await T.refreshRecall(chat, { type: 'normal' });
        assert.strictEqual(reusedLogs(T), 2);
        // continue is not a swipe
        await T.refreshRecall(chat, { type: 'continue', noInput: true });
        assert.strictEqual(reusedLogs(T), 2);
        // the user's message changed: search again
        await T.refreshRecall(chat, { type: 'normal' });
        const edited = chat.map(m => ({ ...m }));
        edited[10].mes = '"그 우산 아직 있어?" 깡이 말했다.';
        await T.refreshRecall(edited, { type: 'swipe' });
        assert.strictEqual(reusedLogs(T), 2, 'edited message: not reused');
        // memory changed: search again
        await T.refreshRecall(chat, { type: 'normal' });
        T.getMemory(false).events.push({ id: 'new', from: 0, to: 0, text: '카페 사장님이 둘을 기억했다.', keywords: ['카페'], importance: 2 });
        await T.refreshRecall(chat, { type: 'swipe' });
        assert.strictEqual(reusedLogs(T), 2, 'memory changed: not reused');
        // the mute list changed: search again
        await T.refreshRecall(chat, { type: 'normal' });
        T.getMemory(false).recallMute = '카페';
        const muted = await T.refreshRecall(chat, { type: 'swipe' });
        assert.strictEqual(reusedLogs(T), 2, 'mute changed: not reused');
        assert.ok(!/카페/.test(muted), muted);
        // another chat: search again
        T.getMemory(false).recallMute = '';
        await T.refreshRecall(chat, { type: 'normal' });
        h.context.getCurrentChatId = () => 'other';
        await T.refreshRecall(chat, { type: 'swipe' });
        assert.strictEqual(reusedLogs(T), 2, 'other chat: not reused');
        // through the interceptor too
        h.context.getCurrentChatId = () => 'c';
        await T.interceptor(chat.map(m => ({ ...m })), 0, null, 'normal');
        await T.interceptor(chat.map(m => ({ ...m })), 0, null, 'swipe');
        assert.strictEqual(reusedLogs(T), 3, 'interceptor swipe reused');
    }

    // ---------------------------------------------------------------- done notice
    {
        const vib = [];
        const shown = [];
        function Notification(title, opts) { shown.push([title, opts.body]); }
        Notification.permission = 'granted';
        const doc = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {}, createElement: () => ({}), visibilityState: 'hidden', hasFocus: () => false };
        const h = load({ globals: { document: doc, navigator: { vibrate: (p) => vib.push(p) }, Notification } });
        const T = h.get('({ getSettings, notifyWorkDone, askNotifyPermission })');
        const s = T.getSettings();
        T.notifyWorkDone('끝');
        assert.strictEqual(vib.length + shown.length, 0, 'off by default');
        s.doneNotify = true;
        T.notifyWorkDone('압축이 끝났어요');
        await new Promise(r => setTimeout(r, 10));
        assert.strictEqual(vib.length, 1);
        assert.deepStrictEqual(shown, [['코끼리를 생각하지마', '압축이 끝났어요']]);
        // page in front: the toast is enough
        doc.visibilityState = 'visible'; doc.hasFocus = () => true;
        T.notifyWorkDone('x');
        assert.strictEqual(vib.length, 1);
        // not allowed: vibration only; a throwing constructor never breaks the job
        doc.visibilityState = 'hidden';
        Notification.permission = 'denied';
        T.notifyWorkDone('y');
        assert.strictEqual(vib.length, 2);
        assert.strictEqual(shown.length, 1);
        Notification.permission = 'granted';
        h.sandbox.Notification = function () { throw new Error('Illegal constructor'); };
        h.sandbox.Notification.permission = 'granted';
        T.notifyWorkDone('z');
        // service worker path (phones)
        const swShown = [];
        h.sandbox.navigator = { vibrate() {}, serviceWorker: { getRegistration: async () => ({ showNotification: async (t, o) => swShown.push(o.body) }) } };
        T.notifyWorkDone('sw');
        await new Promise(r => setTimeout(r, 10));
        assert.deepStrictEqual(swShown, ['sw']);
        // no Notification API at all
        delete h.sandbox.Notification;
        h.sandbox.navigator = {};
        T.notifyWorkDone('none');
        assert.strictEqual(await T.askNotifyPermission(), 'unsupported');
    }

    // ---------------------------------------------------------------- safe mode
    {
        const chat = recallChat();
        const h = load({ chat, globals: { location: { search: '?lm_safe=1' } } });
        const T = h.get('({ getSettings, getMemory, SAFE_MODE, refreshInjection, macroValue, interceptor: globalThis.longMemoryInterceptor, PROMPT_KEY_MAIN })');
        assert.strictEqual(T.SAFE_MODE, true);
        const s = T.getSettings();
        Object.assign(s, { enabled: true, recallEnabled: true, vectorEnabled: false, queryExpansion: false });
        const m = T.getMemory(true);
        m.saga = { text: '깡과 린은 오래된 친구다.' };
        m.cursor = 2;
        T.refreshInjection();
        assert.ok(!/오래된 친구/.test(Object.values(h.prompts).join('')), 'nothing injected in safe mode');
        await T.interceptor(chat.map(x => ({ ...x })), 0, null, 'normal');
        assert.ok(!/오래된 친구/.test(Object.values(h.prompts).join('')));
        assert.strictEqual(T.macroValue('main'), '');
        // the address must say exactly lm_safe=1
        for (const [q, want] of [['?lm_safe=1', true], ['?a=1&lm_safe=1', true], ['?lm_safe=1#x', true], ['?lm_safe=10', false], ['?xlm_safe=1', false], ['', false]]) {
            const hh = load({ globals: { location: { search: q } } });
            assert.strictEqual(hh.get('SAFE_MODE'), want, q);
        }
        // normal load still injects (control)
        const n = load({ chat });
        const N = n.get('({ getSettings, getMemory, refreshInjection })');
        Object.assign(N.getSettings(), { enabled: true });
        N.getMemory(true).saga = { text: '깡과 린은 오래된 친구다.' };
        N.getMemory(false).cursor = 2;
        N.refreshInjection();
        assert.ok(/오래된 친구/.test(Object.values(n.prompts).join('')), 'control: normal load injects');
    }
    // ---------------------------------------------------------------- swipe: the continuity note counts the same messages
    {
        const chat = recallChat();
        const h = load({ chat });
        const T = setupRecall(h);
        T.getMemory(false).saga = { text: '줄거리' };
        T.getMemory(false).ledger.scene = { present: '깡, 린', place: '카페' };
        const core = () => chat.filter(m => !m.is_system).map(m => ({ ...m }));
        await T.interceptor(core(), 0, null, 'normal');
        const first = JSON.stringify(h.prompts);
        assert.ok(/newer/.test(h.prompts.long_memory_anchor || ''), 'the continuity note is there');
        chat.push({ name: '린', is_user: false, mes: '린이 대답했다.', is_system: false, extra: {} });
        await T.interceptor(core().slice(0, -1), 0, null, 'swipe');
        assert.strictEqual(JSON.stringify(h.prompts), first, 'swipe prompt layers match the first try');
        await T.interceptor(core(), 0, null, 'normal');
        assert.notStrictEqual(JSON.stringify(h.prompts), first, 'a new turn counts the reply');
    }
    console.log('v280 ok');
})().catch(err => { console.error(err); process.exit(1); });
