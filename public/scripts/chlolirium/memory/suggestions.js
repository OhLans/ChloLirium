import { chat, eventSource, event_types, isGenerating } from '../../../script.js';
import { sourceDigest, storyMessages } from '../../../shared/story-memory.js';
import { recallSession, sameRecallSession } from '../recall/generation.js';
import { getTokenCountAsync } from '../../tokenizers.js';
import { companion, setCompanion, lengths, localOptions, destinations } from './companion.js';
import { continuityQuestion, flashQuestion, mergeQuestion } from './continuity.js';
import { bookChoices } from './settings.js';
import { button, node, field, section } from './controls.js';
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

// Only short-lived display text lives in memory. Persist dismissal keys,
// never passages or model suggestions, in account settings.
export function suggestions(host, active, busy, prepare) {
    const slot = host.querySelector('#damon-suggestion');
    const queue = new Map();
    let timer, controller;
    function cancel() {
        clearTimeout(timer);
        controller?.abort();
    }
    function refresh() {
        const session = active();
        const prefs = companion();
        const visible = !host.hidden && session?.assistant && !session.frontend && sameRecallSession(session);
        const available = visible && !prefs.quiet;
        const states = visible ? localOptions(session) : {};
        let pending;
        for (const [kind, proposal] of queue) {
            const { notice, metadata, id } = proposal;
            const connected = visible && metadata === session.metadata;
            if (notice) notice.hidden = !!connected;
            if (!available || !connected || !prefs[kind] || pending || busy()) continue;
            const stopped = states[kind];
            if (stopped?.id === id && !stopped.resume) continue;
            if (stopped?.resume && storyMessages(chat).length < stopped.resume) continue;
            pending = { kind, ...proposal };
        }
        host.toggleAttribute('data-suggestion', !!pending);
        slot.hidden = !pending;
        slot.replaceChildren();
        if (!pending) return;
        const { kind, text, label, action, id, later } = pending;
        function defer(resume = 0) {
            if (active() !== session || !sameRecallSession(session)) return;
            localOptions(session, { [kind]: { id, resume } });
            refresh();
        }
        const controls = node('div', '', 'mw-flex');
        controls.append(button(label, async () => {
            if (active() !== session || busy() || !sameRecallSession(session)) return;
            await action();
            defer();
        }, true), button(later?.label || 'Later', later?.action || (() => defer(storyMessages(chat).length + prefs.snooze))),
        button('Dismiss', () => defer()));
        slot.append(node('span', text), controls);
    }

    function offer(kind, proposal) {
        if (proposal) queue.set(kind, proposal);
        else queue.delete(kind);
        refresh();
    }
    function notice(kind, element, proposal) {
        offer(kind, proposal && { ...proposal, notice: element });
    }
    let summaryVersion = 0;
    async function summary(metadata, content, book) {
        const session = recallSession();
        summaryVersion++;
        offer('merge', null);
        if (!content || !session || session.metadata !== metadata || !companion().merge || companion().quiet) return;
        const key = sourceDigest(content);
        const snapshot = summaryVersion;
        const size = await getTokenCountAsync(content);
        if (snapshot !== summaryVersion || !sameRecallSession(session) || destinations(session).memory !== book || size < companion().summarySize) return;
        offer('merge', { metadata, id: key, text: 'That summary is about ' + size.toLocaleString() + ' tokens. Fold the essentials into Story so far?',
            label: 'Preview merge', action: () => prepare(mergeQuestion) });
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
        const id = String(user.index);
        const suggest = (kind, text) => offer(kind, { metadata: session.metadata, id, text,
            label: kind === 'flash' ? 'Check flashback' : 'Review chapter',
            action: () => prepare(kind === 'flash' ? flashQuestion : continuityQuestion) });
        if (flash && prefs.flash && fresh.some(t => t.text.length >= 280
            && /\b(?:flashed back to|remember(?:ed)? (?:the (?:day|time|night|first)|when|how)|years ago|back when|back to (?:the|that) (?:day|night)|came out of (?:the|that) memory)\b/i.test(t.text))) {
            localOptions(session, { lastTurn: user.index });
            return suggest('flash', 'That sounds like a scene from the past. Check it against your flashbacks?');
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
                    if (flash && prefs.flash) suggest('flash', flag.why + ' Save it as a flashback?');
                } else if (prefs.continuity) suggest('continuity', flag.why + ' Check the Lorebook?');
            } catch {
                if (!signal.aborted && active() === session) suggest('continuity', 'I couldn’t check the latest turn. Run a chapter review instead?');
            }
        }, 1200);
    }
    new MutationObserver(() => {
        if (host.hidden) cancel();
        refresh();
    }).observe(host, { attributes: true, attributeFilter: ['hidden'] });
    eventSource.on(event_types.CHAT_CHANGED, () => {
        cancel();
        for (const item of queue.values()) if (item.notice) item.notice.hidden = true;
        queue.clear();
        refresh();
    });
    for (const type of ['MESSAGE_EDITED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_SENT', 'GENERATION_STARTED']) {
        eventSource.on(event_types[type], () => {
            cancel();
            if (type !== 'GENERATION_STARTED') {
                const session = active();
                const saved = session && !session.frontend ? localOptions(session) : {};
                for (const kind of ['flash', 'continuity']) {
                    if (type !== 'MESSAGE_SENT' || !saved[kind]?.resume) queue.delete(kind);
                }
                refresh();
            }
        });
    }
    eventSource.on(event_types.GENERATION_ENDED, scene);
    return { notice, summary, refresh, cancel };
}
