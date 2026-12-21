import { main_api } from '../../../../script.js';
import { promptManager } from '../../../openai.js';
import { mountParameterWorkspace, resetParameterWorkspace } from '../../presets/parameters.js';
import { mountPresetActions } from '../../presets/actions.js';

/** Navigate the permanent views; changing a preset or provider never moves an editor control. */
export class OpenAITabManager {
    constructor() {
        this.panel = document.getElementById('left-nav-panel');
        this.buttons = Array.from(this.panel.querySelectorAll('.openai-tab-button'));
        this.panes = new Map(this.buttons.map(button => [button.dataset.view, document.getElementById(button.getAttribute('aria-controls'))]));
        this.panel.querySelector('.openai-tab-buttons').addEventListener('click', event => {
            const button = event.target.closest('button[data-view]');
            if (button) this.switchTab(button.dataset.view);
        });
        let wasOpen = this.panel.classList.contains('openDrawer');
        new MutationObserver(() => {
            const open = this.panel.classList.contains('openDrawer');
            if (open && !wasOpen && this.isTabsCreated && !this.popup.classList.contains('openDrawer')) {
                // Tapping the exposed chat closes both drawer classes, but the
                // inline form still owns its draft until explicitly closed.
                if (document.body.classList.contains('chlo-phone') && this.activeTab === 'prompts' && promptManager?.workspaceFormSnapshot) {
                    this.popup.classList.replace('closedDrawer', 'openDrawer');
                } else {
                    this.switchTab('presets');
                }
            }
            wasOpen = open;
        }).observe(this.panel, { attributes: true, attributeFilter: ['class'] });
        this.popup = document.getElementById('completion_prompt_manager_popup');
    }

    // Existing debugging clients can use manager.tabManager.switchTab(...).
    get tabManager() { return this; }

    setEnabled(enabled) {
        this.enabled = Boolean(enabled);
        this.refreshTabs();
    }

    refreshTabs() {
        const active = this.enabled && main_api === 'openai';
        if (this.isTabsCreated === active) return;
        this.isTabsCreated = active;
        const editing = this.popup.classList.contains('openDrawer');
        // A classic editor may be in the browser's top layer. Release it before changing presentation.
        if (this.popup.hasAttribute('popover')) this.popup.removeAttribute('popover');
        this.panel.classList.toggle('chlo-preset-panel', active);
        this.popup.querySelector('.chlo-inline-prompt-options').open = !active;
        mountPresetActions(active);
        mountParameterWorkspace(active ? this.panes.get('parameters') : null);
        if (active) {
            this.switchTab(editing ? 'prompts' : 'presets');
        } else {
            this.activeTab = undefined;
            delete this.panel.dataset.presetView;
            if (editing && this.popup.showPopover) {
                this.popup.setAttribute('popover', 'manual');
                this.popup.showPopover();
            }
        }
        promptManager?.render(false);
    }

    switchTab(view) {
        if (!this.isTabsCreated || !this.panes.has(view)) return;
        this.activeTab = view;
        this.panel.dataset.presetView = view;
        for (const button of this.buttons) {
            const current = button.dataset.view === view;
            button.classList.toggle('active', current);
            button.setAttribute('aria-pressed', String(current));
            this.panes.get(button.dataset.view).classList.toggle('active', current);
        }
        if (view === 'parameters') resetParameterWorkspace();
        this.panel.querySelector('.scrollableInner').scrollTop = 0;
    }
}
