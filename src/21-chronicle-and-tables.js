// ---------------------------------------------------------------- in-story chronicle ("연표")

function chronicleGroups(memory) {
    const ids = new Set(memory.timeline.map(n => n.id));
    const contains = (n, i) => i !== null && i !== undefined && i >= 0 && n.from >= 0 && i >= n.from && i <= n.to;
    const groups = [];
    for (const n of memory.timeline) {
        const events = (memory.events || [])
            .filter(e => (e.episodeId && ids.has(e.episodeId)) ? e.episodeId === n.id : contains(n, e.from))
            .sort((a, b) => (b.importance - a.importance) || (a.from - b.from))
            .slice(0, 6)
            .sort((a, b) => a.from - b.from);
        const hooks = (memory.hooks || []).filter(h => contains(n, h.from)).map(h => ({ ...h, mark: 'add' }));
        const paid = (memory.hooks || []).filter(h => h.status === 'resolved' && contains(n, h.resolvedAt)).map(h => ({ ...h, mark: 'paid' }));
        const item = { node: n, events, hooks: [...hooks, ...paid] };
        const when = String(n.when || '').trim();
        const prev = groups[groups.length - 1];
        if (prev && (!when || when === prev.when)) prev.items.push(item);
        else groups.push({ when, items: [item] });
    }
    return groups;
}

function chronicleHtml(memory) {
    const groups = chronicleGroups(memory);
    const sc = memory.ledger.scene || {};
    const now = [sc.time, sc.place].filter(Boolean).join(', ');
    const item = ({ node: n, events, hooks }) => `
<article class="lm-chron-node imp-${n.importance}${n.starred ? ' starred' : ''}" data-text="${esc(`${n.title} ${n.text} ${events.map(e => e.text).join(' ')}`.toLowerCase())}">
  <header>
    <b data-tr>${esc(n.title)}</b>
    ${n.starred ? '<span class="lm-chip lm-chip-star">★ 중요</span>' : ''}
    <span class="lm-spacer"></span>
    ${n.from >= 0 ? `<button type="button" class="lm-chron-jump" data-jump="${n.from}" title="이 장면으로 이동">#${n.from}~#${n.to}</button>` : '<span class="lm-range">이전 채팅</span>'}
  </header>
  <p class="lm-chron-text" data-tr>${esc(n.text)}</p>
  ${events.length || hooks.length ? `<ul class="lm-chron-ev">
    ${events.map(e => `<li><span data-tr>${esc(e.text)}</span>${e.when && e.when !== n.when ? `<em>${esc(e.when)}</em>` : ''}</li>`).join('')}
    ${hooks.map(h => `<li class="lm-chron-hook ${h.mark}"><b>${h.mark === 'paid' ? '복선 회수' : '복선'}</b><span data-tr>${esc(h.mark === 'paid' && h.how ? `${h.text} → ${h.how}` : h.text)}</span></li>`).join('')}
  </ul>` : ''}
</article>`;
    return `
<div class="lm-root lm-chron">
  <div class="lm-pop-head">
    <h3>${icon('calendar')}연표</h3>
    ${memory.timeline.length && needsTranslation(memory) ? `<button type="button" class="lm-toolbtn" id="lm_chron_ko">${icon('wiki')}<span>한국어로 보기</span></button>` : ''}
  </div>
  ${memory.timeline.length ? `
  <p class="lm-hint">요약에 적힌 작중 시간으로 묶었어요. 시간이 안 적힌 장면은 바로 앞 날짜에 이어 붙였어요.</p>
  <div class="lm-search">${icon('search')}<input class="text_pole lm-filter" id="lm_chron_filter" placeholder="연표에서 찾기" aria-label="연표에서 찾기"></div>
  ${memory.saga.text.trim() ? `<details class="lm-chron-saga"><summary>그 전 이야기</summary><p data-tr>${esc(memory.saga.text.trim())}</p></details>` : ''}
  <ol class="lm-chron-list">
    ${groups.map(g => `<li class="lm-chron-day"><div class="lm-chron-when">${g.when ? `<span data-tr>${esc(g.when)}</span>` : '<span class="lm-muted">때를 알 수 없음</span>'}</div><div class="lm-chron-items">${g.items.map(item).join('')}</div></li>`).join('')}
  </ol>
  ${now ? `<div class="lm-chron-now"><b>지금</b><span data-tr>${esc(now)}</span></div>` : ''}` : '<div class="lm-empty">아직 기억한 장면이 없어요. 압축하면 작중 시간 순서로 여기 쌓여요.</div>'}
</div>`;
}

async function openChronicle(memory = getMemory(false), { onJump = null } = {}) {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const c = ctx();
    const root = document.createElement('div');
    root.innerHTML = chronicleHtml(memory || emptyMemory());
    applyThemeMode(root.firstElementChild);
    const popup = new c.Popup(root, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true, allowVerticalScrolling: true, leftAlign: true });
    let jumpTo = null;
    root.addEventListener('click', (event) => {
        const ko = event.target.closest('#lm_chron_ko');
        if (ko) { toggleTranslation(root, ko); return; }
        const jump = event.target.closest('[data-jump]');
        if (jump) {
            jumpTo = Number(jump.dataset.jump);
            popup.completeAffirmative();
            return;
        }
        const text = event.target.closest('.lm-chron-text');
        if (text) text.classList.toggle('open');
    });
    const filter = root.querySelector('#lm_chron_filter');
    filter?.addEventListener('input', () => {
        const q = filter.value.trim().toLowerCase();
        root.querySelectorAll('.lm-chron-node').forEach(el => { el.hidden = !!q && !el.dataset.text.includes(q) && !el.textContent.toLowerCase().includes(q); });
        root.querySelectorAll('.lm-chron-day').forEach(day => { day.hidden = ![...day.querySelectorAll('.lm-chron-node')].some(el => !el.hidden); });
    });
    await popup.show();
    if (jumpTo !== null) await (onJump ? onJump(jumpTo) : jumpToMessage(jumpTo));
}

// ---------------------------------------------------------------- timeline table ("표로 보기")

const TTABLE_COLS = {
    scene: [
        ['n', '순서'], ['when', '작중 시간'], ['place', '장소'], ['who', '인물'], ['title', '제목'], ['text', '내용'], ['imp', '중요도'], ['range', '메시지'],
    ],
    event: [
        ['n', '순서'], ['when', '작중 시간'], ['place', '장소'], ['who', '인물'], ['text', '사건'], ['scene', '장면'], ['imp', '중요도'], ['range', '메시지'],
    ],
};

function uniqueTop(list, max) {
    const count = new Map();
    for (const v of list) {
        const k = String(v || '').trim();
        if (k) count.set(k, (count.get(k) || 0) + 1);
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([k]) => k);
}

// Rows for the table. Scene mode: one row per episode/chapter with places and people
// gathered from its events. Event mode: one row per event, oldest first.
function timelineTableRows(memory, mode = 'scene') {
    const groups = chronicleGroups(memory);
    const rows = [];
    let n = 0;
    let lastWhen = '';
    for (const g of groups) {
        for (const { node, events } of g.items) {
            const all = (memory.events || []).filter(e => e.episodeId === node.id || (!e.episodeId && node.from >= 0 && e.from >= node.from && e.from <= node.to));
            const when = String(node.when || '').trim() || '';
            if (mode === 'event') {
                const list = (all.length ? all : events).slice().sort((a, b) => (a.from - b.from));
                for (const e of list) {
                    const own = String(e.when || '').trim();
                    const w = own || when || lastWhen;
                    rows.push({
                        n: ++n, when: w, carried: !own && !!w, place: e.place || '',
                        who: (e.characters || []).join(', '), text: e.text, scene: node.title,
                        imp: e.importance || 3, from: e.from ?? node.from, to: e.to ?? node.to, starred: false,
                    });
                    if (w) lastWhen = w;
                }
                continue;
            }
            rows.push({
                n: ++n, when, carried: !when && !!g.when, place: uniqueTop(all.map(e => e.place), 2).join(', '),
                who: uniqueTop(all.flatMap(e => e.characters || []), 5).join(', '), title: node.title, text: node.text,
                imp: node.importance || 3, from: node.from, to: node.to, tier: node.tier, starred: !!node.starred,
            });
            if (when) lastWhen = when;
        }
    }
    // Scenes without their own time inherit the group's time, shown dimmed.
    if (mode === 'scene') {
        let cur = '';
        for (const r of rows) { if (r.when) cur = r.when; else if (cur) { r.when = cur; r.carried = true; } }
    }
    return rows;
}

function ttRange(r) {
    return r.from === -1 ? '이전 채팅' : r.from < 0 ? '-' : r.from === r.to ? `#${r.from}` : `#${r.from}~#${r.to}`;
}

function timelineTableText(rows, mode, format) {
    const cols = TTABLE_COLS[mode];
    const val = (r, k) => k === 'range' ? ttRange(r) : k === 'imp' ? '★'.repeat(r.imp) : String(r[k] ?? '');
    if (format === 'csv') {
        const q = v => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
        return '﻿' + [cols.map(c => c[1]), ...rows.map(r => cols.map(c => val(r, c[0])))].map(line => line.map(v => q(String(v))).join(',')).join('\n');
    }
    const cell = v => String(v).replace(/\|/g, '\\|').replace(/\s*\n+\s*/g, ' ');
    return [
        `| ${cols.map(c => c[1]).join(' | ')} |`,
        `| ${cols.map(() => '---').join(' | ')} |`,
        ...rows.map(r => `| ${cols.map(c => cell(val(r, c[0]))).join(' | ')} |`),
    ].join('\n');
}

function timelineTableBody(rows, mode) {
    const cols = TTABLE_COLS[mode];
    if (!rows.length) return `<tr><td colspan="${cols.length}" class="lm-tt-none">${mode === 'event' ? '따로 기록된 사건이 없어요. 장면별로 보거나, 설정 → 요약에서 사건 기록을 켜 주세요.' : '아직 기억한 장면이 없어요.'}</td></tr>`;
    const td = (r, k) => {
        switch (k) {
            case 'n': return `<td class="lm-tt-n">${r.n}</td>`;
            case 'when': return `<td class="lm-tt-when${r.carried ? ' carried' : ''}">${r.when ? `<span data-tr>${esc(r.when)}</span>` : '<span class="lm-muted">-</span>'}</td>`;
            case 'place': return `<td class="lm-tt-place">${r.place ? `<span data-tr>${esc(r.place)}</span>` : '<span class="lm-muted">-</span>'}</td>`;
            case 'who': return `<td class="lm-tt-who">${r.who ? `<span data-tr>${esc(r.who)}</span>` : '<span class="lm-muted">-</span>'}</td>`;
            case 'title': return `<td class="lm-tt-title"><b data-tr>${esc(r.title)}</b>${r.tier === 'chapter' ? '<span class="lm-chip lm-chip-chapter">챕터</span>' : ''}${r.starred ? '<span class="lm-chip lm-chip-star">★</span>' : ''}</td>`;
            case 'scene': return `<td class="lm-tt-scene"><span data-tr>${esc(r.scene)}</span></td>`;
            case 'text': return `<td class="lm-tt-text"><div class="lm-tt-clip" data-tr>${esc(r.text)}</div></td>`;
            case 'imp': return `<td class="lm-tt-imp" title="중요도 ${r.imp}">${'★'.repeat(r.imp)}<span class="lm-tt-off">${'★'.repeat(5 - r.imp)}</span></td>`;
            case 'range': return `<td class="lm-tt-range">${r.from >= 0 ? `<button type="button" class="lm-chron-jump" data-jump="${r.from}" title="이 장면으로 이동">${ttRange(r)}</button>` : `<span class="lm-muted">${ttRange(r)}</span>`}</td>`;
            default: return '<td></td>';
        }
    };
    return rows.map(r => `<tr class="imp-${r.imp}" data-text="${esc(Object.values(r).join(' ').toLowerCase())}">${cols.map(([k, label]) => td(r, k).replace('<td ', `<td data-label="${esc(label)}" `)).join('')}</tr>`).join('');
}

function timelineTableHead(mode, sort) {
    const sortable = new Set(['n', 'when', 'place', 'imp']);
    return `<tr>${TTABLE_COLS[mode].map(([k, label]) => sortable.has(k)
        ? `<th class="lm-tt-${k}" aria-sort="${sort.key === k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="lm-tt-sort" data-sort="${k}">${label}<span class="lm-tt-arrow">${sort.key === k ? (sort.dir > 0 ? '▲' : '▼') : ''}</span></button></th>`
        : `<th class="lm-tt-${k}">${label}</th>`).join('')}</tr>`;
}

// ---------------------------------------------------------------- timeline graph ("연표 그래프")

// Pulls a year (or year + month) out of a free-text in-story time, for the era band.
function storyEra(when) {
    const w = String(when || '');
    const y = w.match(/(\d{1,4})\s*년/) || w.match(/\b(1\d{3}|20\d{2}|21\d{2})\b/) || w.match(/(?:year|yr\.?)\s*(\d{1,4})/i);
    if (y) return `${y[1]}년`;
    const d = w.match(/(\d+)\s*일\s*째/) || w.match(/\bday\s*(\d+)/i);
    if (d) return `${d[1]}일째`;
    return '';
}

// One column per in-story time (chronicle group), one row per character or place.
// Events that share several lanes get a vertical connector so you can follow who was there.
function timelineGraphData(memory, laneBy = 'who', maxLanes = 8) {
    const groups = chronicleGroups(memory);
    const slots = groups.map((g, i) => ({ i, when: g.when, era: storyEra(g.when) }));
    let lastEra = '';
    for (const sl of slots) { if (sl.era) lastEra = sl.era; else sl.era = lastEra; }
    const scenes = [];
    const events = [];
    groups.forEach((g, i) => {
        for (const { node } of g.items) {
            scenes.push({ slot: i, node });
            const own = (memory.events || []).filter(e => e.episodeId === node.id || (!e.episodeId && node.from >= 0 && e.from >= node.from && e.from <= node.to));
            for (const e of own.slice().sort((a, b) => a.from - b.from)) events.push({ slot: i, e, scene: node.title });
        }
    });
    const keysOf = (e) => laneBy === 'place' ? [String(e.place || '').trim()].filter(Boolean) : [...new Set((e.characters || []).map(x => String(x).trim()).filter(Boolean))];
    const count = new Map();
    for (const { e } of events) for (const k of keysOf(e)) count.set(k, (count.get(k) || 0) + 1);
    const ranked = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    const lanes = ranked.slice(0, maxLanes);
    const other = ranked.length > maxLanes || events.some(({ e }) => !keysOf(e).length);
    if (other) lanes.push(laneBy === 'place' ? '그 밖의 곳' : '그 밖의 인물');
    for (const ev of events) {
        const ks = keysOf(ev.e);
        const hit = ks.filter(k => lanes.includes(k)).map(k => lanes.indexOf(k));
        ev.lanes = [...new Set(hit.length === ks.length && ks.length ? hit : [...hit, lanes.length - 1])].sort((a, b) => a - b);
    }
    return { slots, scenes, events, lanes };
}

// The era band already shows the year, so the column header drops it.
function shortWhen(slot) {
    const w = String(slot.when || '').trim();
    if (!w) return '?';
    const y = String(slot.era || '').match(/^(\d+)년$/);
    const cut = y ? w.replace(new RegExp(`^\\s*${y[1]}\\s*년\\s*,?\\s*`), '').replace(new RegExp(`\\b${y[1]}\\b[,.\\s]*`), '').trim() : w;
    return cut || w;
}

function timelineGraphSvg(data, { minImp = 1, q = '' } = {}) {
    const { slots, scenes, events, lanes } = data;
    const SW = 132, ERA = slots.some(s => s.era) ? 24 : 0, WH = 34, SCENE = 40, LH = 44, PAD = 8;
    const width = Math.max(slots.length, 1) * SW;
    const top = ERA + WH;
    const laneY = (l) => top + SCENE + l * LH + LH / 2;
    const height = top + SCENE + lanes.length * LH + PAD;
    const out = [];
    const clip = (str, px) => { const t = String(str || ''); const n = Math.max(2, Math.floor(px / 12)); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
    const match = (text) => !q || String(text).toLowerCase().includes(q);
    // lane stripes
    lanes.forEach((_, l) => { if (l % 2 === 0) out.push(`<rect class="lm-tg-stripe" x="0" y="${top + SCENE + l * LH}" width="${width}" height="${LH}"/>`); });
    // era band + slot headers + gridlines
    let eraStart = 0;
    slots.forEach((sl, i) => {
        const x = i * SW;
        const newEra = i === 0 || sl.era !== slots[i - 1].era;
        out.push(`<line class="lm-tg-grid${newEra && i ? ' era' : ''}" x1="${x}" y1="${newEra ? 0 : ERA}" x2="${x}" y2="${height}"/>`);
        out.push(`<text class="lm-tg-when${sl.when ? '' : ' none'}" x="${x + SW / 2}" y="${ERA + 21}" text-anchor="middle"><title>${esc(sl.when || '때를 알 수 없음')}</title>${esc(clip(shortWhen(sl), SW - 12))}</text>`);
        const last = i === slots.length - 1 || slots[i + 1].era !== sl.era;
        if (ERA && last) {
            const x0 = eraStart * SW, w = (i + 1) * SW - x0;
            if (sl.era) out.push(`<rect class="lm-tg-era" x="${x0 + 2}" y="3" width="${w - 4}" height="${ERA - 6}" rx="6"/><text class="lm-tg-era-t" x="${x0 + 10}" y="${ERA - 8}">${esc(clip(sl.era, w - 16))}</text>`);
            eraStart = i + 1;
        }
    });
    out.push(`<line class="lm-tg-base" x1="0" y1="${top}" x2="${width}" y2="${top}"/>`);
    // scene bars
    slots.forEach((sl, i) => {
        const here = scenes.filter(s => s.slot === i);
        const bw = (SW - 8) / Math.max(here.length, 1);
        here.forEach((s, k) => {
            const n = s.node, x = i * SW + 4 + k * bw;
            const dim = (n.importance || 3) < minImp || !match(`${n.title} ${n.text}`);
            out.push(`<g class="lm-tg-scene imp-${n.importance || 3}${n.starred ? ' starred' : ''}${dim ? ' dim' : ''}" data-tg="s${scenes.indexOf(s)}" tabindex="0" role="button" aria-label="${esc(`장면: ${n.title}`)}"><rect x="${x + 1}" y="${top + 7}" width="${Math.max(bw - 2, 4)}" height="${SCENE - 14}" rx="5"/>${bw > 26 ? `<text x="${x + 7}" y="${top + SCENE / 2 + 4}">${esc(clip(n.title, bw - 12))}</text>` : ''}</g>`);
        });
    });
    // events: same x across every lane they touch
    slots.forEach((sl, i) => {
        const here = events.filter(ev => ev.slot === i);
        here.forEach((ev, j) => {
            const x = i * SW + (j + 1) * SW / (here.length + 1);
            const imp = ev.e.importance || 3;
            const dim = imp < minImp || !match(`${ev.e.text} ${ev.e.place || ''} ${(ev.e.characters || []).join(' ')} ${ev.scene}`);
            const ys = ev.lanes.map(laneY);
            const idx = events.indexOf(ev);
            const r = 3 + imp;
            out.push(`<g class="lm-tg-ev imp-${imp}${dim ? ' dim' : ''}" data-tg="e${idx}" tabindex="0" role="button" aria-label="${esc(`사건: ${ev.e.text}`)}">`
                + (ys.length > 1 ? `<line class="lm-tg-link" x1="${x}" y1="${ys[0]}" x2="${x}" y2="${ys[ys.length - 1]}"/>` : '')
                + ys.map(y => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')
                + `<circle class="lm-tg-hit" cx="${x}" cy="${ys[0]}" r="${r + 6}"/></g>`);
        });
    });
    return `<svg class="lm-tg-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="연표 그래프">${out.join('')}</svg>`;
}

function timelineGraphLabels(data) {
    const { slots, lanes } = data;
    const ERA = slots.some(s => s.era) ? 24 : 0;
    return `<div class="lm-tg-label head" style="height:${ERA + 34}px"></div><div class="lm-tg-label scene" style="height:40px">장면</div>${lanes.map((l, i) => `<div class="lm-tg-label${i % 2 === 0 ? ' odd' : ''}" style="height:44px" title="${esc(l)}" data-tr>${esc(l)}</div>`).join('')}`;
}

function timelineGraphDetail(data, key) {
    if (!key) return '<p class="lm-hint lm-tg-tip">점이나 장면 막대를 누르면 여기에 자세히 보여줘요. 점이 클수록 중요한 사건이고, 세로선은 같은 사건에 함께 있던 인물(장소)을 이어요.</p>';
    if (key[0] === 's') {
        const { node: n, slot } = data.scenes[Number(key.slice(1))] || {};
        if (!n) return '';
        return `<div class="lm-tg-card"><header><span class="lm-chip lm-chip-${n.tier}">${n.tier === 'chapter' ? '챕터' : '장면'}</span><b data-tr>${esc(n.title)}</b><span class="lm-tg-when-chip" data-tr>${esc(n.when || data.slots[slot]?.when || '')}</span><span class="lm-spacer"></span>${n.from >= 0 ? `<button type="button" class="lm-chron-jump" data-jump="${n.from}">#${n.from}~#${n.to}</button>` : ''}</header><p data-tr>${esc(n.text)}</p></div>`;
    }
    const ev = data.events[Number(key.slice(1))];
    if (!ev) return '';
    const e = ev.e;
    return `<div class="lm-tg-card"><header><span class="lm-tt-imp">${'★'.repeat(e.importance || 3)}</span><span class="lm-tg-when-chip" data-tr>${esc(e.when || data.slots[ev.slot]?.when || '')}</span>${e.place ? `<span class="lm-chip" data-tr>${esc(e.place)}</span>` : ''}<span class="lm-spacer"></span>${e.from >= 0 ? `<button type="button" class="lm-chron-jump" data-jump="${e.from}">#${e.from}</button>` : ''}</header><p data-tr>${esc(e.text)}</p><div class="lm-hint">${(e.characters || []).length ? `<span data-tr>${esc(e.characters.join(', '))}</span> · ` : ''}장면 <span data-tr>${esc(ev.scene)}</span></div></div>`;
}

async function openTimelineTable(memory = getMemory(false), { onJump = null, view = 'table' } = {}) {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const c = ctx();
    memory = memory || emptyMemory();
    const hasEvents = (memory.events || []).length > 0;
    const state = { view, mode: 'scene', lane: 'who', sort: { key: 'n', dir: 1 }, q: '', minImp: 1, pick: null };
    const root = document.createElement('div');
    root.innerHTML = `
<div class="lm-root lm-tt">
  <div class="lm-pop-head">
    <h3>${icon('calendar')}타임라인</h3>
    <div class="lm-tt-seg lm-tt-view" role="radiogroup" aria-label="보기 방식">
      <button type="button" class="lm-tt-segbtn" data-view="graph" role="radio">${icon('graph')}연표 그래프</button>
      <button type="button" class="lm-tt-segbtn" data-view="table" role="radio">${icon('table')}표</button>
    </div>
    ${memory.timeline.length && needsTranslation(memory) ? `<button type="button" class="lm-toolbtn" id="lm_chron_ko">${icon('wiki')}<span>한국어로 보기</span></button>` : ''}
  </div>
  <div class="lm-tt-bar">
    <div class="lm-tt-seg lm-tt-for-graph" role="radiogroup" aria-label="줄 나누기">
      <button type="button" class="lm-tt-segbtn on" data-lane="who" role="radio" aria-checked="true">인물별</button>
      <button type="button" class="lm-tt-segbtn" data-lane="place" role="radio" aria-checked="false">장소별</button>
    </div>
    <div class="lm-tt-seg lm-tt-for-table" role="radiogroup" aria-label="보기 단위">
      <button type="button" class="lm-tt-segbtn on" data-mode="scene" role="radio" aria-checked="true">장면별</button>
      <button type="button" class="lm-tt-segbtn" data-mode="event" role="radio" aria-checked="false" ${hasEvents ? '' : 'disabled title="기록된 사건이 없어요"'}>사건별</button>
    </div>
    <label class="lm-tt-imp-filter">중요도 <select class="text_pole lm-quiet" id="lm_tt_imp"><option value="1">전부</option><option value="3">★3 이상</option><option value="4">★4 이상</option><option value="5">★5만</option></select></label>
    <div class="lm-search">${icon('search')}<input class="text_pole lm-filter" id="lm_tt_filter" placeholder="인물·장소·내용으로 찾기" aria-label="표에서 찾기"></div>
  </div>
  <div class="lm-tt-for-graph">
    <p class="lm-hint">왼쪽에서 오른쪽으로 작중 시간이 흘러요.<span class="lm-only-narrow"> 그래프를 옆으로 밀면 다음 장면이 보여요.</span> 맨 위 띠는 연도(또는 n일째), 그 아래는 장면이에요. 찾기·중요도에 안 맞는 건 흐리게 보여요.</p>
    <div class="lm-tg">${memory.timeline.length ? '<div class="lm-tg-labels"></div><div class="lm-tg-scroll"></div>' : '<div class="lm-empty">아직 기억한 장면이 없어요.</div>'}</div>
    <div class="lm-tg-detail"></div>
  </div>
  <div class="lm-tt-for-table">
  <p class="lm-hint"><span id="lm_tt_count"></span> 흐린 시간은 앞 장면에서 이어받은 거예요. 내용 칸을 누르면 펼쳐져요.</p>
  <div class="lm-tt-wrap"><table class="lm-tt-table"><thead></thead><tbody></tbody></table></div>
  </div>
  <div class="lm-tt-actions lm-tt-for-table">
    <button type="button" class="lm-toolbtn" id="lm_tt_copy">${icon('book')}<span>마크다운 표 복사</span></button>
    <button type="button" class="lm-toolbtn" id="lm_tt_csv">${icon('download')}<span>CSV로 저장 (엑셀)</span></button>
  </div>
</div>`;
    applyThemeMode(root.firstElementChild);
    const thead = root.querySelector('thead');
    const tbody = root.querySelector('tbody');
    const current = () => {
        let rows = timelineTableRows(memory, state.mode).filter(r => r.imp >= state.minImp);
        if (state.q) rows = rows.filter(r => Object.values(r).join(' ').toLowerCase().includes(state.q));
        const { key, dir } = state.sort;
        if (key !== 'n') {
            const v = r => key === 'imp' ? r.imp : String(r[key] || '');
            rows = rows.slice().sort((a, b) => {
                const x = v(a), y = v(b);
                if (key !== 'imp' && (!x || !y)) return (!x) - (!y) || a.n - b.n;
                return (typeof x === 'number' ? x - y : x.localeCompare(y, 'ko', { numeric: true })) * dir || a.n - b.n;
            });
        } else if (dir < 0) rows = rows.slice().reverse();
        return rows;
    };
    let graph = null;
    const renderGraph = () => {
        const box = root.querySelector('.lm-tg-scroll');
        if (!box) return;
        graph = timelineGraphData(memory, state.lane);
        const keep = box.scrollLeft;
        box.innerHTML = timelineGraphSvg(graph, { minImp: state.minImp, q: state.q });
        root.querySelector('.lm-tg-labels').innerHTML = timelineGraphLabels(graph);
        box.scrollLeft = keep;
        root.querySelector('.lm-tg-detail').innerHTML = timelineGraphDetail(graph, state.pick);
        if (state.pick) box.querySelector(`[data-tg="${state.pick}"]`)?.classList.add('picked');
    };
    const applyView = () => {
        root.querySelectorAll('[data-view]').forEach(b => { const on = b.dataset.view === state.view; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
        root.querySelectorAll('.lm-tt-for-graph').forEach(el => { el.hidden = state.view !== 'graph'; });
        root.querySelectorAll('.lm-tt-for-table').forEach(el => { el.hidden = state.view !== 'table'; });
        if (state.view === 'graph') renderGraph(); else render();
    };
    const render = () => {
        if (state.view === 'graph') return renderGraph();
        const rows = current();
        thead.innerHTML = timelineTableHead(state.mode, state.sort);
        tbody.innerHTML = timelineTableBody(rows, state.mode);
        const total = timelineTableRows(memory, state.mode).length;
        root.querySelector('#lm_tt_count').textContent = rows.length === total ? `${total}줄.` : `${total}줄 중 ${rows.length}줄.`;
        const ko = root.querySelector('#lm_chron_ko');
        if (ko && ko.dataset.state === 'ko') { ko.dataset.state = ''; ko.querySelector('span').textContent = '한국어로 보기'; }
    };
    applyView();
    const popup = new c.Popup(root, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true, allowVerticalScrolling: true, leftAlign: true });
    let jumpTo = null;
    root.addEventListener('keydown', (event) => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target.closest?.('[data-tg]')) { event.preventDefault(); event.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
    });
    root.addEventListener('click', async (event) => {
        const v = event.target.closest('[data-view]');
        if (v) { state.view = v.dataset.view; applyView(); return; }
        const lane = event.target.closest('[data-lane]');
        if (lane) {
            state.lane = lane.dataset.lane;
            state.pick = state.pick?.startsWith('s') ? state.pick : null;
            root.querySelectorAll('[data-lane]').forEach(b => { const on = b === lane; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
            renderGraph();
            return;
        }
        const tg = event.target.closest('[data-tg]');
        if (tg) {
            state.pick = state.pick === tg.dataset.tg ? null : tg.dataset.tg;
            root.querySelectorAll('.lm-tg-svg .picked').forEach(el => el.classList.remove('picked'));
            if (state.pick) tg.classList.add('picked');
            root.querySelector('.lm-tg-detail').innerHTML = timelineGraphDetail(graph, state.pick);
            return;
        }
        const ko = event.target.closest('#lm_chron_ko');
        if (ko) { toggleTranslation(root, ko); return; }
        const jump = event.target.closest('[data-jump]');
        if (jump) { jumpTo = Number(jump.dataset.jump); popup.completeAffirmative(); return; }
        const mode = event.target.closest('[data-mode]');
        if (mode && !mode.disabled) {
            state.mode = mode.dataset.mode;
            state.sort = { key: 'n', dir: 1 };
            root.querySelectorAll('[data-mode]').forEach(b => { const on = b === mode; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
            render();
            return;
        }
        const sort = event.target.closest('[data-sort]');
        if (sort) {
            const k = sort.dataset.sort;
            state.sort = state.sort.key === k ? { key: k, dir: -state.sort.dir } : { key: k, dir: k === 'imp' ? -1 : 1 };
            render();
            return;
        }
        const clip = event.target.closest('.lm-tt-clip');
        if (clip) { clip.classList.toggle('open'); return; }
        if (event.target.closest('#lm_tt_copy')) {
            const text = timelineTableText(current(), state.mode, 'md');
            try { await navigator.clipboard.writeText(text); toastr.success('표를 복사했어요. 마크다운을 지원하는 곳에 붙여넣으세요.'); }
            catch { downloadFile(`${fileSafe(c.getCurrentChatId())}-timeline.md`, text, 'text/markdown'); toastr.info('복사가 막혀서 파일로 저장했어요.'); }
            return;
        }
        if (event.target.closest('#lm_tt_csv')) {
            downloadFile(`${fileSafe(c.getCurrentChatId())}-timeline-${state.mode === 'event' ? 'events' : 'scenes'}.csv`, timelineTableText(current(), state.mode, 'csv'), 'text/csv;charset=utf-8');
        }
    });
    root.querySelector('#lm_tt_filter').addEventListener('input', (e) => { state.q = e.target.value.trim().toLowerCase(); render(); });
    root.querySelector('#lm_tt_imp').addEventListener('change', (e) => { state.minImp = Number(e.target.value) || 1; render(); });
    await popup.show();
    if (jumpTo !== null) await (onJump ? onJump(jumpTo) : jumpToMessage(jumpTo));
}

