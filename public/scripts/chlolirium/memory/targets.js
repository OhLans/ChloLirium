import { getStringHash } from '../../../shared/string-hash.js';
import { chat } from '../../../script.js';
import { node } from './controls.js';

const composer = () => document.getElementById('send_textarea');
const excerpt = el => (el?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 350);

function targetFor(el) {
    if (el === composer()) {
        const { value, selectionStart: start, selectionEnd: end } = el;
        if (!value.trim()) return null;
        return { kind: 'writing', label: start === end ? 'Composer' : 'Selected text',
            start: start === end ? 0 : start, end: start === end ? value.length : end, digest: getStringHash(value) };
    }
    const message = el.closest('#chat .mes[mesid]');
    if (message) {
        const index = Number(message.getAttribute('mesid'));
        if (chat[index]?.is_system || !chat[index]?.mes) return null;
        return { kind: 'message', index, label: 'Message #' + index, digest: getStringHash(chat[index].mes) };
    }
    const entry = el.closest('.world_entry[uid], [data-damon-entry], #chlo-workspace [data-entry]');
    if (entry) {
        const uid = entry.dataset.damonEntry ?? entry.dataset.entry ?? entry.getAttribute('uid');
        const book = entry.dataset.damonBook ?? entry.querySelector('[data-current-world]')?.dataset.currentWorld;
        return { kind: 'book', book, uid, label: (book || 'Story Memory') + ' · #' + uid };
    }
    const prompt = el.closest('[data-pm-identifier], [data-prompt-id]');
    if (prompt) return { kind: 'preset', id: prompt.dataset.pmIdentifier ?? prompt.dataset.promptId, label: 'Preset · ' + excerpt(prompt).slice(0, 60) };
    const tracker = el.closest('#chlo-tracker [data-part=story]');
    if (tracker) {
        const record = el.closest('li, tr, p, [data-damon-record], [data-section]') ?? el;
        return { kind: 'tracker', section: record.closest('[data-section]')?.dataset.section, label: 'Tracker · ' + excerpt(record) };
    }
    const setting = el.closest('label, input, select, [data-setting], .range-block');
    if (!setting || !setting.closest('#user-settings-block,#chlo-workspace,#WorldInfo,#left-nav-panel,#rm_extensions_block')) return;
    const field = setting.matches('input,select') ? setting : setting.querySelector('input,select,textarea');
    if (field && /password|secret|key|token_key|proxy|url|endpoint/i.test([field.type, field.id, field.name].join(' '))) return;
    const label = field?.getAttribute('aria-label') || field?.title || excerpt(field?.labels?.[0] ?? setting).slice(0, 90) || field?.id;
    if (label) return { kind: 'setting', label, id: field?.id || field?.name, memory: !!setting.closest('#chlo-workspace') };
}

export function selectedText(target) {
    const value = composer().value;
    if (getStringHash(value) !== target.digest) throw new Error('The composer changed. Select the text again.');
    return value.slice(target.start, target.end);
}

export function replaceSelection(target, text) {
    selectedText(target);
    const input = composer();
    input.setRangeText(text, target.start, target.end, 'select');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
}

export function bindTargets(host, open) {
    const menu = node('button', '☾  Ask Damon', 'menu_button');
    menu.id = 'damon-target';
    menu.type = 'button';
    menu.hidden = true;
    document.body.append(menu);
    const dismiss = () => { menu.hidden = true; };
    document.addEventListener('contextmenu', event => {
        dismiss();
        if (event.shiftKey || event.defaultPrevented || host.contains(event.target)) return;
        const target = targetFor(event.target);
        if (!target) return;
        event.preventDefault();
        event.stopPropagation();
        menu.hidden = false;
        menu.style.left = Math.max(4, Math.min(event.clientX, innerWidth - menu.offsetWidth - 8)) + 'px';
        menu.style.top = Math.max(4, Math.min(event.clientY, innerHeight - menu.offsetHeight - 8)) + 'px';
        menu.onclick = () => { dismiss(); open(target); };
        menu.focus({ preventScroll: true });
    }, true);
    document.addEventListener('pointerdown', event => { if (!menu.contains(event.target)) dismiss(); }, true);
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') dismiss();
        if (event.altKey && event.key.toLowerCase() === 'd' && !event.ctrlKey && !event.isComposing) {
            const target = targetFor(event.target);
            if (target) { event.preventDefault(); open(target); }
        }
    });
    window.addEventListener('blur', dismiss);
    return dismiss;
}
