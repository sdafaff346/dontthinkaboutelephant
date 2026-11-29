// 1.10.0: research-based multilingual memory: Korean predicate stems, Chinese single characters,
// Japanese spelling variants and shinjitai, names across scripts in search, and the
// zero-pronoun / honorific note for memory-writing calls.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
(async () => {
    const h = load({ chat: makeChat(4) });
    const T = h.get('({ getSettings, bm25Search, tokenize, koPredicateStem, koPredicateStems, foldKana, toSimplified, withNameVariants, emptyCastMember, cjkNote, learnReadings, harvestReadings, SMALL_MODEL_RE })');
    const corpus = [
        '깡은 항구에서 린에게 반지를 받았다.',
        '린은 시장에서 사과를 샀다.',
        '那把长剑一直挂在墙上。',
        '彼はリンゴを三つ買った。',
        'コンピューターが壊れた。',
        'Sakura left the shrine at dawn.',
        '桜の木の下で約束した。',
        '비가 내렸고 모두 집에 있었다.',
    ].map((text, i) => ({ hash: `m${i}`, text }));
    const first = (q, mem) => T.bm25Search(corpus, mem ? T.withNameVariants(mem, q) : q, 3)[0]?.text || '';
    // Korean: 받은 / 받았다 share the stem
    assert.strictEqual(T.koPredicateStem('받았다'), '받');
    assert.strictEqual(T.koPredicateStem('공부했다'), '공부');
    assert.strictEqual(T.koPredicateStem('있었다'), '', 'common verbs give no search word');
    assert.ok(first('누가 반지 받은 거야').startsWith('깡은'), 'predicate stem');
    // Chinese: a single character finds the word it is in
    assert.ok(first('剑在哪里').startsWith('那把长剑'), 'single character');
    assert.ok(first('劍在哪裡').startsWith('那把长剑'), 'traditional question');
    assert.ok(first('剣はどこ').startsWith('那把长剑'), 'Japanese shinjitai 剣');
    // Japanese spelling variants
    assert.strictEqual(T.foldKana('コンピューター'), T.foldKana('コンピュータ'));
    assert.strictEqual(T.foldKana('ヴァイオリン'), T.foldKana('バイオリン'));
    assert.ok(first('りんごを買ったのは').startsWith('彼は'), 'katakana / hiragana');
    assert.ok(first('コンピュータは').startsWith('コンピューター'), 'long vowel mark');
    assert.strictEqual(T.toSimplified('桜'), T.toSimplified('櫻'), '桜 = 櫻');
    // names across scripts in search
    const mem = { cast: [T.emptyCastMember('さくら'), T.emptyCastMember('깡'), T.emptyCastMember('린')] };
    assert.ok(first('사쿠라는 언제 떠났어?', mem).startsWith('Sakura'), 'Hangul question, romaji note');
    assert.ok(T.withNameVariants(mem, '린쨩한테 뭐 줬지').includes('린 ') || T.withNameVariants(mem, '린쨩한테 뭐 줬지').endsWith('린'), 'Hangul honorific finds the person');
    assert.strictEqual(T.withNameVariants(mem, '날씨 어때'), '날씨 어때', 'nothing added without a name');
    // the note for memory-writing calls
    const s = T.getSettings();
    s.language = '';
    const ko = T.cjkNote('깡: "밥 먹었어?" 린: "응, 먹었어."'.repeat(20));
    assert.ok(/left unstated/.test(ko) && !/honorifics/.test(ko), 'zero pronouns, same language: no honorific line');
    s.language = 'en';
    assert.ok(/honorifics/.test(T.cjkNote('깡: "선배, 밥 먹었어요?"'.repeat(20))), 'English notes keep honorifics');
    assert.strictEqual(T.cjkNote('Kang: "Did you eat?"'.repeat(5)), '', 'English chat: nothing');
    assert.strictEqual(T.cjkNote('Kkang (깡) said hello to 린. '.repeat(30)), '', 'English chat with Korean names: nothing');
    s.language = '';
    // --- Korean irregular verbs: the question and the memory meet on a shared stem
    const pairs = [['걸었다', '걷고'], ['도왔다', '돕고'], ['추웠다', '춥고'], ['몰랐다', '모르고'], ['썼다', '쓰고'], ['지었다', '짓고'], ['들었다', '듣고'], ['불렀다', '부르고']];
    for (const [a, b] of pairs) {
        const sa = new Set(T.koPredicateStems(a));
        assert.ok(T.koPredicateStems(b).some(x => sa.has(x)), `${a} ~ ${b}: ${[...sa]} / ${T.koPredicateStems(b)}`);
    }
    for (const w of ['갔다', '있었다', '바다']) assert.ok(!T.koPredicateStems(w).some(x => ['갓', '잇', '바'].includes(x)), `${w}: no junk stem`);
    const irr = [{ hash: 'i1', text: '린은 밤새 바닷가를 걸었다.' }, { hash: 'i2', text: '깡은 시장에서 사과를 샀다.' }];
    assert.strictEqual(T.bm25Search(irr, '바닷가 걷던 사람', 2)[0]?.hash, 'i1', '걷던 finds 걸었다');
    // --- kanji names get their reading from furigana
    assert.strictEqual(JSON.stringify(T.harvestReadings('桜(さくら)と|蒼《あおい》、<ruby>健<rt>けん</rt></ruby>')), JSON.stringify([['桜', 'さくら'], ['蒼', 'あおい'], ['健', 'けん']]));
    const km = { cast: [T.emptyCastMember('桜'), T.emptyCastMember('佐藤 健')] };
    T.learnReadings(km, '桜(さくら)は佐藤(さとう) 健(けん)と会った。');
    assert.ok(km.cast[0].aliases.includes('さくら'), 'reading kept as another spelling');
    assert.ok(km.cast[1].aliases.includes('さとう けん'), 'full name read from its parts');
    const kcorpus = [{ hash: 'k1', text: '桜は神社で待っていた。' }, { hash: 'k2', text: 'Rin bought apples.' }];
    assert.strictEqual(T.bm25Search(kcorpus, T.withNameVariants(km, '사쿠라는 어디서 기다렸어?'), 2)[0]?.hash, 'k1', '사쿠라 finds 桜');
    // --- the zero-pronoun hint stays out for small models and when turned off
    assert.ok(T.SMALL_MODEL_RE.test('gemini-2.5-flash-lite') && T.SMALL_MODEL_RE.test('gpt-4o-mini') && T.SMALL_MODEL_RE.test('qwen2.5-7b'));
    assert.ok(!T.SMALL_MODEL_RE.test('gemini-2.5-pro') && !T.SMALL_MODEL_RE.test('gemini-2.5-flash'));
    const kotext = '깡: "밥 먹었어?" 린: "응, 먹었어."'.repeat(20);
    s.cjkHint = false;
    assert.strictEqual(T.cjkNote(kotext), '', 'off');
    s.cjkHint = true;
    assert.ok(T.cjkNote(kotext));
    console.log('ok multilang-memory');
})().catch(e => { console.error(e); process.exit(1); });
