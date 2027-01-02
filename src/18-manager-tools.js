// ---------------------------------------------------------------- align memory language
// Notes written in another language than the summary language (it drifted, or the setting was
// changed later) are translated in place, so nothing has to be summarized again. Names and
// quoted dialogue are left alone.
const ALIGN_KEY_CATS = new Set(['thread', 'fact', 'divergence']);

function languageFields(memory) {
    const fields = [];
    const add = (obj, key) => { if (obj && typeof obj[key] === 'string' && obj[key].trim()) fields.push({ obj, key, text: obj[key] }); };
    add(memory.saga, 'text');
    for (const n of memory.timeline) { add(n, 'title'); add(n, 'text'); add(n, 'when'); }
    for (const e of memory.events) { add(e, 'text'); add(e, 'place'); add(e, 'meaning'); }
    for (const e of memory.ledger.entries) { add(e, 'value'); if (ALIGN_KEY_CATS.has(e.cat)) add(e, 'key'); }
    const scene = memory.ledger.scene || {};
    add(scene, 'time'); add(scene, 'place'); add(scene, 'mood');
    for (const h of memory.hooks || []) { add(h, 'text'); add(h, 'how'); }
    for (const m of memory.cast || []) { add(m, 'core'); add(m, 'speech'); for (const g of m.growth || []) add(g, 'text'); }
    for (const pg of memory.wiki.pages) { add(pg, 'summary'); add(pg, 'details'); add(pg, 'status'); (pg.relations || []).forEach((_, i) => add(pg.relations, i)); }
    for (const f of memory.canon.facts) add(f, 'text');
    return fields;
}

function foreignFields(memory, lang) {
    return languageFields(memory).filter(f => !alreadyIn(f.text, lang));
}

// After the summary language is changed: say so if earlier notes are in another language.
function suggestAlignLanguage() {
    const lang = fixedSummaryLanguage();
    const memory = getMemory(false);
    if (!lang || !memory || !hasContent(memory)) return;
    const n = foreignFields(memory, lang).length;
    if (n < 3) return;
    toastr.info(`이전 기억 ${n}곳은 다른 말로 적혀 있어요. 기억장 → 더보기 → "기억을 요약 언어로 맞추기"로 한 번에 옮길 수 있어요.`, APP_NAME, { timeOut: 9000 });
}

async function runAlignLanguage() {
    if (busy) return toastr.warning('작업 중입니다.');
    const lang = fixedSummaryLanguage();
    if (!lang) return toastr.info('설정 → 요약 → "요약 언어"를 English 같은 한 언어로 정하면 쓸 수 있어요.', APP_NAME);
    const memory = getMemory(false);
    if (!memory || !hasContent(memory)) return toastr.info('맞출 기억이 아직 없어요.');
    const chatId = chatMark();
    const fields = foreignFields(memory, lang);
    const label = { en: '영어', ko: '한국어', ja: '일본어', zh: '중국어' }[getSettings().language] || lang;
    if (!fields.length) return toastr.success(`기억이 이미 모두 ${label}로 적혀 있어요.`, APP_NAME);
    const tokens = fields.reduce((sum, f) => sum + estTokens(f.text), 0);
    // Same split as translateTexts: a token budget per request, and at most 12 notes each.
    const calls = Math.max(1, Math.ceil(tokens / Math.max(400, Math.min(TRANSLATE_BATCH_TOKENS, Math.floor(getSettings().maxOutputTokens * 0.45)))), Math.ceil(fields.length / 12));
    const ok = await lmConfirm('기억을 요약 언어로 맞추기',
        `기억 중 ${fields.length.toLocaleString()}곳이 ${label}가 아닌 말로 적혀 있어요. 요약 모델을 ${calls}번쯤 불러 ${label}로 옮겨요. 이름과 대사 인용은 그대로 둬요. 다시 요약하지 않아도 되고, 되돌리기로 되돌릴 수 있어요. 진행할까요?`);
    if (!ok || blockedAfterAsk(chatId)) return;
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    let changed = 0;
    try {
        pushHistory(memory, `언어 맞추기 (${label})`);
        const out = await translateTexts(fields.map(f => f.text), lang, {
            signal: abortController.signal,
            onProgress: (i, n) => setProgress(`${label}로 옮기는 중 ${i}/${n}`),
        });
        if (!stillSameChat(chatId) || getMemory(false) !== memory) return toastr.info('채팅이 바뀌어서 옮긴 내용을 적용하지 않았어요.');
        fields.forEach((f, i) => {
            const next = String(out[i] ?? '').trim();
            // Skip a field that changed while we waited (an after-reply update, say).
            if (!next || next === f.text || f.obj[f.key] !== f.text) return;
            f.obj[f.key] = next;
            changed++;
        });
        memory.rev = (memory.rev || 0) + 1;
        await persistChat();
        refreshInjection();
        const left = foreignFields(memory, lang).length;
        toastr.success(`${changed.toLocaleString()}곳을 ${label}로 옮겼어요.${left ? ` ${left}곳은 옮기지 못했어요. 한 번 더 누르면 남은 것만 다시 해요.` : ''}`, APP_NAME);
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info('중지했어요. 기억은 바뀌지 않았어요.');
        else reportError('언어 맞추기 실패', err);
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        updateStatus();
        syncAfter();
    }
}

function koreanViewParts(memory, scope = 'all') {
    const want = (k) => scope === 'all' || scope === k;
    const jobs = [];
    const push = (t) => { jobs.push(String(t ?? '')); return jobs.length - 1; };
    const saga = want('saga') && memory.saga.text.trim() ? push(memory.saga.text.trim()) : -1;
    const nodes = want('timeline') ? memory.timeline.map(n => ({ tier: n.tier, from: n.from, to: n.to, when: n.when ? push(n.when) : -1, title: push(n.title), text: push(n.text) })) : [];
    const hooks = want('hooks') ? (memory.hooks || []).filter(h => h.status !== 'resolved').map(h => push(h.text)) : [];
    const cast = want('cast') ? (memory.cast || []).filter(m => m.name && (m.core || m.speech || m.growth.length)).map(m => ({
        name: m.name,
        core: m.core ? push(m.core) : -1,
        speech: m.speech ? push(m.speech) : -1,
        growth: habits(m).map(g => push(g.text)),
    })) : [];
    const entries = want('ledger') ? memory.ledger.entries.filter(e => e.status !== 'closed').map(e => ({
        cat: CATEGORIES[e.cat] || e.cat, key: e.key, value: push(e.value),
    })) : [];
    const wiki = want('wiki') ? (memory.wiki?.pages || []).map(pg => ({
        type: WIKI_TYPES[pg.type] || pg.type, title: pg.title,
        summary: pg.summary ? push(pg.summary) : -1,
        details: wikiPlain(pg.details) ? push(wikiPlain(pg.details)) : -1,
        relations: (pg.relations || []).map(r => push(r)),
        status: pg.status ? push(pg.status) : -1,
    })) : [];
    const render = (tr) => {
        const g = (i) => (i >= 0 ? esc(tr[i]) : '');
        const timelineHtml = nodes.map(n => `<article class="lm-ko-node"><header><span class="lm-chip lm-chip-${n.tier === 'chapter' ? 'chapter' : 'episode'}">${n.tier === 'chapter' ? '챕터' : '에피소드'}</span><b>${g(n.title)}</b><span class="lm-range">${n.from === -1 ? '이전 채팅' : n.from < 0 ? '원본 삭제됨' : `#${n.from}~#${n.to}`}${n.when >= 0 ? ` · ${g(n.when)}` : ''}</span></header><p>${g(n.text).replace(/\n/g, '<br>')}</p></article>`).join('');
        const castHtml = cast.map(m => `<article class="lm-ko-node"><b>${esc(m.name)}</b>${m.core >= 0 ? `<p>${g(m.core).replace(/\n/g, '<br>')}</p>` : ''}${m.speech >= 0 ? `<p class="lm-hint">말투: ${g(m.speech)}</p>` : ''}${m.growth.length ? `<p class="lm-hint">변화: ${m.growth.map(g).join(' / ')}</p>` : ''}</article>`).join('');
        const ledgerHtml = entries.length ? `<ul class="lm-ko-list">${entries.map(e => `<li><span class="lm-chip">${esc(e.cat)}</span> <b>${esc(e.key)}</b>: ${g(e.value)}</li>`).join('')}</ul>` : '';
        const wikiHtml = wiki.map(pg => `<article class="lm-ko-node"><header><span class="lm-chip lm-chip-wiki-${Object.keys(WIKI_TYPES).find(k => WIKI_TYPES[k] === pg.type) || 'term'}">${esc(pg.type)}</span><b>${esc(pg.title)}</b></header>${pg.summary >= 0 ? `<p>${g(pg.summary)}</p>` : ''}${pg.status >= 0 ? `<p class="lm-hint">현재: ${g(pg.status)}</p>` : ''}${pg.details >= 0 ? `<p>${g(pg.details).replace(/\n/g, '<br>')}</p>` : ''}${pg.relations.length ? `<p class="lm-hint">관계: ${pg.relations.map(g).join(' / ')}</p>` : ''}</article>`).join('');
        return [
            saga >= 0 ? koSection('지금까지의 이야기', `<p>${g(saga).replace(/\n/g, '<br>')}</p>`) : '',
            koSection('등장인물', castHtml),
            koSection('타임라인', timelineHtml),
            koSection('기록부', ledgerHtml),
            koSection('안 풀린 복선', hooks.length ? `<ul class="lm-ko-list">${hooks.map(i => `<li>${g(i)}</li>`).join('')}</ul>` : ''),
            koSection('위키', wikiHtml),
        ].filter(Boolean).join('') || '<div class="lm-empty">한국어로 옮길 내용이 없어요.</div>';
    };
    return { jobs, render, scope, sig: hashString(`${scope}\u0002${jobs.join('\u0001')}`) };
}

// Finished translations are kept per chat in the browser (not in the chat file, which would grow
// with every copy), newest first, so a past translation opens instantly with the time it was made.
// Up to five per part (전부, 위키, ...).
const KO_SAVED_MAX = 5;
const koSavedKey = (chatId) => `lm_ko_saved:${chatId}`;
const koScopeOf = (v) => v.scope || 'all';

async function loadKoSaved(chatId = chatMark()) {
    try { return (await readByMark(koSavedKey, chatId)) || []; } catch { return []; }
}

async function saveKoVersion(chatId, version) {
    const st = store();
    if (!st) return [];
    const all = await loadKoSaved(chatId);
    const same = [version, ...all.filter(v => koScopeOf(v) === koScopeOf(version) && v.sig !== version.sig)].slice(0, KO_SAVED_MAX);
    const list = [...same, ...all.filter(v => koScopeOf(v) !== koScopeOf(version))].sort((a, b) => b.at - a.at);
    try { await st.setItem(koSavedKey(chatId), list); } catch (err) { console.warn(LOG_PREFIX, 'save translation', err); }
    return list;
}

async function deleteKoVersion(chatId, at) {
    const list = (await loadKoSaved(chatId)).filter(v => v.at !== at);
    try { await store()?.setItem(koSavedKey(chatId), list); } catch { /* ignore */ }
    return list;
}

function koStamp(at) {
    const d = new Date(at);
    return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// The read-only Korean window. With saved versions it gets a picker: which translation of this
// part, made when, and whether the memory changed since.
function showKoreanView(html, failed = 0, { versions = [], currentSig = '', chatId = chatMark(), onRetranslate = null, pickAt = null, scope = 'all' } = {}) {
    const c = ctx();
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="lm-root lm-manager lm-ko-view"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>한국어로 보기${scope !== 'all' ? ` <span class="lm-chip">${esc(KO_SCOPES[scope] || scope)}</span>` : ''}</h3></div>
  <div class="lm-ko-bar"></div>
  <p class="lm-hint lm-pane-intro"></p>
  <div id="lm_ko_body"></div></div>`;
    applyThemeMode(wrap.firstElementChild);
    const bar = wrap.querySelector('.lm-ko-bar');
    const intro = wrap.querySelector('.lm-pane-intro');
    const body = wrap.querySelector('#lm_ko_body');
    let list = versions.filter(v => koScopeOf(v) === scope);
    let shownAt = null;
    const show = (v) => {
        shownAt = v?.at || null;
        body.innerHTML = v ? v.html : html;
        const f = v ? v.failed : failed;
        const stale = v && currentSig && v.sig !== currentSig;
        intro.textContent = [
            v ? `${koStamp(v.at)}에 저장한 번역본이에요.` : '',
            stale ? '그 뒤로 기억이 바뀌어서 새 요약은 빠져 있을 수 있어요.' : (v && currentSig ? '지금 기억과 같아요.' : ''),
            f ? `${f}개는 번역하지 못해서 원문으로 보여줘요.` : '',
            '저장된 기억은 원래 언어 그대로예요. 이 화면은 읽기용 번역이에요.',
        ].filter(Boolean).join(' ');
        bar.querySelector('select')?.querySelectorAll('option').forEach(o => { o.selected = Number(o.value) === v?.at; });
        bar.querySelector('#lm_ko_del')?.toggleAttribute('hidden', !v);
    };
    const renderBar = () => {
        bar.innerHTML = `${list.length ? `<label class="lm-ko-pick"><span>저장된 번역본</span><select class="text_pole lm-quiet" id="lm_ko_ver">${list.map(v => `<option value="${v.at}">${koStamp(v.at)}${currentSig && v.sig === currentSig ? ' · 최신' : ''}</option>`).join('')}</select></label>` : ''}
          <span class="lm-spacer"></span>
          <button type="button" class="lm-toolbtn" id="lm_ko_html" title="보기 좋게 꾸민 웹 문서로 저장해요. 휴대폰·PC 브라우저에서 바로 열려요">${icon('download')}<span>파일로 저장</span></button>
          <button type="button" class="lm-toolbtn" id="lm_ko_md" title="글자만 담은 마크다운(.md) 파일로 저장해요">${icon('download')}<span>.md</span></button>
          ${onRetranslate ? `<button type="button" class="lm-toolbtn" id="lm_ko_new">${icon('sparkle')}<span>지금 기억으로 새로 번역</span></button>` : ''}
          ${list.length ? `<button type="button" class="lm-toolbtn lm-danger" id="lm_ko_del" title="이 번역본 지우기">${icon('trash')}</button>` : ''}`;
    };
    renderBar();
    show(pickAt ? list.find(v => v.at === pickAt) : (list.find(v => v.sig === currentSig && v.html === html) || null));
    bar.addEventListener('change', (e) => {
        if (e.target.id !== 'lm_ko_ver') return;
        show(list.find(v => v.at === Number(e.target.value)));
    });
    bar.addEventListener('click', async (e) => {
        const exp = e.target.closest('#lm_ko_html, #lm_ko_md');
        if (exp) {
            const at = shownAt || Date.now();
            const name = `elephant-ko-${scope}-${fileSafe(c.getCurrentChatId())}-${koFileStamp(at)}`;
            if (exp.id === 'lm_ko_html') downloadFile(`${name}.html`, koExportHtml(body.innerHTML, { scope, at, chat: c.getCurrentChatId() }), 'text/html');
            else downloadFile(`${name}.md`, koExportMd(body, { scope, at, chat: c.getCurrentChatId() }), 'text/markdown');
            return;
        }
        if (e.target.closest('#lm_ko_new')) {
            e.target.closest('#lm_ko_new').disabled = true;
            onRetranslate?.();
            return;
        }
        if (e.target.closest('#lm_ko_del')) {
            const at = Number(bar.querySelector('#lm_ko_ver')?.value);
            if (!at || !await lmConfirm('번역본 지우기', `${koStamp(at)}에 저장한 번역본을 지울까요? 기억은 그대로예요.`)) return;
            list = (await deleteKoVersion(chatId, at)).filter(v => koScopeOf(v) === scope);
            renderBar();
            show(list[0] || null);
            if (!list.length) body.innerHTML = '<div class="lm-empty">저장된 번역본이 없어요. "지금 기억으로 새로 번역"을 눌러 주세요.</div>';
        }
    });
    return new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true, allowVerticalScrolling: true, leftAlign: true }).show();
}

// The translation runs in the background, not behind a window: a popup in SillyTavern blocks the
// chat, so waiting inside one meant no chatting until every summary was translated. While it runs,
// a small notice stays in the corner with the progress (and the 한국어로 보기 button says so), so
// it is clear something is happening; the chat stays usable the whole time.
let koJob = null;

function koFileStamp(at) {
    const d = new Date(at);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

// A standalone page that reads well on a phone or a PC: light and dark, comfortable line length,
// a contents row at the top.
function koExportHtml(bodyHtml, { scope = 'all', at = Date.now(), chat = '' } = {}) {
    const part = scope === 'all' ? '기억 전부' : KO_SCOPES[scope];
    return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(`${part} · ${chat || '채팅'}`)}</title>
<style>
:root { --bg:#FBF8F2; --card:#FFFFFF; --ink:#24212B; --muted:#6B6675; --line:#E7E1D6; --accent:#9A6B2E; --chip:#F3ECDF; }
@media (prefers-color-scheme: dark) { :root { --bg:#18171C; --card:#222128; --ink:#EEEAE3; --muted:#ADA8B6; --line:#34323C; --accent:#E2B565; --chip:#2C2A33; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.75 "Pretendard", "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", system-ui, sans-serif; word-break: keep-all; overflow-wrap: anywhere; }
main { max-width: 760px; margin: 0 auto; padding: 32px 18px 64px; }
header.top { margin-bottom: 28px; padding-bottom: 16px; border-bottom: 2px solid var(--line); }
header.top h1 { margin: 0 0 6px; font-size: 26px; line-height: 1.3; letter-spacing: -0.02em; }
header.top p { margin: 0; color: var(--muted); font-size: 14px; }
nav { display: flex; flex-wrap: wrap; gap: 6px; margin: 14px 0 0; }
nav a { padding: 3px 12px; border-radius: 999px; background: var(--chip); color: var(--ink); text-decoration: none; font-size: 13px; }
.lm-ko-sec { margin: 0 0 36px; scroll-margin-top: 16px; }
.lm-ko-sec h4 { margin: 0 0 12px; font-size: 20px; letter-spacing: -0.02em; color: var(--accent); }
.lm-ko-node { margin: 0 0 10px; padding: 14px 16px; border: 1px solid var(--line); border-radius: 14px; background: var(--card); }
.lm-ko-node header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; margin-bottom: 4px; }
.lm-ko-node b { font-size: 17px; }
.lm-ko-node p { margin: 6px 0 0; }
.lm-chip { display: inline-block; padding: 0 9px; border-radius: 999px; background: var(--chip); color: var(--muted); font-size: 12px; font-weight: 600; }
.lm-range { color: var(--muted); font-size: 13px; }
.lm-hint { color: var(--muted); font-size: 14px; }
.lm-ko-list { margin: 0; padding: 0; list-style: none; }
.lm-ko-list li { padding: 10px 2px; border-bottom: 1px dashed var(--line); }
.lm-empty { color: var(--muted); }
footer { margin-top: 40px; color: var(--muted); font-size: 12.5px; }
@media print { body { background: #fff; color: #000; } .lm-ko-node { break-inside: avoid; } nav { display: none; } }
</style></head>
<body><main>
<header class="top"><h1>${esc(part)}</h1><p>${esc(chat)} · ${esc(koStamp(at))}에 번역 · 읽기용 번역본이에요. 원래 기억은 바뀌지 않았어요.</p><nav id="toc"></nav></header>
${bodyHtml}
<footer>코끼리를 생각하지마 · 한국어로 보기에서 저장</footer>
</main>
<script>
document.querySelectorAll('.lm-ko-sec').forEach(function (sec, i) {
  var h = sec.querySelector('h4'); if (!h) return; sec.id = 'sec' + i;
  var a = document.createElement('a'); a.href = '#sec' + i; a.textContent = h.textContent; document.getElementById('toc').appendChild(a);
});
</script>
</body></html>`;
}

// Text version of what the window shows: section headings, one heading per card, list items.
function koExportMd(root, { scope = 'all', at = Date.now(), chat = '' } = {}) {
    const part = scope === 'all' ? '기억 전부' : KO_SCOPES[scope];
    const out = [`# ${part} (한국어)`, '', `${chat} · ${koStamp(at)}에 번역 · 읽기용 번역본`, ''];
    const text = (el) => String(el?.textContent ?? '').replace(/[ \t]+/g, ' ').trim();
    const para = (el) => String(el?.innerHTML ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
    root.querySelectorAll('.lm-ko-sec').forEach(sec => {
        out.push(`## ${text(sec.querySelector('h4'))}`, '');
        sec.querySelectorAll(':scope > p').forEach(p => out.push(para(p), ''));
        sec.querySelectorAll('.lm-ko-node').forEach(node => {
            const head = node.querySelector('header');
            const title = text(node.querySelector('b'));
            const extra = head ? [...(head.children || [])].filter(el => el.tagName !== 'B').map(text).filter(Boolean) : [];
            out.push(`### ${title}${extra.length ? ` (${extra.join(' · ')})` : ''}`, '');
            node.querySelectorAll('p').forEach(p => out.push(para(p), ''));
        });
        sec.querySelectorAll('.lm-ko-list li').forEach(li => out.push(`- ${text(li)}`));
        out.push('');
    });
    return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

function koProgressText() {
    if (!koJob) return '';
    const part = koJob.scope === 'all' ? '기억 전부' : KO_SCOPES[koJob.scope];
    const code = part.charCodeAt(part.length - 1) - 0xAC00;
    const obj = code >= 0 && code <= 11171 && code % 28 ? '을' : '를';
    return `${part}${obj} 한국어로 옮기는 중이에요${koJob.total > 1 ? ` (${koJob.step}/${koJob.total})` : '…'} 그동안 채팅해도 돼요.`;
}

function updateKoProgress() {
    if (!koJob) return;
    const text = koProgressText();
    try { koJob.toast?.find?.('.toast-message')?.text(text); } catch { /* toast gone */ }
    document.querySelectorAll('.lm-ko-state').forEach(el => {
        el.textContent = `번역 중${koJob.total > 1 ? ` ${koJob.step}/${koJob.total}` : '…'}`;
        el.hidden = false;
    });
}

function startKoreanJob(parts, chatId) {
    if (koJob) return;
    const { sig, scope } = parts;
    koJob = { step: 0, total: 0, chatId, scope, toast: null };
    koJob.toast = toastr.info(koProgressText(), APP_NAME, { timeOut: 0, extendedTimeOut: 0, tapToDismiss: false, closeButton: false });
    updateKoProgress();
    logActivity('model', `한국어로 보기(${KO_SCOPES[scope]}): 번역 시작`);
    (async () => {
        try {
            const tr = await translateTexts(parts.jobs, 'Korean', { onProgress: (i, n) => { koJob.step = i; koJob.total = n; updateKoProgress(); } });
            const html = parts.render(tr);
            const failed = tr.failed || 0;
            const at = Date.now();
            const versions = await saveKoVersion(chatId, { at, sig, html, failed, scope });
            logActivity('model', `한국어로 보기(${KO_SCOPES[scope]}): 번역 끝${failed ? ` (${failed}개 실패)` : ''}, ${koStamp(at)}에 저장`);
            if (!stillSameChat(chatId)) {
                toastr.success('한국어 번역이 끝나서 저장했어요. 그 채팅에서 \'한국어로 보기\'를 누르면 바로 열려요.', APP_NAME, { timeOut: 8000 });
                return;
            }
            toastr.success(`${scope === 'all' ? '' : `${KO_SCOPES[scope]} `}한국어 번역이 끝나서 저장했어요${failed ? ` (${failed}개는 원문)` : ''}.`, APP_NAME, { timeOut: 4000 });
            // Open it right away; the chat is usable again as soon as the window is closed.
            showKoreanView(html, failed, { versions, currentSig: sig, chatId, pickAt: at, scope, onRetranslate: () => retranslateKorean(scope) });
        } catch (err) {
            if (String(err?.message) === 'aborted') toastr.info('한국어 번역을 멈췄어요. 다시 누르면 남은 부분만 이어서 번역해요.', APP_NAME);
            else reportError('한국어 번역 실패', err);
        } finally {
            try { if (koJob?.toast) toastr.clear(koJob.toast); } catch { /* ignore */ }
            koJob = null;
            document.querySelectorAll('.lm-ko-state').forEach(el => { el.hidden = true; });
        }
    })();
}

// "Translate again": forget the cached copies of this part's texts so changed wording is redone.
function retranslateKorean(scope = 'all') {
    const memory = getMemory(false);
    if (!memory) return;
    if (koJob) return toastr.info(koProgressText(), APP_NAME);
    const parts = koreanViewParts(memory, scope);
    for (const t of parts.jobs) TRANSLATE_CACHE.delete(`Korean\u0000${t}`);
    startKoreanJob(parts, chatMark());
}

async function openKoreanView(memory, scope = 'all') {
    if (!KO_SCOPES[scope]) scope = 'all';
    if (!koScopeCount(memory, scope)) {
        return toastr.info(scope === 'all' ? '아직 한국어로 볼 기억이 없어요.' : `${KO_SCOPES[scope]}에 아직 내용이 없어요.`);
    }
    if (koJob) return toastr.info(koProgressText(), APP_NAME);
    const chatId = chatMark();
    const parts = koreanViewParts(memory, scope);
    const sig = parts.sig;
    let versions = (await loadKoSaved(chatId));
    const mine = () => versions.filter(v => koScopeOf(v) === scope);
    const retranslate = () => retranslateKorean(scope);
    // Everything already translated this session: show it now, and keep a dated copy.
    const ready = await translateTexts(parts.jobs, 'Korean', { cacheOnly: true });
    if (ready) {
        const html = parts.render(ready);
        let pickAt = mine().find(v => v.sig === sig)?.at || null;
        if (!pickAt) { pickAt = Date.now(); versions = await saveKoVersion(chatId, { at: pickAt, sig, html, failed: ready.failed || 0, scope }); }
        return showKoreanView(html, 0, { versions, currentSig: sig, chatId, pickAt, scope, onRetranslate: retranslate });
    }
    // A saved translation of this part exists: open it right away (the one matching the current
    // memory first). Only translate again when the memory changed and the user asks.
    if (mine().length) {
        const match = mine().find(v => v.sig === sig);
        if (!match) toastr.info('저장된 번역본을 먼저 보여줄게요. 그 뒤로 기억이 바뀌었으면 "지금 기억으로 새로 번역"을 누르세요.', APP_NAME, { timeOut: 6000 });
        return showKoreanView('', 0, { versions, currentSig: sig, chatId, pickAt: (match || mine()[0]).at, scope, onRetranslate: () => startKoreanJob(parts, chatId) });
    }
    startKoreanJob(parts, chatId);
}

// The 한국어로 보기 button in the 기억장 header: everything, or one part.
function koMenuHtml(memory) {
    const items = Object.entries(KO_SCOPES).map(([k, label]) => {
        const n = koScopeCount(memory, k);
        return `<button type="button" class="lm-toolbtn" data-ko-scope="${k}" ${n ? '' : 'disabled'}>${k === 'all' ? icon('wiki') : '<span class="lm-ko-dot" aria-hidden="true"></span>'}<span>${esc(label)}</span>${k === 'all' ? '' : `<span class="lm-count">${n}</span>`}</button>${k === 'all' ? '<hr>' : ''}`;
    }).join('');
    return `<details class="lm-menu lm-ko-menu">
        <summary class="lm-toolbtn" title="요약·기록·위키를 한국어로 번역해서 읽어요. 저장된 기억은 그대로예요">${icon('wiki')}<span>한국어로 보기</span><span class="lm-ko-state lm-chip" ${koJob ? '' : 'hidden'}>${koJob ? `번역 중${koJob.total > 1 ? ` ${koJob.step}/${koJob.total}` : '…'}` : ''}</span></summary>
        <div class="lm-menu-list" role="menu"><p class="lm-menu-cap">무엇을 한국어로 볼까요?</p>${items}</div>
      </details>`;
}

// v2.8.13: the long lists (characters, timeline, records, events, archive) are drawn only when
// their tab is first opened. With a big memory they were more than ten thousand screen elements,
// built and laid out on every open even though only the first tab shows. Given a Map, the lists
// go into it instead of the page; openManager puts each one in when its tab is chosen.
const LAZY_LISTS = { cast: ['lm_cast'], timeline: ['lm_timeline'], ledger: ['lm_entries'], events: ['lm_events'], archive: ['lm_archive'] };

function managerHtml(memory, lazy = null) {
    const later = (id, inner) => {
        if (!lazy) return inner;
        lazy.set(id, inner);
        return '';
    };
    const f = memory.frame;
    const sc = memory.ledger.scene;
    const archive = memory.archive.slice(-100).reverse()
        .map(a => `
<article class="lm-result lm-arch lm-item" data-archive-id="${esc(a.id)}">
  <header>${selBox()}<span class="lm-chip lm-chip-archive">${a.kind === 'ledger' ? '기록' : '요약'}</span>${a.rewound ? '<span class="lm-chip" title="지운 메시지 때문에 되감은 요약이에요. 회상에는 쓰지 않아요">되감음</span>' : ''}<span class="lm-range">${a.from === -1 ? '이전 채팅' : a.from < 0 ? '원본 삭제됨' : `#${a.from ?? '?'}~#${a.to ?? '?'}`}</span><span class="lm-spacer"></span>${deleteButton()}</header>
  <p><b>${esc(a.title)}</b><br><span class="lm-arch-text">${esc(a.text)}</span>${a.knownBy?.length || a.due ? `<br><small class="lm-hint">${esc([a.knownBy?.length && `아는 사람: ${asList(a.knownBy).join(', ')}`, a.due && `기한: ${a.due}`].filter(Boolean).join(' · '))}</small>` : ''}</p>
  <div class="lm-card-foot"><button type="button" class="lm-link-btn lm-to-note" title="이 내용을 '꼭 기억할 것'에 넣어요. 요약·정리를 해도 그대로 남고 답변마다 AI에게 전달돼요">${icon('pin')}꼭 기억할 것으로</button></div>
</article>`).join('');
    const frameModes = Object.entries(FRAME_MODES).map(([value, label]) => {
        const [name, desc] = label.split(' (');
        return `<label class="lm-mode"><input type="radio" name="lm_f_mode" value="${value}" ${value === f.mode ? 'checked' : ''}><span class="lm-mode-name">${esc(name)}</span><span class="lm-mode-desc">${esc((desc || '').replace(/\)$/, ''))}</span></label>`;
    }).join('');
    const wikiPages = (memory.wiki?.pages || []).slice().sort((x, y) => Object.keys(WIKI_TYPES).indexOf(x.type) - Object.keys(WIKI_TYPES).indexOf(y.type) || x.title.localeCompare(y.title));
    const tab = (id, ic, label, count = null, active = false) =>
        `<button type="button" class="lm-tab ${active ? 'active' : ''}" data-lm-tab="${id}" role="tab">${icon(ic)}<span>${label}</span>${count === null ? '' : `<span class="lm-count">${count}</span>`}</button>`;
    const tool = (id, ic, label, extra = '', title = '') =>
        `<button type="button" class="lm-toolbtn ${extra}" id="${id}" ${title ? `title="${esc(title)}"` : ''}>${icon(ic)}<span>${label}</span></button>`;
    return `
<div class="lm-root lm-manager">
  <div class="lm-manager-head">
    <h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>코끼리의 기억장</h3>
    <div class="lm-manager-tools">
      ${koMenuHtml(memory)}
      ${tool('lm_backups', 'backup', '백업')}
      <details class="lm-menu">
        <summary class="lm-toolbtn" aria-label="더보기"><span class="lm-dots" aria-hidden="true">⋯</span><span>더보기</span></summary>
        <div class="lm-menu-list" role="menu">
          ${tool('lm_export', 'export', '내보내기')}
          ${tool('lm_import', 'import', '가져오기')}
          <hr>
          ${tool('lm_handoff_save', 'handoff', '새 채팅으로 이어가기', '', '이 기억을 저장해 두고, 같은 캐릭터로 새 채팅을 열 때 이어받아요')}
          ${tool('lm_handoff_load', 'receive', '이전 채팅 기억 이어받기', '', '저장해 둔 이전 채팅의 기억을 이 채팅으로 가져와요')}
          ${tool('lm_merge', 'merge', '다른 채팅 기억 합치기', '', '다른 채팅이나 파일의 기억을 지금 기억에 더해요')}
          ${tool('lm_import_old', 'import', '예전 요약 가져오기', '', '다른 확장이나 손으로 적어 둔 줄거리 요약을 "지금까지의 이야기"로 넣고 그 뒤부터 이어 요약해요')}
          ${tool('lm_storydoc', 'download', '이야기 정리본 (.md)', '', '인물·설정·줄거리·타임라인·기록부를 사람이 읽는 문서 하나로 받아요. API를 쓰지 않아요')}
          <hr>
          ${tool('lm_cut', 'scissors', '이 지점 이후 기억 지우기', '', '정한 메시지까지의 기억만 남기고 그 뒤를 요약한 기억을 지워요. 분기한 채팅에 원래 채팅의 뒷이야기가 따라왔을 때')}
          ${tool('lm_align_lang', 'sparkle', '기억을 요약 언어로 맞추기', '', '요약 언어와 다른 말로 적힌 기억을 요약 언어로 옮겨요. 다시 요약하지 않아도 돼요')}
          <hr>
          ${tool('lm_unhide_all', 'undo', '숨긴 메시지 모두 보이기', '', '이 채팅에서 숨겨진 메시지를 모두 다시 보이게 해요. 코끼리가 숨긴 것, 직접 숨긴 것 모두요. 기억은 그대로예요')}
          ${tool('lm_diag', 'alert', '진단 정보 복사', '', '버그를 알려 줄 때 붙여 넣을 정보(버전·설정·개수·최근 오류)를 복사해요. 이야기 내용·이름·API 키는 빼요')}
          ${tool('lm_reset', 'reset', '초기화 (골라서)', 'lm-toolbtn-danger', '요약·위키·기록부처럼 지울 것만 골라 초기화해요')}
        </div>
      </details>
      <input type="file" id="lm_import_file" accept=".json,application/json" hidden>
    </div>
  </div>
  <div class="lm-fixbar">
    <button type="button" class="lm-fixbtn lm-fixbtn-main" id="lm_audit" title="기억을 나눠서 캐릭터 카드·지난 요약·최근 대화와 하나씩 맞춰 보고, 찾은 것은 원래 대화로 한 번 더 확인해요. 고칠 곳을 먼저 보여줘요">${icon('shield')}<span><b>기억 점검해서 고치기</b><small>AI가 틀리거나 낡은 곳을 찾아줘요</small></span></button>
    <button type="button" class="lm-fixbtn" id="lm_fix_words" title="&quot;지금은 3월이야&quot;처럼 말로 적으면 고칠 곳을 먼저 보여주고, 확인하면 고쳐요">${icon('userpen')}<span><b>말로 기억 고치기</b><small>고칠 내용을 말로 적으면 바꿔줘요</small></span></button>
    <button type="button" class="lm-fixbtn" id="lm_fun" title="요약을 원래 대화와 나란히 읽고, 빠진 농담·놀란 순간·긴장을 찾아 한 문장씩 넣어요. 먼저 보여주고, 고른 것만 넣어요">${icon('sparkle')}<span><b>요약에 재미 살리기</b><small>빠진 농담·긴장을 다시 넣어요</small></span></button>
  </div>

  <div class="lm-tabs lm-tabs-line lm-tabs-sticky" role="tablist">
    ${tab('frame', 'frame', '작품 설정', null, true)}
    ${tab('cast', 'userpen', '캐릭터', memory.cast.length)}
    ${tab('timeline', 'timeline', '타임라인', memory.timeline.length)}
    ${tab('ledger', 'ledger', '기록부', memory.ledger.entries.length)}
    ${tab('shifts', 'graph', '관계·변화', (memory.shifts || []).length || null)}
    ${tab('hooks', 'hook', '복선', (memory.hooks || []).filter(h => h.status !== 'resolved').length)}
    ${tab('events', 'events', '사건', memory.events.length)}
    ${tab('wiki', 'wiki', '위키', wikiPages.length)}
    ${tab('ask', 'ask', '질문')}
    ${getSettings().lockerEnabled ? tab('locker', 'locker', '사물함', memory.ledger.entries.filter(e => e.cat === 'item' && !e.gone).length + memory.events.filter(e => e.mail).length || null) : ''}
    ${tab('archive', 'archive', '보관함', memory.archive.length)}
  </div>

  <section class="lm-pane active" data-lm-pane="frame" role="tabpanel">
    <p class="lm-hint lm-pane-intro">여기 적은 내용은 요약할 때와 대화할 때 모두 AI에게 전달돼요.</p>
    <div class="lm-modes" role="radiogroup" aria-label="작품 유형">${frameModes}</div>
    <div class="lm-card-group">
      <div class="lm-field lm-field-stack">
        <div class="lm-field-text"><span class="lm-field-label">원작 제목</span></div>
        <input class="text_pole" id="lm_f_work" value="${esc(f.work)}" placeholder="2차 창작일 때 원작 이름">
      </div>
    </div>
    <h4 class="lm-subhead">세계와 언어</h4>
    <div class="lm-card-group lm-world">
      <div class="lm-field lm-field-stack lm-span-2">
        <div class="lm-field-text"><span class="lm-field-label">대화 방식</span><span class="lm-hint">톡·문자·전화로 진행하는 채팅이면 요약과 검사를 그에 맞게 해요. 자동이면 최근 메시지로 알아봐요 (지금: ${esc(MEDIUMS[storyMedium({ medium: 'auto' })])})</span></div>
        <select class="text_pole" id="lm_f_medium">${selectOptions(MEDIUMS, f.medium || 'auto')}</select>
      </div>
      ${ctx().groupId ? '' : `<div class="lm-field lm-field-stack lm-span-2">
        <div class="lm-field-text"><span class="lm-field-label">이 카드가 연기하는 인물</span><span class="lm-hint">다인봇·시뮬레이션·RPG처럼 카드 하나가 여러 인물을 연기하면, 카드 이름을 인물로 기록하지 않고 대사마다 실제 인물에게 붙여요 (지금: ${ensembleCardName(memory) ? '여러 인물' : '한 인물'})</span></div>
        <select class="text_pole" id="lm_f_cardkind">${selectOptions(CARD_KINDS, f.cardKind || 'auto')}</select>
      </div>`}
      <div class="lm-field lm-field-stack">
        <div class="lm-field-text"><span class="lm-field-label">시대</span></div>
        <select class="text_pole" id="lm_f_era">${selectOptions(ERAS, f.era)}</select>
      </div>
      <div class="lm-field lm-field-stack">
        <div class="lm-field-text"><span class="lm-field-label">세계 문화권</span><span class="lm-hint">이야기 속 사람들이 사는 곳</span></div>
        <select class="text_pole" id="lm_f_culture">${selectOptions(CULTURES, f.culture)}</select>
        <input class="text_pole" id="lm_f_culture_custom" value="${esc(f.cultureCustom)}" placeholder="직접 입력 (예: 1920년대 상하이)" ${f.culture === 'custom' ? '' : 'hidden'}>
      </div>
      <div class="lm-field lm-field-stack">
        <div class="lm-field-text"><span class="lm-field-label">채팅에 쓰는 언어</span><span class="lm-hint">글로 쓰는 언어일 뿐, 인물의 국적과는 별개예요</span></div>
        <select class="text_pole" id="lm_f_lang">${selectOptions(STORY_LANGUAGES, f.storyLanguage)}</select>
      </div>
      <div class="lm-field lm-field-stack">
        <div class="lm-field-text"><span class="lm-field-label">이름 표기</span></div>
        <select class="text_pole" id="lm_f_names">${selectOptions(NAME_STYLES, f.nameStyle)}</select>
      </div>
      <div class="lm-field lm-field-stack lm-span-2">
        <div class="lm-field-text"><span class="lm-field-label">시대 · 상황 설명</span><span class="lm-hint">예: 2024년 도쿄, 고등학교 2학년 봄 / 전쟁 직후의 항구 도시</span></div>
        <textarea class="text_pole" id="lm_f_era_detail" rows="2" placeholder="언제, 어디서, 어떤 상황인지">${esc(f.eraDetail)}</textarea>
      </div>
      <p class="lm-hint lm-span-2 lm-example">일본 만화 2차 창작이라면 <b>세계 문화권: 일본</b>, <b>채팅 언어: 한국어</b>로 두세요. 인물들은 일본 현대 사회에서 살지만, 대사와 서술은 한국어로 써요.</p>
    </div>
    <h4 class="lm-subhead">인물과 배경</h4>
    <div class="lm-card-group">
      <div class="lm-field lm-field-stack">
        <div class="lm-field-text"><span class="lm-field-label">캐릭터 소개</span><span class="lm-hint">누가 어떤 캐릭터인지, 이 이야기에서의 관계까지</span></div>
        <textarea class="text_pole" id="lm_f_characters" rows="5" placeholder="예: 레온: 원작 주인공. 무뚝뚝하지만 동료를 아낌. 이 이야기에서는 유저의 소꿉친구.">${esc(f.characters)}</textarea>
      </div>
      <div class="lm-field lm-field-stack">
        <div class="lm-field-text"><span class="lm-field-label">배경 · AU 설정</span><span class="lm-hint">AU나 자유 2차 창작일 때 바뀐 세계관</span></div>
        <textarea class="text_pole" id="lm_f_au" rows="3" placeholder="예: 현대 대학가, 마법은 존재하지 않음">${esc(f.au)}</textarea>
      </div>
      <div class="lm-field lm-field-stack">
        <div class="lm-field-text"><span class="lm-field-label">기타 메모</span></div>
        <textarea class="text_pole" id="lm_f_notes" rows="2">${esc(f.notes)}</textarea>
      </div>
    </div>
    ${tool('lm_f_save_char', 'userpen', '이 캐릭터의 기본값으로 저장', 'lm-toolbtn-wide', '이 캐릭터로 새 채팅을 열 때 자동으로 불러와요')}
  </section>

  <section class="lm-pane" data-lm-pane="cast" role="tabpanel">
    <div class="lm-wiki-tools">
      ${tool('lm_cast_extract', 'sparkle', '캐릭터 카드에서 캐해 정리', 'lm-toolbtn-accent', '카드 설명·성격·예시 대화를 읽고 핵심 캐해와 말투를 채워요. 이미 적힌 칸은 건드리지 않아요')}
      ${tool('lm_cast_harvest', 'ask', '원본 대사에서 말투 다시 모으기', '', '숨겨진 원본 메시지에서 캐릭터마다 대사를 골고루 뽑아 말투 설명과 대사 샘플을 채워요. 다시 요약하지 않아요')}
      ${tool('lm_follow', 'target', `성격 기준: ${esc(followLabel(memory))}`, '', '카드 설명대로 할지, 채팅의 한 부분대로 할지 골라요')}
      ${tool('lm_cast_clean', 'ledger', '인물 기록 정리', '', '기록부 인물 항목에서 성격을 새로 규정한 표현을 걷어내요. 적용 전에 미리 보여줘요')}
      ${tool('lm_address_table', 'table', '호칭표', '', '누가 누구를 뭐라고 부르는지 한눈에 봐요')}
      ${tool('lm_cast_add', 'plus', '인물 추가')}
    </div>
    <div class="lm-health" id="lm_cast_health">${castHealthHtml(memory)}</div>
    <p class="lm-hint lm-pane-intro">요약은 사건만 기록하고, 성격과 말투는 여기 적힌 대로 지켜요. 장면에 있는 인물은 대사 샘플까지 함께 AI에게 보여줘요.${getSettings().voiceEnabled ? '' : ' <b>지금은 설정 → 챙길 것 탭의 "캐해 보존"이 꺼져 있어요.</b>'}</p>
    ${memory.cast.length ? bulkBar('cast') : ''}
    <div id="lm_cast" class="lm-list">${later('lm_cast', memory.cast.map(castCard).join('') || '<div class="lm-empty lm-cast-empty">아직 정리된 캐릭터가 없어요. 위 버튼으로 캐릭터 카드에서 정리하거나, 첫 압축 때 자동으로 정리돼요.</div>')}</div>
  </section>

  <section class="lm-pane" data-lm-pane="timeline" role="tabpanel">
    <div class="lm-wiki-tools">
      ${tool('lm_chron', 'calendar', '연표로 보기', '', '작중 시간 순서로 묶어서 보여줘요')}
      ${tool('lm_tgraph', 'graph', '연표 그래프', '', '작중 시간을 가로축으로, 인물이나 장소를 줄로 나눠 사건을 점으로 찍어 보여줘요')}
      ${tool('lm_ttable', 'table', '표로 보기', '', '장면이나 사건을 시간·장소·인물·내용 칸으로 나눠 표로 보여줘요. 복사하거나 파일로 저장할 수 있어요')}
      ${verifyCounts(memory).total ? '' : tool('lm_verify', 'shield', '요약 검수', '', '요약·사건·기록부를 원본과 대조해서 틀린 곳을 찾고 그 부분만 고쳐요')}
      ${tool('lm_memtest', 'target', '기억력 시험', '', '옛 대화에서 문제를 내고 기억만으로 맞혀 봐요. 설정이나 모델을 바꾼 뒤 점수를 비교할 수 있어요')}
    </div>
    ${verifyStatusLine(memory)}
    ${staleCardHtml(memory)}
    ${sagaEditorHtml(memory)}
    ${memory.timeline.length ? bulkBar('timeline', `<label class="lm-restore" title="기억을 지울 때 그 기억에 들어 있던 원본 메시지를 어떻게 할지 골라요. 어느 쪽이든 그 구간은 다시 요약할 수 있어요. 가장 최근 기억이면 압축으로, 중간 기억이면 타임라인의 '요약 없음' 칸에서요"><span>지운 기억의 원본</span><select id="lm_restore_mode" class="text_pole lm-quiet"><option value="hidden">숨긴 채로 두기</option><option value="show">다시 보이기</option></select></label>`) : ''}
    <div id="lm_timeline" class="lm-timeline lm-list">${later('lm_timeline', timelineCards(memory) || '<div class="lm-empty">아직 기억한 이야기가 없어요. 패널에서 압축을 누르면 여기에 차곡차곡 쌓여요.</div>')}</div>
  </section>

  <section class="lm-pane" data-lm-pane="shifts" role="tabpanel">
    ${shiftsPaneHtml(memory)}
  </section>

  <section class="lm-pane" data-lm-pane="ledger" role="tabpanel">
    <div class="lm-remember-callout">
      <div class="lm-remember-callout-text"><b>${icon('pin')}꼭 기억할 것 <span id="lm_note_count">${memory.ledger.entries.filter(e => e.cat === 'note').length}</span>개</b><span class="lm-hint">절대 잊으면 안 되는 것을 적어 두면 요약·정리를 해도 그대로 남고, 답변마다 AI에게 늘 전달돼요. 타임라인·사건·보관함 카드의 '꼭 기억할 것으로' 버튼으로도 넣을 수 있어요.</span></div>
      <button type="button" class="menu_button lm-btn lm-btn-primary" id="lm_note_add">${icon('plus')}<span>추가</span></button>
    </div>
    <div class="lm-wiki-tools">
      ${tool('lm_relmap', 'graph', '관계도 보기', '', '관계 항목을 드라마 인물 관계도처럼 그려요')}
      ${getSettings().statusMode !== 'off' ? tool('lm_statuslog', 'calendar', '상태창 기록', '', '답변에서 읽은 상태창을 모아 봐요') : ''}
      ${getSettings().statusMode !== 'off' ? tool('lm_statusdetect', 'search', '상태창 자동 인식', '', '이 채팅의 상태창 모양을 찾아 고정해요') : ''}
    </div>
    ${(() => {
        const bar = getSettings().statusMode !== 'off' ? latestStatus(memory) : null;
        return bar ? `<div class="lm-status-latest lm-status-inline"><span class="lm-field-label">가장 최근 상태창 · #${bar.at}</span><pre>${esc(bar.raw)}</pre><span class="lm-hint">답변마다 새로 읽어요. 아래 칸은 요약할 때 정리한 상황이에요</span></div>` : '';
    })()}
    <div class="lm-scene">
      <div class="lm-field lm-field-stack"><div class="lm-field-text"><span class="lm-field-label">시간</span></div><textarea rows="${growRows(sc.time)}" class="text_pole lm-grow" id="lm_s_time">${esc(sc.time)}</textarea></div>
      <div class="lm-field lm-field-stack"><div class="lm-field-text"><span class="lm-field-label">장소</span></div><textarea rows="${growRows(sc.place)}" class="text_pole lm-grow" id="lm_s_place">${esc(sc.place)}</textarea></div>
      <div class="lm-field lm-field-stack"><div class="lm-field-text"><span class="lm-field-label">함께 있는 인물</span></div><textarea rows="${growRows(sc.present)}" class="text_pole lm-grow" id="lm_s_present">${esc(sc.present)}</textarea></div>
      <div class="lm-field lm-field-stack"><div class="lm-field-text"><span class="lm-field-label">분위기</span></div><textarea rows="${growRows(sc.mood)}" class="text_pole lm-grow" id="lm_s_mood">${esc(sc.mood)}</textarea></div>
    </div>
    ${canonPanelHtml(memory)}
    ${bulkBar('ledger')}
    <div id="lm_entries" class="lm-list">${later('lm_entries', ledgerGroups(memory))}</div>
  </section>

  <section class="lm-pane" data-lm-pane="hooks" role="tabpanel">
    ${hooksPaneHtml(memory)}
  </section>

  <section class="lm-pane" data-lm-pane="events" role="tabpanel">
    <div class="lm-search">${icon('search')}<input class="text_pole lm-filter" id="lm_event_filter" placeholder="사건 찾기: 이름, 장소, 물건" aria-label="사건 찾기"></div>
    <p class="lm-hint lm-pane-intro">회상 검색에 쓰이는 개별 사건이에요. <span id="lm_events_note" aria-live="polite">전체 ${memory.events.length.toLocaleString()}개 중 최근 ${Math.min(memory.events.length, EVENTS_PAGE).toLocaleString()}개를 보여줘요. 찾기는 전체에서 해요.</span></p>
    ${memory.events.length ? bulkBar('events') : ''}
    <div id="lm_events" class="lm-list">${later('lm_events', memory.events.slice(-EVENTS_PAGE).reverse().map(eventRow).join('') || '<div class="lm-empty">아직 사건이 없어요. 회상 탭에서 사건 추출을 켜고 압축하면 생겨요.</div>')}</div>
    <button type="button" class="menu_button lm-btn lm-events-more" id="lm_events_more"${memory.events.length > EVENTS_PAGE ? '' : ' hidden'}>${icon('plus')}<span>지난 사건 ${EVENTS_PAGE}개 더 보기</span></button>
  </section>

  <section class="lm-pane" data-lm-pane="wiki" role="tabpanel">
    <div class="lm-wiki-tools">
      ${tool('lm_wiki_build', 'sparkle', wikiPages.length ? '위키 업데이트' : '위키 만들기', 'lm-toolbtn-accent')}
      ${tool('lm_wiki_md', 'download', '.md')}
      ${tool('lm_wiki_html', 'download', '.html')}
      ${wikiPages.length && needsTranslation(memory) ? `<button type="button" class="lm-toolbtn" data-ko-scope="wiki" title="위키만 한국어로 번역해서 읽어요">${icon('wiki')}<span>한국어로</span></button>` : ''}
      ${wikiPages.length ? tool('lm_wiki_reset', 'reset', '위키 초기화', 'lm-toolbtn-danger', '위키 문서를 모두 지워요. 기록부와 사건은 그대로예요') : ''}
    </div>
    <p class="lm-hint lm-pane-intro">기록부·사건·캐릭터·타임라인을 모아 인물, 장소, 물건을 문서로 정리해요. 다시 누르면 바뀐 문서만 새로 써요.${memory.wiki?.updatedAt ? ` 마지막 정리: ${new Date(memory.wiki.updatedAt).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}</p>
    ${wikiPages.length ? `<div class="lm-search">${icon('search')}<input class="text_pole lm-filter" id="lm_wiki_filter" placeholder="위키 찾기" aria-label="위키 찾기"></div>${bulkBar('wiki')}` : ''}
    <div id="lm_wiki" class="lm-list">${wikiPagesHtml(memory, wikiPages) || '<div class="lm-empty">아직 위키가 없어요. 위키 만들기를 눌러 정리해 보세요.</div>'}</div>
  </section>

  <section class="lm-pane" data-lm-pane="ask" role="tabpanel">
    ${askPanelHtml(memory)}
  </section>

  ${getSettings().lockerEnabled ? `<section class="lm-pane" data-lm-pane="locker" role="tabpanel">${lockerTabHtml(memory)}</section>` : ''}

  <section class="lm-pane" data-lm-pane="archive" role="tabpanel">
    <p class="lm-hint lm-pane-intro">압축하면서 줄어든 옛 요약이에요. 회상 검색에 쓰이고, 최근 100개를 보여줘요.</p>
    ${archive ? bulkBar('archive') : ''}
    <div class="lm-results lm-list" id="lm_archive">${later('lm_archive', archive || '<div class="lm-empty">비어 있어요.</div>')}</div>
  </section>
</div>`;
}

function collectManager(root, memory) {
    const out = structuredClone(memory);
    out.frame = {
        mode: root.querySelector('input[name="lm_f_mode"]:checked')?.value || 'original',
        work: root.querySelector('#lm_f_work').value,
        characters: root.querySelector('#lm_f_characters').value,
        au: root.querySelector('#lm_f_au').value,
        notes: root.querySelector('#lm_f_notes').value,
        era: root.querySelector('#lm_f_era').value,
        eraDetail: root.querySelector('#lm_f_era_detail').value,
        culture: root.querySelector('#lm_f_culture').value,
        cultureCustom: root.querySelector('#lm_f_culture_custom').value,
        storyLanguage: root.querySelector('#lm_f_lang').value,
        nameStyle: root.querySelector('#lm_f_names').value,
        medium: root.querySelector('#lm_f_medium')?.value || 'auto',
        cardKind: root.querySelector('#lm_f_cardkind')?.value || memory.frame?.cardKind || 'auto',
    };
    out.saga = collectSaga(root, memory);
    // A list whose tab was never opened was not changed: keep it as it is (v2.8.13).
    const unopened = (id) => root.querySelector(`#${id}`)?.dataset.lmLazy === '1';
    const byId = new Map(memory.timeline.map(n => [n.id, n]));
    if (!unopened('lm_timeline')) out.timeline = [...root.querySelectorAll('#lm_timeline .lm-node')]
        .filter(card => !card.classList.contains('lm-deleted'))
        .map(card => {
            const original = byId.get(card.dataset.nodeId);
            const text = card.querySelector('.lm-text').value.trim();
            return {
                ...original,
                review: text === original.text ? original.review : pruneReview(original.review, text),
                title: oneLine(card.querySelector('.lm-title').value) || original.title,
                when: oneLine(card.querySelector('.lm-when')?.value ?? original.when),
                importance: readImp(card),
                pinned: card.querySelector('.lm-pin').checked,
                text: card.querySelector('.lm-text').value.trim(),
                keywords: card.querySelector('.lm-kw').value.split(/[,，、]/).map(k => k.trim()).filter(k => k.length >= 2),
            };
        })
        .filter(n => n.text);
    // v2.8.21: the scene keeps its "as of" mark (losing it made every saved scene look old, so it
    // was left out of the prompt). A box the user did not touch keeps what the memory has now; a
    // changed one describes the story as it is at the newest message.
    let sceneEdited = false;
    for (const field of ['time', 'place', 'present', 'mood']) {
        const el = root.querySelector(`#lm_s_${field}`);
        const value = oneLine(el.value);
        if (value === String(el.defaultValue ?? '').trim()) continue;
        out.ledger.scene[field] = value;
        sceneEdited = true;
    }
    if (sceneEdited) out.ledger.scene.at = Math.max(0, ctx().chat.length - 1);
    const entriesById = new Map(memory.ledger.entries.map(e => [e.id, e]));
    if (!unopened('lm_entries')) out.ledger.entries = [...root.querySelectorAll('#lm_entries .lm-entry')]
        .filter(row => !row.classList.contains('lm-deleted'))
        .map(row => {
            const original = entriesById.get(row.dataset.entryId) || { updatedAt: memory.cursor };
            return {
                ...original,
                id: row.dataset.entryId,
                cat: row.querySelector('.lm-cat').value,
                key: oneLine(row.querySelector('.lm-key').value),
                value: row.querySelector('.lm-val').value.trim(),
                importance: readImp(row),
                status: row.querySelector('.lm-closed').checked ? 'closed' : 'open',
                pinned: row.querySelector('.lm-pin').checked,
                knownBy: row.querySelector('.lm-known') ? toList(row.querySelector('.lm-known').value) : (original.knownBy || []),
                due: row.querySelector('.lm-due') ? row.querySelector('.lm-due').value.trim() : (original.due || ''),
                label: row.querySelector('.lm-rlabel') ? row.querySelector('.lm-rlabel').value.trim().slice(0, 60) : (original.label || ''),
                tone: row.querySelector('.lm-rtone') ? row.querySelector('.lm-rtone').value : (original.tone || ''),
            };
        })
        .filter(e => e.key && e.value);
    const shown = new Map();
    root.querySelectorAll('#lm_events .lm-event').forEach(row => shown.set(row.dataset.eventId, row));
    out.events = memory.events
        .map(e => {
            const row = shown.get(e.id);
            if (!row) return e;
            if (row.classList.contains('lm-deleted')) return null;
            return { ...e, text: row.querySelector('.lm-text').value.trim(), importance: readImp(row) };
        })
        .filter(e => e && e.text);
    const goneShifts = new Set([...root.querySelectorAll('#lm_shifts .lm-shift.lm-deleted')].map(row => row.dataset.shiftId));
    out.shifts = (memory.shifts || []).filter(x => !goneShifts.has(x.id));
    const castById = new Map((memory.cast || []).map(m => [m.id, m]));
    if (!unopened('lm_cast')) out.cast = [...root.querySelectorAll('#lm_cast .lm-cast')]
        .filter(card => !card.classList.contains('lm-deleted'))
        .map(card => {
            const original = castById.get(card.dataset.castId) || emptyCastMember('');
            const quotes = [...card.querySelectorAll('.lm-quote-row')]
                .filter(row => !row.classList.contains('lm-deleted'))
                .map(row => {
                    const q = (root.__castQuotes?.get(card.dataset.castId) || original.quotes)[Number(row.dataset.q)];
                    return q ? { ...q, pinned: row.classList.contains('lm-q-pinned') } : null;
                })
                .filter(Boolean);
            return {
                ...original,
                id: card.dataset.castId,
                name: oneLine(card.querySelector('.lm-cast-name').value),
                core: card.querySelector('.lm-cast-core').value.trim(),
                speech: card.querySelector('.lm-cast-speech').value.trim(),
                self: (card.querySelector('.lm-cast-self')?.value ?? original.self ?? '').trim(),
                calls: card.querySelector('.lm-cast-calls') ? textToCalls(card.querySelector('.lm-cast-calls').value, original.calls || []) : (original.calls || []),
                endings: card.querySelector('.lm-cast-endings') && card.querySelector('.lm-cast-endings').value.trim() !== endingsToText(original)
                    ? textToEndings(card.querySelector('.lm-cast-endings').value, original.endings || []) : (original.endings || []),
                levels: card.querySelector('.lm-cast-levels') && card.querySelector('.lm-cast-levels').value.trim() !== levelsToText(original).trim()
                    ? textToLevels(card.querySelector('.lm-cast-levels').value, original.levels || []) : (original.levels || []),
                lockSpeech: card.querySelector('.lm-lock').checked,
                growth: textToGrowth(card.querySelector('.lm-cast-growth').value, original.growth, memory.cursor),
                quotes,
            };
        })
        .filter(m => m.name);
    out.hooks = collectHooks(root, memory);
    const deletedArchive = new Set([...root.querySelectorAll('#lm_archive .lm-arch.lm-deleted')].map(el => el.dataset.archiveId));
    out.archive = memory.archive.filter(a => !deletedArchive.has(a.id));
    const deletedWiki = new Set([...root.querySelectorAll('#lm_wiki .lm-wiki-page.lm-deleted')].map(el => el.dataset.wikiId));
    out.wiki = { ...(memory.wiki || { updatedAt: 0 }), pages: (memory.wiki?.pages || []).filter(p => !deletedWiki.has(p.id)) };
    return out;
}

// ---------------------------------------------------------------- cut memory at a message
// A branch made at #150 of a chat summarized to #300 copies all of that chat's memory, so the
// story after #150 (which didn't happen in the branch) was remembered too. Cutting keeps what
// happened before the cut: a chapter or the story-so-far that runs past it is taken apart into
// its archived episodes, the ones that end before the cut come back, and anything that can't be
// put back is summarized again from the messages, which are shown again.

// The end of what this chat's own messages say was summarized. In a branch only the copied
// messages carry the elephant's tags, so this is the branch point.
function ownedEnd(memory) {
    const ids = new Set([SAGA_OWNER, ...memory.timeline.map(n => n.id)]);
    let end = -1;
    ctx().chat.forEach((m, i) => { if (m?.extra?.lm_owner && ids.has(m.extra.lm_owner)) end = i; });
    return end;
}

// Where memory runs past this chat's own messages: the first message index it shouldn't cover, or -1.
function foreignTailCut(memory) {
    if (!memory || !hasContent(memory) || memory.cursor < 0) return -1;
    const end = ownedEnd(memory);
    if (end < 0 || memory.cursor <= end) return -1;
    return end + 1;
}

function archivedAsNode(a) {
    return {
        id: a.id, tier: a.tier || 'episode', from: a.from, to: a.to, title: a.title || '', text: a.text || '',
        when: a.when || '', importance: a.importance || 3, keywords: a.keywords || [],
        msgCount: a.to - a.from + 1, pinned: false, starred: false, condensed: 0, stale: false,
    };
}

// What cutting at `cut` would do, without changing anything.
function planCut(memory, cut) {
    // v2.8.40: past the last summary only the notes made since then go; the summaries all stay.
    if (cut > memory.cursor) {
        return { cut, removedNodes: [], sagaGoes: false, looseNodes: memory.timeline.filter(n => n.from < 0), chosen: memory.timeline.filter(n => n.from >= 0).map(node => ({ node, kept: true })),
            restored: 0, coveredTo: memory.cursor, resummarize: 0, notesOnly: true };
    }
    const boundNodes = memory.timeline.filter(n => n.from >= 0);
    const looseNodes = memory.timeline.filter(n => n.from < 0);
    const sagaGoes = !!memory.saga.text && memory.saga.coversTo >= cut;
    // Owners whose summary runs past the cut; their archived parts are candidates to come back.
    const opened = new Set(boundNodes.filter(n => n.to >= cut).map(n => n.id));
    if (sagaGoes) opened.add(SAGA_OWNER);
    const pool = new Map();
    for (const n of boundNodes) if (n.to < cut) pool.set(n.id, { node: n, kept: true });
    for (const a of memory.archive) {
        if (a.kind !== 'timeline' || a.rewound || !opened.has(a.ownerId) || pool.has(a.id)) continue;
        if (a.from >= 0 && a.to < cut && a.to >= a.from) pool.set(a.id, { node: archivedAsNode(a), kept: false });
    }
    // Rebuild a continuous run from the start: at each point take the biggest piece that starts there.
    const items = [...pool.values()].sort((x, y) => (x.node.from - y.node.from) || (y.node.to - x.node.to));
    const start = sagaGoes || !memory.saga.text ? 0 : memory.saga.coversTo + 1;
    const chosen = [];
    let pos = start;
    for (;;) {
        const next = items.find(it => it.node.from >= pos && it.node.from <= pos + 2);
        if (!next) break;
        chosen.push(next);
        pos = next.node.to + 1;
    }
    const coveredTo = chosen.length ? pos - 1 : (sagaGoes || !memory.saga.text ? -1 : memory.saga.coversTo);
    const keepIds = new Set(chosen.map(it => it.node.id));
    return {
        cut, sagaGoes, looseNodes, chosen, coveredTo, keepIds,
        removedNodes: memory.timeline.filter(n => n.from >= 0 && !keepIds.has(n.id)),
        restored: chosen.filter(it => !it.kept).length,
        // Messages before the cut that no kept summary covers: shown again and summarized next time.
        resummarize: Math.max(0, cut - 1 - coveredTo),
    };
}

function cutMemoryAt(memory, cut) {
    const plan = planCut(memory, cut);
    const { chat } = ctx();
    pushHistory(memory, `#${cut} 이후 기억 지우기`);
    memory.memoAt = -1;
    const removedIds = new Set(plan.removedNodes.map(n => n.id));
    if (plan.sagaGoes) removedIds.add(SAGA_OWNER);
    // v2.8.31: first take back what those messages and summaries changed, one by one.
    forgetSummaryTurns(memory, removedIds);
    undoRemovedLiveTurns({ from: cut });

    memory.timeline = [...plan.looseNodes, ...plan.chosen.map(it => it.node)];
    if (plan.sagaGoes) memory.saga = { text: '', coversTo: -1 };
    const newIds = new Set(memory.timeline.map(n => n.id));
    const ownerFor = (a) => memory.timeline.find(n => n.from >= 0 && a.from >= n.from && a.to <= n.to && n.id !== a.id);
    memory.archive = memory.archive.filter(a => {
        if (newIds.has(a.id)) return false; // back in the timeline
        const from = a.from ?? -1;
        const to = a.to ?? from;
        if (from >= cut || to >= cut) return false; // describes what happened after the cut
        if (a.kind === 'timeline' && removedIds.has(a.ownerId)) {
            // Part of a summary that was taken apart: keep it under the piece that now covers it.
            const owner = ownerFor(a);
            if (!owner) return false;
            a.ownerId = owner.id;
        }
        return true;
    });

    // Events of a removed summary go too: that part is summarized again and its events come back then.
    memory.events = memory.events.filter(e => (e.to ?? e.from ?? -1) < cut && !(e.episodeId && removedIds.has(e.episodeId) && (e.to ?? -1) > plan.coveredTo));
    memory.shifts = (memory.shifts || []).filter(x => (x.end ?? -1) < cut && !(x.episodeId && removedIds.has(x.episodeId) && (x.end ?? -1) > plan.coveredTo));
    memory.hooks = (memory.hooks || []).filter(h => (h.from ?? -1) < cut);
    for (const h of memory.hooks) {
        if (h.status === 'resolved' && (h.resolvedAt ?? -1) >= cut) Object.assign(h, { status: 'open', resolvedAt: null, how: '' });
    }
    // Ledger entries only remember when they last changed. Take the value from an undo snapshot
    // made before the cut when there is one; otherwise an entry changed after the cut goes.
    // v2.8.40: a step knows more than its last summary (the memo runs ahead), so each record and
    // the scene are judged by their own mark, and the newest state from before the cut is taken.
    const older = memory.history.map(hh => { try { return JSON.parse(hh.snap); } catch { return null; } }).filter(Boolean);
    const newestBefore = (list, mark) => list.filter(x => mark(x) < cut).sort((a, b) => mark(b) - mark(a))[0];
    const olderEntries = new Map();
    for (const e of older.flatMap(m => m.ledger?.entries || [])) {
        const at = e?.updatedAt ?? -1;
        if (at < cut && !((olderEntries.get(e.id)?.updatedAt ?? -2) >= at)) olderEntries.set(e.id, e);
    }
    const sceneAt = (m) => (Number.isInteger(m.ledger?.scene?.at) ? m.ledger.scene.at : m.cursor >= 0 ? m.cursor : Infinity);
    const olderScene = newestBefore(older.filter(m => m.ledger?.scene), sceneAt)?.ledger.scene;
    let ledgerDropped = 0;
    memory.ledger.entries = memory.ledger.entries.flatMap(e => {
        if ((e.updatedAt ?? -1) < cut) return [e];
        const prev = olderEntries.get(e.id);
        if (prev) return [prev];
        ledgerDropped++;
        return [];
    });
    const at = memory.ledger.scene.at;
    if (!(Number.isInteger(at) && at >= 0 && at < cut)) memory.ledger.scene = { ...emptyMemory().ledger.scene, ...(olderScene || {}) };
    for (const m of memory.cast || []) {
        m.growth = (m.growth || []).filter(g => (g.at ?? -1) < cut);
        m.quotes = (m.quotes || []).filter(q => (q.at ?? -1) < cut);
        cutCalls(m, cut);
    }
    cutFollow(memory, cut);
    cutPicks(cut);
    if (memory.evalSet?.questions) memory.evalSet.questions = memory.evalSet.questions.filter(q => !(q?.to >= cut));
    const validIds = new Set([...newIds, ...memory.archive.filter(a => a.ownerId).map(a => a.id), ...(memory.saga.text ? [SAGA_OWNER] : [])]);
    memory.canon.facts = memory.canon.facts.filter(f => (f.cites || []).some(id => validIds.has(id)) && !(f.cites || []).some(id => removedIds.has(id)));
    memory.checkpoint = null;
    if (plan.notesOnly) {
        memory.rev = (memory.rev || 0) + 1;
        return { ...plan, ledgerDropped, shown: 0 };
    }

    // Messages: tags follow the kept summaries; originals no summary covers any more are shown.
    for (const msg of chat) if (msg?.extra) delete msg.extra.lm_owner;
    if (memory.saga.text && memory.saga.coversTo >= 0) tagMessages(rangeIndices(0, Math.min(memory.saga.coversTo, chat.length - 1)), SAGA_OWNER);
    for (const n of memory.timeline) if (n.from >= 0) tagMessages(rangeIndices(n.from, Math.min(n.to, chat.length - 1)), n.id);
    const unhide = [];
    chat.forEach((msg, i) => {
        if (msg?.extra?.lm_hidden && !msg.extra.lm_owner) {
            delete msg.extra.lm_hidden;
            unhide.push(i);
        }
    });
    setHidden(unhide, false);
    memory.cursor = plan.coveredTo;
    memory.hiddenRanges = listToRanges(chat.map((m, i) => (m?.extra?.lm_hidden ? i : -1)).filter(i => i >= 0));
    memory.rev = (memory.rev || 0) + 1;
    return { ...plan, ledgerDropped, shown: unhide.length };
}

// Forms of address first heard at message #cut or later.
function cutCalls(member, cut) {
    if (!Array.isArray(member.calls)) return;
    member.calls = member.calls.filter(c => c && (c.manual || !(c.first >= cut)));
    for (const c of member.calls) if (!c.manual && c.last >= cut) c.last = cut - 1;
}

function cutSummaryText(memory, plan) {
    const lines = [];
    if (plan.removedNodes.length || plan.sagaGoes) lines.push(`#${plan.cut}부터의 이야기가 담긴 요약 ${plan.removedNodes.length + (plan.sagaGoes ? 1 : 0)}개를 지워요${plan.sagaGoes ? " ('지금까지의 이야기' 포함)" : ''}.`);
    if (plan.restored) lines.push(`챕터나 '지금까지의 이야기'로 합쳐졌던 요약 ${plan.restored}개는 보관함에서 꺼내 되살려요.`);
    lines.push(plan.coveredTo >= 0 ? `남는 기억: #0~#${plan.coveredTo}.` : '남는 요약이 없어요.');
    if (plan.resummarize > 0) lines.push(`#${plan.coveredTo + 1}~#${plan.cut - 1} (${plan.resummarize}개)는 원본을 다시 보이게 하고, 다음 압축 때 다시 요약해요.`);
    if (memory.follow?.mode === 'chat' && memory.follow.to >= plan.cut) lines.push('성격 기준으로 고른 구간이 잘려서 "지금처럼"으로 돌아가요.');
    lines.push('그 뒤에 생긴 사건·복선·캐릭터 변화·핵심 사실도 함께 빠져요. 위키는 뒤 내용이 섞여 있을 수 있어서, 끝나고 다시 만들기를 권해요.');
    return lines;
}

async function runCutMemory({ cut = null, asked = false } = {}) {
    if (busy) return toastr.warning('작업 중입니다.');
    const memory = getMemory(false);
    if (!memory || !hasAnything(memory)) return toastr.info('지울 기억이 없어요.');
    const chatId = chatMark();
    const { chat } = ctx();
    if (cut === null) {
        const suggested = foreignTailCut(memory);
        const def = suggested >= 0 ? suggested - 1 : Math.min(memory.cursor, chat.length - 1);
        const answer = await lmInput('이 지점 이후 기억 지우기',
            `몇 번 메시지까지의 기억을 남길까요? 그 뒤를 요약한 기억은 지워요. 지금 기억은 #${memory.cursor}까지 요약돼 있어요.${suggested >= 0 ? ` 이 채팅의 메시지로는 #${suggested - 1}까지만 확인돼요 (분기한 채팅 같아요).` : ''}`, String(Math.max(0, def)));
        if (answer === null || answer === undefined || answer === false) return;
        const typed = String(answer).trim();
        if (!/^#?\d+$/.test(typed)) return toastr.warning('메시지 번호를 숫자로 적어 주세요.');
        cut = Number(typed.replace('#', '')) + 1;
    }
    const reach = memoryReach(memory);
    if (cut > reach) return toastr.info(`기억은 #${reach}까지라서 #${cut - 1} 뒤로는 지울 게 없어요.`);
    const plan = planCut(memory, cut);
    if (!asked) {
        const ok = await lmConfirm(`#${cut - 1}까지의 기억만 남기기`, cutSummaryText(memory, plan).join('<br>') + '<br><br>되돌리기로 되돌릴 수 있어요. 진행할까요?');
        if (!ok) return;
    }
    if (blockedAfterAsk(chatId)) return;
    const done = cutMemoryAt(memory, cut);
    if (!stillSameChat(chatId)) return;
    await persistChat();
    refreshInjection();
    updateStatus();
    syncAfter();
    logActivity('compress', `#${cut - 1} 이후 기억을 지웠어요 (요약 ${done.removedNodes.length + (done.sagaGoes ? 1 : 0)}개 지움, ${done.restored}개 되살림${done.shown ? `, 원본 ${done.shown}개 다시 보임` : ''})`);
    toastr.success(`#${cut - 1}까지의 기억만 남겼어요.${done.resummarize > 0 ? ` #${done.coveredTo + 1}~#${cut - 1}는 다음 압축 때 다시 요약해요.` : ''}${done.ledgerDropped ? ` 그 뒤에 바뀐 기록부 항목 ${done.ledgerDropped}개는 지웠어요.` : ''}`, APP_NAME, { timeOut: 9000 });
}

// On opening a chat: a branch carries the memory of the chat it came from. Ask once.
async function checkBranchMemory() {
    const memory = getMemory(false);
    const cut = foreignTailCut(memory);
    if (cut < 0 || busy) return;
    const key = `${cut}:${memory.cursor}`;
    if (memory.cutDeclined === key) return;
    const chatId = chatMark();
    const plan = planCut(memory, cut);
    const ok = await lmConfirm('채팅보다 앞서 있는 기억',
        `이 채팅의 메시지로는 #${cut - 1}까지만 요약이 확인되는데, 기억은 #${memory.cursor}까지 요약돼 있어요. 분기한 채팅이라 원래 채팅의 뒷이야기가 따라왔거나, 요약된 메시지가 지워진 것 같아요.<br><br>${cutSummaryText(memory, plan).join('<br>')}<br><br>#${cut - 1}까지의 기억만 남길까요? 나중에 기억장 → 더보기 → '이 지점 이후 기억 지우기'로도 할 수 있어요.`,
        { okButton: '#' + (cut - 1) + '까지만 남기기', cancelButton: '그대로 두기' });
    if (!stillSameChat(chatId) || getMemory(false) !== memory) return;
    if (!ok) {
        memory.cutDeclined = key;
        await persistChat();
        return;
    }
    await runCutMemory({ cut, asked: true });
}

// Shows the messages of deleted memories to the AI again and pulls the cursor back
// when the newest memories were removed, so that part can be compressed again.
function restoreSources(memory, ids, { show = true } = {}) {
    const { chat } = ctx();
    const unhide = [];
    chat.forEach((msg, i) => {
        if (!msg?.extra?.lm_owner || !ids.has(msg.extra.lm_owner)) return;
        delete msg.extra.lm_owner;
        if (show && msg.extra.lm_hidden) {
            delete msg.extra.lm_hidden;
            unhide.push(i);
        }
    });
    setHidden(unhide, false);
    let maxOwned = -1;
    chat.forEach((msg, i) => { if (msg?.extra?.lm_owner) maxOwned = i; });
    memory.cursor = maxOwned;
    memory.hiddenRanges = listToRanges(chat.map((m, i) => (m?.extra?.lm_hidden ? i : -1)).filter(i => i >= 0));
}

async function openManager({ focusOwner = null, tab: startTab = null } = {}) {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    if (busy) return toastr.warning('작업이 끝난 뒤에 열어주세요.');
    const c = ctx();
    const chatId = chatMark();
    const memory = getMemory(true);
    const root = document.createElement('div');
    const t0 = performance.now();
    const opened = managerSnapshot(memory);
    const lazy = new Map();
    const html = iconsToRefs(managerHtml(memory, lazy));
    const t1 = performance.now();
    root.innerHTML = html;
    for (const id of lazy.keys()) { const el = root.querySelector(`#${id}`); if (el) el.dataset.lmLazy = '1'; }
    const t2 = performance.now();
    // Puts a tab's long lists on the page the first time they are needed.
    const fillPane = (name) => {
        for (const id of LAZY_LISTS[name] || []) {
            if (!lazy.has(id)) continue;
            const el = root.querySelector(`#${id}`);
            const inner = lazy.get(id);
            lazy.delete(id);
            if (!el) continue;
            el.innerHTML = iconsToRefs(inner);
            delete el.dataset.lmLazy;
        }
    };
    // v2.8.13: how long opening took, so a slow manager can be told apart from a slow save.
    requestAnimationFrame(() => setTimeout(() => {
        logActivity('manager', `기억장 열기: 화면 글 만들기 ${Math.round(t1 - t0)}ms · 화면에 올리기 ${Math.round(t2 - t1)}ms · 창 띄우기까지 ${Math.round(performance.now() - t2)}ms (화면 글 ${Math.round(html.length / 1024)}KB)`);
    }, 0));
    applyThemeMode(root.firstElementChild);
    bindShiftsPane(root, memory);
    let popup = null;
    const selectTab = (name) => {
        fillPane(name);
        root.querySelectorAll('.lm-tab').forEach(t => t.classList.toggle('active', t.dataset.lmTab === name));
        root.querySelectorAll('.lm-pane').forEach(pane => pane.classList.toggle('active', pane.dataset.lmPane === name));
        // On a phone the tabs are one strip that scrolls sideways: keep the chosen tab in view (v2.7.8).
        const strip = root.querySelector('.lm-tabs-line');
        const on = strip?.querySelector('.lm-tab.active');
        if (strip && on && strip.scrollWidth > strip.clientWidth) {
            requestAnimationFrame(() => {
                const s = strip.getBoundingClientRect(), t = on.getBoundingClientRect();
                strip.scrollLeft += (t.left + t.width / 2) - (s.left + s.width / 2);
            });
        }
    };
    // Closes the manager without saving, then runs an action that changes memory.
    const closeThen = async (action) => {
        await popup?.completeCancelled();
        await action();
    };
    // Saves the edits made in the manager first, then runs the action and reopens.
    let afterSave = null;
    const saveThen = async (action) => {
        if (typeof popup?.completeAffirmative !== 'function') return closeThen(action);
        afterSave = action;
        await popup.completeAffirmative();
    };
    const saveManagerEdits = () => saveManagerEditsImpl({ root, memory, chatId, opened });

    const lastPicked = new WeakMap();
    const paneOf = (el) => el.closest('.lm-pane');
    const visibleItems = (pane) => [...pane.querySelectorAll('.lm-item')].filter(el => !el.hidden);
    const updateBulk = (pane) => {
        const bar = pane?.querySelector('.lm-bulk');
        if (!bar) return;
        const items = visibleItems(pane);
        const picked = items.filter(el => el.querySelector('.lm-sel')?.checked);
        bar.querySelector('.lm-bulk-count').textContent = `${picked.length}개 선택`;
        bar.classList.toggle('lm-has-sel', picked.length > 0);
        bar.querySelector('.lm-bulk-del').disabled = picked.length === 0;
        const all = bar.querySelector('.lm-sel-all');
        all.checked = items.length > 0 && picked.length === items.length;
        all.indeterminate = picked.length > 0 && picked.length < items.length;
        const allDeleted = picked.length > 0 && picked.every(el => el.classList.contains('lm-deleted'));
        bar.querySelector('.lm-bulk-del span').textContent = allDeleted ? '선택 복구' : '선택 삭제';
        items.forEach(el => el.classList.toggle('lm-picked', !!el.querySelector('.lm-sel')?.checked));
    };

    root.addEventListener('click', async (event) => {
        const sel = event.target.closest('.lm-sel');
        if (sel) {
            const pane = paneOf(sel);
            const item = sel.closest('.lm-item');
            const rangeBtn = pane.querySelector('.lm-range-mode');
            const ranged = event.shiftKey || rangeBtn?.classList.contains('on');
            const last = lastPicked.get(pane);
            if (ranged && last && last !== item && pane.contains(last)) {
                const items = visibleItems(pane);
                const [a, b] = [items.indexOf(last), items.indexOf(item)].sort((x, y) => x - y);
                if (a >= 0 && b >= 0) items.slice(a, b + 1).forEach(el => { el.querySelector('.lm-sel').checked = sel.checked; });
                rangeBtn?.classList.remove('on');
            }
            lastPicked.set(pane, item);
            updateBulk(pane);
            return;
        }
        const selAll = event.target.closest('.lm-sel-all');
        if (selAll) {
            const pane = paneOf(selAll);
            visibleItems(pane).forEach(el => { el.querySelector('.lm-sel').checked = selAll.checked; });
            updateBulk(pane);
            return;
        }
        const rangeMode = event.target.closest('.lm-range-mode');
        if (rangeMode) {
            rangeMode.classList.toggle('on');
            if (rangeMode.classList.contains('on')) toastr.info('시작 항목과 끝 항목을 차례로 눌러주세요.', '', { timeOut: 2500 });
            return;
        }
        const bulkDel = event.target.closest('.lm-bulk-del');
        if (bulkDel) {
            const pane = paneOf(bulkDel);
            const picked = visibleItems(pane).filter(el => el.querySelector('.lm-sel')?.checked);
            const restore = picked.every(el => el.classList.contains('lm-deleted'));
            picked.forEach(el => {
                el.classList.toggle('lm-deleted', !restore);
                el.querySelector('.lm-sel').checked = false;
            });
            updateBulk(pane);
            if (!restore) toastr.info(`${picked.length}개를 삭제로 표시했어요. 저장을 누르면 반영돼요.`, '', { timeOut: 2500 });
            return;
        }
        const del = event.target.closest('.lm-del');
        if (del) {
            event.preventDefault();
            del.closest('.lm-item')?.classList.toggle('lm-deleted');
            updateBulk(paneOf(del));
            return;
        }
        const qDel = event.target.closest('.lm-quote-del');
        if (qDel) {
            qDel.closest('.lm-quote-row').classList.toggle('lm-deleted');
            return;
        }
        const qPin = event.target.closest('.lm-quote-pin');
        if (qPin) {
            const row = qPin.closest('.lm-quote-row');
            row.classList.toggle('lm-q-pinned');
            qPin.classList.toggle('on', row.classList.contains('lm-q-pinned'));
            return;
        }
        if (event.target.closest('#lm_address_table')) {
            await openAddressTable(collectManager(root, memory));
            return;
        }
        if (event.target.closest('#lm_cast_add')) {
            const member = emptyCastMember('');
            const list = root.querySelector('#lm_cast');
            list.querySelector('.lm-cast-empty')?.remove();
            list.insertAdjacentHTML('beforeend', castCard(member));
            list.lastElementChild.querySelector('.lm-cast-name').focus();
            return;
        }
        const fix = event.target.closest('[data-cast-fix]');
        if (fix) {
            const s = getSettings();
            const kind = fix.dataset.castFix;
            if (kind === 'extract') { root.querySelector('#lm_cast_extract')?.click(); return; }
            if (kind === 'harvest') { await saveThen(async () => { await harvestVoices(); openManager({ tab: 'cast' }); }); return; }
            if (kind === 'clean') { await saveThen(async () => { await cleanCharacterEntries(); openManager({ tab: 'cast' }); }); return; }
            if (kind === 'voiceOn') s.voiceEnabled = true;
            if (kind === 'keep40') s.keepRecent = Math.max(40, s.keepRecent);
            if (kind === 'checkOn') { s.checkContradictions = true; s.checkCharacter = true; }
            ctx().saveSettingsDebounced();
            syncSettingInputs();
            refreshInjection();
            updateStatus();
            root.querySelector('#lm_cast_health').innerHTML = castHealthHtml(collectManager(root, memory));
            toastr.success('설정을 바꿨어요.', '', { timeOut: 1800 });
            return;
        }
        if (event.target.closest('#lm_cast_harvest')) {
            await saveThen(async () => { await harvestVoices(); openManager({ tab: 'cast' }); });
            return;
        }
        if (event.target.closest('#lm_follow')) {
            await saveThen(async () => { await chooseFollow(); openManager({ tab: 'cast' }); });
            return;
        }
        if (event.target.closest('#lm_cast_clean')) {
            await saveThen(async () => { await cleanCharacterEntries(); openManager({ tab: 'cast' }); });
            return;
        }
        const extractBtn = event.target.closest('#lm_cast_extract');
        if (extractBtn) {
            if (extractBtn.disabled) return;
            extractBtn.disabled = true;
            const label = extractBtn.querySelector('span');
            const before = label.textContent;
            label.textContent = '정리하는 중…';
            try {
                // Work on the edited copy so unsaved changes in the manager are kept.
                const draft = collectManager(root, memory);
                const list = await extractCast(draft);
                const n = mergeCast(draft, list);
                root.__castQuotes = new Map(draft.cast.map(m => [m.id, m.quotes]));
                root.querySelector('#lm_cast').innerHTML = draft.cast.map(castCard).join('');
                root.querySelector('#lm_cast_health').innerHTML = castHealthHtml(draft);
                toastr.success(`${list.map(x => x.name).join(', ')} · 빈 칸만 채웠어요. 확인하고 저장을 눌러주세요.`, `캐해 정리 (${n}명)`);
            } catch (err) {
                reportError('캐해 정리 실패', err);
            } finally {
                extractBtn.disabled = false;
                label.textContent = before;
            }
            return;
        }
        // v2.2.0: a summary, an event or an archived note goes into "꼭 기억할 것" (in this draft;
        // it is kept when the memory book is saved).
        const toNote = event.target.closest('.lm-to-note');
        const noteAdd = event.target.closest('#lm_note_add');
        if (toNote || noteAdd) {
            fillPane('ledger');
            let text = '';
            let key = '';
            const card = toNote?.closest('.lm-item');
            if (card?.matches('.lm-node')) {
                text = card.querySelector('.lm-text')?.value || '';
                key = `요약 ${card.querySelector('.lm-range')?.textContent || ''}`.trim();
            } else if (card?.matches('.lm-event')) {
                text = card.querySelector('.lm-text')?.value || '';
                key = `사건 ${card.querySelector('.lm-range')?.textContent || ''}`.trim();
            } else if (card?.matches('.lm-arch')) {
                text = card.querySelector('.lm-arch-text')?.textContent || '';
                key = `보관 ${card.querySelector('.lm-range')?.textContent || ''}`.trim();
            }
            const value = await lmInput(toNote ? '꼭 기억할 것으로 넣기' : '꼭 기억할 것 추가',
                toNote ? '필요한 부분만 남기고 다듬어 주세요. 짧고 분명할수록 좋아요. 요약·정리를 해도 바뀌지 않고 답변마다 AI에게 늘 전달돼요.' : '코끼리가 절대 잊으면 안 되는 내용을 적어 주세요. 요약·정리를 해도 바뀌지 않고 답변마다 AI에게 늘 전달돼요.',
                text.trim().slice(0, 1500), { rows: 6, okButton: '넣기', cancelButton: '취소' });
            const v = String(value ?? '').trim();
            if (!v) return;
            const list = root.querySelector('.lm-group[data-cat="note"] .lm-group-list');
            const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
            if (list && [...list.querySelectorAll('.lm-val')].some(t => norm(t.value) === norm(v))) {
                toastr.info('이미 "꼭 기억할 것"에 있는 내용이에요.', APP_NAME);
                return;
            }
            const entry = { id: newId(), cat: 'note', key: key || `메모 #${Math.max(0, ctx().chat.length - 1)}`, value: v, importance: 5, pinned: true, status: 'open', knownBy: [], due: '' };
            list?.insertAdjacentHTML('beforeend', entryRow(entry));
            const n = list ? list.querySelectorAll('.lm-entry').length : 0;
            const cnt = root.querySelector('.lm-group[data-cat="note"] .lm-group-head .lm-count');
            if (cnt) cnt.textContent = String(n);
            const top = root.querySelector('#lm_note_count');
            if (top) top.textContent = String(n);
            if (toNote) {
                toNote.disabled = true;
                toNote.innerHTML = `${icon('check')}꼭 기억할 것에 넣음`;
            }
            toastr.success('기록부 › 꼭 기억할 것에 넣었어요. 아래 저장을 누르면 반영돼요.', APP_NAME);
            return;
        }
        const add = event.target.closest('.lm-add-entry');
        if (add) {
            const cat = add.dataset.cat;
            const entry = { id: newId(), cat, key: '', value: '', importance: 3, pinned: cat === 'note', status: 'open', knownBy: [], due: '' };
            const list = root.querySelector(`.lm-group[data-cat="${cat}"] .lm-group-list`);
            list?.insertAdjacentHTML('beforeend', entryRow(entry));
            list?.lastElementChild?.querySelector('.lm-key')?.focus();
            return;
        }
        const tab = event.target.closest('.lm-tab');
        if (tab) {
            selectTab(tab.dataset.lmTab);
            return;
        }
        const review = event.target.closest('[data-review]');
        if (review) {
            const node = memory.timeline.find(n => n.id === review.dataset.review);
            if (!node?.review?.length) return;
            const picks = await showReview(node);
            if (picks.action === 'apply') {
                // Fixing changes the summary, events and ledger: save the manager's edits first.
                await saveThen(async () => {
                    const msg = await applyReviewPicks(node.id, picks);
                    if (msg) toastr.success(msg, APP_NAME);
                    openManager({ focusOwner: node.id });
                });
            } else if (picks.action === 'resum') {
                const notes = reviewerNotes(node.review);
                await saveThen(async () => {
                    await resummarizeNode(node.id, { notes });
                    openManager({ focusOwner: node.id });
                });
            }
            return;
        }
        if (event.target.closest('#lm_verify_pick')) {
            await saveThen(async () => {
                const pick = await openVerifyPicker(getMemory(false));
                if (pick) await runVerify(pick);
                openManager({ tab: 'timeline' });
            });
            return;
        }
        if (event.target.closest('#lm_hook_add')) {
            const list = root.querySelector('#lm_hooks');
            list.querySelector('.lm-hook-empty')?.remove();
            list.insertAdjacentHTML('afterbegin', hookRow({ id: newId(), kind: 'hint', text: '', how: '', importance: 3, from: -2, status: 'open' }));
            list.firstElementChild.querySelector('.lm-text').focus();
            return;
        }
        const hookDone = event.target.closest('.lm-hook-done-cb');
        if (hookDone) {
            hookDone.closest('.lm-hook').classList.toggle('lm-hook-done', hookDone.checked);
            return;
        }
        if (event.target.closest('[data-find-shifts]')) {
            await saveThen(async () => {
                await runFindShifts();
                openManager({ tab: 'shifts' });
            });
            return;
        }
        const jumpMsg = event.target.closest('.lm-jump-msg');
        if (jumpMsg) {
            const id = Number(jumpMsg.dataset.jump);
            await closeThen(() => jumpToMessage(id));
            return;
        }
        const editEntry = event.target.closest('[data-edit-entry]');
        if (editEntry) {
            selectTab('ledger');
            const row = root.querySelector(`.lm-entry[data-entry-id="${CSS.escape(editEntry.dataset.editEntry)}"]`);
            if (row) {
                row.closest('details')?.setAttribute('open', '');
                setTimeout(() => {
                    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
                    row.classList.add('lm-flash');
                    setTimeout(() => row.classList.remove('lm-flash'), 1600);
                    (row.querySelector('.lm-rlabel') || row.querySelector('.lm-val'))?.focus({ preventScroll: true });
                }, 60);
            }
            return;
        }
        if (event.target.closest('.lm-fill-gap')) {
            // Keeps edits made so far, fills the gaps, then comes back to the timeline.
            await saveThen(async () => {
                await runFillGaps({ asked: true });
                openManager({ tab: 'timeline' });
            });
            return;
        }
        if (event.target.closest('.lm-stale-all')) {
            await saveThen(async () => {
                await resummarizeAllStale();
                openManager({ tab: 'timeline' });
            });
            return;
        }
        const resum = event.target.closest('[data-resum]');
        if (resum) {
            const id = resum.dataset.resum;
            await closeThen(async () => {
                await resummarizeNode(id);
                openManager({ focusOwner: id });
            });
            return;
        }
        // Close every open menu the click did not land on (there are two: 한국어로 보기 and 더보기).
        const menuHit = event.target.closest('.lm-menu > summary')?.parentElement;
        for (const menu of root.querySelectorAll('.lm-menu[open]')) if (menu !== menuHit) menu.open = false;
        const koPick = event.target.closest('[data-ko-scope]');
        if (koPick) {
            koPick.closest('details')?.removeAttribute('open');
            await openKoreanView(collectManager(root, memory), koPick.dataset.koScope);
            return;
        }
        const tool = event.target.closest('#lm_export, #lm_backups, #lm_handoff_save, #lm_handoff_load, #lm_merge, #lm_reset, #lm_unhide_all, #lm_diag, #lm_align_lang, #lm_cut, #lm_wiki_reset, #lm_wiki_build, #lm_wiki_md, #lm_wiki_html, #lm_chron, #lm_ttable, #lm_tgraph, #lm_memtest, #lm_import_old, #lm_storydoc, #lm_fix_words, #lm_audit, #lm_fun, #lm_relmap, #lm_relmap_big, #lm_find_shifts, #lm_open_locker, #lm_statuslog, #lm_statusdetect, #lm_verify, #lm_canon_pick, .lm-canon-del');
        if (!tool) return;
        if (tool.classList.contains('lm-canon-del')) {
            const i = Number(tool.dataset.i);
            const facts = memory.canon?.facts || [];
            if (facts[i]) {
                pushHistory(memory, '핵심 사실 지우기');
                facts.splice(i, 1);
                saveMemorySoon();
                refreshInjection();
                tool.closest('.lm-canon')?.replaceWith(Object.assign(document.createElement('div'), { innerHTML: canonPanelHtml(memory) }).firstElementChild || document.createElement('div'));
            }
            return;
        }
        switch (tool.id) {
            case 'lm_chron':
                await openChronicle(collectManager(root, memory), { onJump: (id) => closeThen(() => jumpToMessage(id)) });
                break;
            case 'lm_ttable':
            case 'lm_tgraph':
                await openTimelineTable(collectManager(root, memory), { onJump: (id) => closeThen(() => jumpToMessage(id)), view: tool.id === 'lm_tgraph' ? 'graph' : 'table' });
                break;
            case 'lm_relmap':
            case 'lm_relmap_big':
                await openRelationMap(collectManager(root, memory));
                break;
            case 'lm_open_locker':
                // The locker saves on its own, so the manager's edits are saved first.
                await saveThen(async () => openLocker());
                break;
            case 'lm_find_shifts':
                await saveThen(async () => {
                    await runFindShifts();
                    openManager({ tab: 'shifts' });
                });
                break;
            case 'lm_canon_pick':
                await saveThen(async () => {
                    await runCanonPick();
                    openManager({ tab: 'ledger' });
                });
                break;
            case 'lm_statusdetect':
                await saveThen(async () => {
                    await openStatusDetect();
                    openManager({ tab: 'ledger' });
                });
                break;
            case 'lm_statuslog':
                // Filling in-story times edits the timeline, so save and reopen around it.
                await saveThen(async () => {
                    await openStatusHistory();
                    openManager({ tab: 'ledger' });
                });
                break;
            case 'lm_verify':
                await saveThen(async () => {
                    const pick = await openVerifyPicker(getMemory(false));
                    if (pick) await runVerify(pick);
                    openManager({ tab: 'timeline' });
                });
                break;
            case 'lm_memtest':
                await saveThen(() => openMemTest());
                break;
            case 'lm_import_old':
                await saveThen(async () => {
                    if (await importOldSummary()) openManager({ tab: 'timeline' });
                });
                break;
            case 'lm_storydoc':
                downloadStoryDoc(collectManager(root, memory));
                break;
            case 'lm_fix_words':
                await saveThen(async () => {
                    if (await fixMemoryByWords()) openManager();
                });
                break;
            case 'lm_fun':
                await saveThen(async () => {
                    if (await addFunToSummaries()) openManager({ tab: 'timeline' });
                });
                break;
            case 'lm_audit':
                await saveThen(async () => {
                    if (await auditMemory()) openManager();
                });
                break;
            case 'lm_merge':
                await saveThen(async () => {
                    if (await openMerge()) openManager({ tab: 'timeline' });
                });
                break;
            case 'lm_wiki_build':
                await closeThen(async () => {
                    await buildWiki();
                    openManager({ tab: 'wiki' });
                });
                break;
            case 'lm_wiki_md': {
                const data = collectManager(root, memory);
                if (!data.wiki.pages.length) return toastr.info('아직 위키가 없어요.');
                downloadFile(`elephant-wiki-${fileSafe(c.getCurrentChatId())}.md`, wikiMarkdown(data), 'text/markdown');
                break;
            }
            case 'lm_wiki_html': {
                const data = collectManager(root, memory);
                if (!data.wiki.pages.length) return toastr.info('아직 위키가 없어요.');
                downloadFile(`elephant-wiki-${fileSafe(c.getCurrentChatId())}.html`, wikiHtml(data), 'text/html');
                break;
            }
            case 'lm_export':
                await openExportMenu(() => collectManager(root, memory));
                break;
            case 'lm_backups':
                await closeThen(openBackups);
                break;
            case 'lm_handoff_save':
                await saveHandoff();
                break;
            case 'lm_handoff_load':
                await closeThen(loadHandoff);
                break;
            case 'lm_diag':
                await closeThen(openDiagnostics);
                break;
            case 'lm_reset':
                await closeThen(runReset);
                break;
            case 'lm_unhide_all':
                await closeThen(runUnhideAll);
                break;
            case 'lm_align_lang':
                await closeThen(runAlignLanguage);
                break;
            case 'lm_cut':
                await closeThen(() => runCutMemory());
                break;
            case 'lm_wiki_reset':
                await closeThen(() => runReset({ only: ['wiki'] }));
                break;
        }
    });
    bindEventsPane(root, memory, () => updateBulk(root.querySelector('.lm-pane[data-lm-pane="events"]')));
    const hookOpenOnly = root.querySelector('#lm_hook_open_only');
    hookOpenOnly?.addEventListener('change', () => {
        root.querySelectorAll('#lm_hooks .lm-hook').forEach(row => {
            row.hidden = hookOpenOnly.checked && row.querySelector('.lm-hook-done-cb').checked;
        });
    });
    const wikiFilter = root.querySelector('#lm_wiki_filter');
    wikiFilter?.addEventListener('input', () => {
        const q = wikiFilter.value.trim().toLowerCase();
        root.querySelectorAll('#lm_wiki .lm-wiki-page').forEach(el => { el.hidden = !!q && !el.textContent.toLowerCase().includes(q); });
    });
    root.querySelector('#lm_wiki')?.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-wiki-go], [data-wiki-edit], [data-wiki-redo]');
        if (!btn) return;
        event.stopPropagation();
        const { wikiGo, wikiEdit, wikiRedo } = btn.dataset;
        if (wikiEdit || wikiRedo) {
            saveThen(async () => {
                if (wikiEdit) await editWikiPage(wikiEdit);
                else await buildWiki({ pageId: wikiRedo });
                openManager({ tab: 'wiki' });
            });
            return;
        }
        const page = [...root.querySelectorAll('#lm_wiki .lm-wiki-page')].find(el => el.dataset.wikiId === wikiGo);
        if (!page) return;
        page.hidden = false;
        const more = page.querySelector('.lm-wiki-more');
        if (more) more.open = true;
        page.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
    bindAskPanel(root, (id) => closeThen(() => jumpToMessage(id)));
    const cultureSel = root.querySelector('#lm_f_culture');
    cultureSel.addEventListener('change', () => {
        root.querySelector('#lm_f_culture_custom').hidden = cultureSel.value !== 'custom';
    });
    root.querySelector('#lm_f_save_char').addEventListener('click', async () => {
        const { characterId, writeExtensionField } = ctx();
        if (characterId === undefined || characterId === null) return toastr.warning('그룹 채팅이거나 캐릭터가 선택되지 않았습니다.');
        const edited = collectManager(root, memory);
        await writeExtensionField(characterId, CHAR_FIELD, edited.frame);
        // Core personality, speech and pinned lines carry into every new chat with this character.
        const cast = edited.cast.filter(m => m.core || m.speech).map(m => ({
            name: m.name, core: m.core, speech: m.speech, lockSpeech: m.lockSpeech,
            quotes: m.quotes.filter(q => q.pinned || q.at === -1).map(q => ({ text: q.text, at: -1, pinned: q.pinned })),
        }));
        await writeExtensionField(characterId, CHAR_CAST_FIELD, cast);
        toastr.success(`작품 설정${cast.length ? `과 캐해 ${cast.length}명` : ''}을 이 캐릭터의 기본값으로 저장했습니다.`);
    });
    const fileInput = root.querySelector('#lm_import_file');
    root.querySelector('#lm_import').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        try {
            const data = JSON.parse(await file.text());
            if (data?.type === 'dont-think-of-elephant-settings') {
                if (!await lmConfirm('설정 가져오기', '파일의 설정으로 이 확장의 설정을 바꿀까요?')) return;
                const skipped = applyImportedSettings(data);
                toastr.success('설정을 가져왔어요.');
                if (skipped.length) toastr.warning(`값이 이상한 설정 ${skipped.length}개는 지금 값을 그대로 뒀어요: ${esc(skipped.slice(0, 5).join(', '))}${skipped.length > 5 ? ' …' : ''}`, APP_NAME, { timeOut: 12000 });
                return;
            }
            if (!data || !Array.isArray(data.timeline) || !data.ledger) throw new Error('코끼리를 생각하지마 기억 파일이 아니에요.');
            if (!await lmConfirm('기억 가져오기', '현재 기억을 파일 내용으로 바꿀까요? 되돌리기로 취소할 수 있어요.')) return;
            if (blockedAfterAsk(chatId)) return;
            await closeThen(async () => {
                await restoreMemory(data, '가져오기');
                toastr.success('기억을 가져왔어요.');
            });
        } catch (err) {
            toastr.error(`가져오기 실패: ${err.message}`);
        }
    });

    popup = new c.Popup(root, c.POPUP_TYPE.CONFIRM, '', {
        okButton: '저장',
        cancelButton: '닫기',
        wide: true,
        large: true,
        allowVerticalScrolling: true,
        leftAlign: true,
    });
    const showing = popup.show();
    if (startTab) setTimeout(() => selectTab(startTab), 30);
    if (focusOwner) {
        setTimeout(() => {
            selectTab('timeline');
            const card = root.querySelector(`.lm-node[data-node-id="${CSS.escape(focusOwner)}"]`);
            if (card) {
                card.scrollIntoView({ block: 'center' });
                card.classList.add('lm-focus');
            } else if (focusOwner === SAGA_OWNER) {
                root.querySelector('.lm-saga')?.scrollIntoView({ block: 'center' });
            }
        }, 80);
    }
    const result = await showing;
    if (result !== c.POPUP_RESULT.AFFIRMATIVE) return;
    const saved = await saveManagerEdits();
    if (saved && afterSave) await afterSave();
}

// v2.8.27: the manager can stay open while automatic work goes on (compress, the light memo).
// Saving used to write back the lists as they were drawn, so summaries made in the meantime were
// lost while their messages stayed hidden. What was there at opening is kept to tell the user's
// changes apart from the others.
const MANAGER_KEYS = ['frame', 'cast', 'saga', 'timeline', 'ledger', 'events', 'shifts', 'archive', 'wiki', 'hooks'];

function managerSnapshot(memory) {
    return JSON.stringify({ cursor: memory.cursor, ...Object.fromEntries(MANAGER_KEYS.map(k => [k, memory[k]])) });
}

// Three versions of one list: at opening, in the window, now. Only what the user changed is put on
// what is there now.
function mergeEditedList(base, edited, now) {
    const was = new Map((base || []).map(x => [x.id, x]));
    const mine = new Map((edited || []).map(x => [x.id, x]));
    const out = [];
    for (const x of now || []) {
        if (!was.has(x.id)) { out.push(x); continue; }
        if (!mine.has(x.id)) continue; // deleted in the window
        out.push(mergeEditedFields(was.get(x.id), mine.get(x.id), x));
    }
    const current = new Set((now || []).map(x => x.id));
    for (const x of edited || []) if (!was.has(x.id) && !current.has(x.id)) out.push(x); // added in the window
    return out;
}

function mergeEditedFields(base, edited, now) {
    const out = { ...now };
    // An empty box is the same as a field that was never set.
    const text = (v) => (v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length) ? '' : JSON.stringify(v));
    for (const k of new Set([...Object.keys(base || {}), ...Object.keys(edited || {})])) {
        if (text(base?.[k]) !== text(edited?.[k])) out[k] = edited?.[k];
    }
    return out;
}

function mergeManagerEdits(base, edited, now) {
    const out = { frame: mergeEditedFields(base.frame, edited.frame, now.frame) };
    for (const k of ['cast', 'timeline', 'events', 'shifts', 'archive', 'hooks']) out[k] = mergeEditedList(base[k], edited[k], now[k]);
    out.ledger = {
        ...now.ledger,
        entries: mergeEditedList(base.ledger.entries, edited.ledger.entries, now.ledger.entries),
        scene: mergeEditedFields(base.ledger.scene, edited.ledger.scene, now.ledger.scene),
    };
    out.wiki = { ...now.wiki, pages: mergeEditedList(base.wiki?.pages, edited.wiki?.pages, now.wiki?.pages) };
    if (String(base.saga.text || '') === String(edited.saga.text || '')) out.saga = now.saga;
    else if (String(base.saga.text || '') === String(now.saga.text || '')) out.saga = edited.saga;
    else {
        const parts = mergeEditedList(base.saga.parts, edited.saga.parts, now.saga.parts);
        out.saga = { ...now.saga, parts, text: joinSagaParts(parts) };
    }
    return out;
}

async function saveManagerEditsImpl({ root, memory, chatId, opened = null }) {
    if (busy && stillSameChat(chatId)) {
        toastr.info('다른 작업이 끝나면 바로 저장할게요. 채팅을 옮기지 말아 주세요.', APP_NAME);
        while (busy && stillSameChat(chatId)) await sleep(200);
    }
    // false, not the notice itself: what was to follow the save must not run without it (v2.8.27).
    if (!stillSameChat(chatId)) { toastr.warning('채팅이 바뀌어서 저장하지 않았습니다.'); return false; }
    const current = getMemory(true);
    if (current !== memory) { toastr.warning('기억이 바뀌어서 저장하지 않았습니다. 다시 열어주세요.'); return false; }
    const t0 = performance.now();
    let edited;
    if (opened && opened !== managerSnapshot(current)) {
        const base = { ...memory, ...JSON.parse(opened) };
        const mine = collectManager(root, base);
        edited = mergeManagerEdits(base, mine, current);
        const still = new Set(current.timeline.map(n => n.id));
        const texts = new Map(base.timeline.map(n => [n.id, n.text]));
        const lost = mine.timeline.filter(n => !still.has(n.id) && texts.get(n.id) !== n.text).length;
        if (lost) toastr.warning(`고친 요약 ${lost}개는 그 사이 다른 기억으로 합쳐져서 넣지 못했어요. 합쳐진 기억에서 다시 고쳐 주세요.`, APP_NAME, { timeOut: 12000 });
        logActivity('manager', '기억장을 열어 둔 동안 기억이 바뀌어서, 고친 부분만 새 기억에 합쳤어요');
    } else edited = collectManager(root, memory);
    const t1 = performance.now();
    pushHistory(current, '직접 편집');
    const keptIds = new Set(edited.timeline.map(n => n.id));
    const removedIds = new Set(memory.timeline.map(n => n.id).filter(id => !keptIds.has(id)));
    if (removedIds.size) {
        edited.events = edited.events.filter(e => !removedIds.has(e.episodeId));
        edited.shifts = (edited.shifts || []).filter(x => !removedIds.has(x.episodeId));
        edited.archive = edited.archive.filter(a => !removedIds.has(a.ownerId));
    }
    for (const key of MANAGER_KEYS) current[key] = edited[key];
    // A hand edit should show up in the memory block itself, not as a "changed since" note.
    current.rev = (current.rev || 0) + 1;
    const shown = root.querySelector('#lm_restore_mode')?.value === 'show';
    if (removedIds.size) {
        restoreSources(current, removedIds, { show: shown });
    }
    const t2 = performance.now();
    await persistChat();
    const t3 = performance.now();
    refreshInjection();
    updateStatus();
    logActivity('manager', `기억장 저장: 칸 읽기 ${Math.round(t1 - t0)}ms · 되돌리기 준비 ${Math.round(t2 - t1)}ms · 채팅 파일 저장(실리태번) ${Math.round(t3 - t2)}ms · 프롬프트 갱신 ${Math.round(performance.now() - t3)}ms`);
    toastr.success('기억을 저장했습니다.');
    syncAfter();
    // Deleting a memory in the middle leaves a part compress won't go back to: offer to summarize it now.
    const gaps = removedIds.size ? summaryGaps(current) : [];
    if (gaps.length) {
        setTimeout(async () => {
            if (!stillSameChat(chatId) || busy) return;
            const ok = await lmConfirm('지운 구간 다시 요약',
                `지운 기억이 있던 구간(${gapLabel(gaps)})은 이제 요약 없이 원본만 남아 있어요. 압축은 뒤쪽만 이어서 하기 때문에 이 구간은 저절로 다시 요약되지 않아요.<br><br>지금 다시 요약할까요? 나중에 하려면 기억장 → 타임라인의 '요약 없음' 칸에서 할 수 있어요.`,
                { okButton: '지금 다시 요약', cancelButton: '나중에' });
            if (ok && !blockedAfterAsk(chatId)) await runFillGaps({ asked: true });
        }, 400);
    }
    return true;
}



// ---------------------------------------------------------------- story so far, one box per part
// Each part covers its own stretch of the story and is never rewritten by the model, so the user
// can fix one without touching the others. A part the user changed stays as written: the model
// leaves it out when it merges the oldest parts.
function sagaEditorHtml(memory) {
    const parts = memory.saga.parts || [];
    const head = `<div class="lm-field-text"><span class="lm-field-label">지금까지의 이야기</span><span class="lm-hint">오래된 챕터 3개가 모이면 짧은 단락 하나로 아래에 덧붙여요. 앞 단락은 다시 쓰지 않아요. 고친 단락은 그대로 지켜요</span></div>`;
    if (parts.length < 2) {
        return `<div class="lm-saga">${head}
      <textarea class="text_pole" id="lm_saga" rows="${memory.saga.text ? 6 : 2}" placeholder="아직 비어 있어요.">${esc(memory.saga.text)}</textarea>
    </div>`;
    }
    const range = (p) => (p.to >= 0 ? (p.from >= 0 ? `#${p.from}~#${p.to}` : `~#${p.to}`) : '이전 이야기');
    const tag = (p) => p.edited ? '<span class="lm-chip">직접 고침</span>' : p.legacy ? '<span class="lm-chip">예전 방식</span>' : p.merged ? `<span class="lm-chip">단락 ${p.merged}개를 묶음</span>` : '';
    return `<div class="lm-saga">${head}
      <div class="lm-saga-parts">${parts.map((p, i) => `
        <div class="lm-saga-part" data-part-id="${esc(p.id)}">
          <div class="lm-saga-part-head"><b>${i + 1}</b><span class="lm-range">${range(p)}</span>${p.when ? `<span class="lm-hint">${esc(p.when)}</span>` : ''}${tag(p)}</div>
          <textarea class="text_pole lm-saga-text" rows="${Math.min(8, Math.max(2, Math.ceil(String(p.text).length / 90)))}" aria-label="지금까지의 이야기 ${i + 1}번째 단락">${esc(p.text)}</textarea>
        </div>`).join('')}
      </div>
    </div>`;
}

function collectSaga(root, memory) {
    const saga = structuredClone(memory.saga);
    const single = root.querySelector('#lm_saga');
    if (single) {
        // Text written directly becomes one part the user owns (rebuilt from saga.text on load).
        const text = single.value.trim();
        if (text !== String(saga.text || '').trim()) return { ...saga, text, parts: text ? [{ id: newId(), from: saga.parts?.[0]?.from ?? -1, to: saga.coversTo ?? -1, text, edited: true }] : [] };
        return saga;
    }
    const byId = new Map((saga.parts || []).map(p => [p.id, p]));
    const parts = [...root.querySelectorAll('.lm-saga-part')].map(box => {
        const p = byId.get(box.dataset.partId);
        if (!p) return null;
        const text = box.querySelector('.lm-saga-text').value.trim();
        return text === String(p.text).trim() ? p : { ...p, text, edited: true };
    }).filter(p => p && p.text);
    const text = joinSagaParts(parts);
    return { ...saga, parts, text };
}
