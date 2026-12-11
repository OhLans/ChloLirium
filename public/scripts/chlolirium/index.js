import { extension_settings } from '../extensions.js';
import { saveSettingsDebounced } from '../../script.js';
import { addLocaleData, getCurrentLocale } from '../i18n.js';
import { initCharacterThemes } from '../power-user.js';
import { migrateNativeInterfaceSettings } from '../../shared/compat/integrated-extensions.js';
import { initLoreActivity } from './lorebooks/activity.js';
import { initRecallHistory } from './recall/generation.js';
import { initChatEditor } from './chat-editor/launcher.js';
import { openExtensionPage } from './extensions/drawer.js';
import { initTrackerHistory } from './story-tracker/chronicle.js';

let initialization;

async function loadInterfaceLocale() {
    const locale = getCurrentLocale();
    const sources = {
        'moonlit-echoes': ['zh-tw', 'zh-cn', 'ko-kr', 'vi-vn', 'th-th'],
        'chat-completion-tabs': ['zh-tw', 'zh-cn'],
    };
    await Promise.all(Object.entries(sources).map(async ([folder, languages]) => {
        if (!languages.includes(locale)) return;
        try {
            const response = await fetch(new URL(`./${folder}/i18n/${locale}.json`, import.meta.url));
            if (response.ok) addLocaleData(locale, await response.json());
        } catch (error) {
            console.warn('Could not load interface translations', error);
        }
    }));
}

/** Called by core settings startup, including when extensions are disabled.
 * The one shared promise prevents duplicate handlers on later settings loads. */
export function initChloLirium() {
    if (initialization) return initialization;
    initialization = (async () => {
        if (migrateNativeInterfaceSettings(extension_settings)) saveSettingsDebounced();
        await loadInterfaceLocale();
        // Theme definitions translate their labels at module evaluation. Import
        // after core localization is ready, avoiding the core module cycles.
        const [theme, tabs, courtyard, identity, emoji, persona, presets, settings, chatToolbar, memoryBooks, storyTracker, guidedGenerations, memory] = await Promise.all([
            import('./moonlit-echoes/index.js'),
            import('./chat-completion-tabs/index.js'),
            import('./courtyard/index.js'),
            import('./identity-switch/index.js'),
            import('./emoji-picker/index.js'),
            import('./quick-persona/index.js'),
            import('./presets/index.js'),
            import('./user-settings/index.js'),
            import('./chat-toolbar/index.js'),
            import('./memory-books/index.js'),
            import('./story-tracker/index.js'),
            import('./guided-generations/index.js'),
            import('./memory/index.js'),
        ]);
        await theme.initMoonlitTheme();
        presets.initPresetPanel();
        tabs.initCompletionTabs();
        initLoreActivity();
        courtyard.initCourtyard();
        identity.initIdentityControls();
        emoji.initEmojiPicker();
        persona.initQuickPersona();
        settings.initUserSettings();
        chatToolbar.initChatToolbar();
        memoryBooks.initMemoryBooks();
        memory.initWorkspace();
        initRecallHistory();
        initChatEditor();
        initTrackerHistory();
        guidedGenerations.initGuidedGenerations();
        initCharacterThemes();
        void storyTracker.initTrackerSettings().catch(error => console.warn('Could not load Story Tracker settings.', error));
        document.getElementById('chlo-tracker-action')?.addEventListener('click', () => {
            void storyTracker.openTracker().catch(() => toastr.error('Couldn’t open Story Tracker.'));
        });
        document.getElementById('chlo-recall-action')?.addEventListener('click', event => {
            void openExtensionPage(event.currentTarget, show => import('./recall/index.js').then(recall => recall.openRecall(show)))
                .catch(() => toastr.error('Couldn’t open Recall.'));
        });
    })();
    return initialization;
}
