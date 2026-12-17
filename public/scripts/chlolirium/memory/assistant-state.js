import { accountStorage } from '../../util/AccountStorage.js';
import { recallRequest } from '../recall/generation.js';
import { checkSession } from './story.js';

// Keep story APIs strict. Only Assistant operations accept a frontend owner.
export function checkAssistant(session) {
    session.signal?.throwIfAborted();
    if (!session.frontend) checkSession(session);
}

function requestState(session, action, changes, signal) {
    const scope = session.frontend ? 'frontend' : undefined;
    const integrity = session.metadata.integrity;
    const revision = session.assistant?.revision;
    return recallRequest(session, 'assistant', { unified: true, scope, group: session.group, integrity, action, revision, ...changes }, signal);
}

// Check a restored view without replacing a live conversation or its draft.
export async function historyWasCleared(session) {
    const before = session.assistant;
    const saved = await requestState(session, 'check', {}, session.signal);
    return before === session.assistant && saved.conflict && saved.clearedAt > (before.clearedAt ?? 0);
}

// Keep private Assistant data off chat_metadata. Only a verified server
// revision can choose the destination of the next question.
export async function syncAssistant(session, action, changes = {}, signal) {
    // Bind the optimistic row to this send only. Background tools can append
    // their own results, and a review may narrow its question before saving.
    const outgoing = action === 'append' && session.outgoing?.signal === signal ? session.outgoing : undefined;
    if (outgoing?.reminders.length) changes.reply.reminders = outgoing.reminders;
    if (action === 'append' && session.access === 'ask') {
        delete changes.reply.proposal;
        changes.reply.readOnly = true;
    }
    const integrity = session.metadata.integrity;
    const state = await requestState(session, action, changes, signal);
    signal?.throwIfAborted();
    if (state.unchanged) return;
    if (!Array.isArray(state.thread) || !Object.hasOwn(state, 'plan')) throw new Error('Reopen the assistant widget to load the conversation.');
    if (!state.archive && !state.clearedAt) state.archive = session.assistant?.archive;
    session.assistant = state;
    if (action === 'load' && state.revision && !session.frontend) {
        const key = JSON.stringify([session.avatar, session.file, integrity]);
        accountStorage.removeItem('assistant-plan:' + key);
        accountStorage.removeItem('memory-assistant:' + key);
    }
    if (state.conflict) {
        session.onAssistantConflict?.();
        const error = new Error('Another tab changed the Assistant. Review the current model and conversation before trying again.');
        error.name = 'AssistantConflict';
        throw error;
    }
    if (outgoing && session.outgoing === outgoing) delete session.outgoing;
}

// Keep the full conversation visible. Only use evidence and pending actions
// from the matching story when preparing a request or enabling controls.
export function sameOrigin(session, item) {
    return (item.origin ?? 'frontend') === session.assistant.origin;
}

export function conversation(session) {
    return session.assistant.thread.filter(item => sameOrigin(session, item) && !item.remote);
}
