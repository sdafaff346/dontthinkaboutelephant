// v2.6.5: the screen stays on only while a job shows progress, and other scripts can read the
// memory through a read-only copy.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

const tick = () => new Promise(r => setTimeout(r, 0));

(async () => {
    // ---------------------------------------------------------------- wake lock
    {
        const h = load();
        const log = [];
        let n = 0;
        h.sandbox.navigator = { wakeLock: { request: async (type) => {
            const id = ++n;
            log.push(`req:${type}`);
            return { addEventListener() {}, release: async () => { log.push(`rel:${id}`); } };
        } } };
        const T = h.get('({ setProgress, keepAwake, getSettings, activity })');
        T.setProgress('압축 중');
        await tick(); await tick();
        T.setProgress('압축 중 2');
        await tick(); await tick();
        assert.deepStrictEqual(log, ['req:screen'], 'one lock for one job');
        T.setProgress('');
        await tick(); await tick();
        assert.deepStrictEqual(log, ['req:screen', 'rel:1'], 'released when the job ends');
        T.getSettings().keepAwake = false;
        T.setProgress('압축 중');
        await tick(); await tick();
        assert.strictEqual(log.length, 2, 'off: no lock');
        T.setProgress('');
        T.getSettings().keepAwake = true;
        // A job that ends while the browser is answering does not keep the lock.
        T.activity.progress = 'x';
        const p = T.keepAwake(true);
        T.activity.progress = '';
        assert.strictEqual(await p, false);
        assert.deepStrictEqual(log.slice(-2), ['req:screen', 'rel:2']);
    }
    {
        // No Wake Lock API, or the browser refuses: nothing breaks.
        const h = load();
        const T = h.get('({ setProgress, keepAwake })');
        T.setProgress('압축 중'); T.setProgress('');
        assert.strictEqual(await T.keepAwake(true), false);
        h.sandbox.navigator = { wakeLock: { request: async () => { throw new Error('NotAllowedError'); } } };
        h.get('activity').progress = 'x';
        assert.strictEqual(await T.keepAwake(true), false);
    }

    // ---------------------------------------------------------------- read api
    {
        const h = load();
        const T = h.get('({ exposeReadApi, getMemory, macroTexts })');
        const api = T.exposeReadApi();
        assert.strictEqual(h.sandbox.Elephant, api);
        assert.strictEqual(api.version, h.get('EXT_VERSION'));
        assert.strictEqual(api.getMemory(), null, 'no memory yet');
        assert.strictEqual(api.getLedger().length, 0);
        const m = T.getMemory(true);
        m.saga.text = '비 오는 밤에 둘이 만났다.';
        m.ledger.entries.push({ cat: 'fact', key: '반지', value: '린이 가지고 있다', status: 'open' });
        m.history = [{ label: 'x' }];
        T.macroTexts.main = '<story_memory>...</story_memory>';
        const copy = api.getMemory();
        assert.strictEqual(copy.saga.text, '비 오는 밤에 둘이 만났다.');
        assert.strictEqual(copy.history, undefined, 'no undo history');
        copy.saga.text = 'changed';
        api.getLedger()[0].value = 'changed';
        assert.strictEqual(m.saga.text, '비 오는 밤에 둘이 만났다.', 'copy only');
        assert.strictEqual(m.ledger.entries[0].value, '린이 가지고 있다', 'copy only');
        assert.strictEqual(api.getSaga(), '비 오는 밤에 둘이 만났다.');
        assert.strictEqual(api.getPromptText().main, '<story_memory>...</story_memory>');
        assert.strictEqual(api.isBusy(), false);
        assert.throws(() => { 'use strict'; api.getMemory = null; }, 'frozen');
        assert.throws(() => { h.sandbox.Elephant = 1; }, 'read-only');
        assert.strictEqual(h.sandbox.Elephant, api, 'not overwritten');
        assert.strictEqual(T.exposeReadApi().version, api.version, 'can be set up again after a reload');
    }
    console.log('v265 ok');
})().catch(err => { console.error(err); process.exit(1); });
