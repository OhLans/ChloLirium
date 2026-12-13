import { characters, chat, extractMessageFromData, name1, name2, this_chid } from '../../../script.js';
import { power_user } from '../../power-user.js';
import { getTokenCountAsync } from '../../tokenizers.js';
import { syncAssistant } from './assistant-state.js';
import { ConnectionManagerRequestService } from '../../extensions/shared.js';
import { getChatCompletionModel, oai_settings } from '../../openai.js';
import { readWorldInfoRevision, commitWorldInfoRevision, world_names } from '../../world-info.js';
import { requestMemoryCompletion } from '../memory-books/agents.js';
import { recallRequest, recallScope, sourcePointer } from '../recall/generation.js';
import { summaries } from './retrieval.js';
import { isMemoryEntry } from '../memory-books/book.js';
import { checkSession, preferences } from './story.js';
import { askWithPlan } from './chatgpt.js';
import { assistantInstructions, storyMessages } from '../../../shared/story-memory.js';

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

export async function ask(session, question, index, book, signal) {
    await syncAssistant(session, 'check', {}, signal);
    checkSession(session);
    const settings = preferences(session);
    const { thread, plan, includeDescriptions = true } = session.assistant;
    const profiles = includeDescriptions ? activeDescriptions() : [];
    const number = question.match(/\bchapter\s*#?\s*(\d+)/i)?.[1];
    const linked = recallScope(session).file ? index.links : [];
    const chapter = number && [...linked, session].find(row => Number(row.file.match(/\d+(?!.*\d)/)?.[0]) === Number(number))?.file;
    if (number && !chapter) throw new Error('That chapter is not linked. Review Linked chapters in Memory settings.');
    const mode = settings.automatic === 'meaning' ? 'meaning' : 'words';
    const [archive, entries] = await Promise.all([
        linked.length ? recallRequest(session, 'search', { linked: true, chapter, query: question, mode, embedding: settings.embedding, overview: chapter ? 'conversation' : false }, signal) : { results: [] },
        relevantEntries(session, book, question, signal, chapter),
    ]);
    const results = archive.results.slice(0, 6);
    const entryLimit = Math.min(2500, Math.floor(16000 / entries.length));
    const selected = await Promise.all(entries.map(async entry => {
        entry.truncated = entry.content.length > entryLimit;
        return { ...entry, content: entry.content.slice(0, entryLimit), tokens: await getTokenCountAsync(entry.content) };
    }));
    signal.throwIfAborted();
    checkSession(session);
    const input = {
        question, chapters: linked.map(link => link.file), current: session.file, profiles,
        recent: storyMessages(chat, Math.max(0, chat.length - 4)).map(row => ({ ...row, text: row.text.slice(-1800) })),
        history: thread.slice(-4).map(({ question, answer }) => ({ question, answer })),
        passages: results.map(({ file, index, name, role, text }) => ({ file, index, speaker: name, role, text })),
        selectedBook: book, availableBooks: world_names.filter(name => name === book || name === settings.book || question.toLowerCase().includes(name.toLowerCase())), entries: selected,
        schedule: { book: settings.book, interval: settings.interval, auto: settings.auto, remind: settings.remind },
    };
    const content = JSON.stringify(input);
    const profile = settings.profile ?? settings.assistant;
    const receipt = connection(profile, plan);
    let text, packet;
    if (plan) {
        packet = await askWithPlan(plan, content, signal);
        text = packet.text;
    } else {
        packet = await requestMemoryCompletion(profile, [{ role: 'system', content: assistantInstructions },
            { role: 'user', content }], 2048, signal, true);
        text = extractMessageFromData(packet, 'openai')?.trim();
    }
    signal.throwIfAborted();
    checkSession(session);
    if (!text) throw new Error('The assistant returned no answer.');
    let response;
    try {
        response = JSON.parse(text.replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, ''));
    } catch {
        response = { answer: text };
    }
    if (typeof packet.model === 'string' && packet.model.trim()) receipt.model = packet.model.trim();
    const reply = { question, answer: typeof response?.answer === 'string' ? response.answer : text, receipt,
        profiles: profiles.map(({ source, name }) => ({ source, name })),
        sources: results.map(sourcePointer), proposal: validateProposal(response?.proposal, settings, entries, book) };
    await syncAssistant(session, 'append', { reply }, signal);
}
