import { saveChatConditional } from '../../../script.js';
import { world_names } from '../../world-info.js';
import { recallRequest, sameRecallSession } from '../recall/generation.js';
import { sceneContextOptions, MAX_PREVIOUS_SUMMARIES } from '../memory-books/model.js';
import { checkSession, preferences, scheduleSummaries } from './story.js';
import { choices, routingChoices } from './connection.js';
import { planFromProfile } from './plan.js';

const route = (value, connections = choices()) => value === null || connections.some(([id]) => id === value);
const integer = (min, max) => value => Number.isSafeInteger(value) && value >= min && value <= max;
const boolean = value => typeof value === 'boolean';
const isBook = name => world_names.includes(name);
const allowed = {
    summaryRoute: route, flashRoute: route, assistantRoute: route,
    flashPrompt: text => typeof text === 'string' && text.length <= 8000,
    interval: integer(1, 10000), creation: mode => ['manual', 'remind', 'auto'].includes(mode), book: isBook,
    tokenWarningThreshold: integer(1, 2000000), previous: integer(0, MAX_PREVIOUS_SUMMARIES), relevant: boolean,
    budget: integer(0, 16000), threshold: integer(0, 2000000),
    flashbacks: boolean, flashbook: isBook, flashMax: integer(1, 3), flashCooldown: integer(0, 30),
};

export const settingLabels = {
    summaryRoute: 'Summary connection', flashRoute: 'Flashback connection', assistantRoute: 'Assistant fallback connection', flashPrompt: 'Selection instructions',
    interval: 'Messages per summary', creation: 'Summary creation', book: 'Destination Lorebook',
    tokenWarningThreshold: 'Summary input warning', previous: 'Previous summaries', relevant: 'Include relevant memories',
    budget: 'Chat recall budget', threshold: 'Chapter reminder', flashbacks: 'Recall flashbacks',
    flashbook: 'Flashback Lorebook', flashMax: 'Flashbacks per reply', flashCooldown: 'Flashback cooldown',
};

export function assistantSettings(session) {
    const prefs = preferences(session);
    const context = sceneContextOptions(session.metadata.chloMemoryBooks?.summaryContext);
    const values = Object.fromEntries(Object.keys(allowed).map(key => [key, prefs[key]]));
    return { ...values, creation: prefs.auto ? 'auto' : prefs.remind ? 'remind' : 'manual', previous: context.limit, relevant: !!context.relevant };
}

export function settingProposal(patch, before, names, connections) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Request one specific settings change.');
    const changes = {};
    for (const [key, value] of Object.entries(patch)) {
        if (!Object.hasOwn(allowed, key) || !allowed[key](value, connections) || (allowed[key] === isBook && !names.includes(value))) {
            throw new Error('That setting or value is unavailable. Check Memory settings.');
        }
        if (value !== before[key]) changes[key] = value;
    }
    const next = { ...before, ...changes };
    if (next.creation === 'auto' && !isBook(next.book)) throw new Error('Select a Story Memory Lorebook first.');
    if (next.flashbacks && !isBook(next.flashbook)) throw new Error('Select a Flashback Lorebook first.');
    if (Object.keys(changes).length) return { changes, before };
}

// Patch only the reviewed fields. Saving a reminder must never approve
// suggested chapter links or change how the chat retrieves passages.
export async function applySettings(session, { changes, before }) {
    checkSession(session);
    const { metadata } = session;
    const usesPlan = Object.entries(changes).some(([key, value]) => key.endsWith('Route') && planFromProfile(value));
    const connections = usesPlan ? await routingChoices() : undefined;
    checkSession(session);
    const saved = await recallRequest(session, 'chats', { scopeOnly: true });
    checkSession(session);
    const old = { chloMemory: metadata.chloMemory, chloMemoryBooks: metadata.chloMemoryBooks };
    if (JSON.stringify(before) !== JSON.stringify(assistantSettings(session))
        || JSON.stringify(saved.summaries) !== JSON.stringify(old.chloMemoryBooks)
        || JSON.stringify(saved.memory) !== JSON.stringify(old.chloMemory)) throw new Error('Settings changed. Reload this chat and request a new review.');
    settingProposal(changes, before, world_names, connections);
    const next = { ...before, ...changes };
    const summaries = { ...old.chloMemoryBooks };
    const memory = { ...old.chloMemory };
    let storyChanged = false;
    let memoryChanged = false;
    for (const [key, value] of Object.entries(changes)) {
        if (['creation', 'interval', 'tokenWarningThreshold', 'book', 'previous', 'relevant'].includes(key)) {
            storyChanged = true;
            if (['creation', 'interval'].includes(key)) Object.assign(summaries, { interval: next.interval, auto: next.creation === 'auto', remind: next.creation === 'remind' });
            else if (['previous', 'relevant'].includes(key)) summaries.summaryContext = sceneContextOptions({ limit: next.previous, relevant: next.relevant });
            else summaries[key] = value;
        } else {
            memoryChanged = true;
            memory[key] = value;
            if (key === 'threshold') { delete memory.snooze; delete memory.dismissed; }
            if (key.startsWith('flash')) memory.configured = true;
        }
    }
    if (storyChanged) metadata.chloMemoryBooks = summaries;
    if (memoryChanged) metadata.chloMemory = memory;
    try {
        await saveChatConditional(() => sameRecallSession(session));
        const latest = await recallRequest(session, 'chats', { scopeOnly: true });
        checkSession(session);
        if (JSON.stringify(latest.memory) !== JSON.stringify(metadata.chloMemory)
            || JSON.stringify(latest.summaries) !== JSON.stringify(metadata.chloMemoryBooks)) throw new Error('Could not verify the saved settings.');
    } catch (error) {
        if (metadata.chloMemory === memory) metadata.chloMemory = old.chloMemory;
        if (metadata.chloMemoryBooks === summaries) metadata.chloMemoryBooks = old.chloMemoryBooks;
        throw error;
    }
    if (storyChanged) scheduleSummaries();
}
