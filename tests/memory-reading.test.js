import { chapterRequest } from '../public/scripts/chlolirium/memory/chapter-request.js';
import { readingLimits, taskBudget } from '../public/scripts/chlolirium/memory/reading-budget.js';
import { researchRequest, recordActivity } from '../public/scripts/chlolirium/memory/research.js';
import { readChapters, verifiedCitations } from '../public/scripts/chlolirium/memory/chapter-reading.js';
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
    const input = reading(['🍏'.repeat(assistantInputLimit / 2 + 1)]);
    const calls = [];
    const result = await readChapters(input, options(calls, assistantInputLimit * 2));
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

test('long reads verify references and recheck originals without letting the model choose other files', async () => {
    const input = reading(['a'.repeat(650), 'b'.repeat(650), 'c'.repeat(650)]);
    const calls = [];
    const result = await readChapters(input, {
        ...options(calls, 1400),
        send: async data => {
            calls.push(data);
            if (data.stage === 'section') return { answer: 'finding', citations: [{ file: second, index: data.passages[0].index }, { file: 'Other', index: 4 }] };
            if (!data.revisited) return { answer: 'provisional', revisit: [{ file: 'Other', index: 4 }, { file: second, index: 1 }] };
            return { answer: 'checked', citations: [{ file: second, index: 1 }], revisit: [{ file: second, index: 0 }] };
        },
    });
    expect(result.answer).toBe('checked');
    expect(calls.at(-1).revisited).toEqual([input.passages[1]]);
    expect(calls.at(-1).evidence.map(ref => ref.index)).toEqual([0, 1, 2]);
    expect(calls.filter(data => data.stage === 'synthesis')).toHaveLength(2);
});

test('verification keeps an exact quote that crosses the midpoint of a long message', async () => {
    const quote = 'meet me at the orchard';
    const input = reading(['a'.repeat(1600) + quote + 'b'.repeat(1600)]);
    const calls = [];
    await readChapters(input, {
        ...options(calls, 1100),
        send: async data => {
            calls.push(data);
            return { answer: 'finding', revisit: [{ file: second, index: 0, quote }] };
        },
    });
    const [excerpt] = calls.at(-1).revisited;
    expect(excerpt).toMatchObject({ file: second, index: 0, fragment: true });
    expect(excerpt.text).toContain(quote);
    expect(input.passages[0].text).toContain(excerpt.text);
});

test('large Lorebooks and transcripts both contribute to the answer without an edit based on condensed entries', async () => {
    const input = { ...reading(['a'.repeat(800), 'b'.repeat(800)]), stage: 'tool-books',
        books: [{ book: 'Orchard', entries: [{ uid: '4', title: 'Gift', content: 'gift '.repeat(400) }] }] };
    const calls = [];
    const result = await readChapters(input, {
        ...options(calls, 1400),
        send: async data => {
            calls.push(data);
            return { answer: data.stage === 'section' ? (data.bookEntries ? 'gift' : 'chapter') : 'comparison', proposal: { books: {} } };
        },
    });
    expect(calls.flatMap(data => data.bookEntries ?? []).map(row => row.text).join('')).toBe(input.books[0].entries[0].content);
    expect(calls.flatMap(data => data.passages ?? [])).toEqual(input.passages);
    expect(calls.at(-1)).toMatchObject({ stage: 'tool-books', notes: expect.arrayContaining(['gift', 'chapter']), mode: 'ask' });
    expect(result.proposal).toBeUndefined();
    expect(result.answer).toBe('comparison');
});

test('Auto, Maximum and Custom respect known windows and always reserve response and instruction space', () => {
    const limits = value => readingLimits(value, 200000, 32000, 'tool-books');
    expect(limits(0).context).toBe(32000);
    expect(limits('maximum').context).toBe(200000);
    expect(limits(64000).context).toBe(64000);
    expect(readingLimits(128000, 16000, 32000, 'originals').context).toBe(16000);
    expect(readingLimits('maximum', undefined, 96000, 'originals', true)).toMatchObject({ context: 128000, fallback: true });
    const small = limits(4096);
    expect(small.budget).toBeGreaterThan(0);
    expect(small.budget + small.responseTokens).toBeLessThan(4096);
    expect(small.sectionBudget + small.sectionTokens).toBeLessThan(4096);
});

test('one task ledger charges every pass, including instructions, and refuses the next send before spending', async () => {
    const charge = taskBudget(4096, text => text.length, new AbortController().signal, () => {});
    const finish = await charge('section', 'Excerpt', 200);
    expect(finish({ usage: { total_tokens: 3000 } }, 'ok')).toMatchObject({ tokens: 3000, requests: 1, estimated: false });
    await expect(charge('synthesis', 'Findings', 200)).rejects.toThrow(/Task budget reached/);
    const unlimited = taskBudget(0, () => 1, new AbortController().signal, () => {});
    (await unlimited('section', 'First', 300))({ usage: { prompt_tokens: 500000, completion_tokens: 500 } }, 'ok');
    const usage = (await unlimited('synthesis', 'All notes', 300))({}, 'Answer');
    expect(usage.tokens).toBeGreaterThan(500500);
    expect(usage).toMatchObject({ requests: 2, limit: 0, estimated: true });
});

test('a nine-chapter study over half a million tokens retains order, attribution and the requested book', async () => {
    const passages = Array.from({ length: 9 }, (_, i) => ({ file: 'Volume ' + (i + 1), index: 17, speaker: 'Author', text: 'a'.repeat(240000) }));
    const books = [{ book: 'Orchard', entries: [{ uid: '4', content: 'Gift' }] }];
    const calls = [];
    const result = await readChapters({ stage: 'tool-books', question: 'Review all nine chapters against Orchard', passages, books }, {
        ...options(calls, 96000), count: text => Math.ceil(text.length / 4),
        send: async data => {
            calls.push(data);
            if (data.stage === 'section') {
                const { file, index } = data.passages[0];
                return { answer: file + ' findings', citations: [{ file, index }] };
            }
            return { answer: 'Compared' };
        },
    });
    expect(result.parts).toBe(9);
    expect(calls.at(-1)).toMatchObject({ books, notes: passages.map(p => p.file + ' findings'), evidence: passages.map(({ file, index }) => ({ file, index })) });
    expect(calls.slice(0, -1).flatMap(c => c.passages)).toEqual(passages);
});

test('resume reuses finished parts and their citations only after revalidating all source material', async () => {
    const input = reading(['a'.repeat(650), 'b'.repeat(650), 'c'.repeat(650)]);
    const calls = [];
    let saved;
    const run = (data, route = 'first') => readChapters(data, {
        ...options(calls, 1400),
        checkpoint: { saved, route, save: async partial => { saved = structuredClone(partial); } },
        send: async part => {
            calls.push(part);
            if (calls.length === 2) throw new Error('Offline');
            return { answer: 'Finding ' + part.passages?.[0]?.index, citations: [{ file: second, index: part.passages?.[0]?.index }] };
        },
    });
    await expect(run(input)).rejects.toThrow('Offline');
    expect(saved.steps).toHaveLength(1);
    expect(JSON.stringify(saved)).not.toContain('a'.repeat(650));
    const edited = structuredClone(input);
    edited.passages[0].text = 'e'.repeat(650);
    await expect(run(edited)).rejects.toThrow(/changed/);
    await expect(run(input, 'another provider')).rejects.toThrow(/changed/);
    expect(calls).toHaveLength(2);
    await run(input);
    expect(calls.filter(c => c.passages?.[0]?.index === 0)).toHaveLength(1);
    expect(calls.at(-1)).toMatchObject({ notes: ['Finding 0', 'Finding 1', 'Finding 2'], evidence: [
        { file: second, index: 0 }, { file: second, index: 1 }, { file: second, index: 2 },
    ] });
});

test('all verified citations survive section reads and synthesis beyond thirty with no duplicates or invented files', async () => {
    const input = reading(Array.from({ length: 81 }, (_, i) => String(i).padEnd(300, 'x')));
    let checkpoint;
    const run = await readChapters(input, {
        ...options([], 20000),
        checkpoint: { save: async partial => { checkpoint = structuredClone(partial); } },
        send: async data => ({
            answer: 'Found it',
            citations: [null, { file: 'unknown', index: 0 }, ...(data.passages ?? input.passages).map(({ file, index }) => ({ file, index })), { file: second, index: 80 }],
        }),
    });
    expect(checkpoint.steps[0].citations.length).toBeGreaterThan(30);
    expect(run.noteReferences).toHaveLength(81);
    const citations = verifiedCitations(run, input.passages, input.reading);
    expect(citations.map(c => c.start)).toEqual(input.passages.map(p => p.index));
    expect(citations.at(-1)).toMatchObject({ file: second, start: 80, end: 80, fromNotes: false });
    expect(verifiedCitations({ noteReferences: run.noteReferences }, input.passages, input.reading)).toHaveLength(81);
});

test('coverage questions use even legacy receipts without inferring completion from citation counts', () => {
    const previous = {
        question: 'Review these chapters', answer: 'Report',
        readings: [{ file: second, kind: 'chapter', count: 15 }, { file: fifth, kind: 'range', start: 6, end: 8 }],
        citations: Array(30).fill({}),
    };
    const q = 'Before we proceed, could you confirm whether you reviewed all nine chapters in their entirety during your previous analysis? Your clickable source references stop at Chapter 5, although your written analysis references Chapters 6–9 as well. Please clarify whether this is simply a citation display limitation. Do not repeat the analysis or reread the chapters.';
    const { answer } = researchRequest(q, [previous]);
    expect(answer).toContain('1 full chapter');
    expect(answer).toContain('Orchard - 05 #6–#8');
    expect(answer).toContain('30 citations');
    expect(researchRequest('Did you read Chapter 6?', []).answer).toContain('No sources were opened');
    expect(researchRequest('Which chapters did you review?', [previous]).answer).toContain('1 full chapter');
    expect(researchRequest('Ты прочитал все главы?', [previous]).answer).toContain('1 full chapter');
});

test('a no-read instruction limits sources and only explicit selections attach saved reviews', () => {
    const first = { reviewId: 'earlier', question: 'read', answer: 'one' };
    const recent = { reviewId: 'latest', question: 'review', answer: 'two' };
    const thread = [first, recent];
    for (const q of ['No rereads. Explain Chapter 7.', 'Don’t re-read Chapters 6 through 9.',
        'Using only your notes, compare Chapters 2 and 5.', 'Не перечитывай главы 2–5.']) {
        expect(researchRequest(q, thread)).toEqual({ restricted: true });
    }
    const selected = { target: { kind: 'review', key: 'earlier' } };
    expect(researchRequest('Which details matter?', thread, selected).item).toBe(first);
    // An unqualified follow-up now goes to the conversation first.
    for (const q of ['Why?', 'Tell me more.', 'Explain your findings from Chapter 6.', 'Why did you suggest that?']) {
        expect(researchRequest(q, [...thread, { followUpTo: 'earlier' }])).toBeUndefined();
    }
    expect(researchRequest('Explain Chapter 9.', [], selected).answer).toContain('No sources were opened');
    expect(researchRequest('Tell me more.', [...thread, { answer: 'Unrelated' }])).toBeUndefined();
    expect(researchRequest('Check Chapter 6 without rereading the book.', thread, { force: 'books' })).toEqual({ restricted: true });
    for (const q of ['Read all nine chapters.', 'Can you review Chapters 2 and 5?', 'Check your findings against the original chapters.',
        'Do not change anything, just read all nine chapters.', 'No edits. Read the chapters.',
        'Review the Orchard lorebook.', 'Read Chapter 2 again.', 'How do I change my theme?']) expect(researchRequest(q, thread)).toBeUndefined();
});

test('the reading record preserves gaps, rechecks and book entry IDs without saving source bodies', () => {
    const input = { stage: 'tool-books', notes: ['hidden'], books: [{ book: 'Orchard', entries: [{ uid: 3, title: 'Key', content: 'hidden' }] }],
        revisited: [2, 3, 5].map(index => ({ file: second, index, text: 'hidden' })) };
    const log = recordActivity(input);
    expect(log).toEqual({ label: 'Checked originals', chapters: [{ file: second, messages: '#2–#3, #5', excerpt: false }],
        books: [{ book: 'Orchard', entries: ['#3 · Key'] }] });
});

test('receipts separate provider totals from estimated shares and store counts only', async () => {
    const charge = taskBudget(0, () => 1, new AbortController().signal, () => {});
    const content = JSON.stringify({ history: [{ question: 'Private question'.repeat(10) }], profiles: ['private'.repeat(150)], passages: ['text'.repeat(100)] });
    const usage = (await charge('search', content, 256))({ usage: { prompt_tokens: 20200, completion_tokens: 1357, total_tokens: 21557 } }, 'ok');
    expect(usage).toMatchObject({ tokens: 21557, split: { input: 20200, output: 1357, estimated: false } });
    expect(usage.split.shares['Chapter passages']).toBeGreaterThan(0);
    expect(usage.split.shares['Persona and character']).toBeGreaterThan(0);
    expect(Object.values(usage.split.shares).reduce((a, b) => a + b)).toBe(20200);
    expect(JSON.stringify(usage)).not.toContain('Private question');
    const next = (await charge('search', content, 256))({ usage: { total_tokens: 200 } }, 'ok');
    expect(next.split.input + next.split.output).toBe(21757);
    expect(next.split.estimated).toBe(true);
    expect(usage.split.input).toBe(20200);
});

test('multi-pass synthesis restores the full conversation after reading source sections', async () => {
    const calls = [];
    const input = reading(['A'.repeat(750), 'B'.repeat(750)]);
    const history = [{ question: 'From Home', answer: 'First' }, { question: 'After a switch', answer: 'Second' }];
    await readChapters({ ...input, history }, options(calls, 1100));
    expect(calls.at(-1)).toMatchObject({ stage: 'synthesis', history });
});

test('the previous transport ceiling cannot silently remove in-budget conversation', async () => {
    const calls = [];
    const history = [{ question: 'Large but within budget', answer: 'a'.repeat(530000) }];
    await readChapters({ ...reading(['short']), history }, { ...options(calls, 120000), count: text => Math.ceil(text.length / 6) });
    expect(calls[0].history).toEqual(history);
});
