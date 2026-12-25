// 2.8.23: the wiki lost people when the model gave two of them the same alias, wrote "current
// status" from the start of the story, said "0 pages done" when an answer had another shape, and
// started over from nothing each time. Each case below is one of those.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');
const API = '({getMemory,getSettings,collectEntities,entityContext,wikiNotes,buildWiki,dedupeWiki,planWiki,wikiPagesHtml,wikiHtml,wikiMarkdown,applyWikiEdit})';
const make = (names = ['미루', '소라', '하나']) => {
    const h = load({ chat: makeChat(40) });
    const T = h.get(API);
    Object.assign(T.getSettings(), { retries: 0 });
    const m = T.getMemory(true);
    m.cursor = 30;
    for (const n of names) m.ledger.entries.push({ id: `l-${n}`, cat: 'character', key: n, value: `${n}의 설명` });
    return { h, T, m };
};
const asked = (a) => [...(a.prompt || '').matchAll(/<entry name="([^"]+)"/g)].map(x => x[1]);
const page = (t, x = {}) => ({ title: t, type: 'character', summary: `${t} 요약`, details: `- ${t} 이야기`, relations: [], ...x });
const isGroup = (a) => /same person/.test(JSON.stringify(a));
const isCheck = (a) => /<page id=/.test(a.prompt || '');
const answer = (h, f) => { h.state.reply = (a) => (isGroup(a) || isCheck(a) ? '[]' : f(asked(a), a)); };
const titles = (m) => m.wiki.pages.map(p => p.title).sort().join();
const ALL = '미루,소라,하나';
const tests = {
    async 'the latest facts, events and scenes reach the page, with the character sheet'() {
        const { T, m } = make(['미루']);
        for (let i = 0; i < 40; i++) m.ledger.entries.push({ id: `f${i}`, cat: 'fact', key: `미루 ${i}`, value: `사실 ${i}`, updatedAt: i });
        for (let i = 0; i < 40; i++) m.events.push({ id: `e${i}`, from: i, to: i, text: `미루 사건 ${i}.`, characters: ['미루'], importance: i < 20 ? 5 : 1 });
        for (let i = 0; i < 12; i++) m.timeline.push({ id: `t${i}`, from: i * 3, to: i * 3 + 2, title: `장면 ${i}`, text: `${'비가 왔다. '.repeat(80)}미루는 문 ${i}을 열었다.` });
        m.cast.push({ id: 'c', name: '미루', core: '차분한 약사', speech: '반말', growth: [], quotes: [], aliases: [] });
        const x = T.entityContext(m, T.collectEntities(m).find(e => e.name === '미루'));
        for (const want of ['사실 39', '사건 39.', '사건 0.', '문 11을', '차분한 약사']) assert.ok(x.includes(want), want);
        assert.ok(x.length < 11000, `notes stay small: ${x.length}`);
    },
    async 'a name inside another word is not that person'() {
        const { T, m } = make([]);
        m.ledger.entries.push({ id: 'a', cat: 'character', key: 'Sora', value: 'It was raining during spring.' }, { id: 'b', cat: 'item', key: '등대', value: '하나도 남지 않았다' }, { id: 'c', cat: 'item', key: '배', value: '하나가 고쳤다. Rin helped.' });
        const of = (n) => T.entityContext(m, { name: n, names: [n], type: 'character' });
        assert.ok(!of('Rin').includes('raining') && of('Rin').includes('helped'));
        assert.ok(!of('하나').includes('남지') && of('하나').includes('고쳤다'));
    },
    async 'people the model gives the same alias keep their own pages'() {
        const { h, T, m } = make();
        m.ledger.entries.push({ id: 'x', cat: 'fact', key: '학교', value: '미루, 소라, 하나는 모두 선생님이다' });
        answer(h, (n) => JSON.stringify(n.map(x => page(x, { aliases: ['선생님', x === '하나' ? '미루' : '소라'] }))));
        await T.buildWiki();
        assert.strictEqual(titles(m).split(',').filter(x => ALL.includes(x)).join(), ALL);
        assert.ok(!m.wiki.pages.find(p => p.title === '하나').aliases.includes('미루'), 'someone else\'s name is no alias');
        m.wiki.pages.find(p => p.title === '하나').aliases.push('미루'); // saved by an older version
        m.ledger.entries[0].value = '미루의 새 설명';
        await T.buildWiki();
        assert.ok(ALL.split(',').every(x => m.wiki.pages.some(p => p.title === x)), titles(m));
    },
    async 'answers in other shapes are read'() {
        for (const wrap of [(l) => ({ entries: l }), (l) => Object.fromEntries(l.map(p => [p.title, { summary: p.summary, details: p.details }])), (l) => l.map((p, i) => ({ ...p, id: String(i + 1), title: '' }))]) {
            const { h, T, m } = make();
            answer(h, (n) => JSON.stringify(wrap(n.map(x => page(x)))));
            await T.buildWiki();
            assert.strictEqual(titles(m), ALL);
        }
        const { h, T, m } = make();
        answer(h, (n) => JSON.stringify(n.map(x => page(x, { relations: [{ name: '깡', relation: '친구' }], details: { 배경: '항구', 사건: ['가', '나'] } }))));
        await T.buildWiki();
        const p = m.wiki.pages[0];
        assert.strictEqual(p.relations.join(), '깡: 친구');
        assert.ok(p.details.includes('배경: 항구') && !/\[object/.test(JSON.stringify(m.wiki)));
    },
    async 'entries left out are asked for again, and what is still missing is said'() {
        const { h, T, m } = make();
        answer(h, (n) => JSON.stringify(n.slice(0, 1).map(x => page(x))));
        await T.buildWiki();
        assert.strictEqual(m.wiki.pages.length, 2);
        assert.ok(h.toasts.some(t => /^warn:1개는 쓰지 못했어요/.test(t)), h.toasts.join());
    },
    async 'one failed request does not stop the others; a dead connection does'() {
        const { h, T, m } = make();
        T.getSettings().wikiBatch = 1;
        answer(h, (n) => { if (n[0] === '미루') throw new Error('503'); return JSON.stringify(n.map(x => page(x))); });
        await T.buildWiki();
        assert.strictEqual(titles(m), '소라,하나');
        const b = make(['미루', '소라', '하나', '깡', '두리', '보라']);
        b.T.getSettings().wikiBatch = 1;
        answer(b.h, () => { throw new Error('503'); });
        await b.T.buildWiki();
        assert.ok(b.h.state.calls.length <= 4, `stops: ${b.h.state.calls.length}`);
        assert.ok(b.h.toasts.some(t => t.startsWith('err:')) && b.m.history.length === 0);
    },
    async 'pages nobody asked for are not kept'() {
        const { h, T, m } = make();
        answer(h, (n) => JSON.stringify([...n.map(x => page(x)), page('없는사람')]));
        await T.buildWiki();
        assert.strictEqual(titles(m), ALL);
    },
    async 'the second time only changed pages are written, and one undo covers it'() {
        const { h, T, m } = make();
        const seen = [];
        answer(h, (n) => { seen.push(...n); return JSON.stringify(n.map(x => page(x))); });
        await T.buildWiki();
        assert.strictEqual(m.history.length, 1);
        assert.strictEqual(T.planWiki(m).same.length, 3);
        seen.length = 0;
        m.ledger.entries.find(e => e.key === '소라').value = '소라는 떠났다';
        m.wiki.pages.find(p => p.title === '하나').locked = true;
        m.ledger.entries.find(e => e.key === '하나').value = '하나도 바뀜';
        await T.buildWiki();
        assert.strictEqual(seen.join(), '소라');
    },
    async 'people joined once are joined next time without asking'() {
        const { h, T, m } = make(['유키', 'Snow']);
        let groups = 0;
        h.state.reply = (a) => { if (isGroup(a)) { groups++; return '[["유키","Snow"]]'; } return isCheck(a) ? '[]' : JSON.stringify(asked(a).map(x => page(x))); };
        await T.buildWiki();
        assert.strictEqual(m.wiki.pages.length, 1);
        const plan = T.planWiki(m);
        assert.strictEqual(`${plan.fresh.length}/${plan.changed.length}/${plan.same.length}`, '0/0/1');
        m.ledger.entries[0].value = '유키는 돌아왔다';
        await T.buildWiki();
        assert.strictEqual(groups, 1);
    },
    async 'lines point at their messages, also after messages before them are deleted'() {
        const { h, T, m } = make(['미루']);
        m.events.push({ id: 'ev1', from: 12, to: 14, text: '미루가 떠났다', characters: ['미루'], importance: 4 });
        answer(h, (n, a) => { assert.ok(/\[n1\] \(messages #12-#14/.test(a.prompt)); return JSON.stringify(n.map(x => page(x, { details: '- 마을을 떠났다. [n1]\n- 지어낸 근거. [n9]' }))); });
        await T.buildWiki();
        assert.ok(T.wikiMarkdown(m).includes('마을을 떠났다. (#12~14)\n- 지어낸 근거.\n'), T.wikiMarkdown(m));
        m.events[0].from = 2; m.events[0].to = 4;
        const html = T.wikiPagesHtml(m, m.wiki.pages);
        assert.ok(html.includes('#2~4') && html.includes('처음 등장: #2~4') && !/[⟦⟧]|ev1/.test(html));
        assert.ok(!/[⟦⟧]|ev1/.test(T.wikiHtml(m)));
    },
    async 'the check corrects a wrong line and adds only what has a source'() {
        const { h, T, m } = make(['미루']);
        m.events.push({ id: 'ev1', from: 12, to: 14, text: '미루가 반지를 돌려줬다', characters: ['미루'], importance: 4 });
        h.state.reply = (a) => (isGroup(a) ? '[]' : isCheck(a) ? JSON.stringify([{ id: '1', find: '왕자다', replace: '약사다' }, { id: '1', add: '- 반지를 돌려줬다. [n1]' }, { id: '1', add: '- 근거 없는 말.' }]) : JSON.stringify(asked(a).map(x => page(x, { details: '- 미루는 왕자다' }))));
        await T.buildWiki();
        const d = m.wiki.pages[0].details;
        assert.ok(d.includes('약사다') && !d.includes('왕자') && d.includes('반지를 돌려줬다') && !d.includes('근거 없는'), d);
    },
    async 'names of other pages are links, and text stays safe'() {
        const { T, m } = make();
        m.wiki.pages.push({ id: 'a', ...page('미루', { summary: '소라의 친구 <b>x</b>, 소라와 산다', aliases: ['언니'] }) }, { id: 'b', ...page('소라', { summary: '미루의 언니', aliases: ['언니'] }) });
        const html = T.wikiPagesHtml(m, m.wiki.pages);
        assert.strictEqual((html.match(/data-wiki-go="b"/g) || []).length, 1, 'first mention only');
        assert.ok(html.includes('data-wiki-go="a"') && html.includes('&lt;b&gt;'));
        assert.ok(T.wikiHtml(m).includes('<a href="#p-b">소라</a>'));
    },
    async 'a hand edit is kept, with the sources of untouched lines'() {
        const { T, m } = make(['미루']);
        m.wiki.pages.push({ id: 'a', ...page('미루', { details: '- 하나 ⟦ev1⟧\n- 둘' }) });
        const p = m.wiki.pages[0];
        assert.strictEqual(T.applyWikiEdit(m, p, { title: '미루', summary: '새 소개', details: '- 하나\n- 셋', relations: '소라: 친구', aliases: '', status: '', locked: true }), '');
        assert.strictEqual(p.details, '- 하나 ⟦ev1⟧\n- 셋');
        assert.strictEqual(T.planWiki(m).locked.length, 1);
        assert.strictEqual(m.history.length, 1);
    },
    async 'a named fact the story uses gets a page'() {
        const { T, m } = make([]);
        m.ledger.entries.push({ id: 'f', cat: 'fact', key: '달무리 협정', value: '두 마을은 싸우지 않는다' }, { id: 'g', cat: 'fact', key: '혈액형', value: 'A' });
        m.events.push({ id: 'e', text: '촌장이 달무리 협정을 읽었다', characters: [], importance: 3 });
        assert.strictEqual(T.collectEntities(m).map(e => e.name).join(), '달무리 협정');
    },
};
(async () => {
    let bad = 0;
    for (const [name, run] of Object.entries(tests)) {
        try { await run(); } catch (err) { bad++; console.error(`FAIL ${name}\n  ${String(err.message).slice(0, 400)}`); }
    }
    if (bad) { console.error(`${bad} of ${Object.keys(tests).length} failed`); process.exit(1); }
    console.log('v2823 wiki ok');
})();
