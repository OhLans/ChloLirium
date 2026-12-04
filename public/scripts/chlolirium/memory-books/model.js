export const MEMORY_MODES = Object.freeze(['inactive', 'keywords', 'vectorized', 'constant']);
export const SCENE_TIER = 0;
export const DEFAULT_SCENE_PROMPT = 'Summarize the selected roleplay scene as continuity reference. Return only JSON with "title" (a short title), "content" (Timeline, chronological History, Current Continuity, and Key Exchanges when useful), and "keywords" (concrete search terms). Distinguish events, beliefs, plans, corrections, and what each person knows. Preserve the wording of important direct quotes and the intensity of actions. Omit unsupported or irrelevant details.';
export const DEFAULT_CONSOLIDATION_PROMPT = 'Combine all selected {{stmbchildtier}} entries in source order into one {{stmbtier}}. Preserve chronology, changes that matter, unresolved plans, who knows what, direct quotes worth recalling, and explicit corrections. Use a single History and a Current Continuity section for the end of the batch. Return only JSON: {"summaries":[{"title":"short title","summary":"combined memory","keywords":[],"member_ids":["all supplied source IDs in order"]}],"unassigned_items":[]}. Do not invent causes, quote wording, or outcomes.';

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
    if (memberIds) {
        if (result?.summaries?.length !== 1 || !Array.isArray(result.unassigned_items) || result.unassigned_items.length) {
            throw new Error('The consolidation must contain one summary covering every selected entry.');
        }
        result = result.summaries[0];
        const ids = result?.member_ids;
        if (!Array.isArray(ids) || ids.length !== memberIds.length || new Set(ids.map(String)).size !== ids.length || memberIds.some(id => !ids.map(String).includes(id))) {
            throw new Error('The consolidation did not account for every selected source ID exactly once.');
        }
    }
    const title = result?.title?.trim?.();
    const body = (memberIds ? result?.summary : result?.content)?.trim?.();
    if (!title || !body || !Array.isArray(result.keywords)) throw new Error('The memory needs a title, content, and a keywords list.');
    return { title, content: body, keywords: cleanKeywords(result.keywords) };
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

export function legacyState(metadata, settings) {
    const legacy = metadata?.STMemoryBooks;
    const profile = settings?.profiles?.find(item => (item?.id ?? item?.key) === legacy?.memoryProfileKey && legacy?.memoryProfileKey)
        ?? settings?.profiles?.[settings?.defaultProfile ?? 0];
    return { legacy, profile };
}
