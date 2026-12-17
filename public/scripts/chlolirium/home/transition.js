// Fade a single opaque painting, never the ancestors of backdrop-filter panels.
// Keep it painted while the chat is being emptied, fetched and laid out.
let painting = '';
let active = false;

function motionEnabled() {
    return !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches
        && !document.body.classList.contains('reduced-motion');
}

async function fade(cover, from, to, duration) {
    cover.style.opacity = String(to);
    if (!motionEnabled()) return;
    const animation = cover.animate([{ opacity: from }, { opacity: to }], { duration, easing: 'ease-in-out' });
    await animation.finished.catch(() => {});
}

// Never block navigation on a broken thumbnail or a suspended animation frame.
async function settle() {
    if (document.hidden) return;
    const images = document.querySelectorAll('#chat .homeCard img, #chat .recentChat img, #chat > .mes:last-child .avatar img');
    const ready = Array.from(images).filter(img => img.offsetWidth && img.loading !== 'lazy')
        .map(img => img.decode().catch(() => {}));
    await Promise.race([
        Promise.all(ready).then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))),
        new Promise(resolve => setTimeout(resolve, 600)),
    ]);
}

export async function finishOpening() {
    const cover = document.getElementById('preloader');
    if (!cover) return;
    try {
        await settle();
        await fade(cover, 1, 0, 410);
    } finally {
        cover.remove();
    }
}

export async function withJournalTransition(operation, returning = false) {
    const home = document.querySelector('#chat > .welcomePanel');
    // Opening a specific recent chat can itself select the character or group.
    // The outer operation owns the cover through both requests.
    const changingView = returning ? !home : !!home;
    if (active || !changingView || document.getElementById('preloader') || document.hidden) {
        return operation();
    }
    active = true;
    const cover = document.createElement('div');
    cover.className = 'chlo-transition';
    cover.setAttribute('aria-hidden', 'true');
    try {
        cover.style.opacity = '0';
        document.body.append(cover);
        const vista = home?.querySelector('.homeVista');
        if (vista) painting = vista.querySelector('.homeArt img:last-child')?.src || '';
        if (painting) {
            const image = new Image();
            image.alt = '';
            image.src = painting;
            image.style.transform = vista?.style.transform || '';
            await Promise.race([image.decode().catch(() => {}), new Promise(resolve => setTimeout(resolve, 200))]);
            if (image.naturalWidth) cover.append(image);
        }
        await fade(cover, 0, 1, 190);
        const result = await operation();
        await settle();
        await fade(cover, 1, 0, 360);
        return result;
    } finally {
        cover.remove();
        active = false;
    }
}
