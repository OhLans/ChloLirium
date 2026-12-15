import { getLucideIconChoices } from '../../chlolirium-icons.js';
import { t } from '../../i18n.js';
import { Popup, POPUP_RESULT, POPUP_TYPE } from '../../popup.js';

// Use the same local artwork as the navigation rail. Keep icon values portable
// single tokens, including when a set is exported, copied or used via STscript.
const customIcons = [
    'ai-response-configuration', 'ai-response-formatting', 'api-connection', 'backgrounds',
    'character-management', 'extensions', 'quick-replies', 'regex', 'user-settings', 'world-info',
];

export function glyph(value) {
    const node = document.createElement('span');
    node.setAttribute('aria-hidden', 'true');
    node.className = 'chlo-qr-glyph';
    const name = value?.replace?.(/^cl-(icon|svg)-/, '');
    if (value === 'cl-svg-' + name && customIcons.includes(name)) {
        node.style.setProperty('--qr-art', `url("/scripts/chlolirium/courtyard/assets/icons/${name}.svg")`);
    } else if (value === 'cl-icon-' + name && /^[a-z0-9-]+$/.test(name)) {
        node.style.setProperty('--qr-art', `var(--cl-lucide-${name}, url("/icons/lucide/${name}.svg"))`);
    } else if (/^fa-[\w-]+$/.test(value)) {
        // Pre-existing icons still use ChloLirium's alias map and its legacy fallback.
        node.className = 'fa-solid ' + value;
    }
    return node;
}

export function paintIcon(node, value, empty = '…') {
    node.replaceChildren(value ? glyph(value) : empty);
}

export async function chooseIcon(current) {
    const root = document.createElement('div');
    root.className = 'chlo-qr-picker';
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'text_pole';
    search.autofocus = true;
    search.placeholder = t`Find an icon`;
    search.setAttribute('aria-label', search.placeholder);
    const list = document.createElement('div');
    root.append(search, list);
    let value = '';
    function group(label, entries) {
        const heading = document.createElement('h4');
        heading.textContent = label;
        const grid = document.createElement('div');
        for (const [id, ...keywords] of entries) {
            const option = document.createElement('button');
            option.type = 'button';
            option.title = id.replace(/^cl-(icon|svg)-/, '').replaceAll('-', ' ');
            option.setAttribute('aria-label', option.title);
            option.setAttribute('aria-pressed', String(!!current && (current === id || keywords.includes(current))));
            option.dataset.key = [option.title, id, ...keywords].join(' ');
            option.dataset.result = String(POPUP_RESULT.AFFIRMATIVE);
            option.onclick = () => { value = id; };
            option.append(glyph(id));
            grid.append(option);
        }
        list.append(heading, grid);
    }
    group(t`Custom SVGs`, customIcons.map(name => ['cl-svg-' + name, name === 'character-management' ? 'sparkles' : '']));
    try {
        const choices = await getLucideIconChoices();
        group(t`Lucide`, choices.map(group => [group.at(-1), ...group.slice(0, -1)]));
    } catch {
        toastr.warning(t`Could not load the Lucide catalog.`);
    }
    search.oninput = () => {
        const query = search.value.toLowerCase().trim();
        for (const option of list.querySelectorAll('button')) option.hidden = !option.dataset.key.includes(query);
        for (const title of list.querySelectorAll('h4')) title.hidden = !title.nextElementSibling.querySelector('button:not([hidden])');
        list.scrollTop = 0;
    };
    const dialog = new Popup(root, POPUP_TYPE.TEXT, null, { okButton: t`No icon`, cancelButton: t`Cancel` });
    await dialog.show();
    return dialog.result === POPUP_RESULT.AFFIRMATIVE ? value : null;
}
