// ---------------------------------------------------------------- style comparison ("방식 비교")

const CURRENT_STYLE = '__current';

// Temporarily swaps the prompt templates and style settings, then restores them.
async function withStyle(id, fn) {
    if (id === CURRENT_STYLE) return fn();
    const s = getSettings();
    const style = allStyles()[id];
    if (!style) return fn();
    const keys = Object.keys(style.settings || {}).filter(k => k in defaultSettings);
    const saved = { prompts: s.prompts };
    for (const k of keys) saved[k] = s[k];
    try {
        s.prompts = { ...(style.prompts || {}) };
        for (const k of keys) s[k] = style.settings[k];
        return await fn();
    } finally {
        Object.assign(s, saved);
        // A save in the meantime (any setting, any extension) wrote the borrowed style (v2.8.27).
        ctx().saveSettingsDebounced?.();
    }
}

function compareSample() {
    const s = getSettings();
    const { start, end } = unsummarizedRange();
    let batch = end >= start ? planBatches(start, end)[0] : null;
    let memory = structuredClone(getMemory(true));
    let source = 'next';
    if (!batch) {
        const last = memory.timeline.filter(n => n.tier === 'episode' && n.from >= 0).slice(-1)[0];
        batch = last ? nodeBatch(last) : null;
        if (batch) {
            // Pretend this part was not remembered yet so both runs start from the same place.
            memory.timeline = memory.timeline.filter(n => n.id !== last.id);
            source = 'last';
        }
    }
    if (!batch) return null;
    // Keep the trial cheap: about a third of a normal batch at most.
    const limit = Math.min(s.batchTokens, 9000);
    let tokens = 0;
    let keep = 0;
    for (const line of batch.lines) {
        const t = estTokens(line);
        if (keep && (tokens + t > limit || keep >= 30)) break;
        tokens += t;
        keep++;
    }
    const indices = batch.indices.slice(0, keep);
    return { memory, source, batch: { ...batch, lines: batch.lines.slice(0, keep), indices, to: indices[indices.length - 1], tokens } };
}

function compareResultHtml(label, r) {
    if (r.error) return `<div class="lm-cmp-col"><h4>${esc(label)}</h4><div class="lm-empty">실패: ${esc(r.error)}</div></div>`;
    const n = r.node;
    const stat = [
        `${n.text.length.toLocaleString()}자`,
        `기록 ${Array.isArray(r.ops) ? r.ops.length : 0}건`,
        getSettings().eventsEnabled ? `사건 ${r.events?.length || 0}개` : '',
        Array.isArray(r.voices) && r.voices.length ? `말투 ${r.voices.length}명` : '',
        Array.isArray(r.hooks) && r.hooks.length ? `복선 ${r.hooks.length}개` : '',
        `${(r.ms / 1000).toFixed(1)}초`,
    ].filter(Boolean).join(' · ');
    return `<div class="lm-cmp-col">
  <h4>${esc(label)}</h4>
  <div class="lm-cmp-stat">${esc(stat)}</div>
  <div class="lm-cmp-title"><b>${esc(n.title)}</b>${n.when ? `<span class="lm-range">${esc(n.when)}</span>` : ''}<span class="lm-range">중요도 ${n.importance}</span></div>
  <p class="lm-cmp-text" data-tr>${esc(n.text)}</p>
  ${Array.isArray(r.ops) && r.ops.length ? `<details class="lm-cmp-more"><summary>기록부에 적을 내용 ${r.ops.length}건</summary><ul>${r.ops.filter(o => o && o.key).slice(0, 20).map(o => `<li><b>${esc(o.key)}</b> <span data-tr>${esc(String(o.value || o.op || ''))}</span></li>`).join('')}</ul></details>` : ''}
  <button type="button" class="menu_button lm-btn lm-btn-primary lm-cmp-pick" data-pick>${icon('check')}<span>이 방식 쓰기</span></button>
</div>`;
}

async function compareStyles() {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const c = ctx();
    const s = getSettings();
    const sample = compareSample();
    if (!sample) return toastr.info('비교해 볼 메시지가 없어요. 대화가 조금 쌓이면 다시 해 보세요.');
    const styles = allStyles();
    const currentLabel = `지금 쓰는 것: ${styles[s.promptStyle]?.label || '기본'}${editedSinceStyle() ? ' + 고친 칸' : ''}`;
    const options = { [CURRENT_STYLE]: currentLabel, ...Object.fromEntries(Object.entries(styles).map(([id, st]) => [id, st.label])) };
    const other = Object.keys(styles).find(id => id !== s.promptStyle) || 'default';
    const est = estimateCompress([sample.batch]);
    const chatId = c.getCurrentChatId();
    const pick = document.createElement('div');
    pick.innerHTML = `
<div class="lm-root lm-cmp-setup">
  <h3>${icon('compare')}두 방식 비교해 보기</h3>
  <p class="lm-hint">같은 대화(#${sample.batch.from}~#${sample.batch.to}, ${sample.batch.lines.length}개)를 두 방식으로 한 번씩 요약해서 나란히 보여줘요. ${sample.source === 'last' ? '남은 메시지가 없어서 마지막으로 기억한 구간을 썼어요. ' : ''}비교 결과는 기억에 저장하지 않아요.</p>
  <div class="lm-field lm-field-stack"><div class="lm-field-text"><span class="lm-field-label">A</span></div><select class="text_pole" id="lm_cmp_a">${selectOptions(options, CURRENT_STYLE)}</select></div>
  <div class="lm-field lm-field-stack"><div class="lm-field-text"><span class="lm-field-label">B</span></div><select class="text_pole" id="lm_cmp_b">${selectOptions(options, other)}</select></div>
  <p class="lm-hint">예상: API 2번 · 입력 약 ${fmtTokens(est.input * 2)} 토큰 · 출력 약 ${fmtTokens(est.output * 2)} 토큰</p>
</div>`;
    applyThemeMode(pick.firstElementChild);
    const ok = await new c.Popup(pick, c.POPUP_TYPE.CONFIRM, '', { okButton: '비교 시작', cancelButton: '취소', allowVerticalScrolling: true }).show();
    if (ok !== c.POPUP_RESULT.AFFIRMATIVE || blockedAfterAsk(chatId)) return;
    const a = pick.querySelector('#lm_cmp_a').value;
    const b = pick.querySelector('#lm_cmp_b').value;
    if (a === b) return toastr.info('서로 다른 두 방식을 골라 주세요.');

    const results = {};
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    try {
        for (const [slot, id] of [['a', a], ['b', b]]) {
            if (abortController.signal.aborted || !stillSameChat(chatId)) break;
            setProgress(`방식 비교: ${slot.toUpperCase()} 요약 중`);
            const t0 = Date.now();
            try {
                const r = await withStyle(id, () => summarizeBatchOnce(structuredClone(sample.memory), sample.batch));
                results[slot] = { ...r, ms: Date.now() - t0 };
            } catch (err) {
                if (String(err?.message) === 'aborted') throw err;
                results[slot] = { error: errorDetail(err) };
            }
        }
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info('중지했습니다.');
        else reportError('방식 비교 실패', err);
        return;
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
    }
    if (!results.a || !results.b) return;
    logActivity('compress', `방식 비교: ${options[a]} / ${options[b]}`);

    const root = document.createElement('div');
    root.innerHTML = `
<div class="lm-root lm-cmp">
  <div class="lm-pop-head">
    <h3>${icon('compare')}방식 비교 #${sample.batch.from}~#${sample.batch.to}</h3>
    ${needsTranslation(sample.memory) ? `<button type="button" class="lm-toolbtn" id="lm_cmp_ko">${icon('wiki')}<span>한국어로 보기</span></button>` : ''}
  </div>
  <div class="lm-cmp-grid">
    <div data-slot="${esc(a)}">${compareResultHtml(`A · ${options[a]}`, results.a)}</div>
    <div data-slot="${esc(b)}">${compareResultHtml(`B · ${options[b]}`, results.b)}</div>
  </div>
</div>`;
    applyThemeMode(root.firstElementChild);
    let chosen = null;
    const popup = new c.Popup(root, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true, allowVerticalScrolling: true, leftAlign: true });
    root.addEventListener('click', (event) => {
        const ko = event.target.closest('#lm_cmp_ko');
        if (ko) { toggleTranslation(root, ko); return; }
        const btn = event.target.closest('[data-pick]');
        if (!btn) return;
        chosen = btn.closest('[data-slot]').dataset.slot;
        popup.completeAffirmative();
    });
    await popup.show();
    if (!chosen) return;
    if (chosen === CURRENT_STYLE) return toastr.info('지금 쓰는 지시문을 그대로 써요.');
    const edited = editedSinceStyle();
    if (edited && !await lmConfirm('지시문 방식', `"${styles[chosen].label}" 방식으로 바꿀까요? 직접 고쳐 둔 프롬프트 ${edited}개는 이 방식의 문구로 바뀌어요.`)) return;
    applyPromptStyle(chosen);
    const panel = document.getElementById('lm_settings');
    if (panel) {
        renderPromptEditors(panel);
        renderStyleList(panel, chosen);
    }
    toastr.success(`"${styles[chosen].label}" 방식을 적용했어요.`, APP_NAME);
}

// ---------------------------------------------------------------- merging memories ("기억 합치기")

const MERGE_PARTS = { story: '줄거리·타임라인·사건·작품 설정', ledger: '기록부', cast: '캐릭터 캐해', hooks: '복선', wiki: '위키' };

function normalizeMemory(data) {
    const base = emptyMemory();
    const m = { ...base, ...structuredClone(data || {}) };
    m.saga = { ...base.saga, ...(m.saga || {}) };
    m.ledger = { ...base.ledger, ...(m.ledger || {}) };
    m.ledger.scene = { ...base.ledger.scene, ...(m.ledger.scene || {}) };
    // A file edited by hand can hold null or a bare word where an item belongs.
    const items = (list) => (Array.isArray(list) ? list.filter(x => x && typeof x === 'object') : []);
    const texts = (list) => items(list).map(x => ({ ...x, text: String(x.text ?? '') }));
    m.saga.text = String(m.saga.text ?? '');
    if (m.saga.parts !== undefined) m.saga.parts = texts(m.saga.parts);
    for (const key of ['timeline', 'events', 'hooks']) m[key] = texts(m[key]);
    for (const key of ['shifts', 'archive']) m[key] = items(m[key]);
    m.ledger.entries = items(m.ledger.entries);
    for (const e of m.ledger.entries) if (e.trail !== undefined) e.trail = items(e.trail);
    m.cast = items(m.cast).filter(x => x.name).map(x => ({ ...emptyCastMember(x.name), ...x, quotes: texts(x.quotes), growth: texts(x.growth), ...(x.calls !== undefined ? { calls: items(x.calls) } : {}) }));
    m.wiki = { updatedAt: 0, pages: [], ...(m.wiki || {}) };
    m.wiki.pages = items(m.wiki.pages);
    return m;
}

function memoryStats(m) {
    return `요약 ${m?.timeline?.length || 0} · 기록 ${m?.ledger?.entries?.length || 0} · 사건 ${m?.events?.length || 0}${m?.cast?.length ? ` · 캐릭터 ${m.cast.length}` : ''}`;
}

function mergeMemory(target, source, { parts = Object.keys(MERGE_PARTS), label = '' } = {}) {
    const src = carryOver(normalizeMemory(source));
    const want = new Set(parts);
    const stats = { nodes: 0, events: 0, entries: 0, cast: 0, hooks: 0, wiki: 0 };
    if (want.has('story')) {
        const carried = [];
        const story = src.saga.text.trim();
        // v2.8.36: merged once before. The same story is not added again, and one that has grown
        // since takes the place of the old copy, unless the user has rewritten that.
        const from = label || '-';
        const old = target.timeline.find(n => n.carried?.from === from && hashString(n.text) === n.carried.sig);
        if (story && !target.timeline.some(n => String(n.text || '').trim() === story)) {
            const sig = hashString(story);
            if (old) { Object.assign(old, { text: story, carried: { from, sig } }); stats.nodes++; }
            else carried.push({ id: newId(), tier: 'chapter', from: -1, to: -1, title: `Earlier chat${label ? ` (${label})` : ''}: the story so far`, when: '', text: story, importance: 4, keywords: [], pinned: false, condensed: 0, msgCount: 0, carried: { from, sig } });
        }
        // What the target does not have yet. Two different items under one id both stay.
        const fresh = (list, have) => {
            const known = new Set(have.map(x => x.id));
            const seen = new Map();
            const out = [];
            for (const x of list) {
                const body = JSON.stringify({ ...x, id: '' });
                if (x.id ? known.has(x.id) : have.some(y => y.text !== undefined && y.text === x.text)) continue;
                if (seen.has(body) && (!x.id || seen.get(body).has(x.id))) continue;
                const id = !x.id || out.some(y => y.id === x.id) ? newId() : x.id;
                seen.set(body, (seen.get(body) || new Set()).add(x.id));
                out.push({ ...x, id });
            }
            return out;
        };
        for (const n of fresh(src.timeline, target.timeline)) carried.push({ ...n, review: null });
        // The other chat happened earlier: its memories go after earlier carried ones and before this chat's own.
        const firstOwn = target.timeline.findIndex(n => n.from !== -1);
        target.timeline.splice(firstOwn === -1 ? target.timeline.length : firstOwn, 0, ...carried);
        stats.nodes += carried.length;
        const events = fresh(src.events, target.events);
        target.events.push(...events);
        stats.events = events.length;
        target.shifts = [...fresh(src.shifts, target.shifts || []), ...(target.shifts || [])];
        target.archive.push(...fresh(src.archive, target.archive));
    }
    if (want.has('ledger')) {
        // v2.8.30: "A <-> B" and "B <-> A" are one relationship, and an item is known under its
        // other spellings. "A -> B" keeps its direction.
        const pair = (key) => {
            const sides = relationKey(key).split(' <-> ');
            return sides.length === 2 ? sides.map(normName).sort().join('\n') : '';
        };
        const find = (cat, key) => findLedgerEntry(target.ledger.entries, cat, cat === 'relation' ? relationKey(key) : String(key))
            || (cat === 'relation' && pair(key) ? target.ledger.entries.find(e => e.cat === cat && pair(e.key) === pair(key)) : undefined);
        const ids = new Set(target.ledger.entries.map(e => e.id));
        for (const e of src.ledger.entries) {
            if (!e?.key || find(e.cat, e.key)) continue;
            target.ledger.entries.push({ ...e, id: ids.has(e.id) ? newId() : e.id });
            stats.entries++;
        }
        const sc = target.ledger.scene;
        if (![sc.time, sc.place, sc.present, sc.mood].some(Boolean)) target.ledger.scene = { ...src.ledger.scene };
    }
    if (want.has('cast')) {
        // Message numbers of the other chat mean nothing here.
        const fromOther = (q) => (q.at >= 0 ? { ...q, at: -2 } : q);
        for (const m of src.cast) {
            const mine = castFind(target, m.name);
            if (!mine) {
                target.cast.push({ ...m, id: newId(), quotes: m.quotes.map(fromOther) });
                stats.cast++;
                continue;
            }
            const was = JSON.stringify(mine);
            if (!mine.core && m.core) mine.core = m.core;
            if (!mine.speech && m.speech) mine.speech = m.speech;
            if (!mine.self && m.self) mine.self = m.self;
            // The other chat came first: its lines and changes go in front, in their own order.
            const seen = new Set(mine.quotes.map(q => normQuote(q.text)));
            const quotes = m.quotes.filter(q => q.text && !seen.has(normQuote(q.text)) && seen.add(normQuote(q.text))).map(fromOther);
            mine.quotes = [...quotes, ...mine.quotes];
            const grown = new Set(mine.growth.map(g => g.text));
            mine.growth = [...m.growth.filter(g => g.text && !grown.has(g.text) && grown.add(g.text)), ...mine.growth];
            // v2.8.36: other names and forms of address were left behind without a word.
            const others = new Set(target.cast.filter(x => x !== mine).flatMap(x => memberNames(x)).map(normName));
            const names = new Set(memberNames(mine).map(normName));
            const aliases = memberNames(m).filter(n => normName(n) && !others.has(normName(n)) && !names.has(normName(n)) && names.add(normName(n)));
            if (aliases.length) mine.aliases = [...(mine.aliases || []), ...aliases].slice(0, 8);
            const calls = (m.calls || []).filter(x => x.to && x.term && !(mine.calls || []).some(y => normName(y.to) === normName(x.to) && normName(y.term) === normName(x.term)));
            if (calls.length) mine.calls = [...calls, ...(mine.calls || [])];
            const levels = (Array.isArray(m.levels) ? m.levels : []).filter(x => x?.to && !(mine.levels || []).some(y => normName(y.to) === normName(x.to)));
            if (levels.length) mine.levels = [...(mine.levels || []), ...levels];
            if (JSON.stringify(mine) !== was) stats.cast++;
        }
    }
    if (want.has('hooks')) {
        target.hooks = target.hooks || [];
        const seen = new Set(target.hooks.map(h => normQuote(h.text)));
        for (const h of src.hooks) {
            if (!h?.text || seen.has(normQuote(h.text))) continue;
            target.hooks.push({ ...h, id: newId(), from: -1, resolvedAt: h.status === 'resolved' ? -1 : null });
            seen.add(normQuote(h.text));
            stats.hooks++;
        }
    }
    if (want.has('wiki')) {
        target.wiki = target.wiki || { updatedAt: 0, pages: [] };
        for (const p of src.wiki.pages) {
            if (!p?.title || target.wiki.pages.some(x => wikiSamePage(target, x, p))) continue;
            target.wiki.pages.push({ ...p, id: newId() });
            stats.wiki++;
        }
    }
    // The work and its setting belong to the story: not wanted when only hooks were asked for.
    if (want.has('story')) for (const [k, v] of Object.entries(src.frame || {})) {
        if (v && !target.frame[k] && k !== 'mode') target.frame[k] = v;
    }
    target.merged = [...(target.merged || []), { label, at: Date.now(), parts: [...want] }].slice(-30);
    return stats;
}

async function fetchJson(url, body) {
    const res = await fetch(url, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`서버 응답 ${res.status}`);
    return res.json();
}

async function mergeSources() {
    const c = ctx();
    const current = c.getCurrentChatId();
    const out = [];
    if (c.groupId) {
        const group = (c.groups || []).find(g => String(g.id) === String(c.groupId));
        for (const id of [...(group?.chats || [])].reverse()) {
            if (id !== current) out.push({ kind: 'group', id, label: id, memory: undefined });
        }
        return out;
    }
    const ch = c.characters?.[c.characterId];
    if (!ch?.avatar) return out;
    const data = await fetchJson('/api/characters/chats', { avatar_url: ch.avatar, metadata: true });
    const list = Array.isArray(data) ? data : Object.values(data || {});
    const when = (x) => new Date(x).getTime() || Number(x) || 0;
    for (const x of list) {
        if (!x || typeof x !== 'object' || !x.file_name) continue;
        const id = String(x.file_name).replace(/\.jsonl$/, '');
        if (id === current) continue;
        const mem = x.chat_metadata?.[META_KEY];
        out.push({ kind: 'chat', id, label: id, items: x.chat_items, last: when(x.last_mes), memory: mem && hasContent(normalizeMemory(mem)) ? mem : null });
    }
    out.sort((a, b) => (Number(!!b.memory) - Number(!!a.memory)) || (b.last - a.last));
    return out;
}

async function loadSourceMemory(src) {
    if (src.memory !== undefined) return src.memory;
    const data = await fetchJson('/api/chats/group/get', { id: src.id });
    const head = Array.isArray(data) ? data.find(x => x && x.chat_metadata) : null;
    const mem = head?.chat_metadata?.[META_KEY];
    return mem && hasContent(normalizeMemory(mem)) ? mem : null;
}

async function runMerge(source, label, parts) {
    const c = ctx();
    const memory = getMemory(true);
    pushHistory(memory, `기억 합치기: ${label}`);
    const st = mergeMemory(memory, source, { parts, label });
    await persistChat();
    refreshInjection();
    updateStatus();
    syncAfter();
    const bits = [st.nodes && `요약 ${st.nodes}개`, st.events && `사건 ${st.events}개`, st.entries && `기록 ${st.entries}개`, st.cast && `캐릭터 ${st.cast}명`, st.hooks && `복선 ${st.hooks}개`, st.wiki && `위키 ${st.wiki}쪽`].filter(Boolean);
    const msg = bits.length ? `${label}의 기억을 합쳤어요: ${bits.join(', ')}` : `${label}에서 새로 더할 기억이 없었어요.`;
    toastr.success(`${msg}. 되돌리기로 취소할 수 있어요.`, APP_NAME, { timeOut: 7000 });
    logActivity('compress', msg);
    return true;
}

async function openMerge() {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    if (busy) return toastr.warning('작업이 끝난 뒤에 해 주세요.');
    const c = ctx();
    const chatId = c.getCurrentChatId();
    const root = document.createElement('div');
    root.innerHTML = `
<div class="lm-root lm-merge">
  <h3>${icon('merge')}다른 기억 합치기</h3>
  <p class="lm-hint">다른 채팅에서 쌓은 기억을 지금 기억에 더해요. 지금 기억은 그대로 두고, 겹치는 기록은 지금 것을 남겨요. 합친 기억은 “이전 채팅”으로 표시돼요.</p>
  <h4 class="lm-subhead">어디서 가져올까요</h4>
  <div class="lm-merge-list" id="lm_merge_list" role="radiogroup" aria-label="가져올 기억"><div class="lm-empty">채팅 목록을 불러오는 중…</div></div>
  <div class="lm-merge-file"><button type="button" class="lm-chipbtn" id="lm_merge_file_btn">${icon('import')}<span>기억 파일(.json)에서 가져오기</span></button><span class="lm-hint" id="lm_merge_file_name"></span></div>
  <input type="file" id="lm_merge_file" accept=".json,application/json" hidden>
  <h4 class="lm-subhead">무엇을 합칠까요</h4>
  <div class="lm-merge-parts">${Object.entries(MERGE_PARTS).map(([k, v]) => `<label class="lm-merge-part"><input type="checkbox" value="${k}" checked><span>${esc(v)}</span></label>`).join('')}</div>
</div>`;
    applyThemeMode(root.firstElementChild);
    const sources = [];
    let picked = null;
    const listEl = root.querySelector('#lm_merge_list');
    const card = (src, i) => `<label class="lm-merge-src${src.memory === null ? ' empty' : ''}"><input type="radio" name="lm_merge_src" value="${i}" ${src.memory === null ? 'disabled' : ''}>
      <span class="lm-merge-name">${esc(src.label)}</span>
      <span class="lm-hint">${src.kind === 'handoff' ? `이어가기로 저장한 기억 · ${new Date(src.last).toLocaleDateString()}` : src.kind === 'file' ? '파일' : ''}${src.kind === 'chat' ? `메시지 ${src.items ?? '?'}개${src.last ? ` · ${new Date(src.last).toLocaleDateString()}` : ''}` : ''}${src.kind === 'group' ? '그룹 채팅 (고르면 불러와요)' : ''}${src.memory ? ` · ${memoryStats(src.memory)}` : src.memory === null ? ' · 기억 없음' : ''}</span>
    </label>`;
    const render = () => {
        listEl.innerHTML = sources.length ? sources.map(card).join('') : '<div class="lm-empty">기억이 있는 다른 채팅이 없어요. 파일에서 가져올 수 있어요.</div>';
        if (picked !== null) listEl.querySelector(`input[value="${picked}"]`)?.click();
    };
    (async () => {
        try {
            const lf = store();
            const key = handoffKey();
            const hand = key && lf ? await lf.getItem(key) : null;
            if (hand?.memory && hand.chatId !== chatId) sources.push({ kind: 'handoff', label: `${hand.name || '이 캐릭터'}의 이어가기 기억`, last: hand.at, memory: hand.memory });
            sources.push(...await mergeSources());
        } catch (err) {
            console.warn(LOG_PREFIX, 'merge sources failed', err);
            toastr.warning(`채팅 목록을 불러오지 못했어요: ${err.message}`);
        }
        render();
    })();
    listEl.addEventListener('change', async (event) => {
        const input = event.target.closest('input[name="lm_merge_src"]');
        if (!input) return;
        picked = Number(input.value);
        const src = sources[picked];
        if (src && src.memory === undefined) {
            input.closest('.lm-merge-src').querySelector('.lm-hint').textContent = '불러오는 중…';
            try { src.memory = await loadSourceMemory(src); } catch (err) { src.memory = null; toastr.warning(`불러오지 못했어요: ${err.message}`); }
            if (!src.memory) picked = null;
            render();
        }
    });
    const fileInput = root.querySelector('#lm_merge_file');
    root.querySelector('#lm_merge_file_btn').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        try {
            const data = JSON.parse(await file.text());
            const mem = data?.memory && Array.isArray(data.memory.timeline) ? data.memory : data;
            if (!mem || !Array.isArray(mem.timeline) || !mem.ledger) throw new Error('코끼리를 생각하지마 기억 파일이 아니에요.');
            sources.unshift({ kind: 'file', label: file.name, memory: mem });
            picked = 0;
            render();
        } catch (err) {
            toastr.error(`파일을 읽지 못했어요: ${err.message}`);
        }
    });
    const result = await new c.Popup(root, c.POPUP_TYPE.CONFIRM, '', { okButton: '합치기', cancelButton: '취소', wide: true, allowVerticalScrolling: true, leftAlign: true }).show();
    if (result !== c.POPUP_RESULT.AFFIRMATIVE) return false;
    const src = picked === null ? null : sources[picked];
    if (!src?.memory) { toastr.info('가져올 기억을 골라 주세요.'); return false; }
    const parts = [...root.querySelectorAll('.lm-merge-part input:checked')].map(x => x.value);
    if (!parts.length) { toastr.info('합칠 항목을 하나 이상 골라 주세요.'); return false; }
    if (blockedAfterAsk(chatId)) return false;
    const already = (getMemory(true).merged || []).some(x => x.label === src.label);
    if (already && !await lmConfirm('기억 합치기', `"${src.label}"의 기억은 이미 한 번 합쳤어요. 또 합칠까요? (겹치는 기록은 건너뛰어요)`)) return false;
    if (blockedAfterAsk(chatId)) return false;
    return runMerge(src.memory, src.label, parts);
}

// ---------------------------------------------------------------- foreshadowing tab rows

function hookRow(h) {
    const done = h.status === 'resolved';
    return `
<div class="lm-hook lm-item${done ? ' lm-hook-done' : ''}" data-hook-id="${esc(h.id)}">
  <div class="lm-node-meta">
    ${selBox()}
    <select class="text_pole lm-hook-kind lm-quiet" aria-label="복선 종류">${selectOptions(HOOK_KINDS, h.kind || 'hint')}</select>
    <span class="lm-range">${h.from === -1 ? '이전 채팅' : h.from >= 0 ? `#${h.from}` : '직접 추가'}</span>
    ${done && h.resolvedAt !== null && h.resolvedAt !== undefined ? `<span class="lm-range">회수 ${h.resolvedAt >= 0 ? `#${h.resolvedAt}` : ''}</span>` : ''}
    <span class="lm-spacer"></span>
    <span class="lm-ctl">
      ${impControl(h.importance || 3)}
      <label class="lm-hook-state" title="이야기에서 풀렸으면 체크. 풀린 복선은 AI에게 다시 상기시키지 않아요"><input type="checkbox" class="lm-hook-done-cb" ${done ? 'checked' : ''}><span>회수됨</span></label>
      ${deleteButton()}
    </span>
  </div>
  <textarea class="text_pole lm-text lm-quiet" rows="2" aria-label="복선 내용" placeholder="예: 레온이 낡은 은반지를 버리지 못한다">${esc(h.text || '')}</textarea>
  <label class="lm-quiet-row lm-hook-how-row"><span class="lm-quiet-k">어떻게 풀렸나</span><textarea rows="${growRows(h.how || '')}" class="text_pole lm-hook-how lm-quiet lm-grow" placeholder="회수됐을 때만" aria-label="어떻게 풀렸나">${esc(h.how || '')}</textarea></label>
</div>`;
}

function hooksPaneHtml(memory) {
    const hooks = memory.hooks || [];
    const ordered = [...hooks.filter(h => h.status !== 'resolved').reverse(), ...hooks.filter(h => h.status === 'resolved').reverse()];
    return `
    <div class="lm-wiki-tools">
      <button type="button" class="lm-toolbtn lm-toolbtn-accent" id="lm_hook_add">${icon('plus')}<span>복선 추가</span></button>
      <label class="lm-restore"><input type="checkbox" id="lm_hook_open_only"><span>안 풀린 것만</span></label>
    </div>
    <p class="lm-hint lm-pane-intro">요약할 때 나중에 회수될 만한 암시·수수께끼·약속을 모아 둬요. 안 풀린 복선은 중요한 것부터 AI에게 “잊지 말 것”으로 전달하고, 이야기에서 풀리면 회수됨으로 바뀌어요.${getSettings().hooksEnabled ? '' : ' <b>지금은 설정 → 챙길 것 탭의 "복선 추적"이 꺼져 있어요.</b>'}</p>
    ${hooks.length ? bulkBar('hooks') : ''}
    <div id="lm_hooks" class="lm-list">${ordered.map(hookRow).join('') || '<div class="lm-empty lm-hook-empty">아직 모인 복선이 없어요. 압축하면 자동으로 찾아 두고, 직접 추가해도 돼요.</div>'}</div>`;
}

function collectHooks(root, memory) {
    const rows = new Map();
    root.querySelectorAll('#lm_hooks .lm-hook').forEach(row => rows.set(row.dataset.hookId, row));
    const known = new Set((memory.hooks || []).map(h => h.id));
    const read = (h, row) => {
        if (row.classList.contains('lm-deleted')) return null;
        const done = row.querySelector('.lm-hook-done-cb').checked;
        return {
            ...h,
            kind: row.querySelector('.lm-hook-kind').value,
            text: row.querySelector('.lm-text').value.trim(),
            how: oneLine(row.querySelector('.lm-hook-how').value),
            importance: readImp(row),
            status: done ? 'resolved' : 'open',
            resolvedAt: done ? (h.resolvedAt ?? memory.cursor) : null,
        };
    };
    const kept = (memory.hooks || []).map(h => (rows.has(h.id) ? read(h, rows.get(h.id)) : h));
    const added = [...rows.entries()].filter(([id]) => !known.has(id)).map(([id, row]) => read({ id, from: -2, keywords: [] }, row));
    return [...kept, ...added].filter(h => h && h.text);
}

