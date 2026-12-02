import { promptManager } from '../../openai.js';
import { confirmPromptSwitch } from './workspace.js';

/** Bind navigation to the drawer's permanent header and keep unsaved blocks intact. */
export function initConfigurationWorkspace() {
    const panel = document.getElementById('left-nav-panel');
    panel.querySelector('#chlo-config-header [aria-label="Close configuration"]').addEventListener('click', async () => {
        if (!await confirmPromptSwitch(promptManager)) return;
        promptManager?.hidePopup();
        promptManager?.clearEditForm();
        document.querySelector('#ai-config-button > .drawer-toggle')?.click();
    });
    let approvedNavigation = false;
    panel.addEventListener('click', async event => {
        const tab = event.target.closest('.openai-tab-button');
        if (!tab || approvedNavigation || !promptManager?.workspaceFormSnapshot) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!await confirmPromptSwitch(promptManager)) return;
        promptManager.hidePopup();
        promptManager.clearEditForm();
        approvedNavigation = true;
        try { tab.click(); } finally { approvedNavigation = false; }
    }, true);
}
