import { chat, eventSource, event_types, getThumbnailUrl, openCharacterChat, saveChatConditional } from '../../../script.js';
import { user_avatar } from '../../personas.js';
import { getTokenCountAsync } from '../../tokenizers.js';
import { lastStoryTurn, sourceDigest } from '../../../shared/story-memory.js';
import { memoryReceipt, queueRecall, recallRequest, recallScope, recallSession, sameRecallSession } from '../recall/generation.js';
import { trackerStory } from '../story-tracker/chronicle.js';
import { observeConsolidation, observeSummary, openAssistantSummary, openMemory } from '../memory-books/index.js';
import { chatLabel, checkSession, nextChapter, observeChapter, preferences, saveStory, storyIndex } from './story.js';
import { settingLabels } from './assistant-settings.js';
import { ask, applyProposal, chapterTurns } from './assistant.js';
import { mountDamon, widgetLabels } from './damon.js';
import { renderAnswer } from './answer.js';
import { syncAssistant } from './assistant-state.js';
import { sourceKey, sourceTitle } from './retrieval.js';
import { showAssistantModel } from './chatgpt.js';
import { showChapterIndex } from './chapter-index.js';
import { showFlashbacks } from './flashback-panel.js';
import { bookChoices, showSettings } from './settings.js';
import { openWorldInfoEditor } from '../../world-info.js';
import { assistantPlan, planFromProfile } from './plan.js';
import { modelName, summaryModelName } from './connection.js';
import { button, field, icon, node, report, row, section } from './controls.js';

let root, body, side, details, actions, tool, form, notice, refreshNotice;
import { bindAgent, diff, toolCard } from './agent-ui.js';
import { findRoutine } from './agent.js';

let host, damon, agent;
let current, view = 'library', panel, mounted, asking, chapterView;
const find = selector => root.querySelector(selector) ?? host.querySelector(selector);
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
    if (root.classList.contains('mw-solo')) {
        root.classList.remove('mw-solo', 'open');
        root.hidden = true;
        setExpanded(false);
    }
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
    if (!visible()) {
        root.hidden = false;
        root.classList.add('open', 'mw-solo');
        setExpanded(true);
    }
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

const toolLabels = {
    summary: 'Story Memory', arc: 'Create arc', chapter: 'Create chapter summary', flashbacks: 'Flashbacks',
    links: 'Linked chapters', memory: 'Memory settings', recall: 'Recall', storylines: 'Storylines', inspector: 'Inspector',
    lorebooks: 'Lorebooks', interface: 'Interface settings', tracker: 'Story Tracker', appearance: 'Customize widget', model: 'Assistant model',
};

async function openSuggestion(session, toolName) {
    checkSession(session);
    switch (toolName) {
        case 'appearance': return damon.show('style');
        case 'model': return find('[data-mw=assistant-model]').click();
        case 'summary':
        case 'arc':
        case 'chapter': return openTool('Story Memory', mount => openMemory(mount, ['summary', 'arc', 'chapter'].indexOf(toolName)));
        case 'flashbacks':
        case 'links':
        case 'memory': return settings(toolName);
        case 'recall': return openTool('Recall', (await import('../recall/index.js')).openRecall);
        case 'storylines': return storylines(session);
        case 'inspector':
            view = 'inspector';
            return toggle();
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
            if (sameRecallSession(session)) {
                if (panel?.assistant) closeDetails();
                refreshNotice();
                render();
            }
        } finally {
            session.applying = false;
            agent.sync();
            if (current?.session === session) form.querySelector('button').disabled = !!asking || !!session.savingDescriptions;
        }
    };
    if (proposal.tool) {
        toolCard(card, proposal, { apply, session, read: chapterTurns, signal: current.controller.signal, controls: agent, guide: key => guideSetting(session, key) });
    } else if (proposal.widget) {
        card.append(node('strong', 'Review widget changes'));
        for (const [key, value] of Object.entries(proposal.widget)) {
            card.append(node('p', widgetLabels[key] + ' · ' + proposal.before[key] + ' → ' + value));
        }
        card.append(node('small', 'Applies in this browser across chats.'), button('Apply to widget', apply, true));
    } else if (proposal.contextTokens !== undefined) {
        card.append(node('strong', 'Assistant context in this chat'),
            node('p', (proposal.previousLimit || 'Auto') + ' → ' + (proposal.contextTokens || 'Auto')),
            node('small', 'A larger limit may send more story text to the Assistant model.'),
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
        card.append(list, node('small', 'References apply to this chat. Lorebook changes affect every chat using those books.'));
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
        card.append(button(toolLabels[proposal.open], () => openSuggestion(session, proposal.open)));
    } else if (proposal.changes) {
        card.append(node('strong', 'Review settings for this chat'));
        for (const [key, value] of Object.entries(proposal.changes)) {
            const show = v => key.endsWith('Route') ? v == null ? 'Inherit' : modelName(v) : String(v ?? '') || 'None';
            card.append(node('p', settingLabels[key] + ' · ' + show(proposal.before[key]) + ' → ' + show(value)));
            if (key === 'assistantRoute' && session.assistant.plan) card.append(node('small', 'The active ChatGPT plan still takes priority.'));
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
            if (!show('Review edit')) return;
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

function replyHeader(receipt) {
    const header = node('div', '', 'mw-byline');
    const provider = receipt?.provider === 'openrouter' ? 'OpenRouter' : receipt?.provider;
    const label = receipt?.model || (receipt?.requested && 'Requested ' + receipt.requested);
    const origin = [provider, label].filter(Boolean).join(' · ');
    header.append(node('strong', '✧  ' + damon.name(), 'mw-accent'), node('small', origin || 'Model not recorded'));
    return header;
}

function descriptionSwitch(session, body) {
    const descriptions = field(body, 'Include character and persona descriptions', 'checkbox', session.assistant.includeDescriptions !== false);
    descriptions.title = 'Share the two active descriptions with the Assistant model for questions in this chat.';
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
            if (current?.session === session) {
                form.querySelector('button').disabled = !!asking;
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

function contextControl(session, options) {
    const limit = field(options, 'Assistant context in tokens', 'number', session.assistant.contextTokens || 0, [0, 128000]);
    const hint = node('small', 'Auto is 0. Choose 4,096–128,000 for this chat. This includes instructions and room for a reply. Your roleplay context stays unchanged.');
    const save = button('Save context', async () => {
        const contextTokens = limit.valueAsNumber;
        if (!limit.reportValidity()) return;
        if (contextTokens && contextTokens < 4096) throw new Error('Use 0 for automatic sizing or at least 4,096 tokens.');
        if (asking || session.savingDescriptions || session.applying) return;
        session.savingDescriptions = true;
        form.querySelector('button').disabled = true;
        try {
            await syncAssistant(session, 'context', { contextTokens });
            save.textContent = 'Context saved';
        } finally {
            session.savingDescriptions = false;
            if (current?.session === session) form.querySelector('button').disabled = !!asking;
        }
    });
    save.disabled = limit.disabled = !!asking;
    limit.oninput = () => { save.textContent = 'Save context'; };
    options.append(hint, save);
}

function assistant({ session, index }, body, options) {
    if (!session) return body.append(node('p', 'Open a character chat to talk to ' + damon.name() + '.'));
    if (!index) return body.append(node('small', 'Reading chapters…'));
    if (!session.assistant) return body.append(node('small', 'Could not load the Assistant. Reopen Memory to try again.'));
    const history = session.assistant.thread;
    session.access = agent.mode();
    agent.options(options, session);
    if (!history.length) {
        body.append(node('h4', 'Ask about your story'), node('p', 'Find an earlier scene, check continuity, draft a reply or organize your Lorebooks.'));
        if (!recallScope(session).file) body.append(row('Set up linked chapters', 'link', () => settings('links')));
    }
    const book = field(options, 'Assistant Lorebook', 'select', current.book ?? preferences(session).book, bookChoices());
    book.onchange = () => { current.book = book.value; };
    options.append(node('small', 'For cleanup requests the Assistant sees titles and IDs from this book, the summary destination, chat and character books, and books you name.'));
    options.append(node('small', 'A full Lorebook review sends every entry in the selected book to your Assistant model. It only suggests changes.'));
    contextControl(session, options);
    descriptionSwitch(session, options);
    options.append(node('small', 'Recaps and comparisons send full chapters or the requested message range to the Assistant model. Long reads may use several requests.'),
        row('Story Memory', 'book', () => openTool('Story Memory', openMemory)),
        row('Flashbacks', 'clock-rotate-left', () => settings('flashbacks')),
        row('Memory settings', 'gear', () => settings()));
    for (const item of history) {
        body.append(node('div', item.question, 'mw-me'), replyHeader(item.receipt), renderAnswer(item));
        if (item.guide && item === history.at(-1)) body.append(button('Show me where', () => guideSetting(session, item.guide)));
        if (item.issues?.length) {
            const list = section(body, 'Suggested fixes · ' + item.issues.length);
            for (const [i, issue] of item.issues.entries()) {
                list.append(node('p', (i + 1) + '. ' + issue.title));
                if (issue.settings && item === history.at(-1) && session.access !== 'ask') list.append(button('Review fix ' + (i + 1), () => agent.fill('Fix issue ' + (i + 1))));
            }
        }
        if (item.citations?.length) {
            const links = node('div', '', 'damon-cites');
            for (const range of item.citations) links.append(button(chatLabel(range.file) + ' · #' + range.start, () => originalScene(session, { range }, true)));
            body.append(links);
        }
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
        if (item.applied) body.append(node('small', 'Changes applied'));
        if (item === history.at(-1) && session.access !== 'ask' && item.proposal && !item.applied && !asking) body.append(proposalCard(session, item));
    }
    if (history.length && !asking) options.append(button('Clear conversation', async () => {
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
    agent?.sync();
    const session = current?.session;
    const index = current?.index;
    body.replaceChildren();
    for (const tab of root.querySelectorAll('.mw-pane > nav button')) tab.setAttribute('aria-pressed', String(tab.dataset.mw === view));
    const log = find('#damon-log');
    const options = find('#damon-options');
    log.replaceChildren();
    options.replaceChildren();
    if (!host.hidden) assistant(current, log, options);
    form.hidden = !index || !session?.assistant;
    const hint = find('[data-damon-status]');
    hint.hidden = !form.hidden;
    hint.textContent = form.hidden ? log.textContent : '';
    const provider = find('[data-mw=assistant-model]');
    provider.hidden = form.hidden;
    provider.disabled = !!asking;
    const plan = !form.hidden && assistantPlan(session);
    provider.textContent = plan ? 'ChatGPT · ' + plan.name : 'Assistant model';
    provider.title = plan ? 'Using ChatGPT plan · ' + plan.name : 'Choose the model for Ask Memory';
    find('.tasks').hidden = form.hidden;
    form.querySelector('button').disabled = !!asking || !!session?.savingDescriptions;
    find('#mw-story-name').textContent = index?.label || 'Chapters';
    find('[data-mw=links]').hidden = !session;
    find('[data-mw=links]').disabled = !index;
    find('[data-mw=settings]').disabled = !index;
    find('#mw-status').textContent = index ? (recallScope(session).file ? index.links.length + ' linked' : 'Review links') : '';
    if (!visible() || root.classList.contains('mw-solo')) return;
    if (view === 'library') return library(current);
    if (!session) return body.append(node('p', 'Open a character chat for chapter recall, or go to Library for Story Memory.'));
    if (!index) return body.append(node('small', 'Reading chapters…'));
    inspector(current);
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
    if (!question || asking || !current?.index || !current.session?.assistant || current.session.savingDescriptions || current.session.applying) return;
    if (findRoutine(question) && !agent.context().target) {
        input.value = '';
        return agent.start(question);
    }
    const owner = current;
    const { session, index, controller } = owner;
    checkSession(session);
    const job = { controller: new AbortController(), status: node('span', 'Checking story sources…') };
    job.status.setAttribute('role', 'status');
    asking = job;
    input.value = '';
    input.style.height = '';
    damon.show('history');
    render();
    try {
        const signal = AbortSignal.any([controller.signal, job.controller.signal]);
        await ask(session, question, index, owner.book ?? preferences(session).book, signal, text => { job.status.textContent = text; }, damon, agent.context());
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
        if (current === owner && !input.value) input.value = question;
        throw error;
    } finally {
        if (current === owner) {
            asking = false;
            render();
            agent.advance(session.assistant.thread.at(-1));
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
    damon = mountDamon(host, () => {
        if (!current || !sameRecallSession(current.session) || !asking && !current.session?.assistant) void load().catch(report);
        else render();
    });
    agent = bindAgent(host, damon, { refresh: render, active: () => current?.session,
        busy: () => !!asking || !!current?.session?.applying, closePanel: () => { if (visible()) close(); return !visible(); } });
    root.addEventListener('click', handleClick);
    host.addEventListener('click', handleClick);
    function handleClick(event) {
        const target = event.target.closest('[data-mw]');
        if (!target) return;
        const action = target.dataset.mw;
        if (action === 'assistant') {
            close();
            if (!visible()) damon.open('history');
        } else if (action === 'pin') target.setAttribute('aria-pressed', String(target.getAttribute('aria-pressed') !== 'true'));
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
    }
    root.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (!side.hidden) closeDetails();
        else close();
    });
}

async function mount() {
    if (!mounted) mounted = Promise.all(['workspace.html', 'damon.html'].map(async file => {
        const response = await fetch(new URL('./' + file, import.meta.url));
        if (!response.ok) throw new Error('Could not open Memory.');
        return response.text();
    })).then(([workspace, widget]) => {
        root.innerHTML = workspace;
        host.innerHTML = widget;
        bind();
    }).catch(error => { mounted = null; throw error; });
    await mounted;
}

async function toggle(preview = false) {
    await mount();
    if (visible() && !preview) return close();
    root.hidden = false;
    root.classList.add('open');
    setExpanded(true);
    if ((!asking && host.hidden) || !sameRecallSession(current?.session)) await load();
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
    host = document.getElementById('chlo-damon');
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
    for (const file of ['./style.css', './damon.css']) {
        const css = node('link');
        css.rel = 'stylesheet';
        css.href = new URL(file, import.meta.url).href;
        document.head.append(css);
    }
    document.addEventListener('click', event => {
        if (event.target.closest('#chlo-damon-button > button')) {
            if (extensions()) document.getElementById('chlo-extensions-close').click();
            void mount().then(() => {
                if (visible()) {
                    close();
                    if (!visible()) damon.open();
                } else damon.toggle();
            }).catch(report);
        } else if (event.target.closest('#chlo-memory-button > button')) {
            if (extensions()) document.getElementById('chlo-extensions-close').click();
            void toggle().catch(report);
        } else if (visible() && event.target.closest('.drawer-toggle:not([aria-controls="rm_extensions_block"]), .chlo-extension-row, #chlo-extensions-manage')) {
            close();
        }
    });
    document.addEventListener('pointerdown', event => {
        if (!visible() || event.target.closest('#chlo-workspace,#chlo-damon,#chlo-damon-button,.chlo-story-notice,#rm_extensions_block,#rn-shell,#chlo-memory-button,.popup,.drawer-toggle')) return;
        if (find('#mw-side [data-mw=pin][aria-pressed=true]')) return;
        if (!side.hidden) closeDetails();
        if (!find('[data-mw=pin][aria-pressed=true]')) close();
    });
    refreshNotice = observeChapter(reminder);
    eventSource.on(event_types.CHAT_CHANGED, () => {
        current?.controller.abort();
        agent?.clear();
        chapterView?.abort();
        current = null;
        if (mounted && side) closeDetails();
        view = 'library';
        if (mounted && form) form.reset();
        if (visible() || !host.hidden) void load().catch(report);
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

async function guideSetting(session, key) {
    await openSuggestion(session, key === 'appearance' ? 'interface' : 'lorebooks');
    if (key === 'injection') {
        if (!document.querySelector('#chlo-lore-editor-form input[name=depth]') && (current.book || preferences(session).book)) {
            await openWorldInfoEditor(current.book || preferences(session).book);
        }
        document.querySelector('#chlo-lore-entries-tab')?.click();
        if (!document.querySelector('#chlo-lore-editor-form input[name=depth]')) document.querySelector('#chlo-lore-entries .chlo-lore-entry-button')?.click();
    } else if (key !== 'appearance') document.querySelector('#chlo-lore-settings-tab')?.click();
    for (let attempt = 0; attempt < 30; attempt++) {
        checkSession(session);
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
