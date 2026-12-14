import { selectFlashbacks } from '../memory/flashbacks.js';
import { chat, chat_metadata, eventSource, event_types, getCurrentChatId, isGenerating, main_api, saveSettings, saveSettingsDebounced } from '../../../script.js';
import { extension_settings, getContext } from '../../extensions.js';
import { oai_settings, promptManager } from '../../openai.js';
import { getCharaFilename, getStringHash, splitRecursive } from '../../utils.js';
import { METADATA_KEY, readWorldInfoRevision, world_info, world_names } from '../../world-info.js';
import { missingThoughtNote, observeBondHistory, observeStory, retryStoryThought } from './agent.js';
import { applyBondUpdates, bondRoster, bondsInRoster, buildTrackerBlocks, defaultTrackerFeatures, focusUntrackedBonds, foldTrackerUpdate,
    normalizeBonds, parseTimeline, privateThoughts, readBondHistory, retainBackgroundBonds, trackerBlockLabels, trackerFormat } from './model.js';
import { trackerAgentPrompts, trackerAgentPromptText } from './prompts.js';
import { trackerEvents, trackerSettingsKey as key } from './appearance.js';
export { changeTrackerAppearance, trackerAppearance, trackerEvents } from './appearance.js';

const supported = new Set(['normal', 'regenerate', 'swipe', 'continue']);
const maxRowsPerReview = 24;
const maxSavedAlternateReviews = 128;
const maxBondReviewChars = 24_000;
const bondReviewVersion = 4;
const emptyTrackerBlocks = Object.fromEntries(Object.keys(trackerBlockLabels).map(id => [id, '']));
let active, timer, error, lastRead, lastDelivery;
let preparation = new AbortController();
let reviewRevision = 0;
let failedRevision;
let failedHistoryRevision;
let waitingForNewMessage = false;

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

export function trackerOptions() {
    const saved = extension_settings[key];
    const features = Object.fromEntries(Object.keys(defaultTrackerFeatures).map(feature => [feature, saved?.features?.[feature] !== false]));
    return { enabled: saved?.enabled !== false, includePreset: saved?.includePreset !== false, sendThoughts: saved?.sendThoughts === true,
        features, agentPrompts: saved?.agentPrompts ?? {} };
}

export function changeTrackerOptions({ features, ...change }) {
    resetRuntime();
    const saved = settings();
    if (features) saved.features = { ...saved.features, ...features };
    Object.assign(saved, change);
    save();
    queueUpdate();
}

export function setTrackerAgentPrompt(id, text) {
    if (!Object.hasOwn(trackerAgentPrompts, id) || typeof text !== 'string') return;
    const { agentPrompts } = trackerOptions();
    if (trackerAgentPromptText(id, agentPrompts) === text) return;
    const next = { ...agentPrompts, [id]: text };
    if (text === trackerAgentPrompts[id].text) delete next[id];
    changeTrackerOptions({ agentPrompts: next });
}

export function trackerReviewEnabled(options = trackerOptions()) {
    const { timeline, cast, thoughts, bonds } = options.features;
    return options.enabled && (timeline || cast || thoughts || bonds);
}

function trackerAutoEnabled(story, options) {
    return !!story && story.automatic !== false && trackerReviewEnabled(options);
}

function resetRuntime() {
    clearTimeout(timer);
    timer = null;
    preparation.abort();
    preparation = new AbortController();
    active?.controller.abort();
    active = null;
    error = '';
    failedRevision = undefined;
    failedHistoryRevision = undefined;
    waitingForNewMessage = false;
    lastDelivery = null;
    lastRead = null;
}

export function addTimeline(session, seed) {
    if (!sameChat(session)) throw new Error('Open the character chat first.');
    if (trackerStory(session)) throw new Error('This chat already has a timeline. Detach it first to use another.');
    const { name, state, flashbackBook } = parseTimeline(seed);
    const story = {
        id: crypto.randomUUID(), name, avatar: session.avatar, chat: session.id, integrity: session.integrity,
        ...reviewBoundary(), base: state, records: [], profile: '', book: flashbackBook, automatic: true,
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
    const base = storySnapshot(story);
    Object.assign(story, { base, chat: session.id, integrity: session.integrity, ...reviewBoundary(), records: [], alternateReviews: [], bondHistoryReviewed: false });
    resetRuntime();
    save();
}

export function detachTimeline(session, story) {
    if (!owns(session, story)) return;
    reconcile(story);
    Object.assign(story, { base: storySnapshot(story), chat: '', integrity: '', start: 0, anchor: null, records: [], alternateReviews: [] });
    resetRuntime();
    save();
}

export function updateTimelineSettings(session, story, values) {
    if (!owns(session, story)) return;
    resetRuntime();
    if (Object.hasOwn(values, 'book') && values.book !== story.book) story.bondHistoryReviewed = false;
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
    const bonds = retainBackgroundBonds(state.bonds, story.base.bonds);
    Object.assign(story, { base: { ...state, bonds, clock: validated.clock }, records: [], alternateReviews: [], ...reviewBoundary() });
    resetRuntime();
    save();
}

export function projectStory(story, records = story.records) {
    const actors = records.flatMap(({ update }) => [...(update.present ?? []), ...(update.bondActors ?? [])]);
    const roster = bondRoster(story.base.cast, [...(story.base.bondActors ?? []), ...actors]);
    return records.reduce((state, { update }) => foldTrackerUpdate(state, { ...update, bonds: bondsInRoster(update.bonds, roster) }), {
        ...story.base, bonds: normalizeBonds(bondsInRoster(story.base.bonds, roster)), thoughts: privateThoughts(story.base.thoughts),
    });
}

export function storySnapshot(story) {
    const state = projectStory(story);
    return { ...state, bonds: retainBackgroundBonds(state.bonds, story.base.bonds) };
}

export function trackerFeedback(story) {
    const lastReview = story?.records.at(-1);
    return { busy: active?.story === story, reviewingBonds: active?.story === story && active?.reviewingBonds, error,
        note: lastRead?.story === story ? lastRead.note : lastReview && reviewNote(lastReview),
        delivery: story && lastDelivery?.story === story ? lastDelivery : null,
    };
}

function isProse(turn) {
    return !!turn && !turn.is_system && turn.extra?.type !== 'comment' && typeof turn.mes === 'string' && !!turn.mes.trim();
}

const swipeIndex = turn => Number.isInteger(turn?.swipe_id) ? turn.swipe_id : 0;

function matchesSwipe(turn, swipe, length) {
    if (swipe === undefined || swipeIndex(turn) === swipe) return true;
    // Deleting another swipe can shift the index of a unique saved reply.
    return !!turn && turn.mes?.length === length && !turn.swipes?.some((text, index) => index !== swipeIndex(turn) && text === turn.mes);
}

function reviewAnchor(start) {
    const turn = chat[start - 1];
    return isProse(turn) && !turn.is_user ? { length: turn.mes.length, hash: getStringHash(turn.mes), swipe: swipeIndex(turn) } : null;
}

function reviewBoundary() {
    const start = chat.length;
    return { start, anchor: reviewAnchor(start) };
}

function initializeReviewAnchor(story) {
    if (story.anchor !== undefined) return;
    // Older timelines do not record which version was selected at attachment.
    story.anchor = reviewAnchor(story.start);
    saveSettingsDebounced();
}

/** The saved timeline covers the original reply, but a different swipe at that index still needs review. */
function changedAnchorText(story) {
    const turn = chat[story.start - 1];
    const anchor = story.anchor;
    if (!anchor || !isProse(turn) || turn.is_user) return '';
    const prefix = turn.mes.slice(0, anchor.length);
    return matchesSwipe(turn, anchor.swipe, anchor.length) && getStringHash(prefix) === anchor.hash ? turn.mes.slice(anchor.length).trim() : turn.mes;
}

function sourceRows(from, to, stop, fromText, toText) {
    const out = [];
    for (let index = from; index <= to; index++) {
        const turn = index === to && toText !== undefined ? { ...chat[index], mes: toText } : chat[index];
        if (!isProse(turn)) continue;
        const text = index === from ? fromText ?? turn.mes : turn.mes;
        const bounded = stop && text.length > 18000 ? text.slice(0, 9000) + '\n…\n' + text.slice(-9000) : text;
        out.push({ index, speaker: turn.name ?? '', role: turn.is_user ? 'user' : 'character', text: bounded });
    }
    return out;
}

function reviewDigest(from, to, length, savedText) {
    const rows = sourceRows(from, to, false, undefined, savedText);
    const last = rows.at(-1);
    if (last?.index !== to) return null;
    if (length !== undefined) {
        if (last.text.length < length) return null;
        last.text = last.text.slice(0, length);
    }
    return getStringHash(JSON.stringify(rows));
}

function reviewCursor(story, previous) {
    if (previous) {
        const tail = previous.length === undefined ? '' : chat[previous.end]?.mes?.slice(previous.length).trim();
        return tail ? { start: previous.end, fromText: tail } : { start: previous.end + 1 };
    }
    const anchorText = changedAnchorText(story);
    return anchorText ? { start: story.start - 1, fromText: anchorText } : { start: story.start };
}

function matchesReview(review, start) {
    return review.start === start && review.end < chat.length
        && matchesSwipe(chat[review.end], review.swipe, review.length)
        && reviewDigest(review.start, review.end, review.length) === review.digest;
}

function matchesSavedSwipe(review) {
    const turn = chat[review.end];
    if (!turn || swipeIndex(turn) === review.swipe) return false;
    const text = turn.swipes?.[review.swipe];
    return typeof text === 'string' && reviewDigest(review.start, review.end, review.length, text) === review.digest;
}

/** Use only reviews reached through the selected transcript, including an alternate already reviewed. */
function selectedReviews(story) {
    const selected = [];
    for (const review of story.records) {
        if (!matchesReview(review, reviewCursor(story, selected.at(-1)).start)) break;
        selected.push(review);
    }
    for (let remaining = story.alternateReviews?.length ?? 0; remaining > 0; remaining--) {
        const previous = selected.at(-1);
        const { start } = reviewCursor(story, previous);
        const match = story.alternateReviews.find(review => review.previous === (previous?.id ?? '') && matchesReview(review, start));
        if (!match) break;
        selected.push(match);
    }
    return selected;
}

function sameReviews(a, b) {
    return a.length === b.length && a.every((review, index) => review === b[index]);
}

function reviewNote(record) {
    const reply = chat[record.end];
    const note = reply?.swipes?.length > 1 && Number.isInteger(reply.swipe_id)
        ? 'Reviewed swipe ' + (reply.swipe_id + 1) + ' of message #' + record.end + '.'
        : 'Reviewed through message #' + record.end + '.';
    return [note, record.update.note].filter(Boolean).join(' ');
}

function reconcile(story) {
    initializeReviewAnchor(story);
    let previous = '';
    let migrated = false;
    for (const review of story.records) {
        if (!review.id) {
            review.id = crypto.randomUUID();
            review.previous = previous;
            if (matchesReview(review, review.start)) review.length = chat[review.end].mes.length;
            migrated = true;
        }
        previous = review.id;
    }
    const selected = selectedReviews(story);
    if (sameReviews(selected, story.records)) {
        if (migrated) saveSettingsDebounced();
        return;
    }
    const retained = new Set(selected);
    story.alternateReviews = [...(story.alternateReviews ?? []), ...story.records].filter(review => !retained.has(review)).slice(-maxSavedAlternateReviews);
    story.records = selected;
    error = '';
    failedRevision = undefined;
    lastRead = { story, note: selected.length ? reviewNote(selected.at(-1)) : 'Showing the saved timeline for this reply.' };
    save();
}

function nextReview(story, records = story.records, retryEnd) {
    const { start, fromText } = reviewCursor(story, records.at(-1));
    for (let end = retryEnd ?? start; end < chat.length; end++) {
        if (!isProse(chat[end])) continue;
        return { start, end, length: chat[end].mes.length, digest: reviewDigest(start, end), swipe: swipeIndex(chat[end]),
            rows: sourceRows(Math.max(start, end - maxRowsPerReview + 1), end, true, fromText) };
    }
    return null;
}

function bondHistoryPromptHash({ agentPrompts }) {
    return typeof agentPrompts.history === 'string' ? getStringHash(agentPrompts.history) : undefined;
}

function bondLoreBooks(story) {
    const context = getContext();
    const character = context.characters[context.characterId];
    const filename = getCharaFilename(context.characterId);
    const auxiliary = world_info.charLore?.find(row => row.name === filename);
    const title = text => text.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]+/gu, ' ').trim();
    const available = world_names ?? [];
    const sameTitle = available.filter(book => title(book) === title(story.name));
    const linked = [story.book, chat_metadata[METADATA_KEY], character?.data?.extensions?.world, ...(auxiliary?.extraBooks ?? []),
        ...(sameTitle.length === 1 ? sameTitle : [])];
    return [...new Set(linked.filter(book => available.includes(book)))];
}

function bondLoreHash(books) {
    return getStringHash(JSON.stringify(books));
}

function needsBondSourceReview(story, options, books = bondLoreBooks(story)) {
    return story.bondHistoryReviewed !== bondReviewVersion || story.bondHistoryPromptHash !== bondHistoryPromptHash(options)
        || story.bondHistoryLoreHash !== bondLoreHash(books);
}

function hasUnreviewedBonds(story, options) {
    return options.features.bonds && (needsBondSourceReview(story, options) || story.records.some(record => record.bondsReviewed !== bondReviewVersion));
}

function needsBondHistory(story, options) {
    return hasUnreviewedBonds(story, options) && failedHistoryRevision !== reviewRevision;
}

async function readBondLore(story, books, signal) {
    const context = getContext();
    const character = context.characters[context.characterId];
    const filename = getCharaFilename(context.characterId);
    const characterTags = context.tagMap?.[character?.avatar] ?? [];
    const applies = row => {
        const { names = [], tags = [], isExclude } = row.characterFilter ?? {};
        const nameMatches = names.includes(filename);
        const tagMatches = tags.some(tag => characterTags.includes(tag));
        return isExclude ? !nameMatches && !tagMatches : (!names.length || nameMatches) && (!tags.length || tagMatches);
    };
    const sources = await Promise.all(books.map(async book => {
        const { data } = await readWorldInfoRevision(book, signal);
        const source = book === story.book ? 'memory' : 'lorebook';
        return Object.values(data?.entries ?? {}).filter(row => row && !row.disable && typeof row.content === 'string' && row.content.trim() && applies(row))
            .map(row => ({ source, book, title: row.comment ?? '', text: row.content.trim() }));
    }));
    return sources.flat();
}

/** Review earlier sources and credit older, already-reviewed replies to their own version. */
async function reviewEarlierBonds(job, options, refresh) {
    const { session, story, controller } = job;
    const { agentPrompts } = options;
    const records = [...story.records];
    const legacy = records.filter(record => record.bondsReviewed !== bondReviewVersion);
    const byReview = new Map(legacy.map(record => [record, []]));
    const signal = () => AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]);
    const current = projectStory(story, records);
    const { cast } = current;
    const actors = new Set(current.bondActors ?? []);
    const baseActors = new Set(story.base.bondActors ?? []);
    const books = bondLoreBooks(story);
    const pending = [];
    let size = 0;
    let bonds = normalizeBonds(bondsInRoster(story.base.bonds, bondRoster(cast, [...actors])));
    let failure;
    const attempt = async review => {
        try {
            await review();
        } catch (error) {
            controller.signal.throwIfAborted();
            failure ??= error;
        }
    };
    const analyze = async () => {
        const batchSources = pending.splice(0);
        size = 0;
        if (!batchSources.length) return;
        const batch = batchSources.map(({ record: _record, ...row }, index) => ({ ...row, index }));
        const response = await observeBondHistory(story.profile, cast, bonds, batch, signal(), agentPrompts);
        const updates = readBondHistory(response, batch, undefined, bondRoster(cast, [...actors]));
        for (const update of updates) {
            const record = batchSources[update.message]?.record;
            if (record) byReview.get(record)?.push(update);
            for (const actor of update.pair) {
                actors.add(actor);
                if (!record) baseActors.add(actor);
            }
        }
        bonds = applyBondUpdates(bonds, updates);
    };
    const scan = async sources => {
        for (const row of sources) {
            const pieces = row.text.length > maxBondReviewChars ? splitRecursive(row.text, maxBondReviewChars) : [row.text];
            for (const text of pieces) {
                controller.signal.throwIfAborted();
                if (size + text.length > maxBondReviewChars) await analyze();
                pending.push({ ...row, text });
                size += text.length;
            }
        }
        await analyze();
    };

    if (refresh || needsBondSourceReview(story, options, books)) {
        const notes = story.base.events.filter(row => row.kind !== 'plan').map(row => ({ source: 'timeline', text: row.date + ' · ' + row.text }));
        const last = story.start - 1;
        const earlier = sourceRows(0, story.anchor ? last - 1 : last, false);
        if (story.anchor && isProse(chat[last]) && !chat[last].is_user) {
            const { length, hash } = story.anchor;
            const original = [chat[last].mes, ...(chat[last].swipes ?? [])].find(text => typeof text === 'string'
                && getStringHash(text.slice(0, length)) === hash);
            if (original) earlier.push({ role: 'character', speaker: chat[last].name, text: original.slice(0, length) });
        }
        const sources = [...notes, ...earlier.map(row => ({ ...row, source: 'chat' }))];
        await attempt(() => scan(sources));
        // Lore supplies evidence for the story's roster. Only accepted story prose can introduce someone new.
        await attempt(async () => {
            const lore = await readBondLore(story, books, signal());
            const passages = [...lore, ...sources].flatMap(row => splitRecursive(row.text, 1100).map(text => ({ ...row, text })));
            const focus = focusUntrackedBonds({ ...cast, known: [...cast.known, ...actors] }, [...current.bonds, ...bonds], passages);
            if (focus.focusPairs.length) {
                const response = await observeBondHistory(story.profile, cast, bonds, focus.sources, signal(), agentPrompts, focus.focusPairs);
                bonds = applyBondUpdates(bonds, readBondHistory(response, focus.sources, focus.focusPairs));
            }
        });
    }
    const baseBonds = bonds;
    const reviewedSources = legacy.flatMap(record => sourceRows(record.start, record.end, false).map(row => {
        return { ...row, record, text: row.index === record.end ? row.text.slice(0, record.length) : row.text };
    }));
    await attempt(() => scan(reviewedSources));
    if (active !== job || !owns(session, story) || !sameReviews(selectedReviews(story), records)) return;
    story.base.bonds = retainBackgroundBonds(baseBonds, story.base.bonds);
    story.base.bondActors = [...baseActors];
    if (failure) {
        await saveSettings();
        throw failure;
    }
    for (const [record, updates] of byReview) {
        record.update.bonds.push(...updates);
        record.update.bondActors = [...new Set([...(record.update.bondActors ?? []), ...updates.flatMap(row => row.pair)])];
        record.bondsReviewed = bondReviewVersion;
    }
    story.bondHistoryReviewed = bondReviewVersion;
    story.bondHistoryPromptHash = bondHistoryPromptHash(options);
    story.bondHistoryLoreHash = bondLoreHash(books);
    await saveSettings();
    if (active === job && owns(session, story)) lastRead = { story, note: 'Reviewed earlier relationships.' };
}

async function runUpdates(session, story, manual) {
    const options = trackerOptions();
    if (story.reviewRules) {
        const review = trackerAgentPromptText('review', options.agentPrompts);
        options.agentPrompts = { ...options.agentPrompts, review: review + '\nAuthor rules for this timeline:\n' + story.reviewRules };
    }
    const { features } = options;
    const controller = new AbortController();
    const job = active = { session, story, controller };
    error = '';
    let revision = reviewRevision;
    const retryMissingThought = manual && features.thoughts && story.records.at(-1)?.update.note?.includes(missingThoughtNote) && !nextReview(story);
    notify();
    try {
        if (!retryMissingThought && ((manual && features.bonds) || needsBondHistory(story, options))) {
            job.reviewingBonds = true;
            notify();
            try {
                await reviewEarlierBonds(job, options, manual);
            } catch (e) {
                if (active === job && owns(session, story) && !controller.signal.aborted) {
                    failedHistoryRevision = reviewRevision;
                    emitJob('Some earlier relationship sources could not be reviewed. Use Update now in Extensions to retry.');
                }
            } finally {
                job.reviewingBonds = false;
                if (active === job) notify();
            }
        }
        let reviewSelected = manual;
        while (active === job && owns(session, story) && !waitingForNewMessage && (manual || trackerAutoEnabled(story, options)) && !isGenerating()) {
            reconcile(story);
            const selected = story.records;
            const pending = nextReview(story);
            // Retry from before the selected review so elapsed time is only applied once.
            const replacing = reviewSelected && !pending ? selected.at(-1) : null;
            reviewSelected = false;
            const previous = replacing ? selected.slice(0, -1) : selected;
            const review = replacing ? nextReview(story, previous, replacing.end) : pending;
            if (!review) break;
            revision = reviewRevision;
            const state = projectStory(story, previous);
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]);
            const priorMessages = sourceRows(Math.max(0, review.start - 4), review.start - 1, true)
                .map(row => ({ ...row, text: row.text.slice(-2400) }));
            const repairingThought = retryMissingThought && !!replacing;
            const reviewOptions = { ...options, priorMessages, previous: replacing?.update };
            const update = repairingThought
                ? await retryStoryThought(story.profile, state, review.rows, signal, { ...reviewOptions, update: replacing.update })
                : await observeStory(story.profile, state, review.rows, signal, reviewOptions);
            if (active !== job || !owns(session, story)) return;
            const stillSelected = sameReviews(story.records, selected) && sameReviews(selectedReviews(story), selected)
                && matchesReview(review, reviewCursor(story, previous.at(-1)).start);
            if (!stillSelected && !matchesSavedSwipe(review)) return;
            const next = foldTrackerUpdate(state, update);
            if (replacing && JSON.stringify(projectStory(story, selected).bonds) === JSON.stringify(next.bonds)) update.bonds = replacing.update.bonds;
            const record = { id: repairingThought ? replacing.id : crypto.randomUUID(), previous: previous.at(-1)?.id ?? '',
                bondsReviewed: replacing && (repairingThought || !features.bonds) ? replacing.bondsReviewed : bondReviewVersion,
                start: review.start, end: review.end, length: review.length, digest: review.digest, swipe: review.swipe, update };
            if (stillSelected) {
                story.records.splice(previous.length, replacing ? 1 : 0, record);
            } else {
                story.alternateReviews = [...(story.alternateReviews ?? []).filter(saved => saved !== replacing), record].slice(-maxSavedAlternateReviews);
            }
            await saveSettings();
            if (active !== job || !owns(session, story) || !story.records.includes(record)) return;
            failedRevision = undefined;
            lastRead = { story, note: reviewNote(record) };
            notify();
        }
    } catch (e) {
        if (active === job && owns(session, story) && !controller.signal.aborted) {
            failedRevision = revision;
            if (revision === reviewRevision) {
                emitJob((e.name === 'TimeoutError' ? 'The tracking model took too long.' : (e.message || 'The tracking model didn’t answer.')) + ' Use Update now in Extensions to retry.');
            }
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
    const options = trackerOptions();
    if (!story || active || !trackerReviewEnabled(options)) return;
    if (isGenerating()) { emitJob('Wait for the current reply to finish.'); return; }
    reconcile(story);
    if (!options.features.bonds && !story.records.length && !nextReview(story)) {
        error = '';
        lastRead = { story, note: 'Story Tracker is up to date.' };
        notify();
        return;
    }
    waitingForNewMessage = false;
    void runUpdates(session, story, true);
}

function queueUpdate() {
    if (timer || active || waitingForNewMessage || failedRevision === reviewRevision) return;
    const session = trackerSession();
    const story = trackerStory(session);
    const options = trackerOptions();
    if (story) initializeReviewAnchor(story);
    if (!trackerAutoEnabled(story, options)) return;
    function reviewWhenIdle() {
        timer = null;
        if (!owns(session, story) || active) return;
        // A reply can be received before generation releases the chat.
        if (isGenerating()) {
            timer = setTimeout(reviewWhenIdle, 120);
            return;
        }
        reconcile(story);
        if (trackerAutoEnabled(story, options) && (needsBondHistory(story, options) || nextReview(story))) void runUpdates(session, story, false);
    }
    timer = setTimeout(reviewWhenIdle, 0);
}

export function exportTimeline(story) {
    const { clock, events, cast, bonds } = projectStory(story);
    return { format: trackerFormat, name: story.name, flashbackBook: story.book, clock, events, cast, bonds };
}

/** Use this preset's placement whenever it defines tracker blocks, even when they are unchecked. */
function presetTrackerBlocks(type) {
    if (main_api !== 'openai' || !oai_settings.prompts?.some(prompt => prompt && Object.hasOwn(trackerBlockLabels, prompt.identifier))) return null;
    const order = promptManager?.getPromptOrderForCharacter(promptManager.activeCharacter) ?? [];
    return new Set(order.filter(({ identifier, enabled }) => enabled && Object.hasOwn(trackerBlockLabels, identifier)
        && promptManager.shouldTrigger(promptManager.getPromptById(identifier), type)).map(row => row.identifier));
}

/** Facts are returned for a single writer request, never registered as a global extension prompt. */
export async function prepareTracker(type, signal, skipRecall = false, newUserMessage = null) {
    const { enabled, features, agentPrompts, sendThoughts } = trackerOptions();
    if (!enabled || !Object.values(features).some(Boolean) || !supported.has(type) || !stories().length) return null;
    const session = trackerSession();
    const story = trackerStory(session);
    if (!story) return null;
    const scope = AbortSignal.any([signal, preparation.signal]);
    const placement = presetTrackerBlocks(type);
    // A generation swipe replaces the last reply. Compose from the tracker state preceding that version.
    const last = chat.length - 1;
    const replacing = type === 'swipe' && isProse(chat[last]) && !chat[last].is_user;
    let flashbacks = [];
    let note = '';
    if (!chat_metadata.chloMemory?.configured && features.flashbacks && story.book && !skipRecall && (!placement || placement.has('chlo-tracker-flashbacks'))) {
        try {
            const lastTurn = replacing ? last - 1 : last;
            const turns = sourceRows(Math.max(0, lastTurn - 6), lastTurn, true).slice(-3)
                .map(turn => ({ ...turn, text: turn.text.slice(-4200) }));
            flashbacks = await selectFlashbacks(story, story.book, story.profile, agentPrompts, turns, scope);
        } catch (e) {
            note = e.name === 'TimeoutError' ? 'Flashback search timed out for this reply.' : 'Flashback search wasn’t available for this reply.';
        }
    }
    const valid = () => owns(session, story);
    const current = () => valid() && !scope.aborted;
    if (!current()) return null;
    const selected = selectedReviews(story);
    const records = replacing ? selected.filter(row => row.end < last) : selected;
    const state = projectStory(story, records);
    const review = records.at(-1);
    // Match the preceding assistant reply so an unreviewed swipe cannot send an older thought.
    const shareThoughts = Boolean(sendThoughts && features.thoughts && type === 'normal'
        && newUserMessage?.is_user && !newUserMessage.is_system && chat.at(-1) === newUserMessage
        && review?.update.thoughts?.length && state.thoughts.length
        && !chat[review.end].is_user && (review.length === undefined || review.length === chat[review.end].mes.length)
        && !chat.slice(review.end + 1, -1).some(isProse));
    const blocks = Object.fromEntries(Object.entries(buildTrackerBlocks(state, flashbacks, shareThoughts, features))
        .filter(([id, content]) => content && (!placement || placement.has(id))));
    return { valid, current, story, blocks, features: { ...features, thoughts: shareThoughts && !!blocks['chlo-tracker-cast'] },
        presetBlocks: placement ? blocks : null,
        text: placement ? '' : Object.values(blocks).join('\n\n'), reviewedThrough: records.at(-1)?.end, flashbacks, note };
}

export function trackerPresetContent(prepared) {
    return prepared?.current() && prepared.presetBlocks ? { ...emptyTrackerBlocks, ...prepared.presetBlocks } : emptyTrackerBlocks;
}

/** Called after a successful writer request with its submitted message content. */
export function recordTracker(prepared, prompt) {
    if (!prepared?.current()) return;
    const texts = Array.isArray(prompt) ? prompt.flatMap(({ content } = {}) =>
        Array.isArray(content) ? content.map(part => part?.text) : [content]) : [prompt];
    const sent = Object.keys(prepared.blocks).filter(id => texts.some(text => typeof text === 'string' && text.includes(prepared.blocks[id])));
    const groupLabels = Object.entries({ cast: 'Cast', bonds: 'Bonds', thoughts: 'Thoughts' })
        .filter(([id]) => prepared.features[id]).map(([, label]) => label);
    const labels = sent.map(id => id === 'chlo-tracker-cast' && groupLabels.length < 3 ? groupLabels.join(' & ') : trackerBlockLabels[id]);
    lastDelivery = { story: prepared.story, labels, reviewedThrough: prepared.reviewedThrough,
        recalled: sent.includes('chlo-tracker-flashbacks') ? prepared.flashbacks.map(row => row.title) : [], note: prepared.note };
    notify();
}

export function initTrackerHistory() {
    eventSource.on(event_types.CHAT_CHANGED, () => {
        resetRuntime();
        notify();
        queueUpdate();
    });
    eventSource.on(event_types.APP_READY, queueUpdate);
    eventSource.on(event_types.WORLDINFO_SETTINGS_UPDATED, queueUpdate);
    eventSource.on(event_types.WORLDINFO_UPDATED, queueUpdate);
    eventSource.on(event_types.GENERATION_ENDED, queueUpdate);
    eventSource.on(event_types.MESSAGE_SWIPED, index => {
        reviewRevision++;
        waitingForNewMessage = true;
        clearTimeout(timer);
        timer = null;
        if (active?.reviewingBonds) {
            active.controller.abort();
            active = null;
        }
        const story = trackerStory();
        const turn = chat[index];
        if (story && turn?.swipes?.[turn.swipe_id] !== undefined) {
            reconcile(story);
            const review = story.records.findLast(record => record.end === index);
            error = '';
            lastRead = { story, note: review ? reviewNote(review) : 'No saved tracker review for this swipe.' };
        }
        notify();
    });
    for (const event of [event_types.MESSAGE_RECEIVED, event_types.MESSAGE_SENT,
        event_types.MESSAGE_EDITED, event_types.MESSAGE_DELETED, event_types.MESSAGE_UPDATED]) {
        eventSource.on(event, () => {
            // Retry failed reviews after the transcript changes, once per revision.
            reviewRevision++;
            waitingForNewMessage = false;
            const historyChanged = event === event_types.MESSAGE_DELETED || event === event_types.MESSAGE_EDITED;
            if (active?.reviewingBonds && historyChanged) {
                active.controller.abort();
                active = null;
            }
            queueUpdate();
        });
    }
}

// Manual corrections follow the same review boundary as a corrected clock.
export function reviewedTracker(patch, apply = false, rules) {
    const session = trackerSession();
    const story = trackerStory(session);
    if (!story || !owns(session, story) || trackerFeedback(story).busy) throw new Error('Wait for a linked, idle Story Tracker.');
    if (apply) reconcile(story);
    const before = storySnapshot(story);
    const fields = Object.keys(patch);
    if (rules !== undefined && (typeof rules !== 'string' || rules.length > 6000)) throw new Error('Use up to 6,000 characters for tracker rules.');
    if ((!fields.length && rules === undefined) || fields.some(key => !['clock', 'events', 'cast', 'thoughts', 'bonds'].includes(key))) throw new Error('Unknown tracker field.');
    const { state } = parseTimeline({ ...before, ...patch, name: story.name, format: trackerFormat });
    if (patch.thoughts) state.thoughts = privateThoughts(patch.thoughts.map(({ who, thought }) => ({ who, thought, inferred: true })));
    for (const key of ['events', 'thoughts', 'bonds']) {
        if (fields.includes(key) && (!Array.isArray(patch[key]) || patch[key].length !== state[key].length)) throw new Error('Check the proposed tracker rows.');
    }
    if (fields.includes('cast') && (!Array.isArray(patch.cast?.known) || !Array.isArray(patch.cast?.present))) throw new Error('Supply both cast lists.');
    if (fields.includes('bonds')) fields.push('bondActors');
    const select = data => Object.fromEntries(fields.map(key => [key, data[key]]));
    const review = { id: story.id, digest: getStringHash(JSON.stringify(before)), before: select(before), after: select(state) };
    if (rules !== undefined) {
        review.before.reviewRules = story.reviewRules ?? '';
        review.after.reviewRules = rules;
    }
    if (apply) {
        if (JSON.stringify(review) !== JSON.stringify(apply)) throw new Error('The tracker changed. Ask again.');
        if (fields.length) Object.assign(story, { base: { ...before, ...select(state) }, records: [], alternateReviews: [], ...reviewBoundary() });
        if (rules !== undefined) story.reviewRules = rules;
        resetRuntime();
        save();
    }
    return review;
}
