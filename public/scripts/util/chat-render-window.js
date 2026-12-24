/**
 * Keep the first readable message at the same offset across a prepend or a
 * change of rendering policy. Measure the residual shift after native scroll
 * anchoring, since the total scroll height can include estimates on both sides.
 * @param {HTMLElement} chat
 * @returns {() => void}
 */
export function captureChatAnchor(chat) {
    const top = chat.getBoundingClientRect().top;
    for (const row of chat.children) {
        if (!row.classList.contains('mes')) continue;
        const rect = row.getBoundingClientRect();
        // A fraction of the preceding row can remain after a rounded scroll.
        if (rect.bottom - top < 1) continue;
        return () => {
            if (row.parentElement !== chat) return;
            const delta = row.getBoundingClientRect().top - rect.top;
            if (Math.abs(delta) >= 0.5) chat.scrollTop += delta;
        };
    }
    return () => {};
}

/**
 * @param {HTMLElement} chat
 * @param {boolean} enabled
 */
export function setChatRenderWindow(chat, enabled) {
    if (chat.classList.contains('chlo-render-window') === enabled) return;
    settling.get(chat)?.abort();
    const bottom = chat.scrollHeight - chat.clientHeight - chat.scrollTop < 5;
    const restore = bottom ? () => { chat.scrollTop = chat.scrollHeight; } : captureChatAnchor(chat);
    chat.classList.toggle('chlo-render-window', enabled);
    restore();
    if (bottom || !enabled || !chat.children.length) return;

    // Enabling content-visibility initially substitutes estimated heights. On
    // the following layout the row above the viewport can grow and become
    // the browser's scroll anchor, pushing the actual reading position down.
    const pending = new AbortController();
    settling.set(chat, pending);
    const cancel = () => pending.abort();
    for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
        chat.ownerDocument.addEventListener(event, cancel, { capture: true, passive: true, signal: pending.signal });
    }
    const view = chat.ownerDocument.defaultView;
    view.requestAnimationFrame(() => view.requestAnimationFrame(() => {
        if (pending.signal.aborted) return;
        cancel();
        settling.delete(chat);
        restore();
    }));
}

const settling = new WeakMap();
