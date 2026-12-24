import crypto from 'node:crypto';
import fs from 'node:fs';
import process from 'node:process';
import _ from 'lodash';
import sanitize from 'sanitize-filename';
import { CHAT_EDIT_REVISION } from '../../public/shared/chat-edit-patches.js';
import { generateTimestamp, getConfigValue, readFirstLine, removeOldBackups, tryParse, tryWriteFileSync } from '../util.js';
import { withChatFileWrite } from './chat-edit.js';
import { writeNewFile } from './new-file.js';

const isBackupEnabled = !!getConfigValue('backups.chat.enabled', true, 'boolean');
const maxTotalChatBackups = Number(getConfigValue('backups.chat.maxTotalBackups', -1, 'number'));
const throttleInterval = Number(getConfigValue('backups.chat.throttleInterval', 10_000, 'number'));
const checkIntegrity = !!getConfigValue('backups.chat.checkIntegrity', true, 'boolean');

export const CHAT_BACKUPS_PREFIX = 'chat_';

/**
 * Builds a stable filename key for a chat's backups.
 * Non-ASCII characters are replaced with underscores, so names such as CJK ones
 * would all collapse to the same key and share one backup quota. A short hash of
 * the raw name keeps those keys distinct while ASCII names stay unchanged (#5780).
 * @param {string} name The name of the chat.
 * @returns {string} Sanitized filename key for the backup files.
 */
export function getBackupKey(name) {
    const sanitized = sanitize(name).replace(/[^a-z0-9]/gi, '_').toLowerCase();
    if (/[^\x20-\x7E]/.test(name)) {
        const hash = crypto.createHash('sha256').update(name).digest('hex').slice(0, 8);
        return `${sanitized}_${hash}`;
    }
    return sanitized;
}

/**
 * Saves a chat to the backups directory.
 * @param {string} directory The user's backup directory.
 * @param {string} name The name of the chat.
 * @param {string} data The serialized chat to save.
 * @param {string} backupPrefix The file prefix. Typically CHAT_BACKUPS_PREFIX.
 * @param {string} suffix Optional suffix to preserve the version before a reviewed edit.
 * @returns
 */
export function backupChat(directory, name, data, backupPrefix = CHAT_BACKUPS_PREFIX, suffix = '') {
    try {
        if (!isBackupEnabled) { return; }
        fs.mkdirSync(directory, { recursive: true });
        name = getBackupKey(name);
        const written = writeNewFile(directory, `${backupPrefix}${name}_${generateTimestamp()}${suffix}`, '.jsonl', data);
        removeOldBackups(directory, `${backupPrefix}${name}_`, null, written);
        if (isNaN(maxTotalChatBackups) || maxTotalChatBackups < 0) {
            return;
        }
        removeOldBackups(directory, backupPrefix, maxTotalChatBackups, written);
    } catch (err) {
        console.error(`Could not backup chat for ${name}`, err);
    }
}

/**
 * @type {Map<string, import('lodash').DebouncedFunc<typeof backupChat>>}
 */
const backupFunctions = new Map();

/**
 * Gets a backup function for a user and chat.
 * Throttling is keyed per user and chat so that rapid saves in one chat cannot
 * swallow the throttled backup of another chat saved in the same window.
 * @param {string} handle User handle
 * @param {string} name The name of the chat, as passed to backupChat
 * @returns {typeof backupChat} Backup function
 */
function getBackupFunction(handle, name) {
    const key = `${handle} ${name}`;
    if (!backupFunctions.has(key)) {
        backupFunctions.set(key, _.throttle(backupChat, throttleInterval, { leading: true, trailing: true }));
    }
    return backupFunctions.get(key);
}

process.on('exit', () => {
    for (const func of backupFunctions.values()) {
        func.flush();
    }
});

/**
 * Checks if the chat being saved has the same integrity as the one being loaded.
 * @param {string} filePath Path to the chat file
 * @param {string} integritySlug Integrity slug
 * @param {string} editRevision Revision after the last in-place review
 * @returns {Promise<boolean>} Whether the chat is intact
 */
async function checkChatIntegrity(filePath, integritySlug, editRevision) {
    // If the chat file doesn't exist, assume it's intact
    if (!fs.existsSync(filePath)) {
        return true;
    }

    // If the chat file is empty, there is nothing that could be lost by overwriting it
    if (fs.statSync(filePath).size === 0) {
        return true;
    }

    // Parse the first line of the chat file as JSON. Strip a UTF-8 BOM an external editor may have added.
    const firstLine = await readFirstLine(filePath);
    const jsonData = tryParse(String(firstLine ?? '').replace(/^\uFEFF/, ''));

    // If the first line of a non-empty file is not a JSON object, the file may be corrupted or truncated.
    // Fail the check so the client asks for an explicit overwrite confirmation instead of silently losing data.
    if (typeof jsonData !== 'object' || jsonData === null || Array.isArray(jsonData)) {
        console.warn(`File "${filePath}" is not empty, but its first line could not be parsed as a chat header. Overwriting it requires an explicit confirmation.`);
        return false;
    }

    const metadata = jsonData.chat_metadata;
    // A tab open before an in-place review must reload before saving the whole chat.
    if (metadata?.[CHAT_EDIT_REVISION] && metadata[CHAT_EDIT_REVISION] !== editRevision) return false;
    const chatIntegrity = metadata?.integrity;

    // If the chat has no integrity metadata, assume it's intact (legacy chats created before integrity checks existed)
    if (!chatIntegrity) {
        console.debug(`File "${filePath}" does not have integrity metadata matching "${integritySlug}". The integrity validation has been skipped.`);
        return true;
    }

    // Check if the integrity matches
    return chatIntegrity === integritySlug;
}

export class IntegrityMismatchError extends Error {
    date = new Date();
}

/**
 * Tries to save the chat data to a file, performing an integrity check if required.
 * @param {Array} chatData The chat array to save.
 * @param {string} filePath Target file path for the data.
 * @param {boolean} skipIntegrityCheck Skip verification only for a confirmed overwrite.
 * @param {string} handle The users handle, passed to getBackupFunction.
 * @param {string} cardName Passed to backupChat.
 * @param {string} backupDirectory Passed to backupChat.
 * @param {boolean} isNewChat Prevent a fresh greeting from replacing existing messages.
 */
export async function trySaveChat(chatData, filePath, skipIntegrityCheck = false, handle, cardName, backupDirectory, isNewChat = false) {
    const jsonlData = chatData.map(m => JSON.stringify(m)).join('\n');
    const doIntegrityCheck = (checkIntegrity && !skipIntegrityCheck);
    const metadata = chatData[0]?.chat_metadata;
    await withChatFileWrite(filePath, async () => {
        const stat = () => fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });
        const before = stat();
        if (doIntegrityCheck) {
            const valid = await checkChatIntegrity(filePath, metadata?.integrity, metadata?.[CHAT_EDIT_REVISION]);
            const after = stat();
            if (!valid || before?.ino !== after?.ino || before?.ctimeNs !== after?.ctimeNs || before?.size !== after?.size
                || (isNewChat && after?.size && fs.readFileSync(filePath, 'utf8').trim().includes('\n'))) {
                throw new IntegrityMismatchError('Chat integrity check failed. The chat has changed since it was opened.');
            }
        }
        // Bypass throttling and let I/O errors stop the overwrite. Preserve the exact bytes.
        if (skipIntegrityCheck && before?.size && isBackupEnabled) {
            fs.mkdirSync(backupDirectory, { recursive: true });
            writeNewFile(backupDirectory, `chat_pre_overwrite_${getBackupKey(cardName)}_${generateTimestamp()}`, '.jsonl', fs.readFileSync(filePath));
        }
        tryWriteFileSync(filePath, jsonlData);
        if (isBackupEnabled) getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);
    });
}
