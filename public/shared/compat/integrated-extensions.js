/** Former extension identities, used only to prevent duplicate implementations.
 * Core features have no manifests, loader entries, or extension enable flags. */
export const legacySnippetFolder = 'SillyTavern-CssSnippets';

export const integratedFeatures = [
    { id: 'chlo-css-snippets', folders: [legacySnippetFolder], titles: ['CSS Snippets'] },
    { id: 'chlo-moonlit-echoes', folders: ['SillyTavern-MoonlitEchoesTheme'], titles: ['Moonlit Echoes Theme'] },
    { id: 'chlo-courtyard', folders: ['SillyTavern-MoonlitCourtyardSuit'], titles: ['Moonlit Courtyard Suit', 'Moonlit Courtyard Suite'] },
    { id: 'chlo-chat-completion-tabs', folders: ['SillyTavern-ChatCompletionTabs'], titles: ['Chat Completion Tabs'] },
    { id: 'chlo-identity-switch', folders: ['SillyTavern-IdentitySwitch', 'SillyTavern-PersonaIdentity'], titles: ['Identity Switch', 'Persona Identity'] },
    { id: 'chlo-emoji-picker', folders: ['Extension-EmojiPicker'], titles: ['Emoji Picker'] },
    { id: 'chlo-quick-persona', folders: ['Extension-QuickPersona'], titles: ['Quick Persona'] },
    {
        id: 'chlo-guided-generations',
        folders: ['GuidedGenerations-Extension', 'GuidedGenerations'],
        titles: ['Guided Generations Extension', 'Guided Generations'],
        repos: ['Samueras/GuidedGenerations-Extension'],
    },
    {
        id: 'quick-reply',
        folders: ['SillyTavern-QuickRepliesDrawer', 'QuickRepliesDrawer', 'DwarvenQuickReplies', 'QuickRepliesDwarven'],
        titles: ['Quick Replies Drawer', 'Dwarven Quick Replies', 'Quick Replies Dwarven'],
        repos: ['LenAnderson/SillyTavern-QuickRepliesDrawer'],
    },
    {
        id: 'chlo-quick-reply-bar',
        folders: ['SillyTavern-SimpleQRBarToggle', 'SimpleQRBarToggle'],
        titles: ['Simple QR Bar Toggle'],
        repos: ['IceFog72/SillyTavern-SimpleQRBarToggle'],
    },
    {
        id: 'chlo-chat-top-bar',
        folders: ['Extension-TopInfoBar'],
        titles: ['Chat Top Bar', 'Chat Top Info Bar'],
        repos: ['SillyTavern/Extension-TopInfoBar'],
    },
    {
        id: 'chlo-keep-swipe',
        folders: ['all-but-this-swipe'],
        titles: ['All But This Swipe'],
        repos: ['Avilnetro/all-but-this-swipe'],
    },
    {
        id: 'chlo-lore-activity',
        folders: ['SillyTavern-WorldInfoInfo', 'WorldInfoInfo', 'WorldInfoInfoCompatFix'],
        titles: ['WorldInfo Info', 'World Info Info', 'WorldInfo Info - Moonlit Compatibility Fix'],
        repos: ['LenAnderson/SillyTavern-WorldInfoInfo', 'aikohanasaki/SillyTavern-WorldInfoInfo'],
    },
    {
        id: 'chlo-stscript-library',
        folders: ['SillyTavern-LALib', 'LALib'],
        titles: ['LALib'],
        repos: ['LenAnderson/SillyTavern-LALib'],
    },
];

const normalize = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Match only repositories we have deliberately replaced. A similarly named fork may differ. */
export function integratedExtensionByRepository(value) {
    try {
        const url = new URL(value);
        if (url.hostname !== 'github.com') return undefined;
        const path = url.pathname.replace(/\/+$/, '').replace(/\.git$/i, '').slice(1).toLowerCase();
        return integratedFeatures.find(feature => feature.repos?.some(repo => repo.toLowerCase() === path));
    } catch {
        return undefined;
    }
}

export function isIntegratedExtension(name, manifest) {
    const folder = normalize(name.split('/').at(-1));
    return integratedFeatures.some(feature => name === feature.id || (name.startsWith('third-party/') && (
        feature.folders.some(alias => normalize(alias) === folder)
        || feature.titles.some(title => normalize(title) === normalize(manifest?.display_name))
    ))) || (name.startsWith('third-party/') && !!integratedExtensionByRepository(manifest?.homePage));
}

// Dependencies and STScripts may still check the old package names. Keep
// capability reporting separate from discovery and extension management.
export function providesNativeExtension(name) {
    if (typeof name !== 'string') return false;
    const key = normalize(name.replace(/^third-party\//i, ''));
    return !!key && integratedFeatures.some(feature => (feature.repos || feature.id === 'quick-reply')
        && [feature.id, ...feature.folders, ...feature.titles].some(alias => normalize(alias) === key));
}

/** Remove only obsolete bundled-extension switches. The user's standalone
 * copies, checkbox choices and all feature settings remain untouched. */
export function migrateNativeInterfaceSettings(settings) {
    let changed = false;
    if (Array.isArray(settings.disabledExtensions)) {
        const disabled = settings.disabledExtensions.filter(name => !integratedFeatures.some(feature => feature.id === name));
        if (disabled.length !== settings.disabledExtensions.length) {
            settings.disabledExtensions = disabled;
            changed = true;
        }
    }
    if (Object.hasOwn(settings, 'chloliriumBuiltinsMigrated')) {
        delete settings.chloliriumBuiltinsMigrated;
        changed = true;
    }
    return changed;
}
