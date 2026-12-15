import { t } from '../../i18n.js';
import { getSortableDelay } from '../../utils.js';
import { box, button, dropdown, field, identity, make, toggle } from './controls.js';
import { replyName } from './deletion.js';
import { glyph } from './icons.js';

function disclosure(icon, title) {
    const details = make('details', 'chlo-qr-disclosure');
    const summary = make('summary');
    summary.append(glyph('cl-icon-' + icon), title, glyph('cl-icon-chevron-right'));
    details.append(summary);
    return details;
}

function assignments(draft, scopes) {
    const active = scopes.filter(({ config }) => config?.hasSet(draft.set));
    const visible = active.filter(({ config }) => config.setList.find(link => link.set === draft.set)?.isVisible);
    const options = [['off', t`Disabled`], ...scopes.map(group => [group.id, group.label, !group.config])];
    let value = active[0]?.id ?? 'off';
    if (active.length > 1 || visible.length !== active.length) {
        options.unshift(['keep', visible.length ? t`Multiple scopes` : t`Active, buttons hidden`]);
        value = 'keep';
    }
    const select = dropdown(options, draft.assignment?.id ?? value, id => {
        draft.assignment = id === value ? null : scopes.find(group => group.id === id) ?? { id };
    });
    return field(t`Display`, select);
}

function itemTools({ edit, advanced, draft, redraw, remove }, row) {
    const rows = draft.data.qrList;
    const index = rows.indexOf(row);
    const menu = make('details', 'chlo-qr-tools');
    const trigger = make('summary', 'chlo-qr-icon');
    trigger.setAttribute('aria-label', t`Item actions`);
    trigger.title = t`Actions for ${replyName(row)}`;
    trigger.append(glyph('cl-icon-ellipsis'));
    menu.append(trigger);
    const options = make('div', 'chlo-qr-set-options');
    const move = offset => {
        rows.splice(index, 1);
        rows.splice(index + offset, 0, row);
        redraw();
    };
    for (const [label, action, disabled] of [
        [t`Edit reply`, () => edit(row)],
        [t`Advanced editor`, () => advanced(row)],
        [t`Move up`, () => move(-1), !index],
        [t`Move down`, () => move(1), index === rows.length - 1],
        [t`Duplicate`, () => {
            const copy = draft.add(structuredClone(row));
            copy.label = t`${replyName(row)} (copy)`;
            redraw();
        }],
        [t`Delete reply`, () => remove(row)],
    ]) {
        const node = button(label, () => {
            menu.open = false;
            action();
        });
        node.disabled = !!disabled;
        options.append(node);
    }
    menu.append(options);
    return menu;
}

function itemList(view, compact) {
    const { host, matches, draft, edit, existingRow } = view;
    const list = make('div', 'chlo-qr-list');
    const rows = draft.data.qrList;
    const filtered = matches.length !== rows.length;
    if (!matches.length) {
        host.append(make('p', 'chlo-qr-note', filtered ? t`No matching replies in this set.` : t`Add text, commands, scripts or a linked submenu.`));
        return;
    }
    if (!compact) {
        const header = make('div', 'chlo-qr-grid chlo-qr-grid-head');
        header.append(make('span'), make('span', '', t`Label`), make('span', '', t`Command or text`));
        host.append(header);
    }
    const items = new Map();
    for (const row of matches) {
        const entry = make('div', 'chlo-qr-entry');
        const grip = make('span', 'chlo-qr-grip');
        grip.append(glyph('cl-icon-grip-vertical'));
        grip.title = filtered ? t`Clear the search to reorder` : t`Drag to reorder`;
        entry.append(grip);
        if (compact) {
            entry.append(existingRow(row));
        } else {
            const name = box(t`Button label`, row.label, value => { row.label = value; });
            const label = replyName(row);
            const linked = row.contextList?.length && !row.message;
            const multiline = /[\r\n]/.test(row.message) || row.message?.length > 100;
            let value;
            if (linked || multiline) {
                const text = linked ? row.contextList.map(link => link.set).join(', ') : t`Edit full reply`;
                value = button(text, () => edit(row));
                value.prepend(glyph(linked ? 'cl-icon-layers' : 'cl-icon-file-text'));
            } else {
                value = box(t`Command or text for ${label}`, row.message, text => { row.message = text; });
                value.classList.add('chlo-qr-code');
            }
            if (row.isHidden) {
                name.title = t`Button hidden`;
                entry.classList.add('chlo-qr-invisible');
            }
            entry.classList.add('chlo-qr-grid');
            entry.append(name, value);
        }
        entry.append(itemTools(view, row));
        items.set(entry, row);
        list.append(entry);
    }
    host.append(list);
    if (!filtered && rows.length > 1) {
        $(list).sortable({
            axis: 'y', handle: '.chlo-qr-grip', delay: getSortableDelay(),
            stop: () => {
                draft.data.qrList = Array.from(list.children, node => items.get(node));
                view.redraw();
            },
        });
    }
}

export function renderSetView(view) {
    const { draft, host, footer, scopes, advanced, redraw, add, save, cancel } = view;
    const { data, fresh } = draft;
    const options = data.presentation;
    const compact = options.layout === 'buttons' || options.layout === 'hidden';
    const name = fresh ? data.name : options.label || data.name;
    const updateName = value => {
        if (fresh) data.name = value;
        else options.label = value;
    };
    if (!compact) host.append(identity(options, name, updateName));
    else if (fresh) host.append(field(t`Name`, box(t`Name`, name, updateName)));
    const settings = make('div', 'chlo-qr-pair');
    const layout = dropdown([
        ['buttons', t`Individual buttons`], ['menu', t`Dropdown menu`],
        ['split', t`Split button`], ['hidden', t`Hidden`],
    ], options.layout, value => {
        options.layout = value;
        redraw();
    });
    settings.append(assignments(draft, scopes), field(t`Layout`, layout));
    host.append(settings);
    if (!compact) {
        host.append(toggle(t`Show active selection`, options, 'showActive'));
        if (options.layout === 'split') {
            const choices = data.qrList.filter(row => !row.isHidden).map(row => [row.id, replyName(row)]);
            if (choices.length) host.append(field(t`Default action`, dropdown(choices, options.primary ?? choices[0][0], id => { options.primary = Number(id); })));
        }
    }
    if (data.disableSend && !compact) host.append(make('small', 'chlo-qr-note', t`This set inserts commands into the draft. Change this in Advanced settings to execute them.`));
    const heading = make('div', 'chlo-qr-line chlo-qr-section');
    const addButton = button(t`Add item`, add);
    addButton.prepend(glyph('cl-icon-plus'));
    heading.append(make('strong', '', compact ? t`Replies` : t`Menu items`), addButton);
    host.append(heading);
    itemList(view, compact);
    const looks = disclosure('monitor', t`Appearance`);
    const color = make('toolcool-color-picker');
    color.setAttribute('color', data.color || 'transparent');
    // ToolCool emits a normalized value on mount, before any user interaction.
    let picking = false;
    for (const event of ['pointerdown', 'keydown']) {
        color.addEventListener(event, () => { picking = true; });
    }
    color.addEventListener('change', event => {
        if (picking && event.detail?.rgba) data.color = event.detail.rgba;
    });
    const colorControl = make('div', 'chlo-qr-check', t`Set color`);
    colorControl.append(color, button(t`Clear`, () => { data.color = 'transparent'; redraw(); }));
    looks.append(colorControl, toggle(t`Use the set color for button borders only`, data, 'onlyBorderColor'));
    const auto = disclosure('bolt', t`Automation`);
    auto.append(make('small', 'chlo-qr-note', t`Choose a reply to edit its triggers, automation ID and visibility.`));
    for (const row of data.qrList) {
        const node = button(replyName(row), () => advanced(row), 'chlo-qr-automation');
        node.append(glyph('cl-icon-chevron-right'));
        auto.append(node);
    }
    const behavior = disclosure('settings', t`Advanced settings`);
    for (const [property, name] of [
        ['disableSend', t`Insert text without sending`],
        ['injectInput', t`Keep the current draft when inserting a reply`],
        ['placeBeforeInput', t`Insert before the current draft`],
    ]) behavior.append(toggle(name, data, property));
    host.append(looks, auto, behavior);
    footer.append(button(t`Cancel`, cancel), button(t`Save set`, save, 'chlo-settings-button chlo-qr-primary'));
}
