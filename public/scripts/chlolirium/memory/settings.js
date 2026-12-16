import { world_names } from '../../world-info.js';
import { showChapterIndex } from './chapter-index.js';
import { memoryModelField } from './connection.js';
import { recallRequest } from '../recall/generation.js';
import { preferences, saveStory, scheduleSummaries, chatLabel } from './story.js';
import { node, field, section, button, settingsCard } from './controls.js';

export function bookChoices() {
    return [['', 'None'], ...world_names.map(name => [name, name])];
}

export function showSettings({ session, index, details, actions, done, signal }, start) {
    const options = preferences(session);
    const readProfile = memoryModelField(settingsCard(details), options, false, signal);
    const fields = {};
    const add = (parent, title, key, type, choices) => fields[key] = field(parent, title, type, options[key], choices);
    const links = section(details, 'Linked chapters', start === 'links');
    links.append(node('small', 'Only select earlier chats in this timeline. New chapters inherit these links.'));
    const selected = index.chats.filter(item => item.file !== session.file).map(item => {
        const input = field(links, chatLabel(item.file), 'checkbox', index.links.some(link => link.file === item.file));
        return { input, item };
    });
    if (!selected.length) links.append(node('small', 'No other saved chats yet.'));
    const search = section(details, 'Automatic recall', start === 'settings');
    add(search, 'Retrieve by', 'automatic', 'select', [['off', 'Off'], ['words', 'Keywords'], ['meaning', 'Keywords and meaning']]);
    add(search, 'Recall shared moments', 'sharedMoments', 'checkbox');
    const hint = node('small');
    search.append(hint);
    function describeRecall() {
        const off = fields.automatic.value === 'off';
        fields.sharedMoments.disabled = off;
        hint.textContent = off ? 'Choose a retrieval method to use shared moments.'
            : 'The Flashbacks model can pick one personal detail or skip them all. It receives recent turns and up to six excerpts from linked chapters in one request.';
    }
    fields.automatic.addEventListener('change', describeRecall);
    describeRecall();
    add(search, 'Memory budget in tokens', 'budget', 'number', [0, 16000]);
    const provider = field(search, 'Embeddings', 'select', options.embedding.source, [['transformers', 'Local'], ['openai', 'OpenAI'], ['openrouter', 'OpenRouter']]);
    const model = field(search, 'Embedding model', 'text', options.embedding.model);
    function refresh() {
        model.parentElement.hidden = provider.value === 'transformers';
        if (provider.value !== options.embedding.source) model.value = provider.value === 'openai' ? 'text-embedding-3-small' : 'openai/text-embedding-3-small';
        else model.value = options.embedding.model ?? '';
    }
    refresh();
    provider.onchange = refresh;
    search.append(node('small', 'Meaning search embeds linked passages and recent text with this provider. Remote providers may charge for indexing.'));
    add(search, 'Use local Qdrant for meaning search', 'qdrant', 'checkbox');
    const labels = new Map(selected.filter(row => row.input.checked).map(({ input, item }) => [item.file, input.parentElement]));
    const indexChanged = () => fields.automatic.value !== options.automatic || fields.qdrant.checked !== options.qdrant
        || provider.value !== options.embedding.source || model.value.trim() !== (options.embedding.model ?? '')
        || selected.some(({ input, item }) => input.checked !== labels.has(item.file));
    const updateIndex = showChapterIndex(session, links, labels, signal, indexChanged);
    if (updateIndex) {
        details.addEventListener('input', updateIndex, { signal });
        provider.addEventListener('change', updateIndex, { signal });
    }
    const result = node('small');
    search.append(button('Test Qdrant', async () => {
        const { connected } = await recallRequest(session, 'qdrant', {});
        result.textContent = connected ? 'Local Qdrant is available.' : 'No response at 127.0.0.1:6333. Local fallback available.';
    }), result);
    if (options.exclusions.length) search.append(button('Restore excluded memories', el => {
        options.exclusions = [];
        el.textContent = 'Save to restore';
    }));
    const chapters = section(details, 'Chapter reminders');
    add(chapters, 'Chapter reminder in tokens', 'threshold', 'number', [0, 2000000]);
    chapters.append(node('small', 'Set to 0 to disable the reminder.'));
    actions.append(button('Cancel', () => done(false)), button('Save settings', async () => {
        for (const [key, input] of Object.entries(fields)) {
            if (!input.checkValidity()) {
                input.closest('details').open = true;
                input.reportValidity();
                return;
            }
            options[key] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? input.valueAsNumber : input.value;
        }
        // Freeze the effective legacy route before changing the Memory default.
        options.assistantRoute ??= options.profile ?? options.assistant ?? '';
        options.profile = readProfile();
        options.embedding = { source: provider.value, model: model.value.trim() };
        if (options.automatic === 'meaning' && !['transformers', 'openai', 'openrouter'].includes(provider.value)) throw new Error('Choose a supported embedding provider.');
        if (options.threshold !== preferences(session).threshold) {
            delete options.dismissed;
            delete options.snooze;
        }
        await saveStory(session, index, options, selected.filter(row => row.input.checked).map(row => row.item));
        scheduleSummaries();
        done(true);
    }, true));
}
