import { t } from '../../i18n.js';

let showPage;

export async function openExtensionPage(launcher, openTool) {
    await showPage?.(launcher, openTool);
}

export function showExtensionTool(dialog, showInDrawer) {
    if (showInDrawer) return showInDrawer(dialog);
    if (dialog.open) return false;
    if (dialog.parentElement !== document.body) document.body.append(dialog);
    dialog.showModal();
    return true;
}

export function initExtensionsDrawer(onManage) {
    const drawer = document.getElementById('rm_extensions_block');
    const toggle = document.querySelector('#extensions-settings-button > .drawer-toggle');
    const $ = selector => drawer.querySelector(selector);
    const main = $('.chlo-extensions-main');
    const search = $('#chlo-extensions-search');
    const searchRow = search.closest('label');
    const list = $('#chlo-extensions-list');
    const launchers = [...$('#chlo-extensions-launchers').querySelectorAll('button')];
    const empty = $('#chlo-extensions-no-results');
    const inspector = $('#chlo-extensions-inspector');
    const scroll = $('#chlo-extensions-inspector-scroll');
    const title = $('#chlo-extensions-inspector-title');
    const management = $('#chlo-extensions-management');
    const page = $('#chlo-extensions-page');
    const hosts = $('#chlo-extensions-hosts');
    const manage = $('#chlo-extensions-manage');
    const back = $('#chlo-extensions-back');
    const popout = $('#chlo-extensions-popout');
    const tabs = [...management.querySelectorAll('[data-extensions-tab]')];

    const slots = new Map([
        ['story_tracker_container', { name: t`Story Tracker`, icon: 'fa-clock-rotate-left', rank: 1, flat: true }],
        ['summarize_container', { name: t`Summarize`, icon: 'fa-align-left', managed: true, flat: true, popout: true }],
        ['vectors_container', { name: t`Vector Storage`, icon: 'fa-database', managed: true, flat: true }],
        ['assets_container', { name: t`Download Extensions & Assets`, icon: 'fa-box-open', managed: true, flat: true }],
        ['expressions_container', { name: t`Character Expressions`, icon: 'fa-face-smile', managed: true }],
        ['sd_container', { name: t`Image Generation`, icon: 'fa-image', managed: true }],
        ['tts_container', { name: t`Text to Speech`, icon: 'fa-volume-high', managed: true, flat: true }],
        ['translation_container', { name: t`Chat Translation`, icon: 'fa-language', managed: true, flat: true }],
        ['caption_container', { name: t`Image Captioning`, icon: 'fa-camera', managed: true, flat: true }],
    ]);

    const managementView = Symbol('management');
    const panels = new Map();
    /** @type {HTMLElement | symbol | null} */
    let selection = null;
    let refreshQueued = false;
    let fromManage = false;
    let pageDialog;
    let pageRequest;

    function select(next, focus = true, viaManage = false) {
        const previous = panels.get(selection);
        previous?.panel.removeAttribute('data-chlo-extension-active');
        const previousButton = previous?.button ?? (launchers.includes(selection) ? selection : null);
        if (focus && inspector.contains(document.activeElement)) document.activeElement.blur();
        selection = next;
        pageRequest = null;
        const dialog = pageDialog;
        pageDialog = null;
        if (dialog?.open) dialog.close();
        const entry = panels.get(next);
        const launcher = launchers.includes(next) ? next : null;
        fromManage = Boolean(entry && (viaManage || entry.managed));
        const isManage = next === managementView;
        const open = isManage || Boolean(entry || launcher);
        manage.setAttribute('aria-expanded', String(isManage || fromManage));
        for (const { button } of panels.values()) button.setAttribute('aria-expanded', String(button === entry?.button));
        for (const button of launchers) button.setAttribute('aria-expanded', String(button === launcher));
        main.hidden = open;
        inspector.hidden = !open;
        management.hidden = !isManage;
        page.hidden = !launcher;
        popout.hidden = !entry?.popout;
        if (!open) {
            if (focus) (!previousButton?.isConnected || previousButton.hidden || previous?.managed ? manage : previousButton).focus({ preventScroll: true });
            return;
        }
        title.textContent = isManage ? t`Manage extensions` : entry?.name ?? launcher.textContent.trim();
        if (isManage) onManage();
        if (entry) {
            entry.panel.setAttribute('data-chlo-extension-active', '');
            const content = entry.header?.nextElementSibling;
            if (content?.classList.contains('inline-drawer-content') && getComputedStyle(content).display === 'none') {
                entry.header.click();
            }
        }
        scroll.scrollTop = 0;
        if (focus) title.focus({ preventScroll: true });
    }

    showPage = async (launcher, openTool) => {
        if (!launchers.includes(launcher) || !drawer.classList.contains('openDrawer')) return;
        if (selection === launcher) return;
        select(launcher);
        // A lazy tool may finish loading after the user has left its page.
        const request = {};
        pageRequest = request;
        try {
            await openTool(dialog => {
                if (pageRequest !== request || !drawer.classList.contains('openDrawer') || dialog.open) return false;
                if (dialog.parentElement !== page) page.append(dialog);
                pageDialog = dialog;
                dialog.show();
                return true;
            });
        } finally {
            if (pageRequest === request && !pageDialog) select(null);
        }
    };

    page.addEventListener('close', event => {
        if (event.target !== pageDialog || pageDialog.open) return;
        const focused = document.activeElement;
        closeDrawer(inspector.contains(focused) || focused === document.body);
    }, true);

    function searchList() {
        const query = search.value.trim().toLocaleLowerCase();
        const entries = launchers.map(button => ({ button, name: button.textContent.trim() }));
        entries.push(...[...panels.values()].filter(entry => !entry.managed));
        let count = 0;
        for (const entry of entries) {
            const names = entry.button.id === 'chlo-workspace-action' ? [entry.name, t`Recall`, t`Story Memory`] : [entry.name];
            const matches = !query || names.some(name => name.toLocaleLowerCase().includes(query));
            entry.button.hidden = !matches;
            count += Number(matches);
        }
        empty.hidden = count > 0;
        empty.textContent = query ? t`No matching extensions.` : t`No extension settings to show.`;
    }

    function buildRow() {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'chlo-extension-row';
        button.setAttribute('aria-controls', inspector.id);
        button.setAttribute('aria-expanded', 'false');
        const icon = document.createElement('i');
        const name = document.createElement('span');
        const chevron = document.createElement('i');
        icon.setAttribute('aria-hidden', 'true');
        chevron.className = 'fa-solid fa-chevron-right';
        chevron.setAttribute('aria-hidden', 'true');
        button.append(icon, name, chevron);
        return button;
    }

    function describe(panel, slot) {
        const header = panel.matches('.inline-drawer')
            ? panel.querySelector(':scope > .inline-drawer-header')
            : panel.querySelector(':scope > .inline-drawer > .inline-drawer-header, :scope > :not(.inline-drawer) > .inline-drawer > .inline-drawer-header');
        const label = header?.querySelector('b, strong, [data-i18n]')
            ?? header
            ?? panel.querySelector(':scope > :is(h2, h3, h4, summary)');
        const labelText = label?.textContent.trim().replace(/\s+/g, ' ').replace(/\s+[?]$/, '');
        const fallback = panel.id.replace(/^extension[_-]settings[_-]/i, '').replace(/(?:[_-](?:settings|container))$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ');
        const name = slot?.name || labelText || panel.getAttribute('aria-label') || fallback || t`Extension settings`;
        const guided = /guided[\s_-]*generations?/i.test(name);
        return { name, header, rank: slot?.rank ?? (guided ? 0 : 3), icon: slot?.icon ?? (guided ? 'fa-wand-magic-sparkles' : 'fa-puzzle-piece'), managed: slot?.managed ?? false, flat: slot?.flat ?? guided, popout: slot?.popout ?? false };
    }

    function refresh() {
        const seen = new Set();
        for (const mount of hosts.children) {
            for (const node of mount.children) {
                const isSlot = node.classList.contains('extension_container');
                for (const panel of isSlot ? node.children : [node]) {
                    if (!(panel instanceof HTMLElement) || panel.matches('script, style, link, template, input[type="hidden"]')) continue;
                    seen.add(panel);
                    let entry = panels.get(panel);
                    if (!entry) {
                        const button = buildRow();
                        button.addEventListener('click', () => select(panel));
                        entry = { panel, button };
                        panels.set(panel, entry);
                        panel.setAttribute('data-chlo-extension-panel', '');
                    }
                    const descriptor = describe(panel, slots.get(node.id));
                    if (entry.header !== descriptor.header) entry.header?.parentElement?.removeAttribute('data-chlo-extension-primary');
                    Object.assign(entry, descriptor);
                    entry.slot = node.id;
                    entry.header?.parentElement?.toggleAttribute('data-chlo-extension-primary', entry.flat);
                    entry.button.hidden = entry.managed;
                    entry.button.firstElementChild.className = `fa-solid ${entry.icon}`;
                    entry.button.children[1].textContent = entry.name;
                }
            }
        }
        const missing = panels.has(selection) && !seen.has(selection);
        if (missing) {
            const wasManaged = fromManage;
            select(wasManaged ? managementView : null, wasManaged && drawer.classList.contains('openDrawer'));
        }
        for (const [panel, entry] of panels) {
            if (seen.has(panel)) continue;
            entry.button.remove();
            panels.delete(panel);
        }
        const ordered = [...panels.values()].filter(entry => !entry.managed).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
        ordered.forEach(({ button }, index) => {
            if (list.children[index] !== button) list.insertBefore(button, list.children[index] ?? null);
        });
        if (panels.has(selection)) title.textContent = panels.get(selection).name;
        // The short built-in list fits without filtering. Restore search for add-on panels.
        searchRow.hidden = !ordered.some(entry => entry.slot !== 'story_tracker_container');
        if (searchRow.hidden) search.value = '';
        searchList();
        if (missing && selection === null && drawer.classList.contains('openDrawer')) {
            (searchRow.hidden ? launchers[0] : search).focus({ preventScroll: true });
        }
    }

    search.addEventListener('input', searchList);
    manage.addEventListener('click', () => select(managementView));
    for (const tab of tabs) {
        tab.addEventListener('click', () => {
            for (const item of tabs) {
                item.setAttribute('aria-pressed', String(item === tab));
                document.getElementById(item.getAttribute('aria-controls')).hidden = item !== tab;
            }
            scroll.scrollTop = 0;
        });
    }
    popout.addEventListener('click', () => $('#summaryExtensionPopoutButton')?.click());
    function canLeavePage() {
        return !pageDialog?.open || pageDialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    }

    function returnToList() {
        if (canLeavePage()) select(fromManage ? managementView : null);
    }
    back.addEventListener('click', returnToList);
    function closeDrawer(restoreFocus = true) {
        if (!drawer.classList.contains('openDrawer') || !canLeavePage()) return;
        toggle.click();
        if (restoreFocus) {
            const railButton = document.querySelector('#rn-left-rail [data-rn-key="extensions"]');
            (railButton?.getClientRects().length ? railButton : toggle).focus({ preventScroll: true });
        }
    }
    $('#chlo-extensions-close').addEventListener('click', () => closeDrawer());
    $('#chlo-extensions-close-inspector').addEventListener('click', () => closeDrawer());
    drawer.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || event.target.closest('.select2-container--open')) return;
        event.preventDefault();
        event.stopPropagation();
        if (selection !== null) returnToList();
        else $('#chlo-extensions-close').click();
    });
    new MutationObserver(() => {
        const open = drawer.classList.contains('openDrawer');
        toggle.setAttribute('aria-expanded', String(open));
        if (!open && selection !== null) select(null, false);
    }).observe(drawer, { attributes: true, attributeFilter: ['class'] });

    new MutationObserver(records => {
        if (refreshQueued || !records.some(({ target, addedNodes, removedNodes }) =>
            target.parentElement === hosts || target.parentElement?.parentElement === hosts
            || [...addedNodes, ...removedNodes].some(node => node instanceof Element
                && (node.matches('.inline-drawer-header') || node.querySelector('.inline-drawer-header'))))) return;
        refreshQueued = true;
        requestAnimationFrame(() => {
            refreshQueued = false;
            refresh();
        });
    }).observe(hosts, { childList: true, subtree: true });
    refresh();

    return function openSettings(slot) {
        const panel = [...panels.values()].find(entry => entry.slot === slot)?.panel;
        if (panel) select(panel, true, true);
    };
}
