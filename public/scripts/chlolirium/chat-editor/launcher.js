import { eventSource, event_types } from '../../events.js';
import { openExtensionPage } from '../extensions/drawer.js';

function messageIndex(element) {
    const value = element?.closest('#chat .mes')?.getAttribute('mesid');
    return value !== undefined && value !== null && /^\d+$/.test(value) ? Number(value) : undefined;
}

function renderedSelection() {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const textBlock = node => (node instanceof Element ? node : node.parentElement)?.closest('#chat .mes_text');
    const start = textBlock(range.startContainer);
    const end = textBlock(range.endContainer);
    const index = messageIndex(start);
    if (!start || start !== end || index === undefined) return null;
    const text = selection.toString();
    return text.trim() ? { index, text, element: start } : null;
}

export function initChatEditor() {
    const action = '#chlo-chat-editor-action, [data-chat-edit-action]';
    const launcher = '#extensions-settings-button > .drawer-toggle, #rn-left-rail [data-rn-key="extensions"], .extraMesButtonsHint';
    let highlighted, captured;
    function clear() {
        highlighted = captured = null;
    }
    eventSource.on(event_types.CHAT_CHANGED, clear);
    document.addEventListener('selectionchange', () => {
        const selection = renderedSelection();
        if (selection) highlighted = selection;
    });
    document.addEventListener('pointerdown', event => {
        // The launcher may get focus before the action is
        // clicked. Keep the last highlight only until an unrelated gesture.
        if (event.target.closest(launcher)) captured = renderedSelection() ?? highlighted;
        else if (event.target.closest(action)) captured = renderedSelection() ?? captured ?? highlighted;
        else clear();
    }, true);
    document.addEventListener('keydown', event => {
        const withinAction = event.target instanceof Element && event.target.closest(launcher + ', ' + action);
        if (event.key === 'Escape' || (event.key.startsWith('Arrow') && !event.shiftKey && !withinAction)) clear();
    }, true);

    document.addEventListener('click', event => {
        const button = event.target.closest(action);
        if (!button) return;
        const index = messageIndex(button);
        let selection = renderedSelection() ?? captured ?? highlighted;
        if (selection && (!selection.element.isConnected || (index !== undefined && index !== selection.index))) selection = null;
        clear();
        const open = showInDrawer => import('./index.js').then(editor => editor.openChatEditor({ index, selection, showInDrawer }));
        const opened = button.id === 'chlo-chat-editor-action' ? openExtensionPage(button, open) : open();
        void opened.catch(error => toastr.error(error.message || 'Couldn’t open the editing agent.'));
    });
}
