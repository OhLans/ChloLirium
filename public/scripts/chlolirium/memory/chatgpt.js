import { reasoningLevels } from '../../../shared/story-memory.js';
import { Popup } from '../../popup.js';
import { syncAssistant } from './assistant-state.js';
import { button, field, node } from './controls.js';
import { choices, modelName } from './connection.js';
import { requestMemoryCompletion } from '../memory-books/agents.js';
import { assistantPlan, assistantProfile, planChoices, planFromProfile, request, usageLink } from './plan.js';

export async function askWithPlan({ id, model, effort }, input, signal) {
    return request('ask', { id, model, input, effort }, signal);
}

export function showAssistantModel(session, details, actions, signal, done) {
    const current = assistantPlan(session);
    const panel = node('div', '', 'mw-plan mw-card');
    const planCard = node('div', '', 'mw-plan mw-card');
    const status = node('small', 'Checking local accounts…');
    status.setAttribute('role', 'status');
    const options = node('div');
    const heading = node('div', '', 'mw-flex');
    const title = node('h4', 'ChatGPT plan');
    heading.append(title, usageLink());
    const active = current ? 'chatgpt-plan:' + current.id + ':' + current.model : assistantProfile(session);
    const profiles = choices();
    const choice = field(panel, 'Assistant connection', 'select', active, profiles);
    const effort = field(panel, 'Reasoning effort', 'select', '', [['', 'Provider default']]);
    const hint = node('small', 'Applies to each Damon request. Higher levels can take longer and use more tokens.');
    panel.append(hint);
    const levels = new Map();
    function selectedPlan() {
        const plan = planFromProfile(choice.value);
        if (plan && effort.value) plan.effort = effort.value;
        return plan;
    }
    const applied = current ? 'ChatGPT · ' + current.name : modelName(active);
    const scope = 'all Damon conversations';
    panel.prepend(node('small', 'Active on Home and in every chat · ' + applied));
    panel.append(node('small', 'One connection and reasoning level apply everywhere you talk to Damon. Roleplay and Story Memory keep their own connections. Switching models on the same connection keeps the conversation. A different plan account or saved profile starts with separate context.'));
    let working = false;
    const test = button('Test connection', () => run(async () => {
        status.textContent = 'Testing…';
        const plan = selectedPlan();
        if (plan) await request('test', { id: plan.id, model: plan.model, effort: plan.effort }, signal);
        else await requestMemoryCompletion(choice.value, [{ role: 'user', content: 'Reply with OK.' }], 32, signal, true);
        status.textContent = 'Connected. The model answered the test message.';
    }));
    const apply = button('Use for ' + scope, () => run(async () => {
        const plan = selectedPlan();
        await syncAssistant(session, 'choose', plan ? { plan } : { plan: null, profile: choice.value }, signal);
        if (!signal.aborted) done();
    }), true);
    actions.append(apply);
    const usage = node('small', 'ChatGPT requests use your allowance or credits. OpenAI receives your question, recent history and the context listed under Context.');
    panel.append(usage, test, node('small', 'The test sends a short sample without story text.'), status);
    planCard.append(heading, options);
    details.append(panel, planCard);
    function updateChoice() {
        const selected = choice.selectedOptions[0];
        test.disabled = !selected || selected.disabled;
        const same = choice.value === active && effort.value === (current?.effort ?? '');
        apply.disabled = test.disabled || same;
        apply.textContent = (same ? 'In use for ' : 'Use for ') + scope;
        usage.hidden = !planFromProfile(choice.value);
    }
    function updateEfforts() {
        const plan = planFromProfile(choice.value);
        // Prefer the signed-in catalog. Older catalogs can omit capabilities.
        const supported = levels.get(choice.value) ?? (/^gpt-6(?:\.\d+)?-astra(?:-|$)/i.test(plan?.model)
            ? ['low', 'medium', 'high', 'xhigh', 'max'] : []);
        const saved = choice.value === active ? current?.effort : undefined;
        effort.replaceChildren(new Option('Provider default', ''));
        for (const [value, label] of reasoningLevels) {
            if (supported.includes(value) || saved === value) effort.add(new Option(label, value));
        }
        effort.value = saved ?? '';
        effort.parentElement.hidden = hint.hidden = !plan || effort.options.length < 2;
        updateChoice();
    }
    choice.onchange = updateEfforts;
    effort.onchange = updateChoice;
    function populate(items) {
        const value = choice.value;
        choice.replaceChildren(...profiles.map(([id, name]) => new Option(name, id)));
        const groups = new Map();
        for (const item of items) {
            if (!groups.has(item.group)) {
                const group = node('optgroup');
                group.label = item.group;
                groups.set(item.group, group);
                choice.append(group);
            }
            levels.set(item.value, item.efforts);
            groups.get(item.group).append(new Option(item.label, item.value));
        }
        if (![...choice.options].some(option => option.value === active)) {
            const missing = new Option('Unavailable · ' + applied, active);
            missing.disabled = true;
            choice.append(missing);
        }
        choice.value = [...choice.options].some(option => option.value === value) ? value : active;
        updateEfforts();
    }
    populate([]);

    async function run(task) {
        if (working || signal.aborted) return;
        working = true;
        options.inert = choice.inert = effort.inert = test.inert = true;
        actions.inert = true;
        try {
            await task();
        } catch (error) {
            if (error.name === 'AssistantConflict') throw error;
            if (!signal.aborted) status.textContent = error.message;
        } finally {
            working = false;
            options.inert = choice.inert = effort.inert = test.inert = false;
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
                    await Popup.show.text('Your ChatGPT plan is connected', 'Eligible requests use your plan allowance or credits. You can manage usage in ChatGPT settings. Choose a model before using it in ' + scope + '.', { okButton: 'Got it' });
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
        status.textContent = '';
        populate([]);
        try {
            populate(await planChoices(signal, accounts));
        } catch (error) {
            if (signal.aborted) return;
            status.textContent = error.message;
        }
        if (signal.aborted) return;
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
                if (account && current?.id === id) status.textContent = 'This account is signed out. Sign in again or choose another model.';
                return;
            }
        }
        const row = node('div', '', 'mw-flex');
        row.append(button('Sign out', () => run(async () => {
            const result = await request('logout', { id }, signal);
            if (signal.aborted) return;
            await render(result.accounts, id);
            status.textContent = result.confirmed ? 'Signed out. Sign in again or choose a saved connection.'
                : 'Signed out locally. Remote sign-out was not confirmed. Disconnect the app in ChatGPT settings.';
        })));
        options.append(row);
        if (!account.enabled) return;
        row.prepend(button('Reconnect', () => run(() => login(id))));
    }

    signal.addEventListener('abort', () => { actions.inert = false; }, { once: true });
    void run(async () => {
        const result = await request('accounts', {}, signal);
        if (!signal.aborted) await render(result.accounts);
    });
}
