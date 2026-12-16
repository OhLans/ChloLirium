import { extractMessageFromData, main_api, name1, name2 } from '../../../script.js';
import { ChatCompletionService } from '../../custom-request.js';
import { ConnectionManagerRequestService } from '../../extensions/shared.js';
import { createGenerationParameters, getChatCompletionModel, getChatCompletionPreset, oai_settings, promptManager } from '../../openai.js';
import { getPresetManager } from '../../preset-manager.js';
import { completeMemoryPlan, planFromProfile } from '../memory/plan.js';
import { foldTrackerUpdate, readRetriedThoughts, readTrackerUpdate } from './model.js';
import { buildThoughtRetryPrompt, buildTrackerAgentPrompt } from './prompts.js';

const neutralSettings = { enable_web_search: false, request_images: false, include_reasoning: false };
export const missingThoughtNote = 'The tracking model didn’t supply a usable character thought.';
const retryThoughtNote = missingThoughtNote + ' Use Update now to retry the thought.';

async function ask(profileId, instruction, input, maxTokens, signal) {
    const messages = [{ role: 'system', content: instruction }, { role: 'user', content: JSON.stringify(input) }];
    let packet;
    if (profileId) {
        packet = await ConnectionManagerRequestService.sendRequest(profileId, messages, maxTokens, {
            stream: false, signal, extractData: false, includePreset: false,
        }, neutralSettings);
    } else {
        if (main_api !== 'openai') throw new Error('Choose a Chat Completion connection for the tracker.');
        const settings = { ...oai_settings, ...neutralSettings, show_thoughts: false, openai_max_tokens: maxTokens };
        const { generate_data: payload } = await createGenerationParameters(settings, getChatCompletionModel(settings), 'quiet', messages, {});
        for (const key of ['stop', 'tools', 'tool_choice', 'logit_bias']) delete payload[key];
        packet = await ChatCompletionService.sendRequest(payload, false, signal);
    }
    signal.throwIfAborted();
    if (packet?.choices?.[0]?.finish_reason === 'length') throw new Error('The tracking model stopped early.');
    return extractMessageFromData(packet, 'openai');
}

export async function observeStory(profile, state, turns, signal, { includePreset, features, agentPrompts, priorMessages, previous }) {
    const { clock, cast, bonds } = state;
    let preset;
    if (includePreset && main_api === 'openai') {
        const settings = getChatCompletionPreset();
        delete settings.chlo_preset?.cover;
        preset = { name: getPresetManager('openai')?.getSelectedPresetName(),
            activeOrder: promptManager?.getPromptOrderForCharacter(promptManager.activeCharacter), settings };
    }
    const player = name1;
    const context = { priorMessages, turns, preset };
    const perspective = { player, viewpoint: name2 };
    const text = await ask(profile, buildTrackerAgentPrompt('review', agentPrompts, features), {
        ...(features.timeline ? { clock } : {}),
        ...(features.cast ? { cast } : {}),
        ...(features.bonds ? { bonds } : {}),
        ...(features.thoughts ? { ...perspective, present: cast.present } : {}),
        ...context,
    }, 1500, signal);
    const update = readTrackerUpdate(text, state, turns, features, previous, player);
    if (!features.thoughts || foldTrackerUpdate(state, update).thoughts.length) return update;
    return retryStoryThought(profile, state, turns, signal, { agentPrompts, priorMessages, update });
}

export async function retryStoryThought(profile, state, turns, signal, { agentPrompts, priorMessages, update }) {
    const player = name1;
    const newest = turns.at(-1);
    const previous = turns.at(-2) ?? priorMessages?.at(-1);
    const note = (update.note ?? '').replace(retryThoughtNote, '').replace(missingThoughtNote, '').trim();
    try {
        const reply = await ask(profile, buildThoughtRetryPrompt(agentPrompts), {
            player, viewpoint: name2, present: update.present ?? state.cast.present,
            turns: [newest], priorMessages: previous ? [{ ...previous, text: previous.text.slice(-2400) }] : [],
        }, 450, signal);
        const retried = { ...update, note, thoughts: readRetriedThoughts(reply, newest, player) };
        if (foldTrackerUpdate(state, retried).thoughts.length) return retried;
    } catch {
        signal.throwIfAborted();
    }
    return { ...update, note: [note, retryThoughtNote].filter(Boolean).join(' ') };
}

export async function chooseFlashbacks(profile, turns, candidates, signal, agentPrompts, scene) {
    const instructions = buildTrackerAgentPrompt('flashbacks', agentPrompts);
    const input = { turns, candidates, ...scene };
    const plan = planFromProfile(profile);
    if (plan) return (await completeMemoryPlan(plan, instructions, JSON.stringify(input), signal)).text;
    return ask(profile, instructions, input, 550, signal);
}

export function observeBondHistory(profile, cast, bonds, sources, signal, agentPrompts, focusPairs) {
    let instructions = buildTrackerAgentPrompt('history', agentPrompts);
    if (focusPairs?.length) {
        instructions += '\nReview each focus pair separately against the numbered passages listed for it. Keep the supplied character names. Include every supported relationship, including neutral connections and one-sided conflict or interest. Cite a literal excerpt from its passage. Omit a pair if the passages only show proximity or name mentions.';
    }
    return ask(profile, instructions, { cast, bonds, sources, focusPairs }, 2400, signal);
}
