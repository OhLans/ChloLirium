import { characters, eventSource, event_types, this_chid } from '../../../script.js';
import { getGroupMembers, selected_group } from '../../group-chats.js';
import { t } from '../../i18n.js';
import { user_avatar } from '../../personas.js';
import { getAppliedThemeName, power_user } from '../../power-user.js';
import { rgbaToHex } from '../moonlit-echoes/src/utils/color.js';
import { chatAppearanceChanged } from '../moonlit-echoes/src/services/chat-controls.js';
import { button, element, group, icon, labelInput } from '../user-settings/components.js';
import { themeDisplayName } from '../user-settings/theme-data.js';
import { effectBlur, nameSize, shadowDistance } from './model.js';
import { getSpeakerStyle, initSpeakerStyles, setSpeakerStyle, useSharedSpeaker } from './index.js';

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
    // An unbound avatar can still have an override. Its shortcut must never
    // fall through to editing every persona.
    const speakers = role === 'persona'
        ? Object.entries({ ...(user_avatar && { [user_avatar]: user_avatar }), ...power_user.personas })
            .map(([avatar, name]) => ({ avatar, name: name || avatar }))
        : characters.filter(card => card?.avatar && card.avatar !== 'none');
    return speakers.filter(speaker => typeof speaker.name === 'string').sort((a, b) => a.name.localeCompare(b.name));
}

// Speaker settings belong to an avatar or a role. Chat colors are read only
// to show what an inherited swatch will look like after a reset.
const chatKeys = { textColor: 'ink', dialogueColor: 'quoteInk', nameColor: 'nameInk' };

export function mountSpeakerStyleSettings(page, linksHost, openSpeaker, readChat) {
    initSpeakerStyles();
    page.classList.add('chlo-speaker-settings');
    let role = 'character';
    const choices = {};
    const target = {};
    let fontFiles = [];
    let fontRequest;

    const roles = element('div', 'chlo-appearance-segments');
    roles.setAttribute('role', 'group');
    roles.setAttribute('aria-label', t`Speaker type`);
    const labels = { textColor: t`Text color`, dialogueColor: t`Dialogue color`, nameColor: t`Name color` };
    const tabs = [
        ['character', t`Character`], ['persona', t`Persona`],
    ].map(([value, title]) => {
        const tab = button(title, () => selectTarget(value));
        tab.dataset.speakerRole = value;
        tab.dataset.settingAliases = value === 'character'
            ? t`Character styles Character name Character color Character font Character CSS`
            : t`Persona styles Persona name Persona color Persona font Persona CSS`;
        roles.append(tab);
        return [value, tab];
    });
    const exceptions = element('div', 'chlo-speaker-exceptions');
    linksHost.append(exceptions);
    page.append(roles);
    const body = element('div', 'chlo-speaker-selection');
    page.append(body);
    const speaker = selectField(body, t`Speaker`, []);
    speaker.id = 'chlo-speaker-target';
    const note = element('small', 'chlo-appearance-note');
    let scope = 'shared';
    let editingTheme;
    const scopes = element('div', 'chlo-appearance-segments');
    scopes.setAttribute('role', 'group');
    scopes.setAttribute('aria-label', t`Edit speaker styles for`);
    const sharedTab = button(t`Shared`, () => chooseScope('shared'));
    const themeTab = button(t`This theme`, () => chooseScope('theme'));
    scopes.append(sharedTab, themeTab);
    const actions = element('div', 'chlo-speaker-actions');
    const promote = button(t`Make shared`, () => inherit(true));
    promote.title = t`Use these changes across themes when you save`;
    const reset = button(t`Reset to shared`, () => inherit(false));
    reset.title = t`Remove this theme’s overrides for the selected speaker`;
    actions.append(promote, reset);
    body.append(scopes, note, actions);

    function inherit(promote) {
        useSharedSpeaker(role, target[role] ?? '', promote);
        chooseScope('shared');
    }

    function chooseScope(value) {
        scope = value;
        refresh();
        if (source.value === 'file') void loadFonts();
    }

    function hasOverrides() {
        return Object.keys(getSpeakerStyle(role, target[role], 'theme')).length > 0;
    }

    function refreshScope() {
        const overrides = hasOverrides();
        sharedTab.setAttribute('aria-pressed', String(scope === 'shared'));
        themeTab.setAttribute('aria-pressed', String(scope === 'theme'));
        actions.hidden = scope !== 'theme' || !overrides;
        const name = themeDisplayName(getAppliedThemeName()) || t`this theme`;
        note.textContent = scope === 'theme' ? t`Only changed settings override Shared in ${name}.`
            : overrides ? t`${name} overrides some shared settings. Save to update other themes too.`
                : t`Save to use these settings across themes.`;
    }

    const fields = group(page, t`Colors`);

    function selectTarget(value = role, avatar) {
        role = value;
        if (avatar !== undefined) choices[role] = avatar;
        refreshTargets();
        if (source.value === 'file') void loadFonts();
    }

    function showExceptions() {
        const links = [];
        function add(kind, avatar, title) {
            const style = getSpeakerStyle(kind, avatar);
            const colors = Object.keys(labels).filter(key => style[key]);
            const names = colors.map(key => labels[key]);
            if (style.gradient) names.push(t`Name gradient`);
            if (style.messageCss || style.nameCss) names.push(t`Custom CSS`);
            if (!names.length) return;
            const link = button('', () => openSpeaker(kind, avatar));
            link.dataset.settingsSearch = 'ignore';
            link.append(element('span', '', title), element('small', '', names.join(', ')));
            for (const key of colors) {
                const dot = element('i', 'chlo-appearance-swatch');
                dot.style.setProperty('--swatch', style[key]);
                dot.title = labels[key] + ' · ' + style[key];
                link.append(dot);
            }
            link.append(icon('chevron-right'));
            links.push(link);
        }
        if (user_avatar) add('persona', user_avatar, power_user.personas?.[user_avatar] || user_avatar);
        for (const card of selected_group ? getGroupMembers() : [characters[this_chid]]) {
            if (card?.avatar) add('character', card.avatar, card.name);
        }
        add('persona', '', t`All personas`);
        add('character', '', t`All characters`);
        exceptions.hidden = !links.length;
        exceptions.replaceChildren(...(links.length ? [element('small', 'chlo-appearance-note', t`Speaker overrides`), ...links] : []));
    }

    function update(key, value) {
        setSpeakerStyle(role, target[role] ?? '', { [key]: value }, scope);
        refreshScope();
    }

    function resetButton(key, label) {
        const reset = button(t`Reset ${label}`, () => {
            update(key, undefined);
            refresh({ refreshFiles: false });
        }, 'rotate-left');
        reset.dataset.settingsSearch = 'ignore';
        reset.classList.add('chlo-speaker-color-reset');
        return reset;
    }

    const colorRows = [];
    function colorField(parent, key, label, themeColor, fallback) {
        const input = element('input');
        input.type = 'color';
        labelInput(input, label);
        const reset = resetButton(key, label);
        input.addEventListener('input', () => {
            update(key, input.value);
            refresh({ refreshFiles: false });
        });
        const row = element('div', 'chlo-speaker-color-row');
        const field = element('label');
        const origin = element('small', 'chlo-speaker-source');
        field.append(element('span', '', label), origin, input);
        row.append(field, reset);
        parent.append(row);
        colorRows.push({ key, input, reset, origin, themeColor, fallback });
    }

    for (const [key, title] of Object.entries(labels)) {
        colorField(fields, key, title);
    }
    const clearText = button(t`Reset speaker colors`, () => {
        setSpeakerStyle(role, target[role] ?? '', { textColor: undefined, dialogueColor: undefined, nameColor: undefined }, scope);
        refresh({ refreshFiles: false });
    });
    clearText.dataset.settingsSearch = 'ignore';
    fields.append(clearText);

    const nameSettings = element('details', 'chlo-appearance-fold');
    nameSettings.open = true;
    const summary = element('summary', 'chlo-appearance-summary', t`Name font & effects`);
    summary.append(icon('chevron-down'));
    const typography = element('div', 'chlo-appearance-fold-body');
    nameSettings.append(summary, typography);
    page.append(nameSettings);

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

    const cssBody = group(page, t`Custom CSS`);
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
        textarea.dataset.settingAliases = t`Speaker CSS Custom CSS`;
        label.append(textarea);
        cssBody.append(label);
        textarea.addEventListener('change', () => update(key, textarea.value));
        return { key, textarea, placeholder };
    });

    function refresh({ refreshFiles = true } = {}) {
        const avatar = target[role] ?? '';
        const current = getSpeakerStyle(role, avatar, scope);
        const shared = getSpeakerStyle(role, avatar, 'shared');
        const shown = scope === 'shared' ? 'shared' : 'effective';
        const effective = { ...getSpeakerStyle(role, '', shown), ...getSpeakerStyle(role, avatar, shown) };
        const theme = getComputedStyle(document.documentElement);
        refreshScope();
        clearText.hidden = !Object.keys(chatKeys).some(key => current[key]);
        const chat = readChat();
        for (const { key, input, reset, origin, themeColor, fallback } of colorRows) {
            const chatKey = chatKeys[key];
            const hex = chatKey ? chat[chatKey] : rgbaToHex(theme.getPropertyValue(themeColor).trim())?.slice(0, 7);
            const color = effective[key] ?? fallback?.(effective) ?? (/^#[\da-f]{6}$/i.test(hex) ? hex : '#ffffff');
            if (input.value !== color.toLowerCase()) input.value = color;
            input.title = color;
            origin.hidden = !chatKey || !!current[key];
            origin.textContent = scope === 'theme' && shared[key] ? t`Shared`
                : effective[key] ? (role === 'persona' ? t`All personas` : t`All characters`) : t`Chat`;
            reset.hidden = !current[key];
        }
        source.value = current.fontSource ?? '';
        source.options[0].text = scope === 'theme' ? t`Use shared` : avatar ? t`Use role default` : t`Use theme font`;
        source.options[1].hidden = scope === 'shared' && !avatar && source.value !== 'theme';
        familyRow.hidden = !['installed', 'google'].includes(source.value);
        family.placeholder = effective.fontFamily ?? (source.value === 'google' ? 'Cormorant Garamond' : 'Georgia');
        if (document.activeElement !== family) family.value = current.fontFamily ?? '';
        localFont.parentElement.hidden = source.value !== 'file';
        fontHelp.hidden = source.value !== 'file';
        if (refreshFiles) showFontFiles(effective.fontFile);
        for (const { key, select, fields } of effects) {
            select.value = current[key] === undefined ? '' : current[key] ? 'on' : 'off';
            select.options[0].text = scope === 'theme' ? t`Use shared` : avatar ? t`Use role default` : t`Default`;
            fields.hidden = effective[key] !== true;
        }
        for (const { key, slider, value, reset, bounds, unit } of sliders) {
            slider.value = String(effective[key] ?? bounds.defaultValue);
            value.value = slider.value + unit;
            reset.disabled = current[key] === undefined;
        }
        for (const { key, textarea, placeholder } of cssFields) {
            textarea.placeholder = scope === 'theme' && shared[key] ? shared[key] : placeholder;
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
        editingTheme = getAppliedThemeName();
        scope = hasOverrides() ? 'theme' : 'shared';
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
            showFontFiles(getSpeakerStyle(role, target[role], scope === 'shared' ? 'shared' : 'effective').fontFile);
        } catch {
            fontHelp.textContent = t`Couldn’t open the fonts folder. Reopen the style settings to try again.`;
        }
    }

    speaker.addEventListener('change', () => {
        selectTarget(role, speaker.value);
    });
    source.addEventListener('change', () => {
        // Returning to the inherited font must also release any chosen
        // family or file, or it can still replace the inherited face.
        if (source.value) update('fontSource', source.value);
        else setSpeakerStyle(role, target[role] ?? '', { fontSource: undefined, fontFamily: undefined, fontFile: undefined }, scope);
        refresh();
        if (source.value === 'file') void loadFonts();
    });
    family.addEventListener('change', () => update('fontFamily', family.value));
    localFont.addEventListener('change', () => update('fontFile', localFont.value));
    const glass = linksHost.closest('details');
    glass.addEventListener('toggle', () => {
        if (glass.open) showExceptions();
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
        if (event === event_types.CHAT_CHANGED || event === event_types.PERSONA_CHANGED) delete choices.persona;
        if (event === event_types.CHAT_CHANGED) delete choices.character;
        if (!page.hidden) selectTarget();
        if (glass.open) showExceptions();
    });
    eventSource.on(event_types.CHARACTER_RENAMED, (before, after) => {
        if (target.character === before) target.character = after;
        if (choices.character === before) choices.character = after;
    });
    document.addEventListener(chatAppearanceChanged, () => {
        if (!page.hidden) refresh({ refreshFiles: false });
    });
    eventSource.on(event_types.UI_THEME_CHANGED, () => {
        if (!page.hidden) {
            if (editingTheme === getAppliedThemeName()) refresh();
            else selectTarget();
        }
        if (glass.open) showExceptions();
    });
    // Keep unavailable effect and font fields out of search before the editor first opens.
    refresh({ refreshFiles: false });
    return { open: selectTarget, refreshLinks: showExceptions };
}
