import { expect, test } from '@jest/globals';
import { consolidationIndex, levelSettings, nextSummaryRange, summarySchedule, memoryTitleForSave, orderMemoryEntries, readGeneratedDraft, sceneContextOptions, selectPreviousSceneSummaries, uniqueReferences } from '../public/scripts/chlolirium/memory-books/model.js';

const summary = { title: 'The walk', summary: 'The bridge was open.', keywords: ['bridge'] };

test('group sizes and reminders can be changed independently for each level', () => {
    const defaults = [1, 2, 3, 4, 5, 6].map(tier => levelSettings({}, tier));
    expect(defaults.map(rule => rule.count)).toEqual([3, 3, 5, 3, 3, 3]);
    expect(defaults.map(rule => rule.notify)).toEqual([true, true, true, false, false, false]);
    const prefs = { levels: { 1: { count: 6, notify: false }, 3: { count: 1 }, 5: { count: 2, notify: true } } };
    expect(levelSettings(prefs, 1)).toEqual({ count: 6, notify: false });
    expect(levelSettings(prefs, 3)).toEqual(defaults[2]);
    expect(levelSettings(prefs, 5)).toEqual({ count: 2, notify: true });
});

test('only unused, nonempty entries are ready, even when their parent is inactive', () => {
    const row = (uid, tier, other = {}) => ({ uid, stmbSummaryTier: tier, chloMemory: { tier }, content: 'Text', ...other });
    const summaries = [
        row(3, 0), row(2, 0, { disabledBySummaryId: 7 }), row(1, 0, { disable: true }),
        row(0, 0), row(5, 0, { content: '  ' }),
    ];
    const arc = row(4, 1, { disable: true, stmbSourceEntryUids: [1, '1', '3', '404'] });
    const legacy = row(7, 1);
    const chapter = row(8, 2, { stmbSourceEntryUids: ['4', 0] });
    const { parents, groups } = consolidationIndex([...summaries, arc, legacy, chapter]);
    expect(parents.get('1')).toBe(arc);
    expect(parents.get('2')).toBe(legacy);
    expect(parents.get('4')).toBe(chapter);
    expect(groups[1].map(entry => entry.uid)).toEqual([0]);
    expect(groups[2]).toEqual([legacy]);
    expect(groups[3]).toEqual([chapter]);
    expect(consolidationIndex(summaries).groups[1].map(entry => entry.uid)).toEqual([3, 1, 0]);
});

test('older imports and previously used sources remain available by hand after moving a parent', () => {
    const imported = [9, 10, 11].map(uid => ({ uid, stmemorybooks: true, content: 'Old draft' }));
    const used = { uid: 12, content: 'Moved chapter', chloMemory: { tier: 0 }, chloConsolidation: { manualOnly: true, used: true } };
    const recent = { uid: 17, content: 'New', chloMemory: { tier: 0 } };
    const entries = [...imported, used, recent];
    const { byId, groups } = consolidationIndex(entries);
    expect(byId.size).toBe(5);
    expect(groups[1]).toEqual([recent]);
    imported[0].chloConsolidation = { manualOnly: false };
    expect(consolidationIndex(entries).groups[1]).toEqual([imported[0], recent]);
});

test('a consolidated draft retains the assigned sources in their original order', () => {
    const raw = JSON.stringify({
        summaries: [{ ...summary, member_ids: ['33', '12'] }],
        unassigned_items: [{ id: '18', reason: 'Empty entry.' }],
    });
    expect(readGeneratedDraft(raw, ['12', '18', '33'])).toEqual({
        title: summary.title,
        content: summary.summary,
        keywords: summary.keywords,
        memberIds: ['12', '33'],
        unassigned: [{ id: '18', reason: 'Empty entry.' }],
    });
});

test.each([
    [['12'], [], /each selected source ID exactly once/],
    [['12'], [{ id: '12', reason: 'Empty entry.' }], /each selected source ID exactly once/],
    [['12', '27'], [], /each selected source ID exactly once/],
    [['12'], [{ id: '18' }], /explain any skipped sources/],
])('rejects invalid source assignments: %j, %j', (memberIds, unassigned, message) => {
    const raw = JSON.stringify({ summaries: [{ ...summary, member_ids: memberIds }], unassigned_items: unassigned });
    expect(() => readGeneratedDraft(raw, ['12', '18'])).toThrow(message);
});

test('an all-unusable batch yields no draft to save', () => {
    const raw = JSON.stringify({ summaries: [], unassigned_items: [{ id: '12', reason: 'Empty entry.' }] });
    expect(() => readGeneratedDraft(raw, ['12'])).toThrow('The model found no usable memories in the selection.');
});

test('earlier context follows saved order across chats and message order in this chat', () => {
    const here = (uid, end) => ({ uid, comment: 'Local ' + uid, content: 'Local memory.', STMB_chatId: 'Current', STMB_start: end, STMB_end: end });
    const elsewhere = (uid, date) => ({ uid, comment: 'Archive ' + uid, content: 'Archived memory.', chloMemory: { sourceEndAt: date } });
    const memories = [
        elsewhere(2, 900),
        elsewhere(3, 100),
        { ...elsewhere(12, 300), stmbSummary: true },
        here(5, 3), // already part of the current selection
        elsewhere(9, 50), // saved after the current chat, even with an older timestamp
        { ...here(7, 2), disable: true },
        here(11, 0),
        here(90, 1),
        { ...here(22, 1), chloExcludeFromSummaryContext: true },
    ];
    const selection = {
        sceneStart: 3,
        isCurrentChat: entry => entry.STMB_chatId === 'Current',
    };
    const titles = limit => selectPreviousSceneSummaries(memories, { ...selection, options: sceneContextOptions({ limit }) })
        .map(row => row.title);
    expect(titles(7)).toEqual(['Archive 2', 'Archive 3', 'Local 11', 'Local 90', 'Local 7']);
    expect(titles(2)).toEqual(['Local 90', 'Local 7']);
    expect(titles(0)).toEqual([]);
    const restricted = selectPreviousSceneSummaries(memories, {
        ...selection, options: sceneContextOptions({ limit: 7 }), eligible: entry => !selection.isCurrentChat(entry),
    });
    expect(restricted.map(row => row.title)).toEqual(['Archive 2', 'Archive 3']);
    // An excluded entry still marks where the current chat begins in the shared book.
    for (const entry of memories.filter(selection.isCurrentChat)) entry.chloExcludeFromSummaryContext = true;
    expect(titles(7)).toEqual(['Archive 2', 'Archive 3']);
});

test('context settings ignore the old date field and keep the count', () => {
    expect(sceneContextOptions({ limit: 5, from: '2026-03-09' })).toEqual({ limit: 5 });
    expect(sceneContextOptions({ limit: 500 })).toEqual({ limit: 7 });
    expect(sceneContextOptions({ limit: 2.5 })).toEqual({ limit: 0 });
    expect(sceneContextOptions({ limit: '5', relevant: true })).toEqual({ limit: 5, relevant: true });
    expect(sceneContextOptions({ relevant: 'false' })).toEqual({ limit: 0 });
});

test('references skip copies while preserving the original text and distinct memories with the same title', () => {
    const accept = uniqueReferences([{ title: 'Bridge', memory: 'The bridge opened.' }]);
    const plan = { title: 'Bridge', memory: 'Return   on Monday.' };
    expect([{ title: 'Copy', memory: ' The bridge\nopened. ' }, plan].filter(accept)).toEqual([plan]);
    expect([{ memory: 'Return on Monday.' }, { memory: 'The bridge opened.' }].filter(accept)).toEqual([]);
    expect(accept({ memory: 'The bridge closed.' })).toBe(true);
});

test('imported numbers define the order separately for scenes, arcs and chapters', () => {
    const entries = [
        { uid: 0, comment: '[ARC 010] - Main road', stmbSummaryTier: 1 },
        { uid: 1, comment: '003 - The bridge' },
        { uid: 2, comment: '[CHAPTER 001] - Journey', stmbSummaryTier: 2 },
        { uid: 3, comment: '[001] - The lantern' },
        { uid: 4, comment: '[ARC 002] - The ferry', stmbSummaryTier: 1 },
        { uid: 5, comment: '002 - The market' },
    ];
    expect(orderMemoryEntries(entries).map(entry => entry.uid)).toEqual([3, 5, 1, 4, 0, 2]);
    expect(memoryTitleForSave(entries, 0, 'Riverbank')).toEqual({ title: '004 - Riverbank', sequence: 4 });
    expect(memoryTitleForSave(entries, 1, 'Upstream')).toEqual({ title: '[ARC 011] - Upstream', sequence: 11 });
    expect(memoryTitleForSave(entries, 2, 'The return')).toEqual({ title: '[CHAPTER 002] - The return', sequence: 2 });
});

test('unnumbered scenes fall between same-chat numbered scenes according to their message ranges', () => {
    const scene = (uid, comment, start) => ({ uid, comment, STMB_chatId: 'The current chat', STMB_start: start, STMB_end: start + 5 });
    const entries = [
        scene(0, '010 - The bridge', 40),
        scene(1, 'Across the market', 28),
        scene(2, '009 - The lantern', 0),
        scene(3, 'Down the road', 12),
    ];
    expect(orderMemoryEntries(entries).map(entry => entry.uid)).toEqual([2, 3, 1, 0]);
});

test('a fresh sequence starts at one and leaves numbers intact when a memory is revised', () => {
    const original = { comment: '[ARC 002] - The shore', stmbSummaryTier: 1 };
    expect(memoryTitleForSave([], 0, '12 Lanterns')).toEqual({ title: '001 - 12 Lanterns', sequence: 1 });
    expect(memoryTitleForSave([], 2, 'The return')).toEqual({ title: '[CHAPTER 001] - The return', sequence: 1 });
    expect(memoryTitleForSave([original], 1, 'The coast', original)).toEqual({ title: '[ARC 002] - The coast' });
    expect(memoryTitleForSave([original], 1, '[ARC 002] - The coast', original)).toEqual({ title: '[ARC 002] - The coast' });
});

test('a custom title can hide or move a number without affecting order or the next number', () => {
    const first = { uid: 3, comment: '001 - Lantern' };
    const custom = memoryTitleForSave([first], 0, 'Riverbank', null, '900 - {{title}}');
    expect(custom).toEqual({ title: '900 - Riverbank', sequence: 2, customTitle: true });
    const second = { uid: 0, comment: custom.title, chloMemory: { sequence: custom.sequence, customTitle: true } };
    const book = [second, first];
    expect(orderMemoryEntries(book).map(entry => entry.uid)).toEqual([3, 0]);
    expect(memoryTitleForSave(book, 0, 'Forest')).toEqual({ title: '003 - Forest', sequence: 3 });
    expect(memoryTitleForSave(book, 0, 'Forest', null, '{{title}} ([00])')).toEqual({ title: 'Forest (03)', sequence: 3, customTitle: true });
    expect(memoryTitleForSave(book, 0, 'Quiet bank', second)).toEqual({ title: 'Quiet bank' });
    expect(memoryTitleForSave(book, 1, 'The coast', null, '{{title}}')).toEqual({ title: '[ARC 001] - The coast', sequence: 1 });
});

test('default summary settings keep cadence, warning threshold and previous entries independent', () => {
    expect(summarySchedule()).toEqual({ interval: 25, tokenWarningThreshold: 25000, auto: false, remind: true });
    expect(sceneContextOptions()).toEqual({ limit: 5 });
    expect(sceneContextOptions({ limit: 0 })).toEqual({ limit: 0 });
    expect(summarySchedule({ auto: true, interval: 0, summaryLimit: 350 })).toEqual(summarySchedule());
    expect(summarySchedule({ auto: true })).toEqual(summarySchedule());
    expect(summarySchedule({ auto: true, interval: 8, tokenWarningThreshold: 41000 }))
        .toEqual({ interval: 8, tokenWarningThreshold: 41000, auto: true, remind: false });
    expect(summarySchedule({ remind: false, interval: 3 })).toMatchObject({ auto: false, remind: false });
});

test('summaries start after the last covered message, taking only complete intervals until chapter end', () => {
    const messages = Array.from({ length: 60 }, (_, i) => ({ index: i * 2 }));
    expect(nextSummaryRange(messages.slice(0, 24), -1, 25)).toBeNull();
    expect(nextSummaryRange(messages, -1, 25)).toEqual({ start: 0, end: 48, milestone: 'messages-48' });
    expect(nextSummaryRange(messages, 48, 25)).toMatchObject({ start: 50, end: 98 });
    expect(nextSummaryRange(messages, 98, 25)).toBeNull();
    expect(nextSummaryRange(messages, 98, 25, true)).toMatchObject({ start: 100, end: 118 });
    expect(nextSummaryRange(messages, 118, 25, true)).toBeNull();
});
