import { eventSource, event_types, getCurrentChatId, saveSettingsDebounced } from '../../../script.js';
import { power_user as prefs } from '../../power-user.js';
import { applyChatAppearance, chatAppearanceChanged, chatSizeControls, chatSurfaceChoices } from '../moonlit-echoes/src/services/chat-controls.js';
import { artStyles, speakers } from '../moonlit-echoes/src/services/chat-art.js';
import { canvasDefaults, cleanCanvas, cleanLook, effectiveAppearance, layers, preview, resolveLook } from '../moonlit-echoes/src/services/atelier.js';
import { getSettings } from '../moonlit-echoes/src/services/settings-service.js';
import { getAlphaFromRgba, rgbaToHex } from '../moonlit-echoes/src/utils/color.js';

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

function database() {
    const db = prefs.chat_atelier ??= {};
    db.styles ??= {};
    db.presets ??= [];
    return db;
}

export function savedPresets() {
    return database().presets;
}

function shared() {
    const base = prefs.chat_appearance;
    const style = prefs.chat_display;
    const values = { ...base.atelier, dim: base.dim, position: base.position };
    for (const k of Object.keys(chatSizeControls)) values[k] = base[k];
    for (const [k, field] of Object.entries(badgeKeys)) values[field] = base.messageControls[k];
    if (Object.hasOwn(base.hideAvatars, style)) values.showAvatar = !base.hideAvatars[style];
    for (const role of speakers) {
        values[role + 'Frame'] = base.decorations[role];
        if (artStyles.includes(style)) values[role + 'Art'] = base.illustrations[style][role];
    }
    return values;
}

export function ownValues() {
    const { scope: kind, byStyle, canvas } = scope();
    if (kind === 'shared') return shared();
    if (!canvas) return byStyle;
    return cleanCanvas(prefs.chat_atelier?.canvas?.[prefs.chat_display], prefs.chat_display);
}

export function currentValues() {
    const theme = getSettings() || {};
    const tint = theme.sheldBackgroundColor || 'rgba(32, 30, 30, 0.68)';
    const look = resolveLook(prefs);
    const current = effectiveAppearance(prefs, look);
    const style = prefs.chat_display;
    // Whisper, Hush and Veil have a smaller default gap on the continuous sheet.
    const spacing = look.surface === 'canvas' && [4, 5, 8].includes(style) ? 10 : 16;
    const values = {
        glass: true, opacity: Math.round(getAlphaFromRgba(tint) * 100),
        tint: rgbaToHex(tint) || '#201e1e', blur: Number(theme[matchMedia('(max-width: 1000px)').matches ? 'mobileSheldBlurStrength' : 'sheldBlurStrength'] ?? 3),
        wallOpacity: Math.round(Number(theme['customCSS-bg-opacity'] ?? 1) * 100), sceneBlur: Number(theme['customCSS-bg-blur'] ?? 0),
        width: prefs.chat_width, spacing, pad: 16, line: 153, para: 10, fontSize: parseInt(theme.messageTextFontSize) || 15,
        nameSize: 16, ink: rgbaToHex(prefs.main_text_color) || '#fff4ea', accent: rgbaToHex(prefs.quote_text_color) || '#f6d4c3',
        align: 'left', showNames: true, marks: true, quick: true, follow: true, showAvatar: !current.hideAvatars[style],
        avatarSize: parseInt(theme['custom-ChatAvatar']) || 40, portraitHeight: parseInt(theme['custom-EchoAvatarHeight']) || 300,
        portraitWidth: style === 6 ? 21 : parseInt(theme['custom-EchoAvatarWidth']) || 25,
        bannerWidth: style === 8 ? 65 : parseInt(theme.customWhisperAvatarWidth) || 100,
        shape: prefs.avatar_style,
        ...Object.fromEntries(switches.map(([key, , native]) => [key, !!prefs[native]])),
        ...shared(), ...look,
    };
    return values;
}

function refresh(art = false) {
    applyChatAppearance(prefs);
    if (art) window.updateAvatars?.();
    saveSettingsDebounced();
}

// Keep the native values authoritative for existing fields. Only overrides
// and user presets live outside the exportable theme.
function saveLayer(store, values) {
    if (Object.keys(values).length) store[prefs.chat_display] = values;
    else delete store[prefs.chat_display];
}

function replace(raw, surfaces) {
    const style = prefs.chat_display;
    const next = cleanLook(raw, style);
    if (scope().scope === 'style') {
        const db = database();
        if (scope().canvas) saveLayer(db.canvas ??= {}, cleanCanvas(raw, style));
        else saveLayer(db.styles, next);
    } else {
        const base = prefs.chat_appearance;
        // Preserve the saved per-layout choices of older themes until an
        // explicit Shared surface edit. Undo restores the entire original map.
        if (surfaces) base.surface = surfaces;
        if (next.surface) for (const id of chatSurfaceChoices) base.surface[id] = next.surface;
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
        if (next.showAvatar !== undefined && ![2, 3, 6].includes(style)) base.hideAvatars[style] = !next.showAvatar;
        delete next.showAvatar;
        for (const [k, field] of Object.entries(badgeKeys)) {
            if (next[field] !== undefined || k === 'color') base.messageControls[k] = next[field] ?? null;
            delete next[field];
        }
        base.atelier = next;
    }
}

function snapshot() {
    const { scope: kind, byStyle } = scope();
    if (kind === 'style') {
        const style = prefs.chat_display;
        return { byStyle, canvas: cleanCanvas(prefs.chat_atelier?.canvas?.[style], style) };
    }
    return { values: shared(), surfaces: { ...prefs.chat_appearance.surface } };
}

function remember() {
    past.push(snapshot());
    if (past.length > 35) past.shift();
    future.length = 0;
}

export function changeLook(patch, source) {
    const style = prefs.chat_display;
    const navigate = Object.hasOwn(patch, 'surface') && canvasDefaults[style];
    // Entering or leaving a bubble Canvas must not set the surface of every
    // other layout. Save the choice separately before applying preset fields.
    if (navigate && scope().scope !== 'style' && (patch.surface === 'canvas' || scope().canvas)) {
        clearHistory();
        setPreview('style');
    }
    if (!source || drag !== source) remember();
    drag = source;
    setPreview(scope().scope);
    if (navigate && scope().scope === 'style') {
        const { surface, ...rest } = patch;
        if (style !== 2) saveLayer(database().styles, cleanLook({ ...scope().byStyle, surface }, style));
        patch = rest;
    }
    const next = { ...ownValues(), ...patch };
    for (const key of Object.keys(patch)) if (patch[key] === undefined) delete next[key];
    replace(next);
    refresh(Object.keys(patch).some(k => /Art$|Frame$|showAvatar/.test(k)));
}

export function resetLook() {
    remember();
    setPreview(scope().scope);
    replace(preview.scope === 'shared' ? { surface: 'cards' } : {});
    refresh(true);
}

export function historyAvailable(redo) {
    return Boolean((redo ? future : past).length);
}

export function travel(redo) {
    const entry = (redo ? future : past).pop();
    if (!entry) return;
    (redo ? past : future).push(snapshot());
    if (entry.byStyle) {
        const db = database();
        saveLayer(db.styles, entry.byStyle);
        if (db.canvas) saveLayer(db.canvas, entry.canvas);
    } else replace(entry.values, entry.surfaces);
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
    if (!preview.scope) return;
    leaveScope();
    applyChatAppearance(prefs);
    window.updateAvatars?.();
}

// Native controls keep their normal handlers for account preferences. A
// local edit changes only the overlay and restores the account value on exit.
export function bindDisplayControls() {
    const shape = document.getElementById('avatar_style');
    shape.addEventListener('change', event => {
        if (scope().scope === 'shared' && prefs.chat_appearance.atelier?.shape === undefined) return;
        event.stopImmediatePropagation();
        changeLook({ shape: Number(shape.value) });
    }, true);
    document.getElementById('hideChatAvatarsEnabled').addEventListener('input', event => {
        if (scope().scope === 'shared') return;
        event.stopImmediatePropagation();
        changeLook({ showAvatar: !event.target.checked });
    }, true);
    for (const [key, id] of switches) {
        document.getElementById(id).addEventListener('input', event => {
            if (scope().scope === 'shared' && prefs.chat_appearance.atelier?.[key] === undefined) return;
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
    document.getElementById('user-settings-block').addEventListener('change', () => { drag = null; });
    eventSource.on(event_types.UI_THEME_CHANGED, finishPreview);
    eventSource.on(event_types.APP_READY, () => applyChatAppearance(prefs));
    for (const id of ['main-text-color-picker', 'quote-color-picker']) {
        document.getElementById(id)?.addEventListener('change', () => {
            if (scope().canvas) queueMicrotask(() => applyChatAppearance(prefs));
        });
    }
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
