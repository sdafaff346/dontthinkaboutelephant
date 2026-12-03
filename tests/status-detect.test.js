// v2.2.0: "상태창 자동 인식" finds the status window shapes a chat uses, and a picked shape is
// pinned to that chat (matched on the reply as written, so tag-based boxes work too).
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

const story = (i) => `Rin looked at the sea for a while. "We should go," she said, turn ${i}.`;
const shapes = {
    tag: (i) => `${story(i)}\n<status>\n📅 날짜: 1943년 12월 ${i}일\n⏰ 시간: 오후 8:${String(i).padStart(2, '0')}\n📍 장소: 호그와트 병동\n</status>`,
    details: (i) => `${story(i)}\n<details><summary>상태창</summary>\n시간: 오후 ${i % 12 + 1}:00 · 장소: 항구 · 날씨: 맑음\n</details>`,
    line: (i) => `[ 🌙 오후 8:${String(i).padStart(2, '0')} · 1943년 12월 9일 (목) · 호그와트 → 병동 · ❄️ 눈발 ]\n${story(i)}`,
    fence: (i) => `${story(i)}\n\`\`\`status\n시간: 새벽 ${i % 5 + 1}시 · 장소: 등대\n\`\`\``,
};

for (const [kind, make] of Object.entries(shapes)) {
    const chat = makeChat(24, (i) => (i % 2 ? make(i) : `user line ${i}`));
    const h = load({ chat });
    const T = h.get('({ detectStatusFormats, pinStatusFormat, statusPin, latestStatus, getMemory, messageStatusBars, findStatusBars, stripMessage })');
    const found = T.detectStatusFormats();
    assert.ok(found.length, `${kind}: something found`);
    const top = found[0];
    assert.strictEqual(top.kind, kind === 'line' ? 'line' : kind, `${kind}: best guess is the box (got ${top.kind} ${top.label})`);
    assert.strictEqual(top.count, 12, `${kind}: seen in every reply`);
    assert.ok(top.bar.when, `${kind}: time read from the sample (${JSON.stringify(top.bar)})`);
}

// Pinning: the picked shape wins, is kept in this chat's metadata, and the narrative around it
// is not read as a status window.
(async () => {
    const chat = makeChat(24, (i) => (i % 2 ? shapes.tag(i) : `user line ${i}`));
    const h = load({ chat });
    const T = h.get('({ detectStatusFormats, pinStatusFormat, statusPin, latestStatus, getMemory, messageStatusBars, getSettings })');
    const ctx = h.sandbox.SillyTavern.getContext();
    const before = T.latestStatus(T.getMemory(true));
    const found = T.detectStatusFormats();
    const tag = found.find(f => f.kind === 'tag');
    await T.pinStatusFormat(tag);
    assert.ok(T.statusPin(), 'pinned');
    assert.strictEqual(ctx.chatMetadata.lm_status_pin.pattern, tag.pattern, 'kept in chat metadata');
    const bar = T.latestStatus(T.getMemory(false));
    assert.strictEqual(bar.at, 23);
    assert.ok(/오후 8:23/.test(bar.when), `time from the pinned box: ${bar.when}`);
    assert.ok(/호그와트/.test(bar.place), `place: ${bar.place}`);
    assert.ok(!/Rin looked/.test(bar.raw), 'story text left out');
    // A reply without the box has no status window while pinned (no guessing).
    chat.push({ is_user: false, name: 'Rin', mes: '[ 오후 9:00 · 1943년 12월 9일 · 병동 → 복도 · 맑음 ]\nNo box here.', extra: {} });
    assert.strictEqual(T.messageStatusBars(chat[24]).length, 0, 'pinned shape only');
    // Off still means off.
    T.getSettings().statusMode = 'off';
    assert.strictEqual(T.messageStatusBars(chat[23]).length, 0);
    T.getSettings().statusMode = 'auto';
    await T.pinStatusFormat(null);
    assert.ok(!T.statusPin(), 'unpinned');
    assert.strictEqual(T.messageStatusBars(chat[24]).length, 1, 'auto again after unpinning');
    assert.ok(before === null || before.at >= 0);
    console.log('status-detect ok');
})().catch(e => { console.error(e); process.exit(1); });
