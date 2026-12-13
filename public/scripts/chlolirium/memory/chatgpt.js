import { getRequestHeaders } from '../../../script.js';
import { Popup } from '../../popup.js';
import { syncAssistant } from './assistant-state.js';
import { button, field, node } from './controls.js';

async function request(action, payload, signal) {
    const response = await fetch('/api/chatgpt-plan/' + action, {
        method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(payload), signal, cache: 'no-store',
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && !Object.keys(data).length && action !== 'cancel') {
        throw new Error('The local server did not return a ChatGPT response. Update ChloLirium and restart the server.');
    }
    if (!response.ok) {
        const error = data.code === 'subscription_sharing_usage_limit_exceeded' || response.status === 429
            ? 'ChatGPT usage limit reached. Open Assistant model → Manage usage.'
            : data.message || 'ChatGPT connection failed. Check Assistant model.';
        throw new Error(error + (data.requestId ? ' (' + data.requestId + ')' : ''));
    }
    return data;
}

export async function askWithPlan({ id, model }, input, signal) {
    return request('ask', { id, model, input }, signal);
}

function usageLink() {
    const link = node('a', 'Manage usage');
    link.href = 'https://chatgpt.com/settings/usage';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
}

export function showAssistantModel(session, details, actions, signal, done) {
    const current = session.assistant.plan;
    const panel = node('div', '', 'mw-plan');
    const status = node('small', 'Checking local accounts…');
    status.setAttribute('role', 'status');
    const options = node('div');
    const heading = node('div', '', 'mw-flex');
    const title = node('h4', 'ChatGPT plan');
    heading.append(title, usageLink());
    panel.append(heading, node('p', 'Use your ChatGPT allowance or credits for Ask Memory in this chat. Other Memory tasks keep their current model.'), options, status);
    details.append(panel);
    if (current) actions.append(button('Use Memory model', () => select(null)));
    let working = false;
    function select(plan) {
        return run(async () => {
            await syncAssistant(session, 'choose', { plan }, signal);
            if (!signal.aborted) done();
        });
    }

    async function run(task) {
        if (working || signal.aborted) return;
        working = true;
        options.inert = true;
        actions.inert = true;
        try {
            await task();
        } catch (error) {
            if (error.name === 'AssistantConflict') throw error;
            if (!signal.aborted) status.textContent = error.message;
        } finally {
            working = false;
            options.inert = false;
            if (!signal.aborted) actions.inert = false;
        }
    }

    async function login(id) {
        // Open from the click itself so popup blockers don't swallow the redirect.
        const tab = window.open('about:blank', '_blank');
        if (!tab) throw new Error('Allow pop-ups for ChloLirium and try again.');
        tab.opener = null;
        let ticket;
        try {
            const start = await request('start', { id }, signal);
            ticket = start.ticket;
            const url = new URL(start.url);
            if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/sign-in/')) {
                throw new Error('Unexpected sign-in address.');
            }
            tab.location.replace(url.href);
            status.textContent = 'Finish signing in on the OpenAI tab, then return here.';
            status.append(' ', button('Cancel sign-in', () => done()));
            while (!signal.aborted) {
                await new Promise(resolve => setTimeout(resolve, 1100));
                const result = await request('finish', { ticket }, signal);
                if (result.waiting) continue;
                ticket = null;
                tab.close();
                if (result.welcome) {
                    await Popup.show.text('Your ChatGPT plan is connected', 'Eligible requests use your plan allowance or credits. You can manage usage in ChatGPT settings. Choose a model before using it in this chat.', { okButton: 'Got it' });
                }
                if (!signal.aborted) await render(result.accounts, result.id);
                return;
            }
        } finally {
            if (ticket) void request('cancel', { ticket }).catch(() => {});
            tab.close();
        }
    }

    function signIn(id) {
        const sign = button('Continue with ChatGPT', () => run(() => login(id)));
        sign.setAttribute('data-oai-siwc-button', '');
        const logo = node('img');
        logo.src = '/img/openai.svg';
        logo.alt = '';
        sign.prepend(logo);
        options.append(sign);
    }

    async function render(accounts, selected) {
        options.replaceChildren();
        actions.querySelector('.mw-primary')?.remove();
        status.textContent = '';
        if (!accounts.length) {
            signIn();
            options.append(node('small', 'Sign in on this PC. Your ChatGPT conversations and memories stay separate.'));
            return;
        }
        const id = selected ?? accounts.find(row => row.id === current?.id)?.id ?? accounts[0].id;
        const picker = field(options, 'ChatGPT account', 'select', id, [
            ...accounts.map(row => [row.id, row.label]), ['', 'Add account…'],
        ]);
        picker.onchange = () => run(() => render(accounts, picker.value));
        const account = accounts.find(row => row.id === id);
        title.textContent = current?.id === id && account?.enabled ? 'Using ChatGPT plan' : 'ChatGPT plan';
        if (!account?.enabled) {
            signIn(account?.id);
            if (account?.signedIn) status.textContent = 'Sign-in succeeded. Continue again to allow ChatGPT plan usage.';
            if (!account?.signedIn) {
                if (account && current?.id === id) status.textContent = 'This account is signed out. Sign in again or use the Memory model.';
                return;
            }
        }
        const row = node('div', '', 'mw-flex');
        row.append(button('Sign out', () => run(async () => {
            const result = await request('logout', { id }, signal);
            if (signal.aborted) return;
            await render(result.accounts, id);
            status.textContent = result.confirmed ? 'Signed out. Sign in again or use the Memory model.'
                : 'Signed out locally. Remote sign-out was not confirmed. Disconnect the app in ChatGPT settings.';
        })));
        options.append(row);
        if (!account.enabled) return;
        row.prepend(button('Reconnect', () => run(() => login(id))));
        status.textContent = 'Loading available models…';
        const { models } = await request('models', { id }, signal);
        if (signal.aborted) return;
        status.textContent = '';
        const model = models.find(item => id === current?.id && item.id === current.model) ?? models[0];
        const choice = field(options, 'ChatGPT model', 'select', model.id, models.map(item => [item.id, item.name]));
        const test = button('Test connection', () => run(async () => {
            status.textContent = 'Testing…';
            await request('test', { id, model: choice.value }, signal);
            status.textContent = 'Connected. ChatGPT answered the test message.';
        }));
        const apply = button('Use for this chat', () => select({ id, model: choice.value, name: choice.selectedOptions[0].textContent }), true);
        function updateChoice() {
            status.textContent = '';
            apply.disabled = id === current?.id && choice.value === current.model;
            apply.textContent = apply.disabled ? 'In use for this chat' : 'Use for this chat';
        }
        choice.onchange = updateChoice;
        updateChoice();
        options.append(test, node('small', 'The test uses your plan and sends a short sample without story text.'),
            node('p', 'OpenAI receives your question and recent Assistant history. Recaps and comparisons send the requested chapters or message range in full. Long reads can use multiple requests. Lookups can include recent messages, relevant passages and Lorebook excerpts. The two active descriptions are included when enabled. Organization requests can share titles and IDs from selected, linked and named Lorebooks. Reviews and edits may send full named books, the targeted object, tracker state, preset instructions or selected composer text. Sharing a captured prompt requires opting in for that inspection.'));
        actions.append(apply);
    }

    signal.addEventListener('abort', () => { actions.inert = false; }, { once: true });
    void run(async () => {
        const result = await request('accounts', {}, signal);
        if (!signal.aborted) await render(result.accounts);
    });
}
