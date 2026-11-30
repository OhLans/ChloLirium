import { doNavbarIconClick, eventSource, event_types } from '../../../script.js';
import { t } from '../../i18n.js';
import { Popup } from '../../popup.js';
import { renderTemplateAsync } from '../../templates.js';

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
const replyName = reply => reply.label || reply.title || t`Untitled reply`;

export async function initQuickReplyWorkspace(api) {
    if (document.getElementById('chlo-quick-replies-button')) return;
    const template = document.createRange().createContextualFragment(await renderTemplateAsync('chloQuickReplies'));
    const root = template.querySelector('#chlo-quick-replies-button');
    const launcher = template.querySelector('#chlo-qr-launch');
    const sheet = template.querySelector('#chlo-qr-sheet');
    const composer = document.getElementById('send_form');
    const leftControls = document.getElementById('leftSendForm');
    const anchor = document.getElementById('extensions-settings-button');
    if (!root || !launcher || !sheet || !composer || !leftControls || !anchor) return;
    anchor.after(root);
    leftControls.append(launcher);
    document.getElementById('sheld').after(sheet);
    document.body.classList.add('chlo-qr-workspace');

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
    const tabs = [...root.querySelectorAll('[data-qr-tab]')];
    const compact = matchMedia('(max-width: 1179px)');
    const phone = matchMedia('(max-width: 1000px)');
    const settings = api.settings;
    const runSet = sheet.querySelector('#chlo-qr-run-set');
    const setSelector = runSet.closest('.chlo-qr-sheet-set');
    const runList = sheet.querySelector('#chlo-qr-run-list');
    const classic = () => document.querySelector('#stqrd--qrDrawer > .drawer-toggle');

    let tab = 'library';
    let scope = 'global';
    let set = null;
    let mode = '';
    let editing = null;
    let assignPicker = false;
    let runSetName = '';
    let running = false;
    let wasOpen = false;

    const scopes = () => [
        { id: 'global', label: t`Global`, config: settings.config, empty: t`Available in every chat.` },
        { id: 'chat', label: t`This chat`, config: settings.chatConfig, empty: t`Open a chat to assign sets here.` },
        { id: 'character', label: t`Character`, config: settings.charConfig, empty: t`Open an individual character chat to assign sets here.` },
    ];
    const allSets = () => [...new Set(api.listSets())].map(name => api.getSetByName(name))
        .filter(item => item && !item.isDeleted)
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    const filterReplies = (item, query) => item.qrList.filter(reply => searchKey(replyName(reply)).includes(query));

    function row(name, meta, handler) {
        const node = button('', handler, 'chlo-qr-row');
        const text = make('span', 'chlo-qr-row-text');
        text.append(make('strong', '', name));
        if (meta) text.append(make('small', '', meta));
        const icon = make('i', 'fa-solid fa-chevron-right');
        icon.setAttribute('aria-hidden', 'true');
        node.append(text, icon);
        return node;
    }

    function syncLayout() {
        const open = Boolean(mode);
        detail.hidden = !open;
        main.inert = open && compact.matches;
        drawer.classList.toggle('chlo-qr-detail-open', open);
        root.dataset.qrView = mode;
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

    function renderLibrary() {
        const query = searchKey(search.value);
        const rows = [];
        for (const item of allSets()) {
            const matches = !query || searchKey(item.name).includes(query) ? item.qrList : filterReplies(item, query);
            if (query && !searchKey(item.name).includes(query) && matches.length === 0) continue;
            const active = scopes().filter(entry => entry.config?.hasSet(item)).map(entry => entry.label);
            const count = matches.length === 1 ? t`1 reply` : t`${matches.length} replies`;
            const description = active.length ? [count, ...active].join(' · ') : count;
            const node = row(item.name, description, () => openSet(item));
            node.dataset.qrSet = item.name;
            if (item === set && mode) node.setAttribute('aria-current', 'true');
            rows.push(node);
        }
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
                if (sheet.open) renderSheet();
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
        $('#chlo-qr-classic').hidden = !classic();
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
        if (!matches.length) detailScroll.append(note(query && set.qrList.length ? t`No matching replies in this set.` : t`This set has no replies yet.`));
        for (const reply of matches) {
            detailScroll.append(row(replyName(reply), reply.isHidden ? t`Button hidden` : '', () => {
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
        tab = node.dataset.qrTab;
        assignPicker = false;
        openDetail('', false);
    }));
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
    $('#chlo-qr-classic').addEventListener('click', () => {
        menu.open = false;
        const target = classic();
        if (target) void doNavbarIconClick.call(target);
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
            editing = null;
            openDetail('', false);
        }
    }).observe(drawer, { attributes: true, attributeFilter: ['class'] });

    function runnableSets() {
        if (!settings.isEnabled) return [];
        const seen = new Set();
        for (const { config } of scopes()) {
            for (const link of config?.setList ?? []) {
                if (link.isVisible && link.set && !link.set.isDeleted
                    && link.set.qrList.some(reply => !reply.isHidden && reply.message?.trim())) seen.add(link.set);
            }
        }
        return [...seen];
    }

    function renderSheet() {
        const sets = runnableSets();
        const selected = sets.find(item => item.name === runSetName) ?? sets[0];
        runSetName = selected?.name ?? '';
        setSelector.hidden = !selected;
        runSet.replaceChildren(...sets.map(item => new Option(item.name, item.name)));
        runSet.value = runSetName;
        runList.replaceChildren();
        if (!selected) {
            runList.append(note(settings.isEnabled ? t`No visible replies in your active sets.` : t`Quick Replies are turned off. Enable them in Quick Replies settings.`));
            return;
        }
        for (const reply of selected.qrList.filter(item => !item.isHidden && item.message?.trim())) {
            const item = make('div', 'chlo-qr-run-row');
            const run = button(t`Run`, async () => {
                if (running || !runnableSets().includes(selected) || !selected.qrList.includes(reply) || reply.isHidden) return;
                running = true;
                closeSheet(false);
                try {
                    // Same execution path as the existing Quick Reply button.
                    await reply.execute();
                } catch (error) {
                    console.error('Quick Reply failed', error);
                    toastr.error(t`Could not run the quick reply.`);
                } finally {
                    running = false;
                }
            }, 'chlo-settings-button chlo-qr-primary');
            run.setAttribute('aria-label', t`Run ${replyName(reply)}`);
            item.append(make('span', '', replyName(reply)), run);
            runList.append(item);
        }
    }

    function placeSheet() {
        if (!sheet.open || phone.matches) return;
        const bounds = composer.getBoundingClientRect();
        const viewport = window.visualViewport;
        sheet.style.setProperty('--qr-sheet-left', `${Math.max(8, bounds.left)}px`);
        sheet.style.setProperty('--qr-sheet-bottom', `${Math.max(8, window.innerHeight - bounds.top + 8)}px`);
        sheet.style.setProperty('--qr-sheet-room', `${Math.max(120, bounds.top - (viewport?.offsetTop ?? 0) - 12)}px`);
    }

    function closeSheet(restoreFocus = true) {
        if (sheet.open) sheet.close();
        launcher.setAttribute('aria-expanded', 'false');
        if (restoreFocus) launcher.focus({ preventScroll: true });
    }

    launcher.addEventListener('click', () => {
        if (sheet.open) return closeSheet();
        if (running) return;
        renderSheet();
        if (phone.matches) sheet.showModal();
        else sheet.show();
        placeSheet();
        launcher.setAttribute('aria-expanded', 'true');
    });
    sheet.addEventListener('cancel', event => {
        event.preventDefault();
        closeSheet();
    });
    sheet.querySelector('#chlo-qr-sheet-close').addEventListener('click', () => closeSheet());
    sheet.querySelector('#chlo-qr-manage').addEventListener('click', async () => {
        closeSheet(false);
        tab = 'library';
        openDetail('', false);
        if (!drawer.classList.contains('openDrawer')) await doNavbarIconClick.call(toggle);
        search.focus({ preventScroll: true });
    });
    runSet.addEventListener('change', () => {
        runSetName = runSet.value;
        renderSheet();
    });
    document.addEventListener('pointerdown', event => {
        if (sheet.open && !phone.matches && !sheet.contains(event.target) && !launcher.contains(event.target)) closeSheet(false);
    }, true);
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
        if (sheet.open) {
            event.preventDefault();
            event.stopImmediatePropagation();
            closeSheet();
        } else if (drawer.contains(event.target) && !event.target.closest('select')) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (menu.open) menu.open = false;
            else if (mode) navigateBack();
            else closeDrawer();
        }
    }, true);
    const reposition = new ResizeObserver(placeSheet);
    reposition.observe(composer);
    window.addEventListener('resize', placeSheet);
    window.visualViewport?.addEventListener('resize', placeSheet);
    phone.addEventListener('change', () => { if (sheet.open) closeSheet(); });

    eventSource.on(event_types.CHAT_CHANGED, () => {
        if (sheet.open) closeSheet(false);
        if (drawer.classList.contains('openDrawer')) renderMain();
    });
    renderMain();
}
