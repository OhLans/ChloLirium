/** A small evaluator for the documented STScript expression syntax. It never evaluates JavaScript. */
const tokenPattern = /\s+|\{[a-z][\w-]*(?:::[^{}}]+)?\}|(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_$][\w$]*|<=>|===|!==|\*\*=?|\/\/=?|[+*/%-]=|\+\+|--|\*\.|==|!=|<=|>=|&&|\|\||\?\?|[+*/%<>!=?:,.()[\]{}-]/giy;
const regexLiteral = /\/((?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n])+)\/([dgimsuvy]*)/y;
const arithmeticAssignments = new Set(['+=', '-=', '*=', '/=', '//=', '%=', '**=']);
const binaryPowers = new Map([
    ['=', 1], ...[...arithmeticAssignments].map(operator => [operator, 1]),
    ['??', 3], ['xor', 4], ['or', 5], ['||', 5], ['and', 6], ['&&', 6],
    ['==', 7], ['!=', 7], ['===', 7], ['!==', 7],
    ['>', 8], ['>=', 8], ['<', 8], ['<=', 8], ['<=>', 8], ['in', 8], ['not in', 8], ['is', 8],
    ['+', 9], ['-', 9], ['*', 10], ['/', 10], ['//', 10], ['%', 10], ['**', 11],
]);
const identifier = /^[A-Za-z_$][\w$]*$/;
const forbidden = new Set(['__proto__', 'constructor', 'prototype']);

export function checkKey(key) {
    if (forbidden.has(String(key))) throw new Error('This property is not supported in expressions.');
    return key;
}

export function asValue(value) {
    if (typeof value !== 'string') return value;
    try {
        return JSON.parse(value);
    } catch {
        return value;
    }
}

export function asPipe(value) {
    if (value == null) return '';
    return typeof value === 'string' ? value : JSON.stringify(value);
}

export const truth = value => Boolean(asValue(value));
export const keysFrom = value => Array.isArray(asValue(value)) ? asValue(value) : [value];

export function getProperty(value, key) {
    key = checkKey(key);
    if (value == null) return undefined;
    if ((Array.isArray(value) || typeof value === 'string') && /^-\d+$/.test(String(key))) return value.at(Number(key));
    return Object.hasOwn(Object(value), key) ? value[key] : undefined;
}

function readString(token) {
    return token.slice(1, -1).replace(/\\(u[\da-f]{4}|.)/gi, (_, escaped) => {
        if (escaped.length === 5 && escaped[0].toLowerCase() === 'u') return String.fromCharCode(parseInt(escaped.slice(1), 16));
        return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' })[escaped] ?? escaped;
    });
}

function tokenize(source) {
    const pattern = new RegExp(tokenPattern.source, tokenPattern.flags);
    const tokens = [];
    let offset = 0;
    while (offset < source.length) {
        const previous = tokens.at(-1);
        if (source[offset] === '/' && (previous == null || binaryPowers.has(previous) || ['(', '[', '{', ':', ',', '!', '?', 'not'].includes(previous))) {
            regexLiteral.lastIndex = offset;
            const literal = regexLiteral.exec(source);
            if (literal) {
                tokens.push(literal[0]);
                offset = regexLiteral.lastIndex;
                pattern.lastIndex = offset;
                continue;
            }
        }
        const match = pattern.exec(source);
        if (!match) break;
        offset = pattern.lastIndex;
        if (match[0].trim()) tokens.push(match[0]);
    }
    if (offset !== source.length) throw new Error(`Invalid expression near "${source.slice(offset, offset + 20)}".`);
    return tokens;
}

export function compileExpression(source) {
    // Limit nesting/work before recursively building a tree from imported scripts.
    const tokens = tokenize(String(source));
    if (tokens.length > 2000) throw new Error('Expression is too long.');
    let offset = 0;
    const take = value => tokens[offset] === value ? (offset++, true) : false;
    const need = value => { if (!take(value)) throw new Error(`Expected "${value}" in expression.`); };
    const remaining = () => tokens[offset];
    const next = () => tokens[offset++];

    function readList(end, readItem) {
        const items = [];
        if (take(end)) return items;
        do {
            items.push(readItem());
            if (take(end)) return items;
        } while (take(','));
        need(end);
        return items;
    }

    function prefix() {
        const token = next();
        if (token?.startsWith('{') && token.length > 1) return ['macro', token.slice(1, -1)];
        if (token?.startsWith('/') && token.length > 2) {
            const end = token.lastIndexOf('/');
            return ['literal', new RegExp(token.slice(1, end), token.slice(end + 1))];
        }
        if (token === '(') {
            const node = parse(1);
            need(')');
            return node;
        }
        if (token === '[') return ['array', readList(']', () => parse(1))];
        if (token === '{') {
            return ['object', readList('}', () => {
                const key = next();
                if (typeof key !== 'string' || (!identifier.test(key) && !/^['"]/.test(key))) throw new Error('Expected an object key.');
                need(':');
                return [checkKey(identifier.test(key) ? key : readString(key)), parse(1)];
            })];
        }
        if (['not', '!', '+', '-', '++', '--'].includes(token)) {
            return ['prefix', token, parse(12)];
        }
        if (['true', 'false', 'null', 'undefined'].includes(token)) {
            return ['literal', { true: true, false: false, null: null, undefined: undefined }[token]];
        }
        if (typeof token !== 'string') throw new Error('The expression is incomplete.');
        if (/^['"]/.test(token)) return ['literal', readString(token)];
        if (/^\.?\d/.test(token)) return ['literal', Number(token)];
        if (identifier.test(token)) return ['name', checkKey(token)];
        throw new Error(`Unexpected "${token}" in expression.`);
    }

    function parse(minPower) {
        let left = prefix();
        while (remaining()) {
            const op = remaining();
            if (op === '.' || op === '*.') {
                next();
                const key = take('-') ? `-${next()}` : next();
                if (!key || !/^-?\w[\w$]*$/.test(key)) throw new Error('Expected a property name.');
                left = [op === '.' ? 'property' : 'project', left, ['literal', checkKey(key)]];
                continue;
            }
            if (/^\.\d+$/.test(op)) {
                left = ['property', left, ['literal', next().slice(1)]];
                continue;
            }
            if (take('[')) {
                left = ['property', left, parse(1)];
                need(']');
                continue;
            }
            if (op === '++' || op === '--') {
                left = ['postfix', next(), left];
                continue;
            }
            if (op === '?' && minPower <= 2) {
                next();
                const pass = parse(1);
                need(':');
                left = ['conditional', left, pass, parse(2)];
                continue;
            }
            const combined = op === 'not' && tokens[offset + 1] === 'in';
            const operator = combined ? 'not in' : op;
            const power = binaryPowers.get(operator);
            if (power == null || power < minPower) break;
            next();
            if (combined) next();
            const right = operator === 'is' ? ['literal', next()] : parse(power === 1 || operator === '**' ? power : power + 1);
            left = ['binary', operator, left, right];
        }
        return left;
    }

    const tree = parse(1);
    if (remaining()) throw new Error(`Unexpected "${remaining()}" in expression.`);
    return environment => evaluate(tree, environment);
}

function set(node, value, env) {
    if (node[0] === 'name') env.set(node[1], value);
    else if (node[0] === 'property') {
        const parent = evaluate(node[1], env);
        if (!parent || typeof parent !== 'object') throw new Error('Only properties of lists and dictionaries can be assigned.');
        const copy = Array.isArray(parent) ? parent.slice() : { ...parent };
        let key = checkKey(evaluate(node[2], env));
        if (Array.isArray(copy) && /^-\d+$/.test(String(key))) key = copy.length + Number(key);
        // Avoid allocating an arbitrarily large sparse list when saving JSON.
        if (Array.isArray(copy) && (!Number.isInteger(Number(key)) || Number(key) < 0 || Number(key) > copy.length)) throw new Error('List assignment is outside the list.');
        copy[key] = value;
        set(node[1], copy, env);
    } else throw new Error('Only a variable can be assigned here.');
    return value;
}

function evaluate(node, env) {
    const [kind, a, b, c] = node;
    const val = item => evaluate(item, env);
    switch (kind) {
        case 'literal': return a;
        case 'name': return env.get(a);
        case 'macro': return asValue(env.macro(a));
        case 'array': return a.map(val);
        case 'object': return Object.fromEntries(a.map(([key, child]) => [key, val(child)]));
        case 'property': return getProperty(val(a), val(b));
        case 'project': {
            const source = val(a);
            const key = val(b);
            return (Array.isArray(source) ? source : []).map(value => getProperty(value, key));
        }
        case 'conditional': return truth(val(a)) ? val(b) : val(c);
        case 'postfix':
        case 'prefix': {
            const value = val(b);
            if (a === 'not' || a === '!') return !truth(value);
            if (a === '+') return +value;
            if (a === '-') return -value;
            const result = set(b, Number(value) + (a === '++' ? 1 : -1), env);
            return kind === 'prefix' ? result : value;
        }
        case 'binary': {
            if (a === '=') return set(b, val(c), env);
            const left = val(b);
            if (arithmeticAssignments.has(a)) return set(b, compare(a.slice(0, -1), left, val(c)), env);
            if (a === 'and' || a === '&&') return truth(left) && truth(val(c));
            if (a === 'or' || a === '||') return truth(left) || truth(val(c));
            if (a === '??') return left ?? val(c);
            const right = val(c);
            if (a === 'is') {
                if (right === 'closure') return env.isClosure(left);
                if (right === 'list') return Array.isArray(left);
                if (right === 'dictionary') return !!left && !Array.isArray(left) && !env.isClosure(left) && !(left instanceof RegExp) && typeof left === 'object';
                return typeof left === right;
            }
            return compare(a, left, right);
        }
        default: throw new Error('Invalid expression.');
    }
}

export function compare(kind, left, right) {
    const matches = (pattern, value) => {
        pattern.lastIndex = 0;
        return pattern.test(String(value));
    };
    const regex = left instanceof RegExp ? left : right instanceof RegExp ? right : null;
    if (regex && ['==', '!=', '===', '!=='].includes(kind)) {
        const result = matches(regex, regex === left ? right : left);
        return kind.startsWith('!') ? !result : result;
    }
    switch (kind) {
        case '+': return left + right;
        case '-': return left - right;
        case '*': return left * right;
        case '/': return left / right;
        case '//': return Math.trunc(left / right);
        case '%': return left % right;
        case '**': return left ** right;
        case '<': return left < right;
        case '>': return left > right;
        case '<=': return left <= right;
        case '>=': return left >= right;
        case '<=>': return left < right ? -1 : left > right ? 1 : 0;
        case '==': return left == right;
        case '!=': return left != right;
        case '===': return left === right;
        case '!==': return left !== right;
        case 'xor': return truth(left) !== truth(right);
        case 'in':
        case 'not in': {
            const included = left instanceof RegExp ? (Array.isArray(right) ? right : [right]).some(value => matches(left, value))
                : typeof right === 'string' || Array.isArray(right)
                    ? right.includes(left)
                    : right != null && Object.hasOwn(Object(right), left);
            return kind === 'in' ? included : !included;
        }
        default: throw new Error(`Unknown comparison: ${kind}.`);
    }
}
