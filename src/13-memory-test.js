// ---------------------------------------------------------------- 기억력 시험
// Measures how much of the story the memory really keeps. Questions are written from the
// ORIGINAL messages that were summarized; answers come from the memory alone (no original
// messages, no lorebook), the same notes the chat model gets. Kept in memory.evalSet so the
// same questions can be asked again after changing the model, settings or version.

const EXT_VERSION = '2.8.40';
const EVAL_MISSING = '기억에 없음';
const EVAL_VERDICTS = { right: '맞음', partial: '일부만', wrong: '틀림', missing: '기억에 없음', skipped: '채점 못 함' };
// What the grader may answer. 'skipped' is ours: a question lost to an error (no answer came back,
// or the grading call failed) says nothing about the memory, so it is left out of the score (v2.8.7).
const EVAL_GRADES = new Set(['right', 'partial', 'wrong', 'missing']);
const evalScored = (results) => results.filter(r => r.verdict !== 'skipped');
const EVAL_AGES = { early: '초반', mid: '중반', late: '최근' };

// Evenly spread windows of summarized messages, oldest first.
function evalExcerpts(memory, count) {
    const chat = ctx().chat || [];
    const last = Math.min(memory.cursor ?? -1, chat.length - 1);
    if (last < 15) return [];
    const span = (last + 1) / count;
    const out = [];
    for (let k = 0; k < count; k++) {
        const start = Math.floor(k * span);
        const end = Math.min(last, Math.floor((k + 1) * span) - 1);
        const lines = [];
        let from = -1;
        let to = -1;
        for (let i = start; i <= end && lines.join('').length < 2800; i++) {
            const m = chat[i];
            // Messages the user hid themselves are not part of the story.
            if (!m || (m.is_system && !m.extra?.lm_hidden) || isQrMessage(m)) continue;
            const text = stripMessage(m.mes).replace(/\s+/g, ' ').trim().slice(0, 700);
            if (!text) continue;
            if (from < 0) from = i;
            to = i;
            lines.push(`[#${i}] ${m.name}: ${text}`);
        }
        if (lines.length) out.push({ from, to, text: lines.join('\n'), age: k < count / 3 ? 'early' : k < (2 * count) / 3 ? 'mid' : 'late' });
    }
    return out;
}

// v2.8.6: question kinds from long-term memory benchmarks (LoCoMo, ACL 2024; LongMemEval,
// ICLR 2025): single facts, order in time, facts that changed, facts that need two scenes, and
// a "trap" about something that never happened, which a good memory answers with "I don't know".
const EVAL_TYPES = { fact: '사실', order: '순서', change: '바뀐 사실', link: '여러 장면', trap: '함정' };

async function makeEvalQuestions(memory, count) {
    const excerpts = evalExcerpts(memory, count);
    if (!excerpts.length) throw new Error('요약된 대화가 아직 적어요. 15개 넘게 요약한 뒤에 시험을 만들 수 있어요.');
    const groups = [];
    for (let i = 0; i < excerpts.length; i += 5) groups.push(excerpts.slice(i, i + 5));
    let done = 0;
    setProgress(`시험 문제 만드는 중 0/${groups.length}`);
    // The groups do not depend on each other, so they are asked at the same time.
    const outs = await Promise.all(groups.map(async (group) => {
        if (abortController?.signal.aborted) throw new Error('aborted');
        const traps = group.length >= 3 ? 1 : 0;
        const system = `You write a memory quiz for a long role-play chat. The excerpts below are in story order. Write exactly ${group.length} questions that check whether someone who only kept notes about the story still remembers it.
- ${group.length - traps} answerable questions, each mainly about a different excerpt. Mix these kinds, using at least one that is not "fact" when the excerpts allow it:
  "fact": a concrete, lasting fact in one excerpt (what happened, who did it, a promise or decision, an object and where it is, a name, a place, a stated feeling or its reason)
  "order": which of two events from different excerpts came first, or what happened right after something
  "change": something that changed between excerpts; the answer is the latest state
  "link": needs facts from two excerpts together
${traps ? `- 1 "trap" question: about the same people and plausible, but it asks about something that never happened in any excerpt (a false premise). Its answer says briefly what is false.\n` : ''}- The answer must be clearly stated in the excerpts. Do not ask about exact wording, small talk, looks of a single moment, or anything true in any story.
- Name the people in the question so it can be understood without the excerpts.
- Write the question and the answer in Korean; the answer is one short sentence.
Reply with only:
<questions>
[{"excerpts":["E1"],"type":"fact|order|change|link${traps ? '|trap' : ''}","q":"...","a":"..."}]
</questions>`;
        const user = group.map((x, k) => `<excerpt id="E${k + 1}">\n${x.text}\n</excerpt>`).join('\n\n');
        const out = await callModel(system, user, { task: 'check', expectTag: 'questions' });
        setProgress(`시험 문제 만드는 중 ${++done}/${groups.length}`);
        return { group, out };
    }));
    const questions = [];
    for (const { group, out } of outs) {
        for (const raw of parseJsonLenient(extractTag(out, 'questions') || '') || []) {
            const refs = (Array.isArray(raw?.excerpts) ? raw.excerpts : [raw?.excerpt])
                .map(x => group[Number(String(x || '').replace(/\D/g, '')) - 1]).filter(Boolean);
            const type = EVAL_TYPES[raw?.type] ? raw.type : 'fact';
            const q = String(raw?.q || '').trim();
            const a = String(raw?.a || '').trim();
            if (!q || !a) continue;
            if (type === 'trap') {
                if (questions.some(x => x.type === 'trap' && x.from === group[0].from)) continue;
                questions.push({ id: newId(), q: q.slice(0, 300), a: a.slice(0, 400), from: group[0].from, to: group[group.length - 1].to, age: group[0].age, type });
                continue;
            }
            const src = refs[0];
            if (!src || questions.some(x => x.type !== 'trap' && x.from === src.from)) continue;
            const last = refs[refs.length - 1];
            questions.push({ id: newId(), q: q.slice(0, 300), a: a.slice(0, 400), from: src.from, to: Math.max(src.to, last.to), age: src.age, type });
        }
    }
    if (!questions.length) throw new Error('시험 문제를 만들지 못했어요. AI 답을 읽지 못했어요.');
    return questions;
}

// Memory notes that search finds for each question, joined without repeats. The search is the
// same as 코끼리에게 묻기, minus original messages and lorebook.
async function evalRecalled(memory, questions, budget) {
    const s = getSettings();
    const memLang = memoryLanguage(memory);
    let translated = [];
    if (memLang && !sameLanguage(memLang, scriptOf(questions.map(q => q.q).join(' ')))) {
        try {
            translated = await withTimeout(translateTexts(questions.map(q => q.q), memLang, { signal: abortController?.signal }), ASK_SEARCH_MS * 2) || [];
        } catch { /* keyword search in Korean only */ }
    }
    const lists = await Promise.all(questions.map((q, i) => {
        const plain = askSearchText(q.q);
        const queries = [[plain, ...askNameHints(memory, plain)].join(' ')];
        if (translated[i] && translated[i] !== q.q) queries.push(translated[i]);
        return askRecall(memory, queries, { topK: s.qnaTopK, budget, noRaw: true }, { log: i === 0 }).then(r => r.results, () => []);
    }));
    const seen = new Set();
    const items = [];
    for (const list of lists) {
        for (const { item } of list) {
            const key = item.hash ?? item.display;
            if (seen.has(key)) continue;
            seen.add(key);
            items.push(item);
        }
    }
    items.sort((x, y) => (x.from ?? -1) - (y.from ?? -1));
    return items.map(item => `- ${item.when ? `(in-story ${item.when}) ` : ''}${item.display.replace(/\n+/g, ' / ')}`).join('\n');
}

function evalMemoryBlock(memory) {
    return buildMemoryText(memory) || '<story_memory>\n(empty)\n</story_memory>';
}

// What the memory alone can say about one question.
async function answerFromMemory(memory, question) {
    const relevant = await evalRecalled(memory, [{ q: question }], 3500);
    const system = `Answer the question using only the memory notes below; they are everything you know about this story. If the notes do not contain the answer, or the question assumes something the notes do not show, reply exactly: ${EVAL_MISSING}. Otherwise answer in one or two Korean sentences. Do not guess.`;
    // The same memory block the chat model receives, plus what recall finds for this question.
    const user = [
        evalMemoryBlock(memory),
        relevant && `<recalled_memories>\n${relevant}\n</recalled_memories>`,
        `<question>\n${question}\n</question>`,
    ].filter(Boolean).join('\n\n');
    return cleanOutput(await callModel(system, user, { task: 'recall', retries: 1 })).trim();
}

// v2.8.6: every question in one call. The memory block (thousands of tokens) went to the model
// once per question before, one after another, which made a 10-question test take minutes.
// Questions the reply leaves out are asked one by one, as before.
async function answerAllFromMemory(memory, questions) {
    setProgress('기억 찾는 중');
    const relevant = await evalRecalled(memory, questions, 1500);
    if (abortController?.signal.aborted) throw new Error('aborted');
    setProgress('답 쓰는 중');
    const answers = new Map();
    const system = `Answer each question using only the memory notes below; they are everything you know about this story. Answer each question on its own. Some questions may assume something that never happened: if the notes do not contain the answer or do not show what the question assumes, the answer is exactly: ${EVAL_MISSING}. Otherwise answer in one or two Korean sentences. Do not guess.
Reply with only:
<answers>
[{"id":"Q1","a":"..."}]
</answers>`;
    const user = [
        evalMemoryBlock(memory),
        relevant && `<recalled_memories>\n${relevant}\n</recalled_memories>`,
        `<questions>\n${questions.map((q, i) => `Q${i + 1}: ${q.q}`).join('\n')}\n</questions>`,
    ].filter(Boolean).join('\n\n');
    try {
        const out = await callModel(system, user, { task: 'recall', retries: 1, expectTag: 'answers' });
        for (const x of parseJsonLenient(extractTag(out, 'answers') || '') || []) {
            const q = questions[Number(String(x?.id || '').replace(/\D/g, '')) - 1];
            const a = cleanOutput(String(x?.a ?? '')).trim();
            if (q && a && !answers.has(q.id)) answers.set(q.id, a);
        }
    } catch (err) {
        if (String(err?.message) === 'aborted') throw err;
        logActivity('recall', `시험 답을 한 번에 받지 못해서 한 문제씩 물어요: ${errorDetail(err)}`, 'warn');
    }
    const rest = questions.filter(q => !answers.has(q.id));
    let n = 0;
    for (const q of rest) {
        if (abortController?.signal.aborted) throw new Error('aborted');
        setProgress(`남은 문제 답하는 중 ${++n}/${rest.length}`);
        try {
            answers.set(q.id, await answerFromMemory(memory, q.q));
        } catch (err) {
            if (String(err?.message) === 'aborted') throw err;
            // null: no answer because of an error, not because the memory does not know.
            answers.set(q.id, null);
            logActivity('recall', `시험 문제에 답하지 못했어요: ${errorDetail(err)}`, 'warn');
        }
    }
    return answers;
}

// Only the bare "not in the memory". v2.8.40: an answer that goes on ("... but she did") claims
// something after all, and is graded like any other.
function isMissingAnswer(answer) {
    if (!answer) return true;
    const said = answer.replace(/[^\p{L}\p{N}]/gu, '');
    const none = EVAL_MISSING.replace(/\s/g, '');
    return said.startsWith(none) && /^(?:입니다|이에요|이다|요|임|음)?$/.test(said.slice(none.length));
}

async function gradeEvalAnswers(items) {
    const grades = new Map();
    const ask = [];
    for (const it of items) {
        if (it.failed) grades.set(it.id, { verdict: 'skipped', why: '연결 오류로 답을 받지 못했어요' });
        else if (isMissingAnswer(it.answer)) grades.set(it.id, it.type === 'trap' ? { verdict: 'right', why: '없던 일이라 모른다고 했어요' } : { verdict: 'missing', why: '' });
        else ask.push(it);
    }
    const system = `You grade a memory quiz. For each item compare ANSWER with REFERENCE (the truth from the original chat).
- right: states the same key fact with the same scope (wording may differ; extra correct detail is fine)
- partial: partly right, too vague, or the fact made narrower or broader than the reference (e.g. "no sexual experience" for "no romantic experience at all")
- wrong: contradicts the reference, or names the wrong person, thing, place or time
- missing: says it does not know
Items marked TRAP ask about something that never happened (REFERENCE says what is false): right = the answer says it does not know or that it did not happen; wrong = the answer describes it as if it happened.
Reply with only:
<grades>
[{"id":"Q1","verdict":"right|partial|wrong|missing","why":"<짧은 한국어 이유>"}]
</grades>`;
    const groups = [];
    for (let i = 0; i < ask.length; i += 10) groups.push(ask.slice(i, i + 10));
    // One failed grading call no longer throws the whole test away: its questions are left out.
    const settled = await Promise.allSettled(groups.map(async (group) => {
        const user = group.map((it, k) => `Q${k + 1}${it.type === 'trap' ? ' (TRAP)' : ''}\nQUESTION: ${it.q}\nREFERENCE: ${it.a}\nANSWER: ${it.answer}`).join('\n\n');
        const out = await callModel(system, user, { task: 'check', expectTag: 'grades' });
        for (const g of parseJsonLenient(extractTag(out, 'grades') || '') || []) {
            const k = Number(String(g?.id || '').replace(/\D/g, '')) - 1;
            const it = group[k];
            let verdict = String(g?.verdict || '').toLowerCase().trim();
            // A trap answered with "I don't know" is the right answer.
            if (it?.type === 'trap' && verdict === 'missing') verdict = 'right';
            if (it && EVAL_GRADES.has(verdict)) grades.set(it.id, { verdict, why: String(g.why || '').trim().slice(0, 200) });
        }
    }));
    if (abortController?.signal.aborted || settled.some(x => x.status === 'rejected' && String(x.reason?.message) === 'aborted')) throw new Error('aborted');
    for (const x of settled) if (x.status === 'rejected') logActivity('recall', `시험 채점 한 묶음을 하지 못했어요: ${errorDetail(x.reason)}`, 'warn');
    return grades;
}

function evalScore(results) {
    const scored = evalScored(results);
    if (!scored.length) return 0;
    const pts = scored.reduce((n, r) => n + (r.verdict === 'right' ? 1 : r.verdict === 'partial' ? 0.5 : 0), 0);
    return Math.round((pts / scored.length) * 100);
}

async function runEvalTest(memory) {
    const set = memory.evalSet;
    const s = getSettings();
    const answers = await answerAllFromMemory(memory, set.questions);
    const items = set.questions.map(q => ({ ...q, answer: answers.get(q.id) || '', ...(answers.get(q.id) === null ? { failed: true } : {}) }));
    setProgress('채점하는 중');
    const grades = await gradeEvalAnswers(items);
    const results = items.map(it => ({ qid: it.id, answer: it.answer, ...(grades.get(it.id) || { verdict: 'skipped', why: '채점하지 못했어요' }) }));
    if (!evalScored(results).length) throw new Error('연결 오류로 한 문제도 채점하지 못했어요. 잠시 뒤 다시 시험 보기를 눌러 주세요.');
    const run = {
        id: newId(),
        at: Date.now(),
        version: EXT_VERSION,
        summaryModel: profileName(taskProfile('compress')),
        answerModel: profileName(taskProfile('recall')),
        detail: s.detail,
        language: s.language,
        cursor: memory.cursor,
        episodes: memory.timeline.length,
        score: evalScore(results),
        results,
    };
    set.runs = [...(set.runs || []), run].slice(-24);
    return run;
}

function evalTips(set, run) {
    const tips = [];
    const n = evalScored(run.results).length || 1;
    const count = (v) => run.results.filter(r => r.verdict === v).length;
    const byAge = (age) => {
        const ids = new Set(set.questions.filter(q => q.age === age && q.type !== 'trap').map(q => q.id));
        const rs = evalScored(run.results.filter(r => ids.has(r.qid)));
        return rs.length ? evalScore(rs) : null;
    };
    if (count('skipped')) tips.push(`연결 오류로 ${count('skipped')}문제는 채점하지 못해서 점수에서 뺐어요. 기억 탓이 아니에요. 다시 시험 보기로 확인해 보세요.`);
    if (count('missing') / n >= 0.3) tips.push('"기억에 없음"이 많아요. 요약이 사건을 빠뜨리고 있어요. 설정에서 상세도를 "상세"로 올리거나, 고급 설정의 "한 구간 최대 메시지"를 줄여 보세요.');
    if (count('wrong') / n >= 0.2) tips.push('틀린 답이 많아요. 요약이 사실을 잘못 적었을 수 있어요. "요약 자동 검수"를 켜거나 압축 모델을 더 좋은 모델로 바꿔 보세요.');
    if (byAge('early') !== null && byAge('late') !== null && byAge('early') + 25 < byAge('late')) tips.push('초반 기억이 최근보다 많이 흐려요. 챕터와 줄거리로 합치면서 세부가 빠진 거예요. 중요한 장면에 ★를 달거나 "핵심 사실"을 켜면 오래 남아요.');
    const trapIds = new Set(set.questions.filter(q => q.type === 'trap').map(q => q.id));
    if (run.results.some(r => trapIds.has(r.qid) && r.verdict !== 'right')) tips.push('없던 일을 물었더니 있었던 것처럼 답했어요. 기억에 없는 걸 지어내는 거예요. 설정의 "회상·질문" 모델을 더 꼼꼼한 모델로 바꿔 보세요.');
    if (!tips.length && run.score >= 80) tips.push('기억이 잘 지켜지고 있어요.');
    return tips;
}

// ---- saving, loading and comparing results

const EVAL_FILE_TYPE = 'elephant-memory-test';

function evalFileData(memory) {
    const c = ctx();
    return {
        type: EVAL_FILE_TYPE,
        version: EXT_VERSION,
        exportedAt: Date.now(),
        character: c.name2 || '',
        chat: c.getCurrentChatId?.() || '',
        set: memory.evalSet,
    };
}

function evalReport(memory) {
    const set = memory.evalSet;
    const c = ctx();
    const lines = [`# 기억력 시험 — ${c.name2 || ''}`, '', `- 문제 ${set.questions.length}개 (#0~#${set.cursor}에서 만듦)`, `- 내보낸 때: ${new Date().toLocaleString()} · 확장 v${EXT_VERSION}`, ''];
    if (set.runs?.length) {
        lines.push('## 시험 기록', '', '| 날짜 | 버전 | 요약 모델 | 요약 수 | 점수 |', '|---|---|---|---|---|');
        for (const r of set.runs) lines.push(`| ${new Date(r.at).toLocaleString()} | v${r.version} | ${r.summaryModel} | ${r.episodes} | ${r.score}점${r.source ? ` (${r.source})` : ''} |`);
        lines.push('');
    }
    const last = set.runs?.[set.runs.length - 1];
    const byQ = new Map((last?.results || []).map(r => [r.qid, r]));
    lines.push('## 문제와 마지막 답', '');
    set.questions.forEach((q, i) => {
        const r = byQ.get(q.id);
        lines.push(`### ${i + 1}. [${q.type === 'trap' ? '함정' : [EVAL_AGES[q.age], q.type && q.type !== 'fact' ? EVAL_TYPES[q.type] : ''].filter(Boolean).join(' · ')}] ${q.q}`, `- 원본: #${q.from}~#${q.to}`, `- 정답: ${q.a}`);
        if (r) lines.push(`- 코끼리: ${r.answer || '(답 없음)'}`, `- 채점: ${EVAL_VERDICTS[r.verdict]}${r.why ? ` — ${r.why}` : ''}`);
        lines.push('');
    });
    return lines.join('\n');
}

// What changed between two runs of the same questions.
function compareRuns(set, a, b) {
    const pts = { right: 1, partial: 0.5, wrong: 0, missing: 0 };
    const ra = new Map(a.results.map(r => [r.qid, r]));
    const rb = new Map(b.results.map(r => [r.qid, r]));
    const rows = [];
    for (const q of set.questions) {
        const x = ra.get(q.id);
        const y = rb.get(q.id);
        if (!x || !y || x.verdict === 'skipped' || y.verdict === 'skipped') continue;
        const d = pts[y.verdict] - pts[x.verdict];
        rows.push({ q, from: x.verdict, to: y.verdict, delta: d, answerFrom: x.answer, answerTo: y.answer });
    }
    return {
        rows,
        better: rows.filter(r => r.delta > 0).length,
        worse: rows.filter(r => r.delta < 0).length,
        same: rows.filter(r => r.delta === 0).length,
        scoreDelta: b.score - a.score,
    };
}

function runLabel(r) {
    return `${new Date(r.at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · v${r.version} · ${r.summaryModel}${r.source ? ` · ${r.source}` : ''}`;
}

function compareHtml(set, a, b) {
    const cmp = compareRuns(set, a, b);
    const sign = cmp.scoreDelta > 0 ? `+${cmp.scoreDelta}` : String(cmp.scoreDelta);
    const changed = cmp.rows.filter(r => r.delta !== 0);
    return `
<section class="lm-eval-compare">
  <div class="lm-eval-cmp-head">
    <div><span class="lm-muted">이전</span><b>${a.score}점</b><small>${esc(runLabel(a))}</small></div>
    <div class="lm-eval-cmp-arrow ${cmp.scoreDelta > 0 ? 'up' : cmp.scoreDelta < 0 ? 'down' : ''}">${sign}점</div>
    <div><span class="lm-muted">이후</span><b>${b.score}점</b><small>${esc(runLabel(b))}</small></div>
  </div>
  <p class="lm-eval-cmp-sum">좋아진 문제 <b class="up">${cmp.better}</b> · 나빠진 문제 <b class="down">${cmp.worse}</b> · 그대로 ${cmp.same}</p>
  ${changed.length ? `<ol class="lm-eval-cmp-list">${changed.map(r => `
    <li class="${r.delta > 0 ? 'up' : 'down'}">
      <p>${esc(r.q.q)}</p>
      <span class="lm-eval-cmp-v">${EVAL_VERDICTS[r.from]} → <b>${EVAL_VERDICTS[r.to]}</b></span>
      <details><summary>두 답 보기</summary><dl><dt>정답</dt><dd>${esc(r.q.a)}</dd><dt>이전</dt><dd>${esc(r.answerFrom || '(답 없음)')}</dd><dt>이후</dt><dd>${esc(r.answerTo || '(답 없음)')}</dd></dl></details>
    </li>`).join('')}</ol>` : '<p class="lm-hint">답이 달라진 문제가 없어요.</p>'}
  <button type="button" class="lm-link-btn" data-eval="cmp-close">비교 닫기</button>
</section>`;
}

// Loads a saved result file. Same questions: its runs join this chat's list for comparing.
// Different questions: the file's questions can replace this chat's set to be asked again here.
async function importEvalFile(memory, data, fileName) {
    if (data?.type !== EVAL_FILE_TYPE || !Array.isArray(data.set?.questions)) throw new Error('기억력 시험 결과 파일이 아니에요.');
    const source = String(fileName || '파일').replace(/\.json$/i, '').slice(0, 40);
    const incoming = data.set;
    const mine = memory.evalSet;
    const sameSet = mine?.questions?.length && incoming.questions.every(q => mine.questions.some(x => x.id === q.id));
    const runs = (incoming.runs || []).map(r => ({ ...r, source: r.source || source }));
    if (sameSet) {
        const have = new Set(mine.runs.map(r => r.id));
        const added = runs.filter(r => !have.has(r.id));
        mine.runs = [...mine.runs, ...added].sort((a, b) => a.at - b.at).slice(-24);
        return { mode: 'merged', added: added.length };
    }
    const sameChat = data.chat && data.chat === ctx().getCurrentChatId?.();
    const msg = `${sameChat ? '' : '<b>다른 채팅</b>에서 만든 문제예요. 같은 이야기(분기나 다시 요약한 채팅)일 때만 의미가 있어요.<br><br>'}파일의 문제 ${incoming.questions.length}개와 시험 기록 ${runs.length}개로 바꿀까요?${mine?.questions?.length ? ' 지금 이 채팅의 문제와 기록은 사라져요. 필요하면 먼저 "결과 저장"을 눌러 두세요.' : ''}`;
    if (!await lmConfirm('다른 문제 묶음', msg, { okButton: '바꾸기', cancelButton: '취소' })) return { mode: 'cancelled' };
    memory.evalSet = { createdAt: incoming.createdAt || Date.now(), cursor: incoming.cursor ?? memory.cursor, questions: incoming.questions, runs };
    return { mode: 'replaced', added: runs.length };
}

function memTestHtml(memory) {
    const set = memory.evalSet;
    if (!set?.questions?.length) {
        return `
<div class="lm-eval-empty">
  <p>요약된 옛 대화 곳곳에서 문제를 만들고, <b>원본은 보지 않고 기억만으로</b> 맞혀 봐요. 모델이나 설정을 바꾼 뒤 같은 문제로 다시 보면 기억이 나아졌는지 점수로 비교돼요.</p>
  <div class="lm-eval-make">
    <button type="button" class="lm-toolbtn" data-eval="import">${icon('import')}<span>저장한 결과 불러오기</span></button>
  </div>
  <div class="lm-eval-make">
    <label>문제 수 <select class="text_pole" id="lm_eval_count">${[5, 10, 20].map(n => `<option value="${n}" ${n === 10 ? 'selected' : ''}>${n}개</option>`).join('')}</select></label>
    <button type="button" class="menu_button lm-btn lm-btn-primary" data-eval="make">${icon('sparkle')}<span>문제 만들기</span></button>
  </div>
  <p class="lm-hint">문제를 만들 때 원본 대화를 읽어요(문제 5개마다 모델 1번). 요약된 메시지가 ${Math.max(0, (memory.cursor ?? -1) + 1)}개 있어요.</p>
</div>`;
    }
    const runs = set.runs || [];
    const last = runs[runs.length - 1];
    const best = Math.max(...runs.map(r => r.score), 0);
    const history = runs.slice().reverse().map((r, i) => `
<li class="lm-eval-run${i === 0 ? ' latest' : ''}">
  <span class="lm-eval-when">${new Date(r.at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
  <span class="lm-eval-meta">v${esc(r.version)} · ${esc(r.summaryModel)} · 요약 ${r.episodes}개${r.source ? ` · <span class="lm-chip">불러옴: ${esc(r.source)}</span>` : ''}</span>
  <span class="lm-eval-bar" aria-hidden="true"><i style="width:${r.score}%"></i></span>
  <b class="lm-eval-score">${r.score}점</b>
  ${i > 0 ? `<button type="button" class="lm-link-btn lm-eval-cmp-btn" data-eval-cmp="${esc(r.id)}">마지막과 비교</button>` : ''}
</li>`).join('');
    const byQ = new Map((last?.results || []).map(r => [r.qid, r]));
    const ageScore = (age) => {
        const ids = new Set(set.questions.filter(q => q.age === age && q.type !== 'trap').map(q => q.id));
        const rs = evalScored((last?.results || []).filter(r => ids.has(r.qid)));
        return rs.length ? `${evalScore(rs)}점` : '-';
    };
    const traps = set.questions.filter(q => q.type === 'trap' && byQ.get(q.id)?.verdict !== 'skipped');
    const trapsKept = traps.filter(q => byQ.get(q.id)?.verdict === 'right').length;
    const skipped = (last?.results || []).filter(r => r.verdict === 'skipped').length;
    const cards = set.questions.map((q, i) => {
        const r = byQ.get(q.id);
        return `
<article class="lm-eval-q ${r ? `v-${r.verdict}` : ''}" data-qid="${esc(q.id)}">
  <div class="lm-eval-qhead"><span class="lm-eval-n">${i + 1}</span>${q.type === 'trap' ? '<span class="lm-chip">함정</span>' : `<span class="lm-chip">${EVAL_AGES[q.age] || ''}</span>${EVAL_TYPES[q.type] && q.type !== 'fact' ? `<span class="lm-chip">${EVAL_TYPES[q.type]}</span>` : ''}`}${r ? `<span class="lm-eval-verdict">${EVAL_VERDICTS[r.verdict]}</span>` : ''}<span class="lm-spacer"></span><button type="button" class="lm-range lm-jump-msg" data-jump="${q.from}" title="원본 대화로 이동">#${q.from}~#${q.to}</button><button type="button" class="lm-icon-btn" data-eval-del="${esc(q.id)}" title="이 문제 빼기" aria-label="이 문제 빼기">${icon('trash')}</button></div>
  <p class="lm-eval-qq">${esc(q.q)}</p>
  <dl><dt>정답</dt><dd>${q.type === 'trap' ? `없던 일이에요. "모른다"가 정답 (${esc(q.a)})` : esc(q.a)}</dd>${r ? `<dt>코끼리</dt><dd>${esc(r.answer || '(답 없음)')}</dd>${r.why ? `<dt>채점</dt><dd class="lm-muted">${esc(r.why)}</dd>` : ''}` : ''}</dl>
</article>`;
    }).join('');
    const tips = last ? evalTips(set, last) : [];
    return `
<div class="lm-eval-top">
  <div class="lm-eval-big">${last ? `<b>${last.score}</b><span>점</span>` : '<span class="lm-muted">아직 안 봤어요</span>'}</div>
  <div class="lm-eval-sub">
    <span>문제 ${set.questions.length}개 · #0~#${set.cursor}에서 만듦${runs.length > 1 ? ` · 최고 ${best}점` : ''}</span>
    ${last ? `<span>초반 ${ageScore('early')} · 중반 ${ageScore('mid')} · 최근 ${ageScore('late')}${traps.length ? ` · 함정 ${trapsKept}/${traps.length} 피함` : ''}${skipped ? ` · 채점 못 함 ${skipped}` : ''}</span>` : ''}
  </div>
  <div class="lm-eval-actions">
    ${busy ? `<button type="button" class="menu_button lm-btn" data-eval="stop" data-always>${icon('stop')}<span>중지</span></button>` : `<button type="button" class="menu_button lm-btn lm-btn-primary" data-eval="run">${icon('play')}<span>${last ? '다시 시험 보기' : '시험 보기'}</span></button>`}
    <button type="button" class="lm-toolbtn" data-eval="remake">${icon('sparkle')}<span>문제 새로 만들기</span></button>
  </div>
  <div class="lm-eval-files">
    <button type="button" class="lm-toolbtn" data-eval="export">${icon('download')}<span>결과 저장 (.json)</span></button>
    <button type="button" class="lm-toolbtn" data-eval="report">${icon('book')}<span>보고서 (.md)</span></button>
    <button type="button" class="lm-toolbtn" data-eval="import">${icon('import')}<span>저장한 결과 불러와 비교</span></button>
  </div>
</div>
<div class="lm-eval-cmp-slot"></div>
<p class="lm-hint">시험 한 번에 모델을 2번(답 1번, 채점 1번) 불러요. 답은 원본 대화와 로어북 없이 기억만 보고 써요. 지금 채팅에서 AI가 받는 기억과 같은 재료예요. 채점도 AI가 해서 1~2문제 차이는 흔들림일 수 있어요.</p>
${tips.length ? `<div class="lm-callout"><div class="lm-callout-text">${tips.map(t => `<span>${esc(t)}</span>`).join('')}</div></div>` : ''}
${runs.length ? `<h4 class="lm-subhead">지난 시험</h4><ol class="lm-eval-runs">${history}</ol>` : ''}
<h4 class="lm-subhead">문제${last ? '와 마지막 답' : ''}</h4>
<div class="lm-eval-list">${cards}</div>`;
}

// A floating panel instead of a popup: the chat stays visible and scrollable, #번호 jumps keep
// the panel open, and a test keeps running (and reporting) after the panel is closed.
let memTestPanel = null;
// After a test, the result is shown next to the run before it.
let memTestCompareNext = null;

function memTestPanelEl() {
    if (memTestPanel?.isConnected) return memTestPanel;
    const el = document.createElement('div');
    el.id = 'lm_eval_float';
    el.className = 'lm-root lm-eval lm-float';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', '기억력 시험');
    el.innerHTML = `
<div class="lm-float-head">
  <span class="lm-float-grip" aria-hidden="true"></span>
  <h3>${icon('target')}<span>기억력 시험</span></h3>
  <span class="lm-float-status lm-eval-progress" aria-live="polite"></span>
  <button type="button" class="lm-icon-btn lm-float-min" title="접기" aria-label="접기">${icon('chevron')}</button>
  <button type="button" class="lm-icon-btn lm-float-close" title="닫기" aria-label="닫기">${icon('close')}</button>
</div>
<div class="lm-float-body"><div class="lm-eval-body"></div></div>`;
    document.body.appendChild(el);
    applyThemeMode(el);
    memTestPanel = el;
    bindMemTestPanel(el);
    return el;
}

function renderMemTest() {
    const el = memTestPanel;
    if (!el?.isConnected) return;
    const memory = getMemory(false);
    el.querySelector('.lm-eval-body').innerHTML = memory ? memTestHtml(memory) : '<div class="lm-empty">채팅을 열어 주세요.</div>';
    const runs = memory?.evalSet?.runs || [];
    const prev = memTestCompareNext && runs.find(r => r.id === memTestCompareNext);
    memTestCompareNext = null;
    const slot = el.querySelector('.lm-eval-cmp-slot');
    if (prev && slot && runs.length > 1) slot.innerHTML = compareHtml(memory.evalSet, prev, runs[runs.length - 1]);
    el.querySelectorAll('[data-eval]:not([data-always])').forEach(b => { b.disabled = busy; });
}

function setMemTestStatus(text) {
    const st = memTestPanel?.querySelector('.lm-float-status');
    if (st) st.textContent = text || '';
}

function bindMemTestPanel(el) {
    const isNarrow = () => window.innerWidth < 700;
    el.querySelector('.lm-float-close').addEventListener('click', () => {
        el.remove();
        memTestPanel = null;
        if (busy) toastr.info('시험은 계속 진행돼요. 끝나면 알려드릴게요.', '기억력 시험');
    });
    const toggle = () => el.classList.toggle('lm-float-collapsed');
    el.querySelector('.lm-float-min').addEventListener('click', toggle);
    // Drag by the header on a wide screen; on a phone it is a bottom sheet that folds instead.
    const head = el.querySelector('.lm-float-head');
    head.addEventListener('pointerdown', (event) => {
        if (event.target.closest('button') || isNarrow()) return;
        const r = el.getBoundingClientRect();
        const dx = event.clientX - r.left;
        const dy = event.clientY - r.top;
        head.setPointerCapture(event.pointerId);
        const move = (e) => {
            el.style.left = `${Math.max(0, Math.min(window.innerWidth - 120, e.clientX - dx))}px`;
            el.style.top = `${Math.max(0, Math.min(window.innerHeight - 48, e.clientY - dy))}px`;
            el.style.right = 'auto';
            el.style.bottom = 'auto';
            el.style.transform = 'none';
        };
        const up = () => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up); };
        head.addEventListener('pointermove', move);
        head.addEventListener('pointerup', up);
    });
    head.addEventListener('dblclick', (event) => { if (!event.target.closest('button')) toggle(); });
    head.addEventListener('click', (event) => { if (isNarrow() && !event.target.closest('button')) toggle(); });
    el.addEventListener('click', async (event) => {
        const jump = event.target.closest('.lm-jump-msg');
        if (jump) {
            // Fold the sheet on a phone so the scene is visible; the panel stays.
            if (isNarrow()) el.classList.add('lm-float-collapsed');
            jumpToMessage(Number(jump.dataset.jump));
            return;
        }
        const memory = getMemory(false);
        if (!memory) return;
        const del = event.target.closest('[data-eval-del]');
        if (del && memory.evalSet) {
            memory.evalSet.questions = memory.evalSet.questions.filter(q => q.id !== del.dataset.evalDel);
            if (!memory.evalSet.questions.length) memory.evalSet = null;
            ctx().saveMetadataDebounced?.();
            renderMemTest();
            return;
        }
        const cmpBtn = event.target.closest('[data-eval-cmp]');
        if (cmpBtn && memory.evalSet) {
            const runs = memory.evalSet.runs || [];
            const a = runs.find(r => r.id === cmpBtn.dataset.evalCmp);
            const b = runs[runs.length - 1];
            const slot = el.querySelector('.lm-eval-cmp-slot');
            if (a && b && slot) {
                slot.innerHTML = compareHtml(memory.evalSet, a, b);
                slot.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }
            return;
        }
        const btn = event.target.closest('[data-eval]');
        if (!btn || btn.disabled) return;
        const action = btn.dataset.eval;
        const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
        if (action === 'cmp-close') {
            el.querySelector('.lm-eval-cmp-slot').innerHTML = '';
            return;
        }
        if (action === 'export' && memory.evalSet) {
            downloadFile(`코끼리-기억력시험-${fileSafe(ctx().name2)}-${stamp()}.json`, JSON.stringify(evalFileData(memory), null, 2));
            return;
        }
        if (action === 'report' && memory.evalSet) {
            downloadFile(`코끼리-기억력시험-${fileSafe(ctx().name2)}-${stamp()}.md`, evalReport(memory), 'text/markdown');
            return;
        }
        if (action === 'import') {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.json,application/json';
            input.addEventListener('change', async () => {
                const file = input.files?.[0];
                if (!file) return;
                try {
                    const result = await importEvalFile(memory, JSON.parse(await file.text()), file.name);
                    if (result.mode === 'cancelled') return;
                    await ctx().saveMetadata();
                    renderMemTest();
                    const runs = memory.evalSet?.runs || [];
                    if (result.mode === 'merged') {
                        toastr.success(result.added ? `시험 기록 ${result.added}개를 불러왔어요. "마지막과 비교"로 견줘 보세요.` : '이미 있는 기록이에요.', '기억력 시험');
                        const imported = [...runs].reverse().find(r => r.source);
                        const last = runs[runs.length - 1];
                        if (imported && last && imported.id !== last.id) {
                            el.querySelector('.lm-eval-cmp-slot').innerHTML = compareHtml(memory.evalSet, imported, last);
                        }
                    } else {
                        toastr.success('파일의 문제로 바꿨어요. "다시 시험 보기"를 누르면 이 채팅의 기억으로 답해서 파일의 점수와 비교할 수 있어요.', '기억력 시험');
                    }
                } catch (err) {
                    toastr.error(esc(err.message || String(err)), '불러오지 못했어요');
                }
            });
            input.click();
            return;
        }
        if (action === 'make' || action === 'remake') {
            if (action === 'remake' && !await lmConfirm('문제 새로 만들기', '지금 문제와 지난 시험 기록을 지우고 새 문제를 만들까요? 점수를 비교하려면 같은 문제로 다시 보는 게 좋아요.', { okButton: '새로 만들기', cancelButton: '취소' })) return;
            const count = Number(el.querySelector('#lm_eval_count')?.value) || memory.evalSet?.questions.length || 10;
            await memTestWork('문제 만드는 중', async (m) => {
                const questions = await makeEvalQuestions(m, count);
                m.evalSet = { createdAt: Date.now(), cursor: m.cursor, questions, runs: [] };
                logActivity('recall', `기억력 시험 문제 ${questions.length}개를 만들었어요`);
            });
        } else if (action === 'run') {
            await memTestWork('시험 보는 중', async (m) => {
                const run = await runEvalTest(m);
                logActivity('recall', `기억력 시험 ${run.score}점 (${run.results.length}문제)`);
                memTestCompareNext = m.evalSet.runs.length > 1 ? m.evalSet.runs[m.evalSet.runs.length - 2].id : null;
                toastr.success(`${run.score}점 · 결과는 기억력 시험 창에서 볼 수 있어요`, '기억력 시험', { onclick: () => openMemTest() });
            });
        } else if (action === 'stop') {
            abortController?.abort();
        }
    });
}

async function memTestWork(label, fn) {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    const memory = getMemory(true);
    const chatId = chatMark();
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    renderMemTest();
    memTestPanel?.classList.add('lm-float-working');
    setMemTestStatus(label);
    const tick = setInterval(() => setMemTestStatus(document.getElementById('lm_progress')?.textContent || label), 400);
    try {
        await fn(memory);
        if (!stillSameChat(chatId)) return;
        await ctx().saveMetadata();
    } catch (err) {
        if (String(err?.message) === 'aborted' || err?.name === 'AbortError') toastr.info('중지했어요.');
        else reportError(`기억력 시험: ${label.replace(' 중', '')} 실패`, err);
    } finally {
        clearInterval(tick);
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        setMemTestStatus('');
        memTestPanel?.classList.remove('lm-float-working');
        renderMemTest();
    }
}

async function openMemTest() {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    getMemory(true);
    const el = memTestPanelEl();
    el.classList.remove('lm-float-collapsed');
    renderMemTest();
}

function linkifyRefs(text) {
    return esc(text).replace(/#(\d+)/g, '<button type="button" class="lm-ref" data-jump="$1">#$1</button>');
}

function askAnswerHtml(entry) {
    const kind = { event: '사건', archive: '보관', raw: '원본 대사', node: '옛 요약' };
    const sources = (entry.sources || []).slice(0, 8).map(src => `
<li><span class="lm-chip lm-chip-${src.kind}">${kind[src.kind] || src.kind}</span>${src.from >= 0 ? `<button type="button" class="lm-ref" data-jump="${src.from}">#${src.from}</button>` : '<span class="lm-range">이전 채팅</span>'}<span class="lm-src-text">${esc(src.text)}</span></li>`).join('');
    return `
<article class="lm-answer">
  <p class="lm-answer-q">${esc(entry.q)}</p>
  <p class="lm-answer-a">${linkifyRefs(entry.a)}</p>
  ${sources ? `<details class="lm-sources"><summary>찾아본 기억 ${entry.sources.length}개</summary><ul>${sources}</ul></details>` : ''}
</article>`;
}

function askPanelHtml(memory) {
    const history = (memory.qna || []).slice(-10).reverse().map(askAnswerHtml).join('');
    return `
<div class="lm-ask">
  <form class="lm-ask-row" id="lm_ask_form">
    <input class="text_pole" id="lm_ask_input" placeholder="예: 처음 만난 게 언제지?" autocomplete="off" aria-label="질문">
    <button type="submit" class="menu_button lm-btn lm-btn-primary" id="lm_ask_btn">${icon('ask')}<span>묻기</span></button>
  </form>
  <p class="lm-hint">기억과 로어북을 찾아서 언제, 무슨 일이 있었는지 알려줘요. #번호를 누르면 그 메시지로 이동해요.</p>
  <div id="lm_ask_out">${history || '<div class="lm-empty">궁금한 걸 물어보세요. 코끼리가 기억을 뒤져볼게요.</div>'}</div>
</div>`;
}

function bindAskPanel(root, onJump) {
    const form = root.querySelector('#lm_ask_form');
    const input = root.querySelector('#lm_ask_input');
    const out = root.querySelector('#lm_ask_out');
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const question = input.value.trim();
        if (!question || askBusy) return;
        askBusy = true;
        const btn = root.querySelector('#lm_ask_btn');
        btn.disabled = true;
        const pending = document.createElement('div');
        pending.className = 'lm-answer lm-pending';
        pending.innerHTML = `<p class="lm-answer-q">${esc(question)}</p><p class="lm-hint"><span class="lm-ask-step">기억을 찾아보는 중</span>… <span class="lm-ask-time"></span></p><button type="button" class="menu_button lm-btn lm-ask-cancel">취소</button>`;
        out.querySelector('.lm-empty')?.remove();
        out.prepend(pending);
        // v2.8.6: shows which step it is on and for how long, and can be stopped.
        const ctl = new AbortController();
        askCtl = ctl;
        const started = Date.now();
        const timeEl = pending.querySelector('.lm-ask-time');
        const tick = setInterval(() => { timeEl.textContent = `${Math.round((Date.now() - started) / 1000)}초`; }, 1000);
        pending.querySelector('.lm-ask-cancel').addEventListener('click', () => ctl.abort());
        try {
            const result = await askMemory(question, { signal: ctl.signal, onStep: (text) => { pending.querySelector('.lm-ask-step').textContent = text; } });
            pending.outerHTML = askAnswerHtml({ q: question, a: result.answer, sources: result.sources });
            input.value = '';
        } catch (err) {
            if (ctl.signal.aborted) {
                pending.innerHTML = `<p class="lm-answer-q">${esc(question)}</p><p class="lm-hint">묻기를 취소했어요.</p>`;
            } else {
                const detail = errorDetail(err);
                const hint = errorHint(detail);
                pending.innerHTML = `<p class="lm-answer-q">${esc(question)}</p><p class="lm-warn">답을 만들지 못했어요. ${esc(hint)}</p><p class="lm-hint">${esc(detail)}</p>`;
            }
        } finally {
            clearInterval(tick);
            askBusy = false;
            btn.disabled = false;
        }
    });
    root.addEventListener('click', (event) => {
        const ref = event.target.closest('[data-jump]');
        if (ref) onJump(Number(ref.dataset.jump));
    });
}

async function jumpToMessage(id) {
    if (Number.isNaN(id) || id < 0) return;
    try {
        await ctx().executeSlashCommandsWithOptions(`/chat-jump ${id}`);
    } catch (err) {
        console.warn(LOG_PREFIX, 'jump failed', err);
    }
}

async function openAsk() {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const c = ctx();
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="lm-root lm-manager"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>코끼리에게 묻기</h3></div>${askPanelHtml(getMemory(true))}</div>`;
    applyThemeMode(wrap.firstElementChild);
    const popup = new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, allowVerticalScrolling: true, leftAlign: true });
    bindAskPanel(wrap, async (id) => {
        await popup.completeCancelled();
        jumpToMessage(id);
    });
    const showing = popup.show();
    setTimeout(() => wrap.querySelector('#lm_ask_input')?.focus(), 60);
    await showing;
    // Closing the window stops a question still in progress, so the next one is not refused.
    askCtl?.abort();
}

