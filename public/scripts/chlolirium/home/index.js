import { characters, getPastCharacterChats, getThumbnailUrl, selectCharacterById } from '../../../script.js';
import { accountStorage } from '../../util/AccountStorage.js';
import { mountJourney } from './journey.js';

const key = 'ChloLirium_Home';
const layouts = ['journal', 'gallery', 'dock'];
const clamp = (n, limit) => Math.max(0, Math.min(n, limit));
function read() {
    try {
        const data = JSON.parse(accountStorage.getItem(key));
        if (data && typeof data === 'object' && !Array.isArray(data)) return data;
    } catch { /* Use defaults if settings were damaged. */ }
    return {};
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
    image.loading = 'lazy';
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
    const state = read();
    const save = () => accountStorage.setItem(key, JSON.stringify(state));
    const characterFor = item => characters.find(c => c.avatar === item.avatar);
    if (!layouts.includes(state.layout)) state.layout = 'journal';
    if (!Array.isArray(state.cards)) {
        const favorites = characters.filter(c => c.fav === true || c.fav === 'true');
        const recent = chats.filter(chat => !chat.is_group).map(characterFor).filter(Boolean);
        state.cards = [...new Set([...favorites, ...recent, ...characters])]
            .filter(c => c.avatar && c.avatar !== 'none').slice(0, 2).map(c => ({ avatar: c.avatar }));
    }

    let origin;
    function close(focus = false) {
        sheet.hidden = menu.hidden = true;
        brand.setAttribute('aria-expanded', 'false');
        if (focus && origin?.isConnected) origin.focus();
    }
    function show(title, quick = false) {
        if (sheet.hidden && menu.hidden) origin = document.activeElement;
        close();
        sheet.hidden = false;
        sheet.classList.toggle('homeWide', quick);
        assistant.hidden = !quick;
        content.replaceChildren();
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

    const damon = document.getElementById('chlo-damon');
    const updateDamon = () => {
        const name = damon.querySelector('[data-name]')?.textContent || 'Damon';
        find('.homeName').textContent = name;
        find('.homeDamon').setAttribute('aria-label', name);
        find('.homeFace').style.background = damon.style.getPropertyValue('--assistant-face');
    };
    const observer = new MutationObserver(updateDamon);
    observer.observe(damon, { attributeFilter: ['style'], childList: true, subtree: true });
    updateDamon();
    find('.homeDamon').onclick = async () => (await import('../memory/index.js')).openDamon();

    function layout(name) {
        panel.dataset.layout = state.layout = name;
        for (const option of panel.querySelectorAll('nav button')) {
            option.setAttribute('aria-pressed', String(option.dataset.layout === name));
        }
        render();
    }
    function journal() {
        find('.showRecentChats').click();
        layout('journal');
        save();
    }
    for (const option of panel.querySelectorAll('nav button')) {
        option.onclick = () => {
            if (option.dataset.layout === 'journal') return journal();
            layout(option.dataset.layout);
            save();
        };
    }
    const route = mountJourney(panel, state, save, signal, journal);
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
        state.cards.forEach(item => delete item.positions);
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
        function filter() {
            list.replaceChildren();
            const match = search.value.toLowerCase().trim();
            const available = characters.filter(c => c.avatar && c.avatar !== 'none' && c.name.toLowerCase().includes(match));
            for (const character of available) {
                const item = state.cards.find(c => c.avatar === character.avatar);
                const button = control('homeOption', character.name, () => {
                    if (item) return edit(item);
                    state.cards.push({ avatar: character.avatar });
                    save();
                    close(true);
                    page = Math.floor((visible().length - 1) / 2);
                    render();
                });
                button.append(portrait(character), node('span', '', character.name), node('span', '', item ? '•••' : '+'));
                list.append(button);
            }
            if (!list.childElementCount) list.append(node('p', '', characters.length ? 'No matches' : 'Add a character in Character Management first.'));
        }
        search.oninput = filter;
        content.append(search, list);
        filter();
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
            for (const file of files) if (file !== item.file) choices.add(new Option(file, file));
        }).catch(() => toastr.warning('Could not load conversation names.'));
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
            try {
                const files = await history(item);
                if (signal.aborted) return;
                if (files.includes(item.file)) return openChat(item.avatar, item.file);
                toastr.warning('This conversation has moved. Choose another chat.');
                return edit(item);
            } catch {
                toastr.warning('Could not check the saved conversation.');
                return;
            }
        }
        const id = characters.findIndex(c => c.avatar === item.avatar);
        if (id >= 0) await selectCharacterById(id);
        else render();
    }
    const visible = () => state.cards.filter(characterFor);
    const compact = () => cards.clientWidth < 610 || cards.clientHeight < 320;
    function render() {
        const items = visible();
        page = clamp(page, Math.ceil(items.length / 2) - 1);
        cards.replaceChildren();
        items.slice(page * 2, page * 2 + 2).forEach((item, index) => {
            const character = characterFor(item);
            const card = node('div', 'homeCard homeGlass');
            const face = control('homeOpen', 'Open ' + character.name, () => open(item));
            face.append(portrait(character, true), node('span', 'homeCardName', character.name));
            if (item.quote) face.append(node('span', 'homeQuote', '“' + item.quote + '”'));
            face.title = [character.name, item.file, item.quote].filter(Boolean).join(' · ');
            const more = control('homeEdit', 'Edit ' + character.name, () => edit(item), '•••');
            const grip = control('homeResize', 'Resize widget with arrow keys or drag', null);
            card.append(face, more, grip);
            cards.append(card);
            position(card, item, index, face, grip);
        });
        if (items.length > 2) {
            cards.append(control('homePages homeGlass', 'Next characters', () => {
                page = (page + 1) % Math.ceil(items.length / 2);
                render();
            }, (page + 1) + ' / ' + Math.ceil(items.length / 2) + '  ›'));
        }
    }

    // Store fractions of the available space so cards stay reachable on resize.
    function position(card, item, index, face, grip) {
        if (compact()) return;
        const { layout } = state;
        const w = cards.clientWidth, h = cards.clientHeight;
        const gallery = layout === 'gallery', dock = layout === 'dock';
        const size = gallery ? Math.min(w * .24, 308, h * .61) : dock ? Math.min(w * .39, 292) : Math.min(Math.max(142, w * .131), 193, h * .33);
        const point = { width: size, ...item.positions?.[layout] };
        const right = () => w - card.offsetWidth;
        const bottom = () => h - card.offsetHeight;
        function place() {
            card.style.width = Math.max(116, Math.min(w * .48, dock ? 420 : h * .64, point.width)) + 'px';
            const x = dock ? w / 2 + (index ? 10 : -card.offsetWidth - 10) : gallery && !index ? 0 : right();
            const y = dock ? bottom() - 10 : gallery || visible().length - page * 2 === 1
                ? bottom() / 2 : h / 2 + (index ? 9 : -card.offsetHeight - 9);
            card.style.left = clamp(point.x == null ? x : point.x * right(), right()) + 'px';
            card.style.top = clamp(point.y == null ? y : point.y * bottom(), bottom()) + 'px';
        }
        function commit() {
            item.positions ??= {};
            item.positions[layout] = point;
            save();
        }
        place();
        for (const handle of [face, grip]) {
            const resize = handle === grip;
            let start, moved;
            const move = (x, y) => {
                if (resize) point.width = Math.max(116, Math.min(w * .48, dock ? 420 : h * .64, start.width - x));
                else {
                    point.x = clamp((start.x + x) / Math.max(1, right()), 1);
                    point.y = clamp((start.y + y) / Math.max(1, bottom()), 1);
                }
                place();
            };
            const box = () => ({ x: card.offsetLeft, y: card.offsetTop, width: card.offsetWidth });
            handle.onpointerdown = event => {
                if (event.button !== 0 || !event.isPrimary) return;
                start = { ...box(), left: event.clientX, top: event.clientY };
                moved = false;
                handle.setPointerCapture(event.pointerId);
            };
            handle.onpointermove = event => {
                if (!start || !handle.hasPointerCapture(event.pointerId)) return;
                const x = event.clientX - start.left, y = event.clientY - start.top;
                if (!moved && Math.hypot(x, y) < 5) return;
                moved = true;
                card.classList.add('homeMoving');
                move(x, y);
            };
            handle.onlostpointercapture = () => {
                start = null;
                card.classList.remove('homeMoving');
                if (moved) commit();
            };
            handle.addEventListener('click', event => {
                if (moved && event.detail) event.stopImmediatePropagation();
                moved = false;
            }, true);
            handle.onkeydown = event => {
                const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[event.key];
                if (!step) return;
                event.preventDefault();
                start = box();
                move(resize ? -step[0] - step[1] : step[0], step[1]);
                start = null;
                commit();
            };
        }
    }

    layout(state.layout);
    const resize = new ResizeObserver(render);
    resize.observe(cards);
    const cleanup = new MutationObserver(() => {
        if (panel.isConnected) return;
        cleanup.disconnect();
        resize.disconnect();
        observer.disconnect();
        controller.abort();
    });
    cleanup.observe(panel.parentNode, { childList: true });
}
