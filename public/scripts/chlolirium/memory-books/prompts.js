import { uuidv4 } from '../../utils.js';

const builtinId = 'builtin';
const kinds = ['scene', 'arc'];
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

function selection(stock, prefs, kind) {
    const prompts = choices(stock, prefs, kind);
    return prompts.find(prompt => prompt.id === prefs.promptSelection?.[kind]) ?? prompts[0];
}

export async function resolveMemoryPrompt(kind, prefs) {
    return selection(await loadMemoryPrompts(), prefs, kind).text;
}

export function createPromptEditor(host, stock, getPrefs, savePrefs) {
    const select = kind => host.querySelector(`select[data-prompt-kind="${kind}"]`);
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
        for (const kind of kinds) {
            const picker = select(kind);
            picker.replaceChildren(...choices(stock, prefs, kind).map(prompt => new Option(prompt.name, prompt.id)));
            picker.value = selection(stock, prefs, kind).id;
            host.querySelector(`button[data-prompt-action="view"][data-prompt-kind="${kind}"]`).textContent =
                picker.value === builtinId ? 'View' : 'Edit';
        }
    }

    function close(focus = true) {
        editor.hidden = true;
        if (focus) editing?.opener.focus({ preventScroll: true });
        editing = undefined;
    }

    function setSelection(prefs, kind, id, updates = {}, immediate = false) {
        const saved = savePrefs({ ...updates, promptSelection: { ...prefs.promptSelection, [kind]: id } }, immediate);
        render();
        return saved;
    }

    async function saveCustom(prefs, kind, id, prompts, message) {
        const opener = editing.opener;
        saving = true;
        updateDisabled();
        notice.textContent = 'Saving prompt…';
        try {
            await setSelection(prefs, kind, id, { customPrompts: prompts }, true);
            close(false);
            notice.textContent = message;
        } finally {
            saving = false;
            updateDisabled();
            opener.focus({ preventScroll: true });
        }
    }

    host.addEventListener('change', event => {
        const kind = event.target.dataset.promptKind;
        if (!kinds.includes(kind) || event.target !== select(kind)) return;
        close(false);
        setSelection(getPrefs(), kind, event.target.value);
        notice.textContent = '';
    });

    host.addEventListener('click', async event => {
        const opener = event.target.closest('[data-prompt-action]');
        if (!opener) return;
        const action = opener.dataset.promptAction;
        const prefs = getPrefs();
        if (action === 'view' || action === 'new') {
            const kind = opener.dataset.promptKind;
            const prompt = selection(stock, prefs, kind);
            const isNew = action === 'new';
            const isBuiltin = !isNew && prompt.id === builtinId;
            editing = { opener, kind, id: isNew ? null : prompt.id };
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
        const { id, kind } = editing;
        const prompts = customPrompts(prefs).filter(prompt => prompt.id !== id);
        if (action === 'delete' && id) {
            await saveCustom(prefs, kind, builtinId, prompts, 'Custom prompt removed.');
        } else if (action === 'save') {
            if (!name.value.trim() || !text.value.trim()) {
                notice.textContent = 'Give the prompt a name and instructions.';
                return;
            }
            const prompt = { id: id ?? uuidv4(), kind, name: name.value.trim(), text: text.value };
            await saveCustom(prefs, kind, prompt.id, [...prompts, prompt], 'Prompt saved.');
        }
    });

    return {
        reset() {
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
