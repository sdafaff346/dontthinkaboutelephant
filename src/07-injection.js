// ---------------------------------------------------------------- avoid words
// Long chats keep handing old wording back to the model: recalled original lines, voice samples
// and the recent replies themselves all carry it, so a tic or a word the user banned keeps coming
// back. Words on the user's list are taken out of everything this extension injects and, if
// wanted, out of the chat history sent with the request (the saved chat is not touched).
// v2.8.30: a banned word goes together with its ending (한숨을, purring): cutting out only the
// word left broken bits ("을", "ing") in what the AI reads. It is not taken out of the inside of
// another word (string is not "ring").
function bannedPattern(word) {
    const body = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const LATIN = 'A-Za-z0-9\\u00C0-\\u024F';
    const isLatin = (ch) => new RegExp(`[${LATIN}]`).test(ch);
    if (/^[가-힣]$/.test(word)) return `(?<![가-힣])${body}${LONE_TAIL}`;
    const before = isLatin(word[0]) ? `(?<![${LATIN}])` : '';
    const last = word[word.length - 1];
    const after = isLatin(last) ? `(?:['’]s|s|es|ed|ing|ly)?(?![${LATIN}])` : /[가-힣]/.test(last) ? '[가-힣]{0,6}' : '';
    return before + body + after;
}

let bannedCache = { src: null, list: [], re: null };
function bannedList() {
    const src = String(getSettings().bannedWords || '');
    if (bannedCache.src !== src) {
        const list = [...new Set(src.split(/[\n,，、]+/).map(w => w.trim()).filter(w => w.length >= 1).slice(0, 200))]
            .sort((a, b) => b.length - a.length);
        bannedCache = { src, list, re: list.length ? new RegExp(list.map(bannedPattern).join('|'), 'gi') : null };
    }
    return bannedCache;
}

function hasBanned(text) {
    const { re } = bannedList();
    if (!re || !text) return false;
    re.lastIndex = 0;
    return re.test(String(text));
}

function scrubBanned(text) {
    const { re } = bannedList();
    if (!re || !text) return text;
    re.lastIndex = 0;
    return String(text).replace(re, '').replace(/[ \t]{2,}/g, ' ').replace(/ ([,.!?…])/g, '$1');
}

function bannedNote() {
    const s = getSettings();
    const { list } = bannedList();
    if (!s.bannedTellModel || !list.length) return '';
    return `[Style: never use these words or expressions; write the idea another way: ${list.slice(0, 40).join(', ')}]`;
}

// Finds wording the AI keeps repeating in its recent replies, so the user can put it on the avoid
// list. Plain word counts mostly surface names ("깡은"), grammar ("있던", "내가") and story nouns
// ("소파"), which are not what anyone wants to ban. So: names and their particle forms are dropped,
// single words are kept only when they look like descriptive modifiers (서늘한, 나지막이, 가볍게),
// longer phrases rank above single words, and an optional model pass picks the real tics
// (오존 냄새, 입꼬리가 미세하게) out of the candidates.

const KO_JOSA = /(으로써|으로서|에게서|한테서|에서는|에게는|으로는|으로|에게|에서|한테|까지|부터|처럼|보다|이랑|하고|이나|이며|에는|와는|과는|은|는|이|가|을|를|의|에|와|과|도|만|로|랑|야)$/;
const KO_STOP = new Set(('그는 그녀는 그가 그녀가 그의 그녀의 그를 그녀를 그리고 하지만 그러나 그래서 그런데 그러자 그때 그건 그게 이건 이게 저건 '
    + '있었다 했다 있는 없는 있던 없던 있을 없을 있어 없어 있다 없다 있고 없고 있지 없지 않은 않는 않았다 않고 않아 했던 하는 하던 한 할 해 하고 하며 하자 '
    + '것이 것을 것은 것도 것처럼 수 더 또 이 그 저 다시 다른 대신 위에 아래 앞에 뒤에 옆에 안에 밖에 사이 쪽으로 내가 네가 나는 너는 나를 너를 나의 너의 내 네 '
    + '우리 우리는 우리가 모두 모든 조금 많이 아주 정말 너무 이미 아직 바로 계속 함께 같은 같이 없이 그저 단지 오직 이제 지금 여기 거기 저기 '
    + '말했다 물었다 대답했다 생각했다 보았다 봤다 왔다 갔다 됐다 되었다 되는 된 될 듯 듯이 채 때 때문에 동안 순간 정도 만큼 '
    + 'the a an and to of in on at for with he she his her him was were is are be been it its that this you your i my me we our they their them as by from but or not so then just').split(/\s+/));
// Endings of descriptive words: 서늘한, 가볍게, 조용히, 나지막이, 슬며시, 은근스레, 아련한.
const MODIFIER_END = /(스레|스럽게|스러운|스러이|롭게|로운|하게|한|히|게|듯이|듯|적인|적으로|며시|그시|직이|막이|다랗게|다란)$/;
const LONG_JOSA = /(으로써|으로서|에게서|한테서|에서는|에게는|으로는|으로|에게|에서|한테|까지|부터|처럼|보다|이랑|하고|이나|이며|에는|와는|과는)$/;

function stemKo(w) {
    const stem = w.replace(KO_JOSA, '');
    return stem.length >= 1 ? stem : w;
}

function properNames() {
    const c = ctx();
    const m = getMemory(false);
    const list = [c.name1, c.name2, ...(c.groupId ? (c.groups?.find(g => g.id === c.groupId)?.members || []).map(a => c.characters?.find(ch => ch.avatar === a)?.name) : [])];
    if (m) {
        list.push(...(m.cast || []).map(x => x.name));
        list.push(...(m.wiki?.pages || []).map(x => x.title));
        for (const e of m.events || []) { list.push(...(e.characters || []), e.place); }
    }
    const out = new Set();
    for (const raw of list) {
        for (const part of String(raw || '').toLowerCase().split(/[\s,·/()]+/)) if (part.length >= 1) out.add(part);
    }
    return out;
}

function recentReplies(limit) {
    const c = ctx();
    const msgs = [];
    for (let i = c.chat.length - 1; i >= 0 && msgs.length < limit; i--) {
        const m = c.chat[i];
        if (!m || m.is_user || isQrMessage(m) || (m.is_system && !m.extra?.lm_hidden)) continue;
        msgs.push(stripMessage(m.mes));
    }
    return msgs;
}

function findRepeatedPhrases({ replies = 40, top = 24, pool = false } = {}) {
    const msgs = recentReplies(replies);
    if (msgs.length < 5) return { scanned: msgs.length, phrases: [], texts: msgs };
    const names = properNames();
    const isName = (w) => names.has(w) || names.has(stemKo(w));
    const isStop = (w) => KO_STOP.has(w) || KO_STOP.has(stemKo(w)) || /^\d+$/.test(w) || w.length < 2 && !/[가-힣]/.test(w);
    const counts = new Map();
    for (const text of msgs) {
        const words = text.toLowerCase().replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/).filter(Boolean);
        const seen = new Set();
        for (let n = 1; n <= 5; n++) {
            for (let i = 0; i + n <= words.length; i++) {
                const gram = words.slice(i, i + n);
                if (gram.some(isName)) continue;
                if (gram.every(isStop)) continue;
                if (n === 1) {
                    const w = gram[0];
                    if (w.length < 2) continue;
                    // A lone word with a particle is a noun in a sentence (손을, 시선이, 소파): story, not style.
                    if (/[가-힣]/.test(w) && (LONG_JOSA.test(w) || !MODIFIER_END.test(w))) continue;
                    if (/^[a-z'-]+$/.test(w) && !/ly$/.test(w)) continue;
                }
                // Phrases must not start or end on a bare grammar word ("그는 천천히" → just "천천히").
                if (n > 1 && (isStop(gram[0]) || isStop(gram[n - 1]))) continue;
                seen.add(gram.join(' '));
                // Count "오존 냄새가" and "오존 냄새." as the same "오존 냄새".
                if (n > 1 && /[가-힣]/.test(gram[n - 1])) {
                    const tail = stemKo(gram[n - 1]);
                    if (tail !== gram[n - 1] && tail.length >= 1) seen.add([...gram.slice(0, -1), tail].join(' '));
                }
            }
        }
        for (const g of seen) counts.set(g, (counts.get(g) || 0) + 1);
    }
    const minShare = (g) => (g.includes(' ') ? 0.15 : 0.3);
    let phrases = [...counts.entries()]
        .filter(([g, n]) => n >= 3 && n / msgs.length >= (pool ? minShare(g) * 0.6 : minShare(g)))
        .map(([g, n]) => {
            const len = g.split(' ').length;
            return { text: g, replies: n, share: n / msgs.length, score: n * (1 + 0.6 * (len - 1)) };
        })
        .sort((a, b) => b.score - a.score || b.text.length - a.text.length);
    // Drop a short phrase when a longer one containing it is about as frequent.
    phrases = phrases.filter(p => !phrases.some(q => q !== p && q.text.length > p.text.length && q.text.includes(p.text) && q.replies >= p.replies * 0.8));
    return { scanned: msgs.length, phrases: phrases.slice(0, top), texts: msgs };
}

function phraseContext(texts, phrase) {
    const low = phrase.toLowerCase();
    for (const t of texts) {
        const i = t.toLowerCase().indexOf(low);
        if (i >= 0) return t.slice(Math.max(0, i - 30), i + phrase.length + 30).replace(/\s+/g, ' ').trim();
    }
    return '';
}

const REPEAT_KINDS = ['감각 묘사', '몸짓·표정', '습관적 수식어', '상투적 비유', '말버릇', '기타'];

// Model pass: from the counted candidates, keep the stylistic tics and say why.
async function pickTicsWithModel(found, { signal = null } = {}) {
    const pool = found.phrases.slice(0, 120);
    if (!pool.length) return [];
    const list = pool.map((p, i) => `${i + 1}. ${p.text} (in ${p.replies} of ${found.scanned} replies) — "${phraseContext(found.texts, p.text)}"`).join('\n');
    const system = `You help a roleplay writer find the stock phrases an AI keeps reusing. You get phrases that recur across the AI's recent replies, each with how often and one example.

Pick only stylistic tics worth banning:
- clichéd sensory description (a smell of ozone, a chill in the air, a metallic tang)
- stock body language and expressions (the corner of the mouth lifting slightly, a breath caught, eyes darkening)
- habitual filler modifiers and adverbs (slowly, quietly, faintly, a low voice)
- overused metaphors and stock phrasings
- a narrator's verbal habits

Never pick: names of people or places, objects, places or terms that belong to this story, plain grammar words, ordinary words with no stylistic weight, or a character's deliberate catchphrase.

For each pick give the shortest form that still identifies the tic (drop trailing particles or endings when the core is clear), copied from the list text. Best first, at most 25.
Reply with lines only, in this format:
- phrase | category | reason
category is one of: ${REPEAT_KINDS.join(', ')}
reason is in Korean, under 15 words.`;
    const raw = await callModel(system, list, { task: 'helper', retries: 1, signal });
    const joined = found.texts.join('\n').toLowerCase();
    const names = properNames();
    const out = [];
    const seen = new Set();
    for (const line of String(raw || '').split('\n')) {
        const m = line.match(/^\s*[-*•]\s*(.+?)\s*\|\s*(.+?)\s*\|\s*(.+?)\s*$/);
        if (!m) continue;
        const text = m[1].replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
        const low = text.toLowerCase();
        // Must really occur in the replies, or the ban would never match anything.
        if (!text || seen.has(low) || !joined.includes(low)) continue;
        if (low.split(/\s+/).some(w => names.has(w) || names.has(stemKo(w)))) continue;
        seen.add(low);
        const base = pool.find(p => p.text.includes(low)) || pool.find(p => low.includes(p.text));
        const replies = base?.replies ?? found.texts.filter(t => t.toLowerCase().includes(low)).length;
        out.push({ text, kind: REPEAT_KINDS.includes(m[2].trim()) ? m[2].trim() : '기타', why: m[3].trim().slice(0, 60), replies, share: replies / found.scanned });
        if (out.length >= 25) break;
    }
    return out;
}

let repeatAi = null; // { chatId, at, picks, running }

async function openRepeatFinder() {
    const c = ctx();
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const chatId = chatMark();
    const found = findRepeatedPhrases({ top: 30 });
    const current = new Set(bannedList().list.map(w => w.toLowerCase()));
    const wrap = document.createElement('div');
    const rowHtml = (p, i, src) => `
    <label class="lm-repeat-row${p.kind ? ' ai' : ''}"><input type="checkbox" data-src="${src}" data-i="${i}" ${current.has(p.text.toLowerCase()) ? 'checked disabled' : ''}>
      <span class="lm-repeat-main"><span class="lm-repeat-text">${esc(p.text)}</span>${p.why ? `<small class="lm-repeat-why">${esc(p.why)}</small>` : ''}</span>
      ${p.kind ? `<span class="lm-chip lm-repeat-kind">${esc(p.kind)}</span>` : ''}
      <span class="lm-repeat-n">답변 ${p.replies}개</span></label>`;
    const render = () => {
        const a = repeatAi?.chatId === chatId ? repeatAi : null;
        wrap.innerHTML = `<div class="lm-root lm-manager lm-repeat"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>자주 반복되는 표현</h3></div>
  <p class="lm-hint lm-pane-intro">최근 AI 답변 ${found.scanned}개에서 여러 번 나온 표현이에요. 이름과 은·는·이·가 같은 말, 그냥 이야기 속 물건 이름은 빼고 찾아요. 고른 것을 금지어에 넣으면 코끼리가 넣는 기억과 (켜 두면) AI에게 보내는 최근 대화에서 빠져요. 저장된 채팅은 그대로예요.</p>
  <div class="lm-repeat-ai">
    ${a?.picks?.length ? `<div class="lm-repeat-head"><b>AI가 고른 상투 표현</b><small>${new Date(a.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}에 고름 · 미리 체크해 뒀어요</small><span class="lm-spacer"></span><button type="button" class="lm-link-btn" id="lm_rep_ai">다시 고르기</button></div>
      <div class="lm-repeat-list">${a.picks.map((p, i) => rowHtml(p, i, 'ai')).join('')}</div>`
        : a?.running ? '<div class="lm-repeat-head"><b>AI가 고르는 중이에요…</b><small>창을 닫아도 계속돼요. 끝나면 알려줄게요.</small></div>'
            : a && !a.picks?.length ? `<div class="lm-repeat-head"><b>AI가 보기엔 상투 표현이 따로 없어요.</b><span class="lm-spacer"></span><button type="button" class="lm-link-btn" id="lm_rep_ai">다시 고르기</button></div>`
                : `<button type="button" class="menu_button lm-btn lm-btn-primary" id="lm_rep_ai" ${found.scanned < 5 ? 'disabled' : ''}>${icon('sparkle')}<span>AI가 상투 표현 골라 주기</span></button><small class="lm-hint">"오존 냄새", "입꼬리가 미세하게"처럼 버릇이 된 묘사만 골라요. 요약 모델로 한 번 요청해요.</small>`}
  </div>
  <div class="lm-repeat-head"><b>자주 나온 표현</b><small>횟수로만 찾은 거라 이야기에 꼭 필요한 말도 섞여 있어요</small></div>
  ${found.phrases.length ? `<div class="lm-repeat-list">${found.phrases.map((p, i) => rowHtml(p, i, 'count')).join('')}</div>`
        : `<div class="lm-empty">${found.scanned < 5 ? 'AI 답변이 5개 이상 쌓이면 찾을 수 있어요.' : '눈에 띄게 반복되는 표현이 없어요.'}</div>`}
</div>`;
        applyThemeMode(wrap.firstElementChild);
        if (a?.picks?.length) wrap.querySelectorAll('input[data-src="ai"]:not(:disabled)').forEach(el => { el.checked = true; });
    };
    render();
    wrap.addEventListener('click', (e) => {
        if (!e.target.closest('#lm_rep_ai')) return;
        e.preventDefault();
        if (repeatAi?.running) return;
        repeatAi = { chatId, running: true, picks: null, at: 0 };
        render();
        (async () => {
            try {
                const pool = findRepeatedPhrases({ top: 120, pool: true });
                const picks = await pickTicsWithModel(pool);
                repeatAi = { chatId, running: false, picks, at: Date.now() };
                if (wrap.isConnected) render();
                else toastr.success(`AI가 상투 표현 ${picks.length}개를 골랐어요. 반복 표현 찾기를 다시 열면 보여요.`, APP_NAME, { timeOut: 7000 });
            } catch (err) {
                repeatAi = null;
                if (wrap.isConnected) render();
                reportError('상투 표현 고르기 실패', err);
            }
        })();
    });
    const result = await new c.Popup(wrap, c.POPUP_TYPE.CONFIRM, '', { okButton: '금지어에 넣기', cancelButton: '닫기', wide: true, allowVerticalScrolling: true, leftAlign: true }).show();
    if (result !== c.POPUP_RESULT.AFFIRMATIVE) return;
    const a = repeatAi?.chatId === chatId ? repeatAi : null;
    const picked = [...wrap.querySelectorAll('.lm-repeat-row input:checked:not(:disabled)')]
        .map(el => (el.dataset.src === 'ai' ? a?.picks : found.phrases)?.[Number(el.dataset.i)]?.text).filter(Boolean);
    const fresh = [...new Set(picked)].filter(t => !current.has(t.toLowerCase()));
    if (!fresh.length) return;
    const s = getSettings();
    s.bannedWords = [String(s.bannedWords || '').trim(), ...fresh].filter(Boolean).join('\n');
    c.saveSettingsDebounced();
    syncSettingInputs();
    refreshInjection();
    toastr.success(`금지어에 ${fresh.length}개를 넣었어요.`, APP_NAME);
}

// ---------------------------------------------------------------- injection

// ---------------------------------------------------------------- macros (v2.1.0)
// Some presets do not keep an extension's text where it is put (or the user wants it somewhere
// else), so each layer is also available as a macro. With "넣는 방식: 매크로" nothing is placed
// automatically and the layers go only where the macros are written in the preset.
const macroTexts = { main: '', anchor: '', recall: '' };
const ELEPHANT_MACROS = {
    elephantMemory: ['main', '코끼리: 항상 넣는 핵심 기억 (작품 설정, 인물, 핵심 사실, 지금까지의 이야기, 최근 요약, 기록부)'],
    elephantNow: ['anchor', '코끼리: 현재 상태 리마인더 (지금 장면, 바뀐 점, 말투)'],
    elephantRecall: ['recall', '코끼리: 이번 답변과 관련된 옛 기억 (회상)'],
    elephant: ['all', '코끼리: 핵심 기억 + 현재 상태 + 관련 옛 기억을 한 자리에'],
};
let macroNoticeShown = false;

function macroValue(which) {
    const s = getSettings();
    if (!memoryOn() || SAFE_MODE) return '';
    if (s.injectMode !== 'macro') {
        // Placed automatically as well: returning the text here would send it twice.
        if (!macroNoticeShown) {
            macroNoticeShown = true;
            logActivity('inject', '프리셋에 코끼리 매크로가 있어요. 설정 → 넣는 위치에서 넣는 방식을 "매크로"로 바꾸면 그 자리에 들어가요 (지금은 자동 위치에 넣고 매크로는 비워 둬요)', 'warn');
        }
        return '';
    }
    if (which === 'all') return [macroTexts.main, macroTexts.anchor, macroTexts.recall].filter(Boolean).join('\n\n');
    return macroTexts[which] || '';
}

function registerMacros() {
    const c = ctx();
    // With the experimental macro engine off, SillyTavern reads only the old list, so a macro put
    // only in the new registry stays in the prompt as raw {{elephantMemory}} (v2.7.4).
    const newEngine = c.powerUserSettings?.experimental_macro_engine !== false;
    for (const [name, [which, description]] of Object.entries(ELEPHANT_MACROS)) {
        try {
            if (c.macros?.register && newEngine) c.macros.register(name, { handler: () => macroValue(which), description, category: c.macros.category?.MISC || 'misc' });
            else if (c.registerMacro) c.registerMacro(name, () => macroValue(which), description);
        } catch (err) {
            console.warn(LOG_PREFIX, `macro ${name} not registered`, err);
        }
    }
}

// Puts one layer in the prompt (or only keeps it for its macro).
function placeLayer(key, which, text, position, depth, role = ROLES.system) {
    macroTexts[which] = text || '';
    const auto = getSettings().injectMode !== 'macro';
    ctx().setExtensionPrompt(key, auto ? text || '' : '', position, depth, false, role);
}

function refreshInjection() {
    const s = getSettings();
    const memory = memoryOn() && !SAFE_MODE ? getMemory(false) : null;
    if (!memory) {
        placeLayer(PROMPT_KEY_MAIN, 'main', '', POSITIONS.in_prompt, 0);
        placeLayer(PROMPT_KEY_ANCHOR, 'anchor', '', POSITIONS.in_chat, 0);
        placeLayer(PROMPT_KEY_RECALL, 'recall', '', POSITIONS.in_chat, 0);
        return;
    }
    const { main, anchor } = composeInjection(memory);
    const position = POSITIONS[s.injectPosition] ?? POSITIONS.in_prompt;
    placeLayer(PROMPT_KEY_MAIN, 'main', main, position, s.injectDepth, ROLES[s.injectRole] ?? ROLES.system);
    placeLayer(PROMPT_KEY_ANCHOR, 'anchor', anchor, POSITIONS.in_chat, s.anchorDepth);
    // Recall is found again before every reply; this only moves it when the mode changes.
    placeLayer(PROMPT_KEY_RECALL, 'recall', macroTexts.recall, POSITIONS.in_chat, s.recallDepth);
}

// ---------------------------------------------------------------- what went in (v2.1.0)
// What the last reply was given, layer by layer, and which old memories recall picked and why,
// so the user can see (and fix or mute) what the AI was shown instead of guessing.
let lastInjection = null;
let lastRecallResults = [];
// What made the last per-turn recall bigger or pick someone's memories (v2.6.0).
let lastRecallInfo = { reminisce: '', named: [] };

const SECTION_KO = [
    [/^Story frame/, '작품 설정'],
    [/^Characters: personality/, '인물 성격·말투'],
    [/^Whose personality/, '성격 기준'],
    [/^Established facts the story/, '핵심 사실'],
    [/^The story so far/, '지금까지의 이야기'],
    [/^Earlier chapters and episodes/, '옛 요약 목록 (제목만)'],
    [/^Recent timeline|^Timeline/, '최근 요약'],
    [/^Current situation|^Situation at/, '현재 상황'],
    [/^Must-remember|^Characters\]|^Relationships|^Open threads|^Established facts, world|^Important items|^Canon divergences/, '기록부'],
    [/^Foreshadowing|^Open foreshadowing|^Hooks/i, '복선'],
];

function memorySections(text) {
    const out = [];
    const body = String(text || '').replace(/^<story_(?:memory|notes)>[\s\S]*?\n\n/, '').replace(/<\/story_(?:memory|notes)>\s*$/, '');
    for (const chunk of body.split(/\n\n(?=\[)/)) {
        const head = (chunk.match(/^\[([^\]\n]+)\]/) || [])[1];
        if (!head) { if (out.length) out[out.length - 1].tokens += estTokens(chunk); continue; }
        const label = (SECTION_KO.find(([re]) => re.test(head)) || [null, head])[1];
        const prev = out.find(x => x.label === label);
        if (prev) prev.tokens += estTokens(chunk);
        else out.push({ label, tokens: estTokens(chunk) });
    }
    return out;
}

function recordInjection(type, recalled) {
    const s = getSettings();
    const memory = memoryOn() ? getMemory(false) : null;
    if (!memory) { lastInjection = null; return; }
    const view = layeredView(memory);
    lastInjection = {
        at: Date.now(),
        chatId: ctx().getCurrentChatId?.() ?? null,
        type: type || 'normal',
        mode: s.injectMode === 'macro' ? 'macro' : 'auto',
        main: { tokens: estTokens(macroTexts.main), sections: memorySections(macroTexts.main), core: view.timeline.length, earlier: (view.earlier || []).length },
        anchor: { tokens: estTokens(macroTexts.anchor) },
        recall: {
            tokens: estTokens(recalled || ''),
            reminisce: lastRecallInfo.reminisce || '',
            named: [...(lastRecallInfo.named || [])],
            items: lastRecallResults.map(r => ({
                kind: r.item.kind,
                from: r.item.from,
                to: r.item.to,
                when: r.item.when || '',
                text: String(r.item.display || '').replace(/\s+/g, ' ').slice(0, 220),
                full: String(r.item.display || '').slice(0, 1500),
                score: Math.round((r.score || 0) * 100),
                why: r.why || '',
                ...(r.picked ? { picked: true } : {}),
            })),
        },
    };
}


function withTimeout(promise, ms) {
    let timer;
    return Promise.race([
        promise.finally(() => clearTimeout(timer)),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); }),
    ]);
}

// A small model rewrites the latest turn into concrete search queries so indirect
// references ("that time at the river") still find the right memories.
// Which language the stored memory is written in, so questions and recall queries in
// another language (e.g. a Korean question about English notes) can still be matched.
function scriptOf(text) {
    const t = String(text || '');
    const count = (re) => (t.match(re) || []).length;
    const hangul = count(/[가-힯]/g);
    const kana = count(/[぀-ヿ]/g);
    const han = count(/[一-鿿]/g);
    const latin = count(/[A-Za-z]/g);
    const total = hangul + kana + han + latin || 1;
    if (hangul / total > 0.3) return 'Korean';
    if (kana / total > 0.1) return 'Japanese';
    if (han / total > 0.3) return 'Chinese';
    if (latin / total > 0.3) return 'English';
    return '';
}

function memoryLanguage(memory) {
    const map = { en: 'English', ko: 'Korean', ja: 'Japanese', zh: 'Simplified Chinese' };
    const set = map[getSettings().language];
    if (set) return set;
    const sample = [memory?.saga?.text, ...(memory?.timeline || []).slice(-3).map(n => n.text), ...(memory?.events || []).slice(-5).map(e => e.text)]
        .filter(Boolean).join(' ').slice(0, 3000);
    const lang = scriptOf(sample);
    return lang === 'Chinese' ? 'Simplified Chinese' : lang;
}

function sameLanguage(a, b) {
    if (!a || !b) return true;
    return a.replace('Simplified ', '') === b.replace('Simplified ', '');
}

async function expandQueries(memory, recentChat, signal = null) {
    const s = getSettings();
    if (!s.queryExpansion) return [];
    const msgs = (recentChat || []).filter(m => m && !m.is_system).slice(-3)
        .map(m => `${m.name || ''}: ${stripMessage(m.mes).slice(0, 1200)}`).join('\n\n');
    if (!msgs.trim()) return [];
    const terms = memory.ledger.entries.slice(0, 60).map(e => e.key).join(', ');
    const memLang = memoryLanguage(memory);
    const cross = memLang && !sameLanguage(memLang, scriptOf(msgs)) ? ` The memory notes are written in ${memLang}, so write every query in ${memLang} as well (one line per language).` : '';
    const system = `${getPrompt('expand')}${cross} Reply with only: <queries>one query per line</queries>`;
    const user = `${terms ? `<known_terms>${terms}</known_terms>\n\n` : ''}<latest_messages>\n${msgs}\n</latest_messages>`;
    // v2.8.8: past the time limit the call is stopped instead of running on unused (and paid for).
    // SillyTavern's own current-API call cannot be stopped; a connection profile's can.
    const ctl = new AbortController();
    const stopWith = () => ctl.abort();
    signal?.addEventListener?.('abort', stopWith, { once: true });
    let out;
    try {
        out = await withTimeout(callModel(system, user, { task: 'recall', retries: 0, signal: ctl.signal }), s.expansionTimeoutMs);
    } finally {
        ctl.abort();
        signal?.removeEventListener?.('abort', stopWith);
    }
    return (extractTag(out, 'queries') || '').split('\n')
        .map(q => q.replace(/^[-*\d.)\s]+/, '').trim())
        .filter(q => q.length >= 2)
        .slice(0, cross ? 8 : 4);
}

// v2.8.0: a swipe or regenerate asks for the same turn again. With the setting on, the last
// search is used again when the user's side of the chat and the memory are unchanged: no query
// expansion or meaning-search calls, and the recall block stays the same for the prompt cache.
let lastRecallReuse = null;
const RECALL_REUSE_TYPES = new Set(['swipe', 'regenerate']);

function recallReuseKey(memory, base, noInput) {
    const s = getSettings();
    return [chatMark() ?? '', noInput ? 1 : 0, fnv1a(base), memoryFingerprint(memory), String(memory.recallMute || ''),
        rerankReady(), fnv1a(JSON.stringify([
            // v2.8.40: every setting and every part of the memory that decides what is found.
            Object.keys(s).filter(k => /^(recall|relevant|rerank|raw|vector|index|query|event|embed|archive)/i.test(k)).sort().map(k => [k, s[k]]),
            (memory.archive || []).map(a => [a?.id, a?.text, a?.rewound, a?.knownBy, a?.due]),
            (memory.events || []).map(e => [e?.id, e?.meaning, e?.from, e?.to]),
        ]))].join('|');
}

// v2.8.32: the chat was switched while the search ran: these memories are another story's.
// v2.8.40: or the extension was turned off, and the memories went in all the same.
function recallStopped(chatId) {
    const switched = !stillSameChat(chatId);
    if (!switched && memoryOn()) return false;
    lastRecallResults = [];
    lastRecallInfo = { reminisce: '', named: [] };
    picksSentFor = null;
    if (!switched) placeLayer(PROMPT_KEY_RECALL, 'recall', '', POSITIONS.in_chat, getSettings().recallDepth);
    return true;
}

async function refreshRecall(recentChat, { noInput = false, type = 'normal' } = {}) {
    const s = getSettings();
    const chatId = chatMark();
    lastRecallResults = [];
    lastRecallInfo = { reminisce: '', named: [] };
    // v2.7.0: memories the user picked go in first, even with automatic recall turned off.
    let picks = [];
    if (memoryOn()) {
        try { picks = picksForTurn(type); } catch (err) { console.warn(LOG_PREFIX, 'recall picks skipped', err); }
    }
    const memory = memoryOn() && s.recallEnabled ? getMemory(false) : null;
    let text = '';
    if (memory) {
        const started = Date.now();
        const base = recallQuery(recentChat, { noInput });
        const turn = { forTurn: true, focus: turnFocus(recentChat), recentChat };
        // The reply waits for this, so it has a hard time limit. Query expansion and meaning
        // search are extras; past the limit the keyword search (instant, no network) is used.
        // No new user message: the reply should continue the current scene, so recall stays
        // small and leaves out original dialogue, whose vivid lines the model tends to pick up.
        const noRaw = !s.recallRawDialogue || noInput;
        const topK = noInput ? Math.ceil(s.recallTopK / 2) : null;
        let reuseKey = null;
        try { if (s.recallReuseOnSwipe) reuseKey = recallReuseKey(memory, base, noInput); } catch (err) { console.warn(LOG_PREFIX, 'recall reuse key', err); }
        const reuse = reuseKey && RECALL_REUSE_TYPES.has(type) && lastRecallReuse?.key === reuseKey ? lastRecallReuse : null;
        const recallCtl = new AbortController();
        const full = reuse ? Promise.resolve({ ...reuse.outcome }) : (async () => {
            const queries = [base];
            try {
                if (!noInput) queries.push(...await expandQueries(memory, recentChat, recallCtl.signal));
            } catch (err) {
                console.warn(LOG_PREFIX, 'query expansion skipped', err);
            }
            return { ...(await hybridRecall(memory, queries, { noRaw, topK, ...turn })), queries: queries.length };
        })();
        let outcome;
        let late = false;
        try {
            outcome = await withTimeout(full, Math.max(1000, Number(s.recallMaxWaitMs) || 5000));
        } catch (err) {
            if (String(err?.message) !== 'timeout') console.warn(LOG_PREFIX, 'recall failed', err);
            late = String(err?.message) === 'timeout';
            recallCtl.abort();
            full.catch(() => {});
            outcome = { ...(await hybridRecall(memory, [base], { useDense: false, noRaw, topK, ...turn })), queries: 1 };
        }
        // v2.8.40: another chat or a switch turned off meanwhile: this search counts for nothing.
        if (recallStopped(chatId)) return '';
        if (!s.recallEnabled) outcome = { results: [], queries: 1 };
        const { dense, queries, reminisce = '', named = [] } = outcome;
        lastRecallReuse = reuseKey && !late ? { key: reuseKey, outcome } : null;
        const results = withoutPicked(outcome.results, picks);
        // The reused results were already counted for this turn when they were first found.
        if (!reuse) noteRecallTurn(results);
        lastRecallResults = results;
        lastRecallInfo = { reminisce, named };
        text = recallText(results, { noInput });
        const raw = results.filter(r => r.item?.kind === 'raw').length;
        const secs = ((Date.now() - started) / 1000).toFixed(1);
        if (reuse) logActivity('recall', `${type === 'swipe' ? '스와이프' : '재생성'}이라 지난 회상 ${results.length}개를 그대로 썼어요 (새 검색·호출 없음)`, 'ok');
        else logActivity('recall', `${results.length
            ? `${results.length}개 찾아 넣음${raw ? ` (원본 대사 ${raw})` : ''} · ${dense ? '의미+키워드' : '키워드'}${queries > 1 ? ` · 검색어 ${queries}개` : ''}`
            : '관련된 과거를 찾지 못했어요'}${reminisce ? ` · 회고 질문("${reminisce}")이라 넉넉히` : ''}${named.length ? ` · 오랜만에 부른 이름: ${named.join(', ')}` : ''}${noInput ? ' · 입력 없이 이어 쓰기라 적게' : ''}${directionText() ? ' · 전개 지시도 검색어로 씀' : ''} · ${secs}초${late ? ` · 시간 제한(${(s.recallMaxWaitMs / 1000).toFixed(0)}초)을 넘어서 키워드 검색만 썼어요` : ''}`, late ? 'warn' : 'ok');
    }
    if (picks.length) {
        text = [picksText(picks), text].filter(Boolean).join('\n\n');
        lastRecallResults = [...picks.map(item => ({ item, score: 0, why: '', picked: true })), ...lastRecallResults];
        logActivity('recall', `직접 고른 기억 ${picks.length}개를 먼저 넣음`);
    }
    if (recallStopped(chatId)) return '';
    text = scrubBanned(text);
    placeLayer(PROMPT_KEY_RECALL, 'recall', text, POSITIONS.in_chat, s.recallDepth);
    return text;
}

// The request's copy of the chat (not the saved chat) loses the avoid-list words, so the model
// does not keep picking them up from its own recent replies.
function maskBannedInPrompt(chat, type) {
    const s = getSettings();
    if (!memoryOn() || !s.bannedInChat || !bannedList().re || !Array.isArray(chat)) return;
    const last = chat.length - 1;
    let n = 0;
    chat.forEach((m, i) => {
        if (!m || typeof m.mes !== 'string') return;
        if (type === 'continue' && i === last) return; // the text being continued must stay as it is
        const out = scrubBanned(m.mes);
        if (out !== m.mes) { m.mes = out; n++; }
    });
    if (n) logActivity('inject', `금지어를 최근 대화 ${n}개에서 빼고 보냈어요 (저장된 채팅은 그대로)`);
}

globalThis.longMemoryInterceptor = async function (chat, _contextSize, _abort, type) {
    if (type === 'quiet' || SAFE_MODE) return;
    try {
        // A swipe rewrites the last reply, so its old status bar must not count as "latest".
        statusCutoff = type === 'swipe' ? ctx().chat.length - 1 : null;
        try { refreshInjection(); } finally { statusCutoff = null; }
        const recalled = await refreshRecall(chat, { noInput: isNoInputTurn(chat, type), type });
        maskBannedInPrompt(chat, type);
        recordInjection(type, recalled);
        if (lastInjection) {
            const { main, anchor, recall } = lastInjection;
            const tokens = main.tokens + anchor.tokens + recall.tokens;
            if (tokens) logActivity('inject', `답변에 기억 약 ${tokens.toLocaleString()}토큰을 넣음 (핵심 ${main.tokens.toLocaleString()} · 현재 상태 ${anchor.tokens.toLocaleString()} · 관련 옛 기억 ${recall.items.length}개 ${recall.tokens.toLocaleString()})${lastInjection.mode === 'macro' ? ' · 매크로 자리에' : ''}`);
        }
    } catch (err) {
        console.error(LOG_PREFIX, 'interceptor failed', err);
        // v2.8.8: the recall layer still held the last reply's memories; better none than old ones.
        try { placeLayer(PROMPT_KEY_RECALL, 'recall', '', POSITIONS.in_chat, getSettings().recallDepth); } catch { /* nothing more to do */ }
    }
    noteCacheGeneration(type);
};


// ---------------------------------------------------------------- cache check (v2.3.0, read last since v2.3.1)
// Providers reuse a cached prompt only up to the first token that differs from an earlier
// request, and a broken prefix still answers 200 OK. So before each reply, compare the prompt
// SillyTavern built with the previous one (message by message, hashes and lengths only, kept
// for this session) and say how much of the start stayed the same and where it first changed.
// SillyTavern does not hand the provider's real cached-token count to extensions: an estimate.
const CACHE_LOW_PCT = 50;
const CACHE_MIN_TOKENS = 4096; // Gemini 4 implicit caching minimum
const CACHE_STREAK = 3;
const CACHE_TYPES = new Set(['normal', 'swipe', 'regenerate', 'continue']);
let cacheCheck = { chatId: null, model: '', msgs: null, mainHash: 0, lowStreak: 0, result: null, pending: null };
const cacheWarned = new Set();
let ownRawCalls = 0;
// The CHAT_COMPLETION_PROMPT_READY listener, kept so it can be moved to the end before each
// reply. Other extensions edit the prompt in that same event (move changing lines below the
// chat, splice in their own block), and SillyTavern sends what the last listener leaves. Reading
// it earlier would judge a prompt that is never sent.
let cachePromptListener = null;

const CACHE_WHERE = {
    system: '시스템 프롬프트 (프리셋·캐릭터 카드·로어북)',
    elephant: '코끼리 기억 블록 (요약 직후면 한 번뿐이라 괜찮아요)',
    shifted: '채팅 기록 시작이 밀림',
    middle: '채팅 중간 (옛 메시지 수정·로어북 등)',
    tail: '마지막 메시지 몇 개 (정상이에요)',
};

function cacheMsgText(m) {
    return typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? '');
}

function cacheModelKey() {
    const c = ctx();
    return `${c.chatCompletionSettings?.chat_completion_source || ''}/${c.getChatCompletionModel?.() || ''}`;
}

// prev/next: [{ h, len, role }]. Returns how much of prev's start is reused and where it broke.
function comparePrompts(prev, next, { mainChanged = false, mainAt = -1, tailSize = 5 } = {}) {
    const total = prev.reduce((n, m) => n + m.len, 0);
    let i = 0;
    while (i < prev.length && i < next.length && prev[i].h === next[i].h && prev[i].len === next[i].len) i++;
    const reused = prev.slice(0, i).reduce((n, m) => n + m.len, 0);
    const pct = total ? Math.round(reused / total * 100) : 100;
    if (i >= prev.length) return { pct: 100, where: null };
    const firstChat = next.findIndex(m => m.role === 'user' || m.role === 'assistant');
    let where;
    if (mainChanged && mainAt >= 0 && i <= mainAt) where = 'elephant';
    else if (firstChat >= 0 && i < firstChat) where = 'system';
    else if (prev.length - i <= tailSize) where = 'tail';
    else if (next[i] && prev.slice(i + 1).some(m => m.h === next[i].h && m.len === next[i].len)) where = 'shifted';
    else where = 'middle';
    return { pct, where };
}

function noteCacheGeneration(type) {
    const t = type || 'normal';
    if (!memoryOn() || !CACHE_TYPES.has(t)) { cacheCheck.pending = null; return; }
    if (ctx().mainApi && ctx().mainApi !== 'openai') {
        cacheCheck.pending = null;
        cacheCheck.result = { chatId: chatMark(), at: Date.now(), kind: 'text' };
        return;
    }
    cacheCheck.pending = { type: t, at: Date.now() };
    const { eventSource, event_types } = ctx();
    if (cachePromptListener && typeof eventSource?.makeLast === 'function' && event_types?.CHAT_COMPLETION_PROMPT_READY) {
        try { eventSource.makeLast(event_types.CHAT_COMPLETION_PROMPT_READY, cachePromptListener); } catch { /* keep the old order */ }
    }
}

function onCachePromptReady(data) {
    const pending = cacheCheck.pending;
    cacheCheck.pending = null;
    if (!data || data.dryRun || !Array.isArray(data.chat) || ownRawCalls > 0) return;
    if (!pending || Date.now() - pending.at > 120000) return;
    const s = getSettings();
    const chatId = chatMark();
    const model = cacheModelKey();
    const mainText = s.injectMode === 'macro' ? '' : macroTexts.main;
    const mainHash = mainText ? fnv1a(mainText) : 0;
    const mainHead = mainText.slice(0, 200);
    let tokens = 0;
    let mainAt = -1;
    const msgs = data.chat.map((m, k) => {
        const text = cacheMsgText(m);
        tokens += estTokens(text);
        if (mainAt < 0 && mainHead && text.includes(mainHead)) mainAt = k;
        return { h: fnv1a(`${m?.role || ''}\u0001${text}`), len: text.length, role: m?.role || '' };
    });
    const sameChat = cacheCheck.chatId === chatId && cacheCheck.msgs;
    let result;
    if (!sameChat) result = { kind: 'first' };
    else if (cacheCheck.model !== model) result = { kind: 'model' };
    else {
        const tailSize = Math.max(s.anchorDepth || 0, s.recallDepth || 0, 2) + 3;
        result = { kind: 'compare', ...comparePrompts(cacheCheck.msgs, msgs, { mainChanged: mainHash !== cacheCheck.mainHash, mainAt, tailSize }) };
    }
    result = { ...result, chatId, at: Date.now(), tokens, short: tokens < CACHE_MIN_TOKENS };
    const low = result.kind === 'compare' && !result.short && result.pct < CACHE_LOW_PCT;
    const streak = sameChat ? (low ? cacheCheck.lowStreak + 1 : 0) : 0;
    cacheCheck = { chatId, model, msgs, mainHash, lowStreak: streak, result, pending: null };
    if (streak >= CACHE_STREAK && !cacheWarned.has(chatId)) {
        cacheWarned.add(chatId);
        logActivity('inject', `캐시 진단: 답변 ${CACHE_STREAK}번 연속 앞부분 재사용이 ${CACHE_LOW_PCT}% 아래예요 (원인: ${CACHE_WHERE[result.where] || '알 수 없음'}). '방금 넣은 기억 보기'에서 확인하세요`, 'warn');
    }
}

function cacheCheckHtml() {
    const chatId = chatMark();
    const r = cacheCheck.result && cacheCheck.result.chatId === chatId ? cacheCheck.result : null;
    const line = (text, level = '') => `<p class="lm-hint lm-cache-check${level ? ` lm-cache-${level}` : ''}"><b>캐시 진단(추정)</b> ${text}</p>`;
    if (!r) return line('아직 비교할 지난 요청이 없어요');
    if (r.kind === 'text') return line('Text Completion 연결에서는 캐시 진단을 하지 않아요');
    if (r.kind === 'first') return line('아직 비교할 지난 요청이 없어요');
    if (r.kind === 'model') return line('모델이 바뀌어서 이번엔 처음부터예요');
    const short = r.short ? ` 프롬프트가 약 ${r.tokens.toLocaleString()}토큰이라 Gemini 4 캐시 최소 크기(${CACHE_MIN_TOKENS.toLocaleString()})보다 작아요.` : '';
    if (!r.where) return line(`지난 요청 앞부분이 모두 그대로예요.${short}`);
    const low = !r.short && r.pct < CACHE_LOW_PCT;
    const tip = low && r.where === 'shifted' ? ' ST가 컨텍스트 크기를 넘어 오래된 메시지를 잘라서 매번 앞이 바뀌어요. 컨텍스트 크기를 늘리거나 압축을 돌려 주세요.' : '';
    return line(`지난 요청 앞부분의 ${r.pct}%${low ? '만' : '가'} 그대로예요. 처음 달라진 곳: ${CACHE_WHERE[r.where]}.${tip}${short}`, low ? 'low' : '');
}
