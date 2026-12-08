/** @typedef {{ id: string, title: string, anchor: string | null, side: 'before' | 'after' }} EntryDivider */

/** @returns {EntryDivider[]} */
export function getEntryDividers(book) {
    if (!Array.isArray(book.chloEntryDividers)) return [];
    return book.chloEntryDividers.filter(divider => divider && typeof divider.id === 'string'
        && typeof divider.title === 'string' && (divider.anchor === null || typeof divider.anchor === 'string')
        && (divider.side === 'before' || divider.side === 'after'));
}

export function releaseEntryDividerAnchor(book, uid) {
    const dividers = getEntryDividers(book);
    if (dividers.some(divider => divider.anchor === String(uid))) {
        book.chloEntryDividers = dividers.map(divider => divider.anchor === String(uid) ? { ...divider, anchor: null, side: 'after' } : divider);
    }
}
