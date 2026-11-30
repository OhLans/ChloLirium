const categories = [
    ['recent', 'history', 'Recent'],
    ['people', 'smile', 'Smileys & People'],
    ['nature', 'squirrel', 'Animals & Nature'],
    ['foods', 'coffee', 'Food & Drink'],
    ['activity', 'trophy', 'Activity'],
    ['places', 'globe', 'Travel & Places'],
    ['objects', 'lightbulb', 'Objects'],
    ['symbols', 'asterisk', 'Symbols'],
    ['flags', 'flag', 'Flags'],
];
const startingPicks = [
    ['+1', '👍', 'Thumbs Up'], ['smile', '😄', 'Grinning Face with Smiling Eyes'],
    ['joy', '😂', 'Face with Tears of Joy'], ['heart', '❤️', 'Red Heart'],
    ['heart_eyes', '😍', 'Smiling Face with Heart-Eyes'], ['tada', '🎉', 'Party Popper'],
];
const toneNames = ['Default', 'Light', 'Medium-Light', 'Medium', 'Medium-Dark', 'Dark'];
const toneGlyphs = ['✋', '✋🏻', '✋🏼', '✋🏽', '✋🏾', '✋🏿'];
const recentKey = 'chlolirium.emoji.recent';
const maxRecent = 24;
const rowHeight = 36;
const overscan = 3;

function readStorage(key) {
    try {
        return JSON.parse(localStorage.getItem(key));
    } catch {
        return null;
    }
}

function writeStorage(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // The picker also works when browser storage is unavailable.
    }
}

export function initEmojiPicker() {
    const textarea = document.getElementById('send_textarea');
    const button = document.getElementById('addEmojiButton');
    const composer = document.getElementById('send_form');
    if (!(textarea instanceof HTMLTextAreaElement) || !button || !composer || document.getElementById('chlo-emoji-panel')) return;
    const chat = document.getElementById('sheld') || composer;

    const language = document.documentElement.lang || navigator.language || 'en';
    const english = language.toLowerCase().split('-')[0] === 'en';
    const storedRecents = readStorage(recentKey);
    let recents = Array.isArray(storedRecents) ? storedRecents.filter(entry => Array.isArray(entry) && entry.length === 3 && entry.every(value => typeof value === 'string')).slice(0, maxRecent) : [];
    let skin = Number(readStorage('emoji-mart.skin'));
    if (!Number.isInteger(skin) || skin < 1 || skin > toneNames.length) skin = 1;

    let catalog;
    let catalogPromise;
    let category = 'people';
    let entries = [];
    let columns = 8;
    let activeIndex = 0;
    const rows = new Map();

    const panel = document.createElement('section');
    panel.id = 'chlo-emoji-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'chlo-emoji-title');
    panel.style.setProperty('--chlo-emoji-row-height', `${rowHeight}px`);
    const useTopLayer = typeof panel.showPopover === 'function';
    if (useTopLayer) panel.setAttribute('popover', 'manual');
    panel.innerHTML = `
        <div class="chlo-emoji-heading">
            <span id="chlo-emoji-title" data-i18n="Emoji">Emoji</span>
            <button type="button" class="chlo-emoji-tool chlo-emoji-close" aria-label="Close emoji picker" title="Close emoji picker">
                <span class="chlo-emoji-icon chlo-emoji-icon-x" aria-hidden="true"></span>
            </button>
        </div>
        <div class="chlo-emoji-search-row">
            <div class="chlo-emoji-search-box">
                <span class="chlo-emoji-icon chlo-emoji-icon-search" aria-hidden="true"></span>
                <input type="search" autocomplete="off" enterkeyhint="search" aria-label="Search emoji" placeholder="Search emoji" aria-controls="chlo-emoji-grid">
                <button type="button" class="chlo-emoji-tool chlo-emoji-clear" aria-label="Clear emoji search" title="Clear emoji search" hidden>
                    <span class="chlo-emoji-icon chlo-emoji-icon-x" aria-hidden="true"></span>
                </button>
            </div>
            <button type="button" class="chlo-emoji-tool chlo-emoji-tone" aria-label="Choose default skin tone" title="Choose default skin tone" aria-expanded="false" aria-controls="chlo-emoji-tones">
                <span class="chlo-emoji-icon chlo-emoji-icon-hand" aria-hidden="true"></span>
            </button>
            <div id="chlo-emoji-tones" role="group" aria-label="Choose default skin tone" hidden></div>
        </div>
        <nav class="chlo-emoji-categories" aria-label="Emoji categories">
            ${categories.map(([id, icon, label]) => `<button type="button" class="chlo-emoji-tool" data-category="${id}" aria-label="${label}" title="${label}" aria-controls="chlo-emoji-grid">
                <span class="chlo-emoji-icon chlo-emoji-icon-${icon}" aria-hidden="true"></span>
            </button>`).join('')}
        </nav>
        <div class="chlo-emoji-recents" role="group" aria-labelledby="chlo-emoji-recents-title">
            <div class="chlo-emoji-caption" id="chlo-emoji-recents-title"></div>
            <div class="chlo-emoji-recents-row"></div>
        </div>
        <div class="chlo-emoji-caption" id="chlo-emoji-category"></div>
        <div class="chlo-emoji-status" role="status" hidden></div>
        <div id="chlo-emoji-grid" role="grid" aria-labelledby="chlo-emoji-category" tabindex="0" hidden>
            <div class="chlo-emoji-grid-space" role="presentation"></div>
        </div>`;

    const search = panel.querySelector('input');
    const close = panel.querySelector('.chlo-emoji-close');
    const clear = panel.querySelector('.chlo-emoji-clear');
    const tone = panel.querySelector('.chlo-emoji-tone');
    const tones = panel.querySelector('#chlo-emoji-tones');
    const recentGroup = panel.querySelector('.chlo-emoji-recents');
    const recentTitle = panel.querySelector('#chlo-emoji-recents-title');
    const recentRow = panel.querySelector('.chlo-emoji-recents-row');
    const categoryTitle = panel.querySelector('#chlo-emoji-category');
    const tabs = [...panel.querySelectorAll('[data-category]')];
    const status = panel.querySelector('.chlo-emoji-status');
    const grid = panel.querySelector('#chlo-emoji-grid');
    const space = panel.querySelector('.chlo-emoji-grid-space');

    function caption(id) {
        if (id === 'recent' && english) return 'Recent';
        return catalog?.labels.categories[id === 'recent' ? 'frequent' : id] || categories.find(([key]) => key === id)?.[2] || 'Search results';
    }

    function label(element, text) {
        element.title = text;
        element.setAttribute('aria-label', text);
    }

    function entryFor(id) {
        const emoji = catalog?.emojis[id];
        if (!emoji?.skins) return recents.find(([key]) => key === id) || startingPicks.find(([key]) => key === id);
        const glyph = (emoji.skins[skin - 1] || emoji.skins[0])?.native;
        if (glyph) return [id, glyph, emoji.name];
    }

    function makeButton(entry, tabIndex) {
        const [id, glyph, name] = entry;
        const emoji = document.createElement('button');
        emoji.type = 'button';
        emoji.className = 'chlo-emoji-glyph';
        emoji.dataset.emoji = id;
        emoji.textContent = glyph;
        emoji.tabIndex = tabIndex;
        label(emoji, name);
        return emoji;
    }

    function paintRecents() {
        recentTitle.textContent = recents.length ? caption('recent') : 'Quick picks';
        const display = (recents.length ? recents : startingPicks).slice(0, 6);
        recentRow.replaceChildren(...display.map(([id]) => makeButton(entryFor(id), 0)));
    }

    function paintTones() {
        tones.replaceChildren(...toneGlyphs.map((glyph, index) => {
            const option = document.createElement('button');
            option.type = 'button';
            option.className = 'chlo-emoji-glyph';
            option.dataset.skin = String(index + 1);
            option.textContent = glyph;
            label(option, catalog?.labels.skins[index + 1] || toneNames[index]);
            option.setAttribute('aria-pressed', String(index + 1 === skin));
            return option;
        }));
        const text = catalog?.labels.skins.choose || 'Choose default skin tone';
        label(tone, text);
        tones.setAttribute('aria-label', text);
    }

    function setToneMenu(open, focus = false) {
        tones.hidden = !open;
        tone.setAttribute('aria-expanded', String(open));
        if (open && focus) tones.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
        if (!open && focus) tone.focus({ preventScroll: true });
    }

    function resetRows() {
        rows.clear();
        space.replaceChildren();
    }

    function paintGrid() {
        if (grid.hidden || panel.hidden || !grid.clientHeight) return;
        const nextColumns = Math.max(1, Math.min(8, Math.floor(grid.clientWidth / 38)));
        if (nextColumns !== columns) {
            columns = nextColumns;
            resetRows();
        }

        const rowCount = Math.ceil(entries.length / columns);
        space.style.height = `${rowCount * rowHeight}px`;
        space.style.setProperty('--chlo-emoji-grid-columns', String(columns));
        grid.setAttribute('aria-rowcount', String(rowCount));
        grid.setAttribute('aria-colcount', String(columns));
        const start = Math.max(0, Math.floor(grid.scrollTop / rowHeight) - overscan);
        const end = Math.min(rowCount, Math.ceil((grid.scrollTop + grid.clientHeight) / rowHeight) + overscan);

        // Keep the overlapping rows mounted so ordinary scrolling only adds the
        // rows entering the buffer. A category switch draws immediately.
        for (const [index, element] of rows) {
            if (index < start || index >= end) {
                element.remove();
                rows.delete(index);
            }
        }

        let nextRow = null;
        for (let index = end - 1; index >= start; index--) {
            let row = rows.get(index);
            if (!row) {
                row = document.createElement('div');
                row.className = 'chlo-emoji-grid-row';
                row.style.top = `${index * rowHeight}px`;
                row.setAttribute('role', 'row');
                row.setAttribute('aria-rowindex', String(index + 1));
                for (let col = 0; col < columns; col++) {
                    const item = index * columns + col;
                    if (item >= entries.length) break;
                    const cell = document.createElement('div');
                    cell.id = `chlo-emoji-cell-${item}`;
                    cell.setAttribute('role', 'gridcell');
                    cell.setAttribute('aria-colindex', String(col + 1));
                    cell.append(makeButton(entryFor(entries[item]), -1));
                    row.append(cell);
                }
                rows.set(index, row);
                space.insertBefore(row, nextRow);
            }
            nextRow = row;
        }
        const active = space.querySelector(`#chlo-emoji-cell-${activeIndex}`);
        if (active) grid.setAttribute('aria-activedescendant', active.id);
        else grid.removeAttribute('aria-activedescendant');
        space.querySelector('[data-active]')?.removeAttribute('data-active');
        active?.setAttribute('data-active', '');
    }

    function updateView() {
        const query = search.value.trim();
        const recent = category === 'recent' && !query;
        recentGroup.hidden = Boolean(query) || recent;
        clear.hidden = !search.value;
        for (const tab of tabs) {
            label(tab, caption(tab.dataset.category));
            const selected = tab.dataset.category === category;
            tab.tabIndex = selected ? 0 : -1;
            tab.setAttribute('aria-pressed', String(selected && !query));
        }

        entries = query ? (catalog?.search(query) || []) : recent ? (recents.length ? recents : startingPicks).map(([id]) => id) : (catalog?.categories.get(category) || []);
        categoryTitle.textContent = caption(query ? 'search' : category);
        grid.hidden = !entries.length;
        status.hidden = Boolean(entries.length);
        status.textContent = !catalog && !recent ? 'Loading emoji…' : catalog?.labels.search_no_results_2 || 'No emoji found';
        activeIndex = 0;
        grid.scrollTop = 0;
        resetRows();
        paintGrid();
    }

    function positionPanel() {
        if (panel.hidden) return;
        const view = window.visualViewport;
        const viewX = view?.offsetLeft || 0;
        const viewY = view?.offsetTop || 0;
        const viewWidth = view?.width || window.innerWidth;
        const viewHeight = view?.height || window.innerHeight;
        const endX = viewX + viewWidth;
        const endY = viewY + viewHeight;
        const zoom = panel.currentCSSZoom || 1;
        const composerRect = composer.getBoundingClientRect();
        const rightOfChat = Math.max(chat.getBoundingClientRect().right, composerRect.right) + 12;
        panel.style.setProperty('--chlo-emoji-max-width', `${Math.max(0, viewWidth - 16) / zoom}px`);
        const width = panel.getBoundingClientRect().width;
        const besideChat = viewWidth > 600 && rightOfChat + width <= endX - 8;
        // Keep the familiar corner when there's space, but never cross into the
        // chat. Narrow layouts and wide chats get an above-composer popover.
        const left = besideChat ? Math.max(rightOfChat, endX - 124 - width) :
            Math.max(viewX + 8, Math.min(endX - 8 - width, composerRect.right - width));
        const bottom = besideChat ? endY - 3 : Math.min(endY - 8, Math.max(viewY + 8, composerRect.top - 8));
        const maxHeight = Math.max(0, bottom - viewY - 8) / zoom;
        panel.style.setProperty('--chlo-emoji-max-height', `${maxHeight}px`);
        panel.toggleAttribute('data-short', maxHeight < 260);
        panel.style.right = `${(window.innerWidth - left - width) / zoom}px`;
        if (useTopLayer) {
            panel.style.bottom = `${(window.innerHeight - bottom) / zoom}px`;
        } else {
            panel.style.bottom = 'auto';
            panel.style.top = `${(bottom - panel.getBoundingClientRect().height) / zoom}px`;
        }
    }

    function moveActive(index) {
        if (!entries.length) return;
        activeIndex = Math.max(0, Math.min(index, entries.length - 1));
        const top = Math.floor(activeIndex / columns) * rowHeight;
        if (top < grid.scrollTop) grid.scrollTop = top;
        else if (top + rowHeight > grid.scrollTop + grid.clientHeight) grid.scrollTop = top + rowHeight - grid.clientHeight;
        paintGrid();
    }

    function insertEmoji(id) {
        const entry = entryFor(id);
        if (!entry) return;
        const [, glyph] = entry;
        const start = textarea.selectionStart ?? textarea.value.length;
        const end = textarea.selectionEnd ?? start;
        textarea.setRangeText(glyph, start, end, 'end');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        textarea.focus({ preventScroll: true });
        recents = [entry, ...recents.filter(item => item[0] !== id)].slice(0, maxRecent);
        writeStorage(recentKey, recents);
        if (category === 'recent' && !search.value.trim()) updateView();
        else paintRecents();
    }

    function migrateRecents() {
        if (Array.isArray(storedRecents)) return;
        const frequently = readStorage('emoji-mart.frequently');
        if (!frequently || typeof frequently !== 'object') return;
        const ranked = Object.keys(frequently).sort((a, b) => frequently[b] - frequently[a]);
        const previous = [...recents.map(([id]) => id), readStorage('emoji-mart.last'), ...ranked];
        recents = [...new Set(previous)].filter(id => typeof id === 'string' && Object.hasOwn(catalog.emojis, id)).slice(0, maxRecent).map(entryFor).filter(Boolean);
        if (recents.length) writeStorage(recentKey, recents);
    }

    function prepareCatalog() {
        catalogPromise ??= import('./catalog.js').then(({ loadCatalog }) => loadCatalog(language)).then(data => {
            catalog = data;
            migrateRecents();
            if (!panel.hidden) {
                refreshPanel();
                positionPanel();
            }
        }).catch(error => {
            catalogPromise = undefined;
            if (!panel.hidden && !catalog && category !== 'recent') {
                status.hidden = false;
                status.textContent = 'Could not load emoji. Close and reopen to retry.';
            }
            console.warn('[Emoji Picker]', error);
        });
        return catalogPromise;
    }

    function refreshPanel() {
        const searchText = english ? 'Search emoji' : (catalog?.labels.search || 'Search emoji');
        search.placeholder = searchText;
        search.setAttribute('aria-label', searchText);
        paintTones();
        paintRecents();
        updateView();
    }

    function closePicker() {
        if (panel.hidden) return;
        layoutChanges.disconnect();
        setToneMenu(false);
        if (useTopLayer) panel.hidePopover();
        panel.hidden = true;
        button.setAttribute('aria-expanded', 'false');
        textarea.focus({ preventScroll: true });
    }

    document.body.append(panel);
    button.addEventListener('click', () => {
        if (!panel.hidden) return closePicker();
        panel.hidden = false;
        if (useTopLayer) panel.showPopover();
        button.setAttribute('aria-expanded', 'true');
        for (const target of layoutTargets) layoutChanges.observe(target, { attributes: true, attributeFilter: ['class', 'style'] });
        positionPanel();
        refreshPanel();
        prepareCatalog();
        // Do not pop up the phone keyboard until the user asks to search.
        if (window.matchMedia('(pointer: fine) and (min-width: 601px)').matches) {
            search.focus({ preventScroll: true });
        }
    });

    close.addEventListener('click', closePicker);
    search.addEventListener('input', updateView);
    search.addEventListener('keydown', event => {
        if (event.isComposing || !entries.length) return;
        if (event.key === 'Enter' && search.value.trim()) {
            event.preventDefault();
            insertEmoji(entries[0]);
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            moveActive(event.key === 'ArrowDown' ? 0 : entries.length - 1);
            grid.focus({ preventScroll: true });
        }
    });
    clear.addEventListener('click', () => {
        search.value = '';
        updateView();
        search.focus({ preventScroll: true });
    });
    tone.addEventListener('click', () => setToneMenu(tones.hidden, tones.hidden));
    tones.addEventListener('click', event => {
        const selected = event.target.closest('[data-skin]');
        if (!selected) return;
        skin = Number(selected.dataset.skin);
        writeStorage('emoji-mart.skin', skin);
        if (catalog && recents.length) {
            recents = recents.map(entry => entryFor(entry[0]) || entry);
            writeStorage(recentKey, recents);
        }
        setToneMenu(false, true);
        paintTones();
        paintRecents();
        resetRows();
        paintGrid();
    });

    function selectCategory(tab) {
        category = tab.dataset.category;
        search.value = '';
        updateView();
    }

    tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => selectCategory(tab));
        tab.addEventListener('keydown', event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const step = event.key === 'ArrowLeft' ? -1 : 1;
            const target = tabs[event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + step + tabs.length) % tabs.length];
            selectCategory(target);
            target.focus({ preventScroll: true });
        });
    });

    grid.addEventListener('scroll', paintGrid, { passive: true });
    grid.addEventListener('keydown', event => {
        if (!entries.length) return;
        const pageSize = Math.max(1, Math.floor(grid.clientHeight / rowHeight)) * columns;
        const targets = {
            ArrowLeft: activeIndex - 1,
            ArrowRight: activeIndex + 1,
            ArrowUp: activeIndex - columns,
            ArrowDown: activeIndex + columns,
            Home: event.ctrlKey ? 0 : Math.floor(activeIndex / columns) * columns,
            End: event.ctrlKey ? entries.length - 1 : Math.floor(activeIndex / columns) * columns + columns - 1,
            PageUp: activeIndex - pageSize,
            PageDown: activeIndex + pageSize,
        };
        if (Object.hasOwn(targets, event.key)) {
            event.preventDefault();
            moveActive(targets[event.key]);
        } else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            insertEmoji(entries[activeIndex]);
        }
    });
    panel.addEventListener('click', event => {
        const selected = event.target.closest('[data-emoji]');
        if (selected) insertEmoji(selected.dataset.emoji);
    });

    const layoutTargets = [chat, document.body, ...document.querySelectorAll(
        '#left-nav-panel, #chlo-regex-drawer, #user-settings-block, #rm_api_block, #AdvancedFormatting, #WorldInfo, #Backgrounds, #rm_extensions_block',
    )];
    const layoutChanges = new MutationObserver(positionPanel);
    const resize = new ResizeObserver(items => {
        if (items.some(item => item.target !== grid) || !useTopLayer) positionPanel();
        paintGrid();
    });
    resize.observe(chat);
    resize.observe(composer);
    resize.observe(grid);
    window.addEventListener('resize', positionPanel);
    window.visualViewport?.addEventListener('resize', positionPanel);
    window.visualViewport?.addEventListener('scroll', positionPanel);
    document.addEventListener('keydown', event => {
        if (!panel.hidden && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (!tones.hidden) setToneMenu(false, true);
            else closePicker();
        }
    }, true);
    document.addEventListener('pointerdown', event => {
        if (!tones.hidden && !tone.contains(event.target) && !tones.contains(event.target)) setToneMenu(false);
    });
    // Recents are available immediately; prepare browsing and search when idle.
    if (window.requestIdleCallback) window.requestIdleCallback(prepareCatalog);
    else setTimeout(prepareCatalog, 1500);
}
