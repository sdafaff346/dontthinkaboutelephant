// ---------------------------------------------------------------- recall picks (v2.7.0)
// "다음 답변에 회상 넣기": the user picks old memories from a search and they go into the next
// reply ahead of the automatic recall, which keeps working as before. After the reply arrives the
// picks are marked used: a swipe, regenerate or continue of that reply still gets them, and the
// next new reply releases them. Stored in the chat file so a reload keeps them.
const PICKS_KEY = 'lm_recall_picks';
const PICKS_MAX = 5;
// v2.8.9: 2,000 tokens cut one long role-play message (about 1,800 Korean characters) in half.
// The user chose these, for one reply, so they get more room.
const PICKS_BUDGET = 6000;
const PICK_CHARS_MAX = 20000;
const PICKS_BY_NUMBER_MAX = 10;
// Generation types that redo or extend the reply the picks already went into.
const PICKS_KEEP_TYPES = new Set(['swipe', 'regenerate', 'continue', 'impersonate']);
// Set when picks went into a prompt, so only that reply marks them used: { chat, keys }.
let picksSentFor = null;

function recallPicks() {
    if (!hasChat()) return null;
    const meta = ctx().chatMetadata;
    if (!meta) return null;
    const p = meta[PICKS_KEY];
    if (!p || typeof p !== 'object' || !Array.isArray(p.items)) return { items: [], usedAt: null };
    return {
        items: p.items.filter(x => x && typeof x.display === 'string' && x.display.trim()).slice(0, PICKS_MAX).map(x => ({ ...x, key: pickKey(x) })),
        usedAt: Number.isInteger(p.usedAt) ? p.usedAt : null,
    };
}

// During a reply the chat is saved right after it anyway, so those changes only queue a save.
function savePicks(p, { now = true } = {}) {
    const c = ctx();
    const meta = c.chatMetadata;
    if (!meta) return;
    if (!p.items.length) delete meta[PICKS_KEY];
    else meta[PICKS_KEY] = { items: p.items, usedAt: p.usedAt };
    try {
        if (now && c.saveMetadata) Promise.resolve(c.saveMetadata()).catch(err => console.warn(LOG_PREFIX, 'picks save failed', err));
        else c.saveMetadataDebounced?.();
    } catch (err) { console.warn(LOG_PREFIX, 'picks save failed', err); }
    try { updateQuickDot(); } catch { /* cosmetic only */ }
}

function picksWaiting() {
    const p = recallPicks();
    return p && p.usedAt === null ? p.items.length : 0;
}

// v2.8.40: an original message is one pick, whichever piece of it was found; a note is known by
// its id, so it stays the same pick after its wording was changed.
function pickKey(item) {
    if (item.kind === 'raw' && item.from >= 0) return `raw:${item.from}:${item.to ?? item.from}`;
    const id = item.id ?? item.nodeId;
    if (id) return `${item.kind}:${id}`;
    return `${item.kind}:${item.from ?? ''}:${item.to ?? ''}:${hashString(String(item.display || ''))}`;
}

// v2.8.30: the numbers of waiting picks move with a deletion, like every other stored number.
function movePicks(map) {
    const p = recallPicks();
    if (!p?.items.length) return;
    const at = (n) => (map.size && Number.isInteger(n) && n >= 0 ? map.point(n) : n);
    const items = p.items.flatMap(x => {
        let moved = { ...x, from: at(x.from), to: at(x.to) };
        // v2.8.40: a picked message that was deleted itself goes; its number is another one's now.
        if (x.kind === 'raw' && x.from >= 0 && x.to - x.from <= PICKS_BY_NUMBER_MAX) {
            moved = findPickedText(x, moved.from);
            if (!moved) return [];
        }
        return [{ ...moved, key: pickKey(moved) }];
    });
    const usedAt = p.usedAt === null ? null : at(p.usedAt);
    if (JSON.stringify([items, usedAt]) !== JSON.stringify([p.items, p.usedAt])) savePicks({ items, usedAt }, { now: false });
}

// Where the picked message is now: first near the number it should have, then anywhere.
function findPickedText(item, near) {
    const body = (text) => String(text).replace(/^\[#\d+\]\s*/gm, '').trim();
    const size = item.to - item.from;
    const want = body(item.display);
    const last = (ctx().chat?.length || 0) - 1 - size;
    const order = Array.from({ length: Math.max(0, last + 1) }, (_, i) => i).sort((a, b) => Math.abs(a - near) - Math.abs(b - near));
    const from = order.find(i => want && body(fullRawText(i, i + size)).includes(want));
    return from === undefined ? null : { ...item, from, to: from + size, display: fullRawText(from, from + size) };
}

// v2.8.40: a pick kept the words it had when it was chosen. What it says now, or null when that
// message or note is gone.
function freshPick(item) {
    const put = (display) => (String(display || '').trim() ? { ...item, display: String(display).slice(0, PICK_CHARS_MAX) } : null);
    if (item.kind === 'raw') {
        if (!(item.from >= 0)) return item;
        if (item.to >= (ctx().chat?.length || 0)) return null;
        return item.to - item.from > PICKS_BY_NUMBER_MAX ? item : put(fullRawText(item.from, item.to));
    }
    const memory = getMemory(false);
    if (!item.id || !memory) return item;
    const named = (x) => `${x.title}: ${x.text}`;
    if (item.kind === 'event') {
        const e = memory.events.find(x => x?.id === item.id);
        return e ? put(eventDisplay(e)) : null;
    }
    // A summary folded into a chapter goes on in the archive under the same id.
    const node = memory.timeline.find(x => x?.id === item.id);
    if (node) return put(named(node));
    const kept = memory.archive.find(x => x?.id === item.id && !x.rewound);
    if (kept) return put(named(kept) + entryLimits(kept));
    const back = memory.ledger.entries.find(x => x?.id === item.id);
    return back ? put(`${CATEGORY_EN[back.cat] || back.cat}: ${back.key}: ${back.value}${entryLimits(back)}`) : null;
}

// Brings the waiting picks up to date (after an edit, before they are sent).
function refreshPicks() {
    const p = recallPicks();
    if (!p?.items.length) return p;
    const items = p.items.map(freshPick).filter(Boolean);
    if (JSON.stringify(items.map(x => x.display)) === JSON.stringify(p.items.map(x => x.display))) return p;
    if (items.length < p.items.length) logActivity('recall', `직접 고른 기억 ${p.items.length - items.length}개는 원본이 지워져서 예약에서 뺐어요`);
    const next = { items, usedAt: items.length ? p.usedAt : null };
    savePicks(next, { now: false });
    return next;
}

// The memory is cut back to before message #cut: what was picked from after it goes as well.
function cutPicks(cut) {
    const p = recallPicks();
    const items = p?.items.filter(x => !((x.to ?? x.from) >= cut)) || [];
    if (p && items.length < p.items.length) savePicks({ items, usedAt: items.length ? p.usedAt : null }, { now: false });
}

function isPicked(item) {
    const p = recallPicks();
    if (!p || p.usedAt !== null) return false;
    const key = pickKey(item);
    return p.items.some(x => x.key === key);
}

// Adds or removes one search result. Returns 'added', 'removed', 'full' or ''.
function togglePick(item) {
    const p = recallPicks();
    if (!p || !item || !String(item.display || '').trim()) return '';
    // Picks a past reply already used are done; a new pick starts a new set.
    if (p.usedAt !== null) { p.items = []; p.usedAt = null; }
    const key = pickKey(item);
    const at = p.items.findIndex(x => x.key === key);
    if (at >= 0) {
        p.items.splice(at, 1);
        savePicks(p);
        return 'removed';
    }
    if (p.items.length >= PICKS_MAX) return 'full';
    const from = Number.isInteger(item.from) ? item.from : -1;
    const to = Number.isInteger(item.to) ? item.to : from;
    p.items.push({
        key,
        kind: ['event', 'archive', 'raw', 'node'].includes(item.kind) ? item.kind : 'event',
        ...(item.id ?? item.nodeId ? { id: item.id ?? item.nodeId } : {}),
        from,
        to,
        when: String(item.when || '').slice(0, 80),
        display: (item.kind === 'raw' && fullRawText(from, to)) || String(item.display).slice(0, PICK_CHARS_MAX),
    });
    savePicks(p);
    return 'added';
}

// v2.8.9: the search keeps original dialogue in pieces of up to 1,500 characters, so a picked
// piece was a long message cut in the middle. A picked one is read again from the chat, whole.
function fullRawText(from, to) {
    const chat = ctx().chat || [];
    if (from < 0 || to < from || to - from > PICKS_BY_NUMBER_MAX) return '';
    const lines = rangeIndices(from, to).map(i => chat[i]).map((msg, k) => (msg && typeof msg.mes === 'string' ? messageLine(msg, from + k) : ''))
        .filter(line => line.trim());
    return lines.join('\n').slice(0, PICK_CHARS_MAX);
}

// "#11", "#10~#12", "#12-13": those original messages as search results, whole. Null when the
// search is not only message numbers.
function numberedPicks(query) {
    const m = String(query || '').trim().match(/^#\s*(\d+)(?:\s*[~\-–]\s*#?\s*(\d+))?$/);
    if (!m) return null;
    const chat = ctx().chat || [];
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    const from = Math.min(a, b);
    const to = Math.min(Math.max(a, b), from + PICKS_BY_NUMBER_MAX - 1, chat.length - 1);
    const out = [];
    for (let i = from; i <= to; i++) {
        const msg = chat[i];
        if (!msg || typeof msg.mes !== 'string' || !msg.mes.trim()) continue;
        const display = fullRawText(i, i);
        if (display) out.push({ item: { kind: 'raw', from: i, to: i, display, hash: hashString(`num|${i}|${display}`) }, score: 0, why: '' });
    }
    return out;
}

function clearPicks({ quiet = false } = {}) {
    const p = recallPicks();
    if (!p || !p.items.length) return;
    savePicks({ items: [], usedAt: null });
    if (!quiet) toastr.info('다음 답변에 넣을 기억 예약을 모두 풀었어요.', APP_NAME);
}

// Over the budget, the longest picks are shortened (at a sentence end where possible) so that
// every pick still goes in.
function fitPicks(items, budget = PICKS_BUDGET) {
    const out = items.map(x => ({ ...x }));
    for (let guard = 0; guard < out.length; guard++) {
        const total = out.reduce((n, x) => n + estTokens(x.display), 0);
        if (total <= budget) break;
        const longest = out.reduce((a, b) => (estTokens(b.display) > estTokens(a.display) ? b : a));
        const others = total - estTokens(longest.display);
        const room = Math.max(Math.floor(budget / out.length), budget - others);
        const cost = estTokens(longest.display);
        if (cost <= room) break;
        const keep = Math.max(120, Math.floor(longest.display.length * room / cost));
        const cut = longest.display.slice(0, keep);
        const end = cut.search(/[.!?。…][^.!?。…]*$/);
        longest.display = `${cut.slice(0, end > keep * 0.5 ? end + 1 : keep)}…`;
        longest.cut = true;
    }
    return out;
}

// The picks for this generation. A new reply after the one that used them releases them.
function picksForTurn(type) {
    picksSentFor = null;
    const p = refreshPicks();
    if (!p || !p.items.length) return [];
    if (p.usedAt !== null && !PICKS_KEEP_TYPES.has(type)) {
        savePicks({ items: [], usedAt: null }, { now: false });
        logActivity('recall', `직접 고른 기억 ${p.items.length}개는 지난 답변에 넣었으니 예약을 풀었어요`);
        return [];
    }
    if (type !== 'impersonate') picksSentFor = { chat: chatMark(), keys: p.items.map(x => x.key) };
    return fitPicks(p.items);
}

// What the next new reply would get (for the preview): used picks will be released by then.
function pendingPicks() {
    const p = recallPicks();
    return p && p.usedAt === null ? fitPicks(p.items.map(freshPick).filter(Boolean)) : [];
}

// A reply arrived: the picks it was given are now used.
function notePicksUsed(id, type) {
    if (!picksSentFor || !stillSameChat(picksSentFor.chat)) return;
    if (['quiet', 'impersonate', 'first_message'].includes(type)) return;
    const msg = ctx().chat?.[id];
    if (!msg || msg.is_user || !String(msg.mes ?? '').trim()) return;
    const { keys } = picksSentFor;
    picksSentFor = null;
    const p = recallPicks();
    if (!p || !p.items.length || p.usedAt !== null) return;
    const sent = p.items.filter(x => keys.includes(x.key));
    // v2.8.40: picked while this reply was being written: it has not been sent, so it waits.
    const waiting = p.items.filter(x => !keys.includes(x.key));
    if (waiting.length) {
        savePicks({ items: waiting, usedAt: null }, { now: false });
        if (sent.length) toastr.info(`먼저 고른 기억 ${sent.length}개를 이번 답변에 넣었어요. 답변을 쓰는 동안 고른 ${waiting.length}개는 다음 답변에 넣을게요.`, APP_NAME, { timeOut: 7000 });
        return;
    }
    if (!sent.length) return;
    savePicks({ items: sent, usedAt: id }, { now: false });
    toastr.info(`직접 고른 기억 ${sent.length}개를 이번 답변에 넣었어요. 이 답변을 스와이프·재생성하면 다시 넣고, 다음 메시지를 보내면 예약이 풀려요.`, APP_NAME, { timeOut: 7000 });
}

function recallLine(item) {
    const label = { event: 'event', archive: 'earlier note', raw: 'original dialogue', node: 'earlier summary' };
    const last = (ctx().chat?.length || 1) - 1;
    const to = item.to ?? item.from;
    const ago = to >= 0 && last - to >= 40 ? `, about ${Math.round((last - to) / 10) * 10} messages ago` : '';
    const where = rangeLabel(item.from ?? -2, item.to ?? item.from ?? -2);
    return `- [${label[item.kind] || 'earlier note'}, ${where}${ago}${item.when ? `, in-story ${item.when}` : ''}] ${String(item.display).replace(/\n+/g, ' / ')}`;
}

function picksText(items) {
    if (!items?.length) return '';
    return [
        '<chosen_memories>',
        'The user picked these moments from earlier in the story for this reply: the scene is meant to touch on them. Bring them in where they fit naturally (remembering, referring back, a promise or a clue coming back), keep their facts exact, and compare their in-story time with the current one, since they already happened. Do not mention this list.',
        ...items.map(recallLine),
        '</chosen_memories>',
    ].join('\n');
}

// Drops automatic results that are the same memory as a pick.
function withoutPicked(results, items) {
    if (!items?.length) return results;
    const keys = new Set(items.map(x => pickKey(x)));
    // v2.8.40: by place only for original messages and for picks saved without an id. Everything
    // from an earlier chat has the same place (-1), and picking one kept all the others out.
    const spans = items.filter(x => x.from >= 0 && !x.id);
    const inside = (r) => spans.some(x => x.kind === r.kind && (x.kind === 'raw' ? r.from >= x.from && r.to <= x.to : r.from === x.from && r.to === x.to));
    return results.filter(r => !keys.has(pickKey(r.item)) && !inside(r.item));
}

// ---------------------------------------------------------------- picker window

async function openRecallPicker(query = '') {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const c = ctx();
    let results = [];
    let note = '';
    let asked = 0;
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="lm-root lm-manager lm-pick-root">
      <div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>다음 답변에 회상 넣기</h3></div>
      <p class="lm-hint lm-pane-intro">떠올리게 하고 싶은 기억을 찾아서 고르면, 다음 답변에 자동 회상보다 먼저 넣어요. 답변을 받은 뒤 다음 메시지를 보내면 예약이 저절로 풀려요. 최대 ${PICKS_MAX}개. 원본 메시지는 <b>#12</b>처럼 번호로 바로 찾을 수 있어요.</p>
      <form class="lm-pick-form"><div class="lm-search">${icon('search')}<input class="text_pole lm-filter lm-pick-q" placeholder="찾을 장면: 약속, 반지, 이름… 또는 #12, #10~#14" aria-label="기억 검색"></div><button type="submit" class="menu_button lm-pick-go">${icon('search')}<span>찾기</span></button></form>
      <section class="lm-pick-chosen"></section>
      <div class="lm-results lm-pick-results"></div>
    </div>`;
    const root = wrap.firstElementChild;
    applyThemeMode(root);
    const input = root.querySelector('.lm-pick-q');
    input.value = query;
    const head = (item) => `<span class="lm-chip lm-chip-${esc(item.kind)}">${RECALL_KIND_KO[item.kind] || '옛 기억'}</span><span class="lm-range">${item.from >= 0 ? `#${item.from}~#${item.to}` : '이전 채팅'}</span>`;
    const render = () => {
        const p = recallPicks() || { items: [], usedAt: null };
        const used = p.usedAt !== null;
        // Picks over the budget are shortened when sent; say which.
        const fitted = fitPicks(p.items);
        const cutNote = (k) => (fitted[k]?.cut ? '<div class="lm-hint lm-pick-cut">길어서 앞부분만 넣어요 (함께 고른 기억과 합쳐 약 6,000토큰까지)</div>' : '');
        root.querySelector('.lm-pick-chosen').innerHTML = p.items.length
            ? `<header><b>${used ? `#${p.usedAt} 답변에 넣은 기억` : `예약한 기억 ${p.items.length}/${PICKS_MAX}`}</b><button type="button" class="lm-link-btn lm-pick-clear">${icon('close')}모두 풀기</button></header>
               ${used ? '<p class="lm-hint">이 답변을 스와이프·재생성하면 다시 넣어요. 새로 고르면 이 목록은 비워지고 새 예약이 시작돼요.</p>' : ''}
               <ul class="lm-pick-list">${p.items.map((x, k) => `<li><div class="lm-pick-head">${head(x)}${used ? '' : `<button type="button" class="lm-link-btn lm-pick-del" data-k="${k}" aria-label="예약 빼기">${icon('close')}빼기</button>`}</div><div class="lm-pick-text">${esc(x.display.replace(/\s+/g, ' ').slice(0, 160))}</div>${cutNote(k)}</li>`).join('')}</ul>`
            : '<p class="lm-hint">아직 고른 기억이 없어요.</p>';
        root.querySelector('.lm-pick-results').innerHTML = note
            ? `<div class="lm-empty">${esc(note)}</div>`
            : results.map(({ item }, k) => {
                const on = isPicked(item);
                return `<article class="lm-result${on ? ' lm-picked' : ''}"><header>${head(item)}${item.when ? `<span class="lm-hint lm-pick-when">${esc(item.when)}</span>` : ''}</header><p>${esc(item.display)}</p><div class="lm-card-foot"><button type="button" class="menu_button lm-pick-toggle" data-k="${k}" aria-pressed="${on}">${icon(on ? 'check' : 'plus')}<span>${on ? '넣기로 함 (누르면 취소)' : '다음 답변에 넣기'}</span></button></div></article>`;
            }).join('');
    };
    const opened = chatMark();
    const search = async () => {
        const q = input.value.trim();
        const run = ++asked; // a slow search must not write over the results of a later one
        if (!q) { results = []; note = ''; render(); return; }
        // v2.8.9: "#11" or "#10~#12" shows those original messages, whole, without searching.
        const numbered = numberedPicks(q);
        if (numbered) {
            results = numbered;
            note = results.length ? '' : '그 번호의 메시지가 없어요. 메시지 위의 # 번호를 확인해 주세요.';
            render();
            return;
        }
        const memory = getMemory(false);
        if (!memory) { results = []; note = '아직 기억이 없어요. 압축을 먼저 해 주세요.'; render(); return; }
        note = '찾는 중…';
        render();
        try {
            const out = await hybridRecall(memory, q, { topK: 12, budget: 12000 });
            if (run !== asked || !stillSameChat(opened)) return;
            results = out.results;
            note = results.length ? '' : '떠올린 장면이 없어요. 다른 단어로 찾아보세요.';
        } catch (err) {
            if (run !== asked) return;
            results = [];
            note = `검색하지 못했어요: ${errorDetail(err)}`;
        }
        render();
    };
    root.querySelector('.lm-pick-form').addEventListener('submit', (e) => { e.preventDefault(); search(); });
    root.addEventListener('click', (e) => {
        const t = e.target.closest('button');
        if (!t) return;
        if (t.classList.contains('lm-pick-toggle')) {
            const r = results[Number(t.dataset.k)];
            const out = r ? togglePick(r.item) : '';
            if (out === 'full') toastr.warning(`한 번에 ${PICKS_MAX}개까지 고를 수 있어요. 위 목록에서 하나를 빼고 다시 골라 주세요.`, APP_NAME);
            render();
        } else if (t.classList.contains('lm-pick-del')) {
            const p = recallPicks();
            if (p && p.usedAt === null) { p.items.splice(Number(t.dataset.k), 1); savePicks(p); }
            render();
        } else if (t.classList.contains('lm-pick-clear')) {
            clearPicks({ quiet: true });
            render();
        }
    });
    render();
    if (query) search();
    const popup = new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true, allowVerticalScrolling: true, leftAlign: true });
    const shown = popup.show();
    setTimeout(() => input.focus(), 50);
    await shown;
    const p = recallPicks();
    if (p?.items.length && p.usedAt === null) toastr.success(`다음 답변에 기억 ${p.items.length}개를 넣어요.`, APP_NAME, { timeOut: 4000 });
}
