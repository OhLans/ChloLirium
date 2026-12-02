import { getContext, createFrameTask, createObserverRegistry, onSillyTavernEvents, setText, setAttribute, setHidden, toggleClass } from '../../core/runtime.js';

import { decorateCharacterCards, syncPortraitSources } from './cards.js';
import { bindCharacterToolbar, syncGridButton } from './toolbar.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const observers = createObserverRegistry();
const subscriptions = [];
const scheduleRefresh = createFrameTask(refreshVisiblePanels);
const scheduleEditorChrome = createFrameTask(() => {
    syncEditorHero();
    syncEditorChrome();
});
let lifetime;

function closeOverflowOnEscape(event, disclosure) {
    if (event.key !== 'Escape' || !disclosure.open) return;
    event.preventDefault();
    event.stopPropagation();
    disclosure.open = false;
    disclosure.querySelector('summary').focus();
}

function onOutsideOverflow(event) {
    for (const id of ['rcp-create-menu', 'rcp-detail-menu']) {
        const menu = document.getElementById(id);
        if (menu?.open && !menu.contains(event.target)) menu.open = false;
    }
}

function onCharacterActionsEscape(event) {
    if (event.key !== 'Escape' || event.isComposing || $('dialog[open]')) return;
    const menu = $('#rcp-detail-menu[open]');
    if (!menu?.getClientRects().length) return;
    const more = $('#rcp-more-disclosure[open]', menu);
    // Chat loading can move focus to the composer while the menu is still open.
    closeOverflowOnEscape(event, more?.contains(document.activeElement) ? more : menu);
}

function bindCharacterActions(menu, signal) {
    const primary = $('#rcp-primary-actions', menu);
    const more = $('#rcp-more-disclosure', menu);
    const options = $('#rcp-more-actions', more);
    const close = () => {
        const restoreFocus = menu.contains(document.activeElement);
        menu.open = false;
        if (restoreFocus) menu.querySelector('summary').focus({ preventScroll: true });
    };

    menu.addEventListener('toggle', () => {
        if (menu.open) return;
        more.open = false;
        const formats = $('#export_format_popup', menu);
        if (formats && getComputedStyle(formats).display !== 'none') $('#export_button', menu)?.click();
    }, { signal });
    primary.addEventListener('click', event => {
        const action = event.target.closest('.rcp-detail-action');
        // The native export format picker needs its anchor to stay visible.
        if (action && action.id !== 'export_button') close();
    }, { signal });

    more.addEventListener('toggle', () => {
        if (!more.open) return;
        const select = $('#char-management-dropdown');
        const rows = [];
        for (const option of select?.options || []) {
            if (!option.id || option.hidden || getComputedStyle(option).display === 'none') continue;
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = option.label.trim();
            button.disabled = option.matches(':disabled');
            button.addEventListener('click', () => {
                if (!select.contains(option) || option.matches(':disabled')) return;
                close();
                select.selectedIndex = option.index;
                select.dispatchEvent(new Event('change', { bubbles: true }));
            });
            rows.push(button);
        }
        options.replaceChildren(...rows);
    }, { signal });
}

/* =========================================================
   CHARACTER LIST
   ========================================================= */
function isCharacterListVisible(block = $('#rm_characters_block')) {
    if (!block) return false;
    return getComputedStyle(block).display !== 'none';
}

function isCharacterEditorVisible(editor = $('#rm_ch_create_block')) {
    if (!editor) return false;
    return getComputedStyle(editor).display !== 'none';
}

function syncCharacterListChrome(block = $('#rm_characters_block')) {
    const active = isCharacterListVisible(block);
    toggleClass(document.body, 'rcp-character-list-active', active);
    if (!active && $('#rcp-create-menu')) $('#rcp-create-menu').open = false;
}

/* =========================================================
   CHARACTER EDITOR
   ========================================================= */
function getContextCharacter() {
    const ctx = getContext();
    const id = ctx?.characterId;
    return id === undefined || id === null ? null : ctx?.characters?.[id] || null;
}

function isCreatingCharacter() {
    return $('#form_create')?.getAttribute('actiontype') === 'createcharacter';
}

function activateEditorPane(key) {
    const shell = $('#rcp-character-shell');
    if (!shell) return;
    shell.dataset.rcpPane = key;

    $$('#rcp-section-nav .rcp-section-tab', shell).forEach(tab => {
        tab.classList.toggle('active', tab.dataset.rcpPane === key);
        setAttribute(tab, 'aria-pressed', String(tab.dataset.rcpPane === key));
    });
    $$('#rcp-content-panes .rcp-content-pane', shell).forEach(pane => {
        pane.classList.toggle('active', pane.dataset.rcpPane === key);
    });
}

let heroSource;
function syncEditorHero() {
    const hero = $('#rcp-character-hero');
    const image = $('#avatar_load_preview')?.getAttribute('src');
    if (hero && image && heroSource !== image) {
        heroSource = image;
        hero.style.setProperty('--rcp-hero-image', `url("${image.replace(/"/g, '%22')}")`);
    }
}

function syncEditorChrome() {
    const active = isCharacterEditorVisible();
    const creating = isCreatingCharacter();
    toggleClass(document.body, 'rcp-character-editor-active', active);
    toggleClass(document.body, 'rcp-creating-character', creating);
    setHidden($('#rcp-character-name-row'), !active);
    setHidden($('#rcp-character-hero'), !active || $('#hideCharPanelAvatarButton')?.getAttribute('aria-pressed') === 'false');
    setHidden($('#rcp-name-slot'), !creating);
    setHidden($('#rcp-character-name'), creating);
    setText($('#rcp-character-name'), getContextCharacter()?.name || $('#character_name_pole')?.value || '');
    toggleClass($('#create_button_label'), 'rcp-create-submit-hidden', !creating);
    if (!active) $('#rcp-detail-menu').open = false;

    const advanced = $('#rcp-advanced-inline');
    const key = creating ? 'create' : getContextCharacter()?.avatar || '';
    if (advanced.dataset.card !== key) {
        advanced.dataset.card = key;
        advanced.open = false;
    }
}

function bindEditor(signal) {
    bindCharacterActions($('#rcp-detail-menu'), signal);
    for (const tab of $$('.rcp-section-tab')) {
        tab.addEventListener('click', () => activateEditorPane(tab.dataset.rcpPane), { signal });
    }
    const banner = $('#hideCharPanelAvatarButton');
    banner.addEventListener('click', () => {
        banner.setAttribute('aria-pressed', String(banner.getAttribute('aria-pressed') === 'false'));
        syncEditorChrome();
    }, { signal });
    const definitions = $('#rcp-advanced-inline');
    definitions.addEventListener('keydown', event => closeOverflowOnEscape(event, definitions), { signal });
}

function refreshVisiblePanels() {
    const listBlock = $('#rm_characters_block');
    const editor = $('#rm_ch_create_block');
    const group = $('#rm_group_chats_block');
    toggleClass(document.body, 'rcp-group-active', group && getComputedStyle(group).display !== 'none');

    syncCharacterListChrome(listBlock);

    if (editor) {
        if (isCharacterEditorVisible(editor)) syncEditorHero();
        syncEditorChrome();
    }
}

function observeState(key, node, attributes, callback) {
    observers.observe(key, node, { attributes: true, attributeFilter: attributes }, callback);
}

function observeDisplay(key, node) {
    // jQuery fades/slides mutate opacity and dimensions every animation tick.
    // Only a display change switches which panel/header needs updating.
    let display = node?.style.display;
    observeState(key, node, ['style'], () => {
        const next = node.style.display;
        if (next === display) return;
        display = next;
        scheduleRefresh();
    });
}

function bindSillyTavernEvents() {
    subscriptions.push(onSillyTavernEvents(['CHARACTER_EDITOR_OPENED'], scheduleRefresh));
    subscriptions.push(onSillyTavernEvents(['CHAT_CHANGED', 'CHARACTER_EDITED', 'CHARACTER_RENAMED'], scheduleEditorChrome));
}

function setupTargetedObservers() {
    const list = $('#rm_print_characters_block');
    observers.observe('character-list', list, { childList: true }, mutations => {
        for (const mutation of mutations) {
            decorateCharacterCards([...mutation.addedNodes].filter(node => node.parentNode === list));
        }
    });
    let grid = document.body.classList.contains('charListGrid');
    observeState('grid-layout', document.body, ['class'], () => {
        const next = document.body.classList.contains('charListGrid');
        if (next === grid) return;
        grid = next;
        syncGridButton(next);
        syncPortraitSources(list?.children || []);
    });
    observeDisplay('list-display', $('#rm_characters_block'));
    observeDisplay('group-display', $('#rm_group_chats_block'));
    observeDisplay('editor-display', $('#rm_ch_create_block'));
    observeState('avatar-preview', $('#avatar_load_preview'), ['src'], scheduleEditorChrome);
    observeState('create-mode', $('#form_create'), ['actiontype'], scheduleRefresh);
}

export function refresh() {
    setupTargetedObservers();
    decorateCharacterCards($('#rm_print_characters_block')?.children || []);
    refreshVisiblePanels();
}

export function init() {
    if (lifetime) return;
    lifetime = new AbortController();
    const { signal } = lifetime;
    document.body.classList.add('rivelle-character-panels');
    bindCharacterToolbar(signal);
    bindEditor(signal);
    bindSillyTavernEvents();
    setupTargetedObservers();
    decorateCharacterCards($('#rm_print_characters_block')?.children || []);
    document.addEventListener('pointerdown', onOutsideOverflow, { signal });
    document.addEventListener('keydown', onCharacterActionsEscape, { capture: true, signal });
    refreshVisiblePanels();
}

export function cleanup() {
    lifetime?.abort();
    lifetime = undefined;
    observers.disconnect();
    subscriptions.splice(0).forEach(unsubscribe => unsubscribe());
    scheduleRefresh.cancel();
    scheduleEditorChrome.cancel();
    syncPortraitSources($('#rm_print_characters_block')?.children || [], false);
    delete $('#right-nav-panel')?.dataset.cardShape;
    document.body.classList.remove('rivelle-character-panels', 'rcp-character-editor-active', 'rcp-character-list-active', 'rcp-creating-character', 'rcp-group-active');
}
