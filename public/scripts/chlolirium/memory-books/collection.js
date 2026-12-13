import { getTokenCountAsync } from '../../tokenizers.js';
import { node, icon } from '../memory/controls.js';
import { consolidationIndex, entryMode, entryTier, LEVELS, levelSettings, manualOnly, orderMemoryEntries, PLURALS, sourceIds } from './model.js';
import { memoryEntries } from './book.js';

const modeLabels = { inactive: 'Inactive', keywords: 'Keywords', vectorized: 'Vectorized', constant: 'Constant' };
const title = entry => entry.comment || 'Memory #' + entry.uid;
const plural = tier => PLURALS[tier].toLowerCase();

export function createCollection(drawer, { field, role, button, preferences, status }) {
    const tabs = [...drawer.querySelectorAll('[role=tab]')];
    const selected = new Set();
    const settings = drawer.querySelector('.sm-levels');
    const rules = [];
    const target = () => Number(field('tier').value);
    let page = 'sm-new', blocked = false, preview = false;
    let entries = [], index = consolidationIndex([]);
    let timer, sourceCount, revision = 0;

    field('filter').add(new Option('All levels', ''));
    LEVELS.forEach((level, tier) => {
        field('filter').add(new Option(PLURALS[tier], String(tier)));
        if (!tier) return;
        field('tier').add(new Option(level, String(tier)));
        const row = node('div', '', 'sm-rule');
        const label = node('label', PLURALS[tier - 1] + ' → ' + level);
        const progress = node('small');
        label.append(progress);
        const size = node('input', '', 'text_pole');
        size.id = label.htmlFor = 'sm-count-' + tier;
        size.type = 'number';
        size.min = 2;
        size.required = true;
        size.setAttribute('aria-label', PLURALS[tier - 1] + ' per ' + level.toLowerCase());
        const notify = node('input');
        notify.type = 'checkbox';
        notify.setAttribute('aria-label', 'Notify when ready for ' + level.toLowerCase());
        row.append(label, size, notify);
        role(tier <= 3 ? 'levels' : 'advanced').append(row);
        rules[tier] = { progress, size, notify };
    });

    function fillLevels() {
        const prefs = preferences();
        for (const [tier, { size, notify }] of Object.entries(rules)) {
            const config = levelSettings(prefs, Number(tier));
            size.value = config.count;
            notify.checked = config.notify;
        }
        field('consolidationTokens').value = prefs.consolidationTokens ?? prefs.maxTokens;
    }

    function readLevels() {
        const levels = {};
        for (const input of settings.querySelectorAll('input[type=number]')) {
            if (input.checkValidity() && Number.isSafeInteger(input.valueAsNumber)) continue;
            if (role('advanced').contains(input)) role('advanced').closest('details').open = true;
            input.focus();
            throw new Error('Use whole numbers. A group needs at least two entries and the response limit must be 256–64000 tokens.');
        }
        for (const [tier, { size, notify }] of Object.entries(rules)) {
            levels[tier] = { count: size.valueAsNumber, notify: notify.checked };
        }
        return { levels, consolidationTokens: field('consolidationTokens').valueAsNumber };
    }

    function updateActions() {
        const merge = page === 'sm-merge' && !preview;
        const tier = target();
        const { count } = levelSettings(preferences(), tier);
        const picked = [...selected].filter(id => index.byId.get(id)?.content?.trim());
        for (const tab of tabs) {
            const active = tab.getAttribute('aria-controls') === page;
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
            tab.disabled = blocked;
            drawer.querySelector('#' + tab.getAttribute('aria-controls')).hidden = preview || !active;
        }
        drawer.querySelector('.sm-tabs').hidden = role('destination').hidden = preview;
        role('range').hidden = button('capture').hidden = button('clear').hidden = preview || page !== 'sm-new';
        role('selection').hidden = button('consolidate').hidden = !merge;
        field('mode').closest('label').hidden = !preview && page === 'sm-library';
        button('save').hidden = !preview;
        button('next').disabled = blocked || index.groups[tier].length < count;
        button('deselect').disabled = blocked || !selected.size;
        button('consolidate').disabled = blocked || picked.length < 2;
        button('consolidate').textContent = 'Create ' + LEVELS[tier].toLowerCase();
        role('selection').textContent = selected.size + ' selected' + (picked.length < 2 ? ' · Choose at least two entries with text' : ' · Review before saving');
    }

    function activate(id, focus = false) {
        page = id;
        renderTab();
        updateActions();
        status('');
        if (focus) drawer.querySelector('[aria-selected=true]').focus({ preventScroll: true });
        drawer.querySelector('.chlo-memory-scroll').scrollTop = 0;
    }

    for (const tab of tabs) {
        tab.addEventListener('click', () => activate(tab.getAttribute('aria-controls')));
        tab.addEventListener('keydown', event => {
            const i = tabs.indexOf(tab);
            const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            activate(tabs[(next + tabs.length) % tabs.length].getAttribute('aria-controls'), true);
        });
    }

    function describe(entry) {
        const text = node('span', title(entry));
        const parent = index.parents.get(String(entry.uid));
        const parts = [LEVELS[entryTier(entry)] ?? 'Summary', modeLabels[entryMode(entry)]];
        if (parent) parts.push('In ' + title(parent));
        else if (manualOnly(entry)) {
            if (entry.chloConsolidation?.used || entry.disabledBySummaryId != null) parts.push('Previously consolidated');
            else if (!entry.chloMemory) parts.push('Imported');
            parts.push('Manual only');
        }
        if (entry.chloExcludeFromSummaryContext) parts.push('Excluded from summary context');
        if (!entry.content?.trim()) parts.push('Empty');
        text.append(node('small', parts.join(' · ')));
        return text;
    }

    function browse() {
        const filter = field('filter').value;
        const query = field('search').value.trim().toLowerCase();
        const rows = [];
        for (const entry of entries) {
            if (filter && entryTier(entry) !== Number(filter)) continue;
            if (query && ![title(entry), entry.content, entry.chloMemory?.keywords, entry.key]
                .some(value => String(value ?? '').toLowerCase().includes(query))) continue;
            const row = node('button', '', 'mw-row');
            row.type = 'button';
            row.dataset.entry = String(entry.uid);
            row.setAttribute('aria-label', 'Open ' + title(entry));
            row.append(icon(entryTier(entry) ? 'book' : 'file-lines'), describe(entry), icon('chevron-right'));
            rows.push(row);
        }
        role('entries').replaceChildren(...rows);
        if (!rows.length) role('entries').textContent = entries.length ? 'No matching summaries.' : 'No summaries in this Lorebook yet.';
    }
    field('filter').addEventListener('change', browse);
    field('search').addEventListener('input', browse);

    function choices() {
        const prefs = preferences();
        const tier = target();
        const { count } = levelSettings(prefs, tier);
        const available = index.groups[tier];
        const ready = available.length >= count;
        rules.forEach(({ progress }, i) => {
            const size = levelSettings(prefs, i).count;
            const n = index.groups[i].length;
            progress.textContent = n + ' / ' + size + (n >= size ? ' · Ready' : ' · Waiting');
            progress.classList.toggle('mw-accent', n >= size);
        });
        role('level-hint').textContent = tier === 2 ? 'A chapter summary stays in this Lorebook. Your chat stays open.'
            : 'Combine ' + plural(tier - 1) + ' into one ' + LEVELS[tier].toLowerCase() + ' summary.';
        role('progress').textContent = available.length + ' / ' + count + ' ' + plural(tier - 1);
        role('ready').textContent = ready ? 'Ready' : (count - available.length) + ' more needed';
        role('ready').classList.toggle('mw-accent', ready);
        role('meter').max = count;
        role('meter').value = Math.min(count, available.length);
        button('next').textContent = 'Select next ' + count;
        const rows = [];
        for (const entry of entries) {
            const id = String(entry.uid);
            if (entryTier(entry) !== tier - 1 || index.parents.has(id)) continue;
            const label = node('label', '', 'mw-check chlo-memory-row');
            const input = node('input');
            input.type = 'checkbox';
            input.value = id;
            input.name = 'source-entry';
            input.setAttribute('aria-label', 'Select ' + title(entry));
            input.checked = selected.has(id);
            label.append(input, describe(entry));
            rows.push(label);
        }
        role('manual-hint').hidden = !entries.some(entry => entryTier(entry) === tier - 1 && !index.parents.has(String(entry.uid)) && manualOnly(entry));
        role('choices').replaceChildren(...rows);
        if (!rows.length) role('choices').textContent = 'No unused ' + plural(tier - 1) + ' in this Lorebook.';
    }
    field('tier').addEventListener('change', () => {
        selected.clear();
        choices();
        updateActions();
        status('');
    });
    role('choices').addEventListener('change', event => {
        const input = event.target;
        if (input.checked) selected.add(input.value);
        else selected.delete(input.value);
        updateActions();
    });
    function pick(next) {
        selected.clear();
        if (next) {
            const tier = target();
            const { count } = levelSettings(preferences(), tier);
            for (const entry of index.groups[tier].slice(0, count)) selected.add(String(entry.uid));
        }
        for (const input of role('choices').querySelectorAll('input')) input.checked = selected.has(input.value);
        updateActions();
    }
    button('next').addEventListener('click', () => pick(true));
    button('deselect').addEventListener('click', () => pick(false));

    function renderTab() {
        if (preview) return;
        if (page === 'sm-merge') choices();
        if (page === 'sm-library') browse();
    }

    function render(book) {
        entries = orderMemoryEntries(memoryEntries(book));
        index = consolidationIndex(entries);
        for (const id of selected) {
            if (!index.byId.has(id) || index.parents.has(id) || entryTier(index.byId.get(id)) !== target() - 1) selected.delete(id);
        }
        renderTab();
    }

    function history(container, ids, tier, lookup) {
        for (const id of ids) {
            const entry = lookup.get(String(id));
            if (!entry || entryTier(entry) !== tier) {
                container.append(node('small', 'Source #' + id + ' is unavailable.'));
                continue;
            }
            const details = node('details');
            const heading = node('summary', title(entry));
            heading.append(icon('chevron-right'));
            details.append(heading);
            details.addEventListener('toggle', () => {
                if (!details.open || details.childElementCount > 1) return;
                details.append(node('p', entry.content));
                if (tier > 0) history(details, sourceIds(entry), tier - 1, lookup);
            });
            container.append(details);
        }
    }

    function savings(sources, delay = 0) {
        clearTimeout(timer);
        const request = ++revision;
        const output = role('savings');
        output.hidden = !sources;
        if (!sources) return;
        const content = field('content').value;
        output.textContent = 'Estimating token savings…';
        timer = setTimeout(async () => {
            try {
                sourceCount ??= getTokenCountAsync(sources);
                const [before, after] = await Promise.all([sourceCount, getTokenCountAsync(content)]);
                if (request !== revision) return;
                if (!before) throw new Error();
                const delta = before - after;
                const change = Math.abs(delta).toLocaleString() + ' tokens' + (delta < 0 ? ' more' : ' saved');
                output.replaceChildren(node('small', 'Estimated tokens · ' + before.toLocaleString() + ' → ' + after.toLocaleString()),
                    node('strong', delta ? change + ' (' + Math.round(100 * Math.abs(delta) / before) + '%)' : 'No change in length'));
            } catch {
                if (request === revision) output.textContent = 'Token estimate unavailable.';
            }
        }, delay);
    }

    function showDraft(value) {
        preview = !!value;
        updateActions();
        const change = value?.change;
        const tier = change?.tier;
        const entry = change?.uid === undefined ? null : index.byId.get(String(change.uid));
        role('manual').hidden = !entry || tier >= LEVELS.length - 1 || index.parents.has(String(entry.uid));
        field('manualOnly').checked = change?.manualOnly ?? (!!entry && manualOnly(entry));
        role('context-exclusion').hidden = !entry || !!tier;
        field('excludeFromContext').checked = change?.excludeFromContext ?? !!entry?.chloExcludeFromSummaryContext;
        const historyPanel = role('history');
        historyPanel.open = false;
        role('tree').replaceChildren();
        const ids = value?.result.memberIds ?? change?.parents?.map(([id]) => id) ?? [];
        historyPanel.hidden = !tier || !ids.length;
        if (!historyPanel.hidden) history(role('tree'), ids, tier - 1, change.lookup ?? index.byId);
        const sources = tier && change.source?.filter(row => ids.includes(row.id)).map(row => row.memory).join('\n\n');
        field('content').oninput = sources ? () => savings(sources, 350) : null;
        sourceCount = undefined;
        savings(sources);
        if (value) role('draft-title').textContent = (LEVELS[tier] ?? 'Summary') + (change.uid === undefined ? ' draft' : '');
    }

    return {
        render, readLevels, showDraft,
        reset() {
            selected.clear();
            field('search').value = field('filter').value = '';
            field('tier').value = '1';
            fillLevels();
            activate('sm-new');
        },
        summarize() { activate('sm-new'); },
        review(tier) {
            field('tier').value = String(tier);
            activate('sm-merge');
            pick(true);
        },
        clear() { selected.clear(); },
        selected() { return entries.filter(entry => selected.has(String(entry.uid))); },
        setBusy(value) {
            blocked = value;
            settings.disabled = value;
            for (const name of ['choices', 'entries']) role(name).inert = value;
            updateActions();
        },
    };
}
