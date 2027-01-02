// ---------------------------------------------------------------- settings panel

function profileOptions(selected, emptyLabel = '현재 연결 사용') {
    const profiles = ctx().extensionSettings.connectionManager?.profiles ?? [];
    const opts = [`<option value="">${esc(emptyLabel)}</option>`];
    for (const p of [...profiles].sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
        opts.push(`<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)}</option>`);
    }
    return opts.join('');
}

function taskModelOptions(selected) {
    const opts = profileOptions(selected, '요약 모델과 같게');
    return opts.replace('</option>', `</option><option value="${CURRENT_API}" ${selected === CURRENT_API ? 'selected' : ''}>지금 채팅에 쓰는 API</option>`);
}

function taskModelRows() {
    const s = getSettings();
    return Object.entries(MODEL_TASKS).map(([task, t]) => `
    <label class="lm-taskrow"><span class="lm-taskrow-text"><b>${esc(t.label)}</b><small>${esc(t.hint)}</small></span>
      <select class="text_pole lm-select" data-lm-task="${task}" aria-label="${esc(t.label)} 모델">${taskModelOptions(s.taskProfiles?.[task] || '')}</select></label>`).join('');
}

// The mute words belong to the open chat, so the box is refilled whenever the chat changes.
function syncRecallMute() {
    const box = document.getElementById('lm_recall_mute');
    if (!box) return;
    const memory = hasChat() ? getMemory(false) : null;
    box.value = memory?.recallMute || '';
    box.disabled = !hasChat();
}

// Show or hide the per-job model list and refill it (profiles may have been added or renamed).
function syncTaskModels(root) {
    const box = root?.querySelector('#lm_taskmodels');
    if (!box) return;
    const s = getSettings();
    box.hidden = !s.perTaskModels;
    box.querySelectorAll('select[data-lm-task]').forEach(sel => {
        sel.innerHTML = taskModelOptions(s.taskProfiles?.[sel.dataset.lmTask] || '');
    });
}

function selectOptions(map, selected, useLabelKey = true) {
    return Object.entries(map)
        .map(([value, label]) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(useLabelKey && typeof label === 'object' ? label.label : label)}</option>`)
        .join('');
}

const UNITS = {
    keepRecent: '개', batchMessages: '개', batchTokens: '토큰', maxOutputTokens: '토큰', retries: '회',
    remindAt: '개', autoBackupEvery: '번', backupKeep: '개', expansionTimeoutMs: 'ms', memoryBudget: '토큰', protectRecent: '개', maxEpisodes: '개', chapterSize: '개',
    maxChapters: '개', sagaMaxWords: '단어', coreRecentNodes: '개', relevantNodes: '개', relevantNodeBudget: '토큰', staleAfter: '메시지', archiveMax: '개', maxUndo: '회',
    voiceQuotes: '줄', voiceKeep: '줄', recallTopK: '개', recallTokenBudget: '토큰', recallScan: '개', vectorThreshold: '%', rawChunkMessages: '개',
    rawChunkChars: '자', eventMax: '개', queryTimeoutMs: 'ms', recallMaxWaitMs: 'ms', canonCount: '개', canonEvery: '개', loreTokenBudget: '토큰',
};

// The lowest and highest value of each number, noted when the panel is drawn.
const SETTING_RANGES = new Map();

function numberRow(key, label, min, max, hint = '') {
    SETTING_RANGES.set(key, [min, max]);
    const unit = UNITS[key];
    return `
<div class="lm-field">
  <div class="lm-field-text"><span class="lm-field-label">${label}</span>${hint ? `<span class="lm-hint">${hint}</span>` : ''}</div>
  <span class="lm-num-wrap"><input type="number" class="text_pole lm-num" data-lm-setting="${key}" min="${min}" max="${max}" step="1" aria-label="${esc(label)}">${unit ? `<span class="lm-unit">${unit}</span>` : ''}</span>
</div>`;
}

function checkRow(key, label, hint = '') {
    return `
<div class="lm-field lm-field-toggle">
  <div class="lm-field-text"><span class="lm-field-label">${label}</span>${hint ? `<span class="lm-hint">${hint}</span>` : ''}</div>
  <label class="lm-switch" title="켜기/끄기"><input type="checkbox" data-lm-setting="${key}" aria-label="${esc(label)}"><span class="lm-switch-track" aria-hidden="true"></span></label>
</div>`;
}

function selectRow(key, label, map, selected, hint = '', id = '') {
    const attr = id ? `id="${id}"` : `data-lm-setting="${key}"`;
    return `
<div class="lm-field">
  <div class="lm-field-text"><span class="lm-field-label">${label}</span>${hint ? `<span class="lm-hint">${hint}</span>` : ''}</div>
  <select class="text_pole lm-select" ${attr} aria-label="${esc(label)}">${map}</select>
</div>`;
}

function passwordRow(key, label, hint = '', placeholder = '') {
    return `
<div class="lm-field lm-field-stack">
  <div class="lm-field-text"><span class="lm-field-label">${label}</span>${hint ? `<span class="lm-hint">${hint}</span>` : ''}</div>
  <input class="text_pole" type="password" autocomplete="off" data-lm-setting="${key}" placeholder="${esc(placeholder)}" aria-label="${esc(label)}">
</div>`;
}

function textRow(key, label, hint = '', placeholder = '') {
    return `
<div class="lm-field lm-field-stack">
  <div class="lm-field-text"><span class="lm-field-label">${label}</span>${hint ? `<span class="lm-hint">${hint}</span>` : ''}</div>
  <input class="text_pole" data-lm-setting="${key}" placeholder="${esc(placeholder)}" aria-label="${esc(label)}">
</div>`;
}

// Picks the day (sand) or night (dusk) palette from the brightness of the ST theme text.
function applyThemeMode(el) {
    if (!el) return;
    let night = true;
    try {
        const m = getComputedStyle(document.body).color.match(/\d+(\.\d+)?/g);
        if (m) {
            const [r, g, b] = m.map(Number);
            night = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5;
        }
    } catch {
        // keep night as a safe default
    }
    el.dataset.lmMode = night ? 'night' : 'day';
}

function spineSegments(memory, total, keepRecent) {
    const segments = [];
    if (memory?.saga.text && memory.saga.coversTo >= 0) {
        segments.push({ kind: 'saga', from: 0, to: memory.saga.coversTo, label: '지금까지의 이야기' });
    }
    for (const node of memory?.timeline || []) {
        if (node.from < 0) continue;
        segments.push({ kind: node.tier, from: node.from, to: node.to, label: node.title });
    }
    // A memory deleted in the middle leaves a hole the bar must show; otherwise its neighbours
    // close up and the bar looks fully summarized.
    for (const g of memory ? summaryGaps(memory) : []) {
        segments.push({ kind: 'gap', from: g.from, to: g.to, label: '요약 없음 (지운 기억) · 다시 요약할 수 있어요' });
    }
    const cursor = memory?.cursor ?? -1;
    const recentStart = Math.max(cursor + 1, total - keepRecent);
    if (recentStart > cursor + 1) segments.push({ kind: 'pending', from: cursor + 1, to: recentStart - 1, label: '아직 요약 안 됨' });
    if (total > recentStart) segments.push({ kind: 'recent', from: recentStart, to: total - 1, label: '최근 원본 (그대로 전달)' });
    segments.sort((a, b) => a.from - b.from);
    return segments;
}

let impGroupSeq = 0;

function impControl(value) {
    const name = `lm_imp_${++impGroupSeq}`;
    const options = [1, 2, 3, 4, 5]
        .map(v => `<label title="중요도 ${v}"><input type="radio" name="${name}" value="${v}" ${v === value ? 'checked' : ''}><span>${v}</span></label>`)
        .join('');
    return `<span class="lm-imp-wrap"><span class="lm-imp-cap">중요도</span><div class="lm-imp" role="radiogroup" aria-label="중요도">${options}</div></span>`;
}

function readImp(row) {
    return clampInt(row.querySelector('.lm-imp input:checked')?.value, 1, 5, 3);
}

function iconToggle(cls, ic, title, checked) {
    const name = { 'fa-thumbtack': 'pin', 'fa-check': 'check' }[ic] || ic;
    return `<label class="lm-icon-toggle" title="${title}"><input type="checkbox" class="${cls}" ${checked ? 'checked' : ''} aria-label="${title}">${icon(name)}</label>`;
}

function bulkBar(scope, extra = '') {
    return `
<div class="lm-bulk" data-scope="${scope}">
  <label class="lm-bulk-all"><input type="checkbox" class="lm-sel-all" aria-label="전체 선택"><span>전체</span></label>
  <span class="lm-bulk-count">0개 선택</span>
  <span class="lm-spacer"></span>
  <button type="button" class="lm-chipbtn lm-range-mode" title="켜고 첫 항목과 끝 항목을 차례로 누르면 그 사이를 한 번에 선택해요. 컴퓨터에서는 Shift를 누른 채 눌러도 돼요">${icon('range')}<span>범위 선택</span></button>
  <button type="button" class="lm-chipbtn lm-chipbtn-danger lm-bulk-del" disabled>${icon('trash')}<span>선택 삭제</span></button>
  ${extra}
</div>`;
}

function selBox() {
    return '<input type="checkbox" class="lm-sel" aria-label="선택">';
}

function deleteButton() {
    return `<button type="button" class="lm-icon-btn lm-del" title="삭제 (다시 누르면 취소)" aria-label="삭제">${icon('trash')}</button>`;
}

function ledgerGroups(memory) {
    return Object.entries(CATEGORIES).map(([cat, label]) => {
        const entries = memory.ledger.entries.filter(e => e.cat === cat);
        return `
<div class="lm-group" data-cat="${cat}">
  <div class="lm-group-head">
    <i class="lm-cat-dot lm-cat-${cat}" aria-hidden="true"></i>
    <span class="lm-group-name">${label}</span>
    <span class="lm-count">${entries.length}</span>
    <span class="lm-spacer"></span>
    <button type="button" class="lm-icon-btn lm-add-entry" data-cat="${cat}" title="${label} 항목 추가">${icon('plus')}</button>
  </div>
  <div class="lm-group-list">${entries.map(e => entryRow(e, memory)).join('')}</div>
</div>`;
    }).join('');
}

// Small titled groups inside a settings tab, so related switches sit together.
function group(title, hint = '') {
    return `<div class="lm-setgroup"><span class="lm-setgroup-title">${title}</span>${hint ? `<span class="lm-setgroup-hint">${hint}</span>` : ''}</div>`;
}

// The macro names, each a button that copies it, for users who place the memory in their preset.
function macroBoxHtml() {
    const rows = [
        ['{{elephantMemory}}', '핵심 기억', '캐릭터 설정 근처'],
        ['{{elephantNow}}', '현재 상태', '최근 대화 바로 앞'],
        ['{{elephantRecall}}', '관련 옛 기억', '최근 대화 바로 앞'],
        ['{{elephant}}', '셋 다 한 자리에', ''],
    ];
    return `<div class="lm-field lm-field-stack lm-macro-box">
  <div class="lm-field-text"><span class="lm-field-label">매크로</span><span class="lm-hint">누르면 복사돼요. 프리셋의 원하는 자리에 붙여 넣고, 위 넣는 방식을 매크로로 바꿔요. 모델은 프롬프트 가운데에 묻힌 내용을 잘 놓치니까 현재 상태와 관련 옛 기억은 최근 대화 가까이에 두는 게 좋아요.</span></div>
  <div class="lm-macro-list">${rows.map(([m, label, where]) => `<button type="button" class="lm-macro" data-macro="${m}" title="복사"><code>${m}</code><span class="lm-macro-label">${label}</span>${where ? `<span class="lm-hint">${where}</span>` : ''}</button>`).join('')}</div>
</div>`;
}

function advanced(content, label = '고급 설정') {
    return `<details class="lm-more"><summary>${label}</summary>${content}</details>`;
}

function resetFoot() {
    return `<div class="lm-pane-foot"><button type="button" class="lm-link-btn lm-reset-pane">${icon('rotate')}이 탭 기본값으로</button></div>`;
}

function settingsHtml() {
    const s = getSettings();
    return `
<div id="lm_settings" class="extension_settings lm-root">
  <div class="inline-drawer">
    <div class="inline-drawer-toggle inline-drawer-header">
      <b>🐘 코끼리를 생각하지마</b>
      <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
    </div>
    <div class="inline-drawer-content">
      <div class="lm-head">
        <div class="lm-mascot">${ELEPHANT_SVG}</div>
        <div class="lm-head-title">
          <span class="lm-head-name">이 채팅의 기억</span>
          <span class="lm-head-sub" id="lm_head_sub">코끼리는 잊지 않아요</span>
        </div>
        <label class="lm-switch lm-switch-lg" title="기억을 AI에게 보내기 (끄면 아무것도 넣지 않아요)">
          <input type="checkbox" data-lm-setting="enabled" aria-label="기억 사용">
          <span class="lm-switch-track" aria-hidden="true"></span>
        </label>
      </div>

      <div class="lm-chat-row" id="lm_chat_row" hidden>
        <div class="lm-chat-row-text"><b>이 채팅에서 쓰기</b><span>끄면 이 채팅에서만 기억을 안 보내고 자동 작업도 쉬어요</span></div>
        <label class="lm-switch" title="이 채팅에서만 켜고 끄기"><input type="checkbox" id="lm_chat_on" checked aria-label="이 채팅에서 코끼리 쓰기"><span class="lm-switch-track" aria-hidden="true"></span></label>
      </div>
      <div id="lm_status" class="lm-status" aria-live="polite"></div>
      <div id="lm_progress" class="lm-progress" aria-live="polite"></div>

      <div class="lm-setup-banner" id="lm_setup_banner"${s.setupDone ? ' hidden' : ''}>
        <span class="lm-setup-ic">${icon('sparkle')}</span>
        <div class="lm-setup-text"><b>설정은 안 건드려도 돼요</b><span>'추천 설정으로 시작'을 누르면 바로 쓸 수 있게 맞춰요. 자동 압축은 꺼 두고, 최근 ${defaultSettings.keepRecent}개 메시지는 원문 그대로 남겨요. 요약은 <b>압축</b> 버튼을 누를 때만 하고, 장면 메모만 답변 ${defaultSettings.liveEvery}개마다 가볍게 적어요.</span></div>
        <div class="lm-setup-btns">
          <button type="button" class="menu_button lm-btn lm-btn-primary" id="lm_setup_recommended">추천 설정으로 시작</button>
          <button type="button" class="menu_button lm-btn" id="lm_setup_open">직접 고르기</button>
          <button type="button" class="lm-link-btn" id="lm_setup_skip">지금 설정 유지</button>
        </div>
      </div>

      <div class="lm-actions">
        <button type="button" class="menu_button lm-btn lm-btn-primary" id="lm_btn_compress" title="미요약 메시지에서 한 구간을 요약해요">
          ${icon('compress')}<span class="lm-btn-label"><span>압축</span><small class="lm-btn-sub">밀린 대화 요약</small></span><span class="lm-badge" id="lm_badge" hidden></span>
        </button>
        <button type="button" class="menu_button lm-btn" id="lm_btn_all" title="남은 미요약 메시지를 처음부터 전부 요약해요">
          ${icon('layers')}<span class="lm-btn-label"><span>전체 압축</span><small class="lm-btn-sub">남은 대화 전부</small></span>
        </button>
        <button type="button" class="menu_button lm-btn lm-btn-stop" id="lm_btn_stop" title="진행 중인 작업을 멈춰요">
          ${icon('stop')}<span>중지</span>
        </button>
      </div>
      <div class="lm-quick">
        <button type="button" class="lm-quickbtn" id="lm_btn_manager" title="코끼리가 기억한 내용을 보고 고쳐요">${icon('book')}<span>기억장</span><small class="lm-btn-sub">보고 고치기</small></button>
        <button type="button" class="lm-quickbtn" id="lm_btn_ask" title="기억에게 지난 일을 물어봐요">${icon('ask')}<span>묻기</span><small class="lm-btn-sub">지난 일 질문</small></button>
        <button type="button" class="lm-quickbtn" id="lm_btn_compact" title="덜 중요한 기억부터 줄이고 오래된 것을 합쳐요">${icon('sparkle')}<span>정리</span><small class="lm-btn-sub">기억 줄이기</small></button>
        <button type="button" class="lm-quickbtn" id="lm_btn_undo" title="방금 한 압축·정리를 취소해요">${icon('undo')}<span>되돌리기</span><small class="lm-btn-sub">방금 일 취소</small></button>
      </div>

      <div class="lm-bundle-bar" id="lm_bundle_bar">
        <span class="lm-bundle-ic">${icon('layers')}</span>
        <div class="lm-bundle-text"><span class="lm-bundle-label">설정 묶음</span><b class="lm-bundle-name">기본 설정</b><small class="lm-bundle-where"></small></div>
        <button type="button" class="menu_button lm-btn" id="lm_bundle_open">묶음 관리</button>
      </div>

      <div class="lm-live-wrap">
        <div class="lm-live-head">
          <span class="lm-live-title">작동 상태</span>
          <button type="button" class="lm-link-btn" id="lm_btn_peek" title="다음 답변 때 AI에게 실제로 들어가는 내용을 보여줘요">${icon('search')}AI에게 가는 내용</button>
          <button type="button" class="lm-link-btn" id="lm_btn_log">${icon('timeline')}활동 기록</button>
        </div>
        <div id="lm_live" class="lm-live"></div>
      </div>

      <details class="lm-fold" id="lm_fold">
        <summary class="lm-fold-head">${icon('sliders')}<span>설정</span><span class="lm-fold-chev">${icon('chevron')}</span></summary>
        <div class="lm-tabs lm-tabs-pill" role="tablist">
          <button type="button" class="lm-tab active" data-lm-tab="summary" role="tab">${icon('feather')}<span>요약</span></button>
          <button type="button" class="lm-tab" data-lm-tab="extras" role="tab">${icon('shield')}<span>챙길 것</span></button>
          <button type="button" class="lm-tab" data-lm-tab="auto" role="tab">${icon('rotate')}<span>자동</span></button>
          <button type="button" class="lm-tab" data-lm-tab="recall" role="tab">${icon('bulb')}<span>회상</span></button>
          <button type="button" class="lm-tab" data-lm-tab="lore" role="tab">${icon('wiki')}<span>로어북</span></button>
          <button type="button" class="lm-tab" data-lm-tab="tidy" role="tab">${icon('archive')}<span>기억 크기</span></button>
          <button type="button" class="lm-tab" data-lm-tab="inject" role="tab">${icon('plug')}<span>넣는 위치</span></button>
          <button type="button" class="lm-tab" data-lm-tab="prompt" role="tab">${icon('frame')}<span>프롬프트</span></button>
        </div>
        <div class="lm-setsearch">
          ${icon('search')}
          <input type="search" class="text_pole" id="lm_setsearch" placeholder="설정 찾기 (예: 미리보기)" aria-label="설정 찾기" autocomplete="off">
        </div>
        <p class="lm-hint lm-setsearch-empty" id="lm_setsearch_empty" hidden>찾는 설정이 없어요. 다른 말로 찾아보세요.</p>
        <div class="lm-showall-row"><label class="lm-showall"><input type="checkbox" id="lm_showall"><span>모든 설정 보기</span><em id="lm_showall_count"></em></label><span class="lm-showall-links"><button type="button" class="lm-link-btn" id="lm_setup_reco_again" title="동작 설정을 추천값으로 되돌려요. 연결·언어·프롬프트·금지어는 그대로예요">${icon('rotate')}추천 설정으로</button><button type="button" class="lm-link-btn" id="lm_setup_again">${icon('sparkle')}설정 도우미</button></span></div>
        <div class="lm-panes">

        <section class="lm-pane active" data-lm-pane="summary" role="tabpanel" data-lm-pane-title="요약">
          ${group('요약 모델', '어떤 모델로 요약할지')}
          ${selectRow('', '요약 모델', profileOptions(s.profileId), s.profileId, 'Connection Manager에 저장한 프로필. 비우면 지금 쓰는 API를 써요', 'lm_profile')}
          <div class="lm-inline-action"><button type="button" class="lm-chipbtn" id="lm_btn_test">${icon('plug')}<span>연결 테스트</span></button><button type="button" class="lm-chipbtn" id="lm_btn_formtest">${icon('check')}<span>요약 시험</span></button><span class="lm-hint">연결 테스트는 응답이 오는지만, 요약 시험은 짧은 글을 요약시켜 형식을 지키는지까지 봐요 (모델 호출 1번)</span></div>
          ${selectRow('', '검열되면 대신 쓸 모델', profileOptions(s.fallbackProfileId, '사용 안 함'), s.fallbackProfileId, '요약 모델이 거부하거나 막힐 때만 이 프로필로 다시 보내요. Gemini를 쓴다면 DeepSeek·GLM 같은 다른 회사 모델을 추천해요', 'lm_fallback')}
          ${checkRow('perTaskModels', '작업마다 다른 모델 쓰기', '꺼 두면 모든 작업을 위의 요약 모델 하나로 해요. 켜면 압축·정리처럼 중요한 일은 좋은 모델로, 점검·회상처럼 자주 하는 일은 싼 모델로 따로 고를 수 있어요')}
          <div class="lm-inline-action lm-taskmodels" id="lm_taskmodels" hidden>${taskModelRows()}
            <span class="lm-hint">"요약 모델과 같게"로 둔 작업은 위의 요약 모델을 따라가요. 검열되면 대신 쓸 모델은 모든 작업에 그대로 적용돼요.</span>
          </div>
          ${selectRow('memoryReasoning', '요약 모델의 생각(추론)', selectOptions({ min: '최소로 (권장)', preset: '프로필 프리셋 그대로' }, s.memoryReasoning), s.memoryReasoning, '요약 같은 짧은 작업에 생각을 길게 하면 느리고 빈 답이 나기 쉬워요. 요약 모델을 연결 프로필로 정했을 때 OpenRouter·Google AI Studio·Vertex AI에 "생각 최소"로 요청해요. 모델이 거부하면 알아서 빼고 보내요')}
          ${group('요약 방식', '무엇을 얼마나 자세히 남길지')}
          ${checkRow('softenSensitive', '민감한 장면 순화 (기본 꺼짐)', '꺼져 있으면 모든 장면을 있는 그대로 요약해요. 켜면 야하거나 잔인한 장면을 짧고 덤덤하게 줄여 적어서 검열에 덜 걸리지만, 그만큼 덜 자세히 기억해요')}
          ${selectRow('language', '요약 언어', selectOptions(LANGUAGES, s.language), s.language, '보통은 그대로 두면 돼요. English로 하면 비용이 가장 적고, 기억장에서 한국어로 볼 수 있어요')}
          ${selectRow('detail', '요약을 얼마나 자세히', selectOptions({ concise: '간결', standard: '보통', detailed: '상세 (추천)' }, s.detail), s.detail, '자세할수록 작은 일도 오래 기억하지만 요약 비용이 늘어요')}
          ${checkRow('keepFun', '재미도 챙기기', '농담·티키타카, 계속되는 장난, 놀란 순간, 남은 긴장을 요약에서 빼지 않게 하고, 어울리는 장면이면 답변에서 이어 쓰라고 알려줘요. 없는 재미를 지어내지는 않아요. 요약이 한두 문장 길어질 수 있어요')}
          ${checkRow('summaryThoughts', '추론 태그 안 내용도 요약에 넣기 (기본 꺼짐)', '보통은 꺼 두세요. 프리셋이 &lt;thinking&gt; 같은 추론 안에 날짜·옷차림·장소·속마음을 적는다면 켜세요. 아래 태그 안 내용을 본문과 따로 표시해서 요약에만 참고시켜요. 회상·주입에는 넣지 않고, 요약 토큰이 조금 늘어요')}
          <div class="lm-inline-action lm-taskmodels lm-thought-tags" id="lm_thought_tags">
            ${textRow('thoughtOpen', '시작 태그', '프리셋에 적힌 그대로 (대소문자는 상관없어요)', '<thinking>')}
            ${textRow('thoughtClose', '종료 태그', '', '</thinking>')}
            <span class="lm-hint lm-thought-warn" id="lm_thought_warn" hidden>시작 태그와 종료 태그를 둘 다 적어 주세요 (40자 이하). 비어 있으면 켜도 넣지 않아요.</span>
          </div>
          ${numberRow('keepRecent', '원문 그대로 남길 최근 메시지', 0, 5000, '추천 20~30. 압축해도 최근 이만큼은 요약하지 않아서 AI가 원문을 그대로 읽어요')}
          <div class="lm-inline-action"><button type="button" class="lm-chipbtn" id="lm_btn_unhide">${icon('undo')}<span>숨긴 메시지 모두 보이기</span></button><span class="lm-hint">이 채팅에서 숨겨진 메시지를 한 번에 다시 보이게 해요. 코끼리가 숨긴 것도, 직접·다른 확장이 숨긴 것도요. 기억은 그대로예요</span></div>
          ${checkRow('summarizeHidden', '숨긴 메시지도 요약하기 (기본 꺼짐)', '다른 확장이나 /hide로 숨겨진 메시지도 기억에 넣어요. 토큰을 아끼려고 옛 메시지를 숨기는 확장을 같이 쓴다면 켜 주세요. 꺼 두면 숨긴 메시지는 빼고 요약하고, 뺐다고 알려 줘요. 실리태번 안내 메시지는 어느 쪽이든 빼요')}
          ${advanced(`
            ${numberRow('batchTokens', '한 구간 최대 토큰', 1000, 2000000, '요약 모델이 감당하는 만큼 크게 잡으면 호출이 줄어요')}
            ${numberRow('batchMessages', '한 구간 최대 메시지', 1, 5000)}
            ${checkRow('sceneBreakCut', '장면이 바뀌는 곳에서 끊기', '구간이 60% 넘게 찼을 때 구분선(---, ***)이나 "다음 날", "몇 시간 뒤" 같은 말로 시작하는 메시지가 나오면 거기서 끊어요. 장면 한가운데서 잘린 반쪽 요약이 줄어요. 최대 메시지 수는 넘지 않아요')}
            ${numberRow('maxOutputTokens', '응답 최대 토큰', 256, 131072, '생각(추론) 모델은 8000 이상을 추천해요')}
            ${numberRow('retries', '재시도 횟수', 0, 10)}
            ${textRow('summaryOnlyTags', '요약할 본문 태그', '프리셋이 이야기를 &lt;content&gt; 같은 태그 안에 쓴다면 그 이름을 적어요. 그 안만 요약해요. 태그가 없는 메시지는 전체를 요약해요. 여러 개는 쉼표로', 'content')}
            ${textRow('summarySkipTags', '요약에서 뺄 태그', '선택지·메뉴·메모처럼 이야기에서 일어난 일이 아닌 태그 이름. 그 안은 요약하지 않아요. 비우면 아무것도 안 빼요', 'options, note')}
            <span class="lm-hint">두 칸 다 비우면 예전처럼 메시지 전체를 요약해요. 채팅 메시지는 바뀌지 않고, 회상과 AI에게 보내는 기억에도 영향이 없어요.</span>
            ${numberRow('compressParallel', '전체 압축 때 동시에 요약할 구간 수', 1, 4, '추천 2. 구간을 몇 개씩 한꺼번에 보내서 전체 압축이 그만큼 빨리 끝나요. 요약 모델(연결 프로필)을 골랐을 때만 적용돼요. API 한도에 자주 걸리면 1로 낮추세요')}
            ${numberRow('callTimeoutSec', '모델 응답 기다리는 시간 (초)', 0, 1200, '이 시간 안에 답이 없으면 끊고 다시 보내요. 0이면 끝까지 기다려요. 느린 모델이면 늘리세요')}
            ${checkRow('hideSummarized', '요약한 원본은 AI에게서 숨기기', '채팅창에는 흐리게 남고, 되돌리기로 복구돼요')}
            ${checkRow('stripHtml', 'HTML과 상태창 태그 빼고 요약')}
            ${checkRow('eventsEnabled', '사건도 따로 추출', '누가, 어디서, 무엇을, 왜. 회상 검색의 기본 단위가 돼요')}
            ${checkRow('eventMeaning', '사건마다 캐릭터에게의 의미도 적기', '그 일로 캐릭터가 무엇을 느끼고 믿게 됐는지 한 줄 적어, 회상 때 사건 뒤에 붙여요. 요약 출력이 조금 늘어요')}
            ${checkRow('relLabelKorean', '관계도 사이 이름은 한국어로', '요약 언어가 English여도 관계도 선 위 이름(짝사랑, 오랜 앙숙…)만은 한국어로 받아요')}
            ${checkRow('changesEnabled', '관계·감정 변화도 기록', '요약할 때 관계도에 쓸 짧은 사이 이름(예: 짝사랑, 오랜 앙숙)과 감정·상황 변화를 함께 적어요. 기억장 → 관계·변화에서 봐요')}
            ${checkRow('splitOnBlock', '거부된 구간은 나눠서 다시 요약', '문제 되는 장면만 따로 떼어내서 나머지는 기억되게 해요')}
            ${checkRow('includePreset', '프로필의 샘플링 설정 사용', '프롬프트는 늘 이 확장 전용이에요. 프리셋의 온도 같은 생성 설정만 가져와요')}
            ${checkRow('systemAsUser', '지시를 유저 메시지로 보내기', 'system 역할을 받지 않는 모델일 때만 켜세요')}
            ${checkRow('keepAwake', '긴 작업 중 화면 켜 두기', '압축처럼 오래 걸리는 작업이 도는 동안만 휴대폰·태블릿 화면이 꺼지지 않게 해요. 끝나면 바로 풀려요. 지원하지 않는 브라우저에서는 아무 일도 안 해요')}
            ${checkRow('doneNotify', '다른 앱에 있을 때 작업 끝 알림', '압축·다시 요약·백그라운드 압축이 끝났을 때 다른 앱이나 탭을 보고 있으면 알림과 짧은 진동으로 알려요. 켜면 브라우저가 알림 허용을 물어봐요. 휴대폰 브라우저에 따라 진동만 오거나 아무것도 안 올 수 있어요')}
            ${checkRow('lossNotice', '기억이 줄면 알리기', '채팅을 열었을 때 기억이 지난번의 절반 아래로 줄어 있으면 짧게 알려요. 직접 지운 건 알리지 않아요. 꺼도 활동 기록에는 남아요')}
            ${checkRow('webFont', 'Pretendard 글꼴 내려받기', '확장 창 글씨를 Pretendard로 보여요. 처음 열 때 글꼴 파일을 수십 개 받아서 확장 메뉴가 느려질 수 있어요. 끄면 기기 기본 글꼴을 써요')}
`)}
          ${resetFoot()}
        </section>

        <section class="lm-pane" data-lm-pane="extras" role="tabpanel" data-lm-pane-title="챙길 것">
          ${group('함께 기억할 것', '요약할 때 같이 모으고 지키는 것들')}
          ${checkRow('voiceEnabled', '캐해 보존', '캐릭터 카드로 핵심 성격과 말투를 정리해 고정하고, 요약할 때 실제 대사 샘플을 모아 AI에게 함께 보여줘요. 기억장 → 캐릭터 탭에서 고칠 수 있어요')}
          ${checkRow('cjkHint', '주어 생략 안내 (한·중·일)', '한국어·일본어·중국어는 주어를 자주 빼요. 요약할 때 누가 했는지 앞뒤로 따져 이름을 적으라고 알려줘요. 작은 모델(mini·lite·8B 등)에서는 연구상 오히려 헷갈릴 수 있어 저절로 빼요')}
          ${checkRow('addressEnabled', '호칭 기억', '캐릭터가 자기를 부르는 말(보쿠·오레·와타시·저…)과 남을 부르는 말(오마에·키미·○○ 군·애칭·별명)을 대사에서 모아 지키게 해요. 캐해 보존이 켜져 있어야 해요')}
          ${checkRow('previewBeforeSave', '저장 전에 미리보기', '직접 압축할 때마다 결과를 보고 고치거나 다시 요약해요. 자동 압축은 대화가 끊기지 않게 바로 저장해요')}
          ${selectRow('verifySummaries', '요약 자동 검수', selectOptions(VERIFY_MODES, s.verifySummaries), s.verifySummaries, '요약·사건·기록부를 원본과 한 번 더 대조해서 지어낸 내용, 사람이 바뀐 곳, 틀린 이름·숫자, 빠진 중요 장면을 찾아요. "빠른 점검만"은 API를 안 쓰고, 나머지는 구간마다 API를 한 번 더 써요(원문을 다시 보내서 요약과 비슷한 양). "바로 고치기"는 원본에서 근거를 확인한 곳만 그 부분만 고쳐요')}
          ${checkRow('lockerEnabled', '사물함 (물건·편지)', '요약할 때 중요 물건을 누가 가졌는지, 누구에게 넘어갔는지, 이야기 속 편지·문자를 같이 적어 사람별로 모아 봐요. 🐘 메뉴 → 사물함')}
          ${checkRow('lockerInject', '지금 가진 물건을 AI에게 알려주기', '장면에 있는 인물이 지금 가진 중요 물건을 답변 바로 앞에 짧게 넣어요. 없는 물건을 꺼내거나 넘긴 물건을 다시 쓰는 실수를 줄여요. 사물함이 켜져 있어야 해요')}
          ${checkRow('awayRecap', '오랜만에 열면 지난 이야기 보여주기', '하루 넘게 안 연 채팅을 열면 지금까지의 이야기·최근 장면·안 풀린 일을 팝업으로 짧게 보여줘요. API를 쓰지 않고, AI에게도 보내지 않아요. 언제든 /lm-recap 으로 볼 수 있어요')}
          ${checkRow('hooksEnabled', '복선 추적', '나중에 회수될 암시·수수께끼·약속을 따로 모아 두고, 안 풀린 것은 AI가 잊지 않게 알려줘요. 기억장 → 복선 탭')}
          ${group('QR 메시지', '빠른 답장으로 넣은 메시지')}
          ${selectRow('qrMessages', 'QR·슬래시 명령 메시지', selectOptions(QR_MODES, s.qrMessages === 'comment' ? 'aside' : s.qrMessages), s.qrMessages === 'comment' ? 'aside' : s.qrMessages, '빠른 답장(QR)으로 만든 분석(/comment)과 롤플을 멈추고 만든 번외편(퀴즈, 인터뷰, 만약에 시뮬레이션 같은 것)을 요약·회상·답변 점검에서 빼요. 장면을 넘기거나 이어 쓰게 하는 QR은 그대로 기억해요')}
          <div class="lm-inline-action"><button type="button" class="lm-chipbtn" id="lm_btn_qrsort">${icon('ledger')}<span>QR 메시지 분류</span></button><span class="lm-hint">이 버전 전에 들어온 QR 메시지를 번외편/이야기로 직접 골라요</span></div>
          ${group('상태창', '답변에 붙는 시간·날짜·장소·날씨 줄')}
          ${selectRow('statusMode', '상태창 기억', selectOptions(STATUS_MODES, s.statusMode), s.statusMode, '[ 🌙 오후 8:15 · 1943년 12월 9일 (목) · 도서관 → 병동 · ❄️ 눈발, -1°C ] 같은 상태창이나 "📅 날짜: / 📍 장소:" 줄을 답변에서 그대로 읽어요. API는 쓰지 않아요')}
          ${textRow('statusPattern', '직접 정한 모양 (정규식)', "'직접 정한 모양으로 찾기'일 때만 써요. 괄호 ( )로 묶은 부분을 상태창 내용으로 읽어요", '예: ^\\[(.+)\\]$')}
          ${checkRow('statusInject', '마지막 상태창을 AI에게 알려주기', '요약으로 옛 답변이 숨겨져도 가장 최근 상태창을 리마인더에 넣어서 시간·날짜·장소가 끊기지 않게 해요')}
          ${checkRow('statusWhen', '작중 시간은 상태창 기준으로', '요약할 때 그 구간 상태창의 첫 시간과 끝 시간을 에피소드의 작중 시간으로 써요. 연표가 정확해져요')}
          <div class="lm-inline-action"><button type="button" class="lm-chipbtn" id="lm_btn_status_detect">${icon('search')}<span>상태창 자동 인식</span></button><span class="lm-hint" id="lm_status_pin_note">이 채팅의 답변을 보고 상태창 모양을 찾아서, 고르면 그 모양으로 고정해요</span></div>
          <div class="lm-inline-action"><button type="button" class="lm-chipbtn" id="lm_btn_status">${icon('calendar')}<span>상태창 기록</span></button><span class="lm-hint">찾은 상태창을 확인하고, 지난 요약의 작중 시간을 채워요</span></div>
          ${resetFoot()}
        </section>
        <section class="lm-pane" data-lm-pane="auto" role="tabpanel" data-lm-pane-title="자동">
          ${group('자동 압축', '대화가 쌓이면 알아서 요약')}
          ${checkRow('autoCompress', '자동 압축', '꺼 두면(추천) 압축 버튼을 누를 때만 요약해요. 켜면 메시지가 아래 개수만큼 쌓일 때마다 저절로 요약해요')}
          ${numberRow('autoCompressAt', '자동 압축 시작 개수', 5, 100000, '요약 안 된 메시지가 이만큼 쌓이면 자동 압축해요')}
          ${checkRow('quickButton', '입력칸 옆 🐘 버튼', '채팅 입력칸 왼쪽에 작은 코끼리 버튼을 둬요. 누르면 압축·기억장·묻기·말로 고치기를 바로 열어요. 거슬리면 끄세요')}
          ${checkRow('bgCompress', '백그라운드 압축', '압축을 걸어 두고 다른 채팅에서 대화할 수 있게 해요. 끄면 입력칸 옆 🐘 메뉴와 전체 압축 확인 창에서 "백그라운드로"가 사라져요')}
          ${numberRow('remindAt', '압축 알림 기준', 0, 100000, '자동 압축을 끈 경우, 미요약이 이만큼 쌓이면 알려줘요. 0이면 끔')}
          ${group('답변 점검', '새 답변이 기억과 맞는지 확인')}
          ${checkRow('checkContradictions', '모순 검사', '답변이 기억과 다르면 메시지 이름 옆에 ⚠ 표시를 해요')}
          ${checkRow('checkCharacter', '캐해 검사', '모순 검사를 할 때 말투·호칭·성격이 캐해와 어긋나는지도 같이 봐요 (추가 호출 없음)')}
          ${checkRow('checkDoubleCheck', '모순 한 번 더 확인', '모순을 찾았을 때만, 최근 대화와 색인에서 관련 장면을 찾아 한 번 더 따져요. 잘못된 경고는 표시하지 않고, 애매한 것만 흐린 ⓘ로 보여요 (그때만 1번 더 호출)')}
          ${numberRow('checkContextTokens', '검사에 보여줄 최근 대화', 2000, 200000, '아직 요약하지 않은 최근 원본을 이 토큰만큼 검사 모델에게 보여줘요. 최근 원본 유지 개수만큼 다 들어가야 정확해요')}
          ${group('가벼운 자동 메모', '답변 몇 개마다 기록부를 최신으로')}
          ${checkRow('liveStateUpdate', '가벼운 자동 메모', '압축과 별개로, 답변 몇 개마다 지금 장소·함께 있는 인물·끝난 일·새로 알게 된 비밀만 짧게 기록부에 적어요. 그래야 AI가 옛 장면으로 돌아가지 않아요. 한 번에 모델을 1번 불러요')}
          ${numberRow('liveEvery', '자동 메모 간격 (답변 수)', 1, 50, '추천 4. 1이면 답변마다. 클수록 싸지만 기록이 늦어요')}
          ${checkRow('liveStateUndo', '답변을 지우면 그 갱신도 되돌리기', '자동 메모를 적은 답변을 지우거나 다른 답변으로 넘기면, 그 답변 때문에 바뀐 기록부를 원래대로 돌려요')}
          <p class="lm-hint lm-note">모순 검사와 자동 메모는 둘 다 켜도 한 번에 요약 모델을 1번만 불러요. 모순을 찾았고 '한 번 더 확인'이 켜져 있을 때만 1번 더 불러요. 요약 모델 프로필을 따로 지정하면 대화와 겹치지 않아요.</p>
          ${group('답변 속도', '답변이 늦게 올 때')}
          ${checkRow('yieldToReply', '답변 생성 중엔 양보하기', '새 답변을 생성하기 시작하면 아직 돌고 있는 답변 점검과 자동 압축을 멈춰요. API나 프록시가 요청을 한 번에 하나씩만 받으면, 코끼리 작업이 끝날 때까지 답변이 기다리는 걸 막아요. 멈춘 자동 압축은 답변이 온 뒤 다시 해요')}
          ${group('메시지를 지울 때')}
          ${checkRow('autoForgetDeleted', '메시지를 지우면 그 기억도 지우기', '일부만 지우면 "다시 요약" 표시를 해요')}
          ${resetFoot()}
        </section>

        <section class="lm-pane" data-lm-pane="recall" role="tabpanel" data-lm-pane-title="회상">
          ${group('회상', '답변 직전에 지난 장면을 꺼내 넣기')}
          ${checkRow('recallEnabled', '옛 장면 떠올리기 (회상)', '답변하기 직전에 지금 장면과 관련된 옛 기억을 찾아서 AI에게 같이 보여줘요. 켜 두는 걸 추천해요')}
          ${checkRow('queryExpansion', '돌려 말해도 찾기', '"그때 그 일" 같은 말을 구체적인 검색어로 바꿔요. 답변마다 짧은 호출이 1번 늘어요')}
          ${numberRow('recallMaxWaitMs', '답변 전 최대 대기', 1000, 60000, '답변을 생성하기 전 기억 검색에 쓰는 시간의 상한이에요. 넘으면 키워드 검색 결과만 넣고 바로 답변을 생성해요. 걸린 시간은 활동 기록에 남아요')}
          ${checkRow('recallReuseOnSwipe', '스와이프·재생성 때 지난 회상 다시 쓰기', '내 메시지와 기억이 그대로면 직전 답변 때 찾은 옛 기억을 그대로 넣어요. 검색과 검색어 넓히기 호출이 없어 빨라지고, 넣는 기억이 안 바뀌어 캐시도 잘 맞아요. 스와이프마다 다른 기억을 보고 싶으면 꺼 두세요')}
          ${group('옛 문체·금지어', '오래된 기록은 사실만 참고하고 말투는 따라 하지 않게')}
          <div class="lm-field lm-field-stack" id="lm_recall_mute_row">
            <div class="lm-field-text"><span class="lm-field-label">이 채팅에서 회상하지 않을 말</span><span class="lm-hint">쉼표로 구분해요. 이 말이 들어간 지난 장면은 회상으로 넣지 않아요. AI가 같은 옛 일을 자꾸 꺼낼 때 그 장면의 말(예: 대게, 긴자)을 적어요. 기억에서 지우지는 않아요</span></div>
            <input class="text_pole" id="lm_recall_mute" placeholder="예: 대게, 긴자" aria-label="이 채팅에서 회상하지 않을 말">
          </div>
          ${checkRow('recallRawDialogue', '옛 원본 대사도 회상에 넣기', '끄면 회상에 요약과 사건만 넣고 옛 대사 원문은 넣지 않아요. AI가 옛날 문체나 말버릇을 자꾸 따라 하면 꺼 보세요')}
          <div class="lm-field lm-field-stack">
            <div class="lm-field-text"><span class="lm-field-label">금지어·반복 표현</span><span class="lm-hint">한 줄에 하나(또는 쉼표로 구분). 코끼리가 넣는 기억·회상·대사 샘플에서 빼요</span></div>
            <textarea class="text_pole lm-textarea" data-lm-setting="bannedWords" rows="3" placeholder="예: 숨을 들이켰다&#10;입꼬리를 올렸다"></textarea>
          </div>
          <div class="lm-inline-action"><button type="button" class="lm-chipbtn" id="lm_btn_repeat">${icon('search')}<span>반복 표현 찾기</span></button><span class="lm-hint">최근 AI 답변에서 자주 반복된 표현을 찾아 골라 넣어요</span></div>
          ${checkRow('bannedInChat', '최근 대화에서도 빼고 보내기', 'AI에게 보내는 최근 대화에서도 금지어를 빼요. 저장된 채팅은 그대로예요. 이게 없으면 AI가 자기 최근 답변을 보고 같은 말을 또 써요')}
          ${checkRow('bannedTellModel', 'AI에게 금지어 목록 알려주기', '목록을 "쓰지 마"라고 직접 알려줘요. 모델에 따라 오히려 그 단어를 떠올리게 할 수 있어서 기본은 꺼 둬요')}
          ${group('검색 방식', '키워드 검색은 늘 켜져 있어요')}
          ${checkRow('vectorEnabled', '의미 검색 (선택)', '꺼 둬도 회상은 같은 단어로 찾아서 잘 돼요. 켜면 같은 뜻을 다른 말로 쓴 장면까지 찾지만 임베딩 설정이 필요해요. 아래 Google 버튼으로 쉽게 켤 수 있어요')}
          <div class="lm-inline-action"><button type="button" class="lm-chipbtn" id="lm_btn_google_recall">${icon('search')}<span>Google 키로 의미 검색 켜기</span></button><span class="lm-hint">Gemini를 Google AI Studio로 쓰면 그 키로 바로 켜져요. 다른 말로 표현된 장면도 찾아요</span></div>
          ${checkRow('autoIndex', '자동 색인', '압축하거나 기억이 바뀔 때마다 알아서 색인을 맞춰요. 끄면 "전체 색인" 버튼을 누를 때만 색인해요 (이미 만든 색인으로 검색은 계속돼요)')}
          ${checkRow('indexAllMessages', '숨긴 메시지까지 전부 색인', '요약 여부와 상관없이, 숨김 처리된 메시지까지 모든 원본 대사를 검색 대상에 넣어요 (최근 원본은 빼고)')}
          ${group('임베딩', '의미 검색에 쓸 모델')}
          ${selectRow('embedSource', '임베딩 소스', selectOptions(EMBED_SOURCES, s.embedSource), s.embedSource, 'API 키는 ST의 API 연결 화면에 저장된 것을 써요. Voyage AI와 Vertex AI(드림랜드 중계)는 아래 칸에 넣어요')}
          ${textRow('embedModel', '임베딩 모델', '비우면 ST 벡터 저장소 설정을 따라가요. Google AI Studio는 gemini-embedding-001, Vertex는 text-embedding-005가 안정적이에요. NanoGPT는 한국어에 강한 BAAI/bge-m3를 권해요. Voyage AI는 비우면 voyage-3.5 (한국어 포함 다국어), 더 정확하게는 voyage-3-large예요. Vertex 중계는 비우면 text-multilingual-embedding-002 (한국어 포함 다국어)예요', '예: gemini-embedding-001')}
          ${selectRow('rerankSource', '회상 순서 다시 매기기 (선택)', selectOptions(RERANK_SOURCES, s.rerankSource || 'off'), s.rerankSource || 'off', '답변마다 회상 후보 20개를 리랭커에게 한 번 더 보여 주고 지금 대화에 맞는 순서로 다시 골라요. API를 1번 더 써요. 짧은 맞장구 때는 안 부르고, 실패하면 평소 순서를 그대로 써요. Voyage는 아래 Voyage API 키, Vertex는 아래 "중계용 구글 키"에 넣은 서비스 계정 JSON을 써요 (구글 클라우드에서 Discovery Engine API를 켜야 해요). 임베딩 소스와 상관없어요')}
          ${passwordRow('voyageApiKey', 'Voyage API 키', '임베딩을 Voyage AI로 고르거나 위의 "회상 순서 다시 매기기"를 Voyage로 할 때 써요. ST에는 Voyage 키 칸이 없어서 이 확장 설정에 저장돼요 (설정 내보내기에는 빠져요)', 'pa-...')}
          ${textRow('relayUrl', '중계 주소', '드림랜드 중계 주소예요. 클라우드플레어(…workers.dev) · Vercel(…vercel.app) · Supabase(…supabase.co/functions/v1/relay) · 내 PC 중계 모두 돼요. 채팅에 쓰는 …/v1 주소를 그대로 붙여도 돼요. 429가 나면 그 중계의 다음 지역에서 다시 보내요', 'https://dreamland-relay.내계정.workers.dev/v1')}
          <div class="lm-inline-action"><button type="button" class="lm-chipbtn" id="lm_btn_relay_profile">${icon('plug')}<span>연결 프로필에서 가져오기</span></button><span class="lm-hint">이미 만든 중계 연결 프로필(…/v1)의 주소를 채워요. RELAY_KEY는 실리태번이 허락할 때만 같이 가져와요</span></div>
          ${passwordRow('relayKey', 'RELAY_KEY', '중계를 만들 때 정한 RELAY_KEY예요. 채팅 연결의 API 키 칸에 넣은 값과 같아요 (설정 내보내기에는 빠져요)', 'RELAY_KEY')}
          ${passwordRow('relayGoogleKey', '중계용 구글 키', '서비스 계정 JSON 통째로, 또는 Vertex Express API 키. 이 길에서는 중계에 넣은 API_1 · STUDIO_1을 쓰지 못해서 여기에도 넣어야 해요. 회상 순서 다시 매기기를 Vertex로 할 때도 이 칸의 서비스 계정 JSON을 써요. 확장 설정에만 저장되고 내보내기에는 빠져요', '{ "type": "service_account", … } 또는 AQ.…')}
          <div class="lm-actions lm-actions-inline">
            <button type="button" class="menu_button lm-btn lm-btn-quiet" id="lm_btn_reindex">${icon('db')}<span>전체 색인</span></button>
            <button type="button" class="menu_button lm-btn lm-btn-quiet" id="lm_btn_embed_test">${icon('plug')}<span>임베딩 테스트</span></button>
            <button type="button" class="menu_button lm-btn lm-btn-quiet" id="lm_btn_search">${icon('search')}<span>회상 시험기</span></button>
          </div>
          ${advanced(`
            ${checkRow('indexRawMessages', '요약된 원본 대사 검색', '전부 색인을 끈 경우에만 의미가 있어요')}
            ${textRow('embedApiUrl', '임베딩 서버 주소', 'Ollama, llama.cpp, vLLM, Voyage AI만 해당. 비우면 ST 설정 (Voyage는 https://api.voyageai.com/v1)', 'http://127.0.0.1:11434')}
            ${numberRow('recallTopK', '한 번에 회상할 항목', 0, 100)}
            ${numberRow('recallTokenBudget', '회상 토큰 상한', 100, 200000)}
            ${numberRow('recallScan', '검색에 쓸 최근 메시지', 1, 50)}
            ${numberRow('vectorThreshold', '유사도 하한 (%)', 0, 100, '높이면 확실히 비슷한 것만 가져와요')}
            ${numberRow('relevanceWeight', '정렬 가중치: 관련도', 0, 100)}
            ${numberRow('importanceWeight', '정렬 가중치: 중요도', 0, 100)}
            ${numberRow('recencyWeight', '정렬 가중치: 최근성', 0, 100)}
            ${numberRow('rawChunkMessages', '원본 묶음 크기', 1, 20, '원본 대사를 몇 메시지씩 묶어 검색할지')}
            ${numberRow('rawChunkChars', '원본 묶음 최대 글자', 200, 20000)}
            ${numberRow('eventMax', '사건 최대 보관', 10, 1000000)}
            ${numberRow('queryTimeoutMs', '검색 시간 제한', 500, 120000, '넘으면 키워드 검색 결과만 써요')}
            ${numberRow('expansionTimeoutMs', '검색어 확장 시간 제한', 1000, 120000)}
            ${numberRow('qnaTopK', '질문에 참고할 기억 수', 1, 50, '기억장 → 질문에서 답을 찾을 때 가져오는 기억 개수')}
            ${checkRow('askRewrite', '묻기에서 질문을 검색어로 바꿔 찾기', '"준 알바하는 데 어디더라" 같은 말투·줄임말 질문을 기억에 쓰인 말로 바꿔서 찾아요. 질문마다 짧은 호출이 1번 늘고, 6초 안에 안 오면 건너뛰어요')}`)}
          ${resetFoot()}
        </section>

        <section class="lm-pane" data-lm-pane="lore" role="tabpanel" data-lm-pane-title="로어북">
          ${checkRow('loreEnabled', '로어북 참고', '요약, 모순 검사, 위키, 질문에서 관련 항목만 골라 함께 넘겨요')}
          ${checkRow('loreUseCharacter', '캐릭터 로어북 자동 포함')}
          ${checkRow('loreUseChat', '채팅 로어북 자동 포함')}
          <div class="lm-field lm-field-stack">
            <div class="lm-field-text"><span class="lm-field-label">추가로 참고할 로어북</span><span class="lm-hint">전역 로어북 등 함께 볼 것을 골라주세요</span></div>
            <div class="lm-lore-list" id="lm_lore_list"></div>
          </div>
          ${advanced(`${numberRow('loreTokenBudget', '로어북 참고 상한', 0, 100000, '한 번에 보낼 로어북 내용의 최대 크기')}`)}
          ${resetFoot()}
        </section>

        <section class="lm-pane" data-lm-pane="tidy" role="tabpanel" data-lm-pane-title="기억 크기">
          ${group('기억 크기', 'AI에게 보내는 기억의 최대 크기')}
          ${numberRow('memoryBudget', '기억 크기 한도 (기억 예산)', 500, 2000000, '넘으면 덜 중요한 기억부터 줄이고 오래된 걸 합쳐요')}
          ${group('핵심 사실', '이야기를 받치는 사실만 따로')}
          ${checkRow('canonEnabled', '핵심 사실 고르기', '요약이 몇 개 쌓일 때마다 전체 기억에서 꼭 필요한 사실(죽음, 약속, 빚, 정체, 돌이킬 수 없는 변화)만 정해진 개수로 골라 기억 맨 위에 둬요. 고를 때 API를 한 번 써요. 기억장 → 기록부에서 보고 고칠 수 있어요')}
          ${numberRow('canonCount', '핵심 사실 개수', 3, 20, '긴 이야기여도 8~12개면 충분해요')}
          ${numberRow('canonEvery', '다시 고르는 간격', 1, 50, '새 요약이 이만큼 쌓이면 다시 골라요')}
          ${checkRow('autoCompact', '예산을 넘으면 자동 정리')}
          ${group('백업')}
          ${numberRow('autoBackupEvery', '자동 백업 간격', 0, 1000, '압축을 이만큼 할 때마다 백업해요. 0이면 끔')}
          ${advanced(`
            ${numberRow('protectRecent', '최신 에피소드 보호', 0, 1000, '가장 최근 에피소드는 줄이지 않아요')}
            ${numberRow('maxEpisodes', '에피소드 최대 개수', 2, 10000, '넘으면 오래된 것부터 챕터로 합쳐요')}
            ${numberRow('chapterSize', '챕터당 에피소드', 2, 100)}
            ${numberRow('maxChapters', '챕터 최대 개수', 1, 10000, '넘으면 지금까지의 이야기로 합쳐요')}
            ${numberRow('sagaMaxWords', '지금까지의 이야기 최대 단어', 200, 100000)}
            ${numberRow('staleAfter', '오래된 사소한 기록 정리', 10, 1000000, '중요도 1인 기록이 이만큼 갱신되지 않으면 보관함으로')}
            ${numberRow('archiveMax', '보관함 최대 항목', 0, 100000)}
            ${numberRow('voiceKeep', '인물당 대사 샘플 보관', 1, 100, '고정한 샘플은 지우지 않아요')}
            ${numberRow('maxUndo', '되돌리기 기록', 0, 50, '채팅 파일이 아니라 이 브라우저에 저장해요(최근 채팅 10개까지). 다른 기기에서 열면 되돌리기가 비어 있어요')}
            ${numberRow('backupKeep', '백업 보관 개수', 1, 50)}
            ${numberRow('wikiMaxPages', '위키 최대 쪽수', 5, 500, '위키 만들기에서 정리할 인물·장소·물건의 최대 개수')}
            ${numberRow('wikiBatch', '위키 한 번에 정리할 수', 1, 30, '줄이면 API 호출이 늘지만 한 쪽씩 더 자세해요')}`)}
          ${resetFoot()}
        </section>

        <section class="lm-pane" data-lm-pane="inject" role="tabpanel" data-lm-pane-title="넣는 위치">
          ${selectRow('injectPreset', '주입 프리셋', selectOptions(Object.fromEntries(Object.entries(INJECT_PRESETS).map(([k, v]) => [k, v.label])), s.injectPreset), s.injectPreset, '')}
          <div class="lm-preset-row"><span class="lm-hint" id="lm_preset_desc">${esc(INJECT_PRESETS[s.injectPreset]?.desc || '')}</span><button type="button" class="lm-chipbtn" id="lm_apply_preset">${icon('check')}<span>적용</span></button></div>
          ${selectRow('injectMode', '넣는 방식', selectOptions({ auto: '자동 (아래 위치에 넣기)', macro: '매크로 (프리셋에 직접 넣기)' }, s.injectMode), s.injectMode, '매크로를 고르면 자동으로 넣지 않고, 프리셋에 적어 둔 매크로 자리에만 넣어요')}
          ${macroBoxHtml()}
          ${checkRow('layeredMemory', '기억 나눠 넣기', '최근 요약은 늘 넣고, 오래된 요약은 제목만 두었다가 지금 장면과 관련 있을 때 꺼내 넣어요. 끄면 예전처럼 모든 요약을 늘 넣어요')}
          ${numberRow('coreRecentNodes', '늘 넣는 최근 요약', 1, 200, '이보다 오래된 요약은 관련 있을 때만 넣어요. ★ 표시하거나 고정한 요약은 늘 넣어요')}
          ${numberRow('relevantNodes', '한 번에 꺼내는 옛 요약', 0, 10, '답변마다 관련 있는 옛 요약을 최대 몇 개까지 넣을지. 0이면 사건·원본 대사만 꺼내요')}
          ${checkRow('anchorEnabled', '현재 상태 리마인더', '최근 대화 근처에 짧게 넣어 긴 채팅에서도 흐름과 말투를 놓치지 않게 해요')}
          ${checkRow('stableBlock', '기억 블록 고정 (캐시 아끼기)', '답변마다 바뀌는 장면·자동 메모는 리마인더로 보내고, 큰 기억 블록은 요약이 바뀔 때만 바꿔요. 프롬프트 캐싱이 잘 맞아서 빠르고 싸져요. 리마인더가 꺼져 있으면 쓰지 않아요')}
          ${numberRow('voiceQuotes', '대사 샘플 (장면 속 인물당)', 0, 10, '캐릭터의 실제 대사를 몇 줄 보여줄지. 0이면 넣지 않아요')}
          ${checkRow('voiceEarly', '초반 대사도 섞기', '대사 샘플에 최근 대사와 초반 대사를 번갈아 넣어요. 말투가 조금씩 변한 채팅에서 예전 말투를 되찾을 때 켜요. 예전 대사가 모자라면 기억장 → 캐릭터 → 원본 대사에서 말투 다시 모으기를 눌러요')}
          ${advanced(`
            ${selectRow('injectPosition', '기억 넣을 위치', selectOptions({ in_prompt: '캐릭터 설정 뒤', before_prompt: '프롬프트 맨 앞', in_chat: '채팅 안 (깊이 지정)' }, s.injectPosition), s.injectPosition, '대부분 캐릭터 설정 뒤가 가장 안정적이에요')}
            ${numberRow('injectDepth', '채팅 안 깊이', 0, 10000, '위치가 채팅 안일 때만 써요')}
            ${selectRow('injectRole', '역할', selectOptions({ system: 'system', user: 'user', assistant: 'assistant' }, s.injectRole), s.injectRole)}
            ${numberRow('anchorDepth', '리마인더 깊이', 0, 10000)}
            ${numberRow('recallDepth', '회상 넣을 깊이', 0, 10000, '0이면 마지막 메시지 바로 뒤')}
            ${numberRow('relevantNodeBudget', '옛 요약 크기 한도', 200, 20000, '꺼내 넣는 옛 요약을 모두 합친 크기. 회상 크기와 따로 세요')}`)}
          ${resetFoot()}
        </section>
        <section class="lm-pane" data-lm-pane="prompt" role="tabpanel" data-lm-pane-title="프롬프트">
          <p class="lm-hint lm-note">이 확장이 AI에게 보내는 기본 프롬프트를 전부 여기서 고칠 수 있어요. 칸에 적힌 게 지금 쓰는 프롬프트고, 고치면 그게 새 기본값이 돼요. 결과 형식(&lt;episode&gt; 같은 블록)은 뒤에 자동으로 붙어서 고쳐도 요약이 깨지지 않아요. <b>{{user}}</b>, <b>{{char}}</b>, <b>{{language}}</b>(요약 언어 지시)를 어디서든 쓸 수 있어요.</p>
          <div class="lm-style">
            <div class="lm-field-text"><span class="lm-field-label">지시문 방식</span><span class="lm-hint">목적에 맞게 미리 다듬어 둔 지시문 묶음이에요. 하나를 고르고 적용하면 아래 프롬프트가 그 방식으로 바뀌어요. 적용한 뒤에도 칸마다 더 고칠 수 있어요.</span></div>
            <div class="lm-style-list" id="lm_style_list" role="radiogroup" aria-label="지시문 방식"></div>
            <div class="lm-style-actions">
              <button type="button" class="menu_button lm-btn lm-btn-primary" id="lm_style_apply">${icon('check')}<span>이 방식 적용</span></button>
              <button type="button" class="lm-chipbtn" id="lm_style_compare" title="같은 대화를 두 방식으로 요약해서 나란히 비교해요">${icon('compare')}<span>두 방식 비교해 보기</span></button>
              <button type="button" class="lm-chipbtn" id="lm_style_save">${icon('save')}<span>지금 프롬프트를 내 방식으로 저장</span></button>
              <button type="button" class="lm-chipbtn" id="lm_style_export">${icon('export')}<span>내보내기</span></button>
              <button type="button" class="lm-chipbtn" id="lm_style_import">${icon('import')}<span>가져오기</span></button>
              <button type="button" class="lm-chipbtn lm-chipbtn-danger" id="lm_style_delete" hidden>${icon('trash')}<span>삭제</span></button>
              <input type="file" id="lm_style_file" accept=".json,application/json" hidden>
            </div>
          </div>
          <h4 class="lm-subhead">프롬프트 하나씩 고치기</h4>
          <div class="lm-prompt-list" id="lm_prompt_list"></div>
          <h4 class="lm-subhead">덧붙이는 문구</h4>
          <div class="lm-field lm-field-stack">
            <div class="lm-field-text"><span class="lm-field-label">추가 요약 규칙</span><span class="lm-hint">요약·정리 지시문 뒤에 덧붙여요</span></div>
            <textarea class="text_pole lm-textarea lm-prompt-area" data-lm-setting="extraRules" rows="2" placeholder="Always track the in-story date."></textarea>
          </div>
          <div class="lm-field lm-field-stack">
            <div class="lm-field-text"><span class="lm-field-label">시스템 맨 앞에 붙일 문구</span><span class="lm-hint">모든 요청의 시스템 지시 앞에 붙여요</span></div>
            <textarea class="text_pole lm-textarea lm-prompt-area" data-lm-setting="promptSystemPrefix" rows="2" placeholder=""></textarea>
          </div>
          <div class="lm-field lm-field-stack">
            <div class="lm-field-text"><span class="lm-field-label">요청 내용 앞에 붙일 문구</span><span class="lm-hint">보낼 대화 내용 바로 앞에 붙여요</span></div>
            <textarea class="text_pole lm-textarea lm-prompt-area" data-lm-setting="promptUserPrefix" rows="2" placeholder=""></textarea>
          </div>
          <div class="lm-field lm-field-stack">
            <div class="lm-field-text"><span class="lm-field-label">요청 내용 뒤에 붙일 문구</span><span class="lm-hint">보낼 내용 맨 끝에 붙여요</span></div>
            <textarea class="text_pole lm-textarea lm-prompt-area" data-lm-setting="promptUserSuffix" rows="2" placeholder=""></textarea>
          </div>
          <div class="lm-field lm-field-stack">
            <div class="lm-field-text"><span class="lm-field-label">어시스턴트 첫마디 (prefill)</span><span class="lm-hint">AI 답변이 이 말로 시작하게 해요. 지원하지 않는 모델도 있어요</span></div>
            <textarea class="text_pole lm-textarea lm-prompt-area" data-lm-setting="promptPrefill" rows="2" placeholder=""></textarea>
          </div>
          <div class="lm-actions lm-actions-inline">
            <button type="button" class="menu_button lm-btn lm-btn-quiet" id="lm_prompt_peek">${icon('search')}<span>실제로 보내는 요약 프롬프트 보기</span></button>
          </div>
          <div class="lm-pane-foot"><button type="button" class="lm-link-btn" id="lm_prompt_reset_all">${icon('rotate')}프롬프트 전부 원래대로</button></div>
        </section>
        </div>
      </details>
    </div>
  </div>
</div>`;
}

// Typing in "설정 찾기" shows every matching setting from all tabs at once (labels and hints),
// opening "고급 설정" folds that contain a match. Clicking a tab or clearing the box goes back.
// Simple view: only the settings most people touch. Everything else (and the 로어북, 넣는 위치,
// 프롬프트 tabs) appears with "모든 설정 보기", and the settings search always finds everything.
// Kept short on purpose: people who find the settings a burden should see one screen of plain
// choices. The rest is one click away and the search box finds everything.
const ESSENTIAL_SETTINGS = new Set(['language', 'detail', 'keepFun', 'keepRecent', 'softenSensitive',
    'autoCompress', 'autoCompressAt', 'liveStateUpdate', 'liveEvery', 'recallEnabled', 'vectorEnabled', 'bannedWords', 'quickButton', 'bgCompress',
    'verifySummaries', 'lockerEnabled']);
const ESSENTIAL_IDS = new Set(['lm_profile', 'lm_btn_test', 'lm_btn_formtest', 'lm_btn_google_recall', 'lm_btn_status_detect']);
const ADVANCED_PANES = new Set(['lore', 'inject', 'prompt']);

function applySimpleView(root) {
    const showAll = !!getSettings().uiShowAll;
    const ITEMS = '.lm-field, .lm-inline-action, .lm-prompt-item, .lm-actions, .lm-style, .lm-preset-row, .lm-note';
    let hidden = 0;
    root.querySelectorAll('.lm-panes > .lm-pane').forEach(pane => {
        const advPane = ADVANCED_PANES.has(pane.dataset.lmPane);
        let group = null;
        let groupKeep = false;
        const closeGroup = () => { if (group) group.classList.toggle('lm-adv', !groupKeep); };
        [...pane.children].forEach(child => {
            if (child.classList.contains('lm-setgroup')) {
                closeGroup();
                group = child;
                groupKeep = false;
                return;
            }
            if (child.classList.contains('lm-pane-foot')) return;
            const essential = !advPane && child.matches(ITEMS) && !child.matches('.lm-note') && (
                [...child.querySelectorAll('[data-lm-setting]')].some(el => ESSENTIAL_SETTINGS.has(el.dataset.lmSetting))
                || ESSENTIAL_IDS.has(child.id)
                || [...child.querySelectorAll('[id]')].some(el => ESSENTIAL_IDS.has(el.id)));
            child.classList.toggle('lm-adv', !essential);
            if (essential) groupKeep = true;
            else if (child.matches(ITEMS) || child.matches('details.lm-more')) hidden += child.matches('details.lm-more') ? child.querySelectorAll('[data-lm-setting]').length : 1;
        });
        closeGroup();
        // A tab with nothing basic in it is hidden too, so the simple view has only the tabs
        // that have something to set.
        const empty = !advPane && ![...pane.children].some(c => (c.matches(ITEMS) || c.matches('.lm-setgroup')) && !c.classList.contains('lm-adv'));
        root.querySelector(`.lm-tab[data-lm-tab="${pane.dataset.lmPane}"]`)?.classList.toggle('lm-adv', advPane || empty);
    });
    root.classList.toggle('lm-simple', !showAll);
    const count = root.querySelector('#lm_showall_count');
    if (count) count.textContent = showAll ? '' : `숨긴 설정 ${hidden}개`;
    // If the open tab is hidden in the simple view, go to the first tab.
    const active = root.querySelector('.lm-tabs .lm-tab.active');
    if (!showAll && active?.classList.contains('lm-adv')) root.querySelector('.lm-tabs .lm-tab:not(.lm-adv)')?.click();
}

function bindSettingsSearch(root) {
    const input = root.querySelector('#lm_setsearch');
    const empty = root.querySelector('#lm_setsearch_empty');
    if (!input) return;
    const norm = (t) => String(t || '').toLowerCase().replace(/\s+/g, '');
    const ITEMS = '.lm-field, .lm-inline-action, .lm-prompt-item, .lm-actions, .lm-style, .lm-preset-row, .lm-note';
    const run = () => {
        const q = norm(input.value);
        root.classList.toggle('lm-searching', !!q);
        let hits = 0;
        root.querySelectorAll('.lm-panes > .lm-pane').forEach(pane => {
            let paneHits = 0;
            pane.querySelectorAll(ITEMS).forEach(item => {
                if (item.parentElement?.closest(ITEMS)) return;
                const text = norm(item.querySelector('summary')?.textContent ?? '') + norm(item.textContent);
                const ok = !q || text.includes(q);
                item.classList.toggle('lm-search-miss', !ok);
                if (q && ok) paneHits++;
            });
            pane.querySelectorAll('details.lm-more').forEach(d => {
                if (q) {
                    if (d.dataset.lmWasOpen === undefined) d.dataset.lmWasOpen = d.open ? '1' : '0';
                    d.open = !!d.querySelector(`:is(${ITEMS}):not(.lm-search-miss)`);
                } else if (d.dataset.lmWasOpen !== undefined) {
                    d.open = d.dataset.lmWasOpen === '1';
                    delete d.dataset.lmWasOpen;
                }
            });
            // Headings, notes and folds with nothing matching inside are hidden too.
            [...pane.children].forEach(child => {
                if (child.matches(ITEMS)) return;
                const keep = !q || !!child.querySelector(`:is(${ITEMS}):not(.lm-search-miss)`);
                child.classList.toggle('lm-search-miss', !keep);
            });
            pane.classList.toggle('lm-search-hit', !!q && paneHits > 0);
            hits += paneHits;
        });
        if (empty) empty.hidden = !q || hits > 0;
    };
    input.addEventListener('input', run);
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { input.value = ''; run(); } });
    root.querySelectorAll('.lm-tab').forEach(tab => tab.addEventListener('click', () => {
        if (input.value) { input.value = ''; run(); }
    }));
}

// ---------------------------------------------------------------- 설정 묶음 (settings bundles)
// A bundle is a named copy of the settings. A chat or a character (group) can point at one;
// opening that chat swaps the bundle in, and leaving it swaps the plain settings ("기본 설정")
// back. While a bundle is in use, edits made in the settings panel belong to that bundle.

const BUNDLE_META_KEY = 'long_memory_bundle';
// Not per-bot: the master switch, UI state, learned model quirks, the user's saved prompt styles,
// and the embedding setup (switching models per chat would make every index rebuild).
const BUNDLE_SKIP = new Set(['enabled', 'uiSettingsOpen', 'uiShowAll', 'setupDone', 'webFont', 'reasoningRefused', 'softenMigrated', 'userStyles',
    'embedSource', 'embedModel', 'embedApiUrl', 'voyageApiKey', 'relayUrl', 'relayKey', 'relayGoogleKey', 'bundles', 'bundleByChar', 'activeBundle', 'bundleBase']);

function bundleKeys() {
    return Object.keys(defaultSettings).filter(k => !BUNDLE_SKIP.has(k));
}

function pickBundle(s) {
    const out = {};
    for (const k of bundleKeys()) if (Object.hasOwn(s, k)) out[k] = structuredClone(s[k]);
    return out;
}

// A drop-down setting only takes a value its menu offers; otherwise the menu would show blank.
// When the settings panel isn't drawn yet there is nothing to check against, so the value is kept.
function isKnownChoice(key, value) {
    const select = document.querySelector(`select[data-lm-setting="${key}"]`);
    if (!select) return true;
    return [...select.options].some(o => o.value === value);
}

// Only keys we know, with the same type as the default, so an old or hand-edited file can't break settings.
function cleanBundleValues(values) {
    const out = {};
    if (!values || typeof values !== 'object') return out;
    for (const k of bundleKeys()) {
        if (!Object.hasOwn(values, k)) continue;
        const v = cleanSettingValue(k, values[k]);
        if (v !== undefined) out[k] = v;
    }
    return out;
}

// One value from a file: undefined when it is of the wrong kind, a number brought into the range
// the panel allows. v2.8.40: "false" as a word turned a switch on, and -5 messages were kept.
function cleanSettingValue(k, v) {
    const d = defaultSettings[k];
    if (d === null || d === undefined) return v === undefined ? undefined : structuredClone(v);
    const ok = Array.isArray(d) ? Array.isArray(v) : typeof d === 'object' ? (v && typeof v === 'object' && !Array.isArray(v)) : typeof v === typeof d;
    if (!ok) return undefined;
    if (typeof v === 'string' && !isKnownChoice(k, v)) return undefined;
    if (typeof v === 'number') {
        if (!Number.isFinite(v)) return undefined;
        if (!SETTING_RANGES.size) { try { settingsHtml(); } catch (err) { console.warn(LOG_PREFIX, 'setting ranges', err); } }
        const range = SETTING_RANGES.get(k);
        if (range) return Math.min(range[1], Math.max(range[0], v));
        if (v < 0 && d >= 0) return undefined;
    }
    return structuredClone(v);
}

function charBundleKey(c = ctx()) {
    if (c.groupId) return `group:${c.groupId}`;
    const ch = c.characterId !== undefined && c.characterId !== null ? c.characters?.[c.characterId] : null;
    return ch?.avatar ? `char:${ch.avatar}` : null;
}

function charBundleLabel(c = ctx()) {
    if (c.groupId) return '이 그룹';
    return '이 캐릭터';
}

function resolveBundle() {
    const s = getSettings();
    const c = ctx();
    if (!hasChat()) return { name: s.activeBundle || '', source: 'keep' };
    const chatName = c.chatMetadata?.[BUNDLE_META_KEY];
    if (chatName && s.bundles[chatName]) return { name: chatName, source: 'chat' };
    const key = charBundleKey(c);
    const charName = key ? s.bundleByChar[key] : '';
    if (charName && s.bundles[charName]) return { name: charName, source: 'char' };
    return { name: '', source: '' };
}

// Put the right settings in place for the open chat. Returns true when something changed.
function applyBundleForChat({ announce = true } = {}) {
    const s = getSettings();
    const { name: target, source } = resolveBundle();
    if (source === 'keep') return false;
    const current = s.activeBundle || '';
    // Keep what was edited while the current settings were in use.
    if (current && s.bundles[current]) s.bundles[current].values = pickBundle(s);
    else if (!current && target) s.bundleBase = pickBundle(s);
    if (target === current) { renderBundleBar(); return false; }
    if (target) {
        if (!current && !s.bundleBase) s.bundleBase = pickBundle(s);
        // Start from the base so keys this bundle doesn't have don't leak over from the previous bundle.
        Object.assign(s, cleanBundleValues(s.bundleBase), cleanBundleValues(s.bundles[target].values));
    } else if (s.bundleBase) {
        Object.assign(s, cleanBundleValues(s.bundleBase));
        s.bundleBase = null;
    }
    s.activeBundle = target;
    ctx().saveSettingsDebounced();
    refreshSettingsInputs();
    renderBundleBar();
    if (announce) {
        if (target) toastr.info(`설정 묶음 "${target}"을(를) 적용했어요 (${source === 'chat' ? '이 채팅' : charBundleLabel()}에 붙어 있음).`, APP_NAME, { timeOut: 3500 });
        else toastr.info('기본 설정으로 돌아왔어요.', APP_NAME, { timeOut: 2500 });
    }
    logActivity('model', target ? `설정 묶음 적용: ${target}` : '설정 묶음 해제: 기본 설정');
    return true;
}

function afterBundleChange() {
    applyBundleForChat({ announce: false });
    refreshInjection();
    updateStatus();
}

// A drop-down whose saved value isn't one of its options (old bundle, hand-edited settings) would
// show blank or the wrong item: put the default back so what is shown is what is used.
function fixUnknownChoices(root) {
    const s = getSettings();
    let fixed = false;
    root.querySelectorAll('select[data-lm-setting]').forEach(el => {
        const key = el.dataset.lmSetting;
        const value = s[key];
        if (typeof defaultSettings[key] !== 'string' || [...el.options].some(o => o.value === value)) return;
        s[key] = defaultSettings[key];
        el.value = s[key];
        fixed = true;
    });
    if (fixed) ctx().saveSettingsDebounced();
}

// Re-read every control in the settings panel after the values were swapped underneath it.
function refreshSettingsInputs() {
    const root = document.getElementById('lm_settings');
    if (!root) return;
    const s = getSettings();
    root.querySelectorAll('[data-lm-setting]').forEach(el => {
        const key = el.dataset.lmSetting;
        if (el.type === 'checkbox') el.checked = !!s[key];
        else el.value = s[key] ?? '';
    });
    fixUnknownChoices(root);
    const profile = root.querySelector('#lm_profile');
    if (profile) profile.innerHTML = profileOptions(s.profileId);
    const fallback = root.querySelector('#lm_fallback');
    if (fallback) fallback.innerHTML = profileOptions(s.fallbackProfileId, '사용 안 함');
    syncTaskModels(root);
    syncThoughtFields(root);
    syncDependentFields(root);
    const desc = root.querySelector('#lm_preset_desc');
    if (desc) desc.textContent = INJECT_PRESETS[s.injectPreset]?.desc || '';
    try { renderPromptEditors(root); renderStyleList(root, s.promptStyle || 'default'); renderLoreList(); } catch (err) { console.warn(LOG_PREFIX, 'settings refresh', err); }
}

function renderBundleBar() {
    const bar = document.getElementById('lm_bundle_bar');
    if (!bar) return;
    const s = getSettings();
    const { name, source } = resolveBundle();
    const shown = source === 'keep' ? (s.activeBundle || '') : name;
    const where = source === 'chat' ? '이 채팅' : source === 'char' ? charBundleLabel() : '';
    bar.querySelector('.lm-bundle-name').textContent = shown || '기본 설정';
    bar.querySelector('.lm-bundle-where').textContent = shown ? `${where}에 붙음 · 바꾼 설정은 이 묶음에 저장` : (Object.keys(s.bundles).length ? '이 채팅엔 붙은 묶음이 없어요' : '봇마다 설정이 다르면 묶음으로 저장해 두세요');
    bar.classList.toggle('on', !!shown);
}

function bundleUseCount(s, name) {
    return Object.values(s.bundleByChar).filter(v => v === name).length;
}

function bundleListHtml() {
    const s = getSettings();
    const c = ctx();
    const names = Object.keys(s.bundles).sort((a, b) => a.localeCompare(b, 'ko'));
    const { name: active } = resolveBundle();
    const chatName = hasChat() ? (c.chatMetadata?.[BUNDLE_META_KEY] || '') : '';
    const key = charBundleKey(c);
    const charName = key ? (s.bundleByChar[key] || '') : '';
    const opts = (sel, empty) => `<option value="">${esc(empty)}</option>${names.map(n => `<option value="${esc(n)}" ${n === sel ? 'selected' : ''}>${esc(n)}</option>`).join('')}`;
    return `
  <div class="lm-bundle-bind">
    <label><span>이 채팅</span><select class="text_pole" id="lm_bundle_chat" ${hasChat() ? '' : 'disabled'}>${opts(chatName, `없음 (${charBundleLabel(c)} 설정 따름)`)}</select></label>
    <label><span>${charBundleLabel(c)}</span><select class="text_pole" id="lm_bundle_char" ${key ? '' : 'disabled'}>${opts(charName, '없음 (기본 설정)')}</select></label>
    <p class="lm-hint">채팅에 붙인 묶음이 캐릭터에 붙인 것보다 먼저예요. 둘 다 없으면 기본 설정을 써요.</p>
  </div>
  <div class="lm-bundle-list">
    ${names.length ? names.map(n => {
        const used = bundleUseCount(s, n);
        const saved = s.bundles[n].savedAt ? new Date(s.bundles[n].savedAt).toLocaleDateString() : '';
        return `<div class="lm-bundle-row${n === active ? ' active' : ''}" data-bundle="${esc(n)}">
          <div class="lm-bundle-info"><b>${esc(n)}</b>${n === active ? '<span class="lm-chip lm-chip-star">지금 사용 중</span>' : ''}<small>${used ? `캐릭터·그룹 ${used}곳에 붙음` : '캐릭터에 안 붙음'}${saved ? ` · ${saved} 저장` : ''}</small></div>
          <div class="lm-bundle-btns">
            <button type="button" class="lm-toolbtn" data-bundle-act="overwrite" title="지금 설정으로 이 묶음을 덮어써요">${icon('save')}<span>덮어쓰기</span></button>
            <button type="button" class="lm-toolbtn" data-bundle-act="rename" title="이름 바꾸기">${icon('userpen')}</button>
            <button type="button" class="lm-toolbtn" data-bundle-act="export" title="파일로 내보내기">${icon('download')}</button>
            <button type="button" class="lm-toolbtn lm-danger" data-bundle-act="delete" title="지우기">${icon('trash')}</button>
          </div>
        </div>`;
    }).join('') : '<div class="lm-empty">아직 저장한 묶음이 없어요. 시뮬봇에 맞게 설정을 바꾼 뒤 "지금 설정을 새 묶음으로"를 눌러 보세요.</div>'}
  </div>
  <div class="lm-bundle-actions">
    <button type="button" class="menu_button lm-btn lm-btn-primary" data-bundle-act="new">${icon('save')}<span>지금 설정을 새 묶음으로</span></button>
    <button type="button" class="menu_button lm-btn" data-bundle-act="import">${icon('import')}<span>파일에서 가져오기</span></button>
  </div>`;
}

async function askBundleName(title, initial = '') {
    const s = getSettings();
    const raw = await lmInput(title, '묶음 이름 (예: 시뮬봇, 1인봇)', initial);
    const name = String(raw ?? '').trim().slice(0, 40);
    if (!name) return null;
    if (name !== initial && s.bundles[name] && !await lmConfirm('같은 이름이 있어요', `"${name}" 묶음을 덮어쓸까요?`)) return null;
    return name;
}

async function openBundles() {
    const c = ctx();
    const root = document.createElement('div');
    root.innerHTML = `<div class="lm-root lm-bundles">
  <div class="lm-pop-head"><h3>${icon('layers')}설정 묶음</h3></div>
  <p class="lm-hint">시뮬봇, 1인봇처럼 봇마다 다른 설정을 이름 붙여 저장하고, 채팅이나 캐릭터에 붙여 두면 그 채팅을 열 때 알아서 바뀌어요. 묶음이 적용된 동안 설정 패널에서 바꾼 값은 그 묶음에 저장되고, 기본 설정은 그대로예요.</p>
  <div class="lm-bundle-body"></div>
  <p class="lm-hint">묶음에 안 들어가는 것: 기억 켜기/끄기 스위치, 임베딩 설정(모든 채팅 공통), 저장해 둔 지시문 방식 목록.</p>
</div>`;
    applyThemeMode(root.firstElementChild);
    const body = root.querySelector('.lm-bundle-body');
    const render = () => { body.innerHTML = bundleListHtml(); };
    render();
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json,application/json';
    fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        try {
            const data = JSON.parse(await file.text());
            if (data?.type !== 'elephant-settings-bundle') throw new Error('코끼리 설정 묶음 파일이 아니에요.');
            const values = cleanBundleValues(data.values);
            if (!Object.keys(values).length) throw new Error('들어 있는 설정이 없어요.');
            const name = await askBundleName('가져온 묶음 이름', String(data.name || '가져온 묶음').slice(0, 40));
            if (!name) return;
            getSettings().bundles[name] = { values, savedAt: Date.now() };
            c.saveSettingsDebounced();
            toastr.success(`"${name}" 묶음을 가져왔어요. 이 채팅이나 캐릭터에 붙이면 적용돼요.`, APP_NAME);
            render();
        } catch (err) {
            toastr.error(`가져오지 못했어요: ${err.message}`, APP_NAME);
        }
    });
    root.addEventListener('change', async (event) => {
        const s = getSettings();
        if (event.target.id === 'lm_bundle_chat') {
            const v = event.target.value;
            if (v) c.chatMetadata[BUNDLE_META_KEY] = v; else delete c.chatMetadata[BUNDLE_META_KEY];
            await c.saveMetadata();
        } else if (event.target.id === 'lm_bundle_char') {
            const key = charBundleKey(c);
            if (!key) return;
            if (event.target.value) s.bundleByChar[key] = event.target.value; else delete s.bundleByChar[key];
            c.saveSettingsDebounced();
        } else return;
        afterBundleChange();
        const { name } = resolveBundle();
        toastr.success(name ? `이제 이 채팅은 "${name}" 설정을 써요.` : '이 채팅은 기본 설정을 써요.', APP_NAME, { timeOut: 2500 });
        render();
    });
    root.addEventListener('click', async (event) => {
        const btn = event.target.closest('[data-bundle-act]');
        if (!btn) return;
        const s = getSettings();
        const act = btn.dataset.bundleAct;
        const name = btn.closest('[data-bundle]')?.dataset.bundle;
        if (act === 'new') {
            const n = await askBundleName('지금 설정을 새 묶음으로');
            if (!n) return;
            s.bundles[n] = { values: pickBundle(s), savedAt: Date.now() };
            c.saveSettingsDebounced();
            toastr.success(`"${n}" 묶음을 저장했어요. 위에서 이 채팅이나 캐릭터에 붙여 주세요.`, APP_NAME);
        } else if (act === 'import') {
            fileInput.click();
            return;
        } else if (act === 'overwrite' && name) {
            if (!await lmConfirm('덮어쓰기', `"${name}" 묶음을 지금 설정 패널의 값으로 바꿀까요?`)) return;
            s.bundles[name] = { values: pickBundle(s), savedAt: Date.now() };
            c.saveSettingsDebounced();
            toastr.success(`"${name}"에 저장했어요.`, APP_NAME);
        } else if (act === 'rename' && name) {
            const n = await askBundleName('이름 바꾸기', name);
            if (!n || n === name) return;
            s.bundles[n] = s.bundles[name];
            delete s.bundles[name];
            for (const [k, v] of Object.entries(s.bundleByChar)) if (v === name) s.bundleByChar[k] = n;
            if (c.chatMetadata?.[BUNDLE_META_KEY] === name) { c.chatMetadata[BUNDLE_META_KEY] = n; await c.saveMetadata(); }
            if (s.activeBundle === name) s.activeBundle = n;
            c.saveSettingsDebounced();
            renderBundleBar();
            toastr.info('다른 채팅에 붙어 있던 이름은 그 채팅을 열 때 못 찾으면 기본 설정을 써요. 그 채팅에서 다시 붙여 주세요.', APP_NAME, { timeOut: 6000 });
        } else if (act === 'export' && name) {
            downloadFile(`elephant-settings-${fileSafe(name)}.json`, JSON.stringify({ type: 'elephant-settings-bundle', version: 1, name, values: s.bundles[name].values }, null, 2));
            return;
        } else if (act === 'delete' && name) {
            if (!await lmConfirm('묶음 지우기', `"${name}" 묶음을 지울까요? 이 묶음을 쓰던 채팅은 기본 설정으로 돌아가요.`)) return;
            if (s.activeBundle === name) {
                // Leaving it: go back to the plain settings first.
                if (s.bundleBase) Object.assign(s, cleanBundleValues(s.bundleBase));
                s.bundleBase = null;
                s.activeBundle = '';
                refreshSettingsInputs();
            }
            delete s.bundles[name];
            for (const [k, v] of Object.entries(s.bundleByChar)) if (v === name) delete s.bundleByChar[k];
            if (c.chatMetadata?.[BUNDLE_META_KEY] === name) { delete c.chatMetadata[BUNDLE_META_KEY]; await c.saveMetadata(); }
            c.saveSettingsDebounced();
            afterBundleChange();
        } else return;
        render();
    });
    await new c.Popup(root, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, allowVerticalScrolling: true, leftAlign: true }).show();
}

// The tag fields only matter while "추론 태그 안 내용도 요약에 넣기" is on.
function syncThoughtFields(root = document.getElementById('lm_settings')) {
    const box = root?.querySelector('#lm_thought_tags');
    if (!box) return;
    const s = getSettings();
    box.classList.toggle('lm-relay-off', !s.summaryThoughts);
    const warn = box.querySelector('#lm_thought_warn');
    if (warn) warn.hidden = !s.summaryThoughts || !!thoughtTags();
}

// The relay's three fields only matter when that source is chosen (a settings search still finds them).
function syncRelayFields(root = document.getElementById('lm_settings')) {
    const off = getSettings().embedSource !== 'vertex_relay';
    root?.querySelectorAll('[data-lm-setting="relayUrl"], [data-lm-setting="relayKey"], [data-lm-setting="relayGoogleKey"]')
        .forEach(el => el.closest('.lm-field')?.classList.toggle('lm-relay-off', off));
    root?.querySelector('#lm_btn_relay_profile')?.closest('.lm-inline-action')?.classList.toggle('lm-relay-off', off);
}

// Options that do nothing while their parent switch is off: dimmed and locked, not hidden (v2.7.8).
const SETTING_PARENTS = {
    checkCharacter: 'checkContradictions',
    checkDoubleCheck: 'checkContradictions',
    checkContextTokens: 'checkContradictions',
    autoCompressAt: 'autoCompress',
    liveEvery: 'liveStateUpdate',
    liveStateUndo: 'liveStateUpdate',
    lockerInject: 'lockerEnabled',
};

function syncDependentFields(root = document.getElementById('lm_settings')) {
    if (!root) return;
    const s = getSettings();
    for (const [key, parent] of Object.entries(SETTING_PARENTS)) {
        const el = root.querySelector(`[data-lm-setting="${key}"]`);
        if (!el) continue;
        const off = !s[parent];
        el.disabled = off;
        el.closest('.lm-field')?.classList.toggle('lm-dep-off', off);
    }
}

function bindSettings(root) {
    const s = getSettings();
    const { saveSettingsDebounced } = ctx();
    root.querySelectorAll('[data-lm-setting]').forEach(el => {
        const key = el.dataset.lmSetting;
        if (el.type === 'checkbox') el.checked = !!s[key];
        else el.value = s[key];
        el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => {
            if (el.type === 'checkbox') s[key] = el.checked;
            else if (el.type === 'number') {
                const min = Number(el.min);
                const max = Number(el.max);
                s[key] = clampInt(el.value, min, max, defaultSettings[key]);
            } else s[key] = el.value;
            saveSettingsDebounced();
            refreshInjection();
            updateStatus();
            if (key === 'language') suggestAlignLanguage();
            if (key === 'perTaskModels') syncTaskModels(root);
            if (key === 'webFont') loadFont();
            if (key === 'quickButton' || key === 'enabled') addQuickButton();
            if (key === 'bgCompress') closeQuickMenu();
            if (key === 'doneNotify' && el.checked) {
                askNotifyPermission().then(r => {
                    if (r === 'granted') toastr.success('알림을 허용했어요. 다른 앱에 있을 때 작업이 끝나면 알려 줄게요.', APP_NAME);
                    else toastr.info(r === 'unsupported' ? '이 브라우저는 알림을 지원하지 않아요. 진동만 지원하면 진동으로 알려요.' : '알림이 허용되지 않았어요. 브라우저 사이트 설정에서 알림을 허용하면 알림이 와요. 그 전엔 진동만 해요.', APP_NAME, { timeOut: 9000 });
                }).catch(() => {});
            }
            if (key === 'embedSource') syncRelayFields(root);
            if (key === 'summaryThoughts' || key === 'thoughtOpen' || key === 'thoughtClose') syncThoughtFields(root);
            if (Object.values(SETTING_PARENTS).includes(key)) syncDependentFields(root);
        });
        if (el.type === 'number') {
            el.addEventListener('blur', () => { el.value = s[key]; });
        }
    });
    syncRelayFields(root);
    syncThoughtFields(root);
    syncDependentFields(root);
    bindSettingsSearch(root);
    const showAll = root.querySelector('#lm_showall');
    if (showAll) {
        showAll.checked = !!s.uiShowAll;
        showAll.addEventListener('change', () => {
            s.uiShowAll = showAll.checked;
            saveSettingsDebounced();
            applySimpleView(root);
        });
    }
    const fold = root.querySelector('#lm_fold');
    fold.open = !!s.uiSettingsOpen;
    fold.addEventListener('toggle', () => {
        s.uiSettingsOpen = fold.open;
        saveSettingsDebounced();
    });
    root.querySelectorAll('.lm-reset-pane').forEach(btn => {
        btn.addEventListener('click', async () => {
            const pane = btn.closest('.lm-pane');
            const ok = await lmConfirm('기본값으로 되돌리기', '이 탭의 설정을 처음 값으로 되돌릴까요?');
            if (!ok) return;
            pane.querySelectorAll('[data-lm-setting]').forEach(el => {
                const key = el.dataset.lmSetting;
                s[key] = defaultSettings[key];
                if (el.type === 'checkbox') el.checked = !!s[key];
                else el.value = s[key];
            });
            saveSettingsDebounced();
            refreshInjection();
            updateStatus();
            toastr.success('이 탭을 기본값으로 되돌렸어요.');
        });
    });
    root.querySelectorAll('.lm-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            const name = tab.dataset.lmTab;
            root.querySelectorAll('.lm-tab').forEach(t => t.classList.toggle('active', t === tab));
            root.querySelectorAll('.lm-pane').forEach(p => p.classList.toggle('active', p.dataset.lmPane === name));
        });
    });
    const profile = root.querySelector('#lm_profile');
    profile.addEventListener('focus', () => {
        profile.innerHTML = profileOptions(s.profileId);
    });
    profile.addEventListener('change', () => {
        s.profileId = profile.value;
        saveSettingsDebounced();
    });
    root.querySelectorAll('select[data-lm-task]').forEach(sel => {
        sel.addEventListener('focus', () => { sel.innerHTML = taskModelOptions(s.taskProfiles?.[sel.dataset.lmTask] || ''); });
        sel.addEventListener('change', () => {
            s.taskProfiles = { ...(s.taskProfiles || {}), [sel.dataset.lmTask]: sel.value };
            saveSettingsDebounced();
        });
    });
    syncTaskModels(root);
    const mute = root.querySelector('#lm_recall_mute');
    mute?.addEventListener('change', () => {
        const memory = getMemory(true);
        if (!memory) return toastr.info('채팅을 먼저 열어 주세요.');
        memory.recallMute = mute.value.trim();
        ctx().saveMetadataDebounced?.();
        const n = recallMuteWords(memory).length;
        toastr.info(n ? `이 채팅에서는 ${recallMuteWords(memory).map(w => `"${w}"`).join(', ')} 중 하나라도 들어간 장면을 회상하지 않아요.` : '회상하지 않을 말을 비웠어요.', APP_NAME);
    });
    syncRecallMute();
    const fallback = root.querySelector('#lm_fallback');
    fallback.addEventListener('focus', () => {
        fallback.innerHTML = profileOptions(s.fallbackProfileId, '사용 안 함');
    });
    fallback.addEventListener('change', () => {
        s.fallbackProfileId = fallback.value;
        saveSettingsDebounced();
        if (fallback.value && fallback.value === s.profileId) toastr.info('요약 모델과 같은 프로필이에요. 다른 회사 모델을 고르면 효과가 있어요.');
    });
    root.querySelector('#lm_btn_compress').addEventListener('click', () => runCompress({ all: false }));
    root.querySelector('#lm_status')?.addEventListener('click', (e) => { if (e.target.closest('.lm-fill-gap-status')) runFillGaps(); else if (e.target.closest('.lm-stale-all')) resummarizeAllStale(); });
    root.querySelector('#lm_btn_all').addEventListener('click', () => runCompress({ all: true }));
    root.querySelector('#lm_btn_compact').addEventListener('click', () => runCompact());
    root.querySelector('#lm_btn_manager').addEventListener('click', () => openManager());
    root.querySelector('#lm_btn_undo').addEventListener('click', () => runUndo());
    root.querySelector('#lm_btn_unhide')?.addEventListener('click', () => runUnhideAll());
    root.querySelector('#lm_bundle_open')?.addEventListener('click', () => openBundles());
    renderBundleBar();
    root.querySelector('#lm_btn_stop').addEventListener('click', () => runStop());
    root.querySelector('#lm_btn_reindex').addEventListener('click', () => syncVectors({ notify: true, full: true }));
    root.querySelector('#lm_btn_ask').addEventListener('click', () => openAsk());
    root.querySelector('#lm_btn_log').addEventListener('click', () => openActivityLog());
    root.querySelector('#lm_btn_peek').addEventListener('click', () => openPeek());
    root.querySelectorAll('.lm-macro').forEach(btn => btn.addEventListener('click', async () => {
        const text = btn.dataset.macro;
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            const area = document.createElement('textarea');
            area.value = text;
            document.body.appendChild(area);
            area.select();
            try { document.execCommand('copy'); } catch { /* shown below anyway */ }
            area.remove();
        }
        toastr.info(`${text} 를 복사했어요. 프리셋에 붙여 넣어 주세요.`, APP_NAME);
    }));
    root.querySelector('#lm_live').addEventListener('change', (event) => {
        const box = event.target.closest('[data-lm-live-toggle]');
        if (!box) return;
        if (box.dataset.lmLiveToggle === 'autoIndex') setAutoIndex(box.checked);
        else setAutoCompress(box.checked);
    });
    root.querySelector('#lm_live').addEventListener('click', (event) => {
        if (event.target.closest('[data-lm-embed-test]')) testEmbedding();
        if (event.target.closest('[data-lm-bg-stop]')) stopBackgroundCompress();
    });
    root.querySelector('#lm_btn_embed_test').addEventListener('click', () => testEmbedding());
    root.querySelector('#lm_btn_google_recall')?.addEventListener('click', () => enableGoogleRecall());
    root.querySelector('#lm_btn_relay_profile')?.addEventListener('click', () => importRelayFromProfile());
    renderLoreList();
    root.querySelector('#lm_fold').addEventListener('toggle', renderLoreList);
    root.querySelector('#lm_lore_list').addEventListener('change', (event) => {
        const box = event.target.closest('input[data-lore]');
        if (!box) return;
        const set = new Set(s.loreBooks || []);
        if (box.checked) set.add(box.dataset.lore);
        else set.delete(box.dataset.lore);
        s.loreBooks = [...set];
        saveSettingsDebounced();
        loreCache.key = '';
    });
    const presetSelect = root.querySelector('[data-lm-setting="injectPreset"]');
    presetSelect.addEventListener('change', () => {
        root.querySelector('#lm_preset_desc').textContent = INJECT_PRESETS[presetSelect.value]?.desc || '';
    });
    root.querySelector('#lm_apply_preset').addEventListener('click', () => applyPreset(presetSelect.value));
    root.querySelector('#lm_btn_search').addEventListener('click', () => openSearchTest());
    root.querySelector('#lm_btn_test').addEventListener('click', () => testConnection());
    root.querySelector('#lm_btn_formtest')?.addEventListener('click', () => runFormTest());
    root.querySelector('#lm_chat_on')?.addEventListener('change', async (e) => {
        try { await setChatOff(!e.target.checked); } catch (err) { reportError('이 채팅의 설정을 저장하지 못했어요', err); }
        syncChatSwitch();
    });
    root.querySelector('#lm_setup_open')?.addEventListener('click', () => openSetupWizard());
    root.querySelector('#lm_setup_recommended')?.addEventListener('click', () => applyRecommended({ ask: false }));
    root.querySelector('#lm_setup_reco_again')?.addEventListener('click', () => applyRecommended({ ask: true }));
    root.querySelector('#lm_setup_again')?.addEventListener('click', () => openSetupWizard());
    root.querySelector('#lm_setup_skip')?.addEventListener('click', () => {
        s.setupDone = true;
        saveSettingsDebounced();
        root.querySelector('#lm_setup_banner')?.setAttribute('hidden', '');
    });
    root.querySelector('#lm_btn_qrsort')?.addEventListener('click', () => openQrSorter());
    root.querySelector('#lm_btn_status')?.addEventListener('click', () => openStatusHistory());
    root.querySelector('#lm_btn_status_detect')?.addEventListener('click', () => openStatusDetect());
    root.querySelector('#lm_btn_repeat')?.addEventListener('click', () => openRepeatFinder());
    renderPromptEditors(root);
    let pickedStyle = s.promptStyle || 'default';
    renderStyleList(root, pickedStyle);
    root.querySelector('#lm_style_list').addEventListener('click', (event) => {
        const card = event.target.closest('[data-style]');
        if (!card) return;
        pickedStyle = card.dataset.style;
        renderStyleList(root, pickedStyle);
    });
    root.querySelector('#lm_style_apply').addEventListener('click', async () => {
        const style = allStyles()[pickedStyle];
        if (!style) return;
        const edited = editedSinceStyle();
        const changes = styleSettingsText(style);
        const msg = [
            `"${style.label}" 방식을 적용할까요?`,
            edited ? `지금 직접 고쳐 둔 프롬프트 ${edited}개는 이 방식의 문구로 바뀌어요. 남겨 두고 싶으면 먼저 "내 방식으로 저장"을 눌러 주세요.` : '',
            changes ? `함께 바뀌는 설정: ${changes}` : '',
        ].filter(Boolean).join('\n\n');
        if ((edited || changes || pickedStyle !== s.promptStyle) && !await lmConfirm('지시문 방식', msg)) return;
        applyPromptStyle(pickedStyle);
        renderPromptEditors(root);
        renderStyleList(root, pickedStyle);
        logActivity('model', `지시문 방식: ${style.label}`);
        toastr.success(`"${style.label}" 방식을 적용했어요. 다음 압축부터 이 지시문으로 요약해요.`, APP_NAME);
    });
    root.querySelector('#lm_style_save').addEventListener('click', async () => {
        const label = await lmInput('내 방식으로 저장', '지금 프롬프트 탭의 지시문을 이름을 붙여 저장해요. 언제든 다시 고를 수 있어요.', '');
        if (!label || !String(label).trim()) return;
        pickedStyle = saveCurrentAsStyle(String(label).trim());
        renderStyleList(root, pickedStyle);
        renderPromptEditors(root);
        toastr.success(`"${String(label).trim()}"(으)로 저장했어요.`, APP_NAME);
    });
    root.querySelector('#lm_style_export').addEventListener('click', () => exportStyle(pickedStyle));
    const styleFile = root.querySelector('#lm_style_file');
    root.querySelector('#lm_style_import').addEventListener('click', () => styleFile.click());
    root.querySelector('#lm_style_compare').addEventListener('click', () => compareStyles());
    styleFile.addEventListener('change', async () => {
        const file = styleFile.files?.[0];
        styleFile.value = '';
        if (!file) return;
        try {
            pickedStyle = importStyle(await file.text());
            renderStyleList(root, pickedStyle);
            toastr.success('지시문 방식을 가져왔어요. "이 방식 적용"을 눌러 쓰세요.', APP_NAME);
        } catch (err) {
            toastr.error(esc(err.message), '가져오기 실패');
        }
    });
    root.querySelector('#lm_style_delete').addEventListener('click', async () => {
        const style = allStyles()[pickedStyle];
        if (!style?.mine) return;
        if (!await lmConfirm('삭제', `"${style.label}" 방식을 지울까요? 지금 쓰는 프롬프트는 그대로 남아요.`)) return;
        deleteUserStyle(pickedStyle);
        pickedStyle = s.promptStyle || 'default';
        renderStyleList(root, pickedStyle);
    });
    root.querySelector('#lm_prompt_list').addEventListener('input', (event) => {
        const area = event.target.closest('textarea[data-prompt-key]');
        if (!area) return;
        setPromptOverride(area.dataset.promptKey, area.value);
        const item = area.closest('.lm-prompt-item');
        const st = promptState(area.dataset.promptKey);
        item.classList.toggle('lm-modified', st === 'edited');
        item.classList.toggle('lm-styled', st === 'style');
        renderStyleList(root);
    });
    root.querySelector('#lm_prompt_list').addEventListener('click', async (event) => {
        const btn = event.target.closest('[data-prompt-reset]');
        if (!btn) return;
        const key = btn.dataset.promptReset;
        const styleText = (allStyles()[s.promptStyle]?.prompts || {})[key] || '';
        if (!await lmConfirm('원래대로', `"${PROMPT_DEFS[key].label}"을(를) ${styleText ? '지금 지시문 방식의 문구로' : '처음 기본값으로'} 되돌릴까요?`)) return;
        setPromptOverride(key, styleText);
        renderPromptEditors(root);
        renderStyleList(root);
    });
    root.querySelector('#lm_prompt_reset_all').addEventListener('click', async () => {
        if (!await lmConfirm('프롬프트 전부 원래대로', '고친 프롬프트와 덧붙이는 문구를 모두 처음 기본값으로 되돌릴까요?')) return;
        s.prompts = {};
        s.promptStyle = 'default';
        for (const key of ['extraRules', 'promptSystemPrefix', 'promptUserPrefix', 'promptUserSuffix', 'promptPrefill']) s[key] = '';
        saveSettingsDebounced();
        syncSettingInputs();
        renderPromptEditors(root);
        renderStyleList(root, 'default');
        refreshInjection();
        toastr.success('프롬프트를 모두 원래대로 되돌렸어요.');
    });
    root.querySelector('#lm_prompt_peek').addEventListener('click', () => openPromptPeek());
}

function renderLoreList() {
    const el = document.getElementById('lm_lore_list');
    if (!el) return;
    const s = getSettings();
    let names = [];
    try {
        names = ctx().getWorldInfoNames?.() || [];
    } catch {
        names = [];
    }
    const auto = new Set(loreBookNames());
    if (!names.length) {
        el.innerHTML = '<span class="lm-hint">로어북이 없어요.</span>';
        return;
    }
    el.innerHTML = names.map(n => {
        const picked = (s.loreBooks || []).includes(n);
        const isAuto = auto.has(n) && !picked;
        return `<label class="lm-lore-chip ${picked ? 'on' : ''}"><input type="checkbox" data-lore="${esc(n)}" ${picked ? 'checked' : ''}><span>${esc(n)}</span>${isAuto ? '<em>자동</em>' : ''}</label>`;
    }).join('');
}

function setBusyUI(isBusy) {
    // v2.8.32: every job ends here. A reply that came meanwhile is looked at now; after most jobs
    // (wiki, memory check, clean-up) it used to be left out.
    if (!isBusy) runPendingTurn();
    const root = document.getElementById('lm_settings');
    if (!root) return;
    root.classList.toggle('lm-busy', isBusy);
    root.querySelectorAll('.lm-btn, .lm-quickbtn').forEach(btn => {
        if (['lm_btn_stop', 'lm_btn_manager', 'lm_btn_search', 'lm_btn_ask', 'lm_btn_embed_test'].includes(btn.id)) return;
        btn.disabled = isBusy;
        btn.classList.toggle('lm-disabled', isBusy);
    });
}

function setProgress(text, { toast = true } = {}) {
    activity.progress = text || '';
    const el = document.getElementById('lm_progress');
    if (el) {
        el.textContent = text;
        el.classList.toggle('active', !!text);
    }
    if (toast || !text) jobToast(text);
    keepAwake(!!text);
    renderLive();
}

