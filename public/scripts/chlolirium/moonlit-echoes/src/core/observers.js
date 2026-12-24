import { activeStyle, effectiveAppearance } from '../services/atelier.js';
import { observeFrames } from '../ui/avatar-frames.js';
import { syncArtSources, updateArtwork } from '../ui/chat-artwork.js';
import { getSettings as getExtensionSettings } from '../services/settings-service.js';

function getAvatarSources(src) {
    if (!src) return null;
    let url;
    try { url = new URL(src, document.baseURI); } catch { return null; }
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== location.origin) return { thumb: src, original: src };

    const local = url.pathname + url.search + url.hash;
    let type, file;
    if (url.pathname === '/thumbnail') {
        type = url.searchParams.get('type');
        file = url.searchParams.get('file'); // Already decoded, including literal percent signs.
    } else {
        for (const [prefix, kind] of [['/characters/', 'avatar'], ['/User%20Avatars/', 'persona']]) {
            if (!url.pathname.startsWith(prefix)) continue;
            type = kind;
            try { file = decodeURIComponent(url.pathname.slice(prefix.length)); } catch { /* Not a managed filename. */ }
            break;
        }
    }
    if (!file || !['avatar', 'persona'].includes(type)) return { thumb: local, original: local };
    const part = encodeURIComponent(file).replace(/'/g, '%27');
    const bust = url.searchParams.has('t') ? `t=${encodeURIComponent(url.searchParams.get('t'))}` : '';
    const folder = type === 'avatar' ? 'characters' : 'User%20Avatars';
    return {
        thumb: `/thumbnail?type=${type}&file=${part}${bust ? '&' + bust : ''}`,
        original: `/${folder}/${part}${bust ? '?' + bust : ''}`,
    };
}

function applyAvatarSources(mes, img, preferOriginal) {
    const src = img.getAttribute('src') || img.getAttribute('data-src');
    const sources = getAvatarSources(src);
    if (!sources) return;
    const { thumb, original } = sources;
    const target = preferOriginal ? original : thumb;
    const previousOriginal = mes.dataset.avatarOriginal;
    for (const [key, css, value] of [['avatarThumb', '--mes-avatar-thumb-url', thumb], ['avatarOriginal', '--mes-avatar-original-url', original], ['avatar', '--mes-avatar-url', target]]) {
        if (mes.dataset[key] === value) continue;
        mes.dataset[key] = value;
        mes.style.setProperty(css, 'url(' + JSON.stringify(value) + ')');
    }
    if (src !== thumb) img.setAttribute('src', thumb);
    if (preferOriginal && original !== thumb) {
        if (img.getAttribute('srcset') !== original) img.setAttribute('srcset', original);
    } else if (previousOriginal && img.getAttribute('srcset') === previousOriginal) {
        img.removeAttribute('srcset');
    }
}

/**
 * Initialize avatar injector observer.
 * Injects avatar URLs into message elements so they can be used in CSS.
 * @returns {function} Function to manually trigger avatar updates.
 */
export function initAvatarInjector(settings) {
    const chat = document.getElementById('chat');
    const frames = observeFrames(chat);
    function sizePortrait(img) {
        if (!img.naturalHeight || !img.naturalWidth) return;
        const mes = img.closest('.mes');
        const ratio = String(img.naturalWidth / img.naturalHeight);
        if (mes && mes.style.getPropertyValue('--mes-art-ratio') !== ratio) mes.style.setProperty('--mes-art-ratio', ratio);
    }
    chat?.addEventListener('load', event => {
        if (event.target.matches?.('.mesAvatarWrapper .avatar img')) sizePortrait(event.target);
    }, true);
    function visualSettings() {
        return settings?.chat_appearance?.decorations ? { ...settings, chat_display: activeStyle(settings), chat_appearance: effectiveAppearance(settings) } : settings;
    }
    function update(messages, current = visualSettings()) {
        const preferOriginal = getExtensionSettings()?.useOriginalAvatarImages === true
            || document.body.matches('.ripplestyle, .echostyle, .veilstyle');
        for (const mes of messages) {
            const img = mes.querySelector('.mesAvatarWrapper .avatar img');
            if (!img) continue;
            applyAvatarSources(mes, img, preferOriginal);
            if (img.complete) sizePortrait(img);
            if (!current?.chat_appearance?.decorations) continue;
            const role = mes.getAttribute('is_user') === 'true' ? 'persona' : 'character';
            updateArtwork(mes, current, role);
            const visible = !current.chat_appearance.hideAvatars[current.chat_display] && current.chat_display !== 2 && !mes.matches('.smallSysMes, [is_system="true"]');
            frames.update(img.parentElement, visible ? current.chat_appearance.decorations[role] : null);
        }
    }

    // Public theme switches explicitly refresh every visible message. Ordinary streamed
    // text, reasoning and timer updates cannot change anyone's portrait.
    const updateAvatars = () => {
        if (!chat) return;
        const current = visualSettings();
        syncArtSources(chat, current);
        update(chat.querySelectorAll(':scope > .mes'), current);
    };
    updateAvatars();
    if (chat) {
        new MutationObserver(records => {
            const changed = new Set();
            for (const { target, addedNodes, removedNodes, attributeName } of records) {
                if (attributeName === 'is_user' || attributeName === 'is_system') {
                    if (target.parentElement === chat) changed.add(target);
                    continue;
                }
                if (removedNodes.length && (target === chat || target.matches?.('.mes, .mesAvatarWrapper'))) {
                    for (const node of removedNodes) {
                        if (!(node instanceof Element) || node.isConnected) continue;
                        if (node.matches('.mes, .mesAvatarWrapper')) {
                            const host = node.querySelector('.avatar');
                            if (host) frames.clear(host);
                        } else if (node.matches('.avatar')) frames.clear(node);
                    }
                }
                if (target === chat) {
                    for (const node of addedNodes) if (node instanceof Element && node.matches('.mes')) changed.add(node);
                } else if (target instanceof Element) {
                    if (target.closest('.mesAvatarWrapper') || (target.matches('.mes') && [...addedNodes].some(n => n instanceof Element && n.matches('.mesAvatarWrapper')))) {
                        const mes = target.closest('.mes');
                        if (mes?.parentElement === chat) changed.add(mes);
                    }
                }
            }
            if (changed.size) update(changed);
        }).observe(chat, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'data-src', 'is_user', 'is_system'] });
    }
    window.updateAvatars = updateAvatars;
    return updateAvatars;
}

/** Keep the theme's spacing equal to the real composer's border box, including when it is replaced. */
export function initFormSheldHeightMonitor() {
    const shell = document.getElementById('sheld');
    const rootStyle = document.documentElement.style;
    let form = null;
    function write(height) {
        if (height > 0 && rootStyle.getPropertyValue('--formSheldHeight') !== height + 'px') {
            rootStyle.setProperty('--formSheldHeight', height + 'px');
        }
    }
    const resize = new ResizeObserver(entries => {
        for (const entry of entries) {
            if (entry.target === form) write(entry.borderBoxSize?.[0]?.blockSize ?? form.getBoundingClientRect().height);
        }
    });
    function bind() {
        const next = document.getElementById('form_sheld');
        if (next === form) return;
        resize.disconnect();
        form = next;
        if (form) {
            resize.observe(form, { box: 'border-box' });
            write(form.getBoundingClientRect().height);
        }
    }
    const replace = new MutationObserver(bind);
    function start() {
        bind();
        if (shell) replace.observe(shell, { childList: true });
    }
    function stop() {
        resize.disconnect();
        replace.disconnect();
        form = null;
    }
    start();
    return { update: () => write(document.getElementById('form_sheld')?.getBoundingClientRect().height), start, stop };
}
