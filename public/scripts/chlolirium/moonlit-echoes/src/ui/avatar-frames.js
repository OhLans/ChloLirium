const path = (d, props = '') => '<path d="' + d + '" ' + props + '/>';
const circle = (x, y, r, p = '') => '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" ' + p + '/>';
const group = (tf, body, cls = '', a = '') => '<g transform="' + tf + '" class="' + cls + '" ' + a + '>' + body + '</g>';
const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
const sparkle = (x, y, r, i) => group('translate(' + x + ' ' + y + ') scale(' + r / 10 + ')', group('', path('M0 -12Q1 -1 9 0Q1 1 0 12Q-1 1 -9 0Q-1 -1 0 -12Z', 'fill="currentColor" stroke="none"') + circle(0, 0, 1.8, 'fill="#fff7de" stroke="none"'), 'glint', 'style="--delay:-' + i * .61 + 's"'));
const sprig = (x, y, s, ang, draw) => group('translate(' + x + ' ' + y + ') rotate(' + ang + ') scale(' + s + ')', draw);
const butterfly = repeat(2, i => group('scale(' + (i ? -1 : 1) + ' 1)', group('',
    path('M0 0C3 -10 14 -14 15 -13C17 -12 14 -2 9 -1C15 2 9 11 5 9Q1 7 0 0', 'fill="var(--petal)" stroke-width="1.3"') +
  path('M0 0Q6 -4 15 -13M0 0L9 -1M0 0L6 8M0 0Q1 -8 3 -9', 'stroke-width="1"') + circle(10, -6, 1.5, 'fill="#fff8d6" stroke="none"'), 'flutter'))) + path('M0 -5V5', 'stroke="#fff7d9" stroke-width="1.4"');
const flower = repeat(5, i => group('rotate(' + 72 * i + ')', path('M0 0 C-9 -3 -7 -12 0 -11 C9 -11 8 -2 0 0Z', 'fill="var(--petal)" stroke-width="1"'))) + circle(0, 0, 3.8, 'fill="currentColor"') + path('M-3 -1Q3 -5 3 0Q3 3 0 2', 'stroke="var(--petal)" stroke-width="1"');
const leaf = path('M0 0Q-10 -10 -4 -21Q5 -15 0 0Z', 'fill="var(--petal)"') + path('M0 0L-4 -21');
const feather = path('M1 22Q-15 -1 -4 -18L-2 -10L0 -23Q3 -30 11 -33Q17 -21 11 -7L6 -3L10 -4Q10 10 1 22', 'fill="#211a1b" stroke-width="1.2"') + path('M-2 31Q4 -2 11 -31M0 15L7 6M2 8L-5 -3M4 -2L8 -10', 'stroke-width="1.3"');
const petal = path('M0 0Q-10 -1 -8 -9Q0 -14 0 0', 'fill="currentColor" stroke-width="0.5"');
const burst = repeat(6, i => group('rotate(' + 60 * i + ')', path('M0 0V-14M-4 -11L0 -7L4 -11M-2 -5L0 -3L2 -5', 'stroke-width="1.6"')));
const moon = path('M-6 -19A20 20 0 1 0 18 10A23 23 0 0 1-6 -19Z', 'fill="currentColor" stroke="#fff1d3" stroke-width="1"');
function motif(key) {
    switch (key) {
        case 'Butterfly': return sprig(94, 94, 1.35, -28, butterfly) + sprig(24, 22, .86, -32, butterfly) + sprig(109, 64, .55, 36, butterfly);
        case 'Moonlight': return sprig(21, 87, .9, -8, moon) + sparkle(16, 77, 5, 1) + sparkle(85, 16, 10, 2) + sparkle(102, 27, 6, 0) + path('M90 14Q60 -1 34 14M8 47Q3 61 10 79M52 111Q72 115 87 107') + group('', path('M76 104V119') + sparkle(76, 120, 4, 0), 'sway');
        case 'Rose garden': return sprig(95, 93, 1.46, 0, flower) + sprig(76, 104, .82, 35, flower) + sprig(18, 34, .97, 0, flower) + sprig(101, 83, .92, 32, leaf) + sprig(86, 102, 1, -101, leaf) + sprig(20, 33, .88, 57, leaf) + sprig(17, 36, .94, -150, leaf);
        case 'Wisteria': return [[19, 24], [100, 29]].map(([x, y]) => group('translate(' + x + ' ' + y + ')', repeat(3, i => group('translate(' + (i - 1) * 7 + ' ' + (-i * 2) + ')', path('M0 0q-4 14 0 ' + (26 + i * 7)) + repeat(i + 4, j => sprig(j % 2 ? -1 : 1, j * 7, .95 - j * .075, j % 2 ? -55 : 160, petal)), 'sway', 'style="--delay:-' + .8 * i + 's"')))).join('') + path('M14 32Q53 -24 105 35') + sprig(31, 20, .78, 11, flower) + sprig(93, 20, .75, 33, flower);
        case 'Stardust': return group('', repeat(6, i => group('rotate(' + i * 60 + ' 60 60)', sparkle(60, 12, i % 2 ? 7 : 11, i) + sparkle(76, 12, 4, i + 2))), 'orbit');
        case 'Golden thread': return group('', repeat(3, i => group('rotate(' + (i * 60 + 17) + ' 60 60)', '<ellipse cx="60" cy="60" rx="56" ry="45" stroke-width="1.5"/>' + circle(116, 60, 3, 'fill="currentColor"') + circle(4, 60, 2, 'fill="currentColor"'))), 'orbit');
        case 'Frost': return sprig(25, 94, 1.38, 15, burst) + sprig(94, 22, 1, 1, burst) + sprig(107, 46, .65, 22, burst) + path('M15 88Q-8 48 31 16 M85 103Q62 118 36 105');
        case 'Black feathers': return sprig(96, 90, 1.2, 25, group('', feather, 'sway')) + sprig(77, 106, .76, 51, feather) + sprig(18, 31, .91, 18, group('', feather, 'sway'));
        default: return '';
    }
}
function jewels(key) {
    if (key === 'None') return '';
    const rim = circle(60, 60, 47.5, 'stroke-width="1.65"') + circle(60, 60, 51, 'stroke-width="0.9" stroke-dasharray="45 32 17 37" opacity=".8"');
    return '<svg class="jewelry" aria-hidden="true" viewBox="0 0 120 120" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none">' +
    group('', rim, 'halo') + motif(key) +
    [[13, 47, 5], [42, 13, 4], [101, 34, 4], [54, 107, 6], [91, 99, 4], [10, 67, 3]].map((a, i) => sparkle(...a, i)).join('') +
    group('', repeat(7, i => group('rotate(' + i * 51 + ' 60 60)', group('', sparkle(60, 12, i % 2 ? 4 : 6, i), 'trail', 'style="--i:' + i + '"'))), 'surge') + '</svg>';
}

// Only static, local SVG motifs enter the template. A custom frame uses a
// separate raster layer so it can't replace the speaker's native avatar.
const templates = new Map();

function makeLayer(host, fx) {
    const layer = document.createElement('span');
    layer.className = 'chlo-frame';
    layer.ariaHidden = 'true';
    layer.dataset.play = fx.play;
    layer.dataset.design = fx.design;
    for (const [name, value] of Object.entries({ jewel: fx.color, speed: fx.speed / 100, scale: fx.scale / 100, power: fx.power / 100 })) {
        layer.style.setProperty('--' + name, value);
    }
    host.append(layer);
    return layer;
}

// Animations and their keyframes share a tree scope. Use one stylesheet
// for all shadow roots, including the live preview in the editor.
let motionSheet;
function frameRoot(layer) {
    if (layer.shadowRoot) return layer.shadowRoot;
    if (!motionSheet) {
        motionSheet = new CSSStyleSheet();
        motionSheet.replaceSync(`
            .halo, .custom { animation: var(--chlo-static, chlo-breathe var(--span) infinite ease-in-out); }
            .glint {
                animation: var(--chlo-static, chlo-glint calc(var(--span) * .81) infinite ease-in-out);
                animation-delay: var(--delay, 0s);
                transform-origin: 0 0;
            }
            .flutter {
                animation: var(--chlo-static, chlo-wings var(--chlo-wings, calc(var(--span) * .75)) infinite ease-in-out);
                transform-origin: 0 0;
            }
            .orbit {
                transform-origin: 60px 60px;
                animation: var(--chlo-static, chlo-orbit calc(var(--span) * 7) infinite linear);
            }
            .sway {
                transform-box: fill-box;
                transform-origin: top center;
                animation: var(--chlo-static, chlo-sway var(--span) infinite ease-in-out);
                animation-delay: var(--delay, 0s);
            }
            .surge { display: var(--chlo-burst, none); }
            .trail { animation: var(--chlo-static, chlo-drift calc(var(--span) * .49) calc(var(--i) * -.23s) ease-out infinite); }
            .jewelry g, .jewelry.custom { animation-play-state: var(--running); }

            @keyframes chlo-breathe { 0%, 100% { opacity: .68; } 50% { opacity: 1; filter: drop-shadow(0 0 3px currentColor); } }
            @keyframes chlo-glint { 0%, 100% { opacity: .5; transform: scale(.75); } 50% { opacity: 1; transform: scale(1.42); } }
            @keyframes chlo-wings { 0%, 100% { transform: scaleX(1); } 15%, 40% { transform: scaleX(.45); } 25%, 60% { transform: scaleX(.93); } }
            @keyframes chlo-orbit { to { transform: rotate(360deg); } }
            @keyframes chlo-sway { 0%, 100% { transform: rotate(-6deg); } 50% { transform: rotate(9deg); } }
            @keyframes chlo-drift { 0% { transform: translateY(0); opacity: 0; } 30% { opacity: 1; } 100% { opacity: 0; transform: translate(6px, -25px); } }
        `);
    }
    const root = layer.attachShadow({ mode: 'open' });
    root.adoptedStyleSheets = [motionSheet];
    return root;
}

function fillLayer(layer, fx) {
    const root = frameRoot(layer);
    if (fx.design === 'Custom') {
        const image = document.createElement('span');
        image.className = 'jewelry custom';
        image.style.backgroundImage = 'url(' + JSON.stringify(fx.image) + ')';
        image.part.add('jewelry');
        root.append(image);
    } else {
        if (!templates.has(fx.design)) {
            const template = document.createElement('template');
            template.innerHTML = jewels(fx.design);
            template.content.firstElementChild.part.add('jewelry');
            templates.set(fx.design, template.content);
        }
        root.append(templates.get(fx.design).cloneNode(true));
    }
}

export function paintFrame(host, fx) {
    fillLayer(makeLayer(host, fx), fx);
}

// Keep one lightweight host per avatar. SVG changes stay inside the shadow
// root, so scrolling never invalidates selectors across the transcript.
export function observeFrames(chat) {
    const settings = new WeakMap();
    const observer = new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
            const item = settings.get(target);
            if (!item || !target.isConnected) continue;
            const { layer, fx } = item;
            if (isIntersecting) {
                if (!layer.shadowRoot?.firstChild) fillLayer(layer, fx);
            } else layer.shadowRoot?.replaceChildren();
        }
    }, { root: chat, rootMargin: '160px' });

    function clear(host) {
        const item = settings.get(host);
        if (!item) return;
        observer.unobserve(host);
        settings.delete(host);
        item.layer.remove();
    }

    return {
        clear,
        update(host, fx) {
            if (fx?.design === 'None') fx = null;
            const prev = settings.get(host)?.fx;
            if (!prev && !fx) return;
            if (prev && fx && Object.keys(fx).every(key => prev[key] === fx[key])) return;
            clear(host);
            if (fx) {
                settings.set(host, { fx, layer: makeLayer(host, fx) });
                observer.observe(host);
            }
        },
    };
}
