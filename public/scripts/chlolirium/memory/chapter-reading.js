import { assistantInputLimit, sourceDigest } from '../../../shared/story-memory.js';

// Divide at original message boundaries. Even a single unusually long turn
// can span requests. Preserve its speaker, source index and exact text.
function divide(rows) {
    if (rows.length > 1) {
        const half = Math.floor(rows.length / 2);
        return [rows.slice(0, half), rows.slice(half)];
    }
    const row = rows[0];
    if (!row?.text) throw new Error('The Assistant context is too small for this source. Increase it in General.');
    let split = Math.floor(row.text.length / 2);
    if (/[\uDC00-\uDFFF]/u.test(row.text[split])) split--;
    if (!split) throw new Error('The Assistant context is too small for this question and its descriptions.');
    return [[{ ...row, fragment: true, text: row.text.slice(0, split) }], [{ ...row, fragment: true, text: row.text.slice(split) }]];
}

// The model can ask for specific evidence, never for a new file, a new book
// or a wider range. Resolve only against the snapshot selected for this task.
function original(ref, passages, entries) {
    if (typeof ref?.file === 'string' && Number.isSafeInteger(ref.index)) {
        return passages.find(row => row.file === ref.file && row.index === ref.index);
    }
    if (typeof ref?.book === 'string' && (typeof ref.uid === 'string' || Number.isSafeInteger(ref.uid))) {
        return entries.find(row => row.book === ref.book && String(row.uid) === String(ref.uid));
    }
}

function bookRows(input) {
    const books = input.books ?? (input.contents ? [{ book: input.selectedBook, entries: input.contents }] : []);
    return books.flatMap(({ book, entries }) => entries.map(({ content, ...entry }) => ({ ...entry, book, text: content ?? '' })));
}

// Fit the serialized request, including the final evidence and descriptions,
// to both the transport and model limits. No partial answer is committed.
export async function readChapters(input, { budget, sectionBudget = budget, finalBudget = budget, count, send, progress, signal, checkpoint, occupied }) {
    const fits = async (data, size) => {
        signal.throwIfAborted();
        const text = JSON.stringify(data);
        if (text.length > assistantInputLimit) return false;
        if (new TextEncoder().encode(text).length <= size) return true;
        const tokens = await count(text);
        signal.throwIfAborted();
        return tokens > 0 && tokens <= size;
    };
    const request = async data => {
        signal.throwIfAborted();
        const result = await send(data);
        signal.throwIfAborted();
        return result;
    };
    if (!checkpoint?.saved && await fits(input, budget)) {
        progress('Reading sources…');
        return request(input);
    }
    if (input.history?.length) {
        input = { ...input, history: [] };
        if (!checkpoint?.saved && await fits(input, budget)) return request(input);
    }

    if (occupied) throw new Error('Resume or discard the saved review before starting a different long read.');
    const { passages = [], ...base } = input;
    const entries = bookRows(input);
    const section = { question: input.question, stage: 'section' };
    const synthesis = { ...base, stage: base.stage === 'originals' ? 'synthesis' : base.stage };
    // Small books stay intact for comparison. Oversized books are read in
    // order, including disabled entries, but cannot authorize a partial edit.
    const splitBooks = entries.length && (!passages.length || !await fits({ ...synthesis, notes: [] }, finalBudget * 0.7));
    if (splitBooks) {
        delete synthesis.books;
        delete synthesis.contents;
        synthesis.mode = 'ask';
        synthesis.reviewedBooks = [...new Set(entries.map(row => row.book))];
    }
    if (!await fits({ ...synthesis, notes: [] }, finalBudget)) {
        throw new Error('The question and descriptions exceed this model’s context. Try a larger context or turn off descriptions.');
    }
    const parts = [];
    async function prepare(key, rows) {
        const part = { ...section, [key]: rows };
        if (await fits(part, sectionBudget)) return parts.push(part);
        for (const half of divide(rows)) await prepare(key, half);
    }
    progress('Preparing sources…');
    if (splitBooks) await prepare('bookEntries', entries);
    // Keep distinct chapters separate once a request needs multiple passes.
    // Split unusually long chapters at message boundaries before splitting text.
    for (let start = 0; start < passages.length;) {
        let end = start + 1;
        while (end < passages.length && passages[end].file === passages[start].file) end++;
        await prepare('passages', passages.slice(start, end));
        start = end;
    }
    if (!parts.length) throw new Error('This request has too much background context. Try a smaller selection.');

    // A retry builds the source snapshot again locally. Reuse notes only
    // for the original question, sources, instructions, model and split.
    const saved = checkpoint?.saved;
    const stamp = checkpoint && sourceDigest([input, checkpoint.route, parts.map(sourceDigest)]);
    if (saved && saved.stamp !== stamp) {
        throw new Error('The sources, model or settings changed. Restore the original selection to resume, or review and discard the saved findings first.');
    }
    const steps = saved?.steps.slice() ?? [];
    let cursor = 0;
    async function sectionResult(data, source) {
        const step = steps[cursor++];
        if (step) {
            if (step.key !== sourceDigest(data)) throw new Error('The reading order changed. Review the saved findings before starting over.');
            return step;
        }
        const result = await request(data);
        if (!result.answer?.trim()) throw new Error('The Assistant returned no notes for this part. Try again.');
        if (checkpoint) {
            const citations = [];
            if (Array.isArray(result.citations)) {
                for (const ref of result.citations.slice(0, 30)) {
                    const row = original(ref, data.passages ?? [], data.bookEntries ?? []);
                    if (row) citations.push(row.file ? { file: row.file, index: row.index } : { book: row.book, uid: row.uid });
                }
            }
            steps.push({ key: sourceDigest(data), source, answer: result.answer, citations });
            await checkpoint.save({ stamp, total: parts.length, steps });
        }
        return result;
    }

    let notes = [];
    const evidence = new Set();
    for (const [i, part] of parts.entries()) {
        const source = part.passages?.[0]?.file?.replace(/\.jsonl$/, '') ?? part.bookEntries?.[0]?.book;
        if (i >= steps.length) progress('Reading part ' + (i + 1) + ' of ' + parts.length + '…', { done: i, total: parts.length, source });
        const result = await sectionResult(part, source);
        notes.push(result.answer);
        if (Array.isArray(result.citations)) {
            for (const ref of result.citations.slice(0, 30)) {
                const row = original(ref, part.passages ?? [], part.bookEntries ?? []);
                if (row) evidence.add(row);
            }
        }
    }

    // Merge adjacent notes in order. Never silently omit a section.
    while (!await fits({ ...synthesis, notes }, finalBudget)) {
        if (notes.length === 1) throw new Error('The combined notes exceed this model’s context. Try a smaller range or a larger context.');
        progress('Combining ' + notes.length + ' notes…');
        const next = [];
        for (let i = 0; i < notes.length; i += 2) {
            if (i + 1 === notes.length) {
                next.push(notes[i]);
                break;
            }
            const pair = { ...section, notes: notes.slice(i, i + 2) };
            if (!await fits(pair, sectionBudget)) throw new Error('These notes need a larger model context. Try fewer messages.');
            const result = await sectionResult(pair, 'Combined notes');
            next.push(result.answer);
        }
        notes = next;
    }

    const final = { ...synthesis, notes };
    const references = Array.from(evidence, ({ file, index, book, uid }) => file ? { file, index } : { book, uid });
    if (references.length && await fits({ ...final, evidence: references }, finalBudget)) final.evidence = references;
    progress('Writing the answer…');
    let result = await request(final);
    // One bounded verification pass. A model cannot start an open-ended
    // sequence of lookups or pass a provisional proposal to the editor.
    if (Array.isArray(result.revisit) && result.revisit.length) {
        const revisited = [];
        const seen = new Set();
        for (const ref of result.revisit.slice(0, 8)) {
            const row = original(ref, passages, entries);
            if (!row || seen.has(row)) continue;
            seen.add(row);
            let excerpt = row;
            while (!await fits({ ...final, revisited: [...revisited, excerpt] }, finalBudget)) {
                if (excerpt.text.length < 256) { excerpt = null; break; }
                // A quote can straddle the midpoint of a very long turn.
                // Keep its surrounding text together as the excerpt shrinks.
                const { text } = excerpt;
                const at = typeof ref.quote === 'string' && ref.quote ? text.indexOf(ref.quote) : -1;
                const width = Math.floor(text.length / 2);
                let start = at < 0 ? 0 : Math.max(0, Math.min(text.length - width, at - Math.floor((width - ref.quote.length) / 2)));
                let end = start + width;
                if (/[\uDC00-\uDFFF]/u.test(text[start])) start--;
                if (/[\uDC00-\uDFFF]/u.test(text[end])) end++;
                excerpt = { ...row, fragment: true, text: text.slice(start, end) };
            }
            if (excerpt) revisited.push(excerpt);
        }
        if (revisited.length) {
            progress('Checking original sources…');
            result = await request({ ...final, revisited });
        }
    }
    if (splitBooks) result = { ...result, proposal: undefined, reviewOnly: true };
    return { ...result, parts: parts.length };
}
