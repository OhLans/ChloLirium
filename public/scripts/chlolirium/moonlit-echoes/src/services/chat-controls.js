import { normalizeSpeakerDefaults } from '../../../speaker-styles/model.js';
import { activeStyle, activeSurface, museStyle, phoneLayout, chatSurfaceChoices, cleanLook, effectiveAppearance, paintLook, resolveLook, surfaces } from './atelier.js';
import { illustrated, normalizeChatArt } from './chat-art.js';

// Preserve the public numeric IDs. Zero was Flat and now opens Hush.
export function resolveChatStyle(style) {
    return Number.isInteger(style) && style > 0 && style < chatStyleClasses.length ? style : 5;
}

export const chatStyleClasses = ['flatchat', 'bubblechat', 'documentstyle', 'echostyle', 'whisperstyle', 'hushstyle', 'ripplestyle', 'tidestyle', 'veilstyle'];
export { chatSurfaceChoices, chatSurfaceForStyle } from './atelier.js';

export const chatSizeControls = {
    height: { min: 50, max: 100, fallback: 100, suffix: '%' },
    inputWidth: { min: 60, max: 100, fallback: 100, suffix: '%' },
    inputHeight: { min: 0, max: 160, fallback: 0, suffix: 'px' },
    corners: { min: 0, max: 32, fallback: null, suffix: 'px' },
    inputCorners: { min: 0, max: 32, fallback: null, suffix: 'px' },
    inputGap: { min: 0, max: 36, fallback: 16, suffix: 'px' },
};

export const phoneMessageOptions = {
    tokens: 'Hide token counts',
    numbers: 'Hide message numbers',
    actions: 'Hide message actions',
    swipes: 'Hide past swipe counters',
};

export const messageControlRanges = {
    opacity: { min: 0, max: 100, fallback: 93, suffix: '%' },
    fadeIn: { min: 0, max: 1500, step: 25, fallback: 150, suffix: ' ms' },
    fadeOut: { min: 0, max: 1500, step: 25, fallback: 250, suffix: ' ms' },
};

export const messageFadeCurves = ['ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out'];

function normalizeMessageControls(saved) {
    const color = typeof saved?.color === 'string' && /^#[\da-f]{6}$/i.test(saved.color) ? saved.color.toLowerCase() : null;
    const controls = {
        color,
        revealOnHover: saved?.revealOnHover === true,
        fadeCurve: messageFadeCurves.includes(saved?.fadeCurve) ? saved.fadeCurve : 'ease',
    };
    for (const [key, { min, max, step = 1, fallback }] of Object.entries(messageControlRanges)) {
        const value = saved?.[key];
        controls[key] = Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value / step) * step)) : fallback;
    }
    return controls;
}

/** Preserve the legacy choice for the style it was saved with. Document has
 * no message avatars; in that case preserve the choice for Echo instead. */
export function normalizeChatAppearance(value, style, legacyHide) {
    const saved = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    const surface = {};
    const hideAvatars = {};
    for (const id of chatSurfaceChoices) {
        const choice = saved?.surface?.[id];
        if (choice === 'air') surface[id] = choice;
        else if ([1, 5, 7, museStyle].includes(id)) {
            if (choice === 'canvas') surface[id] = choice;
        } else if (!saved || choice === 'cards' || (id === 8 && choice !== 'canvas')) surface[id] = 'cards';
    }
    for (let id = 0; id <= museStyle; id++) {
        if (saved?.hideAvatars?.[id] === true) hideAvatars[id] = true;
    }
    if (style === 0 && hideAvatars[0]) hideAvatars[5] = true;
    if (!saved && legacyHide === true) hideAvatars[style === 2 ? 3 : resolveChatStyle(style)] = true;

    // Older themes stored only Cards choices. An explicit Canvas entry
    // distinguishes a saved Veil choice from a theme predating that style.
    if (!surface[8]) surface[8] = 'canvas';
    const dim = Number.isFinite(saved?.dim) ? Math.max(0, Math.min(100, Math.round(saved.dim))) : 21;
    const appearance = { ...normalizeChatArt(saved), dim, surface, hideAvatars, position: ['left', 'right'].includes(saved?.position) ? saved.position : 'center' };
    if (style === 2 && ['cards', 'air'].includes(saved?.surfaceBeforeDocument)) {
        appearance.surfaceBeforeDocument = saved.surfaceBeforeDocument;
    }
    if (Number.isInteger(saved?.phoneStyle) && saved.phoneStyle > 0 && saved.phoneStyle <= museStyle) {
        appearance.phoneStyle = saved.phoneStyle;
        if (surfaces.includes(saved.phoneSurface)) appearance.phoneSurface = saved.phoneSurface;
    }
    if (Array.isArray(saved?.phoneHidden)) {
        appearance.phoneHidden = Object.keys(phoneMessageOptions).filter(key => saved.phoneHidden.includes(key));
    }
    if (saved?.atelier) appearance.atelier = cleanLook(saved.atelier);
    appearance.messageControls = normalizeMessageControls(saved?.messageControls);
    if (saved && Object.hasOwn(saved, 'speakerDefaults')) appearance.speakerDefaults = normalizeSpeakerDefaults(saved.speakerDefaults);
    for (const [key, { min, max, fallback }] of Object.entries(chatSizeControls)) {
        const number = saved?.[key];
        appearance[key] = Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
    }
    return appearance;
}

/** Both the surface buttons and style selector use the same navigation path.
 * Older themes may still have a style-level surface that takes precedence. */
export function selectChatSurface(settings, surface, phone = phoneLayout?.matches) {
    const style = activeStyle(settings, phone);
    if (!surfaces.includes(surface) || !chatSurfaceChoices.includes(style) || activeSurface(settings, phone) === surface) return false;
    if (phone && settings.chat_appearance.phoneStyle) {
        settings.chat_appearance.phoneSurface = surface;
        return true;
    }
    settings.chat_appearance.surface[style] = surface;
    const legacy = settings.chat_atelier?.styles?.[style];
    if (legacy && typeof legacy === 'object') delete legacy.surface;
    return true;
}

/** Carry the current surface only for explicit style switches. Loading a theme
 * still restores its saved choice. Document temporarily renders on Canvas. */
export function selectChatStyle(settings, value, phone = phoneLayout?.matches) {
    if (phone) {
        const appearance = settings.chat_appearance;
        if (value === null) {
            delete appearance.phoneStyle;
            delete appearance.phoneSurface;
        } else {
            // Document renders on Canvas, but switching away returns to the
            // previous surface without touching any desktop style's choice.
            appearance.phoneSurface = activeStyle(settings, phone) === 2
                ? appearance.phoneSurface ?? appearance.surfaceBeforeDocument ?? 'canvas'
                : activeSurface(settings, phone);
            appearance.phoneStyle = value === museStyle ? value : resolveChatStyle(value);
        }
        return;
    }
    const style = resolveChatStyle(value);
    if (settings.chat_display === style) return;
    const appearance = settings.chat_appearance;
    const surface = settings.chat_display === 2 ? appearance.surfaceBeforeDocument ?? 'canvas' : activeSurface(settings, phone);
    settings.chat_display = style;
    if (style === 2) {
        appearance.surfaceBeforeDocument = surface;
    } else {
        delete appearance.surfaceBeforeDocument;
        selectChatSurface(settings, surface, phone);
    }
}

export const chatAppearanceChanged = 'chlo:chat-appearance-changed';

/** Layout is part of the theme preview. The old checkbox, class and settings key remain
 * the live value for the selected style, including for installed add-ons. */
export function applyChatAppearance(settings) {
    settings.chat_appearance = normalizeChatAppearance(settings.chat_appearance, settings.chat_display, settings.hideChatAvatars_enabled);
    const style = activeStyle(settings);
    const look = resolveLook(settings);
    const appearance = effectiveAppearance(settings, look);
    const hide = illustrated(style) || appearance.hideAvatars[style] === true;
    document.body.style.setProperty('--chlo-scenery-dim', appearance.dim + '%');
    if (!phoneLayout?.matches || !settings.chat_appearance.phoneStyle) settings.hideChatAvatars_enabled = hide;
    document.body.classList.toggle('hideChatAvatars', hide);
    if (document.body.dataset.chatSurface !== look.surface) document.body.dataset.chatSurface = look.surface;
    if (document.body.dataset.chatPosition !== appearance.position) document.body.dataset.chatPosition = appearance.position;
    document.getElementById('chat')?.classList.toggle('chlo-message-controls-on-hover', appearance.messageControls.revealOnHover);
    const checkbox = document.getElementById('hideChatAvatarsEnabled');
    if (checkbox instanceof HTMLInputElement) {
        checkbox.checked = hide;
        checkbox.toggleAttribute('disabled', style === 2 || illustrated(style));
    }

    const shell = document.getElementById('sheld');
    if (shell) paintLook(shell, look, { ...settings, chat_display: style });
    const controls = appearance.messageControls;
    const properties = {
        '--chlo-chat-height-scale': appearance.height / 100,
        '--chlo-composer-width': `${appearance.inputWidth}%`,
        '--chlo-composer-height': `${appearance.inputHeight}px`,
        '--chlo-chat-corners': appearance.corners === null ? null : `${appearance.corners}px`,
        '--chlo-composer-corners': appearance.inputCorners === null ? null : `${appearance.inputCorners}px`,
        '--chlo-composer-gap': `${appearance.inputGap}px`,
        '--chlo-message-badge-color': controls.color,
        '--chlo-message-badge-opacity': `${controls.opacity}%`,
        '--chlo-message-fade-in': `${controls.fadeIn}ms`,
        '--chlo-message-fade-out': `${controls.fadeOut}ms`,
        '--chlo-message-fade-curve': controls.fadeCurve,
    };
    if (shell) for (const [name, value] of Object.entries(properties)) {
        if (value === null) shell.style.removeProperty(name);
        else shell.style.setProperty(name, String(value));
    }
    document.dispatchEvent(new Event(chatAppearanceChanged));
}

/**
 * Shared access to the host chat controls the extension augments.
 *
 * TauriTavern's panel runtime keeps closed settings drawers detached from the
 * document tree, so `document.getElementById` misses `#chat_display` while
 * its drawer is parked. The node itself stays alive, so once the chat display
 * switcher has resolved it we keep a reference for the rest of the session.
 *
 * @type {{ chatDisplaySelect?: HTMLSelectElement }}
 */
const chatControls = {};

/**
 * Publish the `#chat_display` element resolved by the chat display switcher.
 *
 * @param {HTMLSelectElement} chatDisplaySelect - Live chat display select element.
 */
export function registerChatDisplaySelect(chatDisplaySelect) {
    chatControls.chatDisplaySelect = chatDisplaySelect;
}

/**
 * Resolve the live `#chat_display` element even when its settings drawer is
 * currently detached from the document.
 *
 * @returns {HTMLSelectElement|null} The select element, or null when it has
 * never been reachable during this session.
 */
export function getChatDisplaySelect() {
    return document.getElementById('chat_display') ?? chatControls.chatDisplaySelect ?? null;
}
