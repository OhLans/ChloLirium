import { power_user as prefs } from '../../power-user.js';
import { phoneMessageOptions } from '../moonlit-echoes/src/services/chat-controls.js';
import { bindAppearance } from './atelier-state.js';
import { element, labelInput } from './components.js';

const keys = Object.keys(phoneMessageOptions);
// Reading Mode is a temporary overlay. Theme saves only capture individual choices.
let reading = false;
const changes = new EventTarget();

function sync() {
    const hidden = reading ? keys : prefs.chat_appearance?.phoneHidden ?? [];
    const chat = document.getElementById('chat');
    for (const key of keys) chat.classList.toggle('cm-hide-' + key, hidden.includes(key));
    changes.dispatchEvent(new CustomEvent('sync', { detail: hidden }));
}

export function mountMessageVisibility(root, readButton, signal) {
    const fields = new Map();
    for (const [key, title] of Object.entries(phoneMessageOptions)) {
        const label = element('label', 'atelier-row');
        const input = element('input');
        input.type = 'checkbox';
        labelInput(input, title);
        fields.set(key, input);
        input.addEventListener('change', () => {
            // Taking manual control keeps the other displayed switches as they are.
            reading = false;
            prefs.chat_appearance.phoneHidden = keys.filter(name => fields.get(name).checked);
            sync();
        });
        label.append(element('span', '', title), input);
        root.append(label);
    }
    changes.addEventListener('sync', ({ detail }) => {
        for (const [key, input] of fields) input.checked = detail.includes(key);
        readButton?.setAttribute('aria-pressed', String(reading));
    }, { signal });
    if (readButton) {
        readButton.addEventListener('click', () => {
            reading = !reading;
            sync();
        }, { signal });
    } else {
        root.append(element('p', 'chlo-appearance-note', 'Message actions include the menu and pencil. Swipe controls stay available on the latest reply.'));
        bindAppearance(sync);
    }
    sync();
}
