import { eventSource, event_types } from '../../../script.js';
import { power_user as prefs } from '../../power-user.js';
import { chatAppearanceChanged } from '../moonlit-echoes/src/services/chat-controls.js';
import { bookshop, canvasLimits, fonts, limits } from '../moonlit-echoes/src/services/atelier.js';
import { mountReadingRibbon, chapterName } from './reading-ribbon.js';
import { addChatSurfaceControl } from './chat-appearance.js';
import { addStylePreview, presetRail } from './atelier-library.js';
import { attachAtelier, changeLook, chatName, chooseScope, currentValues, historyAvailable, ownValues, resetLook, scope, styleName, travel } from './atelier-state.js';
import { button, element, group, labelInput, selectRow } from './components.js';

function setPressed(node, value) {
    node.setAttribute('aria-pressed', String(value));
}

export function mountAtelier(root) {
    attachAtelier();
    mountReadingRibbon();
    const updates = [];
    const panel = element('div', 'atelier');
    root.append(panel);
    const top = element('div', 'atelier-top');
    panel.append(top);
    selectRow(top, 'chat_display', 'Chat style');
    addStylePreview(document.getElementById('chat_display'));
    addChatSurfaceControl(top);
    const syncPresets = presetRail(top);
    const tabs = element('div', 'atelier-tabs chlo-appearance-segments');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Appearance sections');
    const bar = element('div', 'atelier-row');
    const pick = element('div', 'chlo-appearance-segments');
    const shared = button('Shared', () => chooseScope('shared'));
    const custom = button('Custom', () => chooseScope('style'));
    pick.append(shared, custom);
    const undo = button('Undo appearance change', () => travel(false), 'rotate-left');
    const redo = button('Redo appearance change', () => travel(true), 'rotate-right');
    const reset = button('Reset appearance', () => {
        const name = scope().scope === 'shared' ? 'shared appearance' : 'custom appearance for ' + styleName() + (scope().canvas ? ' on Canvas' : '');
        if (window.confirm('Reset ' + name + '? Your saved presets will stay available.')) resetLook();
    }, 'arrow-rotate-left');
    const note = element('small', 'chlo-appearance-note');
    bar.append(pick, undo, redo, reset);
    panel.append(tabs, bar, note);
    const sections = {};
    for (const title of ['Glass', 'Artwork', 'Reading', 'Layout', 'Details']) {
        const section = element('div', 'atelier-pane');
        sections[title] = section;
        section.dataset.atelierTab = title;
        section.hidden = title !== 'Glass';
        panel.append(section);
        const tab = button(title, () => {
            for (const [key, pane] of Object.entries(sections)) pane.hidden = key !== title;
            for (const item of tabs.children) setPressed(item, item === tab);
            sync();
        });
        tab.dataset.atelierOpen = title;
        setPressed(tab, title === 'Glass');
        tabs.append(tab);
    }

    function field(parent, key, title, type = 'range', unit = '%', choices = []) {
        const row = element('div', type === 'range' ? 'chlo-appearance-slider' : 'atelier-row');
        const name = element('label', '', title);
        const input = element(type === 'select' ? 'select' : 'input');
        input.id = 'atelier-' + key;
        name.htmlFor = input.id;
        labelInput(input, title);
        const state = element('div', 'atelier-value');
        const output = element('output');
        const clear = button('Reset ' + title, () => changeLook({ [key]: undefined }), 'rotate-left');
        clear.classList.add('atelier-inherit');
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
            else if (key === 'font' && scope().canvas && scope().scope === 'style') v = input.value;
            changeLook({ [key]: v }, type === 'range' || type === 'color' ? input : undefined);
        };
        input.addEventListener(type === 'checkbox' || type === 'select' ? 'change' : 'input', save);
        updates.push((v, own) => {
            if (key === 'blur') input.max = scope().canvas && scope().scope === 'style' ? 32 : limits.blur[1];
            if (type === 'checkbox') input.checked = !!v[key];
            else if (input.value !== String(v[key] ?? '')) input.value = v[key] ?? '';
            if (type === 'range') output.value = v[key] + unit;
            clear.hidden = !Object.hasOwn(own, key) || (key === 'dim' && scope().scope === 'shared');
        });
        return row;
    }
    const slide = (parent, key, title, unit) => field(parent, key, title, 'range', unit);
    const toggle = (parent, key, title) => field(parent, key, title, 'checkbox');
    const color = (parent, key, title) => field(parent, key, title, 'color');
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
    const book = button('Use Bookshop settings', () => changeLook(bookshop(prefs.chat_display)));
    book.title = 'Apply the preview colors, typography, spacing and glass to this Canvas only.';
    sections.Glass.append(book);
    const panels = group(sections.Glass, 'Message panels');
    toggle(panels, 'glass', 'Panel glass');
    const glass = element('div', 'atelier-stack');
    panels.append(glass);
    slide(glass, 'opacity', 'Panel opacity');
    const panelBlur = slide(glass, 'blur', 'Panel blur', ' px');
    const pageBlur = slide(glass, 'pageBlur', 'Page blur', ' px');
    const blurNote = element('small', 'chlo-appearance-note', 'Panel blur softens the wallpaper only behind messages. The canvas stays sharp.');
    glass.append(blurNote);
    color(glass, 'tint', 'Tint');
    const palette = element('div', 'atelier-tints');
    for (const [title, tint] of Object.entries({ Espresso: '#201916', Walnut: '#2f1f18', Rosewood: '#311e21', Ink: '#13181f', Graphite: '#1e1e1e' })) {
        const swatch = button(title + ' tint', () => changeLook({ tint }));
        swatch.title = title;
        swatch.style.setProperty('--swatch', tint);
        swatch.dataset.tint = tint;
        palette.append(swatch);
    }
    glass.append(palette);
    const bubble = group(sections.Glass, 'Bubbles');
    slide(bubble, 'wash', 'Bubble tint');
    slide(bubble, 'outline', 'Outline');
    const wallpaper = group(sections.Glass, 'Background effects');
    slide(wallpaper, 'dim', 'Dim scenery');
    slide(wallpaper, 'sceneBlur', 'Wallpaper blur', ' px');
    slide(wallpaper, 'wallOpacity', 'Wallpaper opacity');

    const text = group(sections.Reading, 'Message text');
    field(text, 'font', 'Font', 'select', '', Object.keys(fonts));
    slide(text, 'fontSize', 'Text size', ' px');
    slide(text, 'line', 'Line height');
    const para = slide(text, 'para', 'Paragraph gap', ' px');
    const stack = slide(text, 'stack', 'Paragraph gap', ' px');
    color(text, 'ink', 'Text color');
    toggle(text, 'italic', 'Italicize dialogue');
    toggle(text, 'bold', 'Bold text');
    field(text, 'align', 'Alignment', 'select', '', ['left', 'center', 'justify']);
    const names = group(sections.Reading, 'Speaker names');
    toggle(names, 'showNames', 'Show names');
    field(names, 'nameFont', 'Name font', 'select', '', Object.keys(fonts));
    slide(names, 'nameSize', 'Name size', ' px');
    color(names, 'accent', 'Accent');
    const options = group(sections.Artwork, 'Framing');
    const portrait = slide(options, 'portraitWidth', 'Portrait width');
    const height = slide(options, 'portraitHeight', 'Maximum height', ' px');
    const follow = toggle(options, 'follow', 'Follow while scrolling');
    const banner = slide(options, 'bannerWidth', 'Banner width');
    const avatar = slide(options, 'avatarSize', 'Icon size', ' px');
    const page = group(sections.Details, 'Page details');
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
    sections.Layout.append(diagram);
    const space = group(sections.Layout, 'Messages');
    const measure = slide(space, 'measure', 'Max bubble width');
    const spacing = slide(space, 'spacing', 'Message spacing', ' px');
    const padding = slide(space, 'pad', 'Message padding', ' px');
    const surfaceReset = button('Use inherited surface', () => changeLook({ surface: undefined }));
    panel.querySelector('.chlo-appearance-surface').after(surfaceReset);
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
        if (!sections.Layout.hidden) {
            diagram.dataset.surface = v.surface;
            diagram.style.justifyContent = { left: 'start', right: 'end', center: 'center' }[v.position];
            column.style.width = v.width + '%';
            column.style.height = v.height + '%';
            column.style.gap = Math.round(v.spacing / 5) + 'px';
            column.lastChild.style.width = v.inputWidth + '%';
        }
        syncTitle(v);
        const style = prefs.chat_display;
        const { scope: kind, canvas, byStyle } = scope();
        const isShared = kind === 'shared';
        const local = canvas && !isShared;
        const novel = style === 2;
        setPressed(shared, isShared);
        setPressed(custom, !isShared);
        note.textContent = isShared ? 'Shared defaults for all styles. Custom values take priority.'
            : local ? styleName() + ' on Canvas only. Reset to inherit your appearance settings.'
                : 'Only ' + styleName() + ' changes. Other settings follow Shared.';
        book.hidden = palette.hidden = measure.hidden = !local;
        for (const swatch of palette.children) setPressed(swatch, swatch.dataset.tint === v.tint);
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
        portrait.hidden = height.hidden = ![3, 6].includes(style);
        follow.hidden = style !== 6;
        banner.hidden = ![4, 8].includes(style);
        avatar.hidden = [2, 3, 6].includes(style);
        options.hidden = style === 2;
        surfaceReset.hidden = isShared || !byStyle.surface || novel;
        for (const update of updates) update(v, own);
        syncPresets(v);
    }
    document.addEventListener(chatAppearanceChanged, sync);
    document.getElementById('chat_width_slider')?.addEventListener('input', () => {
        column.style.width = document.getElementById('chat_width_slider').value + '%';
    });
    document.addEventListener('themeSettingChanged', () => { if (!root.hidden) sync(); });
    document.getElementById('fast_ui_mode')?.addEventListener('change', sync);
    eventSource.on(event_types.UI_THEME_CHANGED, sync);
    matchMedia('(max-width: 1000px)').addEventListener('change', sync);
    matchMedia('(prefers-reduced-transparency: reduce)').addEventListener('change', sync);
    sync();
    return sections;
}
