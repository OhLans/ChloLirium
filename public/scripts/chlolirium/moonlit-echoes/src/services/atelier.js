import { artwork, artStyles, decoration, speakers } from './chat-art.js';
import { chatColors, panelColors, textColors } from './chat-colors.js';

export const surfaces = ['canvas', 'cards', 'air'];
export const museStyle = 9;
export const chatSurfaceChoices = [3, 6, 4, 8, 5, 7, 1, museStyle];
export const phoneLayout = globalThis.matchMedia?.('(max-width: 1000px)');

// The native chat_display is always the desktop choice, including during
// theme capture. Resizing only changes which pair the editor and chat use.
export function activeStyle(settings, phone = phoneLayout?.matches) {
    return phone ? settings.chat_appearance?.phoneStyle ?? settings.chat_display : settings.chat_display;
}

export function chatSurfaceForStyle(appearance, style) {
    if (!chatSurfaceChoices.includes(style)) return 'canvas';
    const value = appearance.surface?.[style];
    return surfaces.includes(value) ? value : [1, 5, 7, museStyle].includes(style) ? 'cards' : 'canvas';
}

// A legacy style can override the native surface until the user picks a
// different one. Navigation needs only this choice, never the artwork.
export function activeSurface(settings, phone = phoneLayout?.matches) {
    const style = activeStyle(settings, phone);
    if (phone && settings.chat_appearance?.phoneStyle && style !== 2 && settings.chat_appearance.phoneSurface) {
        return settings.chat_appearance.phoneSurface;
    }
    const legacy = settings.chat_atelier?.styles?.[style]?.surface;
    return chatSurfaceChoices.includes(style) && surfaces.includes(legacy)
        ? legacy : chatSurfaceForStyle(settings.chat_appearance, style);
}

export const scenePath = '/scripts/chlolirium/moonlit-echoes/theme/atelier/';
export const fonts = {
    Lora: 'AtelierLora, Georgia, serif', Georgia: 'Georgia, serif', Garamond: 'AtelierGaramond, Georgia, serif',
    Inter: 'AtelierInter, sans-serif', System: 'system-ui, sans-serif', 'DM Sans': 'ChloDM, sans-serif',
};

// Absent properties inherit. In particular false, 0 and a transparent panel
// must survive saving, loading and switching between scopes.
export const areaDefaults = { areaBlur: 6, areaSoft: 90, areaSpread: 48, areaDim: 30, areaComposer: false };
export const limits = {
    areaBlur: [0, 24], areaSoft: [0, 200], areaSpread: [0, 150], areaDim: [0, 80],
    personaOpacity: [0, 100], characterOpacity: [0, 100],
    opacity: [0, 100], blur: [0, 20], dim: [0, 100], sceneBlur: [0, 18], wallOpacity: [0, 100],
    portraitWidth: [14, 34], portraitHeight: [125, 480], bannerWidth: [25, 100],
    fontSize: [12, 32], line: [110, 210], para: [0, 32], nameSize: [12, 32],
    width: [25, 100], height: [50, 100], spacing: [0, 48], pad: [6, 36], corners: [0, 32],
    inputWidth: [60, 100], inputHeight: [0, 160], inputCorners: [0, 32], inputGap: [0, 36],
    avatarSize: [26, 84], badge: [0, 100], fadeIn: [0, 1500], fadeOut: [0, 1500],
};
const options = {
    surface: surfaces, shape: [0, 1, 2, 3], font: Object.keys(fonts), nameFont: Object.keys(fonts),
    fadeCurve: ['ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out'], align: ['left', 'center', 'justify'], position: ['left', 'center', 'right'],
};
const flags = ['areaOn', 'areaComposer', 'glass', 'follow', 'bold', 'italic', 'showNames', 'fade', 'showAvatar', 'hover', 'showTitle', 'marks', 'quick', 'nums', 'tokens', 'time'];

// Theme imports, account patches and saved looks pass through the same
// allowlist. Background images belong to the background picker, including for old presets.
export function cleanLook(raw, style) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [k, [lo, hi]] of Object.entries(limits)) {
        if (Number.isFinite(raw[k])) out[k] = Math.min(hi, Math.max(lo, Math.round(raw[k])));
    }
    for (const key of flags) if (typeof raw[key] === 'boolean') out[key] = raw[key];
    // Older looks used one accent for both dialogue and names. Expand it
    // before resolving layers so either color can be reset independently.
    if (typeof raw.accent === 'string' && /^#[\da-f]{6}$/i.test(raw.accent)) {
        out.quoteInk = out.nameInk = raw.accent;
    }
    for (const key of [...panelColors, ...textColors, 'badgeColor']) {
        if (typeof raw[key] === 'string' && /^#[\da-f]{6}$/i.test(raw[key])) out[key] = raw[key];
    }
    for (const [key, valid] of Object.entries(options)) if (valid.includes(raw[key])) out[key] = raw[key];
    for (const role of speakers) {
        if (raw[role + 'Icon']) out[role + 'Icon'] = artwork(3, raw[role + 'Icon'], role);
        if (raw[role + 'Frame']) out[role + 'Frame'] = decoration(role, raw[role + 'Frame']);
        if (artStyles.includes(style) && raw[role + 'Art']) out[role + 'Art'] = artwork(style, raw[role + 'Art'], role);
    }
    return out;
}

// Additional Canvas defaults apply only to the styles that support them.
const bubbles = { font: 'DM Sans', fontSize: 17, line: 155, measure: 94, spacing: 26, outline: 10, blur: 8 };
export const canvasDefaults = {
    1: { ...bubbles, wash: 33, pad: 18, corners: 19, para: 12 },
    [museStyle]: { ...bubbles, wash: 32, pad: 16, corners: 20, para: 12, outline: 0 },
    7: { ...bubbles, wash: 30, pad: 16, corners: 17, stack: 8 },
    2: { font: 'Lora', fontSize: 19, line: 174, para: 14, measure: 81, spacing: 22, pageBlur: 15,
        showNames: false, showTitle: true, dropCap: true, dividers: true, italic: true, ribbon: true },
};
export const canvasLimits = { pageBlur: [0, 32], measure: [55, 100], wash: [0, 85], outline: [0, 40], stack: [2, 20] };

export function cleanCanvas(raw, style) {
    const defaults = canvasDefaults[style];
    if (!defaults || !raw || typeof raw !== 'object') return {};
    const values = cleanLook(raw, style);
    // Surface selection always belongs to the layout, never to its Canvas layer.
    delete values.surface;
    // The font selector's Theme choice explicitly opts out of the Canvas font.
    if (raw.font === '') values.font = '';
    for (const [k, [lo, hi]] of Object.entries(canvasLimits)) {
        if (Object.hasOwn(defaults, k) && Number.isFinite(raw[k])) values[k] = Math.max(lo, Math.min(hi, Math.round(raw[k])));
    }
    if (style === 2) {
        if (Number.isFinite(raw.spacing)) values.spacing = Math.max(0, Math.min(52, Math.round(raw.spacing)));
        for (const k of ['dropCap', 'dividers', 'ribbon']) if (typeof raw[k] === 'boolean') values[k] = raw[k];
    } else if (Number.isFinite(raw.blur)) {
        values.blur = Math.max(0, Math.min(32, Math.round(raw.blur)));
    }
    return values;
}

// A surface is a navigation choice. Previewing shared values must never
// change the selected surface or turn its defaults into saved overrides.
export const preview = { scope: '', style: null };
export function layers(settings) {
    const style = activeStyle(settings);
    const db = settings.chat_atelier;
    const surface = activeSurface(settings);
    const canvas = surface === 'canvas' && !!canvasDefaults[style];
    const scope = preview.style === style && preview.scope === 'shared' ? 'shared' : 'style';
    // Lazily detach a pair on its first edit. An empty object means the user
    // reset this pair, even when other surfaces still use pre-upgrade values.
    const saved = db?.overrides?.[style]?.[surface];
    const own = saved == null
        ? { ...cleanLook(db?.styles?.[style], style), ...canvas && cleanCanvas(db?.canvas?.[style], style) }
        : cleanOverrides(saved, style, surface);
    delete own.surface;
    return { scope, surface, canvas, own };
}

export function cleanOverrides(raw, style, surface) {
    if (surface === 'canvas' && canvasDefaults[style]) return cleanCanvas(raw, style);
    const result = cleanLook(raw, style);
    delete result.surface;
    return result;
}

// Only appearance layers travel with a theme. Saved looks are a separate
// library. Keep empty overrides: they suppress legacy values after a reset.
export function themeAtelier(value) {
    const snapshot = { styles: {}, canvas: {}, overrides: {} };
    const record = entry => entry && typeof entry === 'object' && !Array.isArray(entry);
    for (let style = 1; style <= museStyle; style++) {
        if (record(value?.styles?.[style])) snapshot.styles[style] = cleanLook(value.styles[style], style);
        if (canvasDefaults[style] && record(value?.canvas?.[style])) snapshot.canvas[style] = cleanCanvas(value.canvas[style], style);
        for (const surface of surfaces) {
            const saved = value?.overrides?.[style]?.[surface];
            if (!record(saved)) continue;
            snapshot.overrides[style] ??= {};
            snapshot.overrides[style][surface] = cleanOverrides(saved, style, surface);
        }
    }
    return snapshot;
}

export function resolveLook(settings, layer = layers(settings)) {
    const style = activeStyle(settings);
    const { own, scope, surface, canvas } = layer;
    const shared = settings.chat_appearance;
    const values = {
        ...areaDefaults, ...canvas && canvasDefaults[style], ...shared.atelier, dim: shared.dim,
        ...canvas && style !== 2 && shared.corners != null && { corners: shared.corners },
        ...scope === 'style' && own,
        surface,
    };
    values.areaOn ??= values.surface === 'air';
    return values;
}

export function effectiveAppearance(settings, look = resolveLook(settings)) {
    const base = settings.chat_appearance;
    const style = activeStyle(settings);
    const effective = { ...base, ...look, surface: { ...base.surface, [style]: look.surface },
        messageControls: { ...base.messageControls }, decorations: { ...base.decorations },
        illustrations: { ...base.illustrations }, hideAvatars: { ...base.hideAvatars } };
    if (artStyles.includes(style)) effective.illustrations[style] = { ...base.illustrations[style] };
    for (const role of speakers) {
        if (look[role + 'Frame']) effective.decorations[role] = look[role + 'Frame'];
        if (look[role + 'Art'] && artStyles.includes(style)) effective.illustrations[style][role] = look[role + 'Art'];
    }
    if (look.showAvatar !== undefined) effective.hideAvatars[style] = !look.showAvatar;
    if (look.hover !== undefined) effective.messageControls.revealOnHover = look.hover;
    if (look.badge !== undefined) effective.messageControls.opacity = look.badge;
    if (look.badgeColor) effective.messageControls.color = look.badgeColor;
    for (const k of ['fadeIn', 'fadeOut', 'fadeCurve']) if (look[k] !== undefined) effective.messageControls[k] = look[k];
    return effective;
}

export function paintLook(shell, v, prefs = {}) {
    const body = document.body;
    const detached = v.surface !== 'canvas';
    const { fills, overrides } = chatColors(v, prefs, document.documentElement.style.getPropertyValue('--sheldBackgroundColor'));
    const px = n => n === undefined ? null : n + 'px';
    // Keep an inherited alpha live when only the RGB swatch changes.
    const color = 'var(--sheldBackgroundColor, rgb(32 30 30 / 68%))';
    const channels = v.tint ? v.tint.slice(1).match(/../g).map(pair => parseInt(pair, 16)).join(' ') : 'r g b';
    const tint = v.glass === false ? 'transparent' : v.opacity !== undefined || v.tint
        ? 'rgb(from ' + color + ' ' + channels + ' / ' + (v.opacity === undefined ? 'alpha' : v.opacity + '%') + ')' : null;
    const values = {
        '--atelier-area-blur': px(v.areaBlur), '--atelier-soft': px(v.areaSoft), '--atelier-spread': px(v.areaSpread),
        '--atelier-dim': v.areaDim + '%', '--atelier-tint': tint, '--atelier-strength': v.glass === false ? 0 : v.blur,
        '--atelier-font': fonts[v.font], '--atelier-name-font': fonts[v.nameFont], '--atelier-name-size': px(v.nameSize),
        '--atelier-size': px(v.fontSize), '--atelier-line': v.line && v.line / 100, '--atelier-para': px(v.para),
        '--atelier-align': v.align, '--atelier-spacing': px(v.spacing), '--atelier-padding': px(v.pad),
        '--atelier-persona-fill': fills.persona, '--atelier-character-fill': fills.character,
        '--atelier-ink': overrides.ink, '--atelier-accent': overrides.quoteInk, '--atelier-name-ink': overrides.nameInk,
        '--atelier-italic-ink': overrides.italicInk, '--atelier-underline-ink': overrides.underlineInk,
        '--atelier-shadow-ink': overrides.shadowInk,
        '--atelier-portrait': v.portraitWidth && v.portraitWidth + '%', '--atelier-limit': px(v.portraitHeight),
        '--atelier-banner': v.bannerWidth && v.bannerWidth + '%', '--custom-ChatAvatar': px(v.avatarSize),
        '--atelier-width': v.width && v.width + 'dvw',
        '--atelier-measure': v.measure && v.measure + '%', '--atelier-page-blur': v.glass === false ? null : px(v.pageBlur),
        '--atelier-outline': v.outline === undefined ? null : v.outline + '%', '--atelier-stack': px(v.stack),
    };
    for (const [key, val] of Object.entries(values)) {
        if (val == null) shell.style.removeProperty(key);
        else shell.style.setProperty(key, String(val));
    }
    for (const [key, flag] of Object.entries({
        focus: detached && v.areaOn, include: detached && v.areaComposer, still: v.follow === false, anonymous: v.showNames === false,
        bold: v.bold, italic: v.italic, fade: v.surface === 'cards' && v.fade, line: v.line, para: v.para !== undefined,
        font: v.font, size: v.fontSize, align: v.align, ink: overrides.ink, accent: overrides.quoteInk,
        'shadow-ink': overrides.shadowInk, 'name-ink': overrides.nameInk, 'italic-ink': overrides.italicInk, 'underline-ink': overrides.underlineInk,
        names: v.nameFont || v.nameSize,
        spacing: v.spacing !== undefined, hiddenMarks: v.marks === false, hideCopy: v.quick === false,
        drop: v.dropCap, divided: v.dividers, ribbon: v.ribbon,
    })) shell.classList.toggle('atelier-' + key, Boolean(flag));
    for (const role of speakers) {
        const icon = v[role + 'Icon'];
        shell.classList.toggle('atelier-icon-' + role, !!icon);
        const prefix = '--atelier-' + role;
        shell.style.setProperty(prefix + '-image', icon?.image ? 'url("' + icon.image + '")' : '');
        shell.style.setProperty(prefix + '-position', icon ? icon.x + '% ' + icon.y + '%' : '');
        shell.style.setProperty(prefix + '-zoom', icon ? icon.zoom / 100 : '');
        shell.style.setProperty(prefix + '-flip', icon?.flip ? -1 : 1);
    }
    body.style.setProperty('--atelier-scene-blur', v.sceneBlur ?? '');
    body.style.setProperty('--atelier-scene-opacity', v.wallOpacity === undefined ? '' : v.wallOpacity / 100);
}
