import { createFrameTask } from '../../util/frame-task.js';

const clamp = (value, limit) => Math.max(0, Math.min(value, limit));

export function resetWidget(owner) {
    delete owner.position;
    delete owner.compactPosition;
}

/** The grips face inward so both panels can grow away from the screen edge. */
export function bindWidget(widget, owner, handle, save, phone) {
    const stage = widget.closest('.homeStage');
    const grip = widget.querySelector('.homeResize');
    const recent = widget.classList.contains('homeJournal');
    const compact = area => Math.round(area.width) < 610 || Math.round(area.height) < 320;
    const key = area => phone?.matches || compact(area) ? 'compactPosition' : 'position';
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
        const point = owner.position || owner.compactPosition ? owner[key(stage.getBoundingClientRect())] ?? {} : {};
        apply(point);
    }

    function apply(point) {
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
        if (phone?.matches && !point.height) {
            // The unsized phone panel is a flex item below the portraits. Keep
            // its responsive size, but measure movement from the stage origin
            // just like the absolutely positioned, manually resized panel.
            style.inset = '';
            style.transform = `translate(calc(${x}cqw - ${x}% - ${widget.offsetLeft}px), calc(${y}cqh - ${y}% - ${widget.offsetTop}px))`;
            return;
        }
        style.inset = y + '% auto auto ' + x + '%';
        style.transform = 'translate(' + -x + '%, ' + -y + '%)';
    }

    function position(x, y, bounds, area) {
        // Keep fractional insets through drag, resize and reset. clientHeight
        // rounds the stage and used to accumulate a small offset on every save.
        return {
            x: clamp(x / Math.max(1, area.width - bounds.width), 1),
            y: clamp(y / Math.max(1, area.height - bounds.height), 1),
        };
    }

    function anchored(start, next, area) {
        return position(recent ? start.x : start.x + start.width - next.width, start.y, next, area);
    }

    function update(start, dx, dy, resize) {
        // Read the available space once, before writing any size or position.
        const area = stage.getBoundingClientRect();
        const point = owner[key(area)] ??= {};
        if (resize) {
            const minHeight = recent ? 148 : (compact(area) ? 76 : 146);
            point.width = Math.min(area.width, Math.max(recent ? 248 : 116, start.width + (recent ? dx : -dx)));
            point.height = Math.min(area.height, Math.max(minHeight, start.height + dy));
            point.corner = anchored(start, point, area);
        } else {
            delete point.corner;
            Object.assign(point, position(start.x + dx, start.y + dy, start, area));
        }
        apply(point);
    }

    function resetSize() {
        const point = owner[key(stage.getBoundingClientRect())];
        if (!point) return;
        const before = box();
        delete point.width;
        delete point.height;
        delete point.corner;
        apply(point);
        if (point.x != null) {
            Object.assign(point, anchored(before, box(), stage.getBoundingClientRect()));
            apply(point);
        }
        save();
    }

    grip.title = 'Drag or use arrow keys to resize. Double-click or press Enter to reset size.';
    grip.ondblclick = resetSize;
    for (const target of [handle, grip]) {
        const resize = target === grip;
        let start, moved, dx, dy;
        const schedule = createFrameTask(() => {
            if (widget.isConnected) update(start, dx, dy, resize);
        });
        function begin(contact) {
            start = { ...box(), id: contact.pointerId, touch: contact.identifier, left: contact.clientX, top: contact.clientY };
            moved = false;
        }
        function move(contact) {
            dx = contact.clientX - start.left;
            dy = contact.clientY - start.top;
            if (!moved && Math.hypot(dx, dy) < 5) return;
            if (!moved) widget.classList.add('homeMoving');
            moved = true;
            schedule();
        }
        function finish() {
            // A release can arrive before the first scheduled paint.
            schedule.flush();
            start = null;
            widget.classList.remove('homeMoving');
            if (moved) save();
        }

        // WebKit can cancel the pointer stream during a finger drag while
        // continuing to deliver touch events to the original handle.
        const useTouch = recent && 'ontouchstart' in window;
        if (useTouch) {
            const contact = event => Array.from(event.changedTouches).find(touch => touch.identifier === start?.touch);
            target.ontouchstart = event => {
                if (!start && event.touches.length === 1) begin(event.changedTouches[0]);
            };
            target.addEventListener('touchmove', event => {
                const touch = contact(event);
                if (!touch) return;
                if (event.cancelable) event.preventDefault();
                move(touch);
            }, { passive: false });
            target.ontouchend = target.ontouchcancel = event => {
                const touch = contact(event);
                if (!touch) return;
                if (event.type === 'touchend') move(touch);
                finish();
            };
        }
        target.onpointerdown = event => {
            if (start || event.button !== 0 || !event.isPrimary || (useTouch && event.pointerType === 'touch')) return;
            begin(event);
            target.setPointerCapture(event.pointerId);
        };
        target.onpointermove = event => {
            if (start?.id === event.pointerId) move(event);
        };
        target.onlostpointercapture = event => {
            if (start?.id === event.pointerId) finish();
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
