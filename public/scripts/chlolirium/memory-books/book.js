import { sourceDigest } from '../../../shared/story-memory.js';
import { lorebookEligibility, createWorldInfoEntry, readWorldInfoRevision, commitWorldInfoRevision, nextWorldInfoDisplayIndex } from '../../world-info.js';
import { applyMode, consolidationIndex, entryTier, manualOnly, memoryTitleForSave, orderMemoryEntries, selectPreviousSceneSummaries, sourceIds, storyMessages } from './model.js';

export function isMemoryEntry(entry) {
    return !!entry?.chloMemory || (entry?.stmemorybooks === true && (entry.stmbSummary || Number.isInteger(entry.STMB_start)));
}

export function memoryEntries(book) {
    return Object.values(book?.entries ?? {}).filter(isMemoryEntry);
}

export { sourceDigest };

export function belongsToSession(entry, session) {
    return entry.chloMemory?.owner
        ? entry.chloMemory.owner === session.owner && entry.chloMemory.chatId === session.id
        : String(entry.STMB_chatId ?? '') === session.id;
}

export function contextForScene(book, change, options) {
    return selectPreviousSceneSummaries(memoryEntries(book), {
        eligible: lorebookEligibility(),
        options,
        sceneStart: change.range.start,
        isCurrentChat: entry => belongsToSession(entry, change.session),
    });
}

export function recoverSavedCoverage(book, session, legacyEnd) {
    return memoryEntries(book).filter(entry => !entryTier(entry) && belongsToSession(entry, session))
        .reduce((end, entry) => Number.isInteger(entry.STMB_end) ? Math.max(end, entry.STMB_end) : end,
            Number.isInteger(legacyEnd) ? legacyEnd : -1);
}

export function savedSource(entry, book, session, chat) {
    if (entryTier(entry)) {
        const ids = sourceIds(entry);
        const children = ids.map(id => book.entries[id]);
        if (!ids.length || children.some(child => !isMemoryEntry(child) || entryTier(child) !== entryTier(entry) - 1)) {
            throw new Error('Some source entries are no longer in this lorebook.');
        }
        const included = new Set(children);
        return orderMemoryEntries(memoryEntries(book)).filter(child => included.has(child));
    }
    if (!belongsToSession(entry, session) || !Number.isInteger(entry.STMB_start) || !Number.isInteger(entry.STMB_end)) {
        throw new Error('Open the chat this memory was made from to review it with its original messages.');
    }
    const source = storyMessages(chat, entry.STMB_start, entry.STMB_end);
    if (entry.chloMemory?.sourceDigest && entry.chloMemory.sourceDigest !== sourceDigest(source)) {
        throw new Error('The original messages have changed. Create a new summary of the revised messages.');
    }
    if (source.length) return source;
    throw new Error('No source messages are available for this memory.');
}

export async function saveDraft(bookName, draft, change, ownsSource) {
    const { data, revision } = await readWorldInfoRevision(bookName);
    if (!ownsSource()) throw new Error('The source chat changed. Reopen the original messages before saving.');
    if (change.uid !== undefined && JSON.stringify(data.entries[change.uid]) !== change.previousEntry) {
        throw new Error('This memory changed while it was open. Reopen it before applying your edits.');
    }
    for (const [id, snapshot] of change.parents ?? []) {
        if (JSON.stringify(data.entries[id]) !== snapshot) throw new Error('A source memory changed. Select the current entries and consolidate again.');
    }
    if (change.milestone && memoryEntries(data).some(entry => entry.chloMemory?.milestone === change.milestone
        && belongsToSession(entry, change.session))) {
        return data;
    }
    const existing = change.uid === undefined ? null : data.entries[change.uid];
    if (change.tier && !existing) {
        const { parents } = consolidationIndex(memoryEntries(data));
        if (change.parents.some(([id]) => parents.has(id))) {
            throw new Error('Another consolidation already includes one of these entries. Refresh the selection and try again.');
        }
    }
    if (existing && (change.manualOnly !== undefined || change.excludeFromContext !== undefined)) {
        if (change.manualOnly !== undefined && change.manualOnly !== manualOnly(existing)) {
            existing.chloConsolidation = { ...existing.chloConsolidation, manualOnly: change.manualOnly };
        }
        if (change.excludeFromContext === true) existing.chloExcludeFromSummaryContext = true;
        if (change.excludeFromContext === false) delete existing.chloExcludeFromSummaryContext;
        if (!draft) {
            await commitWorldInfoRevision(bookName, data, revision);
            return data;
        }
    }
    const name = memoryTitleForSave(memoryEntries(data), change.tier, draft.title, existing, change.sceneTitleFormat);
    const displayIndex = !existing && nextWorldInfoDisplayIndex(data);
    const entry = change.uid === undefined ? createWorldInfoEntry(bookName, data) : existing;
    if (!entry) throw new Error('The lorebook cannot hold another entry.');
    if (!existing) entry.displayIndex = displayIndex;
    entry.comment = name.title;
    entry.content = draft.content;
    entry.stmemorybooks = true;
    entry.stmbSummary = change.tier > 0;
    const included = change.parents?.filter(([id]) => !draft.memberIds || draft.memberIds.includes(id)) ?? [];
    if (change.tier && (!existing || change.source)) {
        entry.stmbSummaryTier = change.tier;
        entry.stmbSourceEntryUids = included.map(([id]) => id);
    }
    if (change.range) {
        entry.STMB_start = change.range.start;
        entry.STMB_end = change.range.end;
        entry.STMB_chatId = change.session.id;
    }
    entry.chloMemory = {
        ...entry.chloMemory,
        tier: change.tier,
        keywords: draft.keywords,
        corrections: change.corrections ?? [],
        ...(name.sequence ? { sequence: name.sequence } : {}),
        ...(name.customTitle ? { customTitle: true } : {}),
        ...(change.previousSummaries?.length ? { previousTitles: change.previousSummaries.map(ref => ref.title) } : {}),
        ...(change.relevantMemories?.length ? { relevantTitles: change.relevantMemories.map(ref => ref.title) } : {}),
        ...(change.additionalContext?.length ? { referenceTitles: change.additionalContext.map(ref => ref.title) } : {}),
        ...(change.range ? { owner: change.session.owner, chatId: change.session.id, sourceDigest: change.digest } : {}),
        ...(change.milestone ? { milestone: change.milestone } : {}),
    };
    // Drop the deprecated real-world timestamp when resaving an entry.
    delete entry.chloMemory.sourceEndAt;
    applyMode(entry, change.mode, draft.keywords);

    if (change.tier && change.source) {
        for (const [id] of included) {
            const child = data.entries[id];
            // Save alongside the parent, including inactive drafts. Moving the
            // parent to a character book must not silently queue its sources again.
            child.chloConsolidation = { ...child.chloConsolidation, manualOnly: true, used: true };
            if (!change.retireSources || change.mode === 'inactive') continue;
            child.disable = true;
            child.disabledBySummaryId = String(entry.uid);
        }
    }
    if (!ownsSource()) throw new Error('The source chat changed before saving.');
    await commitWorldInfoRevision(bookName, data, revision);
    return data;
}
