import { sourceDigest } from '../../../shared/story-memory.js';

export const continuityQuestion = 'Check this chapter for lorebook continuity.';
export const mergeQuestion = 'Fold the latest saved summary into Story so far.';
export const flashQuestion = 'Check this chapter for a new flashback.';

export function reviewIntent(question) {
    if (question === mergeQuestion) return 'merge';
    if (question === flashQuestion) return 'flash';
    if (/^(?:(?:hey,? )?damon[,! ]+)?(?:please )?(?:run (?:a |the )?(?:lorebook )?continuity (?:check|review)|check (?:this |the |my )?(?:current )?(?:chapter for )?(?:lorebook )?continuity)(?: (?:for|in|against) (?:this|the current) chapter)?[.! ]*$/i.test(question)) return 'chapter';
}

const valid = (s, limit) => typeof s === 'string' && !!s.trim() && s.length <= limit;
const comparable = s => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

export function replaceOnce(content, before, after) {
    const index = content.indexOf(before);
    if (!before || index < 0 || index !== content.lastIndexOf(before)) return;
    return content.slice(0, index) + after + content.slice(index + before.length);
}

// Treat model output as untrusted. Bind destinations and sources locally.
// No model-provided commands, metadata changes, moves or deletions are accepted.
export function reviewFindings(result, { books, main, flash, passages, summary, intent, editable, limited }) {
    if (!Array.isArray(result) || result.length > 40) throw new Error('Damon returned an incomplete continuity review. No edits were prepared.');
    const entries = book => books.find(b => b.book === book)?.entries ?? [];
    const rows = [];
    let invalid = 0;
    const seen = new Set();
    for (const change of result) {
        const { kind, why, index, before, after, title, when, era } = change ?? {};
        if (!valid(why, 600) || !(summary ? index === 'summary' : passages.some(p => p.index === index))) {
            invalid++;
            continue;
        }
        const base = { kind, why, index };
        if (kind === 'question') {
            rows.push(base);
            continue;
        }
        if (kind === 'edit' && intent !== 'flash' && ['main', 'flash'].includes(change.target)) {
            const book = change.target === 'main' ? main : flash;
            const uid = String(change.uid);
            const entry = entries(book).find(row => row.uid === uid);
            const key = JSON.stringify([book, uid, before]);
            if (entry && !seen.has(key) && valid(before, 12000) && valid(after, 12000) && before !== after
                && replaceOnce(entry.content, before, after) && (!summary || (book === main && summary.destination === uid))) {
                seen.add(key);
                rows.push({ ...base, book, uid, title: entry.title, before, after });
                continue;
            }
        }
        if (kind === 'flashback' && !summary && flash && valid(title, 200) && valid(when, 320)
            && valid(after, 12000) && valid(era, 120) && !seen.has(comparable(title))
            && !entries(flash).some(e => comparable(e.title) === comparable(title) || comparable(e.content) === comparable(after))) {
            seen.add(comparable(title));
            rows.push({ ...base, book: flash, title, era, when, after });
            continue;
        }
        invalid++;
    }
    const edits = rows.filter(r => r.kind === 'edit').length;
    const flashes = rows.filter(r => r.kind === 'flashback').length;
    const questions = rows.length - edits - flashes;
    const pieces = [];
    if (edits) pieces.push(edits + (edits === 1 ? ' suggested edit' : ' suggested edits'));
    if (flashes) pieces.push(flashes + (flashes === 1 ? ' new flashback' : ' new flashbacks'));
    if (questions) pieces.push(questions + (questions === 1 ? ' question' : ' questions'));
    if (invalid) pieces.push(invalid + ' unverified ' + (invalid === 1 ? 'suggestion withheld' : 'suggestions withheld'));
    let answer = pieces.length ? pieces.join(' · ') + '.' : 'I found no continuity changes to suggest.';
    if (!editable && !limited && edits + flashes) answer += ' Read-only review. Ask me to prepare changes when you’re ready.';
    return { rows, answer };
}

export function applyFinding(data, row, draft) {
    if (!valid(draft?.after, 12000)) throw new Error('Enter the proposed wording first.');
    const entry = data.entries[row.uid];
    if (row.kind === 'edit') {
        const content = entry && replaceOnce(entry.content, row.before, draft.after);
        if (!content || content === entry.content) throw new Error('This passage changed or the edit is identical. Check it again.');
        return { content };
    }
    if (row.kind !== 'flashback' || !valid(draft.title, 200) || !valid(draft.when, 320) || !valid(draft.era, 120)) {
        throw new Error('Check the title, timeline and recall cue.');
    }
    if (Object.values(data.entries).some(e => comparable(e.comment) === comparable(draft.title) || comparable(e.content) === comparable(draft.after))) {
        throw new Error('That flashback already exists. Review the existing entry.');
    }
    return { comment: draft.title.trim(), content: draft.after.trim(),
        chloFlashback: { era: draft.era.trim(), when: draft.when.trim(), paused: false } };
}

export function bookStamp(data) {
    return sourceDigest(Object.entries(data.entries).map(([uid, e]) => [uid, e.comment, e.content, e.disable, e.chloFlashback]));
}
