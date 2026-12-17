// A specialist is a saved instruction and an explicit, read-only input scope.
// No callbacks, event subscriptions, tool grants or executable fields.
export const sources = {
    task: 'Task text only', book: 'One Lorebook', preset: 'Active preset',
    interface: 'Open panels and extension inventory', conversation: 'Damon conversation within context budget',
    recent: 'Last 8 story messages', tracker: 'Current tracker snapshot',
};

const text = (value, limit) => typeof value === 'string' && value.trim() && value.length <= limit;
const key = name => name.trim().toLowerCase();

export function specialistChange(candidate, agents = [], frontend = false) {
    const { action, name, instructions, task, source = 'task', connection = '', book } = candidate ?? {};
    if (!text(name, 64) || /[\r\n]/.test(name) || !['create', 'edit', 'delete', 'once', 'run'].includes(action)) {
        throw new Error('Choose a supported action and a short agent name.');
    }
    const before = agents.find(row => key(row.name) === key(name));
    if (action === 'create' && before) throw new Error('That name is taken. Edit the existing agent instead.');
    if (['edit', 'delete', 'run'].includes(action) && !before) throw new Error('Choose an existing saved agent.');
    if (action === 'delete') return { action, before };
    const agent = action === 'run' ? before : { name: before?.name ?? name.trim(), instructions, source, connection };
    if (!text(agent.instructions, 6000) || typeof agent.connection !== 'string' || agent.connection.length > 512
        || !Object.hasOwn(sources, agent.source) || typeof agent.source !== 'string') throw new Error('Check the instructions, connection and data source.');
    if (['once', 'run'].includes(action)) {
        if (frontend && ['recent', 'tracker'].includes(agent.source)) throw new Error('Open the character chat to run this agent with its story data.');
        if (!text(task, 4000)) throw new Error('Give the agent one specific task.');
        if (agent.source === 'book' && !text(book, 512)) throw new Error('Select one Lorebook under Context first.');
        return { action, agent, task, ...(agent.source === 'book' && { book }) };
    }
    return { action, ...(before && { before }), agent };
}

// Only called on a separately approved, revision-checked proposal. Running
// must never create a record, even when the response contains another plan.
export function approvedAgents(change, agents = [], frontend = false) {
    const { action, before, agent, task, book } = change;
    const verified = specialistChange({ ...agent, action, name: agent?.name ?? before?.name, task, book }, agents, frontend);
    if (JSON.stringify(verified) !== JSON.stringify(change)) throw new Error('The agent changed. Review it again.');
    if (action === 'create') return [...agents, agent];
    if (action === 'delete') return agents.filter(row => row.name !== before.name);
    if (action === 'edit') return agents.map(row => row.name === agent.name ? agent : row);
    return agents;
}
