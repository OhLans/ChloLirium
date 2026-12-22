import { saveSettingsDebounced } from '../../../script.js';
import { power_user } from '../../power-user.js';
import { canvasDefaults, cleanCanvas, cleanLook, looks, scenePath } from '../moonlit-echoes/src/services/atelier.js';
import { chatAppearanceChanged } from '../moonlit-echoes/src/services/chat-controls.js';
import { changeLook, currentValues, savedPresets } from './atelier-state.js';
import { button, element, labelInput } from './components.js';

function sheet(title) {
    const dialog = element('dialog', 'chlo-art-editor atelier-sheet');
    dialog.setAttribute('aria-label', title);
    const header = element('header', 'atelier-row');
    const body = element('section', 'chlo-art-content');
    header.append(element('h2', '', title), button('Close', () => dialog.close(), 'xmark'));
    dialog.append(header, body);
    for (const type of ['pointerdown', 'mousedown', 'touchstart', 'click']) dialog.addEventListener(type, e => e.stopPropagation());
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    return { body, dialog };
}

function illustration(id) {
    const pic = element('img');
    pic.alt = '';
    if (id !== 2) pic.src = scenePath + id + '.svg';
    else pic.hidden = true;
    return pic;
}

export function addStylePreview(select) {
    const open = button('Preview chat styles', () => {
        const { body, dialog } = sheet('Choose a chat style');
        const grid = element('div', 'atelier-styles');
        for (const opt of select.options) {
            if (opt.hidden || opt.disabled) continue;
            const item = button(opt.textContent, () => {
                select.value = opt.value;
                select.dispatchEvent(new Event('change', { bubbles: true }));
                dialog.close();
            });
            item.prepend(illustration(Number(opt.value)));
            item.setAttribute('aria-pressed', String(opt.selected));
            grid.append(item);
        }
        body.append(grid);
    });
    open.classList.add('atelier-mini');
    open.setAttribute('aria-label', 'Preview chat styles');
    open.title = 'Preview chat styles';
    select.before(open);
    const sync = () => {
        if (open.dataset.style === select.value) return;
        open.dataset.style = select.value;
        open.replaceChildren(Number(select.value) === 2 ? element('span', '', 'Aa') : illustration(Number(select.value)));
    };
    document.addEventListener(chatAppearanceChanged, sync);
    sync();
}

function presetValues(raw) {
    const style = power_user.chat_display;
    if (canvasDefaults[style] && raw?.surface === 'canvas') return { ...cleanCanvas(raw, style), surface: 'canvas' };
    return cleanLook(raw, style);
}

function namePreset(source, rename = false) {
    const { body, dialog } = sheet(rename ? 'Rename preset' : source ? 'Duplicate preset' : 'Save appearance');
    const field = element('input', 'text_pole');
    labelInput(field, 'Preset name');
    field.maxLength = 40;
    field.placeholder = 'Preset name';
    field.value = source ? source.name + (rename ? '' : ' copy') : '';
    const error = element('small');
    error.setAttribute('role', 'alert');
    const save = button('Save preset', () => {
        const name = field.value.trim();
        const used = [...looks, ...savedPresets()].some(p => !(rename && p === source) && p.name.toLowerCase() === name.toLowerCase());
        if (!name || used) {
            error.textContent = used ? 'That name is taken.' : 'Enter a name.';
            return;
        }
        if (rename) source.name = name;
        else savedPresets().push({ name, values: source ? { ...source.values } : presetValues(currentValues()) });
        changed();
        dialog.close();
    });
    field.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) save.click(); };
    body.append(field, error, save);
    field.select();
}

function changed() {
    saveSettingsDebounced();
    document.dispatchEvent(new Event('chlo:presets-changed'));
}

function manage() {
    const { body, dialog } = sheet('Manage presets');
    function list() {
        body.replaceChildren();
        for (const preset of [...looks, ...savedPresets()]) {
            const row = element('div', 'atelier-row');
            row.append(element('strong', '', preset.name), button('Duplicate ' + preset.name, () => namePreset(preset), 'copy'));
            if (!looks.includes(preset)) {
                const ask = (title, apply) => {
                    const { dialog, body } = sheet(title + ' preset?');
                    body.append(element('p', '', preset.name), button(title, () => { apply(); changed(); dialog.close(); }));
                };
                row.append(button('Rename ' + preset.name, () => namePreset(preset, true), 'pen'),
                    button('Update ' + preset.name, () => ask('Update', () => {
                        preset.values = presetValues(currentValues());
                    }), 'floppy-disk'),
                    button('Delete ' + preset.name, () => ask('Delete', () => savedPresets().splice(savedPresets().indexOf(preset), 1)), 'trash'));
            }
            body.append(row);
        }
    }
    list();
    document.addEventListener('chlo:presets-changed', list);
    dialog.addEventListener('close', () => document.removeEventListener('chlo:presets-changed', list));
}

export function presetRail(root) {
    const row = element('div', 'atelier-row');
    row.append(element('strong', '', 'Appearance presets'), button('Save as', () => namePreset()), button('Manage presets', manage, 'sliders'));
    const rail = element('div', 'atelier-presets');
    const sync = () => {
        rail.replaceChildren();
        for (const preset of [...looks, ...savedPresets()]) {
            const choice = button(preset.name, () => changeLook(presetValues(preset.values)));
            // Only bundled artwork belongs on these buttons, even for imported looks.
            const sample = looks.find(look => look.values.tint === preset.values?.tint);
            const thumb = element('img');
            thumb.alt = '';
            thumb.src = scenePath + (sample?.thumbnail ?? 'bloom') + '.webp';
            choice.title = preset.name;
            choice.setAttribute('aria-label', preset.name);
            choice.prepend(thumb);
            rail.append(choice);
        }
    };
    root.append(row, rail);
    document.addEventListener('chlo:presets-changed', sync);
    sync();
    return values => {
        const items = [...looks, ...savedPresets()];
        for (const [i, node] of [...rail.children].entries()) {
            const matches = Object.entries(presetValues(items[i].values)).every(([k, v]) => typeof v === 'object'
                ? JSON.stringify(v) === JSON.stringify(values[k]) : values[k] === v);
            node.setAttribute('aria-pressed', String(matches));
        }
    };
}
