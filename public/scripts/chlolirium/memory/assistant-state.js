import { accountStorage } from '../../util/AccountStorage.js';
import { recallRequest } from '../recall/generation.js';
import { checkSession } from './story.js';

// Keep story APIs strict. Only Assistant operations accept a frontend owner.
export function checkAssistant(session) {
    session.signal?.throwIfAborted();
    if (!session.frontend) checkSession(session);
}

// Keep private Assistant data off chat_metadata. Only a verified server
// revision can choose the destination of the next question.
export async function syncAssistant(session, action, changes = {}, signal) {
    if (action === 'append' && session.access === 'ask') {
        delete changes.reply.proposal;
        changes.reply.readOnly = true;
    }
    const integrity = session.metadata.integrity;
    const revision = session.assistant?.revision;
    const scope = session.frontend ? 'frontend' : undefined;
    const state = await recallRequest(session, 'assistant', { scope, integrity, action, revision, ...changes }, signal);
    signal?.throwIfAborted();
    if (state.unchanged) return;
    if (!Array.isArray(state.thread) || !Object.hasOwn(state, 'plan')) throw new Error('Reopen the assistant widget to load the conversation.');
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
}
