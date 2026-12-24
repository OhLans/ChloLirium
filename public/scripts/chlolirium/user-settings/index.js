import { currentValues, finishPreview } from './atelier-state.js';
import { mountSpeakerStyleSettings } from '../speaker-styles/settings.js';
import { eventSource, event_types } from '../../../script.js';
import { t } from '../../i18n.js';
import { getAppliedThemeName, updateTheme } from '../../power-user.js';
import { appearancePages, populateAppearance } from './appearance.js';
import { byId, button, element, icon } from './components.js';
import { populatePreferences, preferencePages } from './preferences.js';
import { initCssSnippets } from './snippets.js';
import { themeDisplayName } from './theme-data.js';

const categories = [
    ['interface', 'Interface', 'Theme, avatars, layout, CSS', 'desktop'],
    ['chat', 'Chat & Messages', 'Sending, editing, streaming', 'comment'],
    ['general', 'General', 'Language, account, imports', 'user'],
    ['advanced', 'Advanced', 'Macros, scripts, diagnostics', 'code'],
];

// Native labels include both wrapping and external labels. Resolve them in
// document order once per query so translated and newly mounted fields work.
function settingLabels(drawer) {
    const labels = new Map();
    for (const label of document.getElementsByTagName('label')) {
        const node = label.htmlFor ? document.getElementById(label.htmlFor) : label.control;
        if (!node || labels.has(node) || !drawer.contains(node)) continue;
        const text = label.textContent.trim();
        if (text) labels.set(node, text);
    }
    return labels;
}

function controlName(node, labels) {
    return (node.dataset.settingLabel || node.getAttribute('aria-label') || labels.get(node) || node.getAttribute('title')
        || (node.matches('button, .menu_button') ? node.textContent : '') || node.closest('[title]')?.getAttribute('title') || '').trim();
}

function expandParents(node, page) {
    for (let parent = node.parentElement; parent && parent !== page; parent = parent.parentElement) {
        if (parent.tagName === 'DETAILS') parent.open = true;
        if (parent.classList.contains('inline-drawer-content') && getComputedStyle(parent).display === 'none') {
            parent.parentElement.querySelector(':scope > .inline-drawer-toggle')?.click();
        }
    }
}

function isSearchable(node, page) {
    for (let parent = node; parent && parent !== page; parent = parent.parentElement) {
        if (parent.hidden || parent.classList.contains('displayNone')) return false;
        if (parent.style.display === 'none' && !parent.classList.contains('inline-drawer-content')) return false;
    }
    return !node.hasAttribute('data-for') && node.dataset.settingsSearch !== 'ignore';
}

export function initUserSettings() {
    const drawer = byId('user-settings-block');
    if (!drawer || drawer.classList.contains('chlo-user-settings')) return;
    const railToggle = document.querySelector('#user-settings-button > .drawer-toggle');
    const wand = byId('extensionsMenuButton');
    const wandAction = byId('chlo-chat-appearance-action');
    drawer.classList.add('chlo-user-settings', 'fillLeft');
    drawer.setAttribute('aria-labelledby', 'chlo-settings-heading');
    railToggle?.setAttribute('aria-controls', drawer.id);

    const bounds = element('div', 'chlo-settings-shell');
    const top = element('header', 'chlo-settings-header');
    const back = button('Back', () => {
        const fromSpeaker = current === 'speaker-styles';
        openPage(trail.pop() ?? 'home');
        if (fromSpeaker) scroll.scrollTop = speakerReturnScroll;
    }, 'arrow-left');
    const heading = element('h3', '', 'User Settings');
    heading.id = 'chlo-settings-heading';
    heading.tabIndex = -1;
    const close = button('Close User Settings', () => {
        const fromWand = isAppearanceShortcut(current);
        railToggle?.click();
        if (fromWand) wand?.focus({ preventScroll: true });
    }, 'xmark');
    const searchRow = element('label', 'chlo-settings-search-row');
    const query = element('input');
    query.type = 'search';
    query.placeholder = 'Search settings';
    query.setAttribute('aria-label', 'Search settings');
    searchRow.append(icon('magnifying-glass'), query);
    const appearanceTabs = element('div', 'chlo-appearance-segments chlo-appearance-shortcut-tabs');
    appearanceTabs.setAttribute('role', 'group');
    appearanceTabs.setAttribute('aria-label', t`Chat appearance`);
    const appearanceTabButtons = [
        ['shortcut-interface', button(t`Chat Interface`, () => openPage('shortcut-interface', { focus: false }))],
        ['shortcut-colors', button(t`Theme & Colors`, () => openPage('shortcut-colors', { focus: false }))],
    ];
    appearanceTabs.append(...appearanceTabButtons.map(([, tab]) => tab));
    const save = button(t`Save`, async () => {
        save.disabled = true;
        try {
            await updateTheme();
        } catch (error) {
            console.error('Unable to save theme', error);
        } finally {
            save.disabled = false;
        }
    });
    save.classList.add('chlo-save-theme');
    save.setAttribute('aria-label', t`Save changes`);
    top.append(back, heading, save, close);
    const scroll = element('div', 'chlo-settings-scroll');
    const home = element('div', 'chlo-settings-home');
    const results = element('div', 'chlo-settings-results');
    const allPages = [...categories, ...appearancePages, ...preferencePages, ['snippets', 'CSS Snippets']];
    const pages = Object.fromEntries(allPages.map(([id]) => [id, element('div', 'chlo-settings-page')]));
    for (const [id, page] of Object.entries(pages)) page.dataset.settingsPage = id;
    for (const [id] of [...appearancePages, ...preferencePages]) pages[id].classList.add('chlo-appearance-page');
    for (const [id] of preferencePages) pages[id].classList.add('chlo-preference-page');
    pages.snippets.classList.add('chlo-snippets');
    const themeLabel = element('span', 'chlo-settings-badge');
    function syncThemeLabel() {
        themeLabel.textContent = themeDisplayName(getAppliedThemeName()) || 'Themes';
        save.title = t`Save changes` + ' · ' + themeLabel.textContent;
    }
    const names = Object.fromEntries(allPages.map(([id, name]) => [id, name]));
    const trail = [];
    let current = 'home';
    let speakerReturnScroll = 0;
    let wasOpen = false;

    function showDrawer() {
        if (!drawer.classList.contains('openDrawer')) railToggle?.click();
    }

    function isAppearanceShortcut(id) {
        return id === 'shortcut-interface' || id === 'shortcut-colors';
    }

    function openPage(id, { focus = true, role, avatar } = {}) {
        // Keep the chat preview, edit history and scroll position when following a speaker link.
        if (id === 'speaker-styles') speakerReturnScroll = scroll.scrollTop;
        else if (!['appearance-interface', 'shortcut-interface', 'appearance-chat'].includes(id)) finishPreview();
        if (current === 'speaker-styles') speakers.refreshLinks();
        current = id;
        const shortcut = isAppearanceShortcut(id);
        heading.textContent = shortcut ? t`Chat appearance` : names[id] ?? 'User Settings';
        home.hidden = id !== 'home';
        results.hidden = id !== 'search';
        if (id === 'home' && results.childElementCount) results.replaceChildren();
        searchRow.hidden = id !== 'home' && id !== 'search';
        back.hidden = shortcut || id === 'home' || id === 'search';
        appearanceTabs.hidden = !shortcut;
        save.hidden = !shortcut && id !== 'interface' && !appearancePages.some(([key]) => key === id);
        drawer.classList.toggle('chlo-appearance-shortcut', shortcut);
        wandAction?.setAttribute('aria-expanded', String(shortcut));
        close.setAttribute('aria-label', shortcut ? t`Close chat appearance` : t`Close User Settings`);
        close.title = close.getAttribute('aria-label');
        for (const [key, tab] of appearanceTabButtons) tab.setAttribute('aria-pressed', String(key === id));
        const visible = id === 'shortcut-interface' || id === 'appearance-interface' ? ['appearance-chat']
            : id === 'shortcut-colors' ? ['appearance-colors'] : [id];
        for (const [key, page] of Object.entries(pages)) page.hidden = !visible.includes(key);
        if (id === 'speaker-styles') speakers.open(role, avatar);
        syncThemeLabel();
        scroll.scrollTop = 0;
        if (focus) heading.focus({ preventScroll: true });
    }

    function navigate(id, options) {
        if (current !== id) trail.push(current);
        openPage(id, options);
    }

    function reveal(node, page) {
        navigate(page, { focus: false, role: node.dataset.speakerRole });
        expandParents(node, pages[page]);
        if (node.tagName === 'SUMMARY' && node.parentElement.tagName === 'DETAILS') node.parentElement.open = true;
        node.focus({ preventScroll: true });
        node.scrollIntoView({ block: 'nearest' });
    }

    function navRow(title, handler, subtitle, glyph, badge) {
        const row = button(title, handler);
        row.classList.add(subtitle ? 'chlo-settings-category' : 'chlo-settings-link');
        const copy = element('span', 'chlo-settings-category-copy');
        copy.append(element('strong', '', title));
        if (subtitle) copy.append(element('small', '', subtitle));
        row.replaceChildren();
        if (glyph) row.append(icon(glyph));
        row.append(copy);
        if (badge) row.append(badge);
        row.append(icon('chevron-right'));
        return row;
    }

    for (const [id, name] of [['ui_language_select', 'Language'], ['customCSS', 'Custom CSS']]) {
        const node = byId(id);
        if (node) node.dataset.settingLabel = name;
    }

    function renderSearch() {
        const term = query.value.trim().toLowerCase();
        trail.length = 0;
        if (!term) { openPage('home', { focus: false }); return; }
        if (current !== 'search') openPage('search', { focus: false });
        else scroll.scrollTop = 0;
        const labels = settingLabels(drawer);
        const matches = document.createDocumentFragment();
        const seen = new Set();
        for (const [page, root] of Object.entries(pages)) {
            if (page === 'snippets') continue;
            if (names[page].toLowerCase().includes(term)) {
                matches.append(navRow(names[page], () => navigate(page)));
            }
            for (const node of root.querySelectorAll('input:not([type=hidden]):not([type=file]), select, textarea, button, summary, [id].menu_button')) {
                if (!isSearchable(node, root)) continue;
                const name = controlName(node, labels) || (node.tagName === 'SUMMARY' ? node.textContent.trim() : '');
                const keywords = [name, node.dataset.settingAliases].filter(Boolean).join(' ').toLowerCase();
                // Both the interface and a speaker can have Custom CSS and font settings.
                const key = page === 'speaker-styles' ? page + ':' + name : name;
                if (!name || seen.has(key) || !keywords.includes(term)) continue;
                seen.add(key);
                matches.append(navRow(name, () => {
                    if (node.id === 'chlo-css-snippets-link') navigate('snippets');
                    else reveal(node, page);
                }, names[page]));
            }
        }
        if (!matches.childElementCount) matches.append(element('p', 'chlo-settings-empty', 'No matching settings.'));
        results.replaceChildren(matches);
    }

    scroll.append(home, results, ...Object.values(pages));
    bounds.append(top, searchRow, appearanceTabs, scroll);
    drawer.append(bounds);
    const speakerLinks = populateAppearance(pages, navRow, navigate);
    const openSpeaker = (role, avatar) => navigate('speaker-styles', { role, avatar });
    const shortcut = navRow(names['speaker-styles'], () => openSpeaker());
    shortcut.dataset.settingsSearch = 'ignore';
    speakerLinks.append(shortcut);
    const speakers = mountSpeakerStyleSettings(pages['speaker-styles'], speakerLinks, openSpeaker, currentValues);
    populatePreferences(pages, navRow, navigate);
    initCssSnippets(pages.snippets, () => {
        query.value = '';
        showDrawer();
        trail.splice(0, trail.length, 'home', 'interface', 'appearance-advanced', 'appearance-css');
        openPage('snippets');
    });

    eventSource.on(event_types.UI_THEME_CHANGED, syncThemeLabel);
    for (const [key, name, detail, glyph] of categories) {
        const row = navRow(name, () => navigate(key), detail, glyph, key === 'interface' ? themeLabel : null);
        if (key === 'interface') row.classList.add('chlo-settings-category-primary');
        home.append(row);
    }
    query.addEventListener('input', renderSearch);
    wandAction?.addEventListener('click', () => {
        showDrawer();
        openPage('shortcut-interface');
    });
    drawer.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        if (current === 'home' || isAppearanceShortcut(current)) close.click();
        else if (current === 'search') { query.value = ''; renderSearch(); } else back.click();
    });
    new MutationObserver(() => {
        const open = drawer.classList.contains('openDrawer');
        if (open && !wasOpen) syncThemeLabel();
        railToggle?.setAttribute('aria-expanded', String(open));
        if (!open && wasOpen) {
            query.value = '';
            trail.length = 0;
            openPage('home', { focus: false });
        }
        wasOpen = open;
    }).observe(drawer, { attributes: true, attributeFilter: ['class'] });
    openPage('home', { focus: false });
}
