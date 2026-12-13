import { characters, chat, extractMessageFromData, name1, name2, this_chid } from '../../../script.js';
import { power_user } from '../../power-user.js';
import { getTokenCountAsync } from '../../tokenizers.js';
import { syncAssistant } from './assistant-state.js';
import { ConnectionManagerRequestService } from '../../extensions/shared.js';
import { getChatCompletionModel, model_list, oai_settings } from '../../openai.js';
import { readWorldInfoRevision, commitWorldInfoRevision, world_names } from '../../world-info.js';
import { requestMemoryCompletion } from '../memory-books/agents.js';
import { recallRequest, recallScope, sourcePointer } from '../recall/generation.js';
import { summaries } from './retrieval.js';
import { isMemoryEntry } from '../memory-books/book.js';
import { saveReferenceSelection, selectedReferences } from '../memory-books/index.js';
import { referenceOptions, setReferenceChecks } from '../memory-books/references.js';
import { checkSession, preferences } from './story.js';
import { askWithPlan } from './chatgpt.js';
import { chapterRequest } from './chapter-request.js';
import { readChapters } from './chapter-reading.js';
import { assistantInstructions, sourceDigest, storyMessages } from '../../../shared/story-memory.js';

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
    if (plan) return { provider: 'ChatGPT', requested: plan.name };
    if (profile) {
        const selected = ConnectionManagerRequestService.getProfile(profile);
        return { provider: selected.api, requested: selected.model };
    }
    return { provider: oai_settings.chat_completion_source, requested: getChatCompletionModel() };
}

async function relevantEntries(session, book, question, signal, chapter) {
    if (!book || !world_names.includes(book)) return [];
    const { data } = await readWorldInfoRevision(book, signal);
    const review = /\b(trim|shorten|optimi[sz]e|compress|tokens?|summaries|condense|duplicates?)\b/i.test(question);
    const verified = await summaries(session, book, question, signal, { chapter, data, review });
    const words = new Set(question.toLowerCase().match(/[\p{L}\d]{3,}/gu));
    const notes = Object.values(data.entries).filter(row => row?.content && !isMemoryEntry(row)).map(row => {
        const terms = (row.comment + ' ' + row.content).toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
        const hits = [...new Set(terms)].filter(word => words.has(word)).length;
        return { uid: row.uid, title: row.comment, content: row.content, constant: !!row.constant, rank: hits * 5 + Number(row.constant) + Math.min(row.content.length / 3000, 1) };
    }).sort((a, b) => b.rank - a.rank);
    const memories = verified.map(row => ({ uid: row.uid, file: row.file, title: row.title, content: row.text }));
    return chapter && memories.length ? memories : [...memories, ...notes].slice(0, 6);
}

function validateProposal(change, settings, entries, book) {
    if (!change || typeof change !== 'object') return;
    if (Number.isSafeInteger(change.interval) && change.interval > 0 && change.interval <= 10000) {
        return { interval: change.interval, auto: change.auto === true, book: world_names.includes(change.book) ? change.book : settings.book };
    }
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
        passages: results.map(({ file, index, name, role, text }) => ({ file, index, speaker: name, role, text })),
        sources: results.map(sourcePointer),
    };
}

async function complete(plan, profile, input, receipt, signal, responseTokens) {
    const content = JSON.stringify(input);
    let text, packet;
    if (plan) {
        packet = await askWithPlan(plan, content, signal);
        text = packet.text;
    } else {
        packet = await requestMemoryCompletion(profile, [{ role: 'system', content: assistantInstructions },
            { role: 'user', content }], responseTokens, signal, true);
        text = extractMessageFromData(packet, 'openai')?.trim();
    }
    signal.throwIfAborted();
    if (!text || packet.choices?.[0]?.finish_reason === 'length') throw new Error('The Assistant did not return a complete answer.');
    let response;
    try {
        response = JSON.parse(text.replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, ''));
    } catch {
        response = { answer: text };
    }
    if (typeof packet.model === 'string' && packet.model.trim()) receipt.model = packet.model.trim();
    return { answer: typeof response?.answer === 'string' ? response.answer : text, proposal: response?.proposal };
}

function readingLimits(plan, profile, receipt) {
    // The plan and independent profiles do not inherit the roleplay preset.
    // Use advertised model limits when available and leave room for the
    // instructions, the response and tokenizer differences.
    const model = !plan && receipt.provider === oai_settings.chat_completion_source
        && model_list.find(row => row.id === receipt.requested);
    const context = Number(model?.context_length) || (plan ? 96000 : profile ? 32768 : oai_settings.openai_max_context);
    const responseTokens = Math.min(2048, Math.floor(context / 5));
    return { responseTokens, budget: Math.floor((context - responseTokens - 1024) * 0.95) };
}

export async function ask(session, question, index, book, signal, progress) {
    await syncAssistant(session, 'check', {}, signal);
    checkSession(session);
    const settings = preferences(session);
    const { thread, plan, includeDescriptions = true } = session.assistant;
    const linked = recallScope(session).file ? index.links : [];
    const request = chapterRequest(question, session.file, linked);
    const history = thread.slice(-4).map(({ question, answer }) => ({ question, answer }));
    const profile = settings.profile ?? settings.assistant;
    const receipt = connection(profile, plan);
    if (request.references) {
        const catalog = await referenceCatalog(session, book, signal);
        checkSession(session);
        const input = { question, history, stage: 'references', selectedBook: book, referenceOptions: catalog.options };
        const response = await complete(plan, profile, input, receipt, signal, 2048);
        checkSession(session);
        const proposal = referenceProposal(response.proposal, book, catalog);
        const reply = { question, answer: response.answer, receipt, sources: [], proposal };
        return syncAssistant(session, 'append', { reply }, signal);
    }
    const profiles = includeDescriptions ? activeDescriptions() : [];
    const [archive, entries] = await Promise.all([
        request.files ? originals(session, request, signal) : lookup(session, linked, request.chapter, question, settings, signal),
        request.files ? [] : relevantEntries(session, book, question, signal, request.chapter),
    ]);
    const { passages, readings, sources } = archive;
    const entryLimit = Math.min(2500, Math.floor(16000 / entries.length));
    const selected = await Promise.all(entries.map(async entry => {
        entry.truncated = entry.content.length > entryLimit;
        return { ...entry, content: entry.content.slice(0, entryLimit), tokens: await getTokenCountAsync(entry.content) };
    }));
    signal.throwIfAborted();
    checkSession(session);
    const input = {
        question, chapters: linked.map(link => link.file), current: session.file, profiles,
        recent: request.files ? [] : storyMessages(chat, Math.max(0, chat.length - 4)).map(row => ({ ...row, text: row.text.slice(-1800) })),
        history,
        passages, stage: request.files ? 'originals' : 'search',
        reading: readings.map(({ file, kind, start, end, count }) => ({ file, kind, start, end, count })),
        selectedBook: book, availableBooks: world_names.filter(name => name === book || name === settings.book || question.toLowerCase().includes(name.toLowerCase())), entries: selected,
        schedule: { book: settings.book, interval: settings.interval, auto: settings.auto, remind: settings.remind },
    };
    const limits = request.files ? readingLimits(plan, profile, receipt) : { responseTokens: 2048 };
    const send = async data => {
        signal.throwIfAborted();
        checkSession(session);
        if (request.files) {
            await syncAssistant(session, 'check', {}, signal);
            checkSession(session);
            const active = connection(profile, plan);
            if (active.provider !== receipt.provider || active.requested !== receipt.requested) {
                throw new Error('The Assistant model changed. Check the connection and ask again.');
            }
        }
        const tokens = data.stage === 'section' ? Math.min(768, limits.responseTokens) : limits.responseTokens;
        return complete(plan, profile, data, receipt, signal, tokens);
    };
    const response = request.files
        ? await readChapters(input, { budget: limits.budget, count: getTokenCountAsync, send, progress, signal })
        : await send(input);
    checkSession(session);
    const reply = { question, answer: response.answer, receipt, readings, parts: response.parts,
        profiles: profiles.map(({ source, name }) => ({ source, name })),
        sources, proposal: validateProposal(response.proposal, settings, entries, book) };
    await syncAssistant(session, 'append', { reply }, signal);
}
