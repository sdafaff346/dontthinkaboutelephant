// v2.0.8 relationship views in Korean: names read in Hangul, captions and notes translated, the
// chart redrawn with them (so picking a person keeps Korean), saved per chat.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    const h = load();
    h.context.name1 = '한자두';
    const T = h.get('({ relKoNeeds, relKoMissing, relKoTranslate, loadRelKo, koRelationGraph, relationGraph, relationSvg, relationCards, egoGraph, shiftsPaneHtml})');
    const mem = {
        ledger: { entries: [
            { id: 'R1', cat: 'relation', key: '美奈 -> 健', value: '美奈は健に片想いしている。', label: '片想い', tone: 'crush', importance: 3 },
            { id: 'R2', cat: 'relation', key: '健 <-> 한자두', value: '幼なじみ。', label: '', tone: 'friend', importance: 3 },
        ] },
        shifts: [{ id: 'S1', kind: 'emotion', who: '美奈', toward: '健', before: '無関心', after: '好き', why: '雨の日に助けられた', start: 1, end: 3 }],
        cast: [],
    };
    // What needs Korean: names that are not Hangul, and every non-Korean text.
    const need = T.relKoNeeds(mem);
    assert.strictEqual([...need.names].sort().join(','), '健,美奈', 'names to read');
    assert.ok(need.texts.includes('片想い') && need.texts.includes('美奈は健に片想いしている。') && need.texts.includes('雨の日に助けられた'), 'texts to translate');
    assert.ok(!need.names.includes('한자두'), 'Hangul names are left alone');
    const koMem = { ledger: { entries: [{ id: 'R1', cat: 'relation', key: '린 -> 깡', value: '오래된 친구.', label: '친구', tone: 'friend', importance: 3 }] }, shifts: [], cast: [] };
    assert.strictEqual(T.relKoNeeds(koMem).count, 0, 'all Korean: nothing to do');

    const systems = [];
    h.state.reply = (args) => {
        const text = JSON.stringify(args);
        systems.push(text);
        const m = text.match(/\{\\"1\\"[^}]*\}/);
        const table = { '美奈': '미나', '健': '켄', '片想い': '짝사랑', '美奈は健に片想いしている。': '미나는 켄을 짝사랑한다.', '幼なじみ。': '소꿉친구.', '無関心': '무관심', '好き': '좋아함', '雨の日に助けられた': '비 오는 날 도움을 받았다' };
        if (m) {
            const items = JSON.parse(JSON.parse(`"${m[0]}"`));
            return JSON.stringify(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, table[v] || v])));
        }
        for (const [k, v] of Object.entries(table)) if (text.includes(k)) return v;
        return '';
    };
    const dict = await T.loadRelKo('c');
    const failed = await T.relKoTranslate(mem, dict);
    assert.strictEqual(failed, 0, 'nothing failed');
    assert.strictEqual(dict.names['美奈'], '미나');
    assert.strictEqual(dict.names['健'], '켄');
    assert.strictEqual(dict.texts['片想い'], '짝사랑');
    assert.ok(systems.some(s => s.includes('美奈 = 미나') && s.includes('健 = 켄')), 'translator is told the Hangul names');
    assert.strictEqual(T.relKoMissing(mem, dict), 0, 'everything covered');
    // Asking again calls nothing.
    const before = h.state.calls.length;
    await T.relKoTranslate(mem, dict);
    assert.strictEqual(h.state.calls.length, before, 'saved translations are reused');

    // The chart and cards drawn in Korean, with the original name kept on hand.
    const g = T.koRelationGraph(T.relationGraph(mem), dict);
    const svg = T.relationSvg(g);
    assert.ok(svg.includes('>미나<') && svg.includes('>켄<') && svg.includes('짝사랑'), 'chart in Korean');
    assert.ok(svg.includes('미나 (美奈)'), 'hover shows the original name');
    assert.ok(!svg.includes('片想い'), 'no Japanese caption left');
    const cards = T.relationCards(g);
    assert.ok(cards.includes('lm-rel-orig') && cards.includes('美奈') && cards.includes('미나는 켄을 짝사랑한다.'), 'cards: Korean + original name');
    const ego = T.relationSvg(T.egoGraph(g, g.nodes.find(n => n.orig === '健').key));
    assert.ok(ego.includes('켄 중심 관계도'), 'one person view stays Korean');
    // Keys are unchanged, so picking a person still matches the original data.
    assert.deepStrictEqual(JSON.stringify(g.nodes.map(n => n.key)), JSON.stringify(T.relationGraph(mem).nodes.map(n => n.key)));

    // The 관계·변화 tab offers the button only when something is not Korean.
    const pane = T.shiftsPaneHtml({ ...mem, timeline: [], saga: { text: '' } });
    assert.ok(pane.includes('lm-relko-btn'), 'button in the tab');
    assert.ok(/data-trn>美奈</.test(pane), 'names in the change log can be swapped');
    assert.ok(!T.shiftsPaneHtml({ ...koMem, timeline: [], saga: { text: '' } }).includes('lm-relko-btn'), 'no button when all Korean');
    console.log('relation-korean ok');
})().catch(err => { console.error(err); process.exit(1); });
