// The bundled Playwright runner can accept an async predicate's Promise
// before its boolean result is known. Import once, then poll synchronously.
export async function measureStartup(page, url) {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const state = await page.evaluateHandle(async () => {
        const { eventSource, event_types } = await import('/scripts/events.js');
        return { emitted: eventSource.autoFireLastArgs, ready: event_types.APP_READY, times: {} };
    });
    try {
        const sample = await page.waitForFunction(({ emitted, ready, times }) => {
            const now = Math.round(performance.now());
            if (emitted.has(ready)) times.appReadyMs ??= now;
            if (!document.getElementById('preloader')) times.revealMs ??= now;
            // Home inserts the image only after decode. Older builds and
            // restored chats can reach readiness without a Home surface.
            const image = document.querySelector('.homeArt img');
            if (image?.naturalWidth) times.artMs ??= now;
            if (times.appReadyMs === undefined || times.revealMs === undefined) return false;
            if (document.querySelector('.homeArt') && !image?.naturalWidth) return false;
            return { ...times, startupMs: now };
        }, state, { polling: 'raf', timeout: 45000 });
        const result = await sample.jsonValue();
        await sample.dispose();
        return result;
    } finally {
        await state.dispose();
    }
}
