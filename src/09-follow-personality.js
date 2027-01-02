// ---------------------------------------------------------------- 성격 기준 (v2.8.38)
// Whose personality the AI plays in this chat. Kept in the chat's memory:
//   null                            as always: card, notes, changes and recent lines together
//   { mode: 'card' }                as the character description says
//   { mode: 'chat', from, to, notes: [{ name, text, lines }] }   as in a part of this chat
// Nothing recorded is deleted. What drifted is only left out of what the AI is sent, so going
// back to "as always" brings everything back.
const FOLLOW_TOKENS = 16000; // at most this much of the chat is read for the notes
const FOLLOW_LINES = 4;

// The choice, or null when there is none or a file brought something unreadable.
function followOf(memory) {
    const f = memory?.follow;
    if (!f || typeof f !== 'object') return null;
    if (f.mode === 'card') return { mode: 'card' };
    if (f.mode !== 'chat' || !Array.isArray(f.notes)) return null;
    const notes = f.notes
        .filter(x => x && typeof x === 'object' && typeof x.name === 'string' && x.name.trim())
        .map(x => ({ name: x.name.trim(), text: typeof x.text === 'string' ? x.text.trim() : '', lines: (Array.isArray(x.lines) ? x.lines : []).filter(l => typeof l === 'string' && l.trim()).slice(0, FOLLOW_LINES) }))
        .filter(x => x.text || x.lines.length);
    if (!notes.length) return null;
    const from = Number.isInteger(f.from) ? f.from : -1;
    return { mode: 'chat', from, to: Number.isInteger(f.to) ? f.to : from, notes };
}

const isNamed = (member, name) => memberNames(member).some(n => normName(n) === normName(name) || sameCharacterName(n, name));

// Is this person described on the card? Someone the card does not mention has nothing to go back to.
function onCard(member, cards) {
    return cards.some(c => isNamed(member, c.name) || memberNames(member).some(n => normName(n).length > 1 && normName(c.text).includes(normName(n))));
}

// The memory as the AI should see it under the choice. A copy: the stored notes stay as they are.
function followView(memory) {
    const f = followOf(memory);
    if (!f || !memory.cast?.length) return memory;
    const cards = f.mode === 'card' ? cardCharacters() : [];
    const cast = memory.cast.map(m => {
        if (f.mode === 'card' ? !onCard(m, cards) : !f.notes.some(x => isNamed(m, x.name))) return m;
        const inPart = (q) => f.from >= 0 && q.at >= f.from && q.at <= f.to;
        return {
            ...m,
            // What the user wrote, locked or pinned is their own word and stays.
            speech: m.lockSpeech ? m.speech : '',
            quotes: (m.quotes || []).filter(q => q.pinned || (f.mode === 'card' ? q.at === -1 : inPart(q))),
            growth: (m.growth || []).filter(g => g.manual || (f.mode === 'chat' && !g.late && (g.at ?? -1) <= f.to)),
        };
    });
    return { ...memory, cast };
}

// Told near the newest messages, where a drifted manner is otherwise copied from.
function followText(memory) {
    const f = followOf(memory);
    if (!f) return '';
    const still = 'What has happened, what they know and how close they have become still counts: it changes what they talk about and how much they trust someone, not their temperament or way of speaking.';
    if (f.mode === 'card') {
        return `[Whose personality to play]\nThe user chose the character description. Play everyone it describes with the temperament, manners and way of speaking written there. Recent replies may have drifted from it; do not copy their manner. ${still}`;
    }
    const part = f.from >= 0 ? `messages #${f.from}-#${f.to}` : 'an earlier part of this story';
    const people = f.notes.map(x => `- ${x.name}: ${[x.text.replace(/\s*\n+\s*/g, ' / '), x.lines.length && `Their lines from that part (match the voice, never repeat them): ${x.lines.map(l => `"${l}"`).join(' / ')}`].filter(Boolean).join(' ')}`);
    return `[Whose personality to play]\nThe user chose how these characters were in ${part}. Play them that way. Where the character card, the notes or recent replies show another manner, this one is right. ${still}\n${people.join('\n')}`;
}

function followLabel(memory) {
    const f = followOf(memory);
    if (!f) return '지금처럼';
    if (f.mode === 'card') return '카드 설명대로';
    return f.from >= 0 ? `채팅 #${f.from}~#${f.to}대로` : '이전 채팅에서 고른 부분대로';
}

// The messages of a part, hidden originals included. A part too long to send is read at even
// steps from its start to its end; the characters' own messages are what matters then.
function followRange(from, to) {
    const { chat } = ctx();
    const all = [];
    for (let i = Math.max(0, from); i <= Math.min(to, chat.length - 1); i++) {
        const m = chat[i];
        if (m && !isQrMessage(m) && (m.extra?.lm_hidden || isSummarizable(m)) && String(m.mes ?? '').trim()) all.push(i);
    }
    const build = (list, max = Infinity) => {
        const lines = list.map(i => messageLine(chat[i], i).slice(0, max));
        return { indices: list, lines, tokens: estTokens(lines.join('\n\n')) };
    };
    const own = all.filter(i => !chat[i].is_user);
    const whole = build(all);
    if (whole.tokens <= FOLLOW_TOKENS) return { ...whole, own: own.length, sampled: false };
    const source = own.length ? own : all;
    const clipped = build(source, 4000);
    let n = Math.max(2, Math.min(source.length, Math.floor(source.length * FOLLOW_TOKENS / clipped.tokens)));
    let out = clipped;
    for (; n >= 2; n--) {
        out = build([...new Set(Array.from({ length: n }, (_, k) => source[Math.round(k * (source.length - 1) / (n - 1))]))], 4000);
        if (out.tokens <= FOLLOW_TOKENS) break;
    }
    return { ...out, own: own.length, sampled: true };
}

// Reads the part once and returns notes on each character's manner in it.
async function readFollowPart(memory, from, to) {
    const { name1, chat } = ctx();
    const range = followRange(from, to);
    if (!range.own) return [];
    const system = `You describe how characters behaved and spoke in one part of an interactive story, so that they can be played the same way again.
Use only the messages given. Do not write what happened; write how each character is in it: temperament, how they treat others, what they show and what they keep to themselves, sentence length, level of politeness, favourite turns of phrase.
Describe what is steady across the part, not one outburst. Skip ${name1}, who is the user's character, and anyone who barely appears.

Reply with only:
<manners>
[{"name":"...","manner":"2 to 4 plain sentences","lines":["up to ${FOLLOW_LINES} spoken lines, copied exactly in their original language"]}]
</manners>`;
    const user = `<part messages="#${from}-#${to}"${range.sampled ? ' note="a sample spread evenly over the part"' : ''}>\n${range.lines.join('\n\n')}\n</part>`;
    const out = await callModel(system, user, { task: 'character', writesMemory: true, expectTag: 'manners' });
    const source = normQuote(range.indices.filter(i => !chat[i].is_user).map(i => stripMessage(chat[i].mes)).join('\n'));
    const notes = [];
    for (const r of parseRecords(extractTag(out, 'manners') ?? out)) {
        const name = typeof r?.name === 'string' ? r.name.trim().slice(0, 80) : '';
        const text = typeof r?.manner === 'string' ? clipAtBreak(r.manner.trim(), 700) : '';
        if (!name || !text || normName(name) === normName(name1) || notes.some(x => normName(x.name) === normName(name))) continue;
        // Only lines that are really there, so the AI never imitates something nobody said.
        const lines = (Array.isArray(r.lines) ? r.lines : []).map(l => String(l ?? '').trim().replace(/^["“「『]+|["”」』]+$/g, '').trim())
            .filter(l => l.length <= 240 && normQuote(l).length >= 4 && source.includes(normQuote(l))).slice(0, FOLLOW_LINES);
        notes.push({ name, text, lines });
    }
    return notes.slice(0, 6);
}

// The story is cut back to before message #cut. v2.8.40: notes read from a part that reaches past
// it go as a whole: nobody can tell which sentence came from the messages that are gone.
function cutFollow(memory, cut) {
    const f = memory.follow;
    if (f?.mode !== 'chat' || !(f.from >= 0)) return;
    if (f.to >= cut) memory.follow = null;
}

// A new chat keeps the choice, but its message numbers mean nothing there. Changes that came
// after the chosen part are marked, because their numbers are dropped too.
function carryFollow(memory) {
    const f = memory.follow;
    if (f?.mode !== 'chat') return;
    for (const m of memory.cast || []) for (const g of m.growth || []) if (f.from >= 0 && (g.at ?? -1) > f.to) g.late = true;
    f.from = -1;
    f.to = -1;
}

function followDialogHtml(memory, hasCard) {
    const last = ctx().chat.length - 1;
    const f = followOf(memory);
    const mode = f?.mode === 'card' && !hasCard ? '' : f?.mode || '';
    const kept = f?.mode === 'chat' && f.from >= 0;
    const parts = memory.timeline.filter(n => n.from >= 0 && n.to >= n.from);
    const opt = (value, name, desc, off = false) => `<label class="lm-mode"><input type="radio" name="lm_follow" value="${value}" ${mode === value ? 'checked' : ''} ${off ? 'disabled' : ''}><span class="lm-mode-name">${name}</span><span class="lm-mode-desc">${desc}</span></label>`;
    return `<div class="lm-root lm-follow">
  <h3>성격 기준 고르기</h3>
  <p class="lm-hint">캐릭터가 어떤 성격과 말투를 따를지 골라요. 이 채팅에만 적용돼요.</p>
  <div class="lm-modes">
    ${opt('', '지금처럼', '카드, 적어 둔 말투, 이야기 속 변화, 최근 대사를 함께 봐요')}
    ${opt('card', '카드 설명대로', hasCard ? '캐릭터 설명(디스크립션)에 적힌 성격을 따라요. AI를 부르지 않아요' : '이 채팅에는 읽을 카드 설명이 없어요', !hasCard)}
    ${opt('chat', '채팅의 한 부분대로', '마음에 들었던 구간의 성격과 말투를 따라요. 구간을 AI가 한 번 읽어요')}
  </div>
  <div class="lm-follow-part" hidden>
    ${parts.length ? `<label class="lm-follow-pick"><span>요약에서 고르기</span><select class="text_pole" id="lm_follow_node"><option value="">번호를 직접 적을게요</option>${parts.map(n => `<option value="${n.from}-${n.to}">#${n.from}~#${n.to} ${esc(String(n.title || '').slice(0, 40))}</option>`).join('')}</select></label>` : ''}
    <div class="lm-follow-nums">
      <label><span>시작 번호</span><input type="number" class="text_pole" id="lm_follow_from" min="0" max="${last}" value="${kept ? f.from : 0}"></label>
      <label><span>끝 번호</span><input type="number" class="text_pole" id="lm_follow_to" min="0" max="${last}" value="${kept ? Math.min(f.to, last) : Math.min(last, 49)}"></label>
    </div>
    <p class="lm-hint" id="lm_follow_cost" aria-live="polite"></p>
  </div>
  <p class="lm-hint">기억은 지우지 않아요. 따르지 않는 말투와 변화는 AI에게 보내지만 않고, "지금처럼"으로 돌리면 다시 보내요.</p>
</div>`;
}

// Lets the user read and correct what was found before it is used.
async function reviewFollowNotes(notes, from, to) {
    const c = ctx();
    const body = document.createElement('div');
    body.innerHTML = `<div class="lm-root lm-follow">
  <h3>이 성격대로 할까요?</h3>
  <p class="lm-hint">#${from}~#${to}에서 읽은 모습이에요. 틀린 곳은 고쳐도 돼요. 칸을 비우면 그 인물은 지금처럼 둬요.</p>
  ${notes.map((x, i) => `<label class="lm-follow-note"><span>${esc(x.name)}</span><textarea class="text_pole" rows="4" data-follow-note="${i}">${esc(x.text)}</textarea>${x.lines.length ? `<small>${x.lines.map(l => `"${esc(l)}"`).join(' / ')}</small>` : ''}</label>`).join('')}
</div>`;
    applyThemeMode(body.firstElementChild);
    const ok = await new c.Popup(body, c.POPUP_TYPE.CONFIRM, '', { okButton: '이대로 따르기', cancelButton: '취소', leftAlign: true, allowVerticalScrolling: true }).show();
    if (ok !== c.POPUP_RESULT.AFFIRMATIVE) return null;
    return notes.map((x, i) => ({ ...x, text: body.querySelector(`[data-follow-note="${i}"]`).value.trim().slice(0, 1200) })).filter(x => x.text);
}

async function applyFollow(memory, follow) {
    memory.follow ??= null; // so that undoing the first choice clears it
    pushHistory(memory, '성격 기준');
    for (const m of memory.cast || []) for (const g of m.growth || []) delete g.late;
    memory.follow = follow;
    memory.rev = (memory.rev || 0) + 1;
    await persistChat();
    refreshInjection();
    updateStatus();
    logActivity('compress', `성격 기준: ${followLabel(memory)}`);
    toastr.success(`${follow ? `성격을 ${followLabel(memory)} 따라요.` : '전처럼 카드와 기록을 함께 봐요.'} 다음 답변부터 적용돼요.`, '성격 기준');
}

async function chooseFollow() {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const c = ctx();
    const chatId = chatMark();
    const memory = getMemory(true);
    const body = document.createElement('div');
    body.innerHTML = followDialogHtml(memory, cardCharacters().length > 0);
    const $ = (sel) => body.querySelector(sel);
    const picked = () => $('input[name=lm_follow]:checked')?.value || '';
    const last = c.chat.length - 1;
    const numbers = () => {
        const [a, b] = ['#lm_follow_from', '#lm_follow_to'].map(x => ($(x).value.trim() === '' ? NaN : Math.trunc(Number($(x).value))));
        return Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b >= a && a <= last ? [a, Math.min(b, last)] : null;
    };
    let timer = null;
    const cost = () => {
        const el = $('#lm_follow_cost');
        const r = numbers();
        if (!r) { el.textContent = `시작은 0부터, 끝은 시작보다 크거나 같게 적어 주세요. 마지막 메시지는 #${Math.max(0, last)}이에요.`; return; }
        const p = followRange(...r);
        if (!p.own) { el.textContent = '이 구간에는 캐릭터의 메시지가 없어요.'; return; }
        el.textContent = `메시지 ${p.lines.length}개, 약 ${p.tokens.toLocaleString()}토큰을 한 번 읽어요.${p.sampled ? ' 구간이 길어서 처음부터 끝까지 고르게 골라 읽어요.' : ''}`;
    };
    const show = () => {
        $('.lm-follow-part').hidden = picked() !== 'chat';
        if (picked() === 'chat') cost();
    };
    body.addEventListener('change', (e) => {
        if (e.target.id === 'lm_follow_node' && e.target.value) [$('#lm_follow_from').value, $('#lm_follow_to').value] = e.target.value.split('-');
        show();
    });
    body.addEventListener('input', (e) => {
        if (e.target.type !== 'number') return;
        if ($('#lm_follow_node')) $('#lm_follow_node').value = '';
        clearTimeout(timer);
        timer = setTimeout(cost, 250);
    });
    applyThemeMode(body.firstElementChild);
    show();
    const ok = await new c.Popup(body, c.POPUP_TYPE.CONFIRM, '', { okButton: '이 기준으로', cancelButton: '취소', leftAlign: true, allowVerticalScrolling: true }).show();
    clearTimeout(timer);
    if (ok !== c.POPUP_RESULT.AFFIRMATIVE || blockedAfterAsk(chatId)) return;
    const mode = picked();
    if (mode !== 'chat') {
        if ((followOf(memory)?.mode || '') === mode) return toastr.info('이미 그 기준을 쓰고 있어요.', '성격 기준');
        return applyFollow(memory, mode ? { mode } : null);
    }
    const r = numbers();
    if (!r || !followRange(...r).own) return toastr.warning('그 구간에는 읽을 캐릭터 메시지가 없어요. 번호를 확인해 주세요.', '성격 기준');
    // The numbers are those of this moment; a message deleted during the reading would shift them.
    const ends = r.map(i => c.chat[i]);
    let notes = [];
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    setProgress(`#${r[0]}~#${r[1]}에서 성격 읽는 중`);
    try {
        notes = await readFollowPart(memory, ...r);
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info('중지했어요. 성격 기준은 그대로예요.');
        else reportError('성격 읽기 실패', err);
        return;
    } finally {
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        updateStatus();
    }
    if (!stillSameChat(chatId)) return toastr.warning('그 사이 채팅이 바뀌어서 하지 않았어요.', APP_NAME);
    if (!notes.length) return toastr.warning('그 구간에서 성격을 읽지 못했어요. 구간을 넓히거나 다시 해 보세요. 성격 기준은 그대로예요.', '성격 기준');
    const kept = await reviewFollowNotes(notes, ...r);
    if (!kept || blockedAfterAsk(chatId)) return;
    if (!kept.length) return toastr.info('남긴 내용이 없어서 바꾸지 않았어요.', '성격 기준');
    const [from, to] = ends.map(m => ctx().chat.indexOf(m));
    if (from < 0 || to < from) return toastr.warning('그 사이 구간의 메시지가 지워지거나 옮겨졌어요. 다시 골라 주세요.', '성격 기준');
    await applyFollow(memory, { mode: 'chat', from, to, notes: kept });
}
