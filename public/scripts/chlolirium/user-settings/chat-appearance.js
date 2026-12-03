import { saveSettingsDebounced } from '../../../script.js';
import { t } from '../../i18n.js';
import { power_user, resetChatWidth } from '../../power-user.js';
import {
    applyChatAppearance, chatAppearanceChanged, chatSizeControls, chatSurfaceChoices, chatSurfaceForStyle,
} from '../moonlit-echoes/src/services/chat-controls.js';
import { button, element, labelInput } from './components.js';

function choose(root, title, choices, getValue, setValue) {
    const row = element('div', 'chlo-appearance-choice');
    const group = element('div', 'chlo-appearance-segments');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', title);
    const controls = choices.map(([value, name]) => button(name, () => setValue(value)));
    group.append(...controls);
    row.append(element('span', '', title), group);
    root.append(row);
    const sync = () => controls.forEach((item, index) => {
        item.setAttribute('aria-pressed', String(getValue() === choices[index][0]));
    });
    document.addEventListener(chatAppearanceChanged, sync);
    sync();
    return row;
}

function range(root, key, title) {
    const { min, max, suffix } = chatSizeControls[key];
    const row = element('label', 'chlo-appearance-slider');
    const input = element('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    const value = element('output', 'chlo-sizing-value');
    labelInput(input, title);
    row.append(element('span', '', title), value, input);
    root.append(row);
    const sync = () => {
        const current = power_user.chat_appearance[key];
        input.value = String(current ?? 12);
        value.value = current === null ? t`Style default` : key === 'inputHeight' && current === 0 ? t`Auto` : `${current}${suffix}`;
        input.setAttribute('aria-valuetext', value.value);
    };
    input.addEventListener('input', () => {
        power_user.chat_appearance[key] = input.valueAsNumber;
        saveLayout();
    });
    document.addEventListener(chatAppearanceChanged, sync);
    sync();
}

function saveLayout() {
    applyChatAppearance(power_user);
    saveSettingsDebounced();
}

export function addChatSurfaceControl(reading) {
    const choice = choose(reading, t`Chat surface`, [['canvas', t`Canvas`], ['cards', t`Cards`]],
        () => chatSurfaceForStyle(power_user.chat_appearance, power_user.chat_display),
        value => {
            power_user.chat_appearance.surface[power_user.chat_display] = value;
            saveLayout();
        });
    choice.classList.add('chlo-appearance-surface');
    const sync = () => { choice.hidden = !chatSurfaceChoices.includes(power_user.chat_display); };
    document.addEventListener(chatAppearanceChanged, sync);
    sync();
}

export function addChatWindowControls(size, composer, addChatWidth) {
    size.classList.add('chlo-appearance-sizing');
    composer.classList.add('chlo-appearance-sizing');
    choose(size, t`Chat position`, [['center', t`Center`], ['right', t`Right`]],
        () => power_user.chat_appearance.position,
        value => {
            power_user.chat_appearance.position = value;
            saveLayout();
        });
    const widthRow = addChatWidth();
    if (widthRow) {
        widthRow.className = 'chlo-appearance-slider';
        const value = element('span', 'chlo-sizing-value');
        const suffix = element('span', '', '%');
        suffix.setAttribute('aria-hidden', 'true');
        value.append(widthRow.querySelector('input[type="number"]'), suffix);
        widthRow.append(value);
    }
    range(size, 'height', t`Chat height`);
    range(size, 'corners', t`Chat corner radius`);
    range(composer, 'inputWidth', t`Composer width`);
    range(composer, 'inputHeight', t`Composer height`);
    range(composer, 'inputCorners', t`Composer corner radius`);
    range(composer, 'inputGap', t`Composer gap`);
    composer.append(element('small', 'chlo-appearance-note', t`Composer gap applies to styles without a canvas.`));
    const reset = button(t`Reset chat layout`, () => {
        power_user.chat_appearance.position = 'center';
        for (const [key, { fallback }] of Object.entries(chatSizeControls)) power_user.chat_appearance[key] = fallback;
        resetChatWidth();
        saveLayout();
    });
    reset.title = t`Center the chat and restore the theme width and default sizing.`;
    size.append(reset);
}
