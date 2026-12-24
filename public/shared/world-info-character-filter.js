/**
 * Data model of the World Info character filter: which characters, tags and personas an entry applies to.
 * This module has no imports, so the migration and the matching rules can be tested on their own.
 * The editor and the scan loop that use it live in world-info.js.
 */

/**
 * @enum {string} Types for character filter items
 */
export const CHARACTER_FILTER_TYPES = {
    CHARACTER: 'character',
    TAG: 'tag',
    PERSONA: 'persona',
};

/**
 * @enum {string} Filter states for individual character filter items.
 * - ONE_OF: At least one item with this state must match (OR logic). This is the default.
 * - REQUIRED: This specific item must match (AND logic).
 * - EXCLUDED: If this item matches, the entry is filtered out (NOT logic).
 */
export const CHARACTER_FILTER_STATES = {
    ONE_OF: 'oneOf',
    REQUIRED: 'required',
    EXCLUDED: 'excluded',
};

/**
 * One item of an entry's character filter.
 * @typedef {object} CharacterFilterItem
 * @property {string} type One of CHARACTER_FILTER_TYPES
 * @property {string} name Character file name without extension, tag ID, or persona avatar ID
 * @property {string} [oneOfGroup] Independent group for migrated alternatives
 * @property {string} state One of CHARACTER_FILTER_STATES
 */

/** Strict for new writes. A partially valid replacement must never relax the previous rules. */
export function validCharacterFilter(filter) {
    if (!Array.isArray(filter)) return false;
    const seen = new Set();
    for (const item of filter) {
        if (!item || !Object.values(CHARACTER_FILTER_TYPES).includes(item.type)
            || typeof item.name !== 'string' || !item.name.trim()
            || !Object.values(CHARACTER_FILTER_STATES).includes(item.state)
            || (item.oneOfGroup !== undefined && item.oneOfGroup !== 'tags')) return false;
        const key = item.type + ':' + item.name;
        if (seen.has(key)) return false;
        seen.add(key);
    }
    return true;
}

/**
 * Upgrade a working copy only. Legacy includes were (any name) AND (any tag).
 * A single item can be required. Two sets of alternatives need two OR groups.
 * Preserve missing character IDs, tag IDs, persona avatars and extension fields.
 */
export function migrateCharacterFilter(entry) {
    const old = entry.characterFilter;
    if (old == null) {
        entry.characterFilter = [];
        return true;
    }
    if (validCharacterFilter(old)) return false;
    let items;
    if (Array.isArray(old)) {
        items = old.map(item => {
            if (item?.state !== undefined) return item;
            const { exclude = false, ...rest } = item ?? {};
            if (typeof exclude !== 'boolean') throw new Error('Invalid legacy filter state.');
            return { ...rest, state: exclude ? 'excluded' : 'oneOf' };
        });
    } else {
        const { names = [], tags = [], isExclude = false } = old;
        if (typeof old !== 'object' || Object.keys(old).some(key => !['names', 'tags', 'isExclude'].includes(key))
            || !Array.isArray(names) || !Array.isArray(tags) || typeof isExclude !== 'boolean') {
            throw new Error('Unrecognized lorebook filter. The original book has not been converted.');
        }
        // Old scripts can set the exclusion switch before supplying the list.
        if (isExclude && !names.length && !tags.length) entry.characterFilterExclude = true;
        const people = [...new Set(names)];
        const labels = [...new Set(tags)];
        const mixed = people.length && labels.length;
        const separate = mixed && people.length > 1 && labels.length > 1 && !isExclude;
        items = [
            ...people.map(name => ({ type: 'character', name, state: isExclude ? 'excluded'
                : mixed && people.length === 1 && labels.length > 1 ? 'required' : 'oneOf' })),
            ...labels.map(name => ({ type: 'tag', name, state: isExclude ? 'excluded'
                : mixed && labels.length === 1 ? 'required' : 'oneOf', ...(separate ? { oneOfGroup: 'tags' } : {}) })),
        ];
    }
    if (!validCharacterFilter(items)) throw new Error('Invalid lorebook filter. Check the original entry before saving.');
    entry.characterFilter = items;
    return true;
}

/**
 * Every positive condition must hold for the same cast member. An exclusion
 * anywhere in a shared scene vetoes the entry, even if another member matches.
 */
export function evaluateCharacterFilter(filter, { character = '', tags = [], persona = '', cast } = {}) {
    if (filter == null || (Array.isArray(filter) && !filter.length)) return { pass: true, reason: '' };
    const entry = { characterFilter: filter };
    try {
        migrateCharacterFilter(entry);
    } catch {
        return { pass: false, reason: 'invalid character filter' };
    }
    const members = cast ?? [{ character, tags }];
    const matches = (item, member) => {
        if (item.type === 'persona') return item.name === persona;
        if (item.type === 'character') return item.name === member.character;
        return Array.isArray(member.tags) && member.tags.includes(item.name);
    };
    const required = [];
    const groups = new Map();
    for (const item of entry.characterFilter) {
        if (item.state === 'excluded') {
            if (members.some(member => matches(item, member))) return { pass: false, reason: 'excluded item matched' };
        } else if (item.state === 'required') {
            required.push(item);
        } else {
            const group = item.oneOfGroup ?? 'default';
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push(item);
        }
    }
    const eligible = members.filter(member => required.every(item => matches(item, member)));
    if (!eligible.length) return { pass: false, reason: 'required item not matched' };
    if (!eligible.some(member => [...groups.values()].every(group => group.some(item => matches(item, member))))) {
        return { pass: false, reason: 'no oneOf item matched' };
    }
    return { pass: true, reason: '' };
}

/** The three legacy /setentryfield aliases operate on one condition together.
 * Accept a patch only if the existing condition can round-trip through that form.
 */
export function updateLegacyFilter(entry, patch) {
    const rules = entry.characterFilter ?? [];
    const legacy = {
        names: rules.filter(item => item.type === 'character').map(item => item.name),
        tags: rules.filter(item => item.type === 'tag').map(item => item.name),
        isExclude: rules.length ? rules.every(item => item.state === 'excluded') : entry.characterFilterExclude === true,
    };
    const previous = { characterFilter: legacy };
    migrateCharacterFilter(previous);
    if (!rules.every(item => previous.characterFilter.some(other =>
        item.type === other.type && item.name === other.name && item.state === other.state && item.oneOfGroup === other.oneOfGroup))) {
        throw new Error('Mixed character or persona rules require the characterFilter field. Filter left unchanged.');
    }
    const next = { characterFilter: { ...legacy, ...patch } };
    migrateCharacterFilter(next);
    entry.characterFilter = next.characterFilter.map(item => ({
        ...rules.find(old => old.type === item.type && old.name === item.name), ...item,
    }));
    for (const [index, item] of next.characterFilter.entries()) {
        if (!item.oneOfGroup) delete entry.characterFilter[index].oneOfGroup;
    }
    if (next.characterFilterExclude) entry.characterFilterExclude = true;
    else delete entry.characterFilterExclude;
}
