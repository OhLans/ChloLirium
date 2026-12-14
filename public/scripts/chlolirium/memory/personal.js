import { recallRequest } from '../recall/generation.js';
import { getTokenCountAsync } from '../../tokenizers.js';
import { memoryContext, preferenceCandidate } from '../../../shared/damon-memory.js';
import { conversation, checkAssistant, syncAssistant } from './assistant-state.js';

export async function requestPersonal(session, changes = {}, signal = session.signal) {
    const scope = session.frontend ? 'frontend' : undefined;
    const before = session.personal;
    const result = await recallRequest(session, 'personal', {
        scope, integrity: session.metadata.integrity, action: 'load', ...changes,
    }, signal);
    signal?.throwIfAborted();
    if (!changes.action && before !== session.personal && result.revision !== session.personal?.revision) {
        throw new Error('Memory changed during this request. Try again.');
    }
    session.personal = result;
    if (result.conflict) throw new Error('Memory changed elsewhere. Review the latest entries before trying again.');
    return result;
}

export async function personalContext(session, question, signal) {
    const state = await requestPersonal(session, {}, signal);
    return memoryContext(state, question, getTokenCountAsync);
}

// Direct requests to remember a preference are handled locally. For inferred
// preferences wait until the private reply has actually been committed.
export async function withPersonalMemory(session, question, options, signal, send) {
    const state = await requestPersonal(session, {}, signal);
    checkAssistant(session);
    const { target, share, force, routine } = options;
    const direct = !target && !share && !force && !routine;
    const { settings, revision } = state;
    const candidate = direct && preferenceCandidate(question, conversation(session), settings);
    if (direct && !settings.enabled && preferenceCandidate(question, [], { enabled: true, mode: 'explicit' })?.explicit) {
        throw new Error('Personal memory is off. Enable it under Memory to save a preference.');
    }
    const learn = async () => {
        if (candidate.category === 'story' && session.frontend) return 'Open a character chat to save a story-specific preference.';
        const readOnly = session.access === 'ask';
        const result = await requestPersonal(session, { action: 'learn', revision, readOnly, ...candidate }, signal);
        if (result.duplicate === 'saved') return 'This preference is already saved in Memory.';
        if (result.duplicate === 'pending') return 'This suggestion is already waiting in Memory.';
        return settings.mode === 'review' || readOnly ? 'Review this suggestion in Memory before I use it.' : 'Saved to personal memory.';
    };
    if (candidate?.explicit) {
        const answer = await learn();
        checkAssistant(session);
        return syncAssistant(session, 'append', { reply: { question, answer, localMemory: true, receipt: { provider: 'Personal memory' }, sources: [] } }, signal);
    }
    // Apply scope before ranking. A pinned story preference must not crowd
    // unrelated personal preferences out of a small context.
    const preferences = ({ story, remote }) => {
        const entries = state.entries.filter(row => (!remote || (settings.share && row.shared))
            && (row.category !== 'story' || (story && !remote)));
        return memoryContext({ settings, entries }, question, getTokenCountAsync);
    };
    await send(preferences, direct && settings.enabled && settings.corrections && settings.mode !== 'explicit');
    if (candidate) {
        try {
            const message = await learn();
            if (!state.entries.some(row => row.text === candidate.text)) toastr.info(message, 'Personal memory');
        } catch (error) {
            // A successful answer must never be resubmitted because a suggestion failed.
            if (!signal.aborted) toastr.warning(error.message, 'Personal memory');
        }
    }
}
