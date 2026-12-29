// ---------------------------------------------------------------- warnings of the reply check: sorting out, Korean, the window

// v2.8.34. A warning ends up as one of three: real (⚠), unsure (a faint ⓘ) or false (no mark at all).

// Drops issues the model could not back up: an "evidence" quote that is not in the context,
// or a quote that is not in the reply. Model-invented facts were a common cause of false alarms.
function filterIssues(issues, context, reply) {
    const ctxNorm = normQuote(context);
    const replyNorm = normQuote(reply);
    const found = (text, hay) => {
        const n = normQuote(text);
        if (n.length < 4) return false;
        if (hay.includes(n)) return true;
        // Allow quotes shortened with an ellipsis: every longer piece must be present.
        const pieces = String(text).split(/\.{3}|…/).map(normQuote).filter(x => x.length >= 4);
        return pieces.length > 1 && pieces.every(x => hay.includes(x));
    };
    // Unverified warnings are not thrown away: models often paraphrase or skip the evidence even
    // when the contradiction is real. They go to the second check, which must confirm them.
    const sure = [];
    const unsure = [];
    const seen = new Set();
    for (const i of issues) {
        // The same clash reported twice in other words.
        const same = `${normQuote(i.quote)}|${normQuote(i.evidence)}`;
        if (same.length > 8 && seen.has(same)) continue;
        seen.add(same);
        let why = '';
        if (i.quote && !found(i.quote, replyNorm)) why = 'quote';
        else if (!i.problem.startsWith('[캐해]') && (!i.evidence || !found(i.evidence, ctxNorm))) why = 'evidence';
        if (why) unsure.push({ ...i, unverified: why });
        else sure.push(i);
    }
    return { sure, unsure };
}

// The reply in a few pieces, so each thing it says is looked up on its own.
function checkQueries(reply, size = 600, most = 3) {
    const parts = String(reply || '').match(new RegExp(`[\\s\\S]{1,${size}}(?:[.!?。！？…"”」\\n]|$)|[\\s\\S]{1,${size}}`, 'g')) || [];
    return parts.map(x => x.trim()).filter(Boolean).slice(-most);
}

// When the evidence of a warning was true, or -1 when nothing says.
function evidenceAt(memory, issue) {
    const cited = Number(/#(\d+)/.exec(issue.source)?.[1] ?? NaN);
    if (cited >= 0) return cited;
    const key = normQuote(issue.evidence);
    if (key.length < 6) return -1;
    const entry = memory.ledger.entries.find(e => normQuote(`${e.key}: ${e.value}`).includes(key));
    return entry?.updatedAt ?? memory.timeline.find(n => normQuote(n.text).includes(key))?.to ?? -1;
}

// ---- warnings the user said are fine
// memory.checkOk: [{ q, e, p, at }]. Only the same clash counts: another reply that breaks the
// same fact in a different way is still reported.
const CHECK_OK_MAX = 60;

const acceptedList = (memory) => (Array.isArray(memory.checkOk) ? memory.checkOk.filter(o => o && typeof o === 'object') : []);

function acceptIssue(memory, x) {
    memory.checkOk = [...acceptedList(memory), { q: x.quote, e: x.evidence, p: x.problem, at: ctx().chat.length - 1 }].slice(-CHECK_OK_MAX);
}

function isAccepted(memory, x) {
    return acceptedList(memory).some(o => {
        const [a, b] = [normQuote(o?.e), normQuote(x.evidence)];
        const sameFact = a.length >= 6 && b.length >= 6 ? a.includes(b) || b.includes(a) || textOverlap(a, b) >= 0.6 : a === b;
        return sameFact && (textOverlap(o.q, x.quote) >= 0.6 || (textOverlap(o.p, x.problem) >= 0.7 && textOverlap(o.q, x.quote) >= 0.3));
    });
}

function acceptedText(memory) {
    const list = acceptedList(memory).slice(-10).filter(o => o?.p);
    return list.length ? `<accepted_by_user>\nThe user looked at these earlier warnings and said they are fine. Do not report the same thing again.\n${list.map(o => `- "${o.q}" against "${o.e}": ${o.p}`).join('\n')}\n</accepted_by_user>` : '';
}

// What the whole story says about one warning: the recall index (events, every summary, the
// original lines), plus the messages after the memory that did not fit into the check.
async function warningEvidence(memory, issue, { messageId, gapStart, firstShown }) {
    const { chat } = ctx();
    const queries = [`${issue.quote} ${issue.evidence}`.trim(), issue.problem.replace('[캐해]', '').trim()].filter(Boolean);
    const found = new Map();
    const add = (from, to, text) => {
        const key = `${from}|${text.slice(0, 80)}`;
        if (text.trim() && !found.has(key)) found.set(key, { from, to, text: text.replace(/\s*\n+\s*/g, ' / ').slice(0, 700) });
    };
    for (const item of await storySearch(memory, queries, { topK: 5, budget: 1000, before: messageId })) add(item.from ?? -2, item.to ?? item.from ?? -2, item.display);
    const lines = (i) => {
        const m = chat[i];
        if (!m || isQrMessage(m) || (m.is_system && !m.extra?.lm_hidden)) return [];
        return checkQueries(messageLine(m, i), 500, 20).map(text => ({ hash: hashString(`chk|${text}`), text, from: i }));
    };
    const unseen = [];
    for (let i = gapStart; i < firstShown; i++) unseen.push(...lines(i));
    if (unseen.length) for (const q of queries) for (const hit of bm25Search(unseen, q, 2)) add(hit.from, hit.from, hit.text);
    // The message the warning points to, and the one after it.
    const cited = Number(/#(\d+)/.exec(issue.source)?.[1] ?? NaN);
    if (cited < Math.min(firstShown, messageId)) {
        for (const i of [cited, cited + 1]) {
            const own = i < messageId ? lines(i) : [];
            const best = own.length > 1 ? bm25Search(own, queries.join(' '), 1)[0] || own[0] : own[0];
            if (best) add(i, i, best.text);
        }
    }
    const known = evidenceAt(memory, issue);
    return [...found.values()].sort((a, b) => a.from - b.from).map(x => `- [${rangeLabel(x.from, x.to)}${known >= 0 && x.from > known ? ', LATER than the evidence' : ''}] ${x.text}`).join('\n');
}

function notKorean(text) {
    return !['Korean', ''].includes(scriptOf(text));
}

function readVerdict(v) {
    if (!v) return '';
    const word = String(v.verdict ?? v.keep ?? '').trim().toLowerCase();
    if (/^(real|true|keep|yes)/.test(word)) return 'real';
    if (/^(false|no|drop|wrong)/.test(word)) return 'false';
    return 'unsure';
}

// Second opinion on flagged issues only: is each one still a contradiction once the recent
// messages, and what the whole story says about it, are taken into account?
async function doubleCheckIssues(issues, context, signal = null, look = null) {
    const system = `You double-check warnings from a continuity checker for an ongoing interactive story. The checker often makes these mistakes: it trusts an older summary over newer messages, it misses that the recent messages already changed or explained something, it treats new information as a contradiction, it takes a joke, lie, guess, dream, memory or figure of speech literally, or it misreads who did what.

For each numbered warning, look again at the recent messages and at the lines under "found in the story" (a search of the whole story; the number says when, the newest information wins, and a line marked LATER may be what made the evidence outdated). Then decide:
- "real": the new reply clearly contradicts the latest established state, and nothing explains it.
- "false": something explains it, the fact has changed since, it is only new information, or it is not really a contradiction.
- "unsure": you looked, and it could honestly be either. Do not use this for warnings that merely lack support: those are "false".

Reply with only:
<verdicts>
[{"i":<warning number>,"why":"<one short reason in Korean, with the message number it rests on, like #123>","proof":"<for real: short exact quote, from before the new reply, of the latest established fact>","verdict":"real|false|unsure"}]
</verdicts>
A warning marked [translate] also gets "ko":{"quote":"...","evidence":"...","problem":"..."}: natural Korean translations of what the reply says, what it conflicts with, and the explanation. Translate the dialogue too; keep names readable in Korean.`;
    const evidence = look ? await Promise.all(issues.map(x => warningEvidence(look.memory, x, look).catch(err => {
        console.warn(LOG_PREFIX, 'warning search skipped', err);
        return '';
    }))) : [];
    if (signal?.aborted) throw new Error('aborted');
    const list = issues.map((x, i) => `${i}. reply says: "${x.quote}" | conflicts with: "${x.evidence || '(no evidence given)'}" (${x.source || '?'}) | ${x.problem}${x.unverified ? ` [the checker's ${x.unverified === 'quote' ? 'quote from the reply' : 'evidence'} was not found word for word; check the text yourself, and call it real only if the contradiction is clear]` : ''}${[x.quote, x.evidence, x.problem].some(notKorean) ? ' [translate]' : ''}${evidence[i] ? `\nfound in the story:\n${evidence[i]}` : ''}`).join('\n\n');
    const out = await withTimeout(callModel(system, `${context}\n\n<warnings>\n${list}\n</warnings>`, { task: 'check', retries: 0, expectTag: 'verdicts', signal }), TURN_TIMEOUT_MS);
    const verdicts = parseJsonLenient(extractTag(out, 'verdicts') || '');
    if (!Array.isArray(verdicts)) throw new Error('재확인 응답을 해석하지 못했어요');
    const byIndex = new Map(verdicts.filter(v => v && Number.isInteger(Number(v.i))).map(v => [Number(v.i), v]));
    const known = normQuote(`${context.replace(/<new_reply>[\s\S]*$/, '')}\n${evidence.join('\n')}`);
    const kept = [];
    const dropped = [];
    issues.forEach((x, i) => {
        const v = byIndex.get(i);
        let verdict = readVerdict(v);
        const item = { ...x };
        const ko = Object.fromEntries(['quote', 'evidence', 'problem'].map(k => [k, String(v?.ko?.[k] || '').trim().slice(0, 400)]).filter(([k, t]) => t && notKorean(x[k]) && !notKorean(t)));
        // A warning nobody could back up is real only with a line that is really there.
        const proof = String(v?.proof || '').trim().slice(0, 300);
        if (verdict === 'real' && x.unverified) {
            if (x.unverified === 'evidence' && normQuote(proof).length >= 4 && known.includes(normQuote(proof))) {
                item.evidence = proof;
                item.source = '';
                delete item.unverified;
                delete ko.evidence; // the translation was of the line that was not found
            } else verdict = 'unsure';
        }
        if (Object.keys(ko).length) item.ko = ko;
        // A verified warning the second pass did not mention stays; an unverified one needs a clear yes.
        if (verdict === 'real' || (!v && !x.unverified)) kept.push(item);
        else dropped.push({ ...item, verdict: verdict || 'false', why: String(v?.why || (v ? '' : '재확인에서 언급 없음')).slice(0, 200) });
    });
    return { kept, dropped };
}

// Texts of a warning that are still in another language, for the button in the window.
function untranslated(list) {
    const jobs = [];
    for (const x of list) for (const k of ['quote', 'evidence', 'problem', 'why']) if (x[k] && notKorean(x[k]) && !x.ko?.[k]) jobs.push({ x, k });
    return jobs;
}

async function translateIssues(list) {
    const jobs = untranslated(list);
    const out = await translateTexts(jobs.map(({ x, k }) => x[k]), 'Korean', { note: 'Exception: also translate the dialogue inside quotation marks.', cacheTag: '|check' });
    let failed = 0;
    jobs.forEach(({ x, k }, i) => {
        if (out[i] && out[i] !== x[k]) x.ko = { ...x.ko, [k]: out[i] };
        else failed++;
    });
    return failed;
}

function checkIssuesHtml(check, { canEdit = false } = {}) {
    const issues = check.issues || [];
    const filtered = check.filtered || [];
    const maybe = filtered.filter(x => x.verdict === 'unsure');
    const gone = filtered.filter(x => x.verdict !== 'unsure');
    const sourceLabel = (x) => (x === 'memory' ? '기억' : x === 'cast' ? '캐해' : x);
    const card = (x, own = true) => {
        const t = (k) => esc(x.ko?.[k] || x[k] || '');
        const original = ['quote', 'evidence'].filter(k => x.ko?.[k] && x[k]);
        return `
<article class="lm-result lm-issue">
  ${x.quote ? `<p class="lm-quote">“${t('quote')}”</p>` : ''}
  <p>${t('problem')}</p>
  ${x.evidence ? `<p class="lm-hint">근거: “${t('evidence')}”${x.source ? ` (${esc(sourceLabel(x.source))})` : ''}</p>` : ''}
  ${x.unverified ? `<p class="lm-hint">${x.unverified === 'quote' ? '답변에서 이 문장을 그대로 찾지 못했어요.' : '근거 문장을 원문에서 그대로 찾지 못했어요.'}</p>` : ''}
  ${x.why ? `<p class="lm-hint">${x.verdict === 'unsure' ? '애매한 이유' : '걸러진 이유'}: ${t('why')}</p>` : ''}
  ${own ? `<p class="lm-issue-acts"><button type="button" class="lm-chipbtn" data-check-ok="${[...issues, ...filtered].indexOf(x)}">이건 괜찮아요</button><button type="button" class="lm-chipbtn" data-check-fix="${[...issues, ...filtered].indexOf(x)}">기억이 틀렸어요</button></p>` : ''}
  ${original.length ? `<details class="lm-more lm-issue-orig"><summary>원문 보기</summary>${original.map(k => `<p class="lm-hint">${k === 'quote' ? '답변' : '근거'}: “${esc(x[k])}”</p>`).join('')}</details>` : ''}
</article>`;
    };
    const cards = (list, own) => `<div class="lm-results">${list.map(x => card(x, own)).join('')}</div>`;
    const st = check.stats;
    const summary = st?.found ? `<p class="lm-hint">점검 모델이 찾은 경고 ${st.found}개 중 ${st.unverified ? `근거를 그대로 찾지 못한 것 ${st.unverified}개, ` : ''}${st.rechecked ? `재확인에서 걸러진 것 ${st.dropped}개` : '재확인은 하지 않았어요'}${st.maybe ? `, 애매한 것 ${st.maybe}개` : ''} → 남은 경고 ${issues.length}개</p>` : '';
    return `<div class="lm-root lm-manager"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>기억과 다른 부분</h3></div><p class="lm-hint lm-pane-intro">코끼리가 기억과 맞지 않는다고 본 곳이에요. 맞지 않으면 직접 고치거나 새로 생성하고, 괜찮으면 경고를 지우세요.${canEdit ? ' <b>직접 수정</b>을 누르면 경고를 잠시 보류하고, 고친 답변을 다시 점검해요.' : ''}</p>${check.edited ? '<p class="lm-hint">직접 수정한 답변을 다시 점검한 결과예요.</p>' : ''}${summary}${untranslated([...issues, ...filtered]).length ? '<p><button type="button" class="lm-chipbtn lm-check-ko">한국어로 보기</button></p>' : ''}${issues.length ? cards(issues) : maybe.length ? '' : '<p class="lm-hint">남은 경고는 없어요.</p>'}${issues.length || maybe.length ? '<p class="lm-hint"><b>이건 괜찮아요</b>를 누르면 같은 경고를 다시 띄우지 않아요. 답변이 맞고 기억이 낡았으면 <b>기억이 틀렸어요</b>를 눌러 기억을 고치세요.</p>' : ''}${maybe.length ? `<h4 class="lm-check-maybe">애매한 것 ${maybe.length}개</h4><p class="lm-hint">어긋난 건지 확실하지 않아요. 읽어 보고 괜찮으면 그냥 두셔도 돼요.</p>${cards(maybe)}` : ''}${gone.length ? `<details class="lm-more"><summary>걸러진 경고 ${gone.length}개 보기</summary>${cards(gone, false)}</details>` : ''}</div>`;
}

async function showCheckIssues(messageId) {
    const c = ctx();
    const msg = c.chat[messageId];
    const check = msg?.extra?.lm_check || {};
    const issues = check.issues || [];
    const filtered = check.filtered || [];
    if (!issues.length && !filtered.length) return;
    const isLast = messageId === c.chat.length - 1;
    const wrap = document.createElement('div');
    const draw = () => {
        wrap.innerHTML = checkIssuesHtml(check, { canEdit: issues.length > 0 && !msg.is_user });
        applyThemeMode(wrap.firstElementChild);
    };
    draw();
    // One warning is settled: it leaves the message, and the mark goes with the last one.
    const settle = async (x) => {
        for (const list of [issues, filtered]) if (list.includes(x)) list.splice(list.indexOf(x), 1);
        if (!issues.length && !filtered.some(y => y.verdict === 'unsure')) delete msg.extra.lm_check;
        decorateMessage(messageId);
        draw();
        await c.saveChat();
    };
    wrap.addEventListener('click', async (event) => {
        const act = event.target.closest('[data-check-ok], [data-check-fix]');
        if (act) {
            const x = [...issues, ...filtered][Number(act.dataset.checkOk ?? act.dataset.checkFix)];
            const memory = getMemory(false);
            if (!x || !memory || c.chat[messageId] !== msg) return;
            if (act.dataset.checkOk !== undefined) {
                acceptIssue(memory, x);
                await settle(x);
                toastr.success('같은 경고는 다시 띄우지 않을게요.', APP_NAME);
            } else if (await fixMemoryByWords('', { draft: `기억에는 "${x.ko?.evidence || x.evidence || x.ko?.problem || x.problem}"라고 되어 있는데, 지금은 #${messageId} 답변의 "${x.ko?.quote || x.quote}"가 맞아.` })) {
                await settle(x);
            }
            return;
        }
        const button = event.target.closest('.lm-check-ko');
        if (!button || button.disabled) return;
        button.disabled = true;
        button.textContent = '한국어로 옮기는 중…';
        try {
            const failed = await translateIssues([...issues, ...filtered]);
            if (failed) toastr.warning(`${failed}개는 옮기지 못했어요. 다시 눌러 주세요.`, APP_NAME);
            if (c.chat[messageId] === msg) ctx().saveMetadataDebounced?.();
        } catch (err) {
            reportError('한국어로 옮기지 못했어요', err);
        }
        draw();
    });
    const buttons = [{ text: '경고 지우기', result: CHECK_CLEAR, icon: 'fa-eraser' }];
    if (isLast) buttons.unshift({ text: '새로 생성', result: CHECK_SWIPE, icon: 'fa-rotate-right' });
    if (issues.length && !msg.is_user) buttons.unshift({ text: '직접 수정', result: CHECK_EDIT, icon: 'fa-pen' });
    const result = await new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, allowVerticalScrolling: true, leftAlign: true, customButtons: buttons }).show();
    if (result === CHECK_EDIT) {
        editFlaggedMessage(messageId);
    } else if (result === CHECK_SWIPE) {
        await c.executeSlashCommandsWithOptions('/swipes-swipe');
    } else if (result === CHECK_CLEAR) {
        delete msg.extra.lm_check;
        decorateMessage(messageId);
        await c.saveChat();
    }
}
