import { eventSource, event_types } from '../../../script.js';
import { t } from '../../i18n.js';
import { getThemeCharacter, power_user, setCharacterTheme } from '../../power-user.js';
import { toolbarPlacementSetting } from '../chat-toolbar/placement.js';
import { mountTrackerAppearanceControls } from '../story-tracker/appearance.js';
import { mountArtControls } from './chat-art-editor.js';
import { attachAtelier, bindDisplayControls } from './atelier-state.js';
import { mountAtelier } from './atelier.js';
import { mountMobileInterface } from './mobile.js';
import { addInheritance, addChatWindowControls, addMessageBadgeControls } from './chat-appearance.js';
import { byId, button, check, element, group, icon, labelInput, move, nativeRange, selectRow } from './components.js';
import { themeDisplayName } from './theme-data.js';

export const appearancePages = [
    ['appearance-colors', 'Theme & Colors', 'Themes, navigation, notifications, and interface colors', 'palette'],
    ['appearance-interface', 'Chat Interface', 'Chat style, colors, and layout', 'comment'],
    ['speaker-styles', 'Speaker Styles', 'Character and persona names, fonts, effects, colors and CSS', 'wand-magic-sparkles'],
    ['appearance-mobile', 'Mobile Interface', 'Phone layout, artwork, and shortcuts', 'mobile-screen-button'],
    ['appearance-tracker', 'Story Tracker', 'Colors, opacity, and blur', 'clock-rotate-left'],
    ['appearance-advanced', 'Advanced Appearance', 'Menus, windows, and CSS', 'sliders'],
    ['appearance-chat', 'Chat & Text'],
    ['appearance-css', 'CSS & Snippets'],
];

function fold(root, title, className = '') {
    const details = element('details', `chlo-appearance-fold ${className}`);
    const summary = element('summary', 'chlo-appearance-summary', title);
    summary.append(icon('chevron-down'));
    const body = element('div', 'chlo-appearance-fold-body');
    details.append(summary, body);
    root.append(details);
    return { body, summary, details };
}

function swatch(color) {
    const node = element('span', 'chlo-appearance-swatch');
    node.style.setProperty('--swatch', `var(--${color})`);
    node.setAttribute('aria-hidden', 'true');
    return node;
}

export function appearancePreview() {
    const palette = element('span', 'chlo-appearance-preview');
    palette.setAttribute('aria-hidden', 'true');
    palette.append(...['customThemeColor', 'customThemeColor2'].map(swatch));
    return palette;
}

function compact(row, title = row.dataset.settingName) {
    const original = row.dataset.settingName;
    const label = row.querySelector('label');
    if (label && title) label.textContent = title;
    if (title) {
        row.dataset.settingName = title;
        const input = row.querySelector('input:not([type=number]), select, textarea');
        labelInput(input, title);
        if (input && original !== title) input.dataset.settingAliases = original;
        for (const number of row.querySelectorAll('input[type=number]')) number.setAttribute('aria-label', `${title} value`);
    }
    return row;
}

function friendlyValue(root, row, title, choices) {
    if (!row) return;
    const exact = row.querySelector('input[type=text]');
    const picker = element('select');
    picker.id = `${exact.id}-friendly`;
    const label = element('label', '', title);
    label.htmlFor = picker.id;
    labelInput(picker, title);
    picker.dataset.settingAliases = row.dataset.settingName;
    exact.dataset.settingsSearch = 'ignore';
    exact.setAttribute('aria-label', `${title} · exact CSS value`);
    for (const [name, value] of choices) picker.add(new Option(name, value));
    const custom = '__custom__';
    picker.add(new Option('Custom…', custom));

    const wrapper = element('div', 'chlo-appearance-friendly');
    const choice = element('div', 'chlo-appearance-choice');
    choice.append(label, picker);
    row.classList.add('chlo-appearance-exact');
    const editExact = button('Edit exact value', () => {
        row.hidden = false;
        editExact.hidden = true;
        exact.focus();
    });
    editExact.classList.add('chlo-appearance-exact-link');
    editExact.dataset.settingsSearch = 'ignore';
    wrapper.append(choice, editExact, row);
    root.append(wrapper);

    function sync() {
        const known = choices.some(([, value]) => value === exact.value);
        picker.value = known ? exact.value : custom;
        row.hidden = true;
        editExact.hidden = known;
    }
    picker.addEventListener('change', () => {
        if (picker.value === custom) {
            row.hidden = false;
            editExact.hidden = true;
            exact.focus();
        } else {
            exact.value = picker.value;
            exact.dispatchEvent(new Event('change', { bubbles: true }));
            sync();
        }
    });
    // Re-read from the original control after a theme has updated its editors.
    eventSource.on(event_types.UI_THEME_CHANGED, sync);
    exact.addEventListener('change', () => {
        const known = choices.some(([, value]) => value === exact.value);
        picker.value = known ? exact.value : custom;
    });
    sync();
}

function manageThemes(root) {
    const source = byId('UI-presets-block');
    const themeSelect = byId('themes');
    const importFile = byId('ui_preset_import_file');
    if (!source || !themeSelect) return;
    root.classList.add('chlo-appearance-theme-fields');
    labelInput(themeSelect, 'Theme preset');
    root.append(themeSelect);

    const characterRow = element('div', 'chlo-appearance-character-theme');
    const select = element('select');
    select.id = 'chlo-character-theme';
    const label = element('label');
    label.htmlFor = select.id;
    labelInput(select, t`Character theme`);
    characterRow.append(label, select);
    root.append(characterRow);

    root.append(element('small', 'chlo-appearance-note', t`Changes are previews until you save. Switching themes or reloading discards them.`));

    const actions = fold(root, 'Theme actions', 'chlo-appearance-actions');
    const options = [
        ['ui-preset-save-button', 'Save as new theme'],
        ['ui_preset_import_button', 'Import theme'],
        ['ui_preset_export_button', 'Export theme'],
        ['ui-preset-delete-button', 'Delete theme'],
    ];
    for (const [id, title] of options) {
        const original = byId(id);
        if (!original) continue;
        const action = button(title, () => {
            actions.details.open = false;
            original.click();
        });
        actions.body.append(action);
    }
    actions.body.append(element('small', 'chlo-appearance-note', t`Export includes shared speaker styles, avatar filenames and custom CSS.`));
    // Preserve the original actions and their handlers, including the file chooser.
    if (importFile) source.append(importFile);

    function syncCharacter() {
        const character = getThemeCharacter();
        const choice = character && power_user.character_themes[character.avatar];
        select.disabled = !character;
        label.textContent = character ? t`Theme for ${character.name}` : t`Character theme`;
        select.options[0].text = character ? t`Use active theme` : t`Open a character`;
        select.value = choice && [...select.options].some(option => option.value === choice) ? choice : '';
    }

    function syncOptions() {
        select.replaceChildren(new Option('', ''), ...[...themeSelect.options].map(option => new Option(option.text, option.value)));
        syncCharacter();
    }

    select.addEventListener('change', () => {
        const character = getThemeCharacter();
        if (character) setCharacterTheme(character.avatar, select.value);
    });
    syncOptions();
    eventSource.on(event_types.CHAT_CHANGED, syncCharacter);
    eventSource.on(event_types.UI_THEME_CHANGED, syncCharacter);
    new MutationObserver(syncOptions).observe(themeSelect, { childList: true });
}

function nativeColor(root, id, name) {
    const picker = byId(id);
    if (!picker) return;
    const row = element('div', 'chlo-appearance-native-color');
    const trigger = button(name, () => {
        const control = picker.shadowRoot?.querySelector('button');
        control?.focus({ preventScroll: true });
        control?.click();
    });
    trigger.classList.add('chlo-appearance-color-proxy');
    trigger.dataset.settingLabel = name;
    trigger.dataset.settingAliases = picker.nextElementSibling?.textContent.trim() ?? '';
    picker.setAttribute('button-width', '24px');
    picker.setAttribute('button-height', '24px');
    picker.setAttribute('popup-position', 'right');
    picker.setAttribute('aria-label', name);
    row.append(trigger, picker);
    root.append(row);
}

function colorEditor(row, title) {
    row.classList.add('chlo-appearance-color-editor');
    for (const input of row.querySelectorAll('input')) {
        input.dataset.settingsSearch = 'ignore';
        const kind = input.type === 'range' ? 'opacity' : input.type === 'color' ? 'color' : 'hex value';
        input.setAttribute('aria-label', `${title} · ${kind}`);
    }
    return row;
}

function glassBlurEditor(root, row, title) {
    if (!row) return;
    root.append(compact(row, 'Blur'));
    labelInput(row.querySelector('input[type="range"]'), `${title} · blur`);
    row.querySelector('input[type="number"]')?.setAttribute('aria-label', `${title} · blur value`);
}

function editableColor(root, row, title) {
    if (!row) return;
    const { body, summary, details } = fold(root, title, 'chlo-appearance-color');
    details.setAttribute('name', 'chlo-theme-color');
    summary.prepend(swatch(row.dataset.appearanceSetting));
    summary.dataset.settingLabel = title;
    summary.dataset.settingAliases = row.dataset.settingName;
    body.append(colorEditor(row, title));
}

function editableBackground(root, title, swatchProperty, mode, tint, blur) {
    if (!mode || !tint) return;
    const { body, summary, details } = fold(root, title, 'chlo-appearance-color');
    details.setAttribute('name', 'chlo-theme-color');
    summary.prepend(swatch(swatchProperty));
    summary.dataset.settingLabel = title;
    summary.dataset.settingAliases = `${title} background, tint, opacity${blur ? ', blur' : ''}`;
    mode.classList.add('chlo-appearance-choice');
    body.append(compact(mode, `${title} background`), colorEditor(tint, title));
    glassBlurEditor(body, blur, title);
    const picker = mode.querySelector('select');
    const sync = () => { tint.hidden = picker.value !== 'custom'; };
    picker.addEventListener('change', sync);
    eventSource.on(event_types.UI_THEME_CHANGED, sync);
    sync();
}

export function populateAppearance(pages, navRow, navigate) {
    const source = byId('chlo-theme-settings');
    const overview = pages.interface;
    const colors = pages['appearance-colors'];
    const chat = pages['appearance-chat'];
    const advanced = pages['appearance-advanced'];
    const css = pages['appearance-css'];
    const rows = new Map(Array.from(source.children, row => [row.dataset.appearanceSetting, row]));
    const take = key => {
        const row = rows.get(key);
        rows.delete(key);
        return row;
    };
    const add = (root, key, title) => {
        const row = take(key);
        if (row) root.append(compact(row, title));
    };
    const addByCategory = (root, ...categories) => {
        for (const [key, row] of rows) {
            if (categories.includes(row.dataset.appearanceCategory)) add(root, key);
        }
    };

    for (const [key, title, detail, glyph] of appearancePages) {
        if (!detail) continue;
        const row = navRow(title === 'Advanced Appearance' ? 'Advanced' : title, () => navigate(key), detail, glyph,
            key === 'appearance-colors' ? appearancePreview() : null);
        row.dataset.settingsSearch = 'ignore';
        if (key === 'appearance-colors') {
            row.classList.add('chlo-settings-category-primary');
            const subtitle = row.querySelector('small');
            const refresh = () => { subtitle.textContent = `${themeDisplayName(power_user.theme) || 'Default'} · Active theme`; };
            eventSource.on(event_types.UI_THEME_CHANGED, refresh);
            refresh();
        }
        overview.append(row);
    }

    manageThemes(group(colors, 'Active theme'));
    editableColor(colors, take('customScrollbarColor'), 'Scrollbar color');
    const accent = group(colors, 'Accents');
    editableColor(accent, take('customThemeColor'), 'Primary accent');
    editableColor(accent, take('customThemeColor2'), 'Secondary accent');
    editableColor(accent, take('Drawer-iconColor'), 'Menu icons');
    const surfaces = group(colors, 'Backgrounds');
    editableColor(surfaces, take('customBgColor1'), 'Main panels');
    editableColor(surfaces, take('customBgColor2'), 'Secondary panels');
    editableColor(surfaces, take('customTopBarColor'), 'Top bar');
    editableBackground(surfaces, 'Left rail', 'rn-surface', take('chloLeftRailBackgroundMode'), take('chloLeftRailTint'));
    editableBackground(surfaces, 'Emoji picker', 'chlo-emoji-picker-swatch', take('chloEmojiBackgroundMode'), take('chloEmojiTint'), take('chloEmojiBlur'));
    for (const [id, name] of [
        ['blur-tint', 'Menu tint'],
        ['border', 'Borders'],
    ]) nativeColor(surfaces, `${id}-color-picker`, name);
    const text = group(colors, 'Interface text');
    text.append(element('small', 'chlo-appearance-note', 'Chat inherits these colors. Customize messages in Chat Interface → Chat colors & glass.'));
    for (const [id, name] of [
        ['main-text', 'Main text'],
        ['quote', 'Quotes'],
        ['italics', 'Italics'],
        ['underline', 'Underlines'],
        ['shadow', 'Text shadow'],
    ]) nativeColor(text, `${id}-color-picker`, name);
    const background = fold(colors, 'Interface effects').body;
    nativeRange(background, 'font_scale', 'Interface text scale');
    nativeRange(background, 'blur_strength', 'Menu blur');
    const blurHelp = element('small', 'chlo-appearance-note', t`This also turns off chat blur. To keep it, leave this unchecked and set Menu blur to 0.`);
    blurHelp.id = 'chlo-blur-help';
    byId('fast_ui_mode').setAttribute('aria-describedby', blurHelp.id);
    move(background, check('fast_ui_mode'), blurHelp, check('background_thumbnails_animation'));
    const navigation = fold(colors, 'Navigation & portraits').body;
    move(navigation, check('auto_hide_navigator_buttons'), check('show_collapsed_portraits'), check('hotswapEnabled'));
    addByCategory(navigation, 'navigation');
    move(navigation, byId('chlo-identity-settings'));
    selectRow(navigation, 'aux_field', 'Group member subtitle');
    const notifications = fold(colors, 'Notifications & accessibility').body;
    selectRow(notifications, 'toastr_position', 'Notification position');
    move(notifications, ...['reduced_motion', 'play_message_sound', 'play_sound_unfocused'].map(check));

    const tracker = group(pages['appearance-tracker'], 'Appearance');
    const trackerControls = element('div', 'chlo-tracker-settings-group');
    tracker.append(trackerControls);
    mountTrackerAppearanceControls(trackerControls);

    const mobileLink = navRow('Mobile Interface', () => navigate('appearance-mobile'));
    mobileLink.dataset.settingsSearch = 'ignore';
    const { SpeakerLinks, ColorDefaults, Artwork, Reading, Background, Layout: layout, Details } = mountAtelier(chat, fold, mobileLink);
    mountMobileInterface(pages['appearance-mobile'], fold, add);
    editableColor(ColorDefaults, take('sheldBackgroundColor'), 'Chat panel');
    nativeColor(ColorDefaults, 'user-mes-blur-tint-color-picker', 'Your message tint');
    nativeColor(ColorDefaults, 'bot-mes-blur-tint-color-picker', 'Character message tint');
    nativeColor(ColorDefaults, 'chat-tint-color-picker', 'Legacy chat tint');
    function themeDefaults(section, title) {
        const { body, details } = fold(section, title, 'atelier-theme-defaults');
        details.hidden = true;
        return body;
    }
    const reading = themeDefaults(Reading, 'Theme typography');
    friendlyValue(reading, take('messageTextFontSize'), 'Message text size', [
        ['Small', '13px'], ['Medium', '15px'], ['Large', '17px'], ['Extra large', '20px'],
    ]);
    friendlyValue(reading, take('messageLineHeight'), 'Line spacing', [
        ['Tight', '1.35em'], ['Default', 'calc(var(--mainFontSize) + .5rem)'], ['Roomy', '1.7em'],
    ]);
    const paragraphs = fold(reading, 'Paragraph spacing').body;
    friendlyValue(paragraphs, take('mesParagraphSpacingTop'), 'Above paragraphs', [
        ['Tight', '0.2em'], ['Default', '0.4em'], ['Roomy', '0.8em'],
    ]);
    friendlyValue(paragraphs, take('mesParagraphSpacingBottom'), 'Below paragraphs', [
        ['Tight', '0.3em'], ['Default', '0.6em'], ['Roomy', '1em'],
    ]);
    const avatars = element('div', 'atelier-stack');
    Artwork.append(avatars);
    selectRow(avatars, 'avatar_style', 'Avatar shape');
    addInheritance(avatars.lastChild, 'shape', 'Avatar shape');
    const hide = element('div', 'atelier-row');
    move(hide, check('hideChatAvatarsEnabled'));
    addInheritance(hide, 'showAvatar', 'Avatar visibility');
    avatars.append(hide);
    mountArtControls(avatars);
    const avatarDetails = fold(Artwork, 'Avatar options').body;
    move(avatarDetails, source.querySelector(':scope > label'));
    add(avatarDetails, 'hideAvatarBorder');
    const layouts = themeDefaults(Artwork, 'Theme artwork dimensions');
    friendlyValue(layouts, take('custom-ChatAvatar'), 'Avatar size', [
        ['Small', '32px'], ['Medium', '40px'], ['Large', '56px'],
    ]);
    const messages = fold(Details, 'Message details & layout').body;
    for (const [id, key] of [['messageTimestampsEnabled', 'time'], ['mesIDDisplayEnabled', 'nums'], ['messageTokensEnabled', 'tokens']]) {
        const label = check(id);
        const row = element('div', 'atelier-row');
        row.append(label);
        messages.append(row);
        addInheritance(row, key, label.textContent.trim());
    }
    messages.append(element('h4', '', 'All styles'));
    selectRow(messages, 'media_display', 'Media style');
    move(messages, ...['waifuMode', 'expandMessageActions', 'messageTimerEnabled', 'messageModelIconEnabled', 'show_swipe_num_all_messages', 'quick_continue', 'quick_impersonate', 'show_group_chat_queue'].map(check));
    bindDisplayControls();
    addByCategory(messages, 'chat-general', 'visual-novel');
    add(messages, 'customlastInContext');
    addMessageBadgeControls(fold(Details, 'Message badges & buttons').body);
    for (const [category, title] of [
        ['chat-echo', 'Echo layout'], ['chat-whisper', 'Whisper layout'], ['chat-ripple', 'Ripple layout'],
    ]) addByCategory(fold(layouts, title).body, category);
    addByCategory(reading, 'chat-style');

    const size = group(layout, 'Chat window');
    layout.querySelector('.atelier-diagram').after(size);
    const composer = group(layout, 'Composer');
    addChatWindowControls(size, composer, () => nativeRange(size, 'chat_width_slider', 'Chat width'));
    add(composer, 'increaseDesktopInputSpacing', 'Extra desktop input spacing');
    group(layout, 'Top Info Bar · all styles').append(toolbarPlacementSetting());
    const wallpaper = themeDefaults(Background, 'Theme wallpaper defaults');
    add(wallpaper, 'customCSS-bg-opacity', 'Default wallpaper opacity');
    add(wallpaper, 'customCSS-bg-blur', 'Default wallpaper blur');
    add(ColorDefaults, 'sheldBlurStrength', 'Default chat panel blur');

    const cssLink = navRow('CSS & Snippets', () => navigate('appearance-css'), 'Custom styles and reusable rules', 'code');
    cssLink.dataset.settingsSearch = 'ignore';
    advanced.append(cssLink);
    const behavior = fold(advanced, 'Menus & windows').body;
    move(behavior, byId('movingUIModeCheckBlock')?.parentElement, byId('MovingUI-presets-block'));
    addByCategory(behavior, 'theme-extras');
    const other = fold(advanced, 'Other appearance options').body;
    other.id = 'chlo-appearance-more';
    nativeRange(other, 'shadow_width', 'Text shadow width');

    const snippets = navRow('CSS Snippets', () => navigate('snippets'), 'Create and manage reusable CSS rules', 'code');
    snippets.id = 'chlo-css-snippets-link';
    snippets.dataset.settingLabel = 'CSS Snippets';
    css.append(snippets);
    const standardCss = fold(css, 'Custom CSS').body;
    const originalEditor = byId('CustomCSS-block');
    originalEditor?.querySelector('h4 > span')?.setAttribute('hidden', '');
    standardCss.append(element('p', 'chlo-appearance-note', 'Styles for the whole interface.'));
    move(standardCss, originalEditor);
    const override = fold(css, 'Override CSS', 'chlo-appearance-override').body;
    override.append(element('p', 'chlo-appearance-note', 'Applies after the built-in appearance rules.'));
    add(override, 'rawCustomCss', 'Override CSS');
    const custom = fold(advanced, 'Additional controls');
    custom.details.hidden = true;
    const appendCustom = row => {
        if (!row.dataset.appearanceSetting) return;
        custom.details.hidden = false;
        custom.body.append(compact(row));
    };
    for (const row of rows.values()) appendCustom(row);
    source.addEventListener('chlo:appearance-control-added', event => appendCustom(event.detail));
    attachAtelier();
    return SpeakerLinks;
}
