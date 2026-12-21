import { accountStorage } from '../../../../util/AccountStorage.js';
import { switchDrawer } from '../../../drawers.js';

const storageKey = 'chloMobileShortcuts';
const fixed = ['api', 'aiconfig', 'worldinfo', 'backgrounds', 'usersettings'];
const labels = {
    api: 'Connections', aiconfig: 'Presets', backgrounds: 'Wallpapers', formatting: 'Formatting',
};
const groups = {
    'Story & assistant': ['memory', 'damon', 'quickreplies'],
    'Advanced tools': ['formatting', 'regex', 'extensions'],
};
const find = selector => document.querySelector(selector);
const selected = selector => find(selector)?.selectedOptions?.[0]?.textContent.trim();
const heights = [0, 174, 246];

function preferences(items) {
    try {
        const { pins, rows } = JSON.parse(accountStorage.getItem(storageKey) || '{}');
        if (Array.isArray(pins) && pins.length === 6 && new Set(pins).size === 6
            && fixed.every(key => pins.includes(key)) && pins.every(key => items.has(key))) {
            return { pins, rows: rows === 1 ? 1 : 2 };
        }
    } catch { /* A damaged shortcut list must not block startup. */ }
    return { pins: [...fixed, 'memory'], rows: 2 };
}

function button(text, click, glyph) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = text;
    if (glyph) {
        const icon = document.createElement('i');
        icon.className = 'fa-solid ' + glyph;
        icon.setAttribute('aria-hidden', 'true');
        node.prepend(icon);
    }
    node.onclick = click;
    return node;
}

// Only the header and shortcut strip claim drags. Scrolling inside settings,
// moving Journal cards and swiping the scene stay with their existing owners.
function bindPull(handle, onPull, onEnd, horizontal) {
    let drag;
    let suppress = false;
    handle.onpointerdown = event => {
        if (!event.isPrimary || event.button !== 0) return;
        suppress = false;
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };
    handle.onpointermove = event => {
        if (drag?.id !== event.pointerId) return;
        const x = event.clientX - drag.x, y = event.clientY - drag.y;
        if (!drag.axis) {
            if (Math.max(Math.abs(x), Math.abs(y)) < 7) return;
            drag.axis = horizontal && Math.abs(x) > Math.abs(y) ? 'x' : 'y';
            handle.setPointerCapture(event.pointerId);
        }
        drag.delta = drag.axis === 'x' ? x : y;
        onPull(drag.axis, drag.delta);
    };
    // A native fling can consume the next tap even with touch-action: none.
    // Cancel scrolling only after this handle has claimed the gesture.
    handle.addEventListener('touchmove', event => {
        if (drag?.axis && event.cancelable) event.preventDefault();
    }, { passive: false });
    handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = event => {
        if (drag?.id !== event.pointerId || (event.type === 'lostpointercapture' && event.target !== handle)) return;
        const { axis, delta } = drag;
        drag = null;
        if (!axis) return;
        suppress = true;
        onEnd(axis, event.type === 'pointerup' ? delta : 0);
    };
    handle.addEventListener('click', event => {
        if (suppress && event.detail) {
            event.stopImmediatePropagation();
            event.preventDefault();
            suppress = false;
        }
    }, true);
}

/** Alternate navigation for the same mounted drawers and native portrait controls. */
export function mountMobileNavigator(items, managers) {
    const media = matchMedia('(max-width: 1000px)');
    const byKey = new Map(items.map(item => [item.key, item]));
    const pref = preferences(byKey);
    const available = item => (!item.available || find(item.available)) && find(item.click);
    const title = key => labels[key] ?? byKey.get(key).title;
    const save = () => accountStorage.setItem(storageKey, JSON.stringify(pref));
    const host = document.createElement('div');
    host.id = 'chlo-mobile';
    host.innerHTML = `
        <button type="button" class="cm-dismiss" aria-label="Dismiss panel" hidden></button>
        <div class="cm-top">
            <section id="cm-shortcuts" aria-label="Quick settings" inert>
                <div class="cm-tabs">
                    <button type="button">Pinned</button><button type="button">More</button>
                    <button type="button" class="cm-customize">Customize</button>
                </div>
                <div class="cm-strip"><div class="cm-track"></div></div>
                <button type="button" class="cm-rows"></button>
            </section>
            <div class="cm-header">
                <button type="button" class="cm-menu" aria-label="Open menu" aria-controls="cm-sidebar" aria-expanded="false">
                    <i class="fa-solid fa-bars" aria-hidden="true"></i>
                </button>
                <button type="button" class="cm-brand" aria-label="Quick settings" aria-controls="cm-shortcuts" aria-expanded="false">
                    <span><img src="scripts/chlolirium/home/mark.svg" alt="">Chlo<i>Lirium</i></span>
                    <small>Quick settings <i class="fa-solid fa-chevron-down" aria-hidden="true"></i></small>
                </button>
            </div>
        </div>
        <nav id="cm-sidebar" aria-label="Mobile menu" inert>
            <div class="cm-heading"><span></span><button type="button" aria-label="Close menu"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
            <div class="cm-links"></div>
        </nav>`;
    document.body.append(host);
    const get = selector => host.querySelector(selector);
    const menu = get('.cm-menu'), brand = get('.cm-brand'), tray = get('#cm-shortcuts');
    const side = get('#cm-sidebar'), links = get('.cm-links'), shade = get('.cm-dismiss');
    const track = get('.cm-track'), rows = get('.cm-rows');
    const tabs = [...host.querySelectorAll('.cm-tabs button:not(.cm-customize)')];
    let level = 0, page = 0;
    let activeDrawer = false;
    let pinned = [];
    let extra = [];
    const panelSelector = '#top-settings-holder > .drawer > .drawer-content, #chlo-workspace, #damon-settings, #select_chat_popup, #extensionSideBar';
    const panels = new MutationObserver(syncDrawer);

    function syncDrawer() {
        const active = media.matches && [...document.querySelectorAll(panelSelector)]
            .some(panel => panel.matches('.openDrawer, .open:not([hidden]), #extensionSideBar.visible'));
        if (active === activeDrawer) return;
        activeDrawer = active;
        if (active) close();
        document.body.classList.toggle('cm-drawer', active);
        shade.hidden = !active;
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
        }
        syncDrawer();
    }

    function slide(next) {
        page = Math.max(0, Math.min(1, next));
        track.style.transform = 'translateX(' + (-100 * page) + '%)';
        tabs.forEach((tab, i) => {
            tab.setAttribute('aria-pressed', String(page === i));
            const group = track.children[i];
            if (!group) return;
            group.inert = page !== i;
            [...group.children].forEach((item, index) => item.inert = level === 1 && index >= 3);
        });
    }

    function layout(count) {
        level = Math.min(2, Math.max(0, count));
        host.classList.remove('cm-pulling');
        host.classList.toggle('cm-open', !!level);
        document.body.style.setProperty('--cm-pull', heights[level] + 'px');
        brand.setAttribute('aria-expanded', String(!!level));
        tray.inert = !level;
        rows.textContent = level === 2 ? 'One row' : 'Two rows';
        host.classList.toggle('cm-single', level === 1);
        if (level && level !== pref.rows) {
            pref.rows = level;
            save();
        }
        shade.hidden = !level && side.inert && !activeDrawer;
        slide(page);
    }

    function close() {
        side.inert = true;
        menu.setAttribute('aria-expanded', 'false');
        host.classList.remove('cm-side', 'cm-wide');
        layout(0);
    }

    function dismiss() {
        const focus = level ? brand : menu;
        close();
        if (find('#extensionSideBar.visible')) {
            find('#extensionTopBarToggleSidebar')?.click();
        } else if (activeDrawer) {
            void switchDrawer(null, () => focus.focus({ preventScroll: true }));
        } else focus.focus({ preventScroll: true });
    }

    function launch(selector) {
        close();
        find(selector)?.click();
    }

    function tool(key, sidebar = false) {
        const item = byKey.get(key);
        const b = button(sidebar ? item.title : title(key), () => launch(item.click));
        b.dataset.tool = key;
        b.setAttribute('aria-controls', item.panel.slice(1));
        const source = find(item.icon);
        if (source) {
            const glyph = document.createElement('i');
            glyph.className = [...source.classList].filter(c => c.startsWith('fa-') || c === 'chlo-regex-icon').join(' ');
            glyph.setAttribute('aria-hidden', 'true');
            b.prepend(glyph);
        }
        return b;
    }

    function fillTray() {
        const optional = items.filter(item => !fixed.includes(item.key) && available(item)).map(item => item.key);
        // Keep a saved optional pin if its extension is temporarily disabled.
        pinned = pref.pins.map(key => fixed.includes(key) || optional.includes(key) ? key : 'memory');
        extra = optional.filter(key => !pinned.includes(key));
        const captions = {
            api: selected(find('#main_api')?.value === 'openai' ? '#chat_completion_source' : '#main_api'),
            aiconfig: find('.chlo-preset-card.selected')?.dataset.name || selected('#settings_preset_openai'),
            worldinfo: find('#world_editor_select')?.value ? selected('#world_editor_select') : '',
        };
        const images = {
            api: find('.homeArt img:last-child')?.src,
            aiconfig: find('.chlo-preset-card.selected img')?.src || 'scripts/chlolirium/home/art/Writers-Attic-Champagne.webp',
            worldinfo: 'scripts/chlolirium/home/art/The-Eternal-Library-Foggy-Town.webp',
        };
        track.replaceChildren();
        for (const group of [pinned, extra]) {
            const grid = document.createElement('div');
            for (const key of group) {
                const b = tool(key);
                const name = document.createElement('span');
                name.textContent = title(key);
                b.lastChild.replaceWith(name);
                if (group === pinned && grid.childElementCount < 3 && images[key]) {
                    const image = new Image();
                    image.alt = '';
                    image.src = images[key];
                    image.onerror = () => image.remove();
                    b.prepend(image);
                }
                if (captions[key]) {
                    const caption = document.createElement('small');
                    caption.textContent = captions[key];
                    b.append(caption);
                }
                grid.append(b);
            }
            track.append(grid);
        }
    }

    function showQuick(count = pref.rows) {
        close();
        fillTray();
        page = 0;
        layout(count);
        brand.focus({ preventScroll: true });
    }

    function sidebar(heading, wide = false) {
        layout(0);
        host.classList.add('cm-side');
        host.classList.toggle('cm-wide', wide);
        side.inert = false;
        menu.setAttribute('aria-expanded', 'true');
        shade.hidden = false;
        get('.cm-heading span').textContent = heading;
        links.replaceChildren();
        get('.cm-heading button').focus({ preventScroll: true });
    }

    function showMenu() {
        const home = find('#chat > .welcomePanel');
        sidebar('ChloLirium');
        links.append(button('Quick settings', () => showQuick(2), 'fa-chevron-down'),
            button('Journal', () => home ? close() : launch('#option_close_chat'), 'fa-book-open'),
            button(home ? 'Recent chats' : 'Chat history', () => launch(home ? '.showRecentChats' : '#extensionTopBarChatManager'), 'fa-comments'));
        if (home) {
            links.append(button('Add character', () => launch('.homeAdd'), 'fa-plus'),
                button('Journal options', () => launch('.homeBrand'), 'fa-ellipsis'));
        }
        for (const manager of managers) {
            links.append(button(manager.key === 'characters' ? 'Characters' : 'Personas', () => launch(manager.nativeToggle), manager.fallbackIcon));
        }
        for (const [heading, keys] of Object.entries(groups)) {
            const label = document.createElement('strong');
            label.textContent = heading;
            links.append(label);
            for (const key of keys) {
                if (available(byKey.get(key))) links.append(tool(key, true));
            }
        }
    }

    function customize() {
        sidebar('Pinned shortcuts', true);
        let held = null;
        const tip = document.createElement('p');
        tip.textContent = 'Tap two shortcuts to swap them.';
        const slots = document.createElement('div');
        slots.className = 'cm-slots';
        pinned.forEach((key, index) => {
            const b = button(title(key), () => {
                if (held === null) {
                    held = index;
                    b.setAttribute('aria-pressed', 'true');
                    return;
                }
                [pref.pins[held], pref.pins[index]] = [pref.pins[index], pref.pins[held]];
                save();
                fillTray();
                customize();
                get('.cm-slots').children[index].focus();
            });
            b.setAttribute('aria-pressed', 'false');
            slots.append(b);
        });
        const custom = pinned.findIndex(key => !fixed.includes(key));
        const label = document.createElement('label');
        label.textContent = 'Shortcut in slot ' + (custom + 1);
        const select = document.createElement('select');
        for (const key of [pinned[custom], ...extra]) select.add(new Option(title(key), key));
        select.onchange = () => {
            pref.pins[custom] = select.value;
            save();
            fillTray();
            slots.children[custom].textContent = title(select.value);
        };
        label.append(select);
        links.append(tip, slots, label, button('Show pinned menu', () => showQuick(2), 'fa-chevron-down'));
    }

    function pull(axis, delta) {
        if (!host.classList.contains('cm-pulling') && !level) fillTray();
        host.classList.add('cm-pulling');
        if (axis === 'x') {
            const width = track.clientWidth;
            track.style.transform = 'translateX(' + Math.min(0, Math.max(-width, delta - page * width)) + 'px)';
        } else {
            document.body.style.setProperty('--cm-pull', Math.max(0, Math.min(heights[2], heights[level] + delta)) + 'px');
        }
    }

    function release(axis, delta) {
        host.classList.remove('cm-pulling');
        if (axis === 'x') slide(page - (Math.abs(delta) > 32 ? Math.sign(delta) : 0));
        else layout(level + (Math.abs(delta) < 20 ? 0 : Math.sign(delta) * (Math.abs(delta) > 125 ? 2 : 1)));
    }

    const controller = new AbortController();
    const { signal } = controller;
    media.addEventListener('change', refresh, { signal });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || !media.matches || find('dialog[open]')) return;
        if (level || !side.inert) {
            event.preventDefault();
            dismiss();
        }
    }, { signal });
    // Let the dismiss button own the entire tap. Memory and Damon otherwise
    // close on document pointerdown, before the click reaches the guard.
    for (const type of ['pointerdown', 'touchstart', 'mousedown']) host.addEventListener(type, event => event.stopPropagation());
    bindPull(brand, pull, release, false);
    bindPull(get('.cm-strip'), pull, release, true);
    tabs.forEach((tab, index) => tab.onclick = () => slide(index));
    brand.onclick = () => level ? close() : showQuick();
    rows.onclick = () => layout(level === 2 ? 1 : 2);
    menu.onclick = showMenu;
    get('.cm-customize').onclick = customize;
    get('.cm-heading button').onclick = shade.onclick = dismiss;
    refresh();
    return {
        refresh,
        destroy() {
            controller.abort();
            panels.disconnect();
            host.remove();
            document.body.classList.remove('cm-drawer', 'chlo-phone');
            document.body.style.removeProperty('--cm-pull');
        },
    };
}
