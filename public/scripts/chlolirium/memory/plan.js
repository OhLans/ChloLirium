import { getRequestHeaders } from '../../../script.js';
import { node } from './controls.js';

export async function request(action, payload, signal) {
    const response = await fetch('/api/chatgpt-plan/' + action, {
        method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(payload), signal, cache: 'no-store',
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && !Object.keys(data).length && action !== 'cancel') {
        throw new Error('The local server did not return a ChatGPT response. Update ChloLirium and restart the server.');
    }
    if (!response.ok || data.failed === true) {
        const error = data.code === 'subscription_sharing_usage_limit_exceeded' || response.status === 429 || data.status === 429
            ? 'ChatGPT usage limit reached. Open Connections → Manage usage.'
            : data.message || 'ChatGPT connection failed. Check Connections.';
        throw new Error(error + (data.requestId ? ' (' + data.requestId + ')' : ''));
    }
    return data;
}

export function usageLink() {
    const link = node('a', 'Manage usage');
    link.href = 'https://chatgpt.com/settings/usage';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
}

// Only a local registration ID and model slug go in chapter metadata. Keep
// display labels out of the key so a renamed model is still the same choice.
const prefix = 'chatgpt-plan:';
const names = new Map();
const windows = new Map();

// Previously saved model choices only store the account and slug. Look up
// capacity on demand without changing the route or sending story material.
export async function planWindow({ id, model }, signal, discover) {
    const key = prefix + id + ':' + model;
    if (discover && !windows.has(key)) {
        try {
            const data = await request('models', { id }, signal);
            windows.set(key, data.models.find(row => row.id === model)?.context);
        } catch {
            signal.throwIfAborted();
        }
    }
    return windows.get(key);
}

export function planFromProfile(profile) {
    if (typeof profile !== 'string' || !profile.startsWith(prefix)) return null;
    const [id, ...parts] = profile.slice(prefix.length).split(':');
    const model = parts.join(':');
    return { id, model, name: names.get(profile) || model || 'Unknown model' };
}

export function assistantProfile(session) {
    // Unified Damon never inherits a chapter's Story Memory model.
    if (session.assistant.origin) return session.assistant.profile ?? '';
    const memory = session.metadata.chloMemory;
    // Keep an explicit empty ID (current chat connection) distinct from a
    // missing choice in older chats that inherited the shared Memory default.
    return session.assistant.profile ?? memory?.assistantRoute ?? memory?.profile ?? memory?.assistant ?? '';
}

export function assistantPlan(session) {
    return session.assistant.plan ?? planFromProfile(assistantProfile(session));
}

export async function planChoices(signal, registered) {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return [];
    const accounts = registered ?? (await request('accounts', {}, signal)).accounts;
    const results = await Promise.allSettled(accounts.filter(a => a.signedIn && a.enabled).map(async account => {
        const { models } = await request('models', { id: account.id }, signal);
        const number = accounts.indexOf(account) + 1;
        return models.map(({ id, name, context, efforts }) => {
            const value = prefix + account.id + ':' + id;
            const label = name + (accounts.length > 1 ? ' · Account ' + number : '');
            names.set(value, label);
            windows.set(value, context);
            return { value, efforts, label: 'ChatGPT · ' + label, group: accounts.length > 1 ? 'ChatGPT · ' + account.label : 'ChatGPT plan' };
        });
    }));
    signal?.throwIfAborted();
    if (results.length && results.every(result => result.status === 'rejected')) throw results[0].reason;
    return results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
}

export function completeMemoryPlan({ id, model }, instructions, input, signal) {
    return request('memory', { id, model, instructions, input }, signal);
}
