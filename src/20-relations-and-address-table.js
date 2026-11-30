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
        const text = g.querySelector('text[data-tr]');
        const rect = g.querySelector('rect');
        if (!text || !rect) return;
        const full = text.textContent;
        const short = fitLabel(full);
        text.textContent = short;
        const title = g.querySelector('title');
        if (title) title.textContent = full;
        const w = labelWidth(short) + 40;
        const cx = Number(rect.getAttribute('x')) + Number(rect.getAttribute('width')) / 2;
        const leftX = cx - w / 2;
        rect.setAttribute('x', leftX.toFixed(1));
        rect.setAttribute('width', w.toFixed(1));
        text.setAttribute('x', (leftX + 30).toFixed(1));
        const ico = g.querySelector('g.lm-rel-ico');
        if (ico) ico.setAttribute('transform', ico.getAttribute('transform').replace(/translate\([\d.-]+/, `translate(${(leftX + 11).toFixed(1)}`));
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

function relationLayout(graph, size, tall = false) {
    const pos = new Map();
    const list = [...graph.nodes].sort((a, b) => b.deg - a.deg);
    if (!list.length) return pos;
    const c = size / 2;
    // Two people: side by side with room for a caption on each line, which reads better than
    // one above the other on a narrow phone.
    if (list.length === 2) {
        if (tall) {
            pos.set(list[0].key, { x: c, y: c - 150 });
            pos.set(list[1].key, { x: c, y: c + 150 });
        } else {
            pos.set(list[0].key, { x: c - 170, y: c });
            pos.set(list[1].key, { x: c + 170, y: c });
        }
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
            // A phone screen is tall: an upright oval keeps the chart narrow, so it is scaled
            // down less and its writing stays readable.
            pos.set(n.key, tall ? { x: c + r * (order.length <= 5 ? 1.1 : 0.82) * Math.cos(a), y: c + r * (order.length <= 5 ? 1.15 : 1.38) * Math.sin(a) } : { x: c + r * Math.cos(a), y: c + r * Math.sin(a) });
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

// Each kind of relationship is told apart by the line itself, not by color alone: hearts at the
// ends for love, a dashed line for a crush, a zigzag for rivals, a wave for hostility, dots for
// work, a dash-dot for "complicated". A small drawn icon sits in each caption.
const REL_ICON_PATHS = {
    love: '<path d="M6 10.4 1.9 6.4a2.5 2.5 0 0 1 4.1-3.1 2.5 2.5 0 0 1 4.1 3.1Z" class="f"/>',
    crush: '<path d="M6 10.4 1.9 6.4a2.5 2.5 0 0 1 4.1-3.1 2.5 2.5 0 0 1 4.1 3.1Z" class="s"/>',
    family: '<path d="M1.8 6.2 6 2.2l4.2 4M3 5.4v5h6v-5" class="s"/>',
    friend: '<path d="m6 1.4 1.4 3 3.2.3-2.4 2.1.7 3.2L6 8.4 3.1 10l.7-3.2-2.4-2.1 3.2-.3Z" class="f"/>',
    ally: '<path d="M6 1.4 10 3v3c0 2.4-1.8 4-4 4.8C3.8 10 2 8.4 2 6V3Z" class="f"/>',
    rival: '<path d="M7 .9 2.6 6.9h3.2l-.9 4.2 4.5-6.1H6.2Z" class="f"/>',
    hostile: '<path d="m2.6 2.6 6.8 6.8m0-6.8-6.8 6.8" class="s"/>',
    work: '<path d="M2 4.2h8v6H2zM4.4 4.2V2.6h3.2v1.6" class="s"/>',
    complicated: '<path d="M1.6 6c1.2-3.2 3.2-3.2 4.4 0s3.2 3.2 4.4 0c-1.2-3.2-3.2-3.2-4.4 0s-3.2 3.2-4.4 0Z" class="s"/>',
    other: '<circle cx="6" cy="6" r="2.4" class="f"/>',
};
const REL_ROLE = { love: '연인', crush: '짝사랑·호감', family: '가족', friend: '친구', ally: '동료', rival: '라이벌', hostile: '적', work: '일·계약', complicated: '복잡한 사이' };

function relIconSvg(tone, size = 14) {
    return `<svg class="lm-rel-ico tone-${tone}" viewBox="0 0 12 12" width="${size}" height="${size}" aria-hidden="true">${REL_ICON_PATHS[tone] || REL_ICON_PATHS.other}</svg>`;
}

// Soft fills for the round faces, picked from the name so a person keeps their color.
const REL_FACES = ['#F7C6D6', '#C7E2F7', '#D8CCF6', '#FFD7B3', '#CBEBC6', '#FBE7A3', '#F3C7EA', '#BFE5E1', '#E8D6C3'];
function relFace(key) {
    let h = 0;
    for (const ch of String(key)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return REL_FACES[h % REL_FACES.length];
}

// First letter shown in the face: the first syllable / kanji / letter of the name.
function relInitial(name) {
    const first = [...String(name || '').trim()][0] || '?';
    return /[a-z]/i.test(first) ? first.toUpperCase() : first;
}

// A path along the quadratic curve s0 -> c -> e0, drawn plain, as a zigzag or as a wave. The
// first and last bit stay straight so the end markers sit cleanly.
function relPath(s0, c, e0, shape) {
    const pt = (u) => ({
        x: (1 - u) * (1 - u) * s0.x + 2 * (1 - u) * u * c.x + u * u * e0.x,
        y: (1 - u) * (1 - u) * s0.y + 2 * (1 - u) * u * c.y + u * u * e0.y,
    });
    if (shape !== 'zigzag' && shape !== 'wave') {
        return `M${s0.x.toFixed(1)} ${s0.y.toFixed(1)} Q${c.x.toFixed(1)} ${c.y.toFixed(1)} ${e0.x.toFixed(1)} ${e0.y.toFixed(1)}`;
    }
    const len = Math.hypot(e0.x - s0.x, e0.y - s0.y) + Math.hypot(c.x - (s0.x + e0.x) / 2, c.y - (s0.y + e0.y) / 2);
    const wave = shape === 'zigzag' ? 12 : 20;
    const amp = shape === 'zigzag' ? 5 : 4;
    const steps = Math.max(12, Math.round(len / (shape === 'zigzag' ? wave / 2 : 4)));
    const out = [];
    for (let k = 0; k <= steps; k++) {
        const u = k / steps;
        const p = pt(u);
        const q = pt(Math.min(1, u + 0.001));
        const tx = q.x - p.x;
        const ty = q.y - p.y;
        const tl = Math.hypot(tx, ty) || 1;
        const nx = -ty / tl;
        const ny = tx / tl;
        const d = u * len;
        const edge = Math.min(u, 1 - u) * len;
        const fade = Math.max(0, Math.min(1, (edge - 10) / 10));
        let off = 0;
        if (shape === 'zigzag') off = (k % 2 ? 1 : -1) * amp * fade;
        else off = Math.sin((d / wave) * 2 * Math.PI) * amp * fade;
        out.push(`${k ? 'L' : 'M'}${(p.x + nx * off).toFixed(1)} ${(p.y + ny * off).toFixed(1)}`);
    }
    return out.join('');
}

const REL_SHAPE = { rival: 'zigzag', hostile: 'wave' };
const REL_FACE_R = 26;

function relationSvg(graph) {
    const n = graph.nodes.length;
    // On a phone the chart is drawn tighter and with bigger letters, so that once it is scaled
    // down to the screen the names and captions are still readable.
    const phone = typeof window !== 'undefined' && window.innerWidth && window.innerWidth < 600;
    const F = phone ? 1.22 : 1;
    const size = phone ? Math.max(440, Math.min(700, n * 84)) : Math.max(520, Math.min(940, n * 92));
    const pos = relationLayout(graph, size, phone && n > 2);
    const uid = newId();
    const me = normName(ctx().name1 || '');
    const pairKey = (a, b) => `${a}|${b}`;
    const directed = new Set(graph.edges.filter(e => !e.both).map(e => pairKey(e.ka, e.kb)));
    const R = Math.round(REL_FACE_R * (phone ? 1.08 : 1));
    const NAME_H = Math.round(26 * F);
    const ROLE_H = Math.round(22 * F);
    const nameOf = (nm) => (nm.length > 8 ? `${nm.slice(0, 7)}…` : nm);
    const nameW = (nm) => Math.max(44, labelWidth(nameOf(nm)) * 1.02 * F + 22);
    const roleW = (role) => labelWidth(role) * 0.86 * F + 18;
    // The person in the middle (the user, or the one picked) names everyone else's role by their
    // relationship to them.
    const hubKey = graph.center || (graph.nodes.some(nd => nd.key === me) ? me : '');
    const roleOf = (key) => {
        if (!hubKey) return '';
        if (key === hubKey) return key === me ? '나' : '중심';
        const e = graph.edges.find(x => (x.ka === hubKey && x.kb === key) || (x.kb === hubKey && x.ka === key));
        return e && e.tone && REL_ROLE[e.tone] ? REL_ROLE[e.tone] : '';
    };
    const names = new Map(graph.nodes.map(nd => [nd.key, nd.name]));
    const labels = [];
    const tones = new Set();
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
        const twin = !e.both && directed.has(pairKey(e.kb, e.ka));
        const bend = e.both ? 0 : twin ? Math.max(44, len * 0.22) : 12;
        // A line leaving a person downward would run under their name pill and hide its end:
        // it starts below the pills instead.
        const out = (key, vx, vy) => {
            const nm = names.get(key) || '';
            const half = Math.max(nameW(nm), roleOf(key) ? roleW(roleOf(key)) : 0) / 2 + 4;
            const bottom = R + 8 + NAME_H + (roleOf(key) ? 4 + ROLE_H : 0) + 6;
            if (vy > 0) {
                const dTop = (R + 6) / vy;
                if (Math.abs(vx * dTop) < half) {
                    const dBottom = bottom / vy;
                    const dSide = Math.abs(vx) > 1e-6 ? half / Math.abs(vx) : Infinity;
                    return Math.min(dBottom, Math.max(dSide, R + 9));
                }
            }
            return R + 9;
        };
        const ga = out(e.ka, ux, uy);
        const gb = out(e.kb, -ux, -uy);
        if (ga + gb > len - 20) return '';
        const s0 = { x: p.x + ux * ga, y: p.y + uy * ga };
        const e0 = { x: q.x - ux * gb, y: q.y - uy * gb };
        const c = { x: (s0.x + e0.x) / 2 - uy * bend, y: (s0.y + e0.y) / 2 + ux * bend };
        const tone = e.tone || 'other';
        tones.add(tone);
        const d = relPath(s0, c, e0, REL_SHAPE[tone]);
        const hitD = relPath(s0, c, e0, '');
        const cls = `lm-rel-edge tone-${tone} imp-${e.importance}${e.closed ? ' closed' : ''}`;
        const text = edgeLabel(e);
        if (text) {
            const t = twin && Math.abs(ux) < 0.7 ? 0.36 : 0.5;
            const pt = (u) => ({
                x: (1 - u) * (1 - u) * s0.x + 2 * (1 - u) * u * c.x + u * u * e0.x,
                y: (1 - u) * (1 - u) * s0.y + 2 * (1 - u) * u * c.y + u * u * e0.y,
            });
            const short = fitLabel(text);
            labels.push({ i, e, tone, text, short, w: labelWidth(short) * F + 40, pt, t, nx: -uy, ny: ux, ...pt(t) });
        }
        const end = `url(#lm-rel-${uid}-${tone === 'love' ? 'heart' : 'arrow'}-${tone})`;
        return `<g class="${cls}" data-edge="${i}" data-a="${esc(e.ka)}" data-b="${esc(e.kb)}"><path class="lm-rel-hit" d="${hitD}"/><path class="lm-rel-line" d="${d}" marker-end="${end}"${e.both ? ` marker-start="${end}"` : ''}/></g>`;
    }).join('');
    // Captions slide along their line while they cover another caption, a face or a name.
    const H = Math.round(28 * F);
    const boxes = [];
    for (const nd of graph.nodes) {
        const p = pos.get(nd.key);
        if (!p) continue;
        boxes.push({ x: p.x, y: p.y, w: R * 2 + 12, h: R * 2 + 12 });
        boxes.push({ x: p.x, y: p.y + R + 8 + NAME_H / 2, w: nameW(nd.name), h: NAME_H });
        if (roleOf(nd.key)) boxes.push({ x: p.x, y: p.y + R + 12 + NAME_H + ROLE_H / 2, w: roleW(roleOf(nd.key)), h: ROLE_H });
    }
    const hits = (a, b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + 2;
    // Overlap of two boxes, for picking the least bad spot when no spot is free.
    const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2)) * Math.max(0, Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2));
    const placed = [];
    for (const l of labels) {
        let best = null;
        const tries = [];
        for (const dt of [0, -0.1, 0.1, -0.18, 0.18, -0.26, 0.26, -0.33, 0.33]) tries.push([dt, 0]);
        // Still covered: lift the caption off its line, to one side and then the other.
        for (const side of [1, -1]) for (const dt of [0, -0.12, 0.12, -0.24, 0.24]) tries.push([dt, side * (H * 0.9 + 2)]);
        for (const [dt, off] of tries) {
            const u = Math.max(0.12, Math.min(0.88, l.t + dt));
            const c0 = l.pt(u);
            const q = { x: c0.x + l.nx * off, y: c0.y + l.ny * off, w: l.w, h: H };
            const cover = [...placed, ...boxes].reduce((sum, o) => sum + overlap(q, o), 0);
            if (!best || cover < best.cover - 0.5) best = { ...q, cover };
            if (cover === 0) break;
        }
        Object.assign(l, { x: best.x, y: best.y });
        placed.push({ x: l.x, y: l.y, w: l.w, h: H });
    }
    const tags = labels.map(({ i, e, tone, text, short, w, x, y }) => {
        const left = x - w / 2;
        return `<g class="lm-rel-tag tone-${tone}${e.closed ? ' closed' : ''}" data-edge="${i}" data-a="${esc(e.ka)}" data-b="${esc(e.kb)}" tabindex="0" role="button" aria-label="${esc(`${names.get(e.ka) || ''} ${names.get(e.kb) || ''}: ${text}`)}"><title>${esc(text)}</title><rect x="${left.toFixed(1)}" y="${(y - H / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${H}" rx="${H / 2}"/><g class="lm-rel-ico tone-${tone}" transform="translate(${(left + 11).toFixed(1)} ${(y - 7 * F).toFixed(1)}) scale(${(1.17 * F).toFixed(2)})">${REL_ICON_PATHS[tone] || REL_ICON_PATHS.other}</g><text x="${(left + 30 * F).toFixed(1)}" y="${(y + 5 * F).toFixed(1)}" data-tr data-orig="${esc(text)}">${esc(short)}</text></g>`;
    });
    const nodes = graph.nodes.map(nd => {
        const p = pos.get(nd.key);
        if (!p) return '';
        const label = nameOf(nd.name);
        const w = nameW(nd.name);
        const role = roleOf(nd.key);
        const ny = p.y + R + 8;
        const rw = roleW(role);
        const ry = ny + NAME_H + 4;
        return `<g class="lm-rel-node${nd.key === me ? ' me' : ''}${nd.key === hubKey ? ' hub' : ''}" data-node="${esc(nd.key)}" tabindex="0" role="button" aria-label="${esc(nd.name)}">
  <circle class="lm-rel-halo" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${R + 4}"/>
  <circle class="lm-rel-face" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${R}" style="fill:${relFace(nd.key)}"/>
  <text class="lm-rel-initial" x="${p.x.toFixed(1)}" y="${(p.y + 7 * F).toFixed(1)}" text-anchor="middle">${esc(relInitial(nd.name))}</text>
  <rect class="lm-rel-namebg" x="${(p.x - w / 2).toFixed(1)}" y="${ny.toFixed(1)}" width="${w.toFixed(1)}" height="${NAME_H}" rx="${NAME_H / 2}"/>
  <text class="lm-rel-name" x="${p.x.toFixed(1)}" y="${(ny + NAME_H / 2 + 5 * F).toFixed(1)}" text-anchor="middle">${esc(label)}</text>
  ${role ? `<rect class="lm-rel-rolebg" x="${(p.x - rw / 2).toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${ROLE_H}" rx="${ROLE_H / 2}"/><text class="lm-rel-role" x="${p.x.toFixed(1)}" y="${(ry + ROLE_H / 2 + 4.3 * F).toFixed(1)}" text-anchor="middle">${esc(role)}</text>` : ''}
  <title>${esc(nd.name)}</title>
</g>`;
    }).join('');
    const rects = [...boxes, ...labels.map(l => ({ x: l.x, y: l.y, w: l.w, h: H }))];
    let left = Math.min(...rects.map(r => r.x - r.w / 2)) - 24;
    let right = Math.max(...rects.map(r => r.x + r.w / 2)) + 24;
    let top = Math.min(...rects.map(r => r.y - r.h / 2)) - 24;
    let bottom = Math.max(...rects.map(r => r.y + r.h / 2)) + 24;
    const MIN_W = 420;
    const MIN_H = 220;
    if (right - left < MIN_W) { const pad = (MIN_W - (right - left)) / 2; left -= pad; right += pad; }
    if (bottom - top < MIN_H) { const pad = (MIN_H - (bottom - top)) / 2; top -= pad; bottom += pad; }
    const width = right - left;
    const height = bottom - top;
    const defs = [...tones].map(t => {
        const id = `lm-rel-${uid}-${t === 'love' ? 'heart' : 'arrow'}-${t}`;
        return t === 'love'
            ? `<marker id="${id}" class="lm-rel-mk tone-${t}" viewBox="0 0 12 12" refX="6" refY="6" markerWidth="13" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M6 10.4 1.9 6.4a2.5 2.5 0 0 1 4.1-3.1 2.5 2.5 0 0 1 4.1 3.1Z" transform="rotate(-90 6 6)" fill="currentColor"/></marker>`
            : `<marker id="${id}" class="lm-rel-mk tone-${t}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0 10 5 0 10 2.6 5Z" fill="currentColor"/></marker>`;
    }).join('');
    return `<svg class="lm-rel-svg${phone ? ' lm-rel-sm' : ''}" viewBox="${left.toFixed(0)} ${top.toFixed(0)} ${width.toFixed(0)} ${height.toFixed(0)}" style="--lm-rel-max:${Math.round(width * 1.2)}px" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="인물 관계도">
<defs>${defs}</defs>
${edges}${tags.join('')}${nodes}</svg>`;
}

// The legend draws each kind's own line, so it can be read without telling colors apart.
function relationLegend(graph) {
    const used = [...new Set(graph.edges.map(e => e.tone || 'other'))];
    if (used.length < 2 && used[0] === 'other') return '';
    const sample = (t) => {
        const d = relPath({ x: 2, y: 7 }, { x: 17, y: 7 }, { x: 32, y: 7 }, REL_SHAPE[t]);
        return `<svg viewBox="0 0 34 14" width="34" height="14" aria-hidden="true"><path class="lm-rel-line" d="${d}"/></svg>`;
    };
    return `<div class="lm-rel-legend" aria-label="관계 종류">${Object.keys(REL_TONES).filter(t => used.includes(t)).map(t => `<span class="lm-rel-edge tone-${t}">${sample(t)}${relIconSvg(t, 12)}${esc(REL_TONES[t])}</span>`).join('')}</div>`;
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
    <span class="lm-rel-wire" aria-hidden="true"><span class="lm-rel-wire-line"></span>${text ? `<span class="lm-rel-wire-tag">${relIconSvg(tone, 12)}<span data-tr>${esc(text)}</span></span>` : ''}<span class="lm-rel-wire-line"></span><span class="lm-rel-wire-head">${e.both ? '⇄' : '▶'}</span></span>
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

