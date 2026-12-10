import { chat, chat_metadata, eventSource, event_types, getCurrentChatId, getRequestHeaders, isGenerating, saveSettingsDebounced, updateMessageElement, withChatSave } from '../../../script.js';
import { extension_settings, getContext } from '../../extensions.js';
import { ConnectionManagerRequestService } from '../../extensions/shared.js';
import { applyTextEdits, CHAT_EDIT_REVISION, editedTurn, getEditTurnRole, isEditableTurn, matchesEditSource } from '../../../shared/chat-edit-patches.js';
import { showExtensionTool } from '../extensions/drawer.js';
import { makeEditingRequest, reviewEditBatch } from './agent.js';
import { approvedChanges, EditBatchResponseError, editBatchInput, exactSelection, parseMessageNumbers, planReview } from './plan.js';

const pageSize = 24;
const parallelBatches = 2;
let drawer, mounting, session, review;
let shown = pageSize;
const part = name => drawer.querySelector('[data-part="' + name + '"]');
const field = name => drawer.querySelector('[name="' + name + '"]');
const button = name => drawer.querySelector('[data-action="' + name + '"]');

function activeSession() {
    const context = getContext();
    const avatar = context.characters[context.characterId]?.avatar;
    const chatId = getCurrentChatId();
    return avatar && chatId && !context.groupId ? { avatar, file: String(chatId) + '.jsonl', metadata: chat_metadata } : null;
}

function ownsSession(expected) {
    const current = activeSession();
    return !!expected && current?.avatar === expected.avatar && current.file === expected.file
        && (current.metadata === expected.metadata || current.metadata.integrity === expected.metadata.integrity && !!expected.metadata.integrity);
}

function status(message = '') {
    part('status').textContent = message;
}

function create(tag, text, cls) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (cls) element.className = cls;
    return element;
}

function connectionOptions() {
    const available = !extension_settings.disabledExtensions?.includes('connection-manager');
    const profiles = available ? extension_settings.connectionManager?.profiles?.filter(profile => ConnectionManagerRequestService.isProfileSupported(profile)) ?? [] : [];
    field('connection').replaceChildren(new Option('Use current chat connection', ''), ...profiles.map(profile => new Option(profile.name, profile.id)));
    field('connection').value = profiles.some(profile => profile.id === extension_settings.chloChatEditor?.connection) ? extension_settings.chloChatEditor.connection : '';
}

function saveEditorSettings(values) {
    extension_settings.chloChatEditor = { ...extension_settings.chloChatEditor, ...values };
    saveSettingsDebounced();
}

function updateScope() {
    const scope = field('scope').value;
    part('messages').hidden = scope !== 'messages';
    part('passage').hidden = scope !== 'passage';
    part('all').hidden = scope !== 'chat';
    if (scope === 'passage') updateSelectionHint();
    if (scope === 'chat') updateChatScopeHint();
}

function chatReviewIndices(turns, by) {
    return turns.flatMap((turn, index) => {
        const role = getEditTurnRole(turn);
        return role && (by === 'all' || by === role) ? [index] : [];
    });
}

function updateChatScopeHint() {
    const by = field('speaker').value;
    const indices = chatReviewIndices(chat, by);
    const { length } = indices;
    const label = by === 'character' ? (length === 1 ? 'character reply' : 'character replies')
        : (length === 1 ? 'message' : 'messages');
    const hidden = indices.filter(index => chat[index].is_system).length;
    part('chat-scope').textContent = length + ' ' + label + ' selected'
        + (hidden ? ' (' + hidden + ' hidden from normal replies)' : '') + '.';
}

function loadPassage(selection = null) {
    const source = field('source');
    const turn = chat[field('message').valueAsNumber];
    source.value = isEditableTurn(turn) ? turn.mes : '';
    if (selection) {
        const original = turn.mes;
        const before = original.slice(0, selection.start).replace(/\r\n?/g, '\n').length;
        const through = original.slice(0, selection.end).replace(/\r\n?/g, '\n').length;
        source.setSelectionRange(before, through);
    } else {
        source.setSelectionRange(0, 0);
    }
    updateSelectionHint();
}

function updateSelectionHint() {
    const source = field('source');
    const length = source.selectionEnd - source.selectionStart;
    part('selection').textContent = length
        ? length + ' characters highlighted. The rest of the message is context.'
        : 'Highlight the exact text to edit in the original message above.';
}

// Textareas normalize CRLF to LF. Translate the selection back to positions
// in the saved message so a Windows-authored passage still targets exact text.
function originalOffset(text, position) {
    let index = 0;
    for (let count = 0; count < position && index < text.length; count++, index++) {
        if (text[index] === '\r' && text[index + 1] === '\n') index++;
    }
    return index;
}

function reviewScope(turns) {
    const scope = field('scope').value;
    if (scope === 'passage') {
        const index = field('message').valueAsNumber;
        const text = turns[index]?.mes;
        const source = field('source');
        if (typeof text !== 'string' || source.value !== text.replace(/\r\n?/g, '\n')) {
            throw new Error('The message changed. Select the passage again.');
        }
        const start = originalOffset(text, source.selectionStart);
        const end = originalOffset(text, source.selectionEnd);
        if (start >= end || !text.slice(start, end).trim()) throw new Error('Highlight the text you want to edit.');
        return { indices: [index], selection: { index, start, end } };
    }
    if (scope === 'messages') return { indices: parseMessageNumbers(field('numbers').value, turns.length) };
    return { indices: chatReviewIndices(turns, field('speaker').value) };
}

function snapshotTurns() {
    // Capture only prose and identity; reasoning, attachments, and swipe
    // alternatives never go to the editing connection.
    return chat.map(turn => {
        const role = getEditTurnRole(turn);
        return role ? {
            mes: turn.mes, name: turn.name, send_date: turn.send_date, is_system: turn.is_system,
            swipe_id: turn.swipe_id, role,
        } : null;
    });
}

function drawSelection() {
    const size = review?.checked.size ?? 0;
    part('selected').textContent = size + ' of ' + (review?.edits.length ?? 0) + ' changes selected';
    button('save').disabled = !!review?.saving || size === 0;
    button('all').disabled = !!review?.saving || size === review?.edits.length;
    button('none').disabled = !!review?.saving || size === 0;
}

function drawEdits() {
    const list = part('edits');
    const rows = review.edits.slice(0, shown).map((edit, index) => {
        const source = review.sources.get(edit.index).text;
        const end = edit.start + edit.before.length;
        const item = create('li');
        const label = create('label');
        const check = create('input');
        check.type = 'checkbox';
        check.checked = review.checked.has(edit);
        check.disabled = !!review.saving;
        check.dataset.editIndex = String(index);
        label.append(check, create('span', '#' + edit.index + (edit.speaker ? ' · ' + edit.speaker : '')));
        const line = create('p');
        const before = create('del', edit.before);
        before.setAttribute('aria-label', 'Original: ' + edit.before);
        const after = create('ins', edit.after || '(remove)');
        after.setAttribute('aria-label', edit.after ? 'Replacement: ' + edit.after : 'Remove these words');
        const lead = (edit.start > 45 ? '…' : '') + source.slice(Math.max(0, edit.start - 45), edit.start);
        const trail = source.slice(end, end + 45) + (end + 45 < source.length ? '…' : '');
        line.append(create('span', lead, 'chlo-chat-edit-context'), before, document.createTextNode(' '), after,
            create('span', trail, 'chlo-chat-edit-context'));
        item.append(label, line);
        return item;
    });
    list.replaceChildren(...rows);
    button('more').hidden = shown >= review.edits.length;
    drawSelection();
}

function drawReview() {
    part('setup').hidden = !!review || !session;
    part('review').hidden = !review || !!review.saved;
    part('save').hidden = !review || !!review.saved || !!review.controller || !review.edits.length;
    if (!review || review.saved) return;

    part('progress').hidden = !review.controller;
    const finished = updateReviewProgress(review);
    const issue = reviewIssue(review);
    part('next').hidden = !!review.controller;
    button('resume').hidden = finished === review.batches.length || (!!issue && issue.issue.reason !== 'request');
    button('resume').disabled = !!review.saving;
    button('skip').hidden = !issue;
    button('skip').disabled = !!review.saving;
    button('restart').disabled = !!review.saving;
    const seeResults = !review.controller;
    part('changes').hidden = !seeResults || !review.edits.length;
    part('uncertain').hidden = !seeResults || !review.uncertain.length;
    if (seeResults) {
        part('notes').replaceChildren(...review.uncertain.map(note => create('li', '#' + note.index + ' · ' + note.reason)));
        drawEdits();
    }
}

function makeBatch(targets) {
    return { targets, result: null, issue: null, retryFormat: false, skipped: false };
}

function reviewIssue(job) {
    return job.batches.find(batch => batch.issue && batch.issue.reason !== 'request')
        ?? job.batches.find(batch => batch.issue);
}

function updateReviewProgress(job) {
    const finished = job.batches.reduce((count, batch) => count + Number(!!batch.result), 0);
    const progress = part('progress').querySelector('progress');
    progress.max = job.batches.length;
    progress.value = finished;
    return finished;
}

function collectReviewResults(job) {
    // The plan stays in chat order even when the requests finish out of order.
    const results = job.batches.flatMap(batch => batch.result ? [batch.result] : []);
    job.edits = results.flatMap(result => result.edits);
    job.uncertain = results.flatMap(result => result.uncertain);
    job.rejected = results.reduce((count, result) => count + result.rejected, 0);
}

function reviewStatus(job) {
    const total = job.batches.length;
    const skipped = job.batches.filter(batch => batch.skipped).length;
    const reviewed = job.batches.filter(batch => batch.result && !batch.skipped).length;
    const pending = total - reviewed - skipped;
    const partial = pending || skipped;
    const summary = job.edits.length
        ? job.edits.length + (job.edits.length === 1 ? ' suggested change.' : ' suggested changes.')
        : job.rejected ? 'No usable changes found.'
            : reviewed ? (partial ? 'No changes suggested in the completed batches.' : 'No changes suggested.') : '';
    const batchLabel = total === 1 ? ' batch' : ' batches';
    const selection = job.sources.size === 1
        ? (job.scope === 'passage' ? 'the highlighted text of message #' : 'message #') + job.sources.keys().next().value
        : job.sources.size + ' messages';
    const coverage = partial ? 'Reviewed ' + reviewed + ' of ' + total + batchLabel + '.'
        : 'Reviewed ' + selection + ' in ' + total + batchLabel + '.';
    status([
        job.error || reviewIssue(job)?.issue.message || (pending ? 'Review paused.' : ''),
        summary,
        job.rejected ? job.rejected + ' could not be matched exactly and were left out.' : '',
        coverage,
        skipped ? skipped + (skipped === 1 ? ' batch skipped.' : ' batches skipped.') : '',
        job.uncertain.length ? 'See “Needs your judgment” for lines the editor left alone.' : '',
    ].filter(Boolean).join(' '));
}

function retryBatchResponse(job, batch, error) {
    if (error.reason === 'declined') {
        batch.issue = { reason: error.reason, message: 'The editing connection declined this batch. Skip it to continue.' };
        return '';
    }

    const { targets } = batch;
    const format = error.reason === 'format';
    if (targets.length > 1) {
        const middle = Math.ceil(targets.length / 2);
        job.batches.splice(job.batches.indexOf(batch), 1, makeBatch(targets.slice(0, middle)), makeBatch(targets.slice(middle)));
        return format ? 'The model’s answer couldn’t be read. Trying a smaller batch.'
            : 'The model stopped early. Trying a smaller batch.';
    }
    if (format && !batch.retryFormat) {
        batch.retryFormat = true;
        return 'Asking the model for a readable list of changes.';
    }
    const problem = format ? 'The model didn’t give usable changes for message #'
        : 'The model ran out of room on message #';
    const alternative = format ? 'another editing connection' : 'a smaller selection or a higher Max Response Length';
    batch.issue = { reason: error.reason,
        message: problem + targets[0].index + '. Skip this batch to continue, or start a new review with ' + alternative + '.' };
    return '';
}

async function runReview() {
    const job = review;
    const owner = session;
    if (!job || job.controller || job.saving || job.saved || !drawer.open || !ownsSession(owner)) return;
    const issue = reviewIssue(job);
    if (issue && issue.issue.reason !== 'request') return;
    if (isGenerating()) {
        status('Wait for the current reply to finish before running the editor.');
        return;
    }
    for (const batch of job.batches) if (batch.issue?.reason === 'request') batch.issue = null;
    const controller = job.controller = new AbortController();
    const { signal } = controller;
    const isActive = () => !signal.aborted && job === review && drawer.open && ownsSession(owner);
    const requests = new Map();
    let retryMessage = '';
    job.error = '';
    drawReview();

    async function reviewBatch(batch) {
        const { targets, retryFormat } = batch;
        try {
            const result = await reviewEditBatch(job.connection, editBatchInput(job.turns, targets, job.instruction), targets, signal, retryFormat);
            if (isActive()) batch.result = result;
        } catch (error) {
            if (!isActive()) return;
            if (error instanceof EditBatchResponseError) {
                retryMessage = retryBatchResponse(job, batch, error);
            } else {
                const messages = [...new Set(targets.map(target => '#' + target.index))].join(', ');
                batch.issue = { reason: 'request',
                    message: 'A request failed while reviewing ' + messages + '. Continue review to finish one batch at a time, or skip this batch.' };
                job.oneAtATime = true;
            }
        }
    }

    try {
        while (isActive()) {
            const limit = job.oneAtATime ? 1 : parallelBatches;
            while (requests.size < limit && !reviewIssue(job)) {
                const next = job.batches.find(batch => !batch.result && !requests.has(batch));
                if (!next) break;
                requests.set(next, reviewBatch(next).finally(() => requests.delete(next)));
            }
            if (!requests.size) break;
            const finished = updateReviewProgress(job);
            const progress = 'Batches finished: ' + finished + ' of ' + job.batches.length + '.';
            const active = reviewIssue(job) ? 'Waiting for the active batch to finish before pausing.'
                : 'Reviewing ' + requests.size + (requests.size === 1 ? ' batch…' : ' batches…');
            status([retryMessage, active, progress].filter(Boolean).join(' '));
            retryMessage = '';
            await Promise.race(requests.values());
        }
    } catch (error) {
        if (!signal.aborted) job.error = error.message || 'The editing connection failed. Try the batch again.';
        controller.abort();
    } finally {
        await Promise.allSettled(requests.values());
        if (job === review) {
            job.controller = null;
            if (drawer.open && ownsSession(owner)) {
                collectReviewResults(job);
                reviewStatus(job);
                drawReview();
            }
        }
    }
}

function skipFailedBatch() {
    const job = review;
    if (!job || job.saving || job.controller || !ownsSession(session)) return;
    const batch = reviewIssue(job);
    if (!batch) return;
    const reason = {
        format: 'Review skipped because the model’s answer couldn’t be read.',
        length: 'Review skipped because the model stopped before finishing this batch.',
        declined: 'Review skipped because the editing connection declined this batch.',
        request: 'Review skipped because the request failed.',
    }[batch.issue.reason];
    batch.result = { edits: [], uncertain: [...new Set(batch.targets.map(target => target.index))].map(index => ({ index, reason })), rejected: 0 };
    batch.skipped = true;
    batch.issue = null;
    job.error = '';
    collectReviewResults(job);
    reviewStatus(job);
    drawReview();
    if (!reviewIssue(job) && job.batches.some(batch => !batch.result)) void runReview();
}

function beginReview(event) {
    event.preventDefault();
    if (review || !ownsSession(session)) return;
    if (isGenerating() || document.getElementById('curEditTextarea')) {
        status('Finish the current reply or manual edit before starting a review.');
        return;
    }
    const instruction = field('instruction').value.trim();
    if (!instruction) {
        status('Tell the agent what you want to change.');
        field('instruction').focus();
        return;
    }
    try {
        const turns = snapshotTurns();
        const plan = planReview(turns, reviewScope(turns));
        if (!plan.batches.length) throw new Error('There’s no editable text in that selection.');
        shown = pageSize;
        review = { ...plan, batches: plan.batches.map(makeBatch), turns, instruction, scope: field('scope').value,
            connection: makeEditingRequest(field('connection').value),
            rejected: 0, edits: [], uncertain: [], checked: new Set(), oneAtATime: false };
        void runReview();
    } catch (error) {
        status(error.message);
    }
}

function applyLocalEdits(owner, changes, revision) {
    if (!ownsSession(owner)) return null;
    const updated = [];
    for (const { index, source, edits } of changes) {
        const message = chat[index];
        if (!matchesEditSource(message, source)) return null;
        const text = applyTextEdits(message.mes, edits);
        if (text === null) return null;
        updated.push({ index, message, next: editedTurn(message, text) });
    }

    // Keep the open chat in sync before an autosave is allowed to run.
    chat_metadata[CHAT_EDIT_REVISION] = revision;
    chat_metadata.tainted = true;
    for (const { message, next } of updated) {
        message.mes = next.mes;
        if (next.swipes !== message.swipes) message.swipes = next.swipes;
        if (next.swipe_info !== message.swipe_info) message.swipe_info = next.swipe_info;
        if (next.extra !== message.extra) message.extra = next.extra;
    }
    return updated;
}

async function saveChanges() {
    const job = review;
    const owner = session;
    if (!job || job.saved || job.controller || job.saving || !job.checked.size || !ownsSession(owner)) return;
    const changes = approvedChanges(job.edits.filter(edit => job.checked.has(edit)), job.sources);
    job.saving = true;
    button('close').disabled = true;
    drawReview();
    status('Saving changes to this chat…');
    let updated = null;
    try {
        updated = await withChatSave(async () => {
            if (!ownsSession(owner) || isGenerating() || document.getElementById('curEditTextarea')
                || changes.some(change => !matchesEditSource(chat[change.index], change.source))) {
                throw new Error('The chat changed during the review. Start a new review to use the current text.');
            }
            const response = await fetch('/api/chats/apply-reviewed-edits', {
                method: 'POST',
                cache: 'no-store',
                headers: getRequestHeaders(),
                body: JSON.stringify({ avatar: owner.avatar, file: owner.file, integrity: chat_metadata.integrity,
                    editRevision: chat_metadata[CHAT_EDIT_REVISION], changes }),
            });
            if (!response.ok) {
                const message = response.status === 409
                    ? 'The saved chat changed or isn’t in sync. Reopen it and start a new review.'
                    : response.status === 404 ? 'This chat isn’t available on disk.' : 'Couldn’t save changes to this chat. Try again.';
                throw new Error(message);
            }
            const { editRevision } = await response.json();
            return applyLocalEdits(owner, changes, editRevision);
        });
        job.saved = true;
        if (job === review && drawer.open && !updated) status('Changes saved. Reopen this chat to see them.');
    } catch (error) {
        if (job === review && drawer.open) status(error.message);
    } finally {
        job.saving = false;
        button('close').disabled = false;
        if (job === review) drawReview();
    }

    if (!job.saved) return;
    if (updated && ownsSession(owner)) {
        for (const { index, message } of updated) {
            const messageElement = $('#chat .mes[mesid="' + index + '"]');
            if (messageElement.length) updateMessageElement(message, { messageId: index, messageElement });
        }
        if (job === review && drawer.open) drawer.close();
    }
    toastr.success('Changes saved to the chat.', 'Editing agent');
    for (const { index } of updated ?? []) {
        if (!ownsSession(owner)) break;
        await eventSource.emit(event_types.MESSAGE_EDITED, index);
        if (ownsSession(owner)) await eventSource.emit(event_types.MESSAGE_UPDATED, index);
    }
}

function endReview() {
    review?.controller?.abort();
    review = null;
}

async function mount() {
    mounting ??= (async () => {
        const style = create('link');
        style.rel = 'stylesheet';
        style.href = new URL('./style.css', import.meta.url).href;
        const loaded = new Promise((resolve, reject) => {
            style.addEventListener('load', resolve, { once: true });
            style.addEventListener('error', () => reject(new Error('Couldn’t load the editing agent.')), { once: true });
        });
        document.head.append(style);
        const [response] = await Promise.all([fetch(new URL('./drawer.html', import.meta.url)), loaded]);
        if (!response.ok) throw new Error('Couldn’t load the editing agent.');
        drawer = new DOMParser().parseFromString(await response.text(), 'text/html').getElementById('chlo-chat-editor');
        document.body.append(drawer);

        part('setup').addEventListener('submit', beginReview);
        field('scope').addEventListener('change', () => {
            updateScope();
            const scope = field('scope').value;
            if (scope === 'chat' || scope === 'messages') saveEditorSettings({ scope });
        });
        field('speaker').addEventListener('change', () => {
            updateChatScopeHint();
            saveEditorSettings({ speaker: field('speaker').value });
        });
        field('message').addEventListener('input', () => loadPassage());
        field('source').addEventListener('select', updateSelectionHint);
        field('connection').addEventListener('change', () => saveEditorSettings({ connection: field('connection').value }));
        part('edits').addEventListener('change', event => {
            const edit = review?.edits[Number(event.target.dataset.editIndex)];
            if (!edit) return;
            if (event.target.checked) review.checked.add(edit);
            else review.checked.delete(edit);
            drawSelection();
        });
        button('all').addEventListener('click', () => { review.checked = new Set(review.edits); drawEdits(); });
        button('none').addEventListener('click', () => { review.checked.clear(); drawEdits(); });
        button('more').addEventListener('click', () => { shown += pageSize; drawEdits(); });
        button('pause').addEventListener('click', () => review?.controller?.abort());
        button('resume').addEventListener('click', () => void runReview());
        button('skip').addEventListener('click', skipFailedBatch);
        button('restart').addEventListener('click', () => { endReview(); status(); drawReview(); field('instruction').focus(); });
        button('save').addEventListener('click', () => void saveChanges());
        button('close').addEventListener('click', () => drawer.close());
        drawer.addEventListener('cancel', event => { if (review?.saving) event.preventDefault(); });
        drawer.addEventListener('close', () => { if (!drawer.open) endReview(); });
        eventSource.on(event_types.CHAT_CHANGED, () => {
            if (drawer.open && !ownsSession(session)) {
                endReview();
                drawer.close();
            }
        });
    })().catch(error => {
        mounting = undefined;
        throw error;
    });
    return mounting;
}

export async function openChatEditor({ index, selection, showInDrawer } = {}) {
    const expected = activeSession();
    await mount();
    if (expected && !ownsSession(expected)) return;
    if (drawer.open) return;
    session = expected;
    endReview();
    status();
    const setup = part('setup');
    setup.reset();
    part('unavailable').hidden = !!session;
    drawReview();
    if (!showExtensionTool(drawer, showInDrawer)) return;
    if (!session) return;

    connectionOptions();
    const fallback = chat.findLastIndex(turn => getEditTurnRole(turn) === 'character');
    const message = selection?.index ?? index ?? (fallback >= 0 ? fallback : chat.findLastIndex(isEditableTurn));
    field('message').max = String(Math.max(chat.length - 1, 0));
    field('message').value = message >= 0 ? String(message) : '';
    field('numbers').value = field('message').value;
    const settings = extension_settings.chloChatEditor;
    field('scope').value = selection ? 'passage' : index === undefined && settings?.scope === 'chat' ? 'chat' : 'messages';
    field('speaker').value = settings?.speaker === 'all' || settings?.speaker === 'user' ? settings.speaker : 'character';
    updateScope();
    const selected = selection && exactSelection(chat[message]?.mes, selection.text);
    loadPassage(selected);
    if (selection && !selected) status('Select the passage again in the original message below. Formatted chat text can look different from the saved text.');
    if (selection && !selected) field('source').focus();
    else field('instruction').focus();
}
