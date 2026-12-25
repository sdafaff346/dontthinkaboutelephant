// v2.7.7 사물함 고치기: a hand-set first number (#N), an owner emptied by hand that is not
// guessed back from the description, and the trail rows (who / place / #N) that can be fixed or removed.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { load, makeChat } = require('./harness');

(async () => {
    const h = load({ chat: makeChat(40, (i) => `Line ${i}`) });
    const T = h.get('({ getMemory, getSettings, lockerData })');
    T.getSettings().lockerEnabled = true;
    const m = T.getMemory(true);
    m.cast.push({ name: 'Rin', aliases: [], core: 'x', quotes: [], growth: [] });
    const ring = { id: 'r1', cat: 'item', key: '은반지', value: 'Rin이 끼던 반지', importance: 3, pinned: false, status: 'open', updatedAt: 39, knownBy: [], due: '', manual: true,
        trail: [{ from: '', to: '숲속 오두막', how: '', at: 39, manual: true }], holder: '' };
    m.ledger.entries.push(ring);
    const get = () => T.lockerData(m).items.find(x => x.entry.id === 'r1');

    // 1) Added by hand late: the number is the last message, until a number is set by hand.
    assert.strictEqual(get().first, null, 'not in the story: the card falls back to the trail number');
    ring.firstAt = 7;
    assert.strictEqual(get().first, 7, 'a hand-set number wins');
    ring.firstAt = 0;
    assert.strictEqual(get().first, 0, '#0 is a real number');
    delete ring.firstAt;
    assert.strictEqual(get().first, null, 'emptied again: back to automatic');

    // 2) No owner written: guessed from the description, unless it was emptied by hand.
    assert.strictEqual(get().who.name, 'Rin');
    assert.strictEqual(get().guess, true);
    ring.noGuess = true;
    assert.strictEqual(get().who.kind, 'none', 'emptied by hand: 주인 모름');
    assert.strictEqual(get().guess, false);
    ring.holder = 'Rin';
    assert.strictEqual(get().who.kind, 'char', 'a written owner still shows');

    // 3) The edit form and its save are wired up (the window itself is checked in a real ST).
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', '21-locker.js'), 'utf8');
    for (const k of ['lm-lf-first', 'lm-lt-to', 'lm-lt-at', 'lm-lt-del', 'e.noGuess = true', 'e.firstAt = first.n']) {
        assert.ok(src.includes(k), `has ${k}`);
    }
    console.log('locker-edit: ok');
})().catch((e) => { console.error(e); process.exit(1); });
