import { asPipe, truth } from './expression.js';
import { argsList, evaluateExpression, executeBody, isClosure, register, resolveValue } from './runtime.js';

const branches = new WeakMap();
const exceptions = new WeakMap();
const switches = new WeakMap();
const currentPipe = args => asPipe(args._scope?.pipe);

async function condition(args, parts) {
    if (isClosure(parts[0])) return truth((await executeBody(args, parts[0]))?.pipe);
    if (!parts.length) return false;
    return truth(evaluateExpression(parts.join(' '), args));
}

export function registerFlow() {
    register('=', (args, value) => asPipe(evaluateExpression(value, args)), { rawQuotes: true, helpString: 'Evaluate an STScript expression without running JavaScript.' });
    register('and', (args, value) => String(argsList(value).every(item => truth(resolveValue(args, item)))), {
        split: null, helpString: 'Return true if every input is true.',
    });
    register('or', (args, value) => String(argsList(value).some(item => truth(resolveValue(args, item)))), {
        split: null, helpString: 'Return true if any input is true.',
    });
    register('not', (args, value) => String(!truth(resolveValue(args, value))), { helpString: 'Invert a boolean.' });

    for (const kind of ['ife', 'elseif']) {
        register(kind, async (args, value) => {
            const scope = args._scope;
            if (kind === 'ife') branches.set(scope, false);
            if (branches.get(scope)) return currentPipe(args);
            const parts = argsList(value).slice();
            const body = isClosure(parts.at(-1)) && parts.length > 1 ? parts.pop() : null;
            const result = await condition(args, parts);
            branches.set(scope, result);
            if (!body) return String(result);
            return result ? asPipe((await executeBody(args, body))?.pipe) : currentPipe(args);
        }, { helpString: 'Run a closure when its condition matches.' });
    }
    register('else', async (args, body) => {
        if (branches.get(args._scope) !== false) return currentPipe(args);
        branches.delete(args._scope);
        return asPipe((await executeBody(args, body))?.pipe);
    }, { helpString: 'Run a closure when no preceding branch matched.' });
    register('then', async (args, body) => branches.get(args._scope)
        ? asPipe((await executeBody(args, body))?.pipe) : currentPipe(args), { helpString: 'Run a closure after a true condition.' });

    register('whilee', async (args, value) => {
        const parts = argsList(value).slice();
        const body = parts.pop();
        let latest = '';
        for (let iterations = 0; iterations < 10000; iterations++) {
            if (args._abortController?.signal.aborted || !(await condition(args, parts))) return latest;
            const result = await executeBody(args, body);
            latest = asPipe(result?.pipe);
            if (result?.isBreak || result?.isAborted) return latest;
        }
        throw new Error('Loop limit reached.');
    }, { helpString: 'Repeat a closure while its condition is true.' });

    register('switch', (args, value) => {
        switches.set(args._scope, { value: resolveValue(args, value), matched: false });
        return asPipe(value);
    }, { helpString: 'Set the value used by subsequent /case commands.' });
    register('case', async (args, value) => {
        const state = switches.get(args._scope);
        if (!state || state.matched) return currentPipe(args);
        const parts = argsList(value);
        const result = parts.length === 1 || resolveValue(args, parts[0]) == state.value;
        if (!result) return currentPipe(args);
        state.matched = true;
        return asPipe((await executeBody(args, parts.at(-1)))?.pipe);
    }, { split: 1, helpString: 'Run the first matching case of a switch.' });

    register('try', async (args, body) => {
        exceptions.delete(args._scope);
        try {
            return asPipe((await executeBody(args, body))?.pipe);
        } catch (error) {
            exceptions.set(args._scope, error.message);
            return '';
        }
    }, { helpString: 'Run a script and handle failures with /catch.' });
    register('catch', async (args, body) => {
        if (!exceptions.has(args._scope)) return currentPipe(args);
        const message = exceptions.get(args._scope);
        exceptions.delete(args._scope);
        return asPipe((await executeBody(args, body, { exception: message, error: message }))?.pipe);
    }, { helpString: 'Handle a script exception.' });

    register('fireandforget', (args, body) => {
        void executeBody(args, body).catch(error => console.error('Background STScript failed:', error));
        return currentPipe(args);
    }, { helpString: 'Start a closure without waiting for it to finish.' });
}
