// ---------------------------------------------------------------- text helpers

// Removes <tag>...</tag> blocks with indexOf, so an unclosed tag in a huge status panel
// cannot make the regex engine rescan the whole message again and again.
function removeBlocks(text, tag) {
    if (!new RegExp(`<${tag}`, 'i').test(text)) return text;
    const low = text.toLowerCase();
    // "<think" must not match "<thinking>", and "<head" must not match "<header>": the tag name
    // has to end there. Matching the prefix used to look for "</think>" inside a <thinking> block,
    // never find it, and drop the whole rest of the message.
    const ends = (i) => i >= low.length || /[\s>/]/.test(low[i]);
    const find = (needle, from) => {
        for (let i = low.indexOf(needle, from); i !== -1; i = low.indexOf(needle, i + 1)) {
            if (ends(i + needle.length)) return i;
        }
        return -1;
    };
    const open = `<${tag}`;
    const close = `</${tag}`;
    let out = '';
    let pos = 0;
    for (;;) {
        const a = find(open, pos);
        if (a === -1) break;
        const b = find(close, a + open.length);
        out += text.slice(pos, a);
        if (b === -1) { pos = text.length; break; }
        const gt = low.indexOf('>', b + close.length);
        pos = gt === -1 ? text.length : gt + 1;
    }
    return out + text.slice(pos);
}

// Chat-app layouts put each bubble in its own block and keep the sender and time in
// attributes (<msg from="깡" time="15:12">). Dropping the tags glued everything into one line
// and lost who said what, so keep line breaks, senders, times and image captions.
const SENDER_ATTR = /\b(?:from|sender|speaker|name|who|author|nick|user|char)\s*=\s*["']([^"']{1,40})["']/i;
const TIME_ATTR = /\b(?:time|ts|timestamp|date|at)\s*=\s*["']([^"']{1,30})["']/i;
function htmlToLines(t) {
    return t
        .replace(/<img\b[^>]*?\balt\s*=\s*["']([^"']+)["'][^>]*>/gi, ' ($1) ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<([a-zA-Z][\w-]*)\b([^>]*)>/g, (m, tag, attrs) => {
            const who = attrs.match(SENDER_ATTR)?.[1];
            const when = attrs.match(TIME_ATTR)?.[1];
            const lead = /^(div|p|li|tr|section|article|blockquote|h[1-6]|header|footer|ul|ol|table)$/i.test(tag) ? '\n' : ' ';
            if (!who && !when) return lead;
            return `\n${when ? `[${when}] ` : ''}${who ? `${who}: ` : ''}\u0001`;
        })
        .replace(/<\/(?:div|p|li|tr|section|article|blockquote|h[1-6]|header|footer|ul|ol|table)\s*>/gi, '\n')
        .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/ *\n */g, '\n')
        // The bubble text right after a sender/time prefix belongs on the same line.
        .replace(/\u0001\s*/g, '');
}

// Messenger presets (e.g. Smartphone Messenger 3.5) put a character's private inner voice in
// <messenger_thinking>, the chat time in a "chat-timestamp" element, and whole phone screens as
// an HTML document in a code block. Keep what they mean instead of raw markup.
function messengerMarkup(t) {
    if (!t.includes('<')) return t;
    return t
        .replace(/<\s*messenger_thinking\s*>([\s\S]*?)<\s*\/\s*messenger_thinking\s*>/gi, (m, x) => `\n(inner thought, not sent: ${x.replace(/\s+/g, ' ').trim()})\n`)
        .replace(/<([a-z][\w-]*)\b[^>]*\bclass\s*=\s*["'][^"']*(?:time|stamp)[^"']*["'][^>]*>\s*([^<]{1,24}?)\s*<\/\1\s*>/gi, (m, tag, x) => `\n[${x.trim()}]\n`)
        .replace(/(`{3,})[^\n]*\n([\s\S]*?)\n?[ \t]*\1/g, (m, fence, doc) => {
            if (!/<html\b|<!doctype/i.test(doc)) return m;
            let body = removeBlocks(removeBlocks(doc, 'style'), 'script');
            const title = (body.match(/<title[^>]*>([^<]{1,80})<\/title>/i) || [])[1];
            body = removeBlocks(body, 'head').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
            const text = body.length > 300 ? `${body.slice(0, 300)}…` : body;
            return `\n[phone screen${title ? `: ${title.trim()}` : ''}] ${text}\n`;
        });
}

function stripMessage(text) {
    let t = String(text ?? '');
    // Embedded images and other blobs are megabytes of noise for a summary.
    if (t.includes(';base64,')) t = t.replace(/data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/gi, '');
    t = removeBlocks(removeBlocks(t, 'think'), 'thinking');
    t = messengerMarkup(t);
    if (getSettings().stripHtml) {
        t = removeBlocks(removeBlocks(t, 'style'), 'script');
        t = t.replace(/<!--[\s\S]*?-->/g, '');
        if (t.includes('<')) t = htmlToLines(t);
    }
    t = t.replace(/\S{400,}/g, '');
    return t.replace(/\n{3,}/g, '\n\n').trim();
}

// v2.7.9 "요약할 본문 범위". Some presets wrap the story in a tag (<content>, <正文>) and add
// option menus, panels or notes around it. The user can name the tags that hold the story
// (only those parts are summarized) and the tags to leave out. Summaries and the summary
// review only; recall, injection and the chat itself are unchanged. Tag names are matched as
// plain text, case ignored, never as a regex.
const BODY_TAG_NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_:-]{0,39}$/u;

function parseTagList(value) {
    const names = [];
    for (const part of String(value ?? '').split(/[\s,，、;]+/)) {
        const name = part.replace(/^<\/?/, '').replace(/\/?>$/, '').trim().toLowerCase();
        if (BODY_TAG_NAME.test(name) && !names.includes(name)) names.push(name);
        if (names.length >= 10) break;
    }
    return names;
}

function summaryBodyRules() {
    const s = getSettings();
    const only = parseTagList(s.summaryOnlyTags);
    const skip = parseTagList(s.summarySkipTags);
    if (!only.length && !skip.length) return null;
    return { only, skip, key: `${only.join(',')}|${skip.join(',')}` };
}

// The text inside every <tag …>…</tag> of the given names, in order. A tag left open runs to
// the end of the message. found = false when none of the tags is in the text.
function keepInsideBlocks(text, names) {
    const low = text.toLowerCase();
    const ends = (i) => i >= low.length || /[\s>/]/.test(low[i]);
    const find = (needle, from) => {
        for (let i = low.indexOf(needle, from); i !== -1; i = low.indexOf(needle, i + 1)) {
            if (ends(i + needle.length)) return i;
        }
        return -1;
    };
    const parts = [];
    let pos = 0;
    for (;;) {
        let best = -1;
        let name = '';
        for (const n of names) {
            const a = find(`<${n}`, pos);
            if (a !== -1 && (best === -1 || a < best)) { best = a; name = n; }
        }
        if (best === -1) break;
        const gt = low.indexOf('>', best);
        if (gt === -1) break;
        const start = gt + 1;
        const b = find(`</${name}`, start);
        if (b === -1) { parts.push(text.slice(start)); pos = text.length; break; }
        parts.push(text.slice(start, b));
        const close = low.indexOf('>', b);
        pos = close === -1 ? text.length : close + 1;
    }
    return { found: parts.length > 0, text: parts.join('\n') };
}

function applySummaryBody(text, rules) {
    let t = String(text ?? '');
    if (!rules) return t;
    for (const n of rules.skip) t = removeBlocks(t, n);
    if (rules.only.length) {
        const kept = keepInsideBlocks(t, rules.only);
        if (kept.found) t = kept.text;
    }
    return t;
}

// v2.7.1 "추론 태그 안 내용도 요약에 넣기" (off by default). Some presets plan each reply inside a
// reasoning block (<thinking>…</thinking>) with the date, outfit, place and what a character feels
// or wants. With the option on, summaries (and only summaries) get the text between the user's
// own start and end tags as a separate note instead of losing it. The tags are matched as plain
// text, case ignored, never as a regex. Recall, injection and status bars still drop reasoning.
const THOUGHT_MARK = '(reasoning note, not shown in the story:';
const THOUGHT_MAX_CHARS = 1500;
const THOUGHT_LINE_CACHE = new WeakMap();

function thoughtTags() {
    const s = getSettings();
    if (!s.summaryThoughts) return null;
    const open = String(s.thoughtOpen ?? '').trim();
    const close = String(s.thoughtClose ?? '').trim();
    if (!open || !close || open.length > 40 || close.length > 40) return null;
    return { open, close };
}

// Splits text into the part outside the tags and the parts inside. A closing tag with no opening
// tag before it ends a block whose opening tag was in a prefill. A block that is never closed is
// left as it is, so it is handled exactly as with the option off.
function splitThoughts(text, open, close) {
    const low = text.toLowerCase();
    const o = open.toLowerCase();
    const c = close.toLowerCase();
    const inner = [];
    let out = '';
    let pos = 0;
    const firstOpen = low.indexOf(o);
    const firstClose = low.indexOf(c);
    if (firstClose !== -1 && (firstOpen === -1 || firstClose < firstOpen)) {
        inner.push(text.slice(0, firstClose));
        pos = firstClose + c.length;
    }
    for (;;) {
        const a = low.indexOf(o, pos);
        if (a === -1) break;
        const b = low.indexOf(c, a + o.length);
        if (b === -1) break;
        out += text.slice(pos, a);
        inner.push(text.slice(a + o.length, b));
        pos = b + c.length;
    }
    return { rest: out + text.slice(pos), inner };
}

// Reasoning SillyTavern's auto-parse moved out of the message, if its tags are the user's tags.
// The model's own reasoning (Gemini, Claude thinking) is never used.
function parsedReasoning(msg, tags) {
    const r = msg?.extra?.reasoning;
    if (typeof r !== 'string' || !r.trim() || msg.extra.reasoning_type !== 'parsed') return '';
    const pr = ctx().powerUserSettings?.reasoning;
    const same = (a, b) => String(a ?? '').trim().toLowerCase() === b.toLowerCase();
    return pr && same(pr.prefix, tags.open) && same(pr.suffix, tags.close) ? r : '';
}

function thoughtLineText(msg, tags, body = null) {
    const strip = getSettings().stripHtml;
    const parsed = parsedReasoning(msg, tags);
    const key = `${strip}\u0000${tags.open}\u0000${tags.close}\u0000${parsed}\u0000${body?.key ?? ''}`;
    const hit = THOUGHT_LINE_CACHE.get(msg);
    if (hit && hit.mes === msg.mes && hit.key === key) return hit.text;
    const split = splitThoughts(String(msg.mes ?? ''), tags.open, tags.close);
    const inner = split.inner;
    const rest = body ? applySummaryBody(split.rest, body) : split.rest;
    if (parsed) inner.unshift(parsed);
    let note = inner.map(x => stripMessage(x).replace(/\s+/g, ' ').trim()).filter(Boolean).join(' / ');
    if (note.length > THOUGHT_MAX_CHARS) note = `${note.slice(0, THOUGHT_MAX_CHARS)}…`;
    let text = stripMessage(rest);
    if (note) text = `${text}${text ? '\n' : ''}${THOUGHT_MARK} ${note})`;
    THOUGHT_LINE_CACHE.set(msg, { mes: msg.mes, key, text });
    return text;
}

// ---------------------------------------------------------------- status bar
// Many presets end (or start) every reply with a status bar such as
// "[ 🌙 오후 8:15 · 1943년 12월 9일 (목) · 도서관 → 병동 · ❄️ 눈발, -1°C ]" or a few labelled
// lines ("📅 날짜: … / 📍 장소: …"). It is read straight from the messages, without a model call:
// the latest one is shown to the AI so time and place carry on, and the in-story time of each
// summary comes from the status bars of the messages it covers.
const STATUS_MODES = {
    auto: '자동으로 찾기',
    custom: '직접 정한 모양으로 찾기',
    off: '쓰지 않기',
};
const SB_CLOCK = /\d{1,2}\s*:\s*\d{2}|(?:오전|오후|새벽|아침|점심|낮|저녁|밤|심야|자정|정오)\s*\d{1,2}\s*시|\d{1,2}\s*시\s*\d{1,2}\s*분|\b\d{1,2}\s*(?:am|pm|a\.m\.|p\.m\.)(?![a-z])|\b(?:am|pm)\s*\d{1,2}\b/i;
const SB_DATE = /\d{1,4}\s*년|\d{1,2}\s*월\s*\d{1,2}\s*일|\b\d{4}[-./]\d{1,2}[-./]\d{1,2}\b|[(（]\s*[월화수목금토일]\s*[)）]|[월화수목금토일]요일|\d+\s*일\s*차|\bday\s*\d+\b|\bD\s*[+-]\s*\d+\b|\b(?:mon|tue|wed|thu|fri|sat|sun)(?:day)?\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|[春夏秋冬]|(?:봄|여름|가을|겨울)(?:\s|$|,)/i;
const SB_WEATHER = /[☀🌤⛅🌥☁🌦🌧⛈🌩🌨❄☃⛄🌫🌪🌬☔🌈]|-?\d+(?:\.\d+)?\s*(?:°\s*[CF]?|℃|℉)|영[하상]\s*\d+\s*도|맑음|흐림|구름\s*(?:많음|조금)|소나기|폭우|폭설|눈발|함박눈|진눈깨비|가랑비|이슬비|보슬비|장대비|안개|황사|미세먼지|강풍|무더위|폭염|한파|화창|\b(?:sunny|cloudy|rainy|raining|snowy|snowing|foggy|stormy|overcast|windy|drizzle)\b/iu;
const SB_PLACE = /→|->|⇒|➡|📍|🗺/;
const SB_LABEL = /^[\s>*_\-•·|]*(?:[\p{Extended_Pictographic}️‍]+\s*)?[*_]*\s*([^:：\n]{1,14}?)\s*[*_]*\s*[:：]\s*(.+)$/u;
const SB_LABEL_KIND = [
    [/^(날짜|일자|요일|일시|계절|연도|시대|date|day|season|era|year)$/i, 'date'],
    [/^(시간|시각|시간대|현재\s*시각|현재\s*시간|time|clock|phase)$/i, 'time'],
    [/^(장소|위치|현재\s*위치|현재\s*장소|location|place|where|seat)$/i, 'place'],
    [/^(날씨|기온|weather|temp|temperature)$/i, 'weather'],
];
const SB_EMOJI = /[\p{Extended_Pictographic}️‍]/gu;
const STATUS_CACHE = new WeakMap();
let statusCutoff = null;

// v2.8.24: names and dates are edited in fields that grow, but stay one line.
const oneLine = (t) => String(t ?? '').replace(/\s*\n\s*/g, ' ').trim();
// Browsers without field-sizing use this many lines instead of growing.
const growRows = (t) => Math.min(4, Math.max(1, Math.ceil(String(t || '').length / 26)));

// v2.8.13: shortens text at the end of a sentence (or a clause, or at least a word) instead of
// in the middle of one: a cut such as "Addresses Riko as '" lost the one word that mattered.
function clipAtBreak(text, max) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (t.length <= max) return t;
    const head = t.slice(0, max);
    const floor = Math.floor(max * 0.45);
    const at = (re) => {
        let best = -1;
        for (const m of head.matchAll(re)) if (m.index + m[0].length >= floor) best = m.index + m[0].length;
        return best;
    };
    const sentence = at(/[.!?。！？](?=\s|$)/g);
    if (sentence > 0) return head.slice(0, sentence).trim();
    const clause = at(/[;；,，、]\s/g);
    if (clause > 0) return `${head.slice(0, clause).replace(/[;；,，、]\s*$/, '').trim()}…`;
    const space = head.lastIndexOf(' ');
    return `${(space >= floor ? head.slice(0, space) : head).trim()}…`;
}

// Joins list items up to a length, dropping whole items instead of cutting one in half.
function joinUpTo(items, sep, max) {
    const out = [];
    let len = 0;
    for (const it of items) {
        if (!it) continue;
        const add = (out.length ? sep.length : 0) + it.length;
        if (len + add > max) {
            if (!out.length) out.push(clipAtBreak(it, max));
            break;
        }
        out.push(it);
        len += add;
    }
    return out.join(sep);
}

function sbClean(s) {
    return String(s || '').replace(SB_EMOJI, '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
}

function sbLabelKind(label) {
    const key = sbClean(label);
    for (const [re, kind] of SB_LABEL_KIND) if (re.test(key)) return kind;
    return '';
}

// Turns the parts of a one-line status bar into fields.
function statusFields(parts) {
    const f = { when: [], place: '', weather: [], extra: [] };
    const rest = [];
    for (const raw of parts) {
        const p = sbClean(raw);
        // An empty field ("retinue:") says nothing.
        if (!p || /^[^:：]{1,14}[:：]$/.test(p)) continue;
        const label = p.match(/^([^:：]{1,14})\s*[:：]\s*(.+)$/);
        const kind = label ? sbLabelKind(label[1]) : '';
        const value = label && kind ? label[2].trim() : p;
        // "☀️ 오전 7:30" is a time with a sun icon; only weather words or a temperature make it weather.
        if (kind === 'date' || kind === 'time' || (!kind && (SB_DATE.test(p) || SB_CLOCK.test(p)) && !SB_WEATHER.test(p))) f.when.push(value);
        else if (kind === 'place' || (!kind && SB_PLACE.test(raw))) f.place = f.place ? `${f.place}, ${value}` : value;
        else if (kind === 'weather' || (!kind && SB_WEATHER.test(raw))) f.weather.push(value);
        else rest.push(value);
    }
    // A bar without an arrow usually still names the place: the first plain words without numbers.
    if (!f.place) {
        const i = rest.findIndex(p => p.length <= 40 && !/\d/.test(p));
        if (i >= 0) f.place = rest.splice(i, 1)[0];
    }
    f.extra = rest.slice(0, 8);
    return {
        when: joinUpTo(f.when, ' ', 80),
        place: clipAtBreak(f.place.replace(/\s*(?:->|⇒|➡)\s*/g, ' → '), 80),
        weather: joinUpTo(f.weather, ', ', 60),
        extra: joinUpTo(f.extra, ' · ', 160),
    };
}

function splitStatusLine(inner) {
    return inner.split(/\s*[·•|｜∙ㆍ◆◇]\s*|\s+\/\s+/).map(p => p.trim()).filter(Boolean);
}

// One line that looks like a status bar, or null.
function statusFromLine(line) {
    let t = line.trim().replace(/^(?:>\s*)+/, '').replace(/^[*_`#\s]+|[*_`\s]+$/g, '');
    if (t.length < 8 || t.length > 320) return null;
    if (/^["“”'‘’「]/.test(t) && !/^「[^」]*[·|]/.test(t)) return null;
    const wrap = t.match(/^[[【〔「『〈(（<]\s*([\s\S]+?)\s*[\]】〕」』〉)）>]$/);
    const inner = wrap ? wrap[1] : t;
    const parts = splitStatusLine(inner);
    if (parts.length < 2) return null;
    const has = { clock: false, date: false, weather: false, place: false };
    for (const p of parts) {
        if (SB_CLOCK.test(p)) has.clock = true;
        if (SB_DATE.test(p)) has.date = true;
        if (SB_WEATHER.test(p)) has.weather = true;
        if (SB_PLACE.test(p)) has.place = true;
    }
    const score = Object.values(has).filter(Boolean).length;
    if (!has.clock && !has.date) return null;
    if (!(wrap ? score >= 2 : score >= 3 && parts.length >= 3)) return null;
    // Story prose with a middle dot is long and has sentence endings; a bar is short fields.
    // A bracketed bar may end in one longer free-text field (a tip or a quip).
    if (parts.some((p, k) => p.length > (wrap && k === parts.length - 1 ? 160 : 60)) || /[.!?。]\s*$/.test(inner) && !wrap) return null;
    return { raw: line.trim(), ...statusFields(parts) };
}

// Consecutive "label: value" lines (📅 날짜: … / ⏰ 시간: … / 📍 장소: …) with at least two known labels.
function statusFromLabels(lines, start) {
    const run = [];
    const kinds = new Set();
    let i = start;
    for (; i < lines.length && run.length < 12; i++) {
        const l = lines[i].trim();
        if (!l) break;
        const m = l.match(SB_LABEL);
        if (!m || m[2].length > 120) break;
        run.push(l);
        const kind = sbLabelKind(m[1]);
        if (kind) kinds.add(kind);
    }
    if (kinds.size < 2 || !(kinds.has('date') || kinds.has('time'))) return null;
    return { end: i, bar: { raw: run.join('\n'), ...statusFields(run.map(l => sbClean(l).replace(/^[>*_\-•·|\s]+/, ''))) } };
}

function statusRegex() {
    const s = getSettings();
    if (s.statusMode !== 'custom' || !String(s.statusPattern || '').trim()) return null;
    try {
        return new RegExp(s.statusPattern, 'gim');
    } catch {
        return null;
    }
}

// ---- 이 채팅에 고정한 상태창 모양 (v2.2.0)
// "상태창 자동 인식" looks at this chat's replies, finds the shapes that come back in many of them
// (a custom tag, a <details> box, a code block, a bracketed line, labelled lines, lines between
// rules) and offers each as a pattern. The one the user picks is kept in this chat's metadata
// and wins over the global setting. It is matched against the reply as written (before HTML is
// stripped), because many status windows are tags that a regex script turns into a box.
const STATUS_PIN_KEY = 'lm_status_pin';

function statusPin() {
    const p = ctx().chatMetadata?.[STATUS_PIN_KEY];
    return p && typeof p.pattern === 'string' && p.pattern.trim() ? p : null;
}

function statusPinRegex() {
    const p = statusPin();
    if (!p) return null;
    try { return new RegExp(p.pattern, 'gim'); } catch { return null; }
}

function rawForStatus(text) {
    let t = String(text ?? '');
    if (t.includes(';base64,')) t = t.replace(/data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/gi, '');
    return removeBlocks(removeBlocks(t, 'think'), 'thinking');
}

function statusBodyText(body) {
    let t = String(body ?? '');
    if (/<[a-z!/]/i.test(t)) t = htmlToLines(removeBlocks(removeBlocks(t.replace(/<!--[\s\S]*?-->/g, ''), 'style'), 'script'));
    return t.replace(/^```[^\n]*\n?|```\s*$/g, '').replace(/\n{2,}/g, '\n').trim();
}

function barsFromRegex(text, re, { html = false } = {}) {
    const out = [];
    for (const m of String(text).matchAll(re)) {
        if (!m[0].trim()) continue;
        const body = html ? statusBodyText(m[1] ?? m[0]) : (m[1] ?? m[0]).trim();
        if (!body) continue;
        const lines = body.split('\n').map(l => l.trim()).filter(Boolean);
        const labelled = lines.length > 1 ? statusFromLabels(lines, 0) : null;
        const fields = labelled ? labelled.bar : statusFields(lines.length > 1 ? lines.flatMap(splitStatusLine) : splitStatusLine(body.replace(/^[[【〔「『〈(（]\s*|\s*[\]】〕」』〉)）]$/g, '')));
        out.push({ ...fields, raw: html ? body : m[0].trim() });
        if (out.length >= 6) break;
        if (!re.global) break;
    }
    return out;
}

const STATUS_PLAIN_TAGS = new Set('p br span div b i em strong u s small big font center hr a img ul ol li table thead tbody tr td th blockquote q code pre h1 h2 h3 h4 h5 h6 sup sub ruby rt rp mark del ins abbr cite kbd style script think thinking details summary section article header footer nav main figure figcaption audio video source iframe svg path g circle rect line polyline polygon text label input button select option textarea'.split(' '));
const reEsc = (t) => String(t).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const STATUS_BRACKETS = { '[': ']', '【': '】', '〔': '〕', '「': '」', '『': '』', '〈': '〉', '(': ')', '（': '）', '<': '>' };

// Shapes that come back in this chat's replies, most common first.
function detectStatusFormats({ limit = 60 } = {}) {
    const { chat } = ctx();
    const msgs = [];
    for (let i = chat.length - 1; i >= 0 && msgs.length < limit; i--) {
        const m = chat[i];
        if (!m || m.is_user || isQrMessage(m) || !m.mes) continue;
        msgs.push({ i, text: rawForStatus(m.mes) });
    }
    const cands = new Map();
    const add = (key, kind, label, pattern, i, body) => {
        let c = cands.get(key);
        if (!c) cands.set(key, c = { key, kind, label, pattern, hits: new Set(), sample: '', sampleAt: -1 });
        c.hits.add(i);
        if (i > c.sampleAt) { c.sampleAt = i; c.sample = body; }
    };
    for (const { i, text } of msgs) {
        // <status>…</status>, <상태창>…</상태창>
        for (const m of text.matchAll(/<([A-Za-z][\w:-]{0,40}|[가-힣][가-힣\w-]{0,20})(?:\s[^>]*)?>([\s\S]*?)<\/\1\s*>/g)) {
            const tag = m[1];
            if (STATUS_PLAIN_TAGS.has(tag.toLowerCase()) || !m[2].trim() || m[2].length > 6000) continue;
            add(`tag:${tag}`, 'tag', `<${tag}> 태그`, `<${reEsc(tag)}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${reEsc(tag)}\\s*>`, i, m[2]);
        }
        // <details><summary>상태창</summary>…</details>
        for (const m of text.matchAll(/<details[^>]*>\s*<summary[^>]*>([\s\S]{1,80}?)<\/summary>([\s\S]*?)<\/details>/gi)) {
            const title = statusBodyText(m[1]).replace(/\s+/g, ' ').trim();
            if (!title || !m[2].trim()) continue;
            add(`details:${title}`, 'details', `"${title}" 접는 상자`, `<details[^>]*>\\s*<summary[^>]*>[\\s\\S]{0,40}?${reEsc(m[1].trim())}[\\s\\S]{0,40}?<\\/summary>([\\s\\S]*?)<\\/details>`, i, m[2]);
        }
        // ```status … ```
        for (const m of text.matchAll(/```([\w가-힣-]*)[^\n]*\n([\s\S]*?)```/g)) {
            if (!m[2].trim() || m[2].length > 4000) continue;
            const lang = m[1];
            add(`fence:${lang}`, 'fence', lang ? `\`\`\`${lang} 코드 상자` : '코드 상자 (```)', lang ? `\`\`\`${reEsc(lang)}[^\\n]*\\n([\\s\\S]*?)\`\`\`` : '```[^\\n]*\\n([\\s\\S]*?)```', i, m[2]);
        }
        // Lines between two rules: ─── … ───
        for (const m of text.matchAll(/^[ \t]*([─━═=~*\-])\1{2,}[ \t]*\n([\s\S]{4,1500}?)\n[ \t]*\1{3,}[ \t]*$/gm)) {
            const ch = m[1];
            add(`rule:${ch}`, 'rule', `${ch.repeat(3)} 줄 사이`, `^[ \\t]*${reEsc(ch)}{3,}[ \\t]*\\n([\\s\\S]{4,1500}?)\\n[ \\t]*${reEsc(ch)}{3,}[ \\t]*$`, i, m[2]);
        }
        const lines = text.split('\n');
        for (let k = 0; k < lines.length; k++) {
            const line = lines[k].trim();
            // [ 오후 8:15 · 도서관 → 병동 ]
            const open = line[0];
            const close = STATUS_BRACKETS[open];
            if (close && line.endsWith(close) && line.length >= 10 && line.length <= 320 && !/^<\/?[a-z]/i.test(line)) {
                const inner = line.slice(1, -1);
                if (splitStatusLine(inner).length >= 2 || SB_CLOCK.test(inner) || SB_DATE.test(inner)) {
                    add(`line:${open}`, 'line', `${open} … ${close} 한 줄`, `^[ \\t>*_]*${reEsc(open)}([^\\n]+)${reEsc(close)}[ \\t*_]*$`, i, line);
                }
            }
            // 📅 날짜: … / 📍 장소: … (two or more labelled lines in a row)
            const lm = lines[k].match(SB_LABEL);
            if (lm && k + 1 < lines.length && SB_LABEL.test(lines[k + 1])) {
                const first = sbClean(lm[1]);
                if (!first || first.length > 12) continue;
                let e = k;
                while (e + 1 < lines.length && SB_LABEL.test(lines[e + 1]) && e - k < 14) e++;
                add(`labels:${first}`, 'labels', `"${first}:"로 시작하는 줄 묶음`, `^([^\\n]*?${reEsc(first)}[*_\\s]*[:：][^\\n]*(?:\\n[^\\n]*[:：][^\\n]*){1,14})`, i, lines.slice(k, e + 1).join('\n'));
                k = e;
            }
        }
    }
    const out = [];
    for (const c of cands.values()) {
        let re;
        try { re = new RegExp(c.pattern, 'gim'); } catch { continue; }
        const sampleMsg = chat[c.sampleAt];
        const bars = sampleMsg ? barsFromRegex(rawForStatus(sampleMsg.mes), re, { html: true }) : [];
        if (!bars.length) continue;
        const bar = bars[bars.length - 1];
        const fields = [bar.when, bar.place, bar.weather].filter(Boolean).length;
        // A shape seen once in a long chat is a one-off, not a status window.
        if (c.hits.size < Math.min(2, msgs.length)) continue;
        out.push({ ...c, count: c.hits.size, total: msgs.length, bar, fields, score: c.hits.size * 10 + fields * 6 + (c.kind === 'labels' || c.kind === 'line' ? 0 : 2) });
    }
    out.sort((a, b) => b.score - a.score);
    // One per kind of box first, so the list is not five versions of the same thing.
    return out.slice(0, 6).map(({ hits, ...c }) => c);
}

async function pinStatusFormat(cand) {
    const c = ctx();
    if (!c.chatMetadata) return;
    if (cand) c.chatMetadata[STATUS_PIN_KEY] = { pattern: cand.pattern, label: cand.label, at: Date.now() };
    else delete c.chatMetadata[STATUS_PIN_KEY];
    await (c.saveMetadata?.() ?? c.saveMetadataDebounced?.());
    const memory = getMemory(false);
    if (memory) delete memory.statusBar;
    latestStatus(memory);
    refreshInjection();
    updateStatus();
    renderStatusPinNote();
    logActivity('settings', cand ? `이 채팅의 상태창을 ${cand.label} 모양으로 고정했어요` : '이 채팅의 상태창 고정을 풀었어요');
}

function renderStatusPinNote() {
    const el = document.getElementById('lm_status_pin_note');
    if (!el) return;
    const pin = hasChat() ? statusPin() : null;
    el.innerHTML = pin ? `이 채팅은 상태창을 <b>${esc(pin.label || '직접 고른')}</b> 모양으로 고정했어요` : '이 채팅의 답변을 보고 상태창 모양을 찾아서, 고르면 그 모양으로 고정해요';
}

async function openStatusDetect() {
    const c = ctx();
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    if (getSettings().statusMode === 'off') return toastr.info('설정 → 챙길 것 → 상태창 기억이 꺼져 있어요. 켜고 다시 눌러 주세요.', APP_NAME);
    const wrap = document.createElement('div');
    let popup = null;
    const render = () => {
        const found = detectStatusFormats();
        const pin = statusPin();
        const autoCount = (() => {
            const { chat } = ctx();
            let n = 0, total = 0;
            for (let i = chat.length - 1; i >= 0 && total < 60; i--) {
                const m = chat[i];
                if (!m || m.is_user || isQrMessage(m) || !m.mes) continue;
                total++;
                try { if (findStatusBars(stripMessage(m.mes), { noPin: true }).length) n++; } catch { /* skip */ }
            }
            return { n, total };
        })();
        const fieldText = (bar) => [bar.when && `시간 ${bar.when}`, bar.place && `장소 ${bar.place}`, bar.weather && `날씨 ${bar.weather}`].filter(Boolean).join(' / ');
        const card = (f, k) => {
            const on = pin?.pattern === f.pattern;
            return `<div class="lm-sd-card${on ? ' lm-sd-on' : ''}">
  <div class="lm-sd-head"><b>${esc(f.label)}</b><span class="lm-sd-count">최근 답변 ${f.total}개 중 <b>${f.count}개</b></span></div>
  <pre class="lm-sd-sample">${esc(statusBodyText(f.sample).slice(0, 360))}</pre>
  <div class="lm-sd-foot"><span class="lm-hint">${fieldText(f.bar) ? `읽은 값: ${esc(fieldText(f.bar))}` : '시간·장소는 못 읽었지만 내용은 그대로 AI에게 알려 줘요'}</span>
  ${on ? `<span class="lm-chip lm-chip-on">${icon('check')}고정됨</span>` : `<button type="button" class="menu_button lm-btn lm-btn-primary lm-sd-pin" data-k="${k}">이걸로 고정</button>`}</div>
</div>`;
        };
        wrap.innerHTML = `<div class="lm-root lm-manager lm-status-detect"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>상태창 자동 인식</h3></div>
  <p class="lm-hint lm-pane-intro">이 채팅의 최근 답변에서 되풀이되는 상태창 모양을 찾았어요. 맞는 것을 고르면 <b>이 채팅에서는 그 모양으로만</b> 상태창을 읽어요. 다른 채팅에는 영향이 없어요.</p>
  ${pin ? `<div class="lm-sd-pinned">${icon('check')}<span>지금 고정: <b>${esc(pin.label || '직접 고른 모양')}</b></span><button type="button" class="lm-link-btn" id="lm_sd_unpin">고정 풀고 자동으로</button></div>` : `<div class="lm-sd-pinned lm-sd-auto"><span>지금은 자동으로 찾는 중 · 최근 답변 ${autoCount.total}개 중 ${autoCount.n}개에서 찾았어요</span></div>`}
  ${found.length ? `<div class="lm-sd-list">${found.map(card).join('')}</div>` : `<div class="lm-empty">되풀이되는 상태창 모양을 찾지 못했어요. 답변이 몇 개 더 쌓인 뒤 다시 눌러 보세요. 모양이 특이하면 설정의 '직접 정한 모양 (정규식)'에 적을 수 있어요.</div>`}
</div>`;
        applyThemeMode(wrap.firstElementChild);
        wrap.querySelectorAll('.lm-sd-pin').forEach(btn => btn.addEventListener('click', async () => {
            const f = found[Number(btn.dataset.k)];
            await pinStatusFormat(f);
            toastr.success(`이 채팅의 상태창을 ${f.label} 모양으로 고정했어요.`, APP_NAME);
            render();
        }));
        wrap.querySelector('#lm_sd_unpin')?.addEventListener('click', async () => {
            await pinStatusFormat(null);
            toastr.info('고정을 풀었어요. 다시 자동으로 찾아요.', APP_NAME);
            render();
        });
    };
    render();
    popup = new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, allowVerticalScrolling: true, leftAlign: true });
    await popup.show();
}

// All status bars in a message text, in order. raw is the message as written, for a pinned shape.
function findStatusBars(text, { raw = null, noPin = false } = {}) {
    const s = getSettings();
    if (s.statusMode === 'off' || !text) return [];
    const pinRe = noPin ? null : statusPinRegex();
    if (pinRe) return barsFromRegex(rawForStatus(raw ?? text), pinRe, { html: true });
    const re = statusRegex();
    if (re) {
        const out = [];
        // v2.8.27: a pattern written with tags cannot match the text after its tags were removed.
        if (raw && raw !== text && re.source.includes('<') && !String(text).match(re)) return barsFromRegex(rawForStatus(raw), re, { html: true });
        for (const m of String(text).matchAll(re)) {
            if (!m[0].trim()) continue;
            const body = (m[1] ?? m[0]).trim();
            const lines = body.split('\n').map(l => l.trim()).filter(Boolean);
            const labelled = lines.length > 1 ? statusFromLabels(lines, 0) : null;
            const fields = labelled ? labelled.bar : statusFields(splitStatusLine(body.replace(/^[[【〔「『〈(（]\s*|\s*[\]】〕」』〉)）]$/g, '')));
            out.push({ ...fields, raw: m[0].trim() });
            if (out.length >= 6) break;
        }
        return out;
    }
    const lines = String(text).split('\n');
    const out = [];
    for (let i = 0; i < lines.length && out.length < 6; i++) {
        const bar = statusFromLine(lines[i]);
        if (bar) { out.push(bar); continue; }
        if (SB_LABEL.test(lines[i])) {
            const hit = statusFromLabels(lines, i);
            if (hit) { out.push(hit.bar); i = hit.end - 1; }
        }
    }
    return out;
}

function statusSettingsKey() {
    const s = getSettings();
    return `${s.statusMode}|${s.statusMode === 'custom' ? s.statusPattern : ''}|${s.stripHtml}|${statusPin()?.pattern || ''}`;
}

// Status bars of one chat message, cached per message text.
function messageStatusBars(msg) {
    if (!msg || msg.is_user || isQrMessage(msg) || getSettings().statusMode === 'off') return [];
    const key = statusSettingsKey();
    let hit = STATUS_CACHE.get(msg);
    if (!hit || hit.mes !== msg.mes || hit.key !== key) {
        let bars = [];
        try { bars = findStatusBars(stripMessage(msg.mes), { raw: msg.mes }); } catch (err) { console.warn(LOG_PREFIX, 'status bar read failed', err); }
        hit = { mes: msg.mes, key, bars };
        STATUS_CACHE.set(msg, hit);
    }
    return hit.bars;
}

// The newest status bar in the chat (hidden messages count too), or the last one remembered.
function latestStatus(memory = getMemory(false), before = null) {
    if (getSettings().statusMode === 'off') return null;
    const { chat } = ctx();
    const end = Math.min(chat.length, before ?? chat.length) - 1;
    for (let i = end; i >= 0 && i > end - 300; i--) {
        const bars = messageStatusBars(chat[i]);
        if (bars.length) {
            const bar = { at: i, ...bars[bars.length - 1] };
            if (memory && before === null && (memory.statusBar?.at !== bar.at || memory.statusBar?.raw !== bar.raw)) memory.statusBar = bar;
            return bar;
        }
    }
    // Remembered from before the part just looked through. One from inside it was in a message
    // that has since been deleted, swiped away or edited (v2.8.27).
    return before === null && memory?.statusBar?.raw && memory.statusBar.at <= end - 300 ? memory.statusBar : null;
}

function statusOneLine(bar) {
    if (!bar) return '';
    if (!bar.raw.includes('\n') && bar.raw.length <= 220) return bar.raw;
    return joinUpTo([bar.when, bar.place, bar.weather, bar.extra], ' · ', 260);
}

// v2.8.26: "◆era: …◆phase: …◆role: …" is a status bar written as marked fields.
const FIELD_MARK = '[◆◇■□▪▫●○◎▶▷]';
const FIELD_RE = new RegExp(`${FIELD_MARK}\\s*[^:：\\n◆◇■□▪▫●○◎▶▷]{1,14}[:：]`, 'g');
const FIELD_START = new RegExp(`^[\\s>*_\\[【(（]*${FIELD_MARK}\\s*[^:：\\n◆◇■□▪▫●○◎▶▷]{1,14}[:：]`);

// A model sometimes copies the whole bar into a time label, where it was cut at 80 characters.
// Only the fields that say when are kept; an ordinary label is returned as it is.
function cleanWhen(when) {
    const w = String(when || '');
    if ((w.match(FIELD_RE) || []).length < 2) return w;
    const groups = [new Map()];
    for (const part of w.split(new RegExp(FIELD_MARK))) {
        const m = part.trim().match(/^([^:：]{1,14})\s*[:：]\s*(.*)$/s);
        if (!m) continue;
        const label = normName(m[1]);
        // The same field again: the second half of "first bar ~ last bar".
        if (groups[groups.length - 1].has(label)) groups.push(new Map());
        groups[groups.length - 1].set(label, ['date', 'time'].includes(sbLabelKind(m[1])) ? m[2].replace(/\s*~\s*$/, '').trim() : '');
    }
    const texts = groups.map(g => [...g.values()].filter(Boolean).join(' ')).filter(Boolean);
    return clipAtBreak(texts.length ? joinWhen(texts[0], texts[texts.length - 1]) : '', 80);
}

// Text without status bars written as marked fields (three or more in a row, on one line or one
// per line). A single "◆ Bread: two loaves" is an ordinary list line and stays.
function dropFieldBars(text) {
    const t = String(text || '');
    if ((t.match(FIELD_RE) || []).length < 3) return t;
    const out = [];
    let run = [];
    let fields = 0;
    const flush = () => {
        if (fields < 3) out.push(...run);
        run = [];
        fields = 0;
    };
    for (const line of t.split('\n')) {
        if (FIELD_START.test(line)) {
            run.push(line);
            fields += line.match(FIELD_RE).length;
        } else if (run.length && !line.trim()) run.push(line);
        else { flush(); out.push(line); }
    }
    flush();
    return out.join('\n').trim();
}

// In-story time covered by a set of messages, read from their status bars.
function statusSpan(indices) {
    if (getSettings().statusMode === 'off' || !getSettings().statusWhen) return '';
    const { chat } = ctx();
    const whens = [];
    for (const i of indices || []) {
        for (const bar of messageStatusBars(chat[i])) if (bar.when) whens.push(bar.when);
    }
    if (!whens.length) return '';
    const first = whens[0];
    const last = whens[whens.length - 1];
    if (first === last) return clipAtBreak(first, 80);
    const span = `${first} ~ ${last}`;
    if (span.length <= 80) return span;
    // Too long: keep the dates and drop the clock times.
    const dateOnly = (w) => w.replace(SB_CLOCK, '').replace(/\s+/g, ' ').trim() || w;
    const a = dateOnly(first);
    const b = dateOnly(last);
    return clipAtBreak(a === b ? a : `${a} ~ ${b}`, 80);
}

// Status bars of every story message, oldest first, with repeats folded together.
function statusHistory() {
    const { chat } = ctx();
    const rows = [];
    for (let i = 0; i < chat.length; i++) {
        const bars = messageStatusBars(chat[i]);
        if (!bars.length) continue;
        const bar = bars[bars.length - 1];
        const prev = rows[rows.length - 1];
        if (prev && prev.when === bar.when && prev.place === bar.place && prev.weather === bar.weather) { prev.to = i; continue; }
        rows.push({ at: i, to: i, ...bar });
    }
    return rows;
}

// Quick Reply scripts post their results with slash commands: /comment (a note, type 'comment'),
// /sys (narrator) and /sendas. SillyTavern marks all of these with extra.model 'slash command'.
// Comments are never story; the other two can be either, so that is the user's choice.
const QR_MODES = {
    aside: '코멘트와 번외편만 빼기',
    all: 'QR·슬래시 명령으로 넣은 메시지 전부 빼기',
    keep: '빼지 않기',
};

// Many QRs "pause the role-play" and generate a side piece (a quiz, a what-if,
// an interview) that is posted as the character with /sendas, or sent with /send and
// answered with /trigger. Those are not part of the story. They are recognised by the
// instruction that produced them and tagged extra.lm_qr = 'aside' ('story' for QRs that just
// move the scene along, like "skip ahead").
const ASIDE_RE = /\b(pause|stop|halt|suspend|interrupt)\b[^.\n]{0,40}\b(role-?play|rp|scenario|story|roleplay)\b|\bpause\s+rp\b|set aside all prior prompts|(롤플|역할극|RP)[^\n]{0,12}(멈|중단|정지|잠깐)/i;

function isQrMessage(msg) {
    const extra = msg?.extra;
    if (!extra) return false;
    const mode = getSettings().qrMessages === 'comment' ? 'aside' : (getSettings().qrMessages || 'aside');
    if (mode === 'keep') return false;
    if (extra.type === 'comment' || extra.lm_qr === 'aside') return true;
    return mode === 'all' && (extra.type === 'narrator' || extra.model === 'slash command');
}

let lastQuietPrompt = null;
// Background work that calls the model (answer check, auto compress) can make the user's reply
// wait when the API or proxy handles one request at a time. When a reply starts, that work steps
// aside. Auto compress gives way at most 3 times in a row so it still finishes in a busy chat.
let compressIsAuto = false;
let compressYielded = false;
let autoYields = 0;
let slowHintShown = false;
function onGenerationStarted(type, params, dryRun) {
    if (type === 'quiet' && params?.quiet_prompt) lastQuietPrompt = { text: String(params.quiet_prompt), at: Date.now() };
    if (dryRun || type === 'quiet' || !getSettings().yieldToReply) return;
    const stopped = [];
    if (turnBusy && turnController && !turnController.signal.aborted) {
        turnController.abort();
        stopped.push('답변 점검');
    }
    if (busy && compressIsAuto && abortController && !abortController.signal.aborted && autoYields < 3) {
        autoYields++;
        compressYielded = true;
        abortController.abort();
        stopped.push('자동 압축');
    }
    if (stopped.length && !slowHintShown) {
        slowHintShown = true;
        // Without a profile the request goes through SillyTavern's own connection, which can't be
        // cancelled: the elephant stops waiting, but the API still works on it next to the reply.
        const noProfile = stopped.includes('자동 압축') && !taskProfile('compress');
        toastr.info(`새 답변을 먼저 받으려고 코끼리의 ${stopped.join('·')}을(를) 잠시 멈췄어요. 같은 API로 동시에 요청하면 답이 늦어질 수 있어서예요.${noProfile ? " 다만 요약 모델이 '현재 연결 사용'이면 이미 보낸 요청은 API 쪽에서 끝까지 돌아서 답변이 조금 느릴 수 있어요. 설정 → 요약 → 요약 모델을 연결 프로필로 정하면 바로 끊겨요." : ''} 설정 → 자동 → '답변 생성 중엔 양보하기'에서 바꿀 수 있어요.`, APP_NAME, { timeOut: noProfile ? 14000 : 9000 });
    }
}

function previousUserMessage(id) {
    const { chat } = ctx();
    for (let i = id - 1; i >= 0 && i >= id - 3; i--) {
        if (chat[i]?.is_user) return { msg: chat[i], i };
    }
    return null;
}

// Tags a new message as a QR side piece or a story continuation. Returns true if it is a side piece.
function tagQrMessage(id, type) {
    const msg = ctx().chat[id];
    if (!msg || msg.is_user) return false;
    msg.extra = msg.extra || {};
    if (msg.extra.lm_qr) return msg.extra.lm_qr === 'aside';
    let tag = '';
    if (msg.extra.model === 'slash command' && type === 'command') {
        const recent = lastQuietPrompt && Date.now() - lastQuietPrompt.at < 30 * 60 * 1000 ? lastQuietPrompt : null;
        if (recent) tag = ASIDE_RE.test(recent.text) ? 'aside' : 'story';
        lastQuietPrompt = null;
    } else {
        // "/send <System> Pause the RP ..." then "/trigger": the user line itself is the instruction.
        const prev = previousUserMessage(id);
        if (prev && ASIDE_RE.test(String(prev.msg.mes || '')) && /<\s*system\s*>|\[system|\(ooc|ooc:/i.test(String(prev.msg.mes || ''))) {
            tag = 'aside';
            prev.msg.extra = prev.msg.extra || {};
            prev.msg.extra.lm_qr = 'aside';
        }
    }
    if (!tag) return false;
    msg.extra.lm_qr = tag;
    setTimeout(() => { persistChat().catch(() => {}); }, 400);
    if (tag === 'aside') logActivity('check', `#${id}은 롤플을 멈추고 만든 QR 번외편이라 기억에 넣지 않아요`);
    return tag === 'aside';
}

// Lets users sort QR messages that were posted before tagging existed.
async function openQrSorter() {
    const c = ctx();
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const chatId = chatMark();
    const rows = [];
    c.chat.forEach((m, i) => {
        if (!m || m.extra?.type === 'comment') return;
        const fromCommand = m.extra?.model === 'slash command';
        const userAside = m.is_user && ASIDE_RE.test(String(m.mes || ''));
        if (!fromCommand && !userAside && !m.extra?.lm_qr) return;
        const guess = m.extra?.lm_qr || 'aside';
        rows.push({ i, m, guess, known: !!m.extra?.lm_qr });
    });
    if (!rows.length) return toastr.info('이 채팅에는 QR·슬래시 명령으로 넣은 메시지가 없어요.', APP_NAME);
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="lm-root lm-manager lm-qrsort"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>QR 메시지 분류</h3></div>
  <p class="lm-hint lm-pane-intro">QR이나 슬래시 명령으로 들어온 메시지예요. 롤플을 멈추고 만든 번외편(퀴즈, 만약에 시뮬레이션, 인터뷰 같은 것)은 <b>번외편</b>, 이야기를 이어 가는 것은 <b>이야기</b>로 두세요. 번외편은 요약·회상·답변 점검에서 빠져요. 이미 요약에 들어간 번외편은 그 기억에 '다시 요약' 표시가 붙어요.</p>
  ${(() => { const n = storyQrGaps().length; return n ? `<p class="lm-hint lm-qrsort-gap">${icon('alert')} 이미 요약한 구간 안에 <b>이야기</b>인데 기억에 안 들어간 메시지가 ${n}개 있어요. 저장하면 그 자리에 에피소드로 끼워 넣을지 물어봐요.</p>` : ''; })()}
  <div class="lm-qrsort-list">${rows.map(r => `
    <div class="lm-qrsort-row" data-i="${r.i}">
      <div class="lm-qrsort-text"><b>#${r.i} ${esc(r.m.name || '')}</b>${r.known ? '' : '<em>추정</em>'}<span>${esc(stripMessage(r.m.mes).replace(/\s+/g, ' ').slice(0, 120))}</span></div>
      <select class="text_pole lm-select"><option value="aside" ${r.guess === 'aside' ? 'selected' : ''}>번외편</option><option value="story" ${r.guess === 'story' ? 'selected' : ''}>이야기</option></select>
    </div>`).join('')}</div></div>`;
    applyThemeMode(wrap.firstElementChild);
    const result = await new c.Popup(wrap, c.POPUP_TYPE.CONFIRM, '', { okButton: '저장', cancelButton: '취소', wide: true, allowVerticalScrolling: true, leftAlign: true }).show();
    if (result !== c.POPUP_RESULT.AFFIRMATIVE || blockedAfterAsk(chatId)) return;
    const memory = getMemory(false);
    let asides = 0;
    let stale = 0;
    wrap.querySelectorAll('.lm-qrsort-row').forEach(row => {
        // v2.8.32: by message, not by number: numbers move when something is deleted meanwhile.
        const m = rows.find(r => r.i === Number(row.dataset.i))?.m;
        if (!m || !ctx().chat.includes(m)) return;
        const value = row.querySelector('select').value;
        const before = m.extra?.lm_qr;
        m.extra = m.extra || {};
        m.extra.lm_qr = value;
        if (value === 'aside') asides++;
        if (value === 'aside' && before !== 'aside' && memory && m.extra.lm_owner) {
            const node = memory.timeline.find(n => n.id === m.extra.lm_owner);
            if (node && !node.stale) { node.stale = true; stale++; }
        }
    });
    await persistChat();
    updateStatus();
    toastr.success(`번외편 ${asides}개를 기억에서 뺐어요.${stale ? ` 이미 요약된 기억 ${stale}개에 '다시 요약' 표시를 했어요.` : ''}`, APP_NAME);
    // Story messages left behind inside ranges that were already compressed: offer to fold them in.
    const left = storyQrGaps();
    if (left.length) await runAbsorbStoryQrs(left);
}

// Messages marked 이야기 that sit inside an already-compressed range but never made it into
// memory: they were skipped as a QR side-story when that range was compressed, so they are
// neither summarized nor hidden, and compress (which only moves forward) will never reach them.
function storyQrGaps(memory = getMemory(false)) {
    if (!memory || !hasChat()) return [];
    const cursor = Number.isFinite(memory.cursor) ? memory.cursor : -1;
    const out = [];
    ctx().chat.forEach((m, i) => {
        if (i > cursor || !m || m.extra?.lm_qr !== 'story') return;
        if (m.is_system || m.extra?.lm_hidden) return;
        if (!isSummarizable(m) || !String(m.mes ?? '').trim()) return;
        out.push(i);
    });
    return out;
}

// Runs of nearby indices (only hidden / side-story messages between them) become one batch each.
function groupStoryGaps(indices) {
    const { chat } = ctx();
    const groups = [];
    for (const i of [...indices].sort((a, b) => a - b)) {
        const g = groups[groups.length - 1];
        const between = g ? chat.slice(g[g.length - 1] + 1, i) : [];
        if (g && between.every(m => m?.is_system || m?.extra?.lm_hidden || m?.extra?.lm_qr === 'aside')) g.push(i);
        else groups.push([i]);
    }
    return groups;
}

// Summarize each run into its own small episode, slot it into the timeline where it happened,
// and hide the originals. Ledger and foreshadowing updates are skipped on purpose: they describe
// a past moment and would overwrite what is true now.
async function runAbsorbStoryQrs(indices = storyQrGaps(), { ask = true } = {}) {
    if (busy) return toastr.warning('이미 작업 중입니다.');
    const memory = getMemory(false);
    if (!memory || !indices.length) return toastr.info('요약 구간 안에 빠져 있는 이야기 메시지가 없어요.', APP_NAME);
    const s = getSettings();
    const chatId = chatMark();
    const groups = groupStoryGaps(indices);
    if (ask) {
        const ok = await lmConfirm('이야기로 바꾼 메시지 넣기',
            `이미 요약한 구간 안에 이야기로 바꾼 메시지가 ${indices.length}개 있어요 (#${indices.slice(0, 6).join(', #')}${indices.length > 6 ? ' …' : ''}). 압축이 지나간 자리라 그냥 두면 요약되지 않고 AI에게 원문 그대로 계속 보내져요.<br><br>지금 ${groups.length}번 요약해서 그 자리에 에피소드로 끼워 넣고, 원본은 AI에게서 숨길까요? 주변 기억은 그대로 둬요.`);
        if (!ok) { toastr.info('나중에 설정 → 챙길 것 → QR 메시지 분류에서 저장하면 다시 물어봐요.', APP_NAME); return; }
        if (blockedAfterAsk(chatId)) return;
    }
    const { chat } = ctx();
    busy = true;
    abortController = new AbortController();
    setBusyUI(true);
    const mark = beginUndoGroup(memory);
    let added = 0;
    try {
        for (const group of groups) {
            if (abortController.signal.aborted || !stillSameChat(chatId)) break;
            const lines = group.map(i => messageLine(chat[i], i, { thoughts: true }));
            if (estTokens(lines.join('\n')) > s.batchTokens * 1.5) {
                toastr.warning(`#${group[0]}~#${group[group.length - 1]}은 한 번에 요약하기엔 길어서 건너뛰었어요. 설정의 "한 구간 최대 토큰"을 늘려 주세요.`, APP_NAME);
                continue;
            }
            const batch = { from: group[0], to: group[group.length - 1], lines, indices: group };
            setProgress(`이야기로 바꾼 메시지 요약 중 ${added + 1}/${groups.length} (#${batch.from}~#${batch.to})`);
            const { node, events, changes } = await summarizeBatch(memory, batch);
            if (!stillSameChat(chatId)) break;
            markStarredNode(node, batch);
            pushHistory(memory, `이야기로 바꾼 메시지 넣기 #${batch.from}-#${batch.to}`);
            const episodeId = newId();
            addEvents(memory, events, batch, episodeId);
            addShifts(memory, changes, batch, episodeId);
            const fresh = {
                id: episodeId, tier: 'episode', from: batch.from, to: batch.to,
                title: node.title, when: node.when || '', text: node.text,
                importance: node.importance, keywords: node.keywords,
                pinned: false, condensed: 0, includeHidden: false,
                stale: !!node.stale, starred: !!node.starred, review: node.review || null, verified: node.verified || false,
                msgCount: group.length,
            };
            // In story order: before the first memory that starts after it.
            const at = memory.timeline.findIndex(n => n.from > batch.from);
            if (at < 0) memory.timeline.push(fresh); else memory.timeline.splice(at, 0, fresh);
            tagMessages(group, episodeId);
            const toHide = group.filter(i => !chat[i]?.is_system);
            setHidden(toHide, true);
            for (const i of toHide) {
                memory.hiddenRanges = addRange(memory.hiddenRanges, i, i);
                chat[i].extra.lm_hidden = true;
            }
            added++;
        }
        if (added && stillSameChat(chatId)) {
            await persistChat();
            toastr.success(`이야기로 바꾼 메시지를 에피소드 ${added}개로 넣고 원본을 숨겼어요. 되돌리기 한 번으로 풀 수 있어요.`, APP_NAME);
            syncAfter();
        }
    } catch (err) {
        if (String(err?.message) === 'aborted') toastr.info('중지했습니다.');
        else reportError('이야기로 바꾼 메시지 넣기 실패', err);
    } finally {
        endUndoGroup(stillSameChat(chatId) ? getMemory(false) : null, mark, added ? `이야기로 바꾼 메시지 넣기 (${added}개)` : '');
        busy = false;
        abortController = null;
        setBusyUI(false);
        setProgress('');
        refreshInjection();
        updateStatus();
    }
}

// Fills the in-story time of existing summaries from the status bars of the messages they cover.
function fillWhenFromStatus(memory) {
    const { chat } = ctx();
    const owned = new Map();
    chat.forEach((m, i) => {
        const owner = m?.extra?.lm_owner;
        if (!owner) return;
        if (!owned.has(owner)) owned.set(owner, []);
        owned.get(owner).push(i);
    });
    let changed = 0;
    for (const node of memory.timeline) {
        if (node.from < 0) continue;
        let indices = owned.get(node.id);
        if (!indices?.length) {
            indices = [];
            for (let i = Math.max(0, node.from); i <= Math.min(chat.length - 1, node.to); i++) indices.push(i);
        }
        const span = statusSpan(indices);
        if (span && span !== node.when) { node.when = span; changed++; }
    }
    return changed;
}

async function openStatusHistory() {
    const c = ctx();
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const s = getSettings();
    if (s.statusMode === 'off') return toastr.info('설정 → 챙길 것 → 상태창 기억이 꺼져 있어요.', APP_NAME);
    if (s.statusMode === 'custom' && String(s.statusPattern || '').trim() && !statusRegex()) {
        return toastr.warning('직접 정한 상태창 모양(정규식)이 올바르지 않아요. 설정에서 고쳐 주세요.', APP_NAME);
    }
    const memory = getMemory(false);
    const rows = statusHistory();
    const latest = latestStatus(memory);
    const nodes = memory?.timeline.filter(n => n.from >= 0).length || 0;
    const wrap = document.createElement('div');
    const row = (r) => `
    <button type="button" class="lm-status-row" data-jump="${r.at}">
      <span class="lm-range">#${r.at}${r.to > r.at ? `~#${r.to}` : ''}</span>
      <span class="lm-status-when">${esc(r.when || '시간 없음')}</span>
      <span class="lm-status-place">${esc(r.place || '')}</span>
      ${r.weather ? `<span class="lm-status-weather">${esc(r.weather)}</span>` : ''}
    </button>`;
    wrap.innerHTML = `<div class="lm-root lm-manager lm-statuslog"><div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>상태창 기록</h3></div>
  <p class="lm-hint lm-pane-intro">답변에 붙은 상태창을 그대로 읽어서 모아 둔 거예요. 가장 최근 상태창은 AI에게 알려 줘서 시간·날짜·장소가 이어지게 하고, 요약할 때 에피소드의 작중 시간으로 써요. API는 쓰지 않아요.</p>
  <div class="lm-inline-action"><button type="button" class="lm-chipbtn" id="lm_status_detect">${icon('search')}<span>상태창 자동 인식</span></button><span class="lm-hint">${statusPin() ? `이 채팅은 상태창을 <b>${esc(statusPin().label || '직접 고른')}</b> 모양으로 고정했어요` : '잘못 읽거나 못 찾으면 눌러서 모양을 골라 고정해요'}</span></div>
  ${latest ? `<div class="lm-status-latest"><span class="lm-field-label">가장 최근 상태창 · #${latest.at}</span><pre>${esc(latest.raw)}</pre><span class="lm-hint">읽은 값: ${esc([latest.when && `시간 ${latest.when}`, latest.place && `장소 ${latest.place}`, latest.weather && `날씨 ${latest.weather}`].filter(Boolean).join(' / ') || '없음')}</span></div>` : `<div class="lm-empty">이 채팅에서 상태창을 찾지 못했어요. 위의 <b>상태창 자동 인식</b>을 눌러 보세요.</div>`}
  ${nodes && rows.length ? `<div class="lm-inline-action"><button type="button" class="lm-chipbtn" id="lm_status_fill">${icon('rotate')}<span>지난 요약의 작중 시간 채우기</span></button><span class="lm-hint">이미 만든 에피소드·챕터의 작중 시간을 상태창 기준으로 다시 적어요. 연표가 정확해져요</span></div>` : ''}
  ${rows.length ? `<div class="lm-status-list">${rows.slice(-300).reverse().map(row).join('')}</div>` : ''}
</div>`;
    applyThemeMode(wrap.firstElementChild);
    const popup = new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, allowVerticalScrolling: true, leftAlign: true });
    wrap.querySelectorAll('[data-jump]').forEach(btn => btn.addEventListener('click', async () => {
        await popup.completeCancelled();
        jumpToMessage(Number(btn.dataset.jump));
    }));
    wrap.querySelector('#lm_status_detect')?.addEventListener('click', async () => {
        await popup.completeCancelled();
        openStatusDetect();
    });
    wrap.querySelector('#lm_status_fill')?.addEventListener('click', async (e) => {
        const mem = getMemory(false);
        if (!mem) return;
        const before = JSON.stringify(mem.timeline.map(n => n.when || ''));
        pushHistory(mem, '작중 시간 채우기');
        const changed = fillWhenFromStatus(mem);
        if (!changed || JSON.stringify(mem.timeline.map(n => n.when || '')) === before) {
            mem.history.pop();
            toastr.info('바꿀 작중 시간이 없어요. 이미 상태창과 같거나, 요약한 메시지에 상태창이 없어요.', APP_NAME);
            return;
        }
        await persistChat();
        refreshInjection();
        updateStatus();
        e.currentTarget.disabled = true;
        logActivity('compress', `상태창으로 기억 ${changed}개의 작중 시간을 채웠어요`);
        toastr.success(`기억 ${changed}개의 작중 시간을 상태창 기준으로 채웠어요. 되돌리기로 돌릴 수 있어요.`, APP_NAME);
    });
    await popup.show();
}

function isSummarizable(msg) {
    if (!msg) return false;
    if (isQrMessage(msg)) return false;
    if (!msg.is_system) return true;
    return msg.extra?.type === 'narrator';
}

// Stripping big HTML messages is the most expensive thing this extension does, and the same
// messages are read again for every batch, recall and index pass. Cache per message object.
const LINE_CACHE = new WeakMap();

// The Smartphone Messenger extension records when a chat switches between messenger and
// narrative (in-person scene) mode in chatMetadata.messenger35.actions, keyed "index:swipe:hash".
const messengerModeCache = { key: '', marks: [] };
function messengerModeAt(index) {
    const meta = ctx().chatMetadata?.messenger35;
    if (!meta || !Array.isArray(meta.actions)) return '';
    const key = `${chatMark() || ''}|${meta.actions.length}`;
    if (messengerModeCache.key !== key) {
        messengerModeCache.key = key;
        messengerModeCache.marks = meta.actions
            .filter(a => a && (a.mode === 'messenger' || a.mode === 'narrative'))
            .map(a => ({ at: Number(String(a.source || '').split(':')[0]), mode: a.mode }))
            .filter(a => Number.isInteger(a.at))
            .sort((a, b) => a.at - b.at);
    }
    let mode = 'messenger';
    for (const m of messengerModeCache.marks) {
        if (m.at < index) mode = m.mode;
        else break;
    }
    return mode;
}

// The text of a message as summaries read it: the reasoning-tag note and the body rules
// (both off by default) apply here only. null when neither is on.
const BODY_LINE_CACHE = new WeakMap();

function summaryMessageText(msg) {
    const tags = thoughtTags();
    const body = summaryBodyRules();
    if (tags) return thoughtLineText(msg, tags, body);
    if (!body) return null;
    const strip = getSettings().stripHtml;
    const hit = BODY_LINE_CACHE.get(msg);
    if (hit && hit.mes === msg.mes && hit.strip === strip && hit.key === body.key) return hit.text;
    const text = stripMessage(applySummaryBody(msg.mes, body));
    BODY_LINE_CACHE.set(msg, { mes: msg.mes, strip, key: body.key, text });
    return text;
}

// With body rules on, a message that is nothing but left-out parts has nothing to summarize.
function summaryBodyEmpty(msg) {
    if (!summaryBodyRules()) return false;
    return !String(summaryMessageText(msg) ?? '').trim();
}

function messageLine(msg, index, { thoughts = false, bare = false } = {}) {
    const { name1, name2 } = ctx();
    const mode = messengerModeAt(index);
    const name = `${msg.name || (msg.is_user ? name1 : name2)}${mode ? (mode === 'narrative' ? ' (in-person scene)' : ' (messenger)') : ''}`;
    // Summaries only: the reasoning-tag note and the body rules, when the user turned them on.
    const special = thoughts ? summaryMessageText(msg) : null;
    if (special !== null) return `[#${index}${msg.extra?.lm_star ? ' ★' : ''}] ${name}: ${special}`;
    const strip = getSettings().stripHtml;
    let hit = LINE_CACHE.get(msg);
    if (!hit || hit.mes !== msg.mes || hit.strip !== strip) {
        hit = { mes: msg.mes, strip, text: stripMessage(msg.mes) };
        LINE_CACHE.set(msg, hit);
    }
    return `[#${index}${msg.extra?.lm_star ? ' ★' : ''}] ${name}: ${bare ? (hit.bare ??= dropFieldBars(hit.text)) : hit.text}`;
}

// Removes reasoning blocks and code fences that different providers add.
function cleanOutput(text) {
    let t = String(text ?? '');
    t = t.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '');
    t = t.replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '');
    // A reasoning block whose opening tag was in the prefill: keep only what follows its end.
    const close = t.match(/<\/think(?:ing)?\s*>(?![\s\S]*<\/think(?:ing)?\s*>)/i);
    if (close) t = t.slice(close.index + close[0].length);
    t = t.replace(/^```[a-zA-Z]*\s*$/gm, '');
    // Some models emit a few stray Indic letters right before Korean text ("চিত্তLorem").
    t = t.replace(/(^|\n)[\u0900-\u0DFF]{1,8}(?=[\uAC00-\uD7AF])/g, '$1');
    return t.trim();
}

const SUMMARY_TAGS = ['episode', 'ledger', 'events', 'changes', 'voices', 'hooks', 'labels'];

function extractTag(text, tag) {
    const closed = text.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
    if (closed) return closed[1].trim();
    const open = text.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*)$`, 'i'));
    if (!open) return null;
    // A block left open by a small model runs on into the next block: stop where that one starts.
    let body = open[1];
    const next = body.search(new RegExp(`<(?!/?${tag}\\b)(${SUMMARY_TAGS.join('|')})(?:\\s[^>]*)?>`, 'i'));
    if (next >= 0) body = body.slice(0, next);
    return body.replace(/<\/?[a-z_]+>\s*$/i, '').replace(/```\s*$/, '').trim();
}

function extractAllTags(text, tag) {
    const out = [];
    const re = new RegExp(`<${tag}\\s+id\\s*=\\s*["']?([^"'>\\s]+)["']?[^>]*>([\\s\\S]*?)</${tag}>`, 'gi');
    let m;
    while ((m = re.exec(text)) !== null) out.push({ id: m[1].trim(), text: m[2].trim() });
    return out;
}

// Parses "title: / importance: / keywords: / summary:" blocks.
// Small models sometimes translate the field labels ("제목:", "요약:") or bold them.
const NODE_LABELS = {
    title: 'title|제목|タイトル|标题',
    when: 'when|시점|시간|때|作中時間|时间',
    importance: 'importance|중요도|重要度',
    keywords: 'keywords|키워드|검색어|キーワード|关键词',
    summary: 'summary|요약|要約|摘要|总结',
};

function parseNodeBlock(block) {
    if (!block) return null;
    const label = (key) => `^[ \\t>*#-]*\\**(?:${NODE_LABELS[key]})\\**[ \\t]*[:：]`;
    const get = (key) => {
        const m = block.match(new RegExp(`${label(key)}\\s*(.*)$`, 'im'));
        return m ? m[1].replace(/\*+$/, '').trim() : '';
    };
    const summaryMatch = block.match(new RegExp(`${label('summary')}\\s*([\\s\\S]*)$`, 'im'));
    let summary = summaryMatch ? summaryMatch[1].trim() : '';
    if (!summary) {
        const other = new RegExp(`${label('title')}|${label('when')}|${label('importance')}|${label('keywords')}`, 'i');
        summary = block
            .split('\n')
            .filter(line => !other.test(line))
            .join('\n')
            .trim();
    }
    if (!summary) return null;
    const keywords = get('keywords')
        .split(/[,，、;]/)
        .map(k => k.trim())
        .filter(k => k.length >= 2)
        .slice(0, 16);
    return {
        when: clipAtBreak(cleanWhen(get('when')).replace(/^(unknown|none|n\/a|-|없음|모름|알 수 없음)$/i, ''), 80),
        title: get('title').slice(0, 120) || summary.slice(0, 40),
        // "4/5" or "4 (meaningful)" -> 4
        importance: clampInt(get('importance').match(/[0-9]/)?.[0], 1, 5, 3),
        keywords,
        text: summary,
    };
}

// Top-level {...} objects inside a (possibly unfinished) JSON array, found by matching braces
// outside of strings.
function completeObjects(text) {
    const out = [];
    let depth = 0;
    let start = -1;
    let inStr = false;
    let esc = false;
    const body = text.trimStart().startsWith('[') ? text.trimStart().slice(1) : text;
    for (let i = 0; i < body.length; i++) {
        const ch = body[i];
        if (inStr) {
            if (esc) esc = false;
            else if (ch === '\\') esc = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === '{') { if (depth++ === 0) start = i; }
        else if (ch === '}' && depth > 0 && --depth === 0) {
            try { out.push(JSON.parse(body.slice(start, i + 1))); } catch { /* skip a broken one */ }
        }
    }
    return out;
}

// v2.8.40: some models wrap the list they were asked for: {"events": [...]}. Only an object that
// holds nothing but one list of records is unwrapped; anything else is a record of its own.
function unwrapList(obj) {
    const values = obj && typeof obj === 'object' ? Object.values(obj) : [];
    const list = values.length === 1 && Array.isArray(values[0]) ? values[0] : null;
    return list && list.every(x => x && typeof x === 'object' && !Array.isArray(x)) ? list : [obj];
}

function parseJsonLenient(str) {
    if (!str) return null;
    let s = str.replace(/```[a-zA-Z]*/g, '').trim();
    const start = s.search(/[[{]/);
    const end = Math.max(s.lastIndexOf(']'), s.lastIndexOf('}'));
    if (start === -1 || end === -1) return null;
    s = s.slice(start, end + 1);
    const tidy = s.replace(/[“”]/g, '"').replace(/[‘’]/g, '\'').replace(/,\s*([\]}])/g, '$1');
    const attempts = [
        s,
        s.replace(/,\s*([\]}])/g, '$1'),
        tidy,
        // Small models: bare keys ({op: "set"}), Python literals, objects without commas between them.
        tidy.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":')
            .replace(/:\s*True\b/g, ': true').replace(/:\s*False\b/g, ': false').replace(/:\s*None\b/g, ': null')
            .replace(/}\s*\n\s*{/g, '},\n{'),
    ];
    for (const attempt of attempts) {
        try {
            const parsed = JSON.parse(attempt);
            return Array.isArray(parsed) ? parsed : unwrapList(parsed);
        } catch {
            // try next variant
        }
    }
    // A reply cut off by the output limit: keep every object that did finish.
    const whole = completeObjects(tidy);
    if (whole.length) return whole;
    // Last resort: parse one object per line
    const ops = [];
    for (const line of s.split('\n')) {
        const m = line.match(/\{.*\}/);
        if (!m) continue;
        try {
            ops.push(JSON.parse(m[0].replace(/,\s*}/g, '}')));
        } catch {
            // skip broken line
        }
    }
    return ops.length ? ops : null;
}



// The in-story time of something made from several pieces: from the start of the first to the
// end of the last, written once ("며칠 뒤", not "며칠 뒤 ~ 며칠 뒤"; no "A ~ B ~ C ~ D") (v2.8.2).
function joinWhen(first, last) {
    // A "~" inside brackets ("morning (after ~ before school)") is part of one time, not a span.
    const ends = (w) => String(w || '').split(/\s*~\s*(?![^()（）]*[)）])/).map(x => x.trim()).filter(Boolean);
    const a = ends(first), b = ends(last);
    const start = a[0] || b[0] || '';
    const end = b[b.length - 1] || a[a.length - 1] || '';
    return !start ? end : !end || start === end ? start : `${start} ~ ${end}`;
}
