import { getStringHash } from '../../../shared/string-hash.js';

export const momentReason = 'Shared moment';
export const momentGuidance = 'A shared moment is an optional detail from an earlier chapter. Let it quietly inform behavior, humor or a small gesture if natural. Stay in the present scene. Never force a reminiscence, assume a habit from one event, revive an old obligation or give a character knowledge they never gained.';

const cooldown = 4;

// Only record a source that made it into the accepted prompt. A replacement
// swipe owns the same turn, and editing its anchor invalidates the old record.
export function recordMoment(metadata, turn, sources) {
    if (!turn) return;
    const source = sources.find(item => item.reason === momentReason);
    if (!source && !metadata.chloMomentHistory) return;
    const prior = (metadata.chloMomentHistory ?? []).filter(row => row.turn < turn.turn && turn.turn - row.turn <= cooldown);
    if (source) prior.unshift({ ...turn, hash: source.hash });
    metadata.chloMomentHistory = prior;
}

export function recentMoments(metadata, chat) {
    const users = chat.filter(row => row.is_user && !row.is_system);
    return new Set((metadata.chloMomentHistory ?? []).filter(row => row.turn < users.length && users.length - row.turn <= cooldown
        && getStringHash(users[row.turn - 1]?.mes ?? '') === row.anchor).map(row => row.hash));
}

// The selector gets the actual passages and temporary IDs. Source pointers,
// original offsets and the authority to attach a passage stay with the client.
export function momentCards(sources) {
    return sources.map(({ file, index, name, role, text }, i) => ({
        id: 'm' + i, chapter: file.replace(/\.jsonl$/, ''), message: index, speaker: name, role, excerpt: text,
    }));
}
