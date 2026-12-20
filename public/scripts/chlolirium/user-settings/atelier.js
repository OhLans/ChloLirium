import { eventSource, event_types } from '../../../script.js';
import { power_user as prefs } from '../../power-user.js';
import { chatAppearanceChanged } from '../moonlit-echoes/src/services/chat-controls.js';
import { fonts, limits } from '../moonlit-echoes/src/services/atelier.js';
import { addChatSurfaceControl } from './chat-appearance.js';
import { addStylePreview, presetRail } from './atelier-library.js';
import { attachAtelier, changeLook, chatName, chooseScope, currentValues, historyAvailable, ownValues, resetLook, scope, styleName, travel } from './atelier-state.js';
import { button, element, group, labelInput, selectRow } from './components.js';

function setPressed(node, value) {
    node.setAttribute('aria-pressed', String(value));
}

export function mountAtelier(root) {
    attachAtelier();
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
        const name = scope().scope === 'shared' ? 'shared appearance' : 'custom appearance for ' + styleName();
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
            [input.min, input.max] = limits[key];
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
            const v = type === 'checkbox' ? input.checked : type === 'range' ? input.valueAsNumber : input.value || undefined;
            changeLook({ [key]: v }, type === 'range' || type === 'color' ? input : undefined);
        };
        input.addEventListener(type === 'checkbox' || type === 'select' ? 'change' : 'input', save);
        updates.push((v, own) => {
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
    const panels = group(sections.Glass, 'Message panels');
    toggle(panels, 'glass', 'Panel glass');
    const glass = element('div', 'atelier-stack');
    panels.append(glass);
    slide(glass, 'opacity', 'Panel opacity');
    const panelBlur = slide(glass, 'blur', 'Panel blur', ' px');
    const blurNote = element('small', 'chlo-appearance-note', 'Panel blur softens the wallpaper only behind messages. The canvas stays sharp.');
    glass.append(blurNote);
    color(glass, 'tint', 'Tint');
    const wallpaper = group(sections.Glass, 'Background effects');
    slide(wallpaper, 'dim', 'Dim scenery');
    slide(wallpaper, 'sceneBlur', 'Wallpaper blur', ' px');
    slide(wallpaper, 'wallOpacity', 'Wallpaper opacity');

    const text = group(sections.Reading, 'Message text');
    field(text, 'font', 'Font', 'select', '', Object.keys(fonts));
    slide(text, 'fontSize', 'Text size', ' px');
    slide(text, 'line', 'Line height');
    slide(text, 'para', 'Paragraph gap', ' px');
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
    slide(space, 'spacing', 'Message spacing', ' px');
    slide(space, 'pad', 'Message padding', ' px');
    const surfaceReset = button('Use inherited surface', () => changeLook({ surface: undefined }));
    panel.querySelector('.chlo-appearance-surface').after(surfaceReset);
    function syncTitle(v) {
        const chat = document.getElementById('chat');
        if (v.showTitle) chat.dataset.atelierTitle = chatName();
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
        const isShared = scope().scope === 'shared';
        setPressed(shared, isShared);
        setPressed(custom, !isShared);
        note.textContent = isShared ? 'Shared defaults for all styles. Custom values take priority.'
            : 'Only ' + styleName() + ' changes. Other settings follow Shared.';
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
        surfaceReset.hidden = isShared || !own.surface || style === 2;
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
