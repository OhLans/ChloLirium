import { chat, eventSource, event_types, isGenerating } from '../../../script.js';
import { sourceDigest, storyMessages } from '../../../shared/story-memory.js';
import { recallSession, sameRecallSession } from '../recall/generation.js';
import { getTokenCountAsync } from '../../tokenizers.js';
import { companion, setCompanion, lengths, localOptions, reminderState, reminderSource, destinations } from './companion.js';
import { continuityQuestion, flashQuestion, mergeQuestion } from './continuity.js';
import { bookChoices } from './settings.js';
import { button, node, field, section } from './controls.js';
import { messageBubble } from './damon.js';
import { pastScene } from './flashback-state.js';
import { watchRoute, watchScene } from './assistant.js';

export function companionSettings(parent, session, update) {
    const values = companion();
    const style = section(parent, 'Personality & replies');
    const voice = field(style, 'Personality across chats', 'textarea', values.voice);
    voice.maxLength = 1000;
    voice.rows = 4;
    voice.oninput = () => setCompanion({ voice: voice.value });
    const length = field(style, 'Reply length', 'select', values.length, Object.keys(lengths).map(key => [key, key]));
    length.onchange = () => setCompanion({ length: length.value });
    style.append(node('small', 'Applies to Damon’s answers. Reasoning effort and story replies stay separate.'));
    const prompts = section(parent, 'Suggestions');
    for (const [key, title] of Object.entries({
        quiet: 'Quiet mode', summary: 'Messages ready to summarize', chapter: 'Chapter token reminder',
        merge: 'Long summary saved', flash: 'Possible flashbacks', continuity: 'Continuity checks',
    })) {
        const input = field(prompts, title, 'checkbox', values[key]);
        input.onchange = () => {
            setCompanion({ [key]: input.checked });
            update();
        };
    }
    for (const [key, title, max] of [['summarySize', 'Long summary in tokens', 100000], ['snooze', 'Later · new story messages', 1000]]) {
        const input = field(prompts, title, 'number', values[key], [1, max]);
        input.onchange = () => {
            if (input.checkValidity()) setCompanion({ [key]: Number(input.value) });
            else input.value = companion()[key];
        };
    }
    prompts.append(node('small', 'These switches control Damon’s prompts. Set summary frequency and the chapter token threshold in Memory. Quiet mode keeps automatic saves and error warnings.'));
    const verification = section(parent, 'Recall verification');
    const verify = field(verification, 'Verify recalled scenes against linked chapters', 'checkbox', values.verifyRecall);
    verify.onchange = () => setCompanion({ verifyRecall: verify.checked });
    verification.append(node('small', 'When you ask about a saved flashback, Damon may request one extra read-only pass with up to three matching excerpts. The same task budget applies.'));
    if (session.frontend) return;
    const review = section(parent, 'Continuity');
    const options = localOptions(session);
    const main = field(review, 'Main Lorebook for this chapter', 'select', options.main || '', [['', 'Use character card'], ...bookChoices().slice(1)]);
    const status = node('small');
    const watch = field(review, 'Check new scenes with AI in this chapter', 'checkbox', false);
    review.append(node('small', 'Optional. While the widget is open or minimized, send up to three recent messages and four main book excerpts to Damon’s current model after a new turn. May cost tokens. No automatic edits.'), status);
    function sync() {
        const { main, flash, memory } = destinations(session);
        const info = ['Main · ' + (main || 'Choose a book'), 'Flashbacks · ' + (flash || 'None'), 'Story Memory · ' + (memory || 'None')];
        watch.disabled = !main || main === flash || main === memory;
        try {
            watch.checked = !watch.disabled && localOptions(session).watch === watchRoute(session);
        } catch {
            watch.disabled = true;
            watch.checked = false;
        }
        status.textContent = info.join('\n');
    }
    main.onchange = () => {
        localOptions(session, { main: main.value, watch: null });
        sync();
        update();
    };
    watch.onchange = () => {
        localOptions(session, { watch: watch.checked ? watchRoute(session) : null });
        update();
    };
    sync();
}

// Save only reminder IDs, counts and fingerprints in the chapter’s local
// inbox. The displayed message joins the private thread on a successful reply.
export function suggestions(host, active, busy, prepare, name, recordChoice) {
    const slot = host.querySelector('#damon-suggestion');
    const log = host.querySelector('#damon-log');
    const inbox = host.querySelector('#damon-inbox');
    const mini = host.querySelector('.mini');
    const queue = new Map();
    const displayed = new Map();
    let timer, controller;
    function cancel() {
        clearTimeout(timer);
        controller?.abort();
    }
    function remember(session, kind, record) {
        const reminders = reminderState(session);
        if (record) reminders[kind] = record;
        else delete reminders[kind];
        reminderState(session, reminders);
    }
    function review(kind, metadata, id, text) {
        const [label, question] = {
            merge: ['Preview merge', mergeQuestion],
            flash: ['Check flashback', flashQuestion],
            continuity: ['Review chapter', continuityQuestion],
        }[kind];
        return { metadata, id, text, label, request: true, action: () => prepare(question, { kind, id, label }) };
    }
    const mergeText = size => 'That summary is about ' + size.toLocaleString() + ' tokens. Fold the essentials into Story so far?';
    const flashText = 'Possible scene from the past. Compare with similar flashbacks?';
    function restore(session, records) {
        // Memory rebuilds chapter and range notices from current counts itself.
        for (const kind of ['merge', 'flash', 'continuity']) {
            const saved = records[kind];
            if (!saved) continue;
            const { main, memory, flash } = destinations(session);
            const book = kind === 'merge' ? memory : kind === 'flash' ? flash : main;
            if (!book || saved.book !== sourceDigest(book)) {
                queue.delete(kind);
                continue;
            }
            if (kind === 'flash' && !reminderSource(session, kind, saved.id, true)) {
                queue.delete(kind);
                continue;
            }
            if (queue.get(kind)?.id === saved.id && queue.get(kind).metadata === session.metadata) continue;
            if (kind !== 'merge' && saved.id !== turnKey(saved.start, saved.end)) continue;
            const text = kind === 'merge' ? mergeText(saved.size) : kind === 'flash' ? flashText
                : 'There’s a continuity check waiting for this chapter. Review the Lorebook?';
            queue.set(kind, review(kind, session.metadata, saved.id, text));
        }
    }
    function countUnread() {
        const count = slot.querySelectorAll('[data-unread]').length;
        const label = count + ' unread reminder' + (count === 1 ? '' : 's');
        for (const el of host.querySelectorAll('.mail')) {
            el.hidden = !count;
            el.querySelector('.unread-count').textContent = String(count);
        }
        inbox.title = label;
        inbox.setAttribute('aria-label', label);
        mini.setAttribute('aria-label', count ? 'Restore assistant · ' + label : 'Restore assistant');
        host.toggleAttribute('data-suggestion', !!count);
    }
    inbox.onclick = () => {
        const session = active();
        const first = slot.querySelector('[data-unread]');
        if (!first || !sameRecallSession(session)) return;
        first.scrollIntoView({ block: 'nearest' });
        first.focus({ preventScroll: true });
        // Opening the inbox acknowledges the group, without resolving any action.
        for (const card of slot.querySelectorAll('[data-unread]')) card.removeAttribute('data-unread');
        const reminders = reminderState(session);
        for (const card of slot.children) {
            const record = reminders[card.dataset.kind];
            if (record) record.read = true;
        }
        reminderState(session, reminders);
        countUnread();
    };
    function bubble({ text, preview }) {
        const author = node('strong', name(), 'mw-accent');
        author.dataset.name = '';
        const summary = node('span', text);
        if (preview) summary.append(node('small', preview));
        const card = messageBubble(false, author, summary);
        card.classList.add('damon-reminder');
        return card;
    }
    // Keep only the words that were shown. Actions and source access must
    // always come from the live inbox in the originating chapter.
    function capture(target) {
        if (!target) return [...displayed.values()];
        const item = displayed.get(target.kind);
        return item && queue.get(target.kind)?.id === target.id ? [item] : [];
    }
    function transcript(body, reminders, local) {
        if (!Array.isArray(reminders)) return;
        for (const reminder of reminders) {
            if (typeof reminder?.text !== 'string') continue;
            const card = bubble(reminder);
            if (local) card.dataset.reminder = reminder.key;
            body.append(card);
        }
    }
    function refresh() {
        const session = active();
        const prefs = companion();
        const visible = !host.hidden && session?.assistant && !session.frontend && sameRecallSession(session);
        const states = visible ? localOptions(session) : {};
        const records = visible ? reminderState(session) : {};
        if (visible) restore(session, records);
        const pending = [];
        for (const [kind, proposal] of queue) {
            const { notice, metadata, id } = proposal;
            const connected = visible && metadata === session.metadata;
            if (notice) notice.hidden = !!connected;
            if (!connected || prefs.quiet || !prefs[kind]) continue;
            const stopped = records[kind]?.resume !== undefined ? records[kind] : states[kind];
            if (stopped?.id === id && !stopped.resume) continue;
            if (stopped?.resume && storyMessages(chat).length < stopped.resume) continue;
            let record = records[kind];
            if (record?.id !== id || stopped?.resume) {
                record = { ...(record?.id === id ? record : {}), id, time: Date.now(), read: false, resume: undefined };
                remember(session, kind, record);
                if (stopped?.resume) localOptions(session, { [kind]: null });
            }
            pending.push({ kind, ...proposal, record });
        }
        const top = slot.hidden ? 0 : slot.scrollTop;
        displayed.clear();
        slot.replaceChildren();
        const inline = new Map();
        for (const card of log.querySelectorAll('[data-reminder]')) {
            card.querySelector('.mw-flex')?.remove();
            inline.set(card.dataset.reminder, card);
        }
        for (const item of pending.sort((a, b) => a.record.time - b.record.time)) {
            const { kind, text, label, action, id, later, record } = item;
            function defer(resume = 0) {
                if (active() !== session || !sameRecallSession(session) || queue.get(kind)?.id !== id) return;
                remember(session, kind, { ...record, read: true, resume });
                localOptions(session, { [kind]: { id, resume } });
                refresh();
            }
            const controls = node('div', '', 'mw-flex');
            const live = () => active() === session && !busy() && sameRecallSession(session) && queue.get(kind)?.id === id;
            const respond = (question, answer) => live() && recordChoice(session, { kind, id }, question, answer);
            const run = button(label, async () => {
                if (!live() || await action() === false) return;
                // A model-backed action already saved its reply through send().
                if (item.request || await respond(label, 'Let’s review it together.')) defer();
            }, true);
            const snooze = button(later?.label || 'Later', async () => {
                if (!await respond(later?.label || 'Later', 'Of course. I’ll remind you later.')) return;
                if (later) await later.action();
                else defer(storyMessages(chat).length + prefs.snooze);
            });
            const dismiss = button('Dismiss', async () => {
                if (await respond('Dismiss', 'I’ll leave this one alone.')) defer();
            });
            for (const control of [run, snooze, dismiss]) control.disabled = busy();
            controls.append(run, snooze, dismiss);
            const key = sourceDigest([kind, id, record.time]);
            const earlier = inline.get(key);
            if (earlier) {
                earlier.querySelector('.damon-bubble').append(controls);
                if (!record.read && !session.outgoing) remember(session, kind, { ...record, read: true });
                continue;
            }
            const source = ['flash', 'continuity'].includes(kind) && reminderSource(session, kind, id);
            const snapshot = { key, text, preview: source ? ' #' + source.index + ' · “' + source.preview + '”' : '' };
            displayed.set(kind, snapshot);
            const card = bubble(snapshot);
            card.querySelector('.damon-bubble').append(controls);
            card.tabIndex = -1;
            card.dataset.kind = kind;
            card.toggleAttribute('data-unread', !record.read);
            slot.append(card);
        }
        host.querySelector('.widget').classList.toggle('with-reminders', !!displayed.size);
        slot.hidden = !displayed.size;
        if (top && !slot.hidden) slot.scrollTop = top;
        countUnread();
    }
    function notice(kind, element, proposal) {
        if (proposal) queue.set(kind, { ...proposal, notice: element });
        else queue.delete(kind);
        refresh();
    }
    function suggest(session, kind, id, text, details) {
        const proposal = review(kind, session.metadata, id, text);
        queue.set(kind, proposal);
        if (reminderState(session)[kind]?.id !== id) {
            remember(session, kind, { ...details, id, time: Date.now() });
        }
        refresh();
    }
    let summaryVersion = 0;
    async function summary(metadata, content, book) {
        const session = recallSession();
        if (!session || session.metadata !== metadata) return;
        const snapshot = ++summaryVersion;
        queue.delete('merge');
        remember(session, 'merge', null);
        refresh();
        if (!content || !companion().merge || companion().quiet) return;
        const size = await getTokenCountAsync(content);
        if (snapshot !== summaryVersion || !sameRecallSession(session) || destinations(session).memory !== book || size < companion().summarySize) return;
        suggest(session, 'merge', sourceDigest(content), mergeText(size), { size, book: sourceDigest(book) });
    }
    function turnKey(start, end) {
        return sourceDigest([start, chat.slice(start, end).map(t => t.mes)]);
    }
    function scene() {
        cancel();
        refresh();
        const session = active();
        if (host.hidden || !session?.assistant || session.frontend || !sameRecallSession(session)) return;
        const prefs = companion();
        if (prefs.quiet) return;
        const options = localOptions(session);
        const { main, flash } = destinations(session);
        if (!options.watch && !(flash && prefs.flash)) return;
        // Only inspect the active turn. Carry-overs and system messages do not start a turn.
        const recent = storyMessages(chat, Math.max(0, chat.length - 12)).slice(-3);
        const user = recent.findLast(t => t.user);
        if (!user || (Number.isInteger(options.lastTurn) && options.lastTurn >= user.index)) return;
        const fresh = recent.filter(t => t.index >= user.index);
        const start = user.index, end = chat.length;
        const id = turnKey(start, end);
        const suggestTurn = (kind, text, source) => suggest(session, kind, id, text, { start, end, ...source, book: sourceDigest(kind === 'flash' ? flash : main) });
        const passage = flash && prefs.flash && pastScene(fresh);
        if (passage) {
            localOptions(session, { lastTurn: user.index });
            return suggestTurn('flash', flashText, passage);
        }
        if (!options.watch || !main || !(prefs.continuity || prefs.flash)) return;
        timer = setTimeout(async () => {
            if (host.hidden || active() !== session || busy() || isGenerating() || companion().quiet || !sameRecallSession(session)) return;
            if (localOptions(session).watch !== options.watch) return;
            localOptions(session, { lastTurn: user.index });
            controller = new AbortController();
            const signal = AbortSignal.any([controller.signal, session.signal]);
            try {
                if (options.watch !== watchRoute(session)) return;
                const flag = await watchScene(session, options.watch, recent.map(t => ({ ...t, new: t.index >= user.index })), signal);
                if (signal.aborted || !flag || host.hidden || session !== active() || options.watch !== watchRoute(session)) return;
                if (flag.kind === 'flashback') {
                    if (flash && prefs.flash) suggestTurn('flash', flag.why + ' Save it as a flashback?', flag.source);
                } else if (prefs.continuity) suggestTurn('continuity', flag.why + ' Check the Lorebook?', flag.source);
            } catch {
                if (!signal.aborted && active() === session) suggestTurn('continuity', 'I couldn’t check the latest turn. Run a chapter review instead?');
            }
        }, 1200);
    }
    new MutationObserver(() => {
        if (host.hidden) cancel();
        refresh();
    }).observe(host, { attributes: true, attributeFilter: ['hidden'] });
    eventSource.on(event_types.CHAT_CHANGED, () => {
        cancel();
        // Other chat-change listeners can finish the new chapter's token
        // count before this listener runs. Only retire the previous chat.
        const metadata = recallSession()?.metadata;
        for (const [kind, item] of queue) {
            if (metadata && item.metadata === metadata) continue;
            if (item.notice) item.notice.hidden = true;
            queue.delete(kind);
        }
        refresh();
    });
    for (const type of ['MESSAGE_EDITED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_SENT', 'GENERATION_STARTED']) {
        eventSource.on(event_types[type], () => {
            cancel();
            if (type !== 'GENERATION_STARTED') {
                if (type !== 'MESSAGE_SENT') {
                    queue.delete('flash');
                    queue.delete('continuity');
                }
                refresh();
            }
        });
    }
    eventSource.on(event_types.GENERATION_ENDED, scene);
    return { notice, summary, refresh, cancel, capture, transcript };
}
