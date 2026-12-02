import { getContext, createFrameTask, createObserverRegistry, onSillyTavernEvents, setText, setAttribute, setHidden, toggleClass } from '../../core/runtime.js';

import { accountStorage } from '../../../../util/AccountStorage.js';
import { applyLocale, t } from '../../../../i18n.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const observers = createObserverRegistry();
const subscriptions = [];
const scheduleRefresh = createFrameTask(refreshVisiblePanels);
const scheduleEditorChrome = createFrameTask(() => {
    syncEditorHero();
    syncEditorChrome();
});
const moved = new Map();

function rememberAndMove(node, target) {
    if (!node || !target) return;
    if (!moved.has(node)) {
        const placeholder = document.createComment(`rcp-placeholder:${node.id || node.className || node.tagName}`);
        node.parentNode?.insertBefore(placeholder, node);
        moved.set(node, placeholder);
    }
    if (node.parentNode !== target) target.appendChild(node);
}

function restoreNode(node) {
    const placeholder = moved.get(node);
    if (!placeholder?.parentNode) return;
    placeholder.parentNode.insertBefore(node, placeholder);
    placeholder.remove();
    moved.delete(node);
}

const avatarShapes = ['circle', 'rectangle', 'square'];
const avatarShapeKey = 'CharacterDrawer_AvatarShape';
const portraitSources = new WeakMap();

function applyCardShape(shape) {
    const next = avatarShapes.includes(shape) ? shape : 'circle';
    const panel = $('#right-nav-panel');
    if (panel.dataset.cardShape !== next) {
        panel.dataset.cardShape = next;
        syncPortraitSources($('#rm_print_characters_block')?.children || []);
    }
    $$('#rcp-avatar-shapes button').forEach(button => setAttribute(button, 'aria-pressed', String(button.dataset.shape === next)));
}

function needsOriginalPortrait() {
    const shape = $('#right-nav-panel')?.dataset.cardShape;
    return shape === 'rectangle' || (shape === 'square' && document.body.classList.contains('charListGrid'));
}

function trackPortrait(img) {
    const thumbnail = img.getAttribute('src');
    if (!thumbnail?.startsWith('/thumbnail?')) return null;
    const params = new URLSearchParams(thumbnail.slice('/thumbnail?'.length));
    const filename = params.get('file');
    if (params.get('type') !== 'avatar' || !filename) return null;

    const sources = { thumbnail, original: `/characters/${encodeURIComponent(filename)}`, failed: false };
    portraitSources.set(img, sources);
    img.loading = 'lazy';
    img.addEventListener('error', () => {
        if (img.getAttribute('src') !== sources.original) return;
        sources.failed = true;
        img.src = sources.thumbnail;
    });
    return sources;
}

function syncPortraitSources(cards, useOriginal = needsOriginalPortrait()) {
    for (const card of cards) {
        if (!card.matches?.('.rcp-character-card')) continue;
        for (const img of $$(':scope > .avatar img', card)) {
            const sources = portraitSources.get(img) ?? (useOriginal ? trackPortrait(img) : null);
            if (sources) setAttribute(img, 'src', useOriginal && !sources.failed ? sources.original : sources.thumbnail);
        }
    }
}

function closeOverflowOnEscape(event, disclosure) {
    if (event.key !== 'Escape' || !disclosure.open) return;
    event.preventDefault();
    event.stopPropagation();
    disclosure.open = false;
    disclosure.querySelector('summary').focus();
}

function nativeActionButton(node, text) {
    if (!node || node.querySelector('.rcp-control-label')) return;
    const label = document.createElement('span');
    label.className = 'rcp-control-label';
    label.textContent = text;
    node.append(label);
    if (!node.matches('button, label')) {
        node.setAttribute('role', 'button');
        node.tabIndex = 0;
        node.addEventListener('keydown', onNativeActionKey);
    }
}

function onNativeActionKey(event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    event.currentTarget.click();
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

function bindCharacterActions(menu) {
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
    });
    primary.addEventListener('click', event => {
        const action = event.target.closest('.rcp-detail-action');
        // The native export format picker needs its anchor to stay visible.
        if (action && action.id !== 'export_button') close();
    });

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
    });
}

/* =========================================================
   CHARACTER LIST
   ========================================================= */
function suppressNativeCharacterTooltip(card) {
    if (!card) return;

    // SillyTavern puts a native browser tooltip like
    // "[Character] Name / File: avatar.png" on character avatars.
    // It is informational only, so keep the value in data-* and remove the
    // title attribute to prevent the intrusive browser tooltip.
    const targets = [
        card.querySelector(':scope > .avatar'),
        card.querySelector(':scope > .avatar img'),
    ].filter(Boolean);

    for (const node of targets) {
        if (!node.hasAttribute('title')) continue;
        node.dataset.rcpNativeTitle = node.getAttribute('title') || '';
        node.removeAttribute('title');
    }
}

function decorateCharacterCards(cards) {
    for (const card of cards) {
        if (!card.matches?.('.character_select, .group_select, .bogus_folder_select')) continue;
        if (!card.classList.contains('rcp-character-card')) card.classList.add('rcp-character-card');
        suppressNativeCharacterTooltip(card);
    }
    syncPortraitSources(cards);
}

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

function ensureCharacterListShell() {
    const block = $('#rm_characters_block');
    const fixedTop = $('#charListFixedTop');
    const list = $('#rm_print_characters_block');
    if (!block || !fixedTop || !list) return;

    toggleClass(block, 'rcp-list-mode', true);

    let shell = $('#rcp-list-toolbar');
    if (!shell) {
        shell = document.createElement('header');
        shell.id = 'rcp-list-toolbar';
        shell.innerHTML = applyLocale(`
            <div class="rcp-list-heading">
                <h3 data-i18n="Characters">Characters</h3>
                <div id="rcp-pin-slot"></div>
                <button id="rcp-list-close" type="button" class="chlo-settings-button rcp-icon-button" aria-label="Close characters" data-i18n="[aria-label]Close characters"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
            </div>
            <div id="rcp-list-mainline">
                <div id="rcp-search-slot" class="chlo-settings-search-row"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i></div>
                <div id="rcp-sort-slot"></div>
            </div>
            <div id="rcp-list-tools">
                <details id="rcp-create-menu">
                    <summary class="chlo-settings-button"><i class="fa-solid fa-plus" aria-hidden="true"></i><span data-i18n="Create">Create</span><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></summary>
                    <div id="rcp-create-actions"></div>
                </details>
                <div id="rcp-card-view" role="group" aria-label="Card layout" data-i18n="[aria-label]Card layout"></div>
                <div id="rcp-avatar-controls">
                    <span data-i18n="Avatar shape">Avatar shape</span>
                    <div id="rcp-avatar-shapes" role="group" aria-label="Avatar shape" data-i18n="[aria-label]Avatar shape">
                        <button type="button" data-shape="circle" aria-label="Circle" title="Circle" data-i18n="[aria-label]Circle;[title]Circle"><span aria-hidden="true"></span></button>
                        <button type="button" data-shape="rectangle" aria-label="Rectangle" title="Rectangle" data-i18n="[aria-label]Rectangle;[title]Rectangle"><span aria-hidden="true"></span></button>
                        <button type="button" data-shape="square" aria-label="Square" title="Square" data-i18n="[aria-label]Square;[title]Square"><span aria-hidden="true"></span></button>
                    </div>
                </div>
            </div>
            <div id="rcp-bulk-tools"></div>
        `);
        fixedTop.prepend(shell);
        const create = $('#rcp-create-menu', shell);
        create.addEventListener('keydown', event => closeOverflowOnEscape(event, create));
        $('#rcp-create-actions', shell).addEventListener('click', () => { create.open = false; });
        $('#rcp-list-close', shell).addEventListener('click', () => $('#rightNavHolder > .drawer-toggle')?.click());
        $('#rcp-avatar-shapes', shell).addEventListener('click', event => {
            const shape = event.target.closest('button')?.dataset.shape;
            if (!avatarShapes.includes(shape)) return;
            accountStorage.setItem(avatarShapeKey, shape);
            applyCardShape(shape);
        });
    }

    rememberAndMove($('#rm_button_panel_pin_div'), $('#rcp-pin-slot', shell));
    rememberAndMove($('#form_character_search_form'), $('#rcp-search-slot', shell));
    rememberAndMove($('#character_sort_order'), $('#rcp-sort-slot', shell));
    const input = $('#character_search_bar');
    setAttribute(input, 'placeholder', t`Find a character…`);
    setAttribute(input, 'aria-label', t`Find a character`);
    for (const [selector, label] of [
        ['#rm_button_create', t`New character`],
        ['#rm_button_group_chats', t`New group chat`],
        ['#character_import_button', t`Import character`],
        ['#external_import_button', t`Import from a link`],
        ['#bulkEditButton', t`Bulk edit`],
    ]) {
        const node = $(selector);
        rememberAndMove(node, $('#rcp-create-actions', shell));
        nativeActionButton(node, label);
    }
    rememberAndMove($('#rm_buttons_container'), $('#rcp-create-actions', shell));
    rememberAndMove($('#charListGridToggle'), $('#rcp-card-view', shell));
    $$('#rm_print_characters_pagination > .bulkEditOptionElement').forEach(node => rememberAndMove(node, $('#rcp-bulk-tools', shell)));
    const pagination = $('#rm_print_characters_pagination');
    if (list.nextElementSibling !== pagination) {
        rememberAndMove(pagination, block);
        block.append(pagination);
    }

    applyCardShape(accountStorage.getItem(avatarShapeKey));
    syncCharacterListChrome(block);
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

function fullCharacterImage() {
    // In create mode SillyTavern intentionally keeps the previously selected
    // character as global chat context. The editor, however, is a NEW card.
    // Always trust the create form preview there, not the chat context.
    if (isCreatingCharacter()) {
        return $('#avatar_load_preview')?.src || '';
    }

    const char = getContextCharacter();
    if (char?.avatar && char.avatar !== 'none') {
        return `/characters/${encodeURIComponent(char.avatar)}`;
    }
    return $('#avatar_load_preview')?.src || '';
}

function currentCharacterName() {
    const inputName = $('#character_name_pole')?.value?.trim();

    if (isCreatingCharacter()) {
        return inputName || 'New Character';
    }

    return inputName
        || getContextCharacter()?.name
        || $('#rm_button_selected_ch h2')?.textContent?.trim()
        || 'Character';
}

function ensureEditorShell(editor) {
    let shell = $('#rcp-character-shell', editor);
    if (shell) return shell;

    shell = document.createElement('section');
    shell.id = 'rcp-character-shell';
    shell.dataset.rcpPane = 'description';
    shell.innerHTML = applyLocale(`
        <section id="rcp-character-hero">
            <div class="rcp-hero-image"></div>
            <div class="rcp-hero-gradient"></div>
            <div class="rcp-hero-bottom">
                <button id="rcp-avatar-proxy" type="button" aria-label="Change character avatar" data-i18n="[aria-label]Change character avatar">
                    <img alt="">
                </button>
            </div>
        </section>

        <div id="rcp-character-name-row">
            <div id="rcp-back-slot"></div>
            <span id="rcp-character-name"></span>
            <div id="rcp-name-slot" hidden></div>
            <div id="rcp-favorite-slot"></div>
            <div id="rcp-create-submit-slot"></div>
            <details id="rcp-detail-menu">
                <summary class="chlo-settings-button rcp-icon-button" aria-label="Character actions" data-i18n="[aria-label]Character actions"><i class="fa-solid fa-ellipsis" aria-hidden="true"></i></summary>
                <div id="rcp-actions-panel">
                    <div id="rcp-primary-actions"></div>
                    <details id="rcp-more-disclosure">
                        <summary>
                            <i class="fa-solid fa-ellipsis" aria-hidden="true"></i>
                            <span data-i18n="More actions">More actions</span>
                            <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
                        </summary>
                        <div id="rcp-more-actions"></div>
                    </details>
                </div>
            </details>
        </div>

        <nav id="rcp-section-nav" aria-label="Character editor sections" data-i18n="[aria-label]Character editor sections">
            <button class="rcp-section-tab active" type="button" data-rcp-pane="description" aria-pressed="true" data-i18n="Description">Description</button>
            <button class="rcp-section-tab rcp-notes-tab" type="button" data-rcp-pane="creator-notes" aria-pressed="false" data-i18n="Creator Notes">Creator Notes</button>
        </nav>

        <section id="rcp-content-panes">
            <div class="rcp-content-pane active" data-rcp-pane="description"></div>
            <div class="rcp-content-pane" data-rcp-pane="creator-notes"></div>
        </section>
        <details id="rcp-usage" class="chlo-group-fold">
            <summary><span data-i18n="Usage">Usage</span><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></summary>
            <div id="rcp-usage-summary">
                <div id="rcp-usage-token-slot"></div>
                <div id="rcp-usage-stats-slot"></div>
            </div>
        </details>
    `);
    const form = $('#form_create', editor);
    (form || editor).prepend(shell);

    $('#rcp-avatar-proxy', shell).addEventListener('click', () => $('#add_avatar_button')?.click());
    bindCharacterActions($('#rcp-detail-menu', shell));
    $$('.rcp-section-tab', shell).forEach(tab => {
        tab.addEventListener('click', () => activateEditorPane(tab.dataset.rcpPane));
    });

    return shell;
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


function ensureAdvancedDefinitionsInline(editor, descriptionPane) {
    if (!descriptionPane) return;

    let section = $('#rcp-advanced-inline', descriptionPane);
    if (!section) {
        section = document.createElement('section');
        section.id = 'rcp-advanced-inline';
        section.dataset.rcpUserToggled = 'false';
        section.classList.add('rcp-collapsed');
        section.innerHTML = `
            <div class="rcp-advanced-header" role="button" tabindex="0"
                 title="Collapse / expand Advanced Definitions" aria-expanded="false">
                <span class="rcp-advanced-title" data-i18n="Advanced Definitions">Advanced Definitions</span>
                <span id="rcp-advanced-toggle" aria-hidden="true">
                    <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
                </span>
            </div>
            <div id="rcp-advanced-body"></div>
        `;
        descriptionPane.appendChild(section);

        // Advanced Definitions starts CLOSED. The whole header row toggles it.
        const header = $('.rcp-advanced-header', section);
        header?.setAttribute('aria-expanded', 'false');

        const toggleAdvanced = (event) => {
            event?.preventDefault?.();
            event?.stopPropagation?.();
            section.dataset.rcpUserToggled = 'true';
            const collapsed = section.classList.toggle('rcp-collapsed');
            header?.setAttribute('aria-expanded', String(!collapsed));
        };

        header?.addEventListener('click', toggleAdvanced);
        header?.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            toggleAdvanced(event);
        });

        const body = $('#rcp-advanced-body', section);

        // SillyTavern originally listens for input events bubbling through
        // #character_popup to refresh token counts. The real Advanced
        // Definition controls are moved inline, so forward that signal back
        // to the still-hidden native popup container.
        body?.addEventListener('input', () => {
            const popup = $('#character_popup');
            popup?.dispatchEvent(new Event('input', { bubbles: false }));
        });

        // Some themes/extensions interfere with the small "expand editor"
        // buttons after the Advanced Definition fields are moved out of their
        // original popup. Route those clicks through a temporary native
        // .editor_maximize proxy so SillyTavern's own document-level handler
        // opens its normal large editor popup.
        body?.addEventListener('click', (event) => {
            const maximize = event.target.closest?.('.editor_maximize');
            if (!maximize || !body.contains(maximize)) return;

            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();

            const targetId = maximize.getAttribute('data-for');
            if (!targetId) return;

            const proxy = document.createElement('i');
            proxy.className = 'editor_maximize';
            proxy.setAttribute('data-for', targetId);

            const tabMode = maximize.getAttribute('data-tab');
            if (tabMode !== null) proxy.setAttribute('data-tab', tabMode);

            proxy.style.cssText = 'position:fixed;left:-9999px;top:-9999px;pointer-events:none;';
            document.body.appendChild(proxy);
            proxy.click();
            proxy.remove();
        }, true);
    }

    const popup = $('#character_popup');
    const body = $('#rcp-advanced-body', section);
    if (!popup || !body) return;

    // Each character starts with Advanced Definitions closed.
    // After that, preserve whatever state the user chose for the current character.
    const characterKey = isCreatingCharacter() ? 'create' : getContextCharacter()?.avatar || currentCharacterName();
    if (section.dataset.rcpCharacterKey !== String(characterKey || '')) {
        section.dataset.rcpCharacterKey = String(characterKey || '');
        section.dataset.rcpUserToggled = 'false';
        section.classList.add('rcp-collapsed');
        $('.rcp-advanced-header', section)?.setAttribute('aria-expanded', 'false');
    }

    // Keep SillyTavern's actual Advanced Definition controls and event
    // handlers. Only the old popup chrome stays behind in #character_popup.
    const movable = Array.from(popup.children).filter(child => {
        if (child.id === 'character_popup_text') return false;
        if (child.id === 'character_cross') return false;
        if (child.id === 'character_popup_ok') return false;
        if (child.tagName === 'HR' && child.classList.contains('margin-bot-10px')) return false;
        return true;
    });

    movable.forEach(node => rememberAndMove(node, body));

    // The separate book button is now redundant, but leaving the native node
    // alive (just hidden) is safer for upstream/extensions that query it.
    const advancedButton = $('#advanced_div');
    if (advancedButton) {
        advancedButton.classList.add('rcp-native-advanced-hidden');
        advancedButton.setAttribute('aria-hidden', 'true');
        advancedButton.setAttribute('tabindex', '-1');
    }
}

function isNativeCharacterVisualVisible() {
    const originalHeader = $('#avatar-and-name-block');
    if (!originalHeader) return true;
    return getComputedStyle(originalHeader).display !== 'none';
}

function syncExternalFormAssociation(container, form, enabled) {
    if (!container || !form?.id) return;

    // The custom fixed name row lives outside #form_create. Native HTML form
    // controls stop belonging to a form when they are moved outside it unless
    // they explicitly reference that form by id. Preserve each control's
    // original `form` attribute and temporarily associate it with #form_create
    // while the native name row is mounted in our external header.
    $$('input, select, textarea, button', container).forEach(control => {
        if (enabled) {
            if (control.dataset.rcpOriginalFormCaptured !== 'true') {
                control.dataset.rcpOriginalFormCaptured = 'true';
                control.dataset.rcpOriginalForm = control.getAttribute('form') ?? '';
            }
            setAttribute(control, 'form', form.id);
            return;
        }

        if (control.dataset.rcpOriginalFormCaptured === 'true') {
            const original = control.dataset.rcpOriginalForm || '';
            if (original) control.setAttribute('form', original);
            else control.removeAttribute('form');
            delete control.dataset.rcpOriginalForm;
            delete control.dataset.rcpOriginalFormCaptured;
        }
    });
}

function syncCharacterNameControl(editor = $('#rm_ch_create_block'), shell = $('#rcp-character-shell')) {
    if (!editor || !shell) return;

    const creating = isCreatingCharacter();
    const nameDiv = $('#name_div');

    // The whole name row is intentionally moved out of #rcp-character-shell
    // and mounted directly under the hero banner so it does not scroll with
    // the editor body. Do NOT scope these lookups to `shell`: after that move
    // they are no longer descendants of the shell. v0.5.12 did exactly that,
    // so create mode was detected correctly but the real native name input
    // could never be moved into the visible row.
    const nameSlot = $('#rcp-name-slot');
    const displayName = $('#rcp-character-name');

    // During initial card creation the native #character_name_pole is not just
    // decorative: SillyTavern requires it before the card can be submitted.
    // Keep the REAL native input and its listeners, but surface it inside our
    // custom fixed name row instead of leaving it trapped inside the visually
    // hidden native avatar/name shell.
    const form = $('#form_create');
    if (creating && nameDiv && nameSlot) {
        rememberAndMove(nameDiv, nameSlot);
        syncExternalFormAssociation(nameDiv, form, true);
    } else if (!creating && nameDiv) {
        syncExternalFormAssociation(nameDiv, form, false);
        if (moved.has(nameDiv)) restoreNode(nameDiv);
    }

    if (nameSlot) {
        setHidden(nameSlot, !creating);
        setAttribute(nameSlot, 'aria-hidden', String(!creating));
    }

    if (displayName) {
        setHidden(displayName, creating);
        setAttribute(displayName, 'aria-hidden', String(creating));
    }
}

function syncEditorChrome(editor = $('#rm_ch_create_block'), shell = $('#rcp-character-shell')) {
    const active = isCharacterEditorVisible(editor);
    toggleClass(document.body, 'rcp-character-editor-active', active);

    syncCharacterNameControl(editor, shell);

    // The display-only name row lives outside the scrolling editor body so it
    // stays attached to the banner while Description / First Message / etc.
    // scroll underneath it.
    const nameRow = $('#rcp-character-name-row');
    const name = $('#rcp-character-name');
    setText(name, currentCharacterName());
    if (!active && $('#rcp-detail-menu')) $('#rcp-detail-menu').open = false;
    if (nameRow) {
        setHidden(nameRow, !active);
        setAttribute(nameRow, 'aria-hidden', String(!active));
    }

    const hero = $('#rcp-character-hero');
    if (hero) {
        const visible = active && isNativeCharacterVisualVisible();
        setHidden(hero, !visible);
        setAttribute(hero, 'aria-hidden', String(!visible));
    }
}

function mountHeroAtPanelTop(editor, shell) {
    const hero = $('#rcp-character-hero');
    const nameRow = $('#rcp-character-name-row');
    const panel = $('#right-nav-panel');
    const nativeTop = $('#CharListButtonAndHotSwaps', panel);

    if (!hero || !nameRow || !panel || !nativeTop) return;

    // Banner + display name form the non-scrolling visual header.
    // The actual editor shell remains in #rm_ch_create_block and is free to
    // scroll independently below them.
    if (hero.parentNode !== panel || hero.nextElementSibling !== nameRow) {
        panel.insertBefore(hero, nativeTop);
        panel.insertBefore(nameRow, nativeTop);
    } else if (nameRow.nextElementSibling !== nativeTop) {
        panel.insertBefore(nameRow, nativeTop);
    }

    // Visibility and form association are synchronized once by syncEditorChrome.
}

function syncCreateButtonVisibility() {
    const creating = isCreatingCharacter();
    const label = $('#create_button_label');

    // In SillyTavern this submit control finalizes a brand-new character.
    // Existing characters auto-save through the editor, so showing the same
    // button there is misleading (and was exposed by our moved Actions row).
    if (label) {
        label.classList.toggle('rcp-create-submit-hidden', !creating);
        setAttribute(label, 'aria-hidden', String(!creating));
        label.toggleAttribute('inert', !creating);
    }

    // A few native edit-only actions have no useful target until the new card
    // has actually been created. Keep the real SillyTavern nodes alive, but
    // suppress them only while actiontype=createcharacter. They automatically
    // return as soon as ST switches the form back to edit mode.
    toggleClass(document.body, 'rcp-creating-character', creating);
}

function mountExactEditorControls(editor) {
    const shell = $('#rcp-character-shell', editor);
    if (!shell) return;

    const actions = $('#rcp-primary-actions');
    const back = $('#rm_button_back');
    rememberAndMove(back, $('#rcp-back-slot'));
    nativeActionButton(back, t`Back to characters`);
    const favorite = $('#favorite_button');
    rememberAndMove(favorite, $('#rcp-favorite-slot'));
    nativeActionButton(favorite, t`Favorite`);

    const submit = $('#create_button_label');
    rememberAndMove(submit, $('#rcp-create-submit-slot'));
    nativeActionButton(submit, t`Create`);
    syncExternalFormAssociation(submit, $('#form_create'), true);
    syncCreateButtonVisibility();

    const nativeActions = $('.form_create_bottom_buttons_block');
    rememberAndMove(nativeActions, actions);
    rememberAndMove($('#export_format_popup'), $('#rcp-detail-menu'));
    syncExternalFormAssociation(nativeActions, $('#form_create'), true);
    for (const [selector, label] of [
        ['#world_button', t`Character lorebook`],
        ['.form_create_bottom_buttons_block .chat_lorebook_button', t`Chat lorebook`],
        ['#char_connections_button', t`Connected personas`],
        ['#export_button', t`Export character`],
        ['#dupe_button', t`Duplicate character`],
        ['#delete_button', t`Delete character`],
    ]) {
        const control = $(selector);
        control?.classList.add('rcp-detail-action');
        nativeActionButton(control, label);
    }

    // Usage owns ST's live token counter and the real stats control.
    const resultText = $('#result_info_text');
    if (resultText) rememberAndMove(resultText, $('#rcp-usage-token-slot', shell));

    // Keep ST's token-limit warning functional alongside the Usage counter.
    const tokenWarning = $('#chartokenwarning');
    if (tokenWarning) rememberAndMove(tokenWarning, $('#rcp-usage-token-slot', shell));

    const statsButton = $('.rm_stats_button');
    if (statsButton) {
        rememberAndMove(statsButton, $('#rcp-usage-stats-slot', shell));
        statsButton.classList.remove('fa-solid', 'fa-ranking-star');
        statsButton.classList.add('rcp-show-stats');
        statsButton.removeAttribute('data-i18n');
        statsButton.title = t`Show Stats`;
        setText(statsButton, t`Show Stats`);
        statsButton.setAttribute('role', 'button');
        statsButton.tabIndex = 0;
        statsButton.addEventListener('keydown', onNativeActionKey);
    }

    // Keep SillyTavern's banner toggle and mirror its state in the new header.
    const eyeButton = $('#hideCharPanelAvatarButton');
    if (eyeButton) {
        rememberAndMove(eyeButton, actions);
        eyeButton.classList.add('rcp-detail-action');
        nativeActionButton(eyeButton, t`Toggle character banner`);

        if (!eyeButton.dataset.rcpHeroMirrorBound) {
            eyeButton.dataset.rcpHeroMirrorBound = 'true';
            eyeButton.addEventListener('click', () => {
                scheduleEditorChrome();
            });
        }
    }

    // Description pane intentionally contains BOTH Description and First Message.
    const descriptionPane = $('.rcp-content-pane[data-rcp-pane="description"]', shell);
    const description = $('#descriptionWrapper');
    const firstMessage = $('#firstMessageWrapper');
    if (description) rememberAndMove(description, descriptionPane);
    if (firstMessage) rememberAndMove(firstMessage, descriptionPane);

    // Move the two field-level utility buttons out of their headers and into
    // one small row directly under First Message. These are still the real
    // SillyTavern controls, so their native behavior is preserved.
    let fieldActions = $('#rcp-field-actions', descriptionPane);
    if (!fieldActions) {
        fieldActions = document.createElement('div');
        fieldActions.id = 'rcp-field-actions';
        if (firstMessage?.nextSibling) {
            descriptionPane.insertBefore(fieldActions, firstMessage.nextSibling);
        } else {
            descriptionPane.appendChild(fieldActions);
        }
    }

    const extMedia = $('#character_open_media_overrides');
    if (extMedia) {
        extMedia.classList.add('rcp-field-action');
        rememberAndMove(extMedia, fieldActions);
    }

    const altGreetings = $('.open_alternate_greetings');
    if (altGreetings) {
        altGreetings.classList.add('rcp-field-action');
        rememberAndMove(altGreetings, fieldActions);
    }

    // Advanced Definitions now lives at the bottom of the Description pane.
    ensureAdvancedDefinitionsInline(editor, descriptionPane);

    const creatorNotes = $('#spoiler_free_desc');
    if (creatorNotes) rememberAndMove(creatorNotes, $('.rcp-content-pane[data-rcp-pane="creator-notes"]', shell));
}

function syncEditorHero() {
    const hero = $('#rcp-character-hero');
    if (!hero) return;

    const image = fullCharacterImage();
    const heroImg = $('#rcp-avatar-proxy img', hero);
    if (heroImg && image) {
        const resolved = new URL(image, location.href).href;
        if (heroImg.getAttribute('src') !== image && heroImg.src !== resolved) heroImg.src = image;
    }
    const background = image ? `url("${image.replace(/"/g, '\\"')}")` : 'none';
    if (hero.style.getPropertyValue('--rcp-hero-image') !== background) {
        hero.style.setProperty('--rcp-hero-image', background);
    }
}

function ensureCharacterEditorShell() {
    const editor = $('#rm_ch_create_block');
    if (!editor) return;

    toggleClass(editor, 'rcp-editor-mode', true);
    const shell = ensureEditorShell(editor);
    mountExactEditorControls(editor);
    mountHeroAtPanelTop(editor, shell);
    syncEditorHero();
    syncEditorChrome(editor, shell);

    const originalShell = $('#avatar-and-name-block');
    if (originalShell) toggleClass(originalShell, 'rcp-original-header-shell', true);
}

function refreshVisiblePanels() {
    const listBlock = $('#rm_characters_block');
    const editor = $('#rm_ch_create_block');
    const group = $('#rm_group_chats_block');
    toggleClass(document.body, 'rcp-group-active', group && getComputedStyle(group).display !== 'none');

    // Only touch the panel that is actually visible. The old implementation
    // rebuilt BOTH shells after virtually every mutation anywhere in <body>.
    // That was the main source of UI hitching during scrolling/animations.
    if (listBlock) {
        const listVisible = isCharacterListVisible(listBlock);
        if (listVisible) ensureCharacterListShell();
        else syncCharacterListChrome(listBlock);
    }

    if (editor) {
        if (isCharacterEditorVisible(editor)) {
            ensureCharacterEditorShell();
        } else {
            syncEditorChrome(editor, $('#rcp-character-shell'));
        }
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
    subscriptions.push(onSillyTavernEvents(['CHARACTER_PAGE_LOADED', 'CHARACTER_EDITOR_OPENED'], scheduleRefresh));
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
        syncPortraitSources(list?.children || []);
    });
    observeDisplay('list-display', $('#rm_characters_block'));
    observeDisplay('group-display', $('#rm_group_chats_block'));
    observeDisplay('editor-display', $('#rm_ch_create_block'));
    observeDisplay('avatar-display', $('#avatar-and-name-block'));
    observeState('avatar-preview', $('#avatar_load_preview'), ['src'], scheduleEditorChrome);
    observeState('create-mode', $('#form_create'), ['actiontype'], scheduleRefresh);
}

function onNameInput(event) {
    if (event.target?.matches?.('#character_name_pole')) scheduleEditorChrome();
}

export function refresh() {
    setupTargetedObservers();
    decorateCharacterCards($('#rm_print_characters_block')?.children || []);
    refreshVisiblePanels();
}

export function init() {
    document.body.classList.add('rivelle-character-panels');
    ensureCharacterListShell();
    ensureCharacterEditorShell();
    bindSillyTavernEvents();
    setupTargetedObservers();
    decorateCharacterCards($('#rm_print_characters_block')?.children || []);
    document.addEventListener('input', onNameInput);
    document.addEventListener('pointerdown', onOutsideOverflow);
    document.addEventListener('keydown', onCharacterActionsEscape, true);
    refreshVisiblePanels();
}

export function cleanup() {
    observers.disconnect();
    subscriptions.forEach(unsubscribe => unsubscribe());
    scheduleRefresh.cancel();
    scheduleEditorChrome.cancel();
    document.removeEventListener('input', onNameInput);
    document.removeEventListener('pointerdown', onOutsideOverflow);
    document.removeEventListener('keydown', onCharacterActionsEscape, true);
    syncExternalFormAssociation($('#create_button_label'), $('#form_create'), false);
    syncExternalFormAssociation($('#name_div'), $('#form_create'), false);
    syncExternalFormAssociation($('.form_create_bottom_buttons_block'), $('#form_create'), false);
    syncPortraitSources($('#rm_print_characters_block')?.children || [], false);
    delete $('#right-nav-panel')?.dataset.cardShape;
    document.body.classList.remove('rivelle-character-panels', 'rcp-character-editor-active', 'rcp-character-list-active', 'rcp-creating-character', 'rcp-group-active');
    [...moved.keys()].forEach(restoreNode);
    $('#rcp-list-toolbar')?.remove();
    $('#rcp-character-hero')?.remove();
    $('#rcp-character-name-row')?.remove();
    $('#rcp-character-shell')?.remove();
}
