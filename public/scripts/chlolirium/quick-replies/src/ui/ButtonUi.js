import { animation_duration } from '../../../../../script.js';
import { dragElement } from '../../../../RossAscends-mods.js';
import { loadMovingUIState } from '../../../../power-user.js';
import { t } from '../../../../i18n.js';
import { QuickReplySettings } from '../QuickReplySettings.js';

export class ButtonUi {
    /** @type {QuickReplySettings} */ settings;

    /**@type {HTMLElement}*/ dom;
    /**@type {HTMLElement}*/ popoutDom;


    constructor(/**@type {QuickReplySettings}*/settings) {
        this.settings = settings;
        this.shortcuts = document.getElementById('chlo-composer-shortcuts');
        this.barToggle = document.getElementById('qr_toggle_button');
        this.barToggle?.addEventListener('click', () => {
            this.settings.setBarCollapsed(!this.settings.isBarCollapsed);
            this.syncBarToggle();
        });
        // Other shortcut groups and individual replies can change without a QR settings save.
        new MutationObserver(() => this.syncBarToggle()).observe(this.shortcuts, {
            childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'],
        });
    }

    syncBarToggle() {
        if (!this.barToggle) return;
        const collapsed = this.settings.isBarCollapsed;
        const hasExtras = this.shortcuts.querySelector(':scope > :not(#qr--bar, [hidden])');
        const label = hasExtras
            ? (collapsed ? t`Show composer shortcuts` : t`Hide composer shortcuts`)
            : (collapsed ? t`Show Quick Reply buttons` : t`Hide Quick Reply buttons`);
        this.barToggle.hidden = !hasExtras && !this.dom?.querySelector('.qr--button');
        this.barToggle.title = label;
        this.barToggle.setAttribute('aria-label', label);
        this.barToggle.setAttribute('aria-expanded', String(!collapsed));
        this.barToggle.firstElementChild?.classList.toggle('fa-chevron-up', collapsed);
        this.barToggle.firstElementChild?.classList.toggle('fa-chevron-down', !collapsed);
        const hidden = collapsed || this.barToggle.hidden;
        if (this.shortcuts.hidden !== hidden) this.shortcuts.hidden = hidden;
    }

    render() {
        if (this.settings.isPopout) {
            return this.renderPopout();
        }
        return this.renderBar();
    }
    unrender() {
        this.dom?.remove();
        this.dom = null;
        this.popoutDom?.remove();
        this.popoutDom = null;
    }

    show() {
        if (!this.settings.isEnabled) {
            this.syncBarToggle();
            return;
        }
        if (this.settings.isPopout) {
            document.body.append(this.render());
            loadMovingUIState();
            $(this.render()).fadeIn(animation_duration);
            dragElement($(this.render()));
        } else {
            // Keep tab order in sync with the row when rebuilding the reply bar.
            const next = this.shortcuts.querySelector(':scope > :not([data-before-replies])');
            this.shortcuts.insertBefore(this.render(), next);
        }
        this.syncBarToggle();
    }
    hide() {
        this.unrender();
    }
    refresh() {
        this.hide();
        this.show();
    }


    renderBar() {
        if (!this.dom) {
            let buttonHolder;
            const root = document.createElement('div'); {
                this.dom = root;
                buttonHolder = root;
                root.id = 'qr--bar';
                root.classList.add('flex-container');
                root.classList.add('flexGap5');
                if (this.settings.showPopoutButton) {
                    root.classList.add('popoutVisible');
                    const popout = document.createElement('div'); {
                        popout.id = 'qr--popoutTrigger';
                        popout.classList.add('menu_button');
                        popout.classList.add('fa-solid');
                        popout.classList.add('fa-window-restore');
                        popout.addEventListener('click', () => {
                            this.settings.isPopout = true;
                            this.refresh();
                            this.settings.save();
                        });
                        root.append(popout);
                    }
                }
                if (this.settings.isCombined) {
                    const buttons = document.createElement('div'); {
                        buttonHolder = buttons;
                        buttons.classList.add('qr--buttons');
                        root.append(buttons);
                    }
                }
                [...this.settings.config.setList, ...(this.settings.chatConfig?.setList ?? []), ...(this.settings.charConfig?.setList ?? [])]
                    .filter(link => link.isVisible)
                    .forEach(link => buttonHolder.append(link.set.render()))
                ;
            }
        }
        return this.dom;
    }


    renderPopout() {
        if (!this.popoutDom) {
            let buttonHolder;
            const root = document.createElement('div'); {
                this.popoutDom = root;
                root.id = 'qr--popout';
                root.classList.add('qr--popout');
                root.classList.add('draggable');
                const head = document.createElement('div'); {
                    head.classList.add('qr--header');
                    root.append(head);
                    const controls = document.createElement('div'); {
                        controls.classList.add('qr--controls');
                        controls.classList.add('panelControlBar');
                        controls.classList.add('flex-container');
                        const drag = document.createElement('div'); {
                            drag.id = 'qr--popoutheader';
                            drag.classList.add('fa-solid');
                            drag.classList.add('fa-grip');
                            drag.classList.add('drag-grabber');
                            drag.classList.add('hoverglow');
                            controls.append(drag);
                        }
                        const close = document.createElement('div'); {
                            close.classList.add('qr--close');
                            close.classList.add('fa-solid');
                            close.classList.add('fa-circle-xmark');
                            close.classList.add('hoverglow');
                            close.addEventListener('click', () => {
                                this.settings.isPopout = false;
                                this.refresh();
                                this.settings.save();
                            });
                            controls.append(close);
                        }
                        head.append(controls);
                    }
                }
                const body = document.createElement('div'); {
                    buttonHolder = body;
                    body.classList.add('qr--body');
                    if (this.settings.isCombined) {
                        const buttons = document.createElement('div'); {
                            buttonHolder = buttons;
                            buttons.classList.add('qr--buttons');
                            body.append(buttons);
                        }
                    }
                    [...this.settings.config.setList, ...(this.settings.chatConfig?.setList ?? []), ...(this.settings.charConfig?.setList ?? [])]
                        .filter(link => link.isVisible)
                        .forEach(link => buttonHolder.append(link.set.render()))
                    ;
                    root.append(body);
                }
            }
        }
        return this.popoutDom;
    }
}
