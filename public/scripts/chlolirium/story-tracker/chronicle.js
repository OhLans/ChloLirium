import { chat, chat_metadata, eventSource, event_types, getCurrentChatId, getRequestHeaders, isGenerating, saveSettingsDebounced } from '../../../script.js';
import { extension_settings, getContext } from '../../extensions.js';
import { getStringHash } from '../../utils.js';
import { world_names } from '../../world-info.js';
import { chooseFlashbacks, observeStory } from './agent.js';
import { buildTrackerPrompt, flashbackEntries, foldTrackerUpdate, parseTimeline, readFlashbackIds, readTrackerUpdate, trackerFormat } from './model.js';

const key = 'chloStoryTracker';
const supported = new Set(['normal', 'regenerate', 'swipe', 'continue']);
const maxRowsPerReview = 24;
export const trackerEvents = new EventTarget();
let active, timer, error, lastRead, lastRecall;
let preparedQuery;
let reviewRevision = 0;
let failedRevision;

const notify = () => trackerEvents.dispatchEvent(new Event('change'));
const save = () => { saveSettingsDebounced(); notify(); };
const settings = () => extension_settings[key] ??= { stories: [], appearance: {} };
const stories = () => extension_settings[key]?.stories ?? [];
const sameChat = session => !!session && getCurrentChatId() === session.id && chat_metadata === session.metadata;
const owns = (session, story) => sameChat(session) && trackerStory(session) === story;
const emitJob = (message) => { error = message; notify(); };

export function trackerSession() {
    const id = getCurrentChatId();
    if (!id) return null;
    const context = getContext();
    const avatar = context.characters[context.characterId]?.avatar;
    return avatar && !context.groupId ? { avatar, id, metadata: chat_metadata, integrity: chat_metadata.integrity ?? '' } : null;
}

export function availableTimelines(session) {
    return session ? stories().filter(story => story.avatar === session.avatar) : [];
}

export function trackerStory(session = trackerSession()) {
    return availableTimelines(session).find(story => story.chat === session.id && story.integrity === session.integrity) ?? null;
}

export function trackerAppearance() {
    return extension_settings[key]?.appearance ?? {};
}

export function trackerAutoEnabled(story) {
    return !!story && story.automatic !== false;
}

export function changeTrackerAppearance(change) {
    Object.assign(settings().appearance, change);
    saveSettingsDebounced();
}

function resetRuntime() {
    clearTimeout(timer);
    timer = null;
    active?.controller.abort();
    active = null;
    error = '';
    failedRevision = undefined;
    preparedQuery = null;
    lastRecall = null;
    lastRead = null;
}

export function addTimeline(session, seed) {
    if (!sameChat(session)) throw new Error('Open the character chat first.');
    if (trackerStory(session)) throw new Error('This chat already has a timeline. Detach it first to use another.');
    const { name, state, flashbackBook } = parseTimeline(seed);
    const story = {
        id: crypto.randomUUID(), name, avatar: session.avatar, chat: session.id, integrity: session.integrity,
        start: chat.length, base: state, records: [], profile: '', book: world_names?.includes(flashbackBook) ? flashbackBook : '', automatic: true,
    };
    settings().stories.push(story);
    resetRuntime();
    save();
    return story;
}

export function continueTimeline(session, id) {
    if (!sameChat(session) || trackerStory(session)) throw new Error('Open a chat without a timeline.');
    const story = availableTimelines(session).find(story => story.id === id);
    if (!story) throw new Error('Choose a timeline for this character.');
    const base = projectStory(story);
    Object.assign(story, { base, chat: session.id, integrity: session.integrity, start: chat.length, records: [] });
    resetRuntime();
    save();
}

export function detachTimeline(session, story) {
    if (!owns(session, story)) return;
    reconcile(story);
    Object.assign(story, { base: projectStory(story), chat: '', integrity: '', start: 0, records: [] });
    resetRuntime();
    save();
}

export function updateTimelineSettings(session, story, values) {
    if (!owns(session, story)) return;
    resetRuntime();
    Object.assign(story, values);
    save();
    queueUpdate();
}

export function correctTimelineClock(session, story, clock) {
    if (!owns(session, story)) return;
    reconcile(story);
    const state = projectStory(story);
    const latest = state.events.filter(row => row.kind !== 'plan').at(-1)?.date;
    if (latest && clock.date < latest) throw new Error('The clock can’t precede events already on this timeline.');
    const { state: validated } = parseTimeline({ ...state, format: trackerFormat, name: story.name, clock });
    Object.assign(story, { base: { ...state, clock: validated.clock }, records: [], start: chat.length });
    resetRuntime();
    save();
}

export function projectStory(story) {
    return story.records.reduce((state, row) => foldTrackerUpdate(state, row.update), story.base);
}

export function trackerFeedback(story) {
    return { busy: active?.story === story, error,
        note: lastRead?.story === story ? lastRead.note : story?.records.at(-1)?.update.note,
        recalled: lastRecall?.story === story ? lastRecall.titles : [],
        recallNote: lastRecall?.story === story ? lastRecall.note : '',
    };
}

function isProse(turn) {
    return !!turn && !turn.is_system && turn.extra?.type !== 'comment' && typeof turn.mes === 'string' && !!turn.mes.trim();
}

function sourceRows(from, to, stop) {
    const out = [];
    for (let index = from; index <= to; index++) {
        const turn = chat[index];
        if (!isProse(turn)) continue;
        const text = turn.mes;
        const bounded = stop && text.length > 18000 ? text.slice(0, 9000) + '\n…\n' + text.slice(-9000) : text;
        out.push({ index, speaker: turn.name ?? '', role: turn.is_user ? 'user' : 'character', text: bounded });
    }
    return out;
}

const digest = (from, to) => getStringHash(JSON.stringify(sourceRows(from, to, false)));
const cursor = story => (story.records.at(-1)?.end ?? (story.start - 1)) + 1;

function reconcile(story) {
    // Drop a revised swipe or edited suffix before either agent or writer uses it.
    const changed = story.records.findIndex(row => row.end >= chat.length || digest(row.start, row.end) !== row.digest);
    if (changed >= 0) {
        story.records.splice(changed);
        error = '';
        failedRevision = undefined;
        lastRead = null;
        save();
    }
}

function nextReview(story) {
    const start = cursor(story);
    for (let end = start; end < chat.length; end++) {
        if (!isProse(chat[end]) || chat[end].is_user) continue;
        return { start, end, rows: sourceRows(Math.max(start, end - maxRowsPerReview + 1), end, true), digest: digest(start, end) };
    }
    return null;
}

async function runUpdates(session, story, manual) {
    const controller = new AbortController();
    const job = active = { session, story, controller };
    error = '';
    let revision = reviewRevision;
    notify();
    try {
        while (active === job && owns(session, story) && (manual || trackerAutoEnabled(story)) && !isGenerating()) {
            reconcile(story);
            const review = nextReview(story);
            if (!review) break;
            revision = reviewRevision;
            const state = projectStory(story);
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]);
            const text = await observeStory(story.profile, state, review.rows, signal);
            if (active !== job || !owns(session, story) || cursor(story) !== review.start
                || digest(review.start, review.end) !== review.digest) return;
            const update = readTrackerUpdate(text, state, review.rows);
            foldTrackerUpdate(state, update); // Validate capacity before saving a delta.
            story.records.push({ start: review.start, end: review.end, digest: review.digest, update });
            failedRevision = undefined;
            lastRead = { story, note: update.note || 'Reviewed through message #' + review.end + '.' };
            save();
        }
    } catch (e) {
        if (active === job && owns(session, story) && !controller.signal.aborted) {
            failedRevision = revision;
            emitJob((e.name === 'TimeoutError' ? 'The tracking model took too long.' : (e.message || 'The tracking model didn’t answer.')) + ' Use Update now in Settings to retry.');
        }
    } finally {
        if (active === job) {
            active = null;
            notify();
            if (owns(session, story) && trackerAutoEnabled(story)) queueUpdate();
        }
    }
}

export function updateStoryNow() {
    const session = trackerSession();
    const story = trackerStory(session);
    if (!story || active) return;
    if (isGenerating()) { emitJob('Wait for the current reply to finish.'); return; }
    reconcile(story);
    if (!nextReview(story)) { error = ''; lastRead = { story, note: 'The timeline is up to date.' }; notify(); return; }
    void runUpdates(session, story, true);
}

function queueUpdate() {
    if (timer || active || failedRevision === reviewRevision) return;
    const session = trackerSession();
    const story = trackerStory(session);
    if (!story) return;
    function reviewWhenIdle() {
        timer = null;
        if (!owns(session, story) || active) return;
        // A reply can be received before generation releases the chat.
        if (isGenerating()) {
            timer = setTimeout(reviewWhenIdle, 120);
            return;
        }
        reconcile(story);
        if (trackerAutoEnabled(story) && nextReview(story)) void runUpdates(session, story, false);
    }
    timer = setTimeout(reviewWhenIdle, 0);
}

export async function readFlashbackBook(book, signal) {
    if (!world_names?.includes(book)) throw new Error('That flashback Lorebook is no longer available.');
    const response = await fetch('/api/worldinfo/get', {
        method: 'POST', headers: getRequestHeaders(), cache: 'no-store', signal,
        body: JSON.stringify({ name: book }),
    });
    if (!response.ok) throw new Error('Couldn’t open the flashback Lorebook.');
    return flashbackEntries(await response.json());
}

export function exportTimeline(story) {
    const { clock, events, cast, bonds } = projectStory(story);
    return { format: trackerFormat, name: story.name, flashbackBook: story.book, clock, events, cast, bonds };
}

/** Facts are returned for a single writer request, never registered as a global extension prompt. */
export async function prepareTracker(type, signal, skipRecall = false) {
    if (!supported.has(type) || !stories().length) return null;
    const session = trackerSession();
    const story = trackerStory(session);
    if (!story) return null;
    reconcile(story);
    let flashbacks = [];
    let note = '';
    if (story.book && !skipRecall) {
        try {
            const limit = AbortSignal.any([signal, AbortSignal.timeout(9500)]);
            const entries = await readFlashbackBook(story.book, limit);
            const turns = sourceRows(Math.max(0, chat.length - 7), chat.length - 1, true).slice(-3)
                .map(turn => ({ ...turn, text: turn.text.slice(-4200) }));
            if (entries.length && turns.length && owns(session, story)) {
                const candidates = entries.map(({ text: _text, ...card }) => card);
                const fingerprint = getStringHash(JSON.stringify([story.book, story.profile, candidates, turns]));
                const entry = preparedQuery?.story === story && preparedQuery.fingerprint === fingerprint
                    ? preparedQuery.ids : await chooseFlashbacks(story.profile, turns, candidates, limit);
                flashbacks = readFlashbackIds(entry, entries);
                if (owns(session, story)) preparedQuery = { story, fingerprint, ids: entry };
            }
        } catch (e) {
            note = e.name === 'TimeoutError' ? 'Flashback search timed out for this reply.' : 'Flashback search wasn’t available for this reply.';
        }
    }
    if (signal.aborted || !owns(session, story)) return null;
    return { valid: () => owns(session, story), story, text: buildTrackerPrompt(projectStory(story), flashbacks), flashbacks, note };
}

export function recordTracker(prepared, prompt) {
    if (!prepared?.valid()) return;
    const found = typeof prompt === 'string' ? prompt.includes(prepared.text)
        : Array.isArray(prompt) && prompt.some(message => typeof message.content === 'string' && message.content.includes(prepared.text));
    lastRecall = { story: prepared.story, titles: found ? prepared.flashbacks.map(row => row.title) : [],
        note: !found ? 'The timeline didn’t fit in this reply’s prompt.' : prepared.note };
    notify();
}

export function initTrackerHistory() {
    eventSource.on(event_types.CHAT_CHANGED, () => {
        resetRuntime();
        notify();
        queueUpdate();
    });
    eventSource.on(event_types.APP_READY, queueUpdate);
    eventSource.on(event_types.GENERATION_ENDED, queueUpdate);
    for (const event of [event_types.MESSAGE_RECEIVED, event_types.MESSAGE_SWIPED,
        event_types.MESSAGE_EDITED, event_types.MESSAGE_DELETED, event_types.MESSAGE_UPDATED]) {
        eventSource.on(event, () => {
            // Retry failed reviews after the transcript changes, once per revision.
            reviewRevision++;
            queueUpdate();
        });
    }
}
