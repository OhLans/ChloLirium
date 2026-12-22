import { getAlphaFromRgba, hexToRgba, rgbaToHex } from '../utils/color.js';

export const textColors = ['ink', 'quoteInk', 'nameInk', 'italicInk', 'underlineInk', 'shadowInk'];
export const panelColors = ['tint', 'personaTint', 'characterTint'];
export const panelFields = [...panelColors, 'opacity', 'personaOpacity', 'characterOpacity', 'wash'];
const channels = hex => hex.slice(1).match(/../g).map(pair => parseInt(pair, 16));

function color(value, fallback) {
    const hex = typeof value === 'string' && rgbaToHex(value);
    return /^#[a-f\d]{6}$/i.test(hex) ? hex.toLowerCase() : fallback;
}

function mix(base, tint, amount) {
    const rgb = channels(tint);
    return '#' + channels(base).map((c, i) => Math.round(c + (rgb[i] - c) * amount).toString(16).padStart(2, '0')).join('');
}

function luminance(hex) {
    const [r, g, b] = channels(hex).map(c => c <= 10 ? c / 3294.6 : ((c / 255 + .055) / 1.055) ** 2.4);
    return .2126 * r + .7152 * g + .0722 * b;
}

// The background editor and the renderer must agree on the actual fill.
// A legacy theme's speaker alpha is a color-mixing weight on Cards, never
// a second pass of translucent paint. Canvas already has a continuous sheet.
export function chatColors(look, prefs, panel) {
    const tint = look.tint ?? color(panel, '#201e1e');
    const panelColor = typeof panel === 'string' && panel.trim() || 'rgba(32, 30, 30, 0.68)';
    const opacity = look.opacity ?? Math.round(100 * getAlphaFromRgba(panelColor));
    const canvas = look.surface === 'canvas';
    const clear = look.surface === 'air' || look.glass === false || opacity === 0;
    const values = { tint, opacity };
    const fills = {};
    const sources = {};
    const backgrounds = [];
    for (const role of ['persona', 'character']) {
        const mine = role === 'persona';
        const legacy = mine ? prefs.user_mes_blur_tint_color : prefs.bot_mes_blur_tint_color;
        const alpha = typeof legacy === 'string' && legacy ? getAlphaFromRgba(legacy) : 0;
        const rgb = color(legacy, tint);
        const bubble = canvas && look.wash !== undefined;
        // Bubble style determines opacity, never hue. Follow the selected panel
        // unless the user or the theme has supplied a speaker color.
        const native = canvas && !bubble;
        const weight = native ? Number(alpha > 0) : look.tint ? 0 : alpha;
        const inherited = mix(tint, rgb, weight);
        sources[role + 'Tint'] = weight ? 'Theme tint' : 'Panel';
        sources[role + 'Opacity'] = bubble ? 'Bubble' : canvas ? 'Theme' : 'Panel';
        const paint = values[role + 'Tint'] = look[role + 'Tint'] ?? inherited;
        const strength = values[role + 'Opacity'] = look[role + 'Opacity'] ?? (canvas ? look.wash ?? Math.round(alpha * 100) : opacity);
        if (clear) {
            fills[role] = 'transparent';
        } else if (canvas && !bubble && !look[role + 'Tint'] && look[role + 'Opacity'] === undefined) {
            // Defer to the message's own CSS scope for themes with live native variables.
            fills[role] = null;
        } else if (canvas || look[role + 'Opacity'] !== undefined) {
            fills[role] = hexToRgba(paint, strength / 100);
        } else {
            // A tint-only edit still tracks live theme opacity, including custom CSS.
            fills[role] = paint === tint ? 'var(--chlo-chat-panel-tint)'
                : 'rgb(from var(--chlo-chat-panel-tint) ' + channels(paint).join(' ') + ' / alpha)';
        }
        if (!clear && prefs.chat_display !== 2 && (canvas || strength > 0)) {
            backgrounds.push(canvas ? mix(tint, paint, strength / 100) : paint);
        }
    }
    if (prefs.chat_display === 2 && !clear) backgrounds.push(tint);

    const main = color(prefs.main_text_color, '#dcdcd2');
    const defaults = {
        ink: main, nameInk: main, quoteInk: color(prefs.quote_text_color, '#e18a24'),
        shadowInk: color(prefs.shadow_color, '#000000'),
        italicInk: color(prefs.italics_text_color, '#919191'), underlineInk: color(prefs.underline_text_color, '#bce7cf'),
    };
    const overrides = {};
    const suppressed = [];
    // The retired Paper look bundled dark lettering with a light page.
    // Keep saved values intact so they return when the page is light again.
    const paper = { ink: '#36291f', quoteInk: '#733f31', nameInk: '#733f31' };
    const dark = clear || backgrounds.some(bg => luminance(bg) < .15);
    const paperLook = tint.toLowerCase() === '#f7ebd8'
        || Object.keys(paper).filter(key => look[key]?.toLowerCase() === paper[key]).length >= 2;
    for (const key of textColors) {
        const saved = look[key];
        if (paperLook && saved && dark && saved.toLowerCase() === paper[key] && luminance(defaults[key]) > luminance(saved)) {
            suppressed.push(key);
        } else if (saved) {
            overrides[key] = saved;
        }
        values[key] = overrides[key] ?? defaults[key];
    }
    return { values, fills, overrides, suppressed, sources };
}
