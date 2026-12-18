/** Batch related UI events. Flush the last update on release, or cancel it on teardown. */
export function createFrameTask(callback) {
    let frame = null;
    function run() {
        frame = null;
        callback();
    }
    const schedule = () => {
        if (frame === null) frame = requestAnimationFrame(run);
    };
    schedule.cancel = () => {
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
    };
    schedule.flush = () => {
        if (frame === null) return;
        schedule.cancel();
        callback();
    };
    return schedule;
}
