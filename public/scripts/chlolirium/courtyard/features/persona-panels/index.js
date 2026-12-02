import { createFrameTask, createObserverRegistry, onSillyTavernEvents, setAttribute, setHidden } from '../../core/runtime.js';
import { t } from '../../../../i18n.js';

const $ = (selector, root = document) => root.querySelector(selector);
const observers = createObserverRegistry();
const subscriptions = [];
const moved = new Map();
const attributes = new Map();
const cardAttributes = new WeakMap();
const addedClasses = new Map();
const generated = new Set();
const listeners = [];
const scheduleProfile = createFrameTask(syncProfile);
let panel = null;
let nativePersonas = null;
let personaImport = null;
let selectedId = '';
let revealedId = '';
let pendingImageReload = '';
let reloadImage = false;

const iconPaths = {
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
    create: '<path d="M12 4v16M4 12h16"/>',
    backup: '<path d="M12 16V3m-4 4 4-4 4 4M4 14v6h16v-6"/>',
    restore: '<path d="M12 3v13m-4-4 4 4 4-4M4 14v6h16v-6"/>',
    stats: '<path d="M4 20h16M6 16V9m6 7V4m6 12v-5"/>',
    rename: '<path d="m4 16-1 5 5-1L20 8a2.8 2.8 0 0 0-4-4L4 16Zm10-10 4 4"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 4-6 5 7"/>',
    lore: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
    link: '<path d="m10 14 4-4m-5-1 2-2a4.2 4.2 0 0 1 6 6l-2 2m-6-6-2 2a4.2 4.2 0 0 0 6 6l2-2"/>',
    sync: '<path d="M20 10a8 8 0 0 0-14-5L3 8m0-5v5h5M4 14a8 8 0 0 0 14 5l3-3m-5 0h5v5"/>',
    duplicate: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    delete: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
};

function icon(name) {
    const node = make('span', 'rpp-action-icon');
    node.setAttribute('aria-hidden', 'true');
    node.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${iconPaths[name]}</svg>`;
    return node;
}

function personaImageUrl(id) {
    return id ? new URL(`User Avatars/${encodeURIComponent(id)}`, document.baseURI).href : '';
}

function make(tag, className = '', text = '') {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    generated.add(node);
    return node;
}

function listen(node, name, handler) {
    node.addEventListener(name, handler);
    listeners.push(() => node.removeEventListener(name, handler));
}

function rememberAttribute(node, name) {
    if (!attributes.has(node)) attributes.set(node, new Map());
    const original = attributes.get(node);
    if (!original.has(name)) original.set(name, node.getAttribute(name));
}

function attribute(node, name, value) {
    rememberAttribute(node, name);
    setAttribute(node, name, value);
}

function mark(node, name) {
    if (node.classList.contains(name)) return;
    if (!addedClasses.has(node)) addedClasses.set(node, new Set());
    addedClasses.get(node).add(name);
    node.classList.add(name);
}

function move(node, target) {
    if (!node || !target) return;
    if (!moved.has(node)) {
        const placeholder = document.createComment(`rpp:${node.id || node.tagName}`);
        node.before(placeholder);
        moved.set(node, placeholder);
    }
    if (node.parentNode !== target) target.append(node);
}


function iconButton(id, glyph, label) {
    const button = make('button', 'chlo-settings-button rpp-icon-button');
    button.id = id;
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.title = label;
    button.append(icon(glyph));
    return button;
}

function decorateAction(node, glyph, label, compact = false) {
    if (!node) return;
    mark(node, compact ? 'rpp-new-persona' : 'rpp-action');
    attribute(node, 'role', 'button');
    attribute(node, 'tabindex', '0');
    attribute(node, 'aria-label', label);
    node.append(icon(glyph));
    if (!compact) node.append(make('span', 'rpp-action-label', label));
}

function disclosure(id, label, className = 'rpp-fold') {
    const details = make('details', className);
    details.id = id;
    const summary = make('summary', '', label);
    const content = make('div', 'rpp-disclosure-content');
    content.id = `${id}-content`;
    summary.setAttribute('aria-controls', content.id);
    details.append(summary, content);
    return { details, summary, content };
}

function decorateCard(card) {
    if (!card.matches('.avatar-container') || card.parentElement?.id !== 'user_avatar_block') return;
    const name = $('.ch_name', card)?.textContent?.trim() || t`Unnamed persona`;
    if (!cardAttributes.has(card)) {
        const avatar = $('.avatar', card);
        cardAttributes.set(card, {
            attrs: new Map(['title', 'aria-label', 'aria-pressed', 'role', 'tabindex'].map(key => [key, card.getAttribute(key)])),
            avatar,
            avatarTitle: avatar?.getAttribute('title'),
        });
    }
    setAttribute(card, 'title', name);
    setAttribute(card, 'aria-label', name);
    setAttribute(card, 'role', 'button');
    setAttribute(card, 'tabindex', '0');
    setAttribute($('.avatar', card), 'title', name);
}

function syncMoreOptions() {
    const select = $('#persona-management-dropdown', panel);
    if (!select) return;
    const hasExtra = [...select.options].some(option => !option.disabled && !option.hidden && option.value !== 'default' && option.id !== 'persona_lorebook_link');
    const label = select.closest('label');
    if (label) {
        rememberAttribute(label, 'hidden');
        setHidden(label, !hasExtra);
    }
    setHidden($('#rpp-link-lorebook', panel), !$('#persona_lorebook_link', select));
}

function syncProfile() {
    if (!panel) return;
    const list = $('#user_avatar_block', panel);
    const cards = [...list.querySelectorAll(':scope > .avatar-container')];
    const id = nativePersonas?.user_avatar || selectedId || cards.find(card => card.classList.contains('selected'))?.dataset.avatarId || '';
    const active = cards.find(card => card.dataset.avatarId === id);
    for (const card of cards) setAttribute(card, 'aria-pressed', String(card === active));
    setHidden($('#rpp-switcher-empty', panel), cards.length > 0);

    // Keep the on-screen identity visible without scrolling the editor or chat.
    if (active && revealedId !== id && panel.classList.contains('openDrawer')) {
        const item = active.getBoundingClientRect();
        const strip = list.getBoundingClientRect();
        if (item.left < strip.left) list.scrollLeft += item.left - strip.left;
        else if (item.right > strip.right) list.scrollLeft += item.right - strip.right;
        revealedId = id;
    }

    const portrait = $('.rpp-banner-image', panel);
    const url = personaImageUrl(id);
    if (url && (reloadImage || portrait.getAttribute('src') !== url)) {
        if (reloadImage) portrait.removeAttribute('src');
        portrait.src = url;
        setHidden(portrait, false);
    } else if (!url) {
        portrait.removeAttribute('src');
        setHidden(portrait, true);
    }
    reloadImage = false;
}

function buildHeader(shell) {
    const header = make('header', 'chlo-settings-header rpp-header');
    const heading = make('h3', '', t`Persona Management`);
    heading.id = 'rpp-heading';
    const help = $('#PersonaManagement h3 a');
    if (help) {
        attribute(help, 'aria-label', t`Persona Management help`);
        move(help, header);
    }
    header.prepend(heading);
    const close = iconButton('rpp-close', 'close', t`Close Persona Management`);
    listen(close, 'click', () => {
        const trigger = $('#persona-management-button > .drawer-toggle');
        trigger?.click();
        trigger?.focus({ preventScroll: true });
    });
    header.append(close);
    shell.append(header);
}

function buildSwitcher(scroll, list) {
    const section = make('section', 'rpp-picker');
    const row = make('div', 'rpp-switcher');
    const strip = make('div', 'rpp-strip');
    const empty = make('span', 'rpp-switcher-empty', t`No personas found`);
    empty.id = 'rpp-switcher-empty';
    attribute(list, 'role', 'group');
    attribute(list, 'aria-label', t`Switch persona`);
    move(list, strip);
    strip.append(empty);
    row.append(strip);

    const tools = make('div', 'rpp-picker-tools');
    tools.id = 'rpp-picker-tools';
    tools.hidden = true;
    const field = make('label', 'chlo-settings-search-row rpp-search');
    field.append(icon('search'));
    const search = $('#persona_search_bar', panel);
    attribute(search, 'placeholder', t`Find a persona…`);
    attribute(search, 'aria-label', t`Find a persona`);
    move(search, field);
    const sort = $('#persona_sort_order', panel);
    attribute(sort, 'aria-label', t`Sort personas`);
    tools.append(field);
    move(sort, tools);

    const find = iconButton('rpp-find', 'search', t`Find personas`);
    find.setAttribute('aria-controls', tools.id);
    find.setAttribute('aria-expanded', 'false');
    row.append(find);
    listen(find, 'click', () => {
        const open = tools.hidden;
        setHidden(tools, !open);
        setAttribute(find, 'aria-expanded', String(open));
        if (open) search.focus();
        else if (search.value) {
            search.value = '';
            search.dispatchEvent(new Event('input', { bubbles: true }));
        }
    });

    const create = $('#create_dummy_persona', panel);
    move(create, row);
    decorateAction(create, 'create', t`New persona`, true);
    const pagination = make('div', 'rpp-pagination');
    move($('#persona_pagination_container', panel), pagination);
    section.append(row, tools, pagination);
    scroll.append(section);
}

function buildActions(caption) {
    const actions = disclosure('rpp-actions', t`Actions`, 'rpp-actions-menu');
    const nativeActions = $('.persona_controls_buttons_block', caption);
    move(nativeActions, actions.content);

    const link = make('button');
    link.id = 'rpp-link-lorebook';
    link.type = 'button';
    nativeActions.append(link);
    const dropdown = $('#persona-management-dropdown', caption);
    listen(link, 'click', () => {
        const option = $('#persona_lorebook_link', dropdown);
        if (!option) return;
        dropdown.selectedIndex = option.index;
        dropdown.dispatchEvent(new Event('change', { bubbles: true }));
    });
    for (const [id, glyph, label] of [
        ['persona_rename_button', 'rename', t`Rename persona`],
        ['persona_set_image_button', 'image', t`Change persona image`],
        ['persona_lore_button', 'lore', t`Persona lorebook`],
        ['rpp-link-lorebook', 'link', t`Link to persona lorebook`],
        ['sync_name_button', 'sync', t`Apply persona to chat messages`],
        ['persona_duplicate_button', 'duplicate', t`Duplicate persona`],
        ['persona_delete_button', 'delete', t`Delete persona`],
    ]) {
        const button = $(`#${id}`, nativeActions);
        if (button !== link) move(button, nativeActions);
        nativeActions.append(button);
        decorateAction(button, glyph, label);
    }
    move(dropdown.closest('label'), actions.content);

    const management = make('div', 'rpp-library-actions');
    const upload = make('button');
    upload.type = 'button';
    decorateAction(upload, 'image', t`Create persona from image`);
    listen(upload, 'click', () => {
        $('#avatar_upload_overwrite', panel).value = '';
        $('#avatar_upload_file', panel).click();
    });
    management.append(upload);
    for (const [selector, glyph, label] of [
        ['#personas_backup', 'backup', t`Backup personas`],
        ['#personas_restore', 'restore', t`Restore personas`],
        ['.user_stats_button', 'stats', t`Usage stats`],
    ]) {
        const button = $(selector, panel);
        move(button, management);
        decorateAction(button, glyph, label);
    }
    actions.content.append(management);
    caption.append(actions.details);

    const close = (restoreFocus = false) => {
        actions.details.open = false;
        if (restoreFocus) actions.summary.focus({ preventScroll: true });
    };
    listen(actions.content, 'click', event => {
        if (event.target.closest('.rpp-action:not(.disabled)')) close(actions.content.contains(document.activeElement));
    });
    listen(document, 'pointerdown', event => {
        if (actions.details.open && !actions.details.contains(event.target)) close();
    });
    listen(panel, 'keydown', event => {
        if (event.key !== 'Escape' || !actions.details.open) return;
        event.preventDefault();
        event.stopPropagation();
        close(true);
    });
    observers.observe('more', dropdown, { childList: true, subtree: true, attributes: true }, syncMoreOptions);
    return actions.details;
}

function buildProfile(scroll) {
    const banner = make('section', 'rpp-banner');
    const portrait = make('img', 'rpp-banner-image');
    portrait.alt = '';
    portrait.decoding = 'async';
    portrait.draggable = false;
    listen(portrait, 'error', () => setHidden(portrait, true));
    banner.append(portrait);
    const caption = $('#persona_controls', panel);
    mark(caption, 'rpp-banner-caption');
    move(caption, banner);
    const identity = make('div', 'rpp-banner-identity');
    move($('#your_name', caption), identity);
    identity.append(make('span', 'rpp-current-chip', t`Current`));
    caption.prepend(identity);
    const actions = buildActions(caption);
    scroll.append(banner);

    const description = $('#persona_description', panel);
    const descriptionHeading = description.previousElementSibling;
    const placement = $('.persona_management_description_position_container', panel);
    const placementHeading = placement.previousElementSibling;
    const descriptionBlock = make('section', 'rpp-description');
    const descriptionLabel = $('span', descriptionHeading);
    if (!descriptionLabel.id) attribute(descriptionLabel, 'id', 'rpp-description-label');
    attribute(description, 'aria-labelledby', descriptionLabel.id);
    move(descriptionHeading, descriptionBlock);
    move($('.extension_token_counter', placementHeading), descriptionHeading);
    move(description, descriptionBlock);
    scroll.append(descriptionBlock);

    const connections = disclosure('rpp-connections', t`Connections`);
    for (const id of ['persona_connections_buttons', 'persona_connections_info_block', 'persona_connections_list']) {
        move($(`#${id}`, panel), connections.content);
    }
    const position = disclosure('rpp-prompt-placement', t`Prompt placement`);
    attribute($('#persona_description_position', placement), 'aria-label', t`Persona description position`);
    move(placement, position.content);
    const globalSettings = disclosure('rpp-global-settings', t`Global settings`);
    const globals = $('.persona_management_global_settings', panel);
    attribute($('h4', globals), 'hidden', '');
    move(globals, globalSettings.content);
    scroll.append(connections.details, position.details, globalSettings.details);
    return actions;
}

function build() {
    const currentPanel = $('#PersonaManagement');
    const list = $('#user_avatar_block', currentPanel || document);
    if (!currentPanel || !list || panel) return;
    panel = currentPanel;
    mark(panel, 'rpp-enabled');
    attribute(panel, 'role', 'region');
    attribute(panel, 'aria-labelledby', 'rpp-heading');

    const shell = make('div', 'rpp-shell');
    buildHeader(shell);
    const scroll = make('div', 'rpp-scroll');
    buildSwitcher(scroll, list);
    const actions = buildProfile(scroll);
    shell.append(scroll);
    panel.prepend(shell);
    syncMoreOptions();

    listen(panel, 'keydown', event => {
        if (!['Enter', ' '].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const target = event.target.closest('.rpp-action, .rpp-new-persona, #user_avatar_block .avatar-container');
        if (!target || event.target !== target || target.matches('button')) return;
        // The global handler clicks menu_button nodes too, so activate only once.
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat && !target.classList.contains('disabled')) target.click();
    });
    const upload = $('#avatar_upload_file', panel);
    listen(upload, 'change', () => {
        pendingImageReload = upload.files?.length ? $('#avatar_upload_overwrite', panel).value : '';
    });
    listen($('#form_upload_avatar', panel), 'reset', () => {
        if (!pendingImageReload) return;
        reloadImage = true;
        pendingImageReload = '';
        scheduleProfile();
    });

    for (const card of list.children) decorateCard(card);
    observers.observe('list', list, { childList: true }, records => {
        for (const record of records) for (const node of record.addedNodes) {
            if (node.nodeType === 1 && node.parentNode === list) decorateCard(node);
        }
        revealedId = '';
        scheduleProfile();
    });
    observers.observe('drawer', panel, { attributes: true, attributeFilter: ['class'] }, () => {
        if (panel.classList.contains('openDrawer')) {
            revealedId = '';
            scheduleProfile();
        } else {
            actions.open = false;
        }
    });
    syncProfile();
}

export function refresh() {
    build();
    scheduleProfile();
}

export function init() {
    subscriptions.push(onSillyTavernEvents(['PERSONA_CHANGED'], id => {
        if (typeof id === 'string') selectedId = id;
        scheduleProfile();
    }));
    subscriptions.push(onSillyTavernEvents(['PERSONA_UPDATED', 'CHAT_CHANGED'], scheduleProfile));
    subscriptions.push(onSillyTavernEvents(['PERSONA_CREATED', 'PERSONA_RENAMED', 'PERSONA_DELETED'], () => {
        panel?.querySelectorAll('#user_avatar_block > .avatar-container').forEach(decorateCard);
        scheduleProfile();
    }));
    refresh();
    personaImport ??= import('../../../../personas.js');
    personaImport.then(module => {
        nativePersonas = module;
        if (panel) scheduleProfile();
    }).catch(() => {
        if (panel) scheduleProfile();
    });
}

export function cleanup() {
    observers.disconnect();
    subscriptions.splice(0).forEach(unsubscribe => unsubscribe());
    listeners.splice(0).forEach(remove => remove());
    scheduleProfile.cancel();
    for (const [node, placeholder] of [...moved].reverse()) {
        if (placeholder.parentNode) placeholder.replaceWith(node);
    }
    moved.clear();
    for (const card of panel?.querySelectorAll('#user_avatar_block > .avatar-container') || []) {
        const original = cardAttributes.get(card);
        if (!original) continue;
        for (const [name, value] of original.attrs) {
            if (value === null) card.removeAttribute(name);
            else card.setAttribute(name, value);
        }
        if (original.avatar) {
            if (original.avatarTitle === null) original.avatar.removeAttribute('title');
            else original.avatar.setAttribute('title', original.avatarTitle);
        }
    }
    for (const [node, original] of attributes) for (const [name, value] of original) {
        if (value === null) node.removeAttribute(name);
        else node.setAttribute(name, value);
    }
    attributes.clear();
    addedClasses.forEach((names, node) => names.forEach(name => node.classList.remove(name)));
    addedClasses.clear();
    generated.forEach(node => node.remove());
    generated.clear();
    panel = null;
    revealedId = '';
}
