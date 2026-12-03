export const chatStyleClasses = ['flatchat', 'bubblechat', 'documentstyle', 'echostyle', 'whisperstyle', 'hushstyle', 'ripplestyle', 'tidestyle'];
export const chatSurfaceChoices = [3, 4, 6];
const alwaysDetached = [1, 7];

export const chatSizeControls = {
    height: { min: 50, max: 100, fallback: 100, suffix: '%' },
    inputWidth: { min: 60, max: 100, fallback: 100, suffix: '%' },
    inputHeight: { min: 0, max: 160, fallback: 0, suffix: 'px' },
    corners: { min: 0, max: 32, fallback: null, suffix: 'px' },
    inputCorners: { min: 0, max: 32, fallback: null, suffix: 'px' },
    inputGap: { min: 0, max: 36, fallback: 16, suffix: 'px' },
};

/** Preserve the legacy choice for the style it was saved with. Document has
 * no message avatars; in that case preserve the choice for Echo instead. */
export function normalizeChatAppearance(value, style, legacyHide) {
    const saved = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    const surface = {};
    const hideAvatars = {};
    for (const id of chatSurfaceChoices) {
        if (saved?.surface?.[id] === 'cards') surface[id] = 'cards';
    }
    for (let id = 0; id < chatStyleClasses.length; id++) {
        if (saved?.hideAvatars?.[id] === true) hideAvatars[id] = true;
    }
    if (!saved && legacyHide === true) hideAvatars[style === 2 ? 3 : (chatStyleClasses[style] ? style : 0)] = true;

    const appearance = { surface, hideAvatars, position: saved?.position === 'right' ? 'right' : 'center' };
    for (const [key, { min, max, fallback }] of Object.entries(chatSizeControls)) {
        const number = saved?.[key];
        appearance[key] = Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
    }
    return appearance;
}

export function chatSurfaceForStyle(appearance, style) {
    return alwaysDetached.includes(style) || (chatSurfaceChoices.includes(style) && appearance.surface[style] === 'cards') ? 'cards' : 'canvas';
}

export const chatAppearanceChanged = 'chlo:chat-appearance-changed';

/** Layout is account state. The old checkbox, class and settings key remain
 * the live value for the selected style, including for installed add-ons. */
export function applyChatAppearance(settings) {
    const style = settings.chat_display;
    const appearance = normalizeChatAppearance(settings.chat_appearance, style, settings.hideChatAvatars_enabled);
    settings.chat_appearance = appearance;
    const hide = appearance.hideAvatars[style] === true;
    settings.hideChatAvatars_enabled = hide;
    document.body.classList.toggle('hideChatAvatars', hide);
    document.body.dataset.chatSurface = chatSurfaceForStyle(appearance, style);
    document.body.dataset.chatPosition = appearance.position;
    const checkbox = document.getElementById('hideChatAvatarsEnabled');
    if (checkbox instanceof HTMLInputElement) {
        checkbox.checked = hide;
        checkbox.disabled = style === 2;
    }

    const shell = document.getElementById('sheld');
    const properties = {
        '--chlo-chat-height-scale': appearance.height / 100,
        '--chlo-composer-width': `${appearance.inputWidth}%`,
        '--chlo-composer-height': `${appearance.inputHeight}px`,
        '--chlo-chat-corners': appearance.corners === null ? null : `${appearance.corners}px`,
        '--chlo-composer-corners': appearance.inputCorners === null ? null : `${appearance.inputCorners}px`,
        '--chlo-composer-gap': `${appearance.inputGap}px`,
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
