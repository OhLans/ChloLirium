import { assistantInstructions, validTaskBudget } from '../../../shared/story-memory.js';

export function readingLimits(requested, advertised, fallback, stage, plan = false) {
    const known = Number.isSafeInteger(advertised) && advertised > 0;
    const maximum = requested === 'maximum';
    const target = maximum ? (known ? advertised : plan ? 128000 : fallback) : requested || fallback;
    const context = known ? Math.min(target, advertised) : target;
    const detailed = ['continuity', 'tool-books', 'tool-preset', 'tool-tracker', 'tool-writing', 'tool-extension', 'tool-specialist', 'tool-rules'].includes(stage);
    const responseTokens = Math.min(detailed ? 8192 : 2048, Math.floor(context / 7));
    const capacity = (name, reserve) => Math.floor((context - reserve - Math.ceil(assistantInstructions(name).length / 3) - 80) * 0.95);
    const sectionTokens = Math.min(768, responseTokens);
    const budget = capacity(stage, responseTokens);
    const sectionBudget = capacity('section', sectionTokens);
    const finalBudget = stage === 'originals' ? capacity('synthesis', responseTokens) : budget;
    return { budget, sectionBudget, finalBudget, context, fallback: maximum && !known, sectionTokens, responseTokens };
}

function estimate(text) {
    return Math.ceil(new TextEncoder().encode(text).length / 3);
}

// One ledger per user task, including section reads, merges and verification.
// Reserve input and reply space before dispatch. Provider usage, when present,
// includes tokens that the local tokenizer cannot see (such as reasoning).
export function taskBudget(limit = 0, count, signal, progress, previous) {
    if (!validTaskBudget(limit)) throw new Error('Review the task budget in General settings.');
    const usage = { limit, requests: previous?.requests ?? 0, tokens: previous?.tokens ?? 0, estimated: previous?.estimated ?? false };
    return async (stage, content, reserve) => {
        signal.throwIfAborted();
        const prompt = assistantInstructions(stage) + '\n' + content;
        const measured = limit ? await count(prompt) : 0;
        signal.throwIfAborted();
        const input = (measured > 0 ? measured : estimate(prompt)) + 16;
        if (limit && usage.tokens + input + reserve > limit) {
            throw new Error('Task budget reached after ' + usage.requests + ' requests. The next request needs about ' +
                (input + reserve).toLocaleString() + ' tokens including reply space. Increase the task budget in General or ask for a smaller range.');
        }
        usage.requests++;
        progress(undefined, usage);
        return (packet, text) => {
            const reported = packet?.usage;
            const total = reported?.total_tokens ?? (reported?.prompt_tokens + reported?.completion_tokens);
            if (Number.isSafeInteger(total) && total > 0) usage.tokens += total;
            else {
                usage.tokens += input + estimate(text);
                usage.estimated = true;
            }
            progress(undefined, usage);
            return { ...usage };
        };
    };
}
