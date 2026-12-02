import { oai_settings } from '../../openai.js';

let controls = [];

function wireTools(header, button, panel, actions) {
    const setOpen = open => {
        panel.hidden = !open;
        button.setAttribute('aria-expanded', String(open));
    };
    button.addEventListener('click', () => setOpen(panel.hidden));
    header.addEventListener('keydown', event => {
        // Native buttons already click on Enter.
        if (event.key === 'Enter' && event.target instanceof HTMLButtonElement) event.stopPropagation();
        if (event.key !== 'Escape' || panel.hidden) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        button.focus();
    });
    document.addEventListener('click', event => {
        if (!panel.hidden && !header.contains(event.target)) setOpen(false);
    });
    actions.addEventListener('click', () => {
        const restoreFocus = panel.contains(document.activeElement);
        setOpen(false);
        // Leave focus in any dialog opened by the native handler.
        if (restoreFocus) button.focus();
    });
}

/** Move the real native controls, retaining IDs and every existing handler. */
export function initPresetActions() {
    const header = document.getElementById('chlo-preset-library-header');
    const editor = document.getElementById('chlo-preset-editor-header');
    wireTools(header, header.querySelector('.chlo-tools-button'), header.querySelector('#chlo-preset-library-tools'), header.querySelector('#chlo-preset-library-actions'));
    wireTools(editor, editor.querySelector('.chlo-prompt-tools-button'), editor.querySelector('#chlo-prompt-tools-panel'), editor.querySelector('#chlo-preset-editor-actions'));
    // Only toolbar actions and the layout switch have two presentation slots.
    // The full edit, parameter and provider forms stay in their views.
    const toolbar = document.getElementById('chlo-native-preset-toolbar');
    controls = Array.from(toolbar.querySelectorAll('[data-compact-slot]'), node => {
        const anchor = document.createComment('classic toolbar slot');
        node.before(anchor);
        return { node, anchor, target: document.getElementById(node.dataset.compactSlot) };
    });
}

export function mountPresetActions(active) {
    for (const { node, anchor, target } of controls) {
        if (active) target.append(node);
        else if (anchor.nextSibling !== node) anchor.after(node);
    }
    updatePresetActions();
}

export function updatePresetActions() {
    const name = oai_settings.preset_settings_openai || 'No preset selected';
    const title = document.getElementById('chlo-preset-editor-title');
    title.textContent = name;
    title.title = name;
    document.getElementById('chlo-preset-current').textContent = `Active: ${name}`;
}
