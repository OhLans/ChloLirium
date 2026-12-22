import { eventSource, event_types } from '../../../script.js';
import { t } from '../../i18n.js';
import { power_user } from '../../power-user.js';
import {
    chatAppearanceChanged, chatSizeControls, chatSurfaceChoices,
    messageControlRanges, messageFadeCurves,
} from '../moonlit-echoes/src/services/chat-controls.js';
import { rgbaToHex } from '../moonlit-echoes/src/utils/color.js';
import { badgeKeys, changeLook, currentValues, ownValues, scope } from './atelier-state.js';
import { button, element, labelInput } from './components.js';

// The original size, badge and avatar inputs share the same inheritance
// model as the controls created by the appearance editor.
export function addInheritance(host, key, title) {
    const keys = Array.isArray(key) ? key : [key];
    const state = element('div', 'atelier-value');
    const source = element('small', 'atelier-source');
    const clear = button('Reset ' + title, () => changeLook(Object.fromEntries(keys.map(k => [k, undefined]))), 'rotate-left');
    clear.classList.add('atelier-inherit');
    state.append(source, clear);
    host.append(state);
    function sync() {
        const { own, scope: kind } = scope();
        const overridden = keys.some(k => Object.hasOwn(own, k));
        source.hidden = kind === 'shared';
        source.textContent = overridden ? 'Custom' : 'Shared';
        clear.hidden = source.hidden ? !['width', 'shape', 'showAvatar', 'time', 'tokens', 'nums'].includes(key) || !Object.hasOwn(ownValues(), key) : !overridden;
        state.hidden = source.hidden && clear.hidden;
    }
    document.addEventListener(chatAppearanceChanged, sync);
    sync();
}

function choose(root, title, choices, getValue, setValue) {
    const row = element('div', 'chlo-appearance-choice');
    const group = element('div', 'chlo-appearance-segments');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', title);
    const controls = choices.map(([value, name]) => button(name, () => setValue(value)));
    group.append(...controls);
    row.append(element('span', '', title), group);
    root.append(row);
    const sync = () => {
        const current = getValue();
        controls.forEach((item, index) => item.setAttribute('aria-pressed', String(current === choices[index][0])));
    };
    document.addEventListener(chatAppearanceChanged, sync);
    sync();
    return row;
}

function range(root, key, title, definitions = chatSizeControls, settings = () => power_user.chat_appearance) {
    const { min, max, step = 1, suffix } = definitions[key];
    const row = element('div', 'chlo-appearance-slider');
    const input = element('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    const value = element('output', 'chlo-sizing-value');
    labelInput(input, title);
    const label = element('label', '', title);
    input.id = definitions === chatSizeControls ? 'atelier-' + key : 'atelier-badge-' + key;
    label.htmlFor = input.id;
    const state = element('div', 'atelier-value');
    addInheritance(state, badgeKeys[key] ?? key, title);
    state.append(value);
    row.append(label, state, input);
    root.append(row);
    const sync = () => {
        const current = definitions === chatSizeControls ? currentValues()[key] : settings()[key];
        input.value = String(current ?? 12);
        value.value = current === null ? t`Style default` : key === 'inputHeight' && current === 0 ? t`Auto` : `${current}${suffix}`;
        input.setAttribute('aria-valuetext', value.value);
    };
    input.addEventListener('input', () => {
        if (definitions === chatSizeControls) return changeLook({ [key]: input.valueAsNumber }, input);
        changeLook({ [badgeKeys[key]]: input.valueAsNumber }, input);
    });
    document.addEventListener(chatAppearanceChanged, sync);
    sync();
}

export function addChatSurfaceControl(reading) {
    const choice = choose(reading, 'Chat surface', [['canvas', 'Canvas'], ['cards', 'Cards'], ['air', 'Air']],
        () => currentValues().surface, value => changeLook({ surface: value }));
    choice.classList.add('chlo-appearance-surface');
    const sync = () => { choice.hidden = !chatSurfaceChoices.includes(power_user.chat_display); };
    document.addEventListener(chatAppearanceChanged, sync);
    sync();
}

export function addMessageBadgeControls(root) {
    const settings = () => {
        const current = currentValues();
        return Object.fromEntries(Object.entries(badgeKeys).map(([k, field]) => [k, current[field]]));
    };
    const update = (key, value) => changeLook({ [badgeKeys[key]]: value ?? undefined });

    const colorRow = element('div', 'chlo-appearance-choice chlo-badge-color-row');
    const colorLabel = element('label', '', t`Badge color`);
    const color = element('input');
    color.type = 'color';
    color.id = 'chlo-message-badge-color';
    colorLabel.htmlFor = color.id;
    labelInput(color, t`Badge color`);
    color.addEventListener('input', () => update('color', color.value));
    const useTheme = button(t`Use theme color`, () => update('color', null));
    colorRow.append(colorLabel, color, useTheme);
    addInheritance(colorRow, 'badgeColor', 'Badge color');
    root.append(colorRow);
    range(root, 'opacity', t`Badge opacity`, messageControlRanges, settings);

    const visibilityRow = element('label', 'checkbox_label');
    const reveal = element('input');
    reveal.type = 'checkbox';
    labelInput(reveal, t`Reveal on hover`);
    reveal.addEventListener('change', () => update('revealOnHover', reveal.checked));
    visibilityRow.append(reveal, element('span', '', t`Reveal on hover`));
    const revealRow = element('div', 'atelier-row');
    revealRow.append(visibilityRow);
    addInheritance(revealRow, 'hover', 'Reveal on hover');
    root.append(revealRow);

    const fades = element('div', 'chlo-badge-fade-settings');
    fades.append(element('p', 'chlo-appearance-note', t`Hover the sender header or focus a control to reveal it. Controls stay visible on touchscreens.`));
    range(fades, 'fadeIn', t`Fade in`, messageControlRanges, settings);
    range(fades, 'fadeOut', t`Fade out`, messageControlRanges, settings);

    const curveRow = element('div', 'chlo-appearance-choice');
    const curveLabel = element('label', '', t`Fade curve`);
    const curve = element('select');
    curve.id = 'chlo-message-fade-curve';
    curveLabel.htmlFor = curve.id;
    labelInput(curve, t`Fade curve`);
    const labels = [t`Ease`, t`Linear`, t`Ease in`, t`Ease out`, t`Ease in and out`];
    messageFadeCurves.forEach((value, i) => curve.add(new Option(labels[i], value)));
    curve.addEventListener('change', () => update('fadeCurve', curve.value));
    curveRow.append(curveLabel, curve);
    addInheritance(curveRow, 'fadeCurve', 'Fade curve');
    fades.append(curveRow);
    root.append(fades);

    const sync = () => {
        const current = settings();
        const themeColor = rgbaToHex(power_user.blur_tint_color ?? '');
        const swatch = current.color ?? (themeColor && /^#[\da-f]{6}$/i.test(themeColor) ? themeColor : '#383837');
        if (color.value !== swatch) color.value = swatch;
        useTheme.hidden = scope().scope !== 'shared';
        useTheme.disabled = current.color === null;
        reveal.checked = current.revealOnHover;
        fades.hidden = !current.revealOnHover;
        curve.value = current.fadeCurve;
    };
    document.addEventListener(chatAppearanceChanged, sync);
    eventSource.on(event_types.UI_THEME_CHANGED, sync);
    sync();
}

export function addChatWindowControls(size, composer, addChatWidth) {
    size.classList.add('chlo-appearance-sizing');
    composer.classList.add('chlo-appearance-sizing');
    const position = choose(size, 'Chat position', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']],
        () => currentValues().position, value => changeLook({ position: value }));
    addInheritance(position, 'position', 'Chat position');
    const widthRow = addChatWidth();
    if (widthRow) {
        widthRow.className = 'chlo-appearance-slider';
        const value = element('span', 'chlo-sizing-value');
        const suffix = element('span', '', '%');
        suffix.setAttribute('aria-hidden', 'true');
        value.append(widthRow.querySelector('input[type="number"]'), suffix);
        const state = element('div', 'atelier-value');
        addInheritance(state, 'width', 'Chat width');
        state.append(value);
        widthRow.append(state);
        for (const input of widthRow.querySelectorAll('input')) {
            input.addEventListener('input', event => {
                event.stopImmediatePropagation();
                if (input.type === 'number' && !input.validity.valid) return;
                if (Number.isFinite(input.valueAsNumber)) changeLook({ width: input.valueAsNumber }, input);
            }, true);
            input.addEventListener('change', event => {
                event.stopImmediatePropagation();
                input.value = currentValues().width;
            }, true);
            document.addEventListener(chatAppearanceChanged, () => { input.value = currentValues().width; });
        }
    }
    range(size, 'height', t`Chat height`);
    range(size, 'corners', t`Chat corner radius`);
    range(composer, 'inputWidth', t`Composer width`);
    range(composer, 'inputHeight', t`Composer height`);
    range(composer, 'inputCorners', t`Composer corner radius`);
    range(composer, 'inputGap', t`Composer gap`);
    const reset = button(t`Reset chat layout`, () => {
        const changes = { position: 'center', width: undefined };
        for (const [key, { fallback }] of Object.entries(chatSizeControls)) changes[key] = fallback;
        if (scope().scope !== 'shared') {
            for (const key of Object.keys(changes)) changes[key] = undefined;
        }
        changeLook(changes);
    });
    reset.title = t`Restore inherited window and composer dimensions.`;
    size.append(reset);
}
