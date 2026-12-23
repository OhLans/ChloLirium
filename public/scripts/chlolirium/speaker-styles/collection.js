import { normalizeSpeakerDefaults, normalizeSpeakerOverrides, normalizeSpeakerStyle, speakerRoles } from './model.js';

export function speakerCollection(value) {
    return {
        defaults: normalizeSpeakerDefaults(value?.defaults),
        speakers: normalizeSpeakerOverrides(value?.speakers),
    };
}

/** A missing property inherits. Explicit false, zero and CSS stay independent. */
export function speakerEntry(collection, role, avatar = '') {
    if (!avatar) return collection.defaults?.[role] ?? {};
    const entries = collection.speakers?.[role];
    return entries && Object.hasOwn(entries, avatar) ? entries[avatar] : {};
}

export function editSpeaker(collection, role, avatar, changes) {
    const next = normalizeSpeakerStyle({ ...speakerEntry(collection, role, avatar), ...changes });
    if (!avatar) {
        collection.defaults[role] = next;
    } else if (Object.keys(next).length) {
        collection.speakers[role] = { ...collection.speakers[role], [avatar]: next };
    } else {
        delete collection.speakers[role][avatar];
    }
}

export function resolveSpeakers(shared, local) {
    const result = speakerCollection();
    for (const role of speakerRoles) {
        result.defaults[role] = { ...shared.defaults[role], ...local.defaults?.[role] };
        const avatars = new Set([...Object.keys(shared.speakers[role]), ...Object.keys(local.speakers?.[role] ?? {})]);
        result.speakers[role] = Object.fromEntries(Array.from(avatars, avatar => [avatar, {
            ...speakerEntry(shared, role, avatar), ...speakerEntry(local, role, avatar),
        }]));
    }
    return result;
}

// Keep drafts outside power_user. Background profile saves (including another
// open device) can never commit or roll back the shared collection.
let saved = speakerCollection();
export let sharedSpeakers = speakerCollection();

export function loadSharedSpeakers(value) {
    saved = speakerCollection(value);
    discardSharedEdits();
}

export function discardSharedEdits() {
    sharedSpeakers = speakerCollection(saved);
}

// A theme switch while Save is in flight starts a fresh draft from the old
// revision. Bring it up to date without losing edits made after the switch.
function applySavedChanges(next) {
    for (const role of speakerRoles) {
        const avatars = new Set(['', ...Object.keys(saved.speakers[role]), ...Object.keys(next.speakers[role])]);
        for (const avatar of avatars) {
            const previous = speakerEntry(saved, role, avatar);
            const submitted = speakerEntry(next, role, avatar);
            const current = speakerEntry(sharedSpeakers, role, avatar);
            const changes = {};
            for (const key of Object.keys({ ...previous, ...submitted })) {
                if (previous[key] !== submitted[key] && current[key] === previous[key]) changes[key] = submitted[key];
            }
            if (Object.keys(changes).length) editSpeaker(sharedSpeakers, role, avatar, changes);
        }
    }
}

export function pendingSpeakers() {
    const draft = sharedSpeakers;
    const snapshot = speakerCollection(draft);
    if (JSON.stringify(snapshot) === JSON.stringify(saved)) return;
    return {
        snapshot,
        commit() {
            if (draft !== sharedSpeakers) applySavedChanges(snapshot);
            saved = snapshot;
        },
    };
}
