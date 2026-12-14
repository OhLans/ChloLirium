import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import writeFileAtomic from 'write-file-atomic';
import { SETTINGS_FILE } from '../constants.js';
import { withChatFileWrite } from './chat-edit.js';
import { digest, isRecallFile } from './chat-recall.js';

function validContext(value) {
    return value === 0 || (Number.isSafeInteger(value) && value >= 4096 && value <= 128000);
}

function validPlan(plan) {
    return plan === null || ['id', 'model', 'name'].every(key => typeof plan?.[key] === 'string'
        && plan[key].length > 0 && plan[key].length <= 512);
}

async function readState(root, file, key) {
    try {
        return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    // Read the previous version's exact keys once. A cleared conversation
    // keeps an empty record so a stale settings snapshot cannot revive it.
    const { accountStorage } = JSON.parse(await readFile(path.join(root, SETTINGS_FILE), 'utf8'));
    const plan = JSON.parse(accountStorage?.['assistant-plan:' + key] || 'null');
    const thread = JSON.parse(accountStorage?.['memory-assistant:' + key] || '[]');
    if (!validPlan(plan) || !Array.isArray(thread)) throw new Error('Invalid Assistant settings');
    return { plan, thread, revision: null };
}

// One profile and one chapter per file. General settings saves may come from
// old tabs and must never be able to change where a question goes.
export async function assistantState(root, { avatar, file, integrity, action, revision, plan, profile, includeDescriptions, contextTokens, reply }) {
    if (!isRecallFile(avatar, '.png') || !isRecallFile(file) || typeof integrity !== 'string' || !integrity || integrity.length > 512) return 400;
    const key = JSON.stringify([avatar, file, integrity]);
    const target = path.join(root, 'memory-assistant', digest(key) + '.json');
    return withChatFileWrite(target, async () => {
        const state = await readState(root, target, key);
        if (action !== 'load' && state.revision !== revision) return { ...state, conflict: true };
        switch (action) {
            case 'load':
                if (state.revision || (!state.plan && !state.thread.length)) return state;
                break;
            case 'check':
                return { unchanged: true };
            case 'choose':
                if (!validPlan(plan)) return 400;
                if (profile !== undefined && (plan || typeof profile !== 'string' || profile.length > 512 || profile.startsWith('chatgpt-plan:'))) return 400;
                if (profile === undefined) delete state.profile;
                else state.profile = profile;
                state.plan = plan && { id: plan.id, model: plan.model, name: plan.name };
                break;
            case 'context':
                if (!validContext(contextTokens)) return 400;
                state.contextTokens = contextTokens;
                break;
            case 'descriptions':
                if (typeof includeDescriptions !== 'boolean') return 400;
                state.includeDescriptions = includeDescriptions;
                break;
            case 'append':
                if (typeof reply?.question !== 'string' || typeof reply.answer !== 'string' || !Array.isArray(reply.sources)) return 400;
                state.thread = [...state.thread.slice(-29), reply];
                break;
            case 'clear':
                state.thread = [];
                break;
            case 'applied': {
                const last = state.thread.at(-1);
                if (!last?.proposal) return 409;
                if (last.proposal.contextTokens !== undefined) {
                    if (!validContext(last.proposal.contextTokens)) return 400;
                    if ((state.contextTokens || 0) !== last.proposal.previousLimit) return 409;
                    state.contextTokens = last.proposal.contextTokens;
                }
                delete last.proposal;
                last.applied = true;
                break;
            }
            default:
                return 400;
        }
        state.revision = randomUUID();
        await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
        await writeFileAtomic(target, JSON.stringify(state), { mode: 0o600 });
        return state;
    });
}
