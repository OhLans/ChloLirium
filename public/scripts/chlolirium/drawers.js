const handlers = new Map();
let latestRequest = 0;

// Feature-owned drawers can guard a pending save or handle their own mounting
// and cleanup. The floating Damon widget is independent of its settings drawer.
export function registerDrawer(panel, actions) {
    handlers.set(panel, actions);
}

/** Switch top-level drawers without letting a slower, earlier click reopen one. */
export async function switchDrawer(target, open) {
    const request = ++latestRequest;
    // On a phone only one drawer fits. Leave desktop pin preferences intact.
    const mobile = document.body.classList.contains('chlo-phone');
    const outgoing = new Set(document.querySelectorAll(mobile ? '.openDrawer' : '.openDrawer:not(.pinnedOpen)'));
    for (const [panel, actions] of handlers) {
        if (actions.close && !panel.hidden) outgoing.add(panel);
    }
    outgoing.delete(target);
    for (const panel of outgoing) {
        if (handlers.get(panel)?.canLeave?.() === false) return false;
    }
    for (const panel of outgoing) {
        const close = handlers.get(panel)?.close;
        if (close) close();
        else panel.classList.replace('openDrawer', 'closedDrawer');
    }
    for (const icon of document.querySelectorAll(mobile ? '.openIcon' : '.openIcon:not(.drawerPinnedOpen)')) {
        icon.classList.replace('openIcon', 'closedIcon');
    }

    // A previous click may already have started the slide. Wait only for real
    // outgoing transitions, so reduced motion and interrupted slides need no timer.
    const waits = [];
    for (const animation of document.getAnimations()) {
        if (animation.transitionProperty !== 'transform') continue;
        const panel = animation.effect?.target;
        if (!panel || panel === target) continue;
        if (panel.matches('.drawer-content.closedDrawer') || (handlers.has(panel) && panel.hidden)) {
            waits.push(animation.finished.catch(() => {}));
        }
    }
    const mount = handlers.get(target)?.mount;
    if (mount) waits.push(mount());
    if (waits.length) await Promise.all(waits);
    if (request === latestRequest) return open();
}
