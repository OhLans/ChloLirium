import { characters, getPastCharacterChats, getThumbnailUrl, selectCharacterById } from '../../../script.js';
import { accountStorage } from '../../util/AccountStorage.js';
import { mountJourney, preloadScene } from './journey.js';
import { bindWidget, resetWidget } from './widgets.js';

const key = 'ChloLirium_Home';
const clamp = (n, limit) => Math.max(0, Math.min(n, limit));
function read() {
    try {
        const data = JSON.parse(accountStorage.getItem(key));
        if (data && typeof data === 'object' && !Array.isArray(data)) return data;
    } catch { /* Use defaults if settings were damaged. */ }
    return {};
}

export function savedHomeScene() {
    return read().scene ?? defaultScene();
}

function defaultScene() {
    return matchMedia('(max-width: 1000px)').matches ? 'The-Ferry-Landing' : undefined;
}

// Account storage is ready before the character and background lists.
export function preloadHomeArtwork() {
    preloadScene(savedHomeScene());
}

// Keep widget links in sync even if a chat is renamed while Home is unmounted.
export function updateHomeCard(avatar, { newAvatar, oldFileName, newFileName, remove }) {
    const state = read();
    if (!Array.isArray(state.cards)) return;
    const card = state.cards.find(item => item.avatar === avatar);
    if (!card) return;
    if (remove) state.cards.splice(state.cards.indexOf(card), 1);
    else if (newAvatar) card.avatar = newAvatar;
    else if (card.file && card.file + '.jsonl' === oldFileName) card.file = newFileName.replace(/\.jsonl$/i, '');
    else return;
    accountStorage.setItem(key, JSON.stringify(state));
}

function node(tag, name, text = '') {
    const element = document.createElement(tag);
    element.className = name;
    element.textContent = text;
    return element;
}

function control(name, label, action, text = '') {
    const button = node('button', name, text);
    button.title = label;
    button.setAttribute('aria-label', label);
    button.onclick = action;
    return button;
}

function portrait(character, full = false) {
    const image = node('img', 'homePortrait');
    image.alt = '';
    image.draggable = false;
    image.loading = full ? 'eager' : 'lazy';
    image.src = full ? '/characters/' + encodeURIComponent(character.avatar) : getThumbnailUrl('avatar', character.avatar);
    return image;
}

export function mountHome(panel, chats, openChat) {
    const controller = new AbortController();
    const { signal } = controller;
    const find = selector => panel.querySelector(selector);
    const menu = find('#homeMenu');
    const brand = find('.homeBrand');
    const sheet = find('.homeSheet');
    const content = find('.homeContent');
    const assistant = find('.welcomeAssistant');
    const cards = find('.homeCards');
    const phone = matchMedia('(max-width: 1000px)');
    find('.homeCharacters').onclick = () => document.querySelector('#rightNavHolder > .drawer-toggle')?.click();
    const state = read();
    const save = () => accountStorage.setItem(key, JSON.stringify(state));
    const characterFor = item => characters.find(c => c.avatar === item.avatar);
    // Retain adjustments from the former Journal view when upgrading.
    if (state.layout) {
        delete state.layout;
        for (const card of Array.isArray(state.cards) ? state.cards : []) {
            if (card.positions?.journal) card.position = card.positions.journal;
            delete card.positions;
        }
        save();
    }
    if (!Array.isArray(state.cards)) {
        const favorites = characters.filter(c => c.fav === true || c.fav === 'true');
        const recent = chats.filter(chat => !chat.is_group).map(characterFor).filter(Boolean);
        state.cards = [...new Set([...favorites, ...recent, ...characters])]
            .filter(c => c.avatar && c.avatar !== 'none').slice(0, 2).map(c => ({ avatar: c.avatar }));
    }

    let origin;
    function close(focus = false) {
        sheet.hidden = menu.hidden = true;
        if (content.childElementCount) content.replaceChildren();
        brand.setAttribute('aria-expanded', 'false');
        if (focus && origin?.isConnected) origin.focus();
    }
    function show(title, quick = false) {
        if (sheet.hidden && menu.hidden) origin = document.activeElement;
        close();
        sheet.hidden = false;
        sheet.classList.toggle('homeWide', quick);
        assistant.hidden = !quick;
        find('.homeHeading').textContent = title;
        find('.homeClose').focus();
    }
    brand.onclick = () => {
        const open = menu.hidden;
        close();
        origin = brand;
        menu.hidden = !open;
        brand.setAttribute('aria-expanded', String(open));
    };
    find('.homeClose').onclick = () => close(true);
    const composer = find('.homeComposer');
    composer.onclick = () => {
        const shown = panel.classList.toggle('homeWriting');
        composer.setAttribute('aria-expanded', String(shown));
        composer.querySelector('span').textContent = shown ? 'Hide message bar' : 'Show message bar';
        close(true);
        if (shown) document.getElementById('send_textarea')?.focus({ preventScroll: true });
    };
    find('.homeQuick').onclick = () => show('Quick access', true);
    assistant.addEventListener('click', event => {
        if (event.target.closest('button,a,.menu_button')) close();
    });
    function dismissOptions(except) {
        for (const button of panel.querySelectorAll('.homeChatOptions[aria-expanded=true]')) {
            if (button === except) continue;
            button.setAttribute('aria-expanded', 'false');
            button.nextElementSibling.hidden = true;
        }
    }
    for (const button of panel.querySelectorAll('.homeChatOptions')) {
        button.onclick = event => {
            event.stopPropagation();
            dismissOptions(button);
            const actions = button.nextElementSibling;
            actions.hidden = !actions.hidden;
            button.setAttribute('aria-expanded', String(!actions.hidden));
        };
    }
    document.addEventListener('pointerdown', event => {
        if (!event.target.closest('.homePopover,.homeBrand') && panel.contains(event.target)) close();
        if (!event.target.closest('.chatActions,.homeChatOptions')) dismissOptions();
    }, { signal });
    const setHidden = hidden => {
        panel.classList.toggle('homeHidden', hidden);
        close();
        find(hidden ? '.homeShow' : '.homeHide').focus({ preventScroll: true });
    };
    find('.homeHide').onclick = () => setHidden(true);
    find('.homeShow').onclick = () => setHidden(false);
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
        if (panel.classList.contains('homeHidden')) setHidden(false);
        else if (!menu.hidden || !sheet.hidden) close(true);
        dismissOptions();
    }, { signal });

    find('.homePrivate').onclick = async () => {
        close(true);
        await (await import('../memory/index.js')).openDamon();
    };

    const recent = find('.homeJournal');
    const recentButton = find('.showRecentChats');
    state.recentChats ??= {};
    state.recentButton ??= {};
    const placeRecent = bindWidget(recent, state.recentChats, find('.recentChatsTitle'), save, phone);
    const placeRecentButton = bindWidget(recentButton, state.recentButton, recentButton, save, phone);
    const journal = () => recentButton.click();
    const route = mountJourney(panel, state, save, signal, journal, defaultScene());
    find('.homeIndex').onclick = () => {
        show('Travel to a scene');
        route.scenes.forEach(({ title, world }, i) => {
            if (route.scenes[i - 1]?.world !== world && route.worlds[world][0] !== title) {
                content.append(node('small', 'homeWorld', route.worlds[world][0]));
            }
            content.append(control('homeOption', title, () => {
                close(true);
                void route.go(i);
            }, title));
        });
    };
    find('.homeReset').onclick = () => {
        state.cards.forEach(resetWidget);
        resetWidget(state.recentChats);
        resetWidget(state.recentButton);
        placeRecent();
        placeRecentButton();
        save();
        close(true);
        render();
    };

    let page = 0;
    function choose() {
        show('Add character');
        const search = node('input', 'text_pole');
        search.type = 'search';
        search.placeholder = 'Search characters';
        search.setAttribute('aria-label', search.placeholder);
        const list = node('div', 'homeResults');
        const placed = new Map(state.cards.map(item => [item.avatar, item]));
        const rows = [];
        for (const character of characters) {
            if (!character.avatar || character.avatar === 'none') continue;
            const item = placed.get(character.avatar);
            const button = control('homeOption', character.name, () => {
                if (item) return edit(item);
                state.cards.push({ avatar: character.avatar });
                save();
                close(true);
                page = Math.floor((visible().length - 1) / 2);
                render();
            });
            button.append(portrait(character), node('span', '', character.name), node('span', '', item ? '•••' : '+'));
            rows.push({ button, name: character.name.toLowerCase() });
            list.append(button);
        }
        const empty = node('p', '', rows.length ? 'No matches' : 'Add a character in Character Management first.');
        empty.hidden = rows.length > 0;
        list.append(empty);
        search.oninput = () => {
            const query = search.value.toLowerCase().trim();
            let found = false;
            for (const { button, name } of rows) {
                const match = name.includes(query);
                button.toggleAttribute('hidden', !match);
                if (match) found = true;
            }
            empty.toggleAttribute('hidden', found);
        };
        content.append(search, list);
        search.focus();
    }
    find('.homeChoose').onclick = find('.homeAdd').onclick = choose;
    const history = async item => {
        const index = characters.findIndex(c => c.avatar === item.avatar);
        if (index < 0) return [];
        const chats = await getPastCharacterChats(index);
        return chats.map(file => file.file_name.replace(/\.jsonl$/i, ''));
    };
    function edit(item) {
        const character = characterFor(item);
        if (!character) return;
        show(character.name);
        const label = node('label', '', 'Quote');
        const quote = node('textarea', 'text_pole');
        quote.placeholder = 'Leave blank to hide the quote';
        quote.maxLength = 180;
        quote.value = item.quote || '';
        label.append(quote);
        const chat = node('label', '', 'Open conversation');
        const choices = node('select', 'text_pole');
        choices.add(new Option('Current chat', ''));
        if (item.file) choices.add(new Option(item.file, item.file, true, true));
        chat.append(choices);
        void history(item).then(files => {
            if (!choices.isConnected) return;
            for (const file of files) if (file !== item.file) choices.add(new Option(file, file));
        }).catch(() => {
            if (choices.isConnected) toastr.warning('Could not load conversation names.');
        });
        const actions = node('div', 'homeRow');
        actions.append(control('homeOption', 'Remove widget', () => {
            state.cards.splice(state.cards.indexOf(item), 1);
            save();
            close();
            render();
        }, 'Remove widget'), control('homeSave', 'Save widget', () => {
            item.quote = quote.value.trim();
            item.file = choices.value;
            save();
            close();
            render();
        }, 'Save'));
        content.append(label, chat, actions);
        quote.focus();
    }

    async function open(item) {
        if (item.file) {
            // Only list the character's history when editing the assignment.
            return openChat(item.avatar, item.file, () => {
                if (signal.aborted) return;
                toastr.warning('This conversation has moved. Choose another chat.');
                edit(item);
            });
        }
        const id = characters.findIndex(c => c.avatar === item.avatar);
        if (id >= 0) await selectCharacterById(id);
        else render();
    }
    const visible = () => state.cards.filter(characterFor);
    const placeCards = [];
    function render() {
        const items = visible();
        page = clamp(page, Math.ceil(items.length / 2) - 1);
        placeCards.length = 0;
        cards.replaceChildren();
        // A swipeable row on phones keeps all pinned characters reachable.
        // Leave the desktop widgets and their saved geometry untouched.
        const current = phone.matches ? items : items.slice(page * 2, page * 2 + 2);
        current.forEach((item, index) => {
            const character = characterFor(item);
            const card = node('div', 'homeCard homeGlass');
            const face = control('homeOpen', 'Open ' + character.name, () => open(item));
            face.append(portrait(character, !phone.matches), node('span', 'homeCardName', character.name));
            if (item.quote) face.append(node('span', 'homeQuote', '“' + item.quote + '”'));
            face.title = [character.name, item.file, item.quote].filter(Boolean).join(' · ');
            const more = control('homeEdit', 'Edit ' + character.name, () => edit(item), '•••');
            card.dataset.slot = current.length === 1 ? 'single' : String(index);
            const grip = control('homeResize', 'Resize ' + character.name, null);
            card.append(face, more, grip);
            cards.append(card);
            if (!phone.matches) placeCards.push(bindWidget(card, item, face, save));
        });
        if (!phone.matches && items.length > 2) {
            cards.append(control('homePages homeGlass', 'Next characters', () => {
                page = (page + 1) % Math.ceil(items.length / 2);
                render();
            }, (page + 1) + ' / ' + Math.ceil(items.length / 2) + '  ›'));
        }
    }

    render();
    phone.addEventListener('change', render, { signal });
    const stage = find('.homeStage');
    const resize = new ResizeObserver(entries => {
        // Opening the list or loading portraits can shift its flex origin
        // without resizing the stage. Desktop widgets only need stage changes.
        if (!phone.matches && !entries.some(entry => entry.target === stage)) return;
        placeRecent();
        placeRecentButton();
        placeCards.forEach(place => place());
    });
    resize.observe(stage);
    resize.observe(recent);
    resize.observe(recentButton);
    resize.observe(cards);
    const cleanup = new MutationObserver(() => {
        if (panel.isConnected) return;
        cleanup.disconnect();
        resize.disconnect();
        controller.abort();
    });
    cleanup.observe(panel.parentNode, { childList: true });
    return route.ready;
}
