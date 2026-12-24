import { validCharacterFilter } from '../../../shared/world-info-character-filter.js';
import { getTokenCountAsync } from '../../tokenizers.js';
import { world_names } from '../../world-info.js';
import { getEntryDividers } from '../lorebooks/entry-dividers.js';
import { namedBook, snapshots } from './lorebook-plan.js';
import { referenceTitle } from '../memory-books/references.js';

const string = (s, max) => typeof s === 'string' && s.trim() && s.length <= max;
const words = value => Array.isArray(value) && value.length <= 100 && value.every(w => string(w, 256));
const number = (min, max) => value => Number.isSafeInteger(value) && value >= min && value <= max;
const flag = value => typeof value === 'boolean';
const fields = {
    characterFilter: validCharacterFilter,
    key: words, keysecondary: words, constant: flag, selective: flag, vectorized: flag, disable: flag,
    selectiveLogic: number(0, 3), position: number(0, 6), depth: number(0, 1000), order: number(0, 100000),
    probability: number(0, 100), useProbability: flag, cooldown: number(0, 10000), sticky: number(0, 10000),
    comment: s => string(s, 300), content: s => string(s, 24000),
};

export function bookNames(question, book) {
    const family = question.match(/\b(?:all (?:of )?(?:my |the )?|my )?([\p{L}\d_-]+) lorebooks\b/iu)?.[1];
    const names = world_names.filter(name => namedBook(question, name)
        || (family && !/^(?:these|both|my|all|the|two|your|selected|compare|several|other|multiple)$/i.test(family) && namedBook(name, family)));
    if (!names.length && book) names.push(book);
    const unique = [...new Set(names)];
    if (!unique.length || unique.length > 8 || unique.some(name => !world_names.includes(name))) throw new Error('Choose a Lorebook or name up to eight books.');
    return unique;
}

export async function inspectBooks(session, names, target, signal) {
    const { books, refs } = await snapshots(session, names, signal);
    const contents = Array.from(books.values(), ({ name, data }) => ({
        book: name, dividers: getEntryDividers(data),
        entries: Object.entries(data.entries).filter(([uid]) => !target || target.book !== name || uid === String(target.uid))
            .map(([uid, item]) => ({ uid, displayIndex: item.displayIndex, title: referenceTitle(item, uid),
                ...Object.fromEntries(Object.keys(fields).map(k => [k, item[k]])) })),
    }));
    if (target && !contents.some(b => b.book === target.book && b.entries.length)) throw new Error('Select the entry again.');
    return { contents, books, refs };
}

export async function bookChanges({ changes }, { books, refs, contents }, question) {
    const invalid = () => { throw new Error('Could not verify these edits. Specify the titles and requested changes.'); };
    if (!Array.isArray(changes) || !changes.length) invalid();
    const seen = new Set();
    const rows = [];
    const touched = new Set();
    let saved = 0;
    for (const { book, uid: id, patch, divider, order, merge = [] } of changes) {
        const original = books.get(book);
        const entries = contents.find(row => row.book === book)?.entries;
        const uid = String(id);
        const item = original?.data.entries[uid];
        const claim = key => {
            if (!entries?.some(row => row.uid === key) || seen.has(book + '/' + key)) invalid();
            seen.add(book + '/' + key);
        };
        touched.add(book);
        if (order) {
            if (!entries || !Array.isArray(order) || order.length !== Object.keys(original.data.entries).length || new Set(order.map(String)).size !== order.length
                || order.some(id => !entries.some(row => row.uid === String(id))) || rows.some(r => r.book === book && r.action === 'order')) invalid();
            rows.push({ book, action: 'order', title: 'Display order', order: order.map(String) });
            continue;
        }
        if (!item || !entries.some(row => row.uid === uid)) invalid();
        if (divider !== undefined) {
            if (!string(divider, 150)) invalid();
            rows.push({ book, uid, action: 'divider', title: divider });
            continue;
        }
        claim(uid);
        if (!patch || !Object.keys(patch).length || !Object.entries(patch).every(([k, v]) => Object.hasOwn(fields, k) && fields[k](v))) invalid();
        if (item.chloFlashback && Object.keys(patch).some(k => k !== 'content' && k !== 'comment')) invalid();
        const before = Object.fromEntries(Object.keys(patch).map(k => [k, item[k] ?? null]));
        rows.push({ action: 'edit', book, uid, title: referenceTitle(item, uid), before, patch });
        if (patch.content) saved += await getTokenCountAsync(item.content || '') - await getTokenCountAsync(patch.content);
        if (!Array.isArray(merge) || (merge.length && (!patch.content || !/\b(merge|combine|deduplicate)\b/i.test(question)))) invalid();
        for (const value of merge) {
            const source = String(value);
            claim(source);
            const old = original.data.entries[source];
            const checked = refs.some(row => row.lorebookName === book && row.uid === source);
            rows.push({ action: 'delete', book, uid: source, title: referenceTitle(old, source), content: old.content, checked, into: uid });
            saved += await getTokenCountAsync(old.content || '');
        }
    }
    if (rows.some(row => row.action === 'order' && rows.some(r => r.action === 'delete' && r.book === row.book))) invalid();
    return { plan: { rows, refs, saved, revisions: [...touched].map(name => ({ name, revision: books.get(name).revision })) } };
}
