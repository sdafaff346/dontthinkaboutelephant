// 이 파일(index.js)은 src/ 폴더의 파일들을 순서대로 이어 붙여 만든 거예요. 고칠 때는 src/ 안의
// 파일을 고치고 `node tools/build.js`로 다시 만드세요. 실리태번은 index.js 하나만 읽어요.
// This file is built from src/*.js by tools/build.js. Edit src/, then rebuild.
// 코끼리를 생각하지마 (Don't Think of an Elephant) - hierarchical + structured long-term memory for SillyTavern.
// Episodes -> chapters -> saga timeline, a structured ledger (characters, relations,
// threads, facts, items, canon divergences), importance-based compaction, and
// keyword recall from an archive of compacted details.

const MODULE = 'long_memory';
const META_KEY = 'long_memory';
const CHAR_FIELD = 'long_memory_frame';
const CHAR_CAST_FIELD = 'long_memory_cast';
const PROMPT_KEY_MAIN = 'long_memory_main';
const PROMPT_KEY_ANCHOR = 'long_memory_anchor';
const PROMPT_KEY_RECALL = 'long_memory_recall';
const LOG_PREFIX = '[코끼리를 생각하지마]';
const APP_NAME = '코끼리를 생각하지마';
const ELEPHANT_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 14 64 40" aria-hidden="true" focusable="false"><ellipse cx="12" cy="31" rx="11" ry="13" fill="#9AA4B9"/><ellipse cx="52" cy="31" rx="11" ry="13" fill="#9AA4B9"/><ellipse cx="12.5" cy="31.5" rx="6.5" ry="8.5" fill="#F7C5CF"/><ellipse cx="51.5" cy="31.5" rx="6.5" ry="8.5" fill="#F7C5CF"/><ellipse cx="32" cy="33" rx="18" ry="17" fill="#B4BCCD"/><path d="M32 41 Q31.6 47 35.5 48.2 Q38.6 48.8 39 46" stroke="#939DB3" stroke-width="7.5" fill="none" stroke-linecap="round"/><ellipse cx="25.5" cy="33.5" rx="2.1" ry="2.5" fill="#3D3A4B"/><ellipse cx="38.5" cy="33.5" rx="2.1" ry="2.5" fill="#3D3A4B"/></svg>';

// Verified against ST source: extension_prompt_types / extension_prompt_roles
const POSITIONS = { in_prompt: 0, in_chat: 1, before_prompt: 2 };
const ROLES = { system: 0, user: 1, assistant: 2 };

const LANGUAGES = {
    chat: { label: '채팅 언어 따라가기', instruction: 'Write in the same language the story transcript is mostly written in.' },
    en: { label: 'English (토큰 절약)', instruction: 'Write in English.' },
    ko: { label: '한국어', instruction: 'Write in Korean (한국어).' },
    ja: { label: '日本語', instruction: 'Write in Japanese (日本語).' },
    zh: { label: '中文', instruction: 'Write in Simplified Chinese (简体中文).' },
};

const DETAIL = {
    concise: 'Aim for roughly 80-150 words, scaled to how much actually happens.',
    standard: 'Aim for roughly 150-300 words, scaled to how much actually happens.',
    detailed: 'Aim for roughly 300-600 words, scaled to how much actually happens. Err on the side of keeping concrete details.',
};

const CATEGORIES = {
    note: '꼭 기억할 것',
    character: '인물',
    relation: '관계',
    thread: '진행 중인 일/약속',
    fact: '사실/세계관/비밀',
    item: '중요 물건',
    divergence: '원작과 달라진 점',
};

const CATEGORY_EN = {
    note: 'Must-remember note',
    character: 'Character',
    relation: 'Relationship',
    thread: 'Thread',
    fact: 'Fact',
    item: 'Item',
    divergence: 'Canon divergence',
};

// v2.8.19: who re-sorts the top recall candidates (optional, off by default).
const RERANK_SOURCES = {
    off: '끔',
    voyage: 'Voyage AI (Voyage API 키)',
    vertex: 'Vertex AI Ranking (서비스 계정 JSON)',
};

const EMBED_SOURCES = {
    inherit: 'ST 벡터 저장소 설정 따르기',
    transformers: 'Local (Transformers, 무료)',
    ollama: 'Ollama',
    llamacpp: 'llama.cpp',
    vllm: 'vLLM',
    openai: 'OpenAI',
    palm: 'Google AI Studio (Gemini)',
    vertexai: 'Google Vertex AI',
    openrouter: 'OpenRouter',
    mistral: 'Mistral',
    cohere: 'Cohere',
    togetherai: 'TogetherAI',
    nomicai: 'Nomic AI',
    electronhub: 'Electron Hub',
    chutes: 'Chutes',
    nanogpt: 'NanoGPT',
    voyage: 'Voyage AI',
    vertex_relay: 'Vertex AI (중계)',
    siliconflow: 'SiliconFlow',
    workers_ai: 'Cloudflare Workers AI',
    extras: 'Extras',
};

const FRAME_MODES = {
    original: '오리지널 (원작 없음)',
    canon: '원작 유지 (원작 설정·성격·관계 그대로)',
    au: 'AU (성격·관계는 원작, 배경은 바꿈)',
    free: '자유 2차 창작 (원작은 참고만, 이야기 설정이 우선)',
};

const defaultSettings = Object.freeze({
    enabled: true,
    profileId: '',
    fallbackProfileId: '',
    // Off: every job uses the summary model. On: a job with its own pick uses that profile instead.
    perTaskModels: false,
    taskProfiles: {},
    softenSensitive: false,
    splitOnBlock: true,
    includePreset: true,
    systemAsUser: false,
    language: 'chat',
    detail: 'detailed',
    keepRecent: 24,
    batchMessages: 40,
    sceneBreakCut: false,
    batchTokens: 24000,
    maxOutputTokens: 4096,
    retries: 2,
    compressParallel: 2,
    callTimeoutSec: 180,
    stripHtml: true,
    // v2.7.1: text inside these reasoning tags goes to summaries as a separate note (off by default).
    summaryThoughts: false,
    thoughtOpen: '<thinking>',
    thoughtClose: '</thinking>',
    // v2.7.9: which part of each message summaries read. Tag names, comma separated; empty = all.
    summaryOnlyTags: '',
    summarySkipTags: '',
    hideSummarized: true,
    summarizeHidden: false,
    memoryBudget: 8000,
    autoCompact: true,
    protectRecent: 4,
    maxEpisodes: 12,
    chapterSize: 5,
    maxChapters: 8,
    sagaMaxWords: 1500,
    staleAfter: 400,
    archiveMax: 1000,
    // v2.1.0 layered memory: the always-on block keeps the newest summaries in full and lists the
    // older ones by title; their full text comes back with recall when the scene is about them.
    layeredMemory: true,
    coreRecentNodes: 6,
    relevantNodes: 2,
    relevantNodeBudget: 1200,
    // 'auto' puts the memory where the settings below say; 'macro' leaves it to {{elephant…}}
    // macros the user places in the preset.
    injectMode: 'auto',
    injectPosition: 'in_prompt',
    injectDepth: 6,
    injectRole: 'system',
    anchorEnabled: true,
    anchorDepth: 3,
    recallEnabled: true,
    recallScan: 4,
    recallTopK: 6,
    recallTokenBudget: 1500,
    recallDepth: 2,
    eventsEnabled: true,
    eventMeaning: true,
    keepFun: true,
    changesEnabled: true,
    relLabelKorean: true,
    eventMax: 5000,
    vectorEnabled: false,
    embedSource: 'inherit',
    embedModel: '',
    embedApiUrl: '',
    voyageApiKey: '',
    rerankSource: 'off',
    relayUrl: '',
    relayKey: '',
    relayGoogleKey: '',
    vectorThreshold: 20,
    queryTimeoutMs: 4000,
    indexRawMessages: true,
    rawChunkMessages: 2,
    rawChunkChars: 1500,
    relevanceWeight: 70,
    importanceWeight: 20,
    recencyWeight: 10,
    remindAt: 80,
    maxUndo: 10,
    extraRules: '',
    prompts: {},
    promptStyle: 'default',
    userStyles: [],
    promptSystemPrefix: '',
    promptUserPrefix: '',
    promptUserSuffix: '',
    promptPrefill: '',
    uiSettingsOpen: false,
    uiShowAll: false,
    setupDone: false,
    quickButton: true,
    bgCompress: true,
    webFont: false,
    keepAwake: true,
    doneNotify: false,
    lossNotice: true,
    previewBeforeSave: false,
    autoCompress: false,
    autoCompressAt: 40,
    autoForgetDeleted: true,
    checkContradictions: false,
    liveStateUpdate: true,
    liveEvery: 4,
    liveStateUndo: true,
    yieldToReply: true,
    stableBlock: true,
    canonEnabled: true,
    canonCount: 10,
    canonEvery: 3,
    memoryReasoning: 'min',
    reasoningRefused: {},
    recallRawDialogue: true,
    bannedWords: '',
    bannedInChat: true,
    bannedTellModel: false,
    recallMaxWaitMs: 3000,
    recallReuseOnSwipe: false,
    qrMessages: 'aside',
    statusMode: 'auto',
    statusPattern: '',
    statusInject: true,
    statusWhen: true,
    queryExpansion: false,
    expansionTimeoutMs: 15000,
    autoBackupEvery: 10,
    backupKeep: 5,
    injectPreset: 'stable',
    presetBefore: null, // what the chosen preset replaced, to put back with the next one
    indexAllMessages: true,
    voiceEnabled: true,
    voiceQuotes: 3,
    voiceEarly: false, // v2.8.37: show early lines next to the newest ones
    addressEnabled: true,
    cjkHint: true,
    voiceKeep: 12,
    checkCharacter: true,
    checkContextTokens: 12000,
    checkDoubleCheck: true,
    verifySummaries: 'local',
    hooksEnabled: true,
    lockerEnabled: true,
    lockerInject: true,
    awayRecap: true,
    autoIndex: true,
    loreEnabled: true,
    loreUseCharacter: true,
    loreUseChat: true,
    loreBooks: [],
    loreTokenBudget: 2000,
    wikiMaxPages: 40,
    wikiBatch: 6,
    qnaTopK: 10,
    // v2.8.6: 코끼리에게 묻기 rewrites a casual question into search words first (one short call).
    askRewrite: true,
    // 설정 묶음: named sets of settings, attached to a chat or a character.
    bundles: {},
    bundleByChar: {},
    activeBundle: '',
    bundleBase: null,
});

// ---------------------------------------------------------------- settings

// SillyTavern.getContext() builds a large object on every call, and indexing a long chat called
// it several times per message (half a second per reply on a phone). One context is reused
// until the current synchronous run ends; anything after an await gets a fresh one.
let ctxCache = null;
function ctx() {
    if (ctxCache) return ctxCache;
    ctxCache = SillyTavern.getContext();
    queueMicrotask(() => { ctxCache = null; });
    return ctxCache;
}

// Settings are read thousands of times while indexing; normalize each settings object once.
const NORMALIZED_SETTINGS = new WeakSet();

function getSettings() {
    const { extensionSettings } = ctx();
    if (!extensionSettings[MODULE]) {
        extensionSettings[MODULE] = structuredClone(defaultSettings);
    }
    const settings = extensionSettings[MODULE];
    if (NORMALIZED_SETTINGS.has(settings)) return settings;
    // v1.8.1 turned softening on by default; summaries must record scenes as written unless the user opts in.
    // v1.9.0 kept two editable prompts as flat keys; v1.9.1 keeps every prompt in settings.prompts.
    if (typeof settings.promptRules === 'string' || typeof settings.promptMemoryHeader === 'string') {
        settings.prompts = settings.prompts || {};
        if (settings.promptRules?.trim()) settings.prompts.rules = settings.promptRules;
        if (settings.promptMemoryHeader?.trim()) settings.prompts.header = settings.promptMemoryHeader;
        delete settings.promptRules;
        delete settings.promptMemoryHeader;
    }
    // v2.8.19: the v2.8.18 Voyage-only switch became a choice of reranker.
    if (Object.hasOwn(settings, 'voyageRerank')) {
        if (settings.voyageRerank === true && (!settings.rerankSource || settings.rerankSource === 'off')) settings.rerankSource = 'voyage';
        delete settings.voyageRerank;
    }
    if (!settings.softenMigrated) {
        settings.softenSensitive = false;
        settings.softenMigrated = true;
    }
    // v2.5.2: the summary check used to default to off, and the quick check (no API) did not
    // exist. Settings saved before v2.5.0 kept 'off', and setting sets saved then put 'off' back
    // every time their character opened. Move them to the quick check once; it costs nothing.
    if (!settings.verifyMigrated252) {
        if (Object.hasOwn(settings, 'verifySummaries') && (settings.verifySummaries === 'off' || !settings.verifySummaries)) settings.verifySummaries = 'local';
        for (const b of Object.values(settings.bundles || {})) {
            if (b?.values && typeof b.values === 'object' && b.values.verifySummaries === 'off') delete b.values.verifySummaries;
        }
        if (settings.bundleBase && typeof settings.bundleBase === 'object' && settings.bundleBase.verifySummaries === 'off') delete settings.bundleBase.verifySummaries;
        settings.verifyMigrated252 = true;
    }
    for (const key of Object.keys(defaultSettings)) {
        if (!Object.hasOwn(settings, key)) {
            settings[key] = structuredClone(defaultSettings[key]);
        }
    }
    NORMALIZED_SETTINGS.add(settings);
    return settings;
}

// ---------------------------------------------------------------- memory model

function emptyFrame() {
    return {
        mode: 'original', work: '', characters: '', au: '', notes: '',
        era: '', eraDetail: '', culture: '', cultureCustom: '', storyLanguage: '', nameStyle: '',
        medium: 'auto',
        cardKind: 'auto',
    };
}

// Whether the character card is one person or plays many (다인봇, simulation, RPG game master).
const CARD_KINDS = {
    auto: '자동으로 알아보기',
    single: '한 인물 (보통 캐릭터 카드)',
    ensemble: '여러 인물 (다인·시뮬레이션·RPG)',
};

// How the story is told: face to face, through a messenger app, or by phone. Messenger and
// phone stories need different summaries and checks (people are in different places, time
// stamps and who-sent-what matter, nobody can see what the other is holding).
const MEDIUMS = {
    auto: '자동 감지',
    inperson: '대면 롤플',
    messenger: '메신저 · 문자 (톡)',
    phone: '전화 · 통화',
    mixed: '섞임 (대면 + 톡/전화)',
};

const MEDIUM_EN = {
    messenger: 'Medium: this story is told mainly through text messages in a chat app (like KakaoTalk, LINE or SMS). The characters are usually in different places. Record who messaged whom and when (keep the in-story time stamps), what was said, asked, promised or left unanswered, read or unread messages and late replies, photos, stickers, voice notes or files sent, and calls made or missed. Where each person is and what they are doing is only what their own messages say; do not invent physical contact, shared locations or actions the messages do not state. Slang, abbreviations and emoticons (ㅋㅋ, ㅇㅇ, ㅠㅠ, emoji) are part of each character\'s voice. Text marked "(inner thought, not sent: ...)" and third-person prose about one character (for example after a "did not reply" marker) show that character\'s private side: the other person does not know it. "[phone screen] ..." is a screen the character sent (a call screen, a gift, a map). In the scene record, "present" means who is in the conversation and "place" is where each person says they are.',
    phone: 'Medium: this story is told mainly through phone or video calls. The characters are in different places unless they say otherwise. Record who called whom and when, what was said and how the call ended, what could be heard in the background, and missed or declined calls. Only what can be heard (or seen on a video call) is known to the other person; do not invent shared locations or physical contact. In the scene record, "present" means who is on the call and "place" is where each person says they are.',
    mixed: 'Medium: this story mixes in-person scenes with text messages and calls. Keep track of which parts happen in person and which by message or call (with in-story time stamps); a speaker marked "(messenger)" is texting and one marked "(in-person scene)" is in a face-to-face scene. People talking by message or call are not in the same place unless the story says so, and they only know what was said or shown to them. Text marked "(inner thought, not sent: ...)" is private and unknown to the other person. "[phone screen] ..." is a screen a character sent.',
};

const MEDIUM_CHECK_EN = {
    messenger: 'This is a messenger story. Continuity means what each person has said in their messages, not physical details the other person cannot see. "(inner thought, not sent: ...)" is private: someone not knowing it is correct, and it is not something that was said. Report: time stamps going backwards with no reason, a character knowing something nobody messaged them, a character being somewhere or doing something that contradicts what they just messaged, mixing up who sent which message, or contradicting read/unread or no-reply states. Do not report physical details nobody could see.',
    phone: 'This is a phone-call story. Continuity means what was said on the call. Report: a character knowing something nobody told them, contradicting where they said they are, mixing up who said what, or a call that had ended continuing with no explanation. Do not report visual details nobody could see (unless it is a video call).',
    mixed: 'This story mixes in-person scenes with messages and calls. Do not treat people talking by message or call as being in the same place, and do not report physical details the other person could not see. "(inner thought, not sent: ...)" is private and was never said.',
};

const mediumCache = { key: '', value: 'inperson' };

// Guesses the medium from the newest messages: time stamps, chat-app words and markup,
// call words, and how long the messages are.
function detectMedium() {
    const { chat } = ctx();
    const chatId = chatMark();
    const key = `${chatId}|${Math.floor((chat?.length || 0) / 25)}`;
    if (mediumCache.key === key) return mediumCache.value;
    const m35 = ctx().chatMetadata?.messenger35;
    if (m35 && typeof m35 === 'object') {
        const narrative = (m35.actions || []).some(a => a?.mode === 'narrative');
        mediumCache.key = key;
        mediumCache.value = narrative ? 'mixed' : 'messenger';
        return mediumCache.value;
    }
    const msgs = (chat || []).filter(m => m && !m.extra?.isSmallSys && String(m.mes || '').trim()).slice(-40);
    let msgr = 0;
    let call = 0;
    let len = 0;
    const TIME = /(?:^|[\[\s(|])(?:오전|오후|AM|PM|am|pm)?\s?\d{1,2}:\d{2}(?:\s?(?:AM|PM|am|pm))?(?=$|[\]\s)|])/m;
    const APP = /카톡|카카오톡|단톡|톡방|채팅방|메시지|문자|DM|디엠|읽음|안 ?읽|읽씹|안읽씹|답장|이모티콘|스티커|사진을 보냈|보낸 사진|📱|💬|class="[^"]*(?:kakao|talk|chat|msg|bubble|sms|messenger|imessage|line)/i;
    const CALL = /전화|통화|📞|☎|부재중|수화기|발신|수신|영상통화|화상통화|\bcall(?:ing|ed)?\b|ringing/i;
    for (const m of msgs) {
        const raw = String(m.mes);
        if (TIME.test(raw) || APP.test(raw)) msgr++;
        if (CALL.test(raw)) call++;
        len += stripMessage(raw).length;
    }
    const n = msgs.length || 1;
    const avg = len / n;
    let value = 'inperson';
    if (msgs.length >= 4) {
        const m = msgr / n;
        const c = call / n;
        if (m >= 0.45 && avg < 700) value = c >= 0.35 ? 'mixed' : 'messenger';
        else if (c >= 0.45 && avg < 900) value = 'phone';
        else if ((m >= 0.2 || c >= 0.2) && avg >= 300) value = 'mixed';
    }
    mediumCache.key = key;
    mediumCache.value = value;
    return value;
}

function storyMedium(frame) {
    const set = frame?.medium || 'auto';
    if (set !== 'auto') return set;
    try { return detectMedium(); } catch { return 'inperson'; }
}

// World settings: when and where the story takes place, separate from the language it is written in.
const ERAS = {
    '': '지정 안 함',
    modern: '현대',
    nearfuture: '근미래 · SF',
    recent: '근현대 (20세기)',
    historical_east: '동양 사극 · 역사',
    medieval: '중세 · 판타지',
    custom: '직접 입력',
};
const ERA_EN = {
    modern: 'the present day',
    nearfuture: 'the near future / science fiction',
    recent: 'the 20th century',
    historical_east: 'a historical East Asian setting',
    medieval: 'a medieval or fantasy setting',
};
const CULTURES = {
    '': '지정 안 함',
    korea: '한국',
    japan: '일본',
    china: '중국',
    taiwan_hk: '대만 · 홍콩',
    us: '미국 · 영어권',
    europe: '영국 · 유럽',
    fictional: '가상 세계',
    custom: '직접 입력',
};
const CULTURE_EN = {
    korea: 'Korean', japan: 'Japanese', china: 'Chinese', taiwan_hk: 'Taiwanese / Hong Kong',
    us: 'American / English-speaking', europe: 'British / European', fictional: 'the story\'s own fictional',
};
const STORY_LANGUAGES = { '': '채팅 언어 따라가기', ko: '한국어', ja: '日本語', en: 'English', zh: '中文' };
const STORY_LANGUAGE_EN = { ko: 'Korean', ja: 'Japanese', en: 'English', zh: 'Chinese' };
const NAME_STYLES = {
    '': '자동',
    localized: '채팅 언어 발음으로 (예: 사토 하루키)',
    original: '원래 문자 그대로 (예: 佐藤春樹)',
    romanized: '로마자로 (예: Sato Haruki)',
};

function worldText(f) {
    const parts = [];
    const era = f.era === 'custom' ? '' : ERA_EN[f.era];
    if (era || f.eraDetail.trim()) {
        parts.push(`Era and situation: ${[era, f.eraDetail.trim()].filter(Boolean).join('. ')}.`);
    }
    const culture = f.culture === 'custom' ? f.cultureCustom.trim() : CULTURE_EN[f.culture];
    const lang = STORY_LANGUAGE_EN[f.storyLanguage];
    if (culture) {
        parts.push(`The story world follows ${culture} culture and daily life: names and name order, honorifics and forms of address, schools, workplaces, money, food, holidays, customs and place names all fit that culture. Someone who comes from elsewhere keeps their own name, name order and background.`);
    }
    if (lang) {
        parts.push(`All narration and dialogue are written in ${lang}. This is only the writing language, not the characters' nationality or culture${culture ? `: characters speak the language of their ${culture} world in-story, and their speech is rendered naturally in ${lang}, keeping culture-specific address terms and honorifics where they sound natural` : ''}.`);
    }
    const names = {
        localized: `Write names as they are pronounced, in the ${lang || 'writing'} language's script.`,
        original: 'Write names in their original script.',
        romanized: 'Write names in romanized form.',
    }[f.nameStyle];
    if (names) parts.push(`${names} Keep each name's spelling consistent.`);
    return parts.join(' ');
}

function emptyMemory() {
    return {
        version: 1,
        cursor: -1,
        saga: { text: '', coversTo: -1 },
        timeline: [],
        archive: [],
        ledger: { scene: { time: '', place: '', present: '', mood: '' }, entries: [] },
        frame: emptyFrame(),
        events: [],
        shifts: [],
        hiddenRanges: [],
        history: [],
        tagVersion: 1,
        opsSinceBackup: 0,
        wiki: { updatedAt: 0, pages: [] },
        qna: [],
        cast: [],
        castSeeded: false,
        follow: null, // v2.8.38: whose personality to play (09-follow-personality.js)
        hooks: [],
        merged: [],
        statusBar: null,
        rev: 0,
        checkpoint: null,
        canon: { facts: [], pickedAt: 0, nodesAtPick: 0 },
        audit: { ok: {}, no: [] },
    };
}

// ST's saveChat and saveMetadata both write the whole chat file (messages + metadata), so one
// call is enough. Calling both doubled every save, which hurts on big chats.
async function persistChat() {
    const c = ctx();
    const chatId = c.getCurrentChatId?.() ?? null;
    try { noteMemorySize(); } catch (err) { console.warn(LOG_PREFIX, 'memory size', err); } // first, so its mark is saved too
    const saving = c.saveMetadata ? c.saveMetadata() : c.saveChat();
    try { queueUndoSave(c.chatMetadata?.[META_KEY]); } catch (err) { console.warn(LOG_PREFIX, 'undo steps', err); }
    // v2.8.36: told only once it is saved, and with the chat it was saved in.
    const saved = await saving;
    notifyMemoryChanged(chatId);
    return saved;
}

// For small changes that need not be written this instant.
function saveMemorySoon() {
    const c = ctx();
    if (!c.saveMetadataDebounced) return persistChat();
    try { noteMemorySize(); } catch (err) { console.warn(LOG_PREFIX, 'memory size', err); }
    c.saveMetadataDebounced();
    notifyMemoryChanged(c.getCurrentChatId?.() ?? null);
}

// v2.7.9: scripts can listen instead of asking again and again. Sent through ST's event bus, so
// JS-Slash-Runner / Tavern Helper scripts can use eventOn('elephant:memoryChanged', …).
// Errors in a listener never reach this extension.
const ELEPHANT_EVENTS = Object.freeze({ memoryChanged: 'elephant:memoryChanged', compressed: 'elephant:compressed' });
let memoryChangedTimer = null;

function emitElephantEvent(name, detail = {}) {
    try {
        const bus = ctx().eventSource;
        const out = bus?.emit?.(name, { version: EXT_VERSION, chatId: ctx().getCurrentChatId?.() ?? null, ...detail });
        if (out && typeof out.catch === 'function') out.catch(err => console.warn(LOG_PREFIX, `${name} listener failed`, err));
    } catch (err) {
        console.warn(LOG_PREFIX, `${name} not sent`, err);
    }
}

// v2.8.0: when a long job ends while the page is in the background (another app or tab on a
// phone), a system notice and a short vibration say so. Off by default; nothing happens while
// the page is in front, because the usual toast is already there.
function notifyWorkDone(text) {
    try {
        if (!getSettings().doneNotify) return;
        if (document.visibilityState === 'visible' && document.hasFocus?.() !== false) return;
        try { navigator.vibrate?.([180, 90, 180]); } catch { /* not supported */ }
        if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
        const options = { body: String(text || '').slice(0, 200), tag: 'elephant-done', icon: '/favicon.ico' };
        // Phones refuse new Notification() in a page; a service worker, when there is one, can show it.
        const show = () => { try { new Notification(APP_NAME, options); } catch { /* refused */ } };
        const sw = navigator.serviceWorker?.getRegistration?.();
        if (sw && typeof sw.then === 'function') {
            sw.then(reg => (reg?.showNotification ? reg.showNotification(APP_NAME, options) : show())).catch(show);
        } else show();
    } catch (err) {
        console.warn(LOG_PREFIX, 'done notice failed', err);
    }
}

// Asked when the setting is turned on (a click, which browsers require). Returns the result.
async function askNotifyPermission() {
    if (typeof Notification === 'undefined') return 'unsupported';
    if (Notification.permission !== 'default') return Notification.permission;
    try { return await Notification.requestPermission(); } catch { return 'denied'; }
}

// v2.8.0: opening SillyTavern with ?lm_safe=1 in the address starts this extension without
// putting anything in prompts and without automatic work, for when the page breaks.
const SAFE_MODE = (() => {
    try { return /[?&]lm_safe=1(?:[&#]|$)/.test(String(globalThis.location?.search || '')); } catch { return false; }
})();

// Many saves come in a burst (a compress saves after every step), so one notice per burst.
// The chat is the one that was saved: another may be open by the time the notice goes out.
function notifyMemoryChanged(chatId) {
    if (memoryChangedTimer) {
        clearTimeout(memoryChangedTimer.id);
        if (memoryChangedTimer.chatId !== chatId) emitElephantEvent(ELEPHANT_EVENTS.memoryChanged, { chatId: memoryChangedTimer.chatId });
    }
    const id = setTimeout(() => {
        memoryChangedTimer = null;
        emitElephantEvent(ELEPHANT_EVENTS.memoryChanged, { chatId });
    }, 400);
    memoryChangedTimer = { id, chatId };
}

// ST popups clip long content on a phone unless scrolling is allowed; every popup here allows it.
function lmConfirm(header, text, options = {}) {
    return ctx().Popup.show.confirm(header, text, { allowVerticalScrolling: true, ...options });
}

function lmInput(header, text, value = '', options = {}) {
    return ctx().Popup.show.input(header, text, value, { allowVerticalScrolling: true, ...options });
}

// v2.8.27: a question window can stay open for minutes. Meanwhile auto-compress (or another job)
// may have started, or the chat may have been switched. Ask again right before the work begins.
// v2.8.40: two characters can each have a chat of the same name (renamed, imported). The name alone
// then mixed up their backups and let work begun in one go on in the other. The mark of a chat is
// its name and whose chat it is: the character's card file, or the group.
const MARK_SEP = '\u0001';

function chatOwner(c = ctx()) {
    if (c.groupId) return `g_${c.groupId}`;
    return String(c.characters?.[c.characterId]?.avatar || '');
}

function chatMark(name = ctx().getCurrentChatId?.(), owner = chatOwner()) {
    if (name === undefined || name === null || name === '') return null;
    return owner ? `${name}${MARK_SEP}${owner}` : String(name);
}

const chatName = (mark) => (mark === undefined || mark === null ? null : String(mark).split(MARK_SEP)[0]);

// What the browser keeps for a chat; else what an older version kept under its bare name.
async function readByMark(keyOf, mark) {
    const own = await store()?.getItem(keyOf(mark));
    return own ?? (chatName(mark) === mark ? null : await store()?.getItem(keyOf(chatName(mark))));
}

// Is this the same story? Summaries, records and events carry random ids, so one they share
// settles it. null: nothing to go by.
function sameStory(a, b) {
    const ids = (m) => new Set([m?.timeline, m?.archive, m?.events, m?.hooks, m?.ledger?.entries].flatMap(l => (Array.isArray(l) ? l : [])).map(x => x?.id).filter(Boolean));
    const mine = ids(a);
    const theirs = ids(b);
    if (!mine.size || !theirs.size) return null;
    return [...theirs].some(id => mine.has(id));
}

function blockedAfterAsk(chatId) {
    if (busy) { toastr.warning('창이 열려 있는 동안 다른 작업이 시작됐어요. 끝난 뒤에 다시 해 주세요.', APP_NAME); return true; }
    if (!stillSameChat(chatId)) { toastr.warning('그 사이 채팅이 바뀌어서 하지 않았어요.', APP_NAME); return true; }
    return false;
}

// A test panel belongs to one chat.
function refreshMemTestOnChatChange() {
    if (memTestPanel?.isConnected) renderMemTest();
}

function hasChat() {
    return !!ctx().getCurrentChatId?.();
}

function getMemory(create = true) {
    if (!hasChat()) return null;
    const { chatMetadata } = ctx();
    if (!chatMetadata) return null;
    let memory = chatMetadata[META_KEY];
    if (!memory) {
        if (!create) return null;
        memory = emptyMemory();
        chatMetadata[META_KEY] = memory;
    }
    const base = emptyMemory();
    if (!Object.hasOwn(memory, 'tagVersion')) memory.tagVersion = 0;
    for (const key of Object.keys(base)) {
        if (!Object.hasOwn(memory, key)) memory[key] = base[key];
    }
    // Imported or hand-edited memories can carry null or the wrong shape; fix those before any code reads them.
    for (const key of ['timeline', 'archive', 'events', 'shifts', 'hiddenRanges', 'history', 'qna', 'merged']) {
        if (!Array.isArray(memory[key])) memory[key] = [];
    }
    // v2.8.8: undo steps stay out of the chat file (kept in the browser).
    try { attachUndo(memory); } catch (err) { console.warn(LOG_PREFIX, 'undo steps', err); }
    if (!memory.saga || typeof memory.saga !== 'object') memory.saga = base.saga;
    syncSagaParts(memory);
    if (!memory.ledger || typeof memory.ledger !== 'object') memory.ledger = base.ledger;
    if (!memory.wiki || typeof memory.wiki !== 'object') memory.wiki = base.wiki;
    if (!Array.isArray(memory.wiki.pages)) memory.wiki.pages = [];
    if (!memory.canon || typeof memory.canon !== 'object') memory.canon = base.canon;
    if (!Array.isArray(memory.canon.facts)) memory.canon.facts = [];
    memory.frame = { ...emptyFrame(), ...memory.frame };
    memory.ledger.scene = { ...base.ledger.scene, ...memory.ledger.scene };
    if (!Array.isArray(memory.ledger.entries)) memory.ledger.entries = [];
    if (!Array.isArray(memory.cast)) memory.cast = [];
    if (memory.cast.length > 1 && memory.castDedupeAt !== memory.cast.length) {
        try { dedupeCast(memory); } catch (err) { console.warn(LOG_PREFIX, 'cast dedupe failed', err); }
        memory.castDedupeAt = memory.cast.length;
    }
    if (memory.wiki.pages.length > 1 && memory.wikiDedupeAt !== memory.wiki.pages.length) {
        try { dedupeWiki(memory); } catch (err) { console.warn(LOG_PREFIX, 'wiki dedupe failed', err); }
        memory.wikiDedupeAt = memory.wiki.pages.length;
    }
    if (!Array.isArray(memory.hooks)) memory.hooks = [];
    // v2.5.2: summaries "passed" by the check before v2.5.0 were only read as text (no events, no
    // ledger, no word-for-word evidence). They show as an older check and count as not checked yet.
    if (!memory.verifyV252) {
        for (const n of memory.timeline || []) {
            if (n?.verified === true && !n.fixedCount && !n.waved?.length && !(n.review || []).some(x => x?.type)) n.verified = 'old';
        }
        memory.verifyV252 = true;
    }
    // v2.8.2: chapter and story-so-far times were joined as "A ~ B ~ C ~ D" or "X ~ X".
    if (!memory.whenV282) {
        for (const n of [...memory.timeline, ...(memory.saga.parts || [])]) {
            if (n && typeof n.when === 'string' && n.when.includes('~')) n.when = joinWhen(n.when, n.when);
        }
        memory.whenV282 = true;
    }
    // v2.8.26: whole status bars that were saved as an in-story time.
    if (!memory.whenV2826) {
        for (const n of [...memory.timeline, ...(memory.saga.parts || []), ...(memory.events || [])]) {
            if (n && typeof n.when === 'string' && n.when) n.when = cleanWhen(n.when);
        }
        memory.whenV2826 = true;
    }
    return memory;
}

// ---------------------------------------------------------------- story so far, in parts
// Up to v2.0.8 "the story so far" was one text that the model rewrote every time old chapters were
// folded in, so the start of the story was summarized again and again and wore away. Now it is a
// list of parts: each fold adds one short part about the chapters it takes in and leaves the
// earlier parts as they are. saga.text stays the plain join of the parts, so every reader of
// saga.text (and older code paths that write it) keeps working: if saga.text was set directly
// (an import, a fix, an old chat), the parts are rebuilt from it here.
function joinSagaParts(parts) {
    return parts.map(p => String(p.text || '').trim()).filter(Boolean).join('\n\n');
}

function syncSagaParts(memory) {
    const saga = memory.saga;
    const text = String(saga.text || '').trim();
    if (!Array.isArray(saga.parts)) {
        // An old chat: its whole story so far becomes the first part, kept as it was written.
        saga.parts = text ? [{ id: newId(), from: -1, to: saga.coversTo ?? -1, text, legacy: true }] : [];
        return;
    }
    saga.parts = saga.parts.filter(p => p && typeof p === 'object' && String(p.text || '').trim());
    if (joinSagaParts(saga.parts) === text) return;
    // Written directly: keep it as one part the user (or the import) owns.
    saga.parts = text ? [{ id: newId(), from: saga.parts[0]?.from ?? -1, to: saga.coversTo ?? -1, text, edited: true }] : [];
}

function setSagaParts(memory, parts, coversTo = memory.saga.coversTo) {
    const clean = parts.filter(p => String(p.text || '').trim());
    memory.saga = { ...memory.saga, parts: clean, text: joinSagaParts(clean), coversTo: clean.length ? coversTo : -1 };
}

function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function clampInt(value, min, max, fallback) {
    const n = parseInt(value, 10);
    if (Number.isNaN(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function esc(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// Rough token estimate (CJK/Hangul ~1 token per char, Latin ~3.5 chars per token)
function estTokens(str) {
    if (!str) return 0;
    let cjk = 0;
    for (const ch of str) {
        const c = ch.codePointAt(0);
        if ((c >= 0x3000 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff)) cjk++;
    }
    return Math.ceil(cjk * 1.1 + (str.length - cjk) / 3.5);
}

