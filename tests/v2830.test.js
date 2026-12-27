'use strict';
// v2.8.30: thirteen faults found in a check of v2.8.29.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { load, makeChat } = require('./harness');

const j = (x) => JSON.stringify(x);
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const ep = (id, from, to, text = `text of ${id}`) => ({ id, tier: 'episode', from, to, title: id, when: '', text, importance: 3, keywords: [], pinned: false, condensed: 0, msgCount: to - from + 1 });
const memStore = () => {
    const kv = new Map();
    return { kv, getItem: async k => structuredClone(kv.get(k) ?? null), setItem: async (k, v) => void kv.set(k, structuredClone(v)), removeItem: async k => void kv.delete(k), keys: async () => [...kv.keys()] };
};
const whole = (t) => `<episode>\ntitle: T\nwhen: \nimportance: 3\nkeywords: bread\nsummary: ${t}\n</episode>\n<ledger>[]</ledger>`;
const CUT = '<episode>\ntitle: T\nwhen: \nimportance: 3\nkeywords: bread\nsummary: The baker opened the shop. Then she went to the';

function compressSetup(reply) {
    const h = load({ chat: makeChat(60), globals: { performance } });
    const T = h.get('({ getSettings, getMemory, runCompress })');
    Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, autoIndex: false, verifySummaries: 'off', keepRecent: 20, canonEnabled: false, autoCompact: false });
    h.state.reply = reply;
    return { h, T };
}

const tests = {
    '1 a summary cut off in the middle is asked again in halves': async () => {
        const { h, T } = compressSetup(a => (String(a.prompt).includes('Line 0') && String(a.prompt).includes('Line 39') ? CUT : whole(String(a.prompt).includes('Line 0') ? 'First half done.' : 'Second half done.')));
        await T.runCompress({ all: true });
        const n = T.getMemory(false).timeline[0];
        assert.strictEqual(n.text, 'First half done.\n\nSecond half done.');
        assert.ok(!n.stale);
        assert.deepStrictEqual([n.from, n.to, T.getMemory(false).cursor, h.state.calls.length], [0, 39, 39, 3]);
    },
    '1 still cut after halving: whole sentences are kept and the memory is marked': async () => {
        const { h, T } = compressSetup(CUT);
        await T.runCompress({ all: true });
        const n = T.getMemory(false).timeline[0];
        assert.ok(n.stale, 'marked to be summarized again');
        assert.ok(!/to the/.test(n.text), n.text);
        assert.ok(n.text.includes('The baker opened the shop.'));
        assert.ok(h.state.calls.length <= 7, String(h.state.calls.length));
        assert.ok(h.toasts.some(t => /^warn:.*잘린/.test(t)), j(h.toasts));
        assert.ok(!h.toasts.some(t => /거부/.test(t)));
    },
    '1 a finished summary that only lacks its closing tag is not sent again': async () => {
        const { h, T } = compressSetup(CUT.replace(' Then she went to the', ''));
        await T.runCompress({ all: true });
        assert.strictEqual(h.state.calls.length, 1);
        assert.ok(!T.getMemory(false).timeline[0].stale);
    },
    '1 summarizing again with a cut-off answer keeps the summary there is': async () => {
        const h = load({ chat: makeChat(40), globals: { performance } });
        const T = h.get('({ getSettings, getMemory, tagMessages, rangeIndices, resummarizeNode })');
        Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, autoIndex: false, verifySummaries: 'off' });
        const m = T.getMemory(true);
        m.timeline.push(ep('n1', 0, 9, 'The old summary.'));
        T.tagMessages(T.rangeIndices(0, 9), 'n1');
        m.cursor = 9;
        h.state.reply = CUT;
        await T.resummarizeNode('n1');
        assert.strictEqual(m.timeline[0].text, 'The old summary.');
        assert.ok(h.toasts.some(t => /그대로 뒀어요/.test(t)));
    },
    '2 backups and undo steps follow a renamed chat': async () => {
        const lf = memStore();
        const h = load({ globals: { performance, localforage: lf } });
        const T = h.get('({ getMemory, saveBackup, backupKey, pushHistory, flushUndo, followChatName })');
        const m = T.getMemory(true);
        m.timeline.push(ep('n', 0, 5));
        m.cursor = 5;
        await T.followChatName();
        await T.saveBackup('x');
        T.pushHistory(m, 'step');
        await T.flushUndo();
        const file = JSON.parse(j(h.context.chatMetadata));
        h.state.chatId = 'renamed';
        h.context.chatMetadata = file;
        const again = T.getMemory(false);
        await T.followChatName();
        await wait(20);
        assert.strictEqual((await lf.getItem(T.backupKey()))?.length, 1);
        assert.strictEqual(j(again.history.map(x => x.label)), '["step"]');
        // Opening it once more adds nothing twice.
        await T.followChatName();
        assert.strictEqual((await lf.getItem(T.backupKey())).length, 1);
        assert.strictEqual(again.history.length, 1);
    },
    '2 a branch does not get a backup of what happens after it': async () => {
        const lf = memStore();
        const h = load({ globals: { performance, localforage: lf } });
        const T = h.get('({ getMemory, saveBackup, backupKey, followChatName })');
        const m = T.getMemory(true);
        m.timeline.push(ep('n', 0, 25));
        m.cursor = 25;
        await T.followChatName();
        await T.saveBackup('late');
        h.state.chatId = 'branch';
        h.context.chatMetadata = JSON.parse(j(h.context.chatMetadata));
        h.context.chat = makeChat(10);
        await T.followChatName();
        assert.strictEqual(((await lf.getItem(T.backupKey())) || []).length, 0);
    },
    '3 a waiting background job finds its character by the card, not by the place in the list': () => {
        const f = load().get('({ bgCharacter })').bgCharacter;
        const list = [{ avatar: 'new.png', name: '소라' }, { avatar: 'a.png', name: '깡' }, { avatar: 'b.png', name: '린' }];
        assert.strictEqual(j(f({ characterId: 1, avatar: 'b.png', chName: '린' }, list)), '{"id":2,"name":"린"}');
        assert.strictEqual(j(f({ characterId: 1, avatar: 'gone.png', chName: '미루' }, list)), '{"name":"미루"}');
    },
    '4 a banned word goes with its ending and is not cut out of other words': () => {
        const T = load().get('({ getSettings, scrubBanned })');
        const run = (ban, text) => { T.getSettings().bannedWords = ban; return T.scrubBanned(text); };
        assert.strictEqual(run('purr', 'She was purring softly.'), 'She was softly.');
        assert.strictEqual(run('ring', 'The string broke.'), 'The string broke.');
        assert.strictEqual(run('chill', 'A chill, then chills.'), 'A, then.');
        assert.strictEqual(run('한숨', '그는 한숨을 쉬었다.'), '그는 쉬었다.');
        assert.strictEqual(run('나지막', '린이 나지막이 말했다.'), '린이 말했다.');
        assert.strictEqual(run('너', '너무 덥다고 너는 말했다.'), '너무 덥다고 말했다.');
        assert.strictEqual(run('微笑', '她微笑着说。'), '她着说。');
    },
    '5 merging knows the same pair and the same item': () => {
        const h = load({ globals: { performance } });
        const T = h.get('({ getMemory, mergeMemory, emptyMemory })');
        const e = (id, cat, key, value) => ({ id, cat, key, value, importance: 3, status: 'open', updatedAt: 1, knownBy: [], due: '' });
        const m = T.getMemory(true);
        m.ledger.entries.push(e('a', 'relation', '깡 <-> 린', '친구'), e('b', 'item', '은색 열쇠', 'x'), e('r', 'relation', '깡 -> 미루', '스승'));
        const s = T.emptyMemory();
        s.ledger.entries.push(e('c', 'relation', '린 <-> 깡', '남남'), e('d', 'item', '은색열쇠', 'y'), e('f', 'relation', '미루 -> 깡', '제자'));
        T.mergeMemory(m, s);
        assert.strictEqual(m.ledger.entries.map(x => x.key).join('|'), '깡 <-> 린|은색 열쇠|깡 -> 미루|미루 -> 깡');
        assert.strictEqual(m.ledger.entries[0].value, '친구');
    },
    '6 two moments behind one sentence keep their order': async () => {
        const chat = makeChat(40);
        chat[2].mes = '린이 웃었다. "첫번째 농담이야 정말."';
        chat[6].mes = '깡이 답했다. "두번째 농담이야 정말."';
        const h = load({ chat, globals: { performance } });
        const T = h.get('({ getSettings, getMemory, addFunToSummaries, tagMessages, rangeIndices })');
        Object.assign(T.getSettings(), { vectorEnabled: false, retries: 0, autoIndex: false });
        const m = T.getMemory(true);
        m.timeline.push(ep('n1', 0, 9, '깡이 빵을 태웠다. 둘은 문을 닫았다.'));
        T.tagMessages(T.rangeIndices(0, 9), 'n1');
        m.cursor = 9;
        const joke = (add, src, quote) => ({ kind: 'joke', after: '깡이 빵을 태웠다.', add, src, quote });
        h.state.reply = a => (/<candidate n=/.test(String(a.prompt)) ? '<verdicts>[{"n":1,"true":"yes","known":"no"},{"n":2,"true":"yes","known":"no"}]</verdicts>'
            : `<changes>${j([joke('먼저 린이 농담을 했다.', '#2', '첫번째 농담이야'), joke('나중에 깡이 받아쳤다.', '#6', '두번째 농담이야')])}</changes>`);
        await T.addFunToSummaries();
        assert.strictEqual(m.timeline[0].text, '깡이 빵을 태웠다. 먼저 린이 농담을 했다. 나중에 깡이 받아쳤다. 둘은 문을 닫았다.');
    },
    '7 a note typed while the chat changed is not put in the other chat': async () => {
        const h = load({ globals: { performance } });
        const T = h.get('({ getMemory, promptMustRemember })');
        T.getMemory(true);
        h.context.Popup.show.input = async () => { h.state.chatId = 'other'; h.context.chatMetadata = {}; return 'A fact'; };
        await T.promptMustRemember();
        assert.strictEqual((h.context.chatMetadata.long_memory?.ledger?.entries || []).length, 0);
        assert.ok(h.toasts.some(t => t.startsWith('warn:')));
        assert.ok(h.toasts.some(t => t.includes('A fact')), 'the typed text is not lost');
    },
    '8 one-letter lorebook keys count, but not inside another word': () => {
        const f = load().get('({ keyMatches })').keyMatches;
        const has = (k, t) => f(k, t.toLowerCase(), t);
        assert.ok(has('검', '검을 들었다') && has('검', '그 검.') && has('龙', '龙来了'));
        assert.ok(!has('검', '검사가 왔다') && !has('검', '점검했다') && !has('a', 'a cat'));
    },
    '9 picked memories move with a deletion': async () => {
        const h = load({ globals: { performance } });
        const T = h.get('({ getMemory, tagMessages, rangeIndices, stampPositions, reconcileAfterDeletion, recallPicks, savePicks, pickKey, isPicked })');
        const m = T.getMemory(true);
        m.timeline.push(ep('n1', 0, 9));
        T.tagMessages(T.rangeIndices(0, 9), 'n1');
        m.cursor = 9;
        T.stampPositions(h.context.chat);
        const item = { kind: 'raw', from: 8, to: 8, display: 'Line 8' };
        T.savePicks({ items: [{ ...item, key: T.pickKey(item) }], usedAt: null });
        h.context.chat.splice(2, 3);
        await T.reconcileAfterDeletion();
        const p = T.recallPicks().items[0];
        assert.strictEqual(j([p.from, p.to]), '[5,5]');
        assert.ok(T.isPicked({ ...item, from: 5, to: 5 }), 'still shown as picked');
    },
    '10 11 the recap names carried memories and reads the old date': () => {
        const T = load({ globals: { performance } }).get('({ awayRecapHtml, messageTime })');
        const html = T.awayRecapHtml({ days: 3, last: 1, story: '', recent: [ep('x', -1, -1), ep('y', 4, 9)], open: [] });
        assert.ok(html.includes('이전 채팅') && html.includes('#4~#9') && !html.includes('#-1'));
        const at = new Date(2023, 11, 6, 11, 8, 33).getTime();
        assert.strictEqual(T.messageTime({ send_date: '2023-12-6@11h 8m 33s 123ms' }), at);
        assert.strictEqual(T.messageTime({ send_date: '2023-12-6 @11h08m33s' }), at);
    },
    '12 a one-syllable name is not found inside other words': () => {
        const f = load().get('({ mentionedIn })').mentionedIn;
        assert.ok(!f('진짜 좋은 사진이다', '진'));
        assert.ok(f('진이 웃었다', '진') && f('그때 진은 없었다', '진') && f('진이가 왔다', '진') && f('"진아, 가자"', '진'));
    },
    '13 messages name settings that exist': () => {
        const src = fs.readdirSync(path.join(__dirname, '..', 'src')).map(f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8')).join('\n');
        assert.ok(!src.includes('한 번에 보내는 최대 토큰'));
        assert.ok(!src.includes('범위 탭의'));
    },
};

(async () => {
    let bad = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); } catch (err) { bad++; console.error(`FAIL ${name}: ${err.message.split('\n').slice(0, 6).join(' ')}`); }
    }
    if (bad) { console.error(`${bad} failed`); process.exit(1); }
    console.log('v2830 ok');
    process.exit(0);
})();
