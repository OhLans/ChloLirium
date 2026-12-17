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

// Notifications are deliberately conservative. A reference can be a good
// retrieval cue without introducing a distinct scene worth recording.
const marker = /\b(?:flashed back to|remember(?:ed)? (?:the (?:day|time|night|first)|when|how)|(?:years?|months?) (?:ago|earlier)|back when|back to (?:the|that) (?:day|night)|flashback\b)|фл[еэ]шб[еэ]к|(?:лет|года?|месяц(?:а|ев)?) назад|вспомнил[аи]?,? как/giu;
const action = /\b(?:went|ran|took|brought|gave|saw|met|wrote|came|sent|broke|hid|fell|found|bought|left|put|got|made|began|caught|held|lost|threw|said|told|asked|stood|drove|ate|heard|built|drew|cut|let|[a-z]{3,}ed)\b|[\p{L}]{3,}л(?:а|и|о)?(?:сь|ся)?(?=\s|[.,!?])/iu;
const reflection = /\b(?:wondered|feared|thought|worried|imagined|wished|dreamed|felt|believed|guessed|hoped|supposed|remembered|realized|seemed|wanted|could have|might have|what if|would have)\b/iu;

export function narratedEvent(text) {
    // Limit assessment to a continuous passage. Present-day padding before a
    // short callback, a rhetorical question and repeated introspection don't count.
    if (text.length < 140) return false;
    const sentences = text.split(/(?<=[.!?…])["”’]*\s+|\n+/u).map(s => s.trim()).filter(Boolean);
    const events = sentences.filter(s => action.test(s) && !reflection.test(s) && !s.endsWith('?'));
    return new Set(events).size >= 2 && events.join(' ').length >= 90;
}

export function pastScene(turns) {
    for (const row of turns.slice().reverse()) {
        for (const match of row.text.matchAll(marker)) {
            const offset = match.index;
            const sample = row.text.slice(offset, offset + 3600);
            const passage = sample.split(/\n\s*\n\s*(?:back (?:in|to) the present|now\b|today\b)|\b(?:back in the present|came out of (?:the|that) memory)\b/iu)[0];
            // "Remember when ...?" in dialogue often returns directly to
            // the current scene. Require an actual narrated recollection.
            if (/^remember /i.test(passage) && /^[^.!?]{0,500}\?/.test(passage)) continue;
            const endQuote = passage.search(/[”"](?=\s|$)/u);
            const text = endQuote >= 0 && /^remember /i.test(passage) ? passage.slice(0, endQuote) : passage;
            if (narratedEvent(text)) return { index: row.index, offset, length: text.length };
        }
    }
}
