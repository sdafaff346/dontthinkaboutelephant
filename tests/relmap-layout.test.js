// v2.0.4 relationship chart: a wide, spread-out picture where captions never cover each other
// or a person, lines between the same two people bend apart, and the chart can be zoomed.
'use strict';
const assert = require('assert');
const { load } = require('./harness');

const h = load();
h.context.name1 = '하나';
const T = h.get('({ relationGraph, relationSvg, relationChartHtml, egoGraph, trimGraph })');
const mem = (list) => ({ ledger: { entries: list.map(([key, label, tone], i) => ({ id: `R${i}`, cat: 'relation', key, value: `${label}.`, label, tone, importance: 3 })) } });

// Pulls the boxes of captions and people out of the drawn SVG.
function boxes(svg) {
    const tags = [...svg.matchAll(/<g class="lm-rel-tag[^>]*>[\s\S]*?<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)]
        .map(m => ({ x: +m[1], y: +m[2], w: +m[3], h: +m[4] }));
    const faces = [...svg.matchAll(/<circle class="lm-rel-face" cx="([-\d.]+)" cy="([-\d.]+)" r="([\d.]+)"/g)]
        .map(m => ({ x: +m[1] - +m[3], y: +m[2] - +m[3], w: 2 * +m[3], h: 2 * +m[3], cx: +m[1], cy: +m[2] }));
    const names = [...svg.matchAll(/<rect class="lm-rel-namebg" x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)]
        .map(m => ({ x: +m[1], y: +m[2], w: +m[3], h: +m[4] }));
    return { tags, faces, names };
}
const overlap = (a, b) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;

const cases = {
    // A crowded small chart: three people, two lines each way between the user and each of them.
    reported: [['깡 -> 하나', '흥미로운 바닷가 손님', 'complicated'], ['하나 -> 깡', '모시는 선장', 'ally'], ['린 -> 하나', '지켜보다 보니 신경 쓰이는 사람', 'complicated'], ['하나 -> 린', '아끼는 핵심 선원', 'ally'], ['깡 -> 린', '믿는 항해사', 'ally'], ['하나 -> 미루', '웃음 많고 친절한 의사', 'ally'], ['미루 -> 하나', '재워 준 고마운 집주인', 'ally']],
    cast: [['카이 -> 히나', '첫사랑', 'love'], ['히나 <-> 유이', '단짝', 'friend'], ['히나 -> 렌', '설렘', 'crush'], ['미오 -> 히나', '라이벌', 'rival'], ['렌 -> 미오', '존경', 'crush'], ['카이 -> 아오', '믿는 선배', 'ally'], ['미오 -> 아오', '싫어함', 'hostile'], ['소라 -> 히나', '동경', 'other'], ['하나 -> 히나', '동생', 'family']],
};
for (const [name, list] of Object.entries(cases)) {
    const g = T.relationGraph(mem(list));
    for (const view of [g, T.egoGraph(g, g.nodes[0].key)]) {
        const svg = T.relationSvg(view);
        const { tags, faces, names } = boxes(svg);
        assert.strictEqual(tags.length, view.edges.length, `${name}: one caption per line`);
        for (let i = 0; i < tags.length; i++) {
            for (let j = i + 1; j < tags.length; j++) assert.ok(!overlap(tags[i], tags[j]), `${name}: captions ${i} and ${j} overlap`);
            for (const f of [...faces, ...names]) assert.ok(!overlap(tags[i], f), `${name}: caption ${i} covers a person`);
        }
        for (let i = 0; i < faces.length; i++) for (let j = i + 1; j < faces.length; j++) assert.ok(!overlap(faces[i], faces[j]), `${name}: people overlap`);
        // Not a single column: people are spread sideways too.
        const xs = faces.map(f => f.cx);
        if (faces.length >= 3) assert.ok(Math.max(...xs) - Math.min(...xs) > 150, `${name}: spread out, not stacked`);
        assert.ok(/data-w="\d+" data-h="\d+"/.test(svg), 'natural size for zooming');
        assert.ok(svg.includes('lm-rel-title'), 'title pill');
    }
}
// Same input, same picture.
const g = T.relationGraph(mem(cases.reported));
assert.strictEqual(T.relationSvg(g).replace(/lm-rel-\w+-(heart|arrow)/g, ''), T.relationSvg(g).replace(/lm-rel-\w+-(heart|arrow)/g, ''), 'deterministic');
const html = T.relationChartHtml(g);
assert.ok(html.includes('lm-rel-zoom-fit') && html.includes('lm-rel-pan-hint'), 'zoom bar and how-to hint');
console.log('relmap-layout ok');
