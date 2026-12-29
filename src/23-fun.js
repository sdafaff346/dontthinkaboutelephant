// ---------------------------------------------------------------- keep the fun of the story (v2.8.29)
// The summary rules ask for neutral, plain facts, so jokes, banter and hanging tension were what
// a summary lost first, and every later reply then read a flat record. Two halves:
// - keepFun: new summaries, and the steps that shorten them, are told to keep such moments;
// - 요약에 재미 살리기: summaries made before are read again next to their original messages, and
//   sentences are offered to put in. Only adding is possible, so no recorded fact can be lost.
const KEEP_FUN_RULE = `- Keep what made the scene fun to read. Neutral means that you do not judge or invent; it does not mean flat. When the transcript has them, spend one to three sentences on: a joke, banter or comic misunderstanding and what set it off; a running joke or pet phrase and how it changed this time; a surprise and how people reacted; something almost said, a challenge not yet answered, tension left hanging; one odd, concrete detail that belongs to this scene only. Write what was done and said, with a short exact quote when the wording is the point, never a label ("they joked around", "the mood was tense"). Add no humour or drama that is not there: a quiet scene stays quiet. When space is short, facts come first.`;
const KEEP_FUN_SHORTEN = 'Among the details to keep are the moments that make this story fun: running jokes and how they began, a punchline or comic misunderstanding, tension left hanging, an unanswered challenge. Keep the concrete act or the short quote; do not replace it with a label such as "they bantered". Drop plain routine first.';
const KEEP_FUN_NOTE = 'Running jokes, teasing, grudges, unanswered challenges and unfinished business in this record are still alive between the characters. When the current scene gives a natural opening, let them shape how the characters talk and what they do next, in a new way each time. Never recite them, and never force a joke into a serious moment.';

const funRule = (text) => (getSettings().keepFun ? `\n${text}` : '');

const FUN_KINDS = { joke: '농담·티키타카', running: '계속되는 장난', surprise: '놀란 순간', tension: '남은 긴장', detail: '이 장면만의 디테일' };
const FUN_PER_PIECE = 3;
const FUN_MAX_ADD = 320;
const SOURCE_PIECE_TOKENS = 16000;

// The original messages of a summary in pieces a model can read closely.
function sourcePieces(lines) {
    return splitByChars(lines, (l) => ({ length: estTokens(l) }), SOURCE_PIECE_TOKENS);
}

const FUN_PROMPT = `You bring back what made the scenes of an interactive story fun to read. <note> is the summary of a scene and <messages> are the original messages it was made from. The facts in the note are right, but it reads flat. Find the moments in the messages that the note lost and write one sentence for each, to be put into the note.
Worth bringing back:
- "joke": a joke, banter or comic misunderstanding, with what set it off and how the other one took it;
- "running": a joke, pet phrase or habit the characters keep coming back to, and how it changed this time;
- "surprise": something nobody expected, and how people reacted;
- "tension": something almost said, a challenge not yet answered, a feeling hidden badly;
- "detail": one odd, concrete thing that belongs to this scene only.
Choose what a reader would remember a month later and what the characters could pick up again. At most ${FUN_PER_PIECE} moments; none is a normal answer for a quiet scene.
Rules:
- Only what the messages show. Invent nothing, exaggerate nothing, and never explain that it was funny or tense: write what was said or done.
- One sentence per moment, under 160 characters where possible, in the language, tense and style of the note. Name the people. Words in quotation marks are copied exactly from the messages.
- Skip what the note already tells.
- "after" is copied exactly from the note: the last words of the sentence the new one should follow, so that the order of events stays right.
Reply with:
<changes>
[{"kind":"joke","after":"<exact words from the note>","add":"<the new sentence>","src":"#12","quote":"<words from that message that show it, copied exactly>","why":"<a few Korean words: which moment this is>"}]
</changes>`;

const FUN_JUDGE = `Each candidate is a sentence to be added to the summary of a scene, with the note it goes into and the original messages around it. Answer two questions for each, from the messages only:
1. "true": is everything in the sentence shown there: who did or said it, to whom, and how it was taken? "yes" or "no". A joke or lie written down as a fact, a feeling nobody showed, or the wrong person is "no". That something happens again or keeps coming back may be shown by "elsewhere in the story" instead.
2. "known": does the note already say this? "yes" or "no".
Reply with one item per candidate:
<verdicts>
[{"n":1,"true":"yes","known":"no"}]
</verdicts>`;

// Puts a sentence behind the one the model pointed at, never into the middle of it.
function funInsert(text, after, add) {
    const hit = locateWords(text, after);
    if (hit.error) return null;
    let end = hit.at + hit.len;
    if (!/[.!?。！？…]["”'’」』)]*$/.test(text.slice(hit.at, end))) {
        const rest = text.slice(end).match(/^[^\n]*?[.!?。！？…]+["”'’」』)]*(?=\s|$|[^\x00-\x7F])/);
        const line = text.indexOf('\n', end);
        end = rest ? end + rest[0].length : line < 0 ? text.length : line;
    }
    const find = text.slice(hit.at, end);
    return { find, replace: `${find} ${add}` };
}

// The sentence of the note that is most like the words the model pointed at. Models often change
// a word when they copy, and a good moment was then lost without a trace.
function funAnchor(text, after) {
    if (!locateWords(text, after).error) return after;
    const own = splitSentences(text).filter(x => !locateWords(text, x).error);
    const best = own.map(x => ({ x, score: textOverlap(x, after) })).sort((a, b) => b.score - a.score)[0];
    return best?.score >= 0.45 ? best.x : after;
}

// One answer item as an edit of the note, or null when the original messages do not carry it.
function funItem(memory, node, id, ids, lines, raw) {
    const add = String(raw?.add || '').replace(/\s+/g, ' ').trim();
    const quote = plainText(raw?.quote);
    if (add.length < 8 || add.length > FUN_MAX_ADD || quote.length < 4 || plainText(node.text).includes(plainText(add))) return null;
    const said = lines.map(l => plainText(l));
    const told = Number(String(raw.src || '').match(/#(\d+)/)?.[1] ?? -1);
    const hits = said.map((t, i) => (t.includes(quote) ? i : -1)).filter(i => i >= 0);
    if (!hits.length) return null;
    // Words the sentence puts in someone's mouth have to be in the messages too.
    for (const [, words] of add.matchAll(/["“「『]([^"”」』]{2,})["”」』]/g)) {
        const w = plainText(words);
        if (w && !said.some(t => t.includes(w))) return null;
    }
    const numberOf = (i) => Number(lines[i].match(/^\[#(\d+)/)?.[1] ?? -1);
    const at = hits.find(i => numberOf(i) === told) ?? hits[0];
    const place = funInsert(node.text, funAnchor(node.text, raw.after), add);
    if (!place) return null;
    const why = [FUN_KINDS[raw.kind], String(raw.why || '').trim()].filter(Boolean).join(' · ');
    const items = [];
    collectFixes(memory, [{ op: 'episode', id, ...place, type: 'fun', why, src: `#${numberOf(at)}`, quote: raw.quote }], ids, items, { allowNew: false });
    const item = items[0];
    if (!item) return null;
    return Object.assign(item, { add, node, funKind: raw.kind, proof: { at: numberOf(at), where: `#${numberOf(at)}`, text: String(raw.quote).trim() }, around: lines.slice(Math.max(0, at - 2), at + 2).map(l => clipAtBreak(l, 1500)).join('\n') });
}

// Two parts of one scene, or two looks, can bring the same moment back twice.
function dropSameFun(items) {
    items.forEach((x, i) => {
        if (items.slice(0, i).some(y => !y.drop && y.node === x.node && (y.proof.text === x.proof.text || textOverlap(y.add, x.add) >= 0.6))) x.drop = true;
    });
    return items.filter(x => !x.drop);
}

// "Once again", "for the third time": whether a joke keeps coming back is shown elsewhere in the
// story, and the judge only saw the lines around it and turned such sentences down.
async function funElsewhere(memory, items) {
    for (const x of items) {
        if (x.funKind !== 'running') continue;
        const found = await storySearch(memory, [`${x.add} ${x.proof.text}`], { topK: 5, budget: 900 });
        x.elsewhere = found.filter(y => !(y.from <= x.proof.at && (y.to ?? y.from) >= x.proof.at) && !(y.kind === 'node' && y.nodeId === x.node.id)).map(y => storyLine(y, 400)).join('\n');
    }
}

async function judgeFun(items) {
    const say = (v) => /^(yes|true|y|예|네)$/i.test(String(v ?? '').trim());
    for (let i = 0; i < items.length; i += AUDIT_VERIFY_EACH) {
        const group = items.slice(i, i + AUDIT_VERIFY_EACH);
        setProgress(`찾은 문장이 원래 대화와 맞는지 확인하는 중 (${Math.min(i + group.length, items.length)}/${items.length})`);
        let verdicts = [];
        try {
            const out = await callModel(FUN_JUDGE, group.map((x, k) => `<candidate n="${k + 1}">\nsentence: ${x.add}\nnote: ${x.node.text}\nmessages:\n${x.around}${x.elsewhere ? `\nelsewhere in the story:\n${x.elsewhere}` : ''}\n</candidate>`).join('\n\n'), { task: 'tidy', retries: 1 });
            verdicts = [parseJsonLenient(extractTag(out, 'verdicts') || '') || []].flat();
        } catch (err) {
            if (String(err?.message) === 'aborted' || abortController?.signal.aborted) throw err;
        }
        group.forEach((x, k) => {
            const v = verdicts.find(o => Number(o?.n) === k + 1);
            if (!v) Object.assign(x, { on: false, warn: '원래 대화와 맞는지 확인하지 못했어요. 읽어 보고 골라 주세요.' });
            else if (!say(v.true) || say(v.known)) x.drop = true;
        });
    }
}

// Summaries whose original messages are still in the chat, newest first.
function funTargets(memory, { all = false } = {}) {
    return memory.timeline.filter(n => (all || !n.fun) && String(n.text || '').trim()).reverse()
        .map(node => ({ node, lines: (nodeBatch(node)?.lines || []).map(l => l.split(THOUGHT_MARK)[0].trim()) }))
        .filter(x => x.lines.length)
        .map(x => ({ ...x, pieces: sourcePieces(x.lines) }));
}

// How much liveliness of the messages is missing from the summary, by simple signs of it.
const LIVELY_RE = /ㅋㅋ+|ㅎㅎ+|\?!|!\?|[!！]{1,}|농담|장난|놀리|놀려|웃|깜짝|\b(?:haha|lol|laugh\w*|joke\w*|teas\w*|grin\w*|smirk\w*|gasp\w*|startl\w*)|笑|冗談|からか|玩笑|吃惊/gi;
function flatness({ node, lines }) {
    const count = (t) => (String(t).match(LIVELY_RE) || []).length;
    return count(lines.join('\n')) / lines.length / (1 + count(node.text) * 300 / Math.max(300, node.text.length));
}

async function addFunToSummaries() {
    const memory = fixTarget();
    if (!memory) return false;
    const old = await reopenFinds('fun', memory);
    if (old !== undefined) return old;
    const lists = new Map();
    const opt = { count: 10, all: false };
    const picked = () => {
        if (!lists.has(opt.all)) lists.set(opt.all, funTargets(memory, opt));
        const list = lists.get(opt.all);
        if (opt.flat) return [...list].sort((a, b) => flatness(b) - flatness(a)).slice(0, 10);
        return opt.count ? list.slice(0, opt.count) : list;
    };
    const cost = () => {
        const list = picked();
        if (!list.length) return '새로 볼 요약이 없어요. 이미 재미를 챙긴 요약이거나 원래 메시지가 채팅에 없어요.';
        const calls = list.reduce((n, x) => n + x.pieces.length, 0);
        const tokens = list.reduce((n, x) => n + x.lines.reduce((k, l) => k + estTokens(l), 0) + x.pieces.length * (estTokens(x.node.text) + 1200), 0);
        return `요약 ${list.length}개 · 모델 호출 약 <b>${calls + Math.max(1, Math.ceil(calls / 6))}번</b> · 약 ${(Math.ceil(tokens * 1.2 / 1000) * 1000).toLocaleString()} 토큰`;
    };
    const onChange = (event) => {
        if (event.target?.id === 'lm_fun_count') Object.assign(opt, { count: Number(event.target.value) || 0, flat: event.target.value === 'flat' });
        else if (event.target?.id === 'lm_fun_all') opt.all = event.target.checked;
        else return;
        const box = document.getElementById('lm_fun_cost');
        if (box) box.innerHTML = cost();
    };
    document.addEventListener('change', onChange, true);
    let go;
    try {
        go = await lmConfirm('요약에 재미 살리기', `<div class="lm-fix-box"><p>요약을 원래 대화와 나란히 읽고, 빠진 <b>농담·티키타카·놀란 순간·남은 긴장</b>을 찾아 한 문장씩 넣어요. 바로 넣지 않고 먼저 보여줘요.</p>
<p>있던 내용은 지우거나 바꾸지 않고 <b>문장을 더하기만</b> 해요. 원래 대화에 없는 말은 빼요.</p>
<label class="lm-fun-count" for="lm_fun_count"><span>어디까지 볼까요?</span><select id="lm_fun_count" class="text_pole"><option value="10" selected>최근 요약 10개</option><option value="30">최근 요약 30개</option><option value="flat">재미가 많이 빠진 것 같은 요약 10개</option><option value="0">모든 요약</option></select></label>
${memory.timeline.some(n => n.fun) ? '<label class="checkbox_label"><input type="checkbox" id="lm_fun_all"><span>이미 재미를 챙긴 요약도 다시 보기</span></label>' : ''}
<p id="lm_fun_cost">${cost()}</p></div>`, { okButton: '찾아보기', cancelButton: '그만두기' });
    } finally {
        document.removeEventListener('change', onChange, true);
    }
    if (!go || !fixTarget() || getMemory(false) !== memory) return false;
    const list = picked();
    if (!list.length) { toastr.info('새로 볼 요약이 없어요.', '재미 살리기'); return false; }
    const ids = fixRefs(memory);
    const names = refIds(ids);
    const items = [];
    const failed = new Set();
    const jobs = list.flatMap(x => x.pieces.map((lines, i) => ({ ...x, lines, part: x.pieces.length > 1 ? ` part="${i + 1} of ${x.pieces.length}"` : '' })));
    const done = await runFixJob('재미 살리기', async () => {
        let next = 0;
        let finished = 0;
        let lastError = null;
        const worker = async () => {
            while (next < jobs.length) {
                const { node, lines, part } = jobs[next++];
                setProgress(`재미있던 순간 찾는 중 ${finished + 1}/${jobs.length} (${items.length}개 찾음)`);
                try {
                    const out = await callModel(FUN_PROMPT, `<messages${part}>\n${lines.join('\n\n')}\n</messages>\n\n<note title="${esc(node.title || '')}">\n${node.text}\n</note>`, { task: 'tidy', retries: 1 });
                    const body = extractTag(out, 'changes');
                    const found = body === null ? null : body.trim() ? parseJsonLenient(body) : [];
                    if (!found) failed.add(node);
                    for (const raw of [found || []].flat().slice(0, FUN_PER_PIECE)) {
                        const item = funItem(memory, node, names.get(node), ids, lines, raw);
                        // What the user left out before is not offered again.
                        if (item && !(Array.isArray(node.funNo) ? node.funNo : []).some(q => textOverlap(q, item.proof.text) >= 0.6)) items.push(item);
                    }
                } catch (err) {
                    if (String(err?.message) === 'aborted' || abortController?.signal.aborted) throw err;
                    lastError = err;
                    failed.add(node);
                }
                finished++;
            }
        };
        const lanes = taskProfile('tidy') ? clampInt(getSettings().compressParallel, 1, 4, 2) : 1;
        await Promise.all(Array.from({ length: Math.min(lanes, jobs.length) }, worker));
        if (lastError && failed.size === list.length) throw lastError;
        items.splice(0, items.length, ...dropSameFun(items));
        await funElsewhere(memory, items);
        await judgeFun(items);
        return true;
    });
    if (!done) return false;
    if (getMemory(false) !== memory) { toastr.warning('그 사이 채팅이 바뀌어서 고치지 않았어요.'); return false; }
    const settle = () => { for (const x of list) if (!failed.has(x.node)) x.node.fun = 1; };
    const left = items.filter(x => !x.drop).sort((a, b) => memory.timeline.indexOf(a.node) - memory.timeline.indexOf(b.node) || a.proof.at - b.proof.at);
    const notes = failed.size ? [`요약 ${failed.size}개는 읽지 못했어요. 나중에 다시 해 주세요.`] : [];
    const wrong = items.length - left.length;
    if (wrong) notes.push(`${wrong}개는 원래 대화와 맞지 않거나 이미 적혀 있어서 뺐어요.`);
    if (!left.length) {
        settle();
        await persistChat();
        toastr.info(esc(`더 넣을 만한 순간을 찾지 못했어요. ${notes.join(' ')}`), '재미 살리기', { timeOut: 9000 });
        return false;
    }
    const per = new Map();
    for (const x of left) {
        per.set(x.node, (per.get(x.node) || 0) + 1);
        // A chapter covers many messages; more than this would bury its plot.
        if (per.get(x.node) > 6) Object.assign(x, { on: false, warn: x.warn || '이 요약에 넣을 문장이 많아서 빼 뒀어요.' });
    }
    return pickOrKeep('fun', memory, left, notes, `재미를 살릴 문장 ${left.length}개를 찾았어요`, async (chosen, offered) => {
        if (!chosen || getMemory(false) !== memory) return false;
        const decline = () => {
            for (const x of offered) if (!chosen.includes(x) && !x.warn) x.node.funNo = [...(Array.isArray(x.node.funNo) ? x.node.funNo : []), x.proof.text].slice(-20);
            settle();
        };
        if (!chosen.length) {
            decline();
            await persistChat();
            return false;
        }
        const keepMarks = holdAuditMarks(memory, chosen.map(x => x.node));
        // v2.8.30: each goes right behind its sentence, so the latest moment is put in first.
        const n = await saveFixes(memory, [...chosen].reverse(), '요약에 재미 살리기', null, () => { decline(); keepMarks(); });
        if (n) logActivity('edit', `재미 살리기: 문장 ${n}개를 넣음 (요약 ${list.length}개)`);
        return n > 0;
    });
}
