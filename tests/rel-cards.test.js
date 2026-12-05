// v2.3.2 "관계 한눈에": one card per pair, a row per line, no repeated "[caption]" lead.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

const h = load();
const T = h.get('({ relationCards, relCardParts })');
const E = (o) => ({ both: false, closed: false, importance: 3, id: 'r' + o.a + o.b, label: '', tone: '', ...o, ka: o.a.toLowerCase(), kb: o.b.toLowerCase() });
const edges = [
    E({ a: 'Han Jadu', b: 'Cole Baker', tone: 'crush', label: '팬심을 숨긴 신입 직원', importance: 4, value: '[팬심을 숨긴 전담 코디네이터] Secretly his biggest fan.' }),
    E({ a: 'Cole Baker', b: 'Han Jadu', tone: 'ally', label: '', value: '[각별히 챙기는 전담 신입] Charmed by her.' }),
    E({ a: '健', b: '美奈', tone: 'family', both: true, label: '幼なじみ', value: '幼い頃から一緒に育った。' }),
    E({ a: '린', b: '미루', tone: '', value: '예전에 같은 반이었다.', closed: true }),
];
const html = T.relationCards({ nodes: [], edges }, { editable: true });
const cards = html.split('<article').length - 1;
assert.strictEqual(cards, 3, 'A->B and B->A share one card');
assert.strictEqual(html.split('class="lm-rel-row').length - 1, 4, 'one row per line');
assert.ok(/data-edges="0 1"/.test(html), 'the pair card lists both lines');
for (let i = 0; i < 4; i++) assert.ok(html.includes(`data-edge="${i}"`), `row ${i} keeps its line number`);
// The label wins; the repeated lead is left out of the text.
assert.ok(html.includes('>팬심을 숨긴 신입 직원<') && !html.includes('[팬심을 숨긴 전담 코디네이터]'), 'label as heading, lead dropped');
assert.ok(html.includes('>Secretly his biggest fan.<'), 'description kept');
// No label: the lead becomes the heading.
assert.strictEqual(T.relCardParts(edges[1]).caption, '각별히 챙기는 전담 신입');
assert.strictEqual(T.relCardParts(edges[1]).text, 'Charmed by her.');
// No label, no kind, no lead: no heading that would only repeat the description.
assert.strictEqual(T.relCardParts(edges[3]).caption, '');
assert.strictEqual(T.relCardParts(edges[3]).text, '예전에 같은 반이었다.');
// A text that is only "[...]" is not emptied.
assert.strictEqual(T.relCardParts(E({ a: 'x', b: 'y', label: 'L', value: '[only]' })).text, '[only]');
// Direction lines only where a card holds two rows; the both-way pair shows ⇄.
assert.ok(html.includes('lm-rel-dir'), 'direction line in the two-row card');
assert.ok(/健<\/b><span class="lm-rel-pair-mark"[^>]*>⇄/.test(html), 'both-way mark');
assert.ok(html.includes('끝난 관계') && html.includes('data-edit-entry='), 'closed chip and edit link');
assert.ok(!/[<>"]script/i.test(T.relationCards({ nodes: [], edges: [E({ a: '<script>', b: 'b', value: '"x"' })] })), 'escaped');
console.log('rel-cards ok');
// The kind as the heading is not repeated in the footer; an empty footer is left out.
{
    const one = T.relationCards({ nodes: [], edges: [E({ a: 'p', b: 'q', tone: 'work', value: 'same floor' })] });
    assert.strictEqual(one.split('일·계약').length - 1, 1, 'kind shown once');
    assert.ok(!one.includes('lm-rel-foot'), 'no empty footer in the popup');
    const ed = T.relationCards({ nodes: [], edges: [E({ a: 'p', b: 'q', tone: 'work', value: 'same floor' })] }, { editable: true });
    assert.ok(ed.includes('lm-rel-foot') && ed.includes('data-edit-entry='), 'footer kept for the edit link');
}
console.log('rel-cards footer ok');
