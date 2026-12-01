import { Popup } from '../../popup.js';
import { registerBrowserCommands } from './browser.js';
import { registerChatCommands } from './chat.js';
import { registerCollections } from './collections.js';
import { registerFlow } from './flow.js';
import { commandNames, register } from './runtime.js';
import { registerTextCommands } from './text.js';

let initialized = false;

/** Native compatibility for LALib STScript commands, implemented from their documented inputs and outputs. */
export function registerChloScriptCommands() {
    if (initialized) return;
    registerFlow();
    registerCollections();
    registerTextCommands();
    registerChatCommands();
    registerBrowserCommands();

    register('lalib?', async (_, topic) => {
        const help = document.createElement('div');
        const text = document.createElement('p');
        text.textContent = topic === 'expressions'
            ? 'Use /= with numbers, quoted strings, saved variables, comparisons (including in and not in), arithmetic, or and and. Example: /= (1 + 2) * 3 and "foo" in "foobar". Dot paths read properties and *. reads that property on each item.'
            : [...commandNames, 'test', 'char-get'].sort().map(command => `/${command}`).join(', ');
        help.append(text);
        await Popup.show.text('STScript compatibility commands', help);
        return '';
    }, { helpString: 'Show the built-in LALib compatibility commands.' });
    initialized = true;
}
