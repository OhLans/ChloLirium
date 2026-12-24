import { eventSource, event_types, getCurrentChatId } from '../../../script.js';
import { power_user as prefs } from '../../power-user.js';
import { applyChatAppearance, chatAppearanceChanged, chatSizeControls, selectChatSurface } from '../moonlit-echoes/src/services/chat-controls.js';
import { artStyles, speakers } from '../moonlit-echoes/src/services/chat-art.js';
import { activeStyle, cleanLook, cleanOverrides, effectiveAppearance, layers, preview, resolveLook } from '../moonlit-echoes/src/services/atelier.js';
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
    const style = activeStyle(prefs);
    const values = { ...base.atelier, dim: base.dim, position: base.position };
    for (const k of Object.keys(chatSizeControls)) values[k] = base[k];
    for (const [k, field] of Object.entries(badgeKeys)) values[field] = base.messageControls[k];
    for (const role of speakers) {
        values[role + 'Frame'] = base.decorations[role];
        if (artStyles.includes(style)) values[role + 'Art'] = base.illustrations[style][role];
    }
    return values;
}

export function ownValues({ scope: kind, own } = scope(), defaults) {
    return kind === 'shared' ? defaults ?? shared() : own;
}

// All mounted controls read the same snapshot on a refresh. Never keep
// resolved values across inputs, theme changes or viewport changes.
const controls = [];
export function bindAppearance(sync) {
    controls.push(sync);
}

export function syncAppearanceControls() {
    const layer = scope();
    const defaults = shared();
    const state = {
        ...layer,
        own: ownValues(layer, defaults),
        values: currentValues(layer, defaults),
    };
    for (const sync of controls) sync(state);
}

export function currentValues(layer = scope(), defaults = shared()) {
    const theme = getSettings() || {};
    const mobile = matchMedia('(max-width: 1000px)').matches;
    const look = resolveLook(prefs, layer);
    const current = effectiveAppearance(prefs, look);
    const colors = chatColors(look, { ...prefs, chat_display: activeStyle(prefs) }, theme.sheldBackgroundColor);
    const style = activeStyle(prefs);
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
        ...defaults, ...look, ...colors.values, suppressed: colors.suppressed, colorSources: colors.sources,
    };
    return values;
}

function refresh(art = false) {
    applyChatAppearance(prefs);
    if (art) window.updateAvatars?.();
}

function replace(raw, { scope: kind, surface }) {
    const style = activeStyle(prefs);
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

function remember(values) {
    past.push(values);
    if (past.length > 35) past.shift();
    future.length = 0;
}

export function changeLook(patch, source) {
    const { surface, ...changes } = patch;
    const navigate = selectChatSurface(prefs, surface);
    if (navigate) clearHistory();
    const keys = Object.keys(changes);
    if (keys.length) {
        const layer = scope();
        const values = ownValues(layer);
        if (!source || drag !== source) remember(values);
        drag = source;
        replace({ ...values, ...changes }, layer);
    } else if (!navigate) return;
    refresh(navigate || keys.some(k => /Art$|Frame$|Icon$|showAvatar/.test(k)));
}

export function resetLook() {
    const layer = scope();
    if (layer.scope === 'shared') return;
    remember(layer.own);
    replace({}, layer);
    refresh(true);
}

export function historyAvailable(redo) {
    return Boolean((redo ? future : past).length);
}

export function travel(redo) {
    const entry = (redo ? future : past).pop();
    if (!entry) return;
    const layer = scope();
    (redo ? past : future).push(ownValues(layer));
    drag = null;
    replace(entry, layer);
    refresh(true);
}

function clearHistory() {
    past.length = future.length = 0;
    drag = null;
}

function setPreview(kind) {
    preview.scope = kind;
    preview.style = activeStyle(prefs);
}

export function chooseScope(kind) {
    if (scope().scope === kind) return;
    clearHistory();
    setPreview(kind);
    refresh(true);
}

function leaveScope() {
    clearHistory();
    preview.scope = '';
    preview.style = null;
}

export function finishPreview() {
    if (!preview.scope && !past.length && !future.length) return;
    const wasShared = preview.scope === 'shared';
    leaveScope();
    if (wasShared) refresh(true);
    else syncAppearanceControls();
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
    bindAppearance(({ values: v, scope: kind }) => {
        for (const [key, id, , cls] of switches) {
            document.getElementById(id).checked = v[key];
            document.body.classList.toggle(cls, !v[key]);
        }
        const title = kind === 'shared' ? 'Hide avatars by default' : label;
        if (caption.textContent !== title) caption.textContent = title;
        shape.value = v.shape;
        for (const [i, cls] of ['big-avatars', 'square-avatars', 'rounded-avatars'].entries()) {
            document.body.classList.toggle(cls, v.shape === i + 1);
        }
    });
}

export function attachAtelier() {
    // jQuery-triggered slash commands bypass native select listeners. Observe
    // the applied style before controls refresh, including on theme restores.
    let style = activeStyle(prefs);
    document.addEventListener(chatAppearanceChanged, () => {
        if (style !== activeStyle(prefs)) {
            style = activeStyle(prefs);
            leaveScope();
        }
        syncAppearanceControls();
    });
    syncAppearanceControls();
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
