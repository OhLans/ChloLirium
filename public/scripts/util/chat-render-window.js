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
        if (rect.bottom <= top) continue;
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
    const bottom = chat.scrollHeight - chat.clientHeight - chat.scrollTop < 5;
    const restore = bottom ? () => { chat.scrollTop = chat.scrollHeight; } : captureChatAnchor(chat);
    chat.classList.toggle('chlo-render-window', enabled);
    restore();
}
