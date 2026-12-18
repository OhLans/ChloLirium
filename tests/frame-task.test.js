import { jest } from '@jest/globals';
import { createFrameTask } from '../public/scripts/util/frame-task.js';
import { bindFloatingPanelDrag } from '../public/scripts/util/floating-panel.js';

describe('frame tasks', () => {
    const queue = new Map();
    const previous = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };

    beforeEach(() => {
        let id = 0;
        globalThis.requestAnimationFrame = callback => {
            queue.set(id, callback);
            return id++;
        };
        globalThis.cancelAnimationFrame = frame => queue.delete(frame);
    });

    afterEach(() => {
        queue.clear();
        for (const [name, value] of Object.entries(previous)) {
            if (value === undefined) delete globalThis[name];
            else globalThis[name] = value;
        }
    });

    function paint() {
        const callbacks = [...queue.values()];
        queue.clear();
        callbacks.forEach(callback => callback());
    }

    test('coalesces a burst even with frame ID zero and defers work scheduled while painting', () => {
        const draw = jest.fn().mockImplementationOnce(() => schedule());
        const schedule = createFrameTask(draw);
        for (let i = 0; i < 90; i++) schedule();
        paint();
        expect(draw).toHaveBeenCalledTimes(1);
        paint();
        expect(draw).toHaveBeenCalledTimes(2);
    });

    test('release flushes the latest position once and cancellation drops pending work', () => {
        let x = 1;
        const move = jest.fn();
        const schedule = createFrameTask(() => move(x));
        schedule();
        x = 42;
        schedule();
        schedule.flush();
        expect(move).toHaveBeenCalledWith(42);
        schedule.flush();
        paint();
        schedule();
        schedule.cancel();
        schedule.flush();
        paint();
        expect(move).toHaveBeenCalledTimes(1);
    });

    test('a floating button commits the final move once and drops a queued drag on teardown', () => {
        const panel = Object.assign(new EventTarget(), {
            closest: () => panel,
            getBoundingClientRect: () => ({ x: 2, y: 4 }),
            setPointerCapture() {},
            releasePointerCapture() {},
        });
        const move = jest.fn((x, y) => ({ x, y }));
        const commit = jest.fn();
        const drag = bindFloatingPanelDrag(panel, { move, commit, activate: jest.fn() });
        const send = (type, x) => panel.dispatchEvent(Object.assign(new Event(type), {
            pointerId: 3, button: 0, clientX: x, clientY: x, isPrimary: true,
        }));

        send('pointerdown', 0);
        for (let x = 1; x <= 90; x++) send('pointermove', x);
        expect(move).not.toHaveBeenCalled();
        paint();
        expect(drag.point).toEqual({ x: 92, y: 94 });
        send('pointermove', 95);
        send('pointerup', 95);
        send('lostpointercapture', 95);
        expect(commit).toHaveBeenCalledWith({ x: 97, y: 99 });

        send('pointerdown', 0);
        send('pointermove', 100);
        drag.cancel();
        paint();
        expect(move).toHaveBeenCalledTimes(2);
        expect(commit).toHaveBeenCalledTimes(1);
        expect(drag.point).toBeUndefined();
    });
});
