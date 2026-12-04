import { referenceTitle } from './references.js';

export function createReferencePicker(host, { readSelection, readBook, saveSelection }) {
    const book = host.querySelector('select');
    const list = host.querySelector('[data-role="context-options"]');
    const summary = host.querySelector('[data-role="context-choice"]');
    let session, refs = [], busy = false, request = 0;

    function setBusy(value) {
        busy = value;
        book.disabled = busy || !session || book.options.length === 0;
        for (const input of list.querySelectorAll('input')) input.disabled = busy;
    }

    function describe(source = {}) {
        const parts = [refs.length ? `${refs.length} selected for this chat.` : 'No entries selected.'];
        if (typeof source.name === 'string' && source.name.trim()) parts.push('Using MemoryBooks context: ' + source.name);
        if (source.notice) parts.push(source.notice);
        summary.textContent = parts.join(' ');
    }

    async function refresh() {
        const id = ++request;
        const owner = session;
        if (!host.open || !owner) return;
        const name = book.value;
        list.textContent = 'Loading entries…';
        summary.textContent = '';
        try {
            const [selected, data] = await Promise.all([readSelection(owner), name ? readBook(name) : null]);
            if (id !== request || !host.open) return;
            refs = selected.refs;
            const rows = Object.entries(data?.entries ?? {})
                .filter(([, entry]) => typeof entry?.content === 'string' && entry.content.trim())
                .sort(([, a], [, b]) => (a.displayIndex ?? a.uid) - (b.displayIndex ?? b.uid))
                .map(([uid, entry]) => {
                    const label = document.createElement('label');
                    label.className = 'chlo-memory-reference-choice';
                    const input = document.createElement('input');
                    input.type = 'checkbox';
                    input.value = String(entry.uid ?? uid);
                    input.checked = refs.some(ref => ref.lorebookName === name && ref.uid === input.value);
                    label.append(input, referenceTitle(entry, input.value));
                    return label;
                });
            list.replaceChildren(...rows);
            if (!rows.length) list.textContent = 'No entries with text in this Lorebook.';
            describe(selected);
            setBusy(busy);
        } catch (error) {
            if (id !== request) return;
            list.textContent = error.message || 'The reference Lorebook could not be loaded.';
        }
    }

    host.addEventListener('toggle', () => void refresh());
    book.addEventListener('change', () => void refresh());
    list.addEventListener('change', async event => {
        const input = event.target;
        if (!session || busy || !(input instanceof HTMLInputElement) || input.type !== 'checkbox') return;
        const ref = { lorebookName: book.value, uid: input.value };
        refs = refs.filter(entry => entry.lorebookName !== ref.lorebookName || entry.uid !== ref.uid);
        if (input.checked) refs.push(ref);
        describe();
        try {
            await saveSelection(session, refs);
        } catch (error) {
            summary.textContent = error.message || 'The reference selection could not be saved.';
        }
    });

    function reset(owner, names, preferred) {
        session = owner;
        book.replaceChildren(...names.map(name => new Option(name, name)));
        if (names.includes(preferred)) book.value = preferred;
        list.replaceChildren();
        summary.textContent = '';
        setBusy(busy);
        void refresh();
    }

    return { reset, setBusy, refresh };
}
