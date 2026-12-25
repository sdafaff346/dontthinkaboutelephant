// v2.6.4: items the user added or edited in the 사물함 are not removed by the summary's "delete",
// the memory-budget trim or the stale-record prune; the summary can still move or mark them gone.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    const h = load();
    const T = h.get('({ getSettings, getMemory, applyLedgerOps, trimLedger, pruneLedger, lockerData })');
    T.getSettings().lockerEnabled = true;
    const m = T.getMemory(true);
    m.cursor = 100;
    const item = (x) => ({ id: `i${Math.random()}`, cat: 'item', key: '은반지', value: '은반지', importance: 3, pinned: false, status: 'open', updatedAt: 120, knownBy: [], due: '', holder: 'Me', ...x });
    const keys = () => m.ledger.entries.filter(e => e.cat === 'item').map(e => e.key).join(',');

    // 1) The summary's delete leaves a hand-made item alone, but still removes a model-made one.
    m.ledger.entries.push(item({ manual: true }), item({ key: '낡은 칼' }));
    T.applyLedgerOps(m, [{ op: 'delete', cat: 'item', key: '은반지' }, { op: 'delete', cat: 'item', key: '낡은 칼' }], 130);
    assert.strictEqual(keys(), '은반지', 'manual item kept, model item deleted');
    assert.strictEqual(m.archive.filter(a => a.title === 'Item: 은반지').length, 0, 'manual item not archived');

    // 2) The summary can still change who holds it and mark it gone.
    T.applyLedgerOps(m, [{ op: 'set', cat: 'item', key: '은반지', value: '은반지, Rin에게 줌', holder: 'Rin', prev: 'Me', how: 'gift' }], 140);
    const ring = m.ledger.entries.find(e => e.key === '은반지');
    assert.strictEqual(ring.holder, 'Rin');
    assert.strictEqual(ring.manual, true, 'still hand-made after a model update');
    T.applyLedgerOps(m, [{ op: 'set', cat: 'item', key: '은반지', value: '잃어버림', gone: true, how: 'lost' }], 150);
    assert.strictEqual(ring.gone, true);
    ring.gone = false;

    // 3) Over budget, even the deepest trim keeps it.
    for (let i = 0; i < 300; i++) m.ledger.entries.push({ id: `f${i}`, cat: 'fact', key: `f${i}`, value: 'x '.repeat(40), importance: 4, pinned: false, status: 'open', updatedAt: 150 });
    m.cursor = 1000;
    T.trimLedger(m, 0.4, { deepest: true });
    assert.ok(m.ledger.entries.some(e => e.key === '은반지'), 'kept by trim');
    assert.ok(m.ledger.entries.length < 300, 'trim still moved other records');

    // 4) A stale importance-1 hand-made item is not pruned.
    ring.importance = 1;
    m.cursor = 100000;
    T.pruneLedger(m);
    assert.ok(m.ledger.entries.some(e => e.key === '은반지'), 'kept by prune');

    // 5) The 사물함 save marks added and edited items as hand-made.
    const src = h.source || require('fs').readFileSync(require('path').join(__dirname, '..', 'src', '21-locker.js'), 'utf8');
    assert.ok(/e\.manual = true;/.test(src), 'saveItem marks the item as hand-made');

    console.log('locker-manual: ok');
})().catch((e) => { console.error(e); process.exit(1); });
