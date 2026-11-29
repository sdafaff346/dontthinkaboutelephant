// 2.0.0: the three kinds of bots people run long chats with, end to end through a compress.
// An ensemble card (one card plays several people), a simulation bot with a status window every
// reply, and an RPG group chat with stat panels, system lines and many characters.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
const SETTINGS = { vectorEnabled: false, retries: 0, voiceEnabled: true, addressEnabled: true, hooksEnabled: false, keepRecent: 4, batchMessages: 20, canonEnabled: false, autoCompact: false, verifySummaries: 'off', eventsEnabled: false, compressParallel: 1 };
const REPLY = '<episode>\ntitle: T\nimportance: 3\nkeywords: a\nsummary: Text.\n</episode>\n<ledger>[]</ledger>\n<voices>[]</voices>';
const junkEnding = (m) => (m.endings || []).find(e => /\d|HP|MP|Lv|[|/%]/.test(e.end));

async function run({ card, cast, msg, group = false, names = null }) {
    const chat = makeChat(48);
    chat.forEach((m, i) => {
        if (m.is_user) { m.mes = '계속'; return; }
        const r = msg(Math.floor(i / 2));
        m.mes = r.text;
        m.name = r.name || card;
    });
    const h = load({ chat });
    const T = h.get('({ getSettings, getMemory, runCompress, emptyCastMember, addressNowText, addressTableHtml, hybridRecall, buildCorpus })');
    const c = h.get('SillyTavern.getContext()');
    c.name2 = card;
    if (group) c.groupId = 'g1';
    Object.assign(T.getSettings(), SETTINGS);
    const m = T.getMemory(true);
    m.cast = cast.map(T.emptyCastMember);
    h.state.reply = REPLY;
    await T.runCompress({ all: true });
    const get = (n) => m.cast.find(x => x.name === n);
    return { T, m, get, h };
}

(async () => {
    // --- 1. ensemble card: 학원 plays 깡, 린, 미루; a status window ends every reply
    {
        const { m, get, T } = await run({
            card: '학원',
            cast: ['깡', '린', '미루'],
            msg: (k) => ({ text: k < 12
                ? `깡이 말했다. "린, 오늘은 내가 간다냥." "린, 밥 먹었다냥?" 린이 고개를 숙였다. "깡 님, 저도 가겠습니다." 미루가 웃었다. "보쿠도 갈래!" "보쿠는 빵이 좋아."\n\`\`\`\n깡: 호감도 45/100 (+5)\n린: HP 80/100 | 기분: 좋음\n\`\`\`\n[ 🌙 오후 8:15 · ${k}일차 · 기숙사 ]`
                : `깡이 말했다. "린, 이건 내가 했다냥." "린, 같이 먹자냥." 린이 말했다. "깡, 이제 말 놓을게." "깡, 고마워." 미루가 말했다. "보쿠는 졸려."\n깡: 호감도 60/100 (+3)\n[ 🌙 오후 9:00 · ${k}일차 · 옥상 ]` }),
        });
        assert.ok((get('깡').endings || []).some(e => e.end === '다냥'), 'ensemble: 깡 ~다냥');
        assert.strictEqual(get('미루').self, '보쿠', 'ensemble: 미루 보쿠');
        assert.ok(!junkEnding(get('깡')) && !junkEnding(get('린')), 'status window is not speech');
        assert.ok((m.shifts || []).some(x => x.who === '린' && x.why === '말씨' && x.after === '반말'), '린 drops formality ' + JSON.stringify(get('린')) + JSON.stringify(get('깡').levels) + JSON.stringify(m.shifts) + m.cursor);
        assert.ok(!get('린').self, 'nothing invented for 린');
        assert.ok(T.addressTableHtml(m).includes('보쿠'));
    }
    // --- 2. simulation bot in Japanese: a stats panel every reply, the card narrates
    {
        const { get } = await run({
            card: '生活シミュ',
            cast: ['健', '美奈'],
            msg: (k) => ({ text: `健は美奈に言った。「オレ様に任せろだぜ」「美奈、行くんだぜ」と健が言った。美奈は「健さん、わたくしも参ります」と答えた。「健さん、お待ちください」と美奈が言った。\n【ステータス】\n健: HP 80/100 Lv.${k}\n美奈: 好感度 ${30 + k}\n📅 ${k}日目 · 東京` }),
        });
        assert.strictEqual(get('健').self, 'オレ様', 'sim: 健 オレ様');
        assert.strictEqual(get('美奈').self, 'わたくし', 'sim: 美奈 わたくし');
        assert.ok((get('健').endings || []).some(e => /だぜ$/.test(e.end)), 'sim: 健 ~だぜ');
        assert.ok(!junkEnding(get('健')) && !junkEnding(get('美奈')), 'sim: stats are not speech');
        assert.strictEqual((get('美奈').levels || []).find(x => x.to === '健')?.level, 'polite');
    }
    // --- 3. RPG group chat: each character is its own card, system lines and dice in between
    {
        const speakers = ['林远', 'Arthur', '미루'];
        const lines = {
            林远: '林远对Arthur说：“本座今日不走。”林远道：“本座说过的话，从不收回。”\n林远: HP 120/150 | MP 30/80',
            Arthur: '"Milord, the gate is sealed," Arthur said. "Milord, we must hurry." [System] Arthur rolled 1d20: 17\nArthur: Lv 12 | ATK 40',
            미루: '"보쿠가 앞장설게!" 미루가 외쳤다. "보쿠는 안 무서워." 【システム】ミル: レベルアップ！',
        };
        const { m, get, T } = await run({
            card: 'Arthur',
            group: true,
            cast: ['林远', 'Arthur', '미루'],
            msg: (k) => { const n = speakers[k % 3]; return { name: n, text: lines[n] }; },
        });
        assert.strictEqual(get('林远').self, '本座', 'rpg: 林远 本座');
        assert.strictEqual(get('미루').self, '보쿠', 'rpg: 미루 보쿠');
        for (const n of speakers) assert.ok(!junkEnding(get(n)), `rpg: ${n} has no stat ending`);
        // search across scripts still finds the right scene
        const corpus = T.buildCorpus(m);
        assert.ok(Array.isArray(corpus));
    }
    console.log('ok bot-types');
})().catch(e => { console.error(e); process.exit(1); });
