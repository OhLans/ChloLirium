import { t } from '../../i18n.js';
import { accountStorage } from '../../util/AccountStorage.js';

export const toolbarPlacementKey = 'chloChatToolbarPlacement';
const positionKey = 'chloChatToolbarPosition';
const placements = ['chat', 'top', 'floating'];
const placementChange = new EventTarget();
const edge = 8;
const clamp = (value, limit = 1) => Math.max(0, Math.min(value, limit));

export function getToolbarPlacement() {
    const saved = accountStorage.getItem(toolbarPlacementKey);
    return placements.includes(saved) ? saved : 'chat';
}

export function setToolbarPlacement(value) {
    if (!placements.includes(value) || value === getToolbarPlacement()) return;
    accountStorage.setItem(toolbarPlacementKey, value);
    placementChange.dispatchEvent(new Event('change'));
}

export function toolbarPlacementSetting() {
    const row = document.createElement('div');
    row.className = 'chlo-appearance-choice';
    const select = document.createElement('select');
    select.id = 'chlo-chat-toolbar-placement';
    select.setAttribute('aria-label', t`Top Info Bar placement`);
    const label = document.createElement('label');
    label.htmlFor = select.id;
    label.textContent = t`Placement`;
    select.add(new Option(t`Above the chat`, 'chat'));
    select.add(new Option(t`In the app’s top strip`, 'top'));
    select.add(new Option(t`Floating widget`, 'floating'));
    const refresh = () => { select.value = getToolbarPlacement(); };
    select.addEventListener('change', () => setToolbarPlacement(select.value));
    placementChange.addEventListener('change', refresh);
    refresh();
    row.append(label, select);
    const note = document.createElement('span');
    note.className = 'chlo-mobile-placement';
    note.textContent = t`On phones, open Chat controls in the header.`;
    row.append(note);
    return row;
}

function readPosition() {
    try {
        const { x, y } = JSON.parse(accountStorage.getItem(positionKey) ?? '{}');
        if (Number.isFinite(x) && Number.isFinite(y)) return { x: clamp(x), y: clamp(y) };
    } catch { /* An unused or outdated preference uses the starting position. */ }
    return { x: 1, y: 0.12 };
}

function setupFloating(host, handle, onMove) {
    const backdrop = document.getElementById('bg1');
    const wallpaper = new MutationObserver(syncWallpaper);
    let position = readPosition();
    let drag;

    function syncWallpaper() {
        // The inline image is the selection; computed styles can still show the
        // outgoing image while the chat wallpaper transitions.
        const image = backdrop ? backdrop.style.backgroundImage || getComputedStyle(backdrop).backgroundImage : 'none';
        host.style.backgroundImage = `var(--chlo-toolbar-shade), ${image}`;
    }

    function bounds() {
        const { clientWidth, clientHeight } = document.documentElement;
        const height = Math.min(clientHeight, window.visualViewport?.height ?? clientHeight);
        return {
            x: Math.max(0, clientWidth - host.offsetWidth - edge * 2),
            y: Math.max(0, height - host.offsetHeight - edge * 2),
        };
    }

    function place(x, y) {
        host.style.translate = `${Math.round(edge + x)}px ${Math.round(edge + y)}px`;
        onMove();
    }

    function restore() {
        if (host.hidden || drag) return;
        const space = bounds();
        place(position.x * space.x, position.y * space.y);
    }

    function save(x, y, space) {
        position = {
            x: space.x ? x / space.x : position.x,
            y: space.y ? y / space.y : position.y,
        };
        accountStorage.setItem(positionKey, JSON.stringify(position));
        restore();
    }

    handle.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0 || drag) return;
        event.preventDefault();
        const space = bounds();
        const rect = host.getBoundingClientRect();
        drag = {
            id: event.pointerId, space, x: rect.left - edge, y: rect.top - edge,
            startX: rect.left - edge, startY: rect.top - edge,
            pointerX: event.clientX, pointerY: event.clientY,
        };
        handle.setPointerCapture(event.pointerId);
        handle.classList.add('is-dragging');
    });
    handle.addEventListener('pointermove', event => {
        if (event.pointerId !== drag?.id) return;
        drag.x = clamp(drag.startX + event.clientX - drag.pointerX, drag.space.x);
        drag.y = clamp(drag.startY + event.clientY - drag.pointerY, drag.space.y);
        place(drag.x, drag.y);
    });
    function endDrag(event, keep) {
        if (event.pointerId !== drag?.id) return;
        const { x, y, space } = drag;
        drag = undefined;
        handle.classList.remove('is-dragging');
        if (keep) save(x, y, space);
        else restore();
    }
    handle.addEventListener('pointerup', event => endDrag(event, true));
    handle.addEventListener('pointercancel', event => endDrag(event, false));
    handle.addEventListener('lostpointercapture', event => endDrag(event, false));
    handle.addEventListener('keydown', event => {
        const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        if (event.key === 'Escape' && drag) {
            handle.releasePointerCapture(drag.id);
            return;
        }
        if (!Object.hasOwn(directions, event.key) || drag) return;
        event.preventDefault();
        const [dx, dy] = directions[event.key];
        const step = event.shiftKey ? 40 : 10;
        const space = bounds();
        save(clamp(position.x * space.x + dx * step, space.x), clamp(position.y * space.y + dy * step, space.y), space);
    });

    new ResizeObserver(restore).observe(host);
    window.addEventListener('resize', restore, { passive: true });
    window.visualViewport?.addEventListener('resize', restore, { passive: true });

    return visible => {
        host.hidden = !visible;
        if (visible) {
            if (backdrop) wallpaper.observe(backdrop, { attributes: true, attributeFilter: ['class', 'style'] });
            syncWallpaper();
            restore();
        } else {
            wallpaper.disconnect();
            drag = undefined;
            handle.classList.remove('is-dragging');
            host.style.backgroundImage = '';
        }
    };
}

/** Reparent the toolbar without replacing its controls or listeners. */
export function initToolbarPlacement({ bar, chat, identity, chapter, chatSelect, trailingActions, syncIdentity, syncProfilePosition }) {
    const nativeSlot = document.createElement('div');
    nativeSlot.id = 'chlo-toolbar-native-slot';
    nativeSlot.className = 'chlo-toolbar-host chlo-toolbar-compact';
    const floating = document.createElement('div');
    floating.id = 'chlo-toolbar-floating';
    floating.className = 'chlo-toolbar-host';
    nativeSlot.hidden = floating.hidden = true;
    document.body.append(nativeSlot, floating);

    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'chlo-toolbar-grab';
    handle.title = t`Drag to move, or use the arrow keys`;
    handle.setAttribute('aria-label', t`Move Top Info Bar`);
    const grip = document.createElement('i');
    grip.className = 'fa-solid fa-grip';
    grip.setAttribute('aria-hidden', 'true');
    handle.append(grip);

    const toggleFloating = setupFloating(floating, handle, syncProfilePosition);
    const wide = window.matchMedia('(min-width: 1050px)');
    const navSlot = document.getElementById('chlo-toolbar-nav-slot');
    const mobileSlot = document.getElementById('chlo-toolbar-mobile-slot');
    const phone = window.matchMedia('(max-width: 1000px)');

    function mount() {
        // Phone layout is a presentation override. The saved desktop choice
        // and the floating widget's coordinates stay untouched.
        const placement = phone.matches && mobileSlot ? 'mobile' : getToolbarPlacement();
        if (placement === 'chat') {
            identity.remove();
            handle.remove();
            chatSelect.removeAttribute('title');
            trailingActions.before(chatSelect);
            chat.before(bar);
        } else {
            const slot = placement === 'mobile' ? mobileSlot
                : placement === 'floating' ? floating : (wide.matches && navSlot) || nativeSlot;
            if (!identity.isConnected) chatSelect.before(identity);
            chapter.append(chatSelect);
            if (placement === 'floating') bar.prepend(handle);
            else handle.remove();
            if (placement === 'mobile') slot.prepend(bar);
            else slot.append(bar);
            syncIdentity();
        }
        nativeSlot.hidden = bar.parentElement !== nativeSlot;
        toggleFloating(placement === 'floating');
        syncProfilePosition();
    }

    placementChange.addEventListener('change', mount);
    phone.addEventListener('change', mount);
    wide.addEventListener('change', () => {
        if (getToolbarPlacement() === 'top') mount();
    });
    mount();
}
