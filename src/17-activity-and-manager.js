// ---------------------------------------------------------------- activity: shows what is actually running

const activity = { log: [], last: {}, job: null, progress: '' };
const ACT_LABELS = {
    inject: '답변 생성', recall: '회상', index: '색인', compress: '압축', auto: '자동 압축', check: '답변 점검',
    compact: '정리', model: '요약 모델', forget: '삭제 반영', wiki: '위키', ask: '질문', error: '오류', recap: '지난 이야기', manager: '기억장',
};

function logActivity(kind, text, level = 'ok') {
    let chatId = null;
    try {
        chatId = hasChat() ? ctx().getCurrentChatId() : null;
    } catch {
        chatId = null;
    }
    const entry = { t: Date.now(), kind, text: String(text), level, chatId };
    activity.log.unshift(entry);
    if (activity.log.length > 300) activity.log.length = 300;
    activity.last[kind] = entry;
    renderLive();
}

function timeAgo(t) {
    const sec = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (sec < 10) return '방금';
    if (sec < 60) return `${sec}초 전`;
    if (sec < 3600) return `${Math.floor(sec / 60)}분 전`;
    if (sec < 86400) return `${Math.floor(sec / 3600)}시간 전`;
    return new Date(t).toLocaleDateString();
}

// Long jobs show ST's own stoppable loader toast, so progress is visible even with the panel closed.
function jobToast(text) {
    if (!text) {
        if (activity.job) {
            try {
                activity.job.hide();
            } catch { /* already gone */ }
            activity.job = null;
        }
        return;
    }
    const loader = ctx().loader;
    if (!loader?.show) return;
    if (!activity.job) {
        try {
            activity.job = loader.show({
                blocking: false,
                toastMode: 'stoppable',
                slug: 'lm-job',
                title: APP_NAME,
                message: text,
                onStop: () => {
                    activity.job = null;
                    runStop();
                },
            });
        } catch {
            activity.job = null;
        }
        return;
    }
    const el = document.querySelector('.action-loader-toast[data-slug="lm-job"] .action-loader-message');
    if (el) el.textContent = text;
}

const corpusCountCache = { key: '', count: 0 };

// The status panel only needs a number; building the real corpus strips every message.
function estimateCorpusSize(memory) {
    const s = getSettings();
    const { chat } = ctx();
    const rawEnd = s.indexAllMessages ? chat.length - 1 - s.keepRecent : Math.min(memory.cursor, chat.length - 1);
    let raw = 0;
    if ((s.indexAllMessages || s.indexRawMessages) && rawEnd >= 0) {
        for (let i = 0; i <= rawEnd; i++) {
            const m = chat[i];
            if (m && !m.extra?.isSmallSys && !isQrMessage(m) && String(m.mes ?? '').length >= 8 && (s.indexAllMessages || m.is_system || isSummarizable(m))) raw++;
        }
    }
    return (memory.events?.length || 0) + (memory.archive?.length || 0) + Math.ceil(raw / Math.max(1, s.rawChunkMessages));
}

function corpusCount(memory) {
    const key = `${ctx().getCurrentChatId()}|${ctx().chat.length}|${memory.cursor}|${memory.events.length}|${memory.archive.length}|${getSettings().indexAllMessages}`;
    if (corpusCountCache.key !== key) {
        corpusCountCache.key = key;
        corpusCountCache.count = estimateCorpusSize(memory);
    }
    return corpusCountCache.count;
}

function liveRow(state, label, detail, when = null, toggleKey = null) {
    const toggle = toggleKey
        ? `<label class="lm-switch" title="켜기/끄기"><input type="checkbox" data-lm-live-toggle="${toggleKey}" ${getSettings()[toggleKey] ? 'checked' : ''} aria-label="${label}"><span class="lm-switch-track" aria-hidden="true"></span></label>`
        : '';
    return `<div class="lm-live-row lm-live-${state}">
      <i class="lm-dot" aria-hidden="true"></i>
      <span class="lm-live-label">${label}</span>
      <span class="lm-live-detail">${detail}${when ? ` <span class="lm-live-time">· ${timeAgo(when)}</span>` : ''}</span>
      ${toggle}
    </div>`;
}

function renderLive() {
    const el = document.getElementById('lm_live');
    if (!el) return;
    if (!hasChat()) {
        el.innerHTML = '<div class="lm-hint">채팅을 열면 무엇이 작동 중인지 보여줘요.</div>';
        return;
    }
    const s = getSettings();
    const memory = getMemory(false);
    const rows = [];

    if (bgJob?.state === 'running' || bgJob?.state === 'stopping') {
        const here = bgJob.ref.chatId === ctx().getCurrentChatId();
        const waiting = bgQueue.length ? ` · 다음 차례 ${bgQueue.map(q => esc(q.label)).join(', ')}` : '';
        rows.push(liveRow('busy', '백그라운드 압축', `${esc(bgJob.label)}${here ? ' (이 채팅)' : ''} · ${esc(bgJob.progress || '준비 중')}${waiting}${bgJob.state === 'stopping' ? ' · 멈추는 중' : ` <button type="button" class="lm-link-btn lm-live-fix" data-lm-bg-stop>${icon('stop')}중지</button>`}<span class="lm-live-sub">다른 채팅에서 대화해도 계속돼요. 끝난 구간은 바로 그 채팅에 저장돼요</span>`));
    } else if (bgWaitingTab && bgQueue.length) {
        rows.push(liveRow('busy', '백그라운드 압축', `다른 탭에서 압축하고 있어서 기다려요${bgWaitingTab.label ? ` (${esc(bgWaitingTab.label)})` : ''} · 다음 차례 ${bgQueue.map(q => esc(q.label)).join(', ')}<span class="lm-live-sub">같은 채팅을 두 번 요약하지 않도록 한 탭씩 해요</span>`));
    } else if (bgNotice && Date.now() - bgNotice.at < 6 * 3600 * 1000) {
        rows.push(liveRow(bgNotice.level === 'err' ? 'err' : bgNotice.level === 'warn' ? 'warn' : 'on', '백그라운드 압축', `${esc(bgNotice.label)} · ${esc(bgNotice.text)}`, bgNotice.at));
    }

    const tokens = memory ? estTokens(buildMemoryText(memory)) : 0;
    const inj = activity.last.inject;
    if (SAFE_MODE) rows.push(liveRow('off', '기억 주입', '안전 모드라 쉬어요 · AI에게 아무것도 보내지 않아요'));
    else if (!s.enabled) rows.push(liveRow('off', '기억 주입', '꺼짐 · AI에게 아무것도 보내지 않아요'));
    else if (chatOff()) rows.push(liveRow('off', '기억 주입', '이 채팅에서는 꺼 둠 · AI에게 아무것도 보내지 않아요'));
    else if (!tokens) rows.push(liveRow('idle', '기억 주입', '아직 보낼 기억이 없어요. 압축을 눌러 시작하세요'));
    else rows.push(liveRow('on', '기억 주입', inj ? esc(inj.text) : `답변마다 약 ${tokens.toLocaleString()}토큰을 넣어요`, inj?.t));

    const indexAll = s.indexAllMessages;
    const scope = indexAll ? '숨긴 메시지 포함 전체' : '요약된 부분만';
    const count = memory ? corpusCount(memory) : 0;
    if (SAFE_MODE) {
        rows.push(liveRow('off', '회상', '안전 모드라 쉬어요'));
    } else if (chatOff()) {
        rows.push(liveRow('off', '회상', '이 채팅에서는 쉬어요'));
    } else if (!s.recallEnabled) {
        rows.push(liveRow('off', '회상', '꺼짐'));
    } else {
        const rc = activity.last.recall;
        rows.push(liveRow(rc?.level === 'err' ? 'err' : 'on', '회상', rc ? esc(rc.text) : '다음 답변 때 관련된 과거를 찾아요', rc?.t));
        const ix = activity.last.index;
        const autoNote = s.autoIndex ? '' : ' · 자동 색인 꺼짐';
        if (syncing) rows.push(liveRow('busy', '색인', `맞추는 중 · ${scope}`, null, 'autoIndex'));
        else if (s.vectorEnabled && !s.autoIndex && !(syncState.error && syncState.chatId === ctx().getCurrentChatId())) {
            rows.push(liveRow('off', '색인', syncState.chatId === ctx().getCurrentChatId()
                ? `자동 색인 꺼짐 · 벡터 ${syncState.indexed.toLocaleString()}개로 검색 중`
                : `자동 색인 꺼짐 · 회상 탭의 전체 색인 버튼으로 색인해요`, ix?.t, 'autoIndex'));
        }
        else if (!s.vectorEnabled) rows.push(liveRow('on', '색인', `키워드 검색 ${count.toLocaleString()}개 · ${scope}`));
        else if (localEmbedBlock()) rows.push(liveRow('off', '색인', `키워드 검색 ${count.toLocaleString()}개 · ${scope}<span class="lm-live-sub">${esc(LOCAL_BLOCK_TEXT[localEmbedBlock()])}</span>`));
        else if (syncState.error && syncState.chatId === ctx().getCurrentChatId()) {
            const wait = vectorCooling() ? ` · ${Math.max(1, Math.round((vectorHealth.coolUntil - Date.now()) / 60000))}분 뒤 다시 시도` : '';
            rows.push(liveRow('err', '색인', `벡터 오류 · 키워드 검색으로 대체 중${s.autoIndex ? wait : autoNote}<span class="lm-live-sub">${esc(syncState.error)}</span><button type="button" class="lm-link-btn lm-live-fix" data-lm-embed-test>${icon('plug')}임베딩 테스트</button>`, null, 'autoIndex'));
        }
        else if (syncState.chatId !== ctx().getCurrentChatId()) rows.push(liveRow('idle', '색인', `확인 전 · 대상 ${count.toLocaleString()}개 · ${scope}`, null, 'autoIndex'));
        else rows.push(liveRow('on', '색인', `벡터 ${syncState.indexed.toLocaleString()}개 · ${scope}`, ix?.t, 'autoIndex'));
    }

    const pending = unsummarizedRange().count;
    if (SAFE_MODE) rows.push(liveRow('off', '자동 압축', `안전 모드라 쉬어요 · 미요약 ${pending.toLocaleString()}개`, null, 'autoCompress'));
    else if (chatOff()) rows.push(liveRow('off', '자동 압축', `이 채팅에서는 쉬어요 · 미요약 ${pending.toLocaleString()}개`));
    else if (!s.autoCompress) rows.push(liveRow('off', '자동 압축', `꺼짐 · 미요약 ${pending.toLocaleString()}개`, null, 'autoCompress'));
    else {
        const au = activity.last.auto;
        rows.push(liveRow('on', '자동 압축', `미요약 ${pending.toLocaleString()} / ${s.autoCompressAt.toLocaleString()}${au ? ` · 최근 ${esc(au.text)}` : ''}`, au?.t, 'autoCompress'));
    }

    const liveMem = hasChat() ? getMemory(false) : null;
    if (liveMem && s.anchorEnabled && liveMem.cursor >= 0) {
        const st = staleness(liveMem);
        if (st.stale && st.newer > (Number(s.keepRecent) || 0) + 20) rows.push(liveRow('idle', '현재 상태', `기억은 #${st.at}까지 · 그 뒤 ${st.newer}개는 최근 대화를 따라가요<span class="lm-live-sub">AI가 옛 장면으로 돌아가지 않게 리마인더에서 장면·감정은 빼고 보내요. 압축하면 다시 들어가요</span>`));
    }

    // The scene memo only starts once something has been summarized (it updates the memory).
    const memoWaits = s.liveStateUpdate && !(liveMem && liveMem.cursor >= 0);
    const checks = [s.checkContradictions && '모순 검사', s.checkContradictions && s.voiceEnabled && s.checkCharacter && '캐해 검사', s.liveStateUpdate && !memoWaits && `자동 메모(${Math.max(1, Number(s.liveEvery) || 1)}답변마다)`].filter(Boolean);
    if (chatOff()) rows.push(liveRow('off', '답변 점검', '이 채팅에서는 쉬어요'));
    else if (!checks.length && memoWaits) rows.push(liveRow('idle', '답변 점검', `자동 메모는 첫 압축 뒤부터 답변 ${Math.max(1, Number(s.liveEvery) || 1)}개마다 적어요`));
    else if (!checks.length) rows.push(liveRow('off', '답변 점검', '꺼짐'));
    else {
        const ck = activity.last.check;
        const state = turnBusy ? 'busy' : ck?.level === 'warn' ? 'warn' : ck?.level === 'err' ? 'err' : 'on';
        rows.push(liveRow(state, '답변 점검', turnBusy ? `${checks.join(' · ')} 하는 중` : ck ? esc(ck.text) : `${checks.join(' · ')} · 다음 답변 후 실행`, turnBusy ? null : ck?.t));
    }

    const err = activity.last.error;
    if (err && Date.now() - err.t < 10 * 60 * 1000) rows.push(liveRow('err', '최근 오류', esc(err.text), err.t));
    el.innerHTML = rows.join('');
}

async function openActivityLog() {
    const c = ctx();
    const chatId = hasChat() ? c.getCurrentChatId() : null;
    const list = activity.log.filter(e => !e.chatId || e.chatId === chatId);
    const body = list.length
        ? list.map(e => `<li class="lm-log-item lm-live-${e.level === 'ok' ? 'on' : e.level}">
            <i class="lm-dot" aria-hidden="true"></i>
            <span class="lm-log-kind">${esc(ACT_LABELS[e.kind] || e.kind)}</span>
            <span class="lm-log-text">${esc(e.text)}</span>
            <time class="lm-log-time" title="${esc(new Date(e.t).toLocaleString())}">${new Date(e.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
          </li>`).join('')
        : '<li class="lm-empty">아직 기록이 없어요. 답변을 생성하거나 압축하면 여기에 남아요.</li>';
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="lm-root lm-manager"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>활동 기록</h3></div>
      <h4 class="lm-subhead">기억 작업에 쓴 양</h4>
      <div class="lm-usage-slot">${usageHtml(getMemory(false))}</div>
      <h4 class="lm-subhead">이번 접속에서 한 일</h4>
      <p class="lm-hint lm-pane-intro">이번 접속 동안 이 채팅에서 코끼리가 한 일이에요. 새로고침하면 비워져요.</p>
      <ul class="lm-log">${body}</ul></div>`;
    applyThemeMode(wrap.firstElementChild);
    wrap.addEventListener('click', async (event) => {
        if (!event.target.closest('#lm_usage_reset')) return;
        const memory = getMemory(false);
        if (!memory?.usage) return;
        memory.usage = null;
        await ctx().saveMetadata();
        wrap.querySelector('.lm-usage-slot').innerHTML = usageHtml(memory);
    });
    await new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, allowVerticalScrolling: true, leftAlign: true }).show();
}

// 'style' = text from the chosen style, 'edited' = changed by the user, '' = plain default.
function promptState(key) {
    const s = getSettings();
    const mine = (s.prompts?.[key] || '').trim();
    const styleText = ((allStyles()[s.promptStyle]?.prompts || {})[key] || '').trim();
    if (!mine) return styleText ? 'edited' : '';
    if (styleText && mine === styleText) return 'style';
    return 'edited';
}

function renderStyleList(root, picked = null) {
    const host = root.querySelector('#lm_style_list');
    if (!host) return;
    const s = getSettings();
    const current = s.promptStyle || 'default';
    const sel = (picked && allStyles()[picked]) ? picked : (allStyles()[host.dataset.picked] ? host.dataset.picked : current);
    host.dataset.picked = sel;
    const edited = editedSinceStyle();
    host.innerHTML = Object.entries(allStyles()).map(([id, st]) => {
        const extra = styleSettingsText(st);
        const inUse = id === current;
        return `<button type="button" class="lm-style-card ${id === sel ? 'picked' : ''} ${inUse ? 'in-use' : ''}" data-style="${esc(id)}" role="radio" aria-checked="${id === sel}">
          <span class="lm-style-name">${esc(st.label)}${st.mine ? '<em>내 방식</em>' : ''}${inUse ? `<em class="use">사용 중${edited ? `, 고친 칸 ${edited}개` : ''}</em>` : ''}</span>
          <span class="lm-style-desc">${esc(st.desc || '')}</span>
          ${extra ? `<span class="lm-style-extra">함께 바뀜: ${esc(extra)}</span>` : ''}
        </button>`;
    }).join('');
    const del = root.querySelector('#lm_style_delete');
    if (del) del.hidden = !allStyles()[sel]?.mine;
}

function setPromptOverride(key, value) {
    const s = getSettings();
    s.prompts = s.prompts || {};
    // Text identical to the default is stored as "default", so later default updates still apply.
    if (!value.trim() || value.trim() === PROMPT_DEFS[key].text.trim()) delete s.prompts[key];
    else s.prompts[key] = value;
    ctx().saveSettingsDebounced();
    if (key === 'header') refreshInjection();
}

function renderPromptEditors(root) {
    const host = root.querySelector('#lm_prompt_list');
    if (!host) return;
    const open = new Set([...host.querySelectorAll('.lm-prompt-item[open]')].map(d => d.dataset.promptKey));
    host.innerHTML = Object.entries(PROMPT_DEFS).map(([key, def]) => `
      <details class="lm-prompt-item ${promptState(key) === 'edited' ? 'lm-modified' : ''} ${promptState(key) === 'style' ? 'lm-styled' : ''}" data-prompt-key="${key}" ${open.has(key) ? 'open' : ''}>
        <summary><span class="lm-prompt-name">${esc(def.label)}</span><span class="lm-prompt-mod">수정됨</span><span class="lm-prompt-style">방식</span><span class="lm-fold-chev">${icon('chevron')}</span></summary>
        <p class="lm-hint">${esc(def.hint)}</p>
        <textarea class="text_pole lm-textarea lm-prompt-area" data-prompt-key="${key}" rows="${Math.min(14, Math.max(3, Math.ceil(promptTemplate(key).length / 70)))}" spellcheck="false"></textarea>
        <div class="lm-inline-action"><button type="button" class="lm-chipbtn" data-prompt-reset="${key}">${icon('rotate')}<span>원래대로</span></button></div>
      </details>`).join('');
    host.querySelectorAll('textarea[data-prompt-key]').forEach(area => { area.value = promptTemplate(area.dataset.promptKey); });
}

async function openPromptPeek() {
    const c = ctx();
    const s = getSettings();
    const memory = hasChat() ? getMemory(true) : null;
    const wrapSys = (t) => [fillPlaceholders(s.promptSystemPrefix).trim(), t].filter(Boolean).join('\n\n');
    const wrapUser = (t) => [fillPlaceholders(s.promptUserPrefix).trim(), t, fillPlaceholders(s.promptUserSuffix).trim()].filter(Boolean).join('\n\n');
    let user = '(채팅을 열면 실제 내용으로 보여줘요)';
    if (memory) {
        const { start, end } = unsummarizedRange();
        const batch = planBatches(Math.max(0, start), Math.max(start, end), { includeHidden: true })[0];
        const sample = batch ? { ...batch, lines: batch.lines.slice(0, 6).concat(batch.lines.length > 6 ? [`… (${batch.lines.length - 6}개 메시지 더)`] : []) } : null;
        user = sample ? summaryUserPrompt(memory, sample, '') : '(요약할 메시지가 없어요)';
    }
    const prefill = fillPlaceholders(s.promptPrefill);
    const block = (title, text) => `<section class="lm-peek"><header><b>${title}</b><span class="lm-chip">약 ${estTokens(text).toLocaleString()}토큰</span></header><pre class="lm-peek-text">${esc(text)}</pre></section>`;
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="lm-root lm-manager"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>요약 프롬프트</h3></div>
      <p class="lm-hint lm-pane-intro">압축할 때 요약 모델에게 이렇게 보내요. 대화 내용은 앞부분만 보여줘요.</p>
      ${block(s.systemAsUser ? '지시 (유저 메시지에 합쳐서 보냄)' : '시스템', wrapSys(summarySystemPrompt()))}
      ${block('유저', wrapUser(user))}
      ${prefill.trim() ? block('어시스턴트 첫마디', prefill) : ''}
    </div>`;
    applyThemeMode(wrap.firstElementChild);
    await new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true, allowVerticalScrolling: true, leftAlign: true }).show();
}

const POSITION_LABELS = { in_prompt: '캐릭터 설정 뒤', before_prompt: '프롬프트 맨 앞', in_chat: '채팅 안' };

const RECALL_KIND_KO = { event: '사건', archive: '보관', raw: '원본 대사', node: '옛 요약' };

// The last reply's memory, layer by layer, with what recall picked and why.
function lastInjectionHtml() {
    const li = lastInjection;
    const chatId = ctx().getCurrentChatId?.() ?? null;
    if (!li || li.chatId !== chatId) {
        return `<section class="lm-peek lm-last-inj"><header><b>지난 답변에 넣은 기억</b></header><p class="lm-hint">이 채팅에서 아직 답변을 받지 않았어요. 답변을 한 번 받으면 무엇을 넣었는지 여기에 보여줘요.</p>${cacheCheckHtml()}</section>`;
    }
    const time = new Date(li.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const row = (name, tokens, note = '') => `<div class="lm-inj-row"><span class="lm-inj-name">${name}</span><span class="lm-chip">${tokens ? `약 ${tokens.toLocaleString()}토큰` : '없음'}</span>${note ? `<span class="lm-hint">${note}</span>` : ''}</div>`;
    const sections = li.main.sections.map(x => `${esc(x.label)} ${x.tokens.toLocaleString()}`).join(' · ');
    const items = li.recall.items.map((it, k) => `
      <li class="lm-inj-item">
        <div class="lm-inj-head"><span class="lm-chip lm-chip-${it.kind}">${RECALL_KIND_KO[it.kind] || it.kind}</span><span class="lm-range">${it.from >= 0 ? `#${it.from}~#${it.to}` : '이전 채팅'}</span>${it.picked ? '<span class="lm-chip lm-chip-picked">직접 고름</span>' : `<span class="lm-score" title="관련도·중요도·최근성을 합친 점수">${it.score}점</span>`}${it.why ? `<span class="lm-inj-why">${/^이름: /.test(it.why) ? esc(it.why) : `겹친 말: ${esc(it.why)}`}</span>` : ''}</div>
        <div class="lm-inj-text">${esc(it.text)}</div>
        <div class="lm-card-foot"><button type="button" class="lm-link-btn lm-inj-remember" data-k="${k}" title="이 옛 기억을 '꼭 기억할 것'에 넣어서 앞으로 늘 AI에게 전달해요">${icon('pin')}꼭 기억할 것으로</button></div>
      </li>`).join('');
    return `<section class="lm-peek lm-last-inj">
      <header><b>지난 답변에 넣은 기억</b><span class="lm-chip">${time}</span>${li.mode === 'macro' ? '<span class="lm-chip">매크로 자리에</span>' : ''}</header>
      ${cacheCheckHtml()}
      ${row('핵심 기억 (항상)', li.main.tokens, li.main.earlier ? `최근 요약 ${li.main.core}개는 전문, 옛 요약 ${li.main.earlier}개는 제목만` : '')}
      ${sections ? `<p class="lm-hint lm-inj-sections">${sections}</p>` : ''}
      ${row('현재 상태 리마인더', li.anchor.tokens)}
      ${row('관련 옛 기억 (이번 답변만)', li.recall.tokens, li.recall.items.length ? `${li.recall.items.length}개` : '지금 장면과 겹치는 옛 기억이 없어서 넣지 않았어요')}
      ${li.recall.reminisce ? `<p class="lm-hint">"${esc(li.recall.reminisce)}" 같은 옛일을 묻는 말이 있어서 평소보다 넉넉히 찾았어요.</p>` : ''}
      ${li.recall.named?.length ? `<p class="lm-hint">최근 대화에 없던 ${esc(li.recall.named.join(', '))}의 이름이 나와서, 그 사람이 나온 옛 기억을 꼭 넣었어요.</p>` : ''}
      ${items ? `<ul class="lm-inj-list">${items}</ul>` : ''}
    </section>`;
}

async function openPeek() {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const c = ctx();
    const s = getSettings();
    const memory = getMemory(false);
    const { main, anchor } = memoryOn() && memory ? composeInjection(memory) : { main: '', anchor: '' };
    let recall = '';
    let recallNote = '';
    const picks = memoryOn() ? pendingPicks() : [];
    if (memoryOn() && s.recallEnabled && memory) {
        try {
            const { results, dense, smallTalk, sentences, reranked } = await hybridRecall(memory, recallQuery(c.chat), { noRaw: !s.recallRawDialogue, forTurn: true, focus: turnFocus(c.chat), recentChat: c.chat });
            recall = recallText(withoutPicked(results, picks));
            recallNote = `지금 장면 기준 ${results.length}개 · ${dense ? '의미+키워드' : '키워드'} 검색${smallTalk ? ' (짧은 맞장구라 의미 검색은 건너뜀)' : ''}${sentences > 1 ? ` · 마지막 메시지 ${sentences}문장을 따로도 찾음` : ''}${reranked ? ` · ${RERANK_NAMES[reranked] || reranked}로 순서 다시 매김` : ''}${s.queryExpansion ? ' · 실제 답변 때는 검색어 확장도 더해져요' : ''}`;
        } catch (err) {
            recallNote = `미리보기 실패: ${errorDetail(err)}`;
        }
    }
    if (picks.length) {
        recall = [picksText(picks), recall].filter(Boolean).join('\n\n');
        recallNote = `직접 고른 기억 ${picks.length}개를 먼저 넣어요${recallNote ? ` · ${recallNote}` : ''}`;
    }
    const block = (title, where, text, note = '') => `
      <section class="lm-peek">
        <header><b>${title}</b><span class="lm-chip">${where}</span><span class="lm-chip">${text ? `약 ${estTokens(text).toLocaleString()}토큰` : '비어 있음'}</span></header>
        ${note ? `<p class="lm-hint">${esc(note)}</p>` : ''}
        ${text ? `<pre class="lm-peek-text">${esc(text)}</pre>` : '<p class="lm-hint">보내지 않아요.</p>'}
      </section>`;
    const macro = s.injectMode === 'macro';
    const pos = s.injectPosition === 'in_chat' ? `채팅 안 깊이 ${s.injectDepth}` : POSITION_LABELS[s.injectPosition] || s.injectPosition;
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="lm-root lm-manager"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>AI에게 가는 내용</h3></div>
      <p class="lm-hint lm-pane-intro">${chatOff() ? '이 채팅에서는 코끼리를 꺼 둬서 아무것도 보내지 않아요. 패널 위쪽의 "이 채팅에서 쓰기"를 켜면 다시 보내요.' : s.enabled ? '다음 답변을 만들 때 프롬프트에 이렇게 들어가요. 요약된 원본 메시지는 AI에게서 숨겨져 있어요.' : '기억 사용이 꺼져 있어 아무것도 보내지 않아요.'}</p>
      ${lastInjectionHtml()}
      <h4 class="lm-subhead">다음 답변 미리보기</h4>
      ${block('핵심 기억', macro ? '{{elephantMemory}} 자리' : pos, main)}
      ${block('현재 상태 리마인더', macro ? '{{elephantNow}} 자리' : `채팅 안 깊이 ${s.anchorDepth}`, anchor)}
      ${block('관련 옛 기억 (회상)', macro ? '{{elephantRecall}} 자리' : `채팅 안 깊이 ${s.recallDepth}`, recall, recallNote)}
    </div>`;
    applyThemeMode(wrap.firstElementChild);
    wrap.querySelectorAll('.lm-inj-remember').forEach(btn => btn.addEventListener('click', async () => {
        const it = lastInjection?.recall?.items?.[Number(btn.dataset.k)];
        if (!it) return;
        const ok = await promptMustRemember(it.full || it.text, { key: `${RECALL_KIND_KO[it.kind] || '옛 기억'} ${it.from >= 0 ? `#${it.from}~#${it.to}` : ''}`.trim(), at: it.to >= 0 ? it.to : null });
        if (ok) { btn.disabled = true; btn.innerHTML = `${icon('check')}꼭 기억할 것에 넣음`; }
    }));
    await new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true, allowVerticalScrolling: true, leftAlign: true }).show();
}

let remindedFor = null;

function updateStatus() {
    try { updateQuickDot(); } catch { /* cosmetic only */ }
    try { if (noteMemorySize()) ctx().saveMetadataDebounced?.(); syncChatSwitch(); } catch (err) { console.warn(LOG_PREFIX, 'chat switch', err); }
    const el = document.getElementById('lm_status');
    if (!el) return;
    if (!hasChat()) {
        el.innerHTML = '<div class="lm-empty">채팅을 열면 코끼리가 이 채팅에서 기억한 것들을 보여줄게요.</div>';
        const sub = document.getElementById('lm_head_sub');
        if (sub) sub.textContent = '코끼리는 잊지 않아요';
        renderLive();
        const badge = document.getElementById('lm_badge');
        if (badge) badge.hidden = true;
        return;
    }
    const s = getSettings();
    const memory = getMemory(false);
    const { count } = unsummarizedRange();
    const total = ctx().chat.length;
    const tokens = memory ? estTokens(buildMemoryText(memory)) : 0;
    const episodes = memory?.timeline.filter(n => n.tier === 'episode').length ?? 0;
    const chapters = memory?.timeline.filter(n => n.tier === 'chapter').length ?? 0;
    const recent = Math.min(total, s.keepRecent);
    const limit = memoryBudgetNow();
    const over = tokens > limit;
    const pct = Math.min(100, Math.round((tokens / Math.max(1, limit)) * 100));
    const segments = spineSegments(memory, total, s.keepRecent);
    const gaps = memory ? summaryGaps(memory) : [];
    const gapMsgs = gaps.reduce((n, g) => n + g.count, 0);
    const spine = segments.length
        ? segments.map(seg => `<span class="lm-seg lm-seg-${seg.kind}" style="flex-grow:${seg.to - seg.from + 1}" title="${esc(seg.label)} (#${seg.from}~#${seg.to})"></span>`).join('')
        : '<span class="lm-seg lm-seg-empty" style="flex-grow:1"></span>';
    const cursor = memory?.cursor ?? -1;
    const walkerPct = total > 0 ? Math.min(100, Math.max(0, ((cursor + 1) / total) * 100)) : 0;
    applyThemeMode(document.getElementById('lm_settings'));
    const legend = [
        memory?.saga.text ? { kind: 'saga', text: '지금까지의 이야기' } : null,
        chapters ? { kind: 'chapter', text: `챕터 ${chapters}` } : null,
        episodes ? { kind: 'episode', text: `에피소드 ${episodes}` } : null,
        gaps.length ? { kind: 'gap', text: `빈 구간 ${gapLabel(gaps)}` } : null,
        count ? { kind: 'pending', text: `미요약 ${count.toLocaleString()}` } : null,
        recent ? { kind: 'recent', text: `최근 원본 ${recent}` } : null,
    ].filter(Boolean).map(l => `<span class="lm-legend-item"><i class="lm-swatch lm-seg-${l.kind}"></i>${l.text}</span>`).join('');

    el.innerHTML = `
      <div class="lm-spine-wrap">
        ${cursor >= 0 ? `<div class="lm-walker" style="left:${walkerPct}%" title="#${cursor}까지 기억함">${ELEPHANT_SVG}</div>` : ''}
        <div class="lm-spine" role="img" aria-label="메시지 ${total}개 중 #${cursor}까지 기억됨">${spine}</div>
      </div>
      <div class="lm-spine-scale">
        <span>#0</span>
        <span class="lm-spine-cursor">${cursor >= 0 ? `#${cursor}까지 기억함` : '아직 기억 없음'}</span>
        <span>#${Math.max(0, total - 1)}</span>
      </div>
      <div class="lm-legend">${legend || '<span class="lm-hint">대화가 쌓이면 압축을 눌러 코끼리에게 첫 기억을 만들어 주세요.</span>'}</div>
      <div class="lm-meter-row">
        <span class="lm-meter-label" title="답변마다 AI에게 함께 보내는 기억의 양이에요. 한도를 넘으면 정리를 눌러 줄여요">기억 크기</span>
        <div class="lm-meter ${over ? 'over' : ''}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
        <span class="lm-meter-value ${over ? 'lm-warn' : ''}">${tokens.toLocaleString()} / ${limit.toLocaleString()} <small>토큰</small></span>
      </div>
      ${memory && tokens ? (() => {
        const b = memoryBreakdown(memory);
        const parts = [['지금까지의 이야기', b.saga], ['타임라인', b.timeline], ['기록부', b.ledger], ['캐릭터', b.cast], ['복선', b.hooks]].filter(([, v]) => v > 0);
        return `<div class="lm-breakdown">${parts.map(([k, v]) => `<span><em>${k}</em><b>${v.toLocaleString()}</b></span>`).join('')}${over ? '<span class="lm-warn">정리를 누르면 예산에 맞춰 줄여요</span>' : ''}</div>`;
      })() : ''}
      <div class="lm-facts">
        <span>사건 ${(memory?.events?.length ?? 0).toLocaleString()}개</span>
        <span>기록 ${memory?.ledger.entries.length ?? 0}개</span>
        <span>보관 ${memory?.archive.length ?? 0}개</span>
        ${gaps.length ? `<button type="button" class="lm-chipbtn lm-fill-gap-status" title="지운 기억이 있던 ${gapLabel(gaps)}을(를) 다시 요약해서 제자리에 넣어요">${icon('sparkle')}<span>빈 구간 다시 요약</span></button>` : ''}
        ${memory?.timeline.some(n => n.stale) ? `<button type="button" class="lm-chipbtn lm-stale-all" title="원본이 바뀌거나 지워진 요약을 지금 남은 원본으로 한 번에 다시 만들어요">${icon('rotate')}<span>다시 요약 필요 ${memory.timeline.filter(n => n.stale).length}개</span></button>` : ''}
        ${memory?.timeline.some(n => n.from === -1) ? '<span>이전 채팅에서 이어받음</span>' : ''}
      </div>`;
    const sub = document.getElementById('lm_head_sub');
    if (sub) sub.textContent = cursor >= 0 ? `메시지 ${total.toLocaleString()}개 중 #${cursor.toLocaleString()}까지 기억${gaps.length ? ` · 빈 구간 ${gaps.length}곳` : ''}` : `메시지 ${total.toLocaleString()}개 · 아직 기억 없음`;
    renderLive();
    const badge = document.getElementById('lm_badge');
    if (badge) {
        // Pressing 압축 offers the gaps first, so they count toward the badge too.
        const shown = count + gapMsgs;
        badge.hidden = shown <= 0;
        badge.textContent = shown > 999 ? '999+' : String(shown);
        badge.title = gapMsgs ? `미요약 ${count}개 + 빈 구간 ${gapMsgs}개` : `미요약 ${count}개`;
    }
    const chatId = ctx().getCurrentChatId();
    if (s.remindAt > 0 && !chatOff() && count >= s.remindAt && remindedFor !== chatId && !busy) {
        remindedFor = chatId;
        toastr.info(`미요약 메시지가 ${count}개 쌓였어요. 패널에서 압축을 눌러 코끼리에게 기억시켜 주세요.`, APP_NAME);
    }
}

// ---------------------------------------------------------------- search test

async function runSearch(query) {
    const memory = getMemory(false);
    if (!memory) return { results: [], dense: false };
    return hybridRecall(memory, query);
}

// v2.8.1 recall tester: what would be recalled if this line were sent now, the way a reply does
// it (same filters, limits and cooldown), and why the near misses were left out. Query expansion
// is skipped so the test makes no model call; meaning search runs only if it is on.
const RERANK_NAMES = { voyage: 'Voyage', vertex: 'Vertex' };

async function recallTest(query) {
    const memory = getMemory(false);
    if (!memory) return null;
    const s = getSettings();
    const chat = (ctx().chat || []).filter(m => m && !m.is_system);
    const recentChat = [...chat, { name: ctx().name1 || 'User', is_user: true, is_system: false, mes: String(query), extra: {} }];
    return hybridRecall(memory, [recallQuery(recentChat)], {
        noRaw: !s.recallRawDialogue, forTurn: true, focus: turnFocus(recentChat), recentChat, explain: true,
    });
}

async function openSearchTest() {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const c = ctx();
    const query = await lmInput('회상 시험기', '다음에 보낼 메시지처럼 적어 보세요. 지금 보내면 어떤 옛 기억이 떠오르는지, 아깝게 빠진 건 왜 빠졌는지 보여 줘요. 예: 그때 받은 반지 아직 있어?', '');
    if (!query) return;
    const out = await recallTest(String(query));
    if (!out) return toastr.info('이 채팅에는 아직 기억이 없어요. 압축을 먼저 해 보세요.', APP_NAME);
    const { results, dense, reminisce, named, smallTalk, sentences, reranked, explain: ex } = out;
    const kind = { event: '사건', archive: '보관', raw: '원본 대사', node: '옛 요약' };
    const range = (item) => (item.from >= 0 ? `#${item.from}~#${item.to ?? item.from}` : '');
    // v2.8.2: a long summary shows its first lines and opens on a tap, so the phone view
    // reaches the left-out candidates without a long scroll. The reason comes first.
    const SHORT = 120;
    const body = (text) => {
        const t = String(text || '');
        return t.length <= SHORT + 20
            ? `<p>${esc(t)}</p>`
            : `<details class="lm-result-more"><summary><span class="lm-sum-text">${esc(t.slice(0, SHORT))}… </span><span class="lm-result-open lm-open-more">펼쳐 보기</span><span class="lm-result-open lm-open-less">접기</span></summary><p>${esc(t.slice(0, 1500))}</p></details>`;
    };
    const card = (item, right, note = '') => `
<article class="lm-result">
  <header><span class="lm-chip lm-chip-${item.kind}">${kind[item.kind] || item.kind}</span><span class="lm-range">${range(item)}</span>${right}</header>
  ${note ? `<p class="lm-hint">${esc(note)}</p>` : ''}${body(item.display)}
</article>`;
    const scoreTag = (score) => `<span class="lm-score" title="관련도·중요도·최근성을 합친 정렬 점수. 높을수록 먼저 들어가요">점수 ${Math.round(score * 100)}</span>`;
    const picked = results.length
        ? results.map(({ item, score, why }) => card(item, scoreTag(score), why ? (/^이름:/.test(why) ? `오랜만에 부른 ${why}` : `겹친 말: ${why}`) : '')).join('')
        : '<div class="lm-empty">이 메시지로는 떠오르는 옛 기억이 없어요. 그냥 이어지는 대화로 보고 회상을 넣지 않아요.</div>';
    const dropped = [...(ex?.dropped || []).map(d => card(d.item, scoreTag(d.score), `빠진 이유: ${d.reason}`)),
        ...(ex?.gated || []).map(d => card(d.item, '', `빠진 이유: ${d.reason}`))].join('');
    const left = ex?.left || {};
    const leftLines = [
        left.block ? `기억 블록에 이미 늘 들어가는 요약 ${left.block}개` : '',
        left.recent ? `최근 대화에 아직 원문이 보이는 것 ${left.recent}개` : '',
        left.fullNode ? `최근 에피소드 요약에 이미 담긴 사건·대사 ${left.fullNode}개` : '',
        left.noRaw ? `옛 원본 대사 ${left.noRaw}개 (설정에서 원본 대사 회상이 꺼져 있어요)` : '',
        left.muted ? `"이 채팅에서 회상하지 않을 말"에 걸린 것 ${left.muted}개` : '',
        ex?.gatedCount > (ex?.gated || []).length ? `지금 대화와 겹치는 말이 없는 것 ${ex.gatedCount}개 (위에는 ${ex.gated.length}개만 보여요)` : '',
    ].filter(Boolean);
    const head = [
        dense ? '의미 + 키워드 검색' : '키워드 검색',
        smallTalk ? '짧은 맞장구라 의미 검색은 건너뜀' : '',
        sentences > 1 ? `문장 ${sentences}개를 따로도 찾음` : '',
        reranked ? `${RERANK_NAMES[reranked] || reranked}로 순서 다시 매김 (API 1번)` : '',
        `한도 ${ex?.maxItems ?? '-'}개 · ${ex?.maxTokens ?? '-'}토큰`,
        reminisce ? `회고 질문("${reminisce}")이라 넉넉히` : '',
        named?.length ? `오랜만에 부른 이름: ${named.join(', ')}` : '',
        '검색어 넓히기는 시험에서 쓰지 않아요',
    ].filter(Boolean).map(esc).join(' · ');
    const html = `<div class="lm-root lm-manager lm-recall-test"><div class="lm-manager-head"><h3>“${esc(query)}”를 보내면</h3><span class="lm-hint">${head}</span></div>
<h4>떠올릴 기억 ${results.length}개</h4><div class="lm-results">${picked}</div>
${dropped ? `<h4>아깝게 빠진 후보</h4><div class="lm-results">${dropped}</div>` : ''}
${leftLines.length ? `<h4>처음부터 찾지 않은 것</h4><ul class="lm-hint">${leftLines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
<p class="lm-hint">시험만 하고 아무것도 보내거나 바꾸지 않아요. 실제 답변에서는 직접 고른 기억이 먼저 들어가고, 검색어 넓히기를 켰다면 결과가 조금 다를 수 있어요.</p></div>`;
    const wrap = document.createElement('div');
    wrap.innerHTML = html;
    applyThemeMode(wrap.firstElementChild);
    await c.callGenericPopup(wrap, c.POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true, leftAlign: true });
}

// ---------------------------------------------------------------- manager popup

function nodeCard(node) {
    return `
<div class="lm-node lm-item lm-node-${node.tier}" data-node-id="${esc(node.id)}">
  <div class="lm-node-dot" aria-hidden="true"></div>
  <div class="lm-node-body">
    <div class="lm-node-meta">
      ${selBox()}
      <span class="lm-chip lm-chip-${node.tier}">${node.tier === 'chapter' ? '챕터' : '에피소드'}</span>
      <span class="lm-range">${node.from === -1 ? '이전 채팅' : node.from < 0 ? '원본 삭제됨' : `#${node.from}~#${node.to}`}</span>
      ${node.condensed ? `<span class="lm-range">${node.condensed}회 압축됨</span>` : ''}
      ${node.starred ? '<span class="lm-chip lm-chip-star" title="중요 장면이 들어 있어서 정리할 때 줄이지 않아요">★ 중요</span>' : ''}
      ${node.review?.length ? `<button type="button" class="lm-review" data-review="${esc(node.id)}" title="원본과 다른 곳이 있어요. 눌러서 확인해요">${icon('alert')}확인할 곳 ${node.review.length}</button>` : node.verified === 'old' ? '<span class="lm-range" title="v2.5.0 전 방식으로 요약 글만 검수했어요. 사건·기록부까지 보려면 검수하기를 눌러요">예전 검수</span>' : node.verified === 'local' ? '<span class="lm-range" title="원문에 없는 이름·숫자만 찾아봤어요. 내용까지 대조하려면 검수하기를 눌러요">빠른 점검</span>' : node.verified ? `<span class="lm-range lm-verified" title="원본과 대조했어요${node.fixedCount ? `. 틀린 곳 ${node.fixedCount}개를 고쳤어요` : ''}">검수 통과${node.fixedCount ? ` · ${node.fixedCount}곳 고침` : ''}</span>` : ''}
      ${node.stale ? `<button type="button" class="lm-stale" data-resum="${esc(node.id)}" title="원본이 바뀌었거나 숨긴 메시지가 있어요. 눌러서 이 구간만 다시 요약해요">${icon('rotate')}다시 요약</button>` : ''}
      <span class="lm-spacer"></span>
      <span class="lm-ctl">
        ${impControl(node.importance)}
        ${iconToggle('lm-pin', 'fa-thumbtack', '고정 (자동 압축에서 제외)', node.pinned)}
        ${deleteButton()}
      </span>
    </div>
    <textarea rows="${growRows(node.title)}" class="text_pole lm-title lm-quiet lm-grow" placeholder="제목" aria-label="제목">${esc(node.title)}</textarea>
    <label class="lm-quiet-row"><span class="lm-quiet-k">작중 시간</span><textarea rows="${growRows(node.when || '')}" class="text_pole lm-when lm-quiet lm-grow" placeholder="예: 3일째 저녁" aria-label="작중 시간">${esc(node.when || '')}</textarea></label>
    <textarea class="text_pole lm-text lm-quiet" rows="4" aria-label="내용">${esc(node.text)}</textarea>
    <label class="lm-quiet-row"><span class="lm-quiet-k">키워드</span><input class="text_pole lm-kw lm-quiet" value="${esc((node.keywords || []).join(', '))}" placeholder="회상용, 쉼표로 구분" aria-label="회상 키워드"></label>
    <div class="lm-card-foot"><button type="button" class="lm-link-btn lm-to-note" title="이 내용을 '꼭 기억할 것'에 넣어요. 요약·정리를 해도 그대로 남고 답변마다 AI에게 전달돼요">${icon('pin')}꼭 기억할 것으로</button></div>
  </div>
</div>`;
}

function quoteRow(q, i) {
    return `<div class="lm-quote-row ${q.pinned ? 'lm-q-pinned' : ''}" data-q="${i}">
      <span class="lm-quote-text">“${esc(q.text)}”</span>
      <span class="lm-range">${q.at === -1 ? '카드' : q.at === -2 ? '이전 채팅' : `#${q.at}`}</span>
      <button type="button" class="lm-icon-btn lm-quote-pin ${q.pinned ? 'on' : ''}" title="고정 (자동으로 지우지 않고 늘 먼저 보여줘요)" aria-label="고정">${icon('pin')}</button>
      <button type="button" class="lm-icon-btn lm-quote-del" title="삭제 (다시 누르면 취소)" aria-label="삭제">${icon('trash')}</button>
    </div>`;
}

// "깡: 깡 군" / "깡: 키사마 (화났을 때)", one per line.
function callsToText(calls) {
    return (calls || []).map(c => `${c.to}: ${c.term}${c.note ? ` (${c.note})` : ''}`).join('\n');
}

function textToCalls(text, old = []) {
    const out = [];
    for (const raw of String(text || '').split('\n')) {
        const line = raw.trim();
        if (!line) continue;
        const m = line.match(/^(.+?)\s*(?:[:：]|→|->|=>)\s*(.+?)(?:\s*[（(]([^（()）]*)[)）])?$/);
        if (!m) continue;
        const to = m[1].trim();
        const term = m[2].trim();
        const note = (m[3] || '').trim();
        if (!to || !term) continue;
        const prev = old.find(c => normName(c.to) === normName(to) && normName(c.term) === normName(term));
        // A line the user wrote or changed is theirs: it is not replaced or pushed out later.
        out.push(prev ? { ...prev, note } : { to, term, note, first: -1, last: Number.MAX_SAFE_INTEGER, n: 1, manual: true });
    }
    return out;
}

function castCard(m) {
    return `
<div class="lm-cast lm-item" data-cast-id="${esc(m.id)}">
  <div class="lm-entry-top">
    ${selBox()}
    <textarea rows="${growRows(m.name)}" class="text_pole lm-cast-name lm-quiet lm-title lm-grow" placeholder="이름" aria-label="이름">${esc(m.name)}</textarea>
    <span class="lm-ctl">
      ${iconToggle('lm-lock', 'shield', '말투·호칭 자동 갱신 막기 (요약이 말투 설명과 호칭을 바꾸지 않아요)', m.lockSpeech)}
      ${deleteButton()}
    </span>
  </div>
  ${m.aliases?.length ? `<p class="lm-hint lm-cast-alias">다른 이름: ${esc(m.aliases.join(', '))} (같은 인물로 합쳐 둔 이름이에요)</p>` : ''}
  <label class="lm-cast-field"><span class="lm-quiet-k">핵심 캐해</span><span class="lm-hint">요약이 절대 바꾸지 않는 기준이에요. AI가 늘 이 성격을 지켜요</span>
    <textarea class="text_pole lm-cast-core lm-quiet" rows="${m.core ? 4 : 2}" placeholder="성격, 가치관, 결점, 사람을 대하는 방식, 절대 하지 않을 일">${esc(m.core)}</textarea></label>
  <label class="lm-cast-field"><span class="lm-quiet-k">말투</span>
    <textarea class="text_pole lm-cast-speech lm-quiet" rows="2" placeholder="예: 반말, 끝을 흐리는 버릇, 화나면 말이 짧아짐">${esc(m.speech)}</textarea></label>
  <div class="lm-cast-field lm-cast-address"><span class="lm-quiet-k">호칭</span><span class="lm-hint">실제 대사에 나온 말만 모아요. 직접 적은 건 요약이 바꾸지 않아요</span>
    <label class="lm-addr-row"><span>자기를 부르는 말</span><input class="text_pole lm-cast-self lm-quiet" value="${esc(m.self || '')}" placeholder="예: 보쿠 · 오레 · 와타시 · 저 · 소인"></label>
    <label class="lm-addr-row"><span>자주 쓰는 말끝</span><input class="text_pole lm-cast-endings lm-quiet" value="${esc(endingsToText(m))}" placeholder="예: だぜ, でござる, 냥, 하오, 吧"></label>
    <label class="lm-addr-row lm-addr-calls"><span>존댓말·반말</span><textarea class="text_pole lm-cast-levels lm-quiet" rows="${Math.max(1, Math.min(4, (m.levels || []).length))}" placeholder="한 줄에 하나 · 대상: 반말 또는 존댓말&#10;린: 반말">${esc(levelsToText(m))}</textarea></label>
    <label class="lm-addr-row lm-addr-calls"><span>남을 부르는 말</span><textarea class="text_pole lm-cast-calls lm-quiet" rows="${Math.max(2, Math.min(6, (m.calls || []).length + 1))}" placeholder="한 줄에 하나 · 대상: 호칭 (언제)&#10;깡: 깡 군&#10;깡: 키사마 (화났을 때)&#10;미루: 오마에">${esc(callsToText(m.calls))}</textarea></label>
  </div>
  <label class="lm-cast-field"><span class="lm-quiet-k">이야기 속 변화</span><span class="lm-hint">한 줄에 하나. 핵심 캐해는 그대로 두고 천천히 반영해요. <b>(한 번)</b>이 붙은 줄은 아직 한 번만 보인 모습이라 AI에게 보내지 않아요. 다시 보이면 저절로 변화가 되고, 표시를 지우면 바로 보내요</span>
    <textarea class="text_pole lm-cast-growth lm-quiet" rows="${Math.max(1, Math.min(4, m.growth.length))}" placeholder="예: 대회가 끝난 뒤로 새벽 반죽을 하나에게 맡김">${esc(growthToText(m.growth))}</textarea></label>
  <div class="lm-cast-field"><span class="lm-quiet-k">대사 샘플 ${m.quotes.length ? `<em>${m.quotes.length}</em>` : ''}</span><span class="lm-hint">실제로 한 말만 모아요. AI는 이 말투를 따라가되 그대로 반복하지 않아요</span>
    <div class="lm-quotes">${m.quotes.map(quoteRow).join('') || '<span class="lm-hint">압축하면 자동으로 모여요.</span>'}</div></div>
</div>`;
}

function entryRow(entry, memory = null) {
    return `
<div class="lm-entry lm-item" data-entry-id="${esc(entry.id)}">
  <div class="lm-entry-top">
    ${selBox()}
    <textarea rows="${growRows(entry.key)}" class="text_pole lm-key lm-quiet lm-title lm-grow" placeholder="이름 또는 항목" aria-label="항목">${esc(entry.key)}</textarea>
    <select class="text_pole lm-cat lm-quiet-select" aria-label="분류">${selectOptions(CATEGORIES, entry.cat)}</select>
    <span class="lm-ctl">
      ${impControl(entry.importance)}
      ${iconToggle('lm-closed', 'fa-check', '해결됨', entry.status === 'closed')}
      ${iconToggle('lm-pin', 'fa-thumbtack', '고정', entry.pinned)}
      ${deleteButton()}
    </span>
  </div>
  <textarea class="text_pole lm-val lm-quiet" rows="2" placeholder="내용" aria-label="내용">${esc(entry.value)}</textarea>
  ${entry.cat === 'relation' && memory ? nicknameLineHtml(entry, memory) : ''}
  ${['fact', 'note', 'item'].includes(entry.cat) ? `<input class="text_pole lm-known lm-quiet" value="${esc((entry.knownBy || []).join(', '))}" placeholder="아는 인물 (비우면 모두 앎)" aria-label="아는 인물">` : ''}
  ${entry.cat === 'thread' ? `<input class="text_pole lm-due lm-quiet" value="${esc(entry.due || '')}" placeholder="작중 기한 (예: 보름달 밤까지)" aria-label="기한">` : ''}
  ${entry.cat === 'relation' ? `<div class="lm-rel-edit"><span class="lm-rel-edit-cap">관계도</span><input class="text_pole lm-rlabel lm-quiet" value="${esc(entry.label || '')}" placeholder="예: 짝사랑" aria-label="관계도에 쓸 사이" maxlength="60"><select class="text_pole lm-rtone lm-quiet-select" aria-label="관계 종류"><option value="">종류</option>${selectOptions(REL_TONES, entry.tone || '').replace(/<option value=""[^>]*>[^<]*<\/option>/, '')}</select></div>` : ''}
</div>`;
}

function eventRow(e) {
    const who = [e.characters?.join(', '), e.place].filter(Boolean);
    return `
<div class="lm-event lm-item" data-event-id="${esc(e.id)}">
  <div class="lm-entry-top">
    ${selBox()}
    <span class="lm-range">#${e.from}~#${e.to}</span>
    ${who.map(w => `<span class="lm-tag">${esc(w)}</span>`).join('')}
    <span class="lm-spacer"></span>
    ${impControl(e.importance)}
    ${deleteButton()}
  </div>
  <textarea class="text_pole lm-text" rows="2" aria-label="사건 내용">${esc(e.text)}</textarea>
  ${e.tags?.length ? `<div class="lm-event-tags" title="회상할 때 쓰는 주제 꼬리표">${e.tags.map(t => `<span class="lm-chip"># ${esc(t)}</span>`).join('')}</div>` : ''}
  <div class="lm-card-foot"><button type="button" class="lm-link-btn lm-to-note" title="이 내용을 '꼭 기억할 것'에 넣어요. 요약·정리를 해도 그대로 남고 답변마다 AI에게 전달돼요">${icon('pin')}꼭 기억할 것으로</button></div>
</div>`;
}

// ---------------------------------------------------------------- read-only Korean view
// Summaries and the wiki stay stored in the summary language so compaction keeps working
// on consistent text. This translates a copy to Korean for reading only; nothing is saved.

const TRANSLATE_CACHE = new Map();
// Translation for reading only. Long summaries are sent alone as plain text, short ones in
// small numbered batches, so one long episode can no longer push a whole batch past the output
// limit (which used to leave most of the list in English). Failures are never cached.
const TRANSLATE_BATCH_TOKENS = 1800;

function alreadyIn(text, targetLang) {
    const t = String(text || '');
    if (/korean/i.test(targetLang)) {
        // English notes often carry Korean names; only skip text that is mostly Hangul.
        const hangul = (t.match(/[가-힯]/g) || []).length;
        const other = (t.match(/[A-Za-z぀-ヿ一-鿿]/g) || []).length;
        if (!hangul && !other) return true;
        return hangul / (hangul + other) >= 0.6;
    }
    const script = scriptOf(t);
    if (!script) return true; // numbers, symbols, empty
    return sameLanguage(script, targetLang);
}

async function translateOne(text, targetLang, signal = null, note = '') {
    const system = `You are a translator. Translate the user's text into natural ${targetLang}. Keep proper nouns (names, places, titles), any #numbers and dialogue quoted inside quotation marks unchanged. Keep line breaks. Do not summarize, add, or omit anything. Reply with only the translation, without quotes or notes.${note ? ` ${note}` : ''}`;
    const raw = await callModel(system, text, { task: 'helper', retries: 1, signal });
    const out = String(raw || '').trim().replace(/^```[a-z]*\s*|\s*```$/g, '').trim();
    return out && !looksRefused(out) ? out : null;
}

async function translateBatch(items, targetLang, signal = null, note = '') {
    const input = Object.fromEntries(items.map((t, i) => [String(i + 1), t]));
    const system = `You are a translator. The user sends a JSON object of numbered texts. Translate every value into natural ${targetLang}. Keep proper nouns (names, places, titles), any #numbers and dialogue quoted inside quotation marks unchanged. Do not summarize, merge, add, or omit anything. Reply with ONLY a JSON object with exactly the same keys, each mapped to its translation.${note ? ` ${note}` : ''}`;
    const raw = await callModel(system, JSON.stringify(input), { task: 'helper', retries: 1, signal });
    let parsed = parseJsonLenient(raw);
    if (Array.isArray(parsed) && parsed.length === 1 && parsed[0] && typeof parsed[0] === 'object' && !Array.isArray(parsed[0])) parsed = parsed[0];
    const out = new Array(items.length).fill(null);
    if (Array.isArray(parsed)) {
        if (parsed.length === items.length) parsed.forEach((v, i) => { if (typeof v === 'string' && v.trim()) out[i] = v.trim(); });
    } else if (parsed && typeof parsed === 'object') {
        items.forEach((_, i) => {
            const v = parsed[String(i + 1)];
            if (typeof v === 'string' && v.trim()) out[i] = v.trim();
        });
    } else {
        // Cut-off reply: keep every "n": "..." pair that arrived complete.
        const re = /"(\d+)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
        let m;
        while ((m = re.exec(String(raw))) !== null) {
            const i = Number(m[1]) - 1;
            if (i < 0 || i >= items.length) continue;
            try { const v = JSON.parse(`"${m[2]}"`).trim(); if (v) out[i] = v; } catch { /* broken escape */ }
        }
    }
    return out;
}

// note: an extra line for the translator (a name list); cacheTag keeps those results apart.
async function translateTexts(texts, targetLang, { onProgress = null, cacheOnly = false, signal = null, note = '', cacheTag = '' } = {}) {
    // Its own signal: stopping a compress job must not cut a reading translation short.
    signal = signal || new AbortController().signal;
    const out = new Array(texts.length);
    const todo = new Map(); // source text -> indices
    texts.forEach((t, i) => {
        const key = String(t ?? '');
        out[i] = key;
        if (!key.trim() || alreadyIn(key, targetLang)) return;
        const cached = TRANSLATE_CACHE.get(`${targetLang}${cacheTag}\u0000${key}`);
        if (cached) { out[i] = cached; return; }
        if (!todo.has(key)) todo.set(key, []);
        todo.get(key).push(i);
    });
    // Only answer from the cache: lets a view open instantly when everything was translated before.
    if (cacheOnly) return todo.size ? null : out;
    const sources = [...todo.keys()];
    const s = getSettings();
    // Korean output takes more tokens than English input; keep each request well under the limit.
    const budget = Math.max(400, Math.min(TRANSLATE_BATCH_TOKENS, Math.floor(s.maxOutputTokens * 0.45)));
    const jobs = [];
    let batch = [];
    let size = 0;
    for (const src of sources) {
        const t = estTokens(src);
        if (t > budget * 0.6) { jobs.push([src]); continue; }
        if (batch.length && (size + t > budget || batch.length >= 12)) { jobs.push(batch); batch = []; size = 0; }
        batch.push(src);
        size += t;
    }
    if (batch.length) jobs.push(batch);
    const done = new Map();
    let failed = 0;
    for (let j = 0; j < jobs.length; j++) {
        onProgress?.(j + 1, jobs.length);
        const group = jobs[j];
        let res = new Array(group.length).fill(null);
        try {
            res = group.length === 1 ? [await translateOne(group[0], targetLang, signal, note)] : await translateBatch(group, targetLang, signal, note);
        } catch (err) {
            if (String(err?.message) === 'aborted') throw err;
            console.warn(LOG_PREFIX, 'translate request failed', err);
        }
        // Anything the batch dropped gets one more try on its own.
        for (let k = 0; k < group.length; k++) {
            if (!res[k] && group.length > 1) {
                try { res[k] = await translateOne(group[k], targetLang, signal, note); } catch (err) { console.warn(LOG_PREFIX, 'translate retry failed', err); }
            }
            if (res[k]) {
                done.set(group[k], res[k]);
                TRANSLATE_CACHE.set(`${targetLang}${cacheTag}\u0000${group[k]}`, res[k]);
            } else {
                failed++;
            }
        }
    }
    for (const [src, idx] of todo) {
        const val = done.get(src);
        if (val) idx.forEach(i => { out[i] = val; });
    }
    out.failed = failed;
    return out;
}

function koSection(title, body) {
    return body ? `<section class="lm-ko-sec"><h4>${esc(title)}</h4>${body}</section>` : '';
}

// Collect every translatable string of the memory in order, and a renderer for the result.
// What "한국어로 보기" can translate, one part at a time or everything at once.
const KO_SCOPES = {
    all: '전부',
    saga: '지금까지의 이야기',
    cast: '등장인물',
    timeline: '타임라인',
    ledger: '기록부',
    hooks: '복선',
    wiki: '위키',
};

function koScopeCount(memory, scope) {
    switch (scope) {
        case 'saga': return memory.saga.text.trim() ? 1 : 0;
        case 'cast': return (memory.cast || []).filter(m => m.name && (m.core || m.speech || m.growth.length)).length;
        case 'timeline': return memory.timeline.length;
        case 'ledger': return memory.ledger.entries.filter(e => e.status !== 'closed').length;
        case 'hooks': return (memory.hooks || []).filter(h => h.status !== 'resolved').length;
        case 'wiki': return memory.wiki?.pages?.length || 0;
        default: return Object.keys(KO_SCOPES).filter(k => k !== 'all').reduce((n, k) => n + koScopeCount(memory, k), 0);
    }
}

// Collect the translatable strings of the chosen part(s) in order, and a renderer for the result.
