// v2.8.3: from the multilingual memory research. A summary that comes back in the wrong language
// is asked for once more, and each event can carry one line on what it means to the character,
// which recall puts after the event.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

const koChat = makeChat(40, (i) => (i % 2 ? `린은 등대 아래에서 깡을 기다리며 오래된 약속을 떠올렸다. 번호 ${i}.` : `깡은 늦어서 미안하다고 말하며 편지를 건넸다. 번호 ${i}.`));

function summaryReply(text, events = '[]') {
    return `<episode>\ntitle: 등대\nwhen:\nimportance: 3\nkeywords: 등대, 약속\nsummary:\n${text}\n</episode>\n<ledger>[]</ledger>\n<events>${events}</events>`;
}

(async () => {
    // --- the language check itself
    {
        const h = load();
        const T = h.get('({ summaryOffLanguage })');
        const ko = '린은 새벽 등대 아래에서 깡을 기다렸다. 깡은 늦게 도착해 사과하며 오래된 편지를 건넸고, 린은 그 편지가 삼 년 전 약속의 증거라는 것을 알았다.';
        const en = 'Rin waited for Kang under the lighthouse at dawn. Kang arrived late, apologized and handed over an old letter, which Rin recognized as proof of the promise from three years ago.';
        assert.strictEqual(T.summaryOffLanguage(ko, 'Korean'), false, 'Korean summary is fine');
        assert.strictEqual(T.summaryOffLanguage(en, 'Korean'), true, 'English summary for a Korean target is off');
        assert.strictEqual(T.summaryOffLanguage('Alexander와 Elizabeth는 새벽 등대 아래에서 만나 오래된 편지를 함께 읽고, 삼 년 전 약속을 지키기로 다시 맹세했다. 린은 그 장면을 멀리서 지켜보았다.', 'Korean'), false, 'Latin names inside Korean text are fine');
        assert.strictEqual(T.summaryOffLanguage(`${en} "늦었네, 오늘도." "미안, 길이 막혀서."`, 'English'), false, 'English targets are never checked');
        assert.strictEqual(T.summaryOffLanguage('Short text.', 'Korean'), false, 'short text is not judged');
        assert.strictEqual(T.summaryOffLanguage(`린이 말했다. "${'I will wait for you no matter how long it takes, '.repeat(2)}" 그리고 깡은 고개를 끄덕이며 편지를 품에 넣고 등대를 떠났다. 둘은 다시 만나기로 했다.`, 'Korean'), false, 'quoted dialogue in another language does not count');
        assert.strictEqual(T.summaryOffLanguage('凛は夜明けの灯台の下でカンを待っていた。カンは遅れて到着し、古い手紙を渡した。凛はそれが三年前の約束の証だと気づいた。', 'Japanese'), false);
        assert.strictEqual(T.summaryOffLanguage('凛在黎明的灯塔下等着康。康迟到了，递给她一封旧信。凛认出那是三年前约定的证据，于是两人再次发誓。', 'Japanese'), true, 'Chinese for a Japanese target is off');
        assert.strictEqual(T.summaryOffLanguage('凛在黎明的灯塔下等着康。康迟到了，递给她一封旧信。凛认出那是三年前约定的证据，于是两人再次发誓。', 'Simplified Chinese'), false);
    }

    // --- an English summary of a Korean chat is asked for again, once
    {
        const h = load({ chat: koChat });
        const T = h.get('({ getSettings, getMemory, runCompress })');
        Object.assign(T.getSettings(), { language: 'chat', vectorEnabled: false, retries: 0, voiceEnabled: false, hooksEnabled: false, keepRecent: 10, batchMessages: 40, canonEnabled: false, autoCompact: false, verifySummaries: 'off', eventsEnabled: true, changesEnabled: false });
        const prompts = [];
        h.state.reply = (args) => {
            prompts.push(args.prompt);
            return prompts.length === 1
                ? summaryReply('Rin waited for Kang under the lighthouse at dawn. Kang arrived late, apologized and handed over an old letter that proved the promise from three years ago.')
                : summaryReply('린은 새벽 등대 아래에서 깡을 기다렸다. 깡은 늦게 와서 사과하며 삼 년 전 약속의 증거인 오래된 편지를 건넸다.');
        };
        await T.runCompress({ all: true });
        const m = T.getMemory(false);
        assert.strictEqual(prompts.length, 2, `asked twice: ${prompts.length}`);
        assert.ok(/wrong language/.test(prompts[1]) && /in Korean/.test(prompts[1]), 'second ask names the language');
        assert.ok(!/wrong language/.test(prompts[0]), 'first ask has no retry note');
        assert.ok(/등대/.test(m.timeline[0].text), `Korean summary kept: ${m.timeline[0].text}`);
    }

    // --- a summary already in the right language costs no extra call; a second miss keeps the first
    {
        const h = load({ chat: koChat });
        const T = h.get('({ getSettings, getMemory, runCompress })');
        Object.assign(T.getSettings(), { language: 'chat', vectorEnabled: false, retries: 0, voiceEnabled: false, hooksEnabled: false, keepRecent: 10, batchMessages: 40, canonEnabled: false, autoCompact: false, verifySummaries: 'off', eventsEnabled: false, changesEnabled: false });
        let n = 0;
        h.state.reply = () => { n++; return summaryReply('린은 새벽 등대 아래에서 깡을 기다렸다. 깡은 늦게 와서 사과하며 삼 년 전 약속의 증거인 오래된 편지를 건넸다.'); };
        await T.runCompress({ all: true });
        assert.strictEqual(n, 1, 'no extra call');

        const h2 = load({ chat: koChat });
        const T2 = h2.get('({ getSettings, getMemory, runCompress })');
        Object.assign(T2.getSettings(), T.getSettings());
        let n2 = 0;
        h2.state.reply = () => { n2++; return summaryReply('Rin waited for Kang under the lighthouse at dawn. Kang arrived late, apologized and handed over an old letter that proved the promise they made three years ago.'); };
        await T2.runCompress({ all: true });
        assert.strictEqual(n2, 2, 'retried only once');
        assert.ok(/lighthouse/.test(T2.getMemory(false).timeline[0].text), 'the first summary is kept, nothing lost');
    }

    // --- what an event means to the character
    {
        const h = load({ chat: koChat });
        const T = h.get('({ getSettings, parseEvents, eventDisplay, summarySystemPrompt })');
        const s = T.getSettings();
        Object.assign(s, { eventsEnabled: true, eventMeaning: true });
        assert.ok(/"meaning"/.test(T.summarySystemPrompt()), 'prompt asks for meaning');
        const [e] = T.parseEvents('[{"text":"깡이 삼 년 전 편지를 돌려주었다.","characters":["깡","린"],"importance":4,"meaning":"  린은 깡이 약속을   잊지 않았다고 믿게 됐다. "}]');
        assert.strictEqual(e.meaning, '린은 깡이 약속을 잊지 않았다고 믿게 됐다.', 'trimmed and kept');
        assert.strictEqual(T.eventDisplay(e), '깡이 삼 년 전 편지를 돌려주었다. — 린은 깡이 약속을 잊지 않았다고 믿게 됐다.');
        const [old] = T.parseEvents('[{"text":"예전 사건.","importance":3}]');
        assert.ok(!('meaning' in old), 'no empty field on events without it');
        assert.strictEqual(T.eventDisplay(old), '예전 사건.', 'old events unchanged');
        assert.strictEqual(T.eventDisplay({ text: '빈 의미.', meaning: '' }), '빈 의미.');
        s.eventMeaning = false;
        assert.ok(!/"meaning"/.test(T.summarySystemPrompt()), 'off: not asked');
        assert.strictEqual(T.eventDisplay(e), '깡이 삼 년 전 편지를 돌려주었다.', 'off: not injected');
    }
    console.log('ok');
})().catch(e => { console.error(e); process.exit(1); });
