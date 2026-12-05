import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, lstat, open, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sanitize from 'sanitize-filename';
import { applyTextEdits, editedTurn, matchesEditSource } from '../../public/shared/chat-edit-patches.js';
import { isRecallFile, recallDirectory } from './chat-recall.js';

export class ChatEditError extends Error {
    constructor(status) {
        super('Could not save an edited chat copy.');
        this.status = status;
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

function shortenedStem(name) {
    let stem = sanitize(name) || 'Chat';
    while (Buffer.byteLength(stem, 'utf8') > 220) stem = Array.from(stem).slice(0, -1).join('');
    return stem.trimEnd();
}

async function writeExclusiveCopy(directory, original, content) {
    const temporary = path.join(directory, '.edit-copy-' + randomUUID() + '.tmp');
    const stem = shortenedStem(original);
    try {
        await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx' });
        for (let number = 1; number <= 999; number++) {
            const name = stem + (number === 1 ? ' (edited)' : ' (edited ' + number + ')');
            const destination = path.join(directory, name + '.jsonl');
            try {
                try {
                    // Atomic publication without replacing an existing chat.
                    await link(temporary, destination);
                } catch (error) {
                    if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(error.code)) throw error;
                    await copyFile(temporary, destination, constants.COPYFILE_EXCL);
                }
                return name;
            } catch (error) {
                if (error.code !== 'EEXIST') throw error;
            }
        }
        throw new ChatEditError(409);
    } finally {
        await unlink(temporary).catch(() => {});
    }
}

/** Put approved edits into a new saved transcript. The source path is read only. */
export async function saveReviewedCopy(directories, { avatar, file, integrity, changes } = {}) {
    const directory = await recallDirectory(directories, avatar);
    if (!directory || !isRecallFile(file)) throw new ChatEditError(404);
    if (!Array.isArray(changes) || !changes.length || changes.length > 50_000) throw new ChatEditError(422);
    const original = path.join(directory, file);
    const { data, stat } = await readOriginal(original);
    const { lines, rows } = parseOriginal(data);
    const header = rows[0].value;
    if (header.chat_metadata?.integrity && header.chat_metadata.integrity !== integrity) throw new ChatEditError(409);

    const affected = new Set();
    for (const change of changes) {
        if (!Number.isSafeInteger(change?.index) || change.index < 0 || affected.has(change.index)) throw new ChatEditError(422);
        const entry = rows[change.index + 1];
        if (!entry || !matchesEditSource(entry.value, change.source)) throw new ChatEditError(409);
        const edited = applyTextEdits(entry.value.mes, change.edits);
        if (edited === null) throw new ChatEditError(422);
        lines[entry.line] = JSON.stringify(editedTurn(entry.value, edited));
        affected.add(change.index);
    }

    const metadata = { ...header.chat_metadata, integrity: randomUUID(), tainted: true };
    // A copy must not restart pending automation or inherit transient choices
    // bound to its source chat. Normal chat preferences and Lorebook links stay.
    delete metadata.chloRecall;
    if (metadata.chloMemoryBooks && typeof metadata.chloMemoryBooks === 'object') {
        metadata.chloMemoryBooks = { ...metadata.chloMemoryBooks, auto: false };
    }
    lines[rows[0].line] = JSON.stringify({ ...header, chat_metadata: metadata });

    try {
        if (!sameRevision(stat, await lstat(original))) throw new ChatEditError(409);
    } catch (error) {
        if (error.code === 'ENOENT') throw new ChatEditError(409);
        throw error;
    }

    const name = await writeExclusiveCopy(directory, file.slice(0, -'.jsonl'.length), lines.join('\n'));
    return { name, messages: affected.size };
}
