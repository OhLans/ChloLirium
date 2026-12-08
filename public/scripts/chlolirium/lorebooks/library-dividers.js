import { accountStorage } from '../../util/AccountStorage.js';

const storageKey = 'chlo-lorebook-dividers';

/** @typedef {{ id: string, title: string, before: string | null }} LibraryDivider */

/** @returns {LibraryDivider[]} */
export function readLorebookDividers() {
    try {
        const dividers = JSON.parse(accountStorage.getItem(storageKey) ?? '[]');
        if (!Array.isArray(dividers)) return [];
        return dividers.filter(divider => divider && typeof divider.id === 'string'
            && typeof divider.title === 'string' && (divider.before === null || typeof divider.before === 'string'));
    } catch {
        return [];
    }
}

/** @param {LibraryDivider[]} dividers */
export function writeLorebookDividers(dividers) {
    accountStorage.setItem(storageKey, JSON.stringify(dividers));
}

/** Keep a divider attached to the same book when its name changes. */
export function retargetLorebookDividers(oldName, newName) {
    const dividers = readLorebookDividers();
    if (!dividers.some(divider => divider.before === oldName)) return false;
    writeLorebookDividers(dividers.map(divider => divider.before === oldName ? { ...divider, before: newName } : divider));
    return true;
}
