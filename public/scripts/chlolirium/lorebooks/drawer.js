import { t } from '../../i18n.js';
import { Popup } from '../../popup.js';
import { uuidv4 } from '../../utils.js';
import { getEntryDividers } from './entry-dividers.js';
import { initLorebookWidth } from './entry-width.js';
import { libraryOptions, readLorebookDividers, writeLorebookDividers, writeLorebookOrder } from './library-dividers.js';

const byId = id => document.getElementById(id);
const drawer = () => byId('WorldInfo');
let editor = null;
let renderLibrary = () => {};
export let refreshChatLorebook = () => {};
let entryDividerPage = null;

function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function icon(name, className = '') {
    const element = node('i', `fa-solid fa-${name} ${className}`.trim());
    element.setAttribute('aria-hidden', 'true');
    return element;
}

function bindRowMovement(row, handle, itemSelector, onMove, requireAlt = false) {
    handle.setAttribute('aria-keyshortcuts', requireAlt ? 'Alt+ArrowUp Alt+ArrowDown' : 'ArrowUp ArrowDown');
    handle.addEventListener('keydown', event => {
        if (requireAlt && !event.altKey) return;
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const up = event.key === 'ArrowUp';
        const neighbor = up ? row.previousElementSibling : row.nextElementSibling;
        if (!neighbor?.matches(`${itemSelector}, .chlo-lore-divider`)) return;
        if (up) neighbor.before(row);
        else neighbor.after(row);
        onMove(row);
        handle.focus();
    });
}

function createDividerRow({ id, title }, { itemSelector, onMove, onRemove }) {
    const row = node('div', 'chlo-lore-divider');
    row.dataset.dividerId = id;
    const handle = node('button', 'chlo-lore-tool chlo-lore-divider-handle');
    handle.type = 'button';
    handle.setAttribute('aria-label', t`Move divider: ${title}`);
    handle.title = t`Drag to move or use the up and down arrow keys`;
    handle.append(icon('grip-vertical'));
    bindRowMovement(row, handle, itemSelector, onMove);

    const remove = node('button', 'chlo-lore-tool chlo-lore-divider-delete');
    remove.type = 'button';
    remove.setAttribute('aria-label', t`Delete divider: ${title}`);
    remove.title = t`Delete divider`;
    remove.append(icon('trash-can'));
    remove.addEventListener('click', () => onRemove(id, row));
    row.append(handle, node('span', 'chlo-lore-divider-title', title), remove);
    return row;
}

async function askForDividerTitle() {
    const input = await Popup.show.input(t`Add divider`, t`Divider title`, '', { okButton: t`Add divider` });
    return input?.trim();
}

function setTab(list, tab, focus = false) {
    for (const button of list.querySelectorAll('[role="tab"]')) {
        const active = button === tab;
        button.setAttribute('aria-selected', String(active));
        button.tabIndex = active ? 0 : -1;
        byId(button.getAttribute('aria-controls')).hidden = !active;
    }
    if (focus) tab.focus();
}

function wireTabs(list, activate) {
    list.addEventListener('click', event => {
        const tab = event.target.closest('[role="tab"]');
        if (tab) void activate(tab);
    });
    list.addEventListener('keydown', event => {
        const tabs = [...list.querySelectorAll('[role="tab"]')];
        const index = tabs.indexOf(event.target);
        const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[event.key];
        if (index < 0 || next === undefined) return;
        event.preventDefault();
        void activate(tabs[(next + tabs.length) % tabs.length], true);
    });
}

export function showLorebookEntriesTab() {
    setTab(drawer().querySelector('.chlo-lore-main > .chlo-lore-tabs'), byId('chlo-lore-entries-tab'));
}

export function initLorebookDrawer({ getChatBook, setChatBook }) {
    initLorebookWidth(byId('wi-holder'));
    const libraryTabs = drawer().querySelector('.chlo-lore-main > .chlo-lore-tabs');
    const bookSelect = byId('world_editor_select');
    const globalSelect = byId('world_info');
    const chatSelect = byId('chlo-lore-chat-book');
    const openChat = byId('chlo-lore-open-chat-book');
    const search = byId('chlo-lore-book-search');
    const list = byId('chlo-lore-books');
    const addDivider = byId('chlo-lore-add-divider');
    const note = byId('chlo-lore-chat-note');
    let draggingLibraryRow = false;
    const columns = node('div', 'chlo-lore-entry-grid chlo-lore-entry-columns');
    columns.setAttribute('aria-hidden', 'true');
    columns.append(node('span', 'chlo-lore-col-title', t`Entry`));
    for (const [name, label, shortLabel] of [
        ['strategy', t`Strategy`, t`Mode`], ['position', t`Position`, t`Pos.`],
        ['depth', t`Depth`, t`D`], ['order', t`Order`, t`Ord.`],
    ]) {
        const cell = node('span', `chlo-lore-col-${name}`);
        cell.append(node('span', 'chlo-lore-caption', label), node('span', 'chlo-lore-caption-short', shortLabel));
        columns.append(cell);
    }
    byId('world_popup_entries_list').before(columns);

    function openBook(option) {
        if (bookSelect.value !== option.value) $(bookSelect).val(option.value).trigger('change');
        else showLorebookEntriesTab();
    }

    wireTabs(libraryTabs, async (tab, focus) => {
        if (tab.id !== 'chlo-lore-entries-tab' && !await dismissLorebookEntry()) return;
        setTab(libraryTabs, tab, focus);
    });

    byId('chlo-close-lorebooks').addEventListener('click', async () => {
        if (await dismissLorebookEntry()) $('#WIDrawerIcon').trigger('click');
    });
    byId('chlo-close-lore-editor').addEventListener('click', () => dismissLorebookEntry({ restoreFocus: true }));
    byId('chlo-cancel-lore-entry').addEventListener('click', () => dismissLorebookEntry({ confirm: false, restoreFocus: true }));
    byId('chlo-save-lore-entry').addEventListener('click', () => saveEntry());
    byId('chlo-lore-editor').addEventListener('keydown', event => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault();
            void saveEntry();
        }
    });

    function saveLibraryOrder(movedRow) {
        const names = Array.from(list.querySelectorAll('.chlo-lore-book'), row => row.dataset.lorebook);
        const current = readLorebookDividers();
        if (search.value.trim()) {
            // Keep hidden books and dividers in place when reordering search results.
            const visible = new Set(names);
            const all = libraryOptions(bookSelect).map(option => option.text);
            const moved = new Map(all.filter(name => visible.has(name)).map((name, i) => [name, names[i]]));
            writeLorebookOrder(all.map(name => moved.get(name) ?? name));
            writeLorebookDividers(current.map(divider => ({ ...divider, before: moved.get(divider.before) ?? divider.before })));
            return;
        }

        if (movedRow.dataset.lorebook) writeLorebookOrder(names);
        const saved = new Map(current.map(divider => [divider.id, divider]));
        const dividers = [];
        let before = null;
        // The next book in the visible order anchors the divider.
        for (const row of Array.from(list.children).reverse()) {
            if (row.dataset.lorebook) before = row.dataset.lorebook;
            const divider = saved.get(row.dataset.dividerId);
            if (divider) dividers.push({ ...divider, before });
        }
        writeLorebookDividers(dividers.reverse());
    }

    const bookRows = new Map();
    let global = new Set();
    let attached = '';
    const globalBooks = () => new Set(Array.from(globalSelect.selectedOptions, option => option.text));
    function updateBadge(name) {
        const title = bookRows.get(name)?.title;
        if (!title) return;
        const badges = [name === attached ? t`This chat` : '', global.has(name) ? t`Global` : ''].filter(Boolean);
        title.querySelector('.chlo-lore-badge')?.remove();
        if (badges.length) title.append(node('small', 'chlo-lore-badge', badges.join(' · ')));
    }

    function renderBooks() {
        if (draggingLibraryRow) return;
        const options = libraryOptions(bookSelect);
        const query = search.value.trim().toLocaleLowerCase();
        const matches = options.filter(option => option.text.toLocaleLowerCase().includes(query));
        const books = [];
        const headings = new Map();
        if (!query) {
            for (const divider of readLorebookDividers()) {
                const anchor = bookRows.has(divider.before) ? divider.before : null;
                if (!headings.has(anchor)) headings.set(anchor, []);
                headings.get(anchor).push(createDividerRow(divider, {
                    itemSelector: '.chlo-lore-book',
                    onMove: saveLibraryOrder,
                    onRemove: (id, row) => {
                        writeLorebookDividers(readLorebookDividers().filter(item => item.id !== id));
                        row.remove();
                        addDivider.focus({ preventScroll: true });
                    },
                }));
            }
        }
        for (const option of matches) {
            books.push(...(headings.get(option.text) ?? []), bookRows.get(option.text).button);
        }
        books.push(...(headings.get(null) ?? []));
        if (!matches.length) {
            books.push(node('p', 'chlo-lore-muted', options.length ? t`No lorebooks match your search.` : t`Create or import a lorebook to begin.`));
        }

        // Keep matching buttons mounted. Only visible rows participate in sorting.
        const visible = new Set(books);
        for (const row of Array.from(list.children)) {
            if (!visible.has(row)) row.remove();
        }
        let next = list.firstElementChild;
        for (const row of books) {
            if (row === next) next = next.nextElementSibling;
            else list.insertBefore(row, next);
        }
    }

    $(list).sortable({
        items: '.chlo-lore-book, .chlo-lore-divider',
        handle: '.chlo-lore-row-icon, .chlo-lore-divider-handle',
        cancel: '.chlo-lore-divider-delete',
        distance: 5,
        axis: 'y',
        tolerance: 'pointer',
        placeholder: 'chlo-lore-divider-placeholder',
        forcePlaceholderSize: true,
        start: () => { draggingLibraryRow = true; },
        update: (_event, { item }) => saveLibraryOrder(item[0]),
        // Touch Punch may send a click immediately after the drop.
        stop: () => queueMicrotask(() => {
            draggingLibraryRow = false;
            renderBooks();
        }),
    });

    addDivider.addEventListener('click', async () => {
        const title = await askForDividerTitle();
        if (!title) return;
        const before = libraryOptions(bookSelect)[0]?.text ?? null;
        const id = uuidv4();
        writeLorebookDividers([{ id, title, before }, ...readLorebookDividers()]);
        search.value = '';
        renderBooks();
        list.querySelector(`[data-divider-id="${id}"] .chlo-lore-divider-handle`)?.focus();
    });

    function syncAttachment() {
        const { name, hasChat } = getChatBook();
        const next = hasChat && name ? name : '';
        if (chatSelect.value !== next) chatSelect.value = next;
        if (chatSelect.selectedIndex < 0) chatSelect.value = '';
        attached = chatSelect.value;
        if (chatSelect.disabled !== !hasChat) chatSelect.disabled = !hasChat;
        if (openChat.hidden !== !attached) openChat.hidden = !attached;
        const hint = hasChat ? t`An attached book applies to this chat only.` : t`Open a chat to attach a lorebook.`;
        if (note.textContent !== hint) note.textContent = hint;
    }

    function syncGlobalBooks() {
        const previous = global;
        global = globalBooks();
        if (previous.size !== global.size) byId('chlo-lore-global-count').textContent = global.size ? `· ${global.size}` : '';
        return previous;
    }

    // The settings event also fires for every slider input. Only changes to
    // attachments or global activation affect the Library, even while filtered.
    refreshChatLorebook = () => {
        const previous = attached;
        syncAttachment();
        const oldGlobal = syncGlobalBooks();
        const changed = new Set();
        if (attached !== previous) {
            changed.add(previous);
            changed.add(attached);
        }
        for (const name of oldGlobal) if (!global.has(name)) changed.add(name);
        for (const name of global) if (!oldGlobal.has(name)) changed.add(name);
        for (const name of changed) updateBadge(name);
    };

    renderLibrary = () => {
        const options = Array.from(bookSelect.options).filter(option => option.value !== '');
        chatSelect.replaceChildren(new Option(t`No lorebook attached`, ''), ...options.map(option => new Option(option.text, option.text)));
        syncAttachment();
        syncGlobalBooks();
        bookRows.clear();
        for (const option of options) {
            const button = node('button', 'chlo-lore-book');
            button.type = 'button';
            button.dataset.lorebook = option.text;
            const title = node('span', 'chlo-lore-book-title', option.text);
            const handle = icon('book-open', 'chlo-lore-row-icon');
            handle.title = t`Drag to move or use Alt + Up or Down`;
            button.append(handle, title, icon('chevron-right'));
            bindRowMovement(button, button, '.chlo-lore-book', saveLibraryOrder, true);
            button.addEventListener('click', () => {
                if (!draggingLibraryRow) openBook(option);
            });
            bookRows.set(option.text, { button, title });
            updateBadge(option.text);
        }
        renderBooks();
    };

    chatSelect.addEventListener('change', () => setChatBook(chatSelect.value));
    openChat.addEventListener('click', () => {
        const attached = Array.from(bookSelect.options).find(option => option.value && option.text === getChatBook().name);
        if (attached) openBook(attached);
    });
    const entrySearch = byId('world_info_search');
    const searchBar = byId('chlo-lore-entry-search');
    const reorder = byId('chlo-lore-reorder');
    const sort = byId('world_info_sort_order');
    reorder.addEventListener('click', () => {
        const active = reorder.getAttribute('aria-pressed') !== 'true';
        reorder.setAttribute('aria-pressed', String(active));
        if (active && sort.value !== '13') {
            sort.value = '13';
            sort.dispatchEvent(new Event('change', { bubbles: true }));
        }
    });
    sort.addEventListener('change', () => {
        if (sort.value !== '13') reorder.setAttribute('aria-pressed', 'false');
    });
    const searchToggle = byId('chlo-lore-search-toggle');
    const tools = byId('world_popup').querySelector('.chlo-lore-tools');
    function toggleSearch(open) {
        searchBar.hidden = !open;
        searchToggle.setAttribute('aria-expanded', String(open));
        if (open) {
            tools.open = false;
            entrySearch.focus();
        } else {
            if (entrySearch.value) {
                entrySearch.value = '';
                entrySearch.dispatchEvent(new Event('input', { bubbles: true }));
            }
            searchToggle.focus();
        }
    }
    searchToggle.addEventListener('click', () => toggleSearch(searchBar.hidden));
    byId('chlo-lore-clear-entry-search').addEventListener('click', () => toggleSearch(false));
    document.addEventListener('click', event => {
        if (tools.open && !tools.contains(event.target)) tools.open = false;
    });
    tools.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !tools.open) return;
        event.preventDefault();
        event.stopPropagation();
        tools.open = false;
        tools.querySelector('summary').focus();
    });
    entrySearch.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        toggleSearch(false);
    });

    search.addEventListener('input', renderBooks);
    new MutationObserver(renderLibrary).observe(bookSelect, { childList: true, subtree: true, characterData: true });
    renderLibrary();
}

export function refreshLorebookLibrary() {
    renderLibrary();
}

export function updateLorebookEntryList(hasBook, count = 0, hasSearch = false, message = '') {
    const addDivider = byId('chlo-lore-add-entry-divider');
    addDivider.disabled = !hasBook || hasSearch;
    const reorder = byId('chlo-lore-reorder');
    reorder.disabled = !hasBook || hasSearch || count < 2;
    if (!hasBook || hasSearch) reorder.setAttribute('aria-pressed', 'false');
    if (!hasBook) {
        addDivider.onclick = null;
        entryDividerPage = null;
    }
    const empty = byId('chlo-lore-entry-empty');
    empty.textContent = message || (!hasBook ? t`Choose a lorebook to see its entries.`
        : count ? ''
            : hasSearch ? t`No entries match your search.` : t`This lorebook is empty. Add an entry to start writing.`);
    for (const id of ['world_popup_new', 'chlo-lore-search-toggle', 'world_info_search', 'world_info_sort_order', 'world_refresh', 'world_backfill_memos', 'world_apply_current_sorting', 'world_popup_export', 'world_popup_name_button', 'world_duplicate', 'world_popup_delete']) {
        byId(id).disabled = !hasBook;
    }
}

export function renderEntryDividers(book, { firstPage, lastPage, searching, save }) {
    const list = byId('world_popup_entries_list');
    const add = byId('chlo-lore-add-entry-divider');
    const isCurrent = () => add.onclick === addDivider;

    async function apply(change) {
        try {
            await save(next => { next.chloEntryDividers = change(getEntryDividers(next)); });
            if (!isCurrent() && entryDividerPage?.book === book) entryDividerPage.redraw();
            return isCurrent();
        } catch (error) {
            console.error('Could not save lorebook dividers', error);
            if (isCurrent()) {
                redraw();
                toastr.error(t`Could not save the lorebook dividers.`);
            }
            return false;
        }
    }

    function reorder() {
        const rows = [...list.children];
        const lastEntry = rows.findLast(row => row.matches('.world_entry'));
        // Keep a divider dropped at the end of a page with that page's last entry.
        let anchor = lastEntry?.getAttribute('uid') ?? null;
        let side = lastEntry ? 'after' : 'before';
        const positions = new Map();
        for (const row of rows.reverse()) {
            if (row.matches('.world_entry')) {
                anchor = row.getAttribute('uid');
                side = 'before';
            }
            if (row.dataset.dividerId) positions.set(row.dataset.dividerId, { anchor, side });
        }
        const ordered = [...positions.keys()].reverse();
        void apply(dividers => {
            const saved = new Map(dividers.map(divider => [divider.id, divider]));
            return [
                ...dividers.filter(divider => !positions.has(divider.id)),
                ...ordered.filter(id => saved.has(id)).map(id => ({ ...saved.get(id), ...positions.get(id) })),
            ];
        });
    }

    function redraw() {
        if (!isCurrent() || searching) return;
        for (const row of list.querySelectorAll(':scope > .chlo-lore-divider')) row.remove();
        const dividers = getEntryDividers(book);
        if (!dividers.length) return;
        const rows = new Map([...list.children].map(row => [row.getAttribute('uid'), row]));
        const firstEntry = list.firstElementChild;
        const trailing = new Map();
        for (const divider of dividers) {
            const anchor = rows.get(divider.anchor);
            const atStart = firstPage && divider.anchor === null && divider.side === 'before';
            const atEnd = lastPage && (divider.anchor === null ? divider.side === 'after' : !Object.hasOwn(book.entries, divider.anchor));
            if (!anchor && !atStart && !atEnd) continue;
            const row = createDividerRow(divider, {
                itemSelector: '.world_entry',
                onMove: reorder,
                onRemove: async (id, row) => {
                    row.querySelector('.chlo-lore-divider-delete').disabled = true;
                    if (await apply(items => items.filter(item => item.id !== id))) {
                        redraw();
                        add.focus({ preventScroll: true });
                    }
                },
            });
            if (atStart && firstEntry) firstEntry.before(row);
            else if (!anchor) list.append(row);
            else if (divider.side === 'before') anchor.before(row);
            else {
                (trailing.get(anchor) ?? anchor).after(row);
                trailing.set(anchor, row);
            }
        }
    }

    async function addDivider() {
        const title = await askForDividerTitle();
        if (!title || !isCurrent()) return;
        const anchor = list.querySelector('.world_entry')?.getAttribute('uid') ?? null;
        const id = uuidv4();
        if (await apply(items => [{ id, title, anchor, side: 'before' }, ...items])) {
            redraw();
            list.querySelector(`[data-divider-id="${id}"] .chlo-lore-divider-handle`)?.focus();
        }
    }

    add.onclick = addDivider;
    entryDividerPage = { book, redraw };
    redraw();
    return { reorder, redraw };
}

const strategyLabels = () => ({ constant: t`Always active`, normal: t`Keywords`, vectorized: t`Vectorized` });
const positionLabels = () => ({
    '0': t`Before character definitions`, '1': t`After character definitions`, '2': t`Before author’s note`, '3': t`After author’s note`,
    '4:0': t`At depth · System`, '4:1': t`At depth · User`, '4:2': t`At depth · Assistant`, '5': t`Before example messages`,
    '6': t`After example messages`, '7': t`Named outlet`,
});

function compactSelect(name, accessibleName, labels, abbreviations) {
    const wrapper = node('span', 'chlo-lore-compact-select');
    const select = node('select');
    select.name = name;
    select.setAttribute('aria-label', accessibleName);
    for (const [value, label] of Object.entries(labels)) select.add(new Option(label, value));
    const preview = node('span', 'chlo-lore-select-value');
    preview.setAttribute('aria-hidden', 'true');
    function updatePreview() {
        preview.textContent = abbreviations[select.value] ?? '—';
        wrapper.dataset.value = select.value;
        select.title = labels[select.value] ?? '';
    }
    select.addEventListener('change', updatePreview);
    wrapper.append(preview, icon('chevron-down'), select);
    return {
        wrapper, select,
        set(value) {
            select.value = value;
            updatePreview();
        },
    };
}

export function createLorebookRow(entry, { name, isCustomOrder, open, current, save, remove, reorder }) {
    const row = node('div', 'world_entry chlo-lore-entry-grid chlo-lore-entry-row');
    row.setAttribute('uid', String(entry.uid));
    if (name) row.dataset.damonBook = name;
    $(row).data('uid', entry.uid);
    const title = entry.comment?.trim() || entry.key.slice(0, 3).join(', ') || t`Untitled entry`;
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', title);
    if (isCustomOrder) {
        const handle = icon('grip-vertical', 'drag-handle');
        handle.title = t`Rearrange the list without changing insertion order`;
        row.append(handle);
        for (const up of [true, false]) {
            const move = node('button', 'chlo-lore-entry-action chlo-lore-step');
            move.type = 'button';
            move.setAttribute('aria-label', up ? t`Move up` : t`Move down`);
            move.append(icon(up ? 'chevron-up' : 'chevron-down'));
            move.addEventListener('click', () => {
                const neighbor = up ? row.previousElementSibling : row.nextElementSibling;
                if (!neighbor?.matches('.world_entry')) return;
                if (up) neighbor.before(row);
                else neighbor.after(row);
                move.focus({ preventScroll: true });
                row.scrollIntoView({ block: 'nearest' });
                void reorder();
            });
            row.append(move);
        }
    }

    const enabled = node('button', 'chlo-lore-entry-action chlo-lore-entry-toggle');
    enabled.type = 'button';
    enabled.setAttribute('aria-label', t`Entry enabled`);
    const toggleIcon = icon('toggle-on');
    enabled.append(toggleIcon);

    const button = node('button', 'chlo-lore-entry-button chlo-lore-col-title');
    button.type = 'button';
    button.title = title;
    button.setAttribute('aria-controls', 'chlo-lore-editor');
    button.setAttribute('aria-expanded', String(editor?.uid === entry.uid));
    button.append(node('span', 'chlo-lore-row-title', title));
    button.addEventListener('click', () => {
        if (editor?.uid === entry.uid) byId('chlo-lore-editor-title').focus();
        else void open(button);
    });

    const more = node('button', 'chlo-lore-entry-action chlo-lore-more');
    more.type = 'button';
    more.setAttribute('aria-label', t`Entry options`);
    more.setAttribute('aria-controls', 'chlo-lore-editor');
    more.append(icon('ellipsis'));
    more.addEventListener('click', () => void open(button, true));

    const trash = node('button', 'chlo-lore-entry-action chlo-lore-entry-delete');
    trash.type = 'button';
    trash.title = t`Delete entry`;
    trash.setAttribute('aria-label', trash.title);
    trash.append(icon('trash-can'));
    trash.addEventListener('click', async () => {
        const active = editor;
        trash.disabled = true;
        try {
            if (await remove() && editor === active && active?.uid === entry.uid) await dismissLorebookEntry({ confirm: false });
        } catch (error) {
            console.error('Could not delete lorebook entry', error);
            toastr.error(t`Could not delete this entry.`);
        } finally {
            trash.disabled = false;
        }
    });
    const strategy = compactSelect('entryStateSelector', t`Strategy`, strategyLabels(), { normal: '○', constant: '●', vectorized: '◆' });
    strategy.wrapper.classList.add('chlo-lore-col-strategy');
    const position = compactSelect('position', t`Position`, positionLabels(), {
        '0': '↑Ch', '1': '↓Ch', '2': '↑AN', '3': '↓AN', '4:0': 'D·S', '4:1': 'D·U', '4:2': 'D·A', '5': '↑EM', '6': '↓EM', '7': t`Out`,
    });
    position.wrapper.classList.add('chlo-lore-col-position');

    const [depth, order] = [['depth', t`Depth`], ['order', t`Order`]].map(([name, label]) => {
        const input = node('input', `chlo-lore-col-${name}`);
        input.type = 'number';
        input.name = name;
        input.setAttribute('aria-label', label);
        input.title = label;
        input.min = '0';
        input.max = '9999';
        input.step = 'any';
        bind(input, 'change', () => ({ [name]: Number(input.value) }), item => { input.value = String(item[name] ?? 0); });
        return input;
    });

    function bind(control, event, change, render) {
        render(entry);
        let version = 0;
        control.addEventListener(event, async () => {
            const request = ++version;
            try {
                const fields = change();
                updateSummary();
                await save(fields);
            } catch (error) {
                if (version === request) {
                    render(current() ?? entry);
                    updateSummary();
                }
                console.error('Could not save lorebook entry settings', error);
                toastr.error(t`Could not save this entry setting.`);
            }
        });
    }

    function showEnabled(disabled) {
        enabled.setAttribute('aria-pressed', String(!disabled));
        enabled.title = disabled ? t`Enable entry` : t`Disable entry`;
        toggleIcon.classList.toggle('fa-toggle-on', !disabled);
        toggleIcon.classList.toggle('fa-toggle-off', disabled);
    }

    bind(enabled, 'click', () => {
        const disable = enabled.getAttribute('aria-pressed') === 'true';
        showEnabled(disable);
        return { disable };
    }, item => showEnabled(!!item.disable));
    bind(strategy.select, 'change', () => ({
        constant: strategy.select.value === 'constant', vectorized: strategy.select.value === 'vectorized',
    }), item => strategy.set(item.constant ? 'constant' : item.vectorized ? 'vectorized' : 'normal'));
    bind(position.select, 'change', () => {
        const [positionValue, role] = position.select.value.split(':').map(Number);
        depth.disabled = positionValue !== 4;
        return { position: positionValue, role: role ?? null };
    }, item => {
        const value = Number(item.position ?? 0);
        position.set(value === 4 ? `4:${item.role ?? 0}` : String(value));
        depth.disabled = value !== 4;
    });
    const summary = node('small', 'chlo-lore-row-summary');
    summary.setAttribute('aria-hidden', 'true');
    function updateSummary() {
        const placement = depth.disabled ? ({ 0: t`Before`, 1: t`After` }[position.select.value] ?? position.select.title) : t`Depth ${depth.value}`;
        summary.textContent = [strategy.select.title, placement, t`Priority ${order.value}`].join(' · ');
    }
    updateSummary();
    button.append(summary);
    row.append(enabled, button, strategy.wrapper, position.wrapper, depth, order, trash, more);
    return row;
}

function editorTab(id, title, selected) {
    const tab = node('button', '', title);
    tab.type = 'button';
    tab.id = `${id}-tab`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', id);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    const section = node('section', 'chlo-lore-editor-page');
    section.id = id;
    section.setAttribute('role', 'tabpanel');
    section.setAttribute('aria-labelledby', tab.id);
    section.hidden = !selected;
    return { tab, section };
}

function field(label, control) {
    const wrapper = node('label', 'chlo-lore-field', label);
    wrapper.append(control);
    return wrapper;
}

function layoutAdvancedRules(legacyForm, recursion) {
    const overrides = legacyForm.querySelector('[name="perEntryOverridesBlock"]');
    const flags = legacyForm.querySelector('[name="WIEntryBottomControls"]');
    const matchingSources = legacyForm.querySelector(':scope > .inline-drawer');
    const get = name => legacyForm.querySelector(`[name="${name}"]`);
    function take(name) {
        const control = get(name);
        const group = overrides.contains(control) ? control.parentElement : control.closest('.range-block-range').parentElement;
        const label = group.querySelector('small');
        if (label) {
            label.id = `chlo-lore-label-${name}`;
            control.setAttribute('aria-labelledby', label.id);
        }
        group.classList.add('chlo-lore-rule-field');
        return group;
    }
    function section(title, layout, ...children) {
        const section = node('section', 'chlo-lore-rule-group');
        const grid = node('div', `chlo-lore-rule-grid chlo-lore-rule-${layout}`);
        grid.append(...children);
        section.append(node('h4', '', title), grid);
        return section;
    }

    // Move each complete native field, including its Select2 container and listeners.
    const switches = node('div', 'chlo-lore-recursion');
    switches.append(...recursion.querySelectorAll('label'));
    recursion.remove();
    const prioritize = get('groupOverride').closest('label');
    prioritize.classList.add('chlo-lore-span');
    const exclude = get('character_exclusion').closest('label');
    get('__invisible').closest('label').remove();
    const groupName = get('group');
    groupName.placeholder = t`Group name`;
    groupName.removeAttribute('data-i18n');
    const sections = [
        section(t`Recursion and budget`, 'single', switches, take('delayUntilRecursionLevel')),
        section(t`Keyword matching`, 'pair', take('scanDepth'), take('caseSensitive'), take('matchWholeWords'), take('useGroupScoring')),
        section(t`Grouping`, 'grouping', take('group'), take('groupWeight'), prioritize),
        section(t`Timing · messages`, 'timing', take('sticky'), take('cooldown'), take('delay')),
        section(t`Filters`, 'single', take('characterFilter'), take('triggers')),
        section(t`Integrations`, 'pair', take('outletName'), take('automationId')),
    ];
    sections[4].querySelector('select[name="characterFilter"]').closest('.chlo-lore-rule-field').append(exclude);
    legacyForm.replaceChildren(...sections, flags, matchingSources);
}

function layoutEditor(row, activationSelected) {
    const form = row.querySelector('form');
    form.addEventListener('submit', event => event.preventDefault());
    const legacyHeading = row.querySelector('.inline-drawer-header');
    const legacyForm = row.querySelector('.world_entry_edit');
    const legacyContent = legacyForm.querySelector('[name="contentAndCharFilterBlock"]');
    const title = row.querySelector('textarea[name="comment"]');
    const tabs = node('div', 'chlo-lore-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', t`Entry editor`);
    const content = editorTab('chlo-lore-editor-content', t`Content`, !activationSelected);
    const activation = editorTab('chlo-lore-editor-activation', t`Activation`, activationSelected);
    tabs.append(content.tab, activation.tab);

    const recursion = legacyContent.querySelector('input[name="excludeRecursion"]').closest('.flexFlowColumn').parentElement;
    const text = legacyContent.querySelector('textarea[name="content"]');
    const contentLabel = legacyContent.querySelector('label');
    contentLabel.htmlFor = text.id;
    content.section.append(field(t`Title`, title), legacyContent);

    const controls = node('div', 'chlo-lore-placement');
    const strategy = legacyHeading.querySelector('select[name="entryStateSelector"]');
    const strategies = strategyLabels();
    Array.from(strategy.options).forEach(option => { option.text = strategies[option.value]; });
    const position = legacyHeading.querySelector('select[name="position"]');
    const positions = positionLabels();
    Array.from(position.options).forEach(option => { option.text = positions[option.dataset.role ? `${option.value}:${option.dataset.role}` : option.value] ?? option.text; });
    const toggle = legacyHeading.querySelector('[name="entryKillSwitch"]');
    const enabled = node('input');
    enabled.type = 'checkbox';
    enabled.checked = toggle.classList.contains('fa-toggle-on');
    enabled.addEventListener('change', () => toggle.click());
    const enabledLabel = node('label', 'checkbox_label chlo-lore-enabled', t`Entry enabled`);
    enabledLabel.prepend(enabled);
    const inlineFields = [
        field(t`Trigger strategy`, strategy),
        field(t`Insert at`, position),
        field(t`Depth`, row.querySelector('input[name="depth"]')),
        field(t`Insertion order`, row.querySelector('input[name="order"]')),
    ];
    for (const control of [enabledLabel, ...inlineFields]) control.classList.add('chlo-lore-inline-option');
    const chance = field(t`Trigger chance (%)`, row.querySelector('input[name="probability"]'));
    chance.classList.add('chlo-lore-trigger-chance');
    controls.append(...inlineFields, chance);
    const keywords = legacyForm.querySelector('[name="keywordsAndLogicBlock"]');
    keywords.classList.add('chlo-lore-keywords');
    if (document.body.classList.contains('chlo-phone')) {
        legacyContent.before(keywords.querySelector('.keyprimary'));
    }
    const advanced = node('details', 'chlo-lore-card chlo-lore-advanced');
    layoutAdvancedRules(legacyForm, recursion);
    advanced.append(node('summary', '', t`Advanced activation rules`), legacyForm);
    activation.section.append(enabledLabel, keywords, controls, advanced);
    const actions = node('details', 'chlo-lore-card chlo-lore-advanced chlo-lore-entry-actions');
    actions.append(node('summary', '', t`Manage entry`));
    const actionRow = node('div', 'chlo-lore-action-row');
    for (const [selector, text] of [['.move_entry_button', t`Move / copy`], ['.duplicate_entry_button', t`Duplicate`], ['.delete_entry_button', t`Delete`]]) {
        const original = legacyHeading.querySelector(selector);
        const button = node('button', 'chlo-settings-button', text);
        button.type = 'button';
        if (selector === '.delete_entry_button') button.classList.add('chlo-lore-inline-option');
        button.addEventListener('click', () => original.click());
        actionRow.append(button);
    }
    actions.append(actionRow);
    actions.hidden = editor.isNew;
    if (activationSelected && editor.manage) {
        actions.open = true;
        activation.section.prepend(actions);
    } else {
        activation.section.append(actions);
    }
    form.append(tabs, content.section, activation.section);
    // Keep the hidden native action elements inside the form for their existing handlers.
    wireTabs(tabs, (tab, focus) => setTab(tabs, tab, focus));
}

function clearEditorForm() {
    const form = $(byId('chlo-lore-editor-form'));
    form.find('select.select2-hidden-accessible').each((_, element) => {
        if ($(element).data('select2')) $(element).select2('destroy');
    });
    form.find('.ui-autocomplete-input').each((_, element) => {
        if ($(element).autocomplete('instance')) $(element).autocomplete('destroy');
    });
    return form.empty();
}

export function mountLorebookEntry(state, row, { activation = false, focus = true } = {}) {
    editor = state;
    layoutEditor(row, activation);
    const form = byId('chlo-lore-editor-form');
    clearEditorForm().append(row);
    byId('chlo-lore-editor-book').textContent = state.name;
    const heading = byId('chlo-lore-editor-title');
    heading.textContent = state.isNew ? t`New entry` : t`Edit entry`;
    byId('chlo-lore-editor').hidden = false;
    drawer().classList.add('chlo-lorebooks-editing');
    state.opener?.setAttribute('aria-expanded', 'true');
    form.scrollTop = 0;
    if (focus) (state.isNew ? row.querySelector('textarea[name="comment"]') : heading).focus();
}

export async function dismissLorebookEntry({ confirm = true, restoreFocus = false } = {}) {
    const active = editor;
    if (!active) return true;
    if (active.saving) return false;
    if (byId('chlo-lore-editor-form').contains(document.activeElement)) document.activeElement.blur();
    // Native keyword/title inputs commit their values on blur or after resizing.
    await Promise.resolve();
    if (confirm && active.isDirty() && !await Popup.show.confirm(t`Discard unsaved entry changes?`, t`You can stay in the editor and save them instead.`)) return false;
    if (active !== editor) return false;
    editor = null;
    byId('chlo-lore-editor').hidden = true;
    drawer().classList.remove('chlo-lorebooks-editing');
    clearEditorForm();
    active.opener?.setAttribute('aria-expanded', 'false');
    drawer().querySelectorAll('.chlo-lore-entry-button[aria-expanded="true"]').forEach(button => button.setAttribute('aria-expanded', 'false'));
    if (restoreFocus) {
        const replacement = drawer().querySelector(`.chlo-lore-entry-row[uid="${Number(active.uid)}"] .chlo-lore-entry-button`);
        (active.opener?.isConnected ? active.opener : replacement ?? byId('world_popup_new')).focus();
    }
    return true;
}

async function saveEntry() {
    const active = editor;
    if (!active || active.saving) return;
    if (byId('chlo-lore-editor-form').contains(document.activeElement)) document.activeElement.blur();
    await Promise.resolve();
    const button = byId('chlo-save-lore-entry');
    button.disabled = active.saving = true;
    try {
        await active.commit();
        active.saving = false;
        if (editor === active) await dismissLorebookEntry({ confirm: false, restoreFocus: true });
    } catch (error) {
        console.error('Could not save lorebook entry', error);
        toastr.error(t`Could not save this entry. Your changes are still in the editor.`);
    } finally {
        button.disabled = active.saving = false;
    }
}

// Expose only the active reference. Damon reads the saved revision on demand.
export function activeLorebook() {
    if (!drawer()?.classList.contains('openDrawer') || byId('chlo-lore-entries').hidden) return;
    if (editor) return { book: editor.name, uid: editor.uid };
    const selected = byId('world_editor_select').selectedOptions[0];
    if (selected?.value) return { book: selected.text };
}
