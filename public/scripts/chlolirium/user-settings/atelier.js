import { eventSource, event_types } from '../../../script.js';
import { power_user as prefs } from '../../power-user.js';
import { chatAppearanceChanged } from '../moonlit-echoes/src/services/chat-controls.js';
import { canvasLimits, fonts, limits } from '../moonlit-echoes/src/services/atelier.js';
import { mountSpeakerStyleSettings } from '../speaker-styles/settings.js';
import { panelFields, textColors } from '../moonlit-echoes/src/services/chat-colors.js';
import { mountReadingRibbon, chapterName } from './reading-ribbon.js';
import { addChatSurfaceControl } from './chat-appearance.js';
import { addStylePreview, personalLooks } from './atelier-library.js';
import { attachAtelier, changeLook, chatName, chooseScope, currentValues, historyAvailable, ownValues, resetLook, scope, styleName, travel } from './atelier-state.js';
import { button, element, group, labelInput, selectRow } from './components.js';

export function mountAtelier(root, fold) {
    attachAtelier();
    mountReadingRibbon();
    const updates = [];
    const canvasOnly = new Set([...Object.keys(canvasLimits), 'ribbon', 'dropCap', 'dividers']);
    const panel = element('div', 'atelier');
    root.append(panel);
    const top = element('div', 'atelier-top');
    panel.append(top);
    selectRow(top, 'chat_display', 'Chat style');
    addStylePreview(document.getElementById('chat_display'));
    addChatSurfaceControl(top);
    const heading = element('div', 'atelier-row atelier-editing');
    const target = element('strong');
    target.setAttribute('aria-live', 'polite');
    const undo = button('Undo appearance change', () => travel(false), 'rotate-left');
    const redo = button('Redo appearance change', () => travel(true), 'rotate-right');
    heading.append(target, undo, redo);
    const shared = button('Edit shared defaults', () => {
        chooseScope(scope().scope === 'shared' ? 'style' : 'shared');
        target.scrollIntoView({ block: 'nearest' });
    });
    const note = element('small', 'chlo-appearance-note', 'Changes apply to all compatible styles unless you customized that setting.');
    panel.append(heading, shared, note);
    const sections = {};
    for (const [key, title] of Object.entries({
        Layout: 'Size & Spacing', Glass: 'Chat colors & glass', Artwork: 'Artwork', Reading: 'Typography',
        Background: 'Background', Details: 'Message Details', Features: 'Style Features',
    })) {
        const { body, details } = fold(panel, title, 'atelier-section');
        details.dataset.section = key;
        sections[key] = body;
    }
    const reset = button('', () => {
        if (window.confirm(reset.textContent + '? Your saved looks will stay available.')) resetLook();
    });
    reset.classList.add('atelier-reset');
    const actions = element('div', 'atelier-stack atelier-actions');
    actions.append(reset);
    panel.append(actions);
    const library = fold(panel, 'My saved looks', 'atelier-personal');
    personalLooks(library.body);

    function field(parent, key, title, type = 'range', unit = '%', choices = []) {
        const row = element('div', type === 'range' ? 'chlo-appearance-slider' : 'atelier-row');
        const name = element('label', '', title);
        const input = element(type === 'select' ? 'select' : 'input');
        input.id = 'atelier-' + key;
        name.htmlFor = input.id;
        labelInput(input, title);
        const state = element('div', 'atelier-value');
        const output = element('output');
        const source = element('small', 'atelier-source');
        const write = (value, source) => {
            if (textColors.includes(key) && speakers.color(key)) speakers.setColor(key, value);
            else changeLook({ [key]: value }, source);
        };
        const clear = button('Reset ' + title, () => write(undefined), 'rotate-left');
        clear.classList.add('atelier-inherit');
        state.append(source, clear);
        if (type !== 'select') input.type = type;
        if (type === 'range') {
            [input.min, input.max] = limits[key] ?? canvasLimits[key];
            state.append(output);
            row.append(name, state, input);
        } else {
            if (type === 'select') {
                input.add(new Option('Theme', ''));
                for (const value of choices) input.add(new Option(value[0].toUpperCase() + value.slice(1), value));
            }
            row.append(name, state, input);
        }
        parent.append(row);
        const save = () => {
            let v = input.value || undefined;
            if (type === 'checkbox') v = input.checked;
            else if (type === 'range') v = input.valueAsNumber;
            else if (key === 'font' && scope().canvas && scope().scope === 'style') v = input.value;
            write(v, type === 'range' || type === 'color' ? input : undefined);
        };
        input.addEventListener(type === 'checkbox' || type === 'select' ? 'change' : 'input', save);
        updates.push((v, own, isShared, canvas) => {
            const speaker = type === 'color' && speakers.color(key);
            if (textColors.includes(key)) {
                row.hidden = speakers.active && !speaker;
                if (row.hidden) return;
                const label = speaker ? speaker.title : title;
                if (name.textContent !== label) {
                    name.textContent = label;
                    labelInput(input, label);
                    clear.title = 'Reset ' + label;
                    clear.setAttribute('aria-label', clear.title);
                }
            }
            if (type === 'color') {
                const hex = speaker?.value ?? v[key];
                input.title = hex;
                if (input.value !== hex.toLowerCase()) input.value = hex;
                if (speaker) {
                    source.hidden = false;
                    source.textContent = speaker.source;
                    clear.hidden = clear.disabled = !speaker.custom;
                    return;
                }
                clear.disabled = false;
            }
            if (key === 'blur') input.max = canvas && !isShared ? 32 : limits.blur[1];
            if (type === 'checkbox') input.checked = !!v[key];
            else if (type !== 'color' && input.value !== String(v[key] ?? '')) input.value = v[key] ?? '';
            if (type === 'range') output.value = v[key] + unit;
            const overridden = Object.hasOwn(own, key);
            const colorField = textColors.includes(key) || panelFields.includes(key);
            const inherited = !isShared && Object.hasOwn(prefs.chat_appearance.atelier ?? {}, key);
            source.hidden = !colorField;
            source.textContent = v.suppressed.includes(key) ? 'Theme' : overridden ? 'Custom'
                : inherited ? 'Shared' : canvasOnly.has(key) ? 'Style'
                    : v.colorSources[key] ?? 'Theme';
            clear.hidden = !overridden || (key === 'dim' && isShared);
            state.hidden = type !== 'range' && source.hidden && clear.hidden;
        });
        return row;
    }
    const slide = (parent, key, title, unit) => field(parent, key, title, 'range', unit);
    const toggle = (parent, key, title) => field(parent, key, title, 'checkbox');
    const color = (parent, key, title) => field(parent, key, title, 'color');
    function resetColors(parent, title, keys) {
        const clear = button(title, () => changeLook(Object.fromEntries(keys.map(key => [key, undefined]))));
        parent.append(clear);
        updates.push((v, own) => { clear.hidden = (keys === textColors && speakers.active) || !keys.some(key => Object.hasOwn(own, key)); });
    }

    const area = group(sections.Glass, 'Reading area');
    toggle(area, 'areaOn', 'Chat area blur');
    const effect = element('div', 'atelier-stack');
    area.append(effect);
    slide(effect, 'areaBlur', 'Blur strength', ' px');
    slide(effect, 'areaSoft', 'Edge softness', ' px');
    slide(effect, 'areaSpread', 'Extra width per side', ' px');
    slide(effect, 'areaDim', 'Dim chat area');
    toggle(effect, 'areaComposer', 'Include composer');
    const warning = element('small', 'chlo-appearance-note', 'Blur is disabled by the interface or system transparency setting.');
    area.append(warning);
    const panels = group(sections.Glass, 'Message panels');
    toggle(panels, 'glass', 'Panel glass');
    const glass = element('div', 'atelier-stack');
    panels.append(glass);
    slide(glass, 'opacity', 'Panel opacity');
    const panelBlur = slide(glass, 'blur', 'Panel blur', ' px');
    const pageBlur = slide(glass, 'pageBlur', 'Page blur', ' px');
    const blurNote = element('small', 'chlo-appearance-note', 'Panel blur softens the wallpaper only behind messages. The canvas stays sharp.');
    glass.append(blurNote);
    color(glass, 'tint', 'Panel color');
    const wash = slide(glass, 'wash', 'Bubble opacity');
    const speakerFills = fold(glass, 'Message backgrounds', 'atelier-fills');
    const swatches = ['Your messages', 'Character messages'].map(title => {
        const swatch = element('span', 'chlo-appearance-swatch');
        swatch.setAttribute('aria-label', title);
        speakerFills.summary.lastElementChild.before(swatch);
        return swatch;
    });
    const fillNote = element('small', 'chlo-appearance-note');
    speakerFills.body.append(fillNote);
    for (const [role, title] of [['persona', 'Your messages'], ['character', 'Character messages']]) {
        color(speakerFills.body, role + 'Tint', title);
        const opacity = slide(speakerFills.body, role + 'Opacity', title + ' opacity');
        opacity.firstChild.textContent = 'Opacity';
    }
    resetColors(panels, 'Reset background colors and opacity', panelFields);

    const lettering = group(sections.Glass, 'Text colors');
    const speakers = mountSpeakerStyleSettings({ body: lettering, details: sections.Glass.parentElement }, sync);
    let editing;
    const paperNote = element('small', 'chlo-appearance-note', 'Using theme text in place of saved dark lettering on this background. Reset text colors to remove those overrides.');
    speakers.fields.append(paperNote);
    color(speakers.fields, 'ink', 'Message text');
    color(speakers.fields, 'quoteInk', 'Dialogue');
    color(speakers.fields, 'nameInk', 'Speaker names');
    color(speakers.fields, 'italicInk', 'Italics');
    color(speakers.fields, 'underlineInk', 'Underlines');
    color(speakers.fields, 'shadowInk', 'Text shadow');
    resetColors(speakers.fields, 'Reset text colors', textColors);
    const colorDefaults = fold(sections.Glass, 'Theme color defaults');
    sections.ColorDefaults = colorDefaults.body;
    colorDefaults.body.append(element('small', 'chlo-appearance-note', 'These values belong to the theme. Chat colors above take priority. Speaker tints blend into the card color or shade messages on Canvas.'));

    const bubble = group(sections.Features, 'Bubbles');
    slide(bubble, 'outline', 'Outline');
    const wallpaper = group(sections.Background, 'Wallpaper');
    slide(wallpaper, 'dim', 'Dim scenery');
    slide(wallpaper, 'sceneBlur', 'Wallpaper blur', ' px');
    slide(wallpaper, 'wallOpacity', 'Wallpaper opacity');

    const text = group(sections.Reading, 'Message text');
    field(text, 'font', 'Font', 'select', '', Object.keys(fonts));
    slide(text, 'fontSize', 'Text size', ' px');
    slide(text, 'line', 'Line height');
    const para = slide(text, 'para', 'Paragraph gap', ' px');
    const stack = slide(text, 'stack', 'Paragraph gap', ' px');
    toggle(text, 'italic', 'Italicize dialogue');
    toggle(text, 'bold', 'Bold text');
    field(text, 'align', 'Alignment', 'select', '', ['left', 'center', 'justify']);
    const names = group(sections.Reading, 'Speaker names');
    toggle(names, 'showNames', 'Show names');
    field(names, 'nameFont', 'Name font', 'select', '', Object.keys(fonts));
    slide(names, 'nameSize', 'Name size', ' px');
    const options = group(sections.Layout, 'Artwork size');
    const portrait = slide(options, 'portraitWidth', 'Portrait width');
    const height = slide(options, 'portraitHeight', 'Maximum height', ' px');
    const follow = toggle(sections.Features, 'follow', 'Follow while scrolling');
    const banner = slide(options, 'bannerWidth', 'Banner width');
    const avatar = slide(options, 'avatarSize', 'Icon size', ' px');
    const page = group(sections.Features, 'Page details');
    toggle(page, 'dropCap', 'Drop cap');
    toggle(page, 'dividers', 'Butterfly dividers');
    toggle(page, 'ribbon', 'Reading ribbon');
    const conversation = group(sections.Details, 'Conversation');
    toggle(conversation, 'showTitle', 'Chapter title');
    const fade = toggle(conversation, 'fade', 'Fade chat edges');
    toggle(conversation, 'marks', 'Checkpoint buttons');
    toggle(conversation, 'quick', 'Copy button');
    const diagram = element('div', 'atelier-diagram');
    diagram.setAttribute('aria-hidden', 'true');
    const column = element('div');
    column.append(element('i'), element('i'), element('i'), element('b'));
    diagram.append(column);
    sections.Layout.prepend(diagram);
    const space = group(sections.Layout, 'Messages');
    const measure = slide(space, 'measure', 'Max bubble width');
    const spacing = slide(space, 'spacing', 'Message spacing', ' px');
    const padding = slide(space, 'pad', 'Message padding', ' px');
    const portraitNote = element('small', 'chlo-appearance-note', 'Wider portraits leave less room for text and can make messages taller.');
    options.append(portraitNote);
    function labelSlider(row, name) {
        if (row.firstChild.textContent === name) return;
        row.firstChild.textContent = name;
        labelInput(row.lastChild, name);
        const clear = row.querySelector('.atelier-inherit');
        clear.title = 'Reset ' + name;
        clear.setAttribute('aria-label', clear.title);
    }
    function syncTitle(v) {
        const chat = document.getElementById('chat');
        if (v.showTitle) chat.dataset.atelierTitle = prefs.chat_display === 2 ? chapterName(chatName()) : chatName();
        else delete chat.dataset.atelierTitle;
    }
    eventSource.on(event_types.CHAT_CHANGED, () => syncTitle(currentValues()));
    function sync() {
        const v = currentValues();
        const own = ownValues();
        if (sections.Layout.parentElement.open) {
            diagram.dataset.surface = v.surface;
            diagram.style.justifyContent = { left: 'start', right: 'end', center: 'center' }[v.position];
            column.style.width = v.width + '%';
            column.style.height = v.height + '%';
            column.style.gap = Math.round(v.spacing / 5) + 'px';
            column.lastChild.style.width = v.inputWidth + '%';
        }
        syncTitle(v);
        const style = prefs.chat_display;
        const { scope: kind, canvas } = scope();
        const isShared = kind === 'shared';
        const local = canvas && !isShared;
        const novel = style === 2;
        const pair = styleName() + ' · ' + v.surface[0].toUpperCase() + v.surface.slice(1);
        if (editing !== kind + pair) {
            editing = kind + pair;
            speakers.toChat();
        }
        for (const fold of panel.querySelectorAll('.atelier-theme-defaults')) fold.hidden = !isShared;
        const title = isShared ? 'Editing shared defaults' : 'Editing ' + pair;
        if (target.textContent !== title) target.textContent = title;
        shared.textContent = isShared ? 'Back to ' + pair : 'Edit shared defaults';
        note.hidden = !isShared;
        actions.hidden = isShared || !Object.keys(own).length;
        reset.textContent = 'Reset ' + pair + ' to shared defaults';
        reset.hidden = isShared || !Object.keys(own).length;
        library.details.hidden = isShared;
        measure.hidden = !local;
        sections.Features.parentElement.hidden = !local && style !== 6;
        sections.Artwork.parentElement.hidden = novel;
        portraitNote.hidden = ![3, 6].includes(style);
        bubble.firstChild.textContent = style === 7 ? 'Paragraph bubbles' : 'Message bubbles';
        bubble.hidden = !local || novel;
        page.hidden = pageBlur.hidden = !novel || !local;
        labelSlider(measure, novel ? 'Text width' : 'Max bubble width');
        labelSlider(panelBlur, local && !novel ? 'Bubble blur' : 'Panel blur');
        labelSlider(spacing, local && novel && v.dividers ? 'Divider spacing' : 'Message spacing');
        spacing.lastChild.max = local && novel ? 52 : limits.spacing[1];
        padding.hidden = novel;
        stack.hidden = !local || style !== 7;
        para.hidden = !stack.hidden;
        undo.disabled = !historyAvailable(false);
        redo.disabled = !historyAvailable(true);
        area.hidden = fade.hidden = v.surface === 'canvas';
        panelBlur.hidden = style === 2;
        blurNote.hidden = panelBlur.hidden || v.surface !== 'canvas';
        effect.hidden = !v.areaOn;
        warning.hidden = !document.body.classList.contains('no-blur') && !matchMedia('(prefers-reduced-transparency: reduce)').matches;
        panels.hidden = v.surface === 'air';
        panels.firstChild.textContent = v.surface === 'canvas' ? 'Canvas' : 'Message panels';
        glass.hidden = !v.glass;
        wash.hidden = bubble.hidden;
        speakerFills.details.hidden = novel;
        for (const [i, role] of ['persona', 'character'].entries()) {
            const hex = v[role + 'Tint'];
            swatches[i].style.setProperty('--swatch', hex);
            swatches[i].title = swatches[i].getAttribute('aria-label') + ' · ' + hex + ' · ' + v[role + 'Opacity'] + '%';
        }
        fillNote.textContent = v.opacity === 0 ? 'Raise panel opacity above zero to show message backgrounds.'
            : v.surface === 'canvas' ? 'These backgrounds sit on the page. Set their opacity to zero to show the page alone.'
                : 'Cards follow panel opacity until you set a separate value.';
        paperNote.hidden = speakers.active || !v.suppressed.length;
        colorDefaults.details.hidden = !isShared;
        portrait.hidden = height.hidden = ![3, 6].includes(style);
        follow.hidden = style !== 6;
        banner.hidden = ![4, 8].includes(style);
        avatar.hidden = [2, 3, 6].includes(style);
        options.hidden = style === 2;
        for (const update of updates) update(v, own, isShared, canvas);
    }
    sections.Layout.parentElement.addEventListener('toggle', sync);
    document.addEventListener(chatAppearanceChanged, sync);
    document.addEventListener('themeSettingChanged', () => { if (!root.hidden) sync(); });
    document.getElementById('fast_ui_mode')?.addEventListener('change', sync);
    eventSource.on(event_types.UI_THEME_CHANGED, sync);
    matchMedia('(max-width: 1000px)').addEventListener('change', sync);
    matchMedia('(prefers-reduced-transparency: reduce)').addEventListener('change', sync);
    sync();
    return sections;
}
