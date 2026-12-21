import { reducedMotion, watchMotion } from '../motion.js';

const worlds = [
    ['The Writer’s Attic', 'Writers-Attic-Champagne'],
    ['The Autumn Kingdom', 'Autumn-Treetops', 'Lakeside-Landing', 'Lantern-Bridge', 'Rose-Gate'],
    ['The Enchanted Garden', 'Rose-Court', 'The-Garden-Keeper', 'Lantern-Walk', 'Gate-of-Two-Seasons-Dusk'],
    ['The Foggy Town', 'Beyond-the-Gates', 'The-Silent-Square', 'The-Ferry-Landing', 'The-Last-Bookshop'],
    [
        'The Eternal Library',
        'The-Last-Bookshop-Interior',
        'The-Hidden-Gallery-Foggy-Town',
        'The-Eternal-Library-Foggy-Town',
        'The-Looking-Glass-Foggy-Town',
        'The-Looking-Glass-Lantern-Lane',
    ],
    ['Afterglow', 'Lantern-Lane', 'The-Book-Cafe', 'Hydrangea-Steps', 'Willow-Promenade'],
];
const titles = {
    'The-Last-Bookshop-Interior': 'Inside the Last Bookshop',
    'The-Looking-Glass-Lantern-Lane': 'The Awakened Mirror',
    'The-Book-Cafe': 'The Book Café',
};
const scenes = worlds.flatMap(([title, ...files], world) =>
    files.map((file) => ({
        file,
        world,
        title: files.length === 1 ? title : titles[file] ?? file.replace(/-(Foggy-Town|Dusk)$/, '').replaceAll('-', ' '),
    })),
);
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

function sceneIndex(file) {
    return Math.max(0, scenes.findIndex(scene => scene.file === file));
}

function artworkUrl(file) {
    return new URL('./art/' + file + '.webp', import.meta.url).href;
}

// Warm only the saved scene. The normal navigation path still owns decode,
// the visible image and any failure notice.
export function preloadScene(file) {
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'image';
    link.href = artworkUrl(scenes[sceneIndex(file)].file);
    link.onload = link.onerror = () => link.remove();
    document.head.append(link);
}

// Only the last decoded painting and its camera survive a round trip.
// Never retain a panel, its widgets or animation callbacks while in chat.
const journeys = new WeakMap();
let parked;

function loadPainting(file) {
    const image = new Image();
    image.alt = '';
    image.src = artworkUrl(file);
    return { image, ready: image.decode().then(() => true, () => false) };
}

export async function holdJourney(panel, savedFile) {
    if (panel) {
        parked = await journeys.get(panel)?.hold();
    } else {
        // Restoring directly into a chat skips Home at startup. Start that
        // first download only on return and share it with the arriving view.
        const file = scenes[sceneIndex(savedFile)].file;
        if (parked?.file !== file) parked = { file, ...loadPainting(file), look: [0, 0] };
    }
    return parked;
}

export function resumeJourney(panel) {
    journeys.get(panel)?.resume();
    if (panel) parked = undefined;
}

function positionCamera(vista, look) {
    vista.style.transform = 'translate(' + look[0] * 5 + 'px,' + look[1] * 4 + 'px)';
}

export function restoreCamera(vista, scene) {
    positionCamera(vista, scene.look);
    vista.classList.toggle('homeRose', scene.rose);
    vista.classList.toggle('homeWarm', scene.warm);
}

export function mountJourney(panel, state, save, signal, journal, defaultScene) {
    const find = (selector) => panel.querySelector(selector);
    const vista = find('.homeVista');
    const art = find('.homeArt');
    const spots = find('.homeSpots');
    const canvas = find('canvas');
    const ctx = canvas.getContext('2d');
    const pause = find('.homePause');
    const guide = find('.homeGuide');
    const guideLabel = guide.querySelector('span');
    const touch = matchMedia('(pointer: coarse)').matches;
    const guideHint = touch ? 'Swipe to follow the butterflies' : guideLabel.textContent;
    let paused = state.paused ?? false;
    let index = sceneIndex(state.scene ?? defaultScene);
    let target = index;
    const returning = parked?.file === scenes[index].file && !parked.image.isConnected ? parked : null;
    parked = undefined;
    let held = false;
    let frame, lastTime, nextDraw, release, travel;
    let artWidth, artHeight;
    let needsDraw = false;
    const canMove = () => !paused && !document.hidden && !reducedMotion();
    let width,
        height,
        time = returning?.time ?? 0;
    let swipe,
        cursor = returning?.look ?? [0, 0];
    const look = [...cursor];
    const stops = worlds.map(([title], world) => {
        const button = document.createElement('button');
        button.title = title;
        button.setAttribute('aria-label', title);
        button.onclick = () => go(scenes.findIndex((scene) => scene.world === world));
        find('.homeRoute').append(button);
        return button;
    });

    function hotspot(name, x, y, size, action) {
        const button = document.createElement('button');
        button.title = name;
        button.setAttribute('aria-label', name);
        Object.assign(button.style, { left: x + '%', top: y + '%', width: size + '%' });
        button.onclick = action;
        spots.append(button);
    }

    function interact(file) {
        spots.replaceChildren();
        if (file === 'Writers-Attic-Champagne') {
            hotspot('Open journal', 82, 53, 9, journal);
            hotspot('Visit the kingdom', 50, 37, 18, () => step(1));
            hotspot('Open lorebooks', 30, 36, 11, () => document.getElementById('WIDrawerIcon')?.click());
            hotspot('Change crystal light', 77, 47, 5, () => vista.classList.toggle('homeRose'));
            hotspot('Stoke the fire', 17, 58, 8, () => vista.classList.toggle('homeWarm'));
            hotspot('Release butterflies', 65, 27, 8, () => {
                if (held || !canMove()) return;
                release = time;
            });
        }
        if (file.startsWith('The-Looking-Glass')) hotspot('Through the looking glass', 50, 49, 30, () => step(1));
        if (file === 'The-Last-Bookshop') hotspot('Enter the bookshop', 89, 55, 16, () => step(1));
    }

    // Decode the destination offscreen. A second request supersedes a slow load.
    let request = 0;
    let reveal, animation;
    async function go(next, direction = 1, restored = null) {
        if (held) return;
        const ticket = ++request;
        target = (next + scenes.length) % scenes.length;
        const { file, title, world } = scenes[target];
        const painting = restored ?? loadPainting(file);
        const { image } = painting;
        if (painting.ready && !await painting.ready) {
            if (ticket === request && !signal.aborted) {
                target = index;
                if (!art.childElementCount) showRetry();
                toastr.warning('Could not load ' + title + '.');
            }
            return;
        }
        // A fast second step can decode before the previous blend is finished.
        // Leave the opaque layer mounted until the current painting covers it.
        if (reveal) await reveal;
        if (signal.aborted || ticket !== request) return;
        const previous = art.lastElementChild;
        const from = scenes[index].file;
        index = target;
        if (file !== (state.scene ?? defaultScene ?? scenes[0].file)) {
            state.scene = file;
            save();
        }
        release = travel = undefined;
        if (previous && canMove()) {
            art.append(image);
            travel = time;
            const glass = file.startsWith('The-Looking-Glass') && from.startsWith('The-Looking-Glass');
            const threshold = from === 'The-Looking-Glass-Lantern-Lane' || from === 'Gate-of-Two-Seasons-Dusk' || from === 'Rose-Gate';
            const duration = glass || threshold ? 980 : 640;
            // These two paintings share a frame. Reveal the street from the
            // butterfly's landing point while the library itself stands still.
            if (glass) {
                animation = image.animate([
                    { clipPath: 'ellipse(0% 0% at 50% 48%)', opacity: .1 },
                    { clipPath: 'ellipse(16% 43% at 50% 48%)', opacity: 1, offset: .78 },
                    { clipPath: 'ellipse(80% 90% at 50% 48%)', opacity: 1 },
                ], { duration, easing: 'ease-in-out' });
            } else {
                const zoom = threshold && direction > 0 ? 1.26 : direction > 0 ? 1.08 : 1.01;
                previous.animate([{ transform: 'scale(1)' }, { transform: 'scale(' + zoom + ')' }], duration);
                animation = image.animate([
                    { opacity: 0, transform: 'scale(' + (direction > 0 ? 1.025 : 1.08) + ')' },
                    { opacity: 1, transform: 'scale(1)' },
                ], { duration, easing: 'ease-in-out' });
            }
            reveal = animation.finished.catch(() => {}).then(() => previous.remove());
        } else {
            art.replaceChildren(image);
        }
        if (restored) restoreCamera(vista, restored);
        else vista.classList.remove('homeRose', 'homeWarm');
        interact(file);
        find('.homeScene span').textContent = title;
        const returnHome = !touch && index === scenes.length - 1;
        guide.classList.remove('homeRetry');
        guide.onclick = () => step(1);
        guideLabel.textContent = returnHome ? 'Return to the attic' : guideHint;
        guide.querySelector('i').className = returnHome ? 'fa-solid fa-rotate-left' : 'fa-solid fa-arrow-up';
        stops.forEach((button, i) => button.setAttribute('aria-current', String(world === i)));
        draw();
    }

    function step(direction) {
        void go(target + direction, direction);
    }

    function showRetry() {
        find('.homeScene span').textContent = scenes[index].title;
        guide.classList.add('homeRetry');
        guideLabel.textContent = 'Retry artwork';
        guide.querySelector('i').className = 'fa-solid fa-rotate-left';
        guide.onclick = () => go(index);
    }

    find('.homePrev').onclick = () => step(-1);
    find('.homeNext').onclick = guide.onclick = () => step(1);
    let lastWheel = -Infinity,
        delta = 0;
    panel.addEventListener(
        'wheel',
        (event) => {
            if (event.ctrlKey || event.target.closest('.homePopover,.homeJournal,.homeCards')) return;
            event.preventDefault();
            // Ignore outward wheel input before it can accumulate or start a cooldown.
            if ((target === 0 && event.deltaY > 0) || (target === scenes.length - 1 && event.deltaY < 0)) {
                delta = 0;
                return;
            }
            if (event.timeStamp - lastWheel < 580) return;
            delta += event.deltaY * (event.deltaMode ? 30 : 1);
            if (Math.abs(delta) < 38) return;
            step(-Math.sign(delta));
            lastWheel = event.timeStamp;
            delta = 0;
        },
        { passive: false, signal },
    );
    let swiped = false;
    vista.onpointerdown = (event) => {
        if (!event.isPrimary || event.button !== 0) return;
        swiped = false;
        swipe = event;
        event.target.setPointerCapture(event.pointerId);
    };
    vista.addEventListener('click', event => {
        if (swiped && event.detail) event.stopPropagation();
        swiped = false;
    }, true);
    vista.onpointercancel = () => (swipe = null);
    vista.onpointerup = (event) => {
        if (!swipe || event.pointerId !== swipe.pointerId) return;
        const x = swipe.clientX - event.clientX,
            y = swipe.clientY - event.clientY;
        const distance = Math.abs(x) > Math.abs(y) ? x : y;
        swiped = Math.abs(distance) > 46;
        if (swiped) step(Math.sign(distance));
        swipe = null;
    };
    panel.addEventListener(
        'pointermove',
        (event) => {
            if (event.pointerType !== 'mouse' || frame == null || event.target.closest('.homeMoving')) return;
            cursor = [1 - (event.clientX / innerWidth) * 2, 1 - (event.clientY / innerHeight) * 2];
        },
        { signal },
    );
    panel.addEventListener(
        'keydown',
        (event) => {
            if (event.defaultPrevented || event.target.closest('.homePopover,.homeStage') || event.altKey || event.ctrlKey) return;
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                step(event.key === 'ArrowLeft' ? -1 : 1);
            }
        },
        { signal },
    );

    const wing = new Path2D(
        'M0,2 C-6,-12 -34,-26 -42,-24 C-40,-9 -37,2 -22,6 C-36,11 -28,29 -17,24 Q-10,24 -7,19 Q-14,30 -14,34 Q-6,29 0,7Z',
    );
    const veins = new Path2D(
        'M0,3Q-14,-13 -39,-22Q-30,-4 0,4Q-19,-2 -33,-3M0,4Q-14,3 -24,6M0,5Q-20,8 -22,20Q-9,14 0,5M0,2Q-5,-7 -9,-7',
    );
    const spark = new Path2D('M0,-1Q.09,-.15 .68,0Q.09,.15 0,1Q-.09,.15 -.68,0Q-.09,-.15 0,-1');
    function halo(rgb) {
        const q = document.createElement('canvas');
        q.height = q.width = 120;
        const ct = q.getContext('2d'),
            r = ct.createRadialGradient(60, 60, 0, 60, 60, 60);
        for (const [pos, op] of [
            [0, 0.87],
            [0.12, 0.52],
            [0.39, 0.19],
            [1, 0],
        ])
            r.addColorStop(pos, 'rgba(' + rgb + ',' + op + ')');
        ct.fillStyle = r;
        ct.fillRect(0, 0, 120, 120);
        return q;
    }
    const colors = [halo('255,172,75'), halo('255,114,181'), halo('147,220,255')];
    function glow(u, v, s, k = 0) {
        ctx.drawImage(colors[k], u - s, v - s, s * 2, s * 2);
    }
    function shine(u, v, l) {
        ctx.save();
        ctx.translate(u, v);
        ctx.scale(l, l);
        ctx.fillStyle = '#fff7de';
        ctx.fill(spark);
        ctx.restore();
    }
    function butterfly(u, v, size, roll, beat, hue, alpha) {
        ctx.save();
        ctx.translate(u, v);
        ctx.rotate(roll);
        ctx.scale(size, size);
        ctx.globalAlpha = alpha * 0.76;
        glow(0, 3, 73, hue);
        ctx.globalAlpha = alpha;
        const flap = 0.27 + 0.73 * Math.pow(0.5 + 0.5 * Math.cos(beat), 0.53);
        for (let n of [-1, 1]) {
            ctx.save();
            ctx.transform(n * flap, n * 0.09 * Math.sin(beat), 0.09, 0.91, 0, 0);
            const grad = ctx.createLinearGradient(-3, 3, -34, -26);
            grad.addColorStop(0, '#fffcebd1');
            grad.addColorStop(0.62, ['#ffc865bb', '#ffb7dfbf', '#b0edffbf'][hue]);
            grad.addColorStop(1, '#fff9f9');
            ctx.lineJoin = 'round';
            ctx.strokeStyle = '#fff0dc';
            ctx.fillStyle = grad;
            ctx.lineWidth = 1.85;
            ctx.fill(wing);
            ctx.stroke(wing);
            ctx.lineWidth = 1.03;
            ctx.stroke(veins);
            ctx.fillStyle = '#fff';
            for (const [x, y, r] of [
                [-34, -12, 1.6],
                [-29, -8, 1.1],
                [-23, 14, 1.6],
                [-18, 19, 1.2],
            ]) {
                ctx.beginPath();
                ctx.arc(x, y, r, 0, 7);
                ctx.fill();
            }
            ctx.restore();
        }
        ctx.fillStyle = '#fff8da';
        ctx.beginPath();
        ctx.ellipse(0, 5, 1.5, 9, 0, 0, 7);
        ctx.fill();
        ctx.restore();
    }
    const swarm = [
        [0.39, 0.61, 0.91, -0.46, 0],
        [0.64, 0.37, 0.66, 0.45, 1],
        [0.54, 0.72, 0.42, 0.34, 0],
        [0.32, 0.43, 0.36, -0.53, 2],
        [0.72, 0.69, 0.54, -0.36, 0],
        [0.22, 0.24, 0.41, 0.31, 1],
        [0.8, 0.48, 0.59, -0.77, 0],
    ];
    let rnd = 901;
    const rand = () => {
        rnd = (rnd * 16807) % 2147483647;
        return rnd / 2147483647;
    };
    const motes = Array.from({ length: 135 }, () => [rand(), rand(), rand(), rand() * 6.29]);
    function draw() {
        needsDraw = document.hidden;
        if (needsDraw || !width || !height || !ctx) return;
        const fog = scenes[index].world === 3;
        const mirror = scenes[index].file.startsWith('The-Looking-Glass');
        const scale = clamp(Math.min(width / 1370, height / 805), 0.59, 1.37);
        const progress = clamp((time - (travel ?? -2)) / 1.3, 0, 1);
        const depth = progress * 2 * Math.PI;
        const burst = clamp((time - (release ?? -5)) / 4, 0, 1);
        const dist = (1 - Math.sin(depth / 2) * 0.68) * (fog ? 0.62 : 1);
        ctx.clearRect(0, 0, width, height);
        ctx.globalCompositeOperation = 'lighter';
        for (const [r, s, h, z] of motes) {
            if (fog && h < 0.7) continue;
            const pulse = (0.55 + 0.45 * Math.sin(time * 1.3 + z)) * h;
            ctx.globalAlpha = 0.17 + 0.64 * pulse;
            const u = width * (r + 0.035 * Math.sin(time * 0.25 + z));
            const v = (height * (s + 0.033 * Math.cos(time * 0.47 + z)) + height - ((time * 5 * h) % height)) % height;
            glow(u, v, 3 + 9 * pulse, fog ? 2 : 0);
            shine(u, v, 1 + pulse * 3);
        }
        const count = fog ? 3 : swarm.length;
        for (let j = 0; j < count + (burst < 1 ? 14 : 0); j++) {
            const [r, s, size, roll, color] = swarm[j % swarm.length];
            const z = j * 1.69;
            let u =
                width * (0.5 + (r - 0.5) * dist + Math.sin(depth + z) * 0.04 + Math.sin(time * 0.64 + z) * 0.032) +
                look[0] * size * 14;
            let v = height * (0.48 + (s - 0.48) * dist + Math.cos(time * 0.87 + z) * 0.049) + look[1] * size * 12;
            const k = scale * size * (0.52 + 0.1 * Math.cos(time * 0.85 + z)) * (dist * 0.67 + 0.33);
            if (j >= count) {
                u = width / 2 + artWidth * 0.15 + Math.cos(z) * burst * width * 0.38;
                v = height / 2 - artHeight * 0.23 + (Math.sin(z) + 0.25) * burst * height * 0.38;
            } else if (mirror && j === 0) {
                const landing = scenes[index].file === 'The-Looking-Glass-Foggy-Town' ? progress : 1;
                u += (width / 2 - u) * landing;
                v += (height * .48 - v) * landing;
            }
            const hue = fog ? 2 : color;
            for (let f = 1; f < 10; f++) {
                const m = ((f + time * 4) % 10) / 10;
                ctx.globalAlpha = (1 - m) * 0.72;
                shine(u + k * (m * 65 * (j % 2 ? -1 : 1) + 18 * Math.sin(m * 4 + z)), v + k * m * 102, (2 + (f % 6)) * k);
            }
            ctx.globalCompositeOperation = 'source-over';
            butterfly(
                u,
                v,
                k,
                roll + 0.24 * Math.cos(time * 0.81 + z),
                time * (6.3 + j * 0.25) + z,
                hue,
                j >= count ? 1 - burst : 0.96,
            );
            ctx.globalCompositeOperation = 'lighter';
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
    }

    // Keep the camera on the display clock. Carry the particle deadline
    // forward so a late frame does not slow the rest of the animation.
    const interval = 1000 / 30;
    function loop(now) {
        const elapsed = clamp(now - lastTime, 0, 90);
        lastTime = now;
        time += elapsed / 1000;
        if (look[0] !== cursor[0] || look[1] !== cursor[1]) {
            const ease = 1 - Math.pow(1 - 0.085, elapsed / interval);
            for (let i = 0; i < 2; i++) {
                const delta = cursor[i] - look[i];
                look[i] = Math.abs(delta) < 0.001 ? cursor[i] : look[i] + delta * ease;
            }
            positionCamera(vista, look);
        }
        if (now >= nextDraw) {
            nextDraw += (1 + Math.floor((now - nextDraw) / interval)) * interval;
            draw();
        }
        frame = requestAnimationFrame(loop);
    }

    function stop() {
        cancelAnimationFrame(frame);
        frame = undefined;
    }

    function sync() {
        stop();
        const reduced = reducedMotion();
        pause.disabled = reduced;
        pause.title = reduced ? 'Reduced motion is enabled' : paused ? 'Resume motion' : 'Pause motion';
        pause.setAttribute('aria-label', pause.title);
        pause.firstElementChild.className = 'fa-solid fa-' + (paused || reduced ? 'play' : 'pause');
        if (needsDraw && !document.hidden) draw();
        if (!canMove()) {
            // Complete the visible blend even if the document clock stops.
            if (art.childElementCount > 1) animation?.finish();
            return;
        }
        if (held || document.querySelector('#preloader, .chlo-transition')) return;
        lastTime = performance.now();
        nextDraw = lastTime + interval;
        frame = requestAnimationFrame(loop);
    }
    pause.onclick = () => {
        state.paused = paused = !paused;
        save();
        sync();
    };
    watchMotion(sync, signal);
    const resize = new ResizeObserver(() => {
        width = vista.clientWidth;
        height = vista.clientHeight;
        const ratio = Math.min(devicePixelRatio, 1.5);
        canvas.width = width * ratio;
        canvas.height = height * ratio;
        ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
        // Match the cover crop in .homeSpots without layout reads in draw().
        artWidth = Math.max(width, (height * 1672) / 941);
        artHeight = artWidth * 941 / 1672;
        spots.style.width = artWidth + 'px';
        draw();
    });
    resize.observe(vista);
    journeys.set(panel, {
        async hold() {
            held = true;
            stop();
            // Drop destinations still decoding. Let an already visible blend
            // finish before handing off its final, unscaled painting.
            if (art.childElementCount) {
                request++;
                target = index;
            }
            if (reveal && art.childElementCount > 1) {
                const finish = () => animation.finish();
                if (!canMove()) finish();
                const timeout = setTimeout(finish, 1000);
                await reveal;
                clearTimeout(timeout);
            }
            const image = art.lastElementChild;
            if (!image?.naturalWidth) return null;
            return {
                image, file: scenes[index].file, look: [...look], time,
                rose: vista.classList.contains('homeRose'),
                warm: vista.classList.contains('homeWarm'),
            };
        },
        resume() {
            if (signal.aborted) return;
            held = false;
            sync();
        },
    });
    signal.addEventListener('abort', () => {
        resize.disconnect();
        stop();
        journeys.delete(panel);
        art.replaceChildren();
    });
    sync();
    // Never leave startup or the chat close operation waiting indefinitely
    // on an image. A late success is still useful until another scene wins.
    const first = go(index, 1, returning);
    let timer;
    const fallback = new Promise(resolve => {
        timer = setTimeout(() => {
            if (!signal.aborted && !art.childElementCount) showRetry();
            resolve();
        }, 1500);
    });
    const ready = Promise.race([first, fallback]).finally(() => clearTimeout(timer));
    return { scenes, go, worlds, ready };
}
