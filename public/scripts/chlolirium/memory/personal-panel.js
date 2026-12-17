import { maxPreferenceLength, memoryCategories, memoryModes, validPreference } from '../../../shared/damon-memory.js';
import { button, field, node, report, section } from './controls.js';
import { requestPersonal } from './personal.js';

function settingsPanel(group, settings, save) {
    const enabled = field(group, 'Enable personal memory', 'checkbox', settings.enabled);
    const mode = field(group, 'Learning mode', 'select', settings.mode, Object.entries(memoryModes));
    const hint = node('small');
    group.append(hint);
    const share = field(group, 'Remember preferences across conversations', 'checkbox', settings.share);
    const corrections = field(group, 'Learn from repeated corrections', 'checkbox', settings.corrections);
    const budget = field(group, 'Maximum memory context in tokens', 'number', settings.budget, [64, 4096]);
    group.append(node('small', 'These settings control saved notes, which survive Clear conversation. What you and Damon say stays in your shared conversation and can go to the selected model, even if you decline to save a note.'),
        button('Save memory settings', async () => {
            if (!budget.reportValidity()) return;
            await save({ action: 'settings', settings: {
                enabled: enabled.checked, mode: mode.value, share: share.checked, corrections: corrections.checked, budget: budget.valueAsNumber,
            } });
        }, true));
    enabled.onchange = mode.onchange = () => {
        for (const control of [mode, share, budget]) control.disabled = !enabled.checked;
        corrections.disabled = !enabled.checked || mode.value === 'explicit';
        hint.textContent = !enabled.checked ? 'Learning and recall are paused. Saved entries stay here.'
            : mode.value === 'review' ? 'Review suggestions before Damon uses them.'
                : (mode.value === 'auto' ? 'Save direct preferences automatically.' : 'Only learn when you say “Remember that…” or add an entry here.')
                + ' In Ask mode, suggestions still need approval.';
    };
    enabled.onchange();
}

function editor(parent, entry, session, save) {
    const text = field(parent, 'Preference', 'textarea', entry?.text ?? '');
    text.maxLength = maxPreferenceLength;
    text.rows = 3;
    text.placeholder = 'Keep my wording when polishing a translation.';
    const options = Object.entries(memoryCategories).filter(([id]) => id !== 'story' || !session.frontend);
    const category = field(parent, 'Category', 'select', entry?.category ?? 'personal', options);
    const shared = field(parent, 'Use across conversations', 'checkbox', entry?.shared ?? session.personal.settings.share);
    const pinned = field(parent, 'Pin for priority', 'checkbox', !!entry?.pinned);
    const help = node('small');
    category.onchange = () => {
        const story = category.value === 'story';
        shared.parentElement.hidden = story;
        shared.disabled = !session.personal.settings.share;
        help.textContent = story && !shared.disabled ? 'Only this chapter and later chapters that link to it can use this preference.'
            : shared.disabled ? 'Cross-conversation sharing is off in Memory settings.' : '';
        help.hidden = !help.textContent;
    };
    category.onchange();
    parent.append(help, button(entry?.pending ? 'Approve edits' : 'Save memory', async () => {
        if (!validPreference(text.value)) throw new Error('Enter a short preference without passwords or API keys.');
        await save({ action: 'save', id: entry?.id, text: text.value.trim(), category: category.value, shared: shared.checked, pinned: pinned.checked });
    }, true));
}

function entryList(panel, session, state, save, search, details) {
    const selected = new Set();
    const groups = [];
    const bulk = button('Forget selected', async () => {
        if (confirm('Forget ' + selected.size + ' selected memories?')) await save({ action: 'forget', ids: [...selected] });
    });
    bulk.hidden = true;
    panel.append(bulk);
    const entries = [...state.entries].sort((a, b) => b.pinned - a.pinned || b.updated - a.updated);
    for (const [key, title] of Object.entries({ pending: 'Suggestions', ...memoryCategories })) {
        const rows = entries.filter(row => row.pending ? key === 'pending' : row.category === key);
        if (!rows.length) continue;
        const group = details(key, title + ' · ' + rows.length, key === 'pending' || entries.length <= 4);
        const items = [];
        for (const row of rows) {
            const { id, text, category, pending, pinned, shared, local } = row;
            const item = node('article');
            const scope = !state.settings.share ? 'This conversation' : category === 'story'
                ? (local ? 'This story' : 'Linked chapter') : shared ? 'Across conversations' : 'This conversation';
            const check = field(item, (pinned ? 'Pinned · ' : '') + (pending ? memoryCategories[category] + ' · ' : '') + scope, 'checkbox', false);
            check.setAttribute('aria-label', 'Select ' + text);
            check.onchange = () => {
                if (check.checked) selected.add(id);
                else selected.delete(id);
                bulk.hidden = !selected.size;
                bulk.textContent = 'Forget selected (' + selected.size + ')';
            };
            const controls = node('div', '', 'mw-flex');
            item.append(node('p', text), controls);
            const edit = node('div');
            edit.hidden = true;
            const update = () => save({ action: 'save', id, text, category, shared, pinned: pending ? pinned : !pinned });
            controls.append(button(pending ? 'Approve' : pinned ? 'Unpin' : 'Pin', update, pending),
                button('Edit', el => {
                    edit.hidden = !edit.hidden;
                    el.textContent = edit.hidden ? 'Edit' : 'Cancel';
                    if (!edit.hidden) {
                        edit.replaceChildren();
                        editor(edit, row, session, save);
                        edit.querySelector('textarea').focus();
                    }
                }),
                button(pending ? 'Dismiss' : 'Forget', async () => {
                    if (pending || confirm('Forget this personal memory?')) await save({ action: 'forget', ids: [id] });
                }));
            item.append(edit);
            group.append(item);
            items.push({ item, check, label: (title + ' ' + text).toLowerCase() });
        }
        groups.push({ group, items, open: group.open });
    }
    const empty = node('small', entries.length ? 'No matching memories.' : 'No memories here yet. Try “Remember that I prefer light edits.”');
    panel.append(empty);
    search.oninput = () => {
        const query = search.value.trim().toLowerCase();
        for (const { group, items, open } of groups) {
            for (const { item, label, check } of items) {
                item.hidden = !label.includes(query);
                if (item.hidden && check.checked) {
                    check.checked = false;
                    check.onchange();
                }
            }
            group.hidden = items.every(({ item }) => item.hidden);
            group.open = !!query || open;
        }
        empty.hidden = groups.some(({ group }) => !group.hidden);
    };
    search.oninput();
}

export function mountPersonal(panel, shortcut, active) {
    let owner, displayed, visibleIds;
    function render() {
        const session = active();
        const state = session?.assistant && session.personal;
        const pending = state?.entries.filter(row => row.pending).length ?? 0;
        shortcut.toggleAttribute('data-pending', pending > 0);
        shortcut.title = pending ? pending + ' to review in personal memory' : 'Personal memory';
        if (panel.hidden) {
            if (owner !== session) {
                panel.replaceChildren();
                owner = undefined;
            }
            return;
        }
        // Linking a chapter can change the visible entries without a memory write.
        const ids = state?.entries.map(entry => entry.id).join();
        if (owner === session && displayed === state?.revision && ids === visibleIds) return;
        visibleIds = ids;
        const same = owner === session;
        const searchTerm = same && panel.querySelector('input[type=search]')?.value;
        const opened = new Map();
        if (same) for (const group of panel.querySelectorAll('details[data-key]')) opened.set(group.dataset.key, group.open);
        const position = same ? panel.scrollTop : 0;
        owner = session;
        displayed = state?.revision;
        panel.replaceChildren();
        if (!state) return panel.append(node('small', 'Loading personal memory…'));
        const save = async changes => {
            if (session !== active()) return;
            try {
                const result = await requestPersonal(session, { ...changes, revision: state.revision });
                if (result.duplicate) throw new Error('This preference is already in Memory.');
                if (changes.action === 'settings') toastr.success('Memory settings saved.');
            } finally {
                render();
            }
        };
        const details = (key, title, open) => {
            const group = section(panel, title, opened.get(key) ?? open);
            group.dataset.key = key;
            return group;
        };
        const search = node('input', '', 'text_pole');
        search.type = 'search';
        search.placeholder = 'Search memories…';
        search.setAttribute('aria-label', 'Search memories');
        search.value = searchTerm || '';
        panel.append(search);
        const mode = state.settings.enabled ? memoryModes[state.settings.mode] : 'Off';
        settingsPanel(details('settings', 'Personal memory · ' + mode, !state.entries.length), state.settings, save);
        editor(section(panel, 'Add memory'), null, session, save);
        entryList(panel, session, state, save, search, details);
        if (state.total) panel.append(button('Clear personal memory', async () => {
            if (confirm('Clear all ' + state.total + ' personal memories and suggestions across every conversation? Chat history, rules and story data will stay.')) {
                await save({ action: 'clear', confirm: 'all-personal-memory' });
            }
        }));
        panel.scrollTop = position;
    }
    async function refresh() {
        render();
        const session = active();
        if (!session?.assistant) return;
        try {
            await requestPersonal(session);
            render();
        } catch (error) {
            if (session !== active() || session.signal?.aborted) return;
            if (!session.personal) panel.replaceChildren(node('small', error.message), button('Retry', refresh));
            else report(error);
        }
    }
    return { render, refresh };
}
