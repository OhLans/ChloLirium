// Lorebook reference format and resolution adapted from SillyTavern-MemoryBooks
// (Aiko Hanasaki, AGPL-3.0-only, contextSettingsManager.js and utils.js).
import { getRequestHeaders } from '../../../script.js';
import { lorebookEligibility, readWorldInfoRevision, world_names } from '../../world-info.js';

function referenceKey({ lorebookName, uid }) {
    return JSON.stringify([lorebookName, uid]);
}

function normalizeAdditionalContextEntries(refs) {
    const unique = new Map();
    for (const ref of Array.isArray(refs) ? refs : []) {
        const lorebookName = String(ref?.lorebookName ?? '').trim();
        const uid = String(ref?.uid ?? '').trim();
        if (!lorebookName || !uid) continue;
        const normalized = { lorebookName, uid };
        unique.set(referenceKey(normalized), normalized);
    }
    return [...unique.values()];
}

export async function readReferenceSelection(legacy, override, signal) {
    if (Array.isArray(override)) return { refs: normalizeAdditionalContextEntries(override) };
    const key = String(legacy?.contextSettingKey ?? '').trim();
    if (!key || key === '__none__') return { refs: [] };
    try {
        const response = await fetch('/user/files/stmb-context-settings.json', { headers: getRequestHeaders(), cache: 'no-cache', signal });
        if (!response.ok) return { refs: [], notice: 'The MemoryBooks context settings file could not be loaded.' };
        const { settings } = await response.json();
        if (!settings || !Object.hasOwn(settings, key)) {
            return { refs: [], notice: 'The context selected in MemoryBooks could not be found.' };
        }
        return { refs: normalizeAdditionalContextEntries(settings[key]?.entries), name: settings[key]?.name };
    } catch (error) {
        signal?.throwIfAborted();
        console.warn('Could not read the MemoryBooks context selection.', error);
        return { refs: [], notice: 'The MemoryBooks context settings could not be read.' };
    }
}

export function referenceTitle(entry, uid) {
    return String(entry?.comment ?? '').trim() || String(entry?.name ?? '').trim() || 'Entry ' + uid;
}

export function referenceOptions(data, name, refs, eligible) {
    const checked = new Set(refs.filter(ref => ref.lorebookName === name).map(ref => ref.uid));
    return Object.entries(data?.entries ?? {})
        .filter(([, entry]) => typeof entry?.content === 'string' && entry.content.trim())
        .sort(([, a], [, b]) => (a.displayIndex ?? a.uid) - (b.displayIndex ?? b.uid))
        .map(([key, entry]) => {
            const uid = String(entry.uid ?? key);
            return { uid, title: referenceTitle(entry, uid), checked: checked.has(uid), ...(eligible && !eligible(entry) && { filtered: true }) };
        });
}

export function setReferenceChecks(refs, lorebookName, uids, checked) {
    const targets = new Set(uids);
    if (!checked) return refs.filter(ref => ref.lorebookName !== lorebookName || !targets.has(ref.uid));
    for (const ref of refs) {
        if (ref.lorebookName === lorebookName) targets.delete(ref.uid);
    }
    return [...refs, ...Array.from(targets, uid => ({ lorebookName, uid }))];
}

export async function resolveAdditionalContext(refs, name, data, signal) {
    const books = new Map(data ? [[name, data]] : []);
    const additionalContext = [];
    const eligible = lorebookEligibility();
    let skipped = 0, filtered = 0;
    for (const ref of refs) {
        const { lorebookName, uid } = ref;
        if (!books.has(lorebookName)) {
            try {
                books.set(lorebookName, world_names?.includes(lorebookName) ? (await readWorldInfoRevision(lorebookName, signal)).data : null);
            } catch (error) {
                signal?.throwIfAborted();
                console.warn('Could not load a Lorebook for summary reference.', error);
                books.set(lorebookName, null);
            }
        }
        const entries = books.get(lorebookName)?.entries ?? {};
        const entry = Object.hasOwn(entries, uid) ? entries[uid] : Object.values(entries).find(entry => String(entry?.uid) === uid);
        const memory = typeof entry?.content === 'string' ? entry.content.trim() : '';
        if (!memory || !eligible(entry)) {
            skipped++;
            if (memory) filtered++;
            continue;
        }
        // Explicit references work regardless of their normal activation mode.
        additionalContext.push({ ...ref, title: referenceTitle(entry, uid), memory });
    }
    return { additionalContext, skipped, filtered };
}
