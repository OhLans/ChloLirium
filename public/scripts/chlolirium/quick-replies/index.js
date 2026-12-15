import { doNavbarIconClick, eventSource, event_types } from '../../../script.js';
import { t } from '../../i18n.js';
import { Popup, POPUP_RESULT } from '../../popup.js';
import { renderTemplateAsync } from '../../templates.js';
import { confirmDeletion, deleteSelection, LibrarySelection, replyCount, replyName } from './deletion.js';
import { createDraft, saveDraft } from './draft.js';
import { renderSetView } from './set-view.js';
import { renderAddItems } from './add-items.js';
import { box, button, field, identity, make } from './controls.js';
import { glyph } from './icons.js';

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
    const footer = make('footer', 'chlo-qr-footer chlo-qr-save');
    detail.append(footer);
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
    let saving = false;
    let draft = null;
    let newDraft = null;
    const drafts = new WeakMap();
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
        const icon = glyph('cl-icon-' + iconName);
        icon.setAttribute('aria-hidden', 'true');
        node.append(icon);
        return node;
    }

    function row(item, reply, meta, handler, original = reply) {
        const name = reply ? replyName(reply) : item.name;
        const wrapper = make('div', 'chlo-qr-item');
        const node = button('', handler, 'chlo-qr-row');
        const artwork = reply ? reply.icon : item.presentation?.icon || 'cl-icon-layers';
        if (artwork) node.append(glyph(artwork));
        node.append(rowText(name, meta));
        if (!reply) {
            node.dataset.qrSet = item.name;
            if (item === set && mode) node.setAttribute('aria-current', 'true');
        }
        const trash = iconButton('trash-2', reply ? t`Delete reply` : t`Delete set`, () => deleteOne(item, original));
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
            if (draft && !draft.fresh && !draft.dirty && set && !set.isDeleted) {
                const index = set.qrList.indexOf(draft.originals.get(editing));
                draft = createDraft(set);
                editing = draft.data.qrList[index];
            }
            if (set?.isDeleted) {
                set = editing = null;
                if (mode !== 'prefs') openDetail('', false);
            } else if (mode === 'edit' && !editing) {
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
        if (!view && draft) {
            if (draft.dirty && !draft.fresh) drafts.set(set, draft);
            draft = null;
        }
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
        if (draft?.dirty && !draft.fresh) drafts.set(set, draft);
        set = item;
        draft = drafts.get(item) ?? createDraft(item);
        drafts.delete(item);
        openDetail('replies');
        renderMain();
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
            const parts = [count, ...active];
            if (drafts.has(item)) parts.push(t`Draft`);
            const description = parts.join(' · ');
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

    function setActions() {
        const more = make('details', 'chlo-qr-menu chlo-qr-set-more');
        const trigger = make('summary', 'chlo-qr-icon');
        trigger.setAttribute('aria-label', t`Set actions`);
        trigger.append(glyph('cl-icon-ellipsis'));
        more.append(trigger);
        const options = make('div', 'chlo-qr-menu-items');
        for (const [label, action] of [
            [t`Rename set`, 'renameQrSet'],
            [t`Duplicate set`, 'duplicateQrSet'],
            [t`Export set`, 'exportQrSet'],
            [t`Delete set`, 'deleteQrSet'],
        ]) {
            options.append(button(label, async () => {
                more.open = false;
                if (action === 'deleteQrSet') return deleteOne(set);
                if (draft.dirty && !await confirmSave()) return;
                api.settingsUi.selectQrSet(set);
                await api.settingsUi[action]();
                if (set.isDeleted) openDetail('');
                else openSet(set);
            }));
        }
        more.append(options);
        return more;
    }

    async function commit() {
        if (saving) return false;
        saving = true;
        drawer.inert = true;
        const pending = draft;
        try {
            if (!await saveDraft(pending, api, scopes)) return false;
            drafts.delete(pending.set);
            if (pending.fresh) newDraft = null;
            if (draft === pending) {
                set = pending.set;
                draft = createDraft(set);
            }
            if (!settings.isEnabled && pending.assignment?.config) {
                toastr.info(t`Enable Quick Replies in Quick Replies settings to see your buttons.`);
            }
            renderMain();
            return true;
        } catch (error) {
            console.error('Unable to save Quick Replies', error);
            toastr.error(t`Could not save your edits.`);
            return false;
        } finally {
            drawer.inert = false;
            saving = false;
        }
    }

    async function confirmSave() {
        const result = await Popup.show.confirm(t`Save set?`, t`Save your edits before continuing?`);
        return result === POPUP_RESULT.AFFIRMATIVE && await commit();
    }

    async function advanced(row) {
        const reply = draft.originals.get(row);
        const index = draft.data.qrList.indexOf(row);
        if (draft.dirty && !await confirmSave()) return;
        const target = reply ?? set.qrList[index];
        const currentSet = set;
        await target.showEditor();
        if (currentSet === set) {
            draft = createDraft(set);
            editing = draft.data.qrList[set.qrList.indexOf(target)];
            renderMain();
            if (mode === 'edit' && !editing) openDetail('replies');
            else renderDetail();
        }
    }

    async function removeItem(row) {
        const reply = draft.originals.get(row);
        if (!reply || draft.dirty) {
            if (reply && await Popup.show.confirm(t`Remove reply?`, t`Remove this reply when you save the set?`) !== POPUP_RESULT.AFFIRMATIVE) return;
            draft.data.qrList.splice(draft.data.qrList.indexOf(row), 1);
            openDetail('replies');
            return;
        }
        return deleteOne(set, reply);
    }

    function renderSet() {
        const query = searchKey(search.value);
        const data = draft.data;
        const matches = !query || searchKey(data.name).includes(query) ? data.qrList : filterReplies(data, query);
        if (!draft.fresh) detailTitle.after(setActions());
        const edit = row => {
            editing = row;
            openDetail('edit');
        };
        renderSetView({
            draft, host: detailScroll, footer, matches, scopes: scopes(),
            add: () => openDetail('add'), edit, advanced, remove: removeItem, redraw: renderDetail,
            existingRow: item => {
                const original = draft.originals.get(item);
                const info = item.isHidden ? t`Button hidden` : item.contextList?.map(link => link.set).join(', ');
                if (original) return row(set, item, info, () => edit(item), original);
                return button(replyName(item), () => edit(item), 'chlo-qr-row');
            },
            save: async () => {
                if (await commit()) {
                    openDetail('replies', false);
                    toastr.success(t`Set saved.`);
                }
            },
            cancel: () => {
                drafts.delete(set);
                if (draft.fresh) newDraft = null;
                draft = null;
                openDetail('');
            },
        });
    }

    function renderEditor() {
        const form = make('form', 'chlo-qr-edit');
        const item = { ...editing };
        const value = box(t`Reply text`, item.message, text => { item.message = text; }, true);
        value.rows = 7;
        form.append(identity(item, item.label, text => { item.label = text; }),
            field(t`Tooltip`, box(t`Tooltip`, item.title, text => { item.title = text; })),
            field(t`Reply text`, value));
        for (const link of item.contextList ?? []) {
            if (!link.set) continue;
            const target = api.getSetByName(link.set);
            if (target && target !== set) {
                form.append(button(t`Open linked set · ${link.set}`, () => {
                    search.value = '';
                    openSet(target);
                }));
            }
        }
        const controls = make('div', 'chlo-qr-set-tools');
        const save = make('button', 'chlo-settings-button chlo-qr-primary', t`Save reply`);
        save.type = 'submit';
        const stage = () => Object.assign(editing, item);
        controls.append(button(t`Cancel`, () => openDetail('replies')), save,
            button(t`Advanced editor`, async () => {
                const before = { ...editing };
                stage();
                const current = editing;
                await advanced(editing);
                if (current === editing) Object.assign(current, before);
            }),
            button(t`Delete reply`, () => removeItem(editing)));
        form.append(controls);
        form.addEventListener('submit', async event => {
            event.preventDefault();
            const before = { ...editing };
            stage();
            if (await commit()) openDetail('replies');
            else Object.assign(editing, before);
        });
        detailScroll.append(form);
    }

    function renderDetail() {
        detailScroll.replaceChildren();
        detail.querySelector('.chlo-qr-set-more')?.remove();
        footer.replaceChildren();
        footer.hidden = !['replies', 'add'].includes(mode);
        if (mode === 'prefs') {
            detailTitle.textContent = t`Quick Replies settings`;
            renderPrefs();
        } else if (mode === 'edit') {
            detailTitle.textContent = t`Edit reply`;
            renderEditor();
        } else if (mode === 'add') {
            detailTitle.textContent = t`Add items`;
            renderAddItems({
                host: detailScroll, footer, draft, sets: allSets().filter(other => other !== set),
                cancel: () => openDetail('replies'),
                add: items => {
                    for (const item of items) draft.add(item);
                    search.value = '';
                    renderMain();
                    openDetail('replies');
                },
            });
        } else if (mode === 'replies') {
            detailTitle.textContent = draft.fresh ? t`New set` : set.name;
            renderSet();
        }
    }

    function navigateBack() {
        openDetail(mode === 'edit' || mode === 'add' ? 'replies' : '');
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
        // Prevent the open drawer sliding the target out from under the pointer.
        document.getElementById('chlo-composer-shortcuts').addEventListener(eventName, event => {
            if (drawer.classList.contains('openDrawer') && event.target.closest('.qr--button')) event.stopPropagation();
        });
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
        if (selection && mode === 'replies' && !draft.dirty && !draft.fresh) {
            draft = createDraft(set);
            renderDetail();
        }
        selection = selection ? null : new LibrarySelection();
        renderMain();
    });
    remove.addEventListener('click', () => requestDeletion(selection));
    search.addEventListener('input', () => {
        renderMain();
        if (mode === 'replies') renderDetail();
    });
    $('#chlo-qr-new-set').addEventListener('click', () => {
        if (draft?.dirty && !draft.fresh) drafts.set(set, draft);
        newDraft ??= createDraft();
        draft = newDraft;
        set = draft.set;
        tab = 'library';
        search.value = '';
        openDetail('replies');
        renderMain();
        detail.querySelector('.chlo-qr-identity input[type="text"], .chlo-qr-identity input:not([type])')?.focus();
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
        openDetail('', false);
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
        if (drawer.classList.contains('openDrawer')) {
            renderMain();
            if (mode === 'replies') renderDetail();
        }
    });
    renderMain();
}
