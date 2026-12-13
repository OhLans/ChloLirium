import { extension_settings } from '../../extensions.js';
import { ConnectionManagerRequestService } from '../../extensions/shared.js';
import { field, node, section } from './controls.js';
import { planChoices, planFromProfile, usageLink } from './plan.js';

export function choices() {
    const profiles = extension_settings.connectionManager?.profiles ?? [];
    return [['', 'Current chat connection'], ...profiles
        .filter(profile => ConnectionManagerRequestService.isProfileSupported(profile))
        .map(({ id, name, model }) => [id, model && model !== name ? name + ' · ' + model : name])];
}

// The Assistant may see the model names and opaque route IDs, never the
// account labels used to group them in the local picker.
export async function routingChoices(signal) {
    const profiles = choices();
    try {
        const plans = await planChoices(signal);
        return profiles.concat(plans.map(({ value, label }) => [value, label]));
    } catch {
        signal?.throwIfAborted();
        return profiles;
    }
}

export function modelName(id) {
    const plan = planFromProfile(id);
    return plan ? 'ChatGPT · ' + plan.name : choices().find(([value]) => value === id)?.[1] ?? 'Unavailable connection';
}

export function summaryModelName(metadata) {
    const id = metadata?.chloMemory?.summaryRoute ?? metadata?.chloMemory?.profile ?? extension_settings.chloMemoryBooks?.writer ?? '';
    return modelName(id);
}

// An absent profile preserves older task-specific routes. An empty ID explicitly
// selects the current chat connection, even if a task used a different profile.
export function memoryModelField(parent, settings, group = false, signal) {
    const { writer = '', consolidator, reviewer } = extension_settings.chloMemoryBooks ?? {};
    const routes = new Set([writer, consolidator || writer, reviewer || writer]);
    if (!group) {
        routes.add(settings.assistant);
        routes.add(settings.flashProfile);
    }
    const mixed = settings.profile == null && routes.size > 1;
    const pickers = [];
    function picker(container, title, value, extra = []) {
        const options = [...extra, ...choices()];
        if (planFromProfile(value)) options.push([value, modelName(value)]);
        const input = field(container, title, 'select', value, options);
        input.addEventListener('change', describe);
        pickers.push(input);
        return input;
    }

    const select = picker(parent, 'Memory model', settings.profile ?? (mixed ? 'legacy' : writer),
        mixed ? [['legacy', 'Keep existing connections']] : []);
    const hint = node('small');
    const notice = node('small', '', 'mw-plan');
    notice.append('Using ChatGPT plan. Selected tasks, including automatic ones, send their story text and references to OpenAI and use your allowance or credits. ', usageLink());
    const status = node('small');
    status.setAttribute('role', 'status');
    parent.append(hint, notice, status);
    if (!group) {
        const tasks = [['summaryRoute', 'Summaries, consolidation and reviews'], ['flashRoute', 'Flashbacks'], ['assistantRoute', 'Assistant fallback']];
        const overrides = section(parent, 'Task models', tasks.some(([key]) => settings[key] != null));
        for (const [key, task] of tasks) {
            const override = picker(overrides, task, settings[key] ?? 'inherit', [['inherit', 'Use default']]);
            override.onchange = () => { settings[key] = override.value === 'inherit' ? null : override.value; };
        }
        overrides.append(node('small', 'A model selected in Damon for this chat takes priority over Assistant fallback.'));
    }

    let catalog, error;
    function describe() {
        hint.textContent = mixed && select.value === 'legacy'
            ? 'Your tasks use different connections. Choose a model to set a shared default.'
            : group ? 'Used for summaries, consolidation and reviews in this group chat.'
                : 'Default for summaries, consolidation, reviews, flashbacks and the Assistant in this chat and its next chapters.';
        const plans = pickers.filter(input => planFromProfile(input.value));
        notice.hidden = !plans.length;
        const missing = catalog && plans.some(input => !catalog.some(item => item.value === input.value));
        status.textContent = missing ? 'A selected ChatGPT model is unavailable. Reconnect in Damon or choose another model. Affected tasks will stop if the request fails.'
            : error || '';
        status.hidden = !status.textContent;
    }
    describe();
    // Load once per pane. The existing connections remain usable while the
    // account list loads, even if a saved account has been signed out.
    void planChoices(signal).then(items => {
        if (signal?.aborted || !select.isConnected) return;
        catalog = items;
        for (const input of pickers) {
            const current = input.value;
            const groups = new Map();
            for (const { value, label, group } of items) {
                if (!groups.has(group)) {
                    const el = node('optgroup');
                    el.label = group;
                    groups.set(group, el);
                    input.append(el);
                }
                groups.get(group).append(new Option(label, value));
            }
            const saved = Array.from(input.children).find(el => el.tagName === 'OPTION' && planFromProfile(el.value));
            if (saved) {
                if (items.some(item => item.value === saved.value)) saved.remove();
                else saved.textContent = 'Unavailable · ' + modelName(saved.value);
            }
            input.value = current;
        }
        describe();
    }).catch(reason => {
        if (signal?.aborted || !select.isConnected) return;
        error = reason.message;
        describe();
    });
    return () => mixed && select.value === 'legacy' ? undefined : select.value;
}
