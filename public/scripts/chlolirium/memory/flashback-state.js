import { getStringHash } from '../../../shared/string-hash.js';

export const flashbackDefaults = { flashMax: 2, flashCooldown: 4 };

// A renamed book keeps its entry IDs. Only offer the cue, never imported story text or settings.
export function flashbackCueChanges(current, incoming) {
    const changes = [];
    for (const [id, entry] of Object.entries(current.entries)) {
        const source = incoming?.entries?.[id];
        const cue = source?.chloFlashback?.when;
        if (!entry?.comment || source?.comment !== entry.comment || String(entry.uid) !== id || String(source.uid) !== id) continue;
        if (typeof cue !== 'string' || !cue.trim() || cue.trim().length > 320) continue;
        const before = entry.chloFlashback?.when ?? '';
        if (before !== cue.trim()) changes.push({ id, title: entry.comment, before, when: cue.trim() });
    }
    return changes;
}

export function flashbackTurn(chat) {
    const users = chat.filter(row => row.is_user && !row.is_system);
    return { turn: users.length, anchor: getStringHash(users.at(-1)?.mes ?? '') };
}

// One record per user turn. Regenerating or swiping replaces the current
// selection without consuming another turn of the cooldown.
export function recordFlashbacks(metadata, turn, sources) {
    if (!turn) return;
    const items = sources.filter(item => item.reason === 'Flashbacks')
        .map(({ book, uid, title }) => ({ book, uid, title }));
    if (!items.length && !metadata.chloFlashbackHistory) return;
    const earlier = (metadata.chloFlashbackHistory ?? []).filter(row => row.turn < turn.turn && turn.turn - row.turn <= 30);
    if (items.length) earlier.unshift({ ...turn, items });
    metadata.chloFlashbackHistory = earlier;
}

export function recentFlashbacks(metadata, chat, book) {
    const users = chat.filter(row => row.is_user && !row.is_system);
    return (metadata.chloFlashbackHistory ?? []).flatMap(({ turn, anchor, items }) => {
        if (turn > users.length || anchor !== getStringHash(users[turn - 1]?.mes ?? '')) return [];
        return items.filter(item => item.book === book).map(item => ({ ...item, age: users.length - turn }));
    });
}

// Keep model input bounded. Score the entire book before shortlisting, so
// a late entry with a strong hook can displace an unrelated early one.
export function shortlistFlashbacks(entries, turns) {
    if (entries.length <= 72) return entries;
    const words = text => new Set(text.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []);
    const latest = words(turns.at(-1)?.text ?? '');
    const earlier = words(turns.slice(0, -1).map(row => row.text).join(' '));
    const score = text => [...words(text)].reduce((sum, word) => sum + (latest.has(word) ? 3 : earlier.has(word) ? 1 : 0), 0);
    return entries.map(entry => ({ entry, rank: score([entry.title, entry.when, entry.era, ...entry.cues].join(' ')) * 3 + score(entry.text.slice(0, 240)) }))
        .sort((a, b) => b.rank - a.rank).slice(0, 72).map(row => row.entry);
}
