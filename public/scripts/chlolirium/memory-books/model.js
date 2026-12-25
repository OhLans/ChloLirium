export const MEMORY_MODES = Object.freeze(['inactive', 'keywords', 'vectorized', 'constant']);
export const SCENE_TIER = 0;
export const DEFAULT_SCENE_TITLE_FORMAT = '[000] - {{title}}';
export const MAX_PREVIOUS_SUMMARIES = 7;
export const LEVELS = Object.freeze(['Summary', 'Arc', 'Chapter', 'Book', 'Legend', 'Series', 'Epic']);
export const PLURALS = Object.freeze(['Summaries', 'Arcs', 'Chapters', 'Books', 'Legends', 'Series', 'Epics']);

export function levelSettings(prefs, tier) {
    const config = prefs.levels?.[tier];
    return {
        count: Number.isSafeInteger(config?.count) && config.count >= 2 ? config.count : tier === 3 ? 5 : 3,
        notify: config?.notify ?? tier <= 3,
    };
}

export function sourceIds(entry) {
    const ids = entry?.stmbSourceEntryUids;
    return Array.isArray(ids) ? [...new Set(ids.map(String))] : [];
}

// Imported entries can already belong to a curated chapter in a different
// book. Absence of a local parent is not evidence that they are unused.
export function manualOnly(entry) {
    return entry.chloConsolidation?.manualOnly ?? (!entry.chloMemory || entry.disabledBySummaryId != null);
}

export function consolidationIndex(entries) {
    const byId = new Map(entries.map(entry => [String(entry.uid), entry]));
    const parents = new Map();
    for (const entry of entries) {
        const tier = entryTier(entry);
        if (!tier) continue;
        for (const id of sourceIds(entry)) {
            const child = byId.get(id);
            if (child && entryTier(child) === tier - 1) parents.set(id, entry);
        }
    }
    const groups = LEVELS.map(() => []);
    for (const entry of entries) {
        const id = String(entry.uid);
        const tier = entryTier(entry);
        const legacy = byId.get(String(entry.disabledBySummaryId));
        if (legacy && entryTier(legacy) === tier + 1 && !Array.isArray(legacy.stmbSourceEntryUids)) parents.set(id, legacy);
        if (!parents.has(id) && !manualOnly(entry) && typeof entry.content === 'string' && entry.content.trim()) groups[tier + 1]?.push(entry);
    }
    return { byId, parents, groups };
}

export { storyMessages } from '../../../shared/story-memory.js';

// A legacy interval of zero (or missing on old automatic chats) counted
// tokens. Ask for review instead of starting paid generations on upgrade.
export function summarySchedule(saved = {}) {
    const byMessage = Number.isSafeInteger(saved.interval) && saved.interval > 0 && saved.interval <= 10000;
    const auto = !!saved.auto && byMessage;
    return {
        interval: byMessage ? saved.interval : 25,
        auto, remind: !auto && (saved.auto || saved.remind !== false),
        tokenWarningThreshold: Number.isSafeInteger(saved.tokenWarningThreshold) && saved.tokenWarningThreshold > 0
            ? saved.tokenWarningThreshold : 25000,
    };
}

export function nextSummaryRange(messages, covered, interval, finish = false) {
    const remaining = messages.filter(row => row.index > covered);
    if (!remaining.length || (!finish && remaining.length < interval)) return null;
    const last = finish ? remaining.at(-1) : remaining[interval - 1];
    return { start: remaining[0].index, end: last.index, milestone: 'messages-' + last.index };
}

export function entryTier(entry) {
    return Number(entry.chloMemory?.tier ?? entry.stmbSummaryTier) || SCENE_TIER;
}

function numberedTitle(title, tier) {
    if (typeof title !== 'string') return null;
    const text = title.trimStart();
    const match = text.match(/^\[\s*(?:(?<label>[a-z]+)\s+)?(?<number>\d+)\s*\]\s*(?:[-–—:]\s*)?/i)
        ?? text.match(/^(?:\((?<round>\d+)\)|\{(?<curly>\d+)\}|#(?<hash>\d+))\s*(?:[-–—:]\s*)?/)
        ?? text.match(/^(?:(?<label>memory|scene|summary|arc|chapter|book|legend|series|epic)\s+)?(?<number>\d+)\s*[-–—:]\s*/i)
        ?? text.match(/^(?<number>0\d+)\s+/);
    if (!match) return null;
    const { label, number, round, curly, hash } = match.groups;
    const kind = label?.toLowerCase();
    const sequence = Number(number ?? round ?? curly ?? hash);
    if (!Number.isSafeInteger(sequence) || sequence < 1
        || (kind && kind !== LEVELS[tier]?.toLowerCase() && !(tier === SCENE_TIER && ['scene', 'memory'].includes(kind)))) return null;
    return { sequence, prefix: match[0], title: text.slice(match[0].length).trim() };
}

function memorySequence(entry, tier) {
    // The title can move, omit, or contain other numbers when a custom format is used.
    const sequence = entry.chloMemory?.sequence;
    return Number.isSafeInteger(sequence) && sequence > 0 ? sequence : numberedTitle(entry.comment, tier)?.sequence;
}

export function memoryTitleForSave(entries, tier, title, existing = null, sceneFormat = DEFAULT_SCENE_TITLE_FORMAT) {
    const proposed = numberedTitle(title, tier);
    if (existing) {
        const saved = existing.chloMemory?.customTitle ? null : numberedTitle(existing.comment, tier);
        if (!saved || title === existing.comment) return { title };
        const prefix = /\s$/.test(saved.prefix) ? saved.prefix : saved.prefix + ' ';
        return { title: prefix + (proposed?.title || title) };
    }

    const largest = entries.reduce((max, entry) => entryTier(entry) === tier
        ? Math.max(max, memorySequence(entry, tier) ?? 0) : max, 0);
    const sequence = largest + 1;
    if (!Number.isSafeInteger(sequence)) throw new Error('No memory number is available in this Lorebook.');
    const number = String(sequence);
    const baseTitle = proposed?.title || title;
    if (tier === SCENE_TIER) {
        const custom = sceneFormat !== DEFAULT_SCENE_TITLE_FORMAT;
        const displayedTitle = sceneFormat.replace(/\[(0+)\]|\{\{title\}\}/g,
            (_, zeros) => zeros ? number.padStart(zeros.length, '0') : custom ? title : baseTitle);
        return { title: displayedTitle, sequence, ...(custom ? { customTitle: true } : {}) };
    }
    const prefix = '[' + (LEVELS[tier] ?? 'Summary').toUpperCase() + ' ' + number.padStart(3, '0') + ']';
    return { title: prefix + ' - ' + baseTitle, sequence };
}

function sourceChat(entry) {
    const chat = entry.chloMemory?.chatId ?? entry.STMB_chatId;
    return chat && Number.isInteger(entry.STMB_start) && Number.isInteger(entry.STMB_end) ? String(chat) : null;
}

function compareRanges(a, b) {
    return a.STMB_start - b.STMB_start || a.STMB_end - b.STMB_end;
}

function rowsBySourceChat(rows) {
    const chats = new Map();
    for (const [index, row] of rows.entries()) {
        const chat = sourceChat(row.entry);
        if (!chat) continue;
        if (!chats.has(chat)) chats.set(chat, []);
        chats.get(chat).push({ index, row });
    }
    return chats;
}

function orderOneTier(rows) {
    const numbered = rows.filter(row => row.sequence).sort((a, b) => a.sequence - b.sequence);
    const positions = new Map(numbered.map((row, index) => [row, index]));
    const chats = rowsBySourceChat(numbered);
    const gaps = Array.from({ length: numbered.length + 1 }, () => []);
    // Unnumbered entries from before this feature go alongside the existing
    // book entries; a newly allocated ID can occupy a hole anywhere in the file.
    let bookSlot = numbered.reduce((slot, row, index) => row.entry.chloMemory?.sequence !== row.sequence ? index + 1 : slot, 0);
    for (let index = rows.length - 1; index >= 0; index--) {
        const row = rows[index];
        if (row.sequence) {
            if (row.entry.chloMemory?.sequence !== row.sequence) bookSlot = positions.get(row);
            continue;
        }
        let slot = bookSlot;
        const sameChat = chats.get(sourceChat(row.entry));
        if (sameChat) {
            const later = sameChat.find(anchor => compareRanges(row.entry, anchor.row.entry) < 0);
            slot = later ? later.index : sameChat.at(-1).index + 1;
        }
        gaps[slot].push(row);
    }
    return gaps.flatMap((gap, index) => {
        const ordered = gap.reverse();
        for (const members of rowsBySourceChat(ordered).values()) {
            const inMessageOrder = members.map(({ row }) => row).sort((a, b) => compareRanges(a.entry, b.entry));
            members.forEach(({ index }, position) => { ordered[index] = inMessageOrder[position]; });
        }
        return numbered[index] ? [...ordered, numbered[index]] : ordered;
    });
}

export function orderMemoryEntries(entries) {
    const tiers = new Map();
    for (const entry of entries) {
        const tier = entryTier(entry);
        if (!tiers.has(tier)) tiers.set(tier, []);
        tiers.get(tier).push({ entry, sequence: memorySequence(entry, tier) });
    }
    return [...tiers.keys()].sort((a, b) => a - b).flatMap(tier => orderOneTier(tiers.get(tier))).map(row => row.entry);
}

export function sceneContextOptions(settings = { limit: 5 }) {
    const limit = Number(settings?.limit);
    return {
        limit: Number.isInteger(limit) ? Math.min(MAX_PREVIOUS_SUMMARIES, Math.max(0, limit)) : 0,
        ...(settings?.relevant === true ? { relevant: true } : {}),
    };
}

// Keep the full chronological selection. A copy in another Lorebook can have a
// different UID or title, so compare the reference text without changing it.
export function uniqueReferences(previous = []) {
    const key = text => text.trim().replace(/\s+/gu, ' ');
    const seen = new Set(previous.map(row => key(row.memory)));
    return function accept({ memory }) {
        const value = key(memory);
        if (!value || seen.has(value)) return false;
        seen.add(value);
        return true;
    };
}

export function selectPreviousSceneSummaries(entries, { options, sceneStart, isCurrentChat, eligible = () => true }) {
    if (!options.limit) return [];
    const fromThisChat = [];
    const fromEarlierChats = [];
    let foundThisChat = false;
    for (const entry of orderMemoryEntries(entries)) {
        if (entry.stmbSummary || entryTier(entry) !== SCENE_TIER) continue;
        const current = isCurrentChat(entry);
        // Even a filtered summary marks where earlier chapters end.
        foundThisChat ||= current;
        if (!eligible(entry) || entry.chloExcludeFromSummaryContext || typeof entry.content !== 'string' || !entry.content.trim()) continue;
        if (current) {
            const end = entry.STMB_end;
            if (Number.isInteger(end) && end >= 0 && end < sceneStart) fromThisChat.push(entry);
        } else if (!foundThisChat) {
            // In a shared book, use preceding chats in the saved list order.
            fromEarlierChats.push(entry);
        }
    }
    return [...fromEarlierChats, ...fromThisChat].slice(-options.limit).map(entry => ({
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
