/** Pass activate when the whole panel is a draggable button that also accepts taps. */
export function bindFloatingPanelDrag(panel, { move, commit, activate }) {
    const header = activate ? panel : panel.querySelector('header');
    const handle = activate ? panel : header.querySelector('[data-action="move"]');
    let drag, dragged = false;

    header.addEventListener('pointerdown', event => {
        if (drag || !event.isPrimary || event.button !== 0) return;
        const control = event.target.closest('button');
        if (control && control !== handle) return;
        const { x, y } = panel.getBoundingClientRect();
        drag = { id: event.pointerId, x, y, startX: event.clientX, startY: event.clientY };
        dragged = false;
        header.setPointerCapture(event.pointerId);
    });
    header.addEventListener('pointermove', event => {
        if (event.pointerId !== drag?.id) return;
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (activate && !dragged && Math.hypot(dx, dy) < 6) return;
        dragged = true;
        drag.point = move(drag.x + dx, drag.y + dy);
    });
    if (activate) handle.addEventListener('click', event => {
        // Pointer capture can deliver a click after a drag. Keyboard activation has no click count.
        if (!dragged || event.detail === 0) activate();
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
