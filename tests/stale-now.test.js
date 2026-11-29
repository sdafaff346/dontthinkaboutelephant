// 1.9.91: after many unsummarized turns the reminder no longer calls the old scene "now".
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
const h = load({ chat: makeChat(40) });
const T = h.get('({ getSettings, getMemory, buildNowText, buildAnchorText, buildMemoryText, applyLedgerOps, staleness, ledgerText })');
const s = T.getSettings();
Object.assign(s, { vectorEnabled: false, changesEnabled: true, statusInject: false });
const m = T.getMemory(true);
m.cursor = 10;
m.timeline.push({ id: 'e1', tier: 'episode', from: 0, to: 10, title: 'Harbor', text: 'They met at the harbor.', importance: 3, keywords: [] });
m.ledger.scene = { time: 'evening', place: 'Harbor', present: 'Rin, Me', mood: 'tense' };
m.ledger.entries.push({ id: 't', cat: 'thread', key: 'Find the letter', value: 'v', importance: 4, status: 'open' });
m.shifts = [{ id: 'a', kind: 'emotion', who: 'Rin', toward: 'Me', before: 'calm', after: 'angry', start: 0, end: 10 }];

// --- far behind: scene and feelings left out, threads marked as possibly settled
const st = T.staleness(m);
assert.ok(st.stale && st.at === 10 && st.newer > 6, 'many newer messages');
const now = T.buildNowText(m);
assert.ok(now.includes('up to message #10'), 'says which message it describes');
assert.ok(/follow the messages/.test(now) && /Never re-run/.test(now), 'newer messages win, no replays');
assert.ok(!now.includes('Place: Harbor') && !now.includes('Present: Rin'), 'old scene not stated as now');
assert.ok(!now.includes('angry'), 'old feelings left out');
assert.ok(now.includes('as of message #10') && now.includes('Find the letter'), 'threads kept, dated');
assert.ok(!now.includes('[Now'), 'not called Now');
const mem = T.buildMemoryText(m);
assert.ok(!mem.includes('[Current situation]') && !mem.includes('Place: Harbor'), 'memory block drops the stale situation');
const anchor = T.buildAnchorText(m);
assert.ok(anchor.includes('up to message #10') && !anchor.includes('Harbor'), 'old layout too');

// --- a per-reply update moves the point the scene describes
const last = h.state.chat ? h.state.chat.length - 1 : 39;
T.applyLedgerOps(m, [{ op: 'scene', place: 'Warehouse', present: 'Rin, Me' }], 38);
assert.strictEqual(m.ledger.scene.at, 38);
const now2 = T.buildNowText(m);
assert.ok(now2.includes('Place: Warehouse'), 'fresh scene shown');
assert.ok(T.buildMemoryText(m).includes('[Situation at message #38'), 'dated situation label');

// --- right after a summary: no extra line at all
m.ledger.scene.at = 9999;
assert.ok(!T.buildNowText(m).includes('newer'), 'nothing to warn about');
// the summary request still shows the scene as the current one to update
assert.ok(T.ledgerText(m.ledger).includes('[Current situation]'));
console.log('stale-now ok');
