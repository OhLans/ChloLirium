import { addInheritance } from './chat-appearance.js';
import { bindAppearance, changeLook } from './atelier-state.js';
import { activeStyle, effectiveAppearance } from '../moonlit-echoes/src/services/atelier.js';
import { power_user } from '../../power-user.js';
import { artStyles, artwork, decoration, designs, illustrated, speakers } from '../moonlit-echoes/src/services/chat-art.js';
import { paintFrame } from '../moonlit-echoes/src/ui/avatar-frames.js';
import { paintArtwork } from '../moonlit-echoes/src/ui/chat-artwork.js';
import { button, element, icon } from './components.js';

function latestTurn(role) {
    const speaker = role === 'persona' ? 'true' : 'false';
    const nodes = document.querySelectorAll('#chat > .mes[is_user="' + speaker + '"]:not(.smallSysMes, [is_system="true"])');
    return nodes[nodes.length - 1];
}

// Bound each theme asset. Decoding and re-encoding also strips metadata,
// embedded animation and any markup from externally supplied images.
async function imageData(file, frame) {
    if (!file || !/^image\/(png|jpeg|webp|avif)$/i.test(file.type) || file.size > 16 * 1024 * 1024) {
        throw new Error('Choose a PNG, JPEG, WebP or AVIF under 16 MB.');
    }
    const bitmap = await createImageBitmap(file);
    try {
        const canvas = document.createElement('canvas');
        const ratio = Math.min(1, (frame ? 384 : 1280) / Math.max(bitmap.width, bitmap.height));
        for (const size of [1, .75, .5, .25]) {
            canvas.width = Math.max(1, Math.round(bitmap.width * ratio * size));
            canvas.height = Math.max(1, Math.round(bitmap.height * ratio * size));
            canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            const data = canvas.toDataURL('image/webp', .88);
            if (data.length <= 350000) return { image: data, ratio: canvas.width / canvas.height };
        }
        throw new Error('This image is too large to store in a theme.');
    } finally {
        bitmap.close();
    }
}

function choices(parent, title, list, selected, pick) {
    const group = element('div', 'chlo-art-choices');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', title);
    for (const [value, label] of list) {
        const item = button(label, () => {
            pick(value);
            [...group.children].forEach(node => node.setAttribute('aria-pressed', String(node === item)));
        });
        item.setAttribute('aria-pressed', String(value === selected));
        group.append(item);
    }
    parent.append(group);
}

function slider(parent, obj, key, title, min, max, paint, units = '%') {
    const row = element('label', 'chlo-appearance-slider');
    const value = element('output');
    const input = element('input');
    input.type = 'range';
    input.setAttribute('aria-label', title);
    input.min = String(min);
    input.max = String(max);
    const sync = () => {
        input.value = String(obj[key] ?? 50);
        value.value = input.value + units;
    };
    sync();
    input.oninput = () => {
        obj[key] = input.valueAsNumber;
        sync();
        paint();
    };
    row.append(element('span', '', title), value, input);
    parent.append(row);
    return sync;
}

function cropControls(body, art, style, src, role, icon) {
    const crop = element('div', 'chlo-art-crop');
    crop.tabIndex = 0;
    crop.classList.toggle('icon', icon);
    const left = style === 6 || (role === 'persona' && [3, 8].includes(style));
    crop.style.setProperty('--chlo-art-side', left ? 'var(--chlo-art-left)' : 'var(--chlo-art-right)');
    crop.setAttribute('role', 'group');
    crop.setAttribute('aria-label', 'Drag or use arrow keys to position artwork');
    crop.classList.toggle('figure', illustrated(style));
    if (illustrated(style)) {
        crop.classList.toggle('on-right', !left);
        const corners = effectiveAppearance(power_user).corners;
        if (corners !== null) crop.style.setProperty('--chlo-chat-corners', corners + 'px');
    }
    crop.style.setProperty('--mes-avatar-url', 'url(' + JSON.stringify(src) + ')');
    const paint = () => paintArtwork(crop, art);
    body.append(crop);
    const sync = [
        slider(body, art, 'zoom', 'Zoom', 100, 300, paint),
        slider(body, art, 'x', 'Horizontal position', 0, 100, paint),
        slider(body, art, 'y', 'Vertical position', 0, 100, paint),
    ];
    if (!illustrated(style)) slider(body, art, 'height', 'Banner height', 78, 180, paint, ' px');
    if (!icon) slider(body, art, 'fade', 'Edge fade', 2, 100, paint);
    if (!icon) slider(body, art, 'opacity', 'Art opacity', 10, 100, paint);
    choices(body, 'Orientation', [[false, 'Original'], [true, 'Flip image']], art.flip, value => {
        art.flip = value;
        paint();
    });
    function adjust(key, delta) {
        const lo = key === 'zoom' ? 100 : 0;
        art[key] = Math.max(lo, Math.min(lo ? 300 : 100, Math.round((art[key] ?? 50) + delta)));
        sync.forEach(fn => fn());
        paint();
    }
    crop.addEventListener('wheel', event => {
        event.preventDefault();
        adjust('zoom', -Math.sign(event.deltaY) * 5);
    }, { passive: false });
    crop.onkeydown = event => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const horizontal = ['ArrowLeft', 'ArrowRight'].includes(event.key);
        adjust(horizontal ? 'x' : 'y', (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1) * (event.shiftKey ? 10 : 2));
    };
    crop.onpointerdown = event => {
        if (event.isPrimary && event.button === 0) crop.setPointerCapture(event.pointerId);
    };
    crop.onpointermove = event => {
        if (!crop.hasPointerCapture(event.pointerId)) return;
        adjust('x', event.movementX * (art.flip ? 1 : -1));
        adjust('y', -event.movementY);
    };
    paint();
}

function frameControls(body, fx, src) {
    const face = element('div', 'chlo-frame-preview');
    face.tabIndex = 0;
    face.style.backgroundImage = 'url(' + JSON.stringify(src) + ')';
    body.append(face);
    const paint = () => {
        face.replaceChildren();
        if (fx.design !== 'None') paintFrame(face, fx);
    };
    const list = fx.image ? [...designs, 'Custom'] : designs;
    const controls = element('div', 'chlo-art-content');
    choices(body, 'Decoration', list.map(name => [name, name]), fx.design, value => {
        fx.design = value;
        controls.hidden = value === 'None';
        paint();
    });
    controls.hidden = fx.design === 'None';
    body.append(controls);
    choices(controls, 'Motion', [['always', 'Always'], ['hover', 'On hover'], ['still', 'Still']], fx.play, value => {
        fx.play = value;
        paint();
    });
    const row = element('label', 'chlo-art-color', 'Frame color');
    const color = element('input');
    color.type = 'color';
    color.value = fx.color;
    color.oninput = () => {
        fx.color = color.value;
        paint();
    };
    row.append(color);
    controls.append(row);
    slider(controls, fx, 'scale', 'Frame size', 85, 125, paint);
    slider(controls, fx, 'power', 'Intensity', 10, 100, paint);
    slider(controls, fx, 'speed', 'Speed', 30, 220, paint);
    paint();
}

function openEditor(frames, initialRole = 'character', initialTurn, icon = false) {
    const style = activeStyle(power_user);
    const appearance = effectiveAppearance(power_user);
    const original = icon ? Object.fromEntries(speakers.map(who => [who, appearance[who + 'Icon'] || artwork(3, { y: 50 }, who)]))
        : frames ? appearance.decorations : appearance.illustrations[style];
    const draft = structuredClone(original);
    let role = initialRole;
    const dialog = element('dialog', 'chlo-art-editor');
    const title = icon ? 'Avatar framing' : frames ? 'Avatar decorations' : illustrated(style) ? 'Portraits' : 'Banners';
    dialog.setAttribute('aria-label', title);
    const header = element('header', 'chlo-art-content');
    header.append(element('h2', '', title));
    const content = element('section', 'chlo-art-content');
    const status = element('div');
    status.setAttribute('role', 'status');
    const footer = element('footer');
    function draw() {
        const entry = draft[role];
        content.replaceChildren();
        const turn = role === initialRole && initialTurn?.dataset.avatarOriginal ? initialTurn : latestTurn(role);
        const src = turn?.dataset.avatarOriginal || '/img/ai4.png';
        if (frames) frameControls(content, entry, src);
        else {
            if (!icon) choices(content, 'Artwork', [['portrait', 'Portrait'], ['magnolias', 'Magnolias'], ['roses', 'Roses']], entry.image ? '' : entry.source, source => {
                entry.source = source;
                entry.image = '';
                draw();
            });
            if (illustrated(style)) content.style.setProperty('--mes-art-ratio', turn?.style.getPropertyValue('--mes-art-ratio') || '');
            if (icon && entry.image) content.append(button('Use original avatar', () => {
                entry.image = '';
                draw();
            }));
            cropControls(content, entry, icon ? 3 : style, src, role, icon);
        }
        const file = element('input');
        file.type = 'file';
        file.accept = 'image/png,image/webp,image/jpeg,image/avif';
        file.hidden = true;
        file.onchange = async () => {
            if (!file.files.length) return;
            try {
                status.textContent = 'Preparing image…';
                const data = await imageData(file.files[0], frames);
                entry.image = data.image;
                if (frames) entry.design = 'Custom';
                else entry.ratio = data.ratio;
                status.textContent = '';
                draw();
            } catch (error) {
                status.textContent = error.message;
            }
        };
        content.append(file, button(frames ? 'Upload custom frame' : 'Choose image', () => file.click()));
        if (frames) content.append(button('Apply to both', () => {
            draft[role === 'persona' ? 'character' : 'persona'] = structuredClone(entry);
            status.textContent = 'Both speakers will use this decoration when you save.';
        }));
        if (frames && (illustrated(style) || style === 2 || power_user.hideChatAvatars_enabled)) {
            content.append(element('small', '', 'Frames appear in styles with visible avatar icons.'));
        }
        content.scrollTop = 0;
    }

    choices(header, 'Speaker', speakers.map(key => [key, key === 'persona' ? 'Persona' : 'Character']), role, key => {
        role = key;
        status.textContent = '';
        draw();
    });
    footer.append(button('Reset', () => {
        draft[role] = icon ? artwork(3, { y: 50 }, role) : frames ? decoration(role) : artwork(style, null, role);
        status.textContent = '';
        draw();
    }), button('Cancel', () => dialog.close()), button('Save', () => {
        const changes = {};
        for (const who of speakers) {
            if (JSON.stringify(original[who]) !== JSON.stringify(draft[who])) changes[who + (icon ? 'Icon' : frames ? 'Frame' : 'Art')] = draft[who];
        }
        if (Object.keys(changes).length) changeLook(changes);
        dialog.close();
    }));
    dialog.append(header, content, status, footer);
    // Interacting with the top-layer editor must not dismiss its parent drawer.
    for (const name of ['pointerdown', 'mousedown', 'touchstart', 'click']) {
        dialog.addEventListener(name, event => event.stopPropagation());
    }
    document.body.append(dialog);
    dialog.onclose = () => dialog.remove();
    draw();
    dialog.showModal();
}

export function mountArtControls(root) {
    const frames = button('Avatar decorations', () => openEditor(true));
    const art = button('Portraits', () => {
        if (artStyles.includes(activeStyle(power_user))) openEditor(false);
    });
    const framing = button('Avatar framing', () => openEditor(false, 'character', null, true));
    for (const [control, key] of [[art, 'Art'], [framing, 'Icon'], [frames, 'Frame']]) {
        const row = element('div', 'atelier-row atelier-art-link');
        row.append(control, icon('chevron-right'));
        addInheritance(row, speakers.map(role => role + key), control.textContent);
        root.append(row);
    }
    bindAppearance(() => {
        const style = activeStyle(power_user);
        const hideAvatar = illustrated(style) || style === 2;
        framing.parentElement.toggleAttribute('hidden', hideAvatar);
        frames.parentElement.toggleAttribute('hidden', hideAvatar);
        art.parentElement.toggleAttribute('hidden', !artStyles.includes(style));
        const title = illustrated(style) ? 'Portraits' : 'Banners';
        if (art.textContent !== title) art.textContent = title;
    });
    document.getElementById('chat').addEventListener('click', event => {
        const target = event.target.closest('.chlo-art-adjust');
        if (!target || !artStyles.includes(activeStyle(power_user))) return;
        event.stopPropagation();
        const turn = target.closest('.mes');
        openEditor(false, turn.getAttribute('is_user') === 'true' ? 'persona' : 'character', turn);
    });
}
