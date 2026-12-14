import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import writeFileAtomic from 'write-file-atomic';
import { memoryCategories, memoryDefaults, memoryModes, preferenceKey, validPreference } from '../../public/shared/damon-memory.js';
import { withChatFileWrite } from './chat-edit.js';
import { digest, isRecallFile } from './chat-recall.js';

function validSettings(settings) {
    return settings && ['enabled', 'share', 'corrections'].every(key => typeof settings[key] === 'boolean')
        && typeof settings.mode === 'string' && Object.hasOwn(memoryModes, settings.mode)
        && Number.isInteger(settings.budget) && settings.budget >= 64 && settings.budget <= 4096;
}

async function readState(file) {
    try {
        const state = JSON.parse(await readFile(file, 'utf8'));
        if (!validSettings(state?.settings) || !Array.isArray(state.entries)) throw new Error('Invalid personal memory');
        return state;
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return { revision: null, settings: { ...memoryDefaults }, entries: [] };
    }
}

// One independently revisioned file per profile. A general settings save,
// restored conversation or model proposal cannot write this file.
export async function personalMemory(root, body, savedLinks) {
    const { avatar, file, integrity, action, revision, id, text, category, pinned, shared } = body;
    const frontend = body.scope === 'frontend';
    if (frontend ? [avatar, file, integrity].some(v => v !== undefined)
        : !isRecallFile(avatar, '.png') || !isRecallFile(file) || typeof integrity !== 'string' || !integrity || integrity.length > 512) return 400;
    const owner = (name, identity) => digest(JSON.stringify([avatar, name, identity]));
    const home = frontend ? 'frontend' : owner(file, 'id:' + digest(integrity));
    const target = path.join(root, 'memory-assistant', 'personal.json');
    return withChatFileWrite(target, async () => {
        const state = await readState(target);
        const linked = new Set();
        if (!frontend && state.entries.some(e => e.category === 'story' && e.home !== home)) {
            const scope = await savedLinks();
            if (scope?.integrity === integrity) {
                for (const [name, identity] of scope.links) linked.add(owner(name, identity));
            }
        }
        const visible = e => e.home === home || (!e.pending && state.settings.share
            && (e.category === 'story' ? linked.has(e.home) : e.shared));
        const view = () => ({
            revision: state.revision, settings: state.settings, total: state.entries.length,
            entries: state.entries.filter(visible).map(({ home: origin, ...entry }) => ({ ...entry, local: origin === home })),
        });
        if (action === 'load') return view();
        if (revision !== state.revision) return { ...view(), conflict: true };
        const item = state.entries.find(e => e.id === id && visible(e));
        switch (action) {
            case 'settings':
                if (!validSettings(body.settings)) return 400;
                for (const key of Object.keys(memoryDefaults)) state.settings[key] = body.settings[key];
                break;
            case 'learn':
            case 'save': {
                if (!validPreference(text) || typeof category !== 'string' || !Object.hasOwn(memoryCategories, category)
                    || (category === 'story' && frontend) || (id !== undefined && !item)) return 400;
                const learning = action === 'learn';
                if (learning && (id !== undefined || !state.settings.enabled || (state.settings.mode === 'explicit' && body.explicit !== true)
                    || (category === 'correction' && !state.settings.corrections))) return 400;
                if (!learning && (typeof pinned !== 'boolean' || typeof shared !== 'boolean')) return 400;
                const match = state.entries.find(e => visible(e) && e !== item && preferenceKey(e.text) === preferenceKey(text));
                if (match) return { ...view(), duplicate: match.pending ? 'pending' : 'saved' };
                if (!item && state.entries.length >= 500) return 422;
                const entry = item || { id: randomUUID(), home };
                entry.text = text.trim();
                entry.category = category;
                entry.pinned = !learning && pinned;
                entry.pending = learning && (state.settings.mode === 'review' || body.readOnly === true);
                entry.shared = category !== 'story' && (learning ? state.settings.share : shared);
                entry.updated = Date.now();
                if (!item) state.entries.push(entry);
                break;
            }
            case 'forget': {
                if (!Array.isArray(body.ids) || !body.ids.length) return 400;
                const ids = new Set(body.ids);
                if (state.entries.filter(e => visible(e) && ids.has(e.id)).length !== ids.size) return 400;
                state.entries = state.entries.filter(e => !ids.has(e.id));
                break;
            }
            case 'clear':
                if (body.confirm !== 'all-personal-memory') return 400;
                state.entries = [];
                break;
            default:
                return 400;
        }
        state.revision = randomUUID();
        await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
        await writeFileAtomic(target, JSON.stringify(state), { mode: 0o600 });
        return view();
    });
}
