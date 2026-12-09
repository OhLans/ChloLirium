/** Connect a floating panel's header and keyboard handle to its placement logic. */
export function bindFloatingPanelDrag(panel, { move, commit }) {
    const header = panel.querySelector('header');
    const handle = header.querySelector('[data-action="move"]');
    let drag;

    header.addEventListener('pointerdown', event => {
        if (drag || !event.isPrimary || event.button !== 0) return;
        const control = event.target.closest('button');
        if (control && control !== handle) return;
        const rect = panel.getBoundingClientRect();
        drag = { id: event.pointerId, x: event.clientX - rect.x, y: event.clientY - rect.y };
        header.setPointerCapture(event.pointerId);
    });
    header.addEventListener('pointermove', event => {
        if (event.pointerId === drag?.id) drag.point = move(event.clientX - drag.x, event.clientY - drag.y);
    });

    function finish(event) {
        if (event.pointerId !== drag?.id) return;
        const { point } = drag;
        drag = undefined;
        if (point) commit(point);
    }

    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) header.addEventListener(event, finish);
    handle.addEventListener('keydown', event => {
        const step = event.shiftKey ? 30 : 8;
        const shift = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
        if (!shift) return;
        event.preventDefault();
        const { x, y } = panel.getBoundingClientRect();
        commit(move(x + shift[0], y + shift[1]));
    });

    return {
        get point() { return drag?.point; },
        cancel() {
            if (!drag) return;
            header.releasePointerCapture(drag.id);
            drag = undefined;
        },
    };
}
