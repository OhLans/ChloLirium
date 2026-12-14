import { characters, this_chid } from '../../../script.js';
import { setLorebookEntryFields, createWorldInfoEntry, deleteWIOriginalDataValue, nextWorldInfoDisplayIndex, readWorldInfoRevision, refreshCommittedWorldInfo, world_names } from '../../world-info.js';
import { getEntryDividers, releaseEntryDividerAnchor } from '../lorebooks/entry-dividers.js';
import { isMemoryEntry } from '../memory-books/book.js';
import { entryTier, LEVELS } from '../memory-books/model.js';
import { referenceTitle, setReferenceChecks } from '../memory-books/references.js';
import { selectedReferences } from '../memory-books/index.js';
import { recallRequest } from '../recall/generation.js';
import { scheduleSummaries } from './story.js';
import { checkAssistant } from './assistant-state.js';

const key = (book, uid) => JSON.stringify([book, String(uid)]);
const remove = /\b(delete|remove|clear|erase|purge|empty|wipe|clean (?:up|out))\b|удал|очист/iu;
const move = /\b(move|transfer|relocate|migrate|shift)\b|перенес|перемест/iu;
const add = /\b(add|create|make|write|save|insert)\b|созда|добав/iu;
const pin = /\b(references?|pin|include|incorporate|additional context|future summaries)\b|закреп|контекст/iu;
const entry = /\b(lore\s?books?|memory books?|memories|entries|entry|summaries|arcs?)\b|лорбук|запис|воспоминани/iu;

export function isOrganization(question) {
    if (/\b(?:unpin|uncheck|from (?:my |the )?(?:additional |summary )?references)\b/i.test(question) && !move.test(question)) return false;
    const target = entry.test(question) || /\bmove\s+(?:(?:the|both|two|my|all|these|\d+)\s+)*chapters?\b.*\b(?:to|into|from)\b/i.test(question);
    if (target && (move.test(question) || remove.test(question))) return true;
    return add.test(question) && /\b(?:lorebook entry|entry (?:in|to|for|into) (?:my |the )?.*book)\b|запись в лорбук/iu.test(question);
}

// Match complete names so a book called "An" isn't included by "change".
export function namedBook(question, name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return !!name && new RegExp('(?:^|[^\\p{L}\\d])' + escaped + '(?![\\p{L}\\d])', 'iu').test(question);
}

export async function snapshots(session, names, signal) {
    const [selection, ...books] = await Promise.all([
        session.frontend ? { refs: [] } : selectedReferences(session, signal),
        ...names.map(async name => ({ name, ...await readWorldInfoRevision(name, signal) })),
    ]);
    if (selection.notice) throw new Error(selection.notice);
    checkAssistant(session);
    return { refs: selection.refs, books: new Map(books.map(row => [row.name, row])) };
}

// Only titles and flags from the selected, active or explicitly named books.
// Entry contents never go to the model to plan a move or deletion.
export async function planRequest(session, question, selectedBook, destination, history, signal, send, target = null) {
    const characterBook = session.frontend ? undefined : characters[this_chid]?.data?.extensions?.world;
    const chatBook = session.metadata.world_info;
    const names = world_names.filter(name => [selectedBook, destination, characterBook, chatBook, target?.book].includes(name)
        || namedBook(question, name));
    if (!names.length || names.length > 8) throw new Error('Select the Assistant Lorebook and name the other book in your request.');
    const { books, refs } = await snapshots(session, names, signal);
    const catalog = Array.from(books.values(), ({ name, data }) => ({
        book: name,
        entries: Object.entries(data.entries).map(([uid, item]) => ({
            uid, title: referenceTitle(item, uid), kind: isMemoryEntry(item) ? LEVELS[entryTier(item)] : 'entry',
            reference: refs.some(r => r.lorebookName === name && r.uid === uid),
        })),
    }));
    if (target && !books.get(target.book)?.data.entries[target.uid]) throw new Error('Select the entry again.');
    const response = await send({ question, stage: 'organize', history, selectedBook, destination, characterBook, chatBook, catalog, target: target || undefined });
    checkAssistant(session);
    if (!response.proposal) return { answer: response.answer };
    const plan = validateChanges(response.proposal.changes, books, refs, target ? question + ' entry' : question);
    if (session.frontend && plan.rows.some(row => row.reference)) throw new Error('Open the character chat to update its summary references.');
    if (target && (plan.rows.length !== 1 || plan.rows[0].book !== target.book || plan.rows[0].uid !== String(target.uid))) {
        throw new Error('This change does not match the selected entry. Ask for just that entry.');
    }
    return { answer: response.answer, proposal: { plan } };
}

function validateChanges(changes, books, refs, question) {
    const invalid = () => { throw new Error('Could not verify the entire plan. Name the books and entries, then try again.'); };
    if (!Array.isArray(changes) || !changes.length) invalid();
    const seen = new Set();
    const touched = new Set();
    const rows = [];
    for (const change of changes) {
        const { action, book, to, reference, title, content } = change ?? {};
        if (!books.has(book) || !['move', 'delete', 'create'].includes(action)) invalid();
        touched.add(book);
        if (reference !== undefined && (typeof reference !== 'boolean' || (reference && !pin.test(question)))) invalid();
        if (action === 'create') {
            if (!add.test(question) || typeof title !== 'string' || !title.trim() || title.length > 300
                || typeof content !== 'string' || !content.trim() || content.length > 24000) invalid();
            rows.push({ action, book, title, content, reference: !!reference });
            continue;
        }
        if (action === 'move') {
            if (!move.test(question) || !books.has(to) || to === book) invalid();
            touched.add(to);
        } else if (!remove.test(question) || reference) invalid();
        const entries = books.get(book).data.entries;
        let ids = change.uids;
        if (change.allMemories === true) {
            if (action !== 'delete' || !/\b(all|every|empty|wipe|clear)\b|все|очист/iu.test(question)) invalid();
            ids = Object.keys(entries).filter(id => isMemoryEntry(entries[id]));
        }
        if (!Array.isArray(ids) || !ids.length) invalid();
        for (const id of ids) {
            const uid = String(id);
            if (!(typeof id === 'string' || Number.isSafeInteger(id)) || !/^\d+$/.test(uid)
                || !Object.hasOwn(entries, uid) || seen.has(key(book, uid))) invalid();
            const item = entries[uid];
            if (String(item.uid) !== uid || (reference && !item.content?.trim())) invalid();
            if (action === 'delete' && !isMemoryEntry(item) && !/\b(?:entry|entries)\b|запис/iu.test(question)) invalid();
            seen.add(key(book, uid));
            const checked = refs.some(r => r.lorebookName === book && r.uid === uid);
            rows.push({ action, book, uid, title: referenceTitle(item, uid), checked,
                ...(action === 'move' ? { to, reference: !!reference || checked } : {}) });
        }
    }
    const revisions = [...touched].map(name => ({ name, revision: books.get(name).revision }));
    return { rows, revisions, refs };
}

function transform({ rows }, books, refs) {
    const moved = new Map();
    const added = new Map();
    const removed = new Set(rows.filter(row => ['move', 'delete'].includes(row.action)).map(row => key(row.book, row.uid)));
    const targets = new Set();
    // Assign fresh IDs before removing anything. A selected reference must
    // never silently point at the replacement for a deleted entry.
    for (const row of rows) {
        if (row.action === 'delete') {
            if (row.into) {
                moved.set(key(row.book, row.uid), { name: row.book, uid: row.into });
                if (row.checked) refs = setReferenceChecks(refs, row.book, [row.into], true);
            }
            continue;
        }
        if (['order', 'edit', 'divider'].includes(row.action)) {
            const { data } = books.get(row.book);
            if (row.action === 'edit') setLorebookEntryFields(data, row.uid, row.patch);
            if (row.action === 'divider') data.chloEntryDividers = [...getEntryDividers(data),
                { id: crypto.randomUUID(), title: row.title, anchor: row.uid, side: 'before' }];
            if (row.action === 'order') row.order.forEach((uid, index) => { data.entries[uid].displayIndex = index; });
            continue;
        }
        const name = row.to ?? row.book;
        targets.add(name);
        const { data } = books.get(name);
        const displayIndex = nextWorldInfoDisplayIndex(data);
        const copy = createWorldInfoEntry(name, data);
        if (!copy) throw new Error('No more room in ' + name + '.');
        const uid = copy.uid;
        if (row.action === 'move') {
            data.entries[uid] = { ...structuredClone(books.get(row.book).data.entries[row.uid]), uid, displayIndex };
            moved.set(key(row.book, row.uid), { name, uid: String(uid) });
        } else Object.assign(copy, { displayIndex, comment: row.title, content: row.content, disable: true });
        if (refs.some(ref => ref.lorebookName === name && ref.uid === String(uid))) {
            throw new Error('Uncheck the missing reference #' + uid + ' in ' + name + ' before adding entries.');
        }
        added.set(key(name, uid), row.book);
        if (row.reference) refs = setReferenceChecks(refs, name, [String(uid)], true);
    }
    for (const row of rows) {
        if (!['move', 'delete'].includes(row.action)) continue;
        const { data } = books.get(row.book);
        delete data.entries[row.uid];
        deleteWIOriginalDataValue(data, row.uid);
        releaseEntryDividerAnchor(data, row.uid);
        refs = setReferenceChecks(refs, row.book, [row.uid], false);
    }
    // A consolidation ID is local to one book. Retain links only where both
    // ends still live together. Never bind a chapter to unrelated summaries.
    for (const { name, data } of books.values()) {
        for (const item of Object.values(data.entries)) {
            const origin = added.get(key(name, item.uid)) ?? name;
            const map = id => {
                if (origin === name) {
                    const local = key(name, id);
                    if (moved.get(local)?.name === name) return moved.get(local).uid;
                    return removed.has(local) || added.has(local) ? null : id;
                }
                const target = moved.get(key(origin, id));
                return target?.name === name ? target.uid : null;
            };
            if (Array.isArray(item.stmbSourceEntryUids)) item.stmbSourceEntryUids = [...new Set(item.stmbSourceEntryUids.map(map).filter(id => id != null && String(id) !== String(item.uid)))];
            if (item.disabledBySummaryId != null) {
                const parent = map(item.disabledBySummaryId);
                if (parent != null) item.disabledBySummaryId = parent;
                else {
                    delete item.disabledBySummaryId;
                    item.chloConsolidation = { ...item.chloConsolidation, manualOnly: true };
                }
            }
        }
    }
    return { books: [...books.values()].sort((a, b) => Number(targets.has(b.name)) - Number(targets.has(a.name))), refs };
}

export async function applyPlan(session, { plan }) {
    checkAssistant(session);
    const { books, refs } = await snapshots(session, plan.revisions.map(r => r.name));
    if (plan.revisions.some(r => r.revision !== books.get(r.name).revision) || JSON.stringify(refs) !== JSON.stringify(plan.refs)) {
        throw new Error('A Lorebook or reference changed. Ask for a fresh plan.');
    }
    const next = transform(plan, books, refs);
    const previous = session.metadata.chloMemoryBooks?.referenceEntries;
    const references = JSON.stringify(next.refs) === JSON.stringify(refs) ? undefined : next.refs;
    try {
        await recallRequest(session, 'lorebooks', { scope: session.frontend ? 'frontend' : undefined, integrity: session.metadata.integrity, books: next.books, previous, references });
    } catch (error) {
        if (error.status === 409) throw new Error('A book or reference changed. Reload this chat before trying again.');
        throw new Error('Could not verify the save. Check the books before trying again.');
    }
    if (references) (session.metadata.chloMemoryBooks ??= {}).referenceEntries = references;
    for (const { name, data } of next.books) await refreshCommittedWorldInfo(name, data);
    if (!session.frontend) scheduleSummaries();
}
