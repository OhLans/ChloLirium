import { describeRequest } from './knowledge.js';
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

// Resolve every distinct reference against the actual input, including
// late chapters. The eight-item verification budget only applies to revisit.
const messageKey = row => JSON.stringify([row.file, row.index]);

function referencesFor(data, citations) {
    if (!Array.isArray(citations) || !citations.length) return [];
    const key = row => row.file ? messageKey(row) : JSON.stringify([row.book, String(row.uid)]);
    const rows = new Map((data.passages ?? data.bookEntries ?? []).map(row => [key(row), row]));
    const valid = [];
    for (const ref of citations) {
        if (!ref || (ref.file ? !Number.isSafeInteger(ref.index) : typeof ref.book !== 'string')) continue;
        const id = key(ref);
        const row = rows.get(id);
        if (!row || Boolean(ref.file) !== Boolean(row.file)) continue;
        rows.delete(id);
        valid.push(row.file ? { file: row.file, index: row.index } : { book: row.book, uid: row.uid });
    }
    return valid;
}

export function verifiedCitations(response, passages, readings) {
    const rows = new Map(passages.map(row => [messageKey(row), row]));
    const files = new Map(readings.map(row => [row.file, row.ref]));
    const citations = [];
    for (const refs of [response.citations, response.noteReferences]) {
        if (!Array.isArray(refs)) continue;
        for (const ref of refs) {
            if (!ref || !Number.isSafeInteger(ref.index)) continue;
            const key = messageKey(ref);
            const row = rows.get(key);
            if (!row) continue;
            rows.delete(key);
            const digest = sourceDigest([{ index: row.index, speaker: row.speaker, user: row.user ?? row.role === 'user', text: row.text }]);
            citations.push({ file: row.file, ref: files.get(row.file), start: row.index, end: row.index, digest,
                fromNotes: refs === response.noteReferences });
        }
    }
    return citations;
}

// Fit the serialized request, including the final evidence and descriptions,
// to both the transport and model limits. No partial answer is committed.
export async function readChapters(input, { budget, sectionBudget = budget, finalBudget = budget, count, send, progress, signal, checkpoint, occupied }) {
    const fits = async (data, size) => {
        signal.throwIfAborted();
        describeRequest(data);
        const text = JSON.stringify(data);
        if (text.length > assistantInputLimit) return false;
        if (new TextEncoder().encode(text).length <= size) return true;
        const tokens = await count(text);
        signal.throwIfAborted();
        return tokens > 0 && tokens <= size;
    };
    const request = async data => {
        signal.throwIfAborted();
        describeRequest(data);
        const result = await send(data);
        signal.throwIfAborted();
        return result;
    };
    if (!checkpoint?.saved && await fits(input, budget)) {
        progress('Reading sources…');
        return request(input);
    }
    if (input.history?.length) {
        const history = input.history;
        input = { ...input, history: [] };
        if (!checkpoint?.saved && await fits(input, budget)) {
            let start = 1, end = history.length;
            while (start < end) {
                const mid = Math.floor((start + end) / 2);
                input.history = history.slice(mid);
                if (await fits(input, budget)) end = mid;
                else start = mid + 1;
            }
            input.history = history.slice(start);
            return request(input);
        }
        describeRequest(input);
    }

    if (occupied) throw new Error('Resume or discard the saved review before starting a different long read.');
    const { passages = [], ...base } = input;
    const entries = bookRows(input);
    const section = { question: input.question, stage: 'section' };
    if (input.stage === 'continuity') section.question += ' Keep exact message indices, changes to plans and knowledge, and concrete past scenes distinct from current events. Preserve unique original wording for possible continuity fixes.';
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
    // A changed drawer, request comparison or raised task cap does not
    // change the underlying sources. Verify route, content and splits.
    const fingerprint = { ...input };
    delete fingerprint.awareness;
    const stamp = checkpoint && sourceDigest([fingerprint, checkpoint.route, parts.map(sourceDigest)]);
    if (saved && saved.stamp !== stamp) {
        throw new Error('The sources, model or settings changed. Restore the original selection to resume, or review and discard the saved findings first.');
    }
    const steps = saved?.steps.slice() ?? [];
    let cursor = 0;
    async function sectionResult(data, source) {
        const step = steps[cursor++];
        if (step) {
            if (step.key !== sourceDigest(data)) throw new Error('The reading order changed. Review the saved findings before starting over.');
            return { answer: step.answer, citations: referencesFor(data, step.citations) };
        }
        const result = await request(data);
        if (!result.answer?.trim()) throw new Error('The Assistant returned no notes for this part. Try again.');
        const citations = referencesFor(data, result.citations);
        if (checkpoint) {
            steps.push({ key: sourceDigest(data), source, answer: result.answer, citations });
            await checkpoint.save({ stamp, total: parts.length, steps });
        }
        return { answer: result.answer, citations };
    }

    let notes = [];
    const evidence = new Map();
    for (const [i, part] of parts.entries()) {
        const source = part.passages?.[0]?.file?.replace(/\.jsonl$/, '') ?? part.bookEntries?.[0]?.book;
        if (i >= steps.length) progress('Reading part ' + (i + 1) + ' of ' + parts.length + '…', { done: i, total: parts.length, source });
        const result = await sectionResult(part, source);
        notes.push(result.answer);
        for (const ref of result.citations) evidence.set(JSON.stringify(ref), ref);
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
    const references = [...evidence.values()];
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
    if (references.length) result = { ...result, noteReferences: references };
    return { ...result, parts: parts.length };
}
