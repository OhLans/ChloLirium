import { doNavbarIconClick, eventSource, event_types } from '../../../script.js';
import { t } from '../../i18n.js';
import { Popup } from '../../popup.js';
import { renderTemplateAsync } from '../../templates.js';
import { confirmDeletion, deleteSelection, LibrarySelection, replyCount, replyName } from './deletion.js';

const make = (tag, className = '', text = '') => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
};
const button = (text, action, className = 'chlo-settings-button') => {
    const element = make('button', className, text);
    element.type = 'button';
    element.addEventListener('click', action);
    return element;
};
const note = text => make('p', 'chlo-qr-note', text);
const searchKey = value => String(value ?? '').toLocaleLowerCase().trim();

export async function initQuickReplyWorkspace(api) {
    if (document.getElementById('chlo-quick-replies-button')) return;
    const template = document.createRange().createContextualFragment(await renderTemplateAsync('chloQuickReplies'));
    const root = template.querySelector('#chlo-quick-replies-button');
    const anchor = document.getElementById('extensions-settings-button');
    if (!root || !anchor) return;
    anchor.after(root);

    const $ = selector => root.querySelector(selector);
    const toggle = $('.drawer-toggle');
    const drawer = $('#chlo-quick-replies-drawer');
    const main = $('.chlo-qr-main');
    const detail = $('#chlo-qr-detail');
    const detailTitle = $('#chlo-qr-detail-title');
    const detailScroll = $('#chlo-qr-detail-scroll');
    const mainScroll = $('#chlo-qr-main-scroll');
    const search = $('#chlo-qr-search');
    const menu = $('#chlo-qr-menu');
    const files = $('#chlo-qr-files');
    const select = $('#chlo-qr-select');
    const selectAll = $('#chlo-qr-select-all');
    const remove = $('#chlo-qr-delete');
    const tabs = [...root.querySelectorAll('[data-qr-tab]')];
    const compact = matchMedia('(max-width: 1179px)');
    const settings = api.settings;

    let tab = 'library';
    let scope = 'global';
    let set = null;
    let mode = '';
    let editing = null;
    let assignPicker = false;
    let wasOpen = false;
    let selection = null;
    let deleting = false;

    const scopes = () => [
        { id: 'global', label: t`Global`, config: settings.config, empty: t`Available in every chat.` },
        { id: 'chat', label: t`This chat`, config: settings.chatConfig, empty: t`Open a chat to assign sets here.` },
        { id: 'character', label: t`Character`, config: settings.charConfig, empty: t`Open an individual character chat to assign sets here.` },
    ];
    const allSets = () => [...new Set(api.listSets())].map(name => api.getSetByName(name))
        .filter(item => item && !item.isDeleted)
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    const filterReplies = (item, query) => item.qrList.filter(reply => searchKey(replyName(reply)).includes(query));

    function rowText(name, meta) {
        const text = make('span', 'chlo-qr-row-text');
        text.append(make('strong', '', name));
        if (meta) text.append(make('small', '', meta));
        return text;
    }

    function iconButton(iconName, title, action) {
        const node = button('', action, 'chlo-qr-icon');
        node.title = title;
        node.setAttribute('aria-label', title);
        const icon = make('i', 'fa-solid fa-' + iconName);
        icon.setAttribute('aria-hidden', 'true');
        node.append(icon);
        return node;
    }

    function row(item, reply, meta, handler) {
        const name = reply ? replyName(reply) : item.name;
        const wrapper = make('div', 'chlo-qr-item');
        const node = button('', handler, 'chlo-qr-row');
        const icon = make('i', 'fa-solid fa-chevron-right');
        icon.setAttribute('aria-hidden', 'true');
        node.append(rowText(name, meta), icon);
        if (!reply) {
            node.dataset.qrSet = item.name;
            if (item === set && mode) node.setAttribute('aria-current', 'true');
        }
        const trash = iconButton('trash-can', reply ? t`Delete reply` : t`Delete set`, () => deleteOne(item, reply));
        trash.classList.add('chlo-qr-trash');
        trash.setAttribute('aria-description', name);
        trash.title = reply ? t`Delete reply “${name}”` : t`Delete set “${name}”`;
        wrapper.append(node, trash);
        return wrapper;
    }

    function deleteOne(item, reply) {
        const one = new LibrarySelection();
        one.check(item, reply, true);
        return requestDeletion(one);
    }

    async function requestDeletion(items) {
        if (deleting || !items.size) return;
        deleting = true;
        const focus = document.activeElement;
        try {
            const targets = await confirmDeletion(items);
            if (!targets) return;
            drawer.inert = true;
            await deleteSelection(api, items, targets);
            if (selection === items && !items.size) selection = null;
            if (set?.isDeleted) {
                set = editing = null;
                if (mode === 'replies' || mode === 'edit') openDetail('', false);
            } else if (mode === 'edit' && editing && !set.qrList.includes(editing)) {
                editing = null;
                openDetail('replies', false);
            } else if (mode === 'replies') renderDetail();
            renderMain();
        } finally {
            drawer.inert = false;
            deleting = false;
            if (wasOpen) {
                const fallback = selection ? remove : mode && compact.matches ? detailTitle : select;
                (focus?.isConnected && !focus.hidden ? focus : fallback).focus({ preventScroll: true });
            }
        }
    }

    function syncLayout() {
        const open = Boolean(mode) && !selection;
        detail.hidden = !open;
        main.inert = open && compact.matches;
        drawer.classList.toggle('chlo-qr-detail-open', open);
        root.dataset.qrView = open ? mode : '';
    }

    function openDetail(view, focus = true) {
        mode = view;
        syncLayout();
        if (mode) {
            renderDetail();
            detailScroll.scrollTop = 0;
            if (focus) detailTitle.focus({ preventScroll: true });
        } else {
            renderMain();
            if (focus) {
                const row = [...mainScroll.querySelectorAll('[data-qr-set]')].find(node => node.dataset.qrSet === set?.name);
                (row ?? (tab === 'library' ? search : tabs[1])).focus({ preventScroll: true });
            }
        }
    }

    function openSet(item) {
        set = item;
        renderMain();
        openDetail('replies');
    }

    function selectionRow(item, meta, matches, wholeMatch, checks) {
        function choice(reply = null) {
            const name = reply ? replyName(reply) : item.name;
            const label = make('label', 'chlo-qr-row');
            const input = make('input');
            input.type = 'checkbox';
            input.setAttribute('aria-label', t`Select ${name}`);
            input.onchange = () => {
                selection.check(item, reply, input.checked);
                updateSelection(checks);
            };
            checks.push({ item, reply, input, top: !reply || !wholeMatch });
            label.append(input, rowText(name, reply ? '' : meta));
            return label;
        }

        const group = make('div', 'chlo-qr-group');
        const header = make('div', 'chlo-qr-item');
        header.append(wholeMatch ? choice() : rowText(item.name, meta));
        group.append(header);
        if (!wholeMatch || item.qrList.length > 1) {
            const children = make('div', 'chlo-qr-children');
            children.hidden = wholeMatch;
            if (wholeMatch) {
                const show = t`Show replies in ${item.name}`;
                const expand = iconButton('chevron-right', show, () => {
                    children.hidden = !children.hidden;
                    expand.title = children.hidden ? show : t`Hide replies in ${item.name}`;
                    expand.setAttribute('aria-label', expand.title);
                    expand.setAttribute('aria-expanded', String(!children.hidden));
                    if (!children.childElementCount) {
                        children.append(...matches.map(choice));
                        updateSelection(checks);
                    }
                });
                expand.setAttribute('aria-expanded', 'false');
                header.append(expand);
            } else {
                children.append(...matches.map(choice));
            }
            group.append(children);
        }
        return group;
    }

    function updateSelection(checks) {
        let all = true;
        for (const { item, reply, input, top } of checks) {
            const picked = selection.get(item);
            input.checked = picked === null || !!(reply && picked?.has(reply));
            input.indeterminate = !reply && !!picked?.size;
            if (top && !input.checked) all = false;
        }
        selectAll.disabled = !checks.length;
        selectAll.textContent = checks.length && all ? t`Deselect all` : t`Select all`;
        selectAll.onclick = () => {
            for (const { item, reply, top } of checks) {
                if (top) selection.check(item, reply, !all);
            }
            updateSelection(checks);
        };
        remove.disabled = !selection.size;
        remove.textContent = t`Delete (${selection.count})`;
    }

    function renderLibrary() {
        const query = searchKey(search.value);
        const rows = [];
        const checks = [];
        for (const item of allSets()) {
            const wholeMatch = !query || searchKey(item.name).includes(query);
            const matches = wholeMatch ? item.qrList : filterReplies(item, query);
            if (!wholeMatch && !matches.length) continue;
            const active = scopes().filter(entry => entry.config?.hasSet(item)).map(entry => entry.label);
            const total = replyCount(item.qrList.length);
            const count = matches.length === item.qrList.length ? total : t`${matches.length} of ${total}`;
            const description = active.length ? [count, ...active].join(' · ') : count;
            rows.push(selection ? selectionRow(item, description, matches, wholeMatch, checks)
                : row(item, null, description, () => openSet(item)));
        }
        if (selection) updateSelection(checks);
        else selectAll.onclick = null;
        mainScroll.replaceChildren(...(rows.length ? rows : [note(query ? t`No matching sets or replies.` : t`No sets yet. Create a set or import one.`)]));
    }

    function renderAssignments() {
        const groups = scopes();
        const current = groups.find(entry => entry.id === scope);
        const bar = make('div', 'chlo-qr-tabs chlo-qr-scope-tabs');
        bar.setAttribute('role', 'group');
        bar.setAttribute('aria-label', t`Assignment scope`);
        groups.forEach(entry => {
            const node = button(entry.label, () => {
                scope = entry.id;
                assignPicker = false;
                renderMain();
                mainScroll.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
            });
            node.setAttribute('aria-pressed', String(entry.id === scope));
            bar.append(node);
        });
        mainScroll.replaceChildren(bar);
        if (!current.config) {
            mainScroll.append(note(current.empty));
            return;
        }
        const config = current.config;
        if (scope === 'global') mainScroll.append(note(current.empty));
        const available = allSets().filter(item => !config.hasSet(item));
        const links = config.setList.filter(link => link.set && !link.set.isDeleted);
        if (!links.length) mainScroll.append(note(t`No assigned sets.`));
        links.forEach((link, index) => {
            const node = make('div', 'chlo-qr-assignment');
            const title = make('strong', '', link.set.name);
            const label = make('label', 'chlo-qr-check', t`Show buttons`);
            const checkbox = make('input');
            checkbox.type = 'checkbox';
            checkbox.checked = link.isVisible;
            checkbox.setAttribute('aria-label', t`Show buttons for ${link.set.name}`);
            checkbox.addEventListener('change', () => {
                link.isVisible = checkbox.checked;
                link.update();
                config.updateSetListDom();
            });
            label.prepend(checkbox);
            const actions = make('div', 'chlo-qr-assignment-actions');
            const move = offset => {
                const other = links[index + offset];
                if (!other) return;
                const from = config.setList.indexOf(link);
                const to = config.setList.indexOf(other);
                [config.setList[from], config.setList[to]] = [config.setList[to], config.setList[from]];
                config.updateSetListDom();
                config.update();
                renderAssignments();
            };
            const up = button('↑', () => move(-1));
            const down = button('↓', () => move(1));
            up.setAttribute('aria-label', t`Move ${link.set.name} up`);
            down.setAttribute('aria-label', t`Move ${link.set.name} down`);
            up.disabled = index === 0;
            down.disabled = index === links.length - 1;
            const remove = button(t`Remove`, () => {
                config.removeSet(link.set);
                renderAssignments();
            });
            remove.setAttribute('aria-label', t`Remove ${link.set.name} from this scope`);
            actions.append(up, down, remove);
            node.append(title, label, actions);
            mainScroll.append(node);
        });
        if (available.length) {
            if (assignPicker) {
                const form = make('form', 'chlo-qr-assign-picker');
                const select = make('select', 'text_pole');
                select.setAttribute('aria-label', t`Set to assign`);
                select.append(...available.map(item => new Option(item.name, item.name)));
                const add = make('button', 'chlo-settings-button', t`Assign`);
                add.type = 'submit';
                form.append(select, add);
                form.addEventListener('submit', event => {
                    event.preventDefault();
                    const item = api.getSetByName(select.value);
                    if (item && !item.isDeleted) config.addSet(item);
                    assignPicker = false;
                    renderAssignments();
                });
                mainScroll.append(form);
            } else {
                mainScroll.append(button(t`Assign set`, () => {
                    assignPicker = true;
                    renderAssignments();
                    mainScroll.querySelector('.chlo-qr-assign-picker select')?.focus();
                }));
            }
        }
    }

    function renderMain() {
        tabs.forEach(node => node.setAttribute('aria-pressed', String(node.dataset.qrTab === tab)));
        $('#chlo-qr-library-tools').hidden = tab !== 'library';
        select.hidden = tab !== 'library';
        select.textContent = selection ? t`Cancel` : t`Select`;
        selectAll.hidden = remove.hidden = !selection;
        menu.hidden = $('#chlo-qr-new-set').hidden = !!selection;
        syncLayout();
        if (tab === 'library') renderLibrary();
        else renderAssignments();
    }

    function renderPrefs() {
        const prefs = [
            ['isEnabled', '#qr--isEnabled', t`Enable Quick Replies`],
            ['isCombined', '#qr--isCombined', t`Combine Quick Reply buttons`],
            ['showPopoutButton', '#qr--showPopoutButton', t`Show the popout button on desktop`],
        ];
        for (const [key, selector, text] of prefs) {
            const label = make('label', 'chlo-qr-check', text);
            const input = make('input');
            input.type = 'checkbox';
            input.checked = settings[key];
            input.addEventListener('change', () => {
                const original = document.querySelector(selector);
                if (original && original.checked !== input.checked) original.click();
                if (settings[key] !== input.checked) {
                    settings[key] = input.checked;
                    settings.save();
                }
            });
            label.prepend(input);
            detailScroll.append(label);
        }
    }

    function renderSet() {
        const query = searchKey(search.value);
        const matches = !query || searchKey(set.name).includes(query) ? set.qrList : filterReplies(set, query);
        const toolbar = make('div', 'chlo-qr-set-tools');
        toolbar.append(button(t`Add reply`, () => {
            editing = null;
            openDetail('edit');
        }));
        const more = make('details', 'chlo-qr-set-more');
        more.append(make('summary', 'chlo-settings-button', t`Set actions`));
        const options = make('div', 'chlo-qr-set-options');
        for (const [label, action] of [
            [t`Rename set`, 'renameQrSet'],
            [t`Duplicate set`, 'duplicateQrSet'],
            [t`Export set`, 'exportQrSet'],
            [t`Delete set`, 'deleteQrSet'],
        ]) {
            options.append(button(label, async () => {
                more.open = false;
                if (action === 'deleteQrSet') return deleteOne(set);
                api.settingsUi.selectQrSet(set);
                await api.settingsUi[action]();
                if (set.isDeleted) openDetail('');
                else renderDetail();
                renderMain();
            }));
        }
        more.append(options);
        toolbar.append(more);
        detailScroll.append(toolbar);
        const currentSet = set;
        const behavior = make('details', 'chlo-qr-set-behavior');
        behavior.append(make('summary', '', t`Set behavior`));
        for (const [property, name] of [
            ['disableSend', t`Insert text without sending`],
            ['injectInput', t`Keep the current draft when inserting a reply`],
            ['placeBeforeInput', t`Insert before the current draft`],
            ['onlyBorderColor', t`Use the set color for button borders only`],
        ]) {
            const label = make('label', 'chlo-qr-check', name);
            const input = make('input');
            input.type = 'checkbox';
            input.checked = !!currentSet[property];
            input.addEventListener('change', () => {
                currentSet[property] = input.checked;
                currentSet.updateColor();
                void currentSet.save();
            });
            label.prepend(input);
            behavior.append(label);
        }
        const colorLabel = make('label', 'chlo-qr-check', t`Set color`);
        const color = make('toolcool-color-picker');
        color.setAttribute('color', currentSet.color ?? 'transparent');
        color.addEventListener('change', event => {
            const value = event.detail?.rgba;
            if (!value || currentSet.color === value) return;
            currentSet.color = value;
            currentSet.updateColor();
            void currentSet.save();
        });
        colorLabel.prepend(color);
        behavior.append(colorLabel);
        detailScroll.append(behavior);

        if (!matches.length) detailScroll.append(note(query && set.qrList.length ? t`No matching replies in this set.` : t`This set has no replies yet.`));
        for (const reply of matches) {
            detailScroll.append(row(currentSet, reply, reply.isHidden ? t`Button hidden` : '', () => {
                editing = reply;
                openDetail('edit');
            }));
        }
    }

    function renderEditor() {
        const form = make('form', 'chlo-qr-edit');
        const name = make('input', 'text_pole');
        name.type = 'text';
        name.value = editing?.label ?? '';
        const value = make('textarea', 'text_pole');
        value.rows = 7;
        value.value = editing?.message ?? '';
        for (const [input, labelText] of [[name, t`Name`], [value, t`Reply text`]]) {
            const label = make('label', '', labelText);
            label.append(input);
            form.append(label);
        }
        const footer = make('div', 'chlo-qr-set-tools');
        footer.append(button(t`Cancel`, () => openDetail('replies')));
        const save = make('button', 'chlo-settings-button chlo-qr-primary', t`Save reply`);
        save.type = 'submit';
        footer.append(save);
        if (editing) footer.append(button(t`Advanced editor`, async () => {
            const reply = editing;
            // Keep the draft in this form when handing off to the existing editor.
            if (name.value !== reply.label || value.value !== reply.message) {
                toastr.info(t`Save your edits before opening the advanced editor.`);
                return;
            }
            await reply.showEditor();
            if (mode === 'edit' && editing === reply) {
                renderDetail();
                renderMain();
            }
        }));
        if (editing) footer.append(button(t`Delete reply`, () => deleteOne(set, editing)));
        form.append(footer);
        form.addEventListener('submit', event => {
            event.preventDefault();
            if (editing) {
                editing.updateLabel(name.value.trim());
                editing.updateMessage(value.value);
            } else {
                set.addQuickReply({ label: name.value.trim(), message: value.value });
            }
            renderMain();
            openDetail('replies');
        });
        detailScroll.append(form);
    }

    function renderDetail() {
        detailScroll.replaceChildren();
        if (mode === 'prefs') {
            detailTitle.textContent = t`Quick Replies settings`;
            renderPrefs();
        } else if (mode === 'edit') {
            detailTitle.textContent = editing ? t`Edit reply` : t`Add reply`;
            renderEditor();
        } else if (mode === 'replies') {
            detailTitle.textContent = set.name;
            renderSet();
        }
    }

    function navigateBack() {
        openDetail(mode === 'edit' ? 'replies' : '');
    }

    function closeDrawer() {
        if (!drawer.classList.contains('openDrawer')) return;
        toggle.click();
        const rail = document.querySelector('#rn-left-rail [data-rn-key="quickreplies"]');
        (rail?.getClientRects().length ? rail : toggle).focus({ preventScroll: true });
    }

    toggle.addEventListener('click', () => doNavbarIconClick.call(toggle));
    for (const eventName of ['mousedown', 'touchstart']) {
        toggle.addEventListener(eventName, event => event.stopPropagation());
    }
    $('#chlo-qr-close').addEventListener('click', closeDrawer);
    $('#chlo-qr-back').addEventListener('click', navigateBack);
    tabs.forEach(node => node.addEventListener('click', () => {
        selection = null;
        tab = node.dataset.qrTab;
        assignPicker = false;
        openDetail('', false);
    }));
    select.addEventListener('click', () => {
        menu.open = false;
        selection = selection ? null : new LibrarySelection();
        renderMain();
    });
    remove.addEventListener('click', () => requestDeletion(selection));
    search.addEventListener('input', () => {
        renderMain();
        if (mode === 'replies') renderDetail();
    });
    $('#chlo-qr-new-set').addEventListener('click', async () => {
        const input = await Popup.show.input(t`New Quick Reply set`, t`Set name`);
        const name = typeof input === 'string' ? input.trim() : '';
        if (!name) return;
        if (api.listSets().some(item => searchKey(item) === searchKey(name))) {
            toastr.warning(t`A set with that name already exists.`);
            return;
        }
        try {
            const created = await api.createSet(name);
            tab = 'library';
            search.value = '';
            openSet(created);
        } catch (error) {
            console.error('Unable to create Quick Reply set', error);
            toastr.error(t`Could not create the set.`);
        }
    });
    $('#chlo-qr-import').addEventListener('click', () => {
        menu.open = false;
        files.click();
    });
    files.addEventListener('change', async () => {
        await api.settingsUi.importQrSet(files.files);
        files.value = '';
        renderMain();
    });
    $('#chlo-qr-settings').addEventListener('click', () => {
        menu.open = false;
        openDetail('prefs');
    });
    compact.addEventListener('change', syncLayout);

    new MutationObserver(() => {
        const open = drawer.classList.contains('openDrawer');
        if (open === wasOpen) return;
        wasOpen = open;
        toggle.setAttribute('aria-expanded', String(open));
        if (open) {
            renderMain();
        } else {
            menu.open = false;
            selection = null;
            editing = null;
            openDetail('', false);
        }
    }).observe(drawer, { attributes: true, attributeFilter: ['class'] });

    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented
                || !drawer.contains(event.target) || event.target.closest('select')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (menu.open) menu.open = false;
        else if (selection) select.click();
        else if (mode) navigateBack();
        else closeDrawer();
    }, true);
    eventSource.on(event_types.CHAT_CHANGED, () => {
        if (drawer.classList.contains('openDrawer')) renderMain();
    });
    renderMain();
}
