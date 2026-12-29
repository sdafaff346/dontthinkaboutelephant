// ---------------------------------------------------------------- looking things up in the whole story (v2.8.35)
// The recall index was only used for replies. The memory check, 말로 고치기, 재미 살리기 and the
// warnings each searched by keywords alone, and a Korean request shares no word with notes
// written in English, so the right place was never even shown to the model.
// - searched by meaning as well where the index is on, and by keywords always;
// - a model that lacks something says what (MemR3, arXiv 2512.20237: track the gap, fetch it);
// - an outdated line next to the right one misleads more than an unrelated one does
//   (2610.36308), so what is newer is marked as newer.

const indexReady = () => getSettings().recallEnabled && denseAllowed() && !vectorCooling();

// Moments of the story about something, or [] when nothing answers in time.
async function storySearch(memory, queries, { topK = 6, budget = 1200, before = Infinity } = {}) {
    const list = [queries].flat().map(q => String(q || '').replace(/\s+/g, ' ').trim().slice(0, 900)).filter(Boolean);
    if (!list.length) return [];
    const options = { topK, budget, allNodes: true, before };
    try {
        return (await withTimeout(hybridRecall(memory, list, options), getSettings().queryTimeoutMs + 1000)).results.map(r => r.item);
    } catch {
        return (await hybridRecall(memory, list, { ...options, useDense: false })).results.map(r => r.item);
    }
}

const storyLine = (item, room = 700) => `- [${rangeLabel(item.from ?? -2, item.to ?? item.from ?? -2)}] ${String(item.display || item.text).replace(/\s*\n+\s*/g, ' / ').slice(0, room)}`;

// The summaries and events behind search results.
function searchedThings(memory, items) {
    const events = new Map((memory.events || []).filter(e => typeof e?.text === 'string').map(e => [hashString(`ev|${e.id}|${eventEmbedText(e)}`), e]));
    return items.map(x => (x.kind === 'node' ? memory.timeline.find(n => n.id === x.nodeId) : x.kind === 'event' ? events.get(x.hash) : null)).filter(Boolean);
}

// The end of long messages. A group of messages was indexed only up to rawChunkChars, so what
// was said later in a long reply could not be found by any search. shown: the lines without
// status bars; from: how many characters of them the first item already covers.
function rawTails(group, size, from) {
    const out = [];
    let passed = 0;
    for (const g of group) {
        const head = (g.show.match(/^\[#[^\]]*\] [^\n]{0,80}?: /) || [''])[0];
        const start = Math.max(0, from - passed);
        passed += g.show.length + (g.show ? 1 : 0);
        let rest = start ? g.show.slice(start) : g.show;
        // Begin with a whole sentence where one starts close by.
        const cut = start ? rest.slice(0, 200).search(/[.!?。！？…]["”’」』)*]*\s/) : -1;
        if (cut >= 0) rest = rest.slice(cut).replace(/^[.!?。！？…]["”’」』)*]*\s+/, '');
        for (const piece of rest.trim() ? checkQueries(rest, Math.max(200, size - head.length), Infinity) : []) {
            if (piece.length < 40) continue;
            out.push({ i: g.i, text: piece.startsWith(head) && head ? piece : `${head}${piece}` });
        }
    }
    return out;
}
