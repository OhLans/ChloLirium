export const MEMORY_MODES = Object.freeze(['inactive', 'keywords', 'vectorized', 'constant']);
export const SCENE_TIER = 0;
export const MAX_PREVIOUS_SUMMARIES = 7;

export function storyMessages(chat, start = 0, end = chat.length - 1) {
    const messages = [];
    for (let index = start; index <= end && index < chat.length; index++) {
        const message = chat[index];
        if (!message || message.is_system || typeof message.mes !== 'string' || !message.mes.trim()) continue;
        messages.push({ index, speaker: message.name ?? '', user: !!message.is_user, text: message.mes });
    }
    return messages;
}

export function nextCheckpoint(counts, endCovered, first, rollover) {
    let total = 0;
    for (const { index, tokens } of counts) {
        total += tokens;
        if (index <= endCovered) continue;
        const before = total - tokens;
        const milestone = before < first && total >= first ? 'first' : before < rollover && total >= rollover ? 'rollover' : null;
        if (milestone) return { start: endCovered + 1, end: index, milestone };
    }
    return null;
}

export function entryTier(entry) {
    return Number(entry.chloMemory?.tier ?? entry.stmbSummaryTier) || SCENE_TIER;
}

export function sceneContextOptions(settings) {
    const limit = Number(settings?.limit);
    const from = typeof settings?.from === 'string' ? settings.from : '';
    const day = /^\d{4}-\d{2}-\d{2}$/.test(from) ? new Date(from + 'T00:00:00') : null;
    const validDay = day && day.getFullYear() === Number(from.slice(0, 4))
        && day.getMonth() + 1 === Number(from.slice(5, 7)) && day.getDate() === Number(from.slice(8, 10));
    return { limit: Number.isInteger(limit) ? Math.min(MAX_PREVIOUS_SUMMARIES, Math.max(0, limit)) : 0, from: validDay ? from : '' };
}

export function selectPreviousSceneSummaries(entries, { options, sceneStart, sceneStartAt, isCurrentChat, timeAtMessage }) {
    if (!options.limit) return [];
    const cutoff = options.from ? new Date(options.from + 'T00:00:00').getTime() : null;
    const fromThisChat = [];
    const fromEarlierChats = [];
    for (const entry of entries) {
        if (entry.stmbSummary || entryTier(entry) !== SCENE_TIER || typeof entry.content !== 'string' || !entry.content.trim()) continue;
        const current = isCurrentChat(entry);
        const end = entry.STMB_end;
        // Even when the book is shared, a scene in this chat is earlier only
        // if its entire range precedes the source being summarized.
        if (current && (!Number.isInteger(end) || end < 0 || end >= sceneStart)) continue;
        const at = (current ? timeAtMessage(end) : null) ?? entry.chloMemory?.sourceEndAt ?? null;
        const dated = Number.isFinite(at);
        if (cutoff !== null && (!dated || at < cutoff)) continue;
        if (!current && dated && Number.isFinite(sceneStartAt) && at >= sceneStartAt) continue;
        (current ? fromThisChat : fromEarlierChats).push({ entry, end, at: dated ? at : Number.MIN_SAFE_INTEGER });
    }
    fromEarlierChats.sort((a, b) => a.at - b.at || Number(a.entry.uid) - Number(b.entry.uid));
    fromThisChat.sort((a, b) => a.end - b.end || Number(a.entry.uid) - Number(b.entry.uid));
    return [...fromEarlierChats, ...fromThisChat].slice(-options.limit).map(({ entry }) => ({
        title: (typeof entry.comment === 'string' && entry.comment.trim()) || 'Memory #' + entry.uid,
        memory: entry.content,
    }));
}

export function entryMode(entry) {
    if (entry.disable) return 'inactive';
    if (entry.constant) return 'constant';
    if (entry.vectorized) return 'vectorized';
    return 'keywords';
}

export function entryKeywords(entry) {
    return Array.isArray(entry.chloMemory?.keywords) ? entry.chloMemory.keywords : entry.key ?? [];
}

export function applyMode(entry, mode, keywords) {
    if (!MEMORY_MODES.includes(mode)) throw new Error('Select a memory activation mode.');
    entry.disable = mode === 'inactive';
    entry.constant = mode === 'constant';
    entry.vectorized = mode === 'vectorized';
    // Keep literal search terms as metadata for every mode. Only Keywords
    // puts them in the native World Info trigger field.
    entry.key = mode === 'keywords' ? [...keywords] : [];
}

export function readGeneratedDraft(content, memberIds = null) {
    if (typeof content !== 'string') throw new Error('The model returned no memory.');
    let result;
    try {
        result = JSON.parse(content.trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/, ''));
    } catch {
        throw new Error('The model did not return valid memory JSON. Try again or check the prompt.');
    }
    let assignment;
    if (memberIds) {
        const { summary, used, unassigned } = readConsolidation(result, memberIds);
        result = summary;
        assignment = { memberIds: used, unassigned };
    }
    const title = result?.title?.trim?.();
    const body = (memberIds ? result?.summary : result?.content)?.trim?.();
    if (!title || !body || !Array.isArray(result.keywords)) throw new Error('The memory needs a title, content, and a keywords list.');
    return { title, content: body, keywords: cleanKeywords(result.keywords), ...assignment };
}

function readConsolidation(result, expectedIds) {
    if (!Array.isArray(result?.summaries) || result.summaries.length > 1 || !Array.isArray(result.unassigned_items)) {
        throw new Error('The consolidation must return a single summary for the usable memories and list any unusable sources.');
    }
    const [summary] = result.summaries;
    if (result.summaries.length && (!Array.isArray(summary?.member_ids) || !summary.member_ids.length)) {
        throw new Error('The consolidated summary needs at least one source ID.');
    }
    const ids = (summary?.member_ids ?? []).map(String);
    const unassigned = result.unassigned_items.map(item => ({
        id: String(item?.id), reason: typeof item?.reason === 'string' ? item.reason.trim() : '',
    }));
    const allIds = [...ids, ...unassigned.map(item => item.id)];
    const uniqueIds = new Set(allIds);
    if (allIds.length !== expectedIds.length || uniqueIds.size !== allIds.length
        || expectedIds.some(id => !uniqueIds.has(id)) || unassigned.some(item => !item.reason)) {
        throw new Error('The consolidation must account for each selected source ID exactly once and explain any skipped sources.');
    }
    if (!summary) throw new Error('The model found no usable memories in the selection.');
    const assigned = new Set(ids);
    return { summary, used: expectedIds.filter(id => assigned.has(id)), unassigned };
}

export function cleanKeywords(keywords) {
    return [...new Set(keywords.filter(word => typeof word === 'string').map(word => word.trim()).filter(Boolean))].slice(0, 100);
}

export function readUsage(packet, task) {
    const usage = packet?.usage;
    const valid = value => Number.isSafeInteger(value) && value >= 0;
    return {
        task,
        model: typeof packet?.model === 'string' ? packet.model : '',
        input: valid(usage?.prompt_tokens) ? usage.prompt_tokens : null,
        output: valid(usage?.completion_tokens) ? usage.completion_tokens : null,
        total: valid(usage?.total_tokens) ? usage.total_tokens : null,
    };
}
