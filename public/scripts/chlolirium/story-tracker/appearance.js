import { saveSettingsDebounced } from '../../../script.js';
import { extension_settings } from '../../extensions.js';
import { t } from '../../i18n.js';

export const trackerSettingsKey = 'chloStoryTracker';
export const trackerEvents = new EventTarget();

const colors = {
    tint: '#262633', ink: '#f0edf3', accent: '#e7cb8f',
    spark: '#d8ae5d', grudge: '#c68e9e', sent: '#70cb91',
};
const ranges = {
    opacity: { min: 25, max: 100, fallback: 65 },
    blur: { min: 0, max: 36, fallback: 18 },
};

/** Theme files carry the palette and glass settings. The widget's layout is account state. */
export function trackerAppearanceSnapshot(values = {}, fallback = {}) {
    const snapshot = { theme: typeof values?.theme === 'boolean' ? values.theme : fallback.theme ?? true };
    for (const [key, color] of Object.entries(colors)) {
        const value = values?.[key];
        snapshot[key] = typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value.toLowerCase() : fallback[key] ?? color;
    }
    for (const [key, range] of Object.entries(ranges)) {
        const value = values?.[key];
        const number = typeof value === 'string' && value.trim() ? Number(value) : value;
        snapshot[key] = Number.isFinite(number) ? Math.min(range.max, Math.max(range.min, Math.round(number))) : fallback[key] ?? range.fallback;
    }
    return snapshot;
}

export function trackerAppearance() {
    const saved = extension_settings[trackerSettingsKey]?.appearance;
    return { ...saved, ...trackerAppearanceSnapshot(saved) };
}

export function changeTrackerAppearance(change, { save = true } = {}) {
    const current = trackerAppearance();
    if (Object.entries(change).every(([key, value]) => current[key] === value)) return;
    const settings = extension_settings[trackerSettingsKey] ??= { stories: [], appearance: {} };
    const appearance = settings.appearance ??= {};
    Object.assign(appearance, change);
    if (save) saveSettingsDebounced();
    trackerEvents.dispatchEvent(new Event('appearance'));
}

/** Both settings drawers mount the same fields and bind to the live tracker palette. */
export function mountTrackerAppearanceControls(host) {
    const palette = document.createElement('div');
    palette.className = 'chlo-tracker-colors';
    const fields = [];
    function addField(parent, type, key, title, className = '') {
        const label = document.createElement('label');
        label.className = className;
        const input = document.createElement('input');
        input.type = type;
        input.name = key;
        input.dataset.appearance = '';
        input.dataset.settingAliases = t`Story Tracker appearance`;
        if (type === 'checkbox') label.append(input, ' ', title);
        else label.append(title, input);
        parent.append(label);
        fields.push(input);
        return input;
    }

    addField(host, 'checkbox', 'theme', t`Match chat theme`, 'chlo-tracker-check');
    host.append(palette);
    for (const [key, title] of [
        ['tint', t`Glass tint`], ['ink', t`Text`], ['accent', t`Accent`],
        ['spark', t`Spark`], ['grudge', t`Grudge`], ['sent', t`Sent checkmark`],
    ]) addField(palette, 'color', key, title);
    for (const [key, title] of [['opacity', t`Opacity`], ['blur', t`Blur`]]) {
        const input = addField(host, 'range', key, title, 'chlo-tracker-field');
        input.min = String(ranges[key].min);
        input.max = String(ranges[key].max);
    }

    function refresh() {
        const appearance = trackerAppearance();
        for (const input of fields) {
            const value = appearance[input.name];
            if (input.type === 'checkbox') input.checked = value;
            else if (input.value !== String(value)) input.value = String(value);
            if (input.name === 'tint' || input.name === 'ink') input.disabled = appearance.theme;
        }
    }
    host.addEventListener('input', ({ target }) => {
        if (!fields.includes(target)) return;
        const value = target.type === 'checkbox' ? target.checked : target.type === 'range' ? target.valueAsNumber : target.value;
        changeTrackerAppearance({ [target.name]: value }, { save: false });
    });
    trackerEvents.addEventListener('appearance', refresh);
    refresh();
}
