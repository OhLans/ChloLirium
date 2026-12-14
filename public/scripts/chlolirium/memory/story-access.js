import { characters } from '../../../script.js';
import { recallRequest } from '../recall/generation.js';
import { summarySchedule } from '../memory-books/model.js';
import { sourceDigest } from '../../../shared/story-memory.js';
import { sameOrigin } from './assistant-state.js';
import { chapterRequest } from './chapter-request.js';
import { extendedRead } from './agent.js';
import { resolveStories, storyQuestion } from './story-selection.js';

// Resolve titles locally. A model never sees the catalog or chooses filenames.
export async function storyRequest(session, question, signal, topic) {
    const last = session.assistant.thread.at(-1);
    const follow = last?.remote && sameOrigin(session, last)
        && (topic === 'story' || /^(?:(?:and|then) )?(?:why|when|what else|tell me more|продолжай|почему)[?!. ]*$/iu.test(question))
        && /^(?:and |what about |then |how about |why|when|what else|tell me more|продолжай|почему|а |и )/iu.test(question)
        && !/\b(?:this|current|active) (?:chat|chapter|story)\b/i.test(question);
    const clarification = last?.clarification && sameOrigin(session, last);
    if (!follow && !clarification && topic === 'general' && !/\b(?:read|search|compare|look up)\b|прочита|сравни/iu.test(question)) return;
    if (!clarification && topic === 'settings' && !/\b(?:for|in|of|from)\b|для|в чат/iu.test(question)) return;
    if (!follow && !clarification && !storyQuestion(question)) return;
    const { stories } = await recallRequest({}, 'story-catalog', { scope: 'frontend' }, signal);
    const cards = new Map(characters.map(card => [card.avatar, card.name]));
    const targets = resolveStories(question, stories.map(row => ({ ...row, name: cards.get(row.avatar) })), session);
    if (targets?.clarify) return targets;
    if (!targets) {
        if (follow) return { ...last.remote, previous: last };
        return;
    }
    if (clarification) question = last.question + ' ' + question;
    const selected = [];
    for (const { avatar, files } of targets) {
        const { chats } = await recallRequest({ avatar }, 'chats', {}, signal);
        const current = files.at(-1);
        const linked = files.slice(0, -1).map(file => ({ file }));
        const request = chapterRequest(question, current, linked);
        const wanted = request.files || (request.chapter ? [request.chapter] : extendedRead(question, linked, current));
        const include = wanted || (/\b(?:all|every|across|through|chapters|story|first)\b|все|глав/iu.test(question) ? files : [current]);
        for (const file of include) {
            const row = chats.find(row => row.file === file);
            if (!row?.identity) throw new Error('That story changed. Ask again using its current title.');
            const title = targets.length > 1 ? avatar.slice(0, -4) + ' · ' + file : file;
            selected.push({ avatar, file, title, identity: row.identity, range: request.range });
        }
    }
    return { selected, intent: clarification ? last.question : undefined, settingsOnly: /\b(?:settings|configuration|reminders?|automatic summaries|auto.summari[sz]e)\b|настройк/iu.test(question) };
}

export async function savedTurns(ref, signal, range = ref.range) {
    const { turns } = await recallRequest(ref, 'story-read', { identity: ref.identity, range }, signal);
    if (!turns.length) throw new Error('No story messages in that selection.');
    return turns;
}

export async function readStories({ selected, settingsOnly }, signal) {
    const passages = [], readings = [], settings = [];
    for (const ref of selected) {
        const { title: file, identity, range } = ref;
        if (settingsOnly) {
            const saved = await recallRequest(ref, 'story-read', { identity, settingsOnly }, signal);
            settings.push({ file, ...saved.settings, ...summarySchedule(saved.settings) });
            continue;
        }
        const turns = await savedTurns(ref, signal);
        readings.push({ file, ref, digest: sourceDigest(turns), kind: range ? 'range' : 'chapter',
            start: turns[0].index, end: turns.at(-1).index, count: turns.length });
        for (const { index, speaker, user, text } of turns) passages.push({ file, index, speaker, role: user ? 'user' : 'character', text });
    }
    return { readings, passages, settings };
}
