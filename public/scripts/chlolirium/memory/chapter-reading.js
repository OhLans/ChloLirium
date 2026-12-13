import { assistantInputLimit } from '../../../shared/story-memory.js';

// Divide at original message boundaries. Even a single unusually long turn
// can span requests. Preserve its speaker, source index and exact text.
function divide(rows) {
    if (rows.length > 1) {
        const half = Math.floor(rows.length / 2);
        return [rows.slice(0, half), rows.slice(half)];
    }
    const row = rows[0];
    let split = Math.floor(row.text.length / 2);
    if (/[\uDC00-\uDFFF]/u.test(row.text[split])) split--;
    if (!split) throw new Error('The Assistant context is too small for this question and its descriptions.');
    return [[{ ...row, fragment: true, text: row.text.slice(0, split) }], [{ ...row, fragment: true, text: row.text.slice(split) }]];
}

// Fit the serialized input (including speaker labels and descriptions) to
// both the route's character limit and the estimated model input budget.
export async function readChapters(input, { budget, count, send, progress, signal }) {
    const fits = async data => {
        signal.throwIfAborted();
        const text = JSON.stringify(data);
        if (text.length > assistantInputLimit) return false;
        if (new TextEncoder().encode(text).length <= budget) return true;
        const tokens = await count(text);
        return tokens > 0 && tokens <= budget;
    };
    if (await fits(input)) return send(input);

    const { passages, ...base } = input;
    // Keep profile facts for the final answer. Intermediate calls only
    // extract evidence from the original text so they cannot confuse the two.
    const section = { question: input.question, reading: input.reading, stage: 'section' };
    const synthesis = { ...base, stage: base.stage?.startsWith('tool-') ? base.stage : 'synthesis' };
    // Old answers are optional context. Prefer the actual requested text.
    if (base.history?.length) {
        synthesis.history = [];
        if (await fits({ ...input, history: [] })) return send({ ...input, history: [] });
    }
    if (!await fits({ ...synthesis, notes: [] })) {
        throw new Error('The question and descriptions exceed this model’s context. Try a larger context or turn off descriptions.');
    }

    const parts = [];
    async function prepare(rows) {
        const part = { ...section, passages: rows };
        if (await fits(part)) return parts.push(part);
        for (const half of divide(rows)) await prepare(half);
    }
    await prepare(passages);

    let notes = [];
    for (const [i, part] of parts.entries()) {
        signal.throwIfAborted();
        progress('Reading part ' + (i + 1) + ' of ' + parts.length + '…');
        const result = await send(part);
        if (!result.answer?.trim()) throw new Error('The Assistant returned no notes for part ' + (i + 1) + '.');
        notes.push(result.answer);
    }
    progress('Combining ' + parts.length + ' parts…');
    // If even the notes don't fit, combine adjacent pairs in order.
    // Each pass strictly reduces their count. Never drop a section.
    while (!await fits({ ...synthesis, notes })) {
        if (notes.length === 1) throw new Error('The combined notes exceed this model’s context. Try a smaller range or a larger context.');
        const next = [];
        for (let i = 0; i < notes.length; i += 2) {
            if (i + 1 === notes.length) {
                next.push(notes[i]);
                break;
            }
            const pair = { ...section, notes: notes.slice(i, i + 2) };
            if (!await fits(pair)) throw new Error('These notes need a larger model context. Try fewer messages.');
            const result = await send(pair);
            if (!result.answer?.trim()) throw new Error('Could not combine the chapter notes.');
            next.push(result.answer);
        }
        notes = next;
    }
    return { ...await send({ ...synthesis, notes }), parts: parts.length };
}
