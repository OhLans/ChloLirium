import { chat } from '../../../script.js';
import { commitWorldInfoRevision, createWorldInfoEntry, nextWorldInfoDisplayIndex, readWorldInfoRevision, world_names } from '../../world-info.js';
import { recallRequest, recallScope } from '../recall/generation.js';
import { flashbackInstructions } from '../story-tracker/prompts.js';
import { button, field, node, report, row, section, settingsCard } from './controls.js';
import { flashbackCueChanges, recentFlashbacks } from './flashback-state.js';
import { suggestFlashback } from './flashback-draft.js';
import { bookChoices } from './settings.js';
import { chatLabel, checkSession, preferences, saveFlashbackSettings } from './story.js';

export function showFlashbacks({ session, index, details, actions, done, signal }) {
    const options = preferences(session);
    const home = node('div', '', 'mw-flashbacks');
    const editor = node('div');
    editor.hidden = true;
    details.append(home, editor);
    const settings = settingsCard(home);
    const enabled = field(settings, 'Recall relevant flashbacks', 'checkbox', options.flashbacks);
    const book = field(settings, 'Flashback Lorebook', 'select', options.flashbook, bookChoices());
    settings.append(node('small', 'Memory chooses entries by meaning. Keep this book out of regular Lorebook activation to avoid separate keyword triggers.'));
    const rules = section(home, 'Recall settings');
    const pair = node('div', '', 'mw-flash-pair');
    rules.append(pair);
    const maximum = field(pair, 'Max per reply', 'number', options.flashMax, [1, 3]);
    const gap = field(pair, 'Cooldown', 'number', options.flashCooldown, [0, 30]);
    rules.append(node('small', 'Skip the same flashback for this many new messages from you. Swipes don’t count. Set 0 for no cooldown.'));
    const prompt = field(rules, 'Selection instructions', 'textarea', options.flashPrompt);
    maximum.oninput = () => { prompt.placeholder = flashbackInstructions(maximum.valueAsNumber); };
    maximum.oninput();
    rules.append(node('small', 'Leave blank to match references, gestures and distinctive situations. A memory can guide a reply without being mentioned.'));
    const recent = section(home, 'Recently recalled');
    const history = node('div');
    recent.append(history);
    const list = node('div');
    const library = node('div');
    const loading = node('small');
    loading.setAttribute('role', 'status');
    home.append(loading, library);
    let version = 0;
    let snapshot;
    const file = node('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    const pick = button('Import recall cues', () => file.click());
    pick.title = 'Choose a Lorebook JSON file to review changes to “When to recall”.';
    rules.append(pick, file);
    file.onchange = async () => {
        const selected = file.files[0];
        file.value = '';
        if (!selected || !snapshot) return;
        const source = snapshot;
        try {
            const incoming = JSON.parse(await selected.text());
            if (source !== snapshot || signal.aborted || home.hidden) return;
            previewCues(source, incoming);
        } catch (error) {
            report(error instanceof SyntaxError ? new Error('Choose a valid Lorebook JSON file.') : error);
        }
    };

    function displayList() {
        editor.hidden = true;
        editor.replaceChildren();
        home.hidden = false;
        actions.replaceChildren(button('Cancel', () => done(false)), button('Save settings', async () => {
            for (const input of [maximum, gap]) {
                if (input.checkValidity()) continue;
                rules.open = true;
                input.reportValidity();
                return;
            }
            await saveFlashbackSettings(session, { flashbacks: enabled.checked, flashbook: book.value,
                flashMax: maximum.valueAsNumber, flashCooldown: gap.valueAsNumber, flashPrompt: prompt.value });
            done(true);
        }, true));
    }

    function refreshHistory() {
        const recalled = recentFlashbacks(session.metadata, chat, book.value);
        history.replaceChildren(...recalled.slice(0, 10).map(item => {
            const line = node('div', '', 'mw-flex');
            line.append(node('span', item.title), node('small', item.age === 0 ? 'This turn' : item.age + (item.age === 1 ? ' turn ago' : ' turns ago')));
            return line;
        }));
        if (!recalled.length) history.append(node('small', 'Nothing recalled from this book in recent turns.'));
    }

    async function load() {
        const name = book.value;
        const request = ++version;
        pick.disabled = true;
        library.hidden = true;
        snapshot = null;
        refreshHistory();
        if (!world_names.includes(name)) {
            loading.textContent = 'Choose a Lorebook to browse or add flashbacks.';
            return;
        }
        loading.textContent = 'Opening Lorebook…';
        try {
            const result = await readWorldInfoRevision(name, signal);
            if (request !== version || signal.aborted) return;
            snapshot = result;
            pick.disabled = false;
            loading.textContent = '';
            library.hidden = false;
            browse();
        } catch {
            if (request === version && !signal.aborted) loading.textContent = 'Couldn’t open this Lorebook. Check your selection.';
        }
    }

    const tools = node('div', '', 'mw-flash-pair');
    tools.append(button('New flashback', () => edit()), button('Suggest from chapter', suggest));
    library.append(tools);
    const search = field(library, 'Search flashbacks', 'search', '');
    search.type = 'search';
    search.placeholder = 'Title, situation or text…';
    library.append(list);
    function browse() {
        const query = search.value.toLowerCase().trim();
        const rows = [];
        for (const [id, entry] of Object.entries(snapshot.data.entries ?? {})) {
            if (!entry || ![entry.comment, entry.content, entry.chloFlashback?.when, entry.chloFlashback?.era]
                .some(value => String(value ?? '').toLowerCase().includes(query))) continue;
            const item = row(entry.comment || 'Entry #' + id, 'clock-rotate-left', () => edit(id, entry));
            const hint = entry.disable ? 'Disabled' : entry.constant ? 'Constant · skipped' : entry.chloFlashback?.paused ? 'Paused' : !entry.content?.trim() ? 'Empty' : entry.chloFlashback?.era;
            if (hint) item.querySelector('span').append(node('small', hint));
            rows.push(item);
        }
        list.replaceChildren(...rows);
        if (!rows.length) list.append(node('small', query ? 'No matching flashbacks.' : 'No entries yet.'));
    }

    function start(title) {
        checkSession(session);
        home.hidden = true;
        editor.hidden = false;
        editor.replaceChildren(node('h4', title), node('small', book.value));
        details.scrollTop = 0;
        actions.replaceChildren(button('Back to list', displayList));
    }

    function previewCues(source, incoming) {
        const changes = flashbackCueChanges(source.data, incoming);
        if (!changes.length) {
            toastr.info('No new cues found. Entries must have the same ID and title.', 'Memory');
            return;
        }
        const name = book.value;
        start('Review recall cues');
        editor.append(node('p', 'Only “When to recall” will change. Uncheck an entry to keep its current cue.'));
        const apply = button('Apply cues', async () => {
            signal.throwIfAborted();
            checkSession(session);
            if (source !== snapshot || name !== book.value) throw new Error('The selected book changed. Import the cues again.');
            const data = structuredClone(source.data);
            for (const { id, when, box } of choices) {
                if (!box.checked) continue;
                const entry = data.entries[id];
                entry.chloFlashback = { ...entry.chloFlashback, when };
            }
            const back = actions.firstChild;
            back.disabled = editor.inert = true;
            try {
                await commitWorldInfoRevision(name, data, source.revision);
                if (signal.aborted) return;
                displayList();
                await load();
                toastr.success('Recall cues updated.', 'Memory');
            } finally {
                back.disabled = editor.inert = false;
            }
        }, true);
        const choices = changes.map(change => {
            const card = settingsCard(editor);
            const box = field(card, change.title, 'checkbox', true);
            box.onchange = updateCount;
            const previous = node('small', change.before || 'No previous cue');
            previous.prepend(node('strong', 'Current · '));
            const next = node('p', change.when);
            next.prepend(node('strong', 'New · '));
            card.append(previous, next);
            return { ...change, box };
        });
        function updateCount() {
            const count = choices.filter(item => item.box.checked).length;
            apply.textContent = 'Apply cues (' + count + ')';
            apply.disabled = !count;
        }
        updateCount();
        actions.append(apply);
    }

    function suggest() {
        start('Suggest from chapter');
        const links = recallScope(session).links.filter(link => index.links.some(row => row.file === link.file && row.matches.includes(link.identity)));
        if (!links.length) {
            editor.append(node('p', 'Save your linked chapters in Memory settings first.'));
            return;
        }
        const chapter = field(editor, 'Linked chapter', 'select', links[0].file, links.map(link => [link.file, chatLabel(link.file)]));
        const focus = field(editor, 'Focus (optional)', 'text', '');
        focus.maxLength = 500;
        focus.placeholder = 'An event, phrase or object';
        editor.append(node('small', 'The Memory model receives up to six matching excerpts from this chapter. Leave the focus blank to sample the chapter. You can edit the draft before saving.'));
        const status = node('p');
        editor.append(status);
        const run = button('Suggest flashback', async () => {
            status.textContent = 'Reading excerpts…';
            chapter.disabled = focus.disabled = true;
            const controller = new AbortController();
            actions.firstChild.onclick = () => controller.abort();
            try {
                const draft = await suggestFlashback(session, chapter.value, focus.value.trim(), AbortSignal.any([signal, controller.signal]));
                if (!controller.signal.aborted && !signal.aborted) edit(undefined, draft);
            } finally {
                status.textContent = '';
                chapter.disabled = focus.disabled = false;
            }
        }, true);
        actions.append(run);
    }

    function edit(id, entry = {}) {
        const fresh = id === undefined;
        const name = book.value;
        const { data, revision } = snapshot;
        start(entry.excerpt ? 'Review flashback' : fresh ? 'New flashback' : 'Edit flashback');
        const title = field(editor, 'Title', 'text', entry.comment ?? '');
        const era = field(editor, 'Era (optional)', 'text', entry.chloFlashback?.era ?? '');
        const when = field(editor, 'When to recall', 'textarea', entry.chloFlashback?.when ?? '');
        when.rows = 3;
        when.maxLength = 320;
        when.placeholder = 'Someone asks about the blue tin, or she hides it when the gift giver visits. Skip ordinary tea breaks.';
        editor.append(node('small', 'Describe a specific situation. For selection, the model sees the title, era, situation and any existing keywords.'));
        const text = field(editor, 'Memory', 'textarea', entry.content ?? '');
        if (!fresh && (entry.key?.length || entry.vectorized || entry.constant)) {
            editor.append(node('small', 'Existing Lorebook activation settings are preserved. Pausing here affects only flashback recall.'));
        }
        const enabledEntry = field(editor, 'Available for recall', 'checkbox', !entry.chloFlashback?.paused);
        if (entry.disable || entry.constant) {
            enabledEntry.checked = false;
            enabledEntry.disabled = true;
            editor.append(node('small', 'Disabled and constant entries are skipped. Change their activation in Lorebooks.'));
        }
        if (entry.excerpt) {
            const source = entry.chloFlashback.source;
            section(editor, chatLabel(source.file) + ' · Message #' + source.index, true).append(node('p', entry.excerpt, 'mw-box'));
        }
        const back = actions.firstChild;
        actions.append(button('Save flashback', async () => {
            if (!title.value.trim() || !text.value.trim()) throw new Error('Enter a title and a memory.');
            checkSession(session);
            back.disabled = editor.inert = true;
            try {
                if (entry.excerpt) {
                    const { source } = entry.chloFlashback;
                    const passage = await recallRequest(session, 'source', { source }, signal);
                    if (passage.text !== entry.excerpt) throw new Error('The chapter changed. Request a fresh suggestion.');
                }
                signal.throwIfAborted();
                checkSession(session);
                const next = structuredClone(data);
                const order = fresh && nextWorldInfoDisplayIndex(next);
                const item = fresh ? createWorldInfoEntry(name, next) : next.entries[id];
                if (!item) throw new Error('Couldn’t save this entry.');
                if (fresh) Object.assign(item, { key: [], constant: false, vectorized: false, disable: false, displayIndex: order });
                item.comment = title.value.trim();
                item.content = text.value.trim();
                item.chloFlashback = { ...entry.chloFlashback, era: era.value.trim(), when: when.value.trim() };
                if (!enabledEntry.disabled) item.chloFlashback.paused = !enabledEntry.checked;
                await commitWorldInfoRevision(name, next, revision);
                if (signal.aborted) return;
                search.value = '';
                displayList();
                await load();
            } finally {
                back.disabled = editor.inert = false;
            }
        }, true));
    }

    search.oninput = browse;
    book.onchange = () => {
        search.value = '';
        void load();
    };
    displayList();
    void load();
    return refreshHistory;
}
