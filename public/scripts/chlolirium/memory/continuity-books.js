import { chat } from '../../../script.js';
import { sourceDigest, storyMessages } from '../../../shared/story-memory.js';
import { lorebookEligibility, createWorldInfoEntry, nextWorldInfoDisplayIndex, setLorebookEntryFields, readWorldInfoRevision, commitWorldInfoRevision } from '../../world-info.js';
import { latestSummary } from '../memory-books/index.js';
import { isMemoryEntry } from '../memory-books/book.js';
import { destinations } from './companion.js';
import { applyFinding, bookStamp } from './continuity.js';
import { checkAssistant, sameOrigin, syncAssistant } from './assistant-state.js';
import { button, field, node, section } from './controls.js';

export async function reviewBooks(session, intent, signal) {
    const { main, flash, memory } = destinations(session);
    if (intent !== 'flash' && !main) throw new Error('Choose a main Lorebook in Damon → General → Continuity first.');
    if (intent === 'flash' && !flash) throw new Error('Choose a Flashback Lorebook in Memory → Flashbacks first.');
    if ((main && (main === memory || main === flash)) || (flash && flash === memory)) {
        throw new Error('Choose separate books for the character, Story Memory and flashbacks before reviewing.');
    }
    const names = [intent !== 'flash' && main, intent !== 'merge' && intent !== 'watch' && flash].filter(Boolean);
    // Explicit editor reviews can inspect the whole book. Background checks use the active cast.
    const eligible = intent === 'watch' ? lorebookEligibility() : () => true;
    const books = [], stamps = [];
    for (const book of names) {
        const { data } = await readWorldInfoRevision(book, signal);
        checkAssistant(session);
        const entries = Object.entries(data.entries).filter(([, e]) => !isMemoryEntry(e)
            && (book === flash || !e.disable) && e.content?.trim() && eligible(e)).map(([uid, e]) => ({
            uid, title: e.comment || '#' + uid, content: e.content, era: e.chloFlashback?.era,
        }));
        books.push({ book, entries });
        if (intent !== 'watch') stamps.push({ book, stamp: bookStamp(data) });
    }
    let summary;
    if (intent === 'merge') {
        const matches = books[0].entries.filter(e => /^story so far\b/i.test(e.title.trim()));
        if (matches.length !== 1) throw new Error('I need one enabled “Story so far” entry in the main Lorebook.');
        books[0].entries = matches;
        summary = await latestSummary(session.metadata, signal);
        summary.destination = matches[0].uid;
    }
    return { main, flash, memory, books, stamps, summary };
}

async function commit(session, item, row, draft) {
    const { intent, stamps, summaryDigest, targets } = item.continuity;
    const range = item.readings?.[0];
    const updated = () => {
        checkAssistant(session);
        if (session.access === 'ask' || sourceDigest(destinations(session)) !== targets
            || (intent !== 'merge' && sourceDigest(range.kind === 'range' ? storyMessages(chat, range.start, range.end) : storyMessages(chat)) !== range.digest)) {
            throw new Error('The chapter, permissions or selected books changed. Review again before applying.');
        }
    };
    updated();
    if (intent === 'merge') {
        const summary = await latestSummary(session.metadata, session.signal);
        if (sourceDigest(summary) !== summaryDigest) throw new Error('The summary changed. Run the merge preview again.');
    }
    let target;
    for (const { book, stamp } of stamps) {
        const revision = await readWorldInfoRevision(book, session.signal);
        if (stamp !== bookStamp(revision.data)) throw new Error(book + ' changed. Request a fresh review.');
        if (book === row.book) target = revision;
    }
    if (!target) throw new Error('Missing review destination.');
    const { data, revision } = target;
    const patch = applyFinding(data, row, draft);
    if (row.kind === 'edit') setLorebookEntryFields(data, row.uid, patch);
    else {
        const displayIndex = nextWorldInfoDisplayIndex(data);
        const entry = createWorldInfoEntry(row.book, data);
        if (!entry) throw new Error('This Lorebook is full.');
        Object.assign(entry, { key: [], constant: false, vectorized: false, disable: false, displayIndex }, patch);
    }
    updated();
    await commitWorldInfoRevision(row.book, data, revision);
    return bookStamp(data);
}

export function renderFindings(body, session, item, active, refresh) {
    const { rows, intent } = item.continuity;
    if (intent === 'merge') body.append(node('small', 'Only Story so far changes. The saved summary stays intact.'));
    for (const [index, row] of rows.entries()) {
        const card = section(body, [row.status, row.title || 'Open question', row.index === 'summary' ? 'Saved summary' : '#' + row.index].filter(Boolean).join(' · '));
        card.classList.add('damon-finding');
        card.append(node('p', row.why));
        if (row.kind === 'question') continue;
        card.append(node('small', row.book));
        if (row.before) card.append(node('strong', 'Before'), node('p', row.before, 'mw-box'));
        const fields = row.kind === 'edit' ? { after: 'Proposed wording' }
            : { title: 'Title', era: 'Timeline', when: 'When to recall', after: 'Flashback' };
        const editable = !item.readOnly && (!row.status || row.status === 'Deferred') && session.access !== 'ask';
        // Preserve other in-progress edits when deciding on one card redraws the log.
        const drafts = session.findingDrafts ??= new Map();
        const draftId = item.reviewId + '/' + index;
        const inputs = {};
        for (const [key, label] of Object.entries(fields)) {
            if (!editable) card.append(node('strong', label), node('p', row[key]));
            else {
                inputs[key] = field(card, label, key === 'after' ? 'textarea' : 'text', drafts.get(draftId)?.[key] ?? row[key]);
                inputs[key].oninput = () => drafts.set(draftId, { ...drafts.get(draftId), [key]: inputs[key].value });
                inputs[key].maxLength = { after: 12000, title: 200, era: 120, when: 320 }[key];
            }
        }
        if (!editable) continue;
        async function decide(status) {
            if (!active() || !sameOrigin(session, item) || session.access === 'ask') return;
            checkAssistant(session);
            session.applying = true;
            card.inert = true;
            const draft = Object.fromEntries(Object.entries(inputs).map(([key, el]) => [key, el.value]));
            let stamp;
            try {
                await syncAssistant(session, 'check', {}, session.signal);
                checkAssistant(session);
                if (status === 'Applied') stamp = await commit(session, item, row, draft);
                await syncAssistant(session, 'decision', { consent: { reviewId: item.reviewId, index, status, draft, stamp } }, session.signal);
                drafts.delete(draftId);
                session.applying = false;
                refresh();
            } catch (error) {
                if (stamp) throw new Error('The Lorebook was saved, but the decision log changed. Reopen Damon before continuing.');
                throw error;
            } finally {
                session.applying = false;
                card.inert = false;
            }
        }
        const actions = node('div', '', 'mw-flex');
        actions.append(button('Apply this change', () => decide('Applied'), true), button('Reject', () => decide('Rejected')));
        if (!row.status) actions.append(button('Later', () => decide('Deferred')));
        card.append(actions);
    }
}
