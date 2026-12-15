import { t } from '../../i18n.js';
import { SlashCommandParser } from '../../slash-commands/SlashCommandParser.js';
import { box, button, dropdown, field, make } from './controls.js';
import { glyph } from './icons.js';
import { commandLabel } from './menu-button.js';

function getCommands() {
    // Look up commands when opened, including extensions registered after app startup.
    return [...new Set(Object.values(SlashCommandParser.commands))]
        .filter(command => command?.name && !['/', '#', ':', 'parser-flag', 'breakpoint'].includes(command.name))
        .map(command => {
            const { name, aliases = [], namedArgumentList = [], unnamedArgumentList = [] } = command;
            const help = command.description || command.helpString || '';
            const title = String(help).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
            const required = [...namedArgumentList, ...unnamedArgumentList].filter(arg => arg.isRequired);
            return {
                name, title, required, label: commandLabel(name), args: '',
                key: [name, ...aliases, title].join(' ').toLowerCase(),
            };
        });
}

function commandPicker(body, submit) {
    const choices = getCommands();
    const selected = new Set();
    const heading = make('div', 'chlo-qr-line');
    const list = make('div', 'chlo-qr-results');
    const count = make('span', 'chlo-qr-count');
    count.setAttribute('aria-live', 'polite');
    submit.parentElement.prepend(count);
    function sync() {
        const n = selected.size;
        count.textContent = t`${n} selected`;
        submit.textContent = n === 1 ? t`Add 1 item` : t`Add ${n} items`;
        submit.disabled = !n;
        clear.disabled = !n;
    }
    const clear = button(t`Clear selection`, () => {
        selected.clear();
        render();
    }, 'chlo-qr-link');
    heading.append(make('strong', '', t`Matching commands`), clear);
    const search = make('label', 'chlo-settings-search-row');
    const input = box(t`Search commands`, '', render);
    input.type = 'search';
    input.placeholder = t`Find a command`;
    search.append(glyph('cl-icon-search'), input);
    body.append(search, heading, list);
    function render() {
        const query = input.value.toLowerCase().trim().replace(/^\//, '');
        const matches = choices.filter(item => item.key.includes(query));
        const rank = item => {
            if (item.name === query) return 0;
            if (item.name.startsWith(query)) return 1;
            if (item.name.includes(query)) return item.name.includes('-') ? 3 : 2;
            return 4;
        };
        if (query) matches.sort((a, b) => rank(a) - rank(b));
        list.replaceChildren();
        if (!matches.length) list.append(make('p', 'chlo-qr-note', t`No matching commands.`));
        else list.append(make('small', '', t`Button label`));
        let offset = 0;
        function more() {
            const chunk = matches.slice(offset, offset + 40);
            for (const item of chunk) {
                const row = make('div', 'chlo-qr-result');
                const label = make('label');
                const check = make('input');
                check.type = 'checkbox';
                check.checked = selected.has(item);
                check.setAttribute('aria-label', '/' + item.name);
                const text = make('span');
                text.append(item.title || item.label, make('code', '', '/' + item.name));
                label.append(check, text);
                const name = box(t`Label for /${item.name}`, item.label, value => { item.label = value; });
                row.append(label, name);
                if (item.required.length) {
                    const args = box(t`Arguments for /${item.name}`, item.args, value => { item.args = value; });
                    args.placeholder = item.required.map(arg => arg.name ? arg.name + '=' : arg.description || t`Argument`).join(' ');
                    row.append(field(t`Required arguments`, args));
                }
                check.onchange = () => {
                    if (check.checked) selected.add(item);
                    else selected.delete(item);
                    sync();
                };
                list.append(row);
            }
            offset += chunk.length;
            if (offset < matches.length) {
                const next = button(t`Show more`, () => {
                    next.remove();
                    more();
                });
                list.append(next);
            }
        }
        more();
        sync();
    }
    render();
    return () => {
        const missing = [...selected].find(item => item.required.length && !item.args.trim());
        if (missing) {
            input.value = missing.name;
            render();
            list.querySelector('.chlo-qr-field input')?.focus();
            toastr.warning(t`Enter the required arguments for /${missing.name}.`);
            return [];
        }
        return [...selected].map(({ name, args, label, title }) => ({
            label: label.trim() || commandLabel(name), message: ('/' + name + ' ' + args).trimEnd(), title,
        }));
    };
}

export function renderAddItems({ host, footer, draft, sets, cancel, add }) {
    const tabs = make('div', 'chlo-qr-tabs');
    const body = make('div', 'chlo-qr-picker-body');
    const methods = [
        ['text', 'type', t`Text`], ['command', 'terminal', t`Command`],
        ['script', 'file-text', t`Script`], ['submenu', 'layers', t`Submenu`],
    ];
    host.append(make('div', 'chlo-qr-subtitle', draft.data.name || t`New set`), tabs, body);
    const views = new Map();
    function show(key) {
        for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.method === key));
        if (!views.has(key)) {
            const page = make('div', 'chlo-qr-add');
            const actions = make('div', 'chlo-qr-line');
            const submit = button(t`Add item`, () => {
                const rows = collect();
                if (rows.length) add(rows);
            }, 'chlo-settings-button chlo-qr-primary');
            actions.append(button(t`Cancel`, cancel), submit);
            let collect;
            if (key === 'command') {
                collect = commandPicker(page, submit);
            } else {
                const name = box(t`Button label`, '', () => {});
                if (key === 'submenu') {
                    const select = dropdown(sets.map(set => [set.name, set.name]), sets[0]?.name, () => {
                        name.placeholder = select.value;
                    });
                    name.placeholder = select.value;
                    if (!sets.length) {
                        page.append(make('p', 'chlo-qr-note', t`Create another set to link as a submenu.`));
                        submit.disabled = true;
                    }
                    page.append(field(t`Linked set`, select), field(t`Button label`, name));
                    collect = () => [{ label: name.value.trim() || select.value, message: '', contextList: [{ set: select.value, isChained: false }] }];
                } else {
                    const title = key === 'text' ? t`Reply text` : 'STscript';
                    const message = box(title, '', () => {}, true);
                    message.rows = 10;
                    if (key === 'script') message.classList.add('chlo-qr-code');
                    page.append(field(t`Button label`, name), field(title, message));
                    collect = () => {
                        if (!name.value.trim()) { name.focus(); return []; }
                        if (!message.value.trim() || (key === 'script' && !message.value.startsWith('/'))) {
                            if (key === 'script') toastr.warning(t`Start your script with a slash command.`);
                            message.focus();
                            return [];
                        }
                        return [{ label: name.value.trim(), message: message.value }];
                    };
                }
            }
            views.set(key, { page, actions });
        }
        const { page, actions } = views.get(key);
        body.replaceChildren(page);
        footer.replaceChildren(actions);
        host.scrollTop = 0;
    }
    for (const [key, icon, name] of methods) {
        const tab = button(name, () => show(key));
        tab.prepend(glyph('cl-icon-' + icon));
        tab.dataset.method = key;
        tabs.append(tab);
    }
    show('command');
}
