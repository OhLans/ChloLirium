import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import writeFileAtomic from 'write-file-atomic';
import { SETTINGS_FILE } from '../constants.js';
import { withChatFileWrite } from './chat-edit.js';
import { digest, isRecallFile } from './chat-recall.js';
import { approvedAgents } from '../../public/shared/damon-specialists.js';
import { validAssistantContext, validTaskBudget, reasoningLevels } from '../../public/shared/story-memory.js';

function validPlan(plan) {
    if (plan === null) return true;
    if (plan?.effort !== undefined && !reasoningLevels.has(plan.effort)) return false;
    return ['id', 'model', 'name'].every(key => typeof plan?.[key] === 'string'
        && plan[key].length > 0 && plan[key].length <= 512);
}

function validReading(reading) {
    const { question, stamp, steps, total, usage } = reading ?? {};
    const count = n => Number.isSafeInteger(n) && n >= 0;
    const validRef = ref => (typeof ref?.file === 'string' && count(ref.index))
        || (typeof ref?.book === 'string' && (typeof ref.uid === 'string' || count(ref.uid)));
    return typeof question === 'string' && question.trim() && typeof stamp === 'string' && stamp
        && count(total) && total > 0 && count(usage?.requests) && count(usage.tokens) && typeof usage.estimated === 'boolean'
        && Array.isArray(steps) && steps.length > 0 && steps.length < total * 2
        && steps.every(step => typeof step?.key === 'string' && typeof step.answer === 'string'
            && Array.isArray(step.citations) && step.citations.every(validRef))
        && JSON.stringify(reading).length <= 4 * 1024 * 1024;
}

async function lastClear(file) {
    try {
        const time = Number(await readFile(file, 'utf8'));
        if (!Number.isSafeInteger(time) || time <= 0) throw new Error('Invalid Assistant clear time');
        return time;
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return 0;
    }
}

async function readState(root, file, key, clearedAt) {
    try {
        return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    // A missing file is only eligible for legacy history import before the first clear.
    if (key === 'frontend') return { plan: null, thread: [], revision: null };
    const { accountStorage } = JSON.parse(await readFile(path.join(root, SETTINGS_FILE), 'utf8'));
    const plan = JSON.parse(accountStorage?.['assistant-plan:' + key] || 'null');
    const thread = clearedAt ? [] : JSON.parse(accountStorage?.['memory-assistant:' + key] || '[]');
    if (!validPlan(plan) || !Array.isArray(thread)) throw new Error('Invalid Assistant settings');
    return { plan, thread, revision: null };
}

// A unified client shares the existing Home log and revision across all views.
// One destination and budget for the private conversation. Rules, description
// permissions, actions and unfinished readings remain with their owner.
export async function assistantState(root, { unified, scope, group, avatar, file, integrity, action, revision, plan, profile, includeDescriptions, contextTokens, taskTokens, reading, finishedRead, reply, consent }) {
    const frontend = scope === 'frontend';
    if (frontend ? [avatar, file, integrity].some(v => v !== undefined)
        : !isRecallFile(avatar, '.png') || !isRecallFile(file) || typeof integrity !== 'string' || !integrity || integrity.length > 512) return 400;
    const owner = frontend ? 'frontend' : JSON.stringify([avatar, file, integrity]);
    const key = unified === true ? 'frontend' : owner;
    if (group !== undefined && (!frontend || unified !== true || typeof group !== 'string' || group.length > 512)) return 400;
    const origin = group ? 'group:' + digest(group) : frontend ? 'frontend' : digest(owner);
    const target = path.join(root, 'memory-assistant', digest(key) + '.json');
    const marker = target + '.cleared';
    return withChatFileWrite(target, async () => {
        const clearedAt = await lastClear(marker);
        const state = await readState(root, target, key, clearedAt);
        // A restored record can carry a valid old revision. Invalidate it before
        // checking a stale tab's request, and keep the non-history preferences.
        if (clearedAt > (state.clearedAt ?? 0)) {
            state.thread = [];
            delete state.readings;
            state.clearedAt = clearedAt;
            state.revision = randomUUID();
            await writeFileAtomic(target, JSON.stringify(state), { mode: 0o600 });
        }
        let options = state;
        let migrated = false;
        if (key !== owner) {
            options = state.byChat?.[origin];
            if (!options || (action === 'load' && !state.clearedAt && !options.historyImported)) {
                const prior = await assistantState(root, { avatar, file, integrity, action: 'load' });
                if (!options) {
                    const fields = ['plan', 'profile', 'contextTokens', 'taskTokens', 'includeDescriptions', 'rules', 'agents'];
                    options = Object.fromEntries(fields.filter(k => Object.hasOwn(prior, k)).map(k => [k, prior[k]]));
                    (state.byChat ??= {})[origin] = options;
                }
                // Import only the visible exchanges. Old approvals and review
                // actions cannot be replayed as current requests.
                if (action === 'load' && !state.clearedAt && !options.historyImported && prior.thread.length) {
                    const older = prior.thread.map(({ question, answer, reminders }) => ({
                        question, answer, reminders, origin, location: file, sources: [], readOnly: true,
                    }));
                    state.thread = older.concat(state.thread);
                    options.historyImported = true;
                    migrated = true;
                }
            }
        }
        // Prefer Home's explicit choices on upgrade. If Home was never set up,
        // adopt the most recently used configured chat. Keep legacy data intact.
        const shared = ['plan', 'profile', 'contextTokens', 'taskTokens', 'agents'];
        // Merge older per-chat rosters once. Keep both definitions on name
        // collisions without silently changing an approved agent.
        if (unified) {
            for (const saved of Object.values(state.byChat ?? {})) {
                if (!saved.agents || saved.agentsImported) continue;
                for (const agent of saved.agents) {
                    const roster = state.agents ??= [];
                    if (roster.some(row => JSON.stringify(row) === JSON.stringify(agent))) continue;
                    let name = agent.name;
                    for (let i = 2; roster.some(row => row.name.toLowerCase() === name.toLowerCase()); i++) {
                        const suffix = ' (' + i + ')';
                        name = agent.name.slice(0, 64 - suffix.length) + suffix;
                    }
                    roster.push({ ...agent, name });
                }
                saved.agentsImported = true;
                migrated = true;
            }
        }
        if (unified && !state.sharedSettings) {
            const saved = state.byChat ?? {};
            const recent = [...new Set(state.thread.map(row => row.origin).reverse())].map(id => saved[id]);
            const candidates = [state, ...recent, options, ...Object.values(saved)].filter(Boolean);
            const chosen = candidates.find(row => row.plan || row.profile !== undefined);
            const budget = candidates.find(row => row.contextTokens !== undefined || row.taskTokens !== undefined);
            if (chosen || budget) {
                state.plan = chosen?.plan ?? null;
                if (chosen?.profile !== undefined) state.profile = chosen.profile;
                if (budget) {
                    state.contextTokens = budget.contextTokens ?? 0;
                    state.taskTokens = budget.taskTokens ?? 0;
                }
                state.sharedSettings = true;
                migrated = true;
            }
        }
        const pending = state.readings?.[origin];
        const view = () => {
            const result = options === state ? { ...state } : {
                ...options, revision: state.revision, thread: state.thread, clearedAt: state.clearedAt,
            };
            if (unified) {
                for (const field of shared) {
                    if (Object.hasOwn(state, field)) result[field] = state[field];
                    else delete result[field];
                }
            }
            delete result.historyImported;
            delete result.agentsImported;
            delete result.sharedSettings;
            delete result.byChat;
            delete result.readings;
            if (state.readings?.[origin]) result.reading = state.readings[origin];
            if (frontend && unified !== true) result.thread = result.thread.filter(row => !row.origin || row.origin === 'frontend');
            if (unified === true) result.origin = origin;
            // Saved findings travel with the report. Source mutations still
            // validate the original chat, current revision and explicit action.
            return result;
        };
        if (action !== 'load' && state.revision !== revision) return { ...view(), conflict: true };
        switch (action) {
            case 'load':
                if (!migrated && (state.revision || (!state.plan && !state.thread.length))) return view();
                break;
            case 'check':
                return { unchanged: true };
            case 'choose':
                if (!validPlan(plan)) return 400;
                if (profile !== undefined && (plan || typeof profile !== 'string' || profile.length > 512 || profile.startsWith('chatgpt-plan:'))) return 400;
                if (unified) state.sharedSettings = true;
                if (profile === undefined) delete state.profile;
                else state.profile = profile;
                state.plan = plan && { id: plan.id, model: plan.model, name: plan.name };
                if (plan?.effort) state.plan.effort = plan.effort;
                break;
            case 'context':
                if (!validAssistantContext(contextTokens)) return 400;
                if (taskTokens !== undefined) {
                    if (!validTaskBudget(taskTokens)) return 400;
                    state.taskTokens = taskTokens;
                }
                if (unified) state.sharedSettings = true;
                state.contextTokens = contextTokens;
                break;
            case 'descriptions':
                if (frontend || typeof includeDescriptions !== 'boolean') return 400;
                options.includeDescriptions = includeDescriptions;
                break;
            case 'checkpoint':
                if (!validReading(reading)) return 400;
                if (pending && pending.stamp !== reading.stamp) return 409;
                (state.readings ??= {})[origin] = reading;
                break;
            case 'discardRead':
                if (!pending || pending.stamp !== finishedRead) return 409;
                delete state.readings[origin];
                break;
            case 'append': {
                if (typeof reply?.question !== 'string' || typeof reply.answer !== 'string' || !Array.isArray(reply.sources)) return 400;
                const completed = { ...reply };
                delete completed.researchNotes;
                delete completed.reviewId;
                if (finishedRead !== undefined) {
                    if (!pending || pending.stamp !== finishedRead || reply.question !== pending.question
                        || pending.steps.length < pending.total) return 409;
                    // Move only original section findings into the same bounded
                    // history as the answer. Intermediate merges are redundant.
                    completed.researchNotes = pending.steps.slice(0, pending.total)
                        .map(({ source, answer, citations }) => ({ source, answer, citations }));
                    delete state.readings[origin];
                }
                if (completed.researchNotes || completed.readings?.length || completed.reviewed || completed.books?.length
                    || completed.sources.length || (Array.isArray(completed.receipt?.activity) && completed.receipt.activity.some(step => step?.books?.length))) {
                    completed.reviewId = randomUUID();
                }
                const story = frontend ? undefined : { avatar, identity: 'id:' + digest(integrity) };
                // The model's input budget never deletes saved correspondence.
                state.thread.push(unified === true
                    ? { ...completed, origin, story, location: group || (frontend ? 'Home' : file) } : completed);
                break;
            }
            case 'decision': {
                const { reviewId, index, status, stamp, draft } = consent ?? {};
                const review = state.thread.find(row => row.origin === origin && row.reviewId === reviewId);
                const row = review?.continuity?.rows?.[index];
                if (frontend || !revision || !reviewId || !Number.isInteger(index) || !row || review.readOnly
                    || !['Applied', 'Rejected', 'Deferred'].includes(status) || !['flashback', 'edit'].includes(row.kind)) return 400;
                if (row.status && row.status !== 'Deferred') return 409;
                if (status === 'Applied') {
                    const target = review.continuity.stamps.find(s => s.book === row.book);
                    if (!target || typeof stamp !== 'string' || !stamp || stamp.length > 100) return 400;
                    target.stamp = stamp;
                }
                if (draft && status !== 'Rejected') {
                    for (const key of row.kind === 'edit' ? ['after'] : ['after', 'title', 'when', 'era']) {
                        if (typeof draft[key] !== 'string' || draft[key].length > 12000) return 400;
                        row[key] = draft[key];
                    }
                }
                row.status = status;
                break;
            }
            case 'clear':
                delete state.readings;
                state.thread = [];
                state.clearedAt = Math.max(Date.now(), (state.clearedAt ?? 0) + 1);
                break;
            case 'dismiss':
            case 'approve':
            case 'applied': {
                const last = state.thread.at(-1);
                if (!last?.proposal || (last.origin ?? (key === 'frontend' ? 'frontend' : origin)) !== origin) return 409;
                if (action === 'dismiss') {
                    delete last.proposal;
                    last.dismissed = true;
                    break;
                }
                const { tool, change } = last.proposal;
                if (tool === 'specialist' || tool === 'rules') {
                    if (action !== 'approve' || last.readOnly || !revision || !change || consent !== (change.action ?? tool)) return 400;
                    if (tool === 'specialist') {
                        try {
                            state.agents = approvedAgents(change, state.agents, frontend);
                        } catch { return 400; }
                        if (change.task) last.delegated = change.agent.name;
                    } else {
                        if (typeof change.rules !== 'string' || change.rules.length > 6000 || (options.rules ?? '') !== change.before) return 400;
                        options.rules = change.rules;
                    }
                    delete last.proposal;
                    last.applied = true;
                    break;
                }
                if (action !== 'applied') return 400;
                if (last.proposal.contextTokens !== undefined) {
                    if (!validAssistantContext(last.proposal.contextTokens)) return 400;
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
        // Commit the content-free marker first. If interrupted, the next read
        // completes the clear even when the previous JSON is still on disk.
        if (action === 'clear') await writeFileAtomic(marker, String(state.clearedAt), { mode: 0o600 });
        await writeFileAtomic(target, JSON.stringify(state), { mode: 0o600 });
        if (action === 'clear') {
            const saved = JSON.parse(await readFile(target, 'utf8'));
            if (saved.revision !== state.revision || saved.thread.length !== 0 || saved.clearedAt !== state.clearedAt) {
                throw new Error('Could not verify the cleared Assistant conversation');
            }
        }
        return view();
    });
}
