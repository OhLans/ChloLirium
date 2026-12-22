import { characters, chat, eventSource, event_types, getCurrentChatId, getFirstDisplayedMessageId, showMoreMessages, this_chid } from '../../../script.js';
import { accountStorage } from '../../util/AccountStorage.js';
import { chatAppearanceChanged } from '../moonlit-echoes/src/services/chat-controls.js';
import { button, element } from './components.js';

// Keep the filename and transcript intact. Suppress the timestamp appended
// to new character chats, but keep the reader's own chapter names.
export function chapterName(name) {
    return name.replace(/ - \d{4}-\d{1,2}-\d{1,2} @\d+h \d+m \d+s \d+ms$/, '') || name;
}

function storageKey() {
    const id = getCurrentChatId();
    return id && 'chlo:reading-ribbon:' + JSON.stringify([characters[this_chid]?.avatar ?? null, id]);
}

export function mountReadingRibbon() {
    const shell = document.getElementById('sheld');
    const thread = document.getElementById('chat');
    const ribbon = element('div', 'atelier-reading-ribbon');
    const menu = element('div', 'atelier-ribbon-tools');
    const trigger = button('Bookmark this passage', () => {
        if (!mark) return save();
        expand(menu.hidden);
    }, 'bookmark');
    let mark;
    function expand(open) {
        menu.hidden = !open;
        trigger.setAttribute('aria-expanded', String(open));
        if (open) menu.firstChild.focus({ preventScroll: true });
    }
    function sync() {
        expand(false);
        const key = storageKey();
        ribbon.hidden = !key || !shell.classList.contains('atelier-ribbon');
        if (ribbon.hidden) return;
        try {
            mark = JSON.parse(accountStorage.getItem(key));
        } catch {
            mark = null;
        }
        if (!Number.isInteger(mark?.id) || !Number.isFinite(mark.offset)) mark = null;
        trigger.title = mark ? 'Bookmark options' : 'Bookmark this passage';
        trigger.setAttribute('aria-label', trigger.title);
        trigger.classList.toggle('saved', !!mark);
    }
    function save() {
        const top = thread.getBoundingClientRect().top;
        const row = Array.from(thread.querySelectorAll(':scope > .mes[mesid]')).find(row => row.getBoundingClientRect().bottom > top + 8);
        if (!row) return;
        const box = row.getBoundingClientRect();
        const id = Number(row.getAttribute('mesid'));
        const offset = Math.max(0, (top - box.top) / Math.max(1, box.height));
        accountStorage.setItem(storageKey(), JSON.stringify({ id, offset, date: chat[id]?.send_date, start: thread.scrollTop <= 4 }));
        sync();
        toastr.success('Reading position saved');
    }
    async function jump() {
        const key = storageKey();
        const { id, offset, date, start } = mark;
        expand(false);
        if (!chat[id] || (date && chat[id].send_date !== date)) {
            toastr.warning('The bookmarked message has changed or was removed.');
            return;
        }
        const first = getFirstDisplayedMessageId();
        if (first > id) await showMoreMessages(first - id);
        if (key !== storageKey() || ribbon.hidden) return;
        if (start && id === 0) {
            thread.scrollTop = 0;
            return;
        }
        const row = thread.querySelector(':scope > .mes[mesid="' + id + '"]');
        if (!row) return;
        row.scrollIntoView({ block: 'start', behavior: 'instant' });
        const box = row.getBoundingClientRect();
        thread.scrollTop += box.top - thread.getBoundingClientRect().top + box.height * Math.min(1, Math.max(0, offset));
    }
    menu.append(button('Go to bookmark', jump), button('Move bookmark here', save), button('Remove bookmark', () => {
        accountStorage.removeItem(storageKey());
        sync();
    }));
    ribbon.append(trigger, menu);
    shell.append(ribbon);
    document.addEventListener('pointerdown', event => {
        if (!menu.hidden && !ribbon.contains(event.target)) expand(false);
    });
    ribbon.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || menu.hidden) return;
        event.stopPropagation();
        expand(false);
        trigger.focus({ preventScroll: true });
    });
    eventSource.on(event_types.CHAT_CHANGED, sync);
    document.addEventListener(chatAppearanceChanged, sync);
    sync();
}
