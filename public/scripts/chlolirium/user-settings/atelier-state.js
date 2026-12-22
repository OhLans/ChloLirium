import { eventSource, event_types, getCurrentChatId, saveSettingsDebounced } from '../../../script.js';
import { power_user as prefs } from '../../power-user.js';
import { applyChatAppearance, chatAppearanceChanged, chatSizeControls, chatSurfaceChoices } from '../moonlit-echoes/src/services/chat-controls.js';
import { artStyles, speakers } from '../moonlit-echoes/src/services/chat-art.js';
import { cleanLook, cleanOverrides, effectiveAppearance, layers, preview, resolveLook } from '../moonlit-echoes/src/services/atelier.js';
import { getSettings } from '../moonlit-echoes/src/services/settings-service.js';
import { chatColors } from '../moonlit-echoes/src/services/chat-colors.js';

export const badgeKeys = { opacity: 'badge', revealOnHover: 'hover', color: 'badgeColor', fadeIn: 'fadeIn', fadeOut: 'fadeOut', fadeCurve: 'fadeCurve' };
const switches = [
    ['nums', 'mesIDDisplayEnabled', 'mesIDDisplay_enabled', 'no-mesIDDisplay'],
    ['time', 'messageTimestampsEnabled', 'timestamps_enabled', 'no-timestamps'],
    ['tokens', 'messageTokensEnabled', 'message_token_count_enabled', 'no-tokenCount'],
];

const past = [];
const future = [];
let drag;
export const scope = () => layers(prefs);
export const styleName = () => document.getElementById('chat_display')?.selectedOptions[0]?.textContent || 'Chat';
export const chatName = () => getCurrentChatId() || 'Current chat';

export function savedPresets(create = false) {
    if (!create) return prefs.chat_atelier?.presets ?? [];
    const db = prefs.chat_atelier ??= {};
    return db.presets ??= [];
}

function shared() {
    const base = prefs.chat_appearance;
    const style = prefs.chat_display;
    const values = { ...base.atelier, dim: base.dim, position: base.position };
    for (const k of Object.keys(chatSizeControls)) values[k] = base[k];
    for (const [k, field] of Object.entries(badgeKeys)) values[field] = base.messageControls[k];
    for (const role of speakers) {
        values[role + 'Frame'] = base.decorations[role];
        if (artStyles.includes(style)) values[role + 'Art'] = base.illustrations[style][role];
    }
    return values;
}

export function ownValues() {
    const { scope: kind, own } = scope();
    return kind === 'shared' ? shared() : own;
}

export function currentValues() {
    const theme = getSettings() || {};
    const mobile = matchMedia('(max-width: 1000px)').matches;
    const look = resolveLook(prefs);
    const current = effectiveAppearance(prefs, look);
    const colors = chatColors(look, prefs, theme.sheldBackgroundColor);
    const style = prefs.chat_display;
    // Whisper, Hush and Veil have a smaller default gap on the continuous sheet.
    const spacing = look.surface === 'canvas' && [4, 5, 8].includes(style) ? 10 : 16;
    const values = {
        glass: true, blur: Number(theme[mobile ? 'mobileSheldBlurStrength' : 'sheldBlurStrength'] ?? 3),
        wallOpacity: Math.round(Number(theme['customCSS-bg-opacity'] ?? 1) * 100), sceneBlur: Number(theme['customCSS-bg-blur'] ?? 0),
        width: prefs.chat_width, spacing, pad: 16, line: 153, para: 10, fontSize: parseInt(theme.messageTextFontSize) || 15,
        nameSize: 16,
        align: 'left', showNames: true, marks: true, quick: true, follow: true, showAvatar: !current.hideAvatars[style],
        avatarSize: parseInt(theme['custom-ChatAvatar']) || 40, portraitHeight: parseInt(theme[mobile ? 'custom-EchoAvatarMobileHeight' : 'custom-EchoAvatarHeight']) || (mobile ? 250 : 300),
        portraitWidth: style === 6 ? 21 : parseInt(theme[mobile ? 'custom-EchoAvatarMobileWidth' : 'custom-EchoAvatarWidth']) || 25,
        bannerWidth: style === 8 ? 65 : parseInt(theme.customWhisperAvatarWidth) || 100,
        shape: prefs.avatar_style,
        ...Object.fromEntries(switches.map(([key, , native]) => [key, !!prefs[native]])),
        ...shared(), ...look, ...colors.values, suppressed: colors.suppressed, colorSources: colors.sources,
    };
    return values;
}

function refresh(art = false) {
    applyChatAppearance(prefs);
    if (art) window.updateAvatars?.();
    saveSettingsDebounced();
}

function replace(raw) {
    const style = prefs.chat_display;
    const { scope: kind, surface } = scope();
    if (kind === 'style') {
        const db = prefs.chat_atelier ??= {};
        const pairs = db.overrides ??= {};
        const values = cleanOverrides(raw, style, surface);
        if (Object.keys(values).length || db.styles?.[style] || (surface === 'canvas' && db.canvas?.[style])) {
            (pairs[style] ??= {})[surface] = values;
        } else if (pairs[style]) {
            delete pairs[style][surface];
            if (!Object.keys(pairs[style]).length) delete pairs[style];
        }
    } else {
        const next = cleanLook(raw, style);
        const base = prefs.chat_appearance;
        delete next.surface;
        for (const k of ['dim', 'position', ...Object.keys(chatSizeControls)]) {
            base[k] = next[k] ?? (k === 'dim' ? 21 : k === 'position' ? 'center' : chatSizeControls[k].fallback);
            delete next[k];
        }
        for (const role of speakers) {
            if (next[role + 'Frame']) base.decorations[role] = next[role + 'Frame'];
            if (next[role + 'Art']) base.illustrations[style][role] = next[role + 'Art'];
            delete next[role + 'Frame'];
            delete next[role + 'Art'];
        }
        for (const [k, field] of Object.entries(badgeKeys)) {
            if (next[field] !== undefined || k === 'color') base.messageControls[k] = next[field] ?? null;
            delete next[field];
        }
        base.atelier = next;
    }
}

function remember() {
    past.push(ownValues());
    if (past.length > 35) past.shift();
    future.length = 0;
}

export function changeLook(patch, source) {
    const { surface, ...changes } = patch;
    const style = prefs.chat_display;
    const navigate = surface && chatSurfaceChoices.includes(style) && surface !== scope().surface;
    if (navigate) {
        clearHistory();
        // Keep the per-style choice in the existing exportable surface map.
        prefs.chat_appearance.surface[style] = surface;
        const legacy = prefs.chat_atelier?.styles?.[style];
        if (legacy && typeof legacy === 'object') delete legacy.surface;
    }
    if (Object.keys(changes).length) {
        if (!source || drag !== source) remember();
        drag = source;
        replace({ ...ownValues(), ...changes });
    } else if (!navigate) return;
    refresh(navigate || Object.keys(changes).some(k => /Art$|Frame$|Icon$|showAvatar/.test(k)));
}

export function resetLook() {
    if (scope().scope === 'shared') return;
    remember();
    replace({});
    refresh(true);
}

export function historyAvailable(redo) {
    return Boolean((redo ? future : past).length);
}

export function travel(redo) {
    const entry = (redo ? future : past).pop();
    if (!entry) return;
    (redo ? past : future).push(ownValues());
    drag = null;
    replace(entry);
    refresh(true);
}

function clearHistory() {
    past.length = future.length = 0;
    drag = null;
}

function setPreview(kind) {
    preview.scope = kind;
    preview.style = prefs.chat_display;
}

export function chooseScope(kind) {
    if (scope().scope === kind) return;
    clearHistory();
    setPreview(kind);
    applyChatAppearance(prefs);
    window.updateAvatars?.();
}

function leaveScope() {
    clearHistory();
    preview.scope = '';
    preview.style = null;
}

export function finishPreview() {
    if (!preview.scope) return clearHistory();
    leaveScope();
    applyChatAppearance(prefs);
    window.updateAvatars?.();
}

// Reuse the native inputs without writing the active pair into the account defaults.
export function bindDisplayControls() {
    const shape = document.getElementById('avatar_style');
    shape.addEventListener('change', event => {
        event.stopImmediatePropagation();
        changeLook({ shape: Number(shape.value) });
    }, true);
    const hide = document.getElementById('hideChatAvatarsEnabled');
    const caption = hide.closest('label').querySelector('small');
    const label = caption.textContent;
    hide.addEventListener('input', event => {
        event.stopImmediatePropagation();
        changeLook({ showAvatar: !event.target.checked });
    }, true);
    for (const [key, id] of switches) {
        document.getElementById(id).addEventListener('input', event => {
            event.stopImmediatePropagation();
            changeLook({ [key]: event.target.checked });
        }, true);
    }
    const sync = () => {
        const v = currentValues();
        for (const [key, id, , cls] of switches) {
            document.getElementById(id).checked = v[key];
            document.body.classList.toggle(cls, !v[key]);
        }
        caption.textContent = scope().scope === 'shared' ? 'Hide avatars by default' : label;
        shape.value = v.shape;
        for (const [i, cls] of ['big-avatars', 'square-avatars', 'rounded-avatars'].entries()) {
            document.body.classList.toggle(cls, v.shape === i + 1);
        }
    };
    document.addEventListener(chatAppearanceChanged, sync);
    sync();
}

export function attachAtelier() {
    document.getElementById('chat_display').addEventListener('change', leaveScope, true);
    document.getElementById('user-settings-block').addEventListener('change', () => { drag = null; }, true);
    eventSource.on(event_types.UI_THEME_CHANGED, finishPreview);
    eventSource.on(event_types.APP_READY, () => applyChatAppearance(prefs));
    const repaint = () => queueMicrotask(() => applyChatAppearance(prefs));
    for (const id of ['main-text', 'quote', 'italics', 'underline', 'shadow', 'user-mes-blur-tint', 'bot-mes-blur-tint']) {
        document.getElementById(id + '-color-picker')?.addEventListener('change', repaint);
    }
    document.addEventListener('themeSettingChanged', event => {
        if (event.detail?.varId === 'sheldBackgroundColor') repaint();
    });
    const shell = document.getElementById('sheld');
    const chat = document.getElementById('chat');
    const resize = new ResizeObserver(() => {
        const outer = shell.getBoundingClientRect();
        const inner = chat.getBoundingClientRect();
        shell.style.setProperty('--atelier-bottom', Math.max(0, outer.bottom - inner.bottom) + 'px');
        shell.style.setProperty('--atelier-top', Math.max(0, inner.top - outer.top) + 'px');
    });
    resize.observe(shell);
    resize.observe(chat);
}
