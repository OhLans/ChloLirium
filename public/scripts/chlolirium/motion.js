// The OS preference is temporary. Keep it separate from the saved app setting.
export const systemMotion = matchMedia('(prefers-reduced-motion: reduce)');

export function reducedMotion() {
    return systemMotion.matches || document.body.classList.contains('reduced-motion');
}

// Observe the applied preference, including theme changes. A bar toggling a
// different body class must not restart the frame clock.
export function watchMotion(change, signal) {
    let reduced = reducedMotion();
    const observer = new MutationObserver(() => {
        const next = reducedMotion();
        if (next === reduced) return;
        reduced = next;
        change();
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', change, { signal });
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
}
