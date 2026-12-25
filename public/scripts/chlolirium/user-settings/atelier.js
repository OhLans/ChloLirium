import { eventSource, event_types } from '../../../script.js';
import { power_user as prefs, setFollowDesktop } from '../../power-user.js';
import { activeStyle, phoneLayout, canvasLimits, fonts, limits } from '../moonlit-echoes/src/services/atelier.js';
import { panelFields, textColors } from '../moonlit-echoes/src/services/chat-colors.js';
import { mountReadingRibbon, chapterName } from './reading-ribbon.js';
import { addChatSurfaceControl } from './chat-appearance.js';
import { addStylePreview, personalLooks } from './atelier-library.js';
import { bindAppearance, changeLook, chatName, chooseScope, currentValues, historyAvailable, resetLook, scope, styleName, syncAppearanceControls, travel } from './atelier-state.js';
import { button, element, group, labelInput, selectRow } from './components.js';

function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
}

export function mountAtelier(root, fold) {
    mountReadingRibbon();
    const updates = [];
    const panel = element('div', 'atelier');
    root.append(panel);
    const top = element('div', 'atelier-top');
    panel.append(top);
    selectRow(top, 'chat_display', 'Chat style');
    addStylePreview(document.getElementById('chat_display'));
    const followRow = element('label', 'atelier-row');
    const followDesktop = element('input');
    followDesktop.type = 'checkbox';
    followDesktop.id = 'atelier-follow-desktop';
    followDesktop.addEventListener('change', () => setFollowDesktop(followDesktop.checked));
    followRow.append(element('span', '', 'Follow desktop style'), followDesktop);
    top.append(followRow);
    bindAppearance(() => {
        followRow.hidden = !phoneLayout.matches;
        followDesktop.checked = !prefs.chat_appearance?.phoneStyle;
    });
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
        const colorField = textColors.includes(key) || panelFields.includes(key);
        const source = colorField ? element('small', 'atelier-source') : null;
        const clear = button('Reset ' + title, () => changeLook({ [key]: undefined }), 'rotate-left');
        clear.classList.add('atelier-inherit');
        if (source) state.append(source);
        state.append(clear);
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
            else if (key === 'font' && !input.value) {
                const layer = scope();
                if (layer.canvas && layer.scope === 'style') v = '';
            }
            changeLook({ [key]: v }, type === 'range' || type === 'color' ? input : undefined);
        };
        input.addEventListener(type === 'checkbox' || type === 'select' ? 'change' : 'input', save);
        updates.push((v, own, isShared, canvas) => {
            if (type === 'color') {
                if (input.title !== v[key]) input.title = v[key];
                if (input.value !== v[key].toLowerCase()) input.value = v[key];
            }
            if (key === 'blur') {
                const max = canvas && !isShared ? 32 : limits.blur[1];
                if (Number(input.max) !== max) input.max = max;
            }
            if (type === 'checkbox') input.checked = !!v[key];
            else if (type !== 'color' && input.value !== String(v[key] ?? '')) input.value = v[key] ?? '';
            if (type === 'range' && output.value !== v[key] + unit) output.value = v[key] + unit;
            const overridden = Object.hasOwn(own, key);
            if (source) {
                const inherited = !isShared && Object.hasOwn(prefs.chat_appearance.atelier ?? {}, key);
                setText(source, v.suppressed.includes(key) ? 'Theme' : overridden ? 'Custom'
                    : inherited ? 'Shared' : Object.hasOwn(canvasLimits, key) ? 'Style'
                        : v.colorSources[key] ?? 'Theme');
            }
            clear.toggleAttribute('hidden', !overridden || (key === 'dim' && isShared));
            state.toggleAttribute('hidden', type !== 'range' && !source && clear.hidden);
        });
        return row;
    }
    const slide = (parent, key, title, unit) => field(parent, key, title, 'range', unit);
    const toggle = (parent, key, title) => field(parent, key, title, 'checkbox');
    const color = (parent, key, title) => field(parent, key, title, 'color');
    function resetColors(parent, title, keys) {
        const clear = button(title, () => changeLook(Object.fromEntries(keys.map(key => [key, undefined]))));
        parent.append(clear);
        updates.push((v, own) => clear.toggleAttribute('hidden', !keys.some(key => Object.hasOwn(own, key))));
    }

    const reducedTransparency = matchMedia('(prefers-reduced-transparency: reduce)');
    const warning = element('small', 'chlo-appearance-note');
    sections.Glass.append(warning);
    const area = group(sections.Glass, 'Reading area');
    toggle(area, 'areaOn', 'Chat area blur');
    const effect = element('div', 'atelier-stack');
    area.append(effect);
    slide(effect, 'areaBlur', 'Blur strength', ' px');
    slide(effect, 'areaSoft', 'Edge softness', ' px');
    slide(effect, 'areaSpread', 'Extra width per side', ' px');
    slide(effect, 'areaDim', 'Dim chat area');
    toggle(effect, 'areaComposer', 'Include composer');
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
    const speakerLinks = element('div', 'chlo-speaker-links');
    lettering.append(speakerLinks);
    sections.SpeakerLinks = speakerLinks;
    const paperNote = element('small', 'chlo-appearance-note', 'Using theme text in place of saved dark lettering on this background. Reset text colors to remove those overrides.');
    lettering.append(paperNote);
    color(lettering, 'ink', 'Message text');
    color(lettering, 'quoteInk', 'Dialogue');
    color(lettering, 'nameInk', 'Speaker names');
    color(lettering, 'italicInk', 'Italics');
    color(lettering, 'underlineInk', 'Underlines');
    color(lettering, 'shadowInk', 'Text shadow');
    resetColors(lettering, 'Reset text colors', textColors);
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
    const supportsFade = CSS.supports('animation-timeline: view(block 0px)') && CSS.supports('animation-range: entry-crossing 0% entry-crossing calc(100% + 12px)');
    const fade = toggle(conversation, 'fade', 'Fade bottom edge');
    fade.querySelector('input').dataset.settingAliases = 'Fade chat edges, Chat Field Gradient Blur';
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
        if (!v.showTitle) {
            delete chat.dataset.atelierTitle;
            return;
        }
        const title = activeStyle(prefs) === 2 ? chapterName(chatName()) : chatName();
        if (chat.dataset.atelierTitle !== title) chat.dataset.atelierTitle = title;
    }
    eventSource.on(event_types.CHAT_CHANGED, () => syncTitle(currentValues()));
    bindAppearance(({ values: v, own, scope: kind, canvas }) => {
        if (sections.Layout.parentElement.open) {
            if (diagram.dataset.surface !== v.surface) diagram.dataset.surface = v.surface;
            diagram.style.justifyContent = { left: 'start', right: 'end', center: 'center' }[v.position];
            column.style.width = v.width + '%';
            column.style.height = v.height + '%';
            column.style.gap = Math.round(v.spacing / 5) + 'px';
            column.lastChild.style.width = v.inputWidth + '%';
        }
        syncTitle(v);
        const style = activeStyle(prefs);
        const isShared = kind === 'shared';
        const local = canvas && !isShared;
        const novel = style === 2;
        const pair = styleName() + ' · ' + v.surface[0].toUpperCase() + v.surface.slice(1);
        for (const fold of panel.querySelectorAll('.atelier-theme-defaults')) fold.toggleAttribute('hidden', !isShared);
        const title = isShared ? 'Editing shared defaults' : 'Editing ' + pair;
        setText(target, title);
        setText(shared, isShared ? 'Back to ' + pair : 'Edit shared defaults');
        note.toggleAttribute('hidden', !isShared);
        const canReset = !isShared && Object.keys(own).length > 0;
        actions.toggleAttribute('hidden', !canReset);
        setText(reset, 'Reset ' + pair + ' to shared defaults');
        reset.toggleAttribute('hidden', !canReset);
        library.details.toggleAttribute('hidden', isShared);
        measure.toggleAttribute('hidden', !local);
        sections.Features.parentElement.toggleAttribute('hidden', !local && style !== 6);
        sections.Artwork.parentElement.toggleAttribute('hidden', novel);
        portraitNote.toggleAttribute('hidden', ![3, 6].includes(style));
        setText(bubble.firstChild, style === 7 ? 'Paragraph bubbles' : 'Message bubbles');
        bubble.toggleAttribute('hidden', !local || novel);
        page.toggleAttribute('hidden', !novel || !local);
        pageBlur.toggleAttribute('hidden', !novel || !local);
        labelSlider(measure, novel ? 'Text width' : 'Max bubble width');
        labelSlider(panelBlur, local && !novel ? 'Bubble blur' : 'Panel blur');
        labelSlider(spacing, local && novel && v.dividers ? 'Divider spacing' : 'Message spacing');
        const maxSpacing = local && novel ? 52 : limits.spacing[1];
        if (Number(spacing.lastChild.max) !== maxSpacing) spacing.lastChild.max = maxSpacing;
        padding.toggleAttribute('hidden', novel);
        stack.toggleAttribute('hidden', !local || style !== 7);
        para.toggleAttribute('hidden', !stack.hidden);
        undo.toggleAttribute('disabled', !historyAvailable(false));
        redo.toggleAttribute('disabled', !historyAvailable(true));
        area.toggleAttribute('hidden', v.surface === 'canvas');
        fade.toggleAttribute('hidden', !supportsFade || v.surface !== 'cards' || reducedTransparency.matches);
        panelBlur.toggleAttribute('hidden', style === 2);
        blurNote.toggleAttribute('hidden', panelBlur.hidden || v.surface !== 'canvas');
        effect.toggleAttribute('hidden', !v.areaOn);
        warning.toggleAttribute('hidden', !document.body.classList.contains('no-blur') && !reducedTransparency.matches);
        if (!warning.hidden) setText(warning, reducedTransparency.matches
            ? 'Your system’s reduced transparency setting disables chat blur.'
            : 'To restore chat blur, uncheck No Blur Effect in Theme & Colors → Interface effects.');
        panels.toggleAttribute('hidden', v.surface === 'air');
        setText(panels.firstChild, v.surface === 'canvas' ? 'Canvas' : 'Message panels');
        glass.toggleAttribute('hidden', !v.glass);
        wash.toggleAttribute('hidden', bubble.hidden);
        speakerFills.details.toggleAttribute('hidden', novel);
        for (const [i, role] of ['persona', 'character'].entries()) {
            const hex = v[role + 'Tint'];
            swatches[i].style.setProperty('--swatch', hex);
            const label = swatches[i].getAttribute('aria-label') + ' · ' + hex + ' · ' + v[role + 'Opacity'] + '%';
            if (swatches[i].title !== label) swatches[i].title = label;
        }
        setText(fillNote, v.opacity === 0 ? 'Raise panel opacity above zero to show message backgrounds.'
            : v.surface === 'canvas' ? 'These backgrounds sit on the page. Set their opacity to zero to show the page alone.'
                : 'Cards follow panel opacity until you set a separate value.');
        paperNote.toggleAttribute('hidden', !v.suppressed.length);
        colorDefaults.details.toggleAttribute('hidden', !isShared);
        portrait.toggleAttribute('hidden', ![3, 6].includes(style));
        height.toggleAttribute('hidden', ![3, 6].includes(style));
        follow.toggleAttribute('hidden', style !== 6);
        banner.toggleAttribute('hidden', ![4, 8].includes(style));
        avatar.toggleAttribute('hidden', [2, 3, 6].includes(style));
        options.toggleAttribute('hidden', style === 2);
        for (const update of updates) update(v, own, isShared, canvas);
    });
    sections.Layout.parentElement.addEventListener('toggle', syncAppearanceControls);
    document.addEventListener('themeSettingChanged', () => { if (!root.hidden) syncAppearanceControls(); });
    document.getElementById('fast_ui_mode')?.addEventListener('change', syncAppearanceControls);
    eventSource.on(event_types.UI_THEME_CHANGED, syncAppearanceControls);
    matchMedia('(max-width: 1000px)').addEventListener('change', syncAppearanceControls);
    reducedTransparency.addEventListener('change', syncAppearanceControls);
    return sections;
}
