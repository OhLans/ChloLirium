import { eventSource, event_types, saveSettingsDebounced } from '../../../script.js';
import { power_user } from '../../power-user.js';
import { chatAppearanceChanged } from '../moonlit-echoes/src/services/chat-controls.js';
import { effectBlur, normalizeSpeakerOverrides, normalizeSpeakerStyle, shadowDistance, speakerRoles } from './model.js';

const genericFonts = new Set(['serif', 'sans-serif', 'monospace', 'system-ui', 'cursive', 'fantasy']);
const googleFonts = new Map();
const gradientDirection = CSS.supports('background-image', 'linear-gradient(90deg in oklab, red, green)') ? '90deg in oklab' : '90deg';
let sheet;
let declaration;
let renderFrame;

const cssString = value => '"' + CSS.escape(value) + '"';

export function getSpeakerStyle(role, avatar = '') {
    if (!avatar) return power_user.chat_appearance.speakerDefaults?.[role] ?? {};
    const overrides = power_user.speaker_styles[role];
    return Object.hasOwn(overrides, avatar) ? overrides[avatar] : {};
}

export function setSpeakerStyle(role, avatar, change) {
    const style = normalizeSpeakerStyle({ ...getSpeakerStyle(role, avatar), ...change });
    if (avatar) {
        const overrides = power_user.speaker_styles[role];
        if (Object.keys(style).length) {
            power_user.speaker_styles[role] = { ...overrides, [avatar]: style };
        } else {
            delete overrides[avatar];
        }
    } else {
        power_user.chat_appearance.speakerDefaults = { ...power_user.chat_appearance.speakerDefaults, [role]: style };
    }
    queueRender();
    saveSettingsDebounced();
}

function nameFont(style, files, families) {
    switch (style.fontSource) {
        case 'theme':
            return 'var(--mainFontFamily)';
        case 'file':
            if (!style.fontFile) return '';
            files.add(style.fontFile);
            return cssString('Chat font: ' + style.fontFile) + ', var(--mainFontFamily)';
        case 'google':
            if (style.fontFamily) families.add(style.fontFamily);
            break;
        case 'installed':
            break;
        default:
            return '';
    }
    if (!style.fontFamily) return '';
    return (genericFonts.has(style.fontFamily) ? style.fontFamily : cssString(style.fontFamily)) + ', var(--mainFontFamily)';
}

function nameShadows(style) {
    const shadows = [];
    if (style.glow) shadows.push(`0 0 ${style.glowBlur ?? effectBlur.defaultValue}px ${style.glowColor ?? 'currentColor'}`);
    if (style.shadow) {
        const distance = style.shadowDistance ?? shadowDistance.defaultValue;
        shadows.push(`${distance}px ${distance}px ${style.shadowBlur ?? effectBlur.defaultValue}px ${style.shadowColor ?? '#000000'}`);
    }
    return shadows;
}

function addStyleRule(rules, selector, properties, css = '') {
    declaration ??= document.createElement('span').style;
    declaration.cssText = '';
    for (const [property, value] of Object.entries(properties)) {
        if (value) declaration.setProperty(property, value);
    }
    if (css) {
        // Parse declaration lists against a detached element before using them in a rule.
        declaration.cssText += css;
    }
    // Keep an explicit speaker color above the active chat style's text overrides.
    const color = declaration.getPropertyValue('color');
    if (color) declaration.setProperty('color', color, 'important');
    // Explicit speaker effects take precedence over the theme's general shadow toggle.
    const shadow = declaration.getPropertyValue('text-shadow');
    if (shadow) declaration.setProperty('text-shadow', shadow, 'important');
    if (declaration.length) rules.push(selector + '{' + declaration.cssText + '}');
}

function addSpeakerRules(rules, selector, style, files, families) {
    addStyleRule(rules, selector + ' .mes_text', { color: style.textColor }, style.messageCss);
    addStyleRule(rules, selector + ' .mes_text q', { color: style.dialogueColor });
    const nameSelector = selector + ' .name_text';
    const shadows = nameShadows(style);
    addStyleRule(rules, nameSelector, {
        color: style.nameColor,
        'font-family': nameFont(style, files, families),
        '--chlo-speaker-name-scale': style.nameSize === undefined ? '' : String(style.nameSize / 100),
        'text-shadow': style.gradient ? 'none' : shadows.join(', ') || (style.glow === false || style.shadow === false ? 'none' : ''),
    }, style.nameCss);
    if (style.gradient === undefined) return;
    const start = style.gradientStart ?? 'currentColor';
    const end = style.gradientEnd ?? 'var(--SmartThemeQuoteColor, currentColor)';
    const gradientSelector = nameSelector + ' > .chlo-speaker-name-gradient';
    addStyleRule(rules, gradientSelector, {
        display: style.gradient ? 'inline-block' : 'inline',
        position: style.gradient ? 'relative' : 'static',
        isolation: style.gradient ? 'isolate' : 'auto',
    });
    addStyleRule(rules, gradientSelector + '::before', {
        // Paint both shadows behind the fill without filtering the glyphs or each other.
        content: style.gradient && shadows.length ? 'attr(data-speaker-label) / ""' : 'none',
        'text-shadow': style.gradient ? shadows.join(', ') : '',
    });
    addStyleRule(rules, nameSelector + ' .chlo-speaker-name-fill', {
        'background-image': style.gradient ? `linear-gradient(${gradientDirection}, ${start}, ${end})` : 'none',
        'background-clip': style.gradient ? 'text' : '',
        '-webkit-text-fill-color': style.gradient ? 'transparent' : 'currentColor',
        'text-shadow': style.gradient ? 'none' : '',
    });
}

function syncGoogleFonts(families) {
    for (const [family, link] of googleFonts) {
        if (families.has(family)) continue;
        link.remove();
        googleFonts.delete(family);
    }
    for (const family of families) {
        if (googleFonts.has(family)) continue;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.referrerPolicy = 'no-referrer';
        link.href = 'https://fonts.googleapis.com/css2?' + new URLSearchParams({ family, display: 'swap' });
        googleFonts.set(family, link);
        document.head.append(link);
    }
}

function renderStyles() {
    renderFrame = undefined;
    const rules = [];
    const files = new Set();
    const families = new Set();
    for (const role of speakerRoles) {
        const selector = `#sheld #chat > .mes[is_user="${role === 'persona'}"][is_system="false"]:not(.smallSysMes, .toolCall)`;
        const defaults = getSpeakerStyle(role);
        addSpeakerRules(rules, selector, defaults, files, families);
        for (const [avatar, override] of Object.entries(power_user.speaker_styles[role])) {
            addSpeakerRules(rules, selector + '[data-speaker-avatar=' + cssString(avatar) + ']',
                { ...defaults, ...override }, files, families);
        }
    }
    for (const file of files) {
        rules.unshift('@font-face{font-family:' + cssString('Chat font: ' + file) + ';src:url('
            + cssString('/api/chat-fonts/files/' + encodeURIComponent(file)) + ');font-display:swap;}');
    }
    if (rules.length && !sheet) {
        sheet = document.createElement('style');
        sheet.id = 'chlo-speaker-styles';
        document.head.append(sheet);
    }
    const css = rules.join('\n');
    if (sheet && sheet.textContent !== css) sheet.textContent = css;
    syncGoogleFonts(families);
}

function queueRender() {
    renderFrame ??= requestAnimationFrame(renderStyles);
}

export function initSpeakerStyles() {
    power_user.speaker_styles = normalizeSpeakerOverrides(power_user.speaker_styles);
    document.addEventListener(chatAppearanceChanged, queueRender);
    eventSource.on(event_types.CHARACTER_RENAMED, (before, after) => {
        const overrides = power_user.speaker_styles.character;
        if (!Object.hasOwn(overrides, before)) return;
        power_user.speaker_styles.character = { ...overrides, [after]: overrides[before] };
        delete power_user.speaker_styles.character[before];
        queueRender();
        saveSettingsDebounced();
    });
    renderStyles();
}
