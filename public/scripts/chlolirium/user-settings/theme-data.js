export const themeAppearanceKey = 'chlo_appearance';
export const appearanceOnlyKey = 'chlo_appearance_only';

/** Keep saved keys stable for snippets and existing theme files. */
export function themeDisplayName(name = '') {
    return String(name ?? '').replace(/\s*[-–—]\s*by Rivelle\s*$/i, '').trim();
}

export function isThemeObject(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/** Before the rail could follow the top bar, every profile was given this tint.
 * Keep colors people changed, and return the old default to the shared tint. */
export function resolveLeftRailBackground(appearance) {
    const mode = appearance?.chloLeftRailBackgroundMode;
    if (mode === 'top-bar' || mode === 'custom') return mode;
    const tint = appearance?.chloLeftRailTint;
    const color = typeof tint === 'string' ? tint.replace(/\s/g, '') : '';
    return color && color !== 'rgba(26,23,22,0.58)' ? 'custom' : 'top-bar';
}

/** Drop the retired master switch while keeping legacy preset values intact. */
export function withoutLegacyAppearanceToggle(values) {
    if (!isThemeObject(values) || !Object.hasOwn(values, 'enabled')) return values;
    const appearance = { ...values };
    delete appearance.enabled;
    return appearance;
}

/** Pick appearance values only; never copy settings such as the legacy library,
 * theme selection, or any other extension data into a portable theme. */
export function appearanceSnapshot(values, definitions, fallback = {}) {
    const entries = [
        { varId: 'useOriginalAvatarImages', default: false },
        ...definitions,
    ];
    return Object.fromEntries(entries.map(({ varId, default: initial }) => {
        const valid = value => typeof value === typeof initial && (typeof value !== 'number' || Number.isFinite(value));
        const own = Object.hasOwn(values ?? {}, varId) ? values[varId] : undefined;
        const inherited = Object.hasOwn(fallback, varId) ? fallback[varId] : undefined;
        return [varId, valid(own) ? own : valid(inherited) ? inherited : initial];
    }));
}

/** The extended part of a unified file takes precedence over a legacy pair. */
export function resolveThemeAppearance(theme, legacy) {
    if (isThemeObject(theme?.[themeAppearanceKey])) return withoutLegacyAppearanceToggle(theme[themeAppearanceKey]);
    return isThemeObject(legacy) ? withoutLegacyAppearanceToggle(legacy) : null;
}

export function readThemeImport(data) {
    if (!isThemeObject(data)) throw new Error('Choose a UI theme JSON file.');
    if (data.moonlitEchoesPreset === true) {
        if (typeof data.presetName !== 'string' || !isThemeObject(data.settings)) throw new Error('Invalid legacy appearance preset.');
        return { name: data.presetName.replace(/^\[Moonlit\]\s*/i, '').trim(), appearance: withoutLegacyAppearanceToggle(data.settings), legacyAppearance: true };
    }
    if (typeof data.name !== 'string') throw new Error('Missing theme name.');
    if (Object.hasOwn(data, themeAppearanceKey) && !isThemeObject(data[themeAppearanceKey])) {
        throw new Error('Invalid extended appearance settings.');
    }
    return { name: data.name.trim(), appearance: withoutLegacyAppearanceToggle(data[themeAppearanceKey]) ?? null, legacyAppearance: false };
}

// Theme files keep their original layout for users who opt into it. Apply
// account layout fields only to a fresh copy at the point of switching.
const chatLayoutFields = [
    'chat_display', 'chat_width', 'chat_appearance', 'hideChatAvatars_enabled', 'avatar_style', 'font_scale',
    'timestamps_enabled', 'mesIDDisplay_enabled', 'message_token_count_enabled', 'timestamp_model_icon',
    'timer_enabled', 'expand_message_actions', 'compact_input_area', 'media_display', 'waifuMode',
    'show_swipe_num_all_messages', 'quick_continue', 'quick_impersonate', 'show_group_chat_queue', 'top_info_bar_placement',
];
const chatArtworkFields = [
    'custom-ChatAvatar', 'mesParagraphSpacingTop', 'mesParagraphSpacingBottom', 'charNameFontSize', 'userNameFontSize',
    'messageTextFontSize', 'messageLineHeight', 'messageTextLetterSpacing', 'justifyParagraphText',
    'custom-EchoAvatarWidth', 'custom-EchoAvatarHeight', 'custom-EchoAvatarMobileWidth', 'custom-EchoAvatarMobileHeight',
    'hideEchoUserIllustration', 'hideMobileEchoBackground', 'customWhisperAvatarWidth', 'customWhisperAvatarAlign',
    'customRippleAvatarWidth', 'customRippleAvatarMobileWidth', 'hideRippleUserAvatar', 'inlineMobileMeta',
    'increaseMobileInputSpacing', 'increaseDesktopInputSpacing', 'mobileQRsBarHeight', 'moveQRsBelowInputMobile',
];

export function withChatLayout(theme, current) {
    const next = { ...theme };
    for (const key of chatLayoutFields) if (Object.hasOwn(current, key)) next[key] = current[key];
    const appearance = current[themeAppearanceKey];
    if (appearance && theme[themeAppearanceKey]) {
        next[themeAppearanceKey] = { ...theme[themeAppearanceKey] };
        for (const key of chatArtworkFields) {
            if (Object.hasOwn(appearance, key)) next[themeAppearanceKey][key] = appearance[key];
        }
    }
    return next;
}
