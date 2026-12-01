import { existsGlobalVariable, existsLocalVariable, getGlobalVariable, getLocalVariable } from '../../variables.js';
import { asPipe, asValue, checkKey, compare, compileExpression, getProperty, keysFrom, truth } from './expression.js';
import { argsList, evaluateExpression, executeBody, expressionEnvironment, findVariable, flag, isClosure, register, resolveValue } from './runtime.js';

function collection(args, value) {
    const data = resolveValue(args, value);
    if (!data || typeof data !== 'object') throw new Error('Expected a list or dictionary.');
    return data;
}

function list(args, value) {
    const data = collection(args, value);
    if (!Array.isArray(data)) throw new Error('Expected a list.');
    return data;
}

function source(args, value) {
    if (args.var !== undefined) return asValue(existsLocalVariable(args.var) ? getLocalVariable(args.var) : '');
    if (args.globalvar !== undefined) return asValue(existsGlobalVariable(args.globalvar) ? getGlobalVariable(args.globalvar) : '');
    return resolveValue(args, value);
}

function setPath(root, path, value) {
    if (!path.length) return value;
    let node = root;
    for (const part of path.slice(0, -1)) {
        const key = checkKey(part);
        if (!Object.hasOwn(node, key) || !node[key] || typeof node[key] !== 'object') node[key] = {};
        node = node[key];
    }
    node[checkKey(path.at(-1))] = value;
    return root;
}

function shuffled(items) {
    for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
}

async function compareSort(items, comparator) {
    if (items.length < 2) return items;
    const midpoint = Math.floor(items.length / 2);
    const left = await compareSort(items.slice(0, midpoint), comparator);
    const right = await compareSort(items.slice(midpoint), comparator);
    let i = 0, j = 0;
    const output = [];
    while (i < left.length && j < right.length) {
        if (await comparator(left[i], right[j]) <= 0) output.push(left[i++]);
        else output.push(right[j++]);
    }
    return output.concat(left.slice(i), right.slice(j));
}

export function registerCollections() {
    for (const method of ['pop', 'push', 'shift', 'unshift']) {
        const addsItems = method === 'push' || method === 'unshift';
        register(method, (args, value) => {
            const [input, ...items] = argsList(value);
            const target = list(args, input).slice();
            const removed = target[method](...items.map(asValue));
            findVariable(args, input)?.set(target);
            return asPipe(addsItems ? target : removed);
        }, { ...(addsItems ? { split: null } : {}), helpString: 'Add or remove items from a list or variable.' });
    }
    register('getat', (args, value) => asPipe(keysFrom(args.index).reduce(getProperty, source(args, value))), {
        named: ['index', 'var', 'globalvar'], helpString: 'Read an index, key, or path from a list or dictionary.',
    });
    register('setat', (args, value) => {
        const input = args.value ?? args._scope?.pipe ?? '{}';
        const target = structuredClone(collection(args, input));
        return asPipe(setPath(target, keysFrom(args.index), asValue(value)));
    }, { named: ['index', 'value'], helpString: 'Set an index, key, or path in a list or dictionary.' });
    register('dict', (args, value) => {
        const entries = source(args, value);
        if (!Array.isArray(entries)) throw new Error('Expected a list.');
        return asPipe(Object.fromEntries(entries.map(([key, item]) => [checkKey(key), item])));
    }, { named: ['var', 'globalvar'], helpString: 'Create a dictionary from key/value pairs.' });
    register('keys', (args, value) => asPipe(Object.keys(collection(args, value))), { helpString: 'Get the keys of a dictionary.' });
    register('reverse', (args, value) => asPipe(list(args, value).toReversed()), { helpString: 'Reverse a list.' });
    register('shuffle', (args, value) => asPipe(shuffled(list(args, value).slice())), { helpString: 'Shuffle a list.' });
    register('pick', (args, value) => {
        const items = shuffled(list(args, value).slice()).slice(0, Math.max(0, Number(args.items ?? 1)));
        return asPipe(flag(args.list) || args.items > 1 ? items : items[0]);
    }, { named: ['items', 'list'], helpString: 'Choose one or more items without replacement.' });
    register('flatten', (args, value) => asPipe(list(args, value).flat(Number(args.depth ?? 1))), { named: ['depth'], helpString: 'Flatten a nested list.' });
    register('slice', (args, value) => {
        const data = resolveValue(args, value);
        const length = data?.length ?? 0;
        const start = Number(args.start ?? 0);
        const end = args.end != null ? Number(args.end) : args.length != null ? (start < 0 ? Math.max(0, length + start) : start) + Number(args.length) : undefined;
        return asPipe(data?.slice?.(start, end) ?? '');
    }, { named: ['start', 'end', 'length'], helpString: 'Take a slice of a string or list.' });
    register('splice', (args, value) => {
        const data = resolveValue(args, value);
        const target = Array.isArray(data) ? data.slice() : Array.from(String(data ?? ''));
        const insertion = args.insert === undefined ? [] : (Array.isArray(data) ? argsList(asValue(args.insert)) : Array.from(String(args.insert)));
        const start = Number(args.start ?? 0);
        const count = args.delete ?? (insertion.length > 0 ? 0 : target.length);
        target.splice(start, Number(count), ...insertion);
        return asPipe(Array.isArray(data) ? target : target.join(''));
    }, { named: ['start', 'delete', 'insert'], helpString: 'Insert or remove items in a string or list.' });

    for (const kind of ['foreach', 'map', 'filter', 'find', 'groupby']) {
        register(kind, async (args, value) => {
            const [input, ...parts] = argsList(value);
            const legacyInput = args.list !== undefined || args.var !== undefined || args.globalvar !== undefined;
            const data = legacyInput ? source(args, args.list) : collection(args, input);
            if (!data || typeof data !== 'object') throw new Error('Expected a list or dictionary.');
            const scriptParts = legacyInput ? argsList(value) : parts;
            const body = isClosure(scriptParts[0]) ? scriptParts[0] : scriptParts.join(' ');
            const script = isClosure(body) || body.trimStart().startsWith('/');
            const expression = script ? null : compileExpression(body);
            const pairs = Array.isArray(data) ? data.map((item, index) => [index, item]) : Object.entries(data);
            if (kind === 'find' && flag(args.last)) pairs.reverse();
            const grouped = new Map();
            const output = [];
            for (const [index, item] of pairs) {
                if (args._abortController?.signal.aborted) break;
                const bindings = { item, index };
                const result = script
                    ? await executeBody(args, body, bindings, [item, index])
                    : { pipe: expression(expressionEnvironment(args, bindings)) };
                if (result?.isBreak || result?.isAborted) break;
                if (kind === 'find' && truth(result?.pipe)) return asPipe(flag(args.index) ? index : item);
                if (kind === 'filter' && truth(result?.pipe)) output.push([index, item]);
                if (kind === 'map') output.push([index, asValue(result?.pipe)]);
                if (kind === 'groupby') {
                    const key = String(result?.pipe ?? '');
                    if (!grouped.has(key)) grouped.set(key, []);
                    grouped.get(key).push(item);
                }
                if (kind === 'foreach') output.push(result?.pipe);
            }
            if (kind === 'find') return '';
            if (kind === 'foreach') return asPipe(output.at(-1));
            if (kind === 'groupby') return asPipe(Object.fromEntries(grouped));
            return asPipe(Array.isArray(data) || flag(args.aslist) ? output.map(([, item]) => item) : Object.fromEntries(output));
        }, { named: ['index', 'last', 'aslist', 'list', 'var', 'globalvar'], split: 1, helpString: 'Process each item using an STScript expression or closure.' });
    }

    register('reduce', async (args, value) => {
        const [input, body] = argsList(value);
        const data = list(args, input);
        let accumulator = Object.hasOwn(args, 'initial') ? asValue(args.initial) : data[0];
        let index = Object.hasOwn(args, 'initial') ? 0 : 1;
        for (; index < data.length; index++) {
            if (args._abortController?.signal.aborted) break;
            const item = data[index];
            const result = await executeBody(args, body, { item, index, accumulator }, [accumulator, item, index, data]);
            if (result?.isBreak || result?.isAborted) break;
            accumulator = asValue(result?.pipe);
        }
        return asPipe(accumulator);
    }, { named: ['initial'], split: 1, helpString: 'Reduce a list with an accumulator closure.' });

    register('sorte', async (args, value) => {
        const [input, ...parts] = argsList(value);
        const data = list(args, input).slice();
        const body = isClosure(parts[0]) ? parts[0] : parts.join(' ');
        const key = args.key;
        const pairs = [];
        for (const item of data) {
            pairs.push({ item, key: key ? asValue((await executeBody(args, key, { item }, [item])).pipe) : item });
        }
        const sorted = await compareSort(pairs, async ({ key: a }, { key: b }) => {
            if (args._abortController?.signal.aborted) return 0;
            if (isClosure(body)) return Number((await executeBody(args, body, { a, b }, [a, b]))?.pipe) || 0;
            if (body) return Number(evaluateExpression(body, args, { a, b })) || 0;
            return compare('<=>', a, b);
        });
        const items = sorted.map(({ item }) => item);
        findVariable(args, input)?.set(items);
        return asPipe(items);
    }, { named: ['key'], split: 1, helpString: 'Sort a list, optionally using a key or comparison closure.' });
}
