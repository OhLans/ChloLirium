import { reducedMotion, watchMotion } from '../motion.js';
import { savedHomeScene } from './index.js';
import { holdJourney, restoreCamera, resumeJourney } from './journey.js';

// Fade a single opaque painting, never the ancestors of backdrop-filter panels.
let active;

function motionEnabled() {
    return !document.hidden && !reducedMotion();
}

async function fade(cover, from, to, duration) {
    cover.style.opacity = String(to);
    if (!motionEnabled()) return;
    const animation = cover.animate([{ opacity: from }, { opacity: to }], { duration, easing: 'ease-in-out' });
    const controller = new AbortController();
    watchMotion(() => {
        if (!motionEnabled()) animation.finish();
    }, controller.signal);
    try {
        await animation.finished.catch(() => {});
    } finally {
        controller.abort();
    }
}

// Never block navigation on a broken thumbnail or a suspended animation frame.
async function settle() {
    if (document.hidden) return;
    const images = document.querySelectorAll('#chat .homeCard img, #chat .recentChat img, #chat > .mes:last-child .avatar img');
    const ready = Array.from(images).filter(img => img.loading !== 'lazy' && img.offsetWidth)
        .map(img => img.decode().catch(() => {}));
    await new Promise(resolve => {
        let frame;
        let timer = setTimeout(finish, 600);
        function finish() {
            clearTimeout(timer);
            timer = null;
            cancelAnimationFrame(frame);
            document.removeEventListener('visibilitychange', finish);
            resolve();
        }
        document.addEventListener('visibilitychange', finish);
        Promise.all(ready).then(() => {
            if (timer !== null) frame = requestAnimationFrame(() => { frame = requestAnimationFrame(finish); });
        });
    });
}

export async function finishOpening() {
    const cover = document.getElementById('preloader');
    if (!cover) return;
    try {
        await settle();
        await fade(cover, 1, 0, 410);
    } finally {
        cover.remove();
        resumeJourney(document.querySelector('#chat > .welcomePanel'));
    }
}

async function coverJournal(cover, home) {
    const scene = await holdJourney(home, home ? undefined : savedHomeScene());
    if (scene) {
        const vista = document.createElement('div');
        vista.className = 'chlo-painting';
        restoreCamera(vista, scene);
        const art = document.createElement('div');
        art.className = 'chlo-art';
        const image = scene.image.cloneNode();
        art.append(image);
        vista.append(art);
        const decoded = image.decode().then(() => true, () => false);
        if (await Promise.race([decoded, new Promise(resolve => setTimeout(resolve, 200, false))])) {
            cover.append(vista);
        }
    }
    // Mount the complete painting together with its first frame.
    cover.style.opacity = '0';
    document.body.append(cover);
    await fade(cover, 0, 1, 190);
}

export async function withJournalTransition(operation, returning = false) {
    if (active?.revealing) await active.revealing;
    const home = document.querySelector('#chat > .welcomePanel');
    const changingView = returning ? !home : !!home;
    if (!changingView || document.getElementById('preloader') || document.hidden) {
        return operation();
    }

    // A faster second click shares the opening fade. Only the newest
    // selection may reveal the result, even if an old read finishes later.
    if (!active) {
        const cover = document.createElement('div');
        cover.className = 'chlo-transition';
        cover.setAttribute('aria-hidden', 'true');
        active = { cover, ready: coverJournal(cover, home), revision: 0 };
    }
    const transition = active;
    const revision = ++transition.revision;
    try {
        await transition.ready;
        if (revision !== transition.revision) return false;
        const result = await operation();
        if (revision !== transition.revision) return result;
        await settle();
        if (revision !== transition.revision) return result;
        transition.revealing = fade(transition.cover, 1, 0, 360);
        await transition.revealing;
        return result;
    } finally {
        if (revision === transition.revision) {
            transition.cover.remove();
            active = undefined;
            resumeJourney(document.querySelector('#chat > .welcomePanel'));
        }
    }
}
