// v2.8.2: fixes from the v2.8.1 real SillyTavern review. Stretches summarized at the same time no
// longer overwrite each other's fact sheet lines or add the same hook twice, open threads with a
// deadline and important items leave the fact sheet last, in-story times are not repeated
// ("며칠 뒤 ~ 며칠 뒤"), and a one-syllable word with its particle from the reply before ("해가")
// no longer recalls unrelated scenes on its own.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

(async () => {
    // --- merging a fact sheet value the model could not see
    {
        const h = load({ chat: makeChat(4) });
        const T = h.get('({ getMemory, applyLedgerOps, mergeLedgerValue, ledgerKey })');
        assert.strictEqual(T.mergeLedgerValue('레온. 북쪽 국경에서 온 떠돌이 기사.', '레온. 왼팔을 물렸다.'), '레온. 북쪽 국경에서 온 떠돌이 기사. 왼팔을 물렸다.');
        assert.strictEqual(T.mergeLedgerValue('A는 B다.', 'A는 B다.'), 'A는 B다.', 'same text stays once');
        assert.strictEqual(T.mergeLedgerValue('', '새 값.'), '새 값.');
        const m = T.getMemory(true);
        T.applyLedgerOps(m, [
            { op: 'set', cat: 'character', key: 'User', value: '레온. 북쪽 국경에서 온 떠돌이 기사.', importance: 3 },
            { op: 'set', cat: 'fact', key: '미루', value: '세라피나의 여동생. 3년 전 북쪽 다리를 건넜다.', knownBy: ['Seraphina'], importance: 5 },
            { op: 'set', cat: 'relation', key: 'Seraphina -> User', value: '레온 씨라고 부른다.', label: '믿기 시작한 은인', tone: 'ally' },
            { op: 'set', cat: 'thread', key: '빚', value: '금화 300닢.', due: '봄' },
        ], 23);
        const unseen = new Set(m.ledger.entries.map(e => T.ledgerKey(e.cat, e.key)));
        T.applyLedgerOps(m, [
            { op: 'set', cat: 'character', key: 'User', value: '레온. 왼팔을 늑대에게 물렸다.', importance: 3 },
            { op: 'set', cat: 'fact', key: '미루', value: '리본이 다리에서 발견됐다.', knownBy: ['User'], importance: 4 },
            { op: 'set', cat: 'relation', key: 'Seraphina -> User', value: '바보 기사님이라고 놀린다.', label: '걱정 많은 동행', tone: 'friend' },
            { op: 'delete', cat: 'thread', key: '빚' },
        ], 46, { unseen });
        const get = (key) => m.ledger.entries.find(e => e.key === key);
        assert.ok(get('User').value.includes('북쪽 국경') && get('User').value.includes('왼팔'), `merged, nothing lost: ${get('User').value}`);
        assert.ok(get('미루').value.includes('3년 전') && get('미루').value.includes('리본'), 'fact merged');
        assert.strictEqual(get('미루').importance, 5, 'importance never drops on a blind merge');
        assert.strictEqual(get('미루').knownBy.join(','), 'Seraphina,User', 'who knows is joined');
        assert.strictEqual(get('Seraphina -> User').label, '믿기 시작한 은인', 'the label the model never saw stays');
        assert.ok(get('빚'), 'a line the model never saw is not deleted');
        assert.strictEqual(get('User').updatedAt, 46);
        // Without unseen (one stretch at a time) a set still replaces, as before.
        T.applyLedgerOps(m, [{ op: 'set', cat: 'character', key: 'User', value: '레온. 다 나았다.' }], 60);
        assert.strictEqual(get('User').value, '레온. 다 나았다.', 'normal set replaces');
    }

    // --- two stretches at once: the later one does not wipe what the earlier one wrote
    {
        const h = load({ chat: makeChat(70), profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
        const T = h.get('({ getSettings, getMemory, runCompress })');
        Object.assign(T.getSettings(), { profileId: 'p1', vectorEnabled: false, retries: 0, voiceEnabled: false, hooksEnabled: true, keepRecent: 10, batchMessages: 30, canonEnabled: false, autoCompact: false, verifySummaries: 'off', compressParallel: 2, eventsEnabled: false, changesEnabled: false });
        const seen = [];
        h.get('ctx().ConnectionManagerRequestService').sendRequest = async (id, messages) => {
            const text = JSON.stringify(messages);
            const first = Number((text.match(/\[#(\d+)\]/) || [])[1]);
            seen.push(text.includes('북쪽 국경'));
            await new Promise(r => setTimeout(r, first === 0 ? 30 : 5));
            const ledger = first === 0
                ? '[{"op":"set","cat":"character","key":"User","value":"레온. 북쪽 국경에서 온 떠돌이 기사."}]'
                : '[{"op":"set","cat":"character","key":"User","value":"레온. 왼팔을 물렸다."}]';
            const hooks = first === 0
                ? '[{"op":"add","kind":"mystery","text":"세라피나의 여동생 미루가 3년 전 북쪽 다리를 건너간 뒤 행방불명이다.","importance":5}]'
                : '[{"op":"add","kind":"mystery","text":"세라피나의 동생 미루가 북쪽 다리를 건넌 뒤 돌아오지 않았다.","importance":5},{"op":"add","kind":"object","text":"무너진 다리 난간에 파란 리본이 걸려 있었다.","importance":4}]';
            return { content: `<episode>\ntitle: from ${first}\nimportance: 3\nkeywords: a\nsummary: Part ${first}.\n</episode>\n<ledger>${ledger}</ledger>\n<events>[]</events>\n<changes>[]</changes>\n<voices>[]</voices>\n<hooks>${hooks}</hooks>` };
        };
        await T.runCompress({ all: true });
        const m = T.getMemory(false);
        assert.strictEqual(m.timeline.length, 2, 'two stretches');
        assert.ok(!seen[1], 'the second request really was written without the first answer');
        const user = m.ledger.entries.find(e => e.key === 'User').value;
        assert.ok(user.includes('북쪽 국경') && user.includes('왼팔'), `nothing lost: ${user}`);
        assert.strictEqual(m.hooks.length, 2, `the same hook in other words is not added twice: ${m.hooks.map(x => x.text).join(' | ')}`);
        assert.ok(m.hooks.some(x => x.text.includes('리본')), 'a different hook is still added');
    }

    // --- the fact sheet trim moves dated open threads and important items last
    {
        const h = load({ chat: makeChat(200) });
        const T = h.get('({ getSettings, getMemory, trimLedger, ledgerText, estTokens })');
        Object.assign(T.getSettings(), { memoryBudget: 1000, keepRecent: 4 });
        const m = T.getMemory(true);
        m.cursor = 190;
        const long = (k) => `${k} `.repeat(8);
        m.ledger.entries = [
            { id: 'a', cat: 'thread', key: '길드 빚', value: long('금화 300닢을 봄까지 갚아야 한다.'), importance: 4, due: '봄', status: 'open', updatedAt: 10, knownBy: [] },
            { id: 'b', cat: 'item', key: '루멘 나침반', value: long('은색 나침반.'), importance: 4, status: 'open', updatedAt: 11, knownBy: [] },
            { id: 'c', cat: 'fact', key: '날씨', value: long('비가 왔다.'), importance: 4, status: 'open', updatedAt: 12, knownBy: [] },
            { id: 'd', cat: 'thread', key: '산책', value: long('산책하기로 했다.'), importance: 4, status: 'open', updatedAt: 13, knownBy: [] },
        ];
        const keep = { ...m.ledger, entries: m.ledger.entries.slice(0, 2) };
        T.trimLedger(m, 0.4, { limit: T.estTokens(T.ledgerText(keep)) + 5 });
        const left = m.ledger.entries.map(e => e.key);
        assert.ok(left.includes('길드 빚') && left.includes('루멘 나침반'), `dated thread and important item stay longest: ${left}`);
        assert.ok(!left.includes('날씨'), 'an undated line of the same importance moves first');
    }

    // --- in-story times
    {
        const h = load({ chat: makeChat(4) });
        const T = h.get('({ joinWhen, getMemory })');
        assert.strictEqual(T.joinWhen('며칠 뒤', '며칠 뒤'), '며칠 뒤');
        assert.strictEqual(T.joinWhen('첫날 밤 ~ 며칠 뒤', '며칠 뒤 ~ 며칠 뒤'), '첫날 밤 ~ 며칠 뒤');
        assert.strictEqual(T.joinWhen('', '둘째 날'), '둘째 날');
        assert.strictEqual(T.joinWhen('1일', ''), '1일');
        assert.strictEqual(T.joinWhen('봄', '여름'), '봄 ~ 여름');
        const ctxObj = h.get('ctx()');
        ctxObj.chatMetadata.long_memory = { timeline: [{ id: 'n', tier: 'chapter', from: 0, to: 9, title: 't', text: 'x', when: '첫날 밤 ~ 며칠 뒤 ~ 며칠 뒤 ~ 며칠 뒤', keywords: [] }], saga: { text: 'p', coversTo: 9, parts: [{ id: 'p', from: 0, to: 9, text: 'p', when: '며칠 뒤 ~ 며칠 뒤' }] } };
        const m = T.getMemory(false);
        assert.strictEqual(m.timeline[0].when, '첫날 밤 ~ 며칠 뒤', 'old repeated times are tidied once');
        assert.strictEqual(m.saga.parts[0].when, '며칠 뒤');
    }

    // --- a one-syllable word with its particle from the reply before does not recall alone
    {
        const h = load({ chat: makeChat(4) });
        const T = h.get('({ getMemory, turnTopicGate })');
        const m = T.getMemory(true);
        const item = (hash, text) => ({ hash, text, kind: 'raw' });
        const corpus = [
            item('sun', '그래요. 해가 지기 전에 나가요.'),
            item('sword', '레온의 검은 문 옆에 세워 두었다.'),
            item('sunlake', '해가 기울자 호수가 붉게 물들었다.'),
        ];
        const focus = '해가 나무 사이로 올라왔다.\n처음 깨어났을 때 내 검 어디 뒀다고 했지?';
        const gate = T.turnTopicGate(m, focus, [], corpus, { user: '처음 깨어났을 때 내 검 어디 뒀다고 했지?' });
        assert.ok(!gate(corpus[0]), '"해가" from the reply before is not enough');
        assert.ok(gate(corpus[1]), 'the user\'s own word still recalls');
        const own = T.turnTopicGate(m, '해가 지기 전에 돌아가자', [], corpus, { user: '해가 지기 전에 돌아가자' });
        assert.ok(own(corpus[0]), 'the same word written by the user counts');
        const two = T.turnTopicGate(m, '해가 지고 호수가 붉었다.\n그래', [], corpus, { user: '그래' });
        assert.ok(two(corpus[2]), 'two shared words from the reply before still count');
    }
    console.log('v282 ok');
})().catch(err => { console.error(err); process.exit(1); });
