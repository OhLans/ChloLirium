import { world_names } from '../../world-info.js';
import { extension_settings } from '../../extensions.js';
import { ConnectionManagerRequestService } from '../../extensions/shared.js';
import { recallRequest } from '../recall/generation.js';
import { trackerAgentPrompts } from '../story-tracker/prompts.js';
import { preferences, saveStory, scheduleSummaries, chatLabel } from './story.js';
import { node, field, section, button } from './controls.js';

export function bookChoices() {
    return [['', 'None'], ...world_names.map(name => [name, name])];
}

export function showSettings({ session, index, details, actions, done }, start) {
    const options = preferences(session);
    const profiles = extension_settings.connectionManager?.profiles?.filter(profile => ConnectionManagerRequestService.isProfileSupported(profile)) ?? [];
    const choices = [['', 'Current chat connection'], ...profiles.map(p => [p.id, p.name])];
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
    add(search, 'Memory budget in tokens', 'budget', 'number', [0, 16000]);
    const provider = field(search, 'Embeddings', 'select', options.embedding.source, [['transformers', 'Local'], ['openai', 'OpenAI'], ['openrouter', 'OpenRouter']]);
    const model = field(search, 'Embedding model', 'text', options.embedding.model);
    function refresh() {
        model.parentElement.hidden = provider.value === 'transformers';
        if (provider.value !== options.embedding.source) model.value = provider.value === 'openai' ? 'text-embedding-3-small' : 'openai/text-embedding-3-small';
        else model.value = options.embedding.model;
    }
    refresh();
    provider.onchange = refresh;
    search.append(node('small', 'Meaning search embeds linked passages and recent text with this provider. Remote providers may charge for indexing.'));
    add(search, 'Use local Qdrant for meaning search', 'qdrant', 'checkbox');
    const result = node('small');
    search.append(button('Test Qdrant', async () => {
        const { connected } = await recallRequest(session, 'qdrant', {});
        result.textContent = connected ? 'Local Qdrant is available.' : 'No response at 127.0.0.1:6333. Local fallback available.';
    }), result);
    if (options.exclusions.length) search.append(button('Restore excluded memories', el => {
        options.exclusions = [];
        el.textContent = 'Save to restore';
    }));
    const summaries = section(details, 'Story Memory');
    add(summaries, 'Summary Lorebook', 'book', 'select', bookChoices());
    add(summaries, 'Write automatic summaries', 'auto', 'checkbox');
    add(summaries, 'Messages per summary', 'interval', 'number', [0, 10000]);
    summaries.append(node('small', 'Includes earlier unsummarized messages. Each batch uses the Story Memory connection and saves an inactive entry. Set 0 for token milestones.'));
    add(summaries, 'Summary target in tokens', 'summaryLimit', 'number', [50, 8192]);
    const flash = section(details, 'Flashbacks', start === 'flashbacks');
    add(flash, 'Recall relevant flashbacks', 'flashbacks', 'checkbox');
    add(flash, 'Flashback Lorebook', 'flashbook', 'select', bookChoices());
    add(flash, 'Flashback connection', 'flashProfile', 'select', choices);
    add(flash, 'Selection instructions', 'flashPrompt', 'textarea').placeholder = trackerAgentPrompts.flashbacks.text;
    const assistant = section(details, 'Assistant and chapters');
    add(assistant, 'Assistant connection', 'assistant', 'select', choices);
    add(assistant, 'Chapter reminder in tokens', 'threshold', 'number', [0, 2000000]);
    assistant.append(node('small', 'Set to 0 to disable the reminder.'));
    actions.append(button('Cancel', () => done(false)), button('Save settings', async () => {
        for (const [key, input] of Object.entries(fields)) {
            if (!input.checkValidity()) {
                input.closest('details').open = true;
                input.reportValidity();
                return;
            }
            options[key] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? input.valueAsNumber : input.value;
        }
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
