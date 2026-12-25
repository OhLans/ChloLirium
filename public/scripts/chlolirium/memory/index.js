import { chat, eventSource, event_types, getCurrentChatId, getThumbnailUrl, openCharacterChat, saveChatConditional } from '../../../script.js';
import { registerDrawer, switchDrawer } from '../drawers.js';
import { getContext } from '../../extensions.js';
import { user_avatar } from '../../personas.js';
import { getTokenCountAsync } from '../../tokenizers.js';
import { lastStoryTurn, sourceDigest, validAssistantContext, validTaskBudget, reasoningLevels } from '../../../shared/story-memory.js';
import { memoryReceipt, queueRecall, recallRequest, recallScope, recallSession, sameRecallSession } from '../recall/generation.js';
import { trackerStory } from '../story-tracker/chronicle.js';
import { observeConsolidation, observeSavedSummary, observeSummary, openAssistantSummary, openMemory } from '../memory-books/index.js';
import { chatLabel, checkSession, nextChapter, observeChapter, preferences, storyIndex } from './story.js';
import { settingLabels } from './assistant-settings.js';
import { ask, applyProposal, chapterTurns, delegate } from './assistant.js';
import { mountPersonal } from './personal-panel.js';
import { mountDamon, messageBubble, widgetLabels } from './damon.js';
import { reviewKey } from './research.js';
import { renderAnswer } from './answer.js';
import { approvalCard, showAgents, showRules } from './specialists.js';
import { savedTurns } from './story-access.js';
import { bindWorkspace, workspaceOptions, navigationButton } from './workspace.js';
import { checkAssistant, sameOrigin, historyWasCleared, syncAssistant } from './assistant-state.js';
import { sourceKey, sourceTitle } from './retrieval.js';
import { showAssistantModel } from './chatgpt.js';
import { showChapterIndex } from './chapter-index.js';
import { showFlashbacks } from './flashback-panel.js';
import { bookChoices, showSettings } from './settings.js';
import { openWorldInfoEditor } from '../../world-info.js';
import { assistantPlan, assistantProfile, planFromProfile } from './plan.js';
import { modelName, summaryModelName } from './connection.js';
import { button, field, icon, node, report, row, section, settingsCard } from './controls.js';

let root, body, side, details, actions, tool, form, notice, refreshNotice;
import { bindAgent, diff, toolCard } from './agent-ui.js';
import { findRoutine } from './agent.js';

import { renderFindings } from './continuity-books.js';
import { continuityQuestion } from './continuity.js';
import { companionSettings, suggestions } from './suggestions.js';
import { companion } from './companion.js';

let host, damon, agent, drawer, awareness, prompts;
const activeAssistant = () => current?.damonSession;
const selectedBook = session => session.selectedBook ?? (session.frontend ? '' : preferences(session).book);
const assistantReady = session => !!session?.assistant && (session.frontend || !!current?.index);
const busy = () => !!asking || !!activeAssistant()?.loading || !!activeAssistant()?.applying || !!activeAssistant()?.savingDescriptions;
const pageFor = name => find('[data-page="' + name + '"]');
const pages = new Map();
let current, view = 'library', panel, mounted, asking, chapterView;
const find = selector => root.querySelector(selector) ?? host.querySelector(selector) ?? drawer.querySelector(selector);
const visible = () => root.classList.contains('open');
const setExpanded = value => document.querySelectorAll('button[aria-controls="chlo-workspace"]').forEach(el => el.setAttribute('aria-expanded', String(value)));

// Release subscriptions and dialogs immediately, but keep the content visible
// during the slide. A quick reopen must never clear the newly mounted view.
function afterSlideOut(container, clear) {
    const slide = container.hidden && container.getAnimations().find(a => a.transitionProperty === 'transform');
    if (!slide) return clear();
    const finish = () => { if (container.hidden) clear(); };
    slide.finished.then(finish, finish);
}

function resetDetails() {
    side.hidden = true;
    details.replaceChildren();
    actions.replaceChildren();
}

function closeDetails() {
    for (const item of body.querySelectorAll('.mw-row[aria-pressed=true]')) {
        if (view === 'inspector') item.removeAttribute('aria-pressed');
    }
    panel?.controller?.abort();
    panel = null;
    find('#mw-side [data-mw=pin]').setAttribute('aria-pressed', 'false');
    if (root.classList.contains('mw-solo')) {
        root.classList.remove('mw-solo', 'open');
        root.hidden = true;
        setExpanded(false);
    }
    if (!side.hidden) afterSlideOut(root, resetDetails);
    if (visible()) resumeTool();
}

function close() {
    root.hidden = true;
    root.classList.remove('open');
    closeDetails();
    chapterView?.abort();
    view = 'library';
    if (current) current.library = null;
    clearPages();
    setExpanded(false);
}

function openWorkspace() {
    if (root.hidden && !side.hidden) resetDetails();
    root.hidden = false;
    root.classList.add('open');
    setExpanded(true);
    return true;
}

async function show(title) {
    closeDetails();
    if (!visible()) {
        if (!await switchDrawer(root, openWorkspace)) return false;
        root.classList.add('mw-solo');
    }
    suspendTools();
    panel = {};
    side.hidden = false;
    details.hidden = false;
    find('#mw-title').textContent = title;
    find('#mw-title').focus({ preventScroll: true });
    details.scrollTop = 0;
    return true;
}

// Park inactive nonmodal editors without leaving an open dialog behind.
// Other frontend features use the last open dialog as their popup parent.
function suspendTools() {
    for (const dialog of tool.querySelectorAll('dialog[open]')) {
        dialog.dataset.parked = '';
        dialog.close();
    }
}

function resumeTool() {
    const dialog = pageFor(view)?.querySelector('dialog[data-parked]');
    if (!dialog || !side.hidden) return;
    delete dialog.dataset.parked;
    dialog.show();
}

function releaseTool(dialog) {
    const key = dialog.parentElement.dataset.page;
    pages.get(key)?.controller.abort();
    pages.delete(key);
    if (dialog.hasAttribute('data-parked')) {
        // close() is a no-op on a parked dialog. Finish its cleanup now.
        delete dialog.dataset.parked;
        dialog.dispatchEvent(new Event('close'));
    } else dialog.close();
}

function clearPages() {
    for (const dialog of tool.querySelectorAll('dialog')) releaseTool(dialog);
    for (const page of pages.values()) page.controller.abort();
    pages.clear();
    // A closed workspace usually has no page content to keep through a slide.
    // Skip getAnimations() in that case, after releasing every subscription.
    const containers = root.querySelectorAll('[data-page].mw-scroll, .mw-page > *');
    if (![...containers].some(el => el.hasChildNodes())) return;
    afterSlideOut(root, () => {
        for (const el of containers) el.replaceChildren();
    });
}

async function selectPage(name) {
    closeDetails();
    if (!visible() && !await switchDrawer(root, openWorkspace)) return false;
    if (view !== name) suspendTools();
    view = name;
    renderMemory();
    resumeTool();
    return true;
}

async function openTool(name, mount) {
    const key = name === 'Recall' ? 'recall' : 'story';
    const owner = current;
    if (!await selectPage(key) || owner !== current) return;
    const container = pageFor(key);
    await mount(dialog => {
        if (owner !== current || !visible() || view !== key || dialog.open) return false;
        if (dialog.parentNode !== container) container.append(dialog);
        const controller = new AbortController();
        pages.set(key, { controller });
        dialog.addEventListener('close', () => {
            if (owner !== current || dialog.open || dialog.hasAttribute('data-parked')) return;
            releaseTool(dialog);
            if (view === key && visible()) selectPage('library');
            if (current?.session && !asking) void refreshIndex(current).catch(report);
        }, { signal: controller.signal });
        dialog.show();
        return true;
    });
}

async function navigate(name) {
    if (!pages.has(name)) {
        if (name === 'story') return openTool('Story Memory', openMemory);
        if (name === 'recall') return openTool('Recall', async mount => (await import('../recall/index.js')).openRecall(mount));
    }
    const selected = await selectPage(name);
    if (selected && name === 'recall') pageFor(name).querySelector('[name=query]')?.focus();
    return selected;
}

function showFlashbackPage() {
    const name = 'flashbacks';
    if (pages.has(name)) return;
    const container = pageFor(name);
    const page = { controller: new AbortController() };
    pages.set(name, page);
    const details = container.querySelector('.mw-scroll');
    const actions = container.querySelector('footer');
    details.replaceChildren();
    actions.replaceChildren();
    function done(saved) {
        if (page.controller.signal.aborted) return;
        page.controller.abort();
        pages.delete(name);
        details.replaceChildren();
        actions.replaceChildren();
        // A save may finish after the user opened another tab or settings.
        if (view === name) {
            view = 'library';
            renderMemory();
        }
        if (saved) refreshNotice();
    }
    page.refresh = showFlashbacks({ ...current, details, actions, signal: page.controller.signal, done });
}

async function settings(start) {
    if (start === 'flashbacks') return selectPage(start);
    if (!current?.index || !await show('Memory settings')) return;
    const owner = current;
    const request = panel;
    request.controller = new AbortController();
    request.refresh = showSettings({ ...owner, details, actions, signal: request.controller.signal, done: saved => {
        if (owner !== current || panel !== request) return;
        closeDetails();
        if (saved) current.library = null;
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

async function chapter() {
    if (!current?.index || !await show('Next chapter')) return;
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
    if (companion().continuity && !companion().quiet) details.append(button('Review chapter continuity', () => prepareReview(continuityQuestion)));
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
    body.append(start);
}

function library({ session, index }) {
    if (index) chapterList(session, index);
    else body.append(node('p', session ? 'Reading chapters…' : 'Open a character chat to manage chapters. Story Memory is also available for groups.'));
}

async function source(session, ref) {
    if (!await show('Original message')) return;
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
    const { range } = item;
    if (range.ref) checkAssistant(session);
    else checkSession(session);
    const request = panel;
    const local = range.file === session.file;
    const turns = range.ref ? await savedTurns(range.ref, session.signal, range.kind === 'chapter' ? undefined : { start: range.start, end: range.end })
        : reading || local ? await chapterTurns(session, range.file, range, current.controller.signal)
            : (await recallRequest(session, 'scene', { range }, current.controller.signal)).turns;
    if (request !== panel || (range.ref ? activeAssistant() : current?.session) !== session) return;
    if ((reading || local) && sourceDigest(turns) !== range.digest) throw new Error('The original messages have changed.');
    if (!await show(reading ? 'Original messages' : 'Original scene')) return;
    details.append(node('small', chatLabel(range.file)));
    for (const turn of turns) {
        details.append(node('strong', turn.speaker + ' · #' + turn.index, 'mw-accent'), node('p', turn.text));
    }
    if (!reading) actions.append(button('Memory details', () => inspect(session, item)));
}

async function inspect(session, item) {
    if (!await show('Memory details')) return;
    details.append(node('h4', sourceTitle(item)), node('small', item.skip || 'Sent to chat'), node('p', item.text, 'mw-box mw-accent'));
    if (item.saved) details.append(node('small', 'Original excerpt · ' + item.before + ' tokens → Sent · ' + item.after + ' tokens'));
    if (item.original) section(details, 'Full excerpt').append(node('p', item.original));
    details.append(node('hr'), node('h4', 'Why it matched'), node('p', item.reason || 'Manual reference'));
    if (item.matches?.length) details.append(node('small', item.matches.join(' · ')));
    details.append(node('hr'), node('h4', 'Source'));
    if (item.hash) details.append(node('small', chatLabel(item.file) + ' · ' + item.name + ' · #' + item.index));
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

function inspector(owner) {
    const { session } = owner;
    const receipt = memoryReceipt(session);
    const selected = swipeLabel(chat[lastStoryTurn(chat)]);
    const budget = receipt?.budget ?? preferences(session).budget;
    const prior = owner.inspected;
    if (body.childElementCount && prior && prior.receipt === receipt && prior.selected === selected && prior.budget === budget) return;
    owner.inspected = { receipt, selected, budget };
    body.replaceChildren();
    settingsCard(body).append(node('h4', 'Last reply'), node('small', [chatLabel(session.file), selected].filter(Boolean).join(' · ')));
    const usage = settingsCard(body);
    usage.append(node('h4', 'Memory budget'));
    const bar = node('progress');
    bar.max = budget || 1;
    bar.value = receipt?.tokens || 0;
    usage.append(node('div', (receipt?.tokens || 0) + ' / ' + budget + ' tokens'), bar);
    if (receipt) {
        const saved = receipt.sources.reduce((sum, item) => sum + (item.saved || 0), 0);
        if (saved) usage.append(node('small', 'Excerpts saved about ' + saved + ' tokens.'));
        for (const line of receipt.notes) usage.append(node('small', line));
        body.append(node('h4', 'Sent to chat'));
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

const toolLabels = {
    summary: 'Story Memory', arc: 'Create arc', chapter: 'Create chapter summary', flashbacks: 'Flashbacks',
    links: 'Linked chapters', memory: 'Memory settings', recall: 'Search history', inspector: 'Inspector',
    lorebooks: 'Lorebooks', interface: 'Interface settings', tracker: 'Story Tracker', appearance: 'Widget appearance', model: 'Assistant connections',
};

async function openSuggestion(session, toolName) {
    checkAssistant(session);
    if (session.frontend && !['appearance', 'model', 'lorebooks', 'interface'].includes(toolName)) {
        throw new Error('Open a character chat to use story tools.');
    }
    switch (toolName) {
        case 'appearance': return damon.show('style');
        case 'model': return find('[data-mw=assistant-model]').click();
        case 'summary':
        case 'arc':
        case 'chapter': return openTool('Story Memory', mount => openMemory(mount, ['summary', 'arc', 'chapter'].indexOf(toolName)));
        case 'flashbacks':
        case 'links':
        case 'memory': return settings(toolName);
        case 'recall': return navigate('recall');
        case 'inspector': return selectPage(toolName);
        case 'tracker': return (await import('../story-tracker/index.js')).openTracker();
        case 'lorebooks':
        case 'interface': {
            const drawer = document.querySelector(toolName === 'lorebooks' ? '#WIDrawerIcon' : '#user-settings-button > .drawer-toggle');
            if (!drawer.closest('.drawer').querySelector('.openDrawer')) drawer.click();
            damon.minimize();
        }
    }
}

function proposalCard(session, item) {
    const proposal = item.proposal;
    const card = node('div', '', 'mw-box');
    const apply = async (choice = 0) => {
        if (session.applying || asking || session.savingDescriptions) return;
        session.applying = true;
        form.querySelector('button').disabled = true;
        try {
            await applyProposal(session, item, damon, typeof choice === 'number' ? choice : 0);
            if (activeAssistant() === session) {
                if (panel?.assistant) closeDetails();
                refreshNotice();
            }
        } finally {
            session.applying = false;
            if (activeAssistant() === session) render();
        }
    };
    if (['specialist', 'rules'].includes(proposal.tool)) {
        approvalCard(card, session, proposal, consent => decide(session, item, consent));
    } else if (proposal.tool) {
        toolCard(card, proposal, { apply, session, read: chapterTurns, signal: current.controller.signal, controls: agent, refine: prepareReview, guide: key => guideSetting(session, key) });
    } else if (proposal.widget) {
        card.append(node('strong', 'Review widget changes'));
        for (const [key, value] of Object.entries(proposal.widget)) {
            card.append(node('p', widgetLabels[key] + ' · ' + proposal.before[key] + ' → ' + value));
        }
        card.append(node('small', 'Applies in this browser across chats.'), button('Apply to widget', apply, true));
    } else if (proposal.contextTokens !== undefined) {
        card.append(node('strong', 'Assistant context everywhere'),
            node('p', contextLabel(proposal.previousLimit) + ' → ' + contextLabel(proposal.contextTokens)),
            node('small', 'A larger limit may send more history and source text to the Assistant model.'),
            button('Apply context', apply, true));
    } else if (proposal.plan) {
        const rows = proposal.plan.rows;
        const deletions = rows.filter(r => r.action === 'delete').length;
        card.append(node('strong', 'Review Lorebook changes'));
        const list = node('ol');
        for (const row of rows) {
            const description = row.action === 'edit' ? 'Edit · ' + row.book : row.action === 'order' ? 'Reorder · ' + row.book
                : row.action === 'divider' ? 'Insert divider before #' + row.uid + ' · ' + row.book
                    : row.into ? 'Merge into #' + row.into + ' and delete original · ' + row.book
                        : row.action === 'move' ? 'Move · ' + row.book + ' → ' + row.to
                            : row.action === 'delete' ? 'Delete · ' + row.book : 'Create inactive entry · ' + row.book;
            const line = node('li', row.title + (row.uid ? ' (#' + row.uid + ')' : ''));
            line.append(node('small', description));
            if (row.patch) diff(line, row.before, row.patch);
            if (row.order) line.append(node('p', row.order.join(' → ')));
            if (row.content) line.append(node('p', row.content));
            if (row.reference) line.append(node('small', '✓ Include in future summaries'));
            if (row.action === 'delete' && row.checked) line.append(node('small', row.into ? 'Redirect reference to #' + row.into : 'Remove from Additional references'));
            list.append(line);
        }
        card.append(list, node('small', session.frontend ? 'This affects all chats using these books. Chat-specific references will not be updated.' : 'References apply to this chat. Lorebook changes affect every chat using those books.'));
        if (proposal.plan.saved) card.append(node('strong', Math.abs(proposal.plan.saved) + ' estimated tokens ' + (proposal.plan.saved > 0 ? 'saved' : 'added')));
        const approve = button('Apply ' + rows.length + (rows.length === 1 ? ' change' : ' changes'), apply, true);
        if (deletions) {
            const confirm = field(card, 'Delete ' + deletions + (deletions === 1 ? ' entry' : ' entries') + ' permanently', 'checkbox', false);
            approve.disabled = true;
            confirm.onchange = () => { approve.disabled = !confirm.checked; };
        }
        card.append(approve);
    } else if (proposal.summary) {
        const { summary } = proposal;
        card.append(node('strong', summary.book), node('small', 'Summary model · ' + summaryModelName(session.metadata)),
            button('Generate draft for review', async () => {
                await syncAssistant(session, 'check');
                checkSession(session);
                await openTool('Story Memory', mount => openAssistantSummary(mount, session, summary));
            }, true));
    } else if (proposal.draft) {
        card.append(node('strong', 'Reply draft'), node('p', proposal.draft), button('Insert into chat box', () => {
            checkSession(session);
            const composer = document.getElementById('send_textarea');
            composer.value += (composer.value ? '\n\n' : '') + proposal.draft;
            composer.dispatchEvent(new Event('input', { bubbles: true }));
            composer.focus();
            if (window.innerWidth <= 760) damon.minimize();
        }, true));
    } else if (proposal.open) {
        // Older conversations may refer to a retired tool.
        card.append(Object.hasOwn(toolLabels, proposal.open)
            ? button(toolLabels[proposal.open], () => openSuggestion(session, proposal.open))
            : node('small', 'This tool is no longer available.'));
    } else if (proposal.changes) {
        card.append(node('strong', 'Review settings for this chat'));
        for (const [key, value] of Object.entries(proposal.changes)) {
            const show = v => key.endsWith('Route') ? v == null ? 'Inherit' : modelName(v) : String(v ?? '') || 'None';
            card.append(node('p', settingLabels[key] + ' · ' + show(proposal.before[key]) + ' → ' + show(value)));
            if (key === 'assistantRoute' && (session.assistant.plan || session.assistant.profile != null)) card.append(node('small', 'Damon uses the shared connection in Connections.'));
        }
        if (Object.entries(proposal.changes).some(([key, value]) => key.endsWith('Route') && planFromProfile(value))) {
            card.append(node('small', 'Selected tasks, including automatic ones, will send their story text and references to OpenAI and use your ChatGPT allowance or credits.'));
        }
        if (proposal.changes.creation === 'auto') card.append(node('small', 'Saving can start automatic summary generation immediately.'));
        card.append(button('Apply settings', apply, true));
    } else if (proposal.references) {
        card.append(node('strong', 'Additional references'), node('small', proposal.book));
        const list = node('ul');
        for (const entry of proposal.references) list.append(node('li', entry.title));
        card.append(list, node('small', 'Applies to new summaries in this chat.'));
        card.append(button(proposal.checked ? 'Include in summaries' : 'Remove from references', apply, true));
    } else if (proposal.interval) {
        card.append(node('small', 'This saved schedule proposal is from an earlier version. Ask again for an up-to-date review.'));
    } else {
        card.append(button('Review Lorebook edit', async () => {
            if (!await show('Review edit')) return;
            panel.assistant = true;
            const request = panel;
            const [before, after] = await Promise.all([proposal.before, proposal.content].map(text => getTokenCountAsync(text)));
            if (request !== panel) return;
            details.append(node('h4', proposal.book + ' · ' + proposal.title), node('small', before + ' → ' + after + ' tokens'),
                node('h4', 'Original'), node('p', proposal.before), node('h4', 'Proposed'), node('p', proposal.content, 'mw-box'));
            actions.append(button('Cancel', closeDetails), button('Save edit', apply, true));
        }));
    }
    return card;
}

function reviewDetails(body, item) {
    const key = reviewKey(item);
    if (!key) return;
    const details = section(body, 'Review details');
    const use = button('Ask about this review', () => agent.useReview(key, item.question));
    details.append(use, node('small', 'Use the saved answer and findings without opening the originals.'));
    if (item.researchNotes?.length) {
        const notes = section(details, 'Saved findings · ' + item.researchNotes.length);
        // Keep long, private section notes out of the DOM until opened.
        notes.addEventListener('toggle', () => {
            if (!notes.open) return;
            const list = node('div', '', 'damon-research');
            for (const [i, step] of item.researchNotes.entries()) {
                list.append(node('strong', [i + 1, step.source].filter(Boolean).join(' · ')), node('p', step.answer));
                for (const ref of step.citations) {
                    if (ref.book) list.append(node('small', ref.book + ' · #' + ref.uid));
                }
            }
            notes.append(list);
        }, { once: true });
    }
    const activity = item.receipt?.activity;
    if (activity?.length) {
        const log = section(details, 'Reading history · ' + activity.length);
        const list = node('div', '', 'damon-research');
        for (const [i, step] of activity.entries()) {
            list.append(node('strong', (i + 1) + ' · ' + step.label));
            for (const row of step.chapters) list.append(node('small', chatLabel(row.file) + ' · ' + row.messages + (row.excerpt ? ' (excerpt)' : '')));
            for (const row of step.books) {
                const book = section(list, row.book + ' · ' + row.entries.length);
                for (const entry of row.entries) book.append(node('small', entry));
            }
        }
        log.append(list);
    } else {
        details.append(node('small', 'This older answer has no saved section notes or request log. Follow-ups can use its report and recorded sources.'));
    }
}

function replyHeader(receipt) {
    const header = node('div', '', 'mw-byline');
    const provider = receipt?.provider === 'openrouter' ? 'OpenRouter' : receipt?.provider;
    const label = receipt?.model || (receipt?.requested && 'Requested ' + receipt.requested);
    const origin = [provider, label, reasoningLevels.get(receipt?.effort)].filter(Boolean).join(' · ');
    header.append(node('strong', '✧  ' + damon.name(), 'mw-accent'), node('small', origin || 'Model not recorded'));
    return header;
}

function descriptionSwitch(session, body) {
    const descriptions = field(body, 'Include character and persona descriptions', 'checkbox', session.assistant.includeDescriptions !== false);
    descriptions.title = 'Share the active descriptions for story questions and continuity checks.';
    descriptions.disabled = !!asking || !!session.savingDescriptions;
    descriptions.onchange = async () => {
        if (session.savingDescriptions || session.applying) {
            descriptions.checked = session.assistant.includeDescriptions !== false;
            return;
        }
        session.savingDescriptions = true;
        descriptions.disabled = true;
        form.querySelector('button').disabled = true;
        try {
            await syncAssistant(session, 'descriptions', { includeDescriptions: descriptions.checked });
        } catch (error) {
            report(error);
        } finally {
            session.savingDescriptions = false;
            if (activeAssistant() === session) {
                form.querySelector('button').disabled = !!asking;
                if (!drawer.hidden && !find('[data-settings=connections]').hidden) showSection('connections');
                const control = find('#damon-options [data-mw-descriptions]');
                if (control) {
                    control.checked = session.assistant.includeDescriptions !== false;
                    control.disabled = !!asking;
                }
            }
        }
    };
    descriptions.dataset.mwDescriptions = '';
}

function contextLabel(value) {
    return value === 'maximum' ? 'Maximum' : value ? value.toLocaleString() : 'Auto';
}

function contextControl(session, options) {
    const { contextTokens = 0, taskTokens = 0 } = session.assistant;
    const mode = field(options, 'Context per request', 'select', contextTokens === 'maximum' ? 'maximum' : contextTokens ? 'custom' : 'auto',
        [['auto', 'Auto'], ['maximum', 'Maximum'], ['custom', 'Custom']]);
    const limit = field(options, 'Assistant context in tokens', 'number', Number(contextTokens) || 0, [4096, 128000]);
    const hint = node('small');
    options.append(hint, node('small', 'Shared by Home and every chat. Older exchanges stay in your log when the conversation exceeds the available space.'));
    const task = field(options, 'Total task budget', 'select', taskTokens ? 'custom' : 'unlimited', [['unlimited', 'Unlimited'], ['custom', 'Custom']]);
    const amount = field(options, 'Tokens per task', 'number', taskTokens || 500000, [4096, Number.MAX_SAFE_INTEGER]);
    const cost = node('small');
    const save = button('Save context', async () => {
        const contextTokens = mode.value === 'custom' ? limit.valueAsNumber : mode.value === 'maximum' ? 'maximum' : 0;
        const taskTokens = task.value === 'custom' ? amount.valueAsNumber : 0;
        if (mode.value === 'custom' && (!limit.reportValidity() || !validAssistantContext(contextTokens))) return;
        if (task.value === 'custom' && (!amount.reportValidity() || !validTaskBudget(taskTokens))) return;
        if (busy() || session !== activeAssistant()) return;
        session.savingDescriptions = true;
        form.querySelector('button').disabled = true;
        try {
            await syncAssistant(session, 'context', { contextTokens, taskTokens });
            save.textContent = 'Context saved';
        } finally {
            session.savingDescriptions = false;
            if (activeAssistant() === session) {
                form.querySelector('button').disabled = !!asking;
                if (!drawer.hidden && !find('[data-settings=connections]').hidden) showSection('connections');
            }
        }
    });
    function update() {
        limit.parentElement.hidden = mode.value !== 'custom';
        if (mode.value === 'custom' && !limit.valueAsNumber) limit.value = '32000';
        amount.parentElement.hidden = task.value !== 'custom';
        hint.textContent = {
            auto: 'Damon sizes requests for this connection and leaves room for the reply.',
            maximum: 'Use the largest reported window with room for instructions and the reply. ' + (assistantPlan(session)
                ? 'If ChatGPT omits the size, Damon uses 128,000 tokens.' : 'If unavailable, Damon uses the connection default.'),
            custom: 'Choose 4,096–128,000 tokens including instructions and the reply. Smaller model limits still apply.',
        }[mode.value];
        cost.textContent = task.value === 'custom'
            ? 'Estimated input and reply tokens across all requests for one question. Damon stops before the next request would exceed this budget.'
            : 'Long reads can use multiple requests and credits. Provider limits still apply. You can stop at any time.';
        save.textContent = 'Save context';
    }
    for (const control of [mode, task, limit, amount, save]) control.disabled = !!asking;
    mode.onchange = task.onchange = update;
    limit.oninput = amount.oninput = () => { save.textContent = 'Save context'; };
    update();
    options.append(cost, save);
}

let connectionView;
let personal;

function showSection(section) {
    connectionView?.abort();
    connectionView = null;
    const connections = find('#damon-connections');
    const actions = connections.nextElementSibling;
    afterSlideOut(drawer, () => {
        connections.replaceChildren();
        actions.replaceChildren();
    });
    if (!section) return;
    if (!current || current.session && !sameRecallSession(current.session) || !current.session && recallSession()) {
        void load().catch(report);
        return;
    }
    const session = activeAssistant();
    if (section === 'tools' && session?.assistant) agent.options(find('#damon-tool-list'), session);
    if (section === 'personal') personal.refresh();
    if (['agents', 'rules'].includes(section)) renderManagement(session, section);
    if (section !== 'connections') return;
    if (!session?.assistant || busy()) {
        connections.append(node('small', 'Waiting for the assistant…'));
        return;
    }
    connectionView = new AbortController();
    showAssistantModel(session, connections, actions, connectionView.signal, () => {
        damon.closeSettings();
        render();
    });
}

function hasHistory(session) {
    return session?.assistant?.thread.length || !!session?.assistant?.reading;
}

async function clearConversation(session) {
    if (session !== activeAssistant() || busy() || !hasHistory(session)) return;
    checkAssistant(session);
    if (!confirm(`Clear your private conversation with ${damon.name()} everywhere, remove saved reading notes and hide earlier chapter histories? Your personal memories, roleplay, settings, rules and agents will stay intact.`)) return;
    session.applying = true;
    find('#damon-clear').disabled = true;
    form.querySelector('button').disabled = true;
    try {
        // The confirmed write belongs to this revision even if the user leaves the chapter.
        await syncAssistant(session, 'clear');
        session.findingDrafts?.clear();
        delete session.visibleExchanges;
        if (activeAssistant() === session && agent.context().target?.kind === 'review') agent.clear();
        if (activeAssistant() === session) toastr.success('Private conversation cleared.');
    } finally {
        session.applying = false;
        if (activeAssistant() === session) render();
    }
}

function assistantOptions(session) {
    const general = find('#damon-general');
    const options = find('#damon-options');
    const tools = find('#damon-tool-list');
    if (!session?.assistant) {
        const message = 'Loading the assistant…';
        for (const parent of [general, options, tools]) parent.replaceChildren(node('small', message));
        return;
    }
    general.replaceChildren();
    options.replaceChildren();
    companionSettings(general, session, () => {
        prompts.cancel();
        prompts.refresh();
    });
    contextControl(session, general);
    if (hasHistory(session) && !asking) general.append(button('Clear conversation', () => clearConversation(session)));
    const books = settingsCard(options);
    const book = field(books, 'Assistant Lorebook', 'select', selectedBook(session), bookChoices());
    book.onchange = () => { session.selectedBook = book.value; };
    if (!session.frontend) books.append(node('small', 'For cleanup requests the Assistant sees titles and IDs from this book, the summary destination, chat and character books, and books you name.'));
    books.append(node('small', 'A full Lorebook review sends every entry in the selected book to your Assistant model. It only suggests changes.'));
    const sharing = settingsCard(options);
    if (session.frontend) {
        if (session.group) sharing.append(node('small', 'In a group, story questions can include the last eight messages. Chapter tools and tracker updates require a character chat.'));
        sharing.append(node('small', 'One private conversation follows you throughout the app. Name a saved story to read its original messages. Long reads can use multiple requests. Open a character chat to change its settings.'));
        if (!drawer.hidden && !tools.parentElement.hidden) agent.options(tools, session);
        return;
    }
    if (!recallScope(session).file) sharing.append(row('Set up linked chapters', 'link', () => settings('links')));
    descriptionSwitch(session, sharing);
    sharing.append(node('small', 'The chapter label shows where you are. Click it to see which sources Damon used for the last reply. Story questions can include recent messages, matching passages and Lorebook excerpts. Recaps and comparisons can send full chapters in several requests.'),
        node('small', 'Sharing a captured prompt requires opting in for that inspection. Shift + right-click opens the browser menu.'));
    if (!drawer.hidden && !tools.parentElement.hidden) agent.options(tools, session);
    else tools.replaceChildren();
}

function assistant({ session, index }, body) {
    if (!session) return;
    if (!session.frontend && !index) return body.append(node('small', 'Reading chapters…'));
    if (!session.assistant) return body.append(node('small', session.loading ? 'Loading the assistant…' : 'Could not load the assistant. Reopen the widget to try again.'));
    const history = session.assistant.thread;
    session.access = agent.mode();
    const count = session.visibleExchanges ?? 40;
    const visible = history.slice(-count);
    if (visible.length < history.length) body.append(button('Show earlier exchanges', () => {
        const height = body.scrollHeight;
        const top = body.scrollTop;
        session.visibleExchanges = count + 40;
        render();
        body.scrollTop = top + body.scrollHeight - height;
    }));
    let previous, lastQuestion;
    if (session.outgoing) visible.push(session.outgoing);
    for (const item of visible) {
        if (item.location && previous !== item.location) body.append(node('small', item.location.replace(/\.jsonl$/, '')));
        previous = item.location;
        const local = item === session.outgoing || sameOrigin(session, item);
        prompts.transcript(body, item.reminders, local);
        lastQuestion = messageBubble(true, item.question);
        body.append(lastQuestion);
        if (item === session.outgoing) break;
        body.append(messageBubble(false, replyHeader(item.receipt), renderAnswer(item)));
        const usage = item.receipt?.usage;
        if (usage) {
            const info = section(body, usage.requests + (usage.requests === 1 ? ' request' : ' requests') + ' · ' +
                (usage.estimated ? '≈' : '') + usage.tokens.toLocaleString() + ' tokens');
            info.append(node('small', 'Context per request · ' + item.receipt.context.toLocaleString() +
                (item.receipt.fallback ? ' (fallback)' : '')), node('small', 'Task budget · ' +
                (usage.limit ? usage.limit.toLocaleString() : 'Unlimited')));
            const { split } = usage;
            if (split) {
                const approx = split.estimated ? '≈' : '';
                info.append(node('small', 'Input · ' + approx + split.input.toLocaleString()
                    + '  /  Output · ' + approx + split.output.toLocaleString()));
                const breakdown = section(info, 'Estimated input by source');
                for (const [label, tokens] of Object.entries(split.shares)) {
                    breakdown.append(node('small', label + ' · ≈' + tokens.toLocaleString()));
                }
                breakdown.append(node('small', 'Estimates use the size of each part of the request. Output includes reasoning when counted by the provider.'));
            }
            const scope = item.receipt.awareness;
            if (scope) {
                info.append(node('small', 'Private exchanges · ' + scope.exchangesIncluded + ' included, ' + scope.retainedExchanges + ' retained'));
                if (scope.since) {
                    const change = section(info, 'Since the previous request');
                    const { changed, entered, left, baseline, rulesChanged, connectionChanged } = scope.since;
                    if (baseline) change.append(node('small', baseline));
                    const describe = value => String(value ?? 'None');
                    const label = key => key[0].toUpperCase() + key.slice(1).replace(/[A-Z]/g, s => ' ' + s.toLowerCase());
                    for (const [key, [before, now]] of Object.entries(changed ?? {})) {
                        change.append(node('small', label(key) + ' · ' + describe(before) + ' → ' + describe(now)));
                    }
                    if (connectionChanged && !baseline) change.append(node('small', 'Damon connection changed'));
                    if (rulesChanged) change.append(node('small', 'Voice or private rules changed'));
                    if (changed && !Object.keys(changed).length && !rulesChanged && !connectionChanged) change.append(node('small', 'No observed screen or setting changes'));
                    if (entered?.length) change.append(node('small', 'Entered context · #' + entered.join(', #')));
                    if (left?.length) change.append(node('small', 'Left context · #' + left.join(', #')));
                }
                if (scope.historyPositions && scope.retainedExchanges) {
                    const positions = numbers => numbers.map(n => '#' + n).join(', ');
                    const trace = section(info, 'Conversation selection');
                    trace.append(node('small', 'Numbered from the oldest exchange in the private log when you asked. Each number covers one question and answer.'));
                    for (const change of scope.viewChanges ?? []) trace.append(node('small', change.view + ' from #' + change.from));
                    trace.append(node('small', 'Included · ' + (positions(scope.historyPositions) || 'None')));
                    const reasons = { scoped: 'Earlier memory setting', connection: 'Earlier connection filter',
                        review: 'Earlier review filter', topic: 'Earlier topic filter', window: 'Earlier history limit', budget: 'Context limit' };
                    for (const [reason, numbers] of Object.entries(scope.historyOmissions)) {
                        trace.append(node('small', (reasons[reason] ?? reason) + ' · ' + positions(numbers)));
                    }
                }
                if (item.receipt.matches?.length) info.append(node('small', 'Search matches · ' + item.receipt.matches.join(' · ')));
                info.append(node('small', 'Linked chapters · ' + scope.linkedChapters + ' available. ' + scope.excerpts
                    + ' excerpts and ' + scope.recentMessages + ' recent messages included.'));
            }
            if (item.parts && !item.readings?.length) info.append(node('small', 'Read in ' + item.parts + ' parts.'));
        }
        reviewDetails(body, item);
        if (!local && !item.remote) continue;
        if (item.continuity && local) {
            renderFindings(body, session, item, () => !busy() && activeAssistant() === session, () => {
                if (activeAssistant() === session) render();
            });
        }
        const navigation = item === history.at(-1) && navigationButton(item, damon);
        if (navigation) body.append(button(navigation.label, navigation.open));
        if (item.guide && item === history.at(-1)) body.append(button('Show me where', () => guideSetting(session, item.guide)));
        if (item.issues?.length) {
            const list = section(body, 'Suggested fixes · ' + item.issues.length);
            for (const [i, issue] of item.issues.entries()) {
                list.append(node('p', (i + 1) + '. ' + issue.title));
                if (issue.settings && item === history.at(-1) && session.access !== 'ask') list.append(button('Review fix ' + (i + 1), () => prepareReview('Fix issue ' + (i + 1))));
            }
        }
        if (item.citations?.length) {
            const showLinks = parent => {
                const links = node('div', '', 'damon-cites');
                let notes = false;
                for (const range of item.citations) {
                    if (range.fromNotes && !notes) {
                        links.append(node('small', 'Also cited in the reading notes'));
                        notes = true;
                    }
                    links.append(button(chatLabel(range.file) + ' · #' + range.start, () => originalScene(session, { range }, true)));
                }
                parent.append(links);
            };
            if (item.citations.length > 10) {
                const list = section(body, 'Citations · ' + item.citations.length);
                list.addEventListener('toggle', () => showLinks(list), { once: true });
            } else showLinks(body);
        }
        if (item.followUpTo) body.append(node('small', 'Saved review only · No new source reads'));
        if (item.checklist && item === history.at(-1)) {
            const { progress, consolidation, draft, indexed, linked } = item.checklist;
            body.append(node('small', (indexed ?? '?') + ' of ' + linked + ' linked chapters indexed · current chapter is live'));
            body.append(node('small', progress.unsummarized + ' unsummarized · ' + (consolidation ?? []).map(c => c.available + '/' + c.required + (c.tier === 1 ? ' summaries' : ' arcs')).join(' · ')));
            if (session.access !== 'ask' && item.task === 'prepare') {
                const controls = node('div', '', 'mw-flex');
                if (draft) controls.append(button('Draft missing summary · #' + draft.range.start + '–' + draft.range.end, async () => {
                    await syncAssistant(session, 'check');
                    checkSession(session);
                    await openTool('Story Memory', mount => openAssistantSummary(mount, session, draft));
                }));
                for (const c of consolidation ?? []) if (c.available >= c.required) controls.append(button(c.tier === 1 ? 'Review arc' : 'Review chapter', () => openSuggestion(session, c.tier === 1 ? 'arc' : 'chapter')));
                controls.append(button('Review next chapter', () => chapter()));
                body.append(controls);
            }
        }
        if (item.reviewOnly) body.append(node('small', 'The Lorebook was read in parts. To edit an entry, open it and ask about it separately.'));
        if (item.reviewed) body.append(node('small', item.reviewed.book + ' · Reviewed all ' + item.reviewed.count + (item.reviewed.count === 1 ? ' entry' : ' entries')));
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
        if (item.findings) {
            const part = section(body, 'Specialist findings');
            part.append(node('small', item.findings.receipt.model || item.findings.receipt.requested), renderAnswer(item.findings));
        }
        if (item.dismissed) body.append(node('small', 'Dismissed'));
        if (item.applied) body.append(node('small', item.delegated ? 'Run approved · ' + item.delegated : 'Changes applied'));
        if (item === history.at(-1) && session.access !== 'ask' && item.proposal && !item.applied && !asking) body.append(proposalCard(session, item));
    }
    return lastQuestion;
}

function render(newReply = false) {
    const session = activeAssistant();
    if (session) session.access = agent.mode();
    agent?.sync();
    const index = current?.index;
    awareness?.update();
    for (const name of ['agents', 'rules']) {
        const panel = find('#damon-' + name);
        if (!drawer.hidden && !panel.hidden) renderManagement(session, name);
        else if (panel.hidden || !session?.assistant) panel.replaceChildren();
    }
    const log = find('#damon-log');
    const reading = newReply && log.scrollHeight - log.clientHeight - log.scrollTop > 2 ? log.scrollTop : undefined;
    log.replaceChildren();
    const lastQuestion = !host.hidden && assistant({ session, index }, log);
    assistantOptions(session);
    agent.listRoutines(find('#damon-routine-list'));
    personal.render();
    if (!drawer.hidden && !find('[data-settings=connections]').hidden) showSection('connections');
    find('#damon-progress')?.remove();
    find('#damon-resume')?.remove();
    if (asking) form.before(asking.panel);
    else if (assistantReady(session) && session.assistant.reading) form.before(resumePanel(session));
    form.hidden = !assistantReady(session);
    const hint = find('[data-damon-status]');
    hint.hidden = !form.hidden;
    hint.textContent = form.hidden ? log.textContent : '';
    const provider = find('[data-mw=assistant-model]');
    provider.hidden = form.hidden;
    provider.disabled = !!asking;
    const plan = !form.hidden && assistantPlan(session);
    provider.textContent = form.hidden ? '' : plan ? 'ChatGPT · ' + plan.name : modelName(assistantProfile(session));
    provider.title = plan ? ['Using ChatGPT plan', plan.name, reasoningLevels.get(plan.effort)].filter(Boolean).join(' · ') : 'Connections · ' + provider.textContent;
    const clear = find('#damon-clear');
    prompts?.refresh();
    // Let the footer settle first. For a long answer, show the question and
    // the beginning of the reply unless the reader scrolled up while waiting.
    if (reading !== undefined) log.scrollTop = reading;
    else if (newReply && lastQuestion && log.clientHeight) {
        const { top, bottom } = lastQuestion.getBoundingClientRect();
        log.scrollTop += Math.max(top - 8, bottom - log.clientHeight / 2) - log.getBoundingClientRect().top;
    } else log.scrollTop = log.scrollHeight;
    clear.hidden = form.hidden || !hasHistory(session);
    clear.disabled = !!asking || !!session?.applying;
    form.querySelector('button').disabled = !!asking || !!session?.savingDescriptions;
    renderMemory();
}

function renderMemory() {
    const session = current?.session;
    const index = current?.index;
    const activeTab = view === 'recall' ? 'library' : view;
    const search = find('[data-mw=recall]');
    search.hidden = activeTab !== 'library';
    search.setAttribute('aria-pressed', String(view === 'recall'));
    search.title = view === 'recall' ? 'Back to chapters' : 'Search history';
    for (const tab of root.querySelectorAll('.mw-pane > nav button')) {
        tab.setAttribute('aria-pressed', String(tab.dataset.mw === activeTab));
        tab.disabled = !index && tab.dataset.mw === 'flashbacks';
    }
    for (const el of root.querySelectorAll('[data-page]')) el.hidden = el.dataset.page !== view;
    tool.hidden = view !== 'story' && view !== 'recall';
    find('#mw-story-name').textContent = index?.label || 'Chapters';
    find('[data-mw=links]').hidden = !session;
    find('[data-mw=links]').disabled = !index;
    find('[data-mw=settings]').disabled = !index;
    find('#mw-status').textContent = index ? (recallScope(session).file ? index.links.length + ' linked' : 'Review links') : '';
    if (!visible() || root.classList.contains('mw-solo')) return;
    if (view === 'story' || view === 'recall') return;
    if (view === 'flashbacks') {
        if (index) showFlashbackPage();
        return;
    }
    body = pageFor(view);
    if (view === 'library') {
        if (current?.library === index && body.childElementCount) return;
        chapterView?.abort();
        if (!current) return;
        current.library = index;
        body.replaceChildren();
        return library(current);
    }
    if (!session || !index) body.replaceChildren();
    if (!session) return body.append(node('p', 'Open a character chat for chapter recall, or use the Story Memory tab.'));
    if (!index) return body.append(node('small', 'Reading chapters…'));
    inspector(current);
}

async function refreshIndex(owner) {
    const { session, controller } = owner;
    const index = await storyIndex(session, controller.signal);
    if (current !== owner) return;
    const firstLoad = !owner.index;
    owner.index = index;
    if (firstLoad) render();
    else renderMemory();
}

async function load() {
    current?.controller.abort();
    clearPages();
    view = 'library';
    const owner = current = { session: recallSession(), controller: new AbortController() };
    const group = getContext().groupId ? getCurrentChatId() : undefined;
    owner.frontend = { frontend: true, group, metadata: {}, signal: owner.controller.signal };
    if (owner.session) owner.session.signal = owner.controller.signal;
    asking = false;
    await Promise.all([loadAssistant(), owner.session && refreshIndex(owner)]);
}

async function loadAssistant() {
    const owner = current;
    const session = owner.damonSession = owner.session ?? owner.frontend;
    if (session.loading) return;
    session.loading = true;
    session.onAssistantConflict = () => {
        if (activeAssistant() !== session) return;
        damon.closeSettings();
        if (panel?.assistant) closeDetails();
        if (!asking) render();
    };
    session.assistant = null;
    render();
    try {
        await syncAssistant(session, 'load', {}, session.signal);
        if (activeAssistant() === session) personal.refresh();
    } finally {
        session.loading = false;
        if (activeAssistant() === session) render();
    }
}

async function refreshHistory() {
    const session = activeAssistant();
    if (busy() || !hasHistory(session) || host.hidden || document.hidden) return;
    if (await historyWasCleared(session) && activeAssistant() === session && !busy()) {
        await loadAssistant();
    }
}

function renderManagement(session, section) {
    const panel = find('#damon-' + section);
    if (!assistantReady(session) || busy()) return panel.replaceChildren(node('small', 'Waiting for the assistant…'));
    const stage = async (question, proposal) => {
        if (activeAssistant() !== session || busy() || session.access === 'ask') throw new Error('Switch to Review first.');
        checkAssistant(session);
        session.applying = true;
        try {
            const reply = { question, proposal, answer: 'Review the details below.', receipt: { provider: 'Local review' }, sources: [] };
            await syncAssistant(session, 'append', { reply }, session.signal);
        } finally {
            session.applying = false;
            if (activeAssistant() === session) render();
        }
        if (activeAssistant() === session) damon.open('history');
    };
    if (section === 'agents') showAgents(panel, session, () => selectedBook(session), stage);
    else showRules(panel, session, stage);
}

function resumePanel(session) {
    const { stamp, question, steps, total, access } = session.assistant.reading;
    const panel = node('div');
    panel.id = 'damon-resume';
    const count = Math.min(steps.length, total);
    const notes = section(panel, count + ' of ' + total + ' parts saved');
    const body = node('div');
    body.append(node('strong', question));
    for (const [index, step] of steps.slice(0, total).entries()) {
        body.append(node('small', [index + 1, step.source].filter(Boolean).join(' · ')), node('p', step.answer));
    }
    notes.append(body);
    const available = () => activeAssistant() === session && !busy() && session.assistant.reading?.stamp === stamp;
    const resume = button('Resume', async () => {
        if (!available()) return;
        const input = form.querySelector('textarea');
        if (input.value.trim() && input.value.trim() !== question) throw new Error('Save or clear your other draft before resuming.');
        if (session.access !== access) throw new Error('Switch to ' + access + ' mode to resume this review.');
        input.value = question;
        form.requestSubmit();
    }, true);
    const discard = button('Discard', async () => {
        if (!available() || !confirm('Discard the saved notes for this review? Your question and chat will stay intact.')) return;
        session.applying = true;
        try {
            await syncAssistant(session, 'discardRead', { finishedRead: stamp });
        } finally {
            session.applying = false;
            if (activeAssistant() === session) render();
        }
    });
    panel.append(resume, discard);
    return panel;
}

// Keep progress and Stop reachable even when the conversation is collapsed.
function assistantJob(initial) {
    const controller = new AbortController();
    const panel = node('div');
    panel.id = 'damon-progress';
    const status = node('span', initial);
    status.setAttribute('role', 'status');
    const source = node('small', '', 'damon-reading-source');
    const usage = node('small');
    const bar = node('progress');
    bar.setAttribute('aria-label', 'Reading progress');
    const stop = button('Stop', () => controller.abort());
    panel.append(status, stop, source, usage, bar);
    function progress(message, state) {
        if (message) {
            status.textContent = message;
            source.textContent = source.title = state?.source ?? '';
        }
        if (state?.total) {
            bar.max = state.total;
            bar.value = state.done;
        } else if (message) bar.removeAttribute('value');
        if (state?.requests === 1 && !state.tokens && !bar.hasAttribute('value')) status.textContent = 'Waiting for the reply…';
        if (state?.requests) usage.textContent = 'Request ' + state.requests + ' · ' + (state.estimated ? '≈' : '') +
            state.tokens.toLocaleString() + (state.limit ? ' / ' + state.limit.toLocaleString() : '') + ' tokens used';
    }
    return { controller, panel, progress };
}

async function decide(session, item, consent) {
    if (activeAssistant() !== session || busy() || session.access === 'ask' || session.assistant.thread.at(-1) !== item) return;
    checkAssistant(session);
    const change = item.proposal.change;
    const job = asking = assistantJob('Checking review…');
    const signal = AbortSignal.any([session.signal, job.controller.signal]);
    render();
    try {
        await syncAssistant(session, consent ? 'approve' : 'dismiss', { consent }, signal);
        if (consent && change.task) {
            await delegate(session, change, signal, job.progress, damon, awareness.snapshot());
        }
    } finally {
        if (asking === job) { asking = false; render(); }
    }
}

async function send(event, request, reminder) {
    event?.preventDefault();
    const input = form.querySelector('textarea');
    const question = request ?? input.value.trim();
    const session = activeAssistant();
    if (!question || busy() || !assistantReady(session)) return;
    if (!reminder && findRoutine(question) && !agent.context().target) {
        input.value = '';
        return agent.start(question);
    }
    const owner = current;
    const { index, controller } = owner;
    const options = workspaceOptions(awareness.snapshot(), question, agent.context());
    if (reminder?.kind === 'flash') options.reminderId = reminder.id;
    checkAssistant(session);
    prompts.cancel();
    const job = assistantJob('Asking ' + damon.name() + '…');
    const signal = AbortSignal.any([controller.signal, job.controller.signal]);
    const location = session.group || session.file || 'Home';
    session.outgoing = { question, location, signal, reminders: request && !reminder ? [] : prompts.capture(reminder) };
    asking = job;
    input.value = '';
    input.style.height = '';
    damon.show('history');
    render();
    try {
        await ask(session, question, index, options.book || selectedBook(session), signal, job.progress, damon, options);
        signal.throwIfAborted();
        agent.sent(question);
        const item = session.assistant.thread.at(-1);
        const patch = item?.proposal;
        const routine = patch?.widget || (patch?.changes && Object.keys(patch.changes).every(key => ['interval', 'creation'].includes(key))
            && patch.changes.creation !== 'auto' && patch.before.creation !== 'auto');
        if (session.access === 'act' && routine && /\b(set|turn|move|make|change|switch|remind|enable|disable|adjust|increase|reduce)\b/i.test(question)
            && !/\?|\b(?:never|not|don.t|without|only explain|why|how|should|if|review|suggest|would|could)\b/i.test(question)) {
            await applyProposal(session, item, damon);
        }
    } catch (error) {
        if (current === owner) agent.pause();
        if (session.outgoing && !request && current === owner && !input.value) input.value = question;
        throw error;
    } finally {
        const saved = !session.outgoing;
        delete session.outgoing;
        if (current === owner) {
            asking = false;
            render(saved);
            agent.advance(session.assistant.thread.at(-1));
        }
    }
}

function prepareReview(question, reminder) {
    if (busy() || !assistantReady(activeAssistant())) throw new Error('Wait for Damon to finish loading.');
    if (form.querySelector('textarea').value.trim()) throw new Error('Finish your current question first.');
    const prompt = reminder?.kind === 'flash' ? 'Check only this passage against the Flashback Lorebook?' : question;
    if (!confirm(prompt + '\n\nSend this request to ' + damon.name() + '? This may use model tokens.')) return false;
    agent.clear();
    if (visible()) close();
    if (host.hidden || host.querySelector('.widget').hidden) damon.open('history');
    return send(null, question, reminder);
}

function bind() {
    body = find('#mw-body');
    side = find('#mw-side');
    details = find('#mw-details');
    tool = find('#mw-tool');
    actions = find('#mw-actions');
    form = find('#mw-ask');
    personal = mountPersonal(find('#damon-personal'), find('#damon-memory'), activeAssistant);
    find('#damon-clear').onclick = () => clearConversation(activeAssistant()).catch(report);
    form.addEventListener('submit', event => send(event).catch(report));
    form.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.target.matches('textarea')) {
            event.preventDefault();
            form.requestSubmit();
        }
    });
    damon = mountDamon(host, drawer, () => {
        if (!current || (current.session ? !sameRecallSession(current.session) : !!recallSession())) void load().catch(report);
        else if (!asking && !activeAssistant()?.assistant) void loadAssistant().catch(report);
        else {
            render();
            void refreshHistory().catch(report);
        }
    }, showSection);
    window.addEventListener('pageshow', event => {
        if (event.persisted) void refreshHistory().catch(report);
    });
    document.addEventListener('visibilitychange', () => void refreshHistory().catch(report));
    find('[data-damon=history]').addEventListener('click', event => {
        if (event.currentTarget.getAttribute('aria-expanded') === 'false') void refreshHistory().catch(report);
    });
    prompts = suggestions(host, activeAssistant, busy, prepareReview, damon.name);
    observeSavedSummary((...args) => void prompts.summary(...args).catch(report));
    awareness = bindWorkspace(host, activeAssistant);
    agent = bindAgent(host, damon, { refresh: render, active: activeAssistant,
        busy, closePanel: () => { if (visible()) close(); return !visible(); } });
    root.addEventListener('click', handleClick);
    host.addEventListener('click', handleClick);
    function handleClick(event) {
        const target = event.target.closest('[data-mw]');
        if (!target) return;
        const action = target.dataset.mw;
        if (action === 'pin') target.setAttribute('aria-pressed', String(target.getAttribute('aria-pressed') !== 'true'));
        else if (action === 'close') close();
        else if (action === 'back') closeDetails();
        else if (action === 'recall' && view === 'recall') void navigate('library').catch(report);
        else if (action === 'settings' || action === 'links') settings(action);
        else if (action === 'assistant-model') damon.settings('connections');
        else void navigate(action).catch(report);
    }
    root.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (!side.hidden) closeDetails();
        else if (view === 'recall') {
            void navigate('library').catch(report);
            find('[data-mw=recall]').focus();
        } else close();
    });
}

async function mount() {
    if (!mounted) mounted = Promise.all(['workspace.html', 'damon.html', 'damon-settings.html'].map(async file => {
        const response = await fetch(new URL('./' + file, import.meta.url));
        if (!response.ok) throw new Error('Could not open Memory.');
        return response.text();
    })).then(([workspace, widget, settings]) => {
        drawer.innerHTML = settings;
        root.innerHTML = workspace;
        host.innerHTML = widget;
        bind();
    }).catch(error => { mounted = null; throw error; });
    await mounted;
}

async function toggle(preview = false) {
    if (visible() && !preview) return close();
    if (!await switchDrawer(root, openWorkspace)) return false;
    if (!current || current.session && !sameRecallSession(current.session) || !current.session && recallSession()) await load();
    else renderMemory();
    if (!visible()) return false;
    if (preview) await chapter();
    return true;
}

function reminder(session, options, total) {
    notice.hidden = !session;
    if (!session) return prompts?.notice('chapter', notice, null);
    const next = total < 70000 ? 70000 : total + 20000;
    async function dismiss(later) {
        checkSession(session);
        const config = session.metadata.chloMemory ??= {};
        if (later) config.snooze = next;
        else config.dismissed = true;
        notice.hidden = true;
        prompts?.notice('chapter', notice, null);
        await saveChatConditional(() => sameRecallSession(session));
    }
    prompts?.notice('chapter', notice, { metadata: session.metadata, id: String(options.snooze || options.threshold),
        text: 'We’re at ' + total.toLocaleString('en-US') + ' story tokens. Start a new chapter?',
        label: 'Next chapter', action: () => toggle(true),
        later: { label: 'At ' + next.toLocaleString('en-US'), action: () => dismiss(true) } });
    const close = button('×', () => dismiss(false));
    close.setAttribute('aria-label', 'Dismiss chapter reminder');
    const info = node('span');
    info.append(node('strong', total.toLocaleString('en-US') + ' story tokens'), node('small', 'Ready for another chapter?'));
    notice.replaceChildren(icon('book-open'), info,
        button('Remind me later', () => dismiss(true)), button('Start next chapter →', () => toggle(true), true), close);
}

export function openDamon() {
    return mount().then(() => damon.open('history')).catch(report);
}

export function initWorkspace() {
    root = document.getElementById('chlo-workspace');
    host = document.getElementById('chlo-damon');
    drawer = document.getElementById('damon-settings');
    registerDrawer(root, { mount, close });
    registerDrawer(drawer, { mount, close: () => damon.closeSettings() });
    eventSource.once(event_types.APP_READY, () => {
        void mount().then(() => damon.restore()).catch(report);
    });
    notice = document.getElementById('chlo-chapter-notice');
    function displayNotice(ready, item) {
        ready.hidden = !item;
        ready.replaceChildren();
        if (!item) return;
        const info = node('span');
        info.append(node('strong', item.title ?? item.level + ' ready to create'), node('small', item.sources));
        const review = () => item.review(async mount => {
            if (!visible() && !await toggle()) return;
            view = 'library';
            render();
            await openTool('Story Memory', mount);
        });
        ready.replaceChildren(icon('book-open'), info, button('Later', item.later), button('Review', review, true));
        return review;
    }
    observeSummary(item => {
        const element = document.getElementById('chlo-summary-notice');
        const review = displayNotice(element, item);
        prompts?.notice('summary', element, item && !item.warning && { metadata: item.metadata,
            id: item.range.start + '-' + item.range.end,
            text: 'We have ' + item.count + ' unsummarized story messages. Summarize them?',
            label: 'Review range', action: review });
    });
    observeConsolidation(item => displayNotice(document.getElementById('chlo-consolidation-notice'), item));
    for (const file of ['./style.css', './damon.css']) {
        const css = node('link');
        css.rel = 'stylesheet';
        css.href = new URL(file, import.meta.url).href;
        document.head.append(css);
    }
    document.addEventListener('click', event => {
        if (event.target.closest('#chlo-damon-button > button')) {
            if (drawer.hidden) void switchDrawer(drawer, () => damon.openSettings()).catch(report);
            else damon.closeSettings();
        } else if (event.target.closest('#chlo-memory-button > button')) {
            void toggle().catch(report);
        }
    });
    document.addEventListener('pointerdown', event => {
        if (event.target.closest('#chlo-workspace,#chlo-damon,#damon-settings,.chlo-story-notice,.popup')) return;
        if (event.target.closest('#rn-shell,#chlo-memory-button,#chlo-damon-button,.drawer-toggle,.drawer-opener,#extensionTopBarChatManager')) return;
        damon?.closeSettings();
        if (!visible()) return;
        if (find('#mw-side [data-mw=pin][aria-pressed=true]')) return;
        if (!side.hidden) closeDetails();
        if (!find('[data-mw=pin][aria-pressed=true]')) close();
    });
    refreshNotice = observeChapter(reminder);
    eventSource.on(event_types.CHAT_CHANGED, () => {
        damon?.fit();
        current?.controller.abort();
        agent?.clear();
        chapterView?.abort();
        current = null;
        if (mounted && side) { closeDetails(); clearPages(); connectionView?.abort(); }
        view = 'library';
        if (visible() || !host.hidden || !drawer.hidden) void load().catch(report);
        document.getElementById('mw-from')?.remove();
        const ref = chat[0]?.extra?.chloContinuation;
        if (ref) {
            const link = button('Continued from ' + chatLabel(ref.file), async () => {
                if (!visible() && !await toggle()) return;
                view = 'library';
                render();
            });
            link.id = 'mw-from';
            document.querySelector('#chat')?.prepend(link);
        }
    });
    eventSource.on(event_types.GENERATION_ENDED, () => {
        panel?.refresh?.();
        pages.get('flashbacks')?.refresh?.();
        if (visible() && view === 'inspector') renderMemory();
    });
}

async function guideSetting(session, key) {
    await openSuggestion(session, key === 'appearance' ? 'interface' : 'lorebooks');
    if (key === 'injection') {
        if (!document.querySelector('#chlo-lore-editor-form input[name=depth]') && selectedBook(session)) {
            await openWorldInfoEditor(selectedBook(session));
        }
        document.querySelector('#chlo-lore-entries-tab')?.click();
        if (!document.querySelector('#chlo-lore-editor-form input[name=depth]')) document.querySelector('#chlo-lore-entries .chlo-lore-entry-button')?.click();
    } else if (key !== 'appearance') document.querySelector('#chlo-lore-settings-tab')?.click();
    for (let attempt = 0; attempt < 30; attempt++) {
        checkAssistant(session);
        if (key === 'injection') document.querySelector('[aria-controls=chlo-lore-editor-activation]')?.click();
        const selector = { scan: '#world_info_depth', budget: '#world_info_budget', appearance: '#themes',
            injection: '#chlo-lore-editor-form input[name=depth], #chlo-lore-entries .chlo-lore-entry-row:has([aria-expanded=true]) input[name=depth]' }[key];
        const field = [...document.querySelectorAll(selector)].find(el => el.checkVisibility({ visibilityProperty: true }));
        if (field) {
            field.scrollIntoView({ block: 'center' });
            const focus = field.disabled ? field.closest('.chlo-lore-entry-row, .chlo-lore-placement')?.querySelector('[name=position]') : field;
            focus?.focus({ preventScroll: true });
            field.animate([{ outline: '3px solid var(--customThemeColor, currentColor)' }, { outline: '3px solid transparent' }], 3500);
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 70));
    }
    throw new Error('Open an entry or the corresponding settings tab and try again.');
}
