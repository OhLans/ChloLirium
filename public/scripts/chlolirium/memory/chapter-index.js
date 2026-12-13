import { chatLabel, observeRecallArchive, recallRequest, recallScope, refreshRecallArchive, sameRecallSession } from '../recall/generation.js';
import { icon, node } from './controls.js';

// The Library and Linked chapters share one read while both panes are open.
// A status check never starts preparation or changes the chapter selection.
const monitors = new WeakMap();
function watch(session, render, signal) {
    const scope = recallScope(session);
    let monitor = monitors.get(scope);
    if (!monitor) {
        monitor = { views: new Set(), controller: new AbortController() };
        monitors.set(scope, monitor);
    }
    const { views, controller } = monitor;
    views.add(render);
    signal.addEventListener('abort', () => {
        views.delete(render);
        if (!views.size) {
            controller.abort();
            monitors.delete(scope);
        }
    }, { once: true });
    if (views.size > 1) return render(monitor.state);

    let timer, request;
    function publish(state) {
        monitor.state = state;
        for (const view of views) view(state);
    }
    function stop() {
        clearTimeout(timer);
        request?.abort();
    }
    controller.signal.addEventListener('abort', stop, { once: true });
    observeRecallArchive(session, controller.signal, busy => {
        stop();
        publish({ ...monitor.state, busy });
        async function check() {
            if (controller.signal.aborted || !sameRecallSession(session) || scope !== recallScope(session)) return;
            request = new AbortController();
            const { signal } = request;
            try {
                const result = await recallRequest(session, 'index-status', {}, signal);
                if (signal.aborted || scope !== recallScope(session)) return;
                if (result.qdrant !== !!scope.qdrant) throw new Error('Saved index settings changed.');
                const rows = new Map(result.chapters.map(row => [row.file, row]));
                const working = busy || result.chapters.some(row => row.state === 'indexing');
                publish({ busy: working, rows });
            } catch {
                if (signal.aborted) return;
                publish({ busy, rows: new Map() });
            }
            if (monitor.state.busy && !controller.signal.aborted) timer = setTimeout(check, 2500);
        }
        void check();
    });
}

const reasons = {
    missing: 'Refresh to index new or changed passages.',
    incomplete: 'Refresh to sync the local index with Qdrant.',
    offline: 'Qdrant is unavailable. Local search still works. Start Qdrant and refresh.',
    unavailable: 'Check the chapter link. The original chat changed or moved.',
    provider: 'Check your embedding provider in Automatic recall.',
    empty: 'This chapter has no saved passages to index.',
    error: 'Couldn’t check the index. Try refreshing.',
};

export function showChapterIndex(session, section, labels, signal, dirty = () => false) {
    const scope = recallScope(session);
    if (!scope.links.length || scope.automatic !== 'meaning') return;
    const bar = node('div', '', 'mw-index-bar');
    const summary = node('small');
    summary.setAttribute('role', 'status');
    const refresh = node('button', 'Refresh index', 'mw-btn');
    refresh.type = 'button';
    refresh.addEventListener('click', () => refreshRecallArchive(session));
    refresh.prepend(icon('rotate'), ' ');
    refresh.title = 'Reuse unchanged embeddings. Your provider may charge for missing passages.';
    const help = node('small', '', 'mw-index-help');
    bar.append(summary, refresh);
    section.querySelector('summary').after(bar, help);
    const badges = new Map();
    for (const { file } of scope.links) {
        const label = labels.get(file);
        if (!label) continue;
        const badge = node('small', '', 'mw-index-state');
        label.append(badge);
        badges.set(file, badge);
    }

    let latest = {};
    function render(state = latest) {
        latest = state;
        const changed = dirty();
        const { rows, busy } = state;
        const notes = new Set();
        let ready = 0;
        for (const { file } of scope.links) {
            const item = rows?.get(file);
            const status = item?.state ?? (rows ? 'error' : 'checking');
            const indexed = status === 'indexed';
            const working = status === 'indexing' || (busy && ['missing', 'incomplete', 'checking'].includes(status));
            const waiting = !working && status === 'checking';
            if (indexed) ready++;
            const badge = badges.get(file);
            if (!indexed && !working && !waiting) {
                notes.add((badge ? '' : chatLabel(file) + ' · ') + (reasons[status] || reasons.error));
            }
            if (!badge) continue;
            badge.hidden = changed;
            badge.dataset.state = indexed ? 'ready' : working || waiting ? 'busy' : 'attention';
            const title = indexed ? 'Indexed' : working ? 'Indexing…' : waiting ? 'Checking…' : 'Needs attention';
            badge.replaceChildren(icon(indexed ? 'check' : working || waiting ? 'clock' : 'triangle-exclamation'), title);
            badge.title = indexed ? item.total + ' indexed passages' : working ? title : reasons[status] || title;
        }
        const target = scope.qdrant ? 'Qdrant' : 'Local index';
        summary.textContent = changed ? 'Save changes to update the index.' : target + ' · ' +
            (rows ? ready + ' of ' + scope.links.length + ' indexed' : 'Checking…');
        refresh.disabled = !!busy || changed || !rows;
        refresh.lastChild.textContent = busy ? 'Indexing…' : 'Refresh index';
        help.hidden = changed || !notes.size;
        help.textContent = [...notes].join(' ');
    }
    let subscription;
    function toggle() {
        if (section.open && !subscription) {
            subscription = new AbortController();
            watch(session, render, subscription.signal);
        } else if (!section.open) {
            subscription?.abort();
            subscription = null;
        }
    }
    section.addEventListener('toggle', toggle, { signal });
    signal.addEventListener('abort', () => subscription?.abort(), { once: true });
    toggle();
    return () => render();
}
