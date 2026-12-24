import { getContext } from '../../extensions.js';
import { saveSettingsDebounced } from '../../../script.js';
import { download } from '../../utils.js';
import { automaticGuides, otherShortcuts, primaryShortcuts } from './actions.js';
import { clearDebug, getDebugText } from './debug.js';
import {
    getGuidedSettings, getPromptOverrideSettingKey, INTERNAL_HELPER_PRESET_VALUE, PROMPT_SETTING_KEYS, defaultSettings,
} from './settings-state.js';
import { getPromptValue, getProfileApiType, extractApiIdFromApiType, getPresetsForApiType } from './scripts/persistentGuides/guideExports.js';

const routeNames = {
    Clothes: 'Clothes', State: 'State', Thinking: 'Thinking', Situational: 'Situational', Rules: 'Rules',
    Custom: 'Custom guide', CustomAuto: 'Custom Auto guide', Corrections: 'Corrections',
    SeparatedThinking: 'Separated Thinking', Spellchecker: 'Spellchecker', EditIntros: 'Edit Intros',
    Impersonate1st: 'First person impersonation', Impersonate2nd: 'Second person impersonation',
    Impersonate3rd: 'Third person impersonation', Fun: 'Fun Prompts',
    TrackerDetermine: 'Stat Tracker analysis', TrackerUpdate: 'Stat Tracker update',
};

const promptRoutes = {
    promptGuidedResponse: 'Guided Response', promptGuidedSwipe: 'Guided Swipe', promptGuidedContinue: 'Guided Continue',
    customAutoGuidePrompt: 'Custom Auto guide',
};

function details(label, parent) {
    const group = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = label;
    group.append(summary);
    parent.append(group);
    return group;
}

function control(parent, label, input, key) {
    const row = document.createElement('label');
    row.className = 'chlo-gg-field';
    const title = document.createElement('span');
    title.textContent = label;
    input.dataset.setting = key;
    row.append(title, input);
    parent.append(row);
    return input;
}

function checkbox(parent, label, key) {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!getGuidedSettings()[key];
    return control(parent, label, input, key);
}

function number(parent, label, key, min, max) {
    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'text_pole';
    input.min = String(min);
    input.max = String(max);
    input.value = getGuidedSettings()[key];
    return control(parent, label, input, key);
}

function button(label, action, parent) {
    const target = document.createElement('button');
    target.type = 'button';
    target.className = 'chlo-settings-button';
    target.textContent = label;
    target.addEventListener('click', action);
    parent.append(target);
}

function options(select, choices, current) {
    select.replaceChildren(...choices.map(([value, name]) => new Option(name, value)));
    if (current && !choices.some(([value]) => value === current)) select.add(new Option(current, current));
    select.value = String(current ?? '');
}

function enableHelper(route) {
    return !['Impersonate1st', 'Impersonate2nd', 'Impersonate3rd', 'EditIntros', 'Fun'].includes(route);
}

async function populatePresets(select, profile, route) {
    const settings = getGuidedSettings();
    const context = getContext();
    const type = profile ? await getProfileApiType(profile) : context.mainApi;
    const available = await getPresetsForApiType(type);
    const presetNames = available?.preset_names ?? [];
    const names = Array.isArray(presetNames) ? presetNames : Object.keys(presetNames);
    const choices = [['', 'Active preset']];
    if (enableHelper(route) && (!type || (extractApiIdFromApiType(type) ?? type) === 'openai')) {
        choices.push([INTERNAL_HELPER_PRESET_VALUE, 'Internal Helper Preset']);
    }
    const savedNames = names.filter(name => typeof name === 'string' && name);
    choices.push(...savedNames.map(name => [name, name]));
    options(select, choices, settings[`preset${route}`]);
}

function addRoutes(root) {
    const settings = getGuidedSettings();
    const models = details('Connections and presets', root);
    number(models, 'Helper response tokens', 'internalHelperPresetMaxTokens', 1, 128000);
    number(models, 'Helper context size (0 uses the active limit)', 'internalHelperPresetMaxContext', 0, 128000);
    const selectors = [];
    for (const [route, name] of Object.entries(routeNames)) {
        const panel = details(name, models);
        const profile = control(panel, 'Connection profile', document.createElement('select'), `profile${route}`);
        const preset = control(panel, 'Preset', document.createElement('select'), `preset${route}`);
        const refreshProfile = () => {
            const profiles = getContext().extensionSettings.connectionManager?.profiles ?? [];
            options(profile, [['', 'Active connection'], ...profiles.map(entry => [entry.name, entry.name])], settings[profile.dataset.setting]);
            return populatePresets(preset, profile.value, route);
        };
        panel.addEventListener('toggle', () => { if (panel.open) void refreshProfile(); });
        profile.addEventListener('change', () => {
            const current = profile.value;
            settings[profile.dataset.setting] = current;
            void populatePresets(preset, current, route);
        });
        selectors.push({ route, preset, refreshProfile });
    }
    button('Use Helper Preset where available', () => {
        for (const { route, refreshProfile } of selectors) {
            if (!enableHelper(route)) continue;
            settings[`preset${route}`] = INTERNAL_HELPER_PRESET_VALUE;
            void refreshProfile();
        }
        saveSettingsDebounced();
    }, models);
}

function addPrompts(root) {
    const settings = getGuidedSettings();
    const prompts = details('Prompt templates', root);
    const downloadLink = document.createElement('a');
    downloadLink.textContent = 'Download default prompts';
    downloadLink.href = new URL('./prompts.json', import.meta.url);
    downloadLink.download = 'prompts.json';
    prompts.append(downloadLink);
    for (const key of PROMPT_SETTING_KEYS) {
        const suffix = key === 'customAutoGuidePrompt' ? 'CustomAuto' : key.slice('prompt'.length);
        const section = details(promptRoutes[key] ?? routeNames[suffix] ?? suffix, prompts);
        const useFile = checkbox(section, 'Use prompts.json', getPromptOverrideSettingKey(key));
        const editor = control(section, 'Prompt', document.createElement('textarea'), key);
        editor.rows = 6;
        editor.value = settings[key];
        const restore = async () => {
            if (useFile.checked) editor.value = await getPromptValue(key, defaultSettings[key]);
            else editor.value = settings[key];
        };
        section.addEventListener('toggle', () => { if (section.open) void restore(); });
        useFile.addEventListener('change', () => { void restore(); });
        editor.addEventListener('input', () => {
            useFile.checked = false;
            settings[useFile.dataset.setting] = false;
            settings[key] = editor.value;
            saveSettingsDebounced();
        });
        const raw = `rawPrompt${suffix}`;
        const depth = `depthPrompt${suffix}`;
        if (Object.hasOwn(defaultSettings, raw)) checkbox(section, 'Use raw generation', raw);
        if (Object.hasOwn(defaultSettings, depth)) number(section, 'Injection depth', depth, 0, 9999);
    }
}

export function mountSettings(root, onComposerChanged) {
    const settings = getGuidedSettings();
    const menus = document.createElement('fieldset');
    menus.className = 'chlo-gg-menus';
    const title = document.createElement('legend');
    title.textContent = 'Chat interface';
    menus.append(title);
    root.append(menus);
    const guides = checkbox(menus, 'Show Persistent Guides', 'showPersistentGuidesMenu');
    const count = checkbox(menus, 'Show active guide count', 'showGuideCount');
    const syncCount = () => { count.disabled = !guides.checked; };
    guides.addEventListener('change', syncCount);
    syncCount();
    checkbox(menus, 'Show Guided Generations Tools', 'showGuidedToolsMenu');

    const shortcuts = details('Composer shortcuts', root);
    const enabled = checkbox(shortcuts, 'Show shortcuts in the composer with Quick Replies', 'integrateQrBar');
    const primary = primaryShortcuts.map(([label, , key]) => checkbox(shortcuts, label, key));
    const selectPrimary = () => {
        for (const input of [enabled, ...primary, ...others]) {
            input.checked = !others.includes(input);
            settings[input.dataset.setting] = input.checked;
        }
        saveSettingsDebounced();
        onComposerChanged();
    };
    button('Use only these three', selectPrimary, shortcuts);
    const more = details('Other shortcuts', shortcuts);
    const others = otherShortcuts.map(([label, , key]) => checkbox(more, label, key));

    const automation = details('Automatic guides', root);
    for (const [label, key] of automaticGuides) checkbox(automation, label, key);
    checkbox(automation, 'Separated Thinking after replies and swipes', 'autoTriggerSeparatedThinking');
    checkbox(automation, 'Show guide notes in chat', 'persistentGuidesInChatlog');
    const role = control(automation, 'Injection role', document.createElement('select'), 'injectionEndRole');
    options(role, [['system', 'System'], ['assistant', 'Assistant'], ['user', 'User']], settings.injectionEndRole);

    addRoutes(root);
    addPrompts(root);
    const debug = details('Debug logs', root);
    checkbox(debug, 'Collect debug logs', 'debugMode');
    button('Download logs', () => download(getDebugText(), 'guided-generations-debug.txt', 'text/plain'), debug);
    button('Clear logs', clearDebug, debug);
    root.addEventListener('change', event => {
        const input = event.target;
        const key = input.dataset.setting;
        if (!key || !Object.hasOwn(defaultSettings, key)) return;
        if (input.type === 'number' && (!input.value || !input.validity.valid)) {
            input.value = settings[key];
            return;
        }
        settings[key] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? input.valueAsNumber : input.value;
        saveSettingsDebounced();
        if (key === 'integrateQrBar' || key.startsWith('show')) onComposerChanged();
    });
}
