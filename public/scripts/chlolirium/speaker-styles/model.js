import { chatFontType } from '../../../shared/chat-fonts.js';

export const speakerRoles = ['persona', 'character'];
const speakerColors = ['textColor', 'dialogueColor', 'nameColor', 'glowColor', 'shadowColor', 'gradientStart', 'gradientEnd'];
export const nameFontSources = ['theme', 'installed', 'file', 'google'];
const nameEffects = ['glow', 'shadow', 'gradient'];
export const effectBlur = { min: 0, max: 30, defaultValue: 6 };
export const shadowDistance = { min: 0, max: 12, defaultValue: 2 };
export const nameSize = { min: 70, max: 200, defaultValue: 100 };

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonemptyText(value, maxLength) {
    return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

export function normalizeSpeakerStyle(value) {
    const style = {};
    for (const key of speakerColors) {
        const color = value?.[key] ?? (['glowColor', 'shadowColor'].includes(key) ? value?.effectColor : undefined);
        if (typeof color === 'string' && /^#[\da-f]{6}$/i.test(color)) style[key] = color.toLowerCase();
    }
    if (nameFontSources.includes(value?.fontSource)) style.fontSource = value.fontSource;
    const fontFamily = nonemptyText(value?.fontFamily, 100);
    if (fontFamily) style.fontFamily = fontFamily.replace(/\s+/g, ' ');
    if (chatFontType(value?.fontFile)) style.fontFile = value.fontFile;

    // Choosing an effect in older settings also disabled the other effect.
    const legacy = ['none', 'glow', 'shadow'].includes(value?.nameEffect);
    for (const key of nameEffects) {
        if (typeof value?.[key] === 'boolean') style[key] = value[key];
        else if (legacy && key !== 'gradient') style[key] = value.nameEffect === key;
    }
    for (const [key, { min, max }, fallback] of [
        ['nameSize', nameSize], ['glowBlur', effectBlur, value?.effectBlur], ['shadowBlur', effectBlur, value?.effectBlur], ['shadowDistance', shadowDistance],
    ]) {
        const number = value?.[key] ?? fallback;
        if (typeof number === 'number' && Number.isFinite(number)) {
            style[key] = Math.min(max, Math.max(min, Math.round(number)));
        }
    }
    for (const key of ['messageCss', 'nameCss']) {
        const css = nonemptyText(value?.[key], 12000);
        if (css) style[key] = css;
    }
    return style;
}

export function normalizeSpeakerDefaults(value) {
    return Object.fromEntries(speakerRoles.map(role => [role, normalizeSpeakerStyle(value?.[role])]));
}

export function normalizeSpeakerOverrides(value) {
    return Object.fromEntries(speakerRoles.map(role => {
        const entries = isRecord(value?.[role]) ? Object.entries(value[role]) : [];
        return [role, Object.fromEntries(entries.map(([avatar, style]) => [avatar, normalizeSpeakerStyle(style)])
            .filter(([avatar, style]) => avatar && Object.keys(style).length))];
    }));
}

function knownAvatarUrl(value, type, origin) {
    if (typeof value !== 'string' || !value) return '';
    try {
        const url = new URL(value, origin);
        if (url.origin !== origin) return '';
        const pathname = decodeURIComponent(url.pathname);
        if (pathname === '/thumbnail' && url.searchParams.get('type') === type) return url.searchParams.get('file') ?? '';
        const prefix = type === 'persona' ? '/User Avatars/' : '/characters/';
        if (pathname.startsWith(prefix)) return pathname.slice(prefix.length);
    } catch { /* Older messages can have missing or invalid avatar URLs. */ }
    return '';
}

/** Resolve a message's saved speaker, including thumbnails from older chats. */
export function messageSpeakerAvatar(message, { soloAvatar, personas, origin }) {
    if (message.is_system || message.extra?.isSmallSys || Array.isArray(message.extra?.tool_invocations)) return '';
    if (message.is_user) {
        if (message.force_avatar) return knownAvatarUrl(message.force_avatar, 'persona', origin);
        let match = '';
        for (const [avatar, name] of Object.entries(personas ?? {})) {
            if (name !== message.name) continue;
            if (match) return '';
            match = avatar;
        }
        return match;
    }
    if (message.original_avatar && message.original_avatar !== 'none') return message.original_avatar;
    if (message.force_avatar) return knownAvatarUrl(message.force_avatar, 'avatar', origin);
    return soloAvatar && soloAvatar !== 'none' ? soloAvatar : '';
}
