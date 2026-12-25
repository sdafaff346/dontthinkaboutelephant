'use strict';
// v2.8.15: when a reply is swiped away or deleted, its memo changes are rolled back. The record
// near the top (the checkpoint) must roll back with them; it kept the removed reply's version,
// so the record showed the newer text and the note near the newest message called the older
// text "changed since the memory record".
const assert = require('assert');
const { load, makeChat } = require('./harness');

const chat = makeChat(30);
const h = load({ chat });
const T = h.get('({ getSettings, getMemory, applyLedgerOps, ledgerSnapshot, recordLiveTurn, undoRemovedLiveTurns, ensureCheckpoint, ledgerDiff, buildNowText, ledgerText, joinWhen })');
Object.assign(T.getSettings(), { liveStateUndo: true, vectorEnabled: false });
const m = T.getMemory(true);
m.cursor = 20;
m.ledger.entries.push({ id: 'r1', cat: 'relation', key: 'Rin -> Me', value: 'Calls Me "bro".', importance: 3, status: 'open', updatedAt: 5 });
m.ledger.entries.push({ id: 't1', cat: 'thread', key: '파티 준비', value: '토요일 파티를 준비 중', importance: 3, status: 'open', updatedAt: 5 });
T.ensureCheckpoint(m);

// A reply changes the relation and closes the thread; then a new checkpoint is taken.
const ops = [{ op: 'set', cat: 'relation', key: 'Rin -> Me', value: 'Calls Me "bro". Started calling Me "partner".' }, { op: 'close', cat: 'thread', key: '파티 준비' }];
const before = T.ledgerSnapshot(m, ops);
T.applyLedgerOps(m, ops, 29);
T.recordLiveTurn(m, chat[29], 29, ops, before);
m.checkpoint = null;
T.ensureCheckpoint(m);
assert.ok(JSON.stringify(m.checkpoint.entries).includes('partner'), 'checkpoint holds the reply\'s version');

// The reply is swiped away.
delete chat[29].extra.lm_turn;
assert.ok(T.undoRemovedLiveTurns() >= 2, 'changes rolled back');
assert.ok(!m.ledger.entries.find(e => e.id === 'r1').value.includes('partner'), 'ledger back to the old value');
assert.ok(!JSON.stringify(m.checkpoint.entries).includes('partner'), 'checkpoint rolled back too');
assert.strictEqual(m.checkpoint.entries.find(e => e.id === 't1').status, 'open', 'thread open again in the record');
assert.strictEqual(T.ledgerDiff(m).length, 0, 'nothing reported as changed since the record');

// An old checkpoint (from before this version) is taken again once.
m.checkpoint.v = undefined;
assert.strictEqual(T.ensureCheckpoint(m), true, 'old checkpoint retaken');
assert.strictEqual(T.ensureCheckpoint(m), false, 'then kept');

// "known only by" is said once even when the value already ends with it.
const txt = T.ledgerText({ scene: {}, entries: [{ cat: 'fact', key: 'Secret', value: 'Rin hides a key. (known only by: Rin)', knownBy: ['Rin'], importance: 3, status: 'open' }] });
assert.strictEqual((txt.match(/known only by/g) || []).length, 1, 'known-by once');

// A "~" inside brackets stays part of one time.
assert.strictEqual(T.joinWhen('Thursday, morning (before ~ after class)', 'June, afternoon'), 'Thursday, morning (before ~ after class) ~ June, afternoon');
console.log('v2815 ok');
