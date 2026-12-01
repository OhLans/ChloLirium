import { substituteParams } from '../../../script.js';
import { executeSlashCommandsWithOptions } from '../../slash-commands.js';
import { SlashCommand } from '../../slash-commands/SlashCommand.js';
import { ARGUMENT_TYPE, SlashCommandArgument, SlashCommandNamedArgument } from '../../slash-commands/SlashCommandArgument.js';
import { SlashCommandBreakController } from '../../slash-commands/SlashCommandBreakController.js';
import { SlashCommandClosure } from '../../slash-commands/SlashCommandClosure.js';
import { SlashCommandParser } from '../../slash-commands/SlashCommandParser.js';
import { SlashCommandScope } from '../../slash-commands/SlashCommandScope.js';
import { existsGlobalVariable, existsLocalVariable, getGlobalVariable, getLocalVariable, setGlobalVariable, setLocalVariable } from '../../variables.js';
import { asPipe, asValue, checkKey, compileExpression } from './expression.js';

const anyTypes = [ARGUMENT_TYPE.STRING, ARGUMENT_TYPE.LIST, ARGUMENT_TYPE.DICTIONARY, ARGUMENT_TYPE.NUMBER, ARGUMENT_TYPE.BOOLEAN, ARGUMENT_TYPE.CLOSURE];
export const commandNames = new Set();

export function register(name, callback, options = {}) {
    const { named = [], split, hiddenInput = false, ...rest } = options;
    if (Object.hasOwn(SlashCommandParser.commands, name)) return;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name,
        callback,
        ...rest,
        ...(split === undefined ? {} : { splitUnnamedArgument: true, splitUnnamedArgumentCount: split }),
        namedArgumentList: named.map(entry => {
            const props = typeof entry === 'string' ? { name: entry } : entry;
            return SlashCommandNamedArgument.fromProps({ description: props.name, typeList: anyTypes, ...props });
        }),
        unnamedArgumentList: hiddenInput ? [] : [SlashCommandArgument.fromProps({ description: 'Input', typeList: anyTypes, acceptsMultiple: split !== undefined })],
    }));
    commandNames.add(name);
}

export const argsList = value => Array.isArray(value) ? value : [value];
export const flag = (value, defaultValue = false) => value === undefined ? defaultValue : value === '' || value === true || value === 'true' || value === 'on' || value === '1';

export function findVariable(args, name) {
    if (typeof name !== 'string' || !/^[\w$-]+$/.test(name)) return null;
    checkKey(name);
    const scope = args._scope;
    if (scope?.existsVariable(name)) return { get: () => scope.getVariable(name), set: value => scope.setVariable(name, asPipe(value)) };
    if (existsLocalVariable(name)) return { get: () => getLocalVariable(name), set: value => setLocalVariable(name, asPipe(value)) };
    if (existsGlobalVariable(name)) return { get: () => getGlobalVariable(name), set: value => setGlobalVariable(name, asPipe(value)) };
    return null;
}

export const resolveValue = (args, value) => asValue(findVariable(args, value)?.get() ?? value);

export function substituteWithScope(args, text) {
    const scope = args._scope;
    const macros = Object.fromEntries((scope?.macroList ?? []).map(({ key, value }) => [key, () => asPipe(value)]));
    return substituteParams(text, { dynamicMacros: {
        ...macros,
        pipe: () => scope?.pipe,
        var: { list: { min: 1, max: 2 }, handler: ctx => asPipe(scope?.existsVariable(ctx.list[0]) ? scope.getVariable(ctx.list[0], ctx.list[1]) : '') },
    } });
}

export function expressionEnvironment(args, variables = {}) {
    const values = new Map([...Object.entries(args).filter(([key]) => !key.startsWith('_')), ...Object.entries(variables)]);
    return {
        macro: name => substituteWithScope(args, '{{' + name + '}}'),
        isClosure,
        get(name) {
            if (values.has(name)) return asValue(values.get(name));
            if (name === 'pipe') return asValue(args._scope?.pipe ?? '');
            return asValue(findVariable(args, name)?.get());
        },
        set(name, value) {
            if (values.has(name)) values.set(name, value);
            else {
                const native = findVariable(args, name);
                if (native) native.set(value);
                else if (args._scope) args._scope.letVariable(name, asPipe(value));
                else values.set(name, value);
            }
        },
    };
}

export const evaluateExpression = (source, args, vars) => compileExpression(source)(expressionEnvironment(args, vars));
export const isClosure = value => value instanceof SlashCommandClosure;

export async function executeBody(args, body, bindings = {}, supplied = []) {
    if (!isClosure(body) && typeof body !== 'string') throw new Error('Expected an STScript closure.');
    if (isClosure(body)) {
        const closure = body.getCopy();
        closure.scope.parent ??= args._scope;
        closure.scope.pipe = args._scope?.pipe;
        closure.providedArgumentList = closure.argumentList.slice(0, supplied.length).map((definition, index) => ({
            name: definition.name,
            value: asPipe(supplied[index]),
        }));
        for (const [name, value] of Object.entries(bindings)) {
            closure.scope.setMacro(name, asPipe(value));
            if (!closure.scope.existsVariableInScope(name) && !closure.argumentList.some(argument => argument.name === name)) {
                closure.scope.letVariable(name, asPipe(value));
            }
        }
        closure.breakController = new SlashCommandBreakController();
        closure.abortController = args._abortController ?? closure.abortController;
        return closure.execute();
    }
    const scope = new SlashCommandScope(args._scope);
    for (const [name, value] of Object.entries(bindings)) {
        scope.setMacro(name, asPipe(value));
        scope.letVariable(name, asPipe(value));
    }
    return executeSlashCommandsWithOptions(body, {
        scope,
        parserFlags: args._parserFlags,
        abortController: args._abortController,
        handleParserErrors: false,
        handleExecutionErrors: false,
    });
}
