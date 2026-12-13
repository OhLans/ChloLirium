import { getRequestHeaders } from '../../../script.js';
import { world_names } from '../../world-info.js';
import { chooseFlashbacks } from '../story-tracker/agent.js';
import { flashbackEntries, readFlashbackIds } from '../story-tracker/model.js';
import { getStringHash } from '../../../shared/string-hash.js';
import { shortlistFlashbacks } from './flashback-state.js';
import { flashbackInstructions } from '../story-tracker/prompts.js';

const selections = new WeakMap();

// Old timelines use their saved preset placement until Memory takes over.
export async function selectFlashbacks(owner, book, profile, prompts, turns, signal, { maximum = 2, eligible = () => true, data } = {}) {
    if (!world_names?.includes(book)) throw new Error('That flashback Lorebook is no longer available.');
    const limit = AbortSignal.any([signal, AbortSignal.timeout(9500)]);
    if (!data) {
        const response = await fetch('/api/worldinfo/get', {
            method: 'POST', headers: getRequestHeaders(), cache: 'no-store', signal: limit,
            body: JSON.stringify({ name: book }),
        });
        if (!response.ok) throw new Error('Couldn’t open the flashback Lorebook.');
        data = await response.json();
    }
    const entries = shortlistFlashbacks(flashbackEntries(data).filter(eligible), turns);
    if (!entries.length || !turns.length) return [];
    const candidates = entries.map(({ text: _text, ...card }) => card);
    const rules = { flashbacks: prompts.flashbacks
        ? prompts.flashbacks + '\nReturn at most ' + maximum + ' IDs. An empty list is fine.'
        : flashbackInstructions(maximum) };
    const fingerprint = getStringHash(JSON.stringify([book, profile, rules, candidates, turns]));
    const hit = selections.get(owner);
    const ids = hit?.fingerprint === fingerprint ? hit.ids : await chooseFlashbacks(profile, turns, candidates, limit, rules);
    limit.throwIfAborted();
    const selected = readFlashbackIds(ids, entries, maximum);
    selections.set(owner, { fingerprint, ids });
    return selected;
}
