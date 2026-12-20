import { characters, eventSource, event_types, getCurrentChatId, saveSettingsDebounced, this_chid } from '../../../script.js';
import { selected_group } from '../../group-chats.js';
import { power_user as prefs, previewChatDisplay } from '../../power-user.js';
import { applyChatAppearance, chatAppearanceChanged, chatSizeControls, chatSurfaceChoices } from '../moonlit-echoes/src/services/chat-controls.js';
import { artStyles, speakers } from '../moonlit-echoes/src/services/chat-art.js';
import { chatKey, cleanLook, effectiveAppearance, layers, preview, resolveLook } from '../moonlit-echoes/src/services/atelier.js';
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
export const chatName = () => preview.label || getCurrentChatId() || 'Current chat';

function database() {
    return prefs.chat_atelier ??= { styles: {}, chats: {}, selected: {}, presets: [] };
}

export function savedPresets() {
    return database().presets;
}

function shared() {
    const base = prefs.chat_appearance;
    const style = prefs.chat_display;
    const values = { ...base.atelier, dim: base.dim, surface: base.surface[style], position: base.position };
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
    const { scope: kind, byStyle, byChat } = scope();
    return kind === 'chat' ? byChat : kind === 'style' ? byStyle : shared();
}

export function currentValues() {
    const theme = getSettings() || {};
    const tint = theme.sheldBackgroundColor || 'rgba(32, 30, 30, 0.68)';
    const look = resolveLook(prefs);
    const current = effectiveAppearance(prefs, look);
    const style = prefs.chat_display;
    const values = {
        wall: 'original', glass: true, opacity: Math.round(getAlphaFromRgba(tint) * 100),
        tint: rgbaToHex(tint) || '#201e1e', blur: Number(theme[matchMedia('(max-width: 1000px)').matches ? 'mobileSheldBlurStrength' : 'sheldBlurStrength'] ?? 3),
        wallOpacity: Math.round(Number(theme['customCSS-bg-opacity'] ?? 1) * 100), sceneBlur: Number(theme['customCSS-bg-blur'] ?? 0),
        width: prefs.chat_width, spacing: 16, pad: 16, line: 153, para: 10, fontSize: parseInt(theme.messageTextFontSize) || 15,
        nameSize: 16, ink: rgbaToHex(prefs.main_text_color) || '#fff4ea', accent: rgbaToHex(prefs.quote_color) || '#f6d4c3',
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
function replace(raw, selected) {
    const { key, scope: kind } = scope();
    const db = database();
    const style = prefs.chat_display;
    const next = cleanLook(raw, style);
    if (kind === 'chat') {
        const chat = db.chats[key] ??= {};
        if (Object.keys(next).length) chat[style] = next;
        else delete chat[style];
        if (!Object.keys(chat).length) delete db.chats[key];
        if (selected) db.selected[key] = selected;
        else delete db.selected[key];
    } else if (kind === 'style') {
        if (Object.keys(next).length) db.styles[style] = next;
        else delete db.styles[style];
    } else {
        const base = prefs.chat_appearance;
        if (chatSurfaceChoices.includes(style)) base.surface[style] = next.surface;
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
    return { values: { ...ownValues() }, selected: database().selected[scope().key] };
}

function remember() {
    past.push(snapshot());
    if (past.length > 35) past.shift();
    future.length = 0;
}

export function changeLook(patch, source) {
    if (!source || drag !== source) remember();
    drag = source;
    const { scope: kind } = scope();
    preview.scope = kind;
    const next = { ...ownValues(), ...patch };
    for (const key of Object.keys(patch)) if (patch[key] === undefined) delete next[key];
    replace(next, prefs.chat_display);
    refresh(Object.keys(patch).some(k => /Art$|Frame$|showAvatar/.test(k)));
}

export function resetLook() {
    remember();
    preview.scope = scope().scope;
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
    replace(entry.values, entry.selected);
    refresh(true);
}

function clearHistory() {
    past.length = future.length = 0;
    drag = null;
}

export function chooseScope(kind, key = '', label = '') {
    clearHistory();
    Object.assign(preview, { scope: kind, target: key, label });
    applyChatAppearance(prefs);
    window.updateAvatars?.();
}

function activate() {
    clearHistory();
    const active = chatKey(characters[this_chid]?.avatar, selected_group, getCurrentChatId());
    Object.assign(preview, { active, scope: '', label: '', target: '' });
    previewChatDisplay(prefs.chat_atelier?.selected?.[active]);
}

export function finishPreview() {
    if (preview.scope || preview.target) activate();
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
    const select = document.getElementById('chat_display');
    select.addEventListener('change', event => {
        clearHistory();
        const { key, scope: kind } = scope();
        if (kind !== 'chat') return;
        // A chat-specific selection must never replace the account style.
        event.stopImmediatePropagation();
        preview.scope = 'chat';
        const style = Number(select.value);
        database().selected[key] = style;
        previewChatDisplay(style);
        saveSettingsDebounced();
    }, true);
    document.getElementById('user-settings-block').addEventListener('change', () => { drag = null; });
    eventSource.on(event_types.CHAT_CHANGED, activate);
    eventSource.on(event_types.APP_READY, activate);
    eventSource.on(event_types.UI_THEME_CHANGED, clearHistory);
    eventSource.on(event_types.CHAT_RENAMED, ({ avatarId, groupId, oldFileName, newFileName }) => {
        const from = chatKey(avatarId, groupId, oldFileName);
        const to = chatKey(avatarId, groupId, newFileName);
        if (!from || !to || from === to || !prefs.chat_atelier) return;
        for (const map of [database().chats, database().selected]) {
            if (map[from]) {
                map[to] = map[from];
                delete map[from];
            }
        }
        activate();
        saveSettingsDebounced();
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
    activate();
}
