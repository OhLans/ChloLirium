import { LEVELS } from './model.js';
import { uuidv4 } from '../../utils.js';

const builtinId = 'builtin';
const customPrompts = prefs => Array.isArray(prefs.customPrompts) ? prefs.customPrompts : [];
let stockRequest;

export function loadMemoryPrompts() {
    stockRequest ??= fetch('/api/content/story-memory-prompts', { cache: 'no-cache' })
        .then(async response => {
            if (!response.ok) throw new Error('Could not load the Story Memory prompts.');
            return await response.json();
        })
        .catch(error => {
            stockRequest = undefined;
            throw error;
        });
    return stockRequest;
}

function choices(stock, prefs, kind) {
    return [{ ...stock[kind], id: builtinId }, ...customPrompts(prefs).filter(prompt => prompt?.kind === kind
        && prompt.id !== builtinId && typeof prompt.text === 'string' && prompt.text.trim())];
}

function selection(stock, prefs, kind, tier = 0) {
    const prompts = choices(stock, prefs, kind);
    const override = tier && prefs.levelPrompts?.[tier];
    return prompts.find(prompt => prompt.id === override)
        ?? prompts.find(prompt => prompt.id === prefs.promptSelection?.[kind]) ?? prompts[0];
}

export async function resolveMemoryPrompt(kind, prefs, tier) {
    return selection(await loadMemoryPrompts(), prefs, kind, tier).text;
}

export function createPromptEditor(host, stock, getPrefs, savePrefs) {
    const kind = host.dataset.kind;
    const label = kind === 'scene' ? 'Summary prompt' : 'Consolidation prompt';
    const scope = host.querySelector('[name="promptScope"]');
    if (scope) {
        scope.add(new Option('Default for all levels', '0'));
        LEVELS.slice(1).forEach((level, i) => scope.add(new Option(level + ' only', String(i + 1))));
    }
    const tier = () => Number(scope?.value || 0);
    host.append(document.importNode(host.closest('dialog').querySelector('#sm-prompt').content, true));
    const picker = host.querySelector('.chlo-memory-prompt-choice select');
    picker.parentElement.prepend('Preset');
    picker.setAttribute('aria-label', label);
    picker.dataset.promptKind = kind;
    const view = host.querySelector('[data-prompt-action="view"]');
    view.setAttribute('aria-label', 'View or edit ' + label.toLowerCase());
    host.querySelector('[data-prompt-action="new"]').setAttribute('aria-label', 'New ' + label.toLowerCase());
    const editor = host.querySelector('[data-role="prompt-editor"]');
    const heading = editor.querySelector('h3');
    const name = editor.querySelector('input');
    const text = editor.querySelector('textarea');
    const notice = host.querySelector('[data-role="prompt-notice"]');
    let editing;
    let busy = false;
    let saving = false;
    const updateDisabled = () => { host.disabled = busy || saving; };

    function render() {
        const prefs = getPrefs();
        const options = choices(stock, prefs, kind);
        picker.replaceChildren(...options.map(prompt => new Option(prompt.name, prompt.id)));
        if (tier()) picker.prepend(new Option('Use default · ' + selection(stock, prefs, kind).name, ''));
        const id = tier() ? prefs.levelPrompts?.[tier()] : prefs.promptSelection?.[kind];
        picker.value = options.some(prompt => prompt.id === id) ? id : tier() ? '' : builtinId;
        view.textContent = !picker.value || picker.value === builtinId ? 'View' : 'Edit';
    }

    function close(focus = true) {
        editor.hidden = true;
        if (focus) editing?.opener.focus({ preventScroll: true });
        editing = undefined;
    }

    function setSelection(prefs, id, updates = {}, immediate = false) {
        const updated = tier()
            ? { levelPrompts: { ...prefs.levelPrompts, [tier()]: id } }
            : { promptSelection: { ...prefs.promptSelection, [kind]: id } };
        if (updates.customPrompts) {
            const exists = value => value === builtinId || updates.customPrompts.some(prompt => prompt.id === value);
            updated.levelPrompts = Object.fromEntries(Object.entries(updated.levelPrompts ?? prefs.levelPrompts ?? {}).filter(([, value]) => exists(value)));
            if (!updated.promptSelection && !exists(prefs.promptSelection?.arc)) updated.promptSelection = { ...prefs.promptSelection, arc: builtinId };
        }
        const saved = savePrefs({ ...updates, ...updated }, immediate);
        render();
        return saved;
    }

    async function saveCustom(prefs, id, prompts, message) {
        const opener = editing.opener;
        saving = true;
        updateDisabled();
        notice.textContent = 'Saving prompt…';
        try {
            await setSelection(prefs, id, { customPrompts: prompts }, true);
            close(false);
            notice.textContent = message;
        } finally {
            saving = false;
            updateDisabled();
            opener.focus({ preventScroll: true });
        }
    }

    host.addEventListener('change', event => {
        if (event.target !== picker && event.target !== scope) return;
        close(false);
        if (event.target === scope) render();
        else setSelection(getPrefs(), picker.value);
        notice.textContent = '';
    });

    host.addEventListener('click', async event => {
        const opener = event.target.closest('[data-prompt-action]');
        if (!opener) return;
        const action = opener.dataset.promptAction;
        const prefs = getPrefs();
        if (action === 'view' || action === 'new') {
            const prompt = selection(stock, prefs, kind, tier());
            const isNew = action === 'new';
            const isBuiltin = !isNew && (!picker.value || prompt.id === builtinId);
            editing = { opener, id: isNew ? null : isBuiltin ? builtinId : prompt.id };
            heading.textContent = isNew ? 'New prompt' : isBuiltin ? prompt.name : 'Edit prompt';
            name.value = isNew ? '' : prompt.name;
            name.closest('label').hidden = isBuiltin;
            text.value = prompt.text;
            text.readOnly = isBuiltin;
            editor.querySelector('[data-prompt-action="save"]').hidden = isBuiltin;
            editor.querySelector('[data-prompt-action="delete"]').hidden = isNew || isBuiltin;
            notice.textContent = '';
            editor.hidden = false;
            (isBuiltin ? text : name).focus();
            return;
        }
        if (action === 'close') return close();
        if (!editing || editing.id === builtinId) return;
        const { id } = editing;
        const prompts = customPrompts(prefs).filter(prompt => prompt.id !== id);
        if (action === 'delete' && id) {
            await saveCustom(prefs, tier() ? '' : builtinId, prompts, 'Custom prompt removed.');
        } else if (action === 'save') {
            if (!name.value.trim() || !text.value.trim()) {
                notice.textContent = 'Give the prompt a name and instructions.';
                return;
            }
            const prompt = { id: id ?? uuidv4(), kind, name: name.value.trim(), text: text.value };
            await saveCustom(prefs, prompt.id, [...prompts, prompt], 'Prompt saved.');
        }
    });

    return {
        refresh: render,
        reset() {
            if (scope) scope.value = '0';
            close(false);
            notice.textContent = '';
            render();
        },
        setBusy(value) {
            busy = value;
            updateDisabled();
        },
    };
}
