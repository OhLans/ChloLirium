import { artwork, artStyles, decoration, raster, speakers } from './chat-art.js';

export const surfaces = ['canvas', 'cards', 'air'];
export const scenes = ['lake', 'rose', 'moon', 'paper', 'bloom'];
export const scenePath = '/scripts/chlolirium/moonlit-echoes/theme/atelier/';
export const fonts = {
    Lora: 'AtelierLora, Georgia, serif', Georgia: 'Georgia, serif', Garamond: 'AtelierGaramond, Georgia, serif',
    Inter: 'AtelierInter, sans-serif', System: 'system-ui, sans-serif',
};

export const looks = [
    ['Atelier', 'lake', '#251e21', 68, 3, 21, '#fff4ea', '#f6d4c3', 'Lora'],
    ['Rosewater', 'rose', '#492631', 64, 7, 23, '#fff3f1', '#ffcfda', 'Garamond'],
    ['Midnight', 'moon', '#121827', 81, 10, 26, '#eef2ff', '#bbd3ff', 'Lora'],
    ['Paper', 'paper', '#f7ebd8', 94, 2, 24, '#36291f', '#733f31', 'Georgia'],
].map(([name, wall, tint, opacity, blur, dim, ink, accent, font]) => ({
    name, values: { wall, tint, opacity, blur, dim, ink, accent, font, glass: true, sceneBlur: 0, wallOpacity: 100,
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
    surface: surfaces, shape: [0, 1, 2, 3], wall: ['original', ...scenes], font: Object.keys(fonts), nameFont: Object.keys(fonts),
    fadeCurve: ['ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out'], align: ['left', 'center', 'justify'], position: ['left', 'center', 'right'],
};
const flags = ['areaOn', 'areaComposer', 'glass', 'follow', 'bold', 'italic', 'showNames', 'fade', 'showAvatar', 'hover', 'showTitle', 'marks', 'quick', 'nums', 'tokens', 'time'];

// Theme imports, account patches and saved looks pass through the same
// allowlist. Scene URLs and font stacks are always chosen by the app.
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
    if (raster(raw.wall)) out.wall = raw.wall;
    for (const role of speakers) {
        if (raw[role + 'Icon']) out[role + 'Icon'] = artwork(3, raw[role + 'Icon'], role);
        if (raw[role + 'Frame']) out[role + 'Frame'] = decoration(role, raw[role + 'Frame']);
        if (artStyles.includes(style) && raw[role + 'Art']) out[role + 'Art'] = artwork(style, raw[role + 'Art'], role);
    }
    return out;
}

export function chatKey(avatar, group, file) {
    if (!file || (!avatar && !group)) return '';
    return JSON.stringify([group ? 'group' : 'character', String(group || avatar), String(file).replace(/\.jsonl$/i, '')]);
}

// A temporary preview can target another conversation without loading its
// history, disturbing the draft or persisting an editor selection.
export const preview = { active: '', target: '', scope: '', label: '' };
export function layers(settings, style = settings.chat_display) {
    const db = settings.chat_atelier;
    const key = preview.target || preview.active;
    const byStyle = db?.styles?.[style] || {};
    const byChat = db?.chats?.[key]?.[style] || {};
    const scope = preview.scope || ((Object.keys(byChat).length || db?.selected?.[key] === style) ? 'chat' : Object.keys(byStyle).length ? 'style' : 'shared');
    return { key, scope, byChat, byStyle };
}

export function resolveLook(settings) {
    const style = settings.chat_display;
    const { byStyle, byChat, scope } = layers(settings);
    const shared = settings.chat_appearance;
    const values = {
        ...areaDefaults, ...shared.atelier, dim: shared.dim,
        surface: shared.surface[style] ?? ([1, 5, 7].includes(style) ? 'cards' : 'canvas'),
        ...scope !== 'shared' && cleanLook(byStyle, style),
        ...scope === 'chat' && cleanLook(byChat, style),
    };
    if (style === 2) values.surface = 'canvas';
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
    const air = v.surface === 'air';
    const paper = air && v.wall === 'paper';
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
    };
    for (const [key, val] of Object.entries(values)) {
        if (val == null) shell.style.removeProperty(key);
        else shell.style.setProperty(key, String(val));
    }
    for (const [key, flag] of Object.entries({
        focus: v.areaOn, include: v.areaComposer, still: v.follow === false, anonymous: v.showNames === false,
        bold: v.bold, italic: v.italic, fade: v.fade, line: v.line, para: v.para !== undefined,
        font: v.font, size: v.fontSize, align: v.align, ink: v.ink, accent: v.accent, names: v.nameFont || v.nameSize,
        spacing: v.spacing !== undefined, hiddenMarks: v.marks === false, hideCopy: v.quick === false,
    })) shell.classList.toggle('atelier-' + key, Boolean(flag));
    const wall = scenes.includes(v.wall) ? scenePath + v.wall + '.webp' : raster(v.wall);
    body.style.setProperty('--atelier-scene', wall ? 'url("' + wall + '")' : '');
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
    body.classList.toggle('atelier-scene', !!wall);
}
