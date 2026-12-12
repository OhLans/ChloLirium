import { isGenerating } from '../../../script.js';
import { getContext } from '../../extensions.js';
import { openExtensionPage, showExtensionTool } from '../extensions/drawer.js';
import { actionGroups, otherShortcuts, primaryShortcuts } from './actions.js';
import { initGuidedAutomation } from './automation.js';
import { getGuidedSettings } from './settings-state.js';

const settingsTitle = 'Settings';
let view;
let shortcuts;
let activePanel;
let actionRunning = false;

function actionButton(action, shortcut = false) {
    const [label, icon, key, run] = action;
    const button = document.createElement('button');
    button.type = 'button';
    button.title = label;
    button.className = 'chlo-settings-button';
    if (shortcut) {
        button.setAttribute('aria-label', label);
        button.dataset.shortcut = key;
    }
    const glyph = document.createElement('i');
    glyph.className = `fa-solid fa-${icon}`;
    glyph.setAttribute('aria-hidden', 'true');
    button.append(glyph);
    if (!shortcut) button.append(document.createTextNode(label));
    button.addEventListener('click', async () => {
        if (actionRunning || isGenerating()) {
            toastr.info('Wait for the current generation to finish.');
            return;
        }
        const { chatId, groupId, characterId } = getContext();
        if (!chatId || (!groupId && characterId == null)) {
            toastr.info('Open a chat to use Guided Generations.');
            return;
        }
        view?.close();
        actionRunning = true;
        try {
            await run();
        } catch (error) {
            toastr.error(error.message || 'The Guided Generations action failed.');
        } finally {
            actionRunning = false;
        }
    });
    return button;
}

function refreshShortcuts() {
    const settings = getGuidedSettings();
    for (const button of shortcuts.children) {
        button.hidden = !settings[button.dataset.shortcut];
    }
    shortcuts.hidden = !settings.integrateQrBar || !shortcuts.querySelector('button:not([hidden])');
}

async function mountView() {
    const response = await fetch(new URL('./view.html', import.meta.url));
    if (!response.ok) throw new Error('Could not load Guided Generations.');
    document.body.insertAdjacentHTML('beforeend', await response.text());
    view = document.getElementById('chlo-guided-generations');
    view.querySelector('[data-gg-close]').addEventListener('click', () => view.close());
    const tabs = view.querySelector('nav');
    const content = view.querySelector('.chlo-gg-content');
    let settingsMount;

    for (const { title, actions } of [...actionGroups, { title: settingsTitle }]) {
        const tab = document.createElement('button');
        const panel = document.createElement('section');
        tab.type = 'button';
        tab.className = 'chlo-settings-button';
        tab.textContent = title;
        tab.dataset.panel = title;
        tab.setAttribute('aria-pressed', 'false');
        panel.hidden = true;
        panel.setAttribute('aria-label', title);
        if (actions) {
            panel.className = 'chlo-gg-actions';
            panel.append(...actions.map(action => actionButton(action)));
        } else {
            panel.className = 'chlo-gg-settings';
        }
        tab.addEventListener('click', () => {
            if (activePanel === panel) return;
            if (activePanel) activePanel.hidden = true;
            tabs.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
            tab.setAttribute('aria-pressed', 'true');
            activePanel = panel;
            panel.hidden = false;
            content.scrollTop = 0;
            if (!actions && !settingsMount) {
                settingsMount = import('./settings.js').then(module => module.mountSettings(panel, refreshShortcuts))
                    .catch(error => {
                        settingsMount = null;
                        toastr.error(error.message || 'Could not load Guided Generations settings.');
                    });
            }
        });
        tabs.append(tab);
        content.append(panel);
    }
}

let viewMount;
async function openGuidedGenerations(panel, showInDrawer) {
    viewMount ??= mountView().catch(error => {
        viewMount = null;
        throw error;
    });
    await viewMount;
    if (!showExtensionTool(view, showInDrawer)) return;
    const tab = [...view.querySelectorAll('nav button')].find(button => button.dataset.panel === panel);
    tab?.click();
    tab?.focus();
}

export function initGuidedGenerations() {
    getGuidedSettings();
    initGuidedAutomation();
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = new URL('./style.css', import.meta.url);
    document.head.append(stylesheet);
    shortcuts = document.createElement('div');
    shortcuts.className = 'chlo-gg-shortcuts';
    shortcuts.setAttribute('aria-label', 'Guided Generations shortcuts');
    shortcuts.setAttribute('role', 'group');
    shortcuts.append(...[...primaryShortcuts, ...otherShortcuts].map(action => actionButton(action, true)));
    document.getElementById('chlo-composer-shortcuts').append(shortcuts);
    refreshShortcuts();

    document.getElementById('chlo-guided-generations-action')?.addEventListener('click', () => {
        void openGuidedGenerations('Generation').catch(error => toastr.error(error.message));
    });
    document.getElementById('chlo-guided-generations-settings')?.addEventListener('click', event => {
        void openExtensionPage(event.currentTarget, show => openGuidedGenerations(settingsTitle, show))
            .catch(error => toastr.error(error.message));
    });
}
