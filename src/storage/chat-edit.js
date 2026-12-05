import { randomUUID } from 'node:crypto';
import { constants, lstatSync } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import { applyTextEdits, CHAT_EDIT_REVISION, editedTurn, matchesEditSource } from '../../public/shared/chat-edit-patches.js';
import { isRecallFile, recallDirectory } from './chat-recall.js';

export class ChatEditError extends Error {
    constructor(status) {
        super('Could not save changes to the chat.');
        this.status = status;
    }
}

const chatWrites = new Map();

/** Serialize the integrity check and write for edits and regular saves of the same chat. */
export async function withChatFileWrite(file, write) {
    const key = path.resolve(file);
    const previous = chatWrites.get(key);
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    chatWrites.set(key, pending);
    try {
        await previous;
        return await write();
    } finally {
        release();
        if (chatWrites.get(key) === pending) chatWrites.delete(key);
    }
}

function sameRevision(first, second) {
    return first.dev === second.dev && first.ino === second.ino && first.size === second.size
        && first.mtimeMs === second.mtimeMs && first.ctimeMs === second.ctimeMs;
}

async function readOriginal(file) {
    let handle;
    try {
        const observed = await lstat(file);
        if (!observed.isFile()) throw new ChatEditError(404);
        handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        const stat = await handle.stat();
        if (!sameRevision(observed, stat)) throw new ChatEditError(409);
        const data = await handle.readFile('utf8');
        if (!sameRevision(stat, await handle.stat())) throw new ChatEditError(409);
        return { data, stat };
    } catch (error) {
        if (['ELOOP', 'ENOENT', 'ENOTDIR'].includes(error.code)) throw new ChatEditError(404);
        throw error;
    } finally {
        await handle?.close();
    }
}

function parseOriginal(data) {
    const rows = [];
    // Preserve all unedited JSONL lines as written. Empty lines don't count toward
    // the message IDs, matching the chat loader.
    try {
        const lines = data.split('\n');
        for (let line = 0; line < lines.length; line++) {
            const text = lines[line].trim();
            if (!text) continue;
            const value = JSON.parse(text);
            if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
            rows.push({ line, value });
        }
        if (!rows.length) throw new Error();
        return { lines, rows };
    } catch {
        throw new ChatEditError(409);
    }
}

function replaceRow(lines, entry, value) {
    const old = lines[entry.line];
    lines[entry.line] = (old.startsWith('\uFEFF') ? '\uFEFF' : '') + JSON.stringify(value) + (old.endsWith('\r') ? '\r' : '');
}

/** Apply approved changes atomically to the same transcript after verifying all reviewed text. */
export async function saveReviewedEdits(directories, { avatar, file, integrity, editRevision, changes } = {}, backup = null) {
    const directory = await recallDirectory(directories, avatar);
    if (!directory || !isRecallFile(file)) throw new ChatEditError(404);
    if (!Array.isArray(changes) || !changes.length || changes.length > 50_000) throw new ChatEditError(422);
    const original = path.join(directory, file);
    return withChatFileWrite(original, async () => {
        const { data, stat } = await readOriginal(original);
        const { lines, rows } = parseOriginal(data);
        const header = rows[0].value;
        const metadata = header.chat_metadata;
        if ((metadata?.integrity && metadata.integrity !== integrity) || metadata?.[CHAT_EDIT_REVISION] !== editRevision) {
            throw new ChatEditError(409);
        }

        const affected = new Set();
        for (const change of changes) {
            if (!Number.isSafeInteger(change?.index) || change.index < 0 || affected.has(change.index)) throw new ChatEditError(422);
            const entry = rows[change.index + 1];
            if (!entry || !matchesEditSource(entry.value, change.source)) throw new ChatEditError(409);
            const edited = applyTextEdits(entry.value.mes, change.edits);
            if (edited === null) throw new ChatEditError(422);
            replaceRow(lines, entry, editedTurn(entry.value, edited));
            affected.add(change.index);
        }

        const revision = randomUUID();
        replaceRow(lines, rows[0], { ...header, chat_metadata: { ...metadata, tainted: true, [CHAT_EDIT_REVISION]: revision } });
        const updated = lines.join('\n');
        try {
            if (!sameRevision(stat, lstatSync(original))) throw new ChatEditError(409);
        } catch (error) {
            if (error.code === 'ENOENT') throw new ChatEditError(409);
            throw error;
        }
        backup?.(data, revision);
        writeFileAtomicSync(original, updated, 'utf8');
        return { editRevision: revision, messages: affected.size };
    });
}
