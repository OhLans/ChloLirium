import fs from 'node:fs';
import path from 'node:path';
import { humanizedDateTime, tryParse } from '../util.js';
import { writeNewFile } from './new-file.js';

function serialize(messages) {
    const header = { chat_metadata: {}, user_name: 'unused', character_name: 'unused' };
    return [header, ...messages].map(row => JSON.stringify(row)).join('\n');
}

function convertJson(data, userName, characterName) {
    function turn(isUser, mes, name, time) {
        return {
            name: name ?? (isUser ? userName : characterName),
            is_user: isUser,
            send_date: new Date(Number(time ?? Date.now())).toISOString(),
            mes,
            extra: {},
        };
    }

    if (data.savedsettings !== undefined) { // Kobold Lite
        const user = String(data.savedsettings.chatname);
        const character = String(data.savedsettings.chatopponent).split('||$||')[0];
        const messages = data.prompt ? [data.prompt, ...data.actions] : data.actions;
        return [serialize(messages.map(text => {
            const isUser = text.includes('{{[INPUT]}}');
            return turn(isUser, text.replaceAll('{{[INPUT]}}', '').replaceAll('{{[OUTPUT]}}', '').trim(), isUser ? user : character);
        }))];
    }
    if (data.histories !== undefined) { // CAI Tools
        const histories = data.histories.histories;
        if (!Array.isArray(histories) || !histories.length) throw new Error('Missing chat histories');
        return histories.map(history => serialize(history.msgs.map(msg => turn(msg.src.is_human, msg.text))));
    }
    if (Array.isArray(data.data_visible)) { // oobabooga
        const messages = [];
        for (const pair of data.data_visible) {
            if (pair[0]) messages.push(turn(true, pair[0]));
            if (pair[1]) messages.push(turn(false, pair[1]));
        }
        return [serialize(messages)];
    }
    if (Array.isArray(data.messages)) { // Agnai
        return [serialize(data.messages.map(msg => turn(!!msg.userId, msg.msg)))];
    }
    if (data.type === 'risuChat') {
        return [serialize(data.data.message.map(msg => turn(msg.role === 'user', msg.data ?? '', msg.name, msg.time)))];
    }
    throw new Error('Unknown chat format');
}

function convertJsonl(text) {
    const lines = text.split('\n');
    const header = JSON.parse(lines[0].replace(/^\uFEFF/, ''));
    if (header.user_name === undefined && header.name === undefined && header.chat_metadata === undefined) {
        throw new Error('Missing chat header');
    }

    // Only reserialize rows with nested Chub messages. Preserve native lines,
    // extension fields and unrecognized records exactly as uploaded.
    return lines.map(line => {
        const row = tryParse(line);
        const nestedMessage = row?.mes?.message;
        const nestedSwipes = Array.isArray(row?.swipes) && row.swipes.some(swipe => swipe?.message);
        if (!nestedMessage && !nestedSwipes) return line;
        if (nestedMessage) row.mes = nestedMessage;
        if (nestedSwipes) row.swipes = row.swipes.map(swipe => swipe?.message || swipe);
        return JSON.stringify(row);
    }).join('\n');
}

export async function importChats(upload, directory, format, userName, characterName) {
    const text = await fs.promises.readFile(upload, 'utf8');
    // Finish converting the whole batch before publishing its first file.
    const chats = format === 'json' ? convertJson(JSON.parse(text), userName, characterName) : [convertJsonl(text)];
    fs.mkdirSync(directory, { recursive: true });
    const files = [];
    try {
        for (const chat of chats) {
            const stem = characterName + ' - ' + humanizedDateTime() + ' imported';
            files.push(writeNewFile(directory, stem, '.jsonl', chat));
        }
        return files;
    } catch (error) {
        for (const file of files) {
            try {
                fs.unlinkSync(path.join(directory, file));
            } catch (rollbackError) {
                console.error('Could not roll back imported chat', rollbackError);
            }
        }
        throw error;
    }
}

// Group uploads are already serialized. Copy bytes directly, reserving the
// destination exclusively even when two uploads share a timestamp.
export async function importGroupChat(upload, directory) {
    const stem = humanizedDateTime();
    for (let n = 1; ; n++) {
        const name = n === 1 ? stem : stem + ' (' + n + ')';
        try {
            await fs.promises.copyFile(upload, path.join(directory, name + '.jsonl'), fs.constants.COPYFILE_EXCL);
            return name;
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
        }
    }
}
