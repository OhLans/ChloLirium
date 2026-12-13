import { activationFor, noteActivation, promptEvidence, recordPrompt } from '../public/scripts/chlolirium/memory/evidence.js';
import { assistantInstructions } from '../public/shared/story-memory.js';
import { readChapters } from '../public/scripts/chlolirium/memory/chapter-reading.js';

test('recent prompt captures stay scoped to the current metadata and explicitly shared text is latest only', () => {
    const chat = {};
    const entry = { uid: 3, world: 'Kitchen', comment: 'Bread', content: 'A secret recipe.' };
    noteActivation(entry, 'Keyword · bread');
    expect(activationFor(entry)).toBe('Keyword · bread');
    const capture = { entries: [entry], reasons: [activationFor(entry)] };
    for (let i = 0; i < 5; i++) {
        const messages = [{ role: 'system', content: [{ type: 'text', text: entry.content }, { type: 'image_url', image_url: 'private' }] }];
        recordPrompt(chat, [{ mes: 'Fell outside' }, { mes: entry.content }], messages, capture,
            { receipt: { sources: [{ reason: 'Flashbacks', title: 'Bread', text: 'Private memory' }], tokens: 41 } },
            { blocks: { clock: 'Missing clock' } }, { model: 'test-' + i });
    }
    const local = promptEvidence(chat);
    expect(local).toHaveLength(3);
    expect(local[0]).toMatchObject({ model: 'test-4', missingOrTransformed: [0], memoryTokens: 41,
        lore: [{ reason: 'Keyword · bread', verbatim: true }], tracker: [{ block: 'clock', verbatim: false }] });
    expect(JSON.stringify(local)).not.toContain('secret recipe');
    expect(JSON.stringify(local)).not.toContain('Private memory');
    expect(promptEvidence({})).toEqual([]);
    const shared = promptEvidence(chat, true);
    expect(shared[0].messages).toEqual([{ role: 'system', text: entry.content }]);
    expect(shared[1].messages).toBeUndefined();
    expect(promptEvidence(chat)[0].messages).toBeUndefined();
    expect(chat).toEqual({});
});

test('both providers use constrained tool prompts and skip unknown tools', () => {
    expect(assistantInstructions('tool-books')).toContain('proposal.books');
    expect(assistantInstructions('tool-writing')).toContain('proposal.variants');
    expect(assistantInstructions('tool-preset')).toContain('parameters');
    expect(assistantInstructions('tool-__proto__')).toEqual(assistantInstructions('search'));
});

test('a long tracker reconstruction keeps its tool contract after reading every part', async () => {
    const calls = [];
    const passages = Array.from({ length: 10 }, (_, index) => ({ index, text: 'a'.repeat(800) }));
    const response = await readChapters({ stage: 'tool-tracker', passages, tracker: { events: [] }, question: 'Review timeline' },
        { budget: 1200, signal: new AbortController().signal, count: s => s.length, progress: () => {},
            send: async data => { calls.push(data); return { answer: 'ok' }; } });
    expect(response.parts).toBe(10);
    expect(calls.at(-1)).toMatchObject({ stage: 'tool-tracker', tracker: { events: [] } });
    expect(calls.slice(0, -1).flatMap(call => call.passages)).toEqual(passages);
});
