// ---------------------------------------------------------------- archive

function archiveNode(memory, node, kind = 'timeline', ownerId = null) {
    if (!node?.text) return;
    if (memory.archive.some(a => a.id === node.id)) return;
    memory.archive.push({
        id: node.id,
        ownerId,
        kind,
        title: node.title,
        text: node.text,
        keywords: node.keywords || [],
        importance: node.importance || 3,
        from: node.from,
        to: node.to,
        ...(node.tier ? { tier: node.tier } : {}),
        ...(node.when ? { when: node.when } : {}),
        ...(node.knownBy?.length ? { knownBy: [...node.knownBy] } : {}),
        ...(node.due ? { due: node.due } : {}),
    });
    const max = getSettings().archiveMax;
    if (memory.archive.length > max) {
        memory.archive.sort((a, b) => (a.importance - b.importance) || ((a.from ?? 0) - (b.from ?? 0)));
        memory.archive.splice(0, memory.archive.length - max);
        memory.archive.sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
    }
}

// A record of the fact sheet. v2.8.40: who knows a secret and when something is due go along.
// Without them recall told a secret as if everyone knew it.
function archiveEntry(memory, e) {
    archiveNode(memory, {
        id: e.id, title: `${CATEGORY_EN[e.cat] || e.cat}: ${e.key}`, text: e.value, keywords: [e.key], importance: e.importance,
        from: e.updatedAt, to: e.updatedAt, knownBy: asList(e.knownBy), due: String(e.due || '').trim(),
    }, 'ledger');
}

// " (known only by: ...; due: ...)". Only shown, not searched, so nothing has to be indexed again.
function entryLimits(e) {
    const bits = [
        asList(e.knownBy).length && !/known only by/i.test(String(e.value ?? e.text ?? '')) && `known only by: ${asList(e.knownBy).join(', ')}`,
        String(e.due || '').trim() && `due: ${String(e.due).trim()}`,
    ].filter(Boolean);
    return bits.length ? ` (${bits.join('; ')})` : '';
}

