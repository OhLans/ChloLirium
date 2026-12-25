import { switchDrawer } from '../../../drawers.js';
import { bindMobileTracker, openTracker } from '../../../story-tracker/index.js';
import { mountMessageVisibility } from '../../../user-settings/message-visibility.js';

const labels = {
    api: 'Connections', aiconfig: 'Presets', backgrounds: 'Wallpapers', formatting: 'Formatting',
};
const find = selector => document.querySelector(selector);
const onJournal = () => Boolean(find('#chat > .welcomePanel'));

function button(text, click, glyph) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = text;
    if (glyph) {
        const icon = document.createElement('i');
        icon.className = glyph;
        icon.setAttribute('aria-hidden', 'true');
        node.prepend(icon);
    }
    node.onclick = click;
    return node;
}

// Keep vertical gestures local to the header. Scrolling messages, editing text
// and swiping the Journal scenery all retain their existing gestures.
function bindPull(handle, release) {
    let drag;
    let suppress = false;
    handle.onpointerdown = event => {
        if (!event.isPrimary || event.button !== 0) return;
        suppress = false;
        drag = { id: event.pointerId, y: event.clientY };
        handle.setPointerCapture(event.pointerId);
    };
    handle.onpointermove = event => {
        if (drag?.id === event.pointerId && Math.abs(event.clientY - drag.y) > 8) suppress = true;
    };
    handle.addEventListener('touchmove', event => {
        if (suppress && event.cancelable) event.preventDefault();
    }, { passive: false });
    handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = event => {
        if (drag?.id !== event.pointerId || (event.type === 'lostpointercapture' && event.target !== handle)) return;
        const delta = event.clientY - drag.y;
        drag = null;
        if (event.type === 'pointerup' && Math.abs(delta) > 22) {
            suppress = true;
            release(delta > 0);
        }
    };
    handle.addEventListener('click', event => {
        if (suppress && event.detail) {
            event.stopImmediatePropagation();
            event.preventDefault();
            suppress = false;
        }
    }, true);
}

/** Alternate navigation for the same mounted drawers, toolbar and portraits. */
export function mountMobileNavigator(items, managers) {
    const media = matchMedia('(max-width: 1000px)');
    const host = document.createElement('div');
    host.id = 'chlo-mobile';
    host.innerHTML = `
        <button type="button" class="cm-dismiss" aria-label="Dismiss panel" hidden></button>
        <div class="cm-top">
            <div id="cm-banner">
                <section id="chlo-toolbar-mobile-slot" class="chlo-toolbar-host" aria-label="Chat controls" inert>
                    <div class="cm-tools">
                        <button type="button" class="cm-reading" aria-pressed="false" aria-label="Reading Mode">
                            <i class="fa-solid fa-book-open" aria-hidden="true"></i>Reading
                        </button>
                        <button type="button" class="cm-visibility" aria-expanded="false" aria-controls="cm-message-visibility">
                            <i class="fa-solid fa-eye" aria-hidden="true"></i>Visibility
                        </button>
                        <button type="button" class="cm-tracker" aria-label="Story Tracker" aria-expanded="false" aria-controls="cm-tracker-slot">
                            <i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i>Tracker
                        </button>
                    </div>
                    <div id="cm-message-visibility" role="group" aria-label="Message visibility" hidden></div>
                    <div id="cm-tracker-slot" hidden></div>
                </section>
                <div class="cm-header">
                    <button type="button" class="cm-menu" aria-label="Open menu" aria-controls="cm-sidebar" aria-expanded="false">
                        <i class="fa-solid fa-bars" aria-hidden="true"></i>
                    </button>
                    <button type="button" class="cm-brand">
                        <span aria-hidden="true"><img src="scripts/chlolirium/home/mark.svg" alt="">Chlo<i>Lirium</i></span>
                        <small><span class="cm-chat-label">Chat controls</span><span class="cm-home-label">Journal options</span>
                            <i class="fa-solid fa-chevron-down" aria-hidden="true"></i></small>
                    </button>
                </div>
            </div>
            <button type="button" class="cm-edge" aria-controls="cm-banner" aria-expanded="true" aria-label="Hide header">
                <i class="fa-solid fa-chevron-up" aria-hidden="true"></i>
            </button>
        </div>
        <nav id="cm-sidebar" aria-label="Mobile menu" inert>
            <div class="cm-heading"><span>Chlo<i>Lirium</i></span><button type="button" aria-label="Close menu"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
            <div class="cm-links"></div>
        </nav>`;
    document.body.append(host);
    const get = selector => host.querySelector(selector);
    const menu = get('.cm-menu'), brand = get('.cm-brand'), banner = get('#cm-banner');
    const tray = get('#chlo-toolbar-mobile-slot'), edge = get('.cm-edge');
    const side = get('#cm-sidebar'), links = get('.cm-links'), shade = get('.cm-dismiss');
    const visibility = get('.cm-visibility'), visibilityPanel = get('#cm-message-visibility');
    const trackerButton = get('.cm-tracker'), trackerSlot = get('#cm-tracker-slot');
    let activeDrawer = false;
    let sectionLink = null;
    const panelSelector = '#top-settings-holder > .drawer > .drawer-content, #chlo-workspace, #damon-settings, #select_chat_popup, #extensionSideBar';
    const panels = new MutationObserver(syncDrawer);
    const journalMenu = new MutationObserver(() => {
        brand.setAttribute('aria-expanded', String(Boolean(find('#homeMenu:not([hidden])'))));
    });

    function dismissJournal() {
        if (find('#homeMenu:not([hidden])')) find('.homeBrand')?.click();
        find('.homeSheet:not([hidden]) .homeClose')?.click();
    }

    function drawerOpen() {
        return media.matches && [...document.querySelectorAll(panelSelector)]
            .some(panel => panel.matches('.openDrawer, .open:not([hidden]), #extensionSideBar.visible'));
    }

    function syncDrawer() {
        const active = drawerOpen();
        if (active === activeDrawer) return;
        activeDrawer = active;
        document.body.classList.toggle('cm-drawer', active);
        if (sectionLink) {
            // Keep the original list and scroll position behind its section.
            side.inert = active;
            if (!active) {
                sectionLink.focus({ preventScroll: true });
                sectionLink = null;
            }
        } else if (active) close();
        shade.hidden = !active && side.inert && tray.inert;
    }

    function refresh() {
        panels.disconnect();
        host.hidden = !media.matches;
        document.body.classList.toggle('chlo-phone', media.matches);
        if (media.matches) {
            for (const panel of document.querySelectorAll(panelSelector)) {
                panels.observe(panel, { attributes: true, attributeFilter: ['class', 'hidden'] });
            }
        } else {
            close();
            retract(false);
        }
        syncDrawer();
    }

    function showDetail(panel) {
        if (panel !== trackerSlot) tracker.hide();
        for (const [toggle, target] of [[visibility, visibilityPanel], [trackerButton, trackerSlot]]) {
            target.hidden = target !== panel;
            toggle.setAttribute('aria-expanded', String(target === panel));
        }
        tray.scrollTop = 0;
    }

    function setControls(open) {
        if (!open) showDetail(null);
        else tracker.status();
        if (!open && (!tray.inert || media.matches)) {
            find('#extensionTopBarToggleConnectionProfiles[aria-expanded=true]')?.click();
        }
        tray.inert = !open;
        host.classList.toggle('cm-open', open);
        brand.setAttribute('aria-expanded', String(open));
        shade.hidden = !open && side.inert && !activeDrawer;
    }

    function close() {
        sectionLink = null;
        side.inert = true;
        menu.setAttribute('aria-expanded', 'false');
        host.classList.remove('cm-side');
        setControls(false);
    }

    function retract(hidden) {
        if (hidden) dismissJournal();
        close();
        banner.inert = hidden;
        document.body.classList.toggle('cm-retracted', hidden);
        edge.setAttribute('aria-expanded', String(!hidden));
        edge.setAttribute('aria-label', hidden ? 'Show header' : 'Hide header');
        if (hidden) edge.focus({ preventScroll: true });
    }

    function dismiss() {
        const focus = !tray.inert ? brand : menu;
        if (activeDrawer && !find('#extensionSideBar.visible')) {
            void switchDrawer(null, () => queueMicrotask(() => focus.focus({ preventScroll: true })));
            // A section can decline to close while an edit is pending.
            if (!drawerOpen()) close();
            return;
        }
        close();
        if (find('#extensionSideBar.visible')) find('#extensionTopBarToggleSidebar')?.click();
        else focus.focus({ preventScroll: true });
    }

    function openSection(link, selector) {
        const toggle = find(selector);
        if (!toggle) return;
        sectionLink = link;
        toggle.click();
    }

    function launch(selector) {
        close();
        find(selector)?.click();
    }

    function showMenu() {
        dismissJournal();
        setControls(false);
        host.classList.add('cm-side');
        side.inert = false;
        menu.setAttribute('aria-expanded', 'true');
        shade.hidden = false;
        links.replaceChildren();
        const section = name => {
            const heading = document.createElement('strong');
            heading.textContent = name;
            links.append(heading);
        };
        // Same order as the desktop primary button followed by its rail.
        // Look up optional launchers each time, as extensions can change.
        for (const item of items) {
            if ((item.available && !find(item.available)) || !find(item.click)) continue;
            const source = find(item.icon);
            const glyph = source && [...source.classList].filter(c => c.startsWith('fa-') || c === 'chlo-regex-icon').join(' ');
            const link = button(labels[item.key] ?? item.title, event => openSection(event.currentTarget, item.click), glyph);
            link.dataset.tool = item.key;
            link.setAttribute('aria-controls', item.panel.slice(1));
            links.append(link);
        }
        section('Library');
        for (const manager of managers) {
            const link = button(manager.key === 'characters' ? 'Characters' : 'Personas', event => openSection(event.currentTarget, manager.nativeToggle), 'fa-solid ' + manager.fallbackIcon);
            link.dataset.manager = manager.key;
            links.append(link);
        }
        if (onJournal()) {
            links.append(button('Recent chats', () => launch('.showRecentChats'), 'fa-solid fa-comments'),
                button('Add character', () => launch('.homeAdd'), 'fa-solid fa-plus'));
        } else {
            links.append(button('Journal', () => launch('#option_close_chat'), 'fa-solid fa-book-open'));
        }
        links.scrollTop = 0;
        get('.cm-heading button').focus({ preventScroll: true });
    }

    function syncJournal() {
        journalMenu.disconnect();
        if (!media.matches) return;
        const options = find('#homeMenu');
        brand.setAttribute('aria-controls', options?.id ?? tray.id);
        if (options) {
            brand.setAttribute('aria-expanded', String(!options.hidden));
            journalMenu.observe(options, { attributes: true, attributeFilter: ['hidden'] });
        }
    }

    function chatChanged() {
        if (!media.matches || !onJournal()) tracker.resize();
        if (media.matches) {
            if (onJournal()) retract(false);
            else close();
        }
        syncJournal();
    }

    const controller = new AbortController();
    const { signal } = controller;
    mountMessageVisibility(visibilityPanel, get('.cm-reading'), signal);
    visibility.onclick = () => showDetail(visibilityPanel.hidden ? visibilityPanel : null);
    trackerButton.onclick = () => {
        if (!trackerSlot.hidden) showDetail(null);
        else void openTracker().catch(() => {
            if (!trackerSlot.hidden) showDetail(null);
            toastr.error('Couldn’t open Story Tracker.');
        });
    };
    const tracker = bindMobileTracker({
        slot: trackerSlot, toggle: trackerButton, signal,
        available: () => media.matches && !onJournal(),
        reveal: () => {
            if (banner.inert) retract(false);
            if (!side.inert || sectionLink) close();
            setControls(true);
            showDetail(trackerSlot);
        },
        dismiss,
    });
    // The drawer can grow with the tracker, font size or landscape layout.
    // The two portrait buttons are outside the header and share its offset.
    const measure = new ResizeObserver(() => {
        if (media.matches) document.body.style.setProperty('--cm-controls', tray.offsetHeight + 'px');
    });
    measure.observe(tray);

    // Showing Damon leaves settings for the widget, unlike the section's X.
    find('#damon-settings')?.addEventListener('click', event => {
        if (sectionLink && event.target.closest('[data-damon="toggle"]')) close();
    }, { signal });
    media.addEventListener('change', () => {
        refresh();
        chatChanged();
    }, { signal });
    function dismissOnEscape(event) {
        if (event.key !== 'Escape' || event.defaultPrevented || !media.matches || find('dialog[open]')) return;
        event.preventDefault();
        event.stopPropagation();
        dismiss();
    }
    // Handle the list's own Escape before the global drawer shortcut. A
    // section may still be sliding out when focus is back on its link.
    side.addEventListener('keydown', dismissOnEscape);
    document.addEventListener('keydown', event => {
        if (!tray.inert) dismissOnEscape(event);
    }, { signal });
    for (const type of ['pointerdown', 'touchstart', 'mousedown']) host.addEventListener(type, event => event.stopPropagation());
    const pull = down => {
        if (!down) retract(true);
        else if (banner.inert) retract(false);
        else if (!onJournal()) setControls(true);
    };
    bindPull(brand, pull);
    bindPull(edge, pull);
    tray.addEventListener('click', event => {
        if (event.target.closest('#chlo-damon .mini')) setControls(false);
    }, { signal });
    brand.onclick = () => onJournal() ? launch('.homeBrand') : setControls(tray.inert);
    edge.onclick = () => retract(!banner.inert);
    menu.onclick = showMenu;
    get('.cm-heading button').onclick = shade.onclick = dismiss;
    refresh();
    chatChanged();
    return {
        refresh,
        syncJournal,
        chatChanged,
        destroy() {
            controller.abort();
            measure.disconnect();
            document.body.style.removeProperty('--cm-controls');
            panels.disconnect();
            journalMenu.disconnect();
            host.remove();
            document.body.classList.remove('cm-drawer', 'chlo-phone', 'cm-retracted');
        },
    };
}
