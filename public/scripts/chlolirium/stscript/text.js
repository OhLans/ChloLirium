import { DiffMatchPatch } from '../../../lib.js';
import { Popup } from '../../popup.js';
import { copyText, download, escapeRegex, regexFromString } from '../../utils.js';
import { asPipe, asValue } from './expression.js';
import { argsList, executeBody, flag, register, resolveValue, substituteWithScope } from './runtime.js';

function getRegExp(value) {
    if (value == null) throw new Error('Provide a regular expression.');
    const pattern = regexFromString(String(value));
    if (!pattern) throw new Error('Expected a valid regular expression.');
    return pattern;
}

const input = value => String(value ?? '');

export function registerTextCommands() {
    register('split', (args, value) => {
        const find = args.find ?? ',';
        const segments = input(value).split(/^\//.test(find) ? getRegExp(find) : find);
        return asPipe(flag(args.trim, true) ? segments.map(part => part.trim()) : segments);
    }, { named: ['find', 'trim'], helpString: 'Split text on a string or regex.' });
    register('join', (args, value) => {
        const items = resolveValue(args, value);
        if (!Array.isArray(items)) throw new Error('Expected a list to join.');
        return items.map(asPipe).join(args.glue ?? ', ');
    }, { named: ['glue'], helpString: 'Join a list into text.' });

    register('trim', (_, value) => input(value).trim(), { helpString: 'Remove leading and trailing whitespace.' });
    for (const where of ['start', 'end', 'both']) {
        register(`pad-${where}`, (args, value) => {
            const [size, text] = argsList(value);
            const length = Math.max(0, Math.min(100000, Number(size) || 0));
            const fill = input(args.fill ?? ' ');
            const word = input(text);
            if (where === 'start') return word.padStart(length, fill);
            if (where === 'end') return word.padEnd(length, fill);
            return word.padStart(word.length + Math.max(0, Math.floor((length - word.length) / 2)), fill).padEnd(length, fill);
        }, { named: ['fill'], split: 1, helpString: 'Pad a string to a given length.' });
    }
    register('json-pretty', (_, value) => JSON.stringify(JSON.parse(value), null, 2), { helpString: 'Indent JSON for reading.' });
    register('substitute', (args, value) => substituteWithScope(args, input(value)), { helpString: 'Perform another round of macro substitution.' });
    register('encodeURIComponent', (_, value) => encodeURIComponent(value), { helpString: 'Encode a URL component.' });
    register('decodeURIComponent', (_, value) => decodeURIComponent(value), { helpString: 'Decode a URL component.' });
    for (const kind of ['wordcount', 'sentencecount', 'segment']) {
        register(kind, (args, value) => {
            const granularity = kind === 'wordcount' ? 'word' : kind === 'sentencecount' ? 'sentence' : args.granularity ?? 'word';
            const pieces = [...new Intl.Segmenter(args.language ?? 'en', { granularity }).segment(input(value))];
            if (kind === 'segment') return asPipe(pieces.map(part => part.segment));
            return String(granularity === 'word' ? pieces.filter(part => part.isWordLike).length : pieces.filter(part => part.segment.trim()).length);
        }, { named: ['language', 'granularity'], helpString: 'Split or count words, sentences, or text segments.' });
    }

    register('re-escape', (_, value) => escapeRegex(input(value)).replaceAll('/', '\\/'), { helpString: 'Escape a literal for use inside a regex.' });
    register('re-test', (args, value) => String(getRegExp(args.find).test(input(value))), { named: ['find'], helpString: 'Check whether a regular expression matches.' });
    register('re-exec', (args, value) => {
        const pattern = getRegExp(args.find);
        const matchToObject = match => match == null ? null : Object.assign({
            index: match.index, input: match.input,
        }, match, Object.fromEntries(Object.entries(match.groups ?? {}).map(([key, value]) => [`:${key}`, value])));
        if (flag(args.first)) return asPipe(matchToObject(pattern.exec(input(value))));
        if (!pattern.global) return asPipe([pattern.exec(input(value))].filter(Boolean).map(matchToObject));
        return asPipe([...input(value).matchAll(pattern)].map(matchToObject));
    }, { named: ['find', 'first'], helpString: 'Return a regex match or all matches, including capture groups.' });
    register('re-replace', async (args, value) => {
        const pattern = getRegExp(args.find);
        const text = input(value);
        if (!args.cmd) return text.replace(pattern, input(args.replace));
        const hits = pattern.global ? [...text.matchAll(pattern)] : [pattern.exec(text)].filter(Boolean);
        if (!hits.length) return text;
        let output = '', end = 0;
        const body = typeof args.cmd === 'string' ? args.cmd.replace(/\$(\d+)/g, '{{group::$1}}') : args.cmd;
        for (const hit of hits) {
            if (args._abortController?.signal.aborted) break;
            const bindings = { match: hit[0], groups: hit.groups ?? {}, index: hit.index };
            hit.forEach((value, i) => { bindings[`group::${i}`] = value ?? ''; });
            const result = await executeBody(args, body, bindings, [...hit]);
            output += text.slice(end, hit.index) + asPipe(result?.pipe);
            end = hit.index + hit[0].length;
        }
        return output + text.slice(end);
    }, { named: ['find', 'replace', 'cmd'], helpString: 'Replace regex matches with text or output from a closure.' });

    register('ifempty', (args, fallback) => {
        const v = asValue(args.value);
        return asPipe(v == null || v === '' || (typeof v === 'object' && !Object.keys(v).length) ? fallback : args.value);
    }, { named: ['value'], helpString: 'Use a fallback when a string, list, or dictionary is empty.' });
    register('ifnullish', (args, fallback) => asPipe(args.value == null || args.value === '' ? fallback : args.value), {
        named: ['value'], helpString: 'Use a fallback when a value is missing.',
    });
    register('copy', (_, value) => { copyText(input(value)); return input(value); }, { helpString: 'Copy text to the clipboard.' });
    register('download', (args, value) => {
        const filename = `${args.name ?? `SillyTavern-${new Date().toISOString().replaceAll(':', '-')}`}.${args.ext ?? 'txt'}`;
        download(input(value), filename, 'text/plain');
        return input(value);
    }, { named: ['name', 'ext'], helpString: 'Download text as a file.' });
    register('diff', async args => {
        const strip = str => flag(args.stripcode, true) ? input(str).replace(/^\s*```[^\n]*\n|\n```\s*$/g, '') : input(str);
        const old = strip(args.old);
        const next = strip(args.new);
        const changes = new DiffMatchPatch().diff_main(old, next);
        if (!changes.some(([op]) => op !== 0)) return next;
        const preview = document.createElement('div');
        const text = document.createElement('p');
        text.textContent = args.notes || 'Review changes';
        preview.append(text);
        const pre = document.createElement('pre');
        pre.style.whiteSpace = 'pre-wrap';
        for (const [type, segment] of changes) {
            if (flag(args.all, true) === false && !type) continue;
            const part = document.createElement(type < 0 ? 'del' : type > 0 ? 'ins' : 'span');
            part.textContent = segment;
            pre.append(part);
        }
        preview.append(pre);
        if (!flag(args.buttons, true)) {
            await Popup.show.text('', preview);
            return next;
        }
        const accepted = await Popup.show.confirm('', preview, { okButton: 'Use new text', cancelButton: 'Keep old text' });
        return accepted ? next : old;
    }, { named: ['old', 'new', 'buttons', 'notes', 'all', 'stripcode'], hiddenInput: true, helpString: 'Compare two pieces of text before choosing which to keep.' });
}
