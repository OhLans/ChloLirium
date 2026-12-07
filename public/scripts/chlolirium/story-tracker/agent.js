import { extractMessageFromData, main_api } from '../../../script.js';
import { ChatCompletionService } from '../../custom-request.js';
import { ConnectionManagerRequestService } from '../../extensions/shared.js';
import { createGenerationParameters, getChatCompletionModel, getChatCompletionPreset, oai_settings, promptManager } from '../../openai.js';
import { getPresetManager } from '../../preset-manager.js';
import { buildTrackerAgentPrompt } from './prompts.js';

const neutralSettings = { enable_web_search: false, request_images: false, include_reasoning: false };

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

export function observeStory(profile, state, turns, signal, { includePreset, features, agentPrompts }) {
    const { clock, cast, bonds } = state;
    let preset;
    if (includePreset && main_api === 'openai') {
        const settings = getChatCompletionPreset();
        delete settings.chlo_preset?.cover;
        preset = { name: getPresetManager('openai')?.getSelectedPresetName(),
            activeOrder: promptManager?.getPromptOrderForCharacter(promptManager.activeCharacter), settings };
    }
    return ask(profile, buildTrackerAgentPrompt('review', agentPrompts, features), {
        ...(features.timeline ? { clock } : {}),
        ...(features.cast ? { cast } : {}),
        ...(features.bonds ? { bonds } : {}),
        turns, preset,
    }, 1500, signal);
}

export function chooseFlashbacks(profile, turns, candidates, signal, agentPrompts) {
    return ask(profile, buildTrackerAgentPrompt('flashbacks', agentPrompts), { turns, candidates }, 550, signal);
}

export function observeBondHistory(profile, cast, bonds, sources, signal, agentPrompts, focusPairs) {
    let instructions = buildTrackerAgentPrompt('history', agentPrompts);
    if (focusPairs?.length) {
        instructions += '\nReview each focus pair separately against the numbered passages listed for it. Keep the supplied character names. Include every supported relationship, including neutral connections and one-sided conflict or interest. Cite a literal excerpt from its passage. Omit a pair if the passages only show proximity or name mentions.';
    }
    return ask(profile, instructions, { cast, bonds, sources, focusPairs }, 2400, signal);
}
