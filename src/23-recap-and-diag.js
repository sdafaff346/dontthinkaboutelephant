// ---------------------------------------------------------------- away recap (v2.6.0)
// Coming back to a chat after a day or more, the user has often forgotten where the story was.
// A short "지난 이야기" popup from what is already in the memory (the newest part of the story
// so far, the latest summaries and open threads). No API call, and nothing goes to the model.

const AWAY_RECAP_HOURS = 24;
let awayRecapShown = new Set();

// ST writes send_date as an ISO string; older chats have "December 6, 2026 11:08pm" or a number.
function messageTime(msg) {
    const d = msg?.send_date;
    if (d == null || d === '') return NaN;
    if (typeof d === 'number') return d < 1e12 ? d * 1000 : d;
    const text = String(d).trim();
    if (/^\d+$/.test(text)) { const n = Number(text); return n < 1e12 ? n * 1000 : n; }
    // Older SillyTavern files: "2023-12-6@11h 8m 33s 123ms", in local time.
    const old = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})\s*@\s*(\d{1,2})h\s*(\d{1,2})m(?:\s*(\d{1,2})s)?/);
    if (old) return new Date(+old[1], old[2] - 1, +old[3], +old[4], +old[5], +(old[6] || 0)).getTime();
    let t = Date.parse(text);
    if (Number.isNaN(t)) t = Date.parse(text.replace(/(\d)\s*(am|pm)$/i, '$1 $2'));
    return t;
}

function lastChatTime(chat) {
    for (let i = (chat?.length || 0) - 1; i >= 0; i--) {
        const t = messageTime(chat[i]);
        if (Number.isFinite(t)) return t;
    }
    return NaN;
}

function awayRecapData(memory, { now = Date.now(), force = false } = {}) {
    if (!memory) return null;
    const last = lastChatTime(ctx().chat);
    if (!force && (!Number.isFinite(last) || now - last < AWAY_RECAP_HOURS * 3600 * 1000)) return null;
    const parts = memory.saga?.parts || [];
    const story = String(parts[parts.length - 1]?.text || memory.saga?.text || '').trim();
    const recent = (memory.timeline || []).filter(n => n && String(n.text || '').trim()).slice(-3);
    if (!story && !recent.length) return null;
    const open = (memory.hooks || []).filter(h => h && h.status !== 'resolved' && String(h.text || '').trim())
        .sort((a, b) => (b.importance || 3) - (a.importance || 3)).slice(0, 3);
    return { last, days: Number.isFinite(last) ? Math.floor((now - last) / 86400000) : 0, story, recent, open };
}

function clipText(text, n) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? `${t.slice(0, n).replace(/\s+\S*$/, '')}…` : t;
}

function awayRecapHtml(data) {
    const ago = data.days >= 1 ? ` (${data.days}일 전)` : '';
    const when = Number.isFinite(data.last) ? `마지막 대화: ${esc(new Date(data.last).toLocaleString())}${ago}. ` : '';
    return `<div class="lm-root lm-recap">
      <h3>${icon('book')}지난 이야기</h3>
      <p class="lm-hint">${when}기억에 있는 내용만 모아 보여줘요. AI에게는 보내지 않아요.</p>
      ${data.story ? `<section><h4>지금까지의 이야기 (마지막 부분)</h4><p>${esc(clipText(data.story, 700))}</p></section>` : ''}
      ${data.recent.length ? `<section><h4>최근 장면</h4><ul>${data.recent.map(n => `<li><b>${esc(n.title || '')}</b> <span class="lm-range">${n.from >= 0 ? `#${n.from}~#${n.to}` : n.from === -1 ? '이전 채팅' : '원본 삭제됨'}</span><br>${esc(clipText(n.text, 220))}</li>`).join('')}</ul></section>` : ''}
      ${data.open.length ? `<section><h4>아직 안 풀린 일</h4><ul>${data.open.map(h => `<li>${esc(clipText(h.text, 160))}</li>`).join('')}</ul></section>` : ''}
      <p class="lm-hint">설정 → 챙길 것 → "오랜만에 열면 지난 이야기 보여주기"에서 끌 수 있어요.</p>
    </div>`;
}

// Popups follow ST's day/night theme like the other windows (without it the text is dark on a
// dark popup). Outside a browser (tests) the HTML string is used as it is.
function themedPopup(html) {
    if (typeof document?.createElement !== 'function') return html;
    const wrap = document.createElement('div');
    if (!wrap || !('innerHTML' in wrap)) return html;
    wrap.innerHTML = html;
    applyThemeMode(wrap.firstElementChild);
    return wrap;
}

async function maybeAwayRecap({ force = false } = {}) {
    const s = getSettings();
    if (!hasChat() || (!force && (!memoryOn() || !s.awayRecap))) return false;
    const id = ctx().getCurrentChatId?.();
    if (!id || (!force && awayRecapShown.has(id))) return false;
    awayRecapShown.add(id);
    const data = awayRecapData(getMemory(false), { force });
    if (!data) {
        if (force) toastr.info('아직 보여줄 기억이 없어요. 압축을 한 번 하면 생겨요.', APP_NAME);
        return false;
    }
    const c = ctx();
    if (typeof c.callGenericPopup !== 'function') return false;
    if (!force) logActivity('recap', `${data.days >= 1 ? `${data.days}일` : '하루'} 만에 연 채팅이라 지난 이야기를 보여줬어요`);
    await c.callGenericPopup(themedPopup(awayRecapHtml(data)), c.POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true, leftAlign: true, okButton: '이어서 하기' });
    return true;
}

// ---------------------------------------------------------------- diagnostics (v2.6.0)
// For bug reports: versions, settings and counts, with no story text, no names, no keys or
// addresses. The popup shows exactly what is copied, so the user can check it first.

const DIAG_SECRET_KEY = /key|secret|token(?!s?budget)|pass|credential|auth|url|endpoint|host|relay|account|bearer|cookie/i;

function diagValue(key, value) {
    if (value == null) return String(value);
    if (typeof value === 'boolean' || typeof value === 'number') return String(value);
    if (Array.isArray(value)) return `(목록 ${value.length}개)`;
    if (typeof value === 'object') return `(항목 ${Object.keys(value).length}개)`;
    const text = String(value);
    if (!text) return '(비어 있음)';
    if (DIAG_SECRET_KEY.test(key)) return '(설정됨)';
    // Short plain values (modes, language codes, model names) are safe; anything else may be
    // the user's own words (prompts, avoid-words, names) and is left out.
    return /^[\w.\-:/ ]{1,48}$/.test(text) && !/https?:/i.test(text) ? text : `(글 ${text.length}자)`;
}

function diagMasker() {
    const memory = getMemory(false);
    const c = ctx();
    const names = new Set([c.name1, c.name2]);
    for (const m of memory?.cast || []) for (const n of memberNames(m)) names.add(n);
    const list = [...names].map(n => String(n || '').trim()).filter(n => n.length >= 1).sort((a, b) => b.length - a.length);
    return (text) => {
        let t = String(text || '');
        for (const n of list) t = t.split(n).join('○○');
        return t.replace(/https?:\/\/\S+/gi, '(주소)').replace(/\b[A-Za-z0-9_-]{24,}\b/g, '(긴 값)');
    };
}

function diagnosticText() {
    const s = getSettings();
    const c = ctx();
    const memory = getMemory(false);
    const chat = c.chat || [];
    const mask = diagMasker();
    const lines = [];
    lines.push(`[코끼리 진단] ${new Date().toISOString()}`);
    lines.push(`코끼리 ${EXT_VERSION} · 화면 ${globalThis.innerWidth || '?'}px · ${isPhone() ? '휴대폰' : 'PC'}`);
    lines.push(`연결: ${diagValue('api', c.mainApi || '?')} / ${diagValue('src', c.chatCompletionSettings?.chat_completion_source || '-')} · 컨텍스트 ${Number(c.maxContext) || '?'} · 그룹 채팅 ${c.groupId ? '예' : '아니오'}`);
    lines.push(`채팅: 메시지 ${chat.length}개 · 숨김 ${chat.filter(m => m?.is_system).length}개`);
    if (memory) {
        const tl = memory.timeline || [];
        lines.push(`기억: 어디까지 ${memory.cursor} · 에피소드 ${tl.filter(n => n.tier === 'episode').length} · 챕터 ${tl.filter(n => n.tier === 'chapter').length} · 다시 요약 표시 ${tl.filter(n => n.stale).length} · 이야기 단락 ${(memory.saga?.parts || []).length}`);
        lines.push(`기록부 ${memory.ledger?.entries?.length || 0} · 사건 ${(memory.events || []).length} · 인물 ${(memory.cast || []).length} · 보관 ${(memory.archive || []).length} · 복선 ${(memory.hooks || []).length} · 변화 ${(memory.shifts || []).length} · 되돌리기 ${(memory.history || []).length}`);
        lines.push(`기억 크기: 약 ${estTokens(buildMemoryText(memory)).toLocaleString()}토큰 (보내는 한도 ${memoryBudgetNow().toLocaleString()})`);
    } else {
        lines.push('기억: 없음');
    }
    lines.push('', '[설정]');
    for (const key of Object.keys(s).sort()) lines.push(`${key}=${diagValue(key, s[key])}`);
    const problems = activity.log.filter(e => e.level === 'warn' || e.level === 'error').slice(0, 12);
    lines.push('', `[최근 경고·오류 ${problems.length}개]`);
    for (const e of problems) lines.push(`${new Date(e.t).toISOString().slice(5, 16)} ${e.level} ${e.kind}: ${mask(e.text).slice(0, 160)}`);
    return lines.join('\n');
}

async function openDiagnostics() {
    const text = diagnosticText();
    let copied = false;
    try {
        await navigator.clipboard.writeText(text);
        copied = true;
    } catch { /* not allowed here: the user copies from the box */ }
    const c = ctx();
    const html = `<div class="lm-root lm-diag">
      <h3>${icon('alert')}진단 정보</h3>
      <p class="lm-hint">${copied ? '아래 내용을 복사했어요.' : '자동 복사가 막혀 있어요. 아래 칸을 눌러 전부 선택해 복사해 주세요.'} 버그를 알려 줄 때 붙여 넣어 주세요. 이야기 내용·이름·API 키·주소는 넣지 않았어요(이름은 ○○로 바꿔요). 보내기 전에 한 번 확인해 주세요.</p>
      <textarea class="text_pole lm-diag-text" readonly rows="14">${esc(text)}</textarea>
    </div>`;
    if (typeof c.callGenericPopup === 'function') await c.callGenericPopup(themedPopup(html), c.POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true, leftAlign: true });
    return text;
}
