import { bindComposerMenu, getContext } from '../../extensions.js';
import { eventSource, event_types } from '../../events.js';
import { composerMenus } from './actions.js';
import { guideEntries, isActiveGuide } from './scripts/persistentGuides/entries.js';

function mountMenu({ id, title, groups, setting }, actionButton) {
    const button = document.createElement('button');
    const menu = document.createElement('div');
    menu.id = 'chlo-gg-' + id + '-menu';
    menu.className = 'options-content chlo-gg-menu';
    menu.setAttribute('role', 'group');
    menu.setAttribute('aria-label', title);
    menu.style.display = 'none';
    for (const actions of groups) {
        const section = document.createElement('div');
        section.append(...actions.map(action => actionButton(action)));
        menu.append(section);
    }

    button.type = 'button';
    button.id = 'chlo-gg-' + id + '-button';
    button.className = 'chlo-gg-trigger';
    button.hidden = true;
    button.title = title;
    button.setAttribute('aria-label', title);
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', menu.id);
    document.getElementById('leftSendForm').append(button);
    document.body.append(menu);

    const close = bindComposerMenu($(button), $(menu), {
        modifiers: [
            { name: 'offset', options: { offset: [0, 6] } },
            { name: 'preventOverflow', options: { padding: 8 } },
        ],
    });
    button.addEventListener('click', () => {
        if (button.getAttribute('aria-expanded') === 'true') menu.scrollTop = 0;
    });
    menu.addEventListener('keydown', event => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const actions = [...menu.querySelectorAll('button')];
        const move = event.key === 'ArrowDown' ? 1 : -1;
        const next = (actions.indexOf(event.target) + move + actions.length) % actions.length;
        actions[event.key === 'Home' ? 0 : event.key === 'End' ? actions.length - 1 : next].focus();
    });
    return { id, title, button, setting, close };
}

export function initComposerMenus(actionButton) {
    const menus = composerMenus.map(config => mountMenu(config, actionButton));
    const { button, title } = menus.find(menu => menu.id === 'guides');
    const count = document.createElement('span');
    count.className = 'chlo-gg-count';
    count.setAttribute('aria-hidden', 'true');
    button.append(count);

    function refreshCount() {
        if (button.hidden || count.hidden) {
            button.title = title;
            button.removeAttribute('aria-description');
            return;
        }
        const total = guideEntries(getContext().chatMetadata).filter(([, entry]) => isActiveGuide(entry)).length;
        const description = total + (total === 1 ? ' active guide' : ' active guides');
        count.textContent = String(total);
        count.classList.toggle('has-guides', total > 0);
        button.title = title + ' · ' + description;
        button.setAttribute('aria-description', description);
    }

    eventSource.on(event_types.SCRIPT_INJECTIONS_CHANGED, refreshCount);
    eventSource.on(event_types.CHAT_CHANGED, () => {
        for (const menu of menus) menu.close();
        refreshCount();
    });
    return settings => {
        for (const menu of menus) {
            menu.button.hidden = !settings[menu.setting];
            if (menu.button.hidden) menu.close();
        }
        count.hidden = !settings.showGuideCount;
        refreshCount();
    };
}
