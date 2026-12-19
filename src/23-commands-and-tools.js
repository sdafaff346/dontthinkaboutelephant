// ---------------------------------------------------------------- slash commands

function registerCommands() {
    const { SlashCommandParser, SlashCommand, SlashCommandNamedArgument, SlashCommandArgument, ARGUMENT_TYPE } = ctx();
    if (!SlashCommandParser || !SlashCommand) return;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-compress',
        callback: async (args) => {
            const to = String(args.to ?? '').trim();
            if (to) await runCompressUpTo(/^\d+$/.test(to) ? Number(to) : NaN);
            else await runCompress({ all: String(args.all) === 'true' });
            return '';
        },
        namedArgumentList: [
            SlashCommandNamedArgument.fromProps({
                name: 'to',
                description: 'summarize up to this message number as one episode (ignores the keep-recent and batch-size settings)',
                typeList: [ARGUMENT_TYPE.NUMBER],
            }),
            SlashCommandNamedArgument.fromProps({
                name: 'all',
                description: 'summarize every remaining message in several passes',
                typeList: [ARGUMENT_TYPE.BOOLEAN],
                defaultValue: 'false',
                enumList: ['true', 'false'],
            }),
        ],
        helpString: '<div>코끼리를 생각하지마: 미요약 메시지를 요약해 기억에 저장합니다. <code>/lm-compress all=true</code> 로 남은 전부를 처리합니다. <code>/lm-compress to=120</code> 은 #120까지를 에피소드 하나로 요약해요(최근 메시지 남기기·구간 크기 설정은 이번만 건너뜀).</div>',
    }));
    const simple = (name, help, fn) => SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name,
        callback: async (_args, value) => (await fn(String(value ?? '').trim())) ?? '',
        helpString: `<div>코끼리를 생각하지마: ${help}</div>`,
    }));
    simple('lm-audit', '기억을 캐릭터 카드·최근 대화와 맞춰 보고 틀리거나 낡은 곳을 찾아 고칩니다. 고칠 곳을 먼저 보여줘요.', async () => { await auditMemory(); return ''; });
    simple('lm-fix', '말로 기억을 고칩니다. 예: <code>/lm-fix 지금은 3월이야</code>. 고칠 곳을 먼저 보여주고 확인하면 고쳐요.', async (v) => { await fixMemoryByWords(v); return ''; });
    simple('lm-bible', '인물·설정·줄거리·타임라인·기록부를 스토리 바이블(.md)로 내려받습니다.', () => { downloadStoryBible(); return ''; });
    simple('lm-import-summary', '다른 확장이나 손으로 적은 예전 요약을 "지금까지의 이야기"로 가져옵니다.', async () => { await importOldSummary(); return ''; });
    simple('lm-compress-bg', '지금 채팅을 백그라운드에서 압축합니다. 시작한 뒤 다른 채팅으로 가도 계속돼요.', async () => { await startBackgroundCompress(); return ''; });
    simple('lm-injected', '지난 답변에 넣은 기억(핵심 기억, 현재 상태, 관련 옛 기억과 고른 이유)과 다음 답변 미리보기를 엽니다.', async () => { await openPeek(); return ''; });
    simple('lm-recall', '다음 답변에 넣을 기억을 직접 골라요. 예: <code>/lm-recall 반지</code>(바로 검색), <code>/lm-recall clear</code>(예약 모두 풀기). 답변을 받고 다음 메시지를 보내면 예약이 저절로 풀려요.', async (v) => {
        if (!hasChat()) { toastr.warning('채팅을 먼저 열어주세요.'); return ''; }
        if (/^(clear|off|풀기|해제)$/i.test(v)) { clearPicks(); return ''; }
        await openRecallPicker(v);
        return '';
    });
    simple('lm-address', '누가 누구를 뭐라고 부르는지 호칭표를 엽니다.', () => { openAddressTable(); return ''; });
    simple('lm-chronicle', '작중 시간 순서로 묶은 연표를 엽니다.', () => { openChronicle(); return ''; });
    simple('lm-status', '답변에서 읽은 상태창 기록을 엽니다.', () => { openStatusHistory(); return ''; });
    simple('lm-status-detect', '이 채팅의 상태창 모양을 자동으로 찾고, 고르면 이 채팅에 고정합니다.', () => { openStatusDetect(); return ''; });
    simple('lm-relations', '기록부의 관계 항목으로 인물 관계도를 그립니다.', () => { openRelationMap(); return ''; });
    simple('lm-locker', '물건과 이야기 속 편지·문자를 사람별로 모아 둔 사물함을 엽니다.', () => { openLocker(); return ''; });
    simple('lm-merge', '다른 채팅이나 파일의 기억을 지금 기억에 합칩니다.', async () => { await openMerge(); return ''; });
    simple('lm-compare', '같은 대화를 두 지시문 방식으로 요약해 비교합니다.', async () => { await compareStyles(); return ''; });
    simple('lm-verify', '요약·사건·기록부를 원본과 대조해서 틀린 곳을 찾습니다. <code>/lm-verify 5</code>(최근 5개), <code>/lm-verify unchecked</code>(아직 안 한 것), <code>flagged</code>(확인할 곳이 있는 것만), <code>chapters</code>, <code>all</code>, 끝에 <code>quick</code>을 붙이면 API 없이 이름·숫자만 봐요.', async (v) => {
        const words = String(v || '').toLowerCase().split(/\s+/).filter(Boolean);
        const localOnly = words.includes('quick') || words.includes('local');
        const scope = ['unchecked', 'flagged', 'chapters', 'all'].find(w => words.includes(w)) || 'recent';
        const num = words.find(w => /^\d+$/.test(w));
        await runVerify({ scope, localOnly, last: clampInt(num, 1, 50, 3) });
        return '';
    });
    simple('lm-recap', '기억에 있는 지난 이야기(지금까지의 이야기 마지막 부분, 최근 장면, 안 풀린 일)를 팝업으로 봅니다. API를 쓰지 않아요.', async () => { await maybeAwayRecap({ force: true }); return ''; });
    simple('lm-diag', '버그 제보용 진단 정보(버전·설정·개수·최근 오류, 이야기 내용·이름·키 제외)를 복사하고 보여줍니다.', async () => openDiagnostics());
    simple('lm-estimate', '남은 메시지를 전부 압축할 때 드는 API 호출 수와 토큰을 어림합니다.', () => {
        const est = estimateRemaining();
        if (!est) return '';
        const text = est.count ? `#${est.start}~#${est.end} (${est.count}개, ${est.batches}구간) · ${estimateText(est)}` : '압축할 메시지가 없어요.';
        toastr.info(text, `${APP_NAME} · 비용 예측`, { timeOut: 10000 });
        return text;
    });
    simple('lm-star', '메시지를 중요 장면으로 표시하거나 해제합니다. 번호가 없으면 마지막 메시지예요.', async (v) => {
        const id = v === '' ? ctx().chat.length - 1 : clampInt(v, 0, ctx().chat.length - 1, -1);
        if (id >= 0) await toggleStar(id);
        return '';
    });
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-compact',
        callback: async () => {
            await runCompact();
            return '';
        },
        helpString: '<div>코끼리를 생각하지마: 덜 중요한 기억부터 압축하고 오래된 기억을 챕터·줄거리로 합칩니다.</div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-unhide',
        callback: async (_args, value) => {
            const v = String(value || '').trim();
            await runUnhideAll(['all', 'ours', 'others'].includes(v) ? { scope: v } : {});
            return '';
        },
        helpString: '<div>코끼리를 생각하지마: 이 채팅에서 숨겨진 메시지를 모두 다시 보이게 합니다(코끼리가 숨긴 것 + 직접·다른 확장이 숨긴 것). 기억은 그대로예요. <code>/lm-unhide ours</code>는 코끼리가 숨긴 것만, <code>/lm-unhide others</code>는 그 밖의 것만.</div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-cut',
        callback: async (_args, value) => {
            // Only a plain message number counts: "abc" used to read as #0 and "120-149" as #120149.
            const raw = String(value || '').trim();
            if (raw && !/^#?\d+$/.test(raw)) {
                toastr.warning('메시지 번호를 숫자 하나로 적어 주세요. 예: /lm-cut 149', APP_NAME);
                return '';
            }
            await runCutMemory(raw ? { cut: Number(raw.replace('#', '')) + 1 } : {});
            return '';
        },
        helpString: '<div>코끼리를 생각하지마: 지정한 메시지까지의 기억만 남기고 그 뒤를 요약한 기억을 지웁니다. <code>/lm-cut 149</code>는 #149까지 남겨요. 번호 없이 쓰면 물어봐요. 분기한 채팅에 원래 채팅의 뒷이야기 기억이 따라왔을 때 써요.</div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-undo',
        callback: async () => {
            await runUndo();
            return '';
        },
        helpString: '<div>코끼리를 생각하지마: 마지막 기억 작업을 되돌립니다.</div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-manager',
        callback: async () => {
            await openManager();
            return '';
        },
        helpString: '<div>코끼리를 생각하지마: 코끼리의 기억장을 엽니다.</div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-stop',
        callback: () => {
            runStop();
            return '';
        },
        helpString: '<div>코끼리를 생각하지마: 진행 중인 요약/정리를 중지합니다.</div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-search',
        callback: async (_args, value) => {
            const query = String(value || '').trim();
            if (!query) {
                toastr.info('찾을 말을 함께 적어 주세요. 예: /lm-search 반지 | /echo', APP_NAME);
                return '';
            }
            const { results } = await runSearch(query);
            return recallText(results) || '(no results)';
        },
        unnamedArgumentList: [
            SlashCommandArgument.fromProps({
                description: 'search text',
                typeList: [ARGUMENT_TYPE.STRING],
                isRequired: true,
            }),
        ],
        returns: 'recalled memories for the search text',
        helpString: '<div>코끼리를 생각하지마: 기억에서 관련 장면을 검색합니다. 예: <code>/lm-search 반지 | /echo</code></div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-reindex',
        callback: async () => {
            await syncVectors({ notify: true, full: true });
            return '';
        },
        helpString: '<div>코끼리를 생각하지마: 숨긴 메시지까지 포함해 검색 색인을 맞춥니다.</div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-ask',
        callback: async (_args, value) => {
            const question = String(value || '').trim();
            if (!question) {
                toastr.info('물어볼 내용을 함께 적어 주세요. 예: /lm-ask 처음 만난 게 언제지?', APP_NAME);
                return '';
            }
            if (!hasChat()) return '';
            const { answer } = await askMemory(question);
            // Typed on its own the command's result goes nowhere, so show it too.
            if (answer) toastr.info(esc(answer).replace(/\n/g, '<br>'), `${APP_NAME} · ${esc(question).slice(0, 40)}`, { timeOut: 20000, extendedTimeOut: 10000, closeButton: true, escapeHtml: false });
            return answer;
        },
        unnamedArgumentList: [
            SlashCommandArgument.fromProps({ description: 'question about the story', typeList: [ARGUMENT_TYPE.STRING], isRequired: true }),
        ],
        returns: 'the answer',
        helpString: '<div>코끼리를 생각하지마: 지금까지의 이야기에 대해 물어봅니다. 답은 알림으로 보여 주고, 다음 명령으로도 넘겨요. 예: <code>/lm-ask 깡이랑 처음 만난 게 언제야?</code></div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-memtest',
        callback: async () => { if (hasChat()) await openMemTest(); return ''; },
        helpString: '<div>코끼리를 생각하지마: 기억력 시험 창을 열어요. 옛 대화로 문제를 내고 기억만으로 맞혀서 점수를 매겨요.</div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-wiki',
        callback: async () => {
            await buildWiki();
            return '';
        },
        helpString: '<div>코끼리를 생각하지마: 기억을 위키로 정리합니다.</div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-voice',
        callback: async () => {
            await harvestVoices();
            return '';
        },
        helpString: '<div>코끼리를 생각하지마: 숨겨진 원본 대사에서 캐릭터 말투와 대사 샘플을 다시 모읍니다.</div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-tidy-cast',
        callback: async () => {
            await cleanCharacterEntries();
            return '';
        },
        helpString: '<div>코끼리를 생각하지마: 기록부 인물 항목에서 성격을 새로 규정한 표현을 걷어냅니다 (미리보기 후 적용).</div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-autoindex',
        callback: (_args, value) => {
            const s = getSettings();
            const v = String(value || '').trim().toLowerCase();
            setAutoIndex(v === 'on' ? true : v === 'off' ? false : !s.autoIndex);
            return s.autoIndex ? 'on' : 'off';
        },
        unnamedArgumentList: [
            SlashCommandArgument.fromProps({ description: 'on, off, or empty to toggle', typeList: [ARGUMENT_TYPE.STRING], isRequired: false, enumList: ['on', 'off'] }),
        ],
        helpString: '<div>코끼리를 생각하지마: 자동 색인을 켜거나 끕니다. 예: <code>/lm-autoindex off</code></div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-auto',
        callback: (_args, value) => {
            const s = getSettings();
            const v = String(value || '').trim().toLowerCase();
            if (v && v !== 'on' && v !== 'off') {
                toastr.warning('on 또는 off로 적어 주세요. 비워 두면 켜기/끄기를 바꿔요.', APP_NAME);
                return s.autoCompress ? 'on' : 'off';
            }
            setAutoCompress(v === 'on' ? true : v === 'off' ? false : !s.autoCompress);
            return s.autoCompress ? 'on' : 'off';
        },
        unnamedArgumentList: [
            SlashCommandArgument.fromProps({ description: 'on, off, or empty to toggle', typeList: [ARGUMENT_TYPE.STRING], isRequired: false, enumList: ['on', 'off'] }),
        ],
        helpString: '<div>코끼리를 생각하지마: 자동 압축을 켜거나 끕니다. 예: <code>/lm-auto on</code></div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-remember',
        callback: async (_args, value) => {
            const text = String(value || '').trim();
            if (!text) {
                toastr.info('꼭 기억할 내용을 함께 적어 주세요. 예: /lm-remember 린은 고양이를 무서워한다', APP_NAME);
                return '';
            }
            if (!hasChat()) return '';
            await saveMustRemember(text, { label: '기억에 새기기' });
            return '';
        },
        unnamedArgumentList: [
            SlashCommandArgument.fromProps({ description: 'text to always remember', typeList: [ARGUMENT_TYPE.STRING], isRequired: true }),
        ],
        helpString: '<div>코끼리를 생각하지마: "꼭 기억할 것"에 내용을 새깁니다. 예: <code>/lm-remember 레온은 고양이 알레르기가 있다</code></div>',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'lm-show',
        callback: () => buildMemoryText(getMemory(false)) || '(no memory)',
        returns: 'the memory text that is injected into the prompt',
        helpString: '<div>코끼리를 생각하지마: 현재 주입되는 기억 텍스트를 반환합니다. 예: <code>/lm-show | /echo</code></div>',
    }));
}

// ---------------------------------------------------------------- wand menu

function setAutoCompress(on) {
    const s = getSettings();
    s.autoCompress = !!on;
    ctx().saveSettingsDebounced();
    syncSettingInputs();
    renderLive();
    toastr.info(`자동 압축을 ${s.autoCompress ? `켰어요. 미요약이 ${s.autoCompressAt}개 쌓이면 알아서 압축해요` : '껐어요'}.`, APP_NAME);
    if (s.autoCompress) maybeAutoCompress();
}

function setAutoIndex(on) {
    const s = getSettings();
    s.autoIndex = !!on;
    ctx().saveSettingsDebounced();
    syncSettingInputs();
    renderLive();
    toastr.info(s.autoIndex
        ? '자동 색인을 켰어요. 기억이 바뀔 때마다 알아서 색인을 맞춰요.'
        : '자동 색인을 껐어요. 회상 탭의 "전체 색인"을 누를 때만 색인해요. 이미 만든 색인으로 검색은 계속돼요.', APP_NAME);
    if (s.autoIndex && hasChat()) syncAfter();
}

// ---------------------------------------------------------------- fix the memory in words
// "지금 11월인데 3월로 바꿔줘", "린은 아직 깡을 안 믿어": the model turns a request into a
// small list of edits, the user sees them first, and nothing changes without a confirm.
const FIX_KINDS = ['scene', 'set', 'close', 'delete', 'episode', 'saga', 'cast'];

function fixMemoryContext(memory) {
    const ids = new Map();
    const tl = memory.timeline.map((n, i) => {
        const id = `E${i + 1}`;
        ids.set(id, n);
        return `[${id}] ${n.title}${n.when ? ` (in-story: ${n.when})` : ''} · ${rangeLabel(n.from, n.to)}\n${n.text}`;
    });
    const cast = (memory.cast || []).map(m => `- ${m.name}: ${(m.core || '').slice(0, 400)}${m.speech ? ` | speech: ${m.speech.slice(0, 200)}` : ''}`).join('\n');
    const text = [
        memory.saga?.text && `<story_so_far>\n${memory.saga.text}\n</story_so_far>`,
        tl.length && `<timeline>\n${tl.join('\n\n')}\n</timeline>`,
        `<ledger>\n${ledgerText(memory.ledger) || '(empty)'}\n</ledger>`,
        cast && `<cast>\n${cast}\n</cast>`,
    ].filter(Boolean).join('\n\n');
    return { text, ids };
}

function fixSystemPrompt() {
    return `You correct a story's memory notes on the user's request. Change only what the request asks for, and nothing else.
Reply with:
<changes>
[JSON array]
</changes>
<note>one short sentence to the user, in Korean: what you changed, or why nothing was changed</note>

Operations:
{"op":"scene","time":"...","place":"...","present":"...","mood":"..."} (only the fields that change)
{"op":"set","cat":"character|relation|thread|item|fact|note","key":"<existing key, or a new one>","value":"<complete corrected fact>","knownBy":["names, for secrets"]}
{"op":"close","cat":"thread","key":"..."}
{"op":"delete","cat":"...","key":"..."}
{"op":"episode","id":"E3","title":"...","when":"...","text":"<the full corrected note>"} (only the fields that change; keep everything the request does not touch)
{"op":"saga","find":"<exact text from story_so_far>","replace":"<corrected text>"}
{"op":"cast","name":"...","core":"<full corrected description>","speech":"..."}

Rules:
- Use keys, ids and names exactly as they appear in the memory.
- When text is replaced, keep the language and style of the existing notes and every detail the request does not mention.
- If the request is unclear, asks about something not in the memory, or would need a guess, return [] and say so in <note>.`;
}

function describeFix(op, memory, ids) {
    const cut = (t, n = 80) => { t = String(t ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };
    switch (op.op) {
        case 'scene': {
            const sc = memory.ledger.scene || {};
            const names = { time: '시간', place: '장소', present: '함께 있는 인물', mood: '분위기' };
            return Object.keys(names).filter(k => typeof op[k] === 'string' && op[k].trim()).map(k => `장면 · ${names[k]}: ${cut(sc[k] || '(없음)')} → ${cut(op[k])}`).join('<br>');
        }
        case 'set': {
            const old = memory.ledger.entries.find(e => e.cat === ledgerCat(op.cat) && e.key === op.key);
            return `기록부 · ${esc(op.key)}: ${old ? `${esc(cut(old.value))} → ` : '(새 항목) '}${esc(cut(op.value))}${op.knownBy?.length ? ` · 아는 사람: ${esc(op.knownBy.join(', '))}` : ''}`;
        }
        case 'close': return `기록부 · ${esc(op.key)}: 해결됨으로 표시`;
        case 'delete': return `기록부 · ${esc(op.key)}: 지우기`;
        case 'episode': {
            const n = ids.get(op.id);
            if (!n) return '';
            const parts = [];
            if (op.title) parts.push(`제목 ${esc(cut(n.title, 40))} → ${esc(cut(op.title, 40))}`);
            if (op.when) parts.push(`작중 시간 ${esc(n.when || '(없음)')} → ${esc(op.when)}`);
            if (op.text) parts.push(`내용 → ${esc(cut(op.text, 120))}`);
            return parts.length ? `타임라인 ${esc(op.id)} '${esc(cut(n.title, 30))}' · ${parts.join(' · ')}` : '';
        }
        case 'saga':
            return memory.saga?.text?.includes(op.find || '\u0000') ? `지금까지의 이야기 · "${esc(cut(op.find, 60))}" → "${esc(cut(op.replace, 60))}"` : '';
        case 'cast': {
            const m = (memory.cast || []).find(c => normName(c.name) === normName(op.name));
            if (!m) return '';
            return `캐릭터 · ${esc(m.name)}: ${op.core ? `설명 → ${esc(cut(op.core, 100))}` : ''}${op.speech ? ` 말투 → ${esc(cut(op.speech, 60))}` : ''}`;
        }
        default: return '';
    }
}

function applyFix(memory, ops, ids) {
    let n = 0;
    const ledgerOps = ops.filter(o => ['scene', 'set', 'close', 'delete'].includes(o.op));
    if (ledgerOps.length) n += applyLedgerOps(memory, ledgerOps, Math.max(memory.cursor, 0)) || 0;
    for (const op of ops) {
        if (op.op === 'episode') {
            const node = ids.get(op.id);
            if (!node) continue;
            if (op.title) node.title = String(op.title).slice(0, 200);
            if (op.when) node.when = String(op.when).slice(0, 120);
            if (op.text && String(op.text).trim().length > 10) node.text = String(op.text).trim();
            n++;
        } else if (op.op === 'saga' && op.find && memory.saga?.text?.includes(op.find)) {
            // Only the part that holds the words changes; the other parts stay as they were.
            const part = (memory.saga.parts || []).find(p => String(p.text).includes(op.find));
            if (part) {
                part.text = String(part.text).replace(op.find, String(op.replace ?? ''));
                part.edited = true;
                setSagaParts(memory, memory.saga.parts);
            } else memory.saga.text = memory.saga.text.replace(op.find, String(op.replace ?? ''));
            n++;
        } else if (op.op === 'cast') {
            const m = (memory.cast || []).find(c => normName(c.name) === normName(op.name));
            if (!m) continue;
            if (op.core) { m.core = String(op.core).trim(); m.lockCore = true; }
            if (op.speech) m.speech = String(op.speech).trim();
            n++;
        }
    }
    return n;
}

async function fixMemoryByWords(request) {
    request = String(request || '').trim();
    if (!hasChat()) { toastr.info('채팅을 먼저 열어 주세요.'); return false; }
    const memory = getMemory(false);
    if (!memory || (memory.cursor < 0 && !memory.ledger.entries.length)) { toastr.info('아직 고칠 기억이 없어요. 먼저 압축해 주세요.'); return false; }
    if (!request) {
        request = String(await lmInput('말로 기억 고치기', '<p>무엇을 어떻게 고칠지 말로 적어 주세요.</p><p class="lm-hint">예: 지금은 11월이 아니라 3월이야 · 린은 아직 깡을 믿지 않아 · 반지는 깡이 아니라 미루가 갖고 있어</p>', '', { rows: 3 }) || '').trim();
        if (!request) return;
    }
    if (busy) { toastr.info('다른 작업이 끝난 뒤에 다시 해 주세요.'); return false; }
    const { text, ids } = fixMemoryContext(memory);
    let out;
    const toast = toastr.info('고칠 곳을 찾는 중…', APP_NAME, { timeOut: 0, extendedTimeOut: 0 });
    try {
        out = await callModel(fixSystemPrompt(), `${text}\n\n<request>\n${request}\n</request>`, { task: 'tidy', retries: 1 });
    } catch (err) {
        toastr.clear(toast);
        { toastr.error(esc(err.message || String(err)), '기억 고치기 실패'); return false; }
    }
    toastr.clear(toast);
    const note = cleanOutput(extractTag(out, 'note') || '').trim();
    const ops = (parseJsonLenient(extractTag(out, 'changes') || '') || [])
        .filter(o => o && typeof o === 'object')
        .map(o => ({ ...o, op: String(o.op || '').toLowerCase() === 'scene' ? 'scene' : (FIX_KINDS.includes(String(o.op || '').toLowerCase()) ? String(o.op).toLowerCase() : ledgerOpKind(o.op)) }))
        .filter(o => FIX_KINDS.includes(o.op));
    const lines = ops.map(o => describeFix(o, memory, ids)).filter(Boolean);
    if (!lines.length) {
        toastr.info(esc(note || '바꿀 곳을 찾지 못했어요. 이름이나 장면을 더 분명하게 적어 보세요.'), '기억 고치기', { timeOut: 10000 });
        return false;
    }
    const ok = await lmConfirm('이렇게 고칠까요?', `${note ? `<p>${esc(note)}</p>` : ''}<div class="lm-fix-list">${lines.map(l => `<div>${l}</div>`).join('')}</div><p class="lm-hint">적용한 뒤에도 기억장의 되돌리기로 돌아갈 수 있어요.</p>`, { okButton: '고치기', cancelButton: '그만두기' });
    if (!ok) return false;
    const fresh = getMemory(false);
    if (fresh !== memory) { toastr.warning('그 사이 채팅이 바뀌어서 고치지 않았어요.'); return false; }
    pushHistory(memory, '말로 기억 고치기');
    const n = applyFix(memory, ops, ids);
    await persistChat();
    refreshInjection();
    updateStatus();
    logActivity('edit', `말로 고치기: ${request.slice(0, 60)} · ${n}곳`);
    toastr.success(`${n}곳을 고쳤어요.`, '기억 고치기');
    return true;
}

// ---------------------------------------------------------------- check the memory and fix it (v2.8.14)
// A memory written long ago (or by a weaker model) keeps old mistakes: threads that already
// ended, a scene from many messages back, a character note the card contradicts, the same fact
// twice, sentences cut off in the middle. Here the model reads the memory next to the card and
// the latest messages and suggests fixes with the same edits as "말로 기억 고치기"; the user
// ticks the ones to keep. The timeline is checked only when asked, a few episodes per call.
const AUDIT_TIMELINE_CHARS = 24000;
const AUDIT_MAX_OPS = 25;

function auditRecentText(limit = 9000) {
    const { chat, name1 } = ctx();
    const lines = [];
    let used = 0;
    for (let i = (chat || []).length - 1; i >= 0 && used < limit; i--) {
        const m = chat[i];
        if (!m || m.is_system) continue;
        const t = stripMessage(m.mes).replace(/\s+/g, ' ').trim().slice(0, 700);
        if (!t) continue;
        const line = `#${i} ${m.is_user ? name1 : m.name}: ${t}`;
        lines.unshift(line);
        used += line.length;
    }
    return lines.join('\n');
}

function auditTimelineIds(memory) {
    return new Map(memory.timeline.map((n, i) => [`E${i + 1}`, n]));
}

// The pieces to send: the main memory first, then the timeline in parts when asked.
function auditParts(memory, { withTimeline = false } = {}) {
    let cards = [];
    try { cards = cardCharacters(); } catch { cards = []; }
    const card = cards.map(c => `<character_card name="${esc(c.name)}">\n${String(c.text || '').slice(0, 6000)}\n</character_card>`).join('\n');
    const recent = `<latest_messages>\n${auditRecentText() || '(none)'}\n</latest_messages>`;
    const cast = (memory.cast || []).map(m => `- ${m.name}${m.aliases?.length ? ` (also: ${m.aliases.join(', ')})` : ''}: ${m.core || '(empty)'}${m.speech ? ` | speech: ${m.speech}` : ''}`).join('\n');
    const parts = [{
        kind: 'main',
        label: '기록부·장면·캐릭터·지금까지의 이야기',
        text: [
            card,
            memory.saga?.text && `<story_so_far>\n${memory.saga.text}\n</story_so_far>`,
            `<ledger>\n${ledgerText(memory.ledger) || '(empty)'}\n</ledger>`,
            `<cast>\n${cast || '(empty)'}\n</cast>`,
            recent,
        ].filter(Boolean).join('\n\n'),
    }];
    if (withTimeline && memory.timeline.length) {
        const names = (memory.cast || []).map(m => m.name).join(', ');
        let chunk = [];
        let size = 0;
        const flush = () => {
            if (!chunk.length) return;
            parts.push({
                kind: 'timeline',
                label: `타임라인 ${chunk[0].id}~${chunk[chunk.length - 1].id}`,
                text: [names && `<names_in_use>${names}</names_in_use>`, `<timeline>\n${chunk.map(x => x.text).join('\n\n')}\n</timeline>`].filter(Boolean).join('\n\n'),
            });
            chunk = [];
            size = 0;
        };
        memory.timeline.forEach((n, i) => {
            const text = `[E${i + 1}] ${n.title}${n.when ? ` (in-story: ${n.when})` : ''} · ${rangeLabel(n.from, n.to)}\n${n.text}`;
            if (size && size + text.length > AUDIT_TIMELINE_CHARS) flush();
            chunk.push({ id: `E${i + 1}`, text });
            size += text.length;
        });
        flush();
    }
    return parts;
}

function auditSystemPrompt(kind) {
    const look = kind === 'timeline'
        ? `Look only for these problems in the timeline notes:
- a sentence cut off in the middle, or a note that ends mid-word;
- raw status-bar or interface text copied into a note (field labels, ◆ separators, numbers of a game panel);
- a person written with a different name from <names_in_use> (another script or spelling of the same person);
- text in a different language from the rest of the notes.`
        : `Look only for these problems:
- threads, promises or plans that the latest messages or the story so far show are finished, but are still open (close them);
- the current situation (time, place, who is present, mood) that the latest messages contradict;
- relations, addresses or feelings that the latest messages show have changed;
- a cast description that contradicts the character card on a hard fact (family, age, past events); the card wins;
- the same fact written twice under different keys (delete the weaker one);
- relative times ("tomorrow", "in three days") with nothing saying from when: rewrite them with the in-story day they mean, or leave them;
- a sentence cut off in the middle, or raw status-bar text in a note.`;
    return `You check a story's memory notes for mistakes and suggest small fixes. The character card and the latest messages are the truth; the notes may be old.
${look}
Do not rewrite notes for style, do not add new facts, do not shorten anything that is correct, and never guess. When unsure, leave it.
Reply with:
<changes>
[JSON array, at most ${AUDIT_MAX_OPS} items]
</changes>
<note>one short sentence to the user, in Korean: what you found, or that nothing needs fixing</note>

Every item has "why": one short Korean sentence saying what was wrong and where you saw it (for example "#812에서 약속을 지켰음").
Operations:
${kind === 'timeline' ? '' : `{"op":"scene","time":"...","place":"...","present":"...","mood":"...","why":"..."} (only the fields that change)
{"op":"set","cat":"character|relation|thread|item|fact|note","key":"<existing key>","value":"<complete corrected fact>","why":"..."}
{"op":"close","cat":"thread","key":"...","why":"..."}
{"op":"delete","cat":"...","key":"...","why":"..."}
{"op":"saga","find":"<exact text from story_so_far>","replace":"<corrected text>","why":"..."}
{"op":"cast","name":"...","core":"<full corrected description>","why":"..."}
`}{"op":"episode","id":"E3","text":"<the full corrected note>","why":"..."}${kind === 'timeline' ? '' : ' (only if a timeline note is shown)'}

Rules:
- Use keys, ids and names exactly as they appear in the memory.
- A replacement keeps the language and style of the existing notes and every detail that was right.
- If nothing needs fixing, return [] and say so in <note>.`;
}

function parseAuditOps(out, kind) {
    const allowed = kind === 'timeline' ? ['episode'] : FIX_KINDS;
    return (parseJsonLenient(extractTag(out, 'changes') || '') || [])
        .filter(o => o && typeof o === 'object')
        .map(o => ({ ...o, op: String(o.op || '').toLowerCase() === 'scene' ? 'scene' : (FIX_KINDS.includes(String(o.op || '').toLowerCase()) ? String(o.op).toLowerCase() : ledgerOpKind(o.op)) }))
        .filter(o => allowed.includes(o.op))
        .slice(0, AUDIT_MAX_OPS);
}

// Shows the found fixes with a box each (all ticked) and returns the ones left ticked.
async function pickAuditFixes(items, notes) {
    const picked = new Set(items.map((_, i) => i));
    const onChange = (event) => {
        const box = event.target?.closest?.('[data-audit-i]');
        if (!box) return;
        const i = Number(box.dataset.auditI);
        if (box.checked) picked.add(i); else picked.delete(i);
    };
    document.addEventListener('change', onChange, true);
    try {
        const body = `${notes.length ? `<p>${notes.map(esc).join('<br>')}</p>` : ''}<div class="lm-fix-list lm-audit-list">${items.map((x, i) => `<label class="lm-audit-row"><input type="checkbox" data-audit-i="${i}" checked><span>${x.line}${x.why ? `<small class="lm-hint">${esc(x.why)}</small>` : ''}</span></label>`).join('')}</div><p class="lm-hint">체크한 것만 고쳐요. 고친 뒤에도 되돌리기로 돌아갈 수 있어요.</p>`;
        const ok = await lmConfirm(`고칠 곳 ${items.length}개를 찾았어요`, body, { okButton: '체크한 것 고치기', cancelButton: '그만두기', wide: true });
        return ok ? items.filter((_, i) => picked.has(i)) : null;
    } finally {
        document.removeEventListener('change', onChange, true);
    }
}

async function auditMemory() {
    if (!hasChat()) { toastr.info('채팅을 먼저 열어 주세요.'); return false; }
    const memory = getMemory(false);
    if (!memory || (memory.cursor < 0 && !memory.ledger.entries.length)) { toastr.info('아직 점검할 기억이 없어요. 먼저 압축해 주세요.'); return false; }
    if (busy) { toastr.info('다른 작업이 끝난 뒤에 다시 해 주세요.'); return false; }
    const mainParts = auditParts(memory);
    const allParts = auditParts(memory, { withTimeline: true });
    const tlParts = allParts.length - 1;
    const tokens = (list) => list.reduce((n, x) => n + estTokens(x.text) + 900, 0);
    let withTimeline = false;
    const onChange = (event) => { if (event.target?.id === 'lm_audit_tl') withTimeline = event.target.checked; };
    document.addEventListener('change', onChange, true);
    let go;
    try {
        go = await lmConfirm('기억 점검해서 고치기',
            `<p>요약 모델이 지금 기억을 캐릭터 카드·최근 대화와 맞춰 보고, 틀리거나 낡은 곳을 찾아요. <b>바로 고치지 않고</b> 고칠 곳을 먼저 보여줘요.</p>
<p class="lm-hint">찾는 것: 이미 끝났는데 열려 있는 떡밥 · 지난 장면 · 바뀐 관계·호칭 · 카드와 어긋나는 캐해 · 같은 내용 두 번 · 기준 없는 "내일" · 중간에 잘린 문장</p>
<p>기본 점검: 모델 호출 <b>1번</b> (약 ${tokens(mainParts).toLocaleString()} 토큰)</p>
${tlParts ? `<label class="checkbox_label"><input type="checkbox" id="lm_audit_tl"> 타임라인 요약 ${memory.timeline.length}개도 점검 (+${tlParts}번, 약 ${tokens(allParts.slice(1)).toLocaleString()} 토큰)</label><p class="lm-hint">잘린 문장, 상태창 글, 다른 표기의 이름을 찾아요. 예전 모델로 요약한 채팅이면 켜 보세요.</p>` : ''}`,
            { okButton: '점검 시작', cancelButton: '그만두기' });
    } finally {
        document.removeEventListener('change', onChange, true);
    }
    if (!go) return false;
    const parts = withTimeline ? allParts : mainParts;
    const ids = auditTimelineIds(memory);
    const items = [];
    const notes = [];
    try {
        for (let i = 0; i < parts.length; i++) {
            setProgress(parts.length > 1 ? `기억 점검 ${i + 1}/${parts.length}` : '기억 점검 중…');
            const part = parts[i];
            const out = await callModel(auditSystemPrompt(part.kind), part.text, { task: 'tidy', retries: 1 });
            const note = cleanOutput(extractTag(out, 'note') || '').trim();
            const ops = parseAuditOps(out, part.kind);
            if (note && (ops.length || parts.length === 1)) notes.push(parts.length > 1 ? `${part.label}: ${note}` : note);
            for (const op of ops) {
                const line = describeFix(op, memory, ids);
                if (line) items.push({ op, line, why: String(op.why || '').trim().slice(0, 200) });
            }
        }
    } catch (err) {
        setProgress('');
        toastr.error(esc(err.message || String(err)), '기억 점검 실패');
        if (!items.length) return false;
    }
    setProgress('');
    if (!items.length) {
        toastr.success(esc(notes[0] || '고칠 곳을 찾지 못했어요.'), '기억 점검', { timeOut: 10000 });
        logActivity('edit', `기억 점검: 고칠 곳 없음 (${parts.length}번 호출)`);
        return false;
    }
    const chosen = await pickAuditFixes(items, notes);
    if (!chosen?.length) return false;
    const fresh = getMemory(false);
    if (fresh !== memory) { toastr.warning('그 사이 채팅이 바뀌어서 고치지 않았어요.'); return false; }
    pushHistory(memory, '기억 점검해서 고치기');
    const n = applyFix(memory, chosen.map(x => x.op), ids);
    memory.rev = (memory.rev || 0) + 1;
    await persistChat();
    refreshInjection();
    updateStatus();
    syncAfter();
    logActivity('edit', `기억 점검: ${items.length}곳 찾음 · ${n}곳 고침 (${parts.length}번 호출)`);
    toastr.success(`${n}곳을 고쳤어요.`, '기억 점검');
    return true;
}

// ---------------------------------------------------------------- bring in an old summary
// For people coming from another memory extension or a summary kept by hand: paste it, say
// which message it covers up to, and the memory carries on from there.
async function importOldSummary({ text = null, upTo = null } = {}) {
    if (!hasChat()) { toastr.info('채팅을 먼저 열어 주세요.'); return false; }
    const memory = getMemory(true);
    if (memory.cursor >= 0 || memory.timeline.length || memory.saga?.text) {
        { toastr.warning('이 채팅에는 이미 기억이 있어요. 예전 요약 가져오기는 아직 요약하지 않은 채팅에서만 쓸 수 있어요. 기억장 → 더보기 → 초기화로 비운 뒤에 다시 해 주세요.', '예전 요약 가져오기', { timeOut: 12000 }); return false; }
    }
    const last = ctx().chat.length - 1;
    if (text === null) {
        text = await lmInput('예전 요약 가져오기', '<p>다른 확장이나 로어북·메모장에 적어 둔 줄거리 요약을 붙여넣어 주세요. "지금까지의 이야기"로 들어가고, 그 다음부터 코끼리가 이어서 요약해요.</p>', '', { rows: 10, wide: true });
        if (!text || !String(text).trim()) return false;
    }
    if (upTo === null) {
        const v = await lmInput('어디까지의 요약인가요?', `<p>이 요약이 몇 번 메시지까지의 이야기인지 적어 주세요. (0~${last})</p><p class="lm-hint">그 메시지까지는 다시 요약하지 않아요. 잘 모르겠으면 조금 앞 번호를 적는 게 안전해요.</p>`, String(Math.max(0, last - getSettings().keepRecent)));
        if (v === null || v === false || v === '') return false;
        upTo = clampInt(v, 0, last, -1);
        if (upTo < 0) { toastr.warning('번호를 다시 확인해 주세요.'); return false; }
    }
    pushHistory(memory, '예전 요약 가져오기');
    memory.saga = { text: String(text).trim(), coversTo: upTo };
    memory.cursor = upTo;
    tagMessages(rangeIndices(0, upTo), SAGA_OWNER);
    if (getSettings().hideSummarized) {
        const toHide = rangeIndices(0, upTo).filter(i => ctx().chat[i] && !ctx().chat[i].is_system);
        setHidden(toHide, true);
        for (const i of toHide) {
            memory.hiddenRanges = addRange(memory.hiddenRanges, i, i);
            ctx().chat[i].extra.lm_hidden = true;
        }
    }
    await persistChat();
    refreshInjection();
    updateStatus();
    logActivity('compress', `예전 요약을 #0~#${upTo}의 "지금까지의 이야기"로 가져왔어요`);
    toastr.success(`#0~#${upTo}의 지금까지의 이야기로 넣었어요. #${upTo + 1}부터 이어서 요약해요.`, '예전 요약 가져오기', { timeOut: 10000 });
    return true;
}

// ---------------------------------------------------------------- story bible
// Everything in one document people can read, share or paste elsewhere. No model call.
function storyBibleMarkdown(memory) {
    const c = ctx();
    const out = [`# ${c.name2 || 'Story'} · 스토리 바이블`, '', `_${new Date().toLocaleString()} · #0~#${Math.max(memory.cursor, 0)}까지의 기억_`, ''];
    const ft = frameText(memory.frame);
    if (ft) out.push('## 작품 설정', '', ft, '');
    if (memory.cast?.length) {
        out.push('## 인물', '');
        for (const m of memory.cast) {
            out.push(`### ${m.name}${m.aliases?.length ? ` (${m.aliases.join(', ')})` : ''}`, '');
            if (m.core) out.push(m.core, '');
            if (m.speech) out.push(`- 말투: ${m.speech}`);
            if (m.self) out.push(`- 자기를 부르는 말: ${m.self}`);
            for (const c of m.calls || []) out.push(`- ${c.to}에게: ${c.term}${c.note ? ` (${c.note})` : ''}`);
            for (const q of (m.quotes || []).slice(0, 3)) out.push(`- ❝${typeof q === 'string' ? q : q.text}❞`);
            out.push('');
        }
    }
    const facts = memory.canon?.facts || [];
    if (facts.length) out.push('## 핵심 사실', '', ...facts.map(f => `- ${typeof f === 'string' ? f : f.text}`), '');
    if (memory.saga?.text) out.push('## 지금까지의 이야기', '', memory.saga.text, '');
    if (memory.timeline.length) {
        out.push('## 타임라인', '');
        for (const n of memory.timeline) {
            out.push(`### ${n.title}`, '', `_${rangeLabel(n.from, n.to)}${n.when ? ` · 작중 ${n.when}` : ''}_`, '', n.text, '');
        }
    }
    const cats = { relation: '관계', character: '인물 상태', thread: '열린 일·약속', fact: '설정·비밀', item: '물건', note: '꼭 기억할 메모', divergence: '원작과 다른 점' };
    const sc = memory.ledger.scene || {};
    const scene = [sc.time, sc.place, sc.present && `함께: ${sc.present}`, sc.mood].filter(Boolean).join(' · ');
    if (scene) out.push('## 마지막 장면', '', scene, '');
    for (const [cat, label] of Object.entries(cats)) {
        const list = memory.ledger.entries.filter(e => e.cat === cat && e.status !== 'closed');
        if (!list.length) continue;
        out.push(`## ${label}`, '', ...list.map(e => `- **${e.key}**${e.label ? ` [${e.label}]` : ''}: ${e.value}${e.knownBy?.length ? ` _(아는 사람: ${e.knownBy.join(', ')})_` : ''}`), '');
    }
    const hooks = (memory.hooks || []).filter(h => h.status === 'open');
    if (hooks.length) out.push('## 아직 풀리지 않은 복선', '', ...hooks.map(h => `- ${h.text}`), '');
    if (memory.shifts?.length) out.push('## 관계·감정 변화', '', ...memory.shifts.slice(-40).map(x => `- ${x.who}${x.toward ? ` → ${x.toward}` : ''}: ${x.before ? `${x.before} → ` : ''}${x.after}${x.why ? ` (${x.why})` : ''}`), '');
    return out.join('\n');
}

function downloadStoryBible(memory = getMemory(false)) {
    if (!memory || (memory.cursor < 0 && !memory.ledger.entries.length)) { toastr.info('아직 기억이 없어요.'); return false; }
    downloadFile(`elephant-bible-${fileSafe(ctx().getCurrentChatId())}.md`, storyBibleMarkdown(memory), 'text/markdown');
}

