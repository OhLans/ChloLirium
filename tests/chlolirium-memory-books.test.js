import { expect, test } from '@jest/globals';
import { readGeneratedDraft, sceneContextOptions, selectPreviousSceneSummaries } from '../public/scripts/chlolirium/memory-books/model.js';

const summary = { title: 'The walk', summary: 'The bridge was open.', keywords: ['bridge'] };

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
    const here = (uid, end) => ({ uid, comment: 'Local ' + uid, content: 'Local memory.', STMB_chatId: 'Current', STMB_end: end });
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
});

test('context settings ignore the old date field and keep the count', () => {
    expect(sceneContextOptions({ limit: 5, from: '2026-03-09' })).toEqual({ limit: 5 });
    expect(sceneContextOptions({ limit: 500 })).toEqual({ limit: 7 });
    expect(sceneContextOptions({ limit: 2.5 })).toEqual({ limit: 0 });
});
