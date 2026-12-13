import { DOMPurify, showdown } from '../../../lib.js';
import { node } from './controls.js';

const markdown = new showdown.Converter({
    noHeaderId: true,
    requireSpaceBeforeHeadingText: true, // A line starting with #15 is a citation.
    literalMidWordUnderscores: true,
    simpleLineBreaks: true,
    strikethrough: true,
    tables: true,
    disableForced4SpacesIndentedSublists: true,
});

// Keep provider output passive, including when a saved conversation is reopened.
const formatting = {
    ALLOWED_TAGS: [
        'p', 'br', 'strong', 'em', 'del', 'code', 'pre', 'blockquote', 'hr',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ol', 'ul', 'li',
        'table', 'thead', 'tbody', 'tr', 'th', 'td',
    ],
    ALLOWED_ATTR: ['start'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
};

// Switching tabs rebuilds the panel. Reuse each rendered reply until its thread is replaced.
const rendered = new WeakMap();

export function renderAnswer(item) {
    if (rendered.has(item)) return rendered.get(item);
    const reply = node('div', '', 'mw-answer');
    try {
        reply.append(DOMPurify.sanitize(markdown.makeHtml(item.answer), formatting));
    } catch {
        reply.append(node('p', item.answer));
    }
    rendered.set(item, reply);
    return reply;
}
