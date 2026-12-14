import { sources, specialistChange } from '../../../shared/damon-specialists.js';
import { reviewedTracker, trackerStory } from '../story-tracker/chronicle.js';
import { node, field, settingsCard, section, button, report } from './controls.js';
import { modelName, routingChoices } from './connection.js';
import { assistantPlan, assistantProfile } from './plan.js';

const labels = { create: 'Create agent', edit: 'Save agent changes', delete: 'Delete agent', once: 'Run once', run: 'Run saved agent' };

function description(card, agent) {
    card.append(node('p', agent.instructions, 'damon-diff'), node('small', sources[agent.source] + ' · ' +
        (agent.connection ? modelName(agent.connection) : 'Damon’s connection')));
}

export function approvalCard(card, session, { tool, change }, decide) {
    const controls = node('div', '', 'mw-flex');
    const scope = session.frontend ? 'Frontend' : 'This chat';
    let approve;
    if (tool === 'rules') {
        card.append(node('strong', scope + ' · Private rules'), node('small', 'Before'), node('p', change.before || 'None', 'damon-diff'),
            node('small', 'After'), node('p', change.rules || 'None', 'damon-diff mw-accent'));
        approve = button('Save rules', () => decide('rules'), true);
    } else {
        const { action, agent, before, task, book } = change;
        const name = (agent ?? before).name;
        const label = labels[action];
        card.append(node('strong', scope + ' · ' + name));
        if (before) description(section(card, 'Saved instructions', action === 'delete'), before);
        if (agent) description(card, agent);
        if (task) {
            const plan = assistantPlan(session);
            const destination = plan ? 'ChatGPT · ' + plan.name : modelName(assistantProfile(session));
            if (book) card.append(node('strong', 'All entries · ' + book));
            card.append(node('p', task, 'damon-diff mw-accent'), node('small', 'Two private requests. The specialist reads this task and the listed source. Damon (' +
                destination + ') receives the task and findings. No edits or follow-up actions.'));
            if (action === 'once') card.append(node('small', 'No agent will be saved.'));
        } else if (action !== 'delete') card.append(node('small', 'Saved agents only run after you approve a task.'));
        approve = button(label, () => {
            if (confirm(label + ' · ' + name + '?\n' + (task ? 'Send the reviewed task and source for this run only.' : 'Apply only the reviewed change in ' + scope + '.'))) return decide(action);
        }, true);
    }
    controls.append(approve, button('Dismiss', () => decide(null)));
    card.append(controls);
}

// Both local forms and natural-language requests reach the same review card.
export function showAgents(panel, session, book, stage, fill) {
    panel.replaceChildren();
    const settings = session.assistant;
    const rows = settings.agents ?? [];
    const scope = session.frontend ? 'Frontend' : 'this chat';
    const intro = settingsCard(panel);
    intro.append(node('strong', 'Agents · ' + scope), node('small', 'Only you can approve creation and each run. Agents work on demand, without tools or background access.'));
    const locked = session.access === 'ask';
    if (locked) intro.append(node('small', 'Switch to Review to manage agents and delegate tasks.'));
    else intro.append(button('Ask Damon to design one', () => fill('Propose an agent for ')));
    const choices = Object.entries(sources).filter(([id]) => !session.frontend || !['recent', 'tracker'].includes(id));
    const review = draft => {
        const change = specialistChange({ ...draft, book: book() }, rows, session.frontend);
        return stage(labels[change.action] + ' · ' + (change.agent ?? change.before).name, { tool: 'specialist', change });
    };
    function editor(container, original) {
        const name = field(container, 'Agent name', 'text', original?.name ?? '');
        name.maxLength = 64;
        name.readOnly = !!original;
        const instructions = field(container, 'Instructions', 'textarea', original?.instructions ?? '');
        instructions.maxLength = 6000;
        const source = field(container, 'Data source', 'select', original?.source ?? 'task', choices);
        const connection = field(container, 'Agent connection', 'select', original?.connection ?? '', [['', 'Damon’s connection']]);
        let loaded = false;
        container.addEventListener('toggle', async () => {
            if (!container.open || loaded) return;
            loaded = true;
            try {
                const routes = await routingChoices(session.signal);
                for (const [id, label] of routes) {
                    if (!id) continue;
                    const option = Array.from(connection.options).find(o => o.value === id);
                    if (option) option.textContent = label;
                    else connection.add(new Option(label, id));
                }
            } catch (error) { report(error); }
        });
        const draft = () => ({ name: name.value, instructions: instructions.value, source: source.value, connection: connection.value });
        container.append(button(original ? 'Review changes' : 'Review new agent', () => review({ action: original ? 'edit' : 'create', ...draft() }), true));
        if (!original) {
            const task = field(container, 'One-time task', 'textarea', '');
            task.rows = 3;
            task.maxLength = 4000;
            container.append(button('Review one-time delegation', () => review({ ...draft(), action: 'once', task: task.value })));
        }
    }
    if (!locked) editor(section(panel, 'New agent or one-time task'));
    for (const agent of rows) {
        const part = section(panel, agent.name);
        description(part, agent);
        if (locked) continue;
        const task = field(part, 'Task', 'textarea', '');
        task.rows = 3;
        task.maxLength = 4000;
        part.append(button('Review task', () => review({ name: agent.name, action: 'run', task: task.value }), true));
        editor(section(part, 'Edit agent'), agent);
        part.append(button('Review deletion', () => review({ name: agent.name, action: 'delete' })));
    }
}

export function showRules(panel, session, stage) {
    panel.replaceChildren();
    const rules = settingsCard(panel);
    const before = session.assistant.rules ?? '';
    const value = field(rules, session.frontend ? 'Damon · Frontend rules' : 'Damon · This chat', 'textarea', before);
    value.maxLength = 6000;
    rules.append(node('small', 'Sent with private requests in this conversation. Clearing the conversation keeps your rules and saved agents.'));
    value.readOnly = session.access === 'ask';
    if (!value.readOnly) rules.append(button('Review private rules', () => stage('Change private rules', { tool: 'rules', change: { before, rules: value.value.trim() } }), true));
    else rules.append(node('small', 'Switch to Review to edit rules.'));
    const story = !session.frontend && trackerStory();
    if (!story) return;
    const tracking = settingsCard(panel);
    const input = field(tracking, 'Story Tracker · ' + story.name, 'textarea', story.reviewRules ?? '');
    const original = input.value;
    input.maxLength = 6000;
    input.readOnly = value.readOnly;
    tracking.append(node('small', 'Applies to future tracker reviews on this timeline, including continued chapters.'));
    if (!input.readOnly) tracking.append(button('Review tracker rules', () => {
        if (trackerStory() !== story || (story.reviewRules ?? '') !== original) throw new Error('Reopen Rules to see the current timeline.');
        const rules = input.value.trim();
        return stage('Update tracker rules', { tool: 'tracker', title: 'Story Tracker · ' + story.name, patch: {}, rules, review: reviewedTracker({}, false, rules) });
    }));
}
