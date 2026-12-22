import { artwork, artStyles, decoration, speakers } from './chat-art.js';
import { rgbaToHex } from '../utils/color.js';

export const surfaces = ['canvas', 'cards', 'air'];
export const scenePath = '/scripts/chlolirium/moonlit-echoes/theme/atelier/';
export const fonts = {
    Lora: 'AtelierLora, Georgia, serif', Georgia: 'Georgia, serif', Garamond: 'AtelierGaramond, Georgia, serif',
    Inter: 'AtelierInter, sans-serif', System: 'system-ui, sans-serif', 'DM Sans': 'ChloDM, sans-serif',
};

export const looks = [
    ['Atelier', 'lake', '#251e21', 68, 3, 21, '#fff4ea', '#f6d4c3', 'Lora'],
    ['Rosewater', 'rose', '#492631', 64, 7, 23, '#fff3f1', '#ffcfda', 'Garamond'],
    ['Midnight', 'moon', '#121827', 81, 10, 26, '#eef2ff', '#bbd3ff', 'Lora'],
    ['Paper', 'paper', '#f7ebd8', 94, 2, 24, '#36291f', '#733f31', 'Georgia'],
].map(([name, thumbnail, tint, opacity, blur, dim, ink, accent, font]) => ({
    name, thumbnail, values: { tint, opacity, blur, dim, ink, accent, font, glass: true,
        bold: false, italic: false, fontSize: font === 'Garamond' ? 20 : 16, nameFont: 'Garamond', nameSize: 21 },
}));

// Absent properties inherit. In particular false, 0 and a transparent panel
// must survive saving, loading and switching between scopes.
export const areaDefaults = { areaBlur: 6, areaSoft: 90, areaSpread: 48, areaDim: 30, areaComposer: false };
export const limits = {
    areaBlur: [0, 24], areaSoft: [0, 200], areaSpread: [0, 150], areaDim: [0, 80],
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
    for (const key of ['tint', 'ink', 'accent', 'badgeColor']) {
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

// Only these three layouts have a separate Canvas layer. Never spread these
// defaults into the exportable theme, Cards, Air or another style's settings.
const bubbles = { font: 'DM Sans', fontSize: 17, line: 155, measure: 94, spacing: 26, outline: 10, blur: 8 };
export const canvasDefaults = {
    1: { ...bubbles, wash: 33, pad: 18, corners: 19, para: 12 },
    7: { ...bubbles, wash: 30, pad: 16, corners: 17, stack: 8 },
    2: { font: 'Lora', fontSize: 19, line: 174, para: 14, measure: 81, spacing: 22, pageBlur: 15,
        showNames: false, showTitle: true, dropCap: true, dividers: true, italic: true, ribbon: true },
};
export const canvasLimits = { pageBlur: [0, 32], measure: [55, 100], wash: [0, 85], outline: [0, 40], stack: [2, 20] };

export function bookshop(style) {
    return { ...canvasDefaults[style], glass: true, tint: '#201916', opacity: style === 2 ? 80 : 72,
        ...style !== 2 && { showNames: true, showAvatar: true, italic: false, showTitle: false },
        ink: '#f4e9dc', accent: '#efc9ab', sceneBlur: 0, dim: 16, wallOpacity: 100 };
}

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

// Shared can be previewed while editing a customized style. No conversation
// identifier participates in rendering, even on profiles with older settings.
export const preview = { scope: '', style: null };
export function layers(settings) {
    const style = settings.chat_display;
    const byStyle = cleanLook(settings.chat_atelier?.styles?.[style], style);
    const editing = preview.style === style && preview.scope;
    const shared = settings.chat_appearance.surface[style] ?? ([1, 5, 7].includes(style) ? 'cards' : 'canvas');
    const surface = style === 2 ? 'canvas' : editing === 'shared' ? shared : (byStyle.surface ?? shared);
    const canvas = surface === 'canvas' && !!canvasDefaults[style];
    const scope = editing || (canvas || Object.keys(byStyle).length ? 'style' : 'shared');
    return { scope, byStyle, surface, canvas };
}

export function resolveLook(settings) {
    const style = settings.chat_display;
    const { byStyle, scope, surface, canvas } = layers(settings);
    const shared = settings.chat_appearance;
    const values = {
        ...areaDefaults, ...canvas && canvasDefaults[style], ...shared.atelier, dim: shared.dim,
        ...canvas && style !== 2 && shared.corners != null && { corners: shared.corners },
        ...scope === 'style' && byStyle,
        ...canvas && scope === 'style' && cleanCanvas(settings.chat_atelier?.canvas?.[style], style),
        surface,
    };
    if (canvas) {
        // Keep customized theme colors live, including light palettes.
        if (rgbaToHex(settings.main_text_color) === '#dcdcd2') values.ink ??= '#f4e9dc';
        if (rgbaToHex(settings.quote_text_color) === '#e18a24') values.accent ??= '#efc9ab';
    }
    values.areaOn ??= values.surface === 'air';
    return values;
}

export function effectiveAppearance(settings, look = resolveLook(settings)) {
    const base = settings.chat_appearance;
    const style = settings.chat_display;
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

export function paintLook(shell, v) {
    const body = document.body;
    const detached = v.surface !== 'canvas';
    const paper = v.surface === 'air' && v.tint === '#f7ebd8';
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
        '--atelier-ink': paper && v.ink === '#36291f' ? '#fff4ea' : v.ink,
        '--atelier-accent': paper && v.accent === '#733f31' ? '#f6e2ae' : v.accent,
        '--atelier-portrait': v.portraitWidth && v.portraitWidth + '%', '--atelier-limit': px(v.portraitHeight),
        '--atelier-banner': v.bannerWidth && v.bannerWidth + '%', '--custom-ChatAvatar': px(v.avatarSize),
        '--atelier-width': v.width && v.width + 'dvw',
        '--atelier-measure': v.measure && v.measure + '%', '--atelier-page-blur': v.glass === false ? null : px(v.pageBlur),
        '--atelier-wash': v.wash === undefined ? null : v.wash + '%',
        '--atelier-outline': v.outline === undefined ? null : v.outline + '%', '--atelier-stack': px(v.stack),
    };
    for (const [key, val] of Object.entries(values)) {
        if (val == null) shell.style.removeProperty(key);
        else shell.style.setProperty(key, String(val));
    }
    for (const [key, flag] of Object.entries({
        focus: detached && v.areaOn, include: detached && v.areaComposer, still: v.follow === false, anonymous: v.showNames === false,
        bold: v.bold, italic: v.italic, fade: detached && v.fade, line: v.line, para: v.para !== undefined,
        font: v.font, size: v.fontSize, align: v.align, ink: v.ink, accent: v.accent, names: v.nameFont || v.nameSize,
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
