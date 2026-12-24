import { t } from '../../i18n.js';
import { power_user } from '../../power-user.js';
import {
    chatSizeControls, messageControlRanges, messageFadeCurves,
} from '../moonlit-echoes/src/services/chat-controls.js';
import { activeStyle, chatSurfaceChoices } from '../moonlit-echoes/src/services/atelier.js';
import { rgbaToHex } from '../moonlit-echoes/src/utils/color.js';
import { badgeKeys, bindAppearance, changeLook, currentValues, scope } from './atelier-state.js';
import { button, element, labelInput } from './components.js';

// The original size, badge and avatar inputs share the same inheritance
// model as the controls created by the appearance editor.
export function addInheritance(host, key, title) {
    const keys = Array.isArray(key) ? key : [key];
    const state = element('div', 'atelier-value');
    const clear = button('Reset ' + title, () => changeLook(Object.fromEntries(keys.map(k => [k, undefined]))), 'rotate-left');
    clear.classList.add('atelier-inherit');
    state.append(clear);
    const select = host.querySelector(':scope > select');
    if (select) select.before(state);
    else host.append(state);
    const resetShared = ['width', 'shape', 'showAvatar', 'time', 'tokens', 'nums'].includes(key);
    bindAppearance(({ own, scope: kind }) => {
        const hidden = (kind === 'shared' && !resetShared) || !keys.some(k => Object.hasOwn(own, k));
        clear.toggleAttribute('hidden', hidden);
        state.toggleAttribute('hidden', hidden);
    });
}

function choose(root, title, key, choices) {
    const row = element('div', 'chlo-appearance-choice');
    const group = element('div', 'chlo-appearance-segments');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', title);
    const controls = choices.map(([value, name]) => button(name, () => changeLook({ [key]: value })));
    group.append(...controls);
    row.append(element('span', '', title), group);
    root.append(row);
    bindAppearance(({ values }) => {
        controls.forEach((item, index) => {
            const pressed = String(values[key] === choices[index][0]);
            if (item.getAttribute('aria-pressed') !== pressed) item.setAttribute('aria-pressed', pressed);
        });
    });
    return row;
}

function range(root, key, title, definitions = chatSizeControls) {
    const field = badgeKeys[key] ?? key;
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
    addInheritance(state, field, title);
    state.append(value);
    row.append(label, state, input);
    root.append(row);
    bindAppearance(({ values }) => {
        const current = values[field];
        if (input.valueAsNumber !== (current ?? 12)) input.value = String(current ?? 12);
        const text = current === null ? t`Style default` : key === 'inputHeight' && current === 0 ? t`Auto` : `${current}${suffix}`;
        if (value.value !== text) {
            value.value = text;
            input.setAttribute('aria-valuetext', text);
        }
    });
    input.addEventListener('input', () => changeLook({ [field]: input.valueAsNumber }, input));
}

export function addChatSurfaceControl(reading) {
    const choice = choose(reading, 'Chat surface', 'surface', [['canvas', 'Canvas'], ['cards', 'Cards'], ['air', 'Air']]);
    choice.classList.add('chlo-appearance-surface');
    bindAppearance(() => choice.toggleAttribute('hidden', !chatSurfaceChoices.includes(activeStyle(power_user))));
}

export function addMessageBadgeControls(root) {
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
    range(root, 'opacity', t`Badge opacity`, messageControlRanges);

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
    range(fades, 'fadeIn', t`Fade in`, messageControlRanges);
    range(fades, 'fadeOut', t`Fade out`, messageControlRanges);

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

    bindAppearance(({ values: current, scope: kind }) => {
        const themeColor = rgbaToHex(power_user.blur_tint_color ?? '');
        const swatch = current.badgeColor ?? (themeColor && /^#[\da-f]{6}$/i.test(themeColor) ? themeColor : '#383837');
        if (color.value !== swatch) color.value = swatch;
        useTheme.toggleAttribute('hidden', kind !== 'shared');
        useTheme.toggleAttribute('disabled', current.badgeColor === null);
        reveal.checked = current.hover;
        fades.toggleAttribute('hidden', !current.hover);
        curve.value = current.fadeCurve;
    });
}

export function addChatWindowControls(size, composer, addChatWidth) {
    size.classList.add('chlo-appearance-sizing');
    composer.classList.add('chlo-appearance-sizing');
    const position = choose(size, 'Chat position', 'position', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']]);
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
            bindAppearance(({ values }) => {
                if (input.valueAsNumber !== values.width) input.value = values.width;
            });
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
