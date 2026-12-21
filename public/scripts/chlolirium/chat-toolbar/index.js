// Based on SillyTavern/Extension-TopInfoBar (Cohee1207 and contributors), AGPL-3.0.
import { Popper } from '../../../lib.js';
import { eventSource, event_types, getCurrentChatId, renameChat, getRequestHeaders, openCharacterChat, getThumbnailUrl } from '../../../script.js';
import { executeSlashCommandsWithOptions } from '../../slash-commands.js';
import { Popup } from '../../popup.js';
import { openGroupChat, getGroupPastChats } from '../../group-chats.js';
import { getPastCharacterChats } from '../../../script.js';
import { debounce, timestampToMoment, sortMoments } from '../../utils.js';
import { debounce_timeout } from '../../constants.js';
import { t } from '../../i18n.js';
import { initToolbarPlacement } from './placement.js';

const sheld = /** @type {HTMLDivElement} */ (document.getElementById('sheld'));
const chat = /** @type {HTMLDivElement} */ (document.getElementById('chat'));
const apiBlock = /** @type {HTMLDivElement} */ (document.getElementById('rm_api_block'));

const topBar = document.createElement('div');
const chatName = document.createElement('select');
const leadingActions = document.createElement('div');
const trailingActions = document.createElement('div');
const identity = document.createElement('div');
const portrait = document.createElement('div');
const identityName = document.createElement('span');
const chapter = document.createElement('div');
const sidebar = document.createElement('aside');
const sidebarList = document.createElement('div');
const connectionProfiles = document.createElement('div');
const connectionProfilesStatus = document.createElement('div');
const connectionProfilesSelect = document.createElement('select');
let sidebarRevision = 0;
let profileStatusRevision = 0;
let profilePopper;

const icons = [
    {
        id: 'extensionTopBarToggleSidebar',
        icon: 'fa-fw fa-solid fa-box-archive',
        position: 'left',
        title: t`Toggle sidebar`,
        label: t`Chats`,
        onClick: onToggleSidebarClick,
    },
    {
        id: 'extensionTopBarToggleConnectionProfiles',
        icon: 'fa-fw fa-solid fa-plug',
        position: 'left',
        title: t`Show connection profiles`,
        label: t`Profiles`,
        isTemporaryAllowed: true,
        onClick: onToggleConnectionProfilesClick,
    },
    {
        id: 'extensionTopBarChatManager',
        icon: 'fa-fw fa-solid fa-address-book',
        position: 'right',
        title: t`View chat files`,
        label: t`Files`,
        isTemporaryAllowed: true,
        onClick: onChatManagerClick,
    },
    {
        id: 'extensionTopBarNewChat',
        icon: 'fa-fw fa-solid fa-comments',
        position: 'right',
        title: t`New chat`,
        label: t`New chat`,
        isTemporaryAllowed: true,
        onClick: onNewChatClick,
    },
    {
        id: 'extensionTopBarRenameChat',
        icon: 'fa-fw fa-solid fa-edit',
        position: 'right',
        title: t`Rename chat`,
        label: t`Rename`,
        onClick: onRenameChatClick,
    },
    {
        id: 'extensionTopBarDeleteChat',
        icon: 'fa-fw fa-solid fa-trash',
        position: 'right',
        title: t`Delete chat`,
        label: t`Delete`,
        onClick: async () => {
            const confirm = await Popup.show.confirm(t`Are you sure?`);
            if (confirm) {
                await executeSlashCommandsWithOptions('/delchat');
            }
        },
    },
    {
        id: 'extensionTopBarCloseChat',
        icon: 'fa-fw fa-solid fa-times',
        position: 'right',
        title: t`Close chat`,
        label: t`Close`,
        isTemporaryAllowed: true,
        onClick: onCloseChatClick,
    },
];

function onChatManagerClick(event) {
    $('#option_select_chat').trigger('click', { historyTrigger: event.currentTarget });
}

function onCloseChatClick() {
    document.getElementById('option_close_chat')?.click();
}

function onNewChatClick() {
    document.getElementById('option_start_new_chat')?.click();
}

async function onRenameChatClick() {
    const currentChatName = getCurrentChatId();

    if (!currentChatName) {
        return;
    }

    const newChatName = await Popup.show.input(t`Enter new chat name`, null, currentChatName);

    if (!newChatName || newChatName === currentChatName) {
        return;
    }

    await renameChat(currentChatName, String(newChatName));
}

let chatListRevision = 0;
let identitySignature = '';

function syncIdentity() {
    if (!identity.isConnected) return;
    const ctx = SillyTavern.getContext();
    const group = ctx.groups?.find(item => String(item.id) === String(ctx.groupId));
    const character = ctx.characters?.[ctx.characterId];
    const name = group?.name || character?.name || t`No character selected`;
    const image = group
        ? (typeof group.avatar_url === 'string' ? group.avatar_url : '')
        : (character?.avatar && character.avatar !== 'none' ? getThumbnailUrl('avatar', character.avatar) : '');
    const title = getCurrentChatId();
    identityName.textContent = name;
    identityName.title = name;
    chapter.hidden = !title && !identity.closest('#chlo-toolbar-mobile-slot');
    chatName.title = title || t`Switch chat`;

    const signature = JSON.stringify([image, Boolean(group)]);
    if (signature === identitySignature) return;
    identitySignature = signature;
    const visual = document.createElement(image ? 'img' : 'i');
    if (image) {
        visual.src = image;
        visual.alt = '';
    } else {
        visual.className = group ? 'fa-solid fa-users' : 'fa-regular fa-circle-user';
    }
    portrait.replaceChildren(visual);
}

function setChatName(name) {
    const revision = ++chatListRevision;
    const isNotInChat = !name;
    chatName.innerHTML = '';
    const selectedOption = document.createElement('option');
    selectedOption.innerText = name || t`No chat selected`;
    selectedOption.selected = true;
    chatName.appendChild(selectedOption);
    chatName.disabled = true;
    syncIdentity();

    icons.forEach(icon => {
        const iconElement = document.getElementById(icon.id);
        if (iconElement && !icon.isTemporaryAllowed) {
            iconElement.classList.toggle('not-in-chat', isNotInChat);
            iconElement.disabled = isNotInChat;
        }
    });

    if (!isNotInChat && typeof openGroupChat === 'function' && typeof openCharacterChat === 'function') {
        setTimeout(async () => {
            const list = [];
            const context = SillyTavern.getContext();
            if (context.groupId) {
                const group = context.groups.find(x => x.id == context.groupId);
                if (group) {
                    list.push(...group.chats);
                }
            } else {
                const characterAvatar = context.characters[context.characterId]?.avatar;
                list.push(...await getListOfCharacterChats(characterAvatar));
            }

            if (revision !== chatListRevision) return;

            if (list.length > 0) {
                chatName.innerHTML = '';
                if (!list.includes(name)) list.push(name);
                list.sort((a, b) => a.localeCompare(b)).forEach((x) => {
                    const option = document.createElement('option');
                    option.innerText = x;
                    option.value = x;
                    option.selected = x === name;

                    chatName.appendChild(option);
                });
                chatName.disabled = false;
            }

            await populateSideBar();
        }, 0);
    }

    if (isNotInChat) {
        setTimeout(() => populateSideBar(), 0);
    }
}

/**
 * Get list of chat names for a character.
 * @param {string} avatar Avatar name of the character
 * @returns {Promise<string[]>} List of chat names
 */
async function getListOfCharacterChats(avatar) {
    try {
        const result = await fetch('/api/characters/chats', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ avatar_url: avatar, simple: true }),
        });

        if (!result.ok) {
            return [];
        }

        const data = await result.json();
        return data.map(x => String(x.file_name).replace('.jsonl', ''));
    } catch (error) {
        console.error('Failed to get list of character chats', error);
        return [];
    }
}

async function getChatFiles() {
    const context = SillyTavern.getContext();
    const chatId = getCurrentChatId();

    if (!chatId) {
        return [];
    }

    if (context.groupId) {
        return await getGroupPastChats(context.groupId);
    }

    if (context.characterId !== undefined) {
        return await getPastCharacterChats(context.characterId);
    }

    return [];
}

const updateStatusDebounced = debounce(onOnlineStatusChange, 1000);

function addTopBar() {
    chatName.id = 'extensionTopBarChatName';
    topBar.id = 'extensionTopBar';
    topBar.classList.add('chlo-chat-toolbar');
    leadingActions.className = 'chlo-toolbar-actions chlo-toolbar-leading';
    trailingActions.className = 'chlo-toolbar-actions chlo-toolbar-trailing';
    identity.id = 'rn-chat-identity';
    portrait.id = 'rn-chat-avatar';
    portrait.setAttribute('aria-hidden', 'true');
    identityName.id = 'rn-chat-name';
    chapter.id = 'rn-chat-subtitle';
    identity.append(portrait, identityName, chapter);
    chatName.setAttribute('aria-label', t`Switch chat`);
    topBar.append(leadingActions, chatName, trailingActions);
    sheld.insertBefore(topBar, chat);
}

function addIcons() {
    icons.forEach(icon => {
        const iconElement = document.createElement('button');
        iconElement.type = 'button';
        iconElement.id = icon.id;
        const iconGlyph = document.createElement('i');
        iconGlyph.className = icon.icon;
        iconGlyph.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.className = 'chlo-toolbar-label';
        label.textContent = icon.label;
        iconElement.append(iconGlyph, label);
        iconElement.title = icon.title;
        iconElement.setAttribute('aria-label', icon.title);
        if (icon.id === 'extensionTopBarToggleSidebar') {
            iconElement.setAttribute('aria-controls', 'extensionSideBar');
            iconElement.setAttribute('aria-expanded', 'false');
        } else if (icon.id === 'extensionTopBarToggleConnectionProfiles') {
            iconElement.setAttribute('aria-controls', 'extensionConnectionProfiles');
            iconElement.setAttribute('aria-expanded', 'false');
        } else if (icon.id === 'extensionTopBarChatManager') {
            iconElement.setAttribute('aria-controls', 'select_chat_popup');
            iconElement.setAttribute('aria-expanded', 'false');
        }
        iconElement.classList.add('right_menu_button');
        iconElement.addEventListener('click', event => {
            if (iconElement.classList.contains('not-in-chat')) {
                return;
            }
            icon.onClick(event);
        });
        (icon.position === 'left' ? leadingActions : trailingActions).append(iconElement);
    });
}

function addPanelHeading(panel, title, closeLabel, close) {
    const header = document.createElement('header');
    header.className = 'chlo-chat-panel-heading';
    const heading = document.createElement('h3');
    heading.id = `${panel.id}Title`;
    heading.textContent = title;
    panel.setAttribute('aria-labelledby', heading.id);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chlo-chat-panel-close';
    button.setAttribute('aria-label', closeLabel);
    button.title = closeLabel;
    const icon = document.createElement('i');
    icon.className = 'fa-solid fa-xmark';
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);
    button.addEventListener('click', close);
    header.append(heading, button);
    panel.append(header);
    panel.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        event.preventDefault();
        close();
    });
}

function addSideBar() {
    sidebar.id = 'extensionSideBar';
    addPanelHeading(sidebar, t`Chats`, t`Close chat sidebar`, () => setSidebarOpen(false, true));
    sidebarList.id = 'extensionSideBarContainer';
    sidebar.append(sidebarList);
    document.body.append(sidebar);
}

function syncProfilePosition() {
    void profilePopper?.update();
}

function addConnectionProfiles() {
    connectionProfiles.id = 'extensionConnectionProfiles';
    connectionProfiles.setAttribute('role', 'region');
    addPanelHeading(connectionProfiles, t`Connection profiles`, t`Close connection profiles`, () => setConnectionProfilesOpen(false, true));
    connectionProfilesStatus.id = 'extensionConnectionProfilesStatus';
    connectionProfilesSelect.id = 'extensionConnectionProfilesSelect';
    connectionProfilesSelect.className = 'text_pole';
    connectionProfilesSelect.setAttribute('aria-label', t`Switch connection profile`);
    connectionProfilesStatus.className = 'offline';
    connectionProfilesStatus.textContent = t`Not connected`;
    connectionProfilesStatus.setAttribute('role', 'status');
    connectionProfiles.append(connectionProfilesSelect, connectionProfilesStatus);
    document.body.append(connectionProfiles);
    new ResizeObserver(syncProfilePosition).observe(topBar);

    apiBlock.querySelectorAll('select').forEach(select => {
        select.addEventListener('input', () => updateStatusDebounced());
    });
}

function syncProfileOptions() {
    const source = document.getElementById('connection_profiles');
    if (!source?.options.length) {
        connectionProfilesSelect.replaceChildren(new Option(t`No saved profiles`, ''));
        connectionProfilesSelect.disabled = true;
        return;
    }
    connectionProfilesSelect.replaceChildren(...Array.from(source.options, option => option.cloneNode(true)));
    connectionProfilesSelect.value = source.value;
    connectionProfilesSelect.disabled = source.disabled;
}

function bindConnectionProfilesSelect() {
    const source = document.getElementById('connection_profiles');
    syncProfileOptions();
    if (!source) return;
    connectionProfilesSelect.addEventListener('change', () => {
        source.value = connectionProfilesSelect.value;
        source.dispatchEvent(new Event('change', { bubbles: true }));
    });
    source.addEventListener('change', syncProfileOptions);
    new MutationObserver(syncProfileOptions).observe(source, { childList: true, attributes: true, attributeFilter: ['disabled'] });
}

function onToggleSidebarClick(event) {
    setSidebarOpen(!sidebar.classList.contains('visible'), Boolean(event?.isTrusted && !event.detail));
}

function setSidebarOpen(visible, moveFocus = false) {
    const toggle = document.getElementById('extensionTopBarToggleSidebar');
    sidebar.classList.toggle('visible', visible);
    toggle.classList.toggle('active', visible);
    toggle.setAttribute('aria-expanded', String(visible));
    syncProfilePosition();
    void populateSideBar();
    if (moveFocus) (visible ? sidebar.querySelector('.chlo-chat-panel-close') : toggle).focus({ preventScroll: true });
    savePanelsState();
}

async function populateSideBar() {
    const request = ++sidebarRevision;
    const container = sidebarList;
    if (!sidebar.classList.contains('visible')) {
        container.replaceChildren();
        return;
    }

    const scrollTop = container.scrollTop;
    const showStatus = text => {
        const status = document.createElement('p');
        status.className = 'chlo-chat-sidebar-status';
        status.setAttribute('role', 'status');
        status.textContent = text;
        container.replaceChildren(status);
    };
    if (!container.childElementCount) showStatus(t`Loading chats…`);
    const chatId = getCurrentChatId();
    let chats;
    try {
        chats = (await getChatFiles()).map(file => ({
            ...file,
            last_mes: timestampToMoment(file.last_mes),
            file_name: String(file.file_name).replace(/\.jsonl$/, ''),
        })).sort((a, b) => sortMoments(a.last_mes, b.last_mes));
    } catch (error) {
        console.warn(t`Could not load chats`, error);
        if (request === sidebarRevision) showStatus(t`Could not load chats`);
        return;
    }
    if (request !== sidebarRevision) return;
    if (!chats.length) return showStatus(t`No chats to show`);
    const rows = document.createDocumentFragment();

    for (const chat of chats) {
        const sideBarItem = document.createElement('button');
        sideBarItem.type = 'button';
        sideBarItem.classList.add('sideBarItem');

        sideBarItem.addEventListener('click', async () => {
            if (chat.file_name === chatId || sideBarItem.classList.contains('selected')) {
                return;
            }

            const previous = container.querySelector('.selected');
            previous?.classList.remove('selected');
            previous?.removeAttribute('aria-current');
            sideBarItem.classList.add('selected');
            sideBarItem.setAttribute('aria-current', 'true');
            await openChatById(chat.file_name);
        });

        const isSelected = chat.file_name === chatId;
        sideBarItem.classList.toggle('selected', isSelected);
        if (isSelected) sideBarItem.setAttribute('aria-current', 'true');

        const chatName = document.createElement('span');
        chatName.classList.add('chatName');
        chatName.textContent = chat.file_name;
        chatName.title = chat.file_name;

        const chatDate = document.createElement('small');
        chatDate.classList.add('chatDate');
        chatDate.textContent = chat.last_mes.format('l');
        chatDate.title = chat.last_mes.format('LL LT');

        const chatNameContainer = document.createElement('span');
        chatNameContainer.classList.add('chatNameContainer');
        chatNameContainer.append(chatName, chatDate);

        const chatMessage = document.createElement('span');
        chatMessage.classList.add('chatMessage');
        chatMessage.textContent = chat.mes;
        chatMessage.title = chat.mes;

        const chatStats = document.createElement('span');
        chatStats.classList.add('chatStats');

        const counterBlock = document.createElement('span');
        counterBlock.classList.add('counterBlock');

        const counterIcon = document.createElement('i');
        counterIcon.classList.add('fa-solid', 'fa-comment', 'fa-xs');
        counterIcon.setAttribute('aria-hidden', 'true');

        const counterText = document.createElement('small');
        counterText.textContent = chat.chat_items;

        counterBlock.append(counterIcon, counterText);

        const fileSizeText = document.createElement('small');
        fileSizeText.classList.add('fileSize');
        fileSizeText.textContent = chat.file_size;

        chatStats.append(counterBlock, fileSizeText);

        const chatMessageContainer = document.createElement('span');
        chatMessageContainer.classList.add('chatMessageContainer');
        chatMessageContainer.append(chatMessage, chatStats);

        sideBarItem.append(chatNameContainer, chatMessageContainer);
        rows.appendChild(sideBarItem);
    }
    container.replaceChildren(rows);
    container.scrollTop = scrollTop;

    /** @type {HTMLElement} */
    const selectedElement = container.querySelector('.selected');
    if (selectedElement) {
        const row = selectedElement.getBoundingClientRect();
        const list = container.getBoundingClientRect();
        if (row.top < list.top || row.bottom > list.bottom) {
            container.scrollTop += row.top - list.top - (list.height - row.height) / 2;
        }
    }
}

async function openChatById(chatId) {
    const context = SillyTavern.getContext();

    if (!chatId) {
        return;
    }

    if (typeof openGroupChat === 'function' && context.groupId) {
        await openGroupChat(context.groupId, chatId);
        return;
    }

    if (typeof openCharacterChat === 'function' && context.characterId !== undefined) {
        await openCharacterChat(chatId);
        return;
    }
}

async function onChatNameChange() {
    const chatId = chatName.value;
    await openChatById(chatId);
}

function onToggleConnectionProfilesClick(event) {
    setConnectionProfilesOpen(!connectionProfiles.classList.contains('visible'), Boolean(event?.isTrusted && !event.detail));
}

function setConnectionProfilesOpen(visible, moveFocus = false) {
    const button = document.getElementById('extensionTopBarToggleConnectionProfiles');
    button.classList.toggle('active', visible);
    connectionProfiles.classList.toggle('visible', visible);
    button.setAttribute('aria-expanded', String(visible));
    if (visible) {
        profilePopper = Popper.createPopper(button, connectionProfiles, {
            placement: 'bottom-start',
            strategy: 'fixed',
            modifiers: [
                { name: 'offset', options: { offset: [0, 6] } },
                { name: 'flip', options: { padding: 8 } },
                { name: 'preventOverflow', options: { padding: 8 } },
            ],
        });
        void onOnlineStatusChange();
    } else {
        profileStatusRevision++;
        profilePopper?.destroy();
        profilePopper = undefined;
    }
    if (moveFocus) {
        const target = !visible ? button : connectionProfilesSelect.disabled
            ? connectionProfiles.querySelector('.chlo-chat-panel-close') : connectionProfilesSelect;
        target.focus({ preventScroll: true });
    }
    savePanelsState();
}

async function onOnlineStatusChange() {
    if (!connectionProfiles.classList.contains('visible')) {
        return;
    }

    const request = ++profileStatusRevision;
    syncProfileOptions();

    const { SlashCommandParser, onlineStatus, mainApi } = SillyTavern.getContext();

    if (onlineStatus === 'no_connection') {
        connectionProfilesStatus.classList.add('offline');
        connectionProfilesStatus.textContent = t`Not connected`;
        syncProfilePosition();
        return;
    }

    async function getCurrentAPI() {
        let currentAPI = mainApi;
        try {
            const commandResult = await SlashCommandParser.commands.api.callback({ quiet: 'true' }, '');
            if (commandResult) {
                currentAPI = commandResult;
            }
        } catch (error) {
            console.error(t`Failed to get current API`, error);
        }
        const fancyNameOption = apiBlock.querySelector(`select:not(#main_api) option[value="${CSS.escape(currentAPI)}"]`) ?? apiBlock.querySelector(`select#main_api option[value="${CSS.escape(currentAPI)}"]`);
        if (fancyNameOption) {
            // Remove text in parentheses or brackets
            return fancyNameOption.textContent.replace(/[[(].*[\])]/, '').trim();
        }
        return currentAPI;
    }

    async function getCurrentModel() {
        let currentModel = onlineStatus;
        try {
            const commandResult = await SlashCommandParser.commands.model.callback({ quiet: 'true' }, '');
            if (commandResult && typeof commandResult === 'string') {
                currentModel = commandResult;
            }
        } catch (error) {
            console.error(t`Failed to get current model`, error);
        }
        const fancyNameOption = apiBlock.querySelector(`option[value="${CSS.escape(currentModel)}"]`);
        if (fancyNameOption) {
            return fancyNameOption.textContent.trim();
        }
        return currentModel;
    }

    const [currentAPI, currentModel] = await Promise.all([getCurrentAPI(), getCurrentModel()]);
    if (request !== profileStatusRevision) return;
    connectionProfilesStatus.classList.remove('offline');
    connectionProfilesStatus.textContent = `${currentAPI} – ${currentModel}`;
    syncProfilePosition();
}

function savePanelsState() {
    if (document.body.classList.contains('chlo-phone')) return;
    localStorage.setItem('topBarPanelsState', JSON.stringify({
        sidebarVisible: document.getElementById('extensionSideBar')?.classList.contains('visible'),
        connectionProfilesVisible: document.getElementById('extensionConnectionProfiles')?.classList.contains('visible'),
    }));
}

function restorePanelsState() {
    if (document.body.classList.contains('chlo-phone')) return;
    let state;
    try {
        state = JSON.parse(localStorage.getItem('topBarPanelsState'));
    } catch {
        return;
    }

    if (!state) {
        return;
    }

    if (state.sidebarVisible) {
        document.getElementById('extensionTopBarToggleSidebar')?.click();
    }

    if (state.connectionProfilesVisible) {
        document.getElementById('extensionTopBarToggleConnectionProfiles')?.click();
    }
}

export function initChatToolbar() {
    if (!sheld || !chat || !apiBlock || topBar.isConnected) return;
    addTopBar();
    addIcons();
    addSideBar();
    addConnectionProfiles();
    setChatName(getCurrentChatId());
    initToolbarPlacement({ bar: topBar, chat, identity, chapter, chatSelect: chatName, trailingActions, syncIdentity, syncProfilePosition });
    chatName.addEventListener('change', onChatNameChange);
    const setChatNameDebounced = debounce(() => setChatName(getCurrentChatId()), debounce_timeout.short);
    eventSource.on(event_types.CHAT_CHANGED, () => setChatName(getCurrentChatId()));
    for (const eventName of [event_types.CHAT_RENAMED, event_types.CHAT_DELETED, event_types.GROUP_CHAT_DELETED]) {
        eventSource.on(eventName, setChatNameDebounced);
    }
    for (const eventName of [event_types.CHARACTER_EDITED, event_types.CHARACTER_RENAMED, event_types.GROUP_UPDATED]) {
        eventSource.on(eventName, syncIdentity);
    }
    eventSource.once(event_types.APP_READY, () => {
        bindConnectionProfilesSelect();
        restorePanelsState();
    });
    eventSource.on(event_types.ONLINE_STATUS_CHANGED, updateStatusDebounced);
}
