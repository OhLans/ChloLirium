import { chat, eventSource, event_types, getCurrentChatId, isGenerating, openCharacterChat, saveChatConditional } from '../../../script.js';
import { world_names } from '../../world-info.js';
import { user_avatar } from '../../personas.js';
import { flashbackDefaults } from './flashback-state.js';
import { getTokenCountAsync } from '../../tokenizers.js';
import { chatLabel, prepareRecallArchive, recallEmbedding, recallRequest, recallScope, recallSession, sameRecallSession } from '../recall/generation.js';
import { continueTimeline, trackerOptions, trackerSession, trackerStory } from '../story-tracker/chronicle.js';
import { chapterSeries, lastStoryTurn, storyMessages } from '../../../shared/story-memory.js';
import { summarySchedule } from '../memory-books/model.js';
import { finishChapter, scheduleSummaries } from '../memory-books/index.js';

export function checkSession(session) {
    if (!sameRecallSession(session) || session.metadata !== recallSession()?.metadata) throw new Error('The active chapter changed. Reopen Memory.');
    if (isGenerating()) throw new Error('Wait for the current reply to finish.');
}

export function preferences(session) {
    const meta = session.metadata;
    const tracker = trackerStory();
    const settings = meta.chloMemory ?? {};
    const scope = recallScope(session);
    const book = meta.chloMemoryBooks ?? {};
    const defaults = recallEmbedding();
    const embedding = ['openai', 'openrouter', 'transformers'].includes(defaults.source) ? defaults : { source: 'transformers', model: '' };
    return {
        ...flashbackDefaults, budget: 800, threshold: 60000, assistant: '', exclusions: [], threads: [],
        flashbacks: Boolean(tracker?.book && trackerOptions().enabled && trackerOptions().features.flashbacks),
        flashbook: tracker?.book || '', flashProfile: tracker?.profile ?? '', flashPrompt: trackerOptions().agentPrompts.flashbacks ?? '',
        ...settings, book: book.book ?? meta.STMemoryBooks?.manualLorebook ?? meta.world_info ?? '',
        ...summarySchedule(book),
        automatic: scope.file ? scope.automatic : 'words', embedding: scope.embedding ?? embedding, qdrant: !!scope.qdrant,
    };
}

export async function storyIndex(session, signal) {
    const { chats } = await recallRequest(session, 'chats', {}, signal);
    const series = chapterSeries(session.file, chats);
    const scope = recallScope(session);
    const links = scope.file ? chats.filter(c => scope.links.some(l => l.file === c.file && c.matches.includes(l.identity))) : series.earlier;
    return { ...series, chats, links, label: session.metadata.chloMemory?.label || series.label };
}

// A flashback-only change must never approve suggested chapter links or
// alter the Story Memory destination and automatic draft schedule.
export async function saveFlashbackSettings(session, settings) {
    checkSession(session);
    if ((settings.flashbacks || settings.flashbook) && !world_names?.includes(settings.flashbook)) throw new Error('Select a Flashback Lorebook.');
    const { metadata } = session;
    const previous = metadata.chloMemory;
    const next = metadata.chloMemory = { ...previous, ...settings, configured: true };
    try {
        await saveChatConditional(() => sameRecallSession(session) && !isGenerating());
        checkSession(session);
        const { memory } = await recallRequest(session, 'chats', { scopeOnly: true });
        if (JSON.stringify(memory) !== JSON.stringify(next)) throw new Error('Could not verify the saved settings. Please save again.');
        checkSession(session);
    } catch (error) {
        if (metadata.chloMemory === next) metadata.chloMemory = previous;
        throw error;
    }
}

export async function saveStory(session, index, options, links = index.links) {
    checkSession(session);
    if (options.auto && (!session.metadata.chloMemoryBooks?.auto || session.metadata.chloMemoryBooks.book !== options.book)
        && !world_names?.includes(options.book)) throw new Error('Select a Story Memory Lorebook.');
    const { book, interval, auto, remind, tokenWarningThreshold, automatic, embedding, qdrant, ...settings } = options;
    const { metadata, avatar, file } = session;
    const previous = { chloMemory: metadata.chloMemory, chloMemoryBooks: metadata.chloMemoryBooks, chloRecall: metadata.chloRecall };
    metadata.chloMemory = { ...settings, label: index.label, configured: true };
    metadata.chloMemoryBooks = { ...metadata.chloMemoryBooks, book, interval, auto, remind, tokenWarningThreshold };
    metadata.chloRecall = { avatar, file, automatic, embedding, qdrant, links: links.map(({ file, identity }) => ({ file, identity })) };
    const scope = metadata.chloRecall;
    try {
        await saveChatConditional(() => sameRecallSession(session) && !isGenerating());
        checkSession(session);
        const { saved, memory, summaries } = await recallRequest(session, 'chats', { scopeOnly: true });
        if (JSON.stringify(saved) !== JSON.stringify(scope) || JSON.stringify(memory) !== JSON.stringify(metadata.chloMemory)
            || JSON.stringify(summaries) !== JSON.stringify(metadata.chloMemoryBooks)) throw new Error('Could not verify the saved settings. Please save again.');
        checkSession(session);
    } catch (error) {
        if (metadata.chloRecall === scope) Object.assign(metadata, previous);
        throw error;
    }
    index.links = links;
    prepareRecallArchive(true);
}

export async function nextChapter(session, index, title, preview, summarize) {
    checkSession(session);
    if (!title || index.chats.some(row => row.file.toLowerCase() === title.toLowerCase() + '.jsonl')) throw new Error('Choose an unused chat title.');
    const last = lastStoryTurn(chat);
    if (last < 0 || preview !== JSON.stringify([last, chat[last].mes, chat[last].swipe_id])) throw new Error('The last message changed. Reopen the preview.');
    const timeline = trackerStory();
    const options = preferences(session);
    if (summarize) await finishChapter();
    checkSession(session);
    await saveStory(session, index, options);
    if (preview !== JSON.stringify([lastStoryTurn(chat), chat[last]?.mes, chat[last]?.swipe_id])) throw new Error('Reopen the preview to use the latest message.');
    const result = await recallRequest(session, 'chapter', { title, index: last, text: chat[last].mes, persona: user_avatar, integrity: session.metadata.integrity });
    checkSession(session);
    await openCharacterChat(result.title);
    if (getCurrentChatId() !== title || recallSession()?.metadata.integrity !== result.integrity) throw new Error('The chapter was saved. Open it from chat history.');
    if (timeline) continueTimeline(trackerSession(), timeline.id);
}

// Group long transcripts to avoid hundreds of separate tokenizer requests.
// The app's tokenizer caches each batch by text and model, including after edits.
async function chapterTokens(session, version) {
    let total = 0;
    let batch = '';
    for (const { text } of storyMessages(chat)) {
        if (revision !== version || !sameRecallSession(session)) return 0;
        batch += (batch ? '\n' : '') + text;
        if (batch.length >= 32000) {
            total += await getTokenCountAsync(batch);
            batch = '';
        }
    }
    return total + await getTokenCountAsync(batch);
}
let revision = 0;
export function observeChapter(render) {
    let timer;
    function schedule() {
        const version = ++revision;
        clearTimeout(timer);
        render(null);
        timer = setTimeout(async () => {
            const session = recallSession();
            if (!session || isGenerating()) return;
            const options = preferences(session);
            if (!options.threshold || options.dismissed) return;
            const total = await chapterTokens(session, version).catch(() => 0);
            if (version === revision && sameRecallSession(session) && total >= Math.max(options.threshold, options.snooze || 0)) render(session, options, total);
        }, 800);
    }
    for (const type of ['APP_READY', 'CHAT_CHANGED', 'GENERATION_ENDED', 'MESSAGE_EDITED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_SENT']) {
        eventSource.on(event_types[type], schedule);
    }
    return schedule;
}

export { scheduleSummaries, chatLabel };
