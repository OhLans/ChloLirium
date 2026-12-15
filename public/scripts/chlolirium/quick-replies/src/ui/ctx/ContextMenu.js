import { t } from '../../../../../i18n.js';
import { glyph } from '../../../icons.js';
import { QuickReply } from '../../QuickReply.js';
import { QuickReplySet } from '../../QuickReplySet.js';
import { MenuHeader } from './MenuHeader.js';
import { MenuItem } from './MenuItem.js';

export class ContextMenu {
    /**@type {MenuItem[]}*/ itemList = [];
    /**@type {Boolean}*/ isActive = false;

    /**@type {HTMLElement}*/ root;
    /**@type {HTMLElement}*/ menu;


    constructor(/**@type {QuickReply | QuickReplySet}*/source) {
        // A set menu is a view of the existing buttons, not a parent reply.
        // Keep its name out of %%parent%% and its set out of the cycle guard.
        const isSet = source instanceof QuickReplySet;
        const root = isSet ? { label: source.presentation?.label || source.name, message: '', contextList: [{ set: source }] } : source;
        this.itemList = this.build(root, null, [], [], isSet).children;
        this.itemList.forEach(item => {
            item.onExpand = () => {
                this.itemList.filter(it => it !== item)
                    .forEach(it => it.collapse());
            };
        });
    }

    /**
     * @param {QuickReply} qr
     * @param {String} chainedMessage
     * @param {QuickReplySet[]} hierarchy
     * @param {String[]} labelHierarchy
     * @param {boolean} isSet
     */
    build(qr, chainedMessage = null, hierarchy = [], labelHierarchy = [], isSet = false) {
        const tree = {
            icon: qr.icon,
            showLabel: qr.showLabel,
            label: qr.label,
            title: qr.title,
            message: (chainedMessage && qr.message ? `${chainedMessage} | ` : '') + qr.message,
            children: [],
        };
        qr.contextList.forEach((cl) => {
            if (!cl.set) return;
            if (!hierarchy.includes(cl.set)) {
                const nextHierarchy = isSet ? hierarchy : [...hierarchy, cl.set];
                const nextLabelHierarchy = isSet ? labelHierarchy : [...labelHierarchy, tree.label];
                tree.children.push(new MenuHeader(isSet ? tree.label : cl.set.name));

                // If the Quick Reply's own set is added as a context menu,
                // show only the sub-QRs that are Invisible but have an icon
                // intent: allow a QR set to be assigned to one of its own QR buttons for a "burger" menu
                // with "UI" QRs either in the bar or in the menu, and "library function" QRs still hidden.
                // - QRs already visible on the bar are filtered out,
                // - hidden QRs without an icon are filtered out,
                // - hidden QRs **with an icon** are shown in the menu
                // so everybody is happy
                const qrsOwnSetAddedAsContextMenu = cl.set.qrList.includes(qr);
                const visible = (subQr) => {
                    return qrsOwnSetAddedAsContextMenu
                        ? subQr.isHidden && !!subQr.icon  // yes .isHidden gets inverted here
                        : !subQr.isHidden;
                };

                cl.set.qrList.filter(visible).forEach(subQr => {
                    const subTree = this.build(subQr, cl.isChained ? tree.message : null, nextHierarchy, nextLabelHierarchy);
                    const item = new MenuItem(
                        subTree.icon,
                        subTree.showLabel,
                        subTree.label,
                        subTree.title,
                        subTree.message,
                        (evt) => {
                            evt.stopPropagation();
                            if (isSet) return subQr.execute();
                            const finalQr = Object.assign(new QuickReply(), subQr);
                            finalQr.message = subTree.message.replace(/%%parent(-\d+)?%%/g, (_, index) => {
                                return nextLabelHierarchy.slice(parseInt(index ?? '-1'))[0];
                            });
                            return cl.set.execute(finalQr);
                        },
                        subTree.children,
                    );
                    item.owner = cl.set;
                    item.reply = subQr;
                    tree.children.push(item);
                });
            }
        });
        return tree;
    }

    render() {
        if (!this.root) {
            const blocker = document.createElement('div'); {
                this.root = blocker;
                blocker.classList.add('ctx-blocker');
                blocker.addEventListener('click', () => this.hide());
                const menu = document.createElement('ul'); {
                    this.menu = menu;
                    menu.classList.add('list-group');
                    menu.classList.add('ctx-menu');
                    this.itemList.forEach(it => menu.append(it.render()));
                    blocker.append(menu);
                }
            }
        }
        return this.root;
    }


    // Menus opened by a button use a single stack so nested sets also fit on a phone.
    showAt(anchor, current = null, onRun = null) {
        const root = document.createElement('div');
        this.root = root;
        this.isActive = true;
        root.className = 'ctx-blocker chlo-qr-overlay';
        const menu = document.createElement('div');
        menu.className = 'chlo-qr-dropdown';
        menu.setAttribute('role', 'menu');
        menu.tabIndex = -1;
        root.append(menu);
        const close = () => {
            this.hide();
            anchor.setAttribute('aria-expanded', 'false');
            anchor.focus({ preventScroll: true });
        };
        for (const event of ['touchstart', 'mousedown']) root.addEventListener(event, e => e.stopPropagation());
        root.onclick = event => {
            if (event.target === root) close();
        };
        const position = () => {
            const rect = anchor.getBoundingClientRect();
            const space = Math.max(rect.top, window.innerHeight - rect.bottom);
            menu.style.maxHeight = Math.max(100, space - 16) + 'px';
            const above = rect.top >= menu.offsetHeight + 10 || rect.top >= window.innerHeight - rect.bottom;
            const y = above ? rect.top - menu.offsetHeight - 6 : rect.bottom + 6;
            menu.style.top = Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 4)) + 'px';
            menu.style.left = Math.max(4, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 4)) + 'px';
        };
        const stack = [this.itemList];
        const back = () => {
            stack.pop();
            draw();
        };
        function draw() {
            menu.replaceChildren();
            const control = (parent, text, callback) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.setAttribute('role', 'menuitem');
                button.setAttribute('aria-label', text);
                button.onclick = callback;
                parent.append(button);
                return button;
            };
            if (stack.length > 1) {
                const previous = control(menu, t`Back`, back);
                previous.append(glyph('cl-icon-arrow-left'), t`Back`);
            }
            for (const item of stack.at(-1)) {
                if (item instanceof MenuHeader) {
                    const heading = document.createElement('strong');
                    heading.textContent = item.label;
                    menu.append(heading);
                    continue;
                }
                const row = document.createElement('div');
                menu.append(row);
                const sub = item.childList.length > 0;
                const enter = () => {
                    stack.push(item.childList);
                    draw();
                };
                const run = async event => {
                    close();
                    await item.callback(event);
                    onRun?.(item.owner, item.reply);
                };
                const text = item.label || item.title || item.value || '…';
                const button = control(row, text, sub && !item.value ? enter : run);
                button.disabled = !sub && !item.value;
                button.title = item.title || text;
                if (item.icon) button.append(glyph(item.icon));
                if (!item.icon || item.showLabel) button.append(text);
                if (current === item.reply) {
                    button.setAttribute('aria-current', 'true');
                    button.append(glyph('cl-icon-check'));
                }
                if (sub) {
                    const arrow = item.value ? control(row, t`Open ${text}`, enter) : button;
                    arrow.setAttribute('aria-haspopup', 'menu');
                    arrow.append(glyph('cl-icon-chevron-right'));
                }
            }
            position();
            menu.scrollTop = 0;
            (menu.querySelector('[aria-current]') ?? menu.querySelector('button:enabled') ?? menu).focus({ preventScroll: true });
        }
        root.onkeydown = event => {
            const keys = ['ArrowUp', 'ArrowDown', 'Home', 'End', 'Escape', 'ArrowLeft', 'Tab'];
            if (!keys.includes(event.key)) return;
            event.stopPropagation();
            event.preventDefault();
            if (event.key === 'Tab') return close();
            if (event.key === 'Escape' || event.key === 'ArrowLeft') return stack.length > 1 ? back() : close();
            const items = [...menu.querySelectorAll('button:enabled')];
            const index = items.indexOf(document.activeElement);
            const next = index + (event.key === 'ArrowDown' ? 1 : -1);
            items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (next + items.length) % items.length]?.focus();
        };
        anchor.setAttribute('aria-expanded', 'true');
        document.body.append(root);
        draw();
    }

    show({ clientX, clientY }) {
        if (this.isActive) return;
        this.isActive = true;
        this.render();
        this.menu.style.bottom = `${window.innerHeight - clientY}px`;
        this.menu.style.left = `${clientX}px`;
        document.body.append(this.root);
    }
    hide() {
        if (this.root) {
            this.root.remove();
        }
        this.isActive = false;
    }
    toggle(/**@type {PointerEvent}*/evt) {
        if (this.isActive) {
            this.hide();
        } else {
            this.show(evt);
        }
    }
}
