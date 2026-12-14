import { t } from '../../i18n.js';
import { accountStorage } from '../../util/AccountStorage.js';

// Preserve widths previously set through Damon's appearance tool.
const widthKey = 'damon-lore-width';
const minWidth = 380;
const maxWidth = 900;

export function isEntryWidth(width) {
    return Number.isInteger(width) && width >= minWidth && width <= maxWidth;
}

export function getEntryWidth() {
    const width = Number(accountStorage.getItem(widthKey));
    return isEntryWidth(width) ? width : null;
}

function displayWidth(width) {
    const style = document.documentElement.style;
    if (width === null) style.removeProperty('--chlo-lore-width');
    else style.setProperty('--chlo-lore-width', width + 'px');
}

export function setEntryWidth(width) {
    if (width === null) accountStorage.removeItem(widthKey);
    else if (isEntryWidth(width)) accountStorage.setItem(widthKey, String(width));
    else return;
    displayWidth(width);
}

export function initEntryWidth(entries) {
    displayWidth(getEntryWidth());
    const pane = entries.parentElement;
    const grip = document.createElement('div');
    grip.className = 'chlo-lore-resize';
    grip.tabIndex = 0;
    grip.setAttribute('role', 'separator');
    grip.setAttribute('aria-orientation', 'vertical');
    grip.setAttribute('aria-controls', entries.id);
    grip.setAttribute('aria-label', t`Resize Entries`);
    grip.setAttribute('aria-valuemin', String(minWidth));
    grip.title = t`Drag or use the arrow keys to resize Entries. Double-click or press Enter to reset.`;
    entries.after(grip);

    // Mirror the space CSS leaves for the editor and chat. A viewport change
    // can constrain the displayed width without overwriting the preferred one.
    const limit = () => Math.min(maxWidth, Math.floor(parseFloat(getComputedStyle(pane).maxWidth)) || maxWidth);
    const clamp = width => Math.max(minWidth, Math.min(limit(), Math.round(width)));
    const observer = new ResizeObserver(() => {
        if (!grip.offsetWidth) return;
        grip.setAttribute('aria-valuemax', String(limit()));
        grip.setAttribute('aria-valuenow', String(pane.offsetWidth));
    });
    observer.observe(pane);
    observer.observe(grip);
    observer.observe(document.documentElement);

    let drag;
    function cancelDrag() {
        drag = null;
        displayWidth(getEntryWidth());
    }

    grip.addEventListener('pointerdown', event => {
        if (drag || !event.isPrimary || event.button !== 0) return;
        grip.setPointerCapture(event.pointerId);
        drag = { id: event.pointerId, x: event.clientX, width: pane.offsetWidth };
    });
    grip.addEventListener('pointermove', event => {
        if (drag?.id === event.pointerId) displayWidth(clamp(drag.width + event.clientX - drag.x));
    });
    grip.addEventListener('pointerup', event => {
        if (drag?.id !== event.pointerId) return;
        const width = clamp(drag.width + event.clientX - drag.x);
        if (width === drag.width) return cancelDrag();
        setEntryWidth(width);
        drag = null;
    });
    grip.addEventListener('lostpointercapture', event => {
        if (drag?.id === event.pointerId) cancelDrag();
    });
    grip.addEventListener('dblclick', () => setEntryWidth(null));
    grip.addEventListener('keydown', event => {
        if (drag) {
            if (event.key !== 'Escape') return;
            grip.releasePointerCapture(drag.id);
            cancelDrag();
        } else if (event.key === 'Enter') {
            setEntryWidth(null);
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            const width = clamp(pane.offsetWidth + (event.key === 'ArrowLeft' ? -10 : 10));
            if (width !== pane.offsetWidth) setEntryWidth(width);
        } else return;
        event.preventDefault();
        event.stopPropagation();
    });
}
