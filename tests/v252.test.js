// v2.5.2: fixes found by the v2.5.0 review (quick check numbers and short names, a summary written
// again keeps its quick check, event fixes land on the event the checker named, a new chat with
// only saved character notes is not told that earlier messages were compressed, old settings and
// setting sets move to the quick check once, older "passed" checks are told apart).
'use strict';
const assert = require('assert');
const { load } = require('./harness');

function chatOf(lines) {
    return lines.map(([name, mes]) => ({ is_user: name === 'Me', name, mes, is_system: false, extra: {} }));
}

(async () => {
    // --- numbers: message numbers and longer numbers do not count as the story's numbers
    {
        const h = load({ chat: chatOf([['Me', '안녕'], ['Rin', '안녕']]) });
        const T = h.get('({ localSummaryCheck, getMemory })');
        const memory = T.getMemory(true);
        const lines = [];
        for (let i = 120; i < 130; i++) lines.push(`[#${i}] Rin: 금화 1,200닢을 받았다. 2026년 봄이었다.`);
        const src = { from: 120, to: 129, lines };
        const nums = (text) => T.localSummaryCheck(memory, src, [{ ref: 'S', kind: 'summary', text }]).filter(x => x.type === 'local_number').map(x => x.quote).join(',');
        assert.strictEqual(nums('린은 25살이다.'), '25', 'a number hidden only in a message number (#125) is flagged');
        assert.strictEqual(nums('린은 20살이다.'), '20', 'a number inside a longer number (2026) is flagged');
        assert.strictEqual(nums('금화 1200닢, 2026년.'), '', 'numbers really in the text pass (with or without a comma)');
        assert.strictEqual(nums('금화 1,200닢.'), '', 'a comma number passes');
    }

    // --- short Korean names must stand as a word
    {
        const h = load({ chat: chatOf([['Me', '안녕'], ['Rin', '안녕']]) });
        const T = h.get('({ localSummaryCheck, getMemory })');
        const memory = T.getMemory(true);
        const names = (lines, who) => T.localSummaryCheck(memory, { from: 0, to: 1, lines }, [{ ref: 'E1', kind: 'event', text: '무언가 했다', characters: [who] }])
            .filter(x => x.type === 'local_name').map(x => x.quote).join(',');
        assert.strictEqual(names(['[#0] Me: 진짜 그랬어?', '[#1] Rin: 응.'], '진'), '진', '"진" is not found inside "진짜"');
        assert.strictEqual(names(['[#0] Me: 진이 웃었다.', '[#1] Rin: 응.'], '진'), '', '"진이" is the name with a particle');
        assert.strictEqual(names(['[#0] 진: 가자.', '[#1] Rin: 응.'], '진'), '', 'a speaker label counts');
        assert.strictEqual(names(['[#0] Me: 기린을 봤어.', '[#1] Rin: 응.'], '린'), '린', '"린" is not found inside "기린"');
        assert.strictEqual(names(['[#0] Me: 미루가 왔다.', '[#1] Rin: 응.'], '미루'), '', 'two-syllable name with a particle');
    }

    // --- summary written again keeps the default quick check
    {
        const h = load({ chat: chatOf([['Me', '북문에서 만나자.'], ['Rin', '은화 30개를 챙길게.'], ['Me', '좋아.'], ['Rin', '가자.']]), profiles: [{ id: 'p1', name: 'P', api: 'openai', model: 'm' }] });
        const T = h.get('({ getSettings, getMemory, runCompress, resummarizeNode })');
        Object.assign(T.getSettings(), { profileId: 'p1', vectorEnabled: false, retries: 0, voiceEnabled: false, hooksEnabled: false, keepRecent: 0, canonEnabled: false, autoCompact: false, changesEnabled: false, lockerEnabled: false, verifySummaries: 'local', compressParallel: 1 });
        h.state.reply = '<episode>\ntitle: 약속\nimportance: 3\nkeywords: 북문\nsummary: 둘은 북문에서 만나기로 했고 은화 50개를 챙겼다.\n</episode>\n<events>[]</events>\n<ledger>[]</ledger>';
        await T.runCompress({ all: true });
        const node = T.getMemory(false).timeline[0];
        assert.strictEqual(node.verified, 'local');
        await T.resummarizeNode(node.id);
        const again = T.getMemory(false).timeline[0];
        assert.strictEqual(again.verified, 'local', 'quick check runs after 다시 요약');
        assert.ok((again.review || []).some(x => x.quote === '50'), 'and finds the number again');
    }

    // --- an event fix goes to the event the checker named
    {
        const h = load({ chat: chatOf([['Me', 'a'], ['Rin', 'b']]) });
        const T = h.get('({ applyIssueTo })');
        const notes = { node: { text: '' }, events: [{ text: '린이 편지를 건넸다' }, { text: '린이 편지를 건넸다' }], ledger: [] };
        const ok = T.applyIssueTo({ target: 'event', ref: 'E2', type: 'wrong_person', quote: '린이', replace: '깡이', fixable: true }, notes);
        assert.ok(ok);
        assert.strictEqual(notes.events[0].text, '린이 편지를 건넸다', 'E1 untouched');
        assert.strictEqual(notes.events[1].text, '깡이 편지를 건넸다', 'E2 fixed');
    }

    // --- quick-check findings can be fixed with the right name typed in
    {
        const h = load({ chat: chatOf([['Me', 'a'], ['Rin', 'b']]) });
        const T = h.get('({ applyIssueTo })');
        const notes = { node: { text: '' }, events: [{ text: '미루가 왔다', characters: ['미루'] }, { text: '미루가 갔다', characters: ['미루'] }], ledger: [] };
        assert.ok(T.applyIssueTo({ local: true, type: 'local_name', target: 'event', ref: 'E1', quote: '미루', replace: '린' }, notes));
        assert.strictEqual(notes.events[0].text, '린가 왔다', 'plain swap of the name');
        assert.strictEqual(JSON.stringify(notes.events[0].characters), '["린"]');
        assert.strictEqual(notes.events[1].text, '미루가 갔다', 'only the named event');
        const sum = { node: { text: '깡은 은화 50개를 챙겼다.' }, events: [], ledger: [] };
        assert.ok(T.applyIssueTo({ local: true, type: 'local_number', target: 'summary', quote: '50', replace: '30' }, sum));
        assert.strictEqual(sum.node.text, '깡은 은화 30개를 챙겼다.');
        assert.ok(!T.applyIssueTo({ local: true, type: 'local_number', target: 'summary', quote: '50', replace: '' }, sum), 'nothing typed, nothing changes');
    }

    // --- a new chat with only the character's saved notes is not "compressed earlier messages"
    {
        const h = load({ chat: chatOf([['Rin', '안녕하세요.']]) });
        const T = h.get('({ getSettings, getMemory, composeInjection })');
        T.getSettings().vectorEnabled = false;
        const memory = T.getMemory(true);
        memory.cast.push({ id: 'c1', name: 'Rin', aliases: [], core: '차분한 등대지기의 딸', speech: '존댓말', quotes: [], growth: [], calls: [], endings: [], levels: [] });
        const { main } = T.composeInjection(memory);
        assert.ok(main.startsWith('<story_notes>'), `notes only: ${main.slice(0, 60)}`);
        assert.ok(!/compressed|earlier part of this story/.test(main), 'no claim of a compressed past');
        assert.ok(main.includes('차분한 등대지기의 딸'), 'the notes are still there');
        memory.timeline.push({ id: 'e1', tier: 'episode', from: 0, to: 0, title: 't', text: '린이 인사했다.', importance: 3, keywords: [], msgCount: 1 });
        memory.cursor = 0;
        const after = T.composeInjection(memory).main;
        assert.ok(after.startsWith('<story_memory>') && /compressed/.test(after), 'with a summary the normal header is back');
    }

    // --- settings saved with the check off (and setting sets that held "off") move to the quick check once
    {
        const h = load({ chat: chatOf([['Me', 'a']]) });
        const s = { enabled: true, verifySummaries: 'off', bundles: { 다인: { values: { verifySummaries: 'off', detail: 'standard' } }, 꼼꼼: { values: { verifySummaries: 'flag' } } }, bundleBase: { verifySummaries: 'off', detail: 'detailed' } };
        h.context.extensionSettings.long_memory = s;
        const T = h.get('({ getSettings })');
        const got = T.getSettings();
        assert.strictEqual(got.verifySummaries, 'local');
        assert.ok(!('verifySummaries' in got.bundles['다인'].values), 'old set no longer forces off');
        assert.strictEqual(got.bundles['다인'].values.detail, 'standard', 'rest of the set kept');
        assert.strictEqual(got.bundles['꼼꼼'].values.verifySummaries, 'flag', 'a chosen check level stays');
        assert.ok(!('verifySummaries' in got.bundleBase));
        assert.strictEqual(got.verifyMigrated252, true);
    }
    {
        // once moved, a later "off" chosen by the user stays off
        const h = load({ chat: chatOf([['Me', 'a']]) });
        h.context.extensionSettings.long_memory = { enabled: true, verifySummaries: 'off', verifyMigrated252: true };
        const T = h.get('({ getSettings })');
        assert.strictEqual(T.getSettings().verifySummaries, 'off');
    }

    // --- checks from before v2.5.0 show as older checks and count as not checked
    {
        const h = load({ chat: chatOf([['Me', 'a'], ['Rin', 'b']]) });
        const T = h.get('({ getMemory, verifyCounts, verifyPick })');
        h.context.chatMetadata.long_memory = {
            version: 1, cursor: 1, timeline: [
                { id: 'e1', tier: 'episode', from: 0, to: 0, title: 'a', text: 'x', verified: true },
                { id: 'e2', tier: 'episode', from: 1, to: 1, title: 'b', text: 'y', verified: true, fixedCount: 1 },
                { id: 'e3', tier: 'episode', from: 1, to: 1, title: 'c', text: 'z', verified: true, review: [{ problem: '옛 지적', fix: 'f' }] },
            ],
        };
        const m = T.getMemory(false);
        assert.strictEqual(m.timeline[0].verified, 'old');
        assert.strictEqual(m.timeline[1].verified, true, 'checked with v2.5.0+ (fixed in place) stays passed');
        assert.strictEqual(m.timeline[2].verified, 'old', 'old-format findings');
        const c = T.verifyCounts(m);
        assert.ok(c.old >= 1);
        assert.ok(T.verifyPick(m, 'unchecked').some(n => n.id === 'e1'), 'older checks are offered again');
    }

    console.log('v252 ok');
})().catch(err => { console.error(err); process.exit(1); });
