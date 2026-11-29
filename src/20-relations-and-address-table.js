// ---------------------------------------------------------------- relationship map ("관계도")

const REL_SPLIT = /\s*(?:<->|<=>|↔|-->|->|=>|→|⇒|➔)\s*|\s+[-–—]\s+/;

function relationPairs(memory) {
    const out = [];
    for (const e of memory?.ledger?.entries || []) {
        if (e.cat !== 'relation') continue;
        const parts = String(e.key || '').split(REL_SPLIT).map(x => x.trim()).filter(Boolean);
        if (parts.length < 2) continue;
        out.push({
            a: parts[0],
            b: parts[1],
            value: String(e.value || ''),
            both: /<->|<=>|↔|\s[-–—]\s/.test(e.key),
            closed: e.status === 'closed',
            importance: e.importance || 3,
            id: e.id,
            label: String(e.label || '').trim(),
            tone: REL_TONES[e.tone] ? e.tone : '',
        });
    }
    return out;
}

// The caption on a line: the model's label, else the kind, else the start of the description.
function edgeLabel(e) {
    if (e.label) return e.label;
    if (e.tone && e.tone !== 'other') return REL_TONES[e.tone];
    const v = String(e.value || '').split(/[.,;。、，]/)[0].trim();
    return v.length > 12 ? `${v.slice(0, 11)}…` : v;
}

// A caption short enough for a line in the chart (about 12 Hangul or 20 Latin letters).
function fitLabel(text, max = 170) {
    const t = String(text || '').trim();
    if (labelWidth(t) <= max) return t;
    let out = '';
    for (const ch of t) {
        if (labelWidth(`${out}${ch}…`) > max) break;
        out += ch;
    }
    return `${out.trimEnd()}…`;
}

// After a translation swaps caption text: shorten again and resize each caption's pill.
function fitRelationTags(root) {
    root.querySelectorAll('.lm-rel-tag').forEach(g => {
        const text = g.querySelector('text');
        const rect = g.querySelector('rect');
        if (!text || !rect) return;
        const full = text.textContent;
        const short = fitLabel(full);
        text.textContent = short;
        const title = g.querySelector('title');
        if (title) title.textContent = full;
        const w = labelWidth(short) + 18;
        const cx = Number(text.getAttribute('x'));
        rect.setAttribute('x', (cx - w / 2).toFixed(1));
        rect.setAttribute('width', w.toFixed(1));
    });
}

// Rough width of a label in SVG units at 14px: wide for Hangul/CJK, narrow for Latin.
function labelWidth(text) {
    let w = 0;
    for (const ch of String(text)) w += /[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch) ? 14 : 8;
    return w;
}

function relationGraph(memory) {
    const nodes = new Map();
    const add = (name) => {
        const key = normName(name);
        if (!nodes.has(key)) nodes.set(key, { key, name, deg: 0 });
        nodes.get(key).deg++;
        return key;
    };
    // {{user}} / {{char}} written literally, and the narrator of a group / simulation / RPG card,
    // are not people in the chart.
    const c = ctx();
    const macro = (name) => String(name).replace(/\{\{user\}\}/gi, c.name1 || 'User').replace(/\{\{char\}\}/gi, c.name2 || 'Char').trim();
    const narrator = normName(ensembleCardName(memory) || '');
    const pairs = relationPairs(memory)
        .map(p => ({ ...p, a: macro(p.a), b: macro(p.b) }))
        .filter(p => !narrator || (normName(p.a) !== narrator && normName(p.b) !== narrator));
    const edges = pairs.map((p, idx) => ({ ...p, idx, ka: add(p.a), kb: add(p.b) }));
    return { nodes: [...nodes.values()], edges };
}

// How many people the whole-cast chart draws: fewer on a phone so names stay readable.
function relChartMax() {
    return typeof window !== 'undefined' && window.innerWidth && window.innerWidth < 600 ? 9 : 14;
}

// A big cast (RPG parties, simulation casts) is unreadable as one ring: draw the best-connected
// people, and the rest one at a time through their chip.
function trimGraph(graph, max = relChartMax()) {
    if (graph.nodes.length <= max) return { ...graph, hidden: 0 };
    const me = normName(ctx().name1 || '');
    const keep = new Set([...graph.nodes].sort((a, b) => (b.key === me) - (a.key === me) || b.deg - a.deg).slice(0, max).map(n => n.key));
    return {
        nodes: graph.nodes.filter(n => keep.has(n.key)),
        edges: graph.edges.filter(e => keep.has(e.ka) && keep.has(e.kb)),
        hidden: graph.nodes.length - keep.size,
    };
}

// One person in the middle with only their own relationships around them.
function egoGraph(graph, key) {
    const edges = graph.edges.filter(e => e.ka === key || e.kb === key);
    const keys = new Set([key, ...edges.flatMap(e => [e.ka, e.kb])]);
    const nodes = graph.nodes.filter(n => keys.has(n.key)).map(n => ({ ...n, deg: n.key === key ? 999 : n.deg }));
    return { nodes, edges, center: key };
}

function relationLayout(graph, size) {
    const pos = new Map();
    const list = [...graph.nodes].sort((a, b) => b.deg - a.deg);
    if (!list.length) return pos;
    const c = size / 2;
    // Two people: side by side with room for a caption on each line, which reads better than
    // one above the other on a narrow phone.
    if (list.length === 2) {
        pos.set(list[0].key, { x: c - 170, y: c });
        pos.set(list[1].key, { x: c + 170, y: c });
        return pos;
    }
    const me = normName(ctx().name1 || '');
    const hub = (graph.center && list.find(n => n.key === graph.center)) || list.find(n => n.key === me && n.deg >= 2) || (list.length > 3 && list[0].deg >= 3 ? list[0] : null);
    const ring = list.filter(n => n !== hub);
    if (hub) pos.set(hub.key, { x: c, y: c });
    // Neighbours of the previous node go next to it so lines stay short.
    const ordered = [];
    const left = [...ring];
    while (left.length) {
        const prev = ordered[ordered.length - 1];
        let idx = 0;
        if (prev) {
            const near = left.findIndex(n => graph.edges.some(e => (e.ka === prev.key && e.kb === n.key) || (e.kb === prev.key && e.ka === n.key)));
            if (near >= 0) idx = near;
        }
        ordered.push(left.splice(idx, 1)[0]);
    }
    const r = ordered.length <= 1 && !hub ? 0 : size * 0.37;
    const start = ordered.length === 2 && !hub ? Math.PI : -Math.PI / 2;
    const place = (order) => {
        order.forEach((n, i) => {
            const a = start + (i * 2 * Math.PI) / order.length;
            pos.set(n.key, { x: c + r * Math.cos(a), y: c + r * Math.sin(a) });
        });
    };
    // Fewer crossings and no line straight through the person in the middle: try swapping
    // places on the ring and keep a swap when the picture gets cleaner. Deterministic.
    const cross = (p1, p2, p3, p4) => {
        const d = (a, b, q) => (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
        return d(p1, p2, p3) * d(p1, p2, p4) < 0 && d(p3, p4, p1) * d(p3, p4, p2) < 0;
    };
    const near = (a, b, q) => {
        const vx = b.x - a.x; const vy = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((q.x - a.x) * vx + (q.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
        return Math.hypot(a.x + t * vx - q.x, a.y + t * vy - q.y);
    };
    const cost = () => {
        const segs = graph.edges.map(e => [pos.get(e.ka), pos.get(e.kb), e]).filter(([a, b]) => a && b);
        let k = 0;
        for (let i = 0; i < segs.length; i++) {
            for (let j = i + 1; j < segs.length; j++) if (cross(segs[i][0], segs[i][1], segs[j][0], segs[j][1])) k += 1;
            for (const nd of graph.nodes) {
                const q = pos.get(nd.key);
                if (nd.key === segs[i][2].ka || nd.key === segs[i][2].kb || !q) continue;
                if (near(segs[i][0], segs[i][1], q) < 40) k += 3;
            }
            k += Math.hypot(segs[i][0].x - segs[i][1].x, segs[i][0].y - segs[i][1].y) / (size * 4);
        }
        return k;
    };
    place(ordered);
    if (ordered.length >= 4) {
        let best = cost();
        let seed = 7;
        const rnd = (n) => { seed = (seed * 9301 + 49297) % 233280; return Math.floor((seed / 233280) * n); };
        for (let step = 0; step < 400 && best > 0; step++) {
            const i = rnd(ordered.length);
            const j = rnd(ordered.length);
            if (i === j) continue;
            [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
            place(ordered);
            const now = cost();
            if (now < best) best = now;
            else { [ordered[i], ordered[j]] = [ordered[j], ordered[i]]; place(ordered); }
        }
    }
    return pos;
}

function relationSvg(graph) {
    const n = graph.nodes.length;
    const size = Math.max(480, Math.min(820, n * 70));
    const pos = relationLayout(graph, size);
    const marker = `lm-arrow-${newId()}`;
    const me = normName(ctx().name1 || '');
    const pairKey = (a, b) => `${a}|${b}`;
    const directed = new Set(graph.edges.filter(e => !e.both).map(e => pairKey(e.ka, e.kb)));
    const boxW = (name) => Math.max(60, Math.min(140, labelWidth(name) * 1.1 + 26));
    const BOX_H = 38;
    // Where a line from p toward q leaves the name box around p.
    const exit = (p, ux, uy, w) => {
        const tx = Math.abs(ux) > 1e-6 ? (w / 2 + 4) / Math.abs(ux) : Infinity;
        const ty = Math.abs(uy) > 1e-6 ? (BOX_H / 2 + 4) / Math.abs(uy) : Infinity;
        const t = Math.min(tx, ty);
        return { x: p.x + ux * t, y: p.y + uy * t };
    };
    const names = new Map(graph.nodes.map(nd => [nd.key, nd.name]));
    const labels = [];
    const edges = graph.edges.map((e, k) => {
        const i = e.idx ?? k;
        const p = pos.get(e.ka);
        const q = pos.get(e.kb);
        if (!p || !q || e.ka === e.kb) return '';
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        // A->B and B->A both drawn: bend each to its own side so the two captions don't collide.
        const twin = !e.both && directed.has(pairKey(e.kb, e.ka));
        // Wider pairs bend more, so their two captions sit clearly above and below each other.
        const bend = e.both ? 0 : twin ? Math.max(44, len * 0.22) : 12;
        const s0 = exit(p, ux, uy, boxW(names.get(e.ka) || ''));
        const e0 = exit(q, -ux, -uy, boxW(names.get(e.kb) || ''));
        const cx = (s0.x + e0.x) / 2 - uy * bend;
        const cy = (s0.y + e0.y) / 2 + ux * bend;
        const d = `M${s0.x.toFixed(1)} ${s0.y.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${e0.x.toFixed(1)} ${e0.y.toFixed(1)}`;
        const tone = e.tone || 'other';
        const cls = `lm-rel-edge tone-${tone} imp-${e.importance}${e.closed ? ' closed' : ''}`;
        const text = edgeLabel(e);
        if (text) {
            // On the curve: the middle, or nearer its own start when the reverse line is drawn too,
            // so the two captions of a pair sit apart along the line.
            const t = twin && Math.abs(ux) < 0.7 ? 0.36 : 0.5;
            const pt = (u) => ({
                x: (1 - u) * (1 - u) * s0.x + 2 * (1 - u) * u * cx + u * u * e0.x,
                y: (1 - u) * (1 - u) * s0.y + 2 * (1 - u) * u * cy + u * u * e0.y,
            });
            const short = fitLabel(text);
            labels.push({ i, e, tone, text, short, w: labelWidth(short) + 18, pt, t, ...pt(t) });
        }
        const mk = `${marker}-${tone}`;
        return `<g class="${cls}" data-edge="${i}" data-a="${esc(e.ka)}" data-b="${esc(e.kb)}"><path class="lm-rel-hit" d="${d}"/><path class="lm-rel-line" d="${d}" marker-end="url(#${mk})"${e.both ? ` marker-start="url(#${mk})"` : ''}/></g>`;
    }).join('');
    const tones = [...new Set(graph.edges.map(e => e.tone || 'other'))];
    // Slide a caption along its line while it covers another caption or a name box.
    const H = 24;
    const boxes = graph.nodes.map(nd => { const p = pos.get(nd.key); const w = boxW(nd.name.length > 8 ? `${nd.name.slice(0, 7)}…` : nd.name); return p ? { x: p.x, y: p.y, w, h: BOX_H } : null; }).filter(Boolean);
    const hits = (a, b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + 2;
    const placed = [];
    for (const l of labels) {
        const tries = [0, -0.1, 0.1, -0.18, 0.18, -0.25, 0.25];
        for (const dt of tries) {
            const u = Math.max(0.15, Math.min(0.85, l.t + dt));
            const q = { ...l.pt(u), w: l.w, h: H };
            if (![...placed, ...boxes].some(o => hits(q, o))) { Object.assign(l, q); break; }
        }
        placed.push({ x: l.x, y: l.y, w: l.w, h: H });
    }
    // The full caption stays in data-orig (translation reads it) and in a tooltip; the drawing
    // shows a shortened one so a long caption can't stretch the chart.
    const tags = labels.map(({ i, e, tone, text, short, w, x, y }) => `<g class="lm-rel-tag tone-${tone}${e.closed ? ' closed' : ''}" data-edge="${i}" data-a="${esc(e.ka)}" data-b="${esc(e.kb)}"><title>${esc(text)}</title><rect x="${(x - w / 2).toFixed(1)}" y="${(y - H / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${H}" rx="12"/><text x="${x.toFixed(1)}" y="${(y + 5).toFixed(1)}" text-anchor="middle" data-tr data-orig="${esc(text)}">${esc(short)}</text></g>`);
    const nodes = graph.nodes.map(nd => {
        const p = pos.get(nd.key);
        if (!p) return '';
        const label = nd.name.length > 8 ? `${nd.name.slice(0, 7)}…` : nd.name;
        const w = boxW(label);
        return `<g class="lm-rel-node${nd.key === me ? ' me' : ''}" data-node="${esc(nd.key)}" tabindex="0" role="button" aria-label="${esc(nd.name)}">
  <rect x="${(p.x - w / 2).toFixed(1)}" y="${(p.y - BOX_H / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${BOX_H}" rx="10"/>
  <text class="lm-rel-name" x="${p.x.toFixed(1)}" y="${(p.y + 6).toFixed(1)}" text-anchor="middle">${esc(label)}</text>
  <title>${esc(nd.name)}</title>
</g>`;
    }).join('');
    // Frame everything drawn: name boxes and captions, with a little air. A floor on the size
    // keeps a two-person chart from being blown up to fill the whole screen.
    const rects = [...boxes.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h })), ...labels.map(l => ({ x: l.x, y: l.y, w: l.w, h: H }))];
    let left = Math.min(...rects.map(r => r.x - r.w / 2)) - 24;
    let right = Math.max(...rects.map(r => r.x + r.w / 2)) + 24;
    let top = Math.min(...rects.map(r => r.y - r.h / 2)) - 24;
    let bottom = Math.max(...rects.map(r => r.y + r.h / 2)) + 24;
    const MIN_W = 420;
    const MIN_H = 200;
    if (right - left < MIN_W) { const pad = (MIN_W - (right - left)) / 2; left -= pad; right += pad; }
    if (bottom - top < MIN_H) { const pad = (MIN_H - (bottom - top)) / 2; top -= pad; bottom += pad; }
    const width = right - left;
    const height = bottom - top;
    return `<svg class="lm-rel-svg" viewBox="${left.toFixed(0)} ${top.toFixed(0)} ${width.toFixed(0)} ${height.toFixed(0)}" style="--lm-rel-max:${Math.round(width * 1.25)}px" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="인물 관계도">
<defs>${tones.map(t => `<marker id="${marker}-${t}" class="lm-rel-mk tone-${t}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="currentColor"/></marker>`).join('')}</defs>
${edges}${tags.join('')}${nodes}</svg>`;
}

function relationLegend(graph) {
    const used = [...new Set(graph.edges.map(e => e.tone || 'other'))];
    if (used.length < 2 && used[0] === 'other') return '';
    return `<div class="lm-rel-legend" aria-label="선 색 설명">${Object.keys(REL_TONES).filter(t => used.includes(t)).map(t => `<span class="tone-${t}"><i aria-hidden="true"></i>${esc(REL_TONES[t])}</span>`).join('')}</div>`;
}

// In the manager each card can jump to its ledger entry; the popup has no ledger to jump to.
function relationCards(graph, { editable = false } = {}) {
    return graph.edges.map((e, i) => {
        const tone = e.tone || 'other';
        const text = edgeLabel(e);
        return `
<article class="lm-rel-card tone-${tone}${e.closed ? ' closed' : ''}" data-edge="${i}" data-a="${esc(e.ka)}" data-b="${esc(e.kb)}">
  <div class="lm-rel-pair">
    <b>${esc(e.a)}</b>
    <span class="lm-rel-wire" aria-hidden="true"><span class="lm-rel-wire-line"></span>${text ? `<span class="lm-rel-wire-tag" data-tr>${esc(text)}</span>` : ''}<span class="lm-rel-wire-line"></span><span class="lm-rel-wire-head">${e.both ? '⇄' : '▶'}</span></span>
    <b>${esc(e.b)}</b>
  </div>
  <p data-tr>${esc(e.value)}</p>
  <div class="lm-rel-foot">
    <span class="lm-rel-kind">${esc(REL_TONES[tone])}</span>
    ${e.importance >= 4 ? '<span class="lm-chip lm-chip-imp">중요</span>' : ''}${e.closed ? '<span class="lm-chip">끝난 관계</span>' : ''}
    <span class="lm-spacer"></span>
    ${editable ? `<button type="button" class="lm-link-btn lm-rel-edit-btn" data-edit-entry="${esc(e.id)}">${icon('feather')}<span>고치기</span></button>` : ''}
  </div>
</article>`;
    }).join('');
}

function relationPeople(graph) {
    const list = [...graph.nodes].sort((a, b) => b.deg - a.deg);
    if (list.length < 3) return '';
    return `<div class="lm-rel-people" role="group" aria-label="인물로 보기">
  <button type="button" class="lm-person-chip on" data-person="">전체</button>
  ${list.map(nd => `<button type="button" class="lm-person-chip" data-person="${esc(nd.key)}">${esc(nd.name)}<span class="lm-count">${nd.deg}</span></button>`).join('')}
</div>`;
}

// Focus a person or a line in a chart rendered by relationChartHtml inside `root`.
function bindRelationChart(root, graph) {
    let focused = null;
    let zoom = 1;
    const focusNode = (key) => {
        focused = key || null;
        const name = graph.nodes.find(nd => nd.key === key)?.name || key;
        // Picking a person redraws the chart around them; "전체" brings the whole chart back.
        const stage = root.querySelector('.lm-rel-stage');
        if (stage) stage.innerHTML = relationSvg(key ? egoGraph(graph, key) : trimGraph(graph));
        const more = root.querySelector('.lm-rel-more');
        if (more) more.hidden = !!key;
        root.querySelectorAll('.lm-rel-node').forEach(g => g.classList.toggle('picked', !!key && g.dataset.node === key));
        root.querySelectorAll('.lm-person-chip').forEach(b => b.classList.toggle('on', (b.dataset.person || null) === focused));
        root.querySelectorAll('.lm-rel-card').forEach(el => {
            el.classList.remove('lit');
            el.hidden = !!key && el.dataset.a !== key && el.dataset.b !== key;
        });
        const bar = root.querySelector('.lm-rel-filter');
        if (bar) {
            bar.hidden = !key;
            bar.querySelector('span').textContent = key ? `${name}의 관계 ${root.querySelectorAll('.lm-rel-card:not([hidden])').length}개` : '';
        }
    };
    const setZoom = (z) => {
        zoom = Math.max(1, Math.min(2.5, z));
        root.querySelectorAll('.lm-rel-stage').forEach(st => {
            st.style.setProperty('--lm-zoom', zoom);
            st.classList.toggle('zoomed', zoom > 1);
        });
        root.querySelectorAll('.lm-rel-zoom-out, .lm-rel-zoom-fit').forEach(b => { b.disabled = zoom <= 1; });
        root.querySelectorAll('.lm-rel-zoom-in').forEach(b => { b.disabled = zoom >= 2.5; });
    };
    root.addEventListener('click', (event) => {
        if (event.target.closest('.lm-rel-zoom-in')) { setZoom(zoom + 0.5); return; }
        if (event.target.closest('.lm-rel-zoom-out')) { setZoom(zoom - 0.5); return; }
        if (event.target.closest('.lm-rel-zoom-fit')) { setZoom(1); return; }
        if (event.target.closest('.lm-rel-all')) { focusNode(null); return; }
        const chip = event.target.closest('.lm-person-chip');
        if (chip) { focusNode(chip.dataset.person || null); return; }
        const node = event.target.closest('.lm-rel-node');
        if (node) {
            focusNode(focused === node.dataset.node ? null : node.dataset.node);
            return;
        }
        const edge = event.target.closest('.lm-rel-edge, .lm-rel-tag');
        if (edge) {
            const i = edge.dataset.edge;
            // Make sure the card is shown even when another person is picked.
            root.querySelector(`.lm-rel-card[data-edge="${i}"]`)?.removeAttribute('hidden');
            root.querySelectorAll('.lm-rel-edge, .lm-rel-tag').forEach(g => g.classList.toggle('lit', g.dataset.edge === i));
            const card = root.querySelector(`.lm-rel-card[data-edge="${i}"]`);
            root.querySelectorAll('.lm-rel-card').forEach(el => el.classList.toggle('lit', el === card));
            card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
    });
    root.addEventListener('keydown', (event) => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target.closest?.('.lm-rel-node, .lm-rel-tag')) {
            event.preventDefault();
            event.target.closest('.lm-rel-node, .lm-rel-tag').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        }
    });
}

function relationChartHtml(graph, { editable = false } = {}) {
    if (!graph.edges.length) return '';
    return `
  ${relationPeople(graph)}
  <div class="lm-rel-frame">
    <div class="lm-rel-stage">${relationSvg(trimGraph(graph))}</div>
  </div>
  ${trimGraph(graph).hidden ? `<p class="lm-hint lm-rel-more">인물이 많아서 관계가 많은 ${relChartMax()}명만 그렸어요. 위 칩에서 다른 인물을 누르면 그 사람 중심으로 다시 그려요.</p>` : ''}
  <div class="lm-rel-under">
    ${relationLegend(graph)}
    <div class="lm-rel-zoom" role="group" aria-label="관계도 크기">
      <button type="button" class="lm-icon-btn lm-rel-zoom-out" title="작게" aria-label="작게" disabled>−</button>
      <button type="button" class="lm-icon-btn lm-rel-zoom-fit" title="화면에 맞추기" aria-label="화면에 맞추기" disabled>맞춤</button>
      <button type="button" class="lm-icon-btn lm-rel-zoom-in" title="크게" aria-label="크게">+</button>
    </div>
  </div>
  <div class="lm-rel-filter" hidden><span></span><button type="button" class="lm-link-btn lm-rel-all">전체 보기</button></div>
  <h4 class="lm-subhead">관계 한눈에 <span class="lm-count">${graph.edges.length}</span></h4>
  <div class="lm-rel-list">${relationCards(graph, { editable })}</div>`;
}

// ---------------------------------------------------------------- 관계·변화 tab

function shiftRange(x) {
    if (x.start === -1 || x.end === -1 || x.start === undefined) return '<span class="lm-range">이전 채팅</span>';
    return `<button type="button" class="lm-range lm-jump-msg" data-jump="${x.start}" title="이 장면으로 이동">#${x.start}~#${x.end}</button>`;
}

function shiftLine(x) {
    return `<div class="lm-shift-line"><span class="lm-shift-from" data-tr>${esc(x.before || '…')}</span><span class="lm-shift-arrow" aria-hidden="true">→</span><span class="lm-shift-to" data-tr>${esc(x.after || '…')}</span></div>`;
}

function shiftRow(x) {
    return `
<div class="lm-shift lm-shift-${x.kind} lm-item" data-shift-id="${esc(x.id)}" data-kind="${x.kind}" data-who="${esc(normName(x.who))}" data-toward="${esc(normName(x.toward || ''))}">
  <div class="lm-shift-top">
    <span class="lm-shift-kind">${SHIFT_KINDS[x.kind] || '변화'}</span>
    <b class="lm-shift-who">${esc(x.who)}</b>${x.toward ? `<span class="lm-shift-toward">→ ${esc(x.toward)}</span>` : ''}
    <span class="lm-spacer"></span>
    ${shiftRange(x)}
    ${deleteButton()}
  </div>
  ${shiftLine(x)}
  ${x.why ? `<p class="lm-shift-why" data-tr>${esc(x.why)}</p>` : ''}
</div>`;
}

function sortedShifts(memory) {
    return [...(memory.shifts || [])].sort((a, b) => (a.end ?? -1) - (b.end ?? -1));
}

function shiftsEmpty(text) {
    return `<div class="lm-empty lm-shift-empty"><p>${text}</p><button type="button" class="lm-toolbtn lm-toolbtn-accent" data-find-shifts>${icon('sparkle')}<span>지난 요약에서 찾기</span></button></div>`;
}

function emotionGroupsHtml(memory) {
    const groups = new Map();
    for (const x of sortedShifts(memory)) {
        if (x.kind !== 'emotion' && x.kind !== 'relation') continue;
        const k = normName(x.who);
        if (!groups.has(k)) groups.set(k, { name: x.who, items: [] });
        groups.get(k).items.push(x);
    }
    if (!groups.size) return shiftsEmpty('아직 기록된 감정 변화가 없어요. 압축하면 요약과 함께 쌓여요.');
    return [...groups.values()].sort((a, b) => b.items.length - a.items.length).map((g, gi) => {
        const last = g.items[g.items.length - 1];
        const steps = g.items.map(x => `
<li class="lm-emo-step lm-shift-${x.kind}">
  <div class="lm-emo-head"><span class="lm-shift-kind">${SHIFT_KINDS[x.kind]}</span>${x.toward ? `<span class="lm-shift-toward">→ ${esc(x.toward)}</span>` : ''}<span class="lm-spacer"></span>${shiftRange(x)}</div>
  ${shiftLine(x)}
  ${x.why ? `<p class="lm-shift-why" data-tr>${esc(x.why)}</p>` : ''}
</li>`).join('');
        return `<details class="lm-emo-person" ${gi < 4 ? 'open' : ''}>
  <summary><span class="lm-emo-name">${esc(g.name)}</span><span class="lm-emo-now">지금${last.toward ? ` · ${esc(last.toward)}에게` : ''} <b data-tr>${esc(last.after || '…')}</b></span><span class="lm-count">${g.items.length}</span></summary>
  <ol class="lm-emo-steps">${steps}</ol>
</details>`;
    }).join('');
}

function changeLogHtml(memory) {
    const shifts = sortedShifts(memory);
    const growth = (memory.cast || []).flatMap(m => (m.growth || []).map(g => ({ who: m.name, text: g.text, at: g.at })))
        .filter(g => String(g.text || '').trim());
    const people = [...new Map([...shifts.map(x => [normName(x.who), x.who]), ...growth.map(g => [normName(g.who), g.who])]).entries()];
    const count = (k) => k === 'growth' ? growth.length : shifts.filter(x => x.kind === k).length;
    const chip = (k, label) => `<button type="button" class="lm-person-chip${k === 'all' ? ' on' : ''}" data-shift-filter="${k}" ${k !== 'all' && !count(k) ? 'disabled' : ''}>${label}<span class="lm-count">${k === 'all' ? shifts.length + growth.length : count(k)}</span></button>`;
    const growthRows = growth.map(g => `
<div class="lm-shift lm-shift-growth" data-kind="growth" data-who="${esc(normName(g.who))}">
  <div class="lm-shift-top"><span class="lm-shift-kind">성장</span><b class="lm-shift-who">${esc(g.who)}</b><span class="lm-spacer"></span>${g.at >= 0 ? `<button type="button" class="lm-range lm-jump-msg" data-jump="${g.at}" title="이 장면으로 이동">#${g.at}</button>` : '<span class="lm-range">이전 채팅</span>'}</div>
  <p class="lm-shift-why lm-shift-text" data-tr>${esc(g.text)}</p>
</div>`).join('');
    if (!shifts.length && !growth.length) return shiftsEmpty('아직 기록된 변화가 없어요. 압축하면 요약과 함께 쌓여요.');
    return `
<div class="lm-shift-filters">
  <div class="lm-chip-row">${chip('all', '전체')}${chip('relation', '관계')}${chip('emotion', '감정')}${chip('change', '변화')}${chip('growth', '성장')}</div>
  ${people.length > 1 ? `<label class="lm-shift-person-wrap"><span>인물</span><select class="text_pole lm-shift-person" aria-label="인물"><option value="">모든 인물</option>${people.map(([k, name]) => `<option value="${esc(k)}">${esc(name)}</option>`).join('')}</select></label>` : ''}
</div>
<p class="lm-shift-none" hidden>고른 조건에 맞는 변화가 없어요.</p>
<div class="lm-list lm-shift-list" id="lm_shifts">${shifts.map(shiftRow).join('')}${growthRows}</div>`;
}

function shiftsPaneHtml(memory) {
    const graph = relationGraph(memory);
    const eps = shiftlessEpisodes(memory).length;
    const rels = unlabeledRelations(memory).length;
    const need = [eps ? `정리 안 된 요약 ${eps}개` : '', rels ? `사이 이름 없는 관계 ${rels}개` : ''].filter(Boolean).join(' · ');
    const nShifts = (memory.shifts || []).length;
    const view = (id, label, n, on) => `<button type="button" class="lm-seg-btn${on ? ' on' : ''}" data-shift-view="${id}" role="tab" aria-selected="${on}"><span>${label}</span>${n ? `<span class="lm-count">${n}</span>` : ''}</button>`;
    const emoCount = (memory.shifts || []).filter(x => x.kind !== 'change').length;
    return `
    ${need ? `<div class="lm-callout lm-shift-callout">
      <span class="lm-callout-icon" aria-hidden="true">${icon('sparkle')}</span>
      <div class="lm-callout-text"><b>지난 기억에서 관계·변화를 채울 수 있어요</b><span>${need}. 저장된 요약만 읽어서 채워요.</span></div>
      <button type="button" class="lm-toolbtn lm-toolbtn-accent" id="lm_find_shifts">${icon('sparkle')}<span>찾기</span></button>
    </div>` : ''}
    <div class="lm-seg-tabs" role="tablist">${view('rel', '관계도', graph.edges.length, true)}${view('emo', '감정 변화', emoCount, false)}${view('log', '변화 기록', nShifts, false)}</div>
    <div class="lm-shift-view" data-shift-pane="rel">
      ${graph.edges.length ? `<div class="lm-shift-viewhead"><p class="lm-hint">이름이나 위 칩을 누르면 그 사람의 관계만 보여요. 선 위 글씨를 누르면 설명으로 가요.</p><button type="button" class="lm-toolbtn" id="lm_relmap_big" title="관계도를 크게 띄워요">${icon('graph')}<span>크게 보기</span></button></div>${relationChartHtml(graph, { editable: true })}` : shiftsEmpty('아직 그릴 관계가 없어요. 압축하면 기록부에 “A -> B” 관계 항목이 생기고 여기에 그려져요.')}
    </div>
    <div class="lm-shift-view" data-shift-pane="emo" hidden>${emotionGroupsHtml(memory)}</div>
    <div class="lm-shift-view" data-shift-pane="log" hidden>${changeLogHtml(memory)}</div>`;
}

function bindShiftsPane(root, memory) {
    const pane = root.querySelector('[data-lm-pane="shifts"]');
    if (!pane) return;
    bindRelationChart(pane, relationGraph(memory));
    let kind = 'all';
    let person = '';
    const apply = () => {
        let shown = 0;
        pane.querySelectorAll('#lm_shifts .lm-shift').forEach(row => {
            row.hidden = (kind !== 'all' && row.dataset.kind !== kind) || (person && row.dataset.who !== person && row.dataset.toward !== person);
            if (!row.hidden) shown++;
        });
        const none = pane.querySelector('.lm-shift-none');
        if (none) none.hidden = shown > 0;
    };
    pane.addEventListener('click', (event) => {
        const v = event.target.closest('[data-shift-view]');
        if (v) {
            pane.querySelectorAll('[data-shift-view]').forEach(b => { b.classList.toggle('on', b === v); b.setAttribute('aria-selected', String(b === v)); });
            pane.querySelectorAll('[data-shift-pane]').forEach(p => { p.hidden = p.dataset.shiftPane !== v.dataset.shiftView; });
            return;
        }
        const f = event.target.closest('[data-shift-filter]');
        if (f && !f.disabled) {
            kind = f.dataset.shiftFilter;
            pane.querySelectorAll('[data-shift-filter]').forEach(b => b.classList.toggle('on', b === f));
            apply();
        }
    });
    pane.addEventListener('change', (event) => {
        if (!event.target.closest('.lm-shift-person')) return;
        person = event.target.value;
        apply();
    });
}

// Translates every [data-tr] element in place; pressing again shows the original.
async function toggleTranslation(root, btn) {
    const els = [...root.querySelectorAll('[data-tr]')];
    if (!els.length || btn.disabled) return;
    const label = btn.querySelector('span');
    if (btn.dataset.state === 'ko') {
        els.forEach(el => { if (el.dataset.orig !== undefined) el.textContent = el.dataset.orig; });
        fitRelationTags(root);
        btn.dataset.state = '';
        label.textContent = '한국어로 보기';
        return;
    }
    btn.disabled = true;
    label.textContent = '번역하는 중… 닫아도 계속돼요';
    try {
        const src = els.map(el => el.dataset.orig ?? el.textContent);
        const out = await translateTexts(src, 'Korean', { onProgress: (i, n) => { if (n > 1) label.textContent = `번역하는 중 ${i}/${n}… 닫아도 계속돼요`; } });
        // Closed before it finished: the result is cached, so reopening shows it at once.
        if (!root.isConnected) {
            toastr.success('번역이 끝났어요. 다시 열고 "한국어로 보기"를 누르면 바로 보여요.', APP_NAME, { timeOut: 6000 });
            return;
        }
        els.forEach((el, i) => {
            if (el.dataset.orig === undefined) el.dataset.orig = el.textContent;
            el.textContent = out[i];
        });
        fitRelationTags(root);
        btn.dataset.state = 'ko';
        label.textContent = '원문 보기';
    } catch (err) {
        reportError('번역 실패', err);
        label.textContent = '한국어로 보기';
    } finally {
        btn.disabled = false;
    }
}

function needsTranslation(memory) {
    return !sameLanguage(memoryLanguage(memory), 'Korean');
}

// ---------------------------------------------------------------- 호칭표
// Who calls whom what, as one table: speakers down the side, the people they address across.
function addressTableHtml(memory) {
    const { name1 } = ctx();
    const members = (memory.cast || []).filter(m => m.name && (m.self || m.calls?.length || endingsShown(m).length || m.levels?.length));
    if (!members.length) return '<div class="lm-empty">아직 모인 호칭이 없어요. 압축하면 대사에서 저절로 모이고, 캐릭터 탭의 "원본에서 말투 다시 모으기"로 지난 대화에서 한 번에 모을 수도 있어요.</div>';
    const targets = [];
    const seen = new Set();
    const add = (n) => { const k = normName(n); if (k && !seen.has(k)) { seen.add(k); targets.push(n); } };
    if (members.some(m => (m.calls || []).some(c => normName(c.to) === normName(name1)))) add(name1);
    for (const m of memory.cast || []) if (members.some(x => (x.calls || []).some(c => normName(c.to) === normName(m.name)))) add(m.name);
    for (const m of members) for (const c of m.calls || []) add(c.to);
    for (const m of members) for (const x of m.levels || []) add(x.to);
    const cell = (m, to) => {
        if (normName(m.name) === normName(to)) return '<td class="lm-addr-self">·</td>';
        const list = (m.calls || []).filter(c => normName(c.to) === normName(to))
            .sort((a, b) => (Number(!!a.note) - Number(!!b.note)) || ((b.last ?? -1) - (a.last ?? -1)));
        const lv = (m.levels || []).find(x => normName(x.to) === normName(to));
        const lvTag = lv ? `<span class="lm-addr-lv ${lv.level}">${LEVEL_KO[lv.level]}</span>` : '';
        if (!list.length) return lvTag ? `<td>${lvTag}</td>` : '<td class="lm-addr-none"></td>';
        return `<td>${lvTag}${list.map((c, i) => `<span class="lm-addr-term${i ? ' sub' : ''}">${esc(c.term)}${c.note ? `<em>${esc(c.note)}</em>` : ''}</span>`).join('')}</td>`;
    };
    const cards = members.map(m => {
        const rows = targets.filter(t => (m.calls || []).some(c => normName(c.to) === normName(t)) || (m.levels || []).some(x => normName(x.to) === normName(t)))
            .map(t => `<div class="lm-addr-line"><span class="lm-addr-to">${esc(t)}</span><div class="lm-addr-terms">${cell(m, t).replace(/^<td[^>]*>|<\/td>$/g, '')}</div></div>`).join('');
        return `<div class="lm-addr-card"><div class="lm-addr-who"><b>${esc(m.name)}</b>${m.self ? `<span class="lm-addr-me">자기: ${esc(m.self)}</span>` : ''}${endingsShown(m).length ? `<span class="lm-addr-end">말끝: ${esc(endingsShown(m).map(e => '~' + e).join(' '))}</span>` : ''}</div>${rows || '<span class="lm-hint">남을 부르는 말은 아직 없어요</span>'}</div>`;
    }).join('');
    return `
<div class="lm-addr-wrap">
  <table class="lm-addr-table">
    <thead><tr><th>말하는 사람</th><th>자기</th>${targets.map(t => `<th>${esc(t)}에게</th>`).join('')}</tr></thead>
    <tbody>${members.map(m => `<tr><th>${esc(m.name)}</th><td class="lm-addr-me">${esc(m.self || '')}${endingsShown(m).length ? `<span class="lm-addr-end">말끝 ${esc(endingsShown(m).map(e => '~' + e).join(' '))}</span>` : ''}</td>${targets.map(t => cell(m, t)).join('')}</tr>`).join('')}</tbody>
  </table>
</div>
<div class="lm-addr-cards">${cards}</div>`;
}

async function openAddressTable(memory = getMemory(false)) {
    if (!memory) return toastr.info('채팅을 먼저 열어 주세요.');
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="lm-root lm-manager lm-addr">
  <div class="lm-manager-head"><h3><span class="lm-mascot lm-mascot-sm">${ELEPHANT_SVG}</span>호칭표</h3></div>
  <p class="lm-hint lm-pane-intro">가로줄의 인물이 세로줄의 인물을 부르는 말이에요. 작은 글씨는 그 말을 쓰는 때, 색깔 표시는 그 사람에게 쓰는 존댓말·반말이에요. 고치려면 캐릭터 탭의 '호칭' 칸에서 바꾸세요.</p>
  ${addressTableHtml(memory)}
</div>`;
    applyThemeMode(wrap.firstElementChild);
    const c = ctx();
    await new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: false, allowVerticalScrolling: true, leftAlign: true }).show();
}

async function openRelationMap(memory = getMemory(false)) {
    if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
    const c = ctx();
    const graph = relationGraph(memory);
    const root = document.createElement('div');
    root.innerHTML = `
<div class="lm-root lm-relmap">
  <div class="lm-pop-head">
    <h3>${icon('graph')}관계도</h3>
    ${graph.edges.length && needsTranslation(memory) ? `<button type="button" class="lm-toolbtn" id="lm_rel_ko">${icon('wiki')}<span>한국어로 보기</span></button>` : ''}
  </div>
  ${graph.edges.length ? `
  <p class="lm-hint">기록부의 관계 항목으로 그렸어요. 선 위 글씨는 두 사람 사이를 짧게 적은 거예요. 인물을 누르면 그 사람의 관계만, 선을 누르면 그 관계의 설명을 보여줘요.</p>
  ${relationChartHtml(graph)}` : '<div class="lm-empty">아직 그릴 관계가 없어요. 압축하면 기록부에 “A -> B” 형식의 관계 항목이 생기고, 여기에 그려져요. 기억장 → 기록부에서 직접 추가해도 돼요.</div>'}
</div>`;
    applyThemeMode(root.firstElementChild);
    bindRelationChart(root, graph);
    root.addEventListener('click', (event) => {
        const ko = event.target.closest('#lm_rel_ko');
        if (ko) toggleTranslation(root, ko);
    });
    await new c.Popup(root, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true, allowVerticalScrolling: true, leftAlign: true }).show();
}

