import { characters, chat, this_chid } from '../../../script.js';
import { defaultVoice, sourceDigest, storyMessages } from '../../../shared/story-memory.js';
import { getCurrentUserHandle } from '../../user.js';
import { accountStorage } from '../../util/AccountStorage.js';
import { preferences } from './story.js';

export const lengths = {
    Brief: 'A sentence or two. Offer details only if requested.',
    Conversational: 'One short paragraph or up to three short bullets. Expand on request.',
    Detailed: 'Give the key evidence and practical options with the answer.',
    Comprehensive: 'Cover all relevant findings and sources, grouped by subject.',
};
const defaults = {
    voice: defaultVoice,
    length: 'Conversational', quiet: false, summary: true, chapter: true, merge: true,
    flash: true, continuity: true, verifyRecall: true, summarySize: 1000, snooze: 5,
};

function read(key) {
    try {
        return JSON.parse(accountStorage.getItem(key)) || {};
    } catch {
        return {};
    }
}

export const companion = () => ({ ...defaults, ...read('damon:companion') });
export function setCompanion(change) {
    accountStorage.setItem('damon:companion', JSON.stringify({ ...companion(), ...change }));
}

export function replyStyle() {
    const { voice, length } = companion();
    if (voice === defaults.voice && length === defaults.length) return;
    return { voice, length: lengths[length] || lengths.Conversational };
}

function chapterKey(session) {
    return 'damon:chapter:' + sourceDigest([session.group || session.avatar, session.file, session.metadata.integrity]);
}

// Account settings save on a debounce. Keep the widget inbox synchronous so
// reloading immediately after opening a notification cannot mark it unread.
export function reminderState(session, records) {
    const key = chapterKey(session) + ':inbox:' + getCurrentUserHandle();
    try {
        if (records) localStorage.setItem(key, JSON.stringify(records));
        else return JSON.parse(localStorage.getItem(key)) || {};
    } catch {
        return localOptions(session, records ? { reminders: records } : undefined).reminders || {};
    }
}

export function localOptions(session, change) {
    const key = chapterKey(session);
    const options = read(key);
    if (change) accountStorage.setItem(key, JSON.stringify(Object.assign(options, change)));
    return options;
}

export function destinations(session) {
    if (session.frontend) return {};
    const settings = preferences(session);
    const card = !session.group && characters[this_chid]?.data?.extensions?.world;
    const main = localOptions(session).main || card || '';
    return { main, flash: settings.flashbook || '', memory: settings.book || '' };
}

export function whereabouts(session, view) {
    const { character, persona, story, group, panel, section, book, uid } = view || {};
    return { character, persona, story, group, panel, section, book, uid, chapter: session.file,
        access: session.access, lorebooks: destinations(session) };
}

// Bind the inbox item to a particular version of a turn. Never persist the
// passage itself in local storage, and never resolve it in another chapter.
export function reminderSource(session, kind, expected, restoring = false) {
    if (session.frontend) return;
    const record = reminderState(session)[kind];
    if (!record || (expected && expected !== record.id) || (!restoring && record.resume !== undefined)) return;
    const { start, end, index, offset = 0, length = 3600, id, book } = record;
    if (![start, end, index, offset, length].every(Number.isSafeInteger) || start < 0 || index < start || index >= end
        || end > chat.length || offset < 0 || length <= 0 || length > 3600) return;
    if (sourceDigest([start, chat.slice(start, end).map(t => t.mes)]) !== id
        || sourceDigest(destinations(session)[kind === 'flash' ? 'flash' : 'main']) !== book) return;
    const row = storyMessages(chat, index, index)[0];
    if (!row) return;
    const text = row.text.slice(offset, offset + length);
    const clean = text.replace(/\s+/g, ' ').trim();
    const preview = clean.length > 150 ? clean.slice(0, 147) + '…' : clean;
    return { ...row, text, preview, id, time: record.time };
}

function reminderAnswer(question, session) {
    if (session.frontend || !/^(?:hey,? )?(?:damon[,! ]+)?(?:(?:what|which) (?:past |earlier )?(?:scene|flashback|passage|message|memory|reminder|event)(?: (?:do you mean|was that|are you (?:referring to|talking about)))?|what (?:do you mean|triggered (?:that|this)(?: (?:notification|reminder))?)|why did you (?:flag|suggest) (?:that|this|it)|какую сцену|какая сцена|что за (?:сцена|фл[еэ]шб[еэ]к))[?!. ]*$/iu.test(question)) return;
    const prefs = companion();
    if (prefs.quiet) return;
    const kinds = /flashback|memory|фл[еэ]шб/iu.test(question) ? ['flash'] : ['flash', 'continuity'];
    const matches = kinds.filter(k => prefs[k]).map(kind => ({ kind, row: reminderSource(session, kind) }))
        .filter(item => item.row).sort((a, b) => b.row.time - a.row.time);
    if (!matches.length) {
        if (/^(?:what|which) (?:scene|flashback)[?!. ]*$/i.test(question)) return 'I don’t have an active scene reminder here. Which moment did you mean?';
        return;
    }
    const { kind, row } = matches[0];
    const reason = kind === 'flash' ? 'This passage describes an earlier incident. I flagged it for comparison with the flashback book.'
        : 'I flagged this passage for a continuity check.';
    return 'I meant ' + row.speaker + ' in message #' + row.index + '. “' + row.preview + '”\n\n' + reason + ' Nothing was saved to the Lorebook.';
}

export function localAnswer(question, session, view, thread, dialogue = thread) {
    const reminder = reminderAnswer(question, session);
    if (reminder) return reminder;
    if (/^(?:hey,? )?(?:damon[,! ]+)?(?:what (?:sources|chapters|messages|books) did you (?:use|read|see|check)|what did you (?:read|use)|how many tokens did (?:you|that|it) (?:use|take|cost)|why did you use (?:so many|that many) tokens)(?: (?:for (?:that|this|your last (?:answer|reply))|last time|just now))?[?!. ]*$/iu.test(question)) {
        const last = dialogue.findLast(row => row.receipt?.usage);
        if (!last) return 'I have no recorded request here yet.';
        const { usage, activity = [], consulted = [] } = last.receipt;
        const sources = activity.flatMap(step => (step.chapters || []).map(row => row.file + ' · ' + row.messages + (row.excerpt ? ' (excerpt)' : '')));
        const shares = Object.entries(usage.split?.shares ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
        const largest = shares[0] ? ['Largest estimated input · ' + shares[0][0] + ' (≈' + shares[0][1].toLocaleString() + ' tokens).'] : [];
        return ['My last model request used ' + (usage.estimated ? 'about ' : '') + usage.tokens.toLocaleString() + ' tokens across ' +
            usage.requests + (usage.requests === 1 ? ' call.' : ' calls.'), ...largest, ...new Set([...consulted, ...sources])].join('\n');
    }
    if (/^(?:who are you|what (?:can you do|tools (?:can you use|do you have)|do you have access to|are you doing))(?: here| right now| in this chat)?[?!. ]*$/i.test(question)) {
        const mode = session.access === 'ask' ? 'Ask mode is read-only.' : 'I’ll show you each continuity edit before saving it.';
        return session.frontend ? 'I’m your private assistant. I can check settings, discuss saved stories and help with Lorebooks. Open a character chat to review its continuity.'
            : 'I’m your private story editor for ' + session.file.replace(/\.jsonl$/, '') + '. I can find passages, check continuity, and draft flashbacks or summary updates. ' + mode;
    }
    if (/^(?:hey,? damon[,! ]+)?(?:where are (?:we|you|we at)(?: right now)?|(?:what|which) (?:character|chat|chapter|story|panel|lorebooks?|books?|mode) (?:am i|are (?:we|you)|is (?:open|active|linked)|are (?:linked|connected|active))(?: (?:in|on|using|working on|looking at|with|for this (?:story|chat)|right now|currently|now))*|what(?:'s| is) (?:my |the )?(?:current|active) (?:chat|story|chapter|character|mode|workspace))[?!. ]*$/i.test(question)) {
        const { character, panel, chapter, lorebooks, access } = whereabouts(session, view);
        const here = [session.frontend ? 'Home' : character, chapter, panel, access].filter(Boolean).join(' · ');
        return session.frontend ? here : here + '\nMain — ' + (lorebooks.main || 'unassigned')
            + '\nStory Memory — ' + (lorebooks.memory || 'unassigned') + '\nFlashbacks — ' + (lorebooks.flash || 'unassigned');
    }
    if (/^(?:what|which (?:changes|edits|suggestions)) (?:did (?:i|we|you)|have (?:i|we|you)) (?:already )?(?:approve|defer|apply|reject|dismiss|postpone|accept)\w*(?: (?:here|so far|in this (?:chat|chapter)))?[?!. ]*$/i.test(question)) {
        const decisions = thread.flatMap(item => item.continuity?.rows.filter(row => row.status) ?? []);
        return decisions.map(row => row.status + ' — ' + row.title).join('\n') || 'No continuity decisions recorded here yet.';
    }
}
