import { chat, eventSource, event_types, getThumbnailUrl, openCharacterChat, saveChatConditional } from '../../../script.js';
import { user_avatar } from '../../personas.js';
import { getTokenCountAsync } from '../../tokenizers.js';
import { lastStoryTurn, sourceDigest } from '../../../shared/story-memory.js';
import { memoryReceipt, queueRecall, recallRequest, recallScope, recallSession, sameRecallSession } from '../recall/generation.js';
import { trackerStory } from '../story-tracker/chronicle.js';
import { observeConsolidation, observeSummary, openMemory } from '../memory-books/index.js';
import { chatLabel, checkSession, nextChapter, observeChapter, preferences, saveStory, scheduleSummaries, storyIndex } from './story.js';
import { ask, applyEdit, applyReferences, chapterTurns } from './assistant.js';
import { renderAnswer } from './answer.js';
import { syncAssistant } from './assistant-state.js';
import { sourceKey, sourceTitle } from './retrieval.js';
import { showAssistantModel } from './chatgpt.js';
import { showChapterIndex } from './chapter-index.js';
import { showFlashbacks } from './flashback-panel.js';
import { bookChoices, showSettings } from './settings.js';
import { summaryModelName } from './connection.js';
import { button, field, icon, node, report, row, section } from './controls.js';

let root, body, side, details, actions, tool, form, notice, refreshNotice;
let current, view = 'assistant', panel, mounted, asking, chapterView;
const find = selector => root.querySelector(selector);
const extensions = () => document.querySelector('#rm_extensions_block.openDrawer');
const visible = () => root.classList.contains('open');
const setExpanded = value => document.querySelectorAll('button[aria-controls="chlo-workspace"]').forEach(el => el.setAttribute('aria-expanded', String(value)));

function closeDetails() {
    const dialog = tool.querySelector('dialog[open]');
    if (dialog && !dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) return false;
    dialog?.close();
    if (dialog && current?.session && !asking) void refreshIndex(current).catch(report);
    for (const item of body.querySelectorAll('.mw-row[aria-pressed=true]')) {
        if (view === 'inspector') item.removeAttribute('aria-pressed');
    }
    panel?.controller?.abort();
    side.hidden = true;
    panel = null;
    find('#mw-side [data-mw=pin]').setAttribute('aria-pressed', 'false');
    return true;
}

function close() {
    if (!closeDetails()) return;
    chapterView?.abort();
    root.hidden = true;
    root.classList.remove('open');
    setExpanded(false);
}

function show(title) {
    if (!closeDetails()) return false;
    if (extensions()) document.getElementById('chlo-extensions-close').click();
    panel = {};
    side.hidden = false;
    tool.hidden = true;
    details.hidden = false;
    details.replaceChildren();
    actions.replaceChildren();
    find('#mw-title').textContent = title;
    find('#mw-title').focus({ preventScroll: true });
    details.scrollTop = 0;
    return true;
}

async function openTool(name, mount) {
    if (!show(name)) return;
    const request = panel;
    await mount(dialog => {
        if (panel !== request || dialog.open || !visible()) return false;
        details.hidden = true;
        tool.hidden = false;
        tool.replaceChildren(dialog);
        dialog.addEventListener('close', () => {
            if (panel === request && !dialog.open) {
                closeDetails();
                if (current?.session && !asking) void refreshIndex(current).catch(report);
                else render();
            }
        }, { once: true });
        dialog.show();
        return true;
    });
}

function settings(start) {
    const flash = start === 'flashbacks';
    if (!current?.index || !show(flash ? 'Flashbacks' : 'Memory settings')) return;
    const owner = current;
    const request = panel;
    const mount = flash ? showFlashbacks : showSettings;
    request.controller = new AbortController();
    request.refresh = mount({ ...owner, details, actions, signal: request.controller.signal, done: saved => {
        if (owner !== current || panel !== request) return;
        closeDetails();
        render();
        if (saved) {
            refreshNotice();
            find('#mw-status').textContent = 'Settings saved';
        }
    } }, start);
}

function swipeLabel(turn) {
    return turn?.swipes?.length > 1 ? 'Swipe ' + (1 + (turn.swipe_id ?? 0)) + '/' + turn.swipes.length : '';
}

function continuity(text) {
    const line = node('div', '', 'mw-continuity');
    line.append(icon('circle-check'), node('span', text));
    details.append(line);
}

function chapter() {
    if (!current?.index || !show('Next chapter')) return;
    const { session, index } = current;
    const last = lastStoryTurn(chat);
    if (last < 0) {
        details.append(node('p', 'Write a story message first.'));
        return;
    }
    const turn = chat[last];
    const preview = JSON.stringify([last, turn.mes, turn.swipe_id]);
    const input = field(details, 'New chat title', 'text', index.next);
    input.maxLength = 180;
    const card = node('div', '', 'mw-box');
    const heading = node('div', '', 'mw-flex');
    const portrait = node('img');
    portrait.src = turn.is_user ? getThumbnailUrl('persona', user_avatar) : getThumbnailUrl('avatar', session.avatar);
    portrait.alt = '';
    portrait.onerror = () => { portrait.hidden = true; };
    heading.append(portrait, node('strong', turn.name, 'mw-accent'), node('small', swipeLabel(turn)));
    card.append(heading, node('p', turn.mes));
    const link = node('small', ' Linked to ' + chatLabel(session.file) + ' · #' + last);
    link.prepend(icon('link'));
    details.append(node('small', 'Based on your chapter titles'), node('hr'), node('h4', 'Carry over last message'), card, link, node('hr'), node('h4', 'Continuity'));
    continuity((index.links.length + 1) + ' linked, including this chapter');
    if (trackerStory()) continuity('Continue Story Tracker timeline');
    if (session.metadata.world_info) continuity('Keep Lorebook · ' + session.metadata.world_info);
    const prefs = preferences(session);
    const summarize = prefs.book ? field(details, 'Save remaining messages to ' + prefs.book, 'checkbox', prefs.auto) : null;
    const status = node('small');
    details.append(status);
    actions.append(button('Cancel', closeDetails), button('Create & open chat', async el => {
        status.textContent = summarize?.checked ? 'Finishing the summary…' : 'Saving chapter…';
        el.textContent = 'Creating…';
        try {
            await nextChapter(session, index, input.value.trim(), preview, summarize?.checked);
        } finally {
            status.textContent = '';
            el.textContent = 'Create & open chat';
        }
    }, true));
}

function chapterList(session, index) {
    const chapters = section(body, 'Chapters', true);
    chapters.querySelector('summary').prepend(icon('book-open'));
    const labels = new Map();
    for (const link of index.links) {
        const item = row(chatLabel(link.file), 'book-open', async () => {
            checkSession(session);
            const { chats } = await recallRequest(session, 'chats', {});
            checkSession(session);
            if (!chats.some(c => c.file === link.file && c.matches.includes(link.identity))) throw new Error('Review your chapter links.');
            await openCharacterChat(chatLabel(link.file));
        });
        labels.set(link.file, item);
        chapters.append(item);
    }
    if (visible()) {
        chapterView = new AbortController();
        showChapterIndex(session, chapters, labels, chapterView.signal);
    }
    const active = row(chatLabel(session.file), 'book-open', () => settings('links'), 'Current');
    active.setAttribute('aria-pressed', 'true');
    chapters.append(active, row('Link chapters', 'link', () => settings('links')));
    const start = button('Start next chapter', chapter, true);
    start.prepend(icon('plus'), '  ');
    start.classList.add('mw-start');
    body.append(start, node('hr'));
}

function library({ session, index }) {
    if (index) chapterList(session, index);
    // Story Memory also supports group chats, which have no solo chapter index.
    body.append(
        row('Story Memory', 'book', () => openTool('Story Memory', openMemory)),
        row('Recall', 'magnifying-glass', async () => openTool('Recall', (await import('../recall/index.js')).openRecall)));
    if (index) body.append(
        row('Flashbacks', 'clock-rotate-left', () => settings('flashbacks')),
        row('Storylines', 'list', () => storylines(session)));
}

function storylines(session) {
    if (!show('Storylines')) return;
    const options = preferences(session);
    options.threads = options.threads.map(item => ({ ...item }));
    const input = field(details, 'Promise, plan or open question', 'text', '');
    input.maxLength = 500;
    const list = node('div');
    function draw() {
        list.replaceChildren();
        for (const item of options.threads) {
            const check = field(list, item.text, 'checkbox', item.done);
            check.onchange = () => { item.done = check.checked; };
            list.append(button('Remove', () => {
                options.threads = options.threads.filter(other => other !== item);
                draw();
            }));
        }
    }
    details.append(button('Add storyline', () => {
        if (!input.value.trim()) return;
        options.threads = [...options.threads, { text: input.value.trim(), id: crypto.randomUUID(), done: false }];
        input.value = '';
        draw();
    }), node('small', 'Check completed storylines to stop recalling them.'), list);
    draw();
    actions.append(button('Save storylines', async () => {
        checkSession(session);
        await saveStory(session, current.index, { ...preferences(session), threads: options.threads });
        if (sameRecallSession(session)) closeDetails();
    }, true));
}

async function source(session, ref) {
    if (!show('Original message')) return;
    const request = panel;
    details.append(node('small', chatLabel(ref.file) + ' · #' + ref.index));
    const original = await recallRequest(session, 'source', { source: ref, full: true });
    if (panel !== request) return;
    details.append(node('strong', original.name, 'mw-accent'), node('p', original.text));
    actions.append(button('Use excerpt', () => attach(session, ref, false)));
    if (original.canAttachFull) actions.append(button('Use full message', () => attach(session, ref, true), true));
}

function attach(session, ref, full) {
    checkSession(session);
    queueRecall(session, ref, full);
    toastr.success('Queued once for the next reply.', 'Memory');
}

async function originalScene(session, item, reading = false) {
    checkSession(session);
    const { range } = item;
    const request = panel;
    const local = range.file === session.file;
    const turns = reading || local ? await chapterTurns(session, range.file, range, current.controller.signal)
        : (await recallRequest(session, 'scene', { range }, current.controller.signal)).turns;
    if (request !== panel || current?.session !== session) return;
    if ((reading || local) && sourceDigest(turns) !== range.digest) throw new Error('The original messages have changed.');
    if (!show(reading ? 'Original messages' : 'Original scene')) return;
    details.append(node('small', chatLabel(range.file)));
    for (const turn of turns) {
        details.append(node('strong', turn.speaker + ' · #' + turn.index, 'mw-accent'), node('p', turn.text));
    }
    if (!reading) actions.append(button('Memory details', () => inspect(session, item)));
}

function inspect(session, item) {
    if (!show('Memory details')) return;
    details.append(node('h4', sourceTitle(item)), node('small', item.skip || 'Sent to chat'), node('p', item.text, 'mw-box mw-accent'));
    if (item.saved) details.append(node('small', 'Original excerpt · ' + item.before + ' tokens → Sent · ' + item.after + ' tokens'));
    if (item.original) section(details, 'Full excerpt').append(node('p', item.original));
    details.append(node('hr'), node('h4', 'Why it matched'), node('p', item.reason || 'Manual reference'));
    if (item.matches?.length) details.append(node('small', item.matches.join(' · ')));
    details.append(node('hr'), node('h4', 'Source'));
    if (item.hash) details.append(node('small', chatLabel(item.file) + ' · ' + item.name + ' · #' + item.index));
    if (item.thread) details.append(node('small', 'Storylines'));
    if (item.book) details.append(node('small', item.book + ' · Entry ' + item.uid));
    if (item.range) details.append(node('small', chatLabel(item.file) + ' · Messages ' + item.range.start + '–' + item.range.end));
    const key = sourceKey(item);
    const excluded = preferences(session).exclusions.includes(key);
    actions.append(button(excluded ? 'Restore' : 'Exclude', async () => {
        checkSession(session);
        const settings = session.metadata.chloMemory ??= {};
        const previous = settings.exclusions ?? [];
        settings.exclusions = excluded ? previous.filter(id => id !== key) : [...previous, key];
        await saveChatConditional(() => sameRecallSession(session));
        if (sameRecallSession(session)) closeDetails();
    }));
    if (item.range) actions.append(button('Open original scene', () => originalScene(session, item), true));
    if (item.hash) actions.append(button('Open original', () => source(session, item), true));
}

function inspector({ session }) {
    const receipt = memoryReceipt(session);
    const selected = swipeLabel(chat[lastStoryTurn(chat)]);
    body.append(node('h4', 'Last reply'), node('small', [chatLabel(session.file), selected].filter(Boolean).join(' · ')), node('hr'), node('h4', 'Memory budget'));
    const budget = receipt?.budget ?? preferences(session).budget;
    const bar = node('progress');
    bar.max = budget || 1;
    bar.value = receipt?.tokens || 0;
    body.append(node('div', (receipt?.tokens || 0) + ' / ' + budget + ' tokens'), bar);
    if (receipt) {
        const saved = receipt.sources.reduce((sum, item) => sum + (item.saved || 0), 0);
        if (saved) body.append(node('small', 'Excerpts saved about ' + saved + ' tokens.'));
        for (const line of receipt.notes) body.append(node('small', line));
        body.append(node('hr'), node('h4', 'Sent to chat'));
        for (const item of receipt.sources) {
            const entry = row(sourceTitle(item), item.hash ? 'quote-left' : 'book-open', () => {
                inspect(session, item);
                entry.setAttribute('aria-pressed', 'true');
            }, String(item.tokens ?? '–'));
            entry.querySelector('span').append(node('small', item.reason || 'Manual reference'));
            body.append(entry);
        }
        if (receipt.skipped.length) {
            const skipped = section(body, 'Skipped · ' + receipt.skipped.length);
            for (const item of receipt.skipped) skipped.append(row(sourceTitle(item), 'minus', () => inspect(session, item), item.skip));
        }
    }
    if (!receipt?.sources.length) body.append(node('p', 'No memories sent for this reply.'));
    body.append(node('small', 'Automatic costs include the reference instructions. Manual attachments are separate.'));
}

function proposalCard(session, index, item) {
    const proposal = item.proposal;
    const card = node('div', '', 'mw-box');
    if (proposal.references) {
        card.append(node('strong', 'Additional references'), node('small', proposal.book));
        const list = node('ul');
        for (const entry of proposal.references) list.append(node('li', entry.title));
        card.append(list, node('small', 'Applies to new summaries in this chat.'));
        card.append(button(proposal.checked ? 'Include in summaries' : 'Remove from references', async () => {
            await syncAssistant(session, 'check');
            await applyReferences(session, proposal);
            await syncAssistant(session, 'applied');
            if (sameRecallSession(session)) render();
        }, true));
    } else if (proposal.interval) {
        const auto = proposal.auto === true;
        const mode = auto ? 'Save inactive drafts automatically' : 'Remind me to review before generating';
        const cadence = proposal.interval === 1 ? 'Every message' : 'Every ' + proposal.interval + ' messages';
        card.append(node('strong', 'Story Memory'), node('p', cadence + ' · ' + mode));
        const select = field(card, 'Lorebook', 'select', proposal.book, bookChoices());
        card.append(node('small', 'Includes earlier unsummarized messages.'), node('small', 'Summary model · ' + summaryModelName(session.metadata)));
        card.append(button('Apply settings', async () => {
            await syncAssistant(session, 'check');
            await saveStory(session, index, { ...preferences(session), ...proposal, auto, remind: !auto, book: select.value });
            await syncAssistant(session, 'applied');
            scheduleSummaries();
            render();
        }, true));
    } else {
        card.append(button('Review Lorebook edit', async () => {
            if (!show('Review edit')) return;
            panel.assistant = true;
            const request = panel;
            const [before, after] = await Promise.all([proposal.before, proposal.content].map(text => getTokenCountAsync(text)));
            if (request !== panel) return;
            details.append(node('h4', proposal.book + ' · ' + proposal.title), node('small', before + ' → ' + after + ' tokens'),
                node('h4', 'Original'), node('p', proposal.before), node('h4', 'Proposed'), node('p', proposal.content, 'mw-box'));
            actions.append(button('Cancel', closeDetails), button('Save edit', async () => {
                await syncAssistant(session, 'check');
                await applyEdit(session, proposal);
                await syncAssistant(session, 'applied');
                if (sameRecallSession(session)) {
                    closeDetails();
                    render();
                }
            }, true));
        }));
    }
    return card;
}

function replyHeader(receipt) {
    const header = node('div', '', 'mw-byline');
    const provider = receipt?.provider === 'openrouter' ? 'OpenRouter' : receipt?.provider;
    const label = receipt?.model || (receipt?.requested && 'Requested ' + receipt.requested);
    const origin = [provider, label].filter(Boolean).join(' · ');
    header.append(node('strong', '✧  Memory', 'mw-accent'), node('small', origin || 'Model not recorded'));
    return header;
}

function descriptionSwitch(session) {
    const descriptions = field(body, 'Include character and persona descriptions', 'checkbox', session.assistant.includeDescriptions !== false);
    descriptions.title = 'Share the two active descriptions with the Assistant model for questions in this chat.';
    descriptions.disabled = !!asking || !!session.savingDescriptions;
    descriptions.onchange = async () => {
        session.savingDescriptions = true;
        descriptions.disabled = true;
        form.querySelector('button').disabled = true;
        try {
            await syncAssistant(session, 'descriptions', { includeDescriptions: descriptions.checked });
        } catch (error) {
            report(error);
        } finally {
            session.savingDescriptions = false;
            if (current?.session === session) {
                form.querySelector('button').disabled = !!asking;
                const control = find('#mw-body [data-mw-descriptions]');
                if (control) {
                    control.checked = session.assistant.includeDescriptions !== false;
                    control.disabled = !!asking;
                }
            }
        }
    };
    descriptions.dataset.mwDescriptions = '';
}

function assistant({ session, index }) {
    if (!session.assistant) return body.append(node('small', 'Could not load the Assistant. Reopen Memory to try again.'));
    const history = session.assistant.thread;
    const line = node('small', ' Private conversation', 'mw-private');
    line.prepend(icon('lock'));
    body.append(line);
    if (!history.length) {
        body.append(node('h4', 'Ask about your story'), node('p', 'Find an earlier scene, review Lorebook entries or change your summary schedule.'),
            node('small', 'Recaps and comparisons send full chapters or the requested message range to your Assistant model. Long reads may use several requests.'));
        if (!recallScope(session).file) body.append(row('Set up linked chapters', 'link', () => settings('links')));
    }
    const book = field(body, 'Assistant Lorebook', 'select', current.book ?? preferences(session).book, bookChoices());
    book.onchange = () => { current.book = book.value; };
    descriptionSwitch(session);
    for (const item of history) {
        body.append(node('div', item.question, 'mw-me'), replyHeader(item.receipt), renderAnswer(item));
        const profiles = item.profiles ?? [];
        const readings = item.readings ?? [];
        const total = item.sources.length + profiles.length + readings.length;
        if (total) {
            const sources = section(body, 'Sources · ' + total);
            if (item.parts) sources.append(node('small', 'Read in ' + item.parts + ' parts and combined into one answer.'));
            for (const range of readings) {
                const coverage = range.kind === 'chapter' ? 'Full chapter · ' + range.count + (range.count === 1 ? ' message' : ' messages')
                    : range.start === range.end ? 'Message #' + range.start : 'Messages #' + range.start + '–#' + range.end;
                sources.append(row(chatLabel(range.file) + ' · ' + coverage, 'book-open', () => originalScene(session, { range }, true)));
            }
            for (const profile of profiles) {
                const label = profile.source === 'persona' ? 'Persona description' : 'Character description';
                sources.append(node('small', profile.name ? label + ' · ' + profile.name : label));
            }
            for (const ref of item.sources) sources.append(row(chatLabel(ref.file) + ' · #' + ref.index, 'book-open', () => source(session, ref)));
            if (item.sources.length && item === history.at(-1)) {
                const controls = node('div', '', 'mw-flex');
                const first = item.sources[0];
                controls.append(button('View source', () => source(session, first)), button('Use in next reply', () => attach(session, first, false)));
                body.append(controls);
            }
        }
        if (item.applied) body.append(node('small', 'Changes applied'));
        if (item === history.at(-1) && item.proposal && !item.applied) body.append(proposalCard(session, index, item));
    }
    if (history.length && !asking) body.append(button('Clear conversation', async () => {
        if (confirm('Clear this private conversation?')) {
            await syncAssistant(session, 'clear');
            render();
        }
    }));
    if (!history.length) body.append(button('Review token use', () => {
        const input = form.querySelector('textarea');
        if (!input.value.trim()) input.value = 'Which summaries or Lorebook entries could we shorten to save tokens without losing important details?';
        input.focus();
    }));
    if (asking) {
        const job = asking;
        const line = node('div', '', 'mw-flex');
        line.append(job.status, button('Cancel', () => job.controller.abort()));
        body.append(line);
    }
    body.scrollTop = body.scrollHeight;
}

function render() {
    chapterView?.abort();
    const session = current?.session;
    const index = current?.index;
    body.replaceChildren();
    for (const tab of root.querySelectorAll('nav button')) tab.setAttribute('aria-pressed', String(tab.dataset.mw === view));
    form.hidden = view !== 'assistant' || !index || !session?.assistant;
    const provider = find('[data-mw=assistant-model]');
    provider.hidden = form.hidden;
    provider.disabled = !!asking;
    const plan = !form.hidden && session.assistant.plan;
    provider.textContent = plan ? 'ChatGPT · ' + plan.name : 'Assistant model';
    provider.title = plan ? 'Using ChatGPT plan · ' + plan.name : 'Choose the model for Ask Memory';
    form.parentElement.hidden = !session;
    form.querySelector('button').disabled = !!asking || !!session?.savingDescriptions;
    find('#mw-story-name').textContent = index?.label || 'Chapters';
    find('[data-mw=links]').hidden = !session;
    find('[data-mw=links]').disabled = !index;
    find('[data-mw=settings]').disabled = !index;
    find('#mw-status').textContent = index ? (recallScope(session).file ? index.links.length + ' linked' : 'Review links') : '';
    if (view === 'library') return library(current);
    if (!session) return body.append(node('p', 'Open a character chat for chapter recall, or go to Library for Story Memory.'));
    if (!index) return body.append(node('small', 'Reading chapters…'));
    ({ assistant, inspector })[view](current);
}

async function refreshIndex(owner) {
    const { session, controller } = owner;
    const [index] = await Promise.all([
        storyIndex(session, controller.signal),
        session.assistant || syncAssistant(session, 'load', {}, controller.signal).catch(report),
    ]);
    if (current !== owner) return;
    owner.index = index;
    render();
}

async function load() {
    current?.controller.abort();
    const owner = current = { session: recallSession(), controller: new AbortController() };
    asking = false;
    form.reset();
    render();
    if (!owner.session) return;
    owner.session.onAssistantConflict = () => {
        if (current !== owner) return;
        // A picker or review still describes the previous revision.
        if (panel?.assistant) closeDetails();
        if (!asking) render();
    };
    await refreshIndex(owner);
}

async function send(event) {
    event.preventDefault();
    const input = form.querySelector('textarea');
    const question = input.value.trim();
    if (!question || asking || !current?.index || !current.session?.assistant || current.session.savingDescriptions) return;
    const owner = current;
    const { session, index, controller } = owner;
    checkSession(session);
    const job = { controller: new AbortController(), status: node('span', 'Checking story sources…') };
    job.status.setAttribute('role', 'status');
    asking = job;
    input.value = '';
    render();
    try {
        const signal = AbortSignal.any([controller.signal, job.controller.signal]);
        await ask(session, question, index, owner.book ?? preferences(session).book, signal, text => { job.status.textContent = text; });
    } catch (error) {
        if (current === owner && !input.value) input.value = question;
        throw error;
    } finally {
        if (current === owner) {
            asking = false;
            render();
        }
    }
}

function bind() {
    body = find('#mw-body');
    side = find('#mw-side');
    details = find('#mw-details');
    tool = find('#mw-tool');
    actions = find('#mw-actions');
    form = find('#mw-ask');
    form.addEventListener('submit', event => send(event).catch(report));
    form.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.target.matches('textarea')) {
            event.preventDefault();
            form.requestSubmit();
        }
    });
    root.addEventListener('click', event => {
        const target = event.target.closest('[data-mw]');
        if (!target) return;
        const action = target.dataset.mw;
        if (action === 'pin') target.setAttribute('aria-pressed', String(target.getAttribute('aria-pressed') !== 'true'));
        else if (action === 'close') close();
        else if (action === 'back') closeDetails();
        else if (action === 'settings' || action === 'links') settings(action);
        else if (action === 'assistant-model') {
            if (!current?.session?.assistant || asking || !show('Assistant model')) return;
            panel.assistant = true;
            panel.controller = new AbortController();
            showAssistantModel(current.session, details, actions, panel.controller.signal, () => {
                closeDetails();
                render();
            });
        } else {
            if (!find('#mw-side [data-mw=pin][aria-pressed=true]') && !closeDetails()) return;
            view = action;
            render();
        }
    });
    root.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (!side.hidden) closeDetails();
        else close();
    });
}

async function toggle(preview = false) {
    if (!mounted) mounted = fetch(new URL('./workspace.html', import.meta.url)).then(async response => {
        if (!response.ok) throw new Error('Could not open Memory.');
        root.innerHTML = await response.text();
        bind();
    }).catch(error => { mounted = null; throw error; });
    await mounted;
    if (visible() && !preview) return close();
    root.hidden = false;
    root.classList.add('open');
    setExpanded(true);
    if (!asking || !sameRecallSession(current?.session)) await load();
    else render();
    if (preview) chapter();
}

function reminder(session, options, total) {
    notice.hidden = !session;
    if (!session) return;
    async function dismiss(later) {
        checkSession(session);
        const config = session.metadata.chloMemory ??= {};
        if (later) config.snooze = total + 5000;
        else config.dismissed = true;
        notice.hidden = true;
        await saveChatConditional(() => sameRecallSession(session));
    }
    const close = button('×', () => dismiss(false));
    close.setAttribute('aria-label', 'Dismiss chapter reminder');
    const info = node('span');
    info.append(node('strong', total.toLocaleString('en-US') + ' story tokens'), node('small', 'Ready for another chapter?'));
    notice.replaceChildren(icon('book-open'), info,
        button('Remind me later', () => dismiss(true)), button('Start next chapter →', () => toggle(true), true), close);
}

export function initWorkspace() {
    root = document.getElementById('chlo-workspace');
    notice = document.getElementById('chlo-chapter-notice');
    function displayNotice(ready, item) {
        ready.hidden = !item;
        ready.replaceChildren();
        if (!item) return;
        const info = node('span');
        info.append(node('strong', item.title ?? item.level + ' ready to create'), node('small', item.sources));
        ready.replaceChildren(icon('book-open'), info, button('Later', item.later),
            button('Review', () => item.review(async mount => {
                if (!visible()) await toggle();
                view = 'library';
                render();
                await openTool('Story Memory', mount);
            }), true));
    }
    observeSummary(item => displayNotice(document.getElementById('chlo-summary-notice'), item));
    observeConsolidation(item => displayNotice(document.getElementById('chlo-consolidation-notice'), item));
    const css = node('link');
    css.rel = 'stylesheet';
    css.href = new URL('./style.css', import.meta.url).href;
    document.head.append(css);
    document.addEventListener('click', event => {
        if (event.target.closest('#chlo-memory-button > button')) {
            if (extensions()) document.getElementById('chlo-extensions-close').click();
            void toggle().catch(report);
        } else if (visible() && event.target.closest('.drawer-toggle:not([aria-controls="rm_extensions_block"]), .chlo-extension-row, #chlo-extensions-manage')) {
            close();
        }
    });
    document.addEventListener('pointerdown', event => {
        if (!visible() || event.target.closest('#chlo-workspace,.chlo-story-notice,#rm_extensions_block,#rn-shell,#chlo-memory-button,.popup,.drawer-toggle')) return;
        if (find('#mw-side [data-mw=pin][aria-pressed=true]')) return;
        if (!side.hidden) closeDetails();
        if (!find('[data-mw=pin][aria-pressed=true]')) close();
    });
    refreshNotice = observeChapter(reminder);
    eventSource.on(event_types.CHAT_CHANGED, () => {
        current?.controller.abort();
        chapterView?.abort();
        current = null;
        if (mounted && side) closeDetails();
        view = 'assistant';
        if (visible()) void load().catch(report);
        document.getElementById('mw-from')?.remove();
        const ref = chat[0]?.extra?.chloContinuation;
        if (ref) {
            const link = button('Continued from ' + chatLabel(ref.file), async () => {
                if (!visible()) await toggle();
                view = 'library';
                render();
            });
            link.id = 'mw-from';
            document.querySelector('#chat')?.prepend(link);
        }
    });
    eventSource.on(event_types.GENERATION_ENDED, () => {
        panel?.refresh?.();
        if (visible() && view === 'inspector') render();
    });
}
