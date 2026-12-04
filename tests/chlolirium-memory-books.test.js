import { expect, test } from '@jest/globals';
import { readGeneratedDraft } from '../public/scripts/chlolirium/memory-books/model.js';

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
