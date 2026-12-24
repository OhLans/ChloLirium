// Legacy chats store injections by id, without an extension owner. Only use
// the ids produced by the persistent guide scripts, never one-shot instructions.
const guideIds = new Set(['situational', 'thinking', 'clothes', 'state', 'rules', 'customAuto', 'tracker']);

export function guideEntries(metadata) {
    return Object.entries(metadata?.script_injects ?? {}).filter(([id, entry]) =>
        (guideIds.has(id) || /^custom_[\w-]+$/.test(id)) && typeof entry?.value === 'string');
}

export function isActiveGuide(entry) {
    // The legacy guide editor stores 3 for Inactive. Core uses -1 for NONE.
    return [0, 1, 2].includes(entry.position) && !!entry.value.trim();
}

export function editableGuides(metadata, customOnly = false) {
    return Object.fromEntries(guideEntries(metadata)
        .filter(([id]) => !customOnly || id.startsWith('custom_'))
        .map(([id, { value, depth, position }]) => ['script_inject_' + id, { value, depth, position }]));
}
