import { chat, characters, this_chid } from '../../../script.js';
import { accountStorage } from '../../util/AccountStorage.js';
import { extension_settings } from '../../extensions.js';
import { world_names, readWorldInfoRevision } from '../../world-info.js';
import { getStringHash } from '../../../shared/string-hash.js';
import { sourceDigest, storyMessages } from '../../../shared/story-memory.js';
import { memoryEntries } from '../memory-books/book.js';
import { consolidationIndex, levelSettings } from '../memory-books/model.js';
import { summaryProgress } from '../memory-books/index.js';
import { trackerFeedback, trackerOptions, trackerStory, storySnapshot, reviewedTracker } from '../story-tracker/chronicle.js';
import { recallRequest } from '../recall/generation.js';
import { assistantSettings, settingProposal } from './assistant-settings.js';
import { namedBook } from './lorebook-plan.js';
import { bookChanges, bookNames, inspectBooks } from './book-editor.js';
import { checkAssistant } from './assistant-state.js';
import { extensionFor, extensionProposal, extensionSnapshot, applyExtension } from './extension-tools.js';
import { specialistChange } from '../../../shared/damon-specialists.js';
import { routingChoices } from './connection.js';
import { selectedText, replaceSelection } from './targets.js';
import { promptEvidence } from './evidence.js';
import { appearance, reviewAppearance, applyAppearance, presetContext, presetReview, applyPreset } from './frontend.js';
import { flashReview, saveFlash } from './replay.js';
import { bookStoryRequest, continuesTopic } from './context-plan.js';
import { chapterRequest } from './chapter-request.js';

const routineKey = 'damon-routines';
export function routines() {
    return JSON.parse(accountStorage.getItem(routineKey) || '[]');
}
function validateRoutine(name, steps) {
    if (typeof name !== 'string' || !name.trim() || name.length > 80 || !Array.isArray(steps) || steps.length < 1 || steps.length > 20
        || steps.some(step => typeof step !== 'string' || !step.trim() || step.length > 1500)) throw new Error('Give the routine a name and 1–20 short steps.');
}

// Edit a particular saved version, including its position in the list.
export function editRoutine(original, replacement, move = 0) {
    const rows = routines();
    const index = original ? rows.findIndex(row => row.name === original.name) : rows.length;
    if (original && (index < 0 || JSON.stringify(rows[index].steps) !== JSON.stringify(original.steps))) {
        throw new Error('Routine changed. Reopen Routines to review it.');
    }
    if (original) rows.splice(index, 1);
    if (replacement) {
        validateRoutine(replacement.name, replacement.steps);
        if (rows.some(row => normalize(row.name) === normalize(replacement.name))) throw new Error('That routine name is already in use.');
        rows.splice(Math.max(0, index + move), 0, replacement);
    }
    accountStorage.setItem(routineKey, JSON.stringify(rows));
}
const normalize = text => text.trim().toLowerCase().replace(/^(?:run|start|execute)\s+(?:routine\s+)?|[.!]$/gu, '').trim();
export const findRoutine = text => routines().find(row => normalize(row.name) === normalize(text));
export function taskFor(question, target, previous) {
    const request = question.replace(/\btracker agent prompts?\b/ig, 'tracker prompt');
    if (/\b(?:delegate|delegation|one[- ]time (?:agent|specialist)|saved (?:agents?|specialists?))\b/i.test(request)
        || /\b(?:create|design|use|make|propose|run|need|list|edit|update|change|remove|delete|manage|save|add|ask|build|show|start)\b.*\b(?:agents?|specialists?)\b/i.test(request)) return 'specialist';
    if (/\b(?:extensions?|expansions?|plugins?|add-ons?)\b/i.test(request)
        && !/\b(?:lorebooks?|entries|entry)\b/i.test(request)) return extensionFor(request) ? 'extension' : 'frontend';
    if (/\b(?:configure|edit|adjust|change|set up|customize|turn on|turn off)\b.*\bstory (?:memory|tracker)\b/i.test(request)) return 'extension';
    if (/\b(?:guided generations?|tracker (?:settings|prompts?|instructions)|(?:cast|thoughts?|timeline|bonds?|summary|consolidation) prompts?|story memory (?:settings|defaults|response limit|prompts?))\b/i.test(request)) return 'extension';
    if (/\b(?:lavender milk|story tracker)\b/i.test(question) && /\b(?:investigat\w*|resurrect\w*|cast|duplicate\w*|relationship\w*|bonds?|thoughts?|gojo lee)\b/i.test(question)) return 'tracker';
    if (previous === 'tracker' && /\b(?:permanent(?:ly)?|future updates|from now on)\b/i.test(question)) return 'tracker';
    if (/\b(?:private|damon|assistant|behavio[u]?ral) rules?\b/i.test(question)) return 'rules';
    if (/\b(?:your (?:rules|preferences)|remember (?:that|to|my|this)|from now on)\b/i.test(question)
        && !/\b(?:tracker|routine|cast|lorebook|memor(?:y|ies)|summar\w*)\b/i.test(question)) return 'rules';
    if (target?.kind === 'writing') return 'writing';
    if (target?.kind === 'setting') return 'appearance';
    if (previous === 'diagnostic' && /^(?:please )?(?:fix|apply|correct|resolve) (?:everything|all|issues?|\d+|the (?:first|second|third))\b/i.test(question)) return 'diagnostic';
    if (target?.kind === 'book' && !/\bflashback/i.test(question)) return 'books';
    if (target && ['tracker', 'preset'].includes(target.kind)) return target.kind;
    if (!target && /^(?:what (?:is|are)|how (?:do|does|can)|explain)\b/i.test(question)
        && /\b(?:lorebooks?|keywords?|dividers?|entries)\b/i.test(question)
        && !/\b(?:my|this|these|selected|current|open|scan depth|injection depth|lorebook budget)\b/i.test(question)
        && !world_names.some(name => namedBook(question, name))) return 'frontend';
    if (/\b(?:teach|remember|save|create|define|add|update|run|make)\b.*\broutine\b/i.test(question)) return 'routine';
    if (/\bprepare (?:the |my )?next chapter\b/i.test(question)) return 'prepare';
    if (/\b(?:assign|route|model for|connection for|use .+ for (?:my )?(?:flashbacks|summaries|assistant))\b/i.test(question)) return 'routing';
    if (/\b(?:accent colou?r|chat position|move (?:my |the )?chat|lorebook panel|character names?|glow|save .+ theme|injection depth|scan depth|lorebook budget|theme colou?r|interface colou?r)\b|цвет акцента/iu.test(question)) return 'appearance';
    if (/\b(?:tracker|lavender milk)\b/i.test(question) && /\b(?:updating|stopped|broken|troubleshoot\w*|investigat\w*|diagnos\w*|why|fail\w*)\b/i.test(question)
        || /трекер\p{L}*.*не (?:работает|обновляется)|не (?:работает|обновляется).*трекер/iu.test(question)) return 'tracker';
    if (/\b(?:compare|cross[- ]?reference|check against)\b/i.test(question) && /\bchapters?\b/i.test(question)
        && /\b(?:lorebooks?|entries|entry)\b/i.test(question) && world_names.some(name => namedBook(question, name))) return 'books';
    if (/\b(?:investigat\w*|diagnos\w*|health check|audit|check)\b.*\b(?:memory system|memory(?! settings)|index|qdrant)\b|\b(?:check everything|health check|memory system)\b/i.test(question)) return 'diagnostic';
    if (/\b(?:what was sent|inspect.*prompt|last (?:generation|prompt|reply)|actual prompt|keeps? (?:bringing|mentioning|repeating)|activated|injected|outside (?:the )?context|extra tokens|prompt inspector|prompt history)\b/i.test(question)) return 'prompt';
    if (/\bflashbacks?\b/i.test(question) && /\b(?:create|make|edit|rewrite|draft|test|refine|replay|cues?|instructions|generate|add)\b/i.test(question)) return 'flashback';
    if (/\b(?:tracker|active cast|reconstruct (?:the )?timeline|relationship values|everyone.s thoughts|bonds?|missing NPCs?|sparks?)\b/i.test(question) && !/\bopen (?:the )?tracker\b/i.test(question)) return 'tracker';
    if (/\b(?:presets?|temperature|top[_ -]?p|frequency penalty|presence penalty|prompt block|writing.style instructions|repetitive|instructions? that (?:encourage|make)|model.+dialogue for my persona)\b/i.test(question)) return 'preset';
    if (/\b(?:lorebooks|entries|entry|lorebook|keywords?|dividers?)\b/i.test(question)
        && /\b(?:merge|compare|deduplicate|expand|extend|update|rewrite|outdated|constant|conditional|organize|organise|activation|dividers?|keywords?|shorten|condense|correct|compress|modify|edit|reorder)\b/i.test(question)
        && !/\b(?:which|could we|can we)\b.*\bshorten\b/i.test(question)) return 'books';
    if (/\blorebooks\b.*\b(?:duplicates?|contradict\w*|inconsistent)\b/i.test(question)) return 'books';
    if (/\bcompare\b/i.test(question) && world_names.filter(n => namedBook(question, n)).length >= 2) return 'books';
    if (continuesTopic(question) && previous && !['frontend', 'prepare', 'writing', 'routine'].includes(previous)) return previous;
}

export function extendedRead(question, linked, current) {
    const files = [...linked.map(row => row.file).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), current];
    const last = question.match(/\b(?:last|latest|past) (one|two|three|four|five|\d+) chapters?\b/i);
    if (last) {
        const n = Number(last[1]) || ['', 'one', 'two', 'three', 'four', 'five'].indexOf(last[1].toLowerCase());
        if (n < 1 || n > files.length) throw new Error('Review your chapter links before requesting that range.');
        return files.slice(-n);
    }
    if (/\b(?:all (?:[\p{L}\d_-]+ ){0,3}chapters|every (?:linked )?chapter|first (?:find out|learn\w*|hear\w*|discover\w*)|actually know|promis\w*|unresolved commitments|consistent with (?:his|her|their) previous)\b/iu.test(question)) return files;
}

export function messageTarget(target) {
    if (target?.kind !== 'message') return;
    const turn = storyMessages(chat, target.index, target.index)[0];
    if (!turn || getStringHash(turn.text) !== target.digest) throw new Error('The selected message changed.');
    return turn;
}

function selectedFixes(question, previous) {
    if (!previous?.issues?.length || !/\b(fix|apply|resolve|correct)\b/i.test(question)) return;
    const exclusion = question.match(/\b(?:except|skip|excluding|leave out)\b(.+)/i);
    const listed = new Set((exclusion?.[1] ?? question).toLowerCase().match(/\d+|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth/g)?.map(n =>
        Number(n) || ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'].indexOf(n)));
    if (exclusion && !listed.size) throw new Error('Specify the numbers to exclude.');
    if (!listed.size && !/\b(all|everything)\b/i.test(question)) return;
    const fixes = previous.issues.filter((issue, i) => issue.settings && (!listed.size || listed.has(i + 1) !== !!exclusion));
    const patch = {};
    for (const { settings } of fixes) {
        for (const [k, v] of Object.entries(settings)) {
            if (Object.hasOwn(patch, k) && patch[k] !== v) throw new Error('These fixes conflict. Choose one issue at a time.');
            patch[k] = v;
        }
    }
    return { patch, numbers: fixes.map(issue => previous.issues.indexOf(issue) + 1) };
}

async function diagnose({ session, settings, signal, linked, book }, input, prepare) {
    const scope = linked.length ? await recallRequest(session, 'index-status', {}, signal).catch(() => ({ status: 'Unavailable' })) : { chapters: [] };
    const progress = await summaryProgress(session, signal);
    const character = characters[this_chid]?.data?.extensions?.world;
    const names = [...new Set([settings.book, book, character, session.metadata.world_info, settings.flashbook].filter(name => world_names.includes(name)))];
    const catalog = [];
    let consolidation;
    for (const name of names) {
        const { data } = await readWorldInfoRevision(name, signal);
        if (name === settings.book) {
            const { groups } = consolidationIndex(memoryEntries(data));
            consolidation = [1, 2].map(tier => ({ tier, available: groups[tier].length, required: levelSettings(extension_settings.chloMemoryBooks ?? {}, tier).count }));
        }
        catalog.push({ name, entries: Object.values(data.entries).map(({ uid, comment, key, constant, disable, content }) =>
            ({ uid, comment, key, constant, disable, content: prepare && name === (character || book) ? content : undefined })) });
    }
    Object.assign(input, { catalog, consolidation, progress, tracker: trackerStory() && storySnapshot(trackerStory()),
        linked: linked.map(row => row.file), archive: scope, currentIsLive: true, retrieval: settings.automatic, qdrant: settings.qdrant,
        prompts: promptEvidence(session.metadata), recent: storyMessages(chat).slice(prepare ? -8 : -2) });
    const next = progress.next;
    const draft = prepare && next && settings.book ? { book: settings.book, range: next, digest: sourceDigest(storyMessages(chat, next.start, next.end)) } : undefined;
    return { progress, draft, consolidation, indexed: scope.chapters?.filter(c => c.state === 'indexed').length, linked: linked.length };
}

function sampleWindows(chapters) {
    const windows = [];
    for (const { file, turns } of chapters.slice(-8)) {
        const ends = turns.flatMap((row, i) => row.user ? [i] : []);
        const size = Math.min(ends.length, Math.max(1, Math.floor(8 / chapters.length)));
        for (let i = 1; i <= size; i++) {
            const end = ends[Math.ceil(i * ends.length / size) - 1];
            const rows = turns.slice(Math.max(0, end - 3), end + 1);
            windows.push({ file, start: rows[0].index, end: rows.at(-1).index, digest: sourceDigest(rows),
                turns: rows.map(row => ({ speaker: row.speaker, text: row.text.slice(-550) })) });
        }
    }
    return windows;
}

export async function runTask(ctx) {
    const { task, session, question, target, book, settings, single, history, linked, signal, story, mode, read, previous } = ctx;
    const input = { question, stage: 'tool-' + task, history, target, mode, selectedMessage: messageTarget(target) };
    if (story && !ctx.requestedStory) input.current = session.file;
    const result = { task, sources: [] };
    if (task === 'frontend' && session.group && story) {
        input.current = session.group;
        input.recent = storyMessages(chat).slice(-8);
    }
    if (task === 'frontend' && ctx.appHelp) input.tools = ['Lorebooks', 'Presets', 'Interface', 'Story Tracker defaults', 'Guided Generations', 'Story Memory prompts', 'Personal memory', 'Tools → Routines', 'Rules', 'Agents'];
    if (task === 'extension') {
        input.extension = result.extension = extensionFor(question) || previous?.extension;
        input.extensionSettings = await extensionSnapshot(input.extension, question);
    }
    if (task === 'specialist') {
        input.agents = session.assistant.agents ?? [];
        input.connections = [['', 'Damon'], ...(await routingChoices(signal)).filter(([id]) => id)];
        const named = world_names.filter(name => namedBook(question, name));
        input.selectedBook = named.length ? (named.length === 1 ? named[0] : '') : book;
    }
    let books, flash, windows;
    if (ctx.profiles) input.profiles = ctx.profiles;
    if (['diagnostic', 'prepare', 'routing', 'flashback', 'prompt'].includes(task)) input.settings = assistantSettings(session);
    if (task === 'routine') input.routines = routines().map(r => r.name);
    if (task === 'routing') Object.assign(input, { connections: await routingChoices(signal), shared: settings.profile, plan: session.assistant.plan?.name, assistantProfile: session.assistant.profile });
    if (task === 'appearance') {
        input.appearance = appearance();
        if (!session.frontend && target?.kind === 'setting' && target.memory) input.settings = assistantSettings(session);
    }
    if (task === 'preset' || task === 'prompt' && ctx.share) input.configuration = presetContext(question);
    if (task === 'prompt') {
        input.prompts = promptEvidence(session.metadata, ctx.share);
        if (ctx.share && input.prompts[0]?.messages !== ctx.share) throw new Error('The latest prompt changed. Review it before sharing.');
        input.sharedPrompt = !!ctx.share;
        input.retrieval = { mode: settings.automatic, qdrant: settings.qdrant };
        input.recent = storyMessages(chat).slice(-2);
        if (ctx.share) {
            const names = [...new Set(input.prompts[0]?.lore.map(row => row.book).filter(name => world_names.includes(name)))];
            if (names.length && names.length <= 8) {
                books = await inspectBooks(session, names, null, signal);
                input.activated = books.contents.map(b => ({ book: b.book, entries: b.entries.filter(row =>
                    input.prompts[0].lore.some(item => item.book === b.book && String(item.uid) === row.uid)) }));
                books.contents = input.activated;
            }
        }
    }
    if (task === 'books') {
        const continuation = previous?.task === 'books' && previous.books && continuesTopic(question)
            && !/\blorebooks?\b/i.test(question) && !world_names.some(n => namedBook(question, n));
        const focus = target?.kind === 'book' ? { ...target, book: target.book || settings.book } : continuation && previous.bookFocus;
        if (focus) result.bookFocus = { book: focus.book, uid: focus.uid };
        const names = focus ? [focus.book] : continuation ? previous.books : bookNames(question, book);
        books = await inspectBooks(session, names, focus, signal);
        input.books = books.contents;
        result.books = names;
    }
    if (['diagnostic', 'prepare'].includes(task)) result.checklist = await diagnose(ctx, input, task === 'prepare');
    if (task === 'writing') input.selection = selectedText(target);
    if (ctx.trackerStatus) {
        const timeline = trackerStory();
        const { enabled, features, includePreset, sendThoughts } = trackerOptions();
        const feedback = trackerFeedback(timeline);
        input.extensionSettings = { enabled, features, includePreset, sendThoughts };
        input.trackerStatus = { linked: !!timeline, automatic: !!timeline && timeline.automatic !== false,
            busy: !!feedback.busy, reviewError: !!feedback.error, reviews: timeline?.records.length ?? 0,
            reviewedThrough: timeline?.records.at(-1)?.end, latestMessage: chat.length - 1 };
        input.mode = 'ask';
    } else if (task === 'tracker') {
        input.tracker = trackerStory() && structuredClone(storySnapshot(trackerStory()));
        input.trackerRules = trackerStory()?.reviewRules ?? '';
        if (/\b(?:investigat\w*|resurrect\w*|why|diagnos\w*|troubleshoot\w*|updating|stopped|broken|fail\w*)\b/i.test(question)) input.extensionSettings = await extensionSnapshot('tracker', question);
    }
    if (ctx.requestedStory) {
        const { readings, passages, settings } = ctx.requestedStory;
        result.readings = readings;
        input.reading = readings.map(({ file, count, kind, start, end }) => ({ file, count, kind, start, end }));
        input.passages = passages;
        if (settings.length) input.savedSettings = settings;
    } else if (!session.frontend && story && ['books', 'writing', 'tracker', 'flashback'].includes(task)) {
        const replay = task === 'flashback' && previous?.proposal?.tool === 'flashback' && /^Refine this flashback from the replay\./i.test(question)
            ? previous.proposal : undefined;
        const scope = task === 'books' ? bookStoryRequest(question) : question;
        const request = replay ? {} : chapterRequest(scope, session.file, linked);
        const files = request.files || (request.chapter ? [request.chapter] : extendedRead(scope, linked, session.file));
        const chapters = [];
        for (const file of files ?? [session.file]) chapters.push({ file, turns: await read(session, file, request.range, signal) });
        if (task === 'flashback') {
            if (!world_names.includes(settings.flashbook)) throw new Error('Choose a Flashback Lorebook first.');
            flash = await readWorldInfoRevision(settings.flashbook, signal);
            input.flashbacks = Object.values(flash.data.entries).filter(e => e?.chloFlashback)
                .map(e => ({ uid: e.uid, title: e.comment, content: e.content, ...e.chloFlashback }));
            if (replay) {
                if (replay.book !== settings.flashbook) throw new Error('The flashback book changed. Start another test.');
                windows = [];
                for (const test of replay.tests) {
                    const { file, start, end, digest } = test;
                    if (file !== session.file && !linked.some(link => link.file === file)) throw new Error('Review your chapter links before replaying.');
                    const rows = await read(session, file, { start, end }, signal);
                    if (sourceDigest(rows) !== digest) throw new Error('A scene changed. Start another test.');
                    windows.push({ file, start, end, digest, turns: rows.map(row => ({ speaker: row.speaker, text: row.text.slice(-550) })) });
                }
                input.previousFlashback = replay.patch;
            } else windows = sampleWindows(chapters);
            input.windows = windows;
        }
        if (files) {
            input.reading = chapters.filter(c => c.turns.length).map(({ file, turns }) => ({ file, kind: request.range ? 'range' : 'chapter',
                count: turns.length, start: turns[0].index, end: turns.at(-1).index }));
            input.passages = chapters.flatMap(({ file, turns }) => turns.map(row => ({ file, ...row })));
            result.readings = input.reading.map(row => ({ ...row, digest: sourceDigest(chapters.find(c => c.file === row.file).turns) }));
        } else input.recent = chapters[0].turns.slice(task === 'tracker' ? -12 : -4);
    }
    const fixes = task === 'diagnostic' && mode !== 'ask' && selectedFixes(question, ctx.previous);
    if (fixes) {
        const changes = settingProposal(fixes.patch, input.settings, world_names);
        return { ...result, proposal: changes, answer: changes ? 'Review settings for findings ' + fixes.numbers.join(', ') +
            '. Other findings remain untouched.' : 'No selected findings have a supported settings fix. Ask for the specific change in the relevant tool.' };
    }
    if (task === 'appearance' && /\b(?:where|show|locate|find)\b/i.test(question)) {
        const guide = /injection depth/i.test(question) ? 'injection' : /scan depth/i.test(question) ? 'scan' : /lorebook budget/i.test(question) ? 'budget' : null;
        if (guide) return { ...result, guide, answer: guide === 'injection' ? 'Look for Depth in the entry row or under Activation on a narrow screen. Choose an in-chat position to enable it.'
            : 'Open Lorebooks → Settings → ' + (guide === 'scan' ? 'Scan depth.' : 'Context budget.') };
    }
    const response = input.passages?.length || task === 'books' ? await ctx.longRead(input) : await single(input);
    if (result.readings) result.citations = ctx.verifiedCitations(response, input.passages, result.readings);
    if (response.parts) result.parts = response.parts;
    if (response.reviewOnly) result.reviewOnly = true;
    result.answer = response.answer;
    if (task === 'diagnostic' && Array.isArray(response.issues)) {
        result.issues = response.issues.slice(0, 20).map(row => {
            const issue = { title: String(row?.title || '').slice(0, 160) };
            if (row?.settings && Object.keys(row.settings).every(k => !k.endsWith('Route'))) {
                try { issue.settings = settingProposal(row.settings, input.settings, world_names)?.changes; } catch { /* Advice only. */ }
            }
            return issue;
        });
    }
    const change = response.proposal;
    if (!change || input.mode === 'ask' || task === 'prepare') return result;
    if (task === 'diagnostic' && !/\b(fix|apply|correct|resolve|change|set)\b/i.test(question)) return result;
    checkAssistant(session);
    let proposal;
    if (task === 'specialist' && change.specialist) {
        const changeSet = specialistChange({ ...change.specialist, book: input.selectedBook }, input.agents, session.frontend);
        if (changeSet.agent && !input.connections.some(([id]) => id === changeSet.agent.connection)) throw new Error('Choose an available agent connection.');
        proposal = { tool: 'specialist', change: changeSet };
    } else if (task === 'rules' && typeof change.rules === 'string' && change.rules.length <= 6000) {
        proposal = { tool: 'rules', change: { before: session.assistant.rules ?? '', rules: change.rules } };
    } else if (task === 'extension' && change.extension) {
        proposal = extensionProposal(input.extension, input.extensionSettings, change.extension);
    } else if (task === 'writing' && Array.isArray(change.variants)) {
        const variants = change.variants.filter(s => typeof s === 'string' && s.trim() && s.length <= 24000).slice(0, 4);
        if (variants.length) proposal = { tool: 'writing', title: 'Replace in composer', target, variants };
    } else if (books && change.books) proposal = await bookChanges(change.books, books, question);
    else if (task === 'tracker' && (change.tracker || change.trackerRules !== undefined)) {
        const patch = change.tracker ?? {};
        const review = reviewedTracker(patch, false, change.trackerRules);
        if (!input.tracker || review.digest !== getStringHash(JSON.stringify(input.tracker)) || input.trackerRules !== (trackerStory()?.reviewRules ?? '')) throw new Error('The tracker changed while reading. Request a fresh review.');
        proposal = { tool: task, title: 'Story Tracker · this timeline', patch, review, rules: change.trackerRules };
    } else if (task === 'appearance' && change.appearance) proposal = reviewAppearance(change.appearance);
    else if (task === 'appearance' && ['scan', 'budget', 'injection', 'appearance'].includes(change.guide)) proposal = { tool: 'guide', guide: change.guide };
    else if (input.configuration && change.preset) proposal = presetReview(change.preset, input.configuration).review;
    else if (task === 'flashback' && change.flashback) proposal = flashReview(change.flashback, settings.flashbook, flash, windows);
    else if (task === 'routine' && change.routine) {
        const { name, steps } = change.routine;
        validateRoutine(name, steps);
        proposal = { tool: task, title: 'Save routine · ' + name, before: findRoutine(name)?.steps ?? null, patch: { name, steps } };
    } else if (task === 'routine' && typeof change.run === 'string' && findRoutine(change.run)) proposal = { tool: 'run', name: change.run };
    else if (input.settings && change.settings) {
        if (task !== 'routing' && Object.keys(change.settings).some(k => k.endsWith('Route'))) throw new Error('Request a connection change separately.');
        proposal = settingProposal(change.settings, input.settings, world_names, input.connections);
    }
    return { ...result, proposal };
}

export async function applyTask(item, choice = 0, session) {
    const { proposal: p } = item;
    switch (p.tool) {
        case 'appearance': return applyAppearance(p);
        case 'tracker': return reviewedTracker(p.patch, p.review, p.rules);
        case 'extension': return applyExtension(session, p);
        case 'preset': return applyPreset(p, item.question);
        case 'writing': return replaceSelection(p.target, p.variants[choice]);
        case 'flashback': return saveFlash(session, p);
        case 'routine': {
            const original = findRoutine(p.patch.name);
            if (JSON.stringify(original?.steps ?? null) !== JSON.stringify(p.before)) throw new Error('Routine changed. Request a fresh review.');
            editRoutine(original, p.patch);
            return;
        }
        default: throw new Error('Unsupported action.');
    }
}
