import { getRequestHeaders, name1, name2 } from '../../../script.js';
import { lorebookEligibility, world_names } from '../../world-info.js';
import { chooseFlashbacks } from '../story-tracker/agent.js';
import { flashbackEntries, readFlashbackIds } from '../story-tracker/model.js';
import { getStringHash } from '../../../shared/string-hash.js';
import { shortlistFlashbacks } from './flashback-state.js';
import { flashbackInstructions, sceneSelectionInstructions } from '../story-tracker/prompts.js';
import { momentCards } from './shared-moments.js';

const selections = new WeakMap();

export async function flashbackCandidates(book, turns, signal, { eligible = () => true, data } = {}) {
    if (!world_names?.includes(book)) throw new Error('That flashback Lorebook is no longer available.');
    if (!data) {
        const response = await fetch('/api/worldinfo/get', {
            method: 'POST', headers: getRequestHeaders(), cache: 'no-store', signal,
            body: JSON.stringify({ name: book }),
        });
        if (!response.ok) throw new Error('Couldn’t open the flashback Lorebook.');
        data = await response.json();
    }
    const applies = lorebookEligibility();
    return shortlistFlashbacks(flashbackEntries(data).filter(row => applies(data.entries[row.id]) && eligible(row)), turns);
}

// Old timelines and the isolated preview only select authored flashbacks.
export async function selectFlashbacks(owner, book, profile, prompts, turns, signal, options = {}) {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(9500)]);
    const entries = await flashbackCandidates(book, turns, limit, options);
    const result = await selectSceneMemories({ owner, book, profile, prompt: prompts.flashbacks, turns, signal: limit, entries, maximum: options.maximum });
    return result.flashbacks;
}

export async function selectSceneMemories({ owner, book, profile, prompt, turns, signal, entries, maximum = 2, passages = [] }) {
    if ((!entries.length && !passages.length) || !turns.length) return { flashbacks: [] };
    const candidates = entries.map(({ text: _text, ...card }) => card);
    const scene = passages.length ? { character: name2, player: name1, moments: momentCards(passages) } : undefined;
    const instructions = prompt ? prompt + '\nReturn at most ' + maximum + ' flashback IDs. An empty list is fine.' : flashbackInstructions(maximum);
    const rules = { flashbacks: scene ? sceneSelectionInstructions(entries.length ? instructions : '', maximum) : instructions };
    const fingerprint = getStringHash(JSON.stringify([book, profile, rules, candidates, turns, scene]));
    const hit = selections.get(owner);
    const ids = hit?.fingerprint === fingerprint ? hit.ids : await chooseFlashbacks(profile, turns, candidates, signal, rules, scene);
    signal.throwIfAborted();
    const flashbacks = readFlashbackIds(ids, entries, maximum);
    const [moment] = scene ? readFlashbackIds(ids, scene.moments, 1) : [];
    selections.set(owner, { fingerprint, ids });
    return { flashbacks, moment: moment && passages[scene.moments.indexOf(moment)] };
}
