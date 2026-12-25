import { chat, chat_metadata, eventSource, event_types, getCurrentChatId, isGenerating, saveChatConditional, saveSettings, saveSettingsDebounced } from '../../../script.js';
import { extensionNames, extension_settings, getContext } from '../../extensions.js';
import { memoryModelField, summaryModelName } from '../memory/connection.js';
import { countTokensOpenAIAsync } from '../../tokenizers.js';
import { uuidv4 } from '../../utils.js';
import { Popup, POPUP_RESULT } from '../../popup.js';
import { METADATA_KEY, readWorldInfoRevision, world_names } from '../../world-info.js';
import { runMemoryJob, sourceEntries } from './agents.js';
import { belongsToSession, contextForScene, isMemoryEntry, memoryEntries, recoverSavedCoverage, saveDraft, savedSource, sourceDigest } from './book.js';
import { createCollection } from './collection.js';
import { cleanKeywords, consolidationIndex, LEVELS, levelSettings, PLURALS, sourceIds, DEFAULT_SCENE_TITLE_FORMAT, entryKeywords, entryMode, entryTier, MAX_PREVIOUS_SUMMARIES, nextSummaryRange, summarySchedule, orderMemoryEntries, sceneContextOptions, storyMessages, uniqueReferences } from './model.js';
import { createPromptEditor, loadMemoryPrompts, resolveMemoryPrompt } from './prompts.js';
import { createReferencePicker } from './reference-picker.js';
import { readReferenceSelection, resolveAdditionalContext } from './references.js';

const KEY = 'chloMemoryBooks';
const defaults = { maxTokens: 4096, writer: '', consolidator: '', reviewer: '',
    titleFormat: 'numbered', customTitleFormat: DEFAULT_SCENE_TITLE_FORMAT };
let notifySummary, snoozed, paused;
let scheduleVersion = 0;
const formatNumber = new Intl.NumberFormat();
let drawer, mounting, active, draft, book, promptEditor, referencePicker, autoTimer, autoError;
let readGroupProfile;
const mounted = () => drawer?.open || drawer?.hasAttribute('data-parked');
let collection, notifyReady;
let reminderSequence = 0;
const dismissed = new Map();
let busyMessage = '';
let loadSequence = 0;
const field = name => drawer?.querySelector(`[name="${name}"]`);
const role = name => drawer?.querySelector(`[data-role="${name}"]`);
const button = name => drawer?.querySelector(`[data-action="${name}"]`);
const preferences = () => ({ ...defaults, ...extension_settings[KEY] });

// Keep the author's presets intact. An approved revision is a new selection
// in the native editor. Level-specific selections remain more specific.
export function applyMemoryDefaults(patch) {
    const prefs = preferences();
    for (const kind of ['scene', 'arc']) {
        if (!Object.hasOwn(patch, kind)) continue;
        const id = uuidv4();
        const name = 'Damon · ' + (kind === 'scene' ? 'Summary' : 'Consolidation') + ' ' + ((prefs.customPrompts?.length ?? 0) + 1);
        prefs.customPrompts = [...(prefs.customPrompts ?? []), { id, kind, name, text: patch[kind] }];
        prefs.promptSelection = { ...prefs.promptSelection, [kind]: id };
    }
    if (patch.maxTokens) prefs.maxTokens = patch.maxTokens;
    extension_settings[KEY] = prefs;
    for (const editor of promptEditor ?? []) editor.refresh();
    if (drawer && patch.maxTokens) field('maxTokens').value = prefs.maxTokens;
    saveSettingsDebounced();
}
const customTitleFormat = prefs => (typeof prefs.customTitleFormat === 'string' && prefs.customTitleFormat.trim()) || DEFAULT_SCENE_TITLE_FORMAT;
const sceneTitleFormat = prefs => prefs.titleFormat === 'custom' ? customTitleFormat(prefs) : DEFAULT_SCENE_TITLE_FORMAT;

function currentSession() {
    const id = getCurrentChatId();
    if (!id) return null;
    const context = getContext();
    const owner = context.groupId ? 'group:' + context.groupId : 'character:' + context.characters[context.characterId]?.avatar;
    return { id: String(id), owner, metadata: chat_metadata };
}

function ownsSession(session) {
    const current = currentSession();
    return !!session && current?.id === session.id && current.owner === session.owner && current.metadata === session.metadata;
}

function state(session, create = false) {
    if (!session) return {};
    if (create) session.metadata[KEY] ??= {};
    return session.metadata[KEY] ?? {};
}

export function selectedReferences(session, signal) {
    return readReferenceSelection(session.metadata.STMemoryBooks, state(session).referenceEntries, signal);
}

export async function saveReferenceSelection(session, refs, verify) {
    const owner = currentSession();
    if (!owner || owner.metadata !== session.metadata) throw new Error('The active chat changed. Reopen Story Memory.');
    const settings = state(owner, true);
    const previous = settings.referenceEntries;
    settings.referenceEntries = refs;
    try {
        await persist(owner);
        if (verify) await verify();
    } catch (error) {
        if (settings.referenceEntries === refs) settings.referenceEntries = previous;
        throw error;
    } finally {
        if (verify && ownsSession(owner) && mounted()) await referencePicker.refresh();
    }
}

function legacyActive() {
    return extensionNames.some(name => /(?:^|\/)(?:sillytavern-)?memorybooks$/i.test(name)
        && !extension_settings.disabledExtensions.includes(name));
}

function bookName(session) {
    if (!session) return '';
    const name = state(session).book ?? session.metadata.STMemoryBooks?.manualLorebook ?? session.metadata[METADATA_KEY];
    return world_names?.includes(name) ? name : '';
}

// Only expose a scene belonging to the active chat, never a consolidation or another timeline.
export async function latestSummary(metadata, signal) {
    const session = currentSession();
    const book = bookName(session);
    if (!book || session.metadata !== metadata) throw new Error('Choose a Story Memory destination for this chapter first.');
    const { data } = await readWorldInfoRevision(book, signal);
    if (!ownsSession(session) || book !== bookName(session)) throw new Error('The active chapter or memory book changed.');
    const entries = memoryEntries(data).filter(e => !entryTier(e) && belongsToSession(e, session) && Number.isInteger(e.STMB_end))
        .sort((a, b) => b.STMB_end - a.STMB_end);
    const entry = entries[0];
    if (!entry || entries[1]?.STMB_end === entry.STMB_end) throw new Error('I couldn’t identify a unique latest summary for this chapter.');
    savedSource(entry, data, session, chat);
    return { book, uid: String(entry.uid), title: entry.comment, content: entry.content };
}

let onSceneSaved;
export function observeSavedSummary(callback) {
    onSceneSaved = callback;
}

function rangeOf(session) {
    const legacy = session?.metadata.STMemoryBooks;
    const saved = state(session);
    const start = legacyActive() ? legacy?.sceneStart : saved.start === undefined ? legacy?.sceneStart : saved.start;
    const end = legacyActive() ? legacy?.sceneEnd : saved.end === undefined ? legacy?.sceneEnd : saved.end;
    return { start, end };
}

async function persist(session) {
    if (ownsSession(session) && !isGenerating()) await saveChatConditional(() => ownsSession(session));
}

function status(message = '') {
    if (role('status')) role('status').textContent = message;
}

function option(value, label) {
    return new Option(label, value);
}

function updateRange() {
    const session = currentSession();
    const { start, end } = rangeOf(session);
    document.body.classList.toggle('chlo-memory-markers', !!session && !legacyActive());
    document.querySelectorAll('#chat [data-memory-marker][aria-pressed="true"]').forEach(node => node.setAttribute('aria-pressed', 'false'));
    for (const [marker, index] of [['start', start], ['end', end]]) {
        if (Number.isInteger(index)) document.querySelector(`#chat .mes[mesid="${index}"] [data-memory-marker="${marker}"]`)?.setAttribute('aria-pressed', 'true');
    }
    if (!mounted()) return;
    field('rangeStart').value = start ?? '';
    field('rangeEnd').value = end ?? '';
    field('rangeStart').max = field('rangeEnd').max = Math.max(0, chat.length - 1);
    const messages = Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end < chat.length
        ? storyMessages(chat, start, end) : [];
    const sample = row => row.speaker + ' · ' + row.text.trim().slice(0, 90) + (row.text.trim().length > 90 ? '…' : '');
    role('range-preview').textContent = messages.length
        ? [messages.length + (messages.length === 1 ? ' message' : ' messages'), sample(messages[0]), ...(messages.length > 1 ? [sample(messages.at(-1))] : [])].join('\n')
        : 'Enter a valid range using the message numbers in this chat.';
    role('range').textContent = Number.isInteger(start) && Number.isInteger(end)
        ? `Selected: messages ${start}–${end}`
        : 'Use Mark summary start and Mark summary end in the message menu.';
}

function setRange(session, start, end) {
    Object.assign(state(session, true), { start, end });
    if (legacyActive()) Object.assign(session.metadata.STMemoryBooks ??= {}, { sceneStart: start, sceneEnd: end });
    updateRange();
    void persist(session).catch(() => status('Could not save your selection.'));
}

function adjustSelection() {
    const editor = role('range-editor');
    editor.open = true;
    editor.scrollIntoView({ block: 'nearest' });
    field('rangeEnd').focus({ preventScroll: true });
}

function setBusy(message) {
    busyMessage = message;
    if (!drawer) return;
    for (const editor of promptEditor) editor.setBusy(!!message);
    referencePicker.setBusy(!!message);
    for (const action of ['capture', 'save', 'discuss', 'review', 'consolidate', 'link', 'discard', 'retry', 'clear', 'settings']) {
        button(action).disabled = !!message;
    }
    for (const name of ['book', 'tier', 'mode', 'title', 'content', 'keywords', 'note', 'retire', 'manualOnly', 'excludeFromContext', 'rangeStart', 'rangeEnd', 'creation', 'interval', 'tokenWarningThreshold', 'maxTokens', 'titleFormat', 'customTitleFormat']) {
        field(name).disabled = !!message;
    }
    field('book').disabled ||= !!draft;
    for (const name of ['contextLimit', 'contextRelevant']) field(name).disabled = !!message || !currentSession();
    collection.setBusy(!!message);
    const canUseSource = !!draft?.change?.source?.length;
    button('capture').disabled ||= !bookName(currentSession()) || !!draft;
    button('discuss').disabled ||= !canUseSource;
    button('review').disabled ||= !canUseSource;
    if (message) status(message);
}

function updateReceipts(session = currentSession()) {
    if (!drawer) return;
    const usage = state(session).usage;
    role('spent').textContent = usage
        ? `Reported memory usage in this chat: ${formatNumber.format(usage.total)} tokens${usage.unreported ? ` · ${usage.unreported} unavailable` : ''}`
        : 'Usage appears after a memory task finishes.';
    const list = (usage?.recent ?? []).map(receipt => {
        const line = document.createElement('li');
        const count = receipt.total === null ? 'Usage unavailable' : `${formatNumber.format(receipt.total)} tokens`;
        const parts = receipt.input !== null && receipt.output !== null
            ? ` · ${formatNumber.format(receipt.input)} input + ${formatNumber.format(receipt.output)} output` : '';
        line.textContent = `${receipt.task}${receipt.model ? ' · ' + receipt.model : ''}: ${count}${parts}`;
        return line;
    });
    role('receipts').replaceChildren(...list);
}

function recordUsage(session, receipt) {
    if (!ownsSession(session)) return;
    if (receipt.total === null && receipt.input !== null && receipt.output !== null) receipt.total = receipt.input + receipt.output;
    const usage = state(session, true).usage ??= { total: 0, unreported: 0, recent: [] };
    usage.total += receipt.total ?? 0;
    if (receipt.total === null) usage.unreported++;
    usage.recent = [receipt, ...usage.recent].slice(0, 20);
    updateReceipts(session);
}

function renderBook() {
    if (!mounted()) return;
    const session = currentSession();
    const name = bookName(session);
    const linked = session?.metadata[METADATA_KEY] === name && Boolean(name);
    button('link').hidden = linked || !name;
    role('link-status').textContent = linked ? 'Linked to this chat.' : name ? 'Memories save here. Link this book to use it in chat.' : 'Choose where to save your memories.';
    button('retry').hidden = !autoError;
    collection.render(book);
    setBusy(busyMessage);
}

async function refreshBook() {
    const session = currentSession();
    const name = bookName(session);
    const sequence = ++loadSequence;
    let data;
    try {
        data = name ? (await readWorldInfoRevision(name)).data : null;
    } finally {
        if (sequence === loadSequence && (!session || ownsSession(session))) {
            book = data;
            renderBook();
            updateReminder(data);
        }
    }
}

function showCustomTitleFormat() {
    role('custom-title-format').hidden = field('titleFormat').value !== 'custom';
}

function fillSettings(session) {
    const prefs = preferences();
    field('titleFormat').value = prefs.titleFormat === 'custom' ? 'custom' : 'numbered';
    field('customTitleFormat').value = customTitleFormat(prefs);
    showCustomTitleFormat();
    const model = role('model');
    model.replaceChildren();
    readGroupProfile = null;
    if (session?.owner.startsWith('group:')) {
        // Group chats have no chapter index or general Memory settings pane.
        readGroupProfile = memoryModelField(model, session.metadata.chloMemory ?? {}, true);
    } else {
        model.textContent = 'Summary model · ' + summaryModelName(session?.metadata);
        const hint = document.createElement('small');
        hint.textContent = 'Change it in Memory settings → Memory model.';
        model.append(hint);
    }
    field('maxTokens').value = prefs.maxTokens;
    for (const editor of promptEditor) editor.reset();
    const schedule = summarySchedule(state(session));
    field('creation').value = schedule.auto ? 'auto' : schedule.remind ? 'remind' : 'manual';
    field('interval').value = schedule.interval;
    field('tokenWarningThreshold').value = schedule.tokenWarningThreshold;
    updateCadence();
    const context = sceneContextOptions(state(session).summaryContext);
    field('contextLimit').replaceChildren(option('0', 'Off'),
        ...Array.from({ length: MAX_PREVIOUS_SUMMARIES }, (_, index) => option(String(index + 1), String(index + 1))));
    field('contextLimit').value = String(context.limit);
    field('contextRelevant').checked = !!context.relevant;
    role('relevant-hint').textContent = session?.owner.startsWith('group:')
        ? 'Find up to three more matching summaries from earlier in this group chat.'
        : 'Find up to three more matching summaries from this chat and linked chapters. Meaning search uses your configured embeddings.';
}

function updateCadence() {
    const interval = field('interval').valueAsNumber;
    const mode = field('creation').value;
    field('interval').closest('label').hidden = mode === 'manual';
    const every = interval === 1 ? 'Every message' : 'Every ' + (interval || '…') + ' messages';
    role('cadence').textContent = mode === 'manual' ? 'Choose the messages and create a draft when you’re ready.'
        : mode === 'remind' ? every + ' · Review the range before generating. Both sides count. Swipes don’t.'
            : every + ' · Save an inactive draft automatically. Oversized requests wait for review.';
}

function updateRetirement() {
    const canRetire = !!draft?.change.tier && !!draft.change.source?.length;
    const inactive = field('mode').value === 'inactive';
    role('retire').hidden = !canRetire || inactive;
    role('retire-hint').hidden = !canRetire;
    role('retire-hint').textContent = inactive ? 'An inactive summary leaves the originals unchanged.' : 'The original entries stay in the Lorebook.';
}

function showDraft(value) {
    draft = value;
    role('draft').hidden = !draft;
    const discard = button('discard');
    discard.hidden = !draft;
    if (!draft) {
        collection.showDraft(null);
        return renderBook();
    }
    discard.textContent = draft.change.uid === undefined ? 'Discard draft' : 'Close memory';
    field('title').value = draft.result.title;
    field('content').value = draft.result.content;
    collection.showDraft(value);
    field('keywords').value = draft.result.keywords.join(', ');
    field('note').value = '';
    field('mode').value = draft.change.mode;
    field('retire').checked = draft.change.retireSources ?? (draft.change.uid === undefined);
    updateRetirement();
    role('source').textContent = (draft.change.source ?? []).map(row => row.text !== undefined
        ? `${row.index + 1} · ${row.speaker}\n${row.text}` : `${row.title}\n${row.memory}`).join('\n\n');
    role('previous').hidden = true;
    role('previous').textContent = '';
    showContextUsed(draft.change);
    role('review').hidden = true;
    role('review').textContent = '';
    const skipped = draft.result.unassigned ?? [];
    role('unassigned').hidden = !skipped.length;
    role('unassigned').querySelector('ul').replaceChildren(...skipped.map(({ id, reason }) => {
        const row = document.createElement('li');
        const title = draft.change.source.find(source => source.id === id)?.title || 'Memory #' + id;
        row.textContent = title + ': ' + reason;
        return row;
    }));
    renderBook();
    role('draft').scrollIntoView({ block: 'start' });
}

function showContextUsed(change) {
    const list = role('reference-list');
    list.replaceChildren();
    for (const [label, rows, saved] of [
        ['Previous summaries', change.previousSummaries, change.savedContext?.previousTitles],
        ['Relevant memories', change.relevantMemories, change.savedContext?.relevantTitles],
        ['Additional references', change.additionalContext, change.savedContext?.referenceTitles],
    ]) {
        const titles = rows?.map(row => row.title) ?? saved;
        if (!Array.isArray(titles) || !titles.length) continue;
        const entries = document.createElement('ul');
        entries.setAttribute('aria-label', label);
        for (const title of titles) {
            const item = document.createElement('li');
            item.textContent = title;
            entries.append(item);
        }
        list.append(label, entries);
    }
    if (!list.childElementCount && (change.previousSummaries || change.relevantMemories)) list.textContent = 'No earlier summaries matched.';
    role('reference-details').open = false;
    role('reference-details').hidden = !list.textContent && !change.contextNotice;
    role('lore-reference-notice').textContent = change.contextNotice ?? '';
    role('lore-reference-notice').hidden = !change.contextNotice;
}

function readDraft() {
    const result = {
        title: field('title').value.trim(),
        content: field('content').value.trim(),
        keywords: cleanKeywords(field('keywords').value.split(',')),
    };
    if (!result.title || !result.content) throw new Error('Give the memory a title and content.');
    if (field('mode').value === 'keywords' && !result.keywords.length) throw new Error('Add at least one activation keyword.');
    return result;
}

function sceneChange(session, range) {
    if (!Number.isInteger(range.start) || !Number.isInteger(range.end) || range.start < 0 || range.end < range.start || range.end >= chat.length) {
        throw new Error('Mark the first and last messages to summarize.');
    }
    const source = storyMessages(chat, range.start, range.end);
    if (!source.length) throw new Error('There is no story dialogue in that range.');
    return { session, range, source, digest: sourceDigest(source), tier: 0, corrections: [] };
}

async function prepareSceneContext(change, target, signal, data) {
    const options = sceneContextOptions(state(change.session).summaryContext);
    const selection = await selectedReferences(change.session, signal);
    signal.throwIfAborted();
    if (options.limit || options.relevant) {
        data ??= (await readWorldInfoRevision(target, signal)).data;
    }
    if (options.limit) change.previousSummaries = contextForScene(data, change, options);
    const accept = uniqueReferences(change.previousSummaries);
    const notices = [selection.notice];
    if (selection.refs.length) {
        const { additionalContext, skipped, filtered } = await resolveAdditionalContext(selection.refs, target, data, signal);
        change.additionalContext = additionalContext.filter(accept);
        const missing = skipped - filtered;
        if (missing) notices.push(`Could not use ${missing} selected Lorebook ${missing === 1 ? 'entry' : 'entries'}.`);
        if (filtered && !change.milestone) notices.push(`Lorebook filters skipped ${filtered} selected ${filtered === 1 ? 'reference' : 'references'} for this chat.`);
    }
    if (options.relevant) {
        try {
            const { relevantSceneMemories } = await import('../memory/retrieval.js');
            signal.throwIfAborted();
            const { memories, notice } = await relevantSceneMemories(change, target, data, signal);
            change.relevantMemories = memories.filter(accept).slice(0, 3);
            notices.push(notice);
        } catch (error) {
            signal.throwIfAborted();
            console.warn('Story Memory search unavailable', error.name);
            notices.push('Could not look up relevant memories. Your other references were kept.');
        }
    }
    change.contextNotice = notices.filter(Boolean).join(' ');
}

function ownsChange(change, name) {
    return ownsSession(change.session) && bookName(change.session) === name
        && (!change.range || change.digest === sourceDigest(storyMessages(chat, change.range.start, change.range.end)));
}

async function writePrefs(session) {
    const prefs = preferences();
    prefs.titleFormat = field('titleFormat').value;
    prefs.customTitleFormat = field('customTitleFormat').value.trim();
    if (prefs.titleFormat === 'custom' && !prefs.customTitleFormat) {
        field('customTitleFormat').focus();
        throw new Error('Enter a custom title format.');
    }
    if (field('creation').value !== 'manual' && !field('interval').checkValidity()) throw new Error('Choose an interval of 1–10000 messages.');
    const threshold = field('tokenWarningThreshold').valueAsNumber;
    if (!Number.isSafeInteger(threshold) || threshold < 1) throw new Error('Enter a positive whole number for the token warning threshold.');
    if (!field('maxTokens').checkValidity()) throw new Error('Set the response limit between 256 and 64000 tokens.');
    prefs.maxTokens = field('maxTokens').valueAsNumber;
    const auto = field('creation').value === 'auto';
    if (auto && (!bookName(session) || (legacyActive() && extension_settings.STMemoryBooks?.moduleSettings?.autoSummaryEnabled))) {
        throw new Error('Choose a Lorebook and turn off Automatic Memories in the installed MemoryBooks extension before enabling these drafts.');
    }
    extension_settings[KEY] = prefs;
    saveSettingsDebounced();
    if (session) {
        const profile = readGroupProfile?.();
        if (profile !== undefined) (session.metadata.chloMemory ??= {}).profile = profile;
        const saved = state(session, true);
        saved.auto = auto;
        saved.remind = field('creation').value === 'remind';
        saved.tokenWarningThreshold = threshold;
        if (field('interval').checkValidity()) saved.interval = field('interval').valueAsNumber;
    }
    autoError = paused = snoozed = undefined;
    await persist(session);
    queueSummaries();
    return prefs;
}

async function withJob(session, progress, callback) {
    if (!session || active) return;
    const version = scheduleVersion;
    const job = active = { session, controller: new AbortController() };
    setBusy(progress);
    try {
        return await callback(job.controller.signal);
    } catch (error) {
        if (job.controller.signal.aborted || !ownsSession(session)) return;
        throw error;
    } finally {
        if (active === job) {
            active = null;
            setBusy('');
            await persist(session);
            // Recheck changes that arrived while this job held the writer.
            if (version !== scheduleVersion) queueSummaries();
        }
    }
}

// Check the assembled input, including full context and instructions, once.
// Approval is valid only for this request and never changes the saved threshold.
async function checkSummaryInput(change, messages, signal) {
    const target = bookName(change.session);
    const { tokenWarningThreshold } = summarySchedule(state(change.session));
    const estimate = await countTokensOpenAIAsync(messages, true);
    signal.throwIfAborted();
    if (!ownsChange(change, target)) return false;
    if (!Number.isFinite(estimate) || estimate <= 0) throw new Error('Could not estimate the summary request. Try again.');
    if (estimate > tokenWarningThreshold) {
        const counts = formatNumber.format(estimate) + ' estimated input tokens · ' + formatNumber.format(tokenWarningThreshold) + ' warning threshold';
        if (change.batchKey) {
            paused = { key: change.batchKey, counts };
            return false;
        }
        const result = await Popup.show.confirm('Token warning threshold exceeded', counts
            + '<br><br>Choose fewer messages or raise the threshold in Summary settings. Generating now sends the full selection and context.', {
            okButton: 'Generate anyway', cancelButton: 'Adjust selection', defaultResult: POPUP_RESULT.NEGATIVE,
        });
        if (result !== POPUP_RESULT.AFFIRMATIVE) return false;
    }
    signal.throwIfAborted();
    return ownsChange(change, target);
}

async function askAgent(task, change, prefs, signal, before, note) {
    const legacy = task === 'Discuss' || task === 'Review' ? prefs.reviewer || prefs.writer
        : change.tier ? prefs.consolidator || prefs.writer : prefs.writer;
    const memory = change.session.metadata.chloMemory;
    const profile = memory?.summaryRoute ?? memory?.profile ?? legacy;
    const prompt = task === 'Review' ? '' : await resolveMemoryPrompt(change.tier ? 'arc' : 'scene', prefs, change.tier);
    signal.throwIfAborted();
    const beforeSend = task === 'Summarize' || task === 'Automatic summary'
        ? messages => checkSummaryInput(change, messages, signal) : undefined;
    return await runMemoryJob({ task, profile, prompt, beforeSend, source: change.source, previousSummaries: change.previousSummaries, relevantMemories: change.relevantMemories, draft: before, note,
        additionalContext: change.additionalContext, tier: change.tier, maxTokens: change.tier ? prefs.consolidationTokens ?? prefs.maxTokens : prefs.maxTokens, signal, onUsage: receipt => recordUsage(change.session, receipt) });
}

async function openEntry(id, session) {
    const name = bookName(session);
    const { data } = await readWorldInfoRevision(name);
    if (!ownsSession(session) || name !== bookName(session)) return;
    book = data;
    const entry = data.entries[id];
    if (!isMemoryEntry(entry)) throw new Error('This memory is no longer available.');
    const tier = entryTier(entry);
    let source, explanation;
    try { source = savedSource(entry, data, session, chat); } catch (error) { explanation = error.message; }
    const range = !tier && source ? { start: entry.STMB_start, end: entry.STMB_end } : undefined;
    const parents = tier ? (source?.map(child => child.uid) ?? sourceIds(entry)) : [];
    showDraft({
        result: { title: entry.comment, content: entry.content, keywords: entryKeywords(entry) },
        change: { uid: id, previousEntry: JSON.stringify(entry), session, range, digest: range ? sourceDigest(source) : undefined, tier,
            mode: entryMode(entry), source: tier && source ? sourceEntries(source) : source, corrections: entry.chloMemory?.corrections ?? [],
            savedContext: entry.chloMemory, lookup: tier ? consolidationIndex(memoryEntries(data)).byId : null,
            parents: parents.map(uid => [String(uid), JSON.stringify(data.entries[uid])]) },
    });
    status(explanation || '');
}

async function action(name, node) {
    const session = currentSession();
    const target = bookName(session);
    if (name === 'close') return drawer.close();
    if (active) return;
    if (name === 'save-levels') {
        extension_settings[KEY] = { ...extension_settings[KEY], ...collection.readLevels() };
        saveSettingsDebounced();
        renderBook();
        updateReminder(book);
        return status('Consolidation settings saved.');
    }
    if (name === 'settings') {
        await writePrefs(session);
        return status('Memory settings saved.');
    }
    if (!session) throw new Error('Open a story chat first.');
    if (name === 'clear') {
        const saved = state(session, true);
        saved.start = saved.end = null;
        if (session.metadata.STMemoryBooks) {
            session.metadata.STMemoryBooks.sceneStart = session.metadata.STMemoryBooks.sceneEnd = null;
        }
        updateRange();
        return await persist(session);
    }
    if (name === 'retry') {
        autoError = undefined;
        renderBook();
        queueSummaries();
        return;
    }
    if (name === 'discard') {
        const change = draft?.change;
        if (!change) return;
        showDraft(null);
        if (change.uid !== undefined) {
            const list = role('entries');
            const original = [...list.querySelectorAll('button[data-entry]')].find(item => item.dataset.entry === String(change.uid));
            original?.focus();
            return status('Memory closed.');
        }
        button(change.tier ? 'consolidate' : 'capture').focus();
        return status('Draft closed.');
    }
    if (!target) throw new Error('Select a Lorebook first.');
    if (name === 'link') {
        if (session.metadata[METADATA_KEY] && !window.confirm('Replace this chat’s linked Lorebook with the selected Memory Book?')) return;
        session.metadata[METADATA_KEY] = target;
        await persist(session);
        return renderBook();
    }
    if (node.dataset.entry !== undefined) return await withJob(session, 'Opening memory…', () => openEntry(node.dataset.entry, session));
    if (name === 'capture' || name === 'consolidate') {
        let change;
        if (name === 'capture') change = sceneChange(session, rangeOf(session));
        else {
            const selected = collection.selected();
            const tier = Number(field('tier').value);
            if (!LEVELS[tier] || selected.filter(entry => entry.content?.trim()).length < 2 || selected.some(entry => entryTier(entry) !== tier - 1)) throw new Error('Select at least two entries with text from the previous level.');
            change = { session, tier, source: sourceEntries(selected), parents: selected.map(e => [String(e.uid), JSON.stringify(e)]),
                corrections: selected.flatMap(e => e.chloMemory?.corrections ?? []) };
        }
        change.mode = field('mode').value;
        const task = name === 'capture' ? 'Summarize' : 'Consolidate';
        const prefs = preferences();
        return await withJob(session, 'Writing memory draft…', async signal => {
            if (name === 'capture') {
                await prepareSceneContext(change, target, signal);
                if (!ownsChange(change, target)) return;
            }
            const result = await askAgent(task, change, prefs, signal);
            if (!ownsChange(change, target)) return;
            if (!result) {
                if (drawer.open) adjustSelection();
                return status('Adjust the message range or the warning threshold, then try again.');
            }
            showDraft({ result, change });
            status('Draft ready to review.');
        });
    }
    if (!draft) return;
    if (name === 'save') {
        const change = { ...draft.change, mode: field('mode').value, retireSources: field('retire').checked, sceneTitleFormat: sceneTitleFormat(preferences()) };
        if (!role('manual').hidden) change.manualOnly = field('manualOnly').checked;
        if (!role('context-exclusion').hidden) change.excludeFromContext = field('excludeFromContext').checked;
        const original = change.previousEntry && JSON.parse(change.previousEntry);
        // Changing summary preferences alone must preserve legacy activation keys,
        // formatting and source metadata, including entries without keywords.
        const preferencesOnly = original && (change.manualOnly !== undefined || change.excludeFromContext !== undefined) && change.mode === entryMode(original)
            && field('title').value === original.comment && field('content').value === original.content
            && field('keywords').value === entryKeywords(original).join(', ')
            && !change.retireSources && !draft.result.memberIds
            && change.corrections.length === (original.chloMemory?.corrections?.length ?? 0);
        const result = preferencesOnly ? null : readDraft();
        if (draft.result.memberIds) result.memberIds = draft.result.memberIds;
        return await withJob(session, 'Saving memory…', async () => {
            const saved = await saveDraft(target, result, change, () => ownsChange(change, target));
            if (!ownsSession(session)) return;
            book = saved;
            if (result && !change.tier) onSceneSaved?.(session.metadata, result.content, target);
            collection?.clear();
            showDraft(null);
            void referencePicker.refresh();
            status('Memory saved.');
            queueSummaries();
        });
    }
    if (name === 'discuss' || name === 'review') {
        const change = draft.change;
        const before = readDraft();
        const note = field('note').value.trim();
        if (name === 'discuss' && !note) throw new Error('Describe the change you want to make.');
        if (!change.source?.length || !ownsChange(change, target)) throw new Error('The original source is unavailable or has changed.');
        const task = name === 'discuss' ? 'Discuss' : 'Review';
        return await withJob(session, 'Checking the original source…', async signal => {
            const result = await askAgent(task, change, preferences(), signal, before, [...change.corrections, note].filter(Boolean).join('\n'));
            if (!ownsChange(change, target)) return;
            if (name === 'review') {
                role('review').textContent = result;
                role('review').hidden = false;
                return status('Review ready.');
            }
            change.corrections = [...change.corrections, note];
            change.mode = field('mode').value;
            change.retireSources = field('retire').checked;
            if (!role('manual').hidden) change.manualOnly = field('manualOnly').checked;
            if (!role('context-exclusion').hidden) change.excludeFromContext = field('excludeFromContext').checked;
            showDraft({ result, change });
            role('previous').textContent = 'Previous draft\n' + before.content;
            role('previous').hidden = false;
            status('Revision ready. Save to apply it.');
        });
    }
}

function queueSummaries() {
    ++scheduleVersion;
    if (autoTimer || active || autoError) return;
    autoTimer = setTimeout(() => {
        autoTimer = null;
        void runScheduled().catch(error => {
            autoError = error.message;
            status(autoError);
            renderBook();
            toastr.warning(autoError, 'Story Memory');
        });
    }, 0);
}

export function observeSummary(callback) {
    notifySummary = callback;
}

function summaryNotice(session, target, range, key, total) {
    const warning = paused?.key === key ? paused.counts : '';
    const id = JSON.stringify([key, total, warning]);
    if (snoozed === id) return notifySummary?.(null);
    const valid = () => ownsSession(session) && bookName(session) === target;
    function later() {
        if (!valid()) return;
        snoozed = id;
        notifySummary(null);
    }
    notifySummary?.({
        range, warning, count: storyMessages(chat, range.start, range.end).length, metadata: session.metadata,
        title: warning ? 'Automatic summary paused' : 'Summary ready to create',
        sources: warning || 'Messages ' + range.start + '–' + range.end + ' · Review before generating',
        later,
        async review(open) {
            if (!valid()) return;
            if (draft || active) throw new Error('Finish the current memory task or draft first.');
            if (drawer?.open) await refreshBook();
            else await open(mount => valid() && openMemory(mount));
            if (!valid() || !drawer?.open || draft || active) return;
            const coverage = recoverSavedCoverage(book, session, session.metadata.STMemoryBooks?.highestMemoryProcessed);
            const next = nextSummaryRange(storyMessages(chat), coverage, summarySchedule(state(session)).interval);
            if (!next || next.start !== range.start || next.end !== range.end) {
                queueSummaries();
                return status('The selection changed. Review the latest reminder.');
            }
            collection.summarize();
            setRange(session, range.start, range.end);
            adjustSelection();
            later();
        },
    });
}

export function observeConsolidation(callback) {
    notifyReady = callback;
}

function updateReminder(data) {
    ++reminderSequence;
    const session = currentSession();
    const name = bookName(session);
    if (!data || !name) return notifyReady?.(null);
    const { groups } = consolidationIndex(orderMemoryEntries(memoryEntries(data)));
    const prefs = preferences();
    for (let tier = 1; tier < LEVELS.length; tier++) {
        const { notify, count } = levelSettings(prefs, tier);
        const available = groups[tier];
        if (!notify || available.length < count) continue;
        const key = JSON.stringify([name, tier]);
        const group = JSON.stringify([count, available.length, ...available.slice(0, count).map(entry => entry.uid)]);
        if (dismissed.get(key) === group) continue;
        const valid = () => ownsSession(session) && bookName(session) === name;
        notifyReady?.({
            level: LEVELS[tier], sources: available.length + ' ' + PLURALS[tier - 1].toLowerCase() + ' available',
            later() {
                if (!valid()) return;
                dismissed.set(key, group);
                updateReminder(data);
            },
            async review(open) {
                if (!valid()) return;
                if (draft || active) throw new Error('Finish the current memory task or draft first.');
                if (drawer?.open) {
                    await refreshBook();
                    if (valid() && drawer.open && !draft) collection.review(tier);
                } else {
                    await open(mount => valid() && openMemory(mount, tier));
                }
                if (valid() && drawer?.open) {
                    dismissed.set(key, group);
                    notifyReady(null);
                }
            },
        });
        return;
    }
    notifyReady?.(null);
}

function checkReminder() {
    const session = currentSession();
    const name = bookName(session);
    updateReminder(null);
    if (!name || !(state(session).book || session.metadata.STMemoryBooks?.manualLorebook)) return;
    const sequence = reminderSequence;
    void readWorldInfoRevision(name).then(({ data }) => {
        if (sequence === reminderSequence && ownsSession(session) && bookName(session) === name) updateReminder(data);
    }).catch(error => console.warn('Could not check consolidation readiness.', error.name));
}

export function scheduleSummaries() {
    checkReminder();
    autoError = undefined;
    queueSummaries();
}

export async function finishChapter() {
    if (active || isGenerating()) throw new Error('Wait for the current memory task or reply.');
    await runScheduled(true);
}

async function runScheduled(finish = false) {
    const session = currentSession();
    const saved = state(session);
    const { interval, auto, remind, tokenWarningThreshold } = summarySchedule(saved);
    const target = bookName(session);
    if (!finish) notifySummary?.(null);
    if (!session || active || isGenerating() || (!finish && !auto && !remind)) return;
    // A regular character Lorebook alone does not enroll a chat in Story Memory.
    if (!finish && !auto && (!target || !(saved.book || saved.remind || session.metadata.STMemoryBooks?.manualLorebook))) return;
    if ((auto || finish) && legacyActive() && extension_settings.STMemoryBooks?.moduleSettings?.autoSummaryEnabled) {
        throw new Error('Turn off Automatic Memories in the installed MemoryBooks extension to avoid making duplicate drafts.');
    }
    if (!target) throw new Error('Select the Lorebook for automatic drafts.');
    const version = scheduleVersion;
    const source = storyMessages(chat);
    if (!finish && source.length < interval) return;
    const { data } = await readWorldInfoRevision(target);
    if (active || isGenerating() || !ownsSession(session) || target !== bookName(session) || version !== scheduleVersion) {
        if (finish) throw new Error('The selected messages or settings changed. Reopen the chapter preview.');
        return;
    }
    const coverage = recoverSavedCoverage(data, session, session.metadata.STMemoryBooks?.highestMemoryProcessed);
    const range = nextSummaryRange(source, coverage, interval, finish);
    if (!range) return;
    const key = JSON.stringify([session.owner, session.id, target, interval, range.start, range.end, tokenWarningThreshold]);
    if (!finish && (remind || paused?.key === key)) return summaryNotice(session, target, range, key, source.length);
    const prefs = preferences();
    const change = { ...sceneChange(session, range), milestone: range.milestone, mode: 'inactive', sceneTitleFormat: sceneTitleFormat(prefs) };
    if (change.digest !== sourceDigest(source.filter(row => row.index >= range.start && row.index <= range.end))) {
        if (finish) throw new Error('The selected messages changed. Reopen the chapter preview.');
        return queueSummaries();
    }
    if (!finish) change.batchKey = key;
    const completed = await withJob(session, 'Writing an inactive memory draft…', async signal => {
        await prepareSceneContext(change, target, signal, data);
        if (!ownsChange(change, target)) return;
        const result = await askAgent('Automatic summary', change, prefs, signal);
        if (!ownsChange(change, target)) return;
        if (!result) {
            if (finish) throw new Error('Summary cancelled. Adjust the selection in Story Memory before starting a new chapter.');
            status('Automatic summary paused. Review the message range before generating.');
            return false;
        }
        const saved = await saveDraft(target, result, change, () => ownsChange(change, target));
        if (!ownsSession(session)) return;
        book = saved;
        if (result && !change.tier) onSceneSaved?.(session.metadata, result.content, target);
        renderBook();
        void referencePicker?.refresh();
        if (change.contextNotice) toastr.warning(change.contextNotice, 'Story Memory');
        status('Automatic memory saved as inactive.');
        return true;
    });
    if (finish && !completed) throw new Error('The selected messages changed before the final summary was saved.');
    if (!finish && completed === false) return summaryNotice(session, target, range, key, source.length);
    if (!finish && completed) queueSummaries();
}

function whenReady() {
    if (!mounting) mounting = (async () => {
        const [response, stock] = await Promise.all([fetch(new URL('./drawer.html', import.meta.url)), loadMemoryPrompts()]);
        if (!response.ok) throw new Error('Could not open Story Memory.');
        drawer = new DOMParser().parseFromString(await response.text(), 'text/html').getElementById('chlo-memory-drawer');
        collection = createCollection(drawer, { field, role, button, preferences, status });
        promptEditor = [...drawer.querySelectorAll('.chlo-memory-prompts')].map(host => createPromptEditor(host, stock, preferences, (updates, immediate) => {
            extension_settings[KEY] = { ...extension_settings[KEY], ...updates };
            return immediate ? saveSettings() : saveSettingsDebounced();
        }));
        referencePicker = createReferencePicker(role('context-picker'), {
            readSelection: selectedReferences,
            readBook: async name => (await readWorldInfoRevision(name)).data,
            saveSelection: saveReferenceSelection,
        });
        document.body.append(drawer);
        field('interval').addEventListener('input', updateCadence);
        field('creation').addEventListener('change', updateCadence);
        field('mode').addEventListener('change', updateRetirement);
        drawer.addEventListener('click', event => {
            const control = event.target.closest('[data-action], [data-entry]');
            if (control) void action(control.dataset.action, control).catch(error => status(error.message));
        });
        drawer.addEventListener('change', event => {
            const input = event.target;
            const session = currentSession();
            if (session && (input === field('rangeStart') || input === field('rangeEnd'))) {
                const read = name => field(name).checkValidity() ? field(name).valueAsNumber : null;
                setRange(session, read('rangeStart'), read('rangeEnd'));
            } else if (input === field('book') && session) {
                const saved = state(session, true);
                saved.book = input.value;
                referencePicker.reset(session, world_names ?? [], input.value);
                collection.clear();
                book = null;
                updateReminder(null);
                showDraft(null);
                void persist(session);
                void refreshBook().then(queueSummaries).catch(error => status(error.message));
            } else if (session && (input === field('contextLimit') || input === field('contextRelevant'))) {
                state(session, true).summaryContext = sceneContextOptions({ limit: field('contextLimit').value, relevant: field('contextRelevant').checked });
                void persist(session).catch(() => status('Could not save summary context. Please try again.'));
            } else if (input === field('titleFormat')) {
                showCustomTitleFormat();
            }
        });
    })().catch(error => {
        mounting = null;
        throw error;
    });
    return mounting;
}

export async function openMemory(showInDrawer, tier = 0) {
    await whenReady();
    if (!showInDrawer(drawer)) return;
    const session = currentSession();
    field('book').replaceChildren(option('', 'Choose a Lorebook'), ...(world_names ?? []).map(name => option(name, name)));
    field('book').value = bookName(session);
    if (!draft) collection.reset();
    fillSettings(session);
    updateReceipts(session);
    referencePicker.reset(session, world_names ?? [], bookName(session));
    updateRange();
    await refreshBook();
    if (tier && !draft && ownsSession(session)) collection.review(tier);
}

export function initMemoryBooks() {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = new URL('./style.css', import.meta.url).href;
    document.head.append(style);
    document.getElementById('chat')?.addEventListener('click', event => {
        const marker = event.target.closest('[data-memory-marker]');
        const session = currentSession();
        if (!marker || !session || legacyActive()) return;
        const index = Number(marker.closest('.mes')?.getAttribute('mesid'));
        if (!Number.isInteger(index) || !chat[index] || chat[index].is_system) return;
        state(session, true)[marker.dataset.memoryMarker] = index;
        updateRange();
        void persist(session);
    });
    eventSource.on(event_types.CHAT_CHANGED, () => {
        if (active && !ownsSession(active.session)) active.controller.abort();
        autoError = snoozed = paused = undefined;
        notifySummary?.(null);
        ++loadSequence;
        if (drawer?.open) drawer.close();
        if (collection) showDraft(null);
        book = null;
        collection?.clear();
        checkReminder();
        updateRange();
        queueSummaries();
    });
    for (const type of ['GENERATION_ENDED', 'MESSAGE_SENT', 'MESSAGE_DELETED', 'MESSAGE_EDITED', 'MESSAGE_SWIPED']) {
        eventSource.on(event_types[type], queueSummaries);
    }
    eventSource.on(event_types.WORLDINFO_UPDATED, (name, data) => {
        if (name !== bookName(currentSession())) return;
        ++loadSequence;
        if (mounted() && !draft) {
            book = data;
            renderBook();
        }
        updateReminder(data);
        queueSummaries();
    });
    eventSource.on(event_types.APP_READY, () => {
        checkReminder();
        updateRange();
        queueSummaries();
    });
    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, updateRange);
}

// Assistant and manual creation share the exact same writer, context,
// title format, warnings and final review.
export async function summaryProgress(owner, signal) {
    const session = currentSession();
    if (!session || session.metadata !== owner.metadata) throw new Error('The active chat changed.');
    const name = bookName(session);
    const data = name ? (await readWorldInfoRevision(name, signal)).data : null;
    if (!ownsSession(session) || bookName(session) !== name) throw new Error('The summary destination changed.');
    const coverage = recoverSavedCoverage(data, session, session.metadata.STMemoryBooks?.highestMemoryProcessed);
    const remaining = storyMessages(chat).filter(row => row.index > coverage);
    const { interval } = summarySchedule(state(session));
    return {
        coveredThrough: coverage, unsummarized: remaining.length, due: remaining.length >= interval,
        next: nextSummaryRange(remaining, coverage, interval) ?? nextSummaryRange(remaining, coverage, interval, true),
    };
}

export async function openAssistantSummary(mount, owner, { range, digest, book: target }) {
    const session = currentSession();
    const valid = () => ownsSession(session) && owner.metadata === session.metadata && target && target === bookName(session)
        && !draft && !active && sceneChange(session, range).digest === digest;
    if (!session || !valid()) throw new Error('Check the destination, selected messages and any unfinished draft before trying again.');
    await openMemory(mount);
    if (!drawer.open || !valid()) throw new Error('The chat or selection changed. Request a fresh summary.');
    collection.summarize();
    setRange(session, range.start, range.end);
    await action('capture', button('capture'));
}
