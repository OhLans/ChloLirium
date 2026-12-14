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

export function extensionFor(question) {
    if (/\bguided generations?\b/i.test(question)) return 'guided';
    if (/\b(?:tracker|lavender milk|cast|bonds?|thoughts?|timeline)\b/i.test(question)) return 'tracker';
    if (/\b(?:story memory|summar(?:y|ies)|consolidation)\b/i.test(question)) return 'memory';
}

// A focused request should not send unrelated prompts or use up the budget
// on them. Keep the switches and limits that affect the requested prompt.
function relevantPrompts(fields, question) {
    const keys = Object.keys(fields).filter(key => typeof fields[key] === 'string');
    const matches = keys.filter(key => {
        if (key === 'scene') return /\b(?:scene|summary|summaries)\b/i.test(question);
        if (key === 'arc') return /\b(?:arc|consolidation)\b/i.test(question);
        const words = key.replace(/prompt/ig, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
        return words && new RegExp('\\b' + words + '\\b', 'i').test(question);
    });
    if (matches.length && !/\b(?:all|every) (?:\w+ )?prompts?\b/i.test(question)) {
        for (const key of keys) if (!matches.includes(key)) delete fields[key];
    }
    return fields;
}

// Only these fields can leave the browser. Never enumerate extension_settings.
export async function extensionSnapshot(id, question = '') {
    if (id === 'tracker') {
        const { enabled, includePreset, sendThoughts, features, agentPrompts } = trackerOptions();
        const fields = { enabled, includePreset, sendThoughts };
        for (const key of ['timeline', 'cast', 'thoughts', 'bonds']) fields[key + 'Enabled'] = features[key];
        for (const key of prompts) fields[key + 'Prompt'] = trackerAgentPromptText(key, agentPrompts);
        return relevantPrompts(fields, question);
    }
    if (id === 'memory') {
        const settings = extension_settings.chloMemoryBooks ?? {};
        return relevantPrompts({ maxTokens: settings.maxTokens ?? 4096, scene: await resolveMemoryPrompt('scene', settings), arc: await resolveMemoryPrompt('arc', settings) }, question);
    }
    if (id === 'guided') {
        const settings = getGuidedSettings();
        const fields = Object.fromEntries(guidedFlags.map(key => [key, settings[key]]));
        for (const key of PROMPT_SETTING_KEYS) fields[key] = await getPromptValue(key, '', { settings });
        return relevantPrompts(fields, question);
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
