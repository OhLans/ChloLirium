const clamp = (value, limit) => Math.max(0, Math.min(value, limit));

export function resetWidget(owner) {
    delete owner.position;
    delete owner.compactPosition;
}

/** The grips face inward so both panels can grow away from the screen edge. */
export function bindWidget(widget, owner, handle, save) {
    const stage = widget.closest('.homeStage');
    const grip = widget.querySelector('.homeResize');
    const recent = widget.classList.contains('homeJournal');
    const compact = () => stage.clientWidth < 610 || stage.clientHeight < 320;
    const key = () => compact() ? 'compactPosition' : 'position';
    const box = () => {
        const bounds = widget.getBoundingClientRect();
        const area = stage.getBoundingClientRect();
        return {
            x: bounds.left - area.left, y: bounds.top - area.top,
            width: bounds.width, height: bounds.height,
        };
    };

    // Percentages of the remaining space keep widgets on screen as the viewport
    // or list height changes. With no override, CSS owns the responsive layout.
    function place() {
        // Default widgets need no layout read while the Journal is mounting.
        const point = owner.position || owner.compactPosition ? owner[key()] ?? {} : {};
        const style = widget.style;
        style.width = point.width ? point.width + 'px' : '';
        style.height = point.height ? point.height + 'px' : '';
        style.maxHeight = point.height ? '100%' : '';
        widget.classList.toggle('homeSized', !!point.height);
        const position = point.corner ?? point;
        if (position.x == null) {
            style.inset = style.transform = '';
            return;
        }
        const x = position.x * 100, y = position.y * 100;
        style.inset = y + '% auto auto ' + x + '%';
        style.transform = 'translate(' + -x + '%, ' + -y + '%)';
    }

    function position(x, y, bounds) {
        // Keep fractional insets through drag, resize and reset. clientHeight
        // rounds the stage and used to accumulate a small offset on every save.
        const area = stage.getBoundingClientRect();
        return {
            x: clamp(x / Math.max(1, area.width - bounds.width), 1),
            y: clamp(y / Math.max(1, area.height - bounds.height), 1),
        };
    }

    function anchored(start) {
        const next = box();
        return position(recent ? start.x : start.x + start.width - next.width, start.y, next);
    }

    function update(start, dx, dy, resize) {
        const point = owner[key()] ??= {};
        if (resize) {
            const minHeight = recent ? 148 : (compact() ? 76 : 146);
            point.width = Math.min(stage.clientWidth, Math.max(recent ? 248 : 116, start.width + (recent ? dx : -dx)));
            point.height = Math.min(stage.clientHeight, Math.max(minHeight, start.height + dy));
            place();
            // The opposite corner stays fixed while the grip follows the pointer.
            point.corner = anchored(start);
        } else {
            delete point.corner;
            Object.assign(point, position(start.x + dx, start.y + dy, start));
        }
        place();
    }

    function resetSize() {
        const point = owner[key()];
        if (!point) return;
        const before = box();
        delete point.width;
        delete point.height;
        delete point.corner;
        place();
        if (point.x != null) {
            Object.assign(point, anchored(before));
            place();
        }
        save();
    }

    grip.title = 'Drag or use arrow keys to resize. Double-click or press Enter to reset size.';
    grip.ondblclick = resetSize;
    for (const target of [handle, grip]) {
        const resize = target === grip;
        let start, moved;
        target.onpointerdown = event => {
            if (event.button !== 0 || !event.isPrimary) return;
            start = { ...box(), id: event.pointerId, left: event.clientX, top: event.clientY };
            moved = false;
            target.setPointerCapture(event.pointerId);
        };
        target.onpointermove = event => {
            if (start?.id !== event.pointerId) return;
            const dx = event.clientX - start.left, dy = event.clientY - start.top;
            if (!moved && Math.hypot(dx, dy) < 5) return;
            moved = true;
            widget.classList.add('homeMoving');
            update(start, dx, dy, resize);
        };
        target.onlostpointercapture = event => {
            if (start?.id !== event.pointerId) return;
            start = null;
            widget.classList.remove('homeMoving');
            if (moved) save();
        };
        target.addEventListener('click', event => {
            if (moved && event.detail) event.stopImmediatePropagation();
            if (resize && !event.detail) resetSize();
            moved = false;
        }, true);
        target.onkeydown = event => {
            const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[event.key];
            if (!step) return;
            event.preventDefault();
            update(box(), resize && !recent ? -step[0] : step[0], step[1], resize);
            save();
        };
    }
    place();
    return place;
}
