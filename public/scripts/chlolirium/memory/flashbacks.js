import { getRequestHeaders } from '../../../script.js';
import { world_names } from '../../world-info.js';
import { chooseFlashbacks } from '../story-tracker/agent.js';
import { flashbackEntries, readFlashbackIds } from '../story-tracker/model.js';
import { getStringHash } from '../../../shared/string-hash.js';

const selections = new WeakMap();

// Old timelines use their saved preset placement until Memory takes over.
export async function selectFlashbacks(owner, book, profile, prompts, turns, signal) {
    if (!world_names?.includes(book)) throw new Error('That flashback Lorebook is no longer available.');
    const limit = AbortSignal.any([signal, AbortSignal.timeout(9500)]);
    const response = await fetch('/api/worldinfo/get', {
        method: 'POST', headers: getRequestHeaders(), cache: 'no-store', signal: limit,
        body: JSON.stringify({ name: book }),
    });
    if (!response.ok) throw new Error('Couldn’t open the flashback Lorebook.');
    const entries = flashbackEntries(await response.json());
    if (!entries.length || !turns.length) return [];
    const candidates = entries.map(({ text: _text, ...card }) => card);
    const fingerprint = getStringHash(JSON.stringify([book, profile, prompts.flashbacks, candidates, turns]));
    const hit = selections.get(owner);
    const ids = hit?.fingerprint === fingerprint ? hit.ids : await chooseFlashbacks(profile, turns, candidates, limit, prompts);
    limit.throwIfAborted();
    selections.set(owner, { fingerprint, ids });
    return readFlashbackIds(ids, entries);
}
