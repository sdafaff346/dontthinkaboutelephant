// 1.9.88: Korean particles and filler in keyword search, smaller summary requests,
// Korean relation captions, one-click Google meaning search, setup helper.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
(async () => {
    const h = load({ chat: makeChat(30) });
    const T = h.get('({ getSettings, getMemory, tokenize, bm25Search, summaryUserPrompt, summarySystemPrompt, relevantLedgerEntries, relevantCast, languageReminder: typeof languageReminder === "function" ? languageReminder : null, applySetupChoices, COST_LEVELS, setupWizardHtml, settingsHtml, enableGoogleRecall })');
    const s = T.getSettings();
    Object.assign(s, { vectorEnabled: false, retries: 0 });

    // --- a one-syllable name with a particle is found
    const toks = T.tokenize('깡이 항구에서 기다렸다');
    assert.ok(toks.includes('깡'), 'stem of 깡이');
    assert.ok(toks.includes('항구'), 'stem of 항구에서');
    const corpus = [
        { hash: 1, text: '깡은 항구에서 편지를 태웠다.', importance: 3 },
        { hash: 2, text: '린은 시장에서 사과를 샀다.', importance: 3 },
        { hash: 3, text: '비가 내렸고 모두 집에 있었다.', importance: 3 },
    ];
    const hit = T.bm25Search(corpus, '깡이 뭘 태웠지', 3);
    assert.strictEqual(hit[0], corpus[0], '깡 found');
    // --- verb endings alone do not match a scene
    const filler = T.bm25Search(corpus, '깡이 거기 있었다', 3);
    assert.ok(filler.includes(corpus[0]) && !filler.includes(corpus[2]), 'ending "있었다" alone does not pull in a scene');
    const weak = T.bm25Search(corpus, '깡 항구 편지 태웠다 사과', 3);
    assert.strictEqual(weak[0], corpus[0]);
    assert.ok(!weak.includes(corpus[2]), 'scene with no matching words left out');

    // --- summary request only carries the relevant part of a big ledger and cast
    const m = T.getMemory(true);
    m.ledger.entries = [];
    for (let i = 0; i < 120; i++) m.ledger.entries.push({ id: `l${i}`, cat: 'item', key: `물건${i}호`, value: `오래된 설명 ${i} `.repeat(4), importance: 2, status: 'open', from: 0 });
    m.ledger.entries.push({ id: 'lk', cat: 'character', key: '깡', value: '항구지기', importance: 2, status: 'open', from: 0 });
    m.ledger.entries.push({ id: 'lp', cat: 'item', key: '왕관', value: '잃어버림', importance: 5, status: 'open', from: 0 });
    m.cast = ['깡', '린', '미루', '카이', '도윤', '서아'].map(n => ({ name: n, aliases: [], core: `${n}의 성격 `.repeat(5), speech: '', quotes: [], growth: [] }));
    const batch = { from: 0, to: 3, lines: ['깡: 편지는 이미 태웠어.', '린: 왜?'] };
    const kept = T.relevantLedgerEntries(m, batch.lines.join('\n'));
    assert.ok(kept.some(e => e.key === '깡') && kept.some(e => e.key === '왕관'), 'mentioned and important kept');
    assert.ok(!kept.some(e => e.key === '물건7호'), 'unrelated items left out');
    const cast = T.relevantCast(m, batch.lines.join('\n')).map(x => x.name);
    assert.ok(cast.includes('깡') && cast.includes('린') && !cast.includes('서아'), 'only people in this stretch');
    const small = T.summaryUserPrompt(m, batch).length;
    const all = m.ledger.entries.map(e => `${e.key}: ${e.value}`).join('\n').length;
    assert.ok(small < all, `request smaller (${small} < ${all})`);
    m.ledger.entries = m.ledger.entries.slice(0, 10);
    assert.strictEqual(T.relevantLedgerEntries(m, 'x').length, 10, 'small ledger sent whole');

    // --- relation captions in Korean even when notes are in English
    s.language = 'en';
    s.relLabelKorean = true;
    assert.ok(T.summarySystemPrompt().includes('written in Korean (even when'), 'caption language');
    s.relLabelKorean = false;
    assert.ok(T.summarySystemPrompt().includes('written in the summary language'));
    s.language = 'ko';
    assert.ok(T.settingsHtml().includes('data-lm-setting="relLabelKorean"'), 'setting shown');

    // --- one click Google search: reverts when the key is missing
    Object.assign(s, { vectorEnabled: false, recallEnabled: true, embedSource: 'inherit' });
    h.state.vectorFail = true;
    h.get('(() => { globalThis.__origFetch = globalThis.fetch; globalThis.fetch = async () => ({ ok: false, status: 400, text: async () => "no key", json: async () => ({}) }); })()');
    const ok = await T.enableGoogleRecall();
    assert.strictEqual(ok, false);
    assert.strictEqual(s.embedSource, 'inherit', 'reverted');
    assert.strictEqual(s.vectorEnabled, false);
    assert.ok(T.settingsHtml().includes('lm_btn_google_recall'));

    // --- setup helper
    assert.ok(T.settingsHtml().includes('lm_setup_banner'), 'banner until set up');
    assert.ok(T.setupWizardHtml().includes('lm_setup_cost'));
    await T.applySetupChoices({ profileId: '', type: 'ensemble', cost: 'save', auto: true, google: false, simple: true });
    assert.strictEqual(s.setupDone, true);
    assert.strictEqual(s.detail, 'standard');
    assert.strictEqual(s.verifySummaries, 'off');
    assert.strictEqual(s.autoCompress, true);
    assert.strictEqual(T.getMemory(false).frame.cardKind, 'ensemble');
    assert.ok(T.settingsHtml().includes('id="lm_setup_banner" hidden'), 'banner gone');
    await T.applySetupChoices({ type: 'messenger', cost: 'careful', auto: false, google: false, simple: false });
    assert.strictEqual(T.getMemory(false).frame.medium, 'messenger');
    assert.strictEqual(s.checkContradictions, true);
    assert.strictEqual(s.uiShowAll, true);
    console.log('v188 ok');
})().catch(e => { console.error(e); process.exit(1); });
