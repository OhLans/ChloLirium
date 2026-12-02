import { characters, getCurrentChatDetails, getRequestHeaders, getThumbnailUrl, this_chid } from '../../../script.js';
import { getEffectiveBackground } from '../../backgrounds.js';
import { addChatBackupsBrowser, closeChatBackupsBrowser } from '../../chat-backups.js';
import { debounce_timeout } from '../../constants.js';
import { selected_group } from '../../group-chats.js';
import { applyLocale, t } from '../../i18n.js';
import { debounce, flashHighlight, sortMoments, timestampToMoment } from '../../utils.js';

let openingControl = null;
let historySession;
let searchRequest;
let cardTemplate;

const drawer = () => document.getElementById('select_chat_popup');
const closeButton = () => document.getElementById('select_chat_cross');
const toolbarButton = () => document.getElementById('extensionTopBarChatManager');

export function isChatHistoryOpen() {
    return drawer().classList.contains('openDrawer');
}

function syncDrawer() {
    const open = isChatHistoryOpen();
    drawer().inert = !open;
    toolbarButton()?.setAttribute('aria-expanded', String(open));
    if (!open) closeChatBackupsBrowser();
}

export function initChatHistory() {
    // The usual drawer controls also close it when opening another section.
    new MutationObserver(syncDrawer).observe(drawer(), { attributes: true, attributeFilter: ['class'] });
    $('#select_chat_cross').on('click', (event, { restoreFocus = false } = {}) => {
        setChatHistoryOpen(false, { restoreFocus: restoreFocus || event.originalEvent?.isTrusted });
    });
}

export function setChatHistoryOpen(open, { trigger = null, restoreFocus = false } = {}) {
    const panel = drawer();
    const wasOpen = isChatHistoryOpen();
    if (open && !wasOpen) {
        openingControl = trigger ?? document.getElementById('options_button');
        $('.openDrawer:not(.pinnedOpen)').removeClass('openDrawer').addClass('closedDrawer');
        $('.openIcon:not(.drawerPinnedOpen)').removeClass('openIcon').addClass('closedIcon');
        addChatBackupsBrowser();
    }

    panel.classList.toggle('openDrawer', open);
    panel.classList.toggle('closedDrawer', !open);
    syncDrawer();
    if (open && !wasOpen) closeButton().focus({ preventScroll: true });
    if (!open && wasOpen && restoreFocus) openingControl?.focus({ preventScroll: true });
}

function historyCover(background) {
    if (typeof background !== 'string') return '';
    const value = background.match(/^url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"']+))\s*\)$/i);
    if (!value) return '';
    try {
        const url = new URL(value[1] ?? value[2] ?? value[3], document.baseURI);
        if (url.origin !== location.origin || url.username || url.password) return '';
        const parts = url.pathname.slice(1).split('/').map(decodeURIComponent);
        if (parts.some(part => !part || part === '.' || part === '..' || /[/\\]/.test(part))) return '';
        if (parts[0] === 'backgrounds' && parts.length === 2) {
            if (parts[1] === '__transparent.png') return '';
            return getThumbnailUrl('bg', parts[1]);
        }
        // Uploaded chat backgrounds are already in the user's image gallery.
        if (parts[0] === 'user' && parts[1] === 'images' && parts.length >= 3) return url.pathname;
    } catch { /* An imported chat may have a missing or invalid background. */ }
    return '';
}

function makeChatCard(chat, session) {
    if (!cardTemplate) {
        cardTemplate = document.createElement('template');
        cardTemplate.innerHTML = applyLocale(document.getElementById('chlo-chat-history-card').innerHTML);
    }
    const card = cardTemplate.content.firstElementChild.cloneNode(true);
    const openChat = card.querySelector('.select_chat_block');
    openChat.setAttribute('file_name', chat.file_name);
    card.querySelector('.PastChat_cross').setAttribute('file_name', chat.file_name);
    if (session.currentChat === chat.file_name) {
        openChat.setAttribute('highlight', 'true');
        openChat.setAttribute('aria-current', 'true');
        card.querySelector('.chlo-history-current').hidden = false;
    }
    const title = card.querySelector('.select_chat_block_filename');
    title.textContent = chat.file_name;
    title.title = chat.file_name;
    card.querySelector('.select_chat_block_mes').textContent = chat.preview_message;
    card.querySelector('.chat_messages_date').textContent = timestampToMoment(chat.last_mes).format('ll');
    card.querySelector('.chat_messages_num').textContent = `${chat.message_count} 💬`;
    card.querySelector('.chat_file_size').textContent = chat.file_size;

    const src = historyCover(getEffectiveBackground(chat.background, session.avatar));
    if (src) {
        const cover = card.querySelector('.chlo-history-cover');
        cover.addEventListener('load', () => cover.classList.add('loaded'), { once: true });
        cover.addEventListener('error', () => cover.remove(), { once: true });
        cover.src = src;
        cover.hidden = false;
    }
    return card;
}

function showState(list, text) {
    const message = document.createElement('p');
    message.className = 'chlo-history-state';
    message.setAttribute('role', 'status');
    message.textContent = text;
    list.replaceChildren(message);
}

async function displayChats(session, query, highlightNames = []) {
    searchRequest?.abort();
    const request = new AbortController();
    searchRequest = request;
    const list = document.getElementById('select_chat_div');
    const scroll = list.parentElement;
    list.setAttribute('aria-busy', 'true');
    try {
        if (!session.groupId && !session.avatar) {
            showState(list, t`No chats to show`);
            return;
        }
        const response = await fetch('/api/chats/search', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                query,
                avatar_url: session.avatar,
                group_id: session.groupId,
                include_background: true,
            }),
            signal: request.signal,
        });
        if (!response.ok) throw new Error('Chat search failed');
        const chats = await response.json();
        if (request.signal.aborted || selected_group !== session.groupId || (!session.groupId && characters[this_chid]?.avatar !== session.avatar)) return;
        if (!chats.length) {
            showState(list, query ? t`No matching chats` : t`No chats to show`);
            return;
        }

        const rows = document.createDocumentFragment();
        const highlighted = [];
        chats.sort((a, b) => sortMoments(timestampToMoment(a.last_mes), timestampToMoment(b.last_mes)));
        for (const chat of chats) {
            const row = makeChatCard(chat, session);
            rows.append(row);
            if (highlightNames.includes(chat.file_name)) highlighted.push(row);
        }
        list.replaceChildren(rows);
        scroll.scrollTop = 0;
        if (highlighted.length && isChatHistoryOpen()) {
            scroll.scrollTop = highlighted[0].getBoundingClientRect().top - scroll.getBoundingClientRect().top;
            for (const row of highlighted) flashHighlight($(row), debounce_timeout.extended);
        }
    } catch (error) {
        if (request.signal.aborted) return;
        console.error('Error loading chats:', error);
        showState(list, t`Could not load chat data. Try reloading the page.`);
    } finally {
        if (searchRequest === request) {
            list.removeAttribute('aria-busy');
            searchRequest = undefined;
        }
    }
}

/** Refreshes the history list, including when a legacy command uses it closed. */
export async function displayPastChats(highlightNames = []) {
    const search = document.getElementById('select_chat_search');
    const session = {
        avatar: selected_group ? null : characters[this_chid]?.avatar,
        groupId: selected_group,
        currentChat: getCurrentChatDetails().sessionName,
    };
    historySession = session;
    search.value = '';
    const searchLater = debounce(() => {
        if (historySession === session) void displayChats(session, search.value.trim());
    });
    search.oninput = () => searchLater();
    showState(document.getElementById('select_chat_div'), t`Loading chats…`);
    await displayChats(session, '', Array.isArray(highlightNames) ? highlightNames : []);
}
