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

test('earlier context respects the scene boundary and an inclusive source date cutoff', () => {
    const time = day => new Date('2026-03-' + day + 'T00:00:00').getTime();
    const here = (uid, end) => ({ uid, comment: 'Local ' + uid, content: 'Local memory.', STMB_chatId: 'Current', STMB_end: end });
    const elsewhere = (uid, date) => ({ uid, comment: 'Archive ' + uid, content: 'Archived memory.', chloMemory: { sourceEndAt: date } });
    const memories = [
        here(5, 3), // already part of the current selection
        elsewhere(2, time('07')), // too old
        elsewhere(3, time('08')), // exactly on the cutoff
        elsewhere(9, time('11')), // another chat, but later than this source
        here(11, 0), // in the current chat, but no date
        { ...here(7, 2), disable: true },
        here(90, 1),
        { ...elsewhere(12, time('09')), stmbSummary: true },
    ];
    const selection = {
        sceneStart: 3,
        sceneStartAt: time('10'),
        isCurrentChat: entry => entry.STMB_chatId === 'Current',
        timeAtMessage: index => [null, time('09'), time('09') + 1000][index],
    };
    const titles = (limit, from) => selectPreviousSceneSummaries(memories, { ...selection, options: sceneContextOptions({ limit, from }) })
        .map(row => row.title);
    expect(titles(7, '2026-03-08')).toEqual(['Archive 3', 'Local 90', 'Local 7']);
    expect(titles(2, '2026-03-08')).toEqual(['Local 90', 'Local 7']);
    expect(titles(7, '')).toEqual(['Archive 2', 'Archive 3', 'Local 11', 'Local 90', 'Local 7']);
    expect(titles(0, '')).toEqual([]);
});

test('context settings reject impossible dates and cap the number of summaries', () => {
    expect(sceneContextOptions({ limit: 500, from: '2026-02-29' })).toEqual({ limit: 7, from: '' });
    expect(sceneContextOptions({ limit: 2.5, from: '2024-02-29' })).toEqual({ limit: 0, from: '2024-02-29' });
});
