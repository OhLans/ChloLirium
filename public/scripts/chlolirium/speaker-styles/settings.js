import { characters, eventSource, event_types, this_chid } from '../../../script.js';
import { selected_group } from '../../group-chats.js';
import { t } from '../../i18n.js';
import { user_avatar } from '../../personas.js';
import { power_user } from '../../power-user.js';
import { rgbaToHex } from '../moonlit-echoes/src/utils/color.js';
import { chatAppearanceChanged } from '../moonlit-echoes/src/services/chat-controls.js';
import { button, element, icon, labelInput } from '../user-settings/components.js';
import { effectBlur, nameSize, shadowDistance } from './model.js';
import { getSpeakerStyle, initSpeakerStyles, setSpeakerStyle } from './index.js';

function choice(parent, label, input) {
    const row = element('label', 'chlo-appearance-choice');
    row.append(element('span', '', label), input);
    labelInput(input, label);
    parent.append(row);
    return row;
}

function selectField(parent, label, options) {
    const select = element('select');
    select.replaceChildren(...options.map(([value, name]) => new Option(name, value)));
    choice(parent, label, select);
    return select;
}

function getSpeakers(role) {
    return (role === 'persona'
        ? Object.entries(power_user.personas ?? {}).map(([avatar, name]) => ({ avatar, name }))
        : characters.filter(card => card?.avatar && card.avatar !== 'none'))
        .filter(speaker => typeof speaker.name === 'string').sort((a, b) => a.name.localeCompare(b.name));
}

export function mountSpeakerStyleSettings({ body, details }) {
    initSpeakerStyles();
    body.classList.add('chlo-speaker-settings');
    let role = 'persona';
    const choices = {};
    const target = {};
    let fontFiles = [];
    let fontRequest;

    const roles = element('div', 'chlo-appearance-segments');
    roles.setAttribute('role', 'group');
    roles.setAttribute('aria-label', t`Speaker role`);
    const tabs = [
        ['persona', t`Persona`],
        ['character', t`Character`],
    ].map(([value, title]) => {
        const tab = button(title, () => {
            role = value;
            refreshTargets();
            if (source.value === 'file') void loadFonts();
        });
        roles.append(tab);
        return [value, tab];
    });
    body.append(roles);
    const speaker = selectField(body, t`Speaker`, []);
    speaker.id = 'chlo-speaker-target';

    function update(key, value) {
        setSpeakerStyle(role, target[role] ?? '', { [key]: value });
    }

    function resetButton(key, label) {
        const reset = button(t`Reset ${label}`, () => {
            update(key, undefined);
            refresh({ refreshFiles: false });
        }, 'rotate-left');
        reset.classList.add('chlo-speaker-color-reset');
        return reset;
    }

    const colorRows = [];
    const chatKeys = { textColor: '--atelier-ink', dialogueColor: '--atelier-accent', nameColor: '--atelier-name-ink' };
    function colorField(parent, key, label, themeColor, fallback) {
        const input = element('input');
        input.type = 'color';
        labelInput(input, label);
        const reset = resetButton(key, label);
        const source = element('small', 'atelier-source');
        input.addEventListener('input', () => {
            update(key, input.value);
            reset.disabled = false;
            if (chatKeys[key]) {
                source.textContent = t`Custom`;
                clearText.hidden = false;
            }
        });
        const row = element('div', 'chlo-speaker-color-row');
        const field = element('label');
        field.append(element('span', '', label), input);
        if (chatKeys[key]) field.append(source);
        row.append(field, reset);
        parent.append(row);
        colorRows.push({ key, input, reset, themeColor, fallback, source });
        return input;
    }

    colorField(body, 'textColor', t`Text color`, '--SmartThemeBodyColor');
    colorField(body, 'dialogueColor', t`Dialogue color`, '--SmartThemeQuoteColor');
    const nameColor = colorField(body, 'nameColor', t`Name color`, '--SmartThemeBodyColor');
    nameColor.addEventListener('change', () => refresh({ refreshFiles: false }));
    const clearText = button(t`Reset speaker colors`, () => {
        setSpeakerStyle(role, target[role] ?? '', { textColor: undefined, dialogueColor: undefined, nameColor: undefined });
        refresh({ refreshFiles: false });
    });
    body.append(clearText);

    function subsection(title) {
        const details = element('details', 'chlo-speaker-extra');
        const summary = element('summary', 'chlo-appearance-summary', title);
        summary.append(icon('chevron-down'));
        const fields = element('div', 'chlo-speaker-extra-body');
        details.append(summary, fields);
        body.append(details);
        return { details, fields };
    }

    const { details: nameSettings, fields: typography } = subsection(t`Name font & effects`);

    const source = selectField(typography, t`Font source`, [
        ['', t`Default`], ['theme', t`Theme font`], ['installed', t`Installed font`],
        ['file', t`Fonts folder`], ['google', t`Google Fonts`],
    ]);
    const family = element('input', 'text_pole');
    family.type = 'text';
    family.maxLength = 100;
    family.placeholder = 'Georgia';
    const familyRow = choice(typography, t`Font name`, family);
    familyRow.classList.add('chlo-speaker-font-name');
    const localFont = selectField(typography, t`Font file`, []);
    const fontHelp = element('p', 'chlo-appearance-note');
    typography.append(fontHelp);

    const sliders = [];
    function sliderField(parent, label, key, bounds, unit = 'px') {
        const slider = element('input');
        slider.type = 'range';
        slider.min = String(bounds.min);
        slider.max = String(bounds.max);
        const value = element('output', 'chlo-sizing-value');
        const row = element('label', 'chlo-appearance-slider');
        row.append(element('span', '', label), value, slider);
        const reset = resetButton(key, label);
        const group = element('div', 'chlo-speaker-slider');
        group.append(row, reset);
        parent.append(group);
        labelInput(slider, label);
        slider.addEventListener('input', () => {
            update(key, slider.valueAsNumber);
            value.value = slider.value + unit;
            reset.disabled = false;
        });
        sliders.push({ key, slider, value, reset, bounds, unit });
    }
    sliderField(typography, t`Name size`, 'nameSize', nameSize, '%');

    const effects = [];
    function effectGroup(key, label) {
        const group = element('div', 'chlo-speaker-extra-body chlo-speaker-effect');
        const select = selectField(group, label, [['', t`Default`], ['on', t`On`], ['off', t`Off`]]);
        const fields = element('div', 'chlo-speaker-extra-body');
        group.append(fields);
        typography.append(group);
        select.addEventListener('change', () => {
            update(key, select.value === '' ? undefined : select.value === 'on');
            refresh({ refreshFiles: false });
        });
        effects.push({ key, select, fields });
        return fields;
    }

    const glow = effectGroup('glow', t`Glow`);
    colorField(glow, 'glowColor', t`Glow color`, '--SmartThemeBodyColor', style => style.nameColor);
    sliderField(glow, t`Glow blur`, 'glowBlur', effectBlur);
    const shadow = effectGroup('shadow', t`Shadow`);
    colorField(shadow, 'shadowColor', t`Shadow color`, '--SmartThemeBodyColor', () => '#000000');
    sliderField(shadow, t`Shadow blur`, 'shadowBlur', effectBlur);
    sliderField(shadow, t`Shadow offset`, 'shadowDistance', shadowDistance);
    const gradient = effectGroup('gradient', t`Gradient`);
    colorField(gradient, 'gradientStart', t`Gradient start color`, '--SmartThemeBodyColor', style => style.nameColor);
    colorField(gradient, 'gradientEnd', t`Gradient end color`, '--SmartThemeQuoteColor');

    const { fields: cssBody } = subsection(t`Custom CSS`);
    cssBody.append(element('p', 'chlo-appearance-note', t`Enter CSS properties directly. Changes apply when you leave the field.`));
    const cssFields = [
        ['messageCss', t`Message CSS`, 'text-align: left;'],
        ['nameCss', t`Name CSS`, 'font-weight: 600;'],
    ].map(([key, title, placeholder]) => {
        const label = element('label', 'chlo-speaker-css', title);
        const textarea = element('textarea');
        textarea.rows = 3;
        textarea.maxLength = 12000;
        textarea.placeholder = placeholder;
        textarea.spellcheck = false;
        labelInput(textarea, title);
        label.append(textarea);
        cssBody.append(label);
        textarea.addEventListener('change', () => update(key, textarea.value));
        return { key, textarea };
    });

    function refresh({ refreshFiles = true } = {}) {
        const avatar = target[role] ?? '';
        const current = getSpeakerStyle(role, avatar);
        const effective = { ...getSpeakerStyle(role), ...current };
        const theme = getComputedStyle(document.documentElement);
        const shell = document.getElementById('sheld')?.style;
        clearText.hidden = !Object.keys(chatKeys).some(key => current[key]);
        for (const { key, input, reset, themeColor, fallback, source: origin } of colorRows) {
            const chat = chatKeys[key] && shell?.getPropertyValue(chatKeys[key]);
            if (chatKeys[key]) origin.textContent = current[key] ? t`Custom` : effective[key] ? t`Role` : chat ? t`Chat` : t`Theme`;
            const hex = chat || rgbaToHex(theme.getPropertyValue(themeColor).trim())?.slice(0, 7);
            input.value = effective[key] ?? fallback?.(effective) ?? (/^#[\da-f]{6}$/i.test(hex) ? hex : '#ffffff');
            reset.disabled = !current[key];
        }
        source.value = current.fontSource ?? '';
        source.options[0].text = avatar ? t`Use role default` : t`Use theme font`;
        source.options[1].hidden = !avatar && source.value !== 'theme';
        familyRow.hidden = !['installed', 'google'].includes(source.value);
        family.placeholder = source.value === 'google' ? 'Cormorant Garamond' : 'Georgia';
        if (document.activeElement !== family) family.value = current.fontFamily ?? '';
        localFont.parentElement.hidden = source.value !== 'file';
        fontHelp.hidden = source.value !== 'file';
        if (refreshFiles) showFontFiles(current.fontFile);
        for (const { key, select, fields } of effects) {
            select.value = current[key] === undefined ? '' : current[key] ? 'on' : 'off';
            select.options[0].text = avatar ? t`Use role default` : t`Default`;
            fields.hidden = effective[key] !== true;
        }
        for (const { key, slider, value, reset, bounds, unit } of sliders) {
            slider.value = String(effective[key] ?? bounds.defaultValue);
            value.value = slider.value + unit;
            reset.disabled = current[key] === undefined;
        }
        for (const { key, textarea } of cssFields) {
            if (document.activeElement !== textarea) textarea.value = current[key] ?? '';
        }
    }

    function refreshTargets() {
        for (const [value, tab] of tabs) tab.setAttribute('aria-pressed', String(role === value));
        const speakers = getSpeakers(role);
        const counts = new Map();
        for (const { name } of speakers) counts.set(name, (counts.get(name) ?? 0) + 1);
        const active = role === 'persona' ? user_avatar : selected_group ? '' : characters[this_chid]?.avatar;
        const selected = choices[role] ?? active;
        target[role] = speakers.some(item => item.avatar === selected) ? selected : '';
        speaker.replaceChildren(new Option(role === 'persona' ? t`All personas` : t`All characters`, ''),
            ...speakers.map(({ avatar, name }) => new Option(counts.get(name) > 1 ? `${name} (${avatar})` : name, avatar)));
        speaker.value = target[role];
        refresh();
    }

    function showFontFiles(selected) {
        const options = [new Option(t`Choose a font file`, ''), ...fontFiles.map(file => new Option(file, file))];
        if (selected && !fontFiles.includes(selected)) options.push(new Option(selected, selected));
        localFont.replaceChildren(...options);
        localFont.value = selected ?? '';
        fontHelp.textContent = t`Add .woff2, .woff, .ttf, or .otf files to data/<profile>/fonts.`;
    }

    async function loadFonts() {
        fontRequest ??= fetch('/api/chat-fonts', { cache: 'no-cache' })
            .then(response => {
                if (!response.ok) throw new Error('Font folder could not be read.');
                return response.json();
            })
            .finally(() => { fontRequest = undefined; });
        try {
            fontFiles = await fontRequest;
            showFontFiles(getSpeakerStyle(role, target[role]).fontFile);
        } catch {
            fontHelp.textContent = t`Couldn’t open the fonts folder. Reopen the style settings to try again.`;
        }
    }

    speaker.addEventListener('change', () => {
        choices[role] = target[role] = speaker.value;
        refresh();
        if (source.value === 'file') void loadFonts();
    });
    source.addEventListener('change', () => {
        update('fontSource', source.value);
        refresh();
        if (source.value === 'file') void loadFonts();
    });
    family.addEventListener('change', () => update('fontFamily', family.value));
    localFont.addEventListener('change', () => update('fontFile', localFont.value));
    details.addEventListener('toggle', () => {
        if (!details.open) return;
        refreshTargets();
        if (source.value === 'file') void loadFonts();
    });
    nameSettings.addEventListener('toggle', () => {
        if (nameSettings.open && source.value === 'file') void loadFonts();
    });
    window.addEventListener('focus', () => {
        if (source.value === 'file' && localFont.getClientRects().length) void loadFonts();
    });
    for (const event of [
        event_types.CHAT_CHANGED, event_types.PERSONA_CHANGED, event_types.PERSONA_CREATED,
        event_types.PERSONA_RENAMED, event_types.PERSONA_DELETED, event_types.CHARACTER_PAGE_LOADED,
    ]) eventSource.on(event, () => {
        if (details.open && details.getClientRects().length) refreshTargets();
    });
    eventSource.on(event_types.CHARACTER_RENAMED, (before, after) => {
        if (target.character === before) target.character = after;
        if (choices.character === before) choices.character = after;
    });
    document.addEventListener(chatAppearanceChanged, () => {
        if (details.open) refresh({ refreshFiles: false });
    });
    eventSource.on(event_types.UI_THEME_CHANGED, () => {
        if (details.open) refresh();
    });
    refresh();
}
