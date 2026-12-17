// ---------------------------------------------------------------- wiki

// 2.5.1: one person used to become two or three pages when the notes named them in different
// scripts (하나 / Hana / ハナ), because pages were keyed by the exact lower-cased name. Names are
// now gathered the way the cast is (same cast member, or the same name across scripts), the
// remaining people are checked once by the model, and saved pages are matched by every name.

// The cast member a name belongs to, without changing the cast (castFind adds aliases).
function wikiCastMember(memory, name) {
    const n = normName(name);
    if (!n) return null;
    const cast = memory.cast || [];
    return cast.find(m => memberNames(m).some(x => normName(x) === n))
        || cast.find(m => memberNames(m).some(x => sameCharacterName(x, name)))
        || castFindByHonorific(memory, name)
        || null;
}

// 린, 진, 花: one-syllable names are common in Korean, Japanese and Chinese.
const WIKI_ONE_CHAR_NAME = /^[぀-ヿ㐀-鿿가-힣]$/;

function wikiEntityName(memory, ent) {
    const member = ent.castId ? (memory.cast || []).find(m => m.id === ent.castId) : null;
    return member?.name || preferredName(ent.names);
}

function wikiFinishEntity(memory, ent) {
    ent.name = wikiEntityName(memory, ent);
    ent.aliases = ent.names.filter(x => normName(x) !== normName(ent.name));
    return ent;
}

function collectEntities(memory) {
    const list = [];
    const add = (name, type, weight) => {
        const clean = String(name || '').trim();
        const person = type === 'character';
        if (clean.length > 40 || !clean) return;
        if (clean.length < 2 && !(person && WIKI_ONE_CHAR_NAME.test(clean))) return;
        const n = normName(clean);
        let ent = list.find(e => e.names.some(x => normName(x) === n));
        const member = person ? wikiCastMember(memory, clean) : null;
        if (!ent && member) ent = list.find(e => e.castId === member.id);
        if (!ent && person) ent = list.find(e => (e.type === 'character' || e.type === 'term') && !e.castId && e.names.some(x => sameCharacterName(x, clean)));
        if (!ent) {
            ent = { name: clean, type, score: 0, names: [], castId: member?.id || '' };
            if (member) ent.names.push(...memberNames(member).map(x => String(x || '').trim()).filter(Boolean));
            list.push(ent);
        }
        if (member && !ent.castId) ent.castId = member.id;
        if (!ent.names.some(x => normName(x) === n)) ent.names.push(clean);
        ent.score += weight;
        if (ent.type === 'term' && type !== 'term') ent.type = type;
    };
    for (const e of memory.ledger.entries) {
        if (e.cat === 'character') add(e.key, 'character', 6);
        else if (e.cat === 'item') add(e.key, 'item', 4);
        else if (e.cat === 'relation') e.key.split(/\s*(?:->|→|➡|<->|↔|\/|,)\s*/).forEach(n => add(n, 'character', 2));
        else if (e.cat === 'fact' && e.key.length <= 24) add(e.key, 'term', 1);
    }
    for (const ev of memory.events) {
        (ev.characters || []).forEach(n => add(n, 'character', 1));
        if (ev.place) add(ev.place, 'place', 1);
        (ev.items || []).forEach(n => add(n, 'item', 1));
    }
    if (memory.ledger.scene.place) add(memory.ledger.scene.place, 'place', 2);
    return list.filter(e => e.score >= 2).sort((a, b) => b.score - a.score).slice(0, getSettings().wikiMaxPages)
        .map(e => wikiFinishEntity(memory, e));
}

// Notes for one page, found under every name the page has. Events that list their people are
// matched by that list only, so the word 하나도 ("not even one") in an event about someone else
// is not taken as 하나.
function entityContext(memory, ent) {
    const names = (ent.names?.length ? ent.names : [ent.name]).map(x => String(x || '').trim()).filter(Boolean);
    const textNames = names.filter(x => x.length >= 2).map(x => x.toLowerCase());
    const has = (text) => {
        const low = String(text || '').toLowerCase();
        return textNames.some(x => low.includes(x));
    };
    const person = ent.type === 'character';
    const isName = (x) => names.some(n => normName(n) === normName(x) || (person && sameCharacterName(n, x)));
    const ledger = memory.ledger.entries.filter(e => {
        if (person && String(e.key || '').split(/\s*(?:->|→|➡|<->|↔|\/|,)\s*/).some(isName)) return true;
        return has(e.key) || has(e.value);
    }).slice(0, 12)
        .map(e => `- [${CATEGORY_EN[e.cat] || e.cat}] ${e.key}: ${e.value}${e.knownBy?.length ? ` (known only by ${e.knownBy.join(', ')})` : ''}`);
    const events = memory.events.filter(e => {
        const people = e.characters || [];
        if (person && people.length) return people.some(isName);
        return has([e.text, ...people, e.place, ...(e.items || [])].join(' '));
    });
    const important = [...events].sort((a, b) => b.importance - a.importance).slice(0, 14);
    const chosen = events.filter(e => important.includes(e)).map(e => `- (${rangeLabel(e.from ?? -2, e.to ?? -2)}${e.when ? `; in-story ${e.when}` : ''}) ${e.text}`);
    const nodes = memory.timeline.filter(n => has(n.title) || has(n.text)).slice(0, 4).map(n => `- ${n.title}: ${n.text.slice(0, 300)}`);
    return [ledger.length && `Ledger:\n${ledger.join('\n')}`, chosen.length && `Events (oldest first):\n${chosen.join('\n')}`, nodes.length && `Timeline mentions:\n${nodes.join('\n')}`]
        .filter(Boolean).join('\n');
}

// A one-line clue per person so the model judges identity from what they did, not the
// spelling alone (names in different scripts are otherwise judged "different people").
function wikiPersonClue(memory, ent) {
    const isName = (x) => ent.names.some(n => normName(n) === normName(x) || sameCharacterName(n, x));
    const led = memory.ledger.entries.find(e => (e.cat === 'character' || e.cat === 'relation') && String(e.key || '').split(/\s*(?:->|→|➡|<->|↔|\/|,)\s*/).some(isName));
    const ev = [...memory.events].filter(e => (e.characters || []).some(isName)).sort((a, b) => (b.importance || 0) - (a.importance || 0))[0];
    return [led && `${led.key}: ${led.value}`, ev?.text].filter(Boolean).map(t => String(t).slice(0, 140)).join(' / ') || '(no notes)';
}

const WIKI_GROUP_MAX = 60;

// Asks once which of the listed people are the same person: a translated name (Snow / 유키),
// a nickname or a title that no spelling rule can join. Only joins names copied from the list.
async function groupWikiPeople(memory, entities) {
    const people = entities.filter(e => e.type === 'character').slice(0, WIKI_GROUP_MAX);
    if (people.length < 2) return 0;
    const system = `You find which names in a list refer to the same person in one story. One person can appear under names in different scripts or languages (Korean, Japanese, English, Chinese), a translated name, a nickname or a title. Group names only when the notes clearly show they are the same person; people who only have similar names are different people. Reply with only a JSON array of groups, each group an array of two or more names copied exactly from the list, for example [["하나","Hana"]]. Reply [] when nobody is listed twice.`;
    const user = `People:\n${people.map(e => `- ${e.name}${e.aliases.length ? ` (also written: ${e.aliases.join(', ')})` : ''}: ${wikiPersonClue(memory, e)}`).join('\n')}`;
    const out = await callModel(system, user, { task: 'character' });
    const groups = parseJsonLenient(out);
    if (!Array.isArray(groups)) return 0;
    let merged = 0;
    for (const g of groups) {
        if (!Array.isArray(g)) continue;
        const found = [];
        for (const raw of g) {
            const n = normName(raw);
            const e = n && entities.find(x => x.type === 'character' && x.names.some(y => normName(y) === n));
            if (e && !found.includes(e)) found.push(e);
        }
        if (found.length < 2) continue;
        found.sort((a, b) => (b.castId ? 1 : 0) - (a.castId ? 1 : 0) || b.score - a.score);
        const [base, ...rest] = found;
        for (const o of rest) {
            for (const x of o.names) if (!base.names.some(y => normName(y) === normName(x))) base.names.push(x);
            base.score += o.score;
            entities.splice(entities.indexOf(o), 1);
            merged++;
        }
        wikiFinishEntity(memory, base);
    }
    return merged;
}

function wikiPageNames(p) {
    return [p.title, ...(Array.isArray(p.aliases) ? p.aliases : [])].map(x => String(x || '').trim()).filter(Boolean);
}

function wikiSamePage(memory, a, b) {
    const an = wikiPageNames(a);
    const bn = wikiPageNames(b);
    if (an.some(x => bn.some(y => normName(x) === normName(y)))) return true;
    if (a.type !== 'character' || b.type !== 'character') return false;
    if (an.some(x => bn.some(y => sameCharacterName(x, y)))) return true;
    const ma = an.map(x => wikiCastMember(memory, x)).find(Boolean);
    return !!ma && bn.some(y => wikiCastMember(memory, y) === ma);
}

function wikiTitleFor(memory, names, fallback) {
    const member = names.map(x => wikiCastMember(memory, x)).find(Boolean);
    return member?.name || preferredName(names) || fallback;
}

// Folds pages already saved twice (하나 and Hana) into one, keeping the newer text.
function dedupeWiki(memory) {
    const pages = memory.wiki?.pages;
    if (!Array.isArray(pages) || pages.length < 2) return 0;
    let merged = 0;
    for (let i = 0; i < pages.length; i++) {
        for (let j = pages.length - 1; j > i; j--) {
            const a = pages[i];
            const b = pages[j];
            if (!a || !b || !wikiSamePage(memory, a, b)) continue;
            const newer = (b.updatedAt || 0) > (a.updatedAt || 0) || ((b.updatedAt || 0) === (a.updatedAt || 0) && `${b.summary}${b.details}`.length > `${a.summary}${a.details}`.length);
            const keep = newer ? b : a;
            const drop = newer ? a : b;
            const names = [...new Set([...wikiPageNames(a), ...wikiPageNames(b)])];
            const title = wikiTitleFor(memory, names, keep.title);
            const merged1 = {
                ...keep,
                id: a.id,
                title,
                aliases: names.filter(x => normName(x) !== normName(title)),
                relations: [...new Set([...(keep.relations || []), ...(drop.relations || [])])],
                details: keep.details || drop.details || '',
                status: keep.status || drop.status || '',
                firstSeen: a.firstSeen || b.firstSeen || '',
            };
            pages[i] = merged1;
            pages.splice(j, 1);
            merged++;
        }
    }
    return merged;
}

async function buildWiki() {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    const memory = getMemory(false);
    if (!hasContent(memory)) return toastr.info('위키로 정리할 기억이 아직 없어요.');
    const entities = collectEntities(memory);
    if (!entities.length) return toastr.info('정리할 인물이나 장소를 찾지 못했어요.');
    const s = getSettings();
    const people = entities.filter(e => e.type === 'character').length;
    const grouping = people >= 2 ? 1 : 0;
    const planned = Math.ceil(entities.length / s.wikiBatch) + grouping;
    const ok = await lmConfirm('위키 만들기', `인물·장소·물건 ${entities.length}개를 정리해요. 요약 모델을 최대 ${planned}번 호출해요${grouping ? ' (같은 인물이 다른 이름으로 적힌 것을 묶는 1번 포함)' : ''}. 진행할까요?`);
    if (!ok) return;
    const chatId = ctx().getCurrentChatId();
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    let made = 0;
    try {
        if (!memory.wiki) memory.wiki = { updatedAt: 0, pages: [] };
        dedupeWiki(memory);
        if (grouping) {
            setProgress('위키: 같은 인물 찾는 중');
            try { await groupWikiPeople(memory, entities); } catch (err) {
                if (String(err?.message) === 'aborted') throw err;
                console.warn(LOG_PREFIX, 'wiki grouping failed', err);
            }
        }
        const batches = [];
        for (let i = 0; i < entities.length; i += s.wikiBatch) batches.push(entities.slice(i, i + s.wikiBatch));
        const system = `${getPrompt('wiki')}
Reply with only a JSON array, one object per requested entry:
{"title":"<name>","type":"character|place|item|group|term","aliases":["..."],"summary":"<1-2 sentences>","details":"<short paragraphs or lines starting with '- ': profile, what happened with them, current state>","relations":["<other name>: <relation>"],"firstSeen":"<when first mentioned: message range or in-story time>","status":"<current status in one line>"}
Each entry is one person or thing even when the notes write its name in several scripts or languages (listed in "aliases"). Use the entry's name exactly as given for "title".`;
        for (let b = 0; b < batches.length; b++) {
            if (abortController.signal.aborted || !stillSameChat(chatId)) break;
            setProgress(`위키 정리 중 ${b + 1}/${batches.length}`);
            const batch = batches[b];
            const lore = await loreFor(batch.flatMap(e => e.names?.length ? e.names : [e.name]).join('\n'), 1200);
            const q = (t) => String(t).replace(/"/g, "'");
            const user = [
                frameText(memory.frame) && `<story_frame>\n${frameText(memory.frame)}\n</story_frame>`,
                lore && `<lorebook_reference>\n${lore}\n</lorebook_reference>`,
                ...batch.map(e => `<entry name="${q(e.name)}" type="${e.type}"${e.aliases?.length ? ` aliases="${q(e.aliases.join(', '))}"` : ''}>\n${entityContext(memory, e) || '(no notes)'}\n</entry>`),
                `Write the wiki entries for: ${batch.map(e => e.name).join(', ')}.`,
            ].filter(Boolean).join('\n\n');
            const out = await callModel(system, user, { task: 'character', writesMemory: true });
            const pages = (parseJsonLenient(out) || []).filter(p => p && typeof p === 'object' && String(p.title || '').trim() && String(p.summary || p.details || '').trim());
            if (!stillSameChat(chatId)) break;
            for (const p of pages) {
                const said = String(p.title).trim().slice(0, 80);
                const type = ['character', 'place', 'item', 'group', 'term'].includes(p.type) ? p.type : 'term';
                // The page belongs to the entry it was asked for, even if the model titled it
                // in another script ("Hana" for 하나).
                const sn = normName(said);
                const ent = batch.find(e => (e.names || [e.name]).some(x => normName(x) === sn))
                    || batch.find(e => e.type === 'character' && (e.names || [e.name]).some(x => sameCharacterName(x, said)));
                const title = ent ? ent.name : said;
                const names = [...new Set([title, said, ...(ent?.aliases || []), ...toList(p.aliases)].map(x => String(x || '').trim()).filter(Boolean))];
                const page = {
                    id: newId(),
                    title,
                    type: ent?.type === 'character' ? 'character' : type,
                    aliases: names.filter(x => normName(x) !== normName(title)),
                    summary: String(p.summary || '').trim(),
                    details: String(p.details || '').trim(),
                    relations: toList(p.relations),
                    firstSeen: String(p.firstSeen || '').trim().slice(0, 80),
                    status: String(p.status || '').trim().slice(0, 200),
                    updatedAt: Date.now(),
                };
                const idx = memory.wiki.pages.findIndex(x => wikiSamePage(memory, x, page));
                if (idx >= 0) {
                    const old = memory.wiki.pages[idx];
                    const all = [...new Set([...wikiPageNames(old), ...wikiPageNames(page)])];
                    memory.wiki.pages[idx] = { ...page, id: old.id, aliases: all.filter(x => normName(x) !== normName(title)) };
                } else memory.wiki.pages.push(page);
                made++;
            }
            memory.wiki.updatedAt = Date.now();
            await ctx().saveMetadata();
        }
        if (dedupeWiki(memory)) await ctx().saveMetadata();
        toastr.success(`위키 문서 ${made}개를 정리했어요.`, APP_NAME);
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info(`중지했어요. (${made}개 정리됨)`);
        else reportError('위키 만들기 실패', err);
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        updateStatus();
    }
}

const WIKI_TYPES = { character: '인물', place: '장소', item: '물건', group: '집단', term: '용어' };

function wikiPageHtml(p) {
    return `
<div class="lm-wiki-page lm-item" data-wiki-id="${esc(p.id)}">
  <div class="lm-wiki-head">
    <input type="checkbox" class="lm-sel" aria-label="선택">
    <span class="lm-chip lm-chip-wiki-${p.type}">${WIKI_TYPES[p.type] || p.type}</span>
    <span class="lm-wiki-title">${esc(p.title)}</span>
    <span class="lm-spacer"></span>
    ${deleteButton()}
  </div>
  <p class="lm-wiki-sum">${esc(p.summary)}</p>
  <details class="lm-wiki-more">
    <summary>자세히</summary>
    <div class="lm-wiki-body">
      ${p.aliases?.length ? `<p class="lm-hint">다른 이름: ${esc(p.aliases.join(', '))}</p>` : ''}
      ${p.status ? `<p><b>현재</b> ${esc(p.status)}</p>` : ''}
      ${p.details ? `<p class="lm-wiki-details">${esc(p.details)}</p>` : ''}
      ${p.relations?.length ? `<ul class="lm-wiki-rel">${p.relations.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
      ${p.firstSeen ? `<p class="lm-hint">처음 등장: ${esc(p.firstSeen)}</p>` : ''}
    </div>
  </details>
</div>`;
}

function wikiMarkdown(memory) {
    const out = ['# 코끼리 위키', ''];
    for (const [type, label] of Object.entries(WIKI_TYPES)) {
        const pages = (memory.wiki?.pages || []).filter(p => p.type === type);
        if (!pages.length) continue;
        out.push(`## ${label}`, '');
        for (const p of pages) {
            out.push(`### ${p.title}`, '');
            if (p.aliases?.length) out.push(`다른 이름: ${p.aliases.join(', ')}`, '');
            out.push(p.summary, '');
            if (p.status) out.push(`**현재**: ${p.status}`, '');
            if (p.details) out.push(p.details, '');
            if (p.relations?.length) out.push(...p.relations.map(r => `- ${r}`), '');
            if (p.firstSeen) out.push(`처음 등장: ${p.firstSeen}`, '');
        }
    }
    return out.join('\n');
}

function wikiHtml(memory) {
    const pages = memory.wiki?.pages || [];
    const toc = Object.entries(WIKI_TYPES).map(([type, label]) => {
        const list = pages.filter(p => p.type === type);
        return list.length ? `<h3>${label}</h3><ul>${list.map(p => `<li><a href="#p-${esc(p.id)}">${esc(p.title)}</a></li>`).join('')}</ul>` : '';
    }).join('');
    const body = pages.map(p => `
<section id="p-${esc(p.id)}"><h2>${esc(p.title)} <small>${WIKI_TYPES[p.type] || ''}</small></h2>
${p.aliases?.length ? `<p class="m">다른 이름: ${esc(p.aliases.join(', '))}</p>` : ''}
<p class="s">${esc(p.summary)}</p>
${p.status ? `<p><b>현재</b> ${esc(p.status)}</p>` : ''}
${p.details ? `<p class="d">${esc(p.details)}</p>` : ''}
${p.relations?.length ? `<ul>${p.relations.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
${p.firstSeen ? `<p class="m">처음 등장: ${esc(p.firstSeen)}</p>` : ''}</section>`).join('');
    return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>코끼리 위키</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<style>:root{--bg:#FAF8F4;--card:#fff;--ink:#22212A;--mute:#6E6A77;--line:#E7E1D6;--acc:#B9853A}@media(prefers-color-scheme:dark){:root{--bg:#18171C;--card:#211F27;--ink:#EDE9E2;--mute:#A39DAD;--line:#34313C;--acc:#D8A85A}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.7 'Pretendard Variable',Pretendard,system-ui,sans-serif;letter-spacing:-.01em}
.wrap{display:grid;grid-template-columns:240px 1fr;gap:32px;max-width:1080px;margin:0 auto;padding:40px 20px}nav{position:sticky;top:20px;align-self:start;font-size:14px}nav h3{font-size:12px;color:var(--mute);margin:18px 0 6px;font-weight:600}nav ul{list-style:none;margin:0;padding:0}nav a{color:var(--ink);text-decoration:none;display:block;padding:3px 0}nav a:hover{color:var(--acc)}
h1{font-size:28px;margin:0 0 24px;font-weight:700}section{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px 24px;margin-bottom:14px}section h2{margin:0 0 8px;font-size:20px}section h2 small{font-size:12px;color:var(--acc);font-weight:600;margin-left:6px}
.s{font-weight:500}.d{white-space:pre-wrap}.m{color:var(--mute);font-size:14px}@media(max-width:760px){.wrap{grid-template-columns:1fr}nav{position:static}}</style></head>
<body><div class="wrap"><nav><h1>코끼리 위키</h1>${toc}</nav><main>${body || '<p>비어 있어요.</p>'}</main></div></body></html>`;
}

// ---------------------------------------------------------------- automatic compression

let autoTimer = null;

function stIsGenerating() {
    const stop = document.getElementById('mes_stop');
    return !!(stop && stop.offsetParent !== null && getComputedStyle(stop).display !== 'none');
}

// Waits until the reply is fully rendered and other work (answer check, ST's own saving and
// regex/lorebook processing) has settled before starting, so the two never pile up.
// Bot Tester (봇 테스터) drives whole test chats by itself. Checking, compressing or offering a
// carried-over memory in those chats would add API calls between its turns and could mix an old
// memory into the bot being tested, so the elephant stays quiet while a test runs.
function externalTestRunning() {
    try { return !!document.querySelector('#bt_panel.bt-busy, .bt-busy[id^="bt_"]'); } catch { return false; }
}

let externalTestNoted = false;
function noteExternalTest() {
    if (externalTestNoted) return;
    externalTestNoted = true;
    logActivity('check', '봇 테스터가 테스트하는 동안에는 답변 점검·자동 압축·이어가기를 쉬어요');
}

// Auto compress waits while the user is writing their next message: a summary that starts
// then would still be running when they send it, and both requests would share the API.
let lastTypingAt = 0;
document.addEventListener('input', (e) => { if (e.target?.id === 'send_textarea') lastTypingAt = Date.now(); }, true);
function userIsTyping() {
    const box = document.getElementById('send_textarea');
    return !!box && String(box.value || '').trim().length > 0 && Date.now() - lastTypingAt < 20000;
}

function maybeAutoCompress() {
    const s = getSettings();
    if (!s.enabled || !s.autoCompress || busy || !hasChat() || autoTimer) return;
    if (externalTestRunning()) return noteExternalTest();
    if (unsummarizedRange().count < s.autoCompressAt) return;
    const chatId = ctx().getCurrentChatId();
    let tries = 0;
    const attempt = () => {
        autoTimer = null;
        if (!stillSameChat(chatId) || busy) return;
        if ((turnBusy || stIsGenerating() || userIsTyping()) && tries++ < 100) {
            autoTimer = setTimeout(attempt, 3000);
            return;
        }
        runCompress({ auto: true });
    };
    autoTimer = setTimeout(attempt, 4000);
}

// ---------------------------------------------------------------- compaction

function compactSystemPrompt(task) {
    return `${baseArchivistRules()}

${task}${extraRules()}`;
}

// The last n items; none for 0 (slice(-0) would be all of them, so "protect 0" protected everything).
function lastN(list, n) {
    n = Number(n) || 0;
    return n > 0 ? list.slice(-n) : [];
}

async function stepCondense(memory, { allowImportant = false, allowAll = false, allowRecent = false } = {}) {
    const s = getSettings();
    const episodes = memory.timeline.filter(n => n.tier === 'episode');
    const protectedIds = new Set(lastN(episodes, allowRecent ? 1 : s.protectRecent).map(n => n.id));
    // Models rate most scenes 4, so when nothing else is left, importance 4 notes get one light pass too.
    const fits = (n) => (n.importance <= 3 && (n.condensed || 0) < 2)
        || (allowImportant && n.importance === 4 && !(n.condensed || 0))
        || (allowAll && !(n.condensed || 0))
        || (allowRecent && (n.condensed || 0) < 2);
    // Older summaries outside the always-on core are not in the block, so shortening them would
    // only wear them down without making the block smaller: they stay as written.
    const core = coreNodeIds(memory);
    const candidates = memory.timeline
        .filter(n => !n.pinned && !n.starred && !protectedIds.has(n.id) && (!core || core.has(n.id)) && fits(n) && estTokens(n.text) > 60)
        .sort((a, b) => (a.importance - b.importance) || (a.from - b.from))
        .slice(0, 8);
    if (!candidates.length) return false;
    const task = `${getPrompt('condense')}

Reply with one block per note, using the same id (N1, N2, ...), and nothing else:
<note id="N1">condensed text</note>`;
    // Short ids (N1, N2...): small models mistype long ones, and a miss used to mark the notes
    // as "will not shorten" for good.
    const user = candidates
        .map((n, i) => `<note id="N${i + 1}" importance="${n.importance}" messages="#${n.from}-#${n.to}">\n${n.text}\n</note>`)
        .join('\n\n');
    const out = await callModel(compactSystemPrompt(task), user, { task: 'tidy', writesMemory: true, expectTag: 'note' });
    const results = extractAllTags(out, 'note');
    let changed = 0;
    for (const { id, text } of results) {
        const k = String(id || '').match(/^N?(\d+)$/i);
        const node = k ? candidates[Number(k[1]) - 1] : memory.timeline.find(n => n.id === id);
        if (!node || !text || text.length >= node.text.length) continue;
        if (!node.condensed) archiveNode(memory, node, 'timeline', node.id);
        node.text = text;
        node.condensed = (node.condensed || 0) + 1;
        changed++;
    }
    if (!changed) {
        // Prevent retrying the same notes forever when the model refuses to shorten them.
        for (const n of candidates) n.condensed = 2;
    }
    return true;
}

async function stepChapter(memory, force) {
    const s = getSettings();
    const episodes = memory.timeline.filter(n => n.tier === 'episode');
    if (!force && episodes.length <= s.maxEpisodes) return false;
    const protectedIds = new Set(lastN(episodes, s.protectRecent).map(n => n.id));
    let run = [];
    for (const node of memory.timeline) {
        const usable = node.tier === 'episode' && !node.pinned && !protectedIds.has(node.id);
        if (usable) {
            run.push(node);
            if (run.length >= s.chapterSize) break;
        } else if (run.length >= 2) {
            break;
        } else {
            run = [];
        }
    }
    if (run.length < 2) return false;
    const task = `${getPrompt('chapter')}

Reply with exactly this block and nothing else:
<chapter>
title: <short title, at most 10 words>
keywords: <5-15 comma-separated recall cues>
summary:
<the chapter summary>
</chapter>`;
    const user = run
        .map(n => `<episode importance="${n.importance}"${n.starred ? ' marked_important="yes"' : ''} messages="#${n.from}-#${n.to}" title="${esc(n.title)}">\n${n.text}\n</episode>`)
        .join('\n\n');
    const out = await callModel(compactSystemPrompt(task), user, { task: 'tidy', writesMemory: true, expectTag: 'chapter' });
    const parsed = parseNodeBlock(extractTag(out, 'chapter'));
    if (!parsed) throw new Error('챕터 병합 응답을 해석하지 못했습니다.');
    const chapterId = newId();
    for (const n of run) archiveNode(memory, n, 'timeline', chapterId);
    const runIds = run.map(n => n.id);
    retagOwners(runIds, chapterId);
    for (const e of memory.events) if (runIds.includes(e.episodeId)) e.episodeId = chapterId;
    for (const x of memory.shifts || []) if (runIds.includes(x.episodeId)) x.episodeId = chapterId;
    for (const a of memory.archive) if (runIds.includes(a.ownerId)) a.ownerId = chapterId;
    const chapter = {
        id: chapterId,
        tier: 'chapter',
        msgCount: run.reduce((sum, n) => sum + (n.msgCount || (n.to - n.from + 1)), 0),
        when: parsed.when || joinWhen(run[0].when, run[run.length - 1].when),
        from: run[0].from,
        to: run[run.length - 1].to,
        title: parsed.title,
        text: parsed.text,
        importance: Math.max(...run.map(n => n.importance)),
        starred: run.some(n => n.starred),
        keywords: [...new Set([...parsed.keywords, ...run.flatMap(n => n.keywords || [])])].slice(0, 24),
        pinned: false,
        condensed: 0,
        // Already looked through for relation/emotion changes when every part was.
        ...(run.every(n => n.shiftScan) ? { shiftScan: true } : {}),
    };
    const firstIdx = memory.timeline.indexOf(run[0]);
    memory.timeline.splice(firstIdx, run.length, chapter);
    return true;
}

async function stepSaga(memory, force) {
    const s = getSettings();
    syncSagaParts(memory);
    const chapters = memory.timeline.filter(n => n.tier === 'chapter');
    if (!force && chapters.length <= s.maxChapters) return false;
    const run = [];
    // When forced (over budget), an old episode left at the front, or one stuck between chapters,
    // must not block folding: take the oldest chapters and unprotected episodes, and step over
    // pinned ones (they stay in the timeline).
    const episodes = memory.timeline.filter(n => n.tier === 'episode');
    const protectedIds = new Set(lastN(episodes, s.protectRecent).map(n => n.id));
    for (const node of memory.timeline) {
        if (run.length >= 3) break;
        // ★ episodes stay in the timeline like pinned ones (a chapter holding one is still folded).
        if (node.pinned || (node.tier === 'episode' && node.starred)) { if (force) continue; break; }
        if (node.tier === 'chapter' || (force && !protectedIds.has(node.id))) run.push(node);
        else break;
    }
    if (!run.length) return false;
    // The chapters are not rewritten into one growing text any more: they get one short part of
    // their own, added after the earlier parts, which stay exactly as they were. The chapters
    // themselves are frozen in the archive, where recall finds them in full.
    const words = sagaPartWords();
    const earlier = sagaPartsText(memory, { labels: true });
    const task = `${getPrompt('saga', { sagaWords: words })}

Write ONLY the new part, about the chapters in <new_chapters>. The earlier parts in <story_so_far> stay exactly as they are: do not repeat, retell or rewrite them; read them only to keep names and threads consistent, and name an earlier event briefly when a chapter pays it off. Stay under ${words} words.

Reply with exactly this block and nothing else:
<saga>
<the new part>
</saga>`;
    const user = [
        `<story_so_far>\n${earlier || '(empty)'}\n</story_so_far>`,
        `<new_chapters>\n${run.map(n => `<chapter messages="#${n.from}-#${n.to}" title="${esc(n.title)}">\n${n.text}\n</chapter>`).join('\n\n')}\n</new_chapters>`,
    ].join('\n\n');
    const part = (extractTag(await callModel(compactSystemPrompt(task), user, { task: 'tidy', writesMemory: true, expectTag: 'saga' }), 'saga') || '').trim();
    if (!part) throw new Error('지금까지의 이야기에 덧붙일 단락을 해석하지 못했습니다.');
    const runIds = run.map(n => n.id);
    for (const n of run) archiveNode(memory, n, 'timeline', SAGA_OWNER);
    retagOwners(runIds, SAGA_OWNER);
    for (const e of memory.events) if (runIds.includes(e.episodeId)) e.episodeId = SAGA_OWNER;
    for (const x of memory.shifts || []) if (runIds.includes(x.episodeId)) x.episodeId = SAGA_OWNER;
    for (const a of memory.archive) if (runIds.includes(a.ownerId)) a.ownerId = SAGA_OWNER;
    const from = run.reduce((m, n) => (n.from >= 0 && (m < 0 || n.from < m) ? n.from : m), -1);
    const to = run[run.length - 1].to;
    setSagaParts(memory, [...(memory.saga.parts || []), { id: newId(), from, to, text: part, when: joinWhen(run[0].when, run[run.length - 1].when) }], to);
    memory.timeline = memory.timeline.filter(n => !runIds.includes(n.id));
    return true;
}

// How long one new part of the story so far may be: the whole overview is kept under
// sagaMaxWords by merging the oldest parts, so each part is a slice of it.
function sagaPartWords() {
    const s = getSettings();
    return Math.max(120, Math.min(400, Math.round((Number(s.sagaMaxWords) || 1500) / 6)));
}

function sagaPartRange(p) {
    if (!(p.to >= 0)) return 'earlier story';
    return p.from >= 0 ? `#${p.from}-#${p.to}` : `up to #${p.to}`;
}

// The parts in order, each with the messages it covers when labels are wanted (for the prompt).
function sagaPartsText(memory, { labels = false } = {}) {
    const parts = memory.saga?.parts || [];
    if (!labels || parts.length < 2) return String(memory.saga?.text || '').trim();
    return parts.map(p => `(${sagaPartRange(p)}${p.when ? `; in-story ${p.when}` : ''}) ${String(p.text).trim()}`).join('\n\n');
}

// How the injected memory splits up, so the status panel can show what is large.
function memoryBreakdown(memory) {
    const s = getSettings();
    return {
        saga: estTokens(memory.saga.text || ''),
        timeline: estTokens(timelineText(layeredView(memory))) + estTokens(earlierIndexText(layeredView(memory))),
        ledger: estTokens(ledgerText(memory.ledger)),
        cast: s.voiceEnabled ? estTokens(castText(memory)) : 0,
        hooks: s.hooksEnabled ? estTokens(hooksMemoryText(memory)) : 0,
    };
}

// The ledger had no size limit, so long chats could carry tens of thousands of tokens of
// facts. When the memory is over budget, move the least important, longest-untouched entries
// to the archive (still found by recall) until the ledger fits its share of the budget.
function trimLedger(memory, share = 0.4, { deep = false, deepest = false, last = false, limit: forced = null } = {}) {
    const s = getSettings();
    const limit = forced ?? Math.floor(s.memoryBudget * share);
    if (estTokens(ledgerText(memory.ledger)) <= limit) return false;
    const present = new Set(presentNames(memory));
    // The very last pass only keeps what changed in the newest batch of messages.
    const recentFrom = memory.cursor - (last ? Math.max(5, Math.floor(s.keepRecent / 2)) : s.keepRecent * 3);
    const mentionsPresent = (e) => [...present].some(n => n && normName(e.key).includes(n));
    // Models mark many facts as importance 5. In the deep pass those can move too once they
    // have not been touched for a long while; recall still brings them back when relevant.
    const oldFrom = memory.cursor - s.staleAfter;
    // The deepest pass is the last resort: anything not pinned and not touched recently may move,
    // including facts about the characters in the scene.
    const movable = (e) => e.importance < 5 || deepest || (deep && (e.updatedAt ?? -1) < oldFrom);
    // Open threads with a deadline and important items still held move last (v2.8.2): losing the
    // debt due in spring costs more than an old line about someone's mood.
    const keepLonger = (e) => ((e.cat === 'thread' && String(e.due || '').trim()) || (e.cat === 'item' && e.importance >= 4 && !e.gone) ? 1 : 0);
    const shielded = (e) => (!deepest || last) && ['character', 'relation'].includes(e.cat) && mentionsPresent(e) && !(last && e.importance < 5);
    const candidates = memory.ledger.entries
        .filter(e => !e.pinned && !e.manual && e.cat !== 'note' && movable(e) && e.status !== 'closed'
            && (e.updatedAt ?? -1) < recentFrom && !shielded(e))
        .sort((a, b) => (keepLonger(a) - keepLonger(b)) || (a.importance - b.importance) || ((a.updatedAt ?? -1) - (b.updatedAt ?? -1)));
    let moved = 0;
    for (const e of candidates) {
        if (estTokens(ledgerText(memory.ledger)) <= limit) break;
        archiveNode(memory, { id: e.id, title: `${CATEGORY_EN[e.cat] || e.cat}: ${e.key}`, text: e.value, keywords: [e.key], importance: e.importance, from: e.updatedAt, to: e.updatedAt }, 'ledger');
        memory.ledger.entries = memory.ledger.entries.filter(x => x !== e);
        moved++;
    }
    // Closed threads are not injected but still cost a little in prompts; archive old ones too.
    return moved > 0;
}

// Shortens long ledger values with the model (one pass per entry), keeping every fact.
async function condenseLedger(memory, forced = null, { again = false } = {}) {
    const s = getSettings();
    const limit = forced ?? Math.floor(s.memoryBudget * 0.4);
    if (estTokens(ledgerText(memory.ledger)) <= limit) return false;
    const picks = memory.ledger.entries
        // Items the user wrote or fixed by hand keep their words, as in every other clean-up step (v2.8.7).
        .filter(e => !e.pinned && !e.manual && e.cat !== 'note' && (Number(e.shortened) || 0) < (again ? 2 : 1) && e.status !== 'closed' && estTokens(e.value) > (again ? 30 : 45))
        .sort((a, b) => estTokens(b.value) - estTokens(a.value))
        .slice(0, 20);
    if (!picks.length) return false;
    const task = `Task: rewrite each fact sheet entry below to about half its length. Keep every name, number, state, secret and who knows it, and the current status; drop history, repetition and description. ${rewriteLanguageRule('each entry')}

Reply with one block per entry, using the same id, and nothing else:
<entry id="ID">shortened value</entry>`;
    const user = picks.map(e => `<entry id="${e.id}" key="${esc(e.key)}">\n${e.value}\n</entry>`).join('\n\n');
    const out = await callModel(compactSystemPrompt(task), user, { task: 'tidy', writesMemory: true, expectTag: 'entry' });
    let changed = 0;
    for (const { id, text } of extractAllTags(out, 'entry')) {
        // Only entries that were sent: a model echoing another id must not rewrite it.
        const e = picks.find(x => x.id === id);
        if (!e || !text || text.length >= e.value.length) continue;
        e.value = text;
        changed++;
    }
    // Never try the same entries again in a loop, even if the model refused.
    for (const e of picks) e.shortened = (Number(e.shortened) || 0) + 1;
    return changed > 0 || picks.length > 0;
}

// "The story so far" was only asked to stay under the word limit. Models often re-copy it and
// add the new chapters, so it can grow to tens of thousands of tokens. Shrink it back in parts.
// Each part used to have its own fixed share (story 30%, fact sheet 40%, characters 20%), and
// those shares plus the timeline added up to more than the budget. So every part could be
// "within its share" while the whole was still far over. Now the overflow is split across the
// parts in proportion to how much each one can still give up.
function sectionLimits(memory) {
    const s = getSettings();
    const b = memoryBreakdown(memory);
    const excess = Math.max(0, estTokens(buildMemoryTextRaw(memory)) - s.memoryBudget);
    const floors = { saga: 600, timeline: 0, ledger: Math.floor(s.memoryBudget * 0.15), cast: Math.floor(s.memoryBudget * 0.08) };
    const room = {};
    let sum = 0;
    for (const k of Object.keys(floors)) { room[k] = Math.max(0, b[k] - floors[k]); sum += room[k]; }
    const out = {};
    for (const k of Object.keys(floors)) out[k] = sum ? Math.max(floors[k], Math.floor(b[k] - (excess * 1.1 + 50) * room[k] / sum)) : b[k];
    return out;
}

function sagaTarget() {
    const s = getSettings();
    return Math.max(800, Math.min(Math.floor(s.memoryBudget * 0.3), Math.round(s.sagaMaxWords * 2.2)));
}

function splitParagraphs(text, maxTokens) {
    const paras = String(text).split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
    const out = [];
    let cur = [];
    let size = 0;
    for (const p of paras) {
        const t = estTokens(p);
        if (cur.length && size + t > maxTokens) { out.push(cur.join('\n\n')); cur = []; size = 0; }
        if (t > maxTokens) {
            // One giant paragraph: cut at sentence ends.
            const sentences = p.split(/(?<=[.!?。！？다요])\s+/);
            let part = '';
            for (const sen of sentences) {
                if (part && estTokens(part + sen) > maxTokens) { out.push(part.trim()); part = ''; }
                part += `${sen} `;
            }
            if (part.trim()) out.push(part.trim());
            continue;
        }
        cur.push(p);
        size += t;
    }
    if (cur.length) out.push(cur.join('\n\n'));
    return out;
}

async function condenseSaga(memory, target = sagaTarget()) {
    syncSagaParts(memory);
    let changed = false;
    // First the layered way: the oldest parts become one shorter part. Each piece of the story is
    // only summarized again when the overview really is too long, not every time a chapter folds.
    for (let pass = 0; pass < 4; pass++) {
        if (!(await mergeOldestSagaParts(memory, target))) break;
        changed = true;
    }
    if (changed || (memory.saga.parts || []).length > 1) return changed;
    // A single old-style text (from before v2.1.0) can only be shortened as a whole.
    for (let pass = 0; pass < 3; pass++) {
        if (!(await condenseSagaOnce(memory, pass, target))) break;
        changed = true;
    }
    if (changed) setSagaParts(memory, [{ ...(memory.saga.parts?.[0] || { id: newId(), from: -1 }), text: memory.saga.text, to: memory.saga.coversTo }], memory.saga.coversTo);
    return changed;
}

// Folds the oldest parts (at least two, never one the user edited) into one part about half as
// long. The parts it replaces go to the archive, so recall still finds their wording.
async function mergeOldestSagaParts(memory, target) {
    const parts = memory.saga.parts || [];
    const total = estTokens(memory.saga.text || '');
    if (parts.length < 2 || total <= target * 1.15) return false;
    if (memory.sagaMergeFailed?.n >= 2 && memory.sagaMergeFailed.len === memory.saga.text.length) return false;
    const run = [];
    for (const p of parts) {
        if (p.edited) { if (run.length >= 2) break; run.length = 0; continue; }
        run.push(p);
        // Take the oldest third of the overview (at least two parts), so later parts stay as written.
        if (run.length >= 2 && run.reduce((n, x) => n + estTokens(x.text), 0) >= total / 3) break;
    }
    if (run.length < 2) return false;
    const size = run.reduce((n, x) => n + estTokens(x.text), 0);
    const goal = Math.max(150, Math.round(size * Math.max(0.35, Math.min(0.6, 1 - (total - target) / size))));
    const words = Math.max(80, Math.round(goal / 1.6));
    setProgress('지금까지의 이야기 앞부분 묶는 중');
    const task = `Task: these are the oldest consecutive parts of "the story so far", in order. Merge them into one part of about ${words} words (Korean/Japanese/Chinese text: at most ${goal} characters). Keep who the characters are to each other, major turning points, lasting promises and secrets (and who knows them), deaths and injuries with lasting effect, and anything still unresolved. Drop scene detail and repetition. Do not flatten or reinterpret personalities. ${rewriteLanguageRule('the text')}

Reply with exactly this block and nothing else:
<part>
<the merged part>
</part>`;
    const user = run.map(p => `<part messages="${sagaPartRange(p)}">\n${p.text}\n</part>`).join('\n\n');
    let merged = '';
    try {
        merged = (extractTag(await callModel(compactSystemPrompt(task), user, { task: 'tidy', writesMemory: true, expectTag: 'part' }), 'part') || '').trim();
    } catch (err) {
        if (isAuthError?.(err) || String(err?.message) === 'aborted') throw err;
        console.warn(LOG_PREFIX, 'saga merge failed', err);
    }
    if (!merged || estTokens(merged) >= size * 0.9) {
        memory.sagaMergeFailed = { len: memory.saga.text.length, n: (memory.sagaMergeFailed?.n || 0) + 1 };
        return false;
    }
    for (const p of run) archiveNode(memory, { id: p.id, title: `Story so far, part (${sagaPartRange(p)})`, text: p.text, keywords: [], importance: 4, from: p.from, to: p.to }, 'timeline', SAGA_OWNER);
    const first = parts.indexOf(run[0]);
    const froms = run.map(p => p.from).filter(f => f >= 0);
    const next = [...parts];
    next.splice(first, run.length, { id: newId(), from: froms.length === run.length ? Math.min(...froms) : -1, to: run[run.length - 1].to, text: merged, merged: run.length + run.reduce((n, p) => n + (p.merged ? p.merged - 1 : 0), 0) });
    setSagaParts(memory, next);
    delete memory.sagaMergeFailed;
    return true;
}

async function condenseSagaOnce(memory, pass, target) {
    const text = memory.saga.text.trim();
    const now = estTokens(text);
    const tries = memory.sagaCondenseFailed?.len === text.length ? memory.sagaCondenseFailed.n : 0;
    if (!text || now <= target * 1.15 || tries >= 2) return false;
    const parts = splitParagraphs(text, 5000);
    const ratio = Math.max(0.08, Math.min(0.8, target / now));
    const out = [];
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const goal = Math.max(150, Math.round(estTokens(part) * ratio));
        const words = Math.max(60, Math.round(goal / 1.6));
        setProgress(`지금까지의 이야기 줄이는 중 ${i + 1}/${parts.length}`);
        const task = `Task: condense this part of "the story so far" to about ${words} words (Korean/Japanese/Chinese text: at most ${goal} characters). This is a hard limit; shorter is fine. It is part ${i + 1} of ${parts.length}, in chronological order. Keep who the characters are to each other, major turning points, lasting promises and secrets (and who knows them), deaths and injuries with lasting effect, and anything still unresolved. Drop scene detail, dialogue and repetition. Do not flatten or reinterpret personalities. ${rewriteLanguageRule('the text')}

Reply with exactly this block and nothing else:
<part>
<the condensed text>
</part>`;
        let condensed = '';
        try {
            condensed = (extractTag(await callModel(compactSystemPrompt(task), part, { task: 'tidy', writesMemory: true, expectTag: 'part' }), 'part') || '').trim();
        } catch (err) {
            if (isAuthError?.(err)) throw err;
            console.warn('[elephant] saga part failed', err);
        }
        if (condensed && estTokens(condensed) > goal * 1.4) {
            // The model ignored the limit; ask once more for half the length and keep the shorter one.
            const strict = task.replace(`about ${words} words`, `about ${Math.max(40, Math.round(words / 2))} words`).replace(`at most ${goal} characters`, `at most ${Math.max(100, Math.round(goal / 2))} characters`);
            const again = (extractTag(await callModel(compactSystemPrompt(strict), part, { task: 'tidy', writesMemory: true, expectTag: 'part' }).catch(() => ''), 'part') || '').trim();
            if (again && again.length < condensed.length) condensed = again;
        }
        out.push(condensed && condensed.length < part.length ? condensed : part);
    }
    const next = out.join('\n\n');
    if (estTokens(next) >= now * 0.95) {
        memory.sagaCondenseFailed = { len: text.length, n: tries + 1 };
        return false;
    }
    // Keep the long version searchable for recall (only the original, not every pass).
    if (!pass) parts.forEach((part, i) => archiveNode(memory, { id: newId(), title: `Story so far, earlier version (${i + 1}/${parts.length})`, text: part, keywords: [], importance: 3, from: -1, to: memory.saga.coversTo ?? -1 }, 'timeline', SAGA_OWNER));
    memory.saga.text = next;
    return true;
}

function pruneLedger(memory) {
    const s = getSettings();
    const before = memory.ledger.entries.length;
    memory.ledger.entries = memory.ledger.entries.filter(e => {
        if (e.pinned || e.manual) return true;
        const stale = memory.cursor - (e.updatedAt ?? memory.cursor) > s.staleAfter;
        const drop = (e.status === 'closed' && e.importance <= 2) || (e.importance <= 1 && stale);
        if (drop) {
            archiveNode(memory, { id: e.id, title: `${CATEGORY_EN[e.cat] || e.cat}: ${e.key}`, text: e.value, keywords: [e.key], importance: e.importance, from: e.updatedAt, to: e.updatedAt }, 'ledger');
        }
        return !drop;
    });
    return memory.ledger.entries.length < before;
}

let lastCompactRefused = [];

async function compactInternal(chatId, opts) {
    const mark = beginUndoGroup(getMemory(true));
    try {
        return await compactInternalImpl(chatId, opts);
    } finally {
        endUndoGroup(stillSameChat(chatId) ? getMemory(false) : null, mark, '기억 정리');
    }
}

async function compactInternalImpl(chatId, { force }) {
    const s = getSettings();
    let didAnything = false;
    const failed = new Set();
    const failCount = new Map();
    let lastError = null;
    // A manual 정리 may use a different model, so let it try the saga again.
    if (force) { const m0 = getMemory(true); if (m0) delete m0.sagaCondenseFailed; }
    for (let iteration = 0; iteration < (force ? 60 : 25); iteration++) {
        if (abortController?.signal.aborted || !stillSameChat(chatId)) break;
        const memory = getMemory(true);
        const overBudget = estTokens(buildMemoryTextRaw(memory)) > s.memoryBudget;
        const forceThisRound = force && iteration === 0;
        let step = null;
        const structural = memory.timeline.filter(n => n.tier === 'episode').length > s.maxEpisodes
            || memory.timeline.filter(n => n.tier === 'chapter').length > s.maxChapters;
        if (!structural && !overBudget && !forceThisRound) break;

        setProgress('덜 중요한 기억 정리 중...');
        pushHistory(memory, '기억 정리');
        // A step the model keeps refusing or garbling is skipped for the rest of this run
        // instead of ending the whole clean-up.
        const tryStep = async (name, fn) => {
            if (step || failed.has(name)) return;
            try {
                if (await fn()) step = name.split(':')[0];
            } catch (err) {
                if (String(err?.message) === 'aborted') throw err;
                // Models sometimes refuse once and then comply, so give each step a second chance.
                failCount.set(name, (failCount.get(name) || 0) + 1);
                if (failCount.get(name) >= 2 || isAuthError(err)) failed.add(name);
                lastError = err;
                console.warn(LOG_PREFIX, `compaction step ${name} failed`, err);
            }
        };
        if (pruneLedger(memory) && !structural) step = 'prune';
        await tryStep('chapter', () => stepChapter(memory, false));
        await tryStep('saga', () => stepSaga(memory, false));
        if (overBudget || forceThisRound) {
            await tryStep('condense', () => stepCondense(memory));
            await tryStep('chapter:force', () => stepChapter(memory, true));
            await tryStep('saga:force', () => stepSaga(memory, true));
        }
        const lim = overBudget ? sectionLimits(memory) : null;
        const sagaGoal = lim ? Math.min(sagaTarget(), lim.saga) : sagaTarget();
        if (overBudget || forceThisRound || estTokens(memory.saga.text) > sagaTarget() * ((memory.saga.parts || []).length > 1 ? 1.15 : 2)) await tryStep('saga:shrink', () => condenseSaga(memory, sagaGoal));
        if (overBudget) {
            const ledgerLimit = Math.min(Math.floor(s.memoryBudget * 0.4), lim.ledger);
            const castLimit = Math.min(Math.floor(s.memoryBudget * 0.2), lim.cast);
            await tryStep('ledger', () => trimLedger(memory, 0.4, { limit: ledgerLimit }));
            await tryStep('condense:important', () => stepCondense(memory, { allowImportant: true }));
            await tryStep('ledger:shorten', () => condenseLedger(memory, ledgerLimit));
            await tryStep('ledger:deep', () => trimLedger(memory, 0.4, { deep: true, limit: ledgerLimit }));
            await tryStep('cast', () => trimCast(memory, castLimit));
            await tryStep('condense:all', () => stepCondense(memory, { allowAll: true }));
            await tryStep('ledger:deepest', () => trimLedger(memory, 0.4, { deepest: true, limit: ledgerLimit }));
            // Last resort: recent scenes (all but the newest) get a light pass, long facts a second
            // shortening, and facts not touched in the newest messages move to the archive.
            await tryStep('condense:recent', () => stepCondense(memory, { allowAll: true, allowRecent: true }));
            await tryStep('ledger:again', () => condenseLedger(memory, ledgerLimit, { again: true }));
            await tryStep('ledger:last', () => trimLedger(memory, 0.4, { deepest: true, last: true, limit: ledgerLimit }));
        }
        if (!step) {
            memory.history.pop();
            break;
        }
        if (!stillSameChat(chatId)) break;
        didAnything = true;
        if (!force) logActivity('compact', `기억 예산에 맞춰 정리 (${({ prune: '사소한 기록 보관', chapter: '챕터로 합침', saga: '지금까지의 이야기 정리', condense: '요약 줄임', ledger: '오래된 기록을 보관함으로', cast: '자리에 없는 인물 설명 줄임' })[step]})`);
        await persistChat();
        refreshInjection();
        updateStatus();
    }
    lastCompactRefused = [...failed];
    if (failed.size && lastError) logActivity('compact', `정리 일부를 건너뛰었어요 (${[...failed].join(', ')}) · ${errorDetail(lastError)}`, 'warn');
    return didAnything;
}

async function runCompact() {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    const memory = getMemory(false);
    if (!memory || (!memory.timeline.length && !memory.ledger.entries.length)) return toastr.info('정리할 기억이 없습니다.');
    const chatId = ctx().getCurrentChatId();
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    try {
        const did = await compactInternal(chatId, { force: true });
        if (did) syncAfter();
        toastr[did ? 'success' : 'info'](did ? '덜 중요한 기억을 압축했습니다.' : '더 압축할 기억이 없습니다.');
        const after = getMemory(false);
        const total = after ? estTokens(buildMemoryText(after)) : 0;
        if (after && total > getSettings().memoryBudget) {
            const b = memoryBreakdown(after);
            const keep = after.ledger.entries.filter(e => e.pinned || e.cat === 'note').length;
            const refusedNote = lastCompactRefused.length ? ` 이번 정리에서 모델이 ${lastCompactRefused.length}개 단계를 거부하거나 형식을 틀렸어요. 한 번 더 누르면 다시 시도해요.` : '';
            toastr.warning(`아직 예산보다 커요 (약 ${total.toLocaleString()}토큰: 이야기 ${b.saga.toLocaleString()} · 타임라인 ${b.timeline.toLocaleString()} · 기록부 ${b.ledger.toLocaleString()} · 캐릭터 ${b.cast.toLocaleString()}). 남은 건 직접 고정한 것(기록 ${keep}개), ★ 장면, 가장 최근 장면, 이미 한계까지 줄인 내용이에요. 모델이 정리를 거부했다면 활동 기록에 이유가 남아 있어요. 기억 크기 한도를 조금 올리거나 다른 요약 모델로 한 번 더 정리해 보세요.${refusedNote}`, APP_NAME, { timeOut: 15000 });
        }
        if (did) logActivity('compact', '덜 중요한 기억을 줄였어요');
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info('중지했습니다.');
        else {
            reportError('정리 실패', err);
        }
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        refreshInjection();
        updateStatus();
    }
}

