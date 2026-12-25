// ---------------------------------------------------------------- 사물함 (v2.4.0)
// Items and in-story messages in one place, sorted by person: the user's character, each bot
// character (a one-character card, or everyone in an ensemble / simulation / RPG card) and shared
// places. Nothing is stored apart from what the memory already keeps:
// - items are the 기록부 '중요 물건' entries, now with holder, type, gone and a trail of who had them
// - messages are events that carry a letter, text or note (event.mail)
// so undo, 이 지점 이후 지우기, message deletion, import and export already cover them.

const ITEM_TYPES = {
    weapon: '무기·장비',
    gift: '선물',
    letter: '편지·문서',
    key: '열쇠',
    money: '돈·귀중품',
    clothing: '옷·장신구',
    food: '음식·약',
    tool: '도구',
    keepsake: '추억의 물건',
    other: '기타',
};
const ITEM_TYPE_ALIASES = {
    armor: 'weapon', armour: 'weapon', gear: 'weapon', equipment: 'weapon', sword: 'weapon', gun: 'weapon', shield: 'weapon',
    present: 'gift',
    document: 'letter', book: 'letter', map: 'letter', paper: 'letter', note: 'letter', diary: 'letter', photo: 'letter',
    coin: 'money', coins: 'money', gold: 'money', cash: 'money', currency: 'money', treasure: 'money', gem: 'money', jewel: 'money', valuable: 'money',
    jewelry: 'clothing', jewellery: 'clothing', accessory: 'clothing', ring: 'clothing', necklace: 'clothing', clothes: 'clothing', outfit: 'clothing',
    potion: 'food', medicine: 'food', drink: 'food', consumable: 'food',
    device: 'tool', phone: 'tool', item: 'other', misc: 'other',
    memento: 'keepsake', souvenir: 'keepsake',
};
// Old entries have no type: a guess from the name, in the languages people chat in.
const ITEM_TYPE_WORDS = [
    ['letter', /편지|쪽지|일기|문서|서류|지도|책|사진|letter|note|diary|document|map|book|photo|手紙|日記|書類|地図|写真|信件|书信|信封|日记|文件|地图|照片/i],
    ['weapon', /검|칼|단검|활|총|창|방패|갑옷|무기|sword|dagger|knife|blade|bow|gun|pistol|rifle|spear|shield|armou?r|weapon|剣|刀|短剣|弓|銃|槍|盾|鎧|武器|剑|匕首|枪|铠甲/i],
    ['key', /열쇠|키카드|key|鍵|钥匙/i],
    ['money', /돈|금화|은화|동전|골드|지폐|보석|money|coin|gold|cash|gem|jewel|お金|金貨|銀貨|宝石|钱|金币|银币|宝石/i],
    ['clothing', /반지|목걸이|귀걸이|팔찌|옷|코트|망토|모자|스카프|ring|necklace|earring|bracelet|coat|cloak|hat|scarf|dress|指輪|首飾り|ネックレス|耳飾り|服|コート|マント|帽子|戒指|项链|耳环|手镯|衣服|斗篷|帽子/i],
    ['food', /물약|포션|약|음식|도시락|빵|술|potion|medicine|food|bread|wine|lunch|薬|ポーション|弁当|パン|酒|药|药水|食物|面包/i],
    ['tool', /휴대폰|폰|라이터|램프|도구|phone|lighter|lamp|tool|rope|携帯|スマホ|ライター|ランプ|道具|手机|打火机|灯|工具/i],
];

const MAIL_KINDS = {
    letter: '편지',
    text: '문자·메신저',
    note: '쪽지·메모',
    card: '카드',
    email: '이메일',
    call: '전화·음성',
    other: '메시지',
};
const MAIL_KIND_ALIASES = {
    message: 'text', sms: 'text', chat: 'text', dm: 'text', messenger: 'text', kakao: 'text', line: 'text', texts: 'text',
    memo: 'note', postcard: 'card', mail: 'email', 'e-mail': 'email', voicemail: 'call', voice: 'call', phone: 'call',
};

const ITEM_HOW = {
    gift: '선물로 줌', bought: '삼', found: '주움', stolen: '훔침', lent: '빌려줌', returned: '돌려줌', made: '만듦',
    traded: '맞바꿈', took: '가져감', received: '받음', given: '넘겨줌', sold: '팖',
    lost: '잃어버림', used: '다 씀', eaten: '먹음', broken: '부서짐', destroyed: '없어짐', burned: '불탐', spent: '다 씀',
};
const ITEM_GONE_HOW = new Set(['lost', 'used', 'eaten', 'broken', 'destroyed', 'consumed', 'gone', 'burned', 'burnt', 'spent']);
const ITEM_GONE_HOLDER = /^(?:lost|gone|destroyed|used(?: up)?|consumed|eaten|broken|none|nobody|nowhere|n\/a|없음|분실|소멸|파괴|なし|紛失|消失|无|丢失|遗失)$/i;
const LOCKER_USER_WORDS = /^(?:\{\{user\}\}|user|the user|you|me|player|나|유저|플레이어|主人公|プレイヤー|主角|玩家)$/i;

Object.assign(ICONS, {
    locker: '<rect x="4.5" y="2.5" width="15" height="19" rx="2"/><path d="M12 2.5v19"/><path d="M7.5 6.5h2M14.5 6.5h2M7.5 9h2M14.5 9h2"/><path d="M10 13v2.5M14 13v2.5"/>',
    sword: '<path d="M14.5 3.5H20v5.5L9.5 19.5 4.5 14.5z"/><path d="m3.5 20.5 3-3"/><path d="m6 12.5 5.5 5.5"/>',
    gift: '<rect x="3.5" y="8.5" width="17" height="4" rx="1"/><path d="M5 12.5v8h14v-8"/><path d="M12 8.5v12"/><path d="M12 8.5c-1.5-3.5-5.5-4-5.5-1.5S10 8.5 12 8.5c2 0 5.5 0 5.5-1.5s-4-2-5.5 1.5z"/>',
    envelope: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="m3.5 7 8.5 6.5L20.5 7"/>',
    key: '<circle cx="8" cy="15" r="4.5"/><path d="m11.2 11.8 8.8-8.8"/><path d="m16.5 6.5 2.5 2.5M14 9l2 2"/>',
    coin: '<circle cx="12" cy="12" r="8.5"/><path d="M14.5 9.2c-.6-.9-1.5-1.3-2.6-1.3-1.5 0-2.6.8-2.6 1.9 0 2.8 5.6 1.4 5.6 4.3 0 1.1-1.2 2-2.9 2-1.2 0-2.2-.5-2.8-1.4"/><path d="M12 6.3v1.6M12 16.1v1.6"/>',
    shirt: '<path d="m8.5 3.5-5 3 2 4 2-1v11h9v-11l2 1 2-4-5-3c-.5 1.5-1.8 2.5-3.5 2.5S9 5 8.5 3.5z"/>',
    cup: '<path d="M5 8.5h12v5a6 6 0 0 1-12 0z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M9 3.5c0 1.5 1 1.5 1 3M13 3.5c0 1.5 1 1.5 1 3"/>',
    wrench: '<path d="M15 3.8a5 5 0 0 0-5.4 6.6L3.8 16.2a2 2 0 0 0 2.9 2.9l5.8-5.8A5 5 0 0 0 19 8.1l-3 3-3-.8-.8-3z"/>',
    gem: '<path d="M6.5 4h11L21 9l-9 11L3 9z"/><path d="M3 9h18"/><path d="m9.5 4-1.5 5 4 11 4-11-1.5-5"/>',
    box: '<path d="M3.5 7.5 12 3.5l8.5 4v9L12 20.5l-8.5-4z"/><path d="M3.5 7.5 12 11.5l8.5-4"/><path d="M12 11.5v9"/>',
    chat: '<path d="M20.5 11.5a7.5 7.5 0 0 1-11 6.6L4 19.5l1.4-4.5A7.5 7.5 0 1 1 20.5 11.5z"/><path d="M9 11.5h.01M12.5 11.5h.01M16 11.5h.01"/>',
    phone: '<path d="M6.6 3.5H9l1.5 4.2-2 1.3a11 11 0 0 0 6 6l1.3-2 4.2 1.5v2.4a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"/>',
    note: '<path d="M5 3.5h14v12l-5 5H5z"/><path d="M14 20.5v-5h5"/><path d="M8.5 8h7M8.5 11.5h5"/>',
});
const ITEM_TYPE_ICON = { weapon: 'sword', gift: 'gift', letter: 'envelope', key: 'key', money: 'coin', clothing: 'shirt', food: 'cup', tool: 'wrench', keepsake: 'gem', other: 'box' };
const MAIL_KIND_ICON = { letter: 'envelope', text: 'chat', note: 'note', card: 'gift', email: 'envelope', call: 'phone', other: 'chat' };

// ---------------------------------------------------------------- reading what the model wrote

function itemType(raw) {
    const t = String(raw ?? '').toLowerCase().trim();
    if (ITEM_TYPES[t]) return t;
    return ITEM_TYPE_ALIASES[t] || '';
}

function guessItemType(entry) {
    const text = `${entry?.key || ''}`;
    for (const [type, re] of ITEM_TYPE_WORDS) if (re.test(text)) return type;
    return 'other';
}

// The same object written with other spacing, full-width letters, traditional / Japanese kanji or
// katakana is one key: "銀の指輪", "銀の指輪 " and "ぎんのゆびわ" are not merged (that needs the
// model), but "Silver Ring" and "silver ring", 戒指 and 戒指 in two scripts are.
function itemKeyNorm(key) {
    const t = String(key ?? '').normalize('NFKC').toLowerCase();
    return foldKana(toSimplified(t)).replace(/[\s'"`’‘“”·・.,，、\-_()（）[\]「」『』]/g, '');
}

function normMail(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    const k = String(raw.kind ?? raw.type ?? '').toLowerCase().trim();
    const kind = MAIL_KINDS[k] ? k : (MAIL_KIND_ALIASES[k] || 'other');
    const from = clip(raw.from ?? raw.sender, 60);
    const to = clip(raw.to ?? raw.recipient ?? raw.receiver, 60);
    const quote = clip(raw.quote ?? raw.line ?? raw.text, 200).replace(/^["“”「『'‘]+|["“”」』'’]+$/g, '').trim();
    if (!from && !to && !quote) return null;
    return { kind, from, to, quote };
}

function quoteNorm(t) {
    return String(t ?? '').normalize('NFKC').toLowerCase().replace(/[\s"'“”‘’「」『』《》〈〉()（）[\]【】.,!?;:。、，！？；：…~～\-—*_]/g, '');
}

// Is the line really in the transcript? Small changes in punctuation and spacing are allowed; a
// translated or reworded line is not.
function quoteFound(quote, source) {
    const q = quoteNorm(quote);
    if (!q) return false;
    const src = quoteNorm(source);
    if (src.includes(q)) return true;
    const parts = String(quote).split(/[.!?。！？…,，、\n]+/).map(quoteNorm).filter(p => p.length >= 6);
    return parts.length > 0 && parts.some(p => src.includes(p));
}

// holder / prev / how / type / gone on an item op from a summary or the live memo.
function applyItemFields(entry, op, at) {
    if (!entry || !op || !getSettings().lockerEnabled) return;
    const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    let holder = clip(op.holder ?? op.heldBy ?? op.owner ?? op.location, 60);
    const prev = clip(op.prev ?? op.previous ?? op.from, 60);
    const how = clip(op.how, 30).toLowerCase();
    const type = itemType(op.type ?? op.kind);
    const holderGone = ITEM_GONE_HOLDER.test(holder);
    if (holderGone) holder = '';
    const gone = op.gone === true || String(op.gone).toLowerCase() === 'true' || ITEM_GONE_HOW.has(how) || holderGone;
    const where = Number.isInteger(at) ? at : null;
    if (type) entry.type = type;
    const before = entry.holder || '';
    const moved = holder && normName(holder) !== normName(before);
    if (moved) {
        entry.trail = [...(entry.trail || []), { from: prev || before, to: holder, how: ITEM_GONE_HOW.has(how) ? '' : how, at: where }].slice(-12);
        entry.holder = holder;
        // Found again or given back after it was lost.
        if (!gone && entry.gone) entry.gone = false;
    }
    if (gone && !entry.gone) {
        entry.gone = true;
        entry.trail = [...(entry.trail || []), { from: entry.holder || prev || '', to: '', how: how || 'lost', at: where }].slice(-12);
    } else if ((op.gone === false || String(op.gone).toLowerCase() === 'false') && entry.gone) {
        entry.gone = false;
    }
}

// ---------------------------------------------------------------- who is who

// Turns the holder / sender text into a person of this chat: the user's character, a bot
// character (from the cast, or anyone the story already treats as a person), or a place.
function lockerResolver(memory) {
    const { name1, name2 } = ctx();
    const narrator = ensembleCardName(memory);
    const cast = memory.cast || [];
    const people = new Map();
    const addP = (n) => { const k = normName(n); if (k && !people.has(k)) people.set(k, String(n).trim()); };
    for (const e of memory.events || []) for (const n of asList(e.characters)) addP(n);
    for (const p of relationPairs(memory)) { addP(p.a); addP(p.b); }
    for (const x of memory.shifts || []) { addP(x.who); addP(x.toward); }
    const cache = new Map();
    const one = (n) => {
        if (!n) return null;
        if (LOCKER_USER_WORDS.test(n) || (name1 && sameCharacterName(n, name1))) return { kind: 'user', key: 'u', name: name1 || '나' };
        if (narrator && sameCharacterName(n, narrator)) return null;
        const m = cast.find(c => memberNames(c).some(x => x && (normName(x) === normName(n) || sameCharacterName(x, n))));
        if (m) return { kind: 'char', key: `c:${normName(m.name)}`, name: m.name };
        if (!narrator && name2 && sameCharacterName(n, name2)) return { kind: 'char', key: `c:${normName(name2)}`, name: name2 };
        if (people.has(normName(n))) return { kind: 'char', key: `c:${normName(n)}`, name: people.get(normName(n)) };
        return null;
    };
    return (raw) => {
        const text = String(raw ?? '').replace(/\{\{user\}\}/gi, name1 || 'User').replace(/\{\{char\}\}/gi, name2 || '').trim();
        if (!text) return null;
        if (cache.has(text)) return cache.get(text);
        let who = one(text);
        if (!who) {
            // "Kang's bag", "깡의 가방", "健の鞄", "林远的包": the person before the possessive.
            const pos = text.match(/^(.+?)(?:'s|’s|s'|의|の|的)\s*(\S.*)$/);
            const owner = pos ? one(pos[1].trim()) : null;
            who = owner ? { ...owner, place: text } : { kind: 'place', key: 'p', name: text, place: text };
        }
        cache.set(text, who);
        return who;
    };
}

// Old notes have no holder: when the description names exactly one person, that is a fair guess.
function guessHolder(memory, entry, resolve) {
    const text = `${entry.key || ''} ${entry.value || ''}`;
    const { name1, name2 } = ctx();
    const names = [name1, ...(!ensembleCardName(memory) && name2 ? [name2] : []), ...(memory.cast || []).flatMap(memberNames)].filter(n => n && String(n).trim().length >= 1);
    const found = new Map();
    for (const n of names) {
        const name = String(n).trim();
        const latin = /^[\x00-\x7fÀ-ɏ\s]+$/.test(name);
        const hit = latin
            ? new RegExp(`(?<![A-Za-z])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z])`, 'i').test(text)
            : (name.length >= 2 || /[가-힣]/.test(name)) && text.includes(name);
        if (!hit) continue;
        const who = resolve(name);
        if (who && who.kind !== 'place') found.set(who.key, who);
    }
    return found.size === 1 ? [...found.values()][0] : null;
}

// Everything the 사물함 shows, read from the memory.
function lockerData(memory) {
    const resolve = lockerResolver(memory);
    const firstSeen = (entry) => {
        const k = itemKeyNorm(entry.key);
        let best = null;
        for (const e of memory.events || []) {
            if (!(e.from >= 0)) continue;
            const hit = asList(e.items).some(x => itemKeyNorm(x) === k) || (k.length >= 2 && itemKeyNorm(e.text).includes(k));
            if (hit && (best === null || e.from < best)) best = e.from;
        }
        return best;
    };
    const items = memory.ledger.entries.filter(e => e.cat === 'item').map(e => {
        let who = e.holder ? resolve(e.holder) : null;
        let guess = false;
        // Emptied by hand in the 사물함: stays 주인 모름 instead of a guess from the description.
        if (!who && !e.noGuess) {
            who = guessHolder(memory, e, resolve);
            guess = !!who;
        }
        return {
            entry: e,
            who: who || { kind: 'none', key: '?', name: '' },
            guess,
            gone: !!e.gone || e.status === 'closed',
            type: itemType(e.type) || guessItemType(e),
            // A number set by hand in the 사물함 wins over the one found in the story.
            first: Number.isInteger(e.firstAt) && e.firstAt >= 0 ? e.firstAt : firstSeen(e),
        };
    });
    const mails = (memory.events || []).filter(e => e.mail).map(e => ({ event: e, from: resolve(e.mail.from), to: resolve(e.mail.to) }));
    return { items, mails, resolve };
}

function lockerPeople(data) {
    const people = new Map();
    const add = (who, field) => {
        if (!who) return;
        const key = who.kind === 'none' ? '?' : who.key;
        if (!people.has(key)) people.set(key, { key, kind: who.kind, name: who.kind === 'place' ? '' : who.name, items: 0, gone: 0, mails: 0 });
        people.get(key)[field]++;
    };
    for (const it of data.items) add(it.who, it.gone ? 'gone' : 'items');
    for (const m of data.mails) {
        add(m.from, 'mails');
        if (m.to && m.to.key !== m.from?.key) add(m.to, 'mails');
    }
    const order = { user: 0, char: 1, place: 2, none: 3 };
    return [...people.values()].sort((a, b) => (order[a.kind] - order[b.kind]) || ((b.items + b.mails) - (a.items + a.mails)));
}

// Items that went between two people, and messages they sent each other.
function lockerBetween(memory, a, b, data = lockerData(memory)) {
    const ka = data.resolve(a)?.key;
    const kb = data.resolve(b)?.key;
    if (!ka || !kb || ka === kb) return { items: [], mails: [], count: 0 };
    const pair = (x, y) => (x === ka && y === kb) || (x === kb && y === ka);
    const key = (n) => data.resolve(n)?.key;
    const items = data.items.filter(it => (it.entry.trail || []).some(t => t.from && t.to && pair(key(t.from), key(t.to))));
    const mails = data.mails.filter(m => m.from && m.to && pair(m.from.key, m.to.key));
    return { items, mails, count: items.length + mails.length };
}

// ---------------------------------------------------------------- for the AI

// "Who holds what now": only the people in the scene (or the user and the card's character), only
// items whose holder was written down, at most a few each. Sits in the reminder near the reply.
function belongingsNowText(memory) {
    const s = getSettings();
    if (!s.lockerEnabled || !s.lockerInject || !memory?.ledger) return '';
    if (!memory.ledger.entries.some(e => e.cat === 'item' && e.holder && !e.gone)) return '';
    const data = lockerData(memory);
    const held = data.items.filter(it => !it.gone && !it.guess && (it.who.kind === 'user' || it.who.kind === 'char'));
    if (!held.length) return '';
    const groups = new Map();
    for (const it of held) {
        if (!groups.has(it.who.key)) groups.set(it.who.key, { who: it.who, list: [] });
        groups.get(it.who.key).list.push(it);
    }
    let list = [...groups.values()];
    const present = presentNames(memory);
    if (present.length) {
        list = list.filter(g => g.who.kind === 'user' || present.some(p => p === normName(g.who.name) || p.includes(normName(g.who.name)) || sameCharacterName(p, g.who.name)));
    }
    if (!list.length) return '';
    list.sort((a, b) => (a.who.kind === 'user' ? -1 : 0) - (b.who.kind === 'user' ? -1 : 0) || b.list.length - a.list.length);
    const lines = list.slice(0, 5).map(g => {
        const names = g.list
            .sort((a, b) => (b.entry.importance || 3) - (a.entry.importance || 3))
            .slice(0, 5)
            .map(it => `${it.entry.key}${it.who.place && it.who.place !== it.who.name ? ` (in ${it.who.place})` : ''}`);
        return `${g.who.name}: ${names.join(', ')}`;
    });
    return `Who holds what now (an item changes hands only when the story shows it): ${lines.join(' | ')}`;
}

// ---------------------------------------------------------------- status bar 소지품 lines

const STATUS_INV_LABEL = '소지품|인벤토리|가방|아이템|소지 ?아이템|장비|持ち物|所持品|アイテム|装備|インベントリ|物品|背包|道具|装备|随身物品|inventory|items?|bag|equipment|belongings|gear';
const STATUS_MONEY_LABEL = '소지금|돈|골드|금화|money|gold|coins?|funds|所持金|お金|ゴールド|金钱|金币|钱|银两';

// The newest status bar's 소지품 / 인벤토리 / 持ち物 / 背包 / Inventory lines, read as they are.
// The bar is rewritten every reply, so this is always the latest; nothing is stored.
function statusInventory(memory) {
    if (!getSettings().lockerEnabled) return null;
    let bar = null;
    try { bar = latestStatus(memory); } catch { bar = null; }
    if (!bar?.raw) return null;
    const label = new RegExp(`^(.{0,24}?)[\\s·:]*(${STATUS_INV_LABEL})\\s*(?:[(（]([^)）]{1,24})[)）])?\\s*[:：=]\\s*(.*)$`, 'i');
    const money = new RegExp(`^(.{0,24}?)[\\s·:]*(${STATUS_MONEY_LABEL})\\s*[:：=]\\s*(.+)$`, 'i');
    const clean = (t) => String(t || '').replace(/[\p{Extended_Pictographic}️]/gu, '').replace(/^[\s\-*•·▪▸►>|[\]【】]+|[\s|[\]【】]+$/g, '').trim();
    const owner = (prefix, paren) => clean(paren || String(prefix || '').replace(/(?:'s|’s|의|の|的)\s*$/, ''));
    const rows = [];
    const lines = String(bar.raw).split(/\n|\s[|｜]\s/).map(l => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
        const line = clean(lines[i]);
        const mm = line.match(money);
        if (mm && !label.test(line)) {
            rows.push({ owner: owner(mm[1]), money: clean(mm[3]).slice(0, 60), items: [] });
            continue;
        }
        const m = line.match(label);
        if (!m) continue;
        let value = clean(m[4]);
        const items = [];
        if (!value) {
            // A list under the label: "- 단검", "• 물약 x2" ...
            while (i + 1 < lines.length && /^\s*(?:[-*•·▪▸►]|\d+[.)])\s*\S/.test(lines[i + 1])) items.push(clean(lines[++i].replace(/^\s*\d+[.)]/, '')));
        } else {
            items.push(...value.split(/\s*[,，、;；/]\s*/).map(clean).filter(Boolean));
        }
        if (items.length) rows.push({ owner: owner(m[1], m[3]), items: items.slice(0, 30).map(x => x.slice(0, 60)), money: '' });
    }
    return rows.length ? { at: bar.at, rows } : null;
}

// ---------------------------------------------------------------- 한국어로 보기
const lockerKoMem = new Map();

async function loadLockerKo(chatId = ctx().getCurrentChatId()) {
    const id = String(chatId ?? '');
    if (lockerKoMem.has(id)) return lockerKoMem.get(id);
    let saved = null;
    if (id) { try { saved = await store()?.getItem(`lm_lockerko_${id}`); } catch { /* no storage */ } }
    const dict = { on: !!saved?.on, names: { ...(saved?.names || {}) }, texts: { ...(saved?.texts || {}) } };
    lockerKoMem.set(id, dict);
    return dict;
}

async function saveLockerKo(chatId, dict) {
    const id = String(chatId ?? '');
    lockerKoMem.set(id, dict);
    if (!id) return;
    try { await store()?.setItem(`lm_lockerko_${id}`, { on: dict.on, names: dict.names, texts: dict.texts }); } catch (err) { console.warn(LOG_PREFIX, 'save locker translation', err); }
}

function lockerKoNeeds(data) {
    const names = new Set();
    const texts = new Set();
    const addN = (n) => { const t = String(n ?? '').trim(); if (t && !alreadyIn(t, 'Korean')) names.add(t); };
    const addT = (x) => { const t = String(x ?? '').trim(); if (t && !alreadyIn(t, 'Korean')) texts.add(t); };
    for (const it of data.items) {
        addN(it.who.name);
        addT(it.entry.key);
        addT(it.entry.value);
        if (it.who.place && it.who.place !== it.who.name) addT(it.who.place);
        for (const t of it.entry.trail || []) { if (t.from) addN(t.from); if (t.to) addN(t.to); }
    }
    for (const m of data.mails) {
        addN(m.event.mail.from);
        addN(m.event.mail.to);
        addT(m.event.text);
        if (m.event.mail.quote) addT(m.event.mail.quote);
    }
    return { names: [...names], texts: [...texts] };
}

async function lockerKoTranslate(data, dict, onProgress = null) {
    const need = lockerKoNeeds(data);
    let failed = 0;
    const names = need.names.filter(n => !dict.names[n]);
    if (names.length) {
        const read = await readNamesInHangul(names);
        Object.assign(dict.names, read);
        failed += names.filter(n => !read[n]).length;
    }
    const texts = need.texts.filter(t => !dict.texts[t]);
    if (texts.length) {
        const glossary = need.names.filter(n => dict.names[n] && dict.names[n] !== n).map(n => `${n} = ${dict.names[n]}`).join('; ');
        const note = glossary ? `Exception: write these character names in Hangul exactly as given: ${glossary}.` : '';
        const out = await translateTexts(texts, 'Korean', { onProgress, note, cacheTag: glossary ? `+names:${hashString(glossary)}` : '' });
        texts.forEach((t, i) => { if (out[i] && out[i] !== t) dict.texts[t] = out[i]; });
        failed += out.failed || 0;
    }
    return failed;
}

// ---------------------------------------------------------------- the window

function lockerFace(who, tn) {
    if (who.kind === 'place') return `<span class="lm-locker-face lm-locker-face-place" aria-hidden="true">${icon('box')}</span>`;
    if (who.kind === 'none') return `<span class="lm-locker-face lm-locker-face-none" aria-hidden="true">?</span>`;
    const shown = tn(who.name);
    return `<span class="lm-locker-face" style="background:${relFace(normName(who.name))}" aria-hidden="true">${esc([...String(shown || '?')][0] || '?')}</span>`;
}

// The same three actions on every card: small, so the cards read as the things themselves.
function lockerActions(sure) {
    return `<span class="lm-locker-acts">
      <button type="button" class="lm-icon-btn lm-locker-remember" title="꼭 기억할 것으로 (요약·정리를 해도 늘 AI에게 전달돼요)" aria-label="꼭 기억할 것으로">${icon('pin')}</button>
      ${sure ? `<button type="button" class="lm-link-btn lm-locker-del sure">${icon('trash')}<span>정말 지우기</span></button>` : `<button type="button" class="lm-icon-btn lm-locker-del" title="지우기" aria-label="지우기">${icon('trash')}</button>`}
      <button type="button" class="lm-link-btn lm-locker-edit">${icon('feather')}<span>고치기</span></button>
    </span>`;
}

const LOCKER_ROLE = { user: '나', char: '캐릭터', place: '장소·공용', none: '주인 모름' };

function lockerGroupName(p, tn) {
    if (p.kind === 'place') return '장소·공용';
    if (p.kind === 'none') return '주인 모름';
    return tn(p.name);
}

function lockerMatches(text, q) {
    if (!q) return true;
    const t = String(text || '').normalize('NFKC').toLowerCase();
    return t.includes(q) || itemKeyNorm(t).includes(itemKeyNorm(q));
}

async function openLocker({ pair = null, person = null, tab = 'items', memory: given = null } = {}) {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const c = ctx();
    const chatId = c.getCurrentChatId();
    const memory = given || getMemory(true);
    const state = { tab, person: person || 'all', type: 'all', q: '', pair, editing: null, adding: null, confirmDel: null, ko: false };
    const dict = await loadLockerKo(chatId);
    state.ko = dict.on;
    const root = document.createElement('div');
    root.innerHTML = `
<div class="lm-root lm-locker">
  <div class="lm-pop-head">
    <h3>${icon('locker')}사물함</h3>
    <span class="lm-locker-kobox"></span>
  </div>
  <p class="lm-hint lm-locker-intro">요약할 때 모인 물건과 이야기 속 편지·문자를 사람별로 보여줘요. 여기서 고치면 바로 저장되고, 되돌리기로 살릴 수 있어요.</p>
  <div class="lm-locker-tabs" role="tablist"></div>
  <div class="lm-locker-tools">
    <input type="search" class="text_pole lm-locker-q" placeholder="이름·내용으로 찾기" aria-label="사물함에서 찾기">
    <button type="button" class="lm-chipbtn lm-locker-add">${icon('plus')}<span>물건 추가</span></button>
  </div>
  <div class="lm-locker-pair" hidden></div>
  <div class="lm-locker-people" role="group" aria-label="사람별로 보기"></div>
  <div class="lm-locker-types" role="group" aria-label="종류별로 보기"></div>
  <div class="lm-locker-list"></div>
</div>`;
    const box = root.firstElementChild;
    applyThemeMode(box);
    let popup = null;
    let data = lockerData(memory);

    const tn = (n) => (state.ko && dict.names[String(n ?? '').trim()]) || n;
    const tt = (x) => (state.ko && dict.texts[String(x ?? '').trim()]) || x;
    const save = async (label, change) => {
        if (!stillSameChat(chatId)) { toastr.warning('채팅이 바뀌어서 저장하지 않았어요.'); return false; }
        pushHistory(memory, label);
        change();
        memory.rev = (memory.rev || 0) + 1;
        ctx().saveMetadataDebounced ? ctx().saveMetadataDebounced() : await persistChat();
        refreshInjection();
        updateStatus();
        data = lockerData(memory);
        return true;
    };
    const lastAt = () => Math.max(0, (ctx().chat?.length || 1) - 1);
    const inPair = () => (state.pair ? lockerBetween(memory, state.pair[0], state.pair[1], data) : null);

    const shownItems = (gone) => {
        const between = inPair();
        const q = state.q;
        return (between ? between.items : data.items)
            .filter(it => (between ? true : it.gone === gone))
            .filter(it => state.person === 'all' || (it.who.kind === 'none' ? '?' : it.who.key) === state.person)
            .filter(it => state.type === 'all' || it.type === state.type)
            .filter(it => !q || [it.entry.key, it.entry.value, it.entry.holder, ...(it.entry.aliases || []), tt(it.entry.key), tt(it.entry.value), it.who.name].some(x => lockerMatches(x, q)));
    };
    const shownMails = () => {
        const between = inPair();
        const q = state.q;
        return (between ? between.mails : data.mails)
            .filter(m => state.person === 'all' || m.from?.key === state.person || m.to?.key === state.person)
            .filter(m => !q || [m.event.text, m.event.mail.quote, m.event.mail.from, m.event.mail.to, tt(m.event.text)].some(x => lockerMatches(x, q)))
            .sort((a, b) => (b.event.from ?? -1) - (a.event.from ?? -1));
    };

    const trailHtml = (it) => {
        const steps = (it.entry.trail || []).filter(t => t.to || t.how);
        // Just "who got it first" is already the group it sits in: show a line only when it moved.
        if (!steps.length || (steps.length === 1 && !steps[0].from && steps[0].to)) return '';
        const first = steps[0].from ? `<li><span class="lm-locker-hop"><span class="lm-locker-step">${esc(tn(steps[0].from))}</span></span></li>` : '';
        const li = steps.map(t => {
            const how = ITEM_HOW[t.how] || t.how || '';
            const at = t.at >= 0 ? `<button type="button" class="lm-locker-at lm-jump-msg" data-jump="${t.at}" title="이 메시지로 이동">#${t.at}</button>` : '';
            const note = how || at ? `<span class="lm-locker-how">${esc(how)}${how && at ? ' · ' : ''}${at}</span>` : '';
            return t.to
                ? `<li><span class="lm-locker-hop">${note}<span class="lm-locker-step">${esc(tn(t.to))}</span></span></li>`
                : `<li class="gone"><span class="lm-locker-hop">${note}<span class="lm-locker-step">없어짐</span></span></li>`;
        }).join('');
        return `<ol class="lm-locker-trail" aria-label="거쳐 간 사람">${first}${li}</ol>`;
    };

    const itemCard = (it) => {
        const e = it.entry;
        if (state.editing === e.id) return itemForm(it);
        const where = it.who.place ? `<div class="lm-locker-where">${icon('pin')}<span>${esc(tt(it.who.place))}</span></div>` : '';
        const firstAt = it.first ?? ((it.entry.trail || [])[0]?.at >= 0 ? it.entry.trail[0].at : null);
        const holderLine = state.person === 'all' && !state.pair ? '' : (it.who.name ? `<span class="lm-locker-holder">${esc(it.who.kind === 'place' ? tt(it.who.name) : tn(it.who.name))}</span>` : '');
        const del = state.confirmDel === e.id;
        return `
<article class="lm-locker-card type-${it.type}${it.gone ? ' gone' : ''}" data-id="${esc(e.id)}">
  <div class="lm-locker-ctop">
    <span class="lm-locker-ico" aria-hidden="true">${icon(ITEM_TYPE_ICON[it.type] || 'box')}</span>
    <div class="lm-locker-cname">
      <b>${esc(tt(e.key))}</b>
      <span class="lm-locker-tags"><span class="lm-locker-type">${esc(ITEM_TYPES[it.type])}</span>${(e.importance || 3) >= 4 ? '<span class="lm-chip lm-chip-imp">중요</span>' : ''}${it.guess ? '<span class="lm-chip lm-locker-guess" title="가진 사람이 따로 적혀 있지 않아서 설명에서 짐작했어요">추정</span>' : ''}${it.gone ? '<span class="lm-chip lm-locker-gonechip">없어짐</span>' : ''}${holderLine}</span>
    </div>
  </div>
  ${where}
  ${e.value ? `<p class="lm-locker-desc">${esc(tt(e.value))}</p>` : ''}
  ${trailHtml(it)}
  <div class="lm-locker-foot">
    ${firstAt !== null ? `<button type="button" class="lm-link-btn lm-jump-msg" data-jump="${firstAt}" title="처음 나온 메시지로 이동">#${firstAt}</button>` : ''}
    <span class="lm-spacer"></span>
    ${lockerActions(del)}
  </div>
</article>`;
    };

    const peopleOptions = () => {
        const { name1 } = ctx();
        const names = new Set([name1, ...lockerPeople(data).filter(p => p.kind === 'char').map(p => p.name), ...(memory.cast || []).map(m => m.name)].filter(Boolean));
        const narrator = ensembleCardName(memory);
        return [...names].filter(n => !narrator || !sameCharacterName(n, narrator)).map(n => `<option value="${esc(n)}"></option>`).join('');
    };

    const itemForm = (it) => {
        const e = it?.entry || {};
        const id = e.id || 'new';
        const type = it ? it.type : (state.type !== 'all' ? state.type : 'other');
        let holder = e.holder || (it?.guess ? it.who.name : '');
        if (!it && state.person !== 'all') {
            const p = lockerPeople(data).find(x => x.key === state.person);
            if (p && p.kind !== 'none' && p.kind !== 'place') holder = p.name;
        }
        const others = data.items.filter(x => x.entry.id !== e.id && !x.gone);
        const autoAt = it ? (Number.isInteger(e.firstAt) ? null : (it.first ?? ((e.trail || [])[0]?.at >= 0 ? e.trail[0].at : null))) : null;
        const steps = (e.trail || []).map((t, i) => ({ t, i })).filter(({ t }) => t.to || t.how);
        const trailRows = steps.map(({ t, i }) => `
    <li class="lm-lt-row" data-i="${i}">
      ${t.to ? `<input class="text_pole lm-lt-to" value="${esc(t.to)}" list="lm_locker_people" maxlength="60" aria-label="가진 사람·있는 곳">` : '<span class="lm-lt-gone">없어짐</span>'}
      <span class="lm-lt-hash" aria-hidden="true">#</span><input class="text_pole lm-lt-at" value="${Number.isInteger(t.at) && t.at >= 0 ? t.at : ''}" inputmode="numeric" maxlength="7" placeholder="번호" aria-label="메시지 번호">
      <button type="button" class="lm-icon-btn lm-lt-del" title="이 기록 지우기" aria-label="이 기록 지우기">${icon('trash')}</button>
    </li>`).join('');
        return `
<article class="lm-locker-card lm-locker-form" data-id="${esc(id)}">
  <div class="lm-locker-grid2">
    <label class="lm-locker-f"><span>이름</span><input class="text_pole lm-lf-key" value="${esc(e.key || '')}" placeholder="예: 은반지" maxlength="80"></label>
    <label class="lm-locker-f"><span>가진 사람·있는 곳</span><input class="text_pole lm-lf-holder" value="${esc(holder)}" list="lm_locker_people" placeholder="이름 또는 장소" maxlength="60"></label>
    <label class="lm-locker-f"><span>종류</span><select class="text_pole lm-lf-type">${selectOptions(ITEM_TYPES, type)}</select></label>
    <label class="lm-locker-f"><span>중요도</span><select class="text_pole lm-lf-imp">${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${(e.importance || 3) === n ? ' selected' : ''}>${n}${n === 5 ? ' (아주 중요)' : n === 1 ? ' (사소함)' : ''}</option>`).join('')}</select></label>
  </div>
  <label class="lm-locker-f"><span>설명</span><textarea class="text_pole lm-lf-val" rows="2" placeholder="어떤 물건인지, 왜 중요한지, 상태">${esc(e.value || '')}</textarea></label>
  ${trailRows ? `<div class="lm-locker-f lm-lt"><span>가진 사람·장소가 바뀐 기록</span><ol class="lm-lt-list">${trailRows}</ol><span class="lm-hint">기록을 고치거나 지워도 위의 '가진 사람·있는 곳'은 그대로예요.</span></div>` : ''}
  <div class="lm-locker-formrow">
    <label class="lm-locker-f lm-locker-num"><span>처음 나온 번호 #</span><input class="text_pole lm-lf-first" value="${Number.isInteger(e.firstAt) && e.firstAt >= 0 ? e.firstAt : ''}" inputmode="numeric" maxlength="7" placeholder="${autoAt !== null ? `자동 (#${autoAt})` : '비우면 자동'}"></label>
    <label class="lm-locker-check"><input type="checkbox" class="lm-lf-gone"${it?.gone ? ' checked' : ''}><span>없어짐 (잃어버림·다 씀·부서짐)</span></label>
    ${it && others.length ? `<label class="lm-locker-f lm-locker-merge"><span>같은 물건이면 합치기</span><select class="text_pole lm-lf-merge"><option value="">합치지 않음</option>${others.map(x => `<option value="${esc(x.entry.id)}">${esc(x.entry.key)}${x.who.name ? ` · ${esc(x.who.name)}` : ''}</option>`).join('')}</select></label>` : ''}
  </div>
  <div class="lm-locker-foot">
    <span class="lm-spacer"></span>
    <button type="button" class="menu_button lm-locker-cancel">취소</button>
    <button type="button" class="menu_button lm-locker-save">저장</button>
  </div>
</article>`;
    };

    const mailCard = (m) => {
        const e = m.event;
        if (state.editing === e.id) return mailForm(m);
        const mail = e.mail;
        const range = e.from >= 0 ? `<button type="button" class="lm-link-btn lm-jump-msg" data-jump="${e.from}" title="이 장면으로 이동">#${e.from}${e.to > e.from ? `~#${e.to}` : ''}</button>` : '';
        const ko = state.ko && mail.quote && dict.texts[mail.quote] ? `<p class="lm-locker-quote-ko">${esc(dict.texts[mail.quote])}</p>` : '';
        const del = state.confirmDel === e.id;
        return `
<article class="lm-locker-card lm-locker-mail kind-${mail.kind}" data-id="${esc(e.id)}">
  <div class="lm-locker-ctop">
    <span class="lm-locker-ico" aria-hidden="true">${icon(MAIL_KIND_ICON[mail.kind] || 'chat')}</span>
    <div class="lm-locker-cname">
      <b>${esc(MAIL_KINDS[mail.kind] || '메시지')}</b>
      <span class="lm-locker-route"><span>${esc(tn(mail.from) || '누군가')}</span><span class="lm-locker-arrow" aria-label="에게">→</span><span>${esc(tn(mail.to) || '누군가')}</span></span>
    </div>
  </div>
  ${mail.quote ? `<blockquote class="lm-locker-quote">${esc(mail.quote)}</blockquote>${ko}` : ''}
  <p class="lm-locker-desc">${esc(tt(e.text))}</p>
  <div class="lm-locker-foot">
    ${range}${e.when ? `<span class="lm-locker-when">${esc(e.when)}</span>` : ''}
    <span class="lm-spacer"></span>
    ${lockerActions(del)}
  </div>
</article>`;
    };

    const mailForm = (m) => {
        const e = m?.event || {};
        const mail = e.mail || {};
        let from = mail.from || '';
        if (!m && state.person !== 'all') {
            const p = lockerPeople(data).find(x => x.key === state.person);
            if (p && (p.kind === 'user' || p.kind === 'char')) from = p.name;
        }
        return `
<article class="lm-locker-card lm-locker-form" data-id="${esc(e.id || 'new')}">
  <div class="lm-locker-grid2">
    <label class="lm-locker-f"><span>종류</span><select class="text_pole lm-mf-kind">${selectOptions(MAIL_KINDS, mail.kind || 'letter')}</select></label>
    <label class="lm-locker-f"><span>몇 번째 메시지</span><input class="text_pole lm-mf-at" type="number" min="0" value="${e.from >= 0 ? e.from : lastAt()}"></label>
    <label class="lm-locker-f"><span>보낸 사람</span><input class="text_pole lm-mf-from" value="${esc(from)}" list="lm_locker_people" maxlength="60"></label>
    <label class="lm-locker-f"><span>받는 사람</span><input class="text_pole lm-mf-to" value="${esc(mail.to || '')}" list="lm_locker_people" maxlength="60"></label>
  </div>
  <label class="lm-locker-f"><span>중요한 한 줄 (원문 그대로)</span><input class="text_pole lm-mf-quote" value="${esc(mail.quote || '')}" maxlength="200" placeholder="비워도 돼요"></label>
  <label class="lm-locker-f"><span>무슨 내용인지</span><textarea class="text_pole lm-mf-text" rows="2" placeholder="예: 깡이 린에게 보름달 밤에 등대에서 보자고 쓴 편지">${esc(e.text || '')}</textarea></label>
  <div class="lm-locker-foot">
    <span class="lm-spacer"></span>
    <button type="button" class="menu_button lm-locker-cancel">취소</button>
    <button type="button" class="menu_button lm-locker-save">저장</button>
  </div>
</article>`;
    };

    const groupHtml = (p, cards, count) => `
<section class="lm-locker-group">
  <div class="lm-locker-ghead">${lockerFace(p, tn)}<b>${esc(lockerGroupName(p, tn))}</b>${p.kind === 'user' || p.kind === 'char' ? `<span class="lm-locker-role role-${p.kind}">${LOCKER_ROLE[p.kind]}</span>` : ''}<span class="lm-count">${count}</span></div>
  <div class="lm-locker-grid">${cards}</div>
</section>`;

    const statusHtml = () => {
        if (state.tab !== 'items' || state.pair || state.q) return '';
        const inv = statusInventory(memory);
        if (!inv) return '';
        const rows = inv.rows.filter(r => {
            if (state.person === 'all') return true;
            const who = r.owner ? data.resolve(r.owner) : null;
            return who ? who.key === state.person : state.person === 'u';
        });
        if (!rows.length) return '';
        return `
<div class="lm-locker-status">
  <div class="lm-locker-shead">${icon('calendar')}<b>상태창에 적힌 소지품</b><button type="button" class="lm-link-btn lm-jump-msg" data-jump="${inv.at}">#${inv.at}</button></div>
  ${rows.map(r => `<div class="lm-locker-srow">${r.owner ? `<span class="lm-locker-sown">${esc(r.owner)}</span>` : ''}${r.money ? `<span class="lm-locker-money">${icon('coin')}${esc(r.money)}</span>` : ''}${r.items.map(x => `<span class="lm-locker-sitem">${esc(x)}</span>`).join('')}</div>`).join('')}
  <p class="lm-hint">답변마다 바뀌는 상태창을 그대로 읽어 보여줘요. 따로 저장하지는 않아요.</p>
</div>`;
    };

    const emptyText = () => {
        if (state.q) return '찾는 내용이 없어요.';
        if (state.pair) return '두 사람 사이에 주고받은 물건이나 메시지가 아직 없어요.';
        if (state.tab === 'mail') return data.mails.length ? '이 사람이 주고받은 메시지가 없어요.' : '아직 모인 메시지가 없어요. 압축하면 이야기 속 편지·문자·쪽지가 여기 모여요. 위 버튼으로 직접 넣어도 돼요.';
        if (state.tab === 'gone') return '없어진 물건이 없어요.';
        return data.items.length ? '이 사람이 가진 물건이 없어요.' : '아직 모인 물건이 없어요. 압축하면 기록부의 중요 물건이 사람별로 여기 모여요. 위 버튼으로 직접 넣어도 돼요.';
    };

    const render = () => {
        const between = inPair();
        const people = lockerPeople(data);
        if (state.person !== 'all' && !people.some(p => p.key === state.person)) state.person = 'all';
        const counts = between
            ? { items: between.items.length, mail: between.mails.length, gone: 0 }
            : { items: data.items.filter(i => !i.gone).length, mail: data.mails.length, gone: data.items.filter(i => i.gone).length };
        const tabs = [['items', 'box', '물건'], ['mail', 'envelope', '메시지'], ...(between ? [] : [['gone', 'trash', '없어진 것']])];
        if (between && state.tab === 'gone') state.tab = 'items';
        box.querySelector('.lm-locker-tabs').innerHTML = tabs.map(([id, ic, label]) => `<button type="button" role="tab" class="lm-locker-tab${state.tab === id ? ' on' : ''}" data-tab="${id}" aria-selected="${state.tab === id}">${icon(ic)}<span>${label}</span><span class="lm-count">${counts[id]}</span></button>`).join('');
        const add = box.querySelector('.lm-locker-add');
        add.hidden = state.tab === 'gone' || !!between;
        add.querySelector('span').textContent = state.tab === 'mail' ? '메시지 추가' : '물건 추가';
        const pairBox = box.querySelector('.lm-locker-pair');
        pairBox.hidden = !between;
        pairBox.innerHTML = between ? `<span><b>${esc(tn(state.pair[0]))}</b> ⇄ <b>${esc(tn(state.pair[1]))}</b> 사이에 주고받은 것</span><button type="button" class="lm-link-btn lm-locker-unpair">전체 보기</button>` : '';
        // People: the user's character first, then the bot characters, then places.
        const field = state.tab === 'mail' ? 'mails' : state.tab === 'gone' ? 'gone' : 'items';
        const chips = people.filter(p => p[field] > 0 || p.key === state.person);
        const peopleBox = box.querySelector('.lm-locker-people');
        peopleBox.hidden = !!between || chips.length < 2;
        peopleBox.innerHTML = `<button type="button" class="lm-person-chip${state.person === 'all' ? ' on' : ''}" data-person="all">전체</button>${chips.map(p => `<button type="button" class="lm-person-chip lm-locker-chip role-${p.kind}${state.person === p.key ? ' on' : ''}" data-person="${esc(p.key)}">${p.kind === 'user' ? '<span class="lm-locker-me">나</span>' : ''}<span class="lm-locker-chipname">${esc(lockerGroupName(p, tn))}</span><span class="lm-count">${p[field]}</span></button>`).join('')}`;
        const typesBox = box.querySelector('.lm-locker-types');
        const typePool = state.tab === 'mail' ? [] : shownItemsForTypes();
        const types = Object.keys(ITEM_TYPES).filter(t => typePool.some(it => it.type === t));
        if (state.type !== 'all' && !types.includes(state.type)) state.type = 'all';
        typesBox.hidden = types.length < 2;
        typesBox.innerHTML = types.length < 2 ? '' : `<button type="button" class="lm-locker-typechip${state.type === 'all' ? ' on' : ''}" data-type="all">전체</button>${types.map(t => `<button type="button" class="lm-locker-typechip${state.type === t ? ' on' : ''}" data-type="${t}">${icon(ITEM_TYPE_ICON[t])}<span>${ITEM_TYPES[t]}</span></button>`).join('')}`;

        let html = '';
        if (state.adding) html += state.adding === 'mail' ? mailForm(null) : itemForm(null);
        if (state.tab === 'mail') {
            const list = shownMails();
            html += list.length ? `<div class="lm-locker-grid">${list.map(mailCard).join('')}</div>` : (state.adding ? '' : `<div class="lm-empty">${esc(emptyText())}</div>`);
        } else {
            html += statusHtml();
            const list = shownItems(state.tab === 'gone');
            if (!list.length) {
                if (!state.adding) html += `<div class="lm-empty">${esc(emptyText())}</div>`;
            } else if (state.person === 'all' && !between) {
                const order = people.map(p => p.key);
                const groups = new Map();
                for (const it of list) {
                    const k = it.who.kind === 'none' ? '?' : it.who.key;
                    if (!groups.has(k)) groups.set(k, []);
                    groups.get(k).push(it);
                }
                html += [...groups.entries()]
                    .sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
                    .map(([k, its]) => groupHtml(people.find(p => p.key === k) || its[0].who, its.sort(byImp).map(itemCard).join(''), its.length))
                    .join('');
            } else {
                html += `<div class="lm-locker-grid">${list.sort(byImp).map(itemCard).join('')}</div>`;
            }
        }
        html += `<datalist id="lm_locker_people">${peopleOptions()}</datalist>`;
        box.querySelector('.lm-locker-list').innerHTML = html;
        renderKoButton();
    };
    const byImp = (a, b) => (b.entry.importance || 3) - (a.entry.importance || 3) || (b.entry.updatedAt ?? -1) - (a.entry.updatedAt ?? -1);
    const shownItemsForTypes = () => {
        const keep = state.type;
        state.type = 'all';
        const out = shownItems(state.tab === 'gone');
        state.type = keep;
        return out;
    };

    // 한국어로 보기: only when something shown is not Korean.
    let koBusy = false;
    const renderKoButton = () => {
        const slot = box.querySelector('.lm-locker-kobox');
        const need = lockerKoNeeds(data);
        const total = need.names.length + need.texts.length;
        if (!total) { slot.innerHTML = ''; return; }
        const missing = need.names.filter(n => !dict.names[n]).length + need.texts.filter(t => !dict.texts[t]).length;
        const label = koBusy ? '번역하는 중…' : state.ko ? '원문 보기' : '한국어로 보기';
        slot.innerHTML = `<button type="button" class="lm-toolbtn lm-locker-ko"${koBusy ? ' disabled' : ''} title="이름은 한글 읽기로, 설명은 한국어로 보여줘요. 편지·문자의 원문 한 줄은 그대로 두고 아래에 번역을 붙여요. 저장된 기억은 그대로예요">${icon('wiki')}<span>${label}</span></button>${state.ko && missing && !koBusy ? `<button type="button" class="lm-link-btn lm-locker-ko-more">새로 생긴 ${missing}개 번역</button>` : ''}`;
    };
    const runKo = async () => {
        koBusy = true;
        renderKoButton();
        try {
            const failed = await lockerKoTranslate(data, dict, (i, n) => {
                const b = box.querySelector('.lm-locker-ko span');
                if (b && n > 1) b.textContent = `번역하는 중 ${i}/${n}…`;
            });
            if (failed) toastr.warning(`${failed}개는 번역하지 못해서 원문으로 보여요.`, APP_NAME);
            state.ko = true;
            dict.on = true;
            await saveLockerKo(chatId, dict);
        } catch (err) {
            reportError('사물함 번역 실패', err);
        } finally {
            koBusy = false;
            if (box.isConnected) render();
        }
    };

    const readItemForm = (card) => ({
        key: card.querySelector('.lm-lf-key').value.trim().slice(0, 80),
        holder: card.querySelector('.lm-lf-holder').value.trim().slice(0, 60),
        type: card.querySelector('.lm-lf-type').value,
        importance: clampInt(card.querySelector('.lm-lf-imp').value, 1, 5, 3),
        value: card.querySelector('.lm-lf-val').value.trim().slice(0, 1500),
        gone: card.querySelector('.lm-lf-gone').checked,
        merge: card.querySelector('.lm-lf-merge')?.value || '',
        first: card.querySelector('.lm-lf-first').value.trim(),
        trail: [...card.querySelectorAll('.lm-lt-row')].map(r => ({
            i: Number(r.dataset.i),
            del: r.classList.contains('del'),
            to: r.querySelector('.lm-lt-to')?.value.trim().slice(0, 60) ?? null,
            at: r.querySelector('.lm-lt-at').value.trim(),
        })),
    });

    // '' is "not set"; anything else must be a message number of this chat.
    const msgNumber = (v) => {
        if (v === '') return { ok: true, n: null };
        const n = /^\d+$/.test(v) ? Number(v) : NaN;
        return Number.isSafeInteger(n) && n <= lastAt() ? { ok: true, n } : { ok: false };
    };

    const saveItem = async (card) => {
        const f = readItemForm(card);
        if (!f.key) { toastr.warning('물건 이름을 적어 주세요.'); return; }
        const first = msgNumber(f.first);
        if (!first.ok) { toastr.warning(`처음 나온 번호는 0부터 ${lastAt()}까지의 숫자로 적어 주세요. 비우면 자동이에요.`); return; }
        const steps = [];
        for (const r of f.trail) {
            const n = msgNumber(r.at);
            if (!r.del && !n.ok) { toastr.warning(`기록의 번호는 0부터 ${lastAt()}까지의 숫자로 적어 주세요.`); return; }
            if (!r.del && r.to === '') { toastr.warning('기록의 가진 사람·장소가 비어 있어요. 필요 없으면 지우기를 눌러 주세요.'); return; }
            steps.push({ ...r, n: n.n });
        }
        const id = card.dataset.id;
        const at = lastAt();
        const ok = await save(id === 'new' ? '사물함: 물건 추가' : '사물함: 물건 고치기', () => {
            let e = memory.ledger.entries.find(x => x.id === id);
            if (!e) {
                e = { id: newId(), cat: 'item', key: f.key, value: f.value || f.key, importance: f.importance, pinned: false, status: 'open', updatedAt: at, knownBy: [], due: '', manual: true };
                memory.ledger.entries.push(e);
            }
            if (steps.length && Array.isArray(e.trail)) {
                const byI = new Map(steps.map(r => [r.i, r]));
                e.trail = e.trail.flatMap((t, i) => {
                    const r = byI.get(i);
                    if (!r) return [t];
                    if (r.del) return [];
                    const step = { ...t, ...(r.to !== null ? { to: r.to } : {}), at: r.n, manual: true };
                    if (r.n === null) delete step.at;
                    return [step];
                });
            }
            if (first.n === null) delete e.firstAt;
            else e.firstAt = first.n;
            const before = e.holder || '';
            e.key = f.key;
            e.value = f.value || e.value || f.key;
            e.importance = f.importance;
            e.type = f.type;
            // Added or edited by hand: the summary and the memory clean-up no longer remove it.
            e.manual = true;
            if (normName(f.holder) !== normName(before)) {
                if (f.holder) e.trail = [...(e.trail || []), { from: before, to: f.holder, how: '', at: id === 'new' && first.n !== null ? first.n : at, manual: true }].slice(-12);
                e.holder = f.holder;
            }
            if (f.holder) delete e.noGuess;
            else e.noGuess = true;
            if (f.gone !== !!e.gone) {
                if (f.gone) e.trail = [...(e.trail || []), { from: e.holder || '', to: '', how: 'lost', at, manual: true }].slice(-12);
                e.gone = f.gone;
                if (!f.gone && e.status === 'closed') e.status = 'open';
            }
            if (f.merge) {
                const other = memory.ledger.entries.find(x => x.id === f.merge);
                if (other) {
                    e.aliases = [...new Set([...(e.aliases || []), other.key, ...(other.aliases || [])])].filter(a => a !== e.key).slice(0, 8);
                    e.trail = [...(other.trail || []), ...(e.trail || [])].sort((a, b) => (a.at ?? -1) - (b.at ?? -1)).slice(-12);
                    if (other.value && !e.value.includes(other.value)) e.value = `${e.value} ${other.value}`.slice(0, 1500);
                    e.importance = Math.max(e.importance, other.importance || 3);
                    memory.ledger.entries.splice(memory.ledger.entries.indexOf(other), 1);
                }
            }
            e.updatedAt = Math.max(e.updatedAt ?? -1, memory.cursor ?? -1);
        });
        if (!ok) return;
        state.editing = null;
        state.adding = null;
        render();
        toastr.success('사물함에 저장했어요.', APP_NAME, { timeOut: 2500 });
    };

    const saveMail = async (card) => {
        const kind = card.querySelector('.lm-mf-kind').value;
        const at = clampInt(card.querySelector('.lm-mf-at').value, 0, lastAt(), lastAt());
        const from = card.querySelector('.lm-mf-from').value.trim().slice(0, 60);
        const to = card.querySelector('.lm-mf-to').value.trim().slice(0, 60);
        const quote = card.querySelector('.lm-mf-quote').value.trim().slice(0, 200);
        const text = card.querySelector('.lm-mf-text').value.trim().slice(0, 1500);
        if (!text && !quote) { toastr.warning('내용이나 중요한 한 줄 중 하나는 적어 주세요.'); return; }
        const id = card.dataset.id;
        const ok = await save(id === 'new' ? '사물함: 메시지 추가' : '사물함: 메시지 고치기', () => {
            let e = memory.events.find(x => x.id === id);
            const gist = text || `${from || '누군가'} → ${to || '누군가'}: "${quote}"`;
            if (!e) {
                e = { id: newId(), from: at, to: at, episodeId: '', text: gist, characters: [from, to].filter(Boolean), place: '', items: [], keywords: [], tags: [], when: '', importance: 3 };
                memory.events.push(e);
            }
            if (e.from !== at) { e.from = at; e.to = Math.max(at, e.to ?? at); }
            e.text = gist;
            e.characters = [...new Set([...asList(e.characters), from, to].filter(Boolean))];
            e.mail = { kind, from, to, quote, manual: true };
        });
        if (!ok) return;
        state.editing = null;
        state.adding = null;
        render();
        toastr.success('사물함에 저장했어요.', APP_NAME, { timeOut: 2500 });
    };

    box.addEventListener('input', (event) => {
        if (!event.target.classList.contains('lm-locker-q')) return;
        state.q = event.target.value.normalize('NFKC').toLowerCase().trim();
        render();
    });
    box.addEventListener('click', async (event) => {
        const t = event.target;
        const jump = t.closest('.lm-jump-msg');
        if (jump) {
            const n = Number(jump.dataset.jump);
            await popup?.completeCancelled();
            return jumpToMessage(n);
        }
        const tabBtn = t.closest('.lm-locker-tab');
        if (tabBtn) {
            state.tab = tabBtn.dataset.tab;
            state.editing = null;
            state.adding = null;
            state.type = 'all';
            return render();
        }
        const chip = t.closest('.lm-person-chip');
        if (chip) { state.person = chip.dataset.person; return render(); }
        const typeChip = t.closest('.lm-locker-typechip');
        if (typeChip) { state.type = typeChip.dataset.type; return render(); }
        if (t.closest('.lm-locker-unpair')) { state.pair = null; return render(); }
        if (t.closest('.lm-locker-ko-more')) return runKo();
        if (t.closest('.lm-locker-ko')) {
            if (state.ko) {
                state.ko = false;
                dict.on = false;
                await saveLockerKo(chatId, dict);
                return render();
            }
            const need = lockerKoNeeds(data);
            const missing = need.names.filter(n => !dict.names[n]).length + need.texts.filter(x => !dict.texts[x]).length;
            if (!missing) {
                state.ko = true;
                dict.on = true;
                await saveLockerKo(chatId, dict);
                return render();
            }
            return runKo();
        }
        if (t.closest('.lm-locker-add')) {
            state.adding = state.tab === 'mail' ? 'mail' : 'item';
            state.editing = null;
            render();
            box.querySelector('.lm-locker-form input')?.focus();
            return;
        }
        const card = t.closest('.lm-locker-card');
        if (!card) return;
        const id = card.dataset.id;
        if (t.closest('.lm-locker-cancel')) {
            state.editing = null;
            state.adding = null;
            return render();
        }
        const tdel = t.closest('.lm-lt-del');
        if (tdel) {
            const row = tdel.closest('.lm-lt-row');
            row.classList.toggle('del');
            const gone = row.classList.contains('del');
            tdel.title = gone ? '되살리기' : '이 기록 지우기';
            tdel.setAttribute('aria-label', tdel.title);
            // A struck row shows ↩ so it is clear that pressing again brings it back (v2.7.8).
            tdel.innerHTML = icon(gone ? 'undo' : 'trash');
            row.querySelectorAll('input').forEach(x => { x.disabled = gone; });
            return;
        }
        if (t.closest('.lm-locker-save')) return card.querySelector('.lm-lf-key') ? saveItem(card) : saveMail(card);
        if (t.closest('.lm-locker-edit')) {
            state.editing = id;
            state.adding = null;
            state.confirmDel = null;
            render();
            box.querySelector(`.lm-locker-form[data-id="${CSS.escape(id)}"] input`)?.focus();
            return;
        }
        if (t.closest('.lm-locker-del')) {
            if (state.confirmDel !== id) {
                state.confirmDel = id;
                return render();
            }
            state.confirmDel = null;
            const isMail = card.classList.contains('lm-locker-mail');
            await save(isMail ? '사물함: 메시지 지우기' : '사물함: 물건 지우기', () => {
                if (isMail) {
                    const e = memory.events.find(x => x.id === id);
                    // A message that came with a summary stays an event; only its message part goes.
                    if (e?.mail?.manual && !e.episodeId) memory.events.splice(memory.events.indexOf(e), 1);
                    else if (e) delete e.mail;
                } else {
                    const i = memory.ledger.entries.findIndex(x => x.id === id);
                    if (i >= 0) memory.ledger.entries.splice(i, 1);
                }
            });
            return render();
        }
        if (t.closest('.lm-locker-remember')) {
            const it = data.items.find(x => x.entry.id === id);
            const m = data.mails.find(x => x.event.id === id);
            const text = it
                ? `${it.entry.key}: ${it.entry.value}${it.entry.holder && !it.gone ? ` (지금 가진 사람: ${it.entry.holder})` : ''}${it.gone ? ' (지금은 없음)' : ''}`
                : m ? `${m.event.mail.from || '누군가'} → ${m.event.mail.to || '누군가'} ${MAIL_KINDS[m.event.mail.kind] || '메시지'}: ${m.event.mail.quote ? `"${m.event.mail.quote}" ` : ''}${m.event.text}` : '';
            if (!text) return;
            const done = await saveMustRemember(text, { key: `사물함: ${it ? it.entry.key : MAIL_KINDS[m.event.mail.kind]}`, at: it ? (it.first ?? null) : m.event.from });
            if (done) {
                data = lockerData(memory);
                render();
            }
        }
    });

    // From a relationship card: start where there is something to see.
    if (pair && tab === 'items') {
        const b = inPair();
        if (b && !b.items.length && b.mails.length) state.tab = 'mail';
    }
    render();
    popup = new c.Popup(root, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true, allowVerticalScrolling: true, leftAlign: true });
    await popup.show();
}

// ---------------------------------------------------------------- 관계도: 주고받은 것
// A small button on each relationship card when the two people gave each other something or wrote
// to each other. Added to the cards after they are drawn (and again when they are redrawn), so the
// cards themselves stay as they are.
function decorateRelationLocker(root, memory) {
    if (!root || !memory || !getSettings().lockerEnabled) return;
    const apply = () => {
        const cards = root.querySelectorAll('.lm-rel-card[data-a][data-b]');
        if (!cards.length) return;
        const graph = relationGraph(memory);
        const names = new Map(graph.nodes.map(n => [n.key, n.name]));
        const data = lockerData(memory);
        cards.forEach(card => {
            if (card.querySelector('.lm-locker-relfoot')) return;
            const a = names.get(card.dataset.a);
            const b = names.get(card.dataset.b);
            if (!a || !b) return;
            const { count } = lockerBetween(memory, a, b, data);
            if (!count) return;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'lm-link-btn lm-locker-link';
            btn.title = '두 사람이 주고받은 물건과 편지·문자를 사물함에서 봐요';
            btn.innerHTML = `${icon('locker')}<span>주고받은 것 ${count}</span>`;
            btn.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                openLocker({ pair: [a, b], memory });
            });
            // One card holds every line between the two people; the link goes under all of them.
            const row = document.createElement('div');
            row.className = 'lm-locker-relfoot';
            row.appendChild(btn);
            card.appendChild(row);
        });
    };
    apply();
    if (typeof MutationObserver === 'undefined') return;
    root.querySelectorAll('.lm-rel-list').forEach(list => {
        if (list.dataset.lmLocker) return;
        list.dataset.lmLocker = '1';
        new MutationObserver(apply).observe(list, { childList: true });
    });
}

// ---------------------------------------------------------------- 기억장 tab
function lockerTabHtml(memory) {
    if (!getSettings().lockerEnabled) return '<div class="lm-empty">설정 → 챙길 것 탭의 \'사물함\'이 꺼져 있어요.</div>';
    const data = lockerData(memory);
    const people = lockerPeople(data).filter(p => p.items + p.mails > 0);
    const tn = (n) => n;
    const rows = people.map(p => {
        const its = data.items.filter(it => !it.gone && (it.who.kind === 'none' ? '?' : it.who.key) === p.key).slice(0, 6);
        return `<div class="lm-locker-mini">${lockerFace(p, tn)}<div><b>${esc(lockerGroupName(p, tn))}</b>${p.kind === 'user' || p.kind === 'char' ? ` <span class="lm-locker-role role-${p.kind}">${LOCKER_ROLE[p.kind]}</span>` : ''}<div class="lm-hint">${its.length ? its.map(it => esc(it.entry.key)).join(', ') : ''}${p.items > its.length ? ` 외 ${p.items - its.length}개` : ''}${p.mails ? `${its.length ? ' · ' : ''}메시지 ${p.mails}개` : ''}</div></div></div>`;
    }).join('');
    return `
<p class="lm-hint lm-pane-intro">물건은 사람별로, 이야기 속 편지·문자는 보낸 사람과 받는 사람별로 모아 둔 곳이에요. 고치기·추가·합치기는 사물함 창에서 해요.</p>
<div class="lm-locker-tabtools"><button type="button" class="menu_button lm-btn lm-btn-primary" id="lm_open_locker">${icon('locker')}<span>사물함 열기</span></button><span class="lm-hint">물건 ${data.items.filter(i => !i.gone).length}개 · 메시지 ${data.mails.length}개 · 없어진 것 ${data.items.filter(i => i.gone).length}개</span></div>
${rows ? `<div class="lm-locker-minis">${rows}</div>` : '<div class="lm-empty">아직 모인 물건이나 메시지가 없어요. 압축하면 여기 모여요.</div>'}`;
}
