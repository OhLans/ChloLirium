import { reviewIntent, reviewFindings, applyFinding, continuityQuestion, flashQuestion, mergeQuestion, bookStamp } from '../public/scripts/chlolirium/memory/continuity.js';
import { researchRequest } from '../public/scripts/chlolirium/memory/research.js';
import { assistantInstructions } from '../public/shared/story-memory.js';

const entry = { uid: '0', title: 'Story so far', content: 'They agreed to visit the orchard. The orchard was closed.' };
const scope = {
    books: [{ book: 'Character', entries: [entry] }, { book: 'Past', entries: [{ title: 'The orchard', content: 'Long ago.' }] }],
    main: 'Character', flash: 'Past', passages: [{ index: 4 }], intent: 'chapter', editable: true,
};
const edit = { kind: 'edit', index: 4, target: 'main', uid: 0, before: 'agreed to visit', after: 'visited', why: 'Completed in this chapter.' };
const scene = { kind: 'flashback', index: 4, why: 'Earlier visit.', title: 'The key', era: 'Last spring', when: 'Someone finds a brass key', after: 'She lost the key in the grass.' };

test('continuity entry points are narrow and the prompts are shared across connections', () => {
    expect(reviewIntent(continuityQuestion)).toBe('chapter');
    expect(reviewIntent('Please run a lorebook continuity check.')).toBe('chapter');
    expect(reviewIntent(flashQuestion)).toBe('flash');
    expect(reviewIntent(mergeQuestion)).toBe('merge');
    expect(reviewIntent('What is continuity?')).toBeUndefined();
    expect(assistantInstructions('continuity')).toContain('before');
    expect(assistantInstructions('watch')).toContain('No actions');
});

test('rejects invented evidence, ambiguous passages, disabled targets and duplicate scenes', () => {
    const { rows, answer } = reviewFindings([edit, edit, { ...edit, before: 'orchard' }, { ...edit, uid: '91' },
        { ...edit, target: 'memory' }, { ...edit, index: 5 }, { ...edit, after: '' }, { ...scene, title: ' The Orchard ' },
        { ...scene, after: 'Long ago.' }, scene, { ...scene, title: 'the key' }], scope);
    expect(rows).toHaveLength(2);
    expect(answer).toContain('9 unverified');
    expect(rows[0].book).toBe('Character');
    expect(rows[1].book).toBe('Past');
    expect(reviewFindings([scene, edit], { ...scope, intent: 'flash' }).rows).toHaveLength(1);
    expect(() => reviewFindings({}, scope)).toThrow('incomplete');
});

test('summary merges are restricted to Story so far, flashbacks carry time and a natural recall cue', () => {
    const input = { ...scope, intent: 'merge', summary: { destination: '0' } };
    expect(reviewFindings([edit, { ...edit, index: 'summary' }, { ...scene, index: 'summary' }], input).rows).toHaveLength(1);
    expect(reviewFindings([{ ...edit, index: 'summary' }], { ...input, summary: { destination: '1' } }).rows).toHaveLength(0);
    const data = { entries: { 0: { ...entry } } };
    const stamp = bookStamp(data);
    const patch = applyFinding(data, { ...edit, uid: '0' }, { after: 'visited $&' });
    expect(patch).toEqual({ content: 'They visited $& the orchard. The orchard was closed.' });
    expect(bookStamp(data)).toBe(stamp);
    Object.assign(data.entries[0], patch);
    expect(bookStamp(data)).not.toBe(stamp);
    expect(() => applyFinding(data, edit, edit)).toThrow();
    expect(applyFinding(data, scene, scene).chloFlashback).toEqual({ era: scene.era, when: scene.when, paused: false });
});

test('full coverage requires a chapter record from that run, independent of citations and current panel', () => {
    const chapter = n => ({ file: 'Story - ' + n + '.jsonl', kind: 'chapter', count: 10 });
    const first = { reviewId: 'original', question: 'Review all', readings: [chapter(6), chapter(7), chapter(8)] };
    const last = { reviewId: 'later', question: 'Review', readings: [chapter(6), { ...chapter(7), kind: 'range', start: 2, end: 3 }] };
    const thread = [first, last, { reviewId: 'book', question: 'Book', books: ['Past'] }];
    const q = 'Did you finish reading Chapters 6–8?';
    const result = researchRequest(q, thread, { force: 'books' });
    expect(result.item).toBe(last);
    expect(result.answer).toContain('can’t confirm full coverage of Chapter 7, Chapter 8');
    expect(researchRequest(q, thread, { target: { kind: 'review', key: first.reviewId } }).answer).toContain('Confirmed in full');
    expect(researchRequest('What did you read?', thread).answer).toContain('Past');
    expect(researchRequest('Did you read Chapter 99?', [first]).answer).toContain('can’t confirm');
});
