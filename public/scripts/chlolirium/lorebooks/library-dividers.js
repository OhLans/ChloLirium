import { accountStorage } from '../../util/AccountStorage.js';

const dividerKey = 'chlo-lorebook-dividers';
const orderKey = 'chlo-lorebook-order';

/** @typedef {{ id: string, title: string, before: string | null }} LibraryDivider */

function readArray(key) {
    try {
        const value = JSON.parse(accountStorage.getItem(key) ?? '[]');
        return Array.isArray(value) ? value : [];
    } catch {
        return [];
    }
}

/** Order only the Library view. The editor and activation selectors use world_names indices. */
export function libraryOptions(select) {
    const options = Array.from(select.options).filter(option => option.value !== '');
    const saved = readArray(orderKey);
    if (!saved.length) return options;

    // Leave new books in their original order after the ones already placed.
    const order = new Map(saved.map((name, index) => [name, index]));
    const rank = option => order.get(option.text) ?? saved.length;
    return options.sort((a, b) => rank(a) - rank(b));
}

export function writeLorebookOrder(names) {
    accountStorage.setItem(orderKey, JSON.stringify(names));
}

/** @returns {LibraryDivider[]} */
export function readLorebookDividers() {
    return readArray(dividerKey).filter(divider => divider && typeof divider.id === 'string'
        && typeof divider.title === 'string' && (divider.before === null || typeof divider.before === 'string'));
}

/** @param {LibraryDivider[]} dividers */
export function writeLorebookDividers(dividers) {
    accountStorage.setItem(dividerKey, JSON.stringify(dividers));
}

/** Preserve the book's position and any divider directly above it on rename. */
export function retargetLorebookLayout(oldName, newName) {
    const order = readArray(orderKey);
    const dividers = readLorebookDividers();
    const placed = order.includes(oldName);
    const anchored = dividers.some(divider => divider.before === oldName);
    if (placed) writeLorebookOrder(order.filter(name => name !== newName).map(name => name === oldName ? newName : name));
    if (anchored) writeLorebookDividers(dividers.map(divider => divider.before === oldName ? { ...divider, before: newName } : divider));
    return placed || anchored;
}
