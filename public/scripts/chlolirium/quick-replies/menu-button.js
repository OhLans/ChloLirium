import { chatAppearanceChanged, chatStyleClasses, getChatDisplaySelect } from '../moonlit-echoes/src/services/chat-controls.js';
import { glyph } from './icons.js';
import { ContextMenu } from './src/ui/ctx/ContextMenu.js';

const lastChoice = new WeakMap();
const styles = ['moonlit-flat', 'moonlit-bubble', 'moonlit-document', ...chatStyleClasses.slice(3)];
function styleOf(reply) {
    return reply.message?.startsWith('/') ? styles.indexOf(reply.message.trim().slice(1)) : -1;
}

export function commandLabel(name) {
    const index = styles.indexOf(name);
    const label = index < 0 ? name : name.replace(/^moonlit-|style$/g, '');
    return label.charAt(0).toUpperCase() + label.slice(1);
}

function selected(set, visible) {
    const last = lastChoice.get(set);
    if (visible.includes(last) && styleOf(last) < 0) return last;
    const style = getChatDisplaySelect()?.value;
    if (style === undefined || set.disableSend) return null;
    return visible.find(reply => styleOf(reply) === Number(style));
}

// The select is also changed by themes, settings and commands typed into the composer.
document.addEventListener(chatAppearanceChanged, () => {
    for (const button of document.querySelectorAll('.chlo-qr-trigger')) button.refreshSelection();
});

export function renderMenuButton(set) {
    const options = set.presentation;
    const visible = set.qrList.filter(reply => !reply.isHidden);
    if (!visible.length) return;
    const split = options.layout === 'split';
    const root = document.createElement('div');
    root.className = 'qr--button chlo-qr-trigger';
    const action = document.createElement('button');
    action.type = 'button';
    const expand = split ? document.createElement('button') : action;
    expand.type = 'button';
    expand.setAttribute('aria-haspopup', 'menu');
    const label = document.createElement('span');
    label.className = 'qr--button-label';
    if (options.icon) action.append(glyph(options.icon));
    const name = options.label || set.name;
    action.append(label);
    root.append(action);
    if (split) {
        root.append(expand);
        expand.setAttribute('aria-label', name);
    }
    expand.append(glyph('cl-icon-chevron-down'));
    const primary = () => visible.find(item => item.id === options.primary) ?? visible[0];
    const current = () => options.showActive ? selected(set, visible) : null;
    root.refreshSelection = () => {
        const choice = current() ?? (split ? primary() : null);
        const text = choice?.label || name;
        action.title = choice?.title || text;
        action.setAttribute('aria-label', text);
        label.textContent = text;
        label.hidden = !!options.icon && !options.showLabel;
    };
    root.refreshSelection();
    function open() {
        const menu = new ContextMenu(set);
        menu.showAt(expand, current(), (owner, reply) => {
            if (owner === set) {
                lastChoice.set(set, reply);
                root.refreshSelection();
            }
        });
    }
    expand.onclick = open;
    if (split) {
        action.onclick = () => {
            const reply = current() ?? primary();
            if (!reply.message && reply.hasContext) new ContextMenu(reply).showAt(action);
            else reply.execute();
        };
    }
    root.oncontextmenu = event => {
        event.preventDefault();
        open();
    };
    return root;
}
