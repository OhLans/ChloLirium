import { groups, loadGroupChat, selected_group } from '../../group-chats.js';
import { characters, chat, getCurrentChatId } from '../../../script.js';
import { recallRequest } from '../recall/generation.js';
import { summarySchedule } from '../memory-books/model.js';
import { sourceDigest, storyMessages } from '../../../shared/story-memory.js';
import { chapterRequest } from './chapter-request.js';
import { extendedRead } from './agent.js';
import { resolveStories, storyQuestion } from './story-selection.js';

// Display names are discoverable independently of opening transcripts.
// Always resolve a title against the current profile before reading it.
export async function chatDirectory(signal) {
    const { stories } = await recallRequest({}, 'story-catalog', { scope: 'frontend' }, signal);
    const cards = new Map(characters.map(card => [card.avatar, card.name]));
    return {
        characters: stories.map(({ avatar, files }) => ({ name: cards.get(avatar) || avatar.slice(0, -4), titles: files.map(file => file.slice(0, -6)) })),
        groups: groups.map(group => ({ name: group.name, titles: group.chats ?? [] })),
    };
}

export const listingChats = question => /\b(?:list|which|what|show|find|give me)\b.*\b(?:saved |available |my |group )*chats\b(?!.*\b(?:happened|mentioned|said|discussed|about|where|contain|did)\b)|список чатов/iu.test(question)
    && !/\b(?:read|search|compare|summari[sz]e|review|what happened|what did)\b/i.test(question);

const allChats = /\b(?:read|review|search|compare|summari[sz]e|look through)\s+(?:through |across )?(?:all (?:of )?(?:my |the )?(?:saved )?chats|every (?:saved )?chat)(?:[.!?,]|$| (?:and|to|for|looking)\b)/i;
const fullCurrent = /\b(?:read|review|look (?:through|at)|go through|check|summari[sz]e|reread|scan|search)\s+(?:through )?(?:my |the |our |this |current |active |open |entire |whole |full |group )*chat\b(?! (?:list|settings|history with you|with damon))|прочита\p{L}* (?:этот |текущий )?чат\b/iu;
export function asksForChat(question) {
    return fullCurrent.test(question) || allChats.test(question) || listingChats(question);
}

function groupTargets(question, session, all) {
    const normalize = value => ' ' + String(value).toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim() + ' ';
    const text = normalize(question);
    const matches = [];
    for (const group of groups) {
        const files = group.chats ?? [];
        const exact = files.filter(id => text.includes(normalize(id)));
        const named = group.name && text.includes(normalize(group.name));
        const active = session.group && files.includes(session.group) && fullCurrent.test(question);
        if (!all && !exact.length && !named && !active) continue;
        const chosen = all || (named && /\b(?:all|every)\b/i.test(question)) ? files : exact.length ? exact : [active ? session.group : group.chat_id];
        for (const file of chosen) {
            if (file && files.includes(file)) matches.push({ group: group.id, file, title: group.name + ' · ' + file });
        }
    }
    return matches;
}

export async function storyRequest(session, question, signal, topic, exactTitle = '') {
    const last = session.assistant.thread.at(-1);
    const follow = last?.remote
        && (topic === 'story' || /^(?:(?:and|then) )?(?:why|when|what else|tell me more|продолжай|почему)[?!. ]*$/iu.test(question))
        && /^(?:and |what about |then |how about |why|when|what else|tell me more|продолжай|почему|а |и )/iu.test(question)
        && !/\b(?:this|current|active) (?:chat|chapter|story)\b/i.test(question);
    const clarification = last?.clarification;
    const all = allChats.test(question);
    if (listingChats(question)) return;
    if (!follow && !clarification && !asksForChat(question) && topic === 'general' && !/\b(?:read|search|compare|look up)\b|прочита|сравни/iu.test(question)) return;
    if (!clarification && topic === 'settings' && !/\b(?:for|in|of|from)\b|для|в чат/iu.test(question)) return;
    if (!follow && !clarification && !all && !storyQuestion(question)) return;
    const { stories } = await recallRequest({}, 'story-catalog', { scope: 'frontend' }, signal);
    const cards = new Map(characters.map(card => [card.avatar, card.name]));
    const grouped = groupTargets(question, session, all)
        .filter(row => !exactTitle || [row.file, row.title].some(value => value.toLowerCase() === exactTitle.toLowerCase()));
    const targets = exactTitle ? stories.map(row => ({ ...row, files: row.files.filter(file => file.slice(0, -6).toLowerCase() === exactTitle.toLowerCase()) }))
        .filter(row => row.files.length) : all ? stories : resolveStories(question, stories.map(row => ({ ...row, name: cards.get(row.avatar) })), session);
    if (exactTitle && targets.length + grouped.length !== 1) return { clarify: 'Please specify a unique chat title and its character or group.' };
    if (!all && grouped.length && (!targets?.length || targets.clarify || /\bgroup chat\b/i.test(question))) {
        if (grouped.length > 1 && !/\b(?:compare|all|every)\b/i.test(question)) return { clarify: 'Which group chat? ' + grouped.map(row => row.title).join(' · ') };
        const { range } = chapterRequest(question, grouped[0].file, []);
        return { selected: grouped.map(row => ({ ...row, range })) };
    }
    if (targets?.clarify) return targets;
    if (!targets) {
        if (follow) return last.remote;
        return;
    }
    if (clarification && !exactTitle) question = last.question + ' ' + question;
    const selected = all ? grouped : [];
    for (const { avatar, files } of targets) {
        const { chats } = await recallRequest({ avatar }, 'chats', {}, signal);
        const current = files.at(-1);
        const linked = files.slice(0, -1).map(file => ({ file }));
        const request = exactTitle || all ? {} : chapterRequest(question, current, linked);
        const wanted = request.files || (request.chapter ? [request.chapter] : extendedRead(question, linked, current));
        const include = all ? files : wanted || (/\b(?:all|every|across|through|chapters|story|first)\b|все|глав/iu.test(question) ? files : [current]);
        for (const file of include) {
            const row = chats.find(row => row.file === file);
            if (!row?.identity) throw new Error('That story changed. Ask again using its current title.');
            const title = targets.length > 1 ? avatar.slice(0, -4) + ' · ' + file : file;
            selected.push({ avatar, file, title, identity: row.identity, range: request.range });
        }
    }
    if (!selected.length) return { clarify: 'I could not find a saved chat to read.' };
    return { selected, intent: clarification && !exactTitle ? last.question : undefined, settingsOnly: !exactTitle && /\b(?:settings|configuration|reminders?|automatic summaries|auto.summari[sz]e)\b|настройк/iu.test(question) };
}

export async function savedTurns(ref, signal, range = ref.range) {
    if (ref.group != null) {
        if (!groups.some(group => group.id === ref.group && group.chats?.includes(ref.file))) throw new Error('The group chat is no longer available.');
        const rows = selected_group === ref.group && ref.file === getCurrentChatId() ? chat : await loadGroupChat(ref.file, signal);
        const messages = rows[0]?.chat_metadata ? rows.slice(1) : rows;
        if (range && range.end >= messages.length) throw new Error('That range is outside the group chat.');
        const turns = storyMessages(messages, range?.start, range?.end);
        if (!turns.length) throw new Error('No group messages in that selection.');
        return turns;
    }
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
