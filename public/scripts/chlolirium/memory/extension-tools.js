import { saveSettingsDebounced } from '../../../script.js';
import { extension_settings } from '../../extensions.js';
import { getGuidedSettings, getPromptOverrideSettingKey, PROMPT_SETTING_KEYS } from '../guided-generations/settings-state.js';
import { getPromptValue } from '../guided-generations/scripts/utils/promptManager.js';
import { applyMemoryDefaults } from '../memory-books/index.js';
import { resolveMemoryPrompt } from '../memory-books/prompts.js';
import { trackerOptions, changeTrackerOptions } from '../story-tracker/chronicle.js';
import { trackerAgentPrompts, trackerAgentPromptText } from '../story-tracker/prompts.js';
import { checkAssistant } from './assistant-state.js';

const titles = { tracker: 'Story Tracker', memory: 'Story Memory', guided: 'Guided Generations' };
const guidedFlags = ['autoTriggerClothes', 'autoTriggerState', 'autoTriggerThinking', 'autoTriggerSeparatedThinking', 'persistentGuidesInChatlog'];
const prompts = Object.keys(trackerAgentPrompts).filter(id => id !== 'flashbacks');

// Share names only during discovery. Values are read only for the chosen
// extension, and prompt text only for requested fields.
export const extensionPrompts = {
    tracker: prompts.map(key => key + 'Prompt'),
    memory: ['scene', 'arc'],
    guided: PROMPT_SETTING_KEYS,
};

// Only these fields can leave the browser. Never enumerate extension_settings.
export async function extensionSnapshot(id, requested = 'all') {
    const include = key => requested === 'all' || (Array.isArray(requested) && requested.includes(key));
    if (id === 'tracker') {
        const { enabled, includePreset, sendThoughts, features, agentPrompts } = trackerOptions();
        const fields = { enabled, includePreset, sendThoughts };
        for (const key of ['timeline', 'cast', 'thoughts', 'bonds']) fields[key + 'Enabled'] = features[key];
        for (const key of prompts) if (include(key + 'Prompt')) fields[key + 'Prompt'] = trackerAgentPromptText(key, agentPrompts);
        return fields;
    }
    if (id === 'memory') {
        const settings = extension_settings.chloMemoryBooks ?? {};
        const fields = { maxTokens: settings.maxTokens ?? 4096 };
        for (const key of extensionPrompts.memory) if (include(key)) fields[key] = await resolveMemoryPrompt(key, settings);
        return fields;
    }
    if (id === 'guided') {
        const settings = getGuidedSettings();
        const fields = Object.fromEntries(guidedFlags.map(key => [key, settings[key]]));
        for (const key of PROMPT_SETTING_KEYS) if (include(key)) fields[key] = await getPromptValue(key, '', { settings });
        return fields;
    }
    throw new Error('Specify Story Tracker, Story Memory or Guided Generations.');
}

export function extensionProposal(extension, before, changes) {
    if (!Object.hasOwn(titles, extension) || !changes || typeof changes !== 'object' || Array.isArray(changes)) throw new Error('Choose a supported extension and setting.');
    const patch = {};
    for (const [key, value] of Object.entries(changes)) {
        const valid = Object.hasOwn(before, key) && (key === 'maxTokens' ? Number.isInteger(value) && value >= 256 && value <= 64000
            : typeof before[key] === 'boolean' ? typeof value === 'boolean' : typeof value === 'string' && value.trim() && value.length <= 32000);
        if (!valid) throw new Error('Unsupported extension field or value. Check the original settings.');
        if (value !== before[key]) patch[key] = value;
    }
    if (!Object.keys(patch).length) return;
    return { tool: 'extension', title: titles[extension] + ' · account defaults', extension,
        before: Object.fromEntries(Object.keys(patch).map(k => [k, before[k]])), patch };
}

export async function applyExtension(session, { extension, before, patch }) {
    const current = await extensionSnapshot(extension);
    checkAssistant(session);
    if (Object.keys(patch).some(k => current[k] !== before[k]) || !extensionProposal(extension, current, patch)) {
        throw new Error('Extension settings changed. Request a fresh review.');
    }
    if (extension === 'memory') return applyMemoryDefaults(patch);
    if (extension === 'tracker') {
        const { agentPrompts } = trackerOptions();
        const next = { features: {}, agentPrompts: { ...agentPrompts } };
        for (const [key, value] of Object.entries(patch)) {
            if (key.endsWith('Enabled')) next.features[key.slice(0, -7)] = value;
            else if (key.endsWith('Prompt')) next.agentPrompts[key.slice(0, -6)] = value;
            else next[key] = value;
        }
        return changeTrackerOptions(next);
    }
    const settings = getGuidedSettings();
    for (const [key, value] of Object.entries(patch)) {
        settings[key] = value;
        if (PROMPT_SETTING_KEYS.includes(key)) settings[getPromptOverrideSettingKey(key)] = false;
    }
    for (const field of document.querySelectorAll('.chlo-gg-settings [data-setting]')) {
        const key = field.dataset.setting;
        if (field.type === 'checkbox') field.checked = settings[key];
        else if (Object.hasOwn(patch, key)) field.value = settings[key];
    }
    saveSettingsDebounced();
}
