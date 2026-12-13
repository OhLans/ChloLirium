import { chapterRequest } from '../public/scripts/chlolirium/memory/chapter-request.js';
import { readChapters } from '../public/scripts/chlolirium/memory/chapter-reading.js';
import { assistantInputLimit } from '../public/shared/story-memory.js';

const current = 'Orchard - 09.jsonl';
const second = 'Orchard - 02.jsonl';
const fifth = 'Orchard - 05.jsonl';
const linked = [{ file: second }, { file: fifth }];
const request = question => chapterRequest(question, current, linked);

test.each([
    ['What happened in Chapter 2?', { files: [second] }],
    ['Summarise this chapter.', { files: [current] }],
    ['Compare Chapters 2 and 5.', { files: [second, fifth] }],
    ['Chapter 5 vs. Chapter #02', { files: [fifth, second] }],
    ['Сравни главы 2 и 5', { files: [second, fifth] }],
    ['What happened in Chapter 9?', { files: [current] }],
    ['Summarize messages 15–30.', { files: [current], range: { start: 15, end: 30 } }],
    ['Read messages #0 through #25 in Chapter 2.', { files: [second], range: { start: 0, end: 25 } }],
    ['Chapter 2, #15–#30', { files: [second], range: { start: 15, end: 30 } }],
    ['Что в сообщениях с 15 по 30?', { files: [current], range: { start: 15, end: 30 } }],
    ['When did Lee first mention Osaka?', {}],
    ['Did Lee mention Osaka in Chapter 2?', { chapter: second }],
    ['Remind me every 25 messages in this chat.', {}],
    ['What are the summary settings in this chat?', {}],
    ['Include Chapters 001 and 002 as permanent summary references.', { references: true }],
    ['Include both chapters as permanent summary references.', { references: true }],
    ['Always use Chapter 1 and Chapter 2 when summarizing.', { references: true }],
    ['Use both chapters as additional context for every new summary.', { references: true }],
    ['When generating new summaries, automatically incorporate those two summaries as additional context.', { references: true }],
    ['Uncheck Gift under Additional references.', { references: true }],
    ['Добавь главы 1 и 2 в дополнительный контекст для сводок.', { references: true }],
    ['Recap Chapter 2. Please reference the original messages.', { files: [second] }],
    ['Summarize Chapter 2 without additional references.', { files: [second] }],
])('recognizes the requested scope of "%s"', (question, expected) => {
    expect(request(question)).toEqual(expected);
});

test('missing, ambiguous and reversed selections cannot silently send another passage', () => {
    expect(() => request('Compare chapters 2 and 4')).toThrow(/not linked/);
    expect(() => request('Summarize chapters 2–5')).toThrow();
    expect(() => request('Messages 20–10')).toThrow(/ascending/);
    expect(() => chapterRequest('Recap chapter 2', current, [...linked, { file: 'Other 2.jsonl' }])).toThrow(/More than one/);
});

function reading(texts) {
    return {
        question: 'Recap chapter 2', stage: 'originals', profiles: [{ description: 'A reader.' }],
        reading: [{ file: second, kind: 'chapter', count: texts.length }],
        passages: texts.map((text, index) => ({ index, file: second, role: 'user', speaker: 'Author', text })),
    };
}

function options(calls, budget = 1000) {
    return {
        signal: new AbortController().signal, count: text => text.length, budget, progress: () => {},
        send: async data => {
            calls.push(data);
            return { answer: data.stage === 'section' ? 'Notes ' + calls.length : 'Answer' };
        },
    };
}

test('small chapters go to the model once with every original message', async () => {
    const input = reading(['one', 'two', 'three']);
    const calls = [];
    expect(await readChapters(input, options(calls))).toEqual({ answer: 'Answer' });
    expect(calls).toEqual([input]);
});

test('even one message larger than the plan route limit is read exactly once in order', async () => {
    const input = reading(['🍏'.repeat(260001)]);
    const calls = [];
    const result = await readChapters(input, options(calls, 1000000));
    const parts = calls.slice(0, -1);
    expect(result.parts).toBe(2);
    expect(parts.map(part => part.passages[0].text).join('')).toBe(input.passages[0].text);
    for (const part of parts) {
        expect(part.passages[0]).toMatchObject({ file: second, index: 0, fragment: true });
        expect(part.passages[0].text.length % 2).toBe(0);
        expect(JSON.stringify(part).length).toBeLessThanOrEqual(assistantInputLimit);
    }
    expect(calls.at(-1)).toMatchObject({ stage: 'synthesis', profiles: input.profiles, notes: ['Notes 1', 'Notes 2'] });
});

test('a failed or cancelled part never produces a partial recap', async () => {
    const input = reading(['a'.repeat(600), 'b'.repeat(600), 'c'.repeat(600)]);
    const controller = new AbortController();
    const calls = [];
    await expect(readChapters(input, {
        ...options(calls), signal: controller.signal,
        send: async data => {
            calls.push(data);
            controller.abort();
            return { answer: 'intermediate' };
        },
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(1);
    await expect(readChapters(input, { ...options([]), send: async () => ({ answer: '' }) })).rejects.toThrow(/no notes/);
});

test('all sections contribute when their combined notes require another pass', async () => {
    const input = reading(['a', 'b', 'c', 'd', 'e'].map(key => key.repeat(650)));
    const calls = [];
    const result = await readChapters(input, {
        ...options(calls),
        send: async data => {
            calls.push(data);
            return { answer: data.passages ? data.passages[0].text[0].padEnd(300) : data.notes.map(note => note.trim()).join('') };
        },
    });
    expect(result).toEqual({ answer: 'abcde', parts: 5 });
    expect(calls.at(-1).stage).toBe('synthesis');
});
