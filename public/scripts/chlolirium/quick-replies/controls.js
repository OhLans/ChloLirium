import { t } from '../../i18n.js';
import { chooseIcon, glyph, paintIcon } from './icons.js';

export function make(tag, className = '', text = '') {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
}

export function button(text, action, className = 'chlo-settings-button') {
    const element = make('button', className, text);
    element.type = 'button';
    element.addEventListener('click', action);
    return element;
}

export function field(text, control) {
    const label = make('label', 'chlo-qr-field', text);
    if (control.tagName === 'SELECT') control.setAttribute('aria-label', text);
    label.append(control);
    return label;
}

export function box(title, value, update, multiline = false) {
    const input = make(multiline ? 'textarea' : 'input', 'text_pole');
    input.value = value ?? '';
    input.setAttribute('aria-label', title);
    input.oninput = () => update(input.value);
    return input;
}

export function dropdown(options, selected, update) {
    const select = make('select', 'text_pole');
    for (const [value, label, disabled] of options) {
        const option = new Option(label, value);
        option.disabled = !!disabled;
        select.append(option);
    }
    select.value = selected;
    select.onchange = () => update(select.value);
    return select;
}

export function toggle(label, obj, key) {
    const node = make('label', 'chlo-qr-check');
    const control = make('input');
    control.type = 'checkbox';
    control.checked = !!obj[key];
    control.onchange = () => { obj[key] = control.checked; };
    node.append(control, label);
    return node;
}

export function identity(data, name, onName) {
    const row = make('div', 'chlo-qr-identity');
    const pick = button('', async () => {
        const value = await chooseIcon(data.icon);
        if (value === null) return;
        data.icon = value;
        drawIcon();
    });
    pick.setAttribute('aria-label', t`Choose icon`);
    function drawIcon() {
        paintIcon(pick, data.icon, '+');
        pick.append(glyph('cl-icon-chevron-down'));
    }
    drawIcon();
    const label = toggle(t`Show label`, data, 'showLabel');
    label.classList.add('chlo-qr-vertical');
    row.append(field(t`Icon`, pick), field(t`Name`, box(t`Name`, name, onName)), label);
    return row;
}
