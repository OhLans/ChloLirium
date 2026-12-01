import {
    addOneMessage, characters, chat, chat_metadata, deleteSwipe, event_types, eventSource, getPastCharacterChats,
    getRequestHeaders, max_context, messageEditMove, refreshSwipeButtons, saveChatConditional, swipe, syncMesToSwipe, this_chid, updateMessageBlock,
} from '../../../script.js';
import { SWIPE_DIRECTION, SWIPE_SOURCE } from '../../constants.js';
import { editGroup, getGroupPastChats, groups, selected_group } from '../../group-chats.js';
import { power_user } from '../../power-user.js';
import { SlashCommandParser } from '../../slash-commands/SlashCommandParser.js';
import { uuidv4 } from '../../utils.js';
import { checkWorldInfo, loadWorldInfo, METADATA_KEY, selected_world_info, world_info, world_names } from '../../world-info.js';
import { asPipe, getProperty, keysFrom, truth } from './expression.js';
import { argsList, evaluateExpression, executeBody, flag, isClosure, register } from './runtime.js';

function messageIndex(value) {
    const index = value === undefined || value === '' ? -1 : Number(value);
    return index < 0 ? chat.length + index : index;
}

function messagesIn(value) {
    if (!value) return chat.map((_, index) => index);
    const match = /^(-?\d+)\s*-\s*(-?\d+)?$/.exec(value);
    if (!match) return [messageIndex(value)].filter(index => Number.isInteger(index) && !!chat[index]);
    const start = Math.max(0, messageIndex(match[1]));
    const end = Math.min(chat.length - 1, messageIndex(match[2]));
    return start > end ? [] : Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

const getByPath = (value, path) => path === undefined ? value : keysFrom(path).reduce(getProperty, value);
const viewMessage = (index) => !chat[index] ? '' : { ...chat[index], id: index };
const listeners = new Map();
const getCommands = () => SlashCommandParser.commands;

function chooseCharacter(value) {
    if (!value) return characters[this_chid];
    return characters.find(character => character.avatar === value || character.name.toLowerCase() === String(value).toLowerCase());
}

function loreSources() {
    const character = characters[this_chid];
    const auxiliary = world_info.charLore?.find(item => item.name === character?.avatar?.replace(/\.[^.]+$/, ''));
    const active = list => [...new Set(list.filter(name => world_names.includes(name)))];
    return {
        global: active(selected_world_info),
        chat: active([chat_metadata[METADATA_KEY]]),
        character: active([character?.data?.extensions?.world, ...(auxiliary?.extraBooks ?? [])]),
        persona: active([power_user.persona_description_lorebook]),
    };
}

function activeSets(api) {
    const characterSets = api.settings.charConfig?.setList?.map(link => link.set.name) ?? [];
    return [...new Set([...api.listGlobalSets(), ...api.listChatSets(), ...characterSets])];
}

function registerLoreCommands() {
    register('wi-list-books', (args) => {
        if (flag(args.all)) return asPipe(world_names);
        const sources = loreSources();
        return asPipe(flag(args.source) ? sources : [...new Set(Object.values(sources).flat())]);
    }, { named: ['source', 'all'], hiddenInput: true, helpString: 'List active lorebooks or all installed books.' });
    register('wi-list-entries', async (args, value) => {
        const books = value ? [String(value)] : [...new Set(Object.values(loreSources()).flat())];
        const entries = await Promise.all(books.map(async book => {
            const lore = await loadWorldInfo(book);
            return [book, Object.values(lore?.entries ?? {}).map(entry => ({ ...entry, world: book }))];
        }));
        return asPipe(flag(args.flat) ? entries.flatMap(([, items]) => items) : Object.fromEntries(entries));
    }, { named: ['flat'], helpString: 'List entries in a lorebook or the books active in this chat.' });
    register('wi-activate', async () => {
        const scan = chat.filter(message => !message.is_system).map(message => message.mes).toReversed();
        const result = await checkWorldInfo(scan, max_context, true);
        const entries = [...result.allActivatedEntries];
        if (entries.length) await eventSource.emit(event_types.WORLD_INFO_ACTIVATED, entries);
        return '';
    }, { hiddenInput: true, helpString: 'Scan the current chat and run the matching lorebook automations.' });
    register('wi-trigger', async args => {
        const book = String(args.file ?? '');
        const uid = Number(args.uid);
        const lore = await loadWorldInfo(book);
        const entry = lore?.entries?.[uid];
        if (!entry || !Number.isInteger(uid)) throw new Error('Lorebook entry not found.');
        const trigger = () => eventSource.emit(event_types.WORLDINFO_FORCE_ACTIVATE, [{ ...entry, uid, world: book }]);
        if (flag(args.now)) await trigger();
        else {
            const onMessage = () => {
                eventSource.removeListener(event_types.CHAT_CHANGED, onLeave);
                return trigger();
            };
            const onLeave = () => eventSource.removeListener(event_types.MESSAGE_SENT, onMessage);
            eventSource.once(event_types.MESSAGE_SENT, onMessage);
            eventSource.once(event_types.CHAT_CHANGED, onLeave);
        }
        return '';
    }, { named: ['file', 'uid', 'now'], hiddenInput: true, helpString: 'Queue an entry for the next lorebook scan.' });
}

function registerMessageCommands() {
    register('message-get', (_, value) => asPipe(viewMessage(messageIndex(value))), { helpString: 'Get a chat message as JSON.' });
    register('message-list', (_, value) => asPipe(messagesIn(value).map(viewMessage)), { helpString: 'Get all messages or a range as JSON.' });
    register('message-edit', async (args, value) => {
        const index = messageIndex(args.message);
        const message = chat[index];
        if (!message) return '';
        message.mes = flag(args.append) ? message.mes + value : String(value);
        syncMesToSwipe(index);
        updateMessageBlock(index, message);
        if (flag(args.await)) await eventSource.emit(event_types.MESSAGE_EDITED, index);
        else void eventSource.emit(event_types.MESSAGE_EDITED, index);
        await saveChatConditional();
        return '';
    }, { named: ['message', 'append', 'await'], helpString: 'Change the text of a message.' });
    register('message-move', async args => {
        const from = messageIndex(args.from);
        const to = args.to !== undefined ? messageIndex(args.to) : from + Number(args.down ?? 0) - Number(args.up ?? 0);
        if (!Number.isInteger(from) || !Number.isInteger(to) || !chat[from] || !chat[to]) throw new Error('Invalid message index.');
        const step = Math.sign(to - from);
        let index = from;
        for (; index !== to; index += step) {
            if (args._abortController?.signal.aborted || !(await messageEditMove(index, index + step))) break;
        }
        return String(index);
    }, { named: ['from', 'to', 'up', 'down'], hiddenInput: true, helpString: 'Move a message within the chat.' });
    register('role-swap', async (_, value) => {
        for (const index of messagesIn(value)) {
            const message = chat[index];
            if (message.is_system) continue;
            message.is_user = !message.is_user;
            if (document.querySelector(`.mes[mesid="${index}"]`)) {
                addOneMessage(message, { type: 'swipe', forceId: index, scroll: false });
            }
        }
        refreshSwipeButtons(true);
        await saveChatConditional();
        return '';
    }, { helpString: 'Swap user and assistant roles in a message range.' });

    const stopListener = (id, listener) => {
        listener.root.removeEventListener(listener.event, listener.callback);
        listeners.delete(id);
    };
    eventSource.on(event_types.CHAT_CHANGED, () => {
        for (const [id, listener] of listeners) stopListener(id, listener);
    });
    register('message-on', (args, query) => {
        const root = document.getElementById('chat');
        const message = chat.at(-1);
        const event = String(args.event ?? '');
        if (!root || !message || !event || !query || !isClosure(args.callback)) throw new Error('Expected an event, selector, and callback.');
        // Verify the selector at registration instead of throwing on each interaction.
        root.querySelector(query);
        const callback = eventData => {
            const element = eventData.target instanceof Element ? eventData.target.closest(query) : null;
            if (!element || !root.contains(element)) return;
            const index = Number(element.closest('.mes')?.getAttribute('mesid'));
            if (chat[index] !== message) return;
            void executeBody({ ...args, _abortController: undefined }, args.callback, { target: element.outerHTML, event, message: index })
                .catch(error => console.error('STScript message listener failed:', error));
        };
        root.addEventListener(event, callback);
        const id = uuidv4();
        listeners.set(id, { root, event, query, callback });
        if (!flag(args.quiet, true)) toastr.info('Message listener added.');
        return id;
    }, { named: ['event', 'callback', 'quiet'], helpString: 'Attach a script to an element in the last chat message.' });
    register('message-off', args => {
        for (const [id, listener] of listeners) {
            if (args.id && args.id !== id || args.event && args.event !== listener.event || args.query && args.query !== listener.query) continue;
            stopListener(id, listener);
        }
        if (!flag(args.quiet, true)) toastr.info('Message listener removed.');
        return '';
    }, { named: ['id', 'event', 'query', 'quiet'], hiddenInput: true, helpString: 'Detach a message listener.' });
    register('message-listeners', () => asPipe([...listeners].map(([id, listener]) => ({ id, event: listener.event, query: listener.query }))), {
        hiddenInput: true, helpString: 'List this chat’s registered message listeners.',
    });
}

function registerSwipeCommands() {
    const message = args => chat[messageIndex(args.message)];
    register('swipes-get', (args, value) => asPipe(message(args)?.swipes?.at(Number(value))), { named: ['message'], helpString: 'Get a swipe by its zero-based index.' });
    register('swipes-list', args => asPipe(message(args)?.swipes ?? []), { named: ['message'], hiddenInput: true, helpString: 'List the swipes for a message.' });
    register('swipes-count', args => String(message(args)?.swipes?.length ?? 0), { named: ['message'], hiddenInput: true, helpString: 'Count the swipes for a message.' });
    register('swipes-index', args => asPipe(message(args)?.swipe_id), { named: ['message'], hiddenInput: true, helpString: 'Get the currently displayed swipe index.' });
    register('swipes-add', (args, value) => getCommands().addswipe.callback({ message: messageIndex(args.message), switch: 'true' }, value), {
        named: ['message'], helpString: 'Add a swipe to an AI message.',
    });
    register('swipes-del', async (args, value) => {
        const index = messageIndex(args.message);
        const target = message(args);
        if (!target?.swipes) return '';
        if (!args.filter) return asPipe(await deleteSwipe(value === '' ? null : Number(value), index));
        const indices = [];
        for (const [id, text] of target.swipes.entries()) {
            const swipe = { index: id, text, isCurrent: target.swipe_id === id, ...(target.swipe_info?.[id] ?? {}) };
            const result = isClosure(args.filter) ? (await executeBody(args, args.filter, { swipe }, [swipe]))?.pipe
                : evaluateExpression(args.filter, args, { swipe });
            if (truth(result)) indices.push(id);
        }
        for (const swipeId of indices.reverse()) {
            if (chat[index] !== target || target.swipes.length <= 1) break;
            await deleteSwipe(swipeId, index);
        }
        return asPipe(target.swipe_id);
    }, { named: ['message', 'filter'], helpString: 'Delete a swipe or the swipes matching a filter.' });
    register('swipes-go', async (args, value) => {
        const index = messageIndex(args.message);
        const swipeId = Number(value);
        if (!Number.isInteger(swipeId) || swipeId < 0 || !Array.isArray(message(args)?.swipes) || swipeId >= message(args).swipes.length) return '';
        await swipe(null, SWIPE_DIRECTION.RIGHT, { source: SWIPE_SOURCE.SLASH_COMMAND, repeated: false, forceMesId: index, forceSwipeId: swipeId });
        return asPipe(message(args)?.swipe_id);
    }, { named: ['message'], helpString: 'Switch to an existing swipe.' });
    register('swipes-swipe', args => getCommands().swipe.callback({ ...args, await: 'true' }), { hiddenInput: true, helpString: 'Swipe right and wait for the result.' });
}

export function registerChatCommands() {
    registerLoreCommands();
    registerMessageCommands();
    registerSwipeCommands();
    for (const kind of ['edit', 'add']) {
        register(`qr-${kind}`, async (args, value) => {
            const api = globalThis.quickReplyApi;
            if (!api) throw new Error('Quick Replies are not ready.');
            const label = String(args.label ?? value);
            const sets = args.set ? [args.set] : activeSets(api);
            const target = kind === 'add' ? api.getSetByName(sets[0])?.addQuickReply({ label })
                : sets.map(name => api.getQrByLabel(name, label)).find(Boolean);
            if (!target) throw new Error('The Quick Reply or set was not found.');
            await target.showEditor();
            return '';
        }, { named: ['set', 'label'], helpString: 'Open the editor for an existing or new Quick Reply.' });
    }
    register('chat-list', async args => {
        const character = chooseCharacter(args.char);
        const group = !args.char && groups.find(item => item.id == selected_group);
        if (!group && !character) return '[]';
        const files = group ? await getGroupPastChats(group.id) : await getPastCharacterChats(characters.indexOf(character));
        return asPipe(files.map(file => file.file_name.replace(/\.jsonl$/, '')));
    }, { named: ['char'], hiddenInput: true, helpString: 'List a character’s chat filenames.' });
    register('chat-parent', () => getCommands()['checkpoint-parent']?.callback({}, ''), { hiddenInput: true, helpString: 'Get the parent of the current chat branch.' });
    register('group-get', (args, value) => {
        const group = groups.find(group => value ? group.name.toLowerCase() === String(value).toLowerCase() || String(group.id) === value : group.id == selected_group);
        if (!group) return '';
        const data = flag(args.chars) ? { ...group, members: group.members.map(member => chooseCharacter(member)) } : group;
        return asPipe(getByPath(data, args.index));
    }, { named: ['index', 'chars'], helpString: 'Get the selected group or one of its properties.' });
    register('memberpos', async (args, value) => {
        const [name, position] = argsList(value);
        const group = groups.find(item => item.id == selected_group);
        const character = chooseCharacter(name);
        const index = group?.members.indexOf(character?.avatar);
        const target = Math.min(group?.members.length - 1, Math.max(0, Number(position) - 1));
        if (!(index >= 0) || !Number.isInteger(target)) return '';
        group.members.splice(index, 1);
        group.members.splice(target, 0, character.avatar);
        await editGroup(group.id, true, false);
        return '';
    }, { split: 1, helpString: 'Move a group member to a new one-based position.' });
    register('costumes', async (args, value) => {
        const response = await fetch('/api/plugins/costumes/', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ folder: value, recurse: flag(args.recurse, true) }),
        });
        if (!response.ok) return '[]';
        return response.text();
    }, { named: ['recurse'], helpString: 'List sprite folders if the optional Costumes server plugin is installed.' });
}
