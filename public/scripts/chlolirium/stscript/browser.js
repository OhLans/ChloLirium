import { asPipe, checkKey } from './expression.js';
import { flag, register } from './runtime.js';

const readableHtmlMethods = new Set(['hasAttributes', 'hasChildNodes', 'getAttributeNames', 'getBoundingClientRect']);
const liveDomMethods = new Set(['click', 'blur', 'focus', 'select', 'scrollIntoView', 'reportValidity']);
const writableProperties = new Set(['textContent', 'innerText', 'checked', 'disabled', 'selected', 'selectedIndex', 'hidden', 'open', 'scrollTop', 'scrollLeft', 'value']);
const forbiddenAttributes = new Set(['srcdoc', 'src', 'href', 'action', 'formaction', 'srcset']);

function parseWebUrl(value, allowRelative = false) {
    const url = allowRelative ? new URL(value, location.href) : new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Use an HTTP or HTTPS URL.');
    return url;
}

function atom(value) {
    return value == null || ['string', 'number', 'boolean'].includes(typeof value) ? value : String(value);
}

function domAction(element, args) {
    const key = checkKey(String(args.property ?? ''));
    const value = args.value;
    switch (args.action) {
        case 'click':
            element.click();
            return undefined;
        case 'value':
        case 'property': {
            const property = args.action === 'value' ? 'value' : key;
            if (value !== undefined) {
                if (!writableProperties.has(property)) throw new Error(`The property "${property}" is read-only in /dom.`);
                if (typeof element[property] === 'boolean') element[property] = flag(value);
                else element[property] = value;
                if (['value', 'checked', 'selectedIndex'].includes(property)) {
                    element.dispatchEvent(new Event('input', { bubbles: true }));
                    element.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }
            return atom(element[property]);
        }
        case 'attribute': {
            const attribute = String(args.attribute ?? '');
            if (!attribute) throw new Error('Expected an attribute name.');
            if (value !== undefined) {
                if (/^on/i.test(attribute) || forbiddenAttributes.has(attribute.toLowerCase())) throw new Error(`Cannot write the "${attribute}" attribute.`);
                element.setAttribute(attribute, value);
            }
            return element.getAttribute(attribute);
        }
        case 'call':
            if (!liveDomMethods.has(key) || typeof element[key] !== 'function') throw new Error(`Unknown /dom method "${key}".`);
            return atom(element[key]());
        default: throw new Error('Specify a /dom action.');
    }
}

export function registerBrowserCommands() {
    register('dom', (args, selector) => {
        const elements = [...document.querySelectorAll(selector)];
        const multi = flag(args.multi);
        if (!elements.length && !flag(args.quiet)) toastr.warning('No elements match the selector.');
        if (multi && args.target === undefined) return asPipe(elements.map(element => domAction(element, args)));
        const element = elements[multi ? Number(args.target) : 0];
        return asPipe(element ? domAction(element, args) : '');
    }, { named: ['quiet', 'multi', 'target', 'action', 'value', 'property', 'attribute'], helpString: 'Interact with elements already in the current page.' });

    for (const [command, multi] of [['$', false], ['$$', true]]) {
        register(command, (args, value) => {
            const fragment = document.createElement('template');
            fragment.innerHTML = String(value);
            const nodes = [...(args.query ? fragment.content.querySelectorAll(args.query) : fragment.content.children)];
            const read = element => {
                if (args.call) {
                    const method = checkKey(String(args.call));
                    if (!readableHtmlMethods.has(method)) throw new Error(`Unknown read-only HTML method "${method}".`);
                    return element[method]();
                }
                return atom(element[checkKey(String(args.take ?? 'outerHTML'))]);
            };
            return asPipe(multi ? nodes.map(read) : nodes.length ? read(nodes[0]) : '');
        }, { named: ['query', 'take', 'call'], helpString: 'Read one or more matching elements from HTML text.' });
    }

    register('fetch', async (_, url) => {
        const response = await fetch(parseWebUrl(url), { credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!response.ok) throw new Error(`Request failed (${response.status}).`);
        return response.text();
    }, { helpString: 'Fetch text directly in the browser. The destination must allow cross-origin requests.' });

    register('timestamp', () => String(Date.now()), { hiddenInput: true, helpString: 'Get the Unix timestamp in milliseconds.' });
    for (const level of ['log', 'warn', 'error']) {
        register(`console-${level}`, (_, value) => {
            console[level](value);
            return asPipe(value);
        }, { helpString: 'Write a value to the browser console.' });
    }
    register('sfx', async (args, value) => {
        const audio = new Audio(parseWebUrl(value, true).href);
        const volume = Number(args.volume ?? 1);
        audio.volume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
        if (flag(args.await)) {
            const finished = new Promise((resolve) => {
                audio.addEventListener('ended', resolve, { once: true });
                audio.addEventListener('error', resolve, { once: true });
            });
            await audio.play();
            await finished;
        } else {
            void audio.play().catch(error => console.warn('Could not play audio:', error.message));
        }
        return '';
    }, { named: ['volume', 'await'], helpString: 'Play a sound in the browser.' });
    register('fonts', async () => {
        if (typeof window.queryLocalFonts !== 'function') return '[]';
        const fonts = await window.queryLocalFonts();
        return asPipe([...new Set(fonts.map(font => font.family))]);
    }, { hiddenInput: true, helpString: 'List fonts if the browser provides local font access.' });
}
