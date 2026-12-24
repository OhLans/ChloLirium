import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { formatBytes, tryParse } from '../util.js';
import { FileSummaryCache } from './file-summary-cache.js';

const summaries = new FileSummaryCache();

function vanished(file) {
    console.warn('Chat file was deleted while it was being scanned:', file);
    return { match: false };
}

/**
 * @typedef {Object} ChatInfo
 * @property {string} [file_id] - The name of the chat file (without extension)
 * @property {string} [file_name] - The name of the chat file (with extension)
 * @property {string} [file_size] - The size of the chat file in a human-readable format
 * @property {number} [chat_items] - The number of chat items in the file
 * @property {string} [mes] - The last message in the chat
 * @property {number|string} [last_mes] - The timestamp of the last message
 * @property {object} [chat_metadata] - Additional chat metadata
 * @property {boolean} [match] - Whether the chat matches the search criteria
 */

/**
 * Reads the information from a chat file.
 * @param {string} pathToFile - Path to the chat file
 * @param {object} additionalData - Additional data to include in the result
 * @param {boolean} withMetadata - Whether to read chat metadata
 * @param {ChatMatchFunction|{matchesLine: (text: string) => boolean}|null} matcher - Optional function to match messages
 * @returns {Promise<ChatInfo>}
 *
 * @typedef {(textArray: string[]) => boolean} ChatMatchFunction
 */
export async function getChatInfo(pathToFile, additionalData = {}, withMetadata = false, matcher = null) {
    let stats;
    try {
        stats = await fs.promises.stat(pathToFile);
    } catch (error) {
        if (error.code === 'ENOENT') {
            return vanished(pathToFile);
        }
        throw error;
    }

    let data = matcher ? null : summaries.get(pathToFile, stats);
    if (!data) {
        data = await scan(pathToFile, stats, !matcher || withMetadata, matcher);
        if (!matcher && data.match) summaries.set(pathToFile, stats, data);
    }
    if (!data.file_name) return { match: false };
    const { chat_metadata, ...summary } = data;
    return { ...summary, ...additionalData, ...(withMetadata && chat_metadata ? { chat_metadata: structuredClone(chat_metadata) } : {}) };
}

async function scan(pathToFile, stats, withMetadata, matcher) {
    const parsedPath = path.parse(pathToFile);
    const chatData = {
        match: false,
        file_id: parsedPath.name,
        file_name: parsedPath.base,
        file_size: formatBytes(stats.size),
        chat_items: 0,
        mes: '[The chat is empty]',
        last_mes: stats.mtimeMs,
    };

    if (stats.size === 0) {
        return chatData;
    }

    return new Promise((res, rej) => {
        const fileStream = fs.createReadStream(pathToFile);

        // The file can still disappear between the stat above and the stream opening
        fileStream.on('error', (error) => {
            if (error.code === 'ENOENT') {
                res(vanished(pathToFile));
                return;
            }
            rej(error);
        });

        const rl = readline.createInterface({
            input: fileStream,
            crlfDelay: Infinity,
        });

        // readline re-emits input stream errors; without a listener the emit throws
        rl.on('error', (error) => {
            if (error.code === 'ENOENT') {
                res(vanished(pathToFile));
                return;
            }
            rej(error);
        });

        let lastLine;
        let itemCounter = 0;
        let hasAnyMatch = false;
        let matchBuffer = [];
        rl.on('line', (line) => {
            if (withMetadata && itemCounter === 0) {
                const jsonData = tryParse(line.replace(/^\uFEFF/, ''));
                if (jsonData && typeof jsonData.chat_metadata === 'object' && jsonData.chat_metadata !== null) {
                    chatData.chat_metadata = jsonData.chat_metadata;
                }
            }
            // Skip matching if any match was already found
            if (matcher && !hasAnyMatch && itemCounter > 0) {
                const jsonData = tryParse(line);
                if (jsonData) {
                    if (typeof matcher === 'function') {
                        // Compatibility for callers supplying a cumulative predicate.
                        matchBuffer.push(jsonData.mes || '');
                        hasAnyMatch = matcher(matchBuffer);
                        if (hasAnyMatch) matchBuffer = [];
                    } else {
                        hasAnyMatch = matcher.matchesLine(jsonData.mes);
                    }
                }
            }
            itemCounter++;
            lastLine = line;
        });
        rl.on('close', () => {
            if (lastLine) {
                const jsonData = tryParse(lastLine);
                if (jsonData && (jsonData.name || jsonData.character_name || jsonData.chat_metadata)) {
                    chatData.chat_items = (itemCounter - 1);
                    chatData.mes = jsonData.mes || '[The message is empty]';
                    chatData.last_mes = jsonData.send_date || new Date(Math.round(stats.mtimeMs)).toISOString();
                    chatData.match = matcher ? hasAnyMatch : true;

                    res(chatData);
                } else {
                    // The last line is unparseable or lacks known fields (e.g. a truncated write or an external edit).
                    // Resolve a degraded preview from the stat data instead of hiding an otherwise intact chat
                    // from the chat list, search and recents.
                    console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);
                    // Exclude both the metadata line and the unreadable trailing line.
                    chatData.chat_items = Math.max(itemCounter - 2, 0);
                    chatData.mes = '[The message is empty]';
                    chatData.match = matcher ? hasAnyMatch : true;
                    res(chatData);
                }
            } else {
                // The file was truncated after the stat reported a non-zero size; treat it like an empty chat
                res(chatData);
            }
        });
    });
}
