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
        const w = relTagW(short);
        const cx = Number(rect.getAttribute('x')) + Number(rect.getAttribute('width')) / 2;
        const leftX = cx - w / 2;
        rect.setAttribute('x', leftX.toFixed(1));
        rect.setAttribute('width', w.toFixed(1));
        text.setAttribute('x', (leftX + 32).toFixed(1));
        const ico = g.querySelector('g.lm-rel-ico');
        if (ico) ico.setAttribute('transform', ico.getAttribute('transform').replace(/translate\([\d.-]+/, `translate(${(leftX + 13).toFixed(1)}`));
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

// How many people the whole-cast chart draws. The chart scrolls and zooms, so a phone can show
// nearly as many as a computer.
function relChartMax() {
    return typeof window !== 'undefined' && window.innerWidth && window.innerWidth < 600 ? 12 : 14;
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

// Where each person goes. A wide, spread-out picture (wider than tall, like a drama chart):
// people start on an oval in an order with few crossings, then a spring model pulls related
// people to a comfortable distance (long enough for the caption between them) and pushes
// everyone else apart. No randomness, so the same memory always draws the same chart.
// `sizes.labelW(edge)` and `sizes.nodeW(key)` give the caption and person widths in px.
function relationLayout(graph, sizes = {}) {
    const pos = new Map();
    const list = [...graph.nodes].sort((a, b) => b.deg - a.deg);
    if (!list.length) return pos;
    if (list.length === 1) { pos.set(list[0].key, { x: 0, y: 0 }); return pos; }
    const labelW = sizes.labelW || (() => 140);
    const nodeW = sizes.nodeW || (() => 110);
    const NODE_H = sizes.nodeH || 130;
    // All lines between the same two people are one group: they bend apart and share the room.
    const pairs = new Map();
    for (const e of graph.edges) {
        if (e.ka === e.kb) continue;
        const k = [e.ka, e.kb].sort().join('|');
        const g = pairs.get(k) || { a: e.ka, b: e.kb, w: 0, m: 0 };
        g.w = Math.max(g.w, labelW(e));
        g.m++;
        pairs.set(k, g);
    }
    const ideal = (g) => Math.max(190, g.w + 2 * REL_FACE_R + 50, g.m * 44 + 2 * REL_FACE_R + 70);
    if (list.length === 2) {
        const g = [...pairs.values()][0];
        const L = g ? ideal(g) : 260;
        pos.set(list[0].key, { x: -L / 2, y: 0 });
        pos.set(list[1].key, { x: L / 2, y: 0 });
        return pos;
    }
    const me = normName(ctx().name1 || '');
    const hub = (graph.center && list.find(n => n.key === graph.center)) || list.find(n => n.key === me && n.deg >= 2) || (list.length > 3 && list[0].deg >= 3 ? list[0] : null);
    const linked = (a, b) => pairs.has([a, b].sort().join('|'));
    // Start: the oval order with neighbours next to each other and few crossings.
    const ring = list.filter(n => n !== hub);
    const ordered = [];
    const left = [...ring];
    while (left.length) {
        const prev = ordered[ordered.length - 1];
        let idx = 0;
        if (prev) {
            const near = left.findIndex(n => linked(prev.key, n.key));
            if (near >= 0) idx = near;
        }
        ordered.push(left.splice(idx, 1)[0]);
    }
    const avgL = pairs.size ? [...pairs.values()].reduce((s, g) => s + ideal(g), 0) / pairs.size : 260;
    const r = Math.max(avgL * (hub ? 1 : 0.75), (ordered.length * 150) / (2 * Math.PI));
    const start = hub ? -Math.PI / 2 + Math.PI / ordered.length : -Math.PI / 2;
    const place = (order) => order.forEach((n, i) => {
        const a = start + (i * 2 * Math.PI) / order.length;
        pos.set(n.key, { x: r * 1.4 * Math.cos(a), y: r * 0.85 * Math.sin(a) });
    });
    if (hub) pos.set(hub.key, { x: 0, y: 0 });
    const cross = (p1, p2, p3, p4) => {
        const d = (a, b, q) => (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
        return d(p1, p2, p3) * d(p1, p2, p4) < 0 && d(p3, p4, p1) * d(p3, p4, p2) < 0;
    };
    const crossings = () => {
        const segs = [...pairs.values()].map(g => [pos.get(g.a), pos.get(g.b)]);
        let k = 0;
        for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) if (cross(segs[i][0], segs[i][1], segs[j][0], segs[j][1])) k++;
        return k;
    };
    place(ordered);
    if (ordered.length >= 4) {
        let best = crossings();
        let seed = 7;
        const rnd = (n) => { seed = (seed * 9301 + 49297) % 233280; return Math.floor((seed / 233280) * n); };
        for (let step = 0; step < 300 && best > 0; step++) {
            const i = rnd(ordered.length);
            const j = rnd(ordered.length);
            if (i === j) continue;
            [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
            place(ordered);
            const now = crossings();
            if (now < best) best = now;
            else { [ordered[i], ordered[j]] = [ordered[j], ordered[i]]; place(ordered); }
        }
    }
    // Springs: related people settle at their caption-friendly distance, others repel.
    const P = list.map(n => ({ key: n.key, w: nodeW(n.key), fixed: n === hub, ...pos.get(n.key) }));
    const at = new Map(P.map((p, i) => [p.key, i]));
    const springs = [...pairs.values()].map(g => ({ i: at.get(g.a), j: at.get(g.b), L: ideal(g) }));
    const K = avgL;
    let temp = K * 0.35;
    for (let it = 0; it < 360; it++) {
        const f = P.map(() => ({ x: 0, y: 0 }));
        for (let i = 0; i < P.length; i++) {
            for (let j = i + 1; j < P.length; j++) {
                let dx = P[j].x - P[i].x;
                let dy = P[j].y - P[i].y;
                let d = Math.hypot(dx, dy);
                if (d < 1) { dx = 1; dy = 0.5; d = 1.1; }
                const rep = (K * K) / d * (linked(P[i].key, P[j].key) ? 0.3 : 1) * 0.32;
                f[i].x -= (dx / d) * rep; f[i].y -= (dy / d) * rep;
                f[j].x += (dx / d) * rep; f[j].y += (dy / d) * rep;
            }
        }
        for (const s of springs) {
            const dx = P[s.j].x - P[s.i].x;
            const dy = P[s.j].y - P[s.i].y;
            const d = Math.hypot(dx, dy) || 1;
            const pull = (d - s.L) * 0.9;
            f[s.i].x += (dx / d) * pull; f[s.i].y += (dy / d) * pull;
            f[s.j].x -= (dx / d) * pull; f[s.j].y -= (dy / d) * pull;
        }
        P.forEach((p, i) => {
            // A gentle pull to the middle, stronger up and down, keeps the picture wide.
            f[i].x -= p.x * (sizes.tall ? 0.085 : 0.05);
            f[i].y -= p.y * (sizes.tall ? 0.06 : 0.11);
            if (p.fixed) return;
            const m = Math.hypot(f[i].x, f[i].y) || 1;
            const step = Math.min(m, temp);
            p.x += (f[i].x / m) * step;
            p.y += (f[i].y / m) * step;
        });
        temp = Math.max(2, temp * 0.985);
    }
    // Finally no two people (face + name + role pills) may touch.
    for (let it = 0; it < 80; it++) {
        let moved = false;
        for (let i = 0; i < P.length; i++) {
            for (let j = i + 1; j < P.length; j++) {
                const a = P[i];
                const b = P[j];
                const needX = (a.w + b.w) / 2 + 36;
                const needY = NODE_H + 30;
                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const ox = needX - Math.abs(dx);
                const oy = needY - Math.abs(dy);
                if (ox <= 0 || oy <= 0) continue;
                moved = true;
                const share = a.fixed ? [0, 1] : b.fixed ? [1, 0] : [0.5, 0.5];
                if (ox / needX < oy / needY) {
                    const s = (dx >= 0 ? 1 : -1) * ox;
                    a.x -= s * share[0]; b.x += s * share[1];
                } else {
                    const s = (dy >= 0 ? 1 : -1) * oy;
                    a.y -= s * share[0]; b.y += s * share[1];
                }
            }
        }
        if (!moved) break;
    }
    P.forEach(p => pos.set(p.key, { x: p.x, y: p.y }));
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
const REL_FACE_R = 30;
const REL_NAME_H = 28;
const REL_ROLE_H = 24;
const REL_TAG_H = 30;
// Caption pill width for its (already shortened) text: icon on the left, padding both sides.
function relTagW(short) { return labelWidth(short) * 1.04 + 44; }

// The whole chart as one SVG drawn at its natural size (1 unit = 1 px at 100 %). The frame
// around it scrolls and zooms, so nothing is shrunk into a narrow column on a phone.
function relationSvg(graph) {
    const uid = newId();
    const me = normName(ctx().name1 || '');
    const R = REL_FACE_R;
    const NAME_H = REL_NAME_H;
    const ROLE_H = REL_ROLE_H;
    const H = REL_TAG_H;
    const nameOf = (nm) => (nm.length > 8 ? `${nm.slice(0, 7)}…` : nm);
    const nameW = (nm) => Math.max(52, labelWidth(nameOf(nm)) * 1.06 + 26);
    const roleW = (role) => labelWidth(role) * 0.9 + 22;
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
    const footW = (key) => Math.max(R * 2 + 14, nameW(names.get(key) || ''), roleOf(key) ? roleW(roleOf(key)) : 0);
    const shortOf = (e) => fitLabel(edgeLabel(e));
    let pos = relationLayout(graph, { labelW: (e) => relTagW(shortOf(e)), nodeW: footW, nodeH: R * 2 + 8 + NAME_H + 4 + ROLE_H, tall: typeof window !== 'undefined' && window.innerWidth < 600 });
    // Lines between the same two people, numbered so they bend apart.
    const group = new Map();
    graph.edges.forEach((e) => {
        const k = [e.ka, e.kb].sort().join('|');
        if (!group.has(k)) group.set(k, []);
        group.get(k).push(e);
    });
    const hits = (a, b) => Math.max(0, Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2)) * Math.max(0, Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2));
    const draw = (pos) => {
        const boxes = [];
        for (const nd of graph.nodes) {
            const p = pos.get(nd.key);
            if (!p) continue;
            boxes.push({ x: p.x, y: p.y, w: R * 2 + 14, h: R * 2 + 14 });
            boxes.push({ x: p.x, y: p.y + R + 8 + NAME_H / 2, w: nameW(nd.name) + 4, h: NAME_H + 4 });
            if (roleOf(nd.key)) boxes.push({ x: p.x, y: p.y + R + 12 + NAME_H + ROLE_H / 2, w: roleW(roleOf(nd.key)) + 4, h: ROLE_H + 4 });
        }
        const geo = [];
        const labels = [];
        graph.edges.forEach((e, k) => {
            const i = e.idx ?? k;
            const p = pos.get(e.ka);
            const q = pos.get(e.kb);
            if (!p || !q || e.ka === e.kb) return;
            const mates = group.get([e.ka, e.kb].sort().join('|'));
            const m = mates.length;
            const slot = mates.indexOf(e) - (m - 1) / 2;
            // One "canonical" side for the group, so A→B and B→A bend to opposite sides.
            const [ca, cb] = [e.ka, e.kb].sort();
            const pa = pos.get(ca);
            const pb = pos.get(cb);
            const clen = Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1;
            const cnx = -(pb.y - pa.y) / clen;
            const cny = (pb.x - pa.x) / clen;
            const widest = Math.max(...mates.map(x => relTagW(shortOf(x))));
            // Side by side lines (mostly up-down) would need a wide bow to fit captions next to each
            // other: they bend just a little and their captions sit one above the other instead.
            const upright = Math.abs(cnx) > 0.6;
            const sep = m > 1 && upright ? 26 : m > 1 ? Math.min(Math.min(widest / Math.max(Math.abs(cnx), 0.05), (H + 12) / Math.max(Math.abs(cny), 0.05)) + 8, clen * 0.42 / Math.max(1, (m - 1) / 2 + 0.5)) : 0;
            // The middle of the curve (where its caption sits) and the curve's control point.
            const apex = { x: (p.x + q.x) / 2 + cnx * slot * sep, y: (p.y + q.y) / 2 + cny * slot * sep };
            const leave = (from, toward) => {
                const dx = toward.x - from.x;
                const dy = toward.y - from.y;
                const l = Math.hypot(dx, dy) || 1;
                return { x: dx / l, y: dy / l };
            };
            // A line leaving a person downward would run under their name pill: start below it.
            const gap = (key, v) => {
                const role = roleOf(key);
                const half = Math.max(nameW(names.get(key) || ''), role ? roleW(role) : 0) / 2 + 4;
                const bottom = R + 8 + NAME_H + (role ? 4 + ROLE_H : 0) + 6;
                if (v.y > 0) {
                    const dTop = (R + 6) / v.y;
                    if (Math.abs(v.x * dTop) < half) {
                        const dBottom = bottom / v.y;
                        const dSide = Math.abs(v.x) > 1e-6 ? half / Math.abs(v.x) : Infinity;
                        return Math.min(dBottom, Math.max(dSide, R + 10));
                    }
                }
                return R + 10;
            };
            const va = leave(p, apex);
            const vb = leave(q, apex);
            const ga = gap(e.ka, va);
            const gb = gap(e.kb, vb);
            const s0 = { x: p.x + va.x * ga, y: p.y + va.y * ga };
            const e0 = { x: q.x + vb.x * gb, y: q.y + vb.y * gb };
            if (Math.hypot(e0.x - s0.x, e0.y - s0.y) < 24) return;
            const c = { x: 2 * apex.x - (s0.x + e0.x) / 2, y: 2 * apex.y - (s0.y + e0.y) / 2 };
            const pt = (u) => ({
                x: (1 - u) * (1 - u) * s0.x + 2 * (1 - u) * u * c.x + u * u * e0.x,
                y: (1 - u) * (1 - u) * s0.y + 2 * (1 - u) * u * c.y + u * u * e0.y,
            });
            geo.push({ e, i, s0, c, e0 });
            const text = edgeLabel(e);
            if (text) {
                const short = fitLabel(text);
                const len = Math.hypot(e0.x - s0.x, e0.y - s0.y) || 1;
                const base = upright && m > 1 ? Math.max(0.2, Math.min(0.8, 0.5 + (slot * (H + 10) * Math.sign((pos.get(cb).y - pos.get(ca).y) || 1) * (e.ka === ca ? 1 : -1)) / len)) : 0.5;
                labels.push({ i, e, text, short, w: relTagW(short), pt, base, nx: -(e0.y - s0.y) / len, ny: (e0.x - s0.x) / len, len });
            }
        });
        // Captions sit mid-line; while they cover another caption or a person they slide along
        // their line, then step off it to one side. Wider captions are placed first.
        const placed = [];
        let cover = 0;
        for (const l of [...labels].sort((a, b) => b.w - a.w)) {
            let best = null;
            const tries = [];
            for (const dt of [0, -0.08, 0.08, -0.16, 0.16, -0.24, 0.24, -0.3, 0.3]) tries.push([dt, 0]);
            for (const side of [1, -1]) for (const dt of [0, -0.12, 0.12, -0.24, 0.24]) tries.push([dt, side * (H + 4)]);
            for (const [dt, off] of tries) {
                const c0 = l.pt(Math.max(0.1, Math.min(0.9, l.base + dt)));
                const q = { x: c0.x + l.nx * off, y: c0.y + l.ny * off, w: l.w, h: H };
                const sum = [...placed, ...boxes].reduce((s, o) => s + hits(q, o), 0) + Math.abs(dt) * 40 + Math.abs(off) * 0.5;
                if (!best || sum < best.sum) best = { ...q, sum, bad: [...placed, ...boxes].reduce((s, o) => s + hits(q, o), 0) };
                if (best.bad === 0 && dt === 0 && off === 0) break;
            }
            Object.assign(l, { x: best.x, y: best.y });
            cover += best.bad;
            placed.push({ x: l.x, y: l.y, w: l.w + 8, h: H + 6 });
        }
        return { boxes, geo, labels, cover };
    };
    // Still crowded: spread everyone out a little and try again. Captions keep their size, so
    // more room always helps.
    let out = draw(pos);
    for (let attempt = 0; attempt < 6 && out.cover > 1; attempt++) {
        pos = new Map([...pos].map(([k, p]) => [k, { x: p.x * 1.14, y: p.y * 1.14 }]));
        out = draw(pos);
    }
    const { boxes, geo, labels } = out;
    const tones = new Set();
    const edges = geo.map(({ e, i, s0, c, e0 }) => {
        const tone = e.tone || 'other';
        tones.add(tone);
        const d = relPath(s0, c, e0, REL_SHAPE[tone]);
        const hitD = relPath(s0, c, e0, '');
        const cls = `lm-rel-edge tone-${tone} imp-${e.importance}${e.closed ? ' closed' : ''}`;
        const end = `url(#lm-rel-${uid}-${tone === 'love' ? 'heart' : 'arrow'}-${tone})`;
        return `<g class="${cls}" data-edge="${i}" data-a="${esc(e.ka)}" data-b="${esc(e.kb)}"><path class="lm-rel-hit" d="${hitD}"/><path class="lm-rel-line" d="${d}" marker-end="${end}"${e.both ? ` marker-start="${end}"` : ''}/></g>`;
    }).join('');
    const tags = labels.map(({ i, e, text, short, w, x, y }) => {
        const tone = e.tone || 'other';
        const left = x - w / 2;
        return `<g class="lm-rel-tag tone-${tone}${e.closed ? ' closed' : ''}" data-edge="${i}" data-a="${esc(e.ka)}" data-b="${esc(e.kb)}" tabindex="0" role="button" aria-label="${esc(`${names.get(e.ka) || ''} ${names.get(e.kb) || ''}: ${text}`)}"><title>${esc(text)}</title><rect x="${left.toFixed(1)}" y="${(y - H / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${H}" rx="${H / 2}"/><g class="lm-rel-ico tone-${tone}" transform="translate(${(left + 13).toFixed(1)} ${(y - 7).toFixed(1)}) scale(1.17)">${REL_ICON_PATHS[tone] || REL_ICON_PATHS.other}</g><text x="${(left + 32).toFixed(1)}" y="${(y + 5).toFixed(1)}">${esc(short)}</text></g>`;
    }).join('');
    const nodes = graph.nodes.map(nd => {
        const p = pos.get(nd.key);
        if (!p) return '';
        const w = nameW(nd.name);
        const role = roleOf(nd.key);
        const ny = p.y + R + 8;
        const rw = roleW(role);
        const ry = ny + NAME_H + 4;
        return `<g class="lm-rel-node${nd.key === me ? ' me' : ''}${nd.key === hubKey ? ' hub' : ''}" data-node="${esc(nd.key)}" tabindex="0" role="button" aria-label="${esc(nd.name)}">
  <circle class="lm-rel-halo" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${R + 5}"/>
  <circle class="lm-rel-face" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${R}" style="fill:${relFace(nd.key)}"/>
  <text class="lm-rel-initial" x="${p.x.toFixed(1)}" y="${(p.y + 8).toFixed(1)}" text-anchor="middle">${esc(relInitial(nd.name))}</text>
  <rect class="lm-rel-namebg" x="${(p.x - w / 2).toFixed(1)}" y="${ny.toFixed(1)}" width="${w.toFixed(1)}" height="${NAME_H}" rx="${NAME_H / 2}"/>
  <text class="lm-rel-name" x="${p.x.toFixed(1)}" y="${(ny + NAME_H / 2 + 5).toFixed(1)}" text-anchor="middle">${esc(nameOf(nd.name))}</text>
  ${role ? `<rect class="lm-rel-rolebg" x="${(p.x - rw / 2).toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${ROLE_H}" rx="${ROLE_H / 2}"/><text class="lm-rel-role" x="${p.x.toFixed(1)}" y="${(ry + ROLE_H / 2 + 4.4).toFixed(1)}" text-anchor="middle">${esc(role)}</text>` : ''}
  <title>${esc(nd.orig && nd.orig !== nd.name ? `${nd.name} (${nd.orig})` : nd.name)}</title>
</g>`;
    }).join('');
    const rects = [...boxes, ...labels.map(l => ({ x: l.x, y: l.y, w: l.w, h: H })), ...geo.map(g => ({ x: (g.s0.x + 2 * g.c.x + g.e0.x) / 4, y: (g.s0.y + 2 * g.c.y + g.e0.y) / 4, w: 8, h: 8 }))];
    let left = Math.min(...rects.map(r => r.x - r.w / 2)) - 30;
    let right = Math.max(...rects.map(r => r.x + r.w / 2)) + 30;
    let top = Math.min(...rects.map(r => r.y - r.h / 2)) - 24;
    let bottom = Math.max(...rects.map(r => r.y + r.h / 2)) + 30;
    // A title pill on top, like the cover of a cast chart.
    const centerName = graph.center ? names.get(graph.center) : '';
    const title = centerName ? `${centerName} 중심 관계도` : '인물 관계도';
    const sub = `인물 ${graph.nodes.length}명 · 관계 ${graph.edges.length}개`;
    const tw = Math.max(labelWidth(title) * 1.2 + 44, 150);
    const sw = labelWidth(sub) * 0.86 + 26;
    const MIN_W = Math.max(360, tw + 60);
    if (right - left < MIN_W) { const pad = (MIN_W - (right - left)) / 2; left -= pad; right += pad; }
    const midX = (left + right) / 2;
    top -= 84;
    const head = `<g class="lm-rel-title" aria-hidden="true"><rect class="lm-rel-title-bg" x="${(midX - tw / 2).toFixed(1)}" y="${(top + 16).toFixed(1)}" width="${tw.toFixed(1)}" height="38" rx="13"/><text class="lm-rel-title-text" x="${midX.toFixed(1)}" y="${(top + 41).toFixed(1)}" text-anchor="middle">${esc(title)}</text><rect class="lm-rel-sub-bg" x="${(midX - sw / 2).toFixed(1)}" y="${(top + 60).toFixed(1)}" width="${sw.toFixed(1)}" height="22" rx="11"/><text class="lm-rel-sub" x="${midX.toFixed(1)}" y="${(top + 75.5).toFixed(1)}" text-anchor="middle">${esc(sub)}</text></g>`;
    const width = Math.round(right - left);
    const height = Math.round(bottom - top);
    const defs = [...tones].map(t => {
        const id = `lm-rel-${uid}-${t === 'love' ? 'heart' : 'arrow'}-${t}`;
        return t === 'love'
            ? `<marker id="${id}" class="lm-rel-mk tone-${t}" viewBox="0 0 12 12" refX="6" refY="6" markerWidth="16" markerHeight="16" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M6 10.4 1.9 6.4a2.5 2.5 0 0 1 4.1-3.1 2.5 2.5 0 0 1 4.1 3.1Z" transform="rotate(-90 6 6)" fill="currentColor"/></marker>`
            : `<marker id="${id}" class="lm-rel-mk tone-${t}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="14" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0 10 5 0 10 2.6 5Z" fill="currentColor"/></marker>`;
    }).join('');
    return `<svg class="lm-rel-svg" viewBox="${Math.round(left)} ${Math.round(top)} ${width} ${height}" width="${width}" height="${height}" data-w="${width}" data-h="${height}" data-x="${Math.round(left)}" data-y="${Math.round(top)}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="인물 관계도">
<defs>${defs}</defs>
${head}${edges}${tags}${nodes}</svg>`;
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

// In the Korean view a card keeps the name as written in the story, small, next to its reading.
function origName(shown, orig) {
    return orig && orig !== shown ? `<small class="lm-rel-orig" lang="">${esc(orig)}</small>` : '';
}

// A description often starts with "[a caption]" the model wrote. The card shows the caption on
// its own line, so the copy at the front is left out (it is kept when there is no caption).
const REL_LEAD = /^\s*[\[［【「]([^\]］】」\n]{1,40})[\]］】」]\s*/;
function relCardParts(e) {
    const value = String(e.value || '');
    const lead = value.match(REL_LEAD);
    const kind = e.tone && e.tone !== 'other';
    const caption = e.label || (lead ? lead[1].trim() : '') || (kind ? REL_TONES[e.tone] : '');
    const text = lead && caption ? value.slice(lead[0].length) : value;
    return { caption, text: text.trim() || value };
}

// "관계 한눈에": one card for each pair of people; each line between them (A → B, B → A) is a
// row with its caption as a heading, the description cut at three lines, and the kind below.
// In the manager each row can jump to its ledger entry; the popup has no ledger to jump to.
function relationCards(graph, { editable = false } = {}) {
    const groups = new Map();
    graph.edges.forEach((e, i) => {
        const k = [e.ka, e.kb].sort().join('\u0000');
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push({ e, i });
    });
    return [...groups.values()].map(list => {
        const f = list[0].e;
        const two = list.length > 1;
        const mark = (e) => e.both ? '⇄' : '→';
        const rows = list.map(({ e, i }) => {
            const tone = e.tone || 'other';
            const { caption, text } = relCardParts(e);
            // When the kind is already the heading, it is not repeated below.
            const kindShown = caption !== REL_TONES[tone];
            const chips = `${e.importance >= 4 ? '<span class="lm-chip lm-chip-imp">중요</span>' : ''}${e.closed ? '<span class="lm-chip">끝난 관계</span>' : ''}`;
            const foot = kindShown || chips || editable;
            return `
  <section class="lm-rel-row tone-${tone}${e.closed ? ' closed' : ''}" data-edge="${i}">
    ${two ? `<div class="lm-rel-dir"><span>${esc(e.a)}</span> <i aria-label="${e.both ? '서로' : '에게'}">${mark(e)}</i> <span>${esc(e.b)}</span></div>` : ''}
    ${caption ? `<div class="lm-rel-cap">${relIconSvg(tone, 14)}<span>${esc(caption)}</span></div>` : ''}
    <p class="lm-rel-text">${esc(text)}</p>
    <button type="button" class="lm-link-btn lm-rel-more-btn" aria-expanded="false" hidden>더 보기</button>
    ${foot ? `<div class="lm-rel-foot">
      ${kindShown ? `<span class="lm-rel-kind">${relIconSvg(tone, 12)}${esc(REL_TONES[tone])}</span>` : ''}
      ${chips}
      <span class="lm-spacer"></span>
      ${editable ? `<button type="button" class="lm-link-btn lm-rel-edit-btn" data-edit-entry="${esc(e.id)}">${icon('feather')}<span>고치기</span></button>` : ''}
    </div>` : ''}
  </section>`;
        }).join('');
        const both = two || f.both;
        return `
<article class="lm-rel-card" data-a="${esc(f.ka)}" data-b="${esc(f.kb)}" data-edges="${list.map(x => x.i).join(' ')}">
  <div class="lm-rel-pair"><b>${esc(f.a)}${origName(f.a, f.origA)}</b><span class="lm-rel-pair-mark" aria-label="${both ? '서로' : '에게'}">${both ? '⇄' : '→'}</span><b>${esc(f.b)}${origName(f.b, f.origB)}</b>${two ? `<span class="lm-count" title="관계 ${list.length}개">${list.length}</span>` : ''}</div>${rows}
</article>`;
    }).join('');
}

// "더 보기" only where the three lines actually cut the description. The tab may be hidden when
// the cards are made, so this runs again once they can be measured.
function fitRelMore(root) {
    root.querySelectorAll('.lm-rel-row').forEach(row => {
        const p = row.querySelector('.lm-rel-text');
        const btn = row.querySelector('.lm-rel-more-btn');
        if (!p || !btn || !p.clientHeight) return;
        if (row.classList.contains('open')) { btn.hidden = false; return; }
        btn.hidden = p.scrollHeight <= p.clientHeight + 2;
    });
}

function relationPeople(graph) {
    const list = [...graph.nodes].sort((a, b) => b.deg - a.deg);
    if (list.length < 3) return '';
    return `<div class="lm-rel-people" role="group" aria-label="인물로 보기">
  <button type="button" class="lm-person-chip on" data-person="">전체</button>
  ${list.map(nd => `<button type="button" class="lm-person-chip" data-person="${esc(nd.key)}">${esc(nd.name)}<span class="lm-count">${nd.deg}</span></button>`).join('')}
</div>`;
}

// Focus a person or a line in a chart rendered by relationChartHtml inside `root`, and let the
// chart be moved and zoomed: one finger (or the scroll bars) moves it, two fingers or
// Ctrl + wheel zoom, a mouse can drag it, and − / 맞춤 / + work everywhere.
function bindRelationChart(root, graph) {
    let focused = null;
    let shown = graph;
    let zoom = 1;
    let userZoomed = false;
    const stage = () => root.querySelector('.lm-rel-stage');
    const svgOf = () => stage()?.querySelector('.lm-rel-svg');
    const size = (svg) => ({ w: Number(svg.dataset.w) || 400, h: Number(svg.dataset.h) || 300, x: Number(svg.dataset.x) || 0, y: Number(svg.dataset.y) || 0 });
    const phone = () => typeof window !== 'undefined' && window.innerWidth < 600;
    const fitZoom = () => {
        const st = stage();
        const svg = svgOf();
        if (!st || !svg || !st.clientWidth) return null;
        const { w, h } = size(svg);
        const maxH = parseFloat(getComputedStyle(st).maxHeight) || 600;
        return Math.min((st.clientWidth - 4) / w, (maxH - 4) / h, 1.25);
    };
    const MIN = 0.3;
    const MAX = 2.4;
    const buttons = () => {
        const fit = fitZoom() ?? zoom;
        root.querySelectorAll('.lm-rel-zoom-out').forEach(b => { b.disabled = zoom <= MIN + 0.01; });
        root.querySelectorAll('.lm-rel-zoom-in').forEach(b => { b.disabled = zoom >= MAX - 0.01; });
        root.querySelectorAll('.lm-rel-zoom-fit').forEach(b => { b.disabled = Math.abs(zoom - fit) < 0.02; });
        root.querySelectorAll('.lm-rel-zoom-pct').forEach(el => { el.textContent = `${Math.round(zoom * 100)}%`; });
    };
    // Zoom around a point of the frame (its middle by default), keeping that point still.
    const setZoom = (z, ax, ay) => {
        const st = stage();
        const svg = svgOf();
        if (!st || !svg) return;
        const { w, h } = size(svg);
        const cx = ax ?? st.clientWidth / 2;
        const cy = ay ?? st.clientHeight / 2;
        const ux = (st.scrollLeft + cx - Math.max(0, (st.clientWidth - w * zoom) / 2)) / zoom;
        const uy = (st.scrollTop + cy) / zoom;
        zoom = Math.max(MIN, Math.min(MAX, z));
        svg.style.width = `${(w * zoom).toFixed(1)}px`;
        svg.style.height = `${(h * zoom).toFixed(1)}px`;
        st.scrollLeft = ux * zoom - cx;
        st.scrollTop = uy * zoom - cy;
        st.classList.toggle('zoomed', w * zoom > st.clientWidth + 1 || h * zoom > st.clientHeight + 1);
        buttons();
    };
    // First look: the whole chart if it is still readable that way; otherwise readable writing
    // (about 12 px and up) with the person in the middle in view, and the rest a swipe away.
    const initial = () => {
        const st = stage();
        const svg = svgOf();
        const fit = fitZoom();
        if (!st || !svg || fit === null) return false;
        const readable = phone() ? 0.82 : 0.72;
        const z = Math.max(fit, Math.min(readable, 1));
        zoom = z;
        setZoom(z);
        // Start from the middle of the picture (the layout puts the most connected person there).
        const { w, h } = size(svg);
        st.scrollLeft = (w * zoom - st.clientWidth) / 2;
        st.scrollTop = fit >= readable ? 0 : (h * zoom - st.clientHeight) / 2 + 30 * zoom;
        return true;
    };
    const focusNode = (key) => {
        focused = key || null;
        const name = shown.nodes.find(nd => nd.key === key)?.name || key;
        // Picking a person redraws the chart around them; "전체" brings the whole chart back.
        const st = stage();
        if (st) st.innerHTML = relationSvg(key ? egoGraph(shown, key) : trimGraph(shown));
        userZoomed = false;
        initial();
        const more = root.querySelector('.lm-rel-more');
        if (more) more.hidden = !!key;
        root.querySelectorAll('.lm-rel-node').forEach(g => g.classList.toggle('picked', !!key && g.dataset.node === key));
        root.querySelectorAll('.lm-person-chip').forEach(b => b.classList.toggle('on', (b.dataset.person || null) === focused));
        root.querySelectorAll('.lm-rel-card').forEach(el => {
            el.classList.remove('lit');
            el.hidden = !!key && el.dataset.a !== key && el.dataset.b !== key;
        });
        root.querySelectorAll('.lm-rel-row.lit').forEach(el => el.classList.remove('lit'));
        const bar = root.querySelector('.lm-rel-filter');
        if (bar) {
            bar.hidden = !key;
            bar.querySelector('span').textContent = key ? `${name}의 관계 ${root.querySelectorAll('.lm-rel-card:not([hidden]) .lm-rel-row').length}개` : '';
        }
    };
    const st0 = stage();
    if (st0) {
        // The manager tab may be hidden when the chart is made: size it once it can be measured,
        // and again when the window changes, until the user zooms by hand.
        if (!initial() || typeof ResizeObserver !== 'undefined') {
            let lastW = st0.clientWidth;
            if (typeof ResizeObserver !== 'undefined') {
                new ResizeObserver(() => {
                    const wNow = st0.clientWidth;
                    if (!wNow || wNow === lastW) return;
                    lastW = wNow;
                    if (!userZoomed) initial(); else buttons();
                }).observe(st0);
            }
        }
        // Two fingers zoom; one finger is left to the browser so the frame scrolls natively.
        let pinch = null;
        const touchMid = (t, st) => {
            const r = st.getBoundingClientRect();
            return { x: (t[0].clientX + t[1].clientX) / 2 - r.left, y: (t[0].clientY + t[1].clientY) / 2 - r.top, d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1 };
        };
        st0.addEventListener('touchstart', (event) => {
            if (event.touches.length === 2) pinch = { ...touchMid(event.touches, st0), z: zoom };
        }, { passive: true });
        st0.addEventListener('touchmove', (event) => {
            if (!pinch || event.touches.length !== 2) return;
            event.preventDefault();
            const m = touchMid(event.touches, st0);
            userZoomed = true;
            setZoom(pinch.z * (m.d / pinch.d), m.x, m.y);
        }, { passive: false });
        st0.addEventListener('touchend', (event) => { if (event.touches.length < 2) pinch = null; }, { passive: true });
        st0.addEventListener('wheel', (event) => {
            if (!event.ctrlKey) return;
            event.preventDefault();
            const r = st0.getBoundingClientRect();
            userZoomed = true;
            setZoom(zoom * (event.deltaY < 0 ? 1.12 : 1 / 1.12), event.clientX - r.left, event.clientY - r.top);
        }, { passive: false });
        // A mouse drags the chart around (touch already scrolls by itself).
        let drag = null;
        let dragged = false;
        st0.addEventListener('pointerdown', (event) => {
            if (event.pointerType !== 'mouse' || event.button !== 0) return;
            drag = { x: event.clientX, y: event.clientY, sl: st0.scrollLeft, st: st0.scrollTop };
            dragged = false;
        });
        st0.addEventListener('pointermove', (event) => {
            if (!drag) return;
            const dx = event.clientX - drag.x;
            const dy = event.clientY - drag.y;
            if (!dragged && Math.hypot(dx, dy) < 5) return;
            dragged = true;
            st0.classList.add('dragging');
            st0.scrollLeft = drag.sl - dx;
            st0.scrollTop = drag.st - dy;
        });
        const stop = () => { drag = null; st0.classList.remove('dragging'); };
        st0.addEventListener('pointerup', stop);
        st0.addEventListener('pointerleave', stop);
        // The click that ends a drag should not also pick a person.
        st0.addEventListener('click', (event) => {
            if (dragged) { dragged = false; event.stopPropagation(); event.preventDefault(); }
        }, true);
    }
    const relList = root.querySelector('.lm-rel-list');
    if (relList) {
        fitRelMore(root);
        if (typeof ResizeObserver !== 'undefined') {
            let lastListW = relList.clientWidth;
            new ResizeObserver(() => {
                if (relList.clientWidth === lastListW) return;
                lastListW = relList.clientWidth;
                fitRelMore(root);
            }).observe(relList);
        }
    }
    root.addEventListener('click', (event) => {
        if (event.target.closest('.lm-rel-zoom-in')) { userZoomed = true; setZoom(zoom * 1.25); return; }
        if (event.target.closest('.lm-rel-zoom-out')) { userZoomed = true; setZoom(zoom / 1.25); return; }
        if (event.target.closest('.lm-rel-zoom-fit')) {
            userZoomed = true;
            const f = fitZoom();
            if (f !== null) { setZoom(f); const st = stage(); st.scrollLeft = 0; st.scrollTop = 0; }
            return;
        }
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
            const row = root.querySelector(`.lm-rel-row[data-edge="${i}"]`);
            row?.closest('.lm-rel-card')?.removeAttribute('hidden');
            root.querySelectorAll('.lm-rel-edge, .lm-rel-tag').forEach(g => g.classList.toggle('lit', g.dataset.edge === i));
            root.querySelectorAll('.lm-rel-row').forEach(el => el.classList.toggle('lit', el === row));
            fitRelMore(root);
            row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            return;
        }
        const more = event.target.closest('.lm-rel-more-btn');
        if (more) {
            const row = more.closest('.lm-rel-row');
            const open = row.classList.toggle('open');
            more.textContent = open ? '접기' : '더 보기';
            more.setAttribute('aria-expanded', open ? 'true' : 'false');
        }
    });
    root.addEventListener('keydown', (event) => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target.closest?.('.lm-rel-node, .lm-rel-tag')) {
            event.preventDefault();
            event.target.closest('.lm-rel-node, .lm-rel-tag').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        }
    });
    // Same people and lines with other words (the Korean view): redraw the chart, the person
    // chips and the cards, keeping the person picked.
    const setGraph = (g) => {
        shown = g;
        const people = root.querySelector('.lm-rel-people');
        if (people) {
            const tmp = document.createElement('div');
            tmp.innerHTML = relationPeople(g);
            if (tmp.firstElementChild) people.replaceWith(tmp.firstElementChild);
        }
        const list = root.querySelector('.lm-rel-list');
        if (list) list.innerHTML = relationCards(g, { editable: list.dataset.editable === '1' });
        focusNode(focused);
        fitRelMore(root);
    };
    return { setGraph };
}

function relationChartHtml(graph, { editable = false } = {}) {
    if (!graph.edges.length) return '';
    return `
  ${relationPeople(graph)}
  <div class="lm-rel-frame">
    <div class="lm-rel-stage">${relationSvg(trimGraph(graph))}</div>
  </div>
  <div class="lm-rel-bar">
    <p class="lm-hint lm-rel-pan-hint"><span class="lm-rel-hint-touch">밀어서 둘러보고, 두 손가락으로 키워요. 숫자를 누르면 전체가 보여요.</span><span class="lm-rel-hint-mouse">끌어서 옮기고, Ctrl + 휠로 키워요. 숫자를 누르면 전체가 보여요.</span></p>
    <div class="lm-rel-zoom" role="group" aria-label="관계도 크기">
      <button type="button" class="lm-icon-btn lm-rel-zoom-out" title="작게" aria-label="작게">−</button>
      <button type="button" class="lm-icon-btn lm-rel-zoom-fit" title="전체가 보이게 맞추기" aria-label="전체가 보이게 맞추기"><span class="lm-rel-zoom-pct">100%</span></button>
      <button type="button" class="lm-icon-btn lm-rel-zoom-in" title="크게" aria-label="크게">+</button>
    </div>
  </div>
  ${trimGraph(graph).hidden ? `<p class="lm-hint lm-rel-more">인물이 많아서 관계가 많은 ${relChartMax()}명만 그렸어요. 위 칩에서 다른 인물을 누르면 그 사람 중심으로 다시 그려요.</p>` : ''}
  <div class="lm-rel-under">
    ${relationLegend(graph)}
  </div>
  <div class="lm-rel-filter" hidden><span></span><button type="button" class="lm-link-btn lm-rel-all">전체 보기</button></div>
  <h4 class="lm-subhead">관계 한눈에 <span class="lm-count">${graph.edges.length}</span></h4>
  <div class="lm-rel-list" data-editable="${editable ? 1 : 0}">${relationCards(graph, { editable })}</div>`;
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
    <b class="lm-shift-who" data-trn>${esc(x.who)}</b>${x.toward ? `<span class="lm-shift-toward">→ <span data-trn>${esc(x.toward)}</span></span>` : ''}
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
  <div class="lm-emo-head"><span class="lm-shift-kind">${SHIFT_KINDS[x.kind]}</span>${x.toward ? `<span class="lm-shift-toward">→ <span data-trn>${esc(x.toward)}</span></span>` : ''}<span class="lm-spacer"></span>${shiftRange(x)}</div>
  ${shiftLine(x)}
  ${x.why ? `<p class="lm-shift-why" data-tr>${esc(x.why)}</p>` : ''}
</li>`).join('');
        return `<details class="lm-emo-person" ${gi < 4 ? 'open' : ''}>
  <summary><span class="lm-emo-name" data-trn>${esc(g.name)}</span><span class="lm-emo-now">지금${last.toward ? ` · <span data-trn>${esc(last.toward)}</span>에게` : ''} <b data-tr>${esc(last.after || '…')}</b></span><span class="lm-count">${g.items.length}</span></summary>
  <ol class="lm-emo-steps">${steps}</ol>
</details>`;
    }).join('');
}

function changeLogHtml(memory) {
    const shifts = sortedShifts(memory);
    const growth = (memory.cast || []).flatMap(m => (m.growth || []).map(g => ({ who: m.name, text: g.text, at: g.at, once: g.once })))
        .filter(g => String(g.text || '').trim());
    const people = [...new Map([...shifts.map(x => [normName(x.who), x.who]), ...growth.map(g => [normName(g.who), g.who])]).entries()];
    const count = (k) => k === 'growth' ? growth.length : shifts.filter(x => x.kind === k).length;
    const chip = (k, label) => `<button type="button" class="lm-person-chip${k === 'all' ? ' on' : ''}" data-shift-filter="${k}" ${k !== 'all' && !count(k) ? 'disabled' : ''}>${label}<span class="lm-count">${k === 'all' ? shifts.length + growth.length : count(k)}</span></button>`;
    const growthRows = growth.map(g => `
<div class="lm-shift lm-shift-growth" data-kind="growth" data-who="${esc(normName(g.who))}">
  <div class="lm-shift-top"><span class="lm-shift-kind">${g.once ? '한 번 보인 모습' : '성장'}</span><b class="lm-shift-who" data-trn>${esc(g.who)}</b><span class="lm-spacer"></span>${g.at >= 0 ? `<button type="button" class="lm-range lm-jump-msg" data-jump="${g.at}" title="이 장면으로 이동">#${g.at}</button>` : '<span class="lm-range">이전 채팅</span>'}</div>
  <p class="lm-shift-why lm-shift-text" data-tr>${esc(g.text)}</p>
</div>`).join('');
    if (!shifts.length && !growth.length) return shiftsEmpty('아직 기록된 변화가 없어요. 압축하면 요약과 함께 쌓여요.');
    return `
<div class="lm-shift-filters">
  <div class="lm-chip-row">${chip('all', '전체')}${chip('relation', '관계')}${chip('emotion', '감정')}${chip('change', '변화')}${chip('growth', '성장')}</div>
  ${people.length > 1 ? `<label class="lm-shift-person-wrap"><span>인물</span><select class="text_pole lm-shift-person" aria-label="인물"><option value="">모든 인물</option>${people.map(([k, name]) => `<option value="${esc(k)}" data-trn>${esc(name)}</option>`).join('')}</select></label>` : ''}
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
    ${relKoNeeds(memory).count ? `<div class="lm-relko-bar">${relKoButtonHtml()}</div>` : ''}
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
    const chart = bindRelationChart(pane, relationGraph(memory));
    bindRelationKorean(pane, memory, chart);
    decorateRelationLocker(pane, memory);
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

// ---------------------------------------------------------------- 관계도 한국어로 보기
// The relationship map, emotion changes and change log read in Korean: names in Hangul (as they
// are read in the story's language), captions and descriptions translated. Saved per chat, so
// reopening (even after a reload) shows Korean right away without asking the model again.
const relKoMem = new Map();
const relKoKey = (chatId) => `lm_relko_${chatId}`;

async function loadRelKo(chatId = ctx().getCurrentChatId()) {
    const id = String(chatId ?? '');
    if (relKoMem.has(id)) return relKoMem.get(id);
    let saved = null;
    if (id) { try { saved = await store()?.getItem(relKoKey(id)); } catch { /* no storage */ } }
    const dict = { on: !!saved?.on, names: { ...(saved?.names || {}) }, texts: { ...(saved?.texts || {}) } };
    relKoMem.set(id, dict);
    return dict;
}

async function saveRelKo(chatId, dict) {
    const id = String(chatId ?? '');
    relKoMem.set(id, dict);
    if (!id) return;
    try { await store()?.setItem(relKoKey(id), { on: dict.on, names: dict.names, texts: dict.texts }); } catch (err) { console.warn(LOG_PREFIX, 'save relation translation', err); }
}

// Everything the relationship views show that is not Korean yet: people's names and texts.
function relKoNeeds(memory) {
    const names = new Set();
    const texts = new Set();
    const addN = (n) => { const t = String(n ?? '').trim(); if (t && !alreadyIn(t, 'Korean')) names.add(t); };
    const addT = (x) => { const t = String(x ?? '').trim(); if (t && !alreadyIn(t, 'Korean')) texts.add(t); };
    if (memory) {
        const graph = relationGraph(memory);
        for (const nd of graph.nodes) addN(nd.name);
        for (const e of graph.edges) { addN(e.a); addN(e.b); if (e.label) addT(e.label); addT(e.value); }
        for (const x of memory.shifts || []) { addN(x.who); addN(x.toward); addT(x.before); addT(x.after); addT(x.why); }
        for (const m of memory.cast || []) {
            for (const g of m.growth || []) if (String(g.text || '').trim()) { addN(m.name); addT(g.text); }
        }
    }
    return { names: [...names], texts: [...texts], count: names.size + texts.size };
}

function relKoMissing(memory, dict) {
    const need = relKoNeeds(memory);
    return need.names.filter(n => !dict.names[n]).length + need.texts.filter(t => !dict.texts[t]).length;
}

// Names as they are read, in Hangul. A description used as a name ("the man in white") is
// translated instead. Anything unsure stays as written.
async function readNamesInHangul(names, signal = null) {
    const out = {};
    for (let i = 0; i < names.length; i += 40) {
        const part = names.slice(i, i + 40);
        const input = Object.fromEntries(part.map((n, k) => [String(k + 1), n]));
        const system = 'You write the names of story characters in Korean Hangul. The user sends a JSON object of numbered names. For each, write how the name is read, in Hangul: Japanese names by their Japanese reading (美奈 → 미나, 健 → 켄), Chinese names by their Mandarin reading (林远 → 린위안), Western names by the usual Korean spelling (Alice → 앨리스). If a value is a description or title rather than a name, translate it into short natural Korean. If you are not sure how a name is read, return it unchanged. Reply with ONLY a JSON object with exactly the same keys.';
        let parsed = null;
        try { parsed = parseJsonLenient(await callModel(system, JSON.stringify(input), { task: 'helper', retries: 1, signal })); } catch (err) {
            if (String(err?.message) === 'aborted') throw err;
            console.warn(LOG_PREFIX, 'name reading failed', err);
        }
        if (Array.isArray(parsed) && parsed.length === 1 && parsed[0] && typeof parsed[0] === 'object') parsed = parsed[0];
        part.forEach((n, k) => {
            const v = parsed && typeof parsed === 'object' ? parsed[String(k + 1)] : null;
            if (typeof v === 'string' && v.trim() && v.trim().length <= 40 && !looksRefused(v)) out[n] = v.trim();
        });
    }
    return out;
}

// Translate only what is missing, names first so the texts use the same Hangul names.
async function relKoTranslate(memory, dict, { onProgress = null } = {}) {
    const need = relKoNeeds(memory);
    let failed = 0;
    const names = need.names.filter(n => !dict.names[n]);
    if (names.length) {
        onProgress?.(0, 0);
        const read = await readNamesInHangul(names);
        Object.assign(dict.names, read);
        failed += names.filter(n => !read[n]).length;
    }
    const texts = need.texts.filter(t => !dict.texts[t]);
    if (texts.length) {
        const glossary = need.names.filter(n => dict.names[n] && dict.names[n] !== n).map(n => `${n} = ${dict.names[n]}`).join('; ');
        const note = glossary ? `Exception: write these character names in Hangul exactly as given: ${glossary}.` : '';
        const out = await translateTexts(texts, 'Korean', { onProgress, note, cacheTag: glossary ? `+names:${hashString(glossary)}` : '', });
        texts.forEach((t, i) => { if (out[i] && out[i] !== t) dict.texts[t] = out[i]; });
        failed += out.failed || 0;
    }
    // Keep only what this chat still shows, so the saved copy does not grow forever.
    const keepN = new Set(need.names);
    const keepT = new Set(need.texts);
    dict.names = Object.fromEntries(Object.entries(dict.names).filter(([k]) => keepN.has(k)));
    dict.texts = Object.fromEntries(Object.entries(dict.texts).filter(([k]) => keepT.has(k)));
    return failed;
}

// The relationship graph with Korean words; keys stay the same, so picking a person still works.
function koRelationGraph(graph, dict) {
    const n = (x) => dict.names[String(x ?? '').trim()] || x;
    const t = (x) => dict.texts[String(x ?? '').trim()] || x;
    return {
        ...graph,
        nodes: graph.nodes.map(nd => ({ ...nd, name: n(nd.name), orig: nd.name })),
        edges: graph.edges.map(e => ({ ...e, a: n(e.a), b: n(e.b), origA: e.a, origB: e.b, label: e.label ? t(e.label) : '', value: t(e.value) })),
    };
}

// Emotion changes and the change log are swapped in place ([data-tr] texts, [data-trn] names).
function relKoSwapText(root, dict, on) {
    root.querySelectorAll('[data-tr], [data-trn]').forEach(el => {
        if (el.closest('.lm-rel-list, .lm-rel-svg, .lm-rel-people')) return;
        if (el.dataset.orig === undefined) el.dataset.orig = el.textContent;
        const orig = el.dataset.orig;
        const key = orig.trim();
        const ko = el.hasAttribute('data-trn') ? dict.names[key] : dict.texts[key];
        el.textContent = on && ko ? ko : orig;
    });
}

function relKoButtonHtml() {
    return `<span class="lm-relko"><button type="button" class="lm-toolbtn lm-relko-btn" title="이름은 한글 읽기로, 관계와 설명은 한국어로 보여줘요. 저장된 기억은 그대로예요">${icon('wiki')}<span>한국어로 보기</span></button><button type="button" class="lm-link-btn lm-relko-more" hidden></button></span>`;
}

function bindRelationKorean(root, memory, chart) {
    const btn = root.querySelector('.lm-relko-btn');
    if (!btn || !memory) return;
    const more = root.querySelector('.lm-relko-more');
    const label = btn.querySelector('span');
    const chatId = ctx().getCurrentChatId();
    const graph = relationGraph(memory);
    let dict = null;
    const show = (on) => {
        chart?.setGraph?.(on ? koRelationGraph(graph, dict) : graph);
        relKoSwapText(root, dict, on);
        btn.dataset.state = on ? 'ko' : '';
        label.textContent = on ? '원문 보기' : '한국어로 보기';
        const left = on ? relKoMissing(memory, dict) : 0;
        if (more) { more.hidden = !left; more.textContent = left ? `새 내용 ${left}개 번역` : ''; }
    };
    const translate = async () => {
        btn.disabled = true;
        if (more) more.disabled = true;
        label.textContent = '번역하는 중… 닫아도 계속돼요';
        try {
            const failed = await relKoTranslate(memory, dict, {
                onProgress: (i, n) => { label.textContent = n > 1 ? `번역하는 중 ${i}/${n}… 닫아도 계속돼요` : '번역하는 중… 닫아도 계속돼요'; },
            });
            dict.on = true;
            await saveRelKo(chatId, dict);
            if (failed) toastr.warning(`${failed}개는 번역하지 못해서 원문으로 뒀어요.`, APP_NAME, { timeOut: 5000 });
            if (!root.isConnected) {
                toastr.success('관계도 번역이 끝났어요. 다시 열면 한국어로 보여요.', APP_NAME, { timeOut: 6000 });
                return;
            }
            show(true);
        } catch (err) {
            reportError('관계도 번역 실패', err);
            show(btn.dataset.state === 'ko');
        } finally {
            btn.disabled = false;
            if (more) more.disabled = false;
        }
    };
    btn.disabled = true;
    loadRelKo(chatId).then(d => {
        dict = d;
        btn.disabled = false;
        // Turned on before: open in Korean with what was translated (new notes wait for a press).
        if (dict.on && root.isConnected) show(true);
    });
    btn.addEventListener('click', () => {
        if (!dict || btn.disabled) return;
        if (btn.dataset.state === 'ko') {
            dict.on = false;
            saveRelKo(chatId, dict);
            show(false);
            return;
        }
        if (!relKoMissing(memory, dict)) {
            dict.on = true;
            saveRelKo(chatId, dict);
            show(true);
            return;
        }
        translate();
    });
    more?.addEventListener('click', () => { if (dict && !more.disabled) translate(); });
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
    ${graph.edges.length && relKoNeeds(memory).count ? relKoButtonHtml() : ''}
  </div>
  ${graph.edges.length ? `
  <p class="lm-hint">기록부의 관계 항목으로 그렸어요. 선 위 글씨는 두 사람 사이를 짧게 적은 거예요. 인물을 누르면 그 사람의 관계만, 선을 누르면 그 관계의 설명을 보여줘요.</p>
  ${relationChartHtml(graph)}` : '<div class="lm-empty">아직 그릴 관계가 없어요. 압축하면 기록부에 “A -> B” 형식의 관계 항목이 생기고, 여기에 그려져요. 기억장 → 기록부에서 직접 추가해도 돼요.</div>'}
</div>`;
    applyThemeMode(root.firstElementChild);
    bindRelationKorean(root, memory, bindRelationChart(root, graph));
    decorateRelationLocker(root, memory);
    await new c.Popup(root, c.POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true, allowVerticalScrolling: true, leftAlign: true }).show();
}

