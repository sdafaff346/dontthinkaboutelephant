// ---------------------------------------------------------------- setup helper

// There are about a hundred settings. Most people only need to answer four questions; the
// helper turns the answers into settings and leaves everything else at its default.
const COST_LEVELS = {
    save: { label: '아끼기', hint: '요약만 해요. 자동 메모·검수·점검·검색어 늘리기는 꺼요. 무료 키나 한도가 빠듯할 때',
        set: { detail: 'standard', verifySummaries: 'off', liveStateUpdate: false, liveEvery: 4, checkContradictions: false, queryExpansion: false } },
    normal: { label: '기본 (추천)', hint: '자세한 요약, 답변 4개마다 가벼운 자동 메모(장면·인물·끝난 일), API 안 쓰는 요약 빠른 점검. 대부분 이거면 돼요',
        set: { detail: 'detailed', verifySummaries: 'local', liveStateUpdate: true, liveEvery: 4, checkContradictions: false, queryExpansion: false } },
    careful: { label: '꼼꼼하게', hint: '요약을 원본과 한 번 더 대조하고, 답변 모순 점검·장면 상태 갱신·검색어 늘리기까지 켜요. API를 2~3배 써요',
        set: { detail: 'detailed', verifySummaries: 'flag', liveStateUpdate: true, liveEvery: 2, checkContradictions: true, queryExpansion: true } },
};

const CHAT_TYPES = {
    single: { label: '보통 캐릭터 한 명', hint: '1:1 롤플', cardKind: 'single', medium: 'auto' },
    ensemble: { label: '여러 인물 (다인·시뮬·RPG)', hint: '카드 하나가 여러 사람이나 게임 진행을 맡아요', cardKind: 'ensemble', medium: 'auto' },
    messenger: { label: '톡·메신저', hint: '카톡처럼 메시지로 주고받는 채팅', cardKind: 'auto', medium: 'messenger' },
    auto: { label: '잘 모르겠어요', hint: '최근 메시지를 보고 알아서 정해요', cardKind: 'auto', medium: 'auto' },
};

function currentCostLevel(s) {
    return Object.keys(COST_LEVELS).find(k => Object.entries(COST_LEVELS[k].set).every(([key, v]) => s[key] === v)) || '';
}

function currentChatType(memory) {
    const f = memory?.frame || {};
    if (f.medium === 'messenger') return 'messenger';
    if (f.cardKind === 'ensemble') return 'ensemble';
    if (f.cardKind === 'single') return 'single';
    return 'auto';
}

function setupWizardHtml() {
    const s = getSettings();
    const memory = hasChat() ? getMemory(false) : null;
    // Someone who already set things up by hand matches none of the levels: pick nothing, so
    // pressing 적용 does not quietly change their summary, memo and check settings.
    const cost = currentCostLevel(s) || (s.setupDone ? '' : 'normal');
    const type = currentChatType(memory);
    const radio = (name, map, picked) => Object.entries(map).map(([k, v]) => `
      <label class="lm-setup-opt"><input type="radio" name="${name}" value="${k}" ${k === picked ? 'checked' : ''}><span><b>${esc(v.label)}</b><small>${esc(v.hint)}</small></span></label>`).join('');
    return `<div class="lm-root lm-manager lm-setup">
  <div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>설정 도우미</h3></div>
  <p class="lm-hint lm-pane-intro">고른 것만 바뀌어요. 다른 설정은 그대로고, 나중에 설정 탭에서 언제든 바꿀 수 있어요.</p>
  <section class="lm-setup-step">
    <h4><span class="lm-setup-num">1</span>요약할 모델</h4>
    <p class="lm-hint">Connection Manager에 저장한 프로필을 골라요. 비우면 지금 채팅에 쓰는 API로 요약해요. Gemini Flash처럼 빠르고 싼 모델이면 충분해요.</p>
    <div class="lm-setup-row"><select class="text_pole lm-select" id="lm_setup_profile">${profileOptions(s.profileId)}</select>
    <button type="button" class="lm-chipbtn" id="lm_setup_test">${icon('plug')}<span>연결 테스트</span></button></div>
  </section>
  <section class="lm-setup-step">
    <h4><span class="lm-setup-num">2</span>이 채팅은 어떤 채팅인가요</h4>
    ${memory ? '' : '<p class="lm-hint">채팅을 연 다음에 고를 수 있어요.</p>'}
    <div class="lm-setup-opts"${memory ? '' : ' hidden'}>${radio('lm_setup_type', CHAT_TYPES, type)}</div>
  </section>
  <section class="lm-setup-step">
    <h4><span class="lm-setup-num">3</span>API를 얼마나 쓸까요</h4>
    ${cost ? '' : '<p class="lm-hint">지금 설정은 셋 중 어디에도 딱 맞지 않아요. 고르지 않으면 그대로 둬요.</p>'}
    <div class="lm-setup-opts">${radio('lm_setup_cost', COST_LEVELS, cost)}</div>
  </section>
  <section class="lm-setup-step">
    <h4><span class="lm-setup-num">4</span>자동으로 할 일</h4>
    <label class="lm-setup-check"><input type="checkbox" id="lm_setup_auto" ${s.autoCompress ? 'checked' : ''}><span><b>메시지가 쌓이면 자동 압축</b><small>답변이 끝날 때 미요약이 ${s.autoCompressAt}개 넘으면 한 구간씩 요약해요</small></span></label>
    <label class="lm-setup-check"><input type="checkbox" id="lm_setup_google" ${s.vectorEnabled && s.embedSource === 'palm' ? 'checked' : ''}><span><b>Google 키로 의미 검색</b><small>Gemini를 Google AI Studio로 쓰면 그 키로 켜져요. 같은 뜻을 다른 말로 쓴 옛 장면도 찾아요</small></span></label>
  </section>
  <section class="lm-setup-step">
    <h4><span class="lm-setup-num">5</span>설정 화면</h4>
    <label class="lm-setup-check"><input type="checkbox" id="lm_setup_simple" ${s.uiShowAll ? '' : 'checked'}><span><b>자주 쓰는 설정만 보기</b><small>끄면 모든 설정이 보여요</small></span></label>
  </section>
</div>`;
}

// "추천 설정": every behaviour setting back to its default, which is meant to work for most
// chats without touching anything (no automatic summaries; the newest messages kept as they
// are). What the user chose for their own setup stays: models, summary language, prompts,
// banned words, setting sets, lorebooks, embeddings and model compatibility switches.
const RECOMMENDED_KEEP = new Set(['enabled', 'profileId', 'fallbackProfileId', 'perTaskModels', 'taskProfiles', 'language',
    'softenSensitive', 'includePreset', 'systemAsUser', 'memoryReasoning', 'reasoningRefused',
    'prompts', 'promptStyle', 'userStyles', 'promptSystemPrefix', 'promptUserPrefix', 'promptUserSuffix', 'promptPrefill', 'extraRules',
    'bannedWords', 'bundles', 'bundleByChar', 'activeBundle', 'bundleBase', 'loreBooks',
    'vectorEnabled', 'embedSource', 'embedModel', 'embedApiUrl', 'voyageApiKey', 'relayUrl', 'relayKey', 'relayGoogleKey', 'statusPattern',
    'summaryThoughts', 'thoughtOpen', 'thoughtClose',
    'uiSettingsOpen', 'uiShowAll', 'setupDone', 'webFont', 'quickButton', 'injectMode']);

function recommendedChanges(s = getSettings()) {
    return Object.keys(defaultSettings).filter(k => !RECOMMENDED_KEEP.has(k) && JSON.stringify(s[k]) !== JSON.stringify(defaultSettings[k]));
}

async function applyRecommended({ ask = true } = {}) {
    const s = getSettings();
    const changed = recommendedChanges(s);
    if (ask) {
        const ok = await lmConfirm('추천 설정으로', `<p>요약·회상·압축처럼 확장이 움직이는 방식을 추천값으로 맞춰요. ${changed.length ? `지금과 다른 설정 <b>${changed.length}개</b>가 바뀌어요.` : '이미 추천 설정이에요.'}</p>
<p>자동 압축은 끄고, 최근 ${defaultSettings.keepRecent}개 메시지는 원문 그대로 남겨요. 요약은 '상세', 회상은 켜고, 장면 메모는 답변 ${defaultSettings.liveEvery}개마다 가볍게 적어요. 요약 검수는 '빠른 점검'(API 안 씀), 사물함은 켜요. 답변 점검은 꺼요.</p>
<p class="lm-hint">요약 모델, 요약 언어, 프롬프트, 금지어, 설정 묶음, 로어북, 임베딩 설정은 그대로예요. 기억 내용은 건드리지 않아요.</p>`);
        if (!ok) return false;
    }
    for (const k of changed) s[k] = structuredClone(defaultSettings[k]);
    s.uiShowAll = false;
    s.setupDone = true;
    ctx().saveSettingsDebounced();
    const root = document.getElementById('lm_settings');
    if (root) {
        root.querySelector('#lm_setup_banner')?.setAttribute('hidden', '');
        refreshSettingsInputs();
        const showAll = root.querySelector('#lm_showall');
        if (showAll) showAll.checked = false;
        applySimpleView(root);
    }
    refreshInjection();
    updateStatus();
    toastr.success(changed.length ? `설정 ${changed.length}개를 추천값으로 맞췄어요. 메시지가 쌓이면 압축 버튼을 눌러 주세요.` : '이미 추천 설정이에요.', '추천 설정');
    return true;
}

async function openSetupWizard() {
    const c = ctx();
    const s = getSettings();
    const wrap = document.createElement('div');
    wrap.innerHTML = setupWizardHtml();
    applyThemeMode(wrap.firstElementChild);
    const profileSel = wrap.querySelector('#lm_setup_profile');
    wrap.querySelector('#lm_setup_test').addEventListener('click', async () => {
        const before = s.profileId;
        s.profileId = profileSel.value;
        try { await testConnection(); } finally { s.profileId = before; }
    });
    const result = await new c.Popup(wrap, c.POPUP_TYPE.CONFIRM, '', { okButton: '적용', cancelButton: '나중에', wide: true, allowVerticalScrolling: true, leftAlign: true }).show();
    if (result !== c.POPUP_RESULT.AFFIRMATIVE) return false;
    applySetupChoices({
        profileId: profileSel.value,
        type: wrap.querySelector('input[name="lm_setup_type"]:checked')?.value,
        cost: wrap.querySelector('input[name="lm_setup_cost"]:checked')?.value,
        auto: wrap.querySelector('#lm_setup_auto').checked,
        google: wrap.querySelector('#lm_setup_google').checked,
        simple: wrap.querySelector('#lm_setup_simple').checked,
    });
    return true;
}

async function applySetupChoices({ profileId, type, cost, auto, google, simple }) {
    const s = getSettings();
    s.profileId = profileId ?? s.profileId;
    if (COST_LEVELS[cost]) Object.assign(s, COST_LEVELS[cost].set);
    s.autoCompress = !!auto;
    s.uiShowAll = !simple;
    s.setupDone = true;
    const memory = hasChat() ? getMemory(true) : null;
    if (memory && CHAT_TYPES[type]) {
        memory.frame = { ...emptyFrame(), ...memory.frame, cardKind: CHAT_TYPES[type].cardKind, medium: CHAT_TYPES[type].medium };
        await persistChat();
    }
    ctx().saveSettingsDebounced();
    const root = document.getElementById('lm_settings');
    if (root) {
        root.querySelector('#lm_setup_banner')?.setAttribute('hidden', '');
        refreshSettingsInputs();
        const showAll = root.querySelector('#lm_showall');
        if (showAll) showAll.checked = s.uiShowAll;
        applySimpleView(root);
    }
    updateStatus();
    const wantGoogle = google && !(s.vectorEnabled && s.embedSource === 'palm');
    if (!google && s.embedSource === 'palm' && s.vectorEnabled) {
        s.vectorEnabled = false;
        ctx().saveSettingsDebounced();
    }
    toastr.success('고른 대로 맞췄어요.', '설정 도우미');
    if (wantGoogle) await enableGoogleRecall();
}

async function testConnection() {
    const s = getSettings();
    const started = Date.now();
    setProgress('요약 모델에 연결해 보는 중…');
    try {
        const reply = await callModel('You are a connection test.', 'Reply with exactly: OK', { retries: 0 });
        const ms = Date.now() - started;
        toastr.success(`응답이 왔어요 (${(ms / 1000).toFixed(1)}초): "${esc(reply.slice(0, 40))}"`, `${s.profileId ? '연결 프로필' : '현재 연결'} 정상`, { escapeHtml: false });
        logActivity('model', `연결 정상 (${(ms / 1000).toFixed(1)}초)`);
    } catch (err) {
        reportError('요약 모델 연결 실패', err);
    } finally {
        if (!busy) setProgress('');
    }
}

// ---------------------------------------------------------------- characterization sheet from the character card

function cardCharacters() {
    const c = ctx();
    let list = [];
    if (c.groupId) {
        const group = (c.groups || []).find(g => g.id === c.groupId);
        list = (group?.members || []).map(avatar => (c.characters || []).find(ch => ch.avatar === avatar)).filter(Boolean);
    } else if (c.characterId !== undefined && c.characterId !== null) {
        const ch = c.characters?.[c.characterId];
        if (ch) list = [ch];
    }
    return list.map(ch => {
        const name = String(ch.name || ch.data?.name || '').trim();
        const sub = (t) => String(t || '').replace(/\{\{char\}\}/gi, name).replace(/\{\{user\}\}/gi, c.name1 || 'User').trim();
        const d = ch.data || {};
        const fields = [
            ['Description', ch.description ?? d.description],
            ['Personality', ch.personality ?? d.personality],
            ['Scenario', ch.scenario ?? d.scenario],
            ['First message', ch.first_mes ?? d.first_mes],
            ['Example dialogue', ch.mes_example ?? d.mes_example],
        ].map(([k, v]) => [k, sub(v)]).filter(([, v]) => v);
        const text = fields.map(([k, v]) => `[${k}]\n${v.slice(0, 5000)}`).join('\n\n').slice(0, 12000);
        return { name, text, fields: Object.fromEntries(fields) };
    }).filter(x => x.name && x.text);
}

// Some models (Gemini especially) answer a "JSON inside <cast>" request with nested XML
// such as <character><name>..</name><core>..</core></character>. Accept that shape too.
function xmlField(block, tag) {
    const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
    return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : '';
}

function parseXmlRecords(text, recordTags = ['character', 'member', 'item', 'entry', 'voice']) {
    const out = [];
    for (const tag of recordTags) {
        const re = new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi');
        let m;
        while ((m = re.exec(text)) !== null) {
            const attrs = m[1] || '';
            const body = m[2];
            const attrName = (attrs.match(/name\s*=\s*"([^"]*)"/i) || [])[1] || '';
            const quotesBlock = xmlField(body, 'quotes');
            const quoteItems = quotesBlock
                ? [...quotesBlock.matchAll(/<(?:quote|line|item|q)(?:\s[^>]*)?>([\s\S]*?)<\/(?:quote|line|item|q)>/gi)].map(x => x[1].trim())
                : [...body.matchAll(/<quote(?:\s[^>]*)?>([\s\S]*?)<\/quote>/gi)].map(x => x[1].trim());
            const quotes = quoteItems.length ? quoteItems : quotesBlock.split('\n').map(x => x.replace(/^[-*\d.)\s]+/, '').replace(/^["“]|["”]$/g, '').trim()).filter(Boolean);
            const rec = {
                name: xmlField(body, 'name') || attrName,
                core: xmlField(body, 'core') || xmlField(body, 'personality'),
                speech: xmlField(body, 'speech') || xmlField(body, 'voice'),
                quotes,
            };
            if (rec.name || rec.core || rec.speech || rec.quotes.length) out.push(rec);
        }
        if (out.length) break;
    }
    return out;
}

// JSON first, then the XML shape above.
function parseRecords(text) {
    const json = parseJsonLenient(text || '');
    const list = (json || []).filter(x => x && typeof x === 'object');
    if (list.length) return list.flatMap(x => (Array.isArray(x) ? x : [x]));
    return parseXmlRecords(String(text || ''));
}

async function extractCast(memory) {
    const cards = cardCharacters();
    const frameNotes = frameText(memory.frame);
    if (!cards.length && !memory.frame.characters.trim()) throw new Error('캐릭터 카드나 캐릭터 소개가 없어요.');
    const canon = ['canon', 'au', 'free'].includes(memory.frame.mode) && memory.frame.work.trim();
    const canonLine = canon ? `- This is fanfiction of "${memory.frame.work.trim()}". Where the card is silent you may use well-established canon characterization; the card and the user's notes always win.` : '';
    const system = `${getPrompt('cast', { canon: canonLine })}

Reply with only:
<cast>
[{"name":"...","aliases":["..."],"core":"...","speech":"...","quotes":["..."]}]
</cast>
Write each "name" exactly as the card writes it (same script and spelling; never romanize or translate it).
"aliases": other spellings of this same person's name that the card or the story sample uses, such as the name in another script written next to it (苏晴 beside Su Qing) or the way the story's own messages write it (소청 when the card says Su Qing). Only the name of this same person, never a title, a nickname of someone else, or another person; [] when there is none.
A card can be a narrator, simulation, game or RPG card: named after a setting, a system or a narrator, and describing several characters. Then write one object for each character it describes, and do not add the card's own name as a character unless the card itself is one.`;
    const lore = await loreFor(cards.map(c => c.text).join('\n'), 1500);
    const sample = storySample(1200);
    const user = [
        frameNotes && `<story_frame>\n${frameNotes}\n</story_frame>`,
        lore && `<lorebook_reference>\n${lore}\n</lorebook_reference>`,
        ...cards.map(c => `<character_card name="${esc(c.name)}">\n${c.text}\n</character_card>`),
        sample && `<story_sample>\n${sample}\n</story_sample>`,
        'Write the <cast> block now. One object per character above, plus any other important recurring character named in the notes.',
    ].filter(Boolean).join('\n\n');
    let list = [];
    for (let attempt = 0; attempt < 2 && !list.length; attempt++) {
        const reminder = attempt ? '\n\nIMPORTANT: answer with the <cast> block containing a JSON array exactly as shown, nothing else.' : '';
        const out = await callModel(system, user + reminder, { task: 'character', writesMemory: true, expectTag: 'cast' });
        const body = extractTag(out, 'cast') ?? out;
        list = parseRecords(body).filter(x => String(x.name || '').trim());
    }
    if (!list.length) throw new Error('캐해 정리 응답을 해석하지 못했습니다. 다른 요약 모델로 해 보거나, 프롬프트 탭의 "캐해 정리 지시문"을 원래대로 돌려 보세요.');
    const source = cards.map(c => c.text).join('\n');
    return list.map(x => ({
        name: String(x.name).trim().slice(0, 60),
        core: String(x.core || '').trim().slice(0, 1500),
        speech: clipAtBreak(String(x.speech || '').trim(), 600),
        quotes: Array.isArray(x.quotes) ? x.quotes : [],
        aliases: castAliases(x),
        source,
    }));
}

// v2.8.12: a card that writes "Su Qing" while the story writes "소청" (Mandarin and Korean
// readings of 苏晴) cannot be matched by spelling, so the other spellings the model names are
// kept as aliases. Titles and long phrases are dropped.
function castAliases(x) {
    const name = String(x?.name || '').trim();
    const raw = Array.isArray(x?.aliases) ? x.aliases : typeof x?.aliases === 'string' ? x.aliases.split(/[,，、/]/) : [];
    return [...new Set(raw.map(a => String(a ?? '').trim()).filter(a => a && a.length <= 30 && normName(a) !== normName(name)))].slice(0, 6);
}

// A little of the story text, so the model sees how the messages write each name.
function storySample(limit = 1200) {
    const { chat, name1 } = ctx();
    let out = '';
    for (const m of (chat || []).slice(-12)) {
        if (!m || m.is_system) continue;
        const t = stripMessage(m.mes).replace(/\s+/g, ' ').trim().slice(0, 300);
        if (t) out += `${m.is_user ? name1 : m.name}: ${t}\n`;
    }
    return out.slice(-limit).trim();
}

// Fills empty fields only, so nothing the user wrote is overwritten.
function mergeCast(memory, list, { overwrite = false } = {}) {
    const { name1 } = ctx();
    let touched = 0;
    for (const x of list) {
        if (normName(x.name) === normName(name1)) continue;
        const aliases = castAliases(x);
        // An entry already made under another spelling (소청 from the story) is the same person.
        const known = castFind(memory, x.name) || aliases.map(a => castFind(memory, a)).find(Boolean);
        const member = known || castGet(memory, x.name);
        const own = new Set(memberNames(member).map(normName));
        const extra = [x.name, ...aliases].map(a => String(a).trim()).filter(a => a && !own.has(normName(a)));
        if (extra.length) member.aliases = [...new Set([...(member.aliases || []), ...extra])].slice(0, 10);
        if (x.core && (overwrite || !member.core)) member.core = x.core;
        if (x.speech && (overwrite || !member.speech)) member.speech = x.speech;
        addQuotes(member, x.quotes, x.source, -1);
        touched++;
    }
    // Two entries that now share a spelling (Su Qing with alias 소청, and 소청) become one.
    if (touched) dedupeCast(memory);
    return touched;
}

// ---------------------------------------------------------------- characterization repair for existing chats
// Summarized messages are hidden from the AI but still in the chat file, so the real
// voice of each character can be collected again without re-summarizing anything.

function speakerSamples(maxPerSpeaker = 30) {
    const { chat, name1 } = ctx();
    // A card that plays many people: its messages mix everyone's voices, so they are no one's sample.
    const narrator = normName(ensembleCardName(getMemory(false)) || '');
    const by = new Map();
    chat.forEach((m, i) => {
        if (!m || m.is_user || m.extra?.isSmallSys || m.extra?.type === 'narrator') return;
        // Hidden by the user (👻, /hide) or a side story: not part of the story, so not a voice sample.
        // Originals we hid after summarizing (lm_hidden) still count.
        if ((m.is_system && !m.extra?.lm_hidden) || isQrMessage(m)) return;
        const name = String(m.name || '').trim();
        if (!name || normName(name) === normName(name1) || (narrator && normName(name) === narrator)) return;
        const text = stripMessage(m.mes);
        if (text.length < 8) return;
        const k = normName(name);
        if (!by.has(k)) by.set(k, { name, items: [] });
        by.get(k).items.push({ i, text: text.slice(0, 500) });
    });
    return [...by.values()]
        .filter(x => x.items.length >= 3)
        .sort((a, b) => b.items.length - a.items.length)
        .slice(0, 8)
        .map(x => {
            if (x.items.length <= maxPerSpeaker) return x;
            const step = x.items.length / maxPerSpeaker;
            return { ...x, total: x.items.length, items: Array.from({ length: maxPerSpeaker }, (_, k) => x.items[Math.floor(k * step)]) };
        });
}

// Like addQuotes, but remembers which message each verified line came from.
function addQuotesFromSamples(member, quotes, items) {
    const keep = getSettings().voiceKeep;
    let added = 0;
    for (const raw of (Array.isArray(quotes) ? quotes : []).slice(0, 8)) {
        const text = String(raw || '').replace(/^\[#\d+\]\s*/, '').trim().replace(/^["“「『]+|["”」』]+$/g, '').trim();
        const norm = normQuote(text);
        if (norm.length < 4 || text.length > 240) continue;
        const src = items.find(it => normQuote(it.text).includes(norm));
        if (!src || member.quotes.some(q => normQuote(q.text) === norm)) continue;
        member.quotes.push({ text, at: src.i, pinned: false });
        added++;
    }
    while (member.quotes.length > keep) {
        const idx = member.quotes.findIndex(q => !q.pinned);
        if (idx === -1) break;
        member.quotes.splice(idx, 1);
    }
    return added;
}

async function harvestVoices() {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const speakers = speakerSamples();
    if (!speakers.length) return toastr.info('말투를 모을 만큼 대사가 쌓인 캐릭터가 없어요.');
    const memory = getMemory(true);
    const chatId = ctx().getCurrentChatId();
    const existing = speakers.map(sp => castFind(memory, sp.name)).filter(m => m && m.speech && !m.lockSpeech);
    let overwrite = false;
    if (existing.length) {
        overwrite = await lmConfirm('말투 다시 모으기',
            `이미 말투 설명이 있는 인물 ${existing.length}명(${existing.map(m => m.name).join(', ')})도 원본 대사를 보고 새로 고칠까요?\n\n"아니요"를 누르면 비어 있는 칸만 채우고 대사 샘플만 더해요. 잠근 인물은 어느 쪽이든 건드리지 않아요.`);
        if (blockedAfterAsk(chatId)) return;
    }
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    pushHistory(memory, '말투 다시 모으기');
    let speechDone = 0;
    let quotesDone = 0;
    let addressDone = 0;
    const names = [];
    try {
        for (let k = 0; k < speakers.length; k++) {
            if (abortController.signal.aborted || !stillSameChat(chatId)) break;
            const sp = speakers[k];
            const s_addr = getSettings().addressEnabled ? ',"self":"...","calls":[{"to":"...","term":"...","note":"..."}]' : '';
            setProgress(`원본 대사에서 말투·호칭 모으는 중 ${k + 1}/${speakers.length} (${sp.name})`);
            const system = `${getPrompt('voice', { name: sp.name })}

Reply with only:
<voice>
{"speech":"...","quotes":["..."]${s_addr}}
</voice>${s_addr ? `
"self": the first-person word ${sp.name} uses for themself in these lines, copied exactly in its script (俺 or 오레, 僕 or 보쿠, 私 or 와타시, 拙者, 本座, 在下, 저, 소인 ..., or their own name or a kinship word when they talk about themselves that way: 언니가, お姉ちゃん, 姐姐); omit if not shown or only a plain I / 我 / 나.
"calls": what ${sp.name} calls each other person in these lines, one object per person and term: a second-person word (お前 or 오마에, 貴様 or 키사마, 君 or 키미, 您, 阁下, 너, 당신, 자네), a name with its honorific or vocative ending (-씨, -아/-야, -さん, -ちゃん, 小-, 阿-), a kinship word for a non-relative (오빠, 언니, お兄ちゃん, 哥哥), a title (선배, 先輩, 师兄, my lord), a nickname or a pet name. "to" is the person's name (use ${ctx().name1} for the user's character). Add "note" only for a term that is not the usual one (when angry, in private, teasing). Copy the words from the lines; never guess or translate them.` : ''}`;
            const user = `<samples character="${esc(sp.name)}"${sp.total ? ` note="${sp.items.length} of ${sp.total} messages, spread across the whole story"` : ''}>
${sp.items.map(it => `[#${it.i}] ${it.text}`).join('\n\n')}
</samples>`;
            let parsed = null;
            try {
                const out = await callModel(system, user, { task: 'character', writesMemory: true, expectTag: 'voice' });
                parsed = parseRecords(extractTag(out, 'voice') ?? out)[0];
            } catch (err) {
                if (String(err?.message) === 'aborted') throw err;
                logActivity('compress', `${sp.name}의 말투를 모으지 못했어요: ${errorDetail(err)}`, 'warn');
                continue;
            }
            if (!parsed || typeof parsed !== 'object') {
                // The counting pass does not need the model's answer.
                if (s_addr) addressDone += localAddress(memory, castGet(memory, sp.name), sp.items.map(it => it.text).join('\n'), sp.items[sp.items.length - 1]?.i ?? memory.cursor, { toUser: !ensembleCardName(memory) && !ctx().groupId }).added.length;
                continue;
            }
            const member = castGet(memory, sp.name);
            const speech = typeof parsed.speech === 'string' ? parsed.speech.trim() : '';
            if (speech.length >= 6 && !member.lockSpeech && (!member.speech || overwrite)) {
                member.speech = clipAtBreak(speech, 600);
                speechDone++;
            }
            quotesDone += addQuotesFromSamples(member, parsed.quotes, sp.items);
            if (s_addr) {
                const said = sp.items.map(it => it.text).join('\n');
                const at = sp.items[sp.items.length - 1]?.i ?? memory.cursor;
                addressDone += applyAddress(memory, member, parsed, said, at).added.length;
                addressDone += localAddress(memory, member, said, at, { toUser: !ensembleCardName(memory) && !ctx().groupId }).added.length;
            }
            names.push(sp.name);
        }
        if (!stillSameChat(chatId)) return;
        memory.castSeeded = true;
        await ctx().saveMetadata();
        refreshInjection();
        if (!speechDone && !quotesDone && !addressDone) {
            logActivity('compress', '원본에서 말투를 모았지만 새로 바뀐 게 없어요');
            toastr.info('새로 채운 말투나 대사 샘플이 없어요. 이미 다 채워져 있거나, AI 답을 읽지 못했어요.', '말투 모으기');
        } else {
            const msg = `${names.join(', ')} · 말투 ${speechDone}명 · 대사 샘플 ${quotesDone}줄${addressDone ? ` · 호칭 ${addressDone}개` : ''}`;
            logActivity('compress', `원본에서 말투 다시 모음: ${msg}`);
            toastr.success(msg, '말투를 다시 모았어요');
        }
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info('중지했어요. 그때까지 모은 건 저장되지 않았어요.');
        else reportError('말투 모으기 실패', err);
        // Nothing half-done is kept: roll back to the snapshot taken above.
        const last = memory.history.pop();
        if (last) Object.assign(memory, JSON.parse(last.snap));
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        updateStatus();
    }
}

// ---------------------------------------------------------------- backfill "관계·변화" for older memories
// Memories summarized before 1.9.76 have no relation captions and no change records. This
// reads the stored summaries (not the original messages) and fills both in.

function shiftlessEpisodes(memory) {
    const have = new Set((memory.shifts || []).map(x => x.episodeId).filter(Boolean));
    return memory.timeline.filter(n => !have.has(n.id) && !n.shiftScan && String(n.text || '').trim() && !n.blocked);
}

function unlabeledRelations(memory) {
    return memory.ledger.entries.filter(e => e.cat === 'relation' && e.value && (!e.label || !e.tone));
}

async function runFindShifts() {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const memory = getMemory(true);
    const chatId = ctx().getCurrentChatId();
    const episodes = shiftlessEpisodes(memory);
    const relations = unlabeledRelations(memory);
    if (!episodes.length && !relations.length) return toastr.info('찾을 게 없어요. 모든 기억에 관계·변화가 이미 정리돼 있어요.', '관계·변화 찾기');
    const groups = [];
    let cur = [];
    let size = 0;
    for (const n of episodes) {
        const len = n.text.length;
        if (cur.length && (cur.length >= 8 || size + len > 9000)) { groups.push(cur); cur = []; size = 0; }
        cur.push(n);
        size += len;
    }
    if (cur.length) groups.push(cur);
    const relCalls = Math.ceil(relations.length / 40);
    const calls = groups.length + relCalls;
    const ok = await lmConfirm('관계·변화 찾기',
        `저장된 요약을 읽고 관계도에 쓸 짧은 사이 이름과 감정·관계 변화를 채워요. 원본 메시지는 다시 읽지 않아요.<br><br>요약 ${episodes.length}개 · 관계 항목 ${relations.length}개 · 모델 호출 약 ${calls}번<br>이미 정리된 요약과 직접 고친 내용은 건드리지 않아요.`,
        { okButton: '찾기', cancelButton: '취소' });
    if (!ok || blockedAfterAsk(chatId)) return;
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    pushHistory(memory, '관계·변화 찾기');
    let found = 0;
    let labeled = 0;
    let step = 0;
    try {
        for (const group of groups) {
            if (abortController.signal.aborted || !stillSameChat(chatId)) break;
            setProgress(`관계·변화 찾는 중 ${++step}/${calls}`);
            const ids = new Map(group.map((n, i) => [`E${i + 1}`, n]));
            const system = `You read the stored memory notes of a long interactive story and list the lasting changes they record. Use only what the notes say; do not guess.

Reply with only this block:
${CHANGES_FORMAT.trim()}
Add "episode":"<the id of the note it comes from, like E2>" to every change.`;
            const user = `${frameText(memory.frame) ? `<story_frame>\n${frameText(memory.frame)}\n</story_frame>\n\n` : ''}${[...ids].map(([id, n]) => `<note id="${id}"${n.when ? ` when="${esc(n.when)}"` : ''}>\n${n.title}\n${n.text}\n</note>`).join('\n\n')}

Write the <changes> block now. Go through the notes in order; use [] if none of them shows a lasting change.`;
            let out = '';
            try {
                out = await callModel(system, user, { task: 'character', writesMemory: true, expectTag: 'changes' });
            } catch (err) {
                if (String(err?.message) === 'aborted') throw err;
                logActivity('compress', `관계·변화를 찾지 못한 구간이 있어요: ${errorDetail(err)}`, 'warn');
                continue;
            }
            for (const raw of parseJsonLenient(extractTag(out, 'changes') || '') || []) {
                const c = normShift(raw);
                if (!c) continue;
                const node = ids.get(String(raw.episode || '').trim().toUpperCase()) || group[group.length - 1];
                addShifts(memory, [c], { from: node.from, to: node.to }, node.id);
                found++;
            }
            group.forEach(n => { n.shiftScan = true; });
        }
        for (let i = 0; i < relations.length; i += 40) {
            if (abortController.signal.aborted || !stillSameChat(chatId)) break;
            setProgress(`관계 이름 붙이는 중 ${++step}/${calls}`);
            const chunk = relations.slice(i, i + 40);
            const system = `For each relationship below, give a caption for a TV drama relationship chart.
Reply with only:
<labels>
[{"id":"R1","label":"<caption>","tone":"<kind>"}]
</labels>
${relationLabelGuide(RELATION_LABEL_GUIDE.replace('as the story so far shows it, not just this scene', 'as its description shows it'))}
Base it only on the description. Keep names out of the label.`;
            const user = chunk.map((e, k) => `R${k + 1}: ${e.key}: ${e.value}`).join('\n');
            let out = '';
            try {
                out = await callModel(system, user, { task: 'character', writesMemory: true, expectTag: 'labels' });
            } catch (err) {
                if (String(err?.message) === 'aborted') throw err;
                logActivity('compress', `관계 이름을 붙이지 못했어요: ${errorDetail(err)}`, 'warn');
                continue;
            }
            for (const r of parseJsonLenient(extractTag(out, 'labels') || '') || []) {
                const k = Number(String(r?.id || '').replace(/\D/g, '')) - 1;
                const entry = chunk[k];
                if (!entry) continue;
                const tag = relationTag('relation', r);
                if (tag.label && !entry.label) { entry.label = tag.label; labeled++; }
                if (tag.tone && !entry.tone) entry.tone = tag.tone;
            }
        }
        if (!stillSameChat(chatId)) return;
        await ctx().saveMetadata();
        const msg = `변화 ${found}개 · 관계 이름 ${labeled}개`;
        logActivity('compress', `관계·변화 찾기: ${msg}`);
        if (found || labeled) toastr.success(msg, '관계·변화를 채웠어요');
        else toastr.info('새로 찾은 변화가 없어요. 요약에 뚜렷한 변화가 적혀 있지 않거나, AI 답을 읽지 못했어요.', '관계·변화 찾기');
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info('중지했어요. 그때까지 찾은 건 저장되지 않았어요.');
        else reportError('관계·변화 찾기 실패', err);
        const last = memory.history.pop();
        if (last) Object.assign(memory, JSON.parse(last.snap));
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        updateStatus();
    }
}

const PERSONALITY_RE = /personality|temperament|became (?:more |much )?(?:kind|gentle|soft|cold|warm|sweet|caring|cheerful|shy|bold|open)|is now (?:more )?(?:kind|gentle|soft|cold|warm|sweet|caring|cheerful|shy|bold)|성격|다정해|상냥해|부드러워|차가워|냉정해|변했|性格|優しく|冷たく|变得/i;

function characterEntries(memory) {
    return memory.ledger.entries.filter(e => e.cat === 'character' && !e.pinned && e.value);
}

async function proposeCharacterClean(memory) {
    const entries = characterEntries(memory);
    const changes = [];
    const cast = castText(memory, { quotes: false });
    for (let i = 0; i < entries.length; i += 30) {
        if (abortController?.signal.aborted) throw new Error('aborted');
        const chunk = entries.slice(i, i + 30);
        setProgress(`인물 기록 살펴보는 중 ${Math.min(i + 30, entries.length)}/${entries.length}`);
        const system = `${getPrompt('charClean')}

Reply with only the entries you changed (leave out the ones that are already fine):
<entries>
[{"key":"<exact key>","value":"<the complete tidied value>"}]
</entries>`;
        const user = [
            cast && `<character_sheet>\n${cast}\n</character_sheet>`,
            `<character_entries>\n${JSON.stringify(chunk.map(e => ({ key: e.key, value: e.value })), null, 1)}\n</character_entries>`,
        ].filter(Boolean).join('\n\n');
        const out = await callModel(system, user, { task: 'character', writesMemory: true, expectTag: 'entries' });
        for (const x of parseJsonLenient(extractTag(out, 'entries') || '') || []) {
            const e = chunk.find(en => en.key.toLowerCase() === String(x?.key || '').toLowerCase());
            const value = String(x?.value || '').trim();
            if (e && value && value !== e.value && value.length >= 4) changes.push({ id: e.id, key: e.key, before: e.value, after: value });
        }
    }
    return changes;
}

async function cleanCharacterEntries() {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const memory = getMemory(true);
    if (!characterEntries(memory).length) return toastr.info('기록부에 정리할 인물 항목이 없어요. (고정한 항목은 건드리지 않아요)');
    const chatId = ctx().getCurrentChatId();
    const c = ctx();
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    let changes = [];
    try {
        changes = await proposeCharacterClean(memory);
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info('중지했어요.');
        else reportError('인물 기록 정리 실패', err);
        return;
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
    }
    if (!stillSameChat(chatId)) return;
    if (!changes.length) return toastr.success('인물 기록에 성격을 다시 쓴 부분이 없어요. 그대로 둘게요.', APP_NAME);
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="lm-root lm-manager"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>인물 기록 정리 미리보기</h3></div>
      <p class="lm-hint lm-pane-intro">성격을 새로 규정한 표현을 걷어내고, 상태·상황·실제 사건은 남겼어요. 적용해도 되돌리기로 원래대로 돌릴 수 있어요.</p>
      <div class="lm-results">${changes.map(ch => `<article class="lm-result lm-diff"><header><b>${esc(ch.key)}</b></header><p class="lm-diff-before">${esc(ch.before)}</p><p class="lm-diff-after">${esc(ch.after)}</p></article>`).join('')}</div></div>`;
    applyThemeMode(wrap.firstElementChild);
    const ok = await new c.Popup(wrap, c.POPUP_TYPE.CONFIRM, '', { okButton: `${changes.length}개 적용`, cancelButton: '취소', wide: true, allowVerticalScrolling: true, leftAlign: true }).show();
    if (ok !== c.POPUP_RESULT.AFFIRMATIVE || !stillSameChat(chatId)) return;
    pushHistory(memory, '인물 기록 정리');
    for (const ch of changes) {
        const e = memory.ledger.entries.find(en => en.id === ch.id);
        if (e) e.value = ch.after;
    }
    await ctx().saveMetadata();
    refreshInjection();
    updateStatus();
    logActivity('compress', `인물 기록 ${changes.length}개 정리`);
    toastr.success(`인물 기록 ${changes.length}개를 정리했어요.`, APP_NAME);
}

function castHealth(memory) {
    const s = getSettings();
    const cast = (memory.cast || []).filter(m => m.name);
    const withCore = cast.filter(m => m.core).length;
    const withSpeech = cast.filter(m => m.speech).length;
    const quoteAvg = cast.length ? cast.reduce((n, m) => n + m.quotes.length, 0) / cast.length : 0;
    const charEntries = characterEntries(memory);
    const suspicious = charEntries.filter(e => PERSONALITY_RE.test(e.value)).length;
    return [
        { ok: s.voiceEnabled, label: '캐해 보존', detail: s.voiceEnabled ? '켜짐' : '꺼져 있어서 캐해가 AI에게 안 가요', fix: s.voiceEnabled ? null : ['voiceOn', '켜기'] },
        { ok: cast.length > 0 && withCore === cast.length, label: '핵심 캐해', detail: cast.length ? `${withCore}/${cast.length}명 채워짐` : '아직 정리된 인물이 없어요', fix: cast.length && withCore === cast.length ? null : ['extract', '카드에서 정리'] },
        { ok: cast.length > 0 && withSpeech === cast.length, label: '말투 · 호칭', detail: cast.length ? `${withSpeech}/${cast.length}명 채워짐` : '비어 있어요', fix: ['harvest', '원본에서 모으기'] },
        { ok: quoteAvg >= 3, label: '대사 샘플', detail: cast.length ? `인물당 평균 ${quoteAvg.toFixed(1)}줄` : '비어 있어요', fix: quoteAvg >= 3 ? null : ['harvest', '원본에서 모으기'] },
        { ok: s.keepRecent >= 40, label: '최근 원본 유지', detail: `${s.keepRecent}개 · 40개 이상이면 AI가 실제 대사를 더 많이 봐요`, fix: s.keepRecent >= 40 ? null : ['keep40', '40개로'] },
        { ok: s.checkContradictions && s.checkCharacter, label: '캐해 검사', detail: s.checkContradictions && s.checkCharacter ? '켜짐' : '꺼짐 · 켜면 답변마다 요약 모델을 1번 더 불러요', fix: s.checkContradictions && s.checkCharacter ? null : ['checkOn', '켜기'] },
        { ok: suspicious === 0, label: '인물 기록', detail: charEntries.length ? `${charEntries.length}개 중 성격을 다시 쓴 것 같은 항목 ${suspicious}개` : '인물 항목 없음', fix: charEntries.length ? ['clean', '정리하기'] : null },
    ];
}

function castHealthHtml(memory) {
    const rows = castHealth(memory);
    const bad = rows.filter(r => !r.ok).length;
    return `<div class="lm-health-head"><b>캐해 점검</b><span class="lm-hint">${bad ? `손볼 곳 ${bad}개` : '모두 좋아요'}</span></div>
      ${rows.map(r => `<div class="lm-health-row ${r.ok ? 'ok' : 'bad'}"><i class="lm-dot" aria-hidden="true"></i><span class="lm-health-label">${r.label}</span><span class="lm-health-detail">${esc(r.detail)}</span>${r.fix ? `<button type="button" class="lm-chipbtn" data-cast-fix="${r.fix[0]}">${r.fix[1]}</button>` : ''}</div>`).join('')}`;
}

// A single card that voices several people (다인봇, simulation, RPG): its name labels every AI
// message but is not a character. Recognised when the cast lists two or more characters and none
// of them is the card's name. Group chats are not this case: there each card is one speaker.
// The user can say so in 작품 설정; otherwise "auto" looks at what the card described and the cast.
function ensembleCardName(memory) {
    const c = ctx();
    if (c.groupId || !memory) return '';
    const card = String(c.name2 || '').trim();
    if (!card) return '';
    const kind = memory.frame?.cardKind || 'auto';
    if (kind === 'single') return '';
    if (kind === 'ensemble') return card;
    const norm = (x) => String(x || '').trim().toLowerCase();
    // Reading the card found several people and none of them was the card itself.
    if (memory.ensembleSeen && norm(memory.ensembleSeen) === norm(card)) return card;
    const others = (memory.cast || []).map(m => norm(m.name)).filter(n => n && n !== norm(c.name1));
    // A cast entry named after the card that has no personality from the card was made by
    // collecting voices from the card's messages: it does not make the card one person.
    const cardMember = (memory.cast || []).find(m => norm(m.name) === norm(card));
    const cardIsPerson = cardMember && String(cardMember.core || '').trim();
    if (cardIsPerson) return '';
    return others.filter(n => n !== norm(card)).length >= 2 ? card : '';
}

async function maybeSeedCast(chatId) {
    const s = getSettings();
    const memory = getMemory(true);
    if (!s.voiceEnabled || memory.castSeeded || memory.cast.some(m => m.core)) return;
    memory.castSeeded = true;
    if (!cardCharacters().length) return;
    try {
        setProgress('캐릭터 카드에서 캐해 정리 중…');
        const list = await extractCast(memory);
        if (!stillSameChat(chatId)) return;
        const card = String(ctx().name2 || '').trim().toLowerCase();
        const named = list.map(x => String(x?.name || '').trim().toLowerCase()).filter(Boolean);
        if (!ctx().groupId && card && named.length >= 2 && !named.includes(card)) memory.ensembleSeen = ctx().name2;
        const n = mergeCast(memory, list);
        await ctx().saveMetadata();
        logActivity('compress', `캐해 정리: ${list.map(x => x.name).join(', ')} (${n}명)`);
    } catch (err) {
        if (String(err?.message) === 'aborted') throw err;
        console.warn(LOG_PREFIX, 'cast seed skipped', err);
        logActivity('compress', `캐해 정리를 건너뛰었어요: ${errorDetail(err)}`, 'warn');
    }
}

