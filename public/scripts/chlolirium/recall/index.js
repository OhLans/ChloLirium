import { eventSource, event_types } from '../../../script.js';
import { showExtensionTool } from '../extensions/drawer.js';
import { clearQueuedRecall, queueRecall, queuedRecall, recallEmbedding, recallLastReply, recallRequest, recallScope, recallSession, sameRecallSession, sourceLabel, sourcePointer } from './generation.js';

let drawer, mounting, session, opened, searchJob;
const role = name => drawer.querySelector('[data-role="' + name + '"]');
const field = name => drawer.querySelector('[name="' + name + '"]');
const action = name => drawer.querySelector('[data-action="' + name + '"]');

function create(tag, text, cls) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (cls) element.className = cls;
    return element;
}

function control(text, callback) {
    const button = create('button', text, 'menu_button');
    button.type = 'button';
    button.addEventListener('click', callback);
    return button;
}

function openFor(expected) {
    return (drawer.open || drawer.hasAttribute('data-parked')) && sameRecallSession(expected) && sameRecallSession(expected, session);
}

function showQueued() {
    const queued = queuedRecall(session);
    role('queued').hidden = !queued;
    role('queued-label').textContent = queued ? 'For the next reply: ' + queued.label + (queued.full ? ' (full message)' : '') : '';
    const last = recallLastReply(session);
    role('last').hidden = !last.length;
    role('last-list').replaceChildren(...last.map(label => create('li', label)));
}

function selectedProvider() {
    if (session?.metadata.chloMemory?.configured && recallScope(session).embedding) return recallScope(session).embedding;
    return recallEmbedding();
}

function providerLabel({ source } = selectedProvider()) {
    if (source === 'transformers') return 'the local embedding model';
    if (source === 'openai') return 'OpenAI';
    if (source === 'openrouter') return 'OpenRouter';
    return '';
}

function updateEmbeddingNote() {
    const provider = providerLabel();
    const isMeaning = field('match').value === 'meaning';
    const note = role('embedding-note');
    note.hidden = !isMeaning;
    note.textContent = provider === 'the local embedding model'
        ? 'The first search by meaning may take a while as the local model indexes the selected chats.'
        : provider
            ? 'The first search by meaning sends passages from the selected chats and your search to ' + provider + '. Later searches reuse unchanged passages.'
            : 'Choose Local, OpenAI, or OpenRouter in Memory settings under Automatic recall to search by meaning. Words and phrases still work.';
}

function selectSource(source, full, expected) {
    if (!openFor(expected)) return;
    queueRecall(expected, source, full);
    drawer.close();
    toastr.info('A reference is ready for the next reply in this chat.', 'Recall');
    document.getElementById('send_textarea')?.focus();
}

function searchRow(source, expected, signal) {
    const item = create('li');
    const label = create('small', sourceLabel(source));
    const passage = create('p', source.text, 'chlo-recall-passage');
    passage.tabIndex = 0;
    const controls = create('div', '', 'chlo-recall-controls');
    const full = create('section');
    full.hidden = true;
    const view = control('View full message', async () => {
        if (!full.hidden) {
            full.hidden = true;
            view.textContent = 'View full message';
            view.setAttribute('aria-expanded', 'false');
            return;
        }
        view.disabled = true;
        try {
            const message = await recallRequest(expected, 'source', { source: sourcePointer(source), full: true }, signal);
            if (!openFor(expected) || signal.aborted) return;
            const text = create('p', message.text, 'chlo-recall-passage chlo-recall-full');
            text.tabIndex = 0;
            const add = message.canAttachFull
                ? control('Use full message', () => selectSource(source, true, expected))
                : create('small', 'This message is long. You can attach the passage above.');
            full.replaceChildren(text, add);
            full.hidden = false;
            view.textContent = 'Hide full message';
            view.setAttribute('aria-expanded', 'true');
        } catch (error) {
            if (openFor(expected) && !signal.aborted) role('search-status').textContent = error.message;
        } finally {
            view.disabled = false;
        }
    });
    view.setAttribute('aria-expanded', 'false');
    controls.append(view, control('Use in next reply', () => selectSource(source, false, expected)));
    item.append(label, passage, controls, full);
    return item;
}

async function search(event) {
    event.preventDefault();
    const expected = session;
    const query = field('query').value.trim();
    if (!query || !openFor(expected)) return;

    searchJob?.abort();
    const job = searchJob = new AbortController();
    const signal = AbortSignal.any([opened.signal, job.signal]);
    const mode = field('match').value;
    const state = role('search-status');
    action('cancel').hidden = false;
    role('results').replaceChildren();
    state.textContent = mode === 'meaning' && providerLabel()
        ? 'Searching by meaning. This may take a while the first time…' : 'Searching saved chats…';

    try {
        const { results, fallback, missingLinks } = await recallRequest(expected, 'search', {
            query, mode, linked: field('where').value === 'linked', embedding: selectedProvider(),
        }, signal);
        if (!openFor(expected) || signal.aborted) return;
        role('results').replaceChildren(...results.map(source => searchRow(source, expected, signal)));
        state.textContent = [
            results.length === 0 ? 'No matching passages.' : '',
            fallback ? 'Search by meaning was unavailable. Showing word matches.' : '',
            missingLinks ? 'Some linked chats are no longer available. Check Linked chapters in Memory settings.' : '',
        ].filter(Boolean).join(' ');
    } catch (error) {
        if (openFor(expected) && !signal.aborted) state.textContent = error.message;
    } finally {
        if (job === searchJob) action('cancel').hidden = true;
    }
}

async function mount() {
    mounting ??= (async () => {
        const style = create('link');
        style.rel = 'stylesheet';
        style.href = new URL('./style.css', import.meta.url).href;
        const loaded = new Promise((resolve, reject) => {
            style.addEventListener('load', resolve, { once: true });
            style.addEventListener('error', reject, { once: true });
        });
        document.head.append(style);
        const [response] = await Promise.all([fetch(new URL('./drawer.html', import.meta.url)), loaded]);
        if (!response.ok) throw new Error('Couldn’t load Recall.');
        drawer = new DOMParser().parseFromString(await response.text(), 'text/html').getElementById('chlo-recall-drawer');
        document.body.append(drawer);
        role('search').addEventListener('submit', event => void search(event));
        field('match').addEventListener('change', updateEmbeddingNote);
        action('close').addEventListener('click', () => drawer.close());
        action('remove').addEventListener('click', () => {
            clearQueuedRecall();
            showQueued();
            field('query').focus();
        });
        action('cancel').addEventListener('click', () => {
            searchJob?.abort();
            role('search-status').textContent = 'Search canceled.';
            action('cancel').hidden = true;
        });
        drawer.addEventListener('close', () => { if (!drawer.open && !drawer.hasAttribute('data-parked')) opened?.abort(); });
        eventSource.on(event_types.CHAT_CHANGED, () => {
            if (sameRecallSession(session)) return;
            clearQueuedRecall();
            if (drawer.open) drawer.close();
        });
    })().catch(error => {
        mounting = undefined;
        throw error;
    });
    return mounting;
}

export async function openRecall(showInDrawer) {
    await mount();
    if (!showExtensionTool(drawer, showInDrawer)) return;
    opened?.abort();
    opened = new AbortController();
    session = recallSession();
    role('unavailable').hidden = !!session;
    role('available').hidden = !session;
    role('results').replaceChildren();
    role('search-status').textContent = '';
    action('cancel').hidden = true;
    role('search').reset();
    showQueued();
    if (session) {
        field('query').focus();
        updateEmbeddingNote();
    }
}
