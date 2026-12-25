'use strict';
// v2.8.14: 기억 점검해서 고치기 — the model reads the memory with the card and the latest
// messages, suggests fixes with reasons, and only the ticked ones are applied.
const assert = require('assert');
const { load, makeChat } = require('./harness');

(async () => {
    const chat = makeChat(60);
    const h = load({ chat });
    const T = h.get('({ getSettings, getMemory, auditMemory, auditParts, auditSystemPrompt, parseFixOps, AUDIT_OPS, AUDIT_TIMELINE_CHARS })');
    Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, checkContradictions: false });
    const m = T.getMemory(true);
    m.cursor = 40;
    m.ledger.entries.push(
        { id: 't1', cat: 'thread', key: '딸기우유 약속', value: '린이 딸기우유를 사 주기로 함', importance: 3, status: 'open', updatedAt: 10 },
        { id: 'f1', cat: 'fact', key: '집 주소', value: '항구 옆 골목', importance: 3, status: 'open', updatedAt: 10 },
        { id: 'f2', cat: 'fact', key: '사는 곳', value: '항구 옆 골목', importance: 3, status: 'open', updatedAt: 12 },
    );
    m.ledger.scene = { time: '오후', place: '공원 벤치', present: 'Rin, Me', mood: '느긋함' };
    m.cast.push({ id: 'c1', name: 'Rin', core: '결혼해서 아내가 있다', speech: '반말', quotes: [], growth: [], calls: [], aliases: [] });
    for (let i = 0; i < 30; i++) m.timeline.push({ id: `n${i}`, tier: 'episode', from: i, to: i, title: `Ep ${i}`, text: `장면 ${i} `.repeat(250), importance: 3, keywords: [] });

    // 1. What is sent: one topic per part, each with the latest messages; the timeline only when asked.
    const main = T.auditParts(m);
    assert.strictEqual(main.map(p => p.kind).join(), 'state,cast', 'fact sheet and characters are checked on their own');
    assert.ok(main.every(p => p.text.includes('<latest_messages>')), 'with the latest messages');
    assert.ok(main[0].text.includes('딸기우유') && main[1].text.includes('결혼해서'), 'ledger and cast are sent');
    const all = T.auditParts(m, { withTimeline: true });
    assert.ok(all.length >= 3, 'timeline goes in several parts');
    assert.ok(all.slice(2).every(p => p.kind === 'timeline' && p.text.length <= T.AUDIT_TIMELINE_CHARS + 2000), 'each part stays small');
    assert.ok(all[2].text.includes('[E1]') && all[all.length - 1].text.includes('[E30]'), 'every episode is in some part');
    assert.ok(T.auditSystemPrompt('state').includes('"why"') && T.auditSystemPrompt('cast').includes('the card wins'), 'asks for reasons; the card wins');
    assert.ok(!T.auditSystemPrompt('timeline').includes('"op":"set"'), 'timeline parts can only fix episodes');
    assert.strictEqual(T.parseFixOps('<changes>[{"op":"set","cat":"fact","key":"x","value":"y"},{"op":"episode","id":"E1","text":"zzzzzzzzzzzz"}]</changes>', T.AUDIT_OPS.timeline).length, 1, 'other edits from a timeline part are dropped');

    // 2. Run: three fixes found, the second is unticked, the others are applied.
    const listeners = [];
    h.sandbox.document.addEventListener = (type, fn) => listeners.push(fn);
    h.sandbox.document.removeEventListener = (type, fn) => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
    let confirms = 0;
    h.context.Popup.show.confirm = async (header, body) => {
        confirms++;
        if (confirms === 2) {
            assert.ok(body.includes('#58에서 우유를 줌'), 'the reason is shown');
            assert.strictEqual((body.match(/data-audit-i=/g) || []).length, 3, 'one box per fix');
            const box = { dataset: { auditI: '1' }, checked: false };
            listeners.forEach(fn => fn({ target: { closest: () => box } }));
        }
        return true;
    };
    const found = '<changes>[{"op":"close","cat":"thread","key":"딸기우유 약속","why":"#58에서 우유를 줌"},{"op":"delete","cat":"fact","key":"사는 곳","why":"집 주소와 같은 내용"},{"op":"cast","name":"Rin","core":"결혼한 적 없다","why":"카드에 미혼"},{"op":"bogus"}]</changes><note>세 곳이 낡았어요.</note>';
    // Characters are answered in their own part; the double-check agrees with everything.
    h.state.reply = (a) => (/<candidates>/.test(a.prompt) ? '<verdicts>[{"n":1,"ok":true},{"n":2,"ok":true},{"n":3,"ok":true}]</verdicts>' : found);
    const calls0 = h.state.calls.length;
    assert.strictEqual(await T.auditMemory(), true);
    assert.strictEqual(h.state.calls.length - calls0, all.length * 2 + 2, 'a short timeline is included; each part twice, one double-check, one look for the same mistake elsewhere');
    assert.strictEqual(m.ledger.entries.find(e => e.key === '딸기우유 약속').status, 'closed', 'ticked: thread closed');
    assert.ok(m.ledger.entries.some(e => e.key === '사는 곳'), 'unticked: kept');
    assert.strictEqual(m.cast[0].core, '결혼한 적 없다', 'ticked: cast fixed');
    assert.strictEqual(m.history[m.history.length - 1].label, '기억 점검해서 고치기', 'one undo step');
    assert.strictEqual(listeners.length, 0, 'listeners removed');

    // 3. Timeline on: the box in the first dialog adds the parts.
    confirms = 0;
    h.context.Popup.show.confirm = async () => {
        confirms++;
        if (confirms === 1) for (const [id, checked] of [['lm_audit_tl', true], ['lm_audit_deep', false]]) listeners.forEach(fn => fn({ target: { id, checked, closest: () => null } }));
        return true;
    };
    h.state.reply = '<changes>[]</changes><note>고칠 곳이 없어요.</note>';
    m.audit = { ok: {}, no: [] }; // v2.8.24: checked parts are not read again
    const calls1 = h.state.calls.length;
    assert.strictEqual(await T.auditMemory(), false, 'nothing found');
    assert.strictEqual(h.state.calls.length - calls1, all.length, 'every part once when the careful check is off');
    console.log('v2814 ok');
})().catch(e => { console.error(e); process.exit(1); });
