import { saveSettingsDebounced } from '../../../script.js';
import { getStringHash } from '../../../shared/string-hash.js';
import { accountStorage } from '../../util/AccountStorage.js';
import { getAppliedThemeName, power_user, saveTheme } from '../../power-user.js';
import { getChatCompletionPreset, oai_settings, openai_setting_names, openai_settings, saveChatCompletionPromptPreset } from '../../openai.js';
import { getSpeakerStyle, setSpeakerStyle } from '../speaker-styles/index.js';
import { applyChatAppearance } from '../moonlit-echoes/src/services/chat-controls.js';
import { getSettings } from '../moonlit-echoes/src/services/settings-service.js';
import { namedBook } from './lorebook-plan.js';

const digest = value => getStringHash(JSON.stringify(value));
const widthKey = 'damon-lore-width';
export function restorePanelWidth() {
    const width = Number(accountStorage.getItem(widthKey));
    if (width >= 380 && width <= 900) document.documentElement.style.setProperty('--chlo-lore-width', width + 'px');
}

export function appearance() {
    const { nameSize = 100, glow = false } = getSpeakerStyle('character');
    return { position: power_user.chat_appearance.position, nameSize, glow,
        scanDepth: Number(document.getElementById('world_info_depth')?.value || 0),
        loreBudget: Number(document.getElementById('world_info_budget')?.value || 0),
        accent: getSettings()?.customThemeColor ?? '', theme: getAppliedThemeName(), loreWidth: Number(accountStorage.getItem(widthKey)) || null };
}

export function reviewAppearance(patch) {
    const before = appearance();
    const allowed = {
        scanDepth: v => Number.isInteger(v) && v >= 0 && v <= 1000,
        loreBudget: v => Number.isInteger(v) && v >= 1 && v <= 100,
        accent: v => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v) && !!getSettings(),
        nameSize: v => Number.isInteger(v) && v >= 70 && v <= 200,
        glow: v => typeof v === 'boolean', position: v => ['right', 'center'].includes(v),
        loreWidth: v => Number.isInteger(v) && v >= 380 && v <= 900,
        saveTheme: v => v === true && !!before.theme,
    };
    if (!Object.keys(patch).length || Object.entries(patch).some(([k, v]) => !Object.hasOwn(allowed, k) || !allowed[k](v))) throw new Error('Unsupported appearance value.');
    return { tool: 'appearance', title: 'Interface defaults' + (patch.saveTheme ? ' · overwrite theme ' + before.theme : ''), before, patch };
}

export async function applyAppearance({ before, patch }) {
    if (digest(reviewAppearance(patch).before) !== digest(before)) throw new Error('Your theme changed. Request a new review.');
    const { position, nameSize, glow, accent, loreWidth } = patch;
    if (accent) {
        const { applyThemeSetting } = await import('../moonlit-echoes/index.js');
        const { updateSettingsUI } = await import('../moonlit-echoes/src/ui/settings-factory.js');
        const color = 'rgba(' + accent.slice(1).match(/../g).map(s => parseInt(s, 16)).join(', ') + ', 1)';
        getSettings().customThemeColor = color;
        applyThemeSetting('customThemeColor', color);
        updateSettingsUI(new Set(['customThemeColor']));
    }
    for (const [k, id] of [['scanDepth', 'world_info_depth'], ['loreBudget', 'world_info_budget']]) {
        if (!Object.hasOwn(patch, k)) continue;
        const field = document.getElementById(id);
        field.value = String(patch[k]);
        field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (position) {
        power_user.chat_appearance.position = position;
        applyChatAppearance(power_user);
    }
    if (nameSize || glow !== undefined) setSpeakerStyle('character', '', { ...(nameSize && { nameSize }), ...(glow !== undefined && { glow }) });
    if (loreWidth) {
        accountStorage.setItem(widthKey, String(loreWidth));
        restorePanelWidth();
    }
    saveSettingsDebounced();
    if (patch.saveTheme) await saveTheme(before.theme, undefined, { select: false });
}

const ranges = { temp_openai: [0, 2], top_p_openai: [0, 1], freq_pen_openai: [-2, 2], pres_pen_openai: [-2, 2] };
const current = () => oai_settings.preset_settings_openai;
const preset = name => name === current() ? getChatCompletionPreset() : openai_settings[openai_setting_names[name]];
export function presetContext(question) {
    const names = Object.keys(openai_setting_names ?? {}).filter(n => n === current() || namedBook(question, n));
    if (names.length > 4) throw new Error('Name up to four presets to compare.');
    return { active: current(), presets: names.map(name => {
        const data = preset(name);
        return { name, order: data.prompt_order, blocks: (data.prompts ?? []).map(({ identifier, name, content, role, injection_depth, marker }) =>
            ({ identifier, name, content, role, injection_depth, marker })) };
    }), parameters: Object.fromEntries(Object.keys(ranges).map(k => [k, oai_settings[k]])) };
}

// Only copy prompt text and ordering. Never change a roleplay connection.
export function presetReview(patch, context) {
    const invalid = () => { throw new Error('Check the named preset, prompt block, order or parameter.'); };
    const { name = current(), blocks = [], parameters = {} } = patch;
    if (!context.presets.some(p => p.name === name) || !Array.isArray(blocks) || (!blocks.length && !Object.keys(parameters).length)) invalid();
    const next = structuredClone(preset(name));
    const diff = [];
    for (const edit of blocks) {
        const { identifier, content, from, enabled, index, depth } = edit;
        let block = next.prompts.find(p => p.identifier === identifier);
        if (!identifier || block?.marker || typeof identifier !== 'string') invalid();
        if (from) {
            const source = context.presets.find(p => p.name === from)?.blocks.find(b => b.identifier === (edit.sourceId || identifier));
            if (!source?.content || source.marker || from === name) invalid();
            if (!block) {
                if (identifier !== source.identifier) invalid();
                block = { identifier, name: source.name, role: source.role, content: '', system_prompt: false, injection_position: 0 };
                next.prompts.push(block);
                for (const group of next.prompt_order) group.order.push({ identifier, enabled: false });
                diff.push(['New disabled block', identifier]);
            }
            diff.push([block.name, block.content, source.content]);
            block.content = source.content;
        } else if (!block) invalid();
        if (content !== undefined) {
            if (from || typeof content !== 'string' || !content.trim() || content.length > 24000) invalid();
            diff.push([block.name, block.content, content]);
            block.content = content;
        }
        if (depth !== undefined) {
            if (!Number.isInteger(depth) || depth < 0 || depth > 1000) invalid();
            diff.push([block.name + ' · depth', block.injection_depth, depth]);
            block.injection_depth = depth;
        }
        if (enabled !== undefined || index !== undefined) {
            const groups = next.prompt_order.filter(group => edit.character_id === undefined || group.character_id === edit.character_id);
            if (groups.length !== 1) invalid();
            const order = groups[0].order;
            const old = order.findIndex(p => p.identifier === identifier);
            if (old < 0) invalid();
            if (enabled !== undefined) {
                if (typeof enabled !== 'boolean') invalid();
                diff.push([block.name + ' · enabled', order[old].enabled, enabled]);
                order[old].enabled = enabled;
            }
            if (index !== undefined) {
                if (!Number.isInteger(index) || index < 0 || index >= order.length) invalid();
                diff.push([block.name + ' · position', old, index]);
                order.splice(index, 0, ...order.splice(old, 1));
            }
        }
    }
    for (const [k, v] of Object.entries(parameters)) {
        if (!Object.hasOwn(ranges, k) || !Number.isFinite(v) || v < ranges[k][0] || v > ranges[k][1]) invalid();
        diff.push(['Global · ' + k, context.parameters[k], v]);
    }
    if (!diff.length) invalid();
    return { next, review: { tool: 'preset', title: blocks.length ? 'Save preset · ' + name : 'Global generation parameters',
        patch: { name, blocks, parameters }, diff, digest: digest(context) } };
}

export async function applyPreset(proposal, question) {
    const context = presetContext(question);
    const { next, review } = presetReview(proposal.patch, context);
    if (digest(review) !== digest(proposal)) throw new Error('The active settings changed. Review the preset again.');
    const { name, blocks, parameters } = review.patch;
    if (blocks.length) await saveChatCompletionPromptPreset(name, next, { apply: name === current() });
    for (const [key, value] of Object.entries(parameters)) {
        oai_settings[key] = value;
        const slider = document.getElementById(key);
        if (slider) {
            slider.value = String(value);
            slider.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }
    saveSettingsDebounced();
}
