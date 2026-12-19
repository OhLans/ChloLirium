import { artStyles, speakers } from '../services/chat-art.js';

function imageValue(art) {
    if (!art) return '';
    const image = art.image || (art.source !== 'portrait' ? new URL('../../theme/' + art.source + '.webp', import.meta.url).href : '');
    return image ? 'url(' + JSON.stringify(image) + ')' : '';
}

// Store a custom image only once. A long transcript can contain thousands
// of turns, all using the same two image assets for a given layout.
export function syncArtSources(chat, settings) {
    const current = settings?.chat_appearance?.illustrations?.[settings.chat_display];
    for (const role of speakers) {
        chat.style.setProperty('--chlo-' + role + '-image', imageValue(current?.[role]));
    }
}

export function paintArtwork(node, art, role) {
    const properties = {
        x: art.x + '%',
        y: art.y === null ? 'var(--customWhisperAvatarAlign, center)' : art.y + '%',
        zoom: art.zoom / 100,
        fade: art.fade + '%',
        opacity: art.opacity / 100,
        ratio: art.image ? art.ratio : art.source === 'portrait' ? 'var(--mes-art-ratio, .667)' : 1,
        flip: art.flip ? -1 : 1,
        // A transform mirrors the mask as well. Keep the fade next to the text.
        left: art.flip ? 'right' : 'left',
        right: art.flip ? 'left' : 'right',
        height: art.height + 'px',
        source: role ? 'var(--chlo-' + role + '-image, var(--mes-avatar-url))' : imageValue(art) || 'var(--mes-avatar-url)',
    };
    for (const [key, value] of Object.entries(properties)) {
        const name = '--chlo-art-' + key;
        if (node.style.getPropertyValue(name) !== String(value)) node.style.setProperty(name, value);
    }
}

export function updateArtwork(mes, settings, role) {
    const style = settings.chat_display;
    const active = artStyles.includes(style) && !mes.matches('.smallSysMes, [is_system="true"]');
    let mount = mes.querySelector(':scope > .chlo-artwork, :scope > .mes_block > .chlo-artwork');
    if (!active) {
        mount?.remove();
        return;
    }
    if (!mount) {
        mount = document.createElement('div');
        mount.className = 'chlo-artwork';
        const move = document.createElement('button');
        move.className = 'chlo-art-adjust';
        move.type = 'button';
        move.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M9 12h6m-3-3v6"/></svg>';
        mount.append(move);
    }
    const text = style === 3 && mes.querySelector(':scope > .mes_block > .mes_text');
    if (text) {
        if (mount.nextElementSibling !== text) text.before(mount);
    } else if (mount.parentElement !== mes) mes.append(mount);
    const label = role === 'persona' ? 'Adjust persona artwork' : 'Adjust character artwork';
    mount.firstElementChild.setAttribute('aria-label', label);
    mount.firstElementChild.title = label;
    paintArtwork(mes, settings.chat_appearance.illustrations[style][role], role);
}
