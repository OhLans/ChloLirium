import { characters, chat, extractMessageFromData, name1, name2, this_chid } from '../../../script.js';
import { user_avatar } from '../../personas.js';
import { power_user } from '../../power-user.js';
import { getTokenCountAsync } from '../../tokenizers.js';
import { applyTask, extendedRead, messageTarget, runTask, taskFor } from './agent.js';
import { companion, destinations, localAnswer, reminderSource, replyStyle, whereabouts } from './companion.js';
import { reviewFindings, reviewIntent } from './continuity.js';
import { reviewBooks } from './continuity-books.js';
import { withPersonalMemory, personalContext } from './personal.js';
import { sameOrigin, syncAssistant, checkAssistant } from './assistant-state.js';
import { storySnapshot, trackerStory } from '../story-tracker/chronicle.js';
import { screenContext, frontendContext, inspectFrontend, destinationFor } from './workspace.js';
import { appearance, presetContext } from './frontend.js';
import { ConnectionManagerRequestService } from '../../extensions/shared.js';
import { getChatCompletionModel, model_list, oai_settings } from '../../openai.js';
import { lorebookEligibility, readWorldInfoRevision, commitWorldInfoRevision, world_names } from '../../world-info.js';
import { requestMemoryCompletion } from '../memory-books/agents.js';
import { recallRequest, recallScope, sourcePointer } from '../recall/generation.js';
import { summaries } from './retrieval.js';
import { isMemoryEntry } from '../memory-books/book.js';
import { applyPlan, isOrganization, namedBook, planRequest } from './lorebook-plan.js';
import { applySettings, assistantSettings, settingProposal } from './assistant-settings.js';
import { saveReferenceSelection, selectedReferences, summaryProgress } from '../memory-books/index.js';
import { referenceOptions, referenceTitle, setReferenceChecks } from '../memory-books/references.js';
import { checkSession, preferences } from './story.js';
import { assistantPlan, assistantProfile, planFromProfile, planWindow } from './plan.js';
import { askWithPlan } from './chatgpt.js';
import { asksForChat, listingChats, chatDirectory, readStories, storyRequest } from './story-access.js';
import { compareWithPrevious, describeRequest, fitDialogue, guideFor, knowledgeTopic } from './knowledge.js';
import { narratedEvent } from './flashback-state.js';
import { flashbackCandidates } from './flashbacks.js';
import { capability, greeting, replyFocus } from './conversation.js';
import { assistantQuestion, bookStoryRequest, privateQuestion, selectHistory, visibleReminders, recallQuestion, rankMemories, recallTerms, continuesTopic, keywords, questionTopic, sourcePlan } from './context-plan.js';
import { chapterRequest, referenceRequest } from './chapter-request.js';
import { recordActivity, researchRequest, reviewKey, reviewScope } from './research.js';
import { readingLimits, taskBudget } from './reading-budget.js';
import { readChapters, verifiedCitations } from './chapter-reading.js';
import { assistantInputLimit, assistantInstructions, validAssistantContext, sourceDigest, storyMessages } from '../../../shared/story-memory.js';

// Ask Memory reads the two active descriptions as evidence. Resolve names
// without executing card macros or pulling in prompts, notes or other cards.
function activeDescriptions() {
    const character = characters[this_chid];
    const characterName = character?.name || name2;
    const profiles = [
        { source: 'persona', name: name1, description: power_user.persona_description },
        { source: 'character', name: characterName, description: character?.description ?? character?.data?.description },
    ];
    return profiles.filter(row => typeof row.description === 'string' && row.description.trim()).map(row => ({
        ...row,
        description: row.description.trim().replace(/\{\{\s*(user|char)\s*\}\}/gi, (_, key) => key.toLowerCase() === 'user' ? name1 : characterName),
    }));
}

function connection(profile, plan) {
    if (plan) return { provider: 'ChatGPT', requested: plan.name, modelId: plan.model, effort: plan.effort };
    if (profile) {
        const selected = ConnectionManagerRequestService.getProfile(profile);
        if (!ConnectionManagerRequestService.isProfileSupported(selected)) throw new Error('Choose a supported Chat Completion profile.');
        return { provider: selected.api, requested: selected.model };
    }
    return { provider: oai_settings.chat_completion_source, requested: getChatCompletionModel() };
}

export function watchRoute(session) {
    const plan = assistantPlan(session);
    const profile = assistantProfile(session);
    return sourceDigest([plan?.id, plan?.model, profile, connection(profile, plan), destinations(session), user_avatar]);
}

// An optional, single small classification. No history, private chat with Damon,
// other chapters, notes, or automatic follow-up requests.
export async function watchScene(session, route, turns, signal) {
    const plan = assistantPlan(session);
    const profile = assistantProfile(session);
    const receipt = connection(profile, plan);
    const { books } = await reviewBooks(session, 'watch', signal);
    const limits = await limitsFor(plan, profile, receipt, session.assistant.contextTokens, 'watch', signal);
    const terms = keywords(turns.map(t => t.text).join(' '));
    const rank = e => [...keywords(e.title + ' ' + e.content)].filter(k => terms.has(k)).length;
    const items = books[0].entries.map(e => ({ ...e, score: rank(e) })).sort((a, b) => b.score - a.score);
    const input = { stage: 'watch', mode: 'ask', recent: turns.map(t => ({ ...t, text: t.text.slice(-1800) })),
        excerpts: items.slice(0, 4).map(e => ({ title: e.title.slice(0, 100), text: e.content.slice(0, 700) })) };
    await fitQuestion(input, limits.budget);
    const charge = taskBudget(session.assistant.taskTokens, getTokenCountAsync, signal, () => {});
    signal.throwIfAborted();
    checkAssistant(session);
    if (watchRoute(session) !== route) return;
    const result = await complete(plan, profile, input, receipt, signal, 220, charge);
    const flag = result.findings?.[0];
    if (['contradiction', 'event', 'flashback'].includes(flag?.kind) && typeof flag.why === 'string' && flag.why.trim()) {
        const row = turns.find(t => t.new && t.index === flag.index) ?? (flag.kind === 'flashback' ? null : turns.at(-1));
        if (!row) return;
        const text = row.text.slice(-1800);
        const quote = typeof flag.quote === 'string' ? flag.quote.trim() : '';
        if (flag.kind === 'flashback' && (!text.includes(quote) || !narratedEvent(quote))) return;
        const matched = quote && text.includes(quote) ? quote : text;
        const source = { index: row.index, offset: row.text.length - text.length + text.indexOf(matched), length: matched.length };
        return { kind: flag.kind, why: flag.why.trim().slice(0, 180), source };
    }
}

async function relevantEntries(session, book, question, signal, chapter) {
    if (!book || !world_names.includes(book)) return [];
    const { data } = await readWorldInfoRevision(book, signal);
    const review = /\b(?:summaries|memories)\b/i.test(question)
        && /\b(?:review|trim|shorten|optimi[sz]e|compress|tokens?|condense|duplicates?)\b/i.test(question);
    const verified = await summaries(session, book, question, signal, { chapter, data, review });
    const words = keywords(question);
    const eligible = lorebookEligibility();
    const notes = Object.values(data.entries).filter(row => row?.content && !isMemoryEntry(row) && eligible(row)).map(row => {
        const terms = keywords([row.comment, row.content, row.key].join(' '));
        const hits = [...terms].filter(word => words.has(word)).length;
        if (!hits) return null;
        return { uid: row.uid, title: row.comment, content: row.content, constant: !!row.constant, rank: hits * 5 + Number(row.constant) + Math.min(row.content.length / 3000, 1) };
    }).filter(Boolean).sort((a, b) => b.rank - a.rank);
    const memories = verified.map(row => ({ uid: row.uid, file: row.file, title: row.title, content: row.text }));
    return chapter && memories.length ? memories : [...memories, ...notes].slice(0, 6);
}

function validateProposal(change, settings, entries, book, input) {
    if (!change || typeof change !== 'object') return;
    if (change.settings && input.settings) return settingProposal(change.settings, input.settings, input.availableBooks);
    if (input.settings && Number.isSafeInteger(change.interval)) {
        const patch = { interval: change.interval, creation: change.auto === true ? 'auto' : 'remind' };
        if (change.book && change.book !== settings.book) patch.book = change.book;
        return settingProposal(patch, input.settings, input.availableBooks);
    }
    if (['summary', 'arc', 'chapter', 'flashbacks', 'links', 'memory', 'recall', 'inspector',
        'lorebooks', 'interface', 'tracker', 'appearance', 'model'].includes(change.open)) return { open: change.open };
    if (typeof change.draft === 'string' && change.draft.trim() && change.draft.length <= 24000) return { draft: change.draft.trim() };
    const original = entries.find(entry => entry.uid === change.uid);
    if (original && !original.truncated && typeof change.content === 'string' && change.content.trim() && change.content.length <= 24000) {
        return { uid: original.uid, book, title: original.title, before: original.content, content: change.content };
    }
}

export async function applyEdit(session, proposal) {
    checkSession(session);
    const { data, revision } = await readWorldInfoRevision(proposal.book);
    const entry = data.entries[proposal.uid];
    if (!entry || entry.content !== proposal.before || entry.comment !== proposal.title) throw new Error('The original changed. Request a fresh edit.');
    entry.content = proposal.content;
    checkSession(session);
    await commitWorldInfoRevision(proposal.book, data, revision);
}

async function referenceCatalog(session, book, signal) {
    if (!world_names.includes(book)) throw new Error('Choose the Assistant Lorebook containing the entries to reference.');
    const [{ data, revision }, selection] = await Promise.all([readWorldInfoRevision(book, signal), selectedReferences(session, signal)]);
    if (selection.notice) throw new Error(selection.notice);
    return { revision, refs: selection.refs, options: referenceOptions(data, book, selection.refs) };
}

function referenceProposal(change, book, catalog) {
    if (!change) return;
    const { references, checked } = change;
    if (typeof checked !== 'boolean' || !Array.isArray(references) || !references.length
        || references.some(uid => typeof uid !== 'string' && !Number.isSafeInteger(uid))) {
        throw new Error('Could not identify the requested references. Ask again using the entry titles.');
    }
    const ids = new Set(references.map(String));
    const matches = catalog.options.filter(option => ids.has(option.uid));
    if (matches.length !== ids.size) throw new Error('An entry was missing from the selected Lorebook. Check the titles and try again.');
    const changes = matches.filter(option => option.checked !== checked);
    if (changes.length) return { book, revision: catalog.revision, references: changes, checked };
}

export async function applyReferences(session, proposal) {
    checkSession(session);
    const { book, revision, references, checked } = proposal;
    const [catalog, saved] = await Promise.all([
        referenceCatalog(session, book), recallRequest(session, 'chats', { scopeOnly: true }),
    ]);
    checkSession(session);
    if (catalog.revision !== revision) throw new Error('This Lorebook changed. Ask again to review the current entries.');
    if (JSON.stringify(saved.summaries?.referenceEntries) !== JSON.stringify(session.metadata.chloMemoryBooks?.referenceEntries)) {
        throw new Error('The saved references changed. Reload this chat before applying changes.');
    }
    const next = setReferenceChecks(catalog.refs, book, references.map(row => row.uid), checked);
    await saveReferenceSelection(session, next, async () => {
        const { summaries } = await recallRequest(session, 'chats', { scopeOnly: true });
        checkSession(session);
        if (JSON.stringify(summaries?.referenceEntries) !== JSON.stringify(next)) throw new Error('Could not verify the saved references. Check Story Memory.');
    });
}

export async function chapterTurns(session, file, range, signal) {
    checkSession(session);
    if (file === session.file) {
        if (range && range.end >= chat.length) throw new Error('That message range is outside the current chapter.');
        return storyMessages(chat, range?.start, range?.end);
    }
    const link = recallScope(session).links.find(row => row.file === file);
    const result = await recallRequest(session, 'transcript', {
        chapter: file, range, integrity: session.metadata.integrity, identity: link?.identity,
    }, signal);
    return result.turns;
}

async function originals(session, request, signal) {
    const passages = [];
    const readings = [];
    for (const file of request.files) {
        const { range } = request;
        const turns = await chapterTurns(session, file, range, signal);
        if (!turns.length) throw new Error('There are no story messages in the requested selection.');
        readings.push({
            file, kind: range ? 'range' : 'chapter', count: turns.length,
            start: turns[0].index, end: turns.at(-1).index, digest: sourceDigest(turns),
        });
        for (const { index, speaker, user, text } of turns) {
            passages.push({ file, index, speaker, role: user ? 'user' : 'character', text });
        }
    }
    return { passages, readings, sources: [] };
}

async function lookup(session, linked, chapter, question, settings, signal) {
    const mode = settings.automatic === 'meaning' ? 'meaning' : 'words';
    const archive = linked.length && chapter !== session.file
        ? await recallRequest(session, 'search', { linked: true, chapter, query: question, mode, embedding: settings.embedding, overview: chapter ? 'conversation' : false }, signal)
        : { results: [] };
    const results = archive.results.slice(0, 6);
    return {
        readings: [],
        passages: results.map(({ file, index, name, role, text, reason }) => ({ file, index, speaker: name, role, text, reason })),
        sources: results.map(sourcePointer),
    };
}

async function complete(plan, profile, input, receipt, signal, responseTokens, charge) {
    const used = new Set(receipt.consulted);
    if (input.stage === 'followup') used.add('Saved review');
    if (input.summary?.book) used.add(input.summary.book);
    if (input.history?.length) used.add('Conversation');
    if (input.guide) used.add('ChloLirium guide');
    if (input.awareness) used.add('Request context');
    if (input.awareness?.frontend?.extensions) used.add('Installed extensions');
    if (input.awareness?.frontend?.drawers) used.add('Open panels');
    if (input.savedChats) used.add('Saved chat titles');
    if (input.tools?.length) used.add('Available tools');
    if (input.personalMemory?.length) used.add('Personal memory');
    if (input.privateRules) used.add('Rules');
    if (input.profiles?.length) used.add('Descriptions');
    if (input.recent?.length) used.add('Recent messages');
    for (const row of input.reading ?? []) used.add(row.file.replace(/\.jsonl$/, ''));
    for (const row of input.passages ?? []) if (row.file) used.add(row.file.replace(/\.jsonl$/, ''));
    for (const row of input.books ?? []) used.add(row.book);
    for (const row of input.bookEntries ?? []) used.add(row.book);
    if (input.entries?.length || input.contents?.length || input.referenceOptions?.length) used.add(input.selectedBook);
    for (const row of input.catalog ?? []) used.add(row.book || row.name);
    if (input.configuration) used.add('Preset · ' + input.configuration.active);
    if (input.tracker || input.trackerStatus) used.add('Story Tracker');
    if (input.extensionSettings) used.add('Extension settings');
    if (input.settings || input.savedSettings?.length) used.add('Memory settings');
    if (input.appearance) used.add('Appearance');
    if (input.sharedPrompt) used.add('Shared prompt');
    if (input.selectedMessage) used.add('Selected message');
    if (input.prompts?.length && !input.sharedPrompt) used.add('Prompt metadata');
    if (input.routines?.length) used.add('Routines');
    if (input.agents?.length) used.add('Agents');
    if (input.selection) used.add('Selection');
    if (input.workspace?.panel) used.add(input.workspace.panel);
    receipt.consulted = [...used].filter(Boolean);
    const content = JSON.stringify(input);
    const finish = await charge(input.stage, content, responseTokens);
    let text, packet;
    if (plan) {
        packet = await askWithPlan(plan, content, signal);
        text = packet.text;
    } else {
        packet = await requestMemoryCompletion(profile, [{ role: 'system', content: assistantInstructions(input.stage) },
            { role: 'user', content }], responseTokens, signal, true);
        text = extractMessageFromData(packet, 'openai')?.trim();
    }
    signal.throwIfAborted();
    if (!text || packet.choices?.[0]?.finish_reason === 'length') throw new Error('The Assistant did not return a complete answer.');
    receipt.usage = finish(packet, text);
    if (input.awareness) {
        receipt.awareness = structuredClone(input.awareness);
        receipt.matches = (input.passages ?? []).map(row => row.reason).filter(Boolean);
    }
    (receipt.activity ??= []).push(recordActivity(input));
    let response;
    try {
        response = JSON.parse(text.replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, ''));
    } catch {
        response = { answer: text };
    }
    if (typeof packet.model === 'string' && packet.model.trim()) receipt.model = packet.model.trim();
    return { answer: typeof response?.answer === 'string' ? response.answer : text, proposal: response?.proposal, issues: response?.issues, citations: response?.citations, findings: response?.findings, revisit: response?.revisit, lookup: response?.lookup, title: response?.title };
}

async function limitsFor(plan, profile, receipt, requested, stage, signal) {
    const model = !plan && receipt.provider === oai_settings.chat_completion_source
        && model_list.find(row => row.id === receipt.requested);
    const advertised = plan ? await planWindow(plan, signal, requested === 'maximum')
        : Number(model?.context_length ?? model?.max_context_length ?? model?.max_model_len);
    const fallback = plan ? 96000 : profile ? 32768 : Number(oai_settings.openai_max_context) || 32768;
    const limits = readingLimits(requested, advertised, fallback, stage, !!plan);
    receipt.context = limits.context;
    receipt.fallback = limits.fallback;
    receipt.maximum = requested === 'maximum';
    return limits;
}

// Budget applies to outgoing Assistant requests only. Prefer the selected
// evidence over older exchanges. Never truncate a catalog or exact range.
async function fitQuestion(input, budget) {
    const fits = async () => {
        describeRequest(input);
        const text = JSON.stringify(input);
        if (text.length > assistantInputLimit) return false;
        if (new TextEncoder().encode(text).length <= budget) return true;
        const tokens = await getTokenCountAsync(text);
        return tokens > 0 && tokens <= budget;
    };
    const history = input.history;
    const fit = () => fitDialogue(input, history, fits);
    if (await fit()) return;
    if (input.personalMemory) {
        delete input.personalMemory;
        if (await fit()) return;
    }
    for (const key of ['recent', 'entries', 'passages']) {
        while (input[key]?.length > 1) {
            input[key] = key === 'recent' ? input[key].slice(1) : input[key].slice(0, -1);
            if (await fit()) return;
        }
    }
    throw new Error('This question and its sources exceed the Assistant context. Increase it in Assistant settings or narrow the request.');
}

const reviewBook = /\b(?:review|audit|analy[sz]e|scan|read|check)\s+(?:(?:my|the|this)\s+)?(?:whole|entire|full) (?:selected |assistant )?lorebook\b|\b(?:lorebook\b.*\b(?:duplicates?|contradictions?)|(?:duplicates?|contradictions?)\b.*\b(?:my|the|selected|entire) lorebook)\b/iu;
const writeSummary = /\b(?:create|make|write|generate|save|add|draft)\s+(?:(?:me|a|the|new|story|next|another)\s+)*summary\b|\bsummari[sz]e\b.*\b(?:save|add|lorebook)\b|(?:создай|сделай|запиши|сохрани).*?(?:резюме|саммари|сводк)/iu;

export async function applyProposal(session, item, widget, choice = 0) {
    await syncAssistant(session, 'check');
    if (!sameOrigin(session, item) || item.readOnly || session.assistant.thread.at(-1) !== item || item.applied) throw new Error('Review the most recent request.');
    const { proposal } = item;
    checkAssistant(session);
    if (session.access === 'ask') throw new Error('This request is discussion only.');
    if (['rules', 'specialist'].includes(proposal.tool)) throw new Error('Use the dedicated approval control.');
    if (proposal.tool) await applyTask(item, choice, session);
    else if (proposal.contextTokens !== undefined) {
        if ((session.assistant.contextTokens || 0) !== proposal.previousLimit) throw new Error('The Assistant context has changed. Request a fresh review.');
    } else if (proposal.widget) widget.apply(proposal);
    else if (proposal.plan) await applyPlan(session, proposal);
    else if (proposal.changes) await applySettings(session, proposal);
    else if (proposal.references) await applyReferences(session, proposal);
    else await applyEdit(session, proposal);
    if (session.assistant.thread.at(-1) === item) await syncAssistant(session, 'applied');
}

// Capture only labels and settings in the private widget. Evidence and
// history are counted separately after the exact request has been fitted.
function observeRequest(session, view, widget, target, receipt, scope, retrieval, linkedChapters) {
    const { includeDescriptions = true, contextTokens, rules, taskTokens } = session.assistant;
    const screen = screenContext(view, session, target);
    const prefs = companion();
    const ui = appearance();
    const style = widget.appearance();
    const current = {
        provider: receipt.provider, model: receipt.modelId ?? receipt.requested, reasoning: receipt.effort ?? 'default',
        context: contextTokens || 'auto', taskBudget: taskTokens || 'unlimited',
        descriptions: includeDescriptions, replyLength: prefs.length, quiet: prefs.quiet,
        personalMemory: session.personal?.settings?.enabled, memoryMode: session.personal?.settings?.mode,
        theme: ui.theme, chatPosition: ui.position, accent: ui.accent, lorebookWidth: ui.loreWidth,
        widgetLayout: style.layout, widgetSide: style.side, widgetOpacity: style.opacity, widgetBlur: style.blur,
        retrieval: session.frontend ? undefined : preferences(session).automatic,
    };
    receipt.ruleStamp = sourceDigest([rules || '', prefs.voice]);
    const awareness = {
        ...scope, screen, frontend: frontendContext(session, session.outgoing?.question), reminders: visibleReminders(session.outgoing?.reminders), settings: current, view: screen.view, contextLimit: receipt.context,
        taskBudget: current.taskBudget, linkedChapters, retrieval,
    };
    const prior = session.assistant.thread.findLast(row => row.receipt?.usage);
    compareWithPrevious(awareness, receipt, prior, session.assistant.origin);
    return awareness;
}

// Follow-ups use one read-only request at most. Only historical findings
// from the selected review are evidence. The entire dialogue accompanies it.
async function followUp(session, question, request, signal, progress, widget, options) {
    const { item } = request;
    const followUpTo = reviewKey(item);
    const reply = { question, followUpTo, readOnly: true, sources: [], answer: request.answer,
        receipt: { provider: 'Local record', topic: 'followup', consulted: ['Review history'] } };
    if (!reply.answer) {
        const profile = assistantProfile(session);
        const plan = assistantPlan(session);
        const receipt = connection(profile, plan);
        receipt.route = plan?.id || profile || '';
        receipt.topic = 'followup';
        progress('Using saved findings…');
        const { contextTokens, rules, taskTokens } = session.assistant;
        const limits = await limitsFor(plan, profile, receipt, contextTokens, 'followup', signal);
        const charge = taskBudget(taskTokens, getTokenCountAsync, signal, progress);
        const { history, scope } = selectHistory(session.assistant.thread);
        const awareness = observeRequest(session, options.view, widget, options.target, receipt, scope, 'saved review only',
            session.metadata.chloRecall?.links?.length || 0);
        const review = { question: item.question, scope: reviewScope(item), answer: item.answer, findings: item.continuity?.rows,
            notes: item.researchNotes?.map(({ source, answer }) => ({ source, answer })) };
        const input = { question, stage: 'followup', mode: 'ask', awareness, replyStyle: replyStyle(), privateRules: rules || undefined, review, history };
        // Keep all notes together if the full report exceeds the context.
        try {
            await fitQuestion(input, limits.budget);
        } catch (error) {
            if (!review.notes?.length || error.name === 'AbortError') throw error;
            delete review.answer;
            input.history = history;
            await fitQuestion(input, limits.budget);
        }
        await syncAssistant(session, 'check', {}, signal);
        checkAssistant(session);
        const active = connection(profile, plan);
        if (active.provider !== receipt.provider || active.requested !== receipt.requested) throw new Error('The Assistant model changed. Ask again.');
        const response = await complete(plan, profile, input, receipt, signal, limits.responseTokens, charge);
        reply.answer = response.answer;
        reply.receipt = receipt;
    }
    checkAssistant(session);
    return syncAssistant(session, 'append', { reply }, signal);
}

export async function ask(session, question, index, book, signal, progress, widget, options = {}) {
    await syncAssistant(session, 'check', {}, signal);
    checkAssistant(session);
    const thread = session.assistant.thread;
    const local = !options.target && !options.force && !options.share && !options.routine
        && localAnswer(question, session, options.view, thread);
    if (local) return syncAssistant(session, 'append', { reply: { question, answer: local, sources: [], readOnly: true,
        receipt: { provider: 'Local record', consulted: ['Current workspace'] } } }, signal);
    const conversational = !options.target && !options.force && !options.share && !options.routine
        && (greeting(question, widget.name()) || (capability(question) && taskFor(question) !== 'appearance'));
    if (conversational) {
        return withPersonalMemory(session, question, { ...options, force: 'frontend' }, signal, personal =>
            answerQuestion(session, question, index, book, signal, progress, widget, { ...options, force: 'frontend', conversational }, personal));
    }
    const intent = reviewIntent(question);
    if (intent && session.frontend) throw new Error('Open the character chapter to review it.');
    if (intent) return answerQuestion(session, question, index, book, signal, progress, widget, { intent, view: options.view, reminderId: options.reminderId }, () => ({}));
    const request = researchRequest(question, thread, { ...options, expectedFiles: session.frontend ? [] :
        [session.file, ...(recallScope(session).file ? index.links.map(row => row.file) : [])] });
    if (request) return followUp(session, question, request, signal, progress, widget, options);
    return withPersonalMemory(session, question, options, signal, (personal, direct) =>
        answerQuestion(session, question, index, book, signal, progress, widget, options, personal, direct));
}

async function answerQuestion(session, question, index, book, signal, progress, widget, { target, share = false, force, view, intent, reminderId, conversational }, personal, direct) {
    const frontend = session.frontend;
    if (frontend && (share || ['tracker', 'message'].includes(target?.kind))) throw new Error('Open a character chat to use story data.');
    const settings = frontend ? {} : preferences(session);
    const { includeDescriptions = true, contextTokens, rules } = session.assistant;
    const linked = !frontend && recallScope(session).file ? index.links : [];
    const customize = /\b(?:(?:your|assistant|damon[’']s?|the|my|this) widget|(?:your|assistant|damon[’']s) context(?: limit| window| size| budget)?|move yourself|widget (?:color|layout|opacity|width))\b/iu.test(question);
    const last = session.assistant.thread.at(-1);
    const previous = last && sameOrigin(session, last) && !last.remote ? last : undefined;
    const destination = !intent && !target && !force && destinationFor(question);
    const requested = !intent && !force && !customize && taskFor(question, target, previous?.task);
    const namedAgent = /^(?:(?:hey )?damon[,! ]+)?(?:(?:please|can you|could you|would you) )?(?:run|ask|use|call|start) /i.test(question)
        && session.assistant.agents?.some(agent => namedBook(question, agent.name));
    const explain = !asksForChat(question) && !namedAgent && !['specialist', 'extension'].includes(requested) && !intent && !target && !share && !force && !customize
        && (assistantQuestion(question) || knowledgeTopic(question) || (previous?.receipt?.topic === 'assistant' && continuesTopic(question)));
    const bookTarget = target?.kind === 'book' ? { ...target, book: target.book || settings.book } : null;
    const directMove = bookTarget && isOrganization(question + ' entry') && /\b(move|delete|transfer|relocate)\b/i.test(question);
    let task = intent ? null : explain ? 'frontend' : force || (namedAgent ? 'specialist' : !directMove && requested);
    if (destination || (!intent && !force && !target && listingChats(question))) task = 'frontend';
    const organize = !customize && !task && (directMove || isOrganization(question));
    const automatic = !intent && !task && !customize && !organize && !target;
    const references = automatic && !frontend && referenceRequest(question);
    if (automatic && !references && !writeSummary.test(question) && /\b(?:lorebooks?|entries|entry)\b/i.test(question)) {
        const named = world_names.some(name => namedBook(question, name));
        const selected = book && /\b(?:check|inspect|read|review|audit|search)\s+(?:my |the |this |selected |assistant )*lorebook\b/i.test(question);
        if (named || (selected && !reviewBook.test(question))) task = 'books';
    }
    const review = automatic && !references && !task && reviewBook.test(question);
    const focus = automatic && !frontend && !share && !task && !review && !references && replyFocus(question);
    const topic = conversational || explain || listingChats(question) ? 'general'
        : focus || target?.kind === 'message' || asksForChat(question) ? 'story' : questionTopic(question, {
            previous: previous?.receipt?.topic, hasBook: !!book,
            mentionsCharacter: !frontend && [name1, name2].some(name => name && !/^(?:you|user|me|I|Damon)$/i.test(name) && namedBook(question, name)),
        });
    const lookupAllowed = automatic && !focus && !task && !share && !review && !references;
    const combined = ['books', 'writing'].includes(task) && /\b(?:chats?|chapters?)\b/i.test(bookStoryRequest(question));
    const selectedStory = lookupAllowed || combined
        ? await storyRequest(session, combined ? bookStoryRequest(question) : question, signal, combined ? 'story' : topic) : undefined;
    const remote = combined && !selectedStory?.clarify ? undefined : selectedStory;
    if (remote?.clarify) {
        return syncAssistant(session, 'append', { reply: { question, answer: remote.clarify, sources: [],
            clarification: true, receipt: { provider: 'Story selection' } } }, signal);
    }
    if (lookupAllowed && !remote && topic === 'general') task = 'frontend';
    if (frontend && !remote) {
        if (!task && !organize && !customize && !review) task = 'frontend';
        if (task === 'tracker') task = 'extension';
        if (task && !['frontend', 'books', 'writing', 'appearance', 'preset', 'routine', 'extension', 'rules', 'specialist'].includes(task)) {
            throw new Error('Open a character chat to work with a character’s story.');
        }
    }
    const settingsOnly = topic === 'settings';
    const request = remote ? { files: remote.selected.map(row => row.title) } : {};
    if (!focus && !intent && !remote && !frontend && !task && !customize && !organize && !review && !references && topic === 'story') {
        Object.assign(request, chapterRequest(question, session.file, linked));
        if (!request.files) {
            const files = extendedRead(question, linked, session.file);
            if (files) request.files = request.chapter ? [request.chapter] : files;
        }
    }
    const profile = assistantProfile(session);
    const plan = assistantPlan(session);
    const receipt = connection(profile, plan);
    receipt.route = plan?.id || profile || '';
    const stage = intent ? 'continuity' : task ? 'tool-' + task : customize ? 'widget' : organize ? 'organize' : references ? 'references'
        : request.files ? 'originals' : review ? 'review' : 'search';
    const { story, trackerStatus, appHelp, historyTopic } = sourcePlan(stage, question, topic, session.group, previous?.receipt?.topic);
    const context = await personal({ story, remote });
    context.replyStyle = replyStyle();
    signal.throwIfAborted();
    checkAssistant(session);
    receipt.topic = explain ? 'assistant' : historyTopic;
    const follow = continuesTopic(question);
    const dialogue = task === 'frontend' && topic === 'general' && !story && !target && !share;
    const includePreviews = !conversational && !focus && (intent || reminderId || /\b(?:reminder|flashback|notification|suggestion|that scene)\b/i.test(question));
    const { history, scope } = selectHistory(session.assistant.thread, !!includePreviews);
    const limits = await limitsFor(plan, profile, receipt, contextTokens, stage, signal);
    const privateRecall = explain && privateQuestion(question);
    const source = intent ? 'continuity review' : remote ? 'named story' : story ? 'story'
        : privateRecall ? 'private discussion only' : explain ? 'technical help only' : dialogue ? 'conversation' : stage;
    context.awareness = observeRequest(session, view, widget, target, receipt, scope, source, linked.length);
    if (!includePreviews) delete context.awareness.reminders;
    if (task === 'frontend' && !conversational && listingChats(question)) context.savedChats = await chatDirectory(signal);
    const pending = session.assistant.reading;
    const saved = pending?.question === question ? pending : undefined;
    if (saved && stage !== saved.stage) {
        throw new Error('Restore the original tool to resume this review.');
    }
    const charge = taskBudget(session.assistant.taskTokens, getTokenCountAsync, signal, progress, saved?.usage);
    const send = async data => {
        signal.throwIfAborted();
        await syncAssistant(session, 'check', {}, signal);
        checkAssistant(session);
        const active = connection(profile, plan);
        if (active.provider !== receipt.provider || active.requested !== receipt.requested) {
            throw new Error('The Assistant model changed. Check the connection and ask again.');
        }
        const tokens = data.stage === 'section' ? limits.sectionTokens : limits.responseTokens;
        if (session.access === 'ask') data.mode = 'ask';
        const result = await complete(plan, profile, data, receipt, signal, tokens, charge);
        if (data.mode === 'ask') delete result.proposal;
        return result;
    };
    // Promote the checkpoint to saved findings with the final reply.
    // Keep the activity from completed sections when resuming.
    let finishedRead = saved?.stamp;
    if (saved?.activity) receipt.activity = saved.activity.slice();
    const checkpoint = {
        saved,
        route: [receipt.provider, receipt.route, plan?.model ?? receipt.requested],
        async save(part) {
            checkAssistant(session);
            const reading = { ...part, question, stage, access: session.access, usage: receipt.usage, activity: receipt.activity };
            await syncAssistant(session, 'checkpoint', { reading }, signal);
            finishedRead = part.stamp;
        },
    };
    const read = data => {
        if (saved) {
            progress('Restoring findings…', saved.usage);
            receipt.usage = saved.usage;
        }
        return readChapters(data, { ...limits, count: getTokenCountAsync, progress, signal, send, checkpoint,
            occupied: Boolean(pending && !saved) });
    };
    if (intent) {
        const { main, flash, memory, books, stamps, summary } = await reviewBooks(session, intent, signal);
        const focus = reminderId && reminderSource(session, 'flash', reminderId);
        if (reminderId && !focus) throw new Error('This reminder changed. Check the current passage again.');
        const range = focus ? { start: focus.index, end: focus.index } : undefined;
        const { readings, passages } = summary ? { readings: [], passages: [] } : await originals(session, { files: [session.file], range }, signal);
        if (focus) {
            passages[0].text = focus.text;
            passages[0].fragment = true;
            question = 'Check only the suggested passage in message #' + focus.index + ' for a new flashback.';
        }
        const reading = readings.map(({ file, count, kind, start, end }) => ({ file, count, kind, start, end }));
        const workspace = whereabouts(session, { character: view?.character, persona: view?.persona, story: view?.story });
        const targets = sourceDigest({ main, flash, memory });
        // A notification checks one excerpt against the closest existing
        // memories. Duplicate validation below still sees the complete book.
        const evidence = focus ? books.map(book => ({
            book: book.book,
            entries: rankMemories(book.entries.map(row => ({ ...row, text: row.content })), focus.text)
                .map(({ uid, title, era, content }) => ({ uid, title, era, content: content.slice(0, 1800), truncated: content.length > 1800 })),
        })) : books;
        const response = await read({ question, stage, intent, history, awareness: context.awareness, mode: session.access, main, flash, books: evidence, summary, reading,
            passages, workspace, privateRules: rules || undefined, replyStyle: context.replyStyle });
        checkAssistant(session);
        if (targets !== sourceDigest(destinations(session))) throw new Error('Book assignments changed during the review. Please try again.');
        if (focus && !reminderSource(session, 'flash', reminderId)) throw new Error('The suggested passage changed. Review again.');
        const editable = session.access !== 'ask' && !response.reviewOnly;
        const { rows, answer } = reviewFindings(response.findings, { books, main, flash, passages, summary, intent, editable, limited: response.reviewOnly });
        const names = books.map(row => row.book);
        if (summary) names.push(summary.book);
        receipt.topic = 'story';
        const scope = summary ? summary.title : focus ? 'Excerpt from #' + focus.index + ' · ' + evidence[0].entries.length + ' matching entries' : readings[0].count + ' story messages';
        const continuity = { intent, rows, stamps, targets };
        if (summary) {
            const { book, uid, title, content } = summary;
            continuity.summaryDigest = sourceDigest({ book, uid, title, content });
        }
        const note = response.reviewOnly ? ' The books needed separate passes. This report is read-only.' : '';
        return syncAssistant(session, 'append', { finishedRead, reply: { question, answer: scope + ' · ' + names.join(', ') + '\n' + answer + note,
            continuity, readOnly: !editable, receipt, readings, books: names, sources: [], parts: response.parts } }, signal);
    }
    if (remote) {
        const { readings, passages, settings: savedSettings } = await readStories(remote, signal);
        const { intent, ...selection } = remote;
        const reading = readings.map(({ file, count, kind, start, end }) => ({ file, count, kind, start, end }));
        const data = { question: intent ? intent + '\nSelected story: ' + question : question, stage: 'originals', mode: 'ask', replyStyle: context.replyStyle, reading, passages, chapters: request.files,
            history, awareness: context.awareness };
        if (savedSettings.length) {
            data.savedSettings = savedSettings;
            receipt.consulted = request.files.map(file => file.replace(/\.jsonl$/, ''));
        }
        if (context.personalMemory) data.personalMemory = context.personalMemory;
        if (rules) data.privateRules = rules;
        const response = await read(data);
        checkAssistant(session);
        const citations = verifiedCitations(response, passages, readings);
        return syncAssistant(session, 'append', { finishedRead, reply: { question, answer: response.answer, receipt, sources: [],
            remote: selection, readings, citations, parts: response.parts, readOnly: true } }, signal);
    }
    if (story && !focus && !selectedStory && task !== 'prompt') {
        context.workspace = { ...whereabouts(session, view), linkedChapters: linked.map(row => row.file) };
    } else if (appHelp && view?.panel) context.workspace = { panel: view.panel };
    if (explain || (task === 'frontend' && appHelp)) {
        const query = explain && follow ? previous?.question + ' ' + question : question;
        context.guide = guideFor(privateRecall ? 'Conversation history ' + query : query);
    }
    if (destination) context.navigation = 'An Open button will appear below this answer.';
    const priorExchange = session.assistant.thread.findLast(row => row.receipt?.usage);
    if (explain) {
        const prior = priorExchange?.receipt;
        if (prior?.awareness) {
            const { view, retainedExchanges, exchangesIncluded, excerpts, recentMessages } = prior.awareness;
            context.previousRequest = { scope: { view, retainedExchanges, exchangesIncluded, excerpts, recentMessages } };
        }
        if (!privateRecall && !frontend) {
            const books = destinations(session);
            context.awareness.assignedBooks = Object.keys(books).filter(key => books[key]);
            context.awareness.searchMode = settings.automatic;
            if (/\b(?:which|who|name|active|current)\b.*\b(?:character|persona|book|chapter|chat)\b/i.test(question)) {
                context.workspace = whereabouts(session, view);
            }
            if (/\b(?:last (?:answer|response|reply)|previous request|why did you|so many tokens)\b/iu.test(question)) {
                const prior = last?.receipt;
                if (prior?.usage) context.previousRequest = {
                    tokens: prior.usage.tokens, estimated: prior.usage.estimated, scope: context.previousRequest?.scope,
                    estimates: prior.usage.split?.shares, matches: prior.matches,
                };
            }
        }
    }
    if (rules) context.privateRules = rules;
    if (direct) receipt.direct = true;
    if (frontend) context.scope = 'Frontend';
    const dispatch = async data => {
        data.history = history;
        const remaining = session.assistant.taskTokens ? session.assistant.taskTokens - (receipt.usage?.tokens ?? 0)
            - limits.responseTokens - Math.ceil(assistantInstructions(data.stage).length / 3) - 80 : Infinity;
        await fitQuestion(data, remaining > 0 ? Math.min(limits.budget, remaining) : limits.budget);
        return send(data);
    };
    // The same reads are discoverable from ordinary conversation, including
    // technical questions. Extra evidence is requested only when needed.
    const extraSources = [];
    let extraRead;
    const single = async data => {
        Object.assign(data, context);
        const available = [];
        if (task === 'frontend' && !conversational && !privateRecall && !target && !share) {
            if (!data.awareness.frontend.drawers) available.push('interface');
            if (!data.savedChats) available.push('saved chat titles');
            available.push('read chat');
            if (!data.awareness.frontend.books) available.push('lorebooks');
            if ((!frontend || session.group) && chat.length && !data.recent?.length) available.push('recent scene');
            if (linked.length) available.push('linked excerpts');
            if (!frontend) {
                available.push('tracker status');
                if (book && world_names.includes(book)) available.push('lorebook entries');
                if (includeDescriptions) available.push('profiles');
            }
        }
        // Each evidence source can be requested once per turn. Every pass is
        // charged against the same budget and checked against the live session.
        while (true) {
            if (available.length) data.availableReads = [...available];
            let response = await dispatch(data);
            if (data.passages && extraSources.length) extraSources.length = data.passages.length;
            if (!available.includes(response.lookup)) {
                if (!data.readResult) return response;
                return { answer: response.answer || 'I could not establish that from the available evidence.' };
            }
            checkAssistant(session);
            signal.throwIfAborted();
            data.mode = 'ask';
            // Let Damon resolve an unfamiliar title and open that chat in the
            // same turn. Never carry the full directory into a chapter read.
            if (response.lookup === 'saved chat titles') {
                data.readResult = data.awareness.retrieval = response.lookup;
                data.savedChats ??= await chatDirectory(signal);
                data.availableReads = ['read chat'];
                progress('Checking saved chat titles…', receipt.usage);
                response = await dispatch(data);
                if (response.lookup !== 'read chat') return { answer: response.answer };
                checkAssistant(session);
                signal.throwIfAborted();
            }
            available.splice(available.indexOf(response.lookup), 1);
            delete data.availableReads;
            data.readResult = data.awareness.retrieval = response.lookup;
            if (response.lookup === 'interface') {
                Object.assign(data.awareness.frontend, inspectFrontend(session));
            } else if (response.lookup === 'lorebooks') {
                data.awareness.frontend.books = [...world_names];
            } else if (response.lookup === 'profiles') {
                data.profiles = activeDescriptions();
            } else if (response.lookup === 'lorebook entries') {
                data.selectedBook = book;
                const subject = [question, ...(data.recent ?? []).map(row => row.text)].join(' ');
                const entries = await relevantEntries(session, book, subject, signal);
                data.entries = entries.map(({ uid, title, content }) => ({ uid, title, content: content.slice(0, 2500), truncated: content.length > 2500 }));
            } else if (response.lookup === 'read chat') {
                delete data.savedChats;
                const title = typeof response.title === 'string' ? response.title.trim() : '';
                const remote = title && await storyRequest(session, 'Read ' + title + ' chat', signal, 'story', title);
                if (!remote?.selected?.length) {
                    if (title || (frontend && !session.group)) return { answer: remote?.clarify || 'Which saved chat should I read? Please include its title.' };
                    const file = session.file || session.group;
                    const { range } = chapterRequest(question, file, linked);
                    const turns = storyMessages(chat, range?.start, range?.end);
                    if (!turns.length) return { answer: 'There are no messages in that selection.' };
                    const passages = turns.map(row => ({ ...row, file }));
                    const readings = [{ file, digest: sourceDigest(turns), kind: range ? 'range' : 'chapter', count: turns.length,
                        start: turns[0].index, end: turns.at(-1).index }];
                    extraRead = { passages, readings };
                } else {
                    extraRead = { ...await readStories(remote, signal), remote };
                }
                const { readings, passages } = extraRead;
                const reading = readings.map(({ file, count, kind, start, end }) => ({ file, count, kind, start, end }));
                const result = await read({ ...data, history, stage: 'originals', reading, passages, chapters: reading.map(row => row.file) });
                extraRead.citations = verifiedCitations(result, passages, readings);
                return { answer: result.answer, parts: result.parts };
            } else if (response.lookup === 'recent scene') {
                data.recent = storyMessages(chat, Math.max(0, chat.length - 4))
                    .map(row => ({ ...row, text: row.text.slice(-1800) }));
            } else if (response.lookup === 'linked excerpts') {
                const extra = await lookup(session, linked, undefined, question, settings, signal);
                data.passages = extra.passages.slice(0, 3).map(row => ({ ...row, text: row.text.slice(0, 1800) }));
                extraSources.push(...extra.sources.slice(0, data.passages.length));
            } else {
                const timeline = trackerStory();
                data.trackerStatus = { linked: !!timeline, automatic: !!timeline && timeline.automatic !== false,
                    reviews: timeline?.records.length ?? 0, reviewedThrough: timeline?.records.at(-1)?.end };
            }
            progress('Checking ' + response.lookup + '…', receipt.usage);
        }
    };
    if (focus) {
        const row = storyMessages(chat).findLast(row => focus === 'either' || row.user === (focus === 'user'));
        const response = row ? await single({ question, stage, recent: [row], current: session.file, mode: 'ask' })
            : { answer: 'I can’t find a matching reply in this chat yet.' };
        return syncAssistant(session, 'append', { reply: { question, answer: response.answer, receipt, sources: [], readOnly: true } }, signal);
    }
    if (task) {
        const requestedStory = combined && selectedStory ? await readStories(selectedStory, signal) : undefined;
        const result = await runTask({ session, task, requestedStory, question, target, previous, linked, single, history, signal, book, settings, share, story, trackerStatus, appHelp,
            longRead: input => read({ ...input, ...context }), verifiedCitations,
            mode: session.access, profiles: story && !requestedStory && !frontend && task !== 'prompt' && includeDescriptions ? activeDescriptions() : undefined, read: chapterTurns });
        checkAssistant(session);
        if (extraRead) {
            const { readings, citations, remote } = extraRead;
            Object.assign(result, { readings, citations, remote, readOnly: true });
        }
        if (destination) result.destination = destination;
        result.sources.push(...extraSources);
        return syncAssistant(session, 'append', { finishedRead, reply: { question, ...result, receipt } }, signal);
    }
    if (stage === 'widget') {
        const before = widget.appearance();
        const { answer, proposal: change } = await single({ question, stage, history, appearance: before, contextTokens: contextTokens || 0 });
        const proposal = change?.widget ? widget.review(change.widget, before)
            : change?.contextTokens !== undefined ? { contextTokens: change.contextTokens, previousLimit: contextTokens || 0 } : undefined;
        if (proposal?.contextTokens !== undefined) {
            const value = proposal.contextTokens;
            if (!validAssistantContext(value)) throw new Error('Choose Auto, Maximum or 4,096–128,000 tokens.');
        }
        return syncAssistant(session, 'append', { reply: { question, answer, proposal, receipt, sources: [] } }, signal);
    }
    if (stage === 'review') {
        if (!world_names.includes(book)) throw new Error('Choose a Lorebook in Assistant settings to review.');
        const { data } = await readWorldInfoRevision(book, signal);
        const contents = Object.entries(data.entries).map(([uid, item]) => ({
            uid, title: referenceTitle(item, uid), content: item.content ?? '', enabled: !item.disable,
            constant: !!item.constant, keywords: item.key,
        }));
        if (!contents.length) throw new Error('The selected Lorebook has no entries.');
        const { answer, parts } = await read({ ...context, question, stage, history, selectedBook: book, contents });
        const reviewed = { book, count: contents.length };
        return syncAssistant(session, 'append', { finishedRead, reply: { question, answer, reviewed, parts, receipt, sources: [] } }, signal);
    }
    if (organize) {
        const result = await planRequest(session, question, book, settings.book, history, signal, single, bookTarget);
        return syncAssistant(session, 'append', { reply: { question, ...result, receipt, sources: [] } }, signal);
    }
    if (references) {
        const catalog = await referenceCatalog(session, book, signal);
        checkSession(session);
        const input = { question, history, stage: 'references', selectedBook: book, referenceOptions: catalog.options };
        const response = await single(input);
        checkSession(session);
        const proposal = referenceProposal(response.proposal, book, catalog);
        const reply = { question, answer: response.answer, receipt, sources: [], proposal };
        return syncAssistant(session, 'append', { reply }, signal);
    }
    if (frontend) throw new Error('Open a character chat to work with a chapter.');
    const wantsSummary = writeSummary.test(question) && !/\b(?:when|should|how|why|if|every|automatic(?:ally)?|schedule|interval|remind(?:er)?|don’t|do not|don't)\b/iu.test(question);
    const status = wantsSummary || (!request.files && /unsummari[zs]ed|(?:due|missing|next|last|pending) summar|summary (?:progress|coverage)|осталось|пропущен/iu.test(question))
        ? await summaryProgress(session, signal) : undefined;
    if (session.access !== 'ask' && wantsSummary && !request.chapter && (!request.files || request.files.length === 1 && request.files[0] === session.file)) {
        const range = request.range ?? status.next;
        if (!range) throw new Error('There are no new story messages to summarize. Specify an exact range to revisit earlier messages.');
        const turns = await chapterTurns(session, session.file, range, signal);
        if (!turns.length) throw new Error('No story messages in that selection.');
        const { start, end } = range;
        const target = settings.book;
        const proposal = target ? { summary: { book: target, range: { start, end }, digest: sourceDigest(turns) } } : { open: 'summary' };
        const answer = target ? 'Ready to draft messages ' + start + '–' + end + ' with your Story Memory prompt. Review the title and text before saving.'
            : 'Choose a destination in Story Memory, then ask again.';
        return syncAssistant(session, 'append', { reply: { question, answer, proposal, receipt: { provider: 'Story Memory' }, sources: [] } }, signal);
    }
    // Explicit recall starts with authored scenes. Search only verified links
    // if no saved scene matches or the model needs corroboration.
    const recall = story && !request.files && !request.chapter && !target && !share && recallQuestion(question)
        && !/\b(?:only|without|don['’]t|do not|skip|never|avoid|except|instead of|ignore)\b|только|не читай/iu.test(question);
    const terms = recall && recallTerms(question);
    const flash = recall && terms.length && settings.flashbook && world_names.includes(settings.flashbook) ? settings.flashbook : '';
    const matches = flash ? rankMemories(await flashbackCandidates(flash, [{ text: question }], signal), question) : [];
    const authored = matches.length > 0;
    const profiles = story && includeDescriptions && !recall ? activeDescriptions() : [];
    const [archive, entries] = await Promise.all([
        request.files ? originals(session, request, signal) : story && !authored ? lookup(session, linked, request.chapter, recall && terms.length ? terms.join(' ') : question, settings, signal) : { readings: [], passages: [], sources: [] },
        authored ? matches.map(row => ({ uid: row.id, title: row.title, era: row.era, content: row.text }))
            : request.files || settingsOnly ? [] : relevantEntries(session, book, question, signal, request.chapter),
    ]);
    const { passages, readings, sources } = archive;
    const entryLimit = contextTokens ? Math.min(24000, Math.max(1000, Math.floor(limits.budget * 1.5 / entries.length)))
        : Math.min(2500, Math.floor(16000 / entries.length));
    const selected = await Promise.all(entries.map(async entry => {
        entry.truncated = entry.content.length > entryLimit;
        return { ...entry, content: entry.content.slice(0, entryLimit), tokens: await getTokenCountAsync(entry.content) };
    }));
    signal.throwIfAborted();
    checkSession(session);
    const recent = request.files || !story || authored ? [] : storyMessages(chat, Math.max(0, chat.length - (recall ? 2 : 4)));
    const input = {
        selectedMessage: messageTarget(target), summaryProgress: status,
        question, chapters: story ? linked.map(link => link.file) : undefined, current: story ? session.file : undefined, profiles,
        recent: recent.map(row => ({ ...row, text: row.text.slice(recall ? -900 : contextTokens ? -Math.max(1800, limits.budget) : -1800) })),
        history,
        passages, stage: request.files ? 'originals' : 'search',
        reading: readings.map(({ file, kind, start, end, count }) => ({ file, kind, start, end, count })),
        selectedBook: authored ? flash : selected.length ? book : undefined, entries: selected,
    };
    const before = settingsOnly && assistantSettings(session);
    if (settingsOnly) {
        input.settings = { ...before };
        if (!/flashback|memory settings|фл[еэ]шб[еэ]к|настройк\p{L}* памят/iu.test(question)) {
            for (const key of Object.keys(input.settings)) if (key.startsWith('flash')) delete input.settings[key];
        }
        input.availableBooks = world_names.filter(name => name === settings.book || namedBook(question, name));
        input.schedule = { book: settings.book, interval: settings.interval, auto: settings.auto, remind: settings.remind };
    }

    if (authored) {
        input.memoryKind = 'Saved flashbacks';
        if (linked.length && companion().verifyRecall) input.availableLookup = 'linked excerpts';
    }
    let response = request.files
        ? await read({ ...input, ...context })
        : await single(input);
    checkSession(session);
    if (input.availableLookup && response.lookup === 'linked excerpts' && companion().verifyRecall) {
        // The only permitted expansion is the user's original topic on the
        // same verified links. Model-generated filenames and queries are ignored.
        delete input.availableLookup;
        progress('Checking linked excerpts…', receipt.usage);
        const active = connection(assistantProfile(session), assistantPlan(session));
        if (active.provider !== receipt.provider || active.requested !== receipt.requested
            || preferences(session).flashbook !== flash) throw new Error('The active model or flashback book changed. Please ask again.');
        const extra = await lookup(session, linked, undefined, terms.join(' '), settings, signal);
        checkSession(session);
        if (extra.passages.length) {
            input.passages = extra.passages.slice(0, 3);
            input.verifiedLookup = 'Compare these excerpts with the saved memory.';
            sources.push(...extra.sources.slice(0, 3));
            try {
                response = await single(input);
            } catch (error) {
                if (!/^Task budget reached|^This question and its sources exceed/.test(error.message)) throw error;
                input.passages = [];
                response.answer += '\n\nThe verification pass exceeded the current budget. I used the saved memory alone.';
            }
        }
        checkSession(session);
    }
    const citations = request.files ? verifiedCitations(response, passages, readings) : [];
    const reply = { question, answer: response.answer, receipt, readings, citations, parts: response.parts,
        profiles: profiles.map(({ source, name }) => ({ source, name })),
        sources: sources.slice(0, input.passages.length), proposal: request.files || authored ? undefined
            : validateProposal(response.proposal, settings, input.entries, book, { settings: before, availableBooks: input.availableBooks }) };
    await syncAssistant(session, 'append', { finishedRead, reply }, signal);
}

// Explicit approval consumes the pending request before either model runs.
// A specialist receives only its reviewed input. Findings never enter the tool dispatcher.
export async function delegate(session, change, signal, progress, widget, view) {
    const { agent, task, book } = change;
    const { connection: route, instructions, source } = agent;
    const { contextTokens, rules } = session.assistant;
    const data = { question: task, instructions, stage: 'tool-worker', mode: 'ask' };
    if (source === 'interface') data.evidence = { screen: screenContext(view, session), ...inspectFrontend(session) };
    if (source === 'conversation') data.history = selectHistory(session.assistant.thread).history;
    if (source === 'preset') data.evidence = presetContext('');
    if (source === 'book') {
        if (!world_names.includes(book)) throw new Error('The requested Lorebook is unavailable.');
        const { data: contents } = await readWorldInfoRevision(book, signal);
        data.evidence = { book, entries: Object.values(contents.entries).map(({ uid, comment, content }) => ({ uid, comment, content })) };
    }
    if (source === 'recent' || source === 'tracker') {
        if (session.frontend) throw new Error('A chapter is required for this source.');
        if (source === 'recent') data.evidence = storyMessages(chat).slice(-8);
        else {
            const story = trackerStory();
            if (!story) throw new Error('Link a timeline before running this task.');
            data.evidence = storySnapshot(story);
        }
    }
    const charge = taskBudget(session.assistant.taskTokens, getTokenCountAsync, signal, progress);
    async function read(input, selected) {
        const profile = selected || assistantProfile(session);
        const plan = selected ? planFromProfile(selected) : assistantPlan(session);
        const receipt = connection(profile, plan);
        const { budget, responseTokens } = await limitsFor(plan, profile, receipt, contextTokens, input.stage, signal);
        if (input.stage === 'tool-combine') {
            const { history, scope } = selectHistory(session.assistant.thread);
            receipt.route = plan?.id || profile || '';
            input.history = history;
            input.awareness = observeRequest(session, view, widget, undefined, receipt, scope, 'agent findings', session.metadata.chloRecall?.links?.length || 0);
        }
        await fitQuestion(input, budget);
        await syncAssistant(session, 'check', {}, signal);
        checkAssistant(session);
        const { answer } = await complete(plan, profile, input, receipt, signal, responseTokens, charge);
        return { receipt, answer };
    }
    progress('Running ' + agent.name + '…');
    const findings = await read(data, route);
    progress('Combining findings…');
    const context = await personalContext(session, task, signal);
    const result = await read({ ...context, replyStyle: replyStyle(), question: task, findings: findings.answer, privateRules: rules, stage: 'tool-combine', mode: 'ask' });
    checkAssistant(session);
    await syncAssistant(session, 'append', { reply: { ...result, question: agent.name + ' · ' + task, findings, sources: [], readOnly: true } }, signal);
}
